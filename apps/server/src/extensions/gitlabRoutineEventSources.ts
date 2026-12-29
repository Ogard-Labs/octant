import { createHash } from "node:crypto";
import type { AutomationIntegrationEvent, ProjectId, UtcTimestamp } from "@octant/contracts";
import { asciiLowerCase } from "@octant/domain/forge-remote-identity";
import type { ForgeChangeRequest } from "@octant/plugin-host/ports/forge";
import type { IntegrationEventSourceProvider } from "@octant/plugin-host/ports/integration";
import { mapConcurrentOrdered } from "../checkout/boundedReads";
import type { ForgeRouterWrites } from "../forges/forgeRouter";
import { openedFilterValues, openedItemData } from "./openedItemData";

const SOURCE = "gitlab.merge-requests.opened";
const FILTERS = new Set(["project", "title", "labels", "opened-by", "hold-own-merge-requests"]);
const WINDOW = 256;
const unavailable = { kind: "unavailable", reason: "source-unavailable" } as const;

interface Repository {
  readonly host: string;
  readonly path: string;
}

interface GitlabRoutineHost {
  readonly effective: () => boolean;
  readonly projects: () => ReadonlyArray<{
    readonly id: ProjectId;
    readonly name: string;
    readonly version: number;
  }>;
  readonly current: (id: ProjectId, version: number) => boolean;
  readonly repository: (id: ProjectId, signal: AbortSignal) => Promise<Repository | undefined>;
  readonly read: ForgeRouterWrites["readRoutineMergeRequests"];
}

function parseFilters(filters: Readonly<Record<string, string>>) {
  if (Object.keys(filters).some((key) => !FILTERS.has(key))) return undefined;
  const hold = filters["hold-own-merge-requests"]?.trim() ?? "";
  if (hold && hold !== "yes") return undefined;
  const openedBy = openedFilterValues(filters["opened-by"]);
  if (openedBy.some((login) => !/^[a-z0-9_.][a-z0-9_.-]{0,254}$/u.test(login))) return undefined;
  return {
    project: filters.project?.trim(),
    labels: openedFilterValues(filters.labels),
    title: filters.title?.trim().toLowerCase() ?? "",
    openedBy,
    hold: hold === "yes",
  };
}

function repositoryKey(repository: Repository) {
  return repository.host + "/" + asciiLowerCase(repository.path);
}

// The adapter normalizes creation times to UTC. Imported requests need not
// have numeric ids in creation order. Break ties with the stable MR id.
function eventId(row: ForgeChangeRequest) {
  return row.createdAt && row.forgeId
    ? row.createdAt + "/" + row.forgeId.padStart(20, "0")
    : undefined;
}

function eventsInWindow(
  rows: ReadonlyArray<ForgeChangeRequest>,
  repository: Repository,
  filters: NonNullable<ReturnType<typeof parseFilters>>,
  previous: ReadonlySet<string> | undefined,
  atLimit: boolean,
) {
  const ids: string[] = [];
  const events: AutomationIntegrationEvent[] = [];
  const oldest = previous && [...previous].sort()[0];
  for (const row of rows) {
    const { createdAt, body, labels } = row;
    const id = eventId(row);
    if (!id || !createdAt || body === undefined || !labels) return unavailable;
    if (!atLimit && oldest && id < oldest) continue;
    ids.push(id);
    if (atLimit) continue;
    if (
      !row.title.toLowerCase().includes(filters.title) ||
      (filters.openedBy.length && !filters.openedBy.includes(row.author.toLowerCase())) ||
      !filters.labels.every((label) => labels.some((value) => value.toLowerCase() === label))
    )
      continue;
    events.push({
      id,
      label: `Merge request !${row.number} opened: ${row.title}`.slice(0, 256).trim(),
      occurredAt: new Date(createdAt).toISOString() as UtcTimestamp,
      ...(row.url.startsWith("https://") && row.url.length <= 512 ? { url: row.url } : {}),
      data: openedItemData(`${repository.host}/${repository.path}`, "merge-request", {
        ...row,
        body,
        labels,
      }),
      routineOutput:
        filters.hold && row.crossRepository === false && row.headBranch.startsWith("automation/"),
    });
  }
  // Keep missing rows within the window. The scheduler drops a seen id as
  // soon as it leaves the window. A temporary disappearance (even of every
  // visible row) must never turn an old request into a new opening.
  const retained =
    atLimit || !previous
      ? ids
      : [...new Set([...ids, ...previous])].sort().reverse().slice(0, WINDOW);
  const visible = new Set(retained);
  // A missing row can displace the last overlap. The overlap still proves
  // coverage, but must not be offered outside the journaled window.
  return {
    kind: "complete",
    window: { ids: retained, atLimit },
    events: events.filter((event) => visible.has(event.id) || !previous?.has(event.id)),
  } as const;
}

