import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { decodeProjectId, type EventActor, type WindowId } from "@octant/contracts";
import {
  decodeGitHandoverRecord,
  type GitHandoverRecord,
  type PersonalMoveCommand,
  type PersonalMoveReply,
  type PersonalMoveRequest,
  type PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";
import { projectExtraFolderRoots } from "@octant/domain";
import type { CheckoutThreadService } from "../checkout/checkoutThreadService";
import {
  fetchHandover,
  handoverBranch,
  handoverDigest,
  handoverIdentity,
  handoverOrigin,
  publishHandover,
} from "../checkout/gitHandoverBranch";
import { cleanMoveCheckout } from "../checkout/managedWorktreeNodePorts";
import { writeFolderlessContent } from "../persistence/folderlessThreadProjection";
import type { PersistenceService } from "../persistence/persistenceService";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import { deterministicUuid } from "../deterministicUuid";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { movePreflightMessage, portableText, shareableProjectName } from "./movePreflight";
import type { managedMoveCommand, moveProvider } from "./personalCheckoutMoves";
import type { personalMoveHistory } from "./personalMoveHistory";
import { readMoveCheckout } from "./moveThread";

const aggregateType = "personal-git-handover";
const refused = (message: string): PersonalMoveResult => ({ status: "refused", message });
type Notice = Extract<PersonalMoveRequest, { kind: "handover" }>;
type Source = Extract<PersonalMoveCommand, { kind: "preview-handover" | "publish-handover" }>;
type Inbox = Extract<PersonalMoveCommand, { kind: "list-handovers" | "continue-handover" }>;

export function gitHandovers(options: {
  readonly persistence: PersistenceService;
  readonly service: CheckoutThreadService;
  readonly history: ReturnType<typeof personalMoveHistory>;
  readonly provider: () => ReturnType<typeof moveProvider>;
  readonly managedMoveCommand: typeof managedMoveCommand;
}) {
  const { persistence, service } = options;
  const { journal, connection } = persistence;
  const read = (aggregateId: string) => {
    const event = journal.latestAggregateEvent({ aggregateType, aggregateId });
    return event && decodeGitHandoverRecord(event.payload);
  };
  const record = (payload: GitHandoverRecord, actor: EventActor) => {
    journal.append({
      aggregate: { aggregateType, aggregateId: payload.handoverId },
      expectedVersion: payload.threadId ? 1 : 0,
      events: [
        {
          eventId: randomUUID(),
          eventName: "thread.git-handover@1",
          eventVersion: 1,
          actor,
          occurredAt: new Date().toISOString(),
          correlationId: randomUUID(),
          payload,
        },
      ],
    });
  };
  const receiving = new Set<string>();
  const currentProject = (projectId: string) => {
    const project = persistence.readProject(decodeProjectId(projectId));
    if (
      project?.type === THREAD_ROUTE.checkout &&
      project.lifecycle === "active" &&
      shareableProjectName(project.name) &&
      !projectExtraFolderRoots(project).length
    )
      return project;
  };
  return {
    receive(
      { kind: _, ...notice }: Notice,
      source: string,
      destination: string,
      receiveVersion: number,
      actor: EventActor,
    ): PersonalMoveReply {
      const prior = read(notice.handoverId);
      if (
        prior &&
        (prior.source !== source ||
          prior.receiveVersion !== receiveVersion ||
          prior.destination !== destination ||
          prior.repository !== notice.repository ||
          prior.plan !== notice.plan ||
          prior.commit !== notice.commit)
      )
        return { status: "refused" };
      if (!prior) record({ ...notice, source, destination, receiveVersion }, actor);
      return { status: "handover-received", handoverId: notice.handoverId };
    },
    async publish(
      command: Source,
      windowId: WindowId,
      version: number,
      authorizedAndIdle: (revision: number) => boolean,
      send: (notice: Notice) => Promise<PersonalMoveReply | undefined>,
    ): Promise<PersonalMoveResult> {
      const { threadId, destination, note } = command;
      const source = readMoveCheckout(connection, threadId);
      if (
        !source ||
        source.lifecycle !== "active" ||
        source.completedAt ||
        source.snooze ||
        source.coordinator ||
        source.coordinatorThreadId ||
        source.linkedCheckouts?.length ||
        source.profileId ||
        source.toolConstraints?.length ||
        source.workingFolderId ||
        source.profileContext ||
        !authorizedAndIdle(source.version)
      )
        return refused("Choose an idle, independent thread with one available checkout.");
      const current = () => authorizedAndIdle(source.version) && !threadMoveHeld(journal, threadId);
      if (!note.trim() || note !== note.trim() || !portableText(note) || note.includes("\0"))
        return refused("Remove sensitive text and private paths from the note.");
      const root = await service.moveRoot(windowId, source);
      if (!root || !current())
        return refused("Check the working folder and finish active work first.");
      const local = await cleanMoveCheckout(root, undefined, {
        paths: command.selectedUntracked ?? [],
      });
      if ("reason" in local) return refused(movePreflightMessage(local.reason));
      const origin = await handoverOrigin(root);
      const { head, repository } = local.checkout;
      const files = local.files ?? [];
      const selection = local.newFiles?.review;
      if (
        !origin ||
        handoverDigest(origin) !== repository ||
        !portableText(origin) ||
        files.some((f) => ![f.path, f.staged ?? "", f.unstaged ?? ""].every(portableText))
      )
        return refused("Check origin and remove sensitive text from the selected changes.");
      const identity = await handoverIdentity(
        root,
        persistence.readShellSettings()?.settings.userProfile,
      );
      if (!identity) return refused("Set your Git name and email before publishing a handover.");
      const review = handoverDigest(
        JSON.stringify([
          threadId,
          source.version,
          source.updatedAt,
          destination,
          version,
          local.checkout,
          files,
          selection,
          note,
          identity,
        ]),
      );
      const handoverId = deterministicUuid("git-handover:" + review);
      const branch = handoverBranch(handoverId);
      if (!current()) return refused("This thread changed. Review the handover again.");
      if (command.kind === "preview-handover")
        return {
          status: "handover-review",
          threadId,
          destination,
          note,
          review,
          branch,
          origin,
          head,
          paths: files.map((f) => f.path),
          untracked: selection?.untracked ?? [],
          selectedUntracked: selection?.selectedUntracked ?? [],
          excluded: selection?.excludedUntracked ?? 0,
        };
      if (command.review !== review)
        return refused("The selection, permissions or working files changed. Review again.");
      const saved = await publishHandover({
        root,
        origin,
        branch,
        head,
        files,
        note,
        current,
        ...identity,
        date: source.updatedAt,
      });
      if (!saved)
        return refused(
          "Check the Git identity and origin. The starting commit must already be a branch tip there. No push was attempted.",
        );
      const reply =
        saved.pushed && current()
          ? await send({
              kind: "handover",
              handoverId,
              commit: saved.commit,
              repository,
              plan: source.executionPolicy === "plan",
            })
          : undefined;
      return {
        status: "handover-saved",
        branch,
        ...saved,
        notified: reply?.status === "handover-received" && reply.handoverId === handoverId,
      };
    },
    async home(
      command: Inbox,
      actor: EventActor,
      self: string,
      sourceName: (notice: GitHandoverRecord) => string | undefined,
      current: () => boolean,
    ): Promise<PersonalMoveResult> {
      const unavailable = refused(
        "Check the link, matching Project, provider and published branch, then try again.",
      );
      if (command.kind === "list-handovers") {
        const heads = connection
          .prepare(
            "SELECT aggregate_id FROM event_journal WHERE stream=? GROUP BY aggregate_id HAVING MAX(aggregate_version)=1 ORDER BY MAX(global_sequence) DESC LIMIT 32",
          )
          .all(aggregateType) as readonly { readonly aggregate_id: string }[];
        const items = [];
        const origins = new Map<string, string | undefined>();
        for (const row of heads) {
          const notice = read(row.aggregate_id);
          if (!notice || notice.destination !== self || notice.threadId) continue;
          const from = sourceName(notice);
          if (!from) continue;
          const projects = [];
          let repository;
          for (const candidate of persistence.readProjects()) {
            const project = currentProject(candidate.id);
            const revision = project?.bindingHistory.at(-1);
            if (!project || !revision) continue;
            const root = project.binding.canonicalRoot;
            if (!origins.has(root)) origins.set(root, await handoverOrigin(root));
            const origin = origins.get(root);
            if (!origin || !portableText(origin) || handoverDigest(origin) !== notice.repository)
              continue;
            repository = origin;
            projects.push({
              projectId: project.id,
              bindingRevisionId: revision.revisionId,
              name: project.name,
            });
          }
          if (repository && sourceName(notice))
            items.push({
              handoverId: notice.handoverId,
              from,
              branch: handoverBranch(notice.handoverId),
              repository,
              projects,
            });
        }
        return current() ? { status: "handovers", items } : unavailable;
      }
      const { handoverId, projectChoice } = command;
      const notice = read(handoverId);
      if (
        !notice ||
        notice.destination !== self ||
        !sourceName(notice) ||
        receiving.has(handoverId)
      )
        return unavailable;
      const project = currentProject(projectChoice.projectId);
      if (!project || project.bindingHistory.at(-1)?.revisionId !== projectChoice.bindingRevisionId)
        return unavailable;
      if (notice.threadId) {
        const existing = readMoveCheckout(connection, notice.threadId);
        return existing?.projectId === project.id &&
          existing.bindingRevisionId === projectChoice.bindingRevisionId
          ? { status: "handover-started", threadId: notice.threadId }
          : unavailable;
      }
      receiving.add(handoverId);
      try {
        const settings = options.provider();
        const root = project.binding.canonicalRoot;
        const origin = await handoverOrigin(root);
        if (
          !settings ||
          !origin ||
          handoverDigest(origin) !== notice.repository ||
          !(await service.admitsMoveProject(project.id, settings.provider, settings.model))
        )
          return unavailable;
        const authorized = () => {
          const provider = options.provider();
          return (
            current() &&
            !!sourceName(notice) &&
            currentProject(project.id)?.version === project.version &&
            provider?.provider === settings.provider &&
            provider.model === settings.model &&
            provider.providerVersion === settings.providerVersion &&
            !read(handoverId)?.threadId
          );
        };
        const branch = handoverBranch(handoverId);
        const note = await fetchHandover(root, origin, branch, notice.commit, authorized);
        if (!note || note.length > 4096 || !portableText(note) || !authorized()) return unavailable;
        const threadId = randomUUID();
        const title = "Git handover · " + project.name.slice(0, 100);
        const checkout = {
          repository: notice.repository,
          branch,
          head: notice.commit,
          plan: notice.plan,
        };
        const start = options.managedMoveCommand(
          {
            ...settings,
            [THREAD_ROUTE.checkout]: {
              checkout,
              project: { ...projectChoice, name: project.name },
            },
          },
          threadId,
          title,
        );
        const assertCurrent = () => {
          if (!authorized()) throw Error("Handover changed.");
        };
        await service.execute(ROUTINE_HOST_SCOPE_ID, start, undefined, {
          inheritedMark: {
            sourceLabel: "moved-thread",
            contentReference: "git-handover-" + handoverId,
          },
          onCreationBoundary: assertCurrent,
          commitPersonalMove: (write) =>
            journal.transaction(() => {
              assertCurrent();
              write();
              const now = new Date().toISOString();
              const body = JSON.stringify({
                title,
                turns: [
                  {
                    userText: "Git handover note from " + branch + "\n\n" + note,
                    createdAt: now,
                    attempts: [
                      { modelId: "git-handover", responses: [], createdAt: now, updatedAt: now },
                    ],
                  },
                ],
              });
              const contentId = randomUUID();
              const digest = handoverDigest(body);
              writeFolderlessContent(connection, {
                contentId,
                threadId,
                role: "user",
                body,
                digest,
                byteLength: Buffer.byteLength(body),
              });
              options.history.record(threadId, contentId, digest);
              record({ ...notice, threadId }, actor);
            }),
        });
        return read(handoverId)?.threadId === threadId
          ? { status: "handover-started", threadId }
          : unavailable;
      } finally {
        receiving.delete(handoverId);
      }
    },
  };
}
