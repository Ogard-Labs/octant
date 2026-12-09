import { createHash } from "node:crypto";
import type {
  IntegrationEventSource,
  IntegrationEventSourceProvider,
} from "@octant/plugin-api/integration";
import {
  AUTOMATION_EVENT_DATA_MAX_CHARS,
  type AutomationIntegrationEvent,
  type AutomationIntegrationEventTrigger,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  GITHUB_OPENED_ITEMS_PAGE_SIZE,
  type GithubOpenedItem,
  type GithubOpenedItemKind,
} from "@octant/host-runtime";
import type { GithubActionsSource, McpServerSignIn } from "./mcpServerSignIn";

type GithubSignIns = Pick<McpServerSignIn, "githubActionsConnections" | "bindGithubActionsSource">;

/**
 * A connection's second source: no component id holds a `.`, so this suffix
 * never names a real component.
 */
const OPENED_SOURCE_SUFFIX = ".opened";
/** Two choices per connection; the combined choice list is cut at 64. */
const MAX_CONNECTIONS = 32;
const OPENED_FILTERS = [
  "owner",
  "repository",
  "kind",
  "labels",
  "title",
  "hold-own-pull-requests",
  "opened-by",
] as const;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;

/** What an opened-items routine selects, read from its filters; undefined refuses them. */
interface OpenedSelection {
  readonly owner: string;
  readonly name: string;
  readonly kind: GithubOpenedItemKind;
  /** Lower-cased and sorted: the item must carry every one. */
  readonly labels: ReadonlyArray<string>;
  /** Lower-cased text the title must contain; empty matches every title. */
  readonly title: string;
  readonly holdOwnPullRequests: boolean;
  /** Lower-cased and sorted logins; empty matches every author. */
  readonly openedBy: ReadonlyArray<string>;
}

const commaList = (value: string | undefined) =>
  [
    ...new Set(
      (value ?? "")
        .split(",")
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean),
    ),
  ].sort();

function openedSelection(filters: Readonly<Record<string, string>>): OpenedSelection | undefined {
  if (Object.keys(filters).some((key) => !(OPENED_FILTERS as ReadonlyArray<string>).includes(key)))
    return undefined;
  const kind = filters.kind?.trim();
  if (kind !== "issues" && kind !== "pull-requests") return undefined;
  const hold = filters["hold-own-pull-requests"]?.trim() ?? "";
  if (hold !== "" && hold !== "yes") return undefined;
  const openedBy = commaList(filters["opened-by"]);
  if (openedBy.some((login) => !LOGIN.test(login))) return undefined;
  return {
    owner: filters.owner?.trim() ?? "",
    name: filters.repository?.trim() ?? "",
    kind,
    labels: commaList(filters.labels),
    title: filters.title?.trim().toLowerCase() ?? "",
    holdOwnPullRequests: hold === "yes",
    openedBy,
  };
}

function matches(item: GithubOpenedItem, selection: OpenedSelection): boolean {
  if (selection.kind === "issues" && item.pullRequest) return false;
  const carried = new Set(item.labels.map((label) => label.toLowerCase()));
  return (
    selection.labels.every((label) => carried.has(label)) &&
    item.title.toLowerCase().includes(selection.title) &&
    (selection.openedBy.length === 0 || selection.openedBy.includes(item.author.toLowerCase()))
  );
}

/** The longest prefix of `value` (by binary search) whose data still fits the bound. */
function longestFitting(value: string, render: (prefix: string) => string): string | undefined {
  let low = 0;
  let high = value.length;
  if (render("").length > AUTOMATION_EVENT_DATA_MAX_CHARS) return undefined;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (render(value.slice(0, middle)).length <= AUTOMATION_EVENT_DATA_MAX_CHARS) low = middle;
    else high = middle - 1;
  }
  const prefix = value.slice(0, low);
  const last = prefix.charCodeAt(prefix.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? prefix.slice(0, -1) : prefix;
}

/**
 * The event data a run reads, inside the outside-content frame: within the
 * contract's bound, cutting the body first, then dropping labels from the end.
 */