/** Only a host-resolved checkout Project can select the GitLab repository. */
export function gitlabRoutineEventSources(host: GitlabRoutineHost): IntegrationEventSourceProvider {
  // A refused bind has no source through which the scheduler can learn the
  // retry delay. Respect it across routines using the same GitLab instance.
  const retryAt = new Map<string, number>();
  return {
    choices: async () => {
      if (!host.effective() || !host.read) return [];
      const signal = AbortSignal.timeout(15_000);
      const choices = await mapConcurrentOrdered(host.projects(), 4, async (project) => {
        if (!host.effective() || signal.aborted) return undefined;
        const repo = await host.repository(project.id, signal).catch(() => undefined);
        if (!repo || signal.aborted || !host.current(project.id, project.version)) return undefined;
        return {
          value: String(project.id),
          label: project.name.slice(0, 128).trim() || String(project.id),
        };
      });
      const options = choices
        .filter((choice) => choice !== undefined)
        .sort((a, b) => a.label.localeCompare(b.label))
        .slice(0, 100);
      if (!host.effective() || !options.length) return [];
      return [
        {
          integrationId: "gitlab",
          sourceId: SOURCE,
          label: "GitLab newly opened merge requests",
          readsBack: true,
          agentSettable: true,
          fields: [
            { id: "project", label: "Project", required: true, options },
            {
              id: "labels",
              label: "Labels the merge request must carry (comma separated, optional)",
              required: false,
            },
            { id: "title", label: "Title contains (optional)", required: false },
            {
              id: "opened-by",
              label: "Opened by (GitLab usernames, comma separated, optional)",
              required: false,
            },
            {
              id: "hold-own-merge-requests",
              label: "Hold this automation’s own merge requests for review",
              required: false,
              options: [{ value: "yes", label: "Hold them" }],
            },
          ],
        },
      ];
    },
    bind: async (selection, signal) => {
      const read = host.read;
      if (
        !read ||
        selection.integrationId !== "gitlab" ||
        selection.sourceId !== SOURCE ||
        !host.effective() ||
        signal.aborted
      )
        return undefined;
      const filters = parseFilters(selection.filters);
      if (!filters?.project) return undefined;
      const project = host.projects().find((item) => item.id === filters.project);
      if (!project) return undefined;
      const current = () =>
        !signal.aborted && host.effective() && host.current(project.id, project.version);
      const repository = await host.repository(project.id, signal);
      if (!repository || !current()) return undefined;
      const key = repositoryKey(repository);
      const sameRepository = async (pollSignal: AbortSignal) => {
        if (!current() || pollSignal.aborted) return false;
        const now = await host.repository(project.id, pollSignal);
        return now !== undefined && repositoryKey(now) === key && !pollSignal.aborted && current();
      };
      if ((retryAt.get(repository.host) ?? 0) > Date.now()) return undefined;
      const binding = await read(repository, 0, signal);
      if (binding.status !== "read") {
        if (binding.retryAfterSeconds !== undefined)
          retryAt.set(
            repository.host,
            Date.now() + Math.max(60, Math.min(3600, binding.retryAfterSeconds)) * 1000,
          );
        return undefined;
      }
      if (!(await sameRepository(signal))) return undefined;
      const identity = createHash("sha256")
        .update(
          JSON.stringify([
            selection.integrationId,
            SOURCE,
            key,
            binding.instance,
            binding.accountId,
            binding.projectId,
            filters,
          ]),
        )
        .digest("hex");
      // A reviewed re-arm can adopt this live binding. Polls and run
      // admission compare it against the saved identity before proceeding.
      const changed =
        selection.sourceIdentity !== undefined && selection.sourceIdentity !== identity;
      return {
        identity,
        label: `Newly opened merge requests in ${key}`.slice(0, 256).trim(),
        semantics: "append",
        readsBack: true,
        current,
        read: async (pollSignal, context) => {
          if (changed || !(await sameRepository(pollSignal))) return unavailable;
          const previous = context?.previousWindow ? new Set(context.previousWindow) : undefined;
          for (let limit = 20; ; limit = Math.min(WINDOW, limit * 2)) {
            const result = await read(repository, limit, pollSignal);
            if (result.status !== "read")
              return {
                ...unavailable,
                ...(result.retryAfterSeconds === undefined
                  ? {}
                  : { retryAfterSeconds: result.retryAfterSeconds }),
              };
            if (
              binding.instance !== result.instance ||
              binding.accountId !== result.accountId ||
              binding.projectId !== result.projectId ||
              !(await sameRepository(pollSignal))
            )
              return unavailable;
            const rows = result.changeRequests;
            const atLimit =
              previous !== undefined &&
              rows.length === limit &&
              !rows.some((row) => previous.has(eventId(row) ?? ""));
            if (atLimit && limit < WINDOW) continue;
            return eventsInWindow(rows, repository, filters, previous, atLimit);
          }
        },
      };
    },
  };
}