function openedItemData(repository: string, item: GithubOpenedItem): string {
  const render = (body: string, labels: number, title = item.title) =>
    JSON.stringify({
      repository,
      kind: item.pullRequest ? "pull-request" : "issue",
      number: item.number,
      title,
      author: item.author,
      labels: item.labels.slice(0, labels),
      ...(labels < item.labels.length ? { omittedLabels: item.labels.length - labels } : {}),
      body,
      bodyTruncated: item.bodyTruncated || body.length < item.body.length,
      ...(item.pullRequest ? { draft: item.draft === true, baseBranch: item.baseBranch } : {}),
    });
  const whole = render(item.body, item.labels.length);
  if (whole.length <= AUTOMATION_EVENT_DATA_MAX_CHARS) return whole;
  // The body goes first, then labels from the end, then the title: the
  // title, author and first labels are what a filter matched on.
  const body = longestFitting(item.body, (prefix) => render(prefix, item.labels.length));
  if (body !== undefined) return render(body, item.labels.length);
  for (let labels = item.labels.length - 1; labels >= 0; labels -= 1) {
    const fitting = render("", labels);
    if (fitting.length <= AUTOMATION_EVENT_DATA_MAX_CHARS) return fitting;
  }
  const title = longestFitting(item.title, (prefix) => render("", 0, prefix)) ?? "";
  return render("", 0, title);
}

function openedItemEvent(
  source: Pick<GithubActionsSource, "repository">,
  item: GithubOpenedItem,
  holdOwnPullRequests: boolean,
): AutomationIntegrationEvent {
  const repository = `${source.repository.owner}/${source.repository.name}`;
  return {
    id: `${source.repository.id}:${item.number}`,
    label: `${item.pullRequest ? "Pull request" : "Issue"} #${item.number} opened: ${item.title}`
      .slice(0, 256)
      .trim(),
    occurredAt: new Date(item.createdAt).toISOString() as UtcTimestamp,
    url: item.url,
    data: openedItemData(repository, item),
    // Off by default: with the switch on, a pull request this routine's own
    // Code run opened in the watched repository is held for review instead
    // of starting the routine again.
    routineOutput:
      holdOwnPullRequests &&
      item.pullRequest &&
      item.headInRepository === true &&
      item.headBranch?.startsWith("automation/") === true,
  };
}

async function bindOpenedItems(
  host: GithubSignIns | undefined,
  signIns: () => GithubSignIns | undefined,
  selection: AutomationIntegrationEventTrigger,
  signal: AbortSignal,
): Promise<IntegrationEventSource | undefined> {
  const selected = openedSelection(selection.filters);
  if (selected === undefined) return undefined;
  const source = await host?.bindGithubActionsSource(
    selection.integrationId,
    selection.sourceId.slice(0, -OPENED_SOURCE_SUFFIX.length),
    { owner: selected.owner, name: selected.name },
  );
  if (source === undefined || signal.aborted || !source.current()) return undefined;
  const identity = createHash("sha256")
    .update(
      JSON.stringify([
        selection.integrationId,
        selection.sourceId,
        source.accountId,
        source.repository,
        selected.kind,
        selected.labels,
        selected.title,
        selected.holdOwnPullRequests,
        selected.openedBy,
      ]),
    )
    .digest("hex");
  if (selection.sourceIdentity !== undefined && selection.sourceIdentity !== identity)
    return undefined;
  return {
    identity,
    label: `Newly opened ${selected.kind === "issues" ? "issues" : "pull requests"} in ${source.repository.owner}/${source.repository.name}`,
    semantics: "append",
    readsBack: true,
    current: () => signIns() === host && source.current(),
    read: async (pollSignal, context) => {
      const id = (item: GithubOpenedItem) => `${source.repository.id}:${item.number}`;
      const previousWindow =
        context?.previousWindow === undefined ? undefined : new Set(context.previousWindow);
      // The window the next look compares against holds at most 256 ids, the
      // contract's bound: two pages of issues or five of pull requests.
      const lastPage = Math.floor(256 / GITHUB_OPENED_ITEMS_PAGE_SIZE[selected.kind]);
      const items: GithubOpenedItem[] = [];
      let atLimit = false;
      for (let page = 1; page <= lastPage; page += 1) {
        if (pollSignal.aborted || !source.current())
          return { kind: "unavailable", reason: "source-unavailable" };
        const result = await source.openedItems({ items: selected.kind, page });
        // A failed later page fails the look, so the previous window stays
        // and the next look starts over from page 1.
        if (result.kind !== "opened-items")
          return {
            kind: "unavailable",
            reason: "source-unavailable",
            ...(result.kind === "refused" && result.retryAfterSeconds !== undefined
              ? { retryAfterSeconds: result.retryAfterSeconds }
              : {}),
          };
        // An item opened while the pages were read pushes older ones down a
        // page, so one may show twice.
        const known = new Set(items.map((item) => item.number));
        items.push(...result.items.filter((item) => !known.has(item.number)));
        atLimit = result.atLimit;
        // The first look reads one page: it is a quiet baseline.
        if (previousWindow === undefined || !result.atLimit) break;
        if (result.items.some((item) => previousWindow.has(id(item)))) {
          atLimit = false;
          break;
        }
      }
      // GitHub numbers a repository's items in order, so a row older than the
      // whole previous window is not new: a deleted, transferred or hidden
      // newer item pulled it back into view. It is left out, so it never
      // starts a second run.
      const oldestBefore =
        previousWindow === undefined
          ? undefined
          : Math.min(
              ...[...previousWindow].flatMap((key) => {
                const number = Number(key.slice(`${source.repository.id}:`.length));
                return key.startsWith(`${source.repository.id}:`) && Number.isInteger(number)
                  ? [number]
                  : [];
              }),
            );
      const listed = items.filter(
        (item) =>
          oldestBefore === undefined ||
          !Number.isFinite(oldestBefore) ||
          item.number >= oldestBefore ||
          previousWindow?.has(id(item)) === true,
      );
      // Open or closed alike: an item opened and closed between two looks
      // still starts a run the first time it is seen.
      const events = listed
        .filter((item) => matches(item, selected))
        .map((item) => openedItemEvent(source, item, selected.holdOwnPullRequests));
      return {
        kind: "complete",
        events,
        // Still at the limit only when the last page read did not reach the
        // previous window: more new items arrived than the window holds.
        window: { ids: listed.map(id), atLimit },
      };
    },
  };
}

/** What an agent asks of an opened-item trigger; on an edit, absent fields keep their value. */
export interface GithubOpenedItemRequest {
  /** `owner/name`. */
  readonly repository?: string;
  readonly items?: GithubOpenedItemKind;
  readonly labels?: ReadonlyArray<string>;
  readonly titleText?: string;
  readonly holdOwnPullRequests?: boolean;
  readonly openedBy?: ReadonlyArray<string>;
  /** The numeric account id; needed only when more than one GitHub account is connected. */
  readonly githubAccount?: string;
}

export type GithubOpenedItemTrigger =
  | {
      readonly status: "ok";
      readonly integrationId: string;
      readonly sourceId: string;
      readonly filters: Readonly<Record<string, string>>;
    }
  | { readonly status: "refused"; readonly message: string };

/** The routine trigger's own filter limit, which a joined list must fit. */
const FILTER_VALUE_MAX = 256;

/**
 * Builds an opened-item trigger for an agent, or edits one, in this adapter's
 * own filter vocabulary, so no other server code learns it. The account is
 * one of the person's connected GitHub accounts; binding the repository
 * through the broker, which proves the account can read it, is the caller's
 * next step.
 */
export function githubOpenedItemTriggers(signIns: () => GithubSignIns | undefined): {
  readonly owns: (trigger: AutomationIntegrationEventTrigger) => boolean;
  readonly build: (
    request: GithubOpenedItemRequest,
    current?: AutomationIntegrationEventTrigger,
  ) => Promise<GithubOpenedItemTrigger>;
} {
  const owns = (trigger: AutomationIntegrationEventTrigger) =>
    trigger.sourceId.endsWith(OPENED_SOURCE_SUFFIX);
  const refused = (message: string) => ({ status: "refused", message }) as const;
  return {
    owns,
    build: async (request, current) => {
      const previous = current === undefined ? undefined : openedSelection(current.filters);
      if (current !== undefined && (!owns(current) || previous === undefined))
        return refused(
          "Only a routine on newly opened GitHub issues or pull requests takes these fields.",
        );
      let owner = previous?.owner;
      let name = previous?.name;
      if (request.repository !== undefined) {
        const parts = request.repository.trim().split("/");
        if (parts.length !== 2 || parts.some((part) => part.trim() === ""))
          return refused("repository is the GitHub owner and name, as owner/name.");
        [owner, name] = parts.map((part) => part.trim());
      }
      const kind = request.items ?? previous?.kind;
      if (owner === undefined || name === undefined || kind === undefined)
        return refused(
          'A GitHub opened-item routine needs repository (owner/name) and items ("issues" or "pull-requests").',
        );
      const labels =
        request.labels === undefined
          ? (previous?.labels ?? [])
          : [...new Set(request.labels.map((label) => label.trim()).filter(Boolean))];
      if (labels.some((label) => label.includes(",")))
        return refused("A label name cannot contain a comma.");
      const openedBy =
        request.openedBy === undefined
          ? (previous?.openedBy ?? [])
          : [...new Set(request.openedBy.map((login) => login.trim()).filter(Boolean))];
      if (openedBy.some((login) => !LOGIN.test(login)))
        return refused("openedBy lists GitHub logins, such as octocat or dependabot[bot].");
      const title = request.titleText?.trim() ?? previous?.title ?? "";
      const filters: Record<string, string> = { owner, repository: name, kind };
      if (labels.length > 0) filters.labels = labels.join(", ");
      if (title !== "") filters.title = title;
      if (openedBy.length > 0) filters["opened-by"] = openedBy.join(", ");
      if (request.holdOwnPullRequests ?? previous?.holdOwnPullRequests ?? false)
        filters["hold-own-pull-requests"] = "yes";
      if (Object.values(filters).some((value) => value.length > FILTER_VALUE_MAX))
        return refused(
          `Each of repository, labels, titleText and openedBy fits in ${FILTER_VALUE_MAX} characters.`,
        );
      if (current !== undefined && request.githubAccount === undefined)
        return {
          status: "ok",
          integrationId: current.integrationId,
          sourceId: current.sourceId,
          filters,
        };
      const connections = ((await signIns()?.githubActionsConnections()) ?? []).slice(
        0,
        MAX_CONNECTIONS,
      );
      const chosen =
        request.githubAccount === undefined
          ? connections
          : connections.filter((connection) => connection.account === request.githubAccount);
      const only = chosen[0];
      if (only === undefined)
        return refused(
          request.githubAccount === undefined
            ? "No GitHub account is connected on this computer. The person connects one in Settings first."
            : `No connected GitHub account has the id ${request.githubAccount}.`,
        );
      if (chosen.length > 1)
        return refused(
          `More than one GitHub account is connected; pass githubAccount, one of ${chosen.map((connection) => connection.account).join(", ")}.`,
        );
      return {
        status: "ok",
        integrationId: only.extensionId,
        sourceId: `${only.componentId}${OPENED_SOURCE_SUFFIX}`,
        filters,
      };
    },
  };
}

/** The integration adapter alone knows the broker's repository/run metadata vocabulary. */
export function githubRoutineEventSources(
  signIns: () => GithubSignIns | undefined,
): IntegrationEventSourceProvider {
  return {
    choices: async () =>
      ((await signIns()?.githubActionsConnections()) ?? [])
        .slice(0, MAX_CONNECTIONS)
        .flatMap((connection) => [
          {
            integrationId: connection.extensionId,
            sourceId: connection.componentId,
            label: connection.label,
            fields: [
              { id: "owner", label: "Repository owner", required: true },
              { id: "repository", label: "Repository name", required: true },
              { id: "workflow", label: "Workflow number (optional)", required: false },
              { id: "branch", label: "Branch (optional)", required: false },
              {
                id: "conclusions",
                label: "Conclusions (comma separated, optional)",
                required: false,
                placeholder: "failure, timed_out",
              },
            ],
          },
          {
            integrationId: connection.extensionId,
            sourceId: `${connection.componentId}${OPENED_SOURCE_SUFFIX}`,
            label: `GitHub newly opened issues and pull requests (account ${connection.account})`,
            readsBack: true as const,
            fields: [
              { id: "owner", label: "Repository owner", required: true },
              { id: "repository", label: "Repository name", required: true },
              {
                id: "kind",
                label: "Watch issues or pull-requests",
                required: true,
                placeholder: "issues",
                options: [
                  { value: "issues", label: "Issues" },
                  { value: "pull-requests", label: "Pull requests" },
                ],
              },
              {
                id: "labels",
                label: "Labels the item must all carry (comma separated, optional)",
                required: false,
                placeholder: "bug, triage",
              },
              { id: "title", label: "Title contains (optional)", required: false },
              {
                id: "opened-by",
                label: "Opened by (GitHub logins, comma separated, optional)",
                required: false,
              },
              {
                id: "hold-own-pull-requests",
                label: "Hold this routine's own pull requests for review (yes to turn on)",
                required: false,
                options: [{ value: "yes", label: "Hold them" }],
              },
            ],
          },
        ]),
    bind: async (selection, signal) => {
      if (signal.aborted) return undefined;
      if (selection.sourceId.endsWith(OPENED_SOURCE_SUFFIX))
        return bindOpenedItems(signIns(), signIns, selection, signal);
      if (
        Object.keys(selection.filters).some(
          (key) => !["owner", "repository", "workflow", "branch", "conclusions"].includes(key),
        )
      )
        return undefined;
      const workflow = selection.filters.workflow?.trim();
      if (workflow !== undefined && workflow !== "" && !/^[1-9]\d{0,14}$/.test(workflow))
        return undefined;
      const conclusions = (selection.filters.conclusions ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .sort();
      if (
        conclusions.some(
          (part) =>
            ![
              "success",
              "failure",
              "neutral",
              "cancelled",
              "skipped",
              "timed_out",
              "action_required",
              "stale",
              "startup_failure",
            ].includes(part),
        )
      )
        return undefined;
      const host = signIns();
      const source = await host?.bindGithubActionsSource(
        selection.integrationId,
        selection.sourceId,
        {
          owner: selection.filters.owner?.trim() ?? "",
          name: selection.filters.repository?.trim() ?? "",
        },
      );
      if (source === undefined || signal.aborted || !source.current()) return undefined;
      const branch = selection.filters.branch?.trim();
      const identity = createHash("sha256")
        .update(
          JSON.stringify([
            selection.integrationId,
            selection.sourceId,
            source.accountId,
            source.repository,
            workflow ?? "",
            branch ?? "",
            conclusions,
          ]),
        )
        .digest("hex");
      if (selection.sourceIdentity !== undefined && selection.sourceIdentity !== identity)
        return undefined;
      return {
        identity,
        label: `Recent completed CI in ${source.repository.owner}/${source.repository.name} (latest 100)`,
        semantics: "append",
        current: () => signIns() === host && source.current(),
        read: async (pollSignal) => {
          const events: AutomationIntegrationEvent[] = [];
          if (pollSignal.aborted || !source.current())
            return { kind: "unavailable", reason: "source-unavailable" };
          const result = await source.runs({
            page: 1,
            ...(workflow === undefined || workflow === "" ? {} : { workflowId: Number(workflow) }),
            ...(branch === undefined || branch === "" ? {} : { branch }),
          });
          if (result.kind !== "page")
            return {
              kind: "unavailable",
              reason: "source-unavailable",
              ...(result.kind === "refused" && result.retryAfterSeconds !== undefined
                ? { retryAfterSeconds: result.retryAfterSeconds }
                : {}),
            };
          for (const run of result.runs) {
            if (conclusions.length > 0 && !conclusions.includes(run.conclusion)) continue;
            events.push({
              id: `${source.repository.id}:${run.id}:${run.attempt}`,
              label: `CI ${run.id}, attempt ${run.attempt}: ${run.conclusion}`,
              // GitHub gives times to the second; the routine contract wants milliseconds.
              occurredAt: new Date(run.updatedAt).toISOString() as UtcTimestamp,
              url: run.url,
              data: JSON.stringify({
                repository: `${source.repository.owner}/${source.repository.name}`,
                workflowId: run.workflowId,
                runId: run.id,
                attempt: run.attempt,
                headSha: run.headSha,
                branch: run.branch,
                conclusion: run.conclusion,
              }),
              routineOutput: run.branch?.startsWith("automation/") === true,
            });
          }
          if (events.length > 256) return { kind: "unavailable", reason: "source-limit" };
          return {
            kind: "complete",
            events,
            window: {
              ids: result.runs.map((run) => `${source.repository.id}:${run.id}:${run.attempt}`),
              atLimit: result.runs.length >= 100 || result.nextPage !== undefined,
            },
          };
        },
      };
    },
  };
}
