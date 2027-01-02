import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import { lstat, realpath, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  THREAD_TERMINAL_SESSION_AGGREGATE,
  decodeProjectId,
  decodeFolderThreadCommand,
  decodeThreadId,
  type Thread,
  type WindowId,
  type ThreadId,
  type FolderProject,
  type FolderTurnState,
} from "@octant/contracts";
import {
  decodeMovedConversation,
  type MoveProjectChoice,
  type MoveFolderSource,
  type MovedConversation,
  type PersonalMove,
} from "@octant/contracts/thread-move-requests";
import { projectExtraFolderRoots } from "@octant/domain";
import { hasThreadCheckout, hasThreadFolder } from "@octant/domain/thread-policy";
import { readMoveThread } from "./moveThread";
import type { PersistenceService } from "../persistence/persistenceService";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { ThreadExportService } from "../threadExportService";
import type { FolderThreadProjection } from "../folder/folderThreadProjection";
import type { FolderThreadService } from "../folder/folderThreadService";
import {
  restoreScratchDocuments,
  scratchDocuments,
  validScratchDocuments,
} from "./scratchDocuments";
import { moveSpaceAvailable, shareableProjectName } from "./movePreflight";
import type { FolderTurnService } from "../folder/folderTurnService";
import { moveAttachments } from "./moveAttachments";
import { personalMoveHistory } from "./personalMoveHistory";
import { accountRunsThreads } from "../harness/octantHarnessSwitch";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const bindingDigest = (project: FolderProject, bindingRevisionId: string) =>
  digest(JSON.stringify([project.id, project.version, bindingRevisionId]));

async function exists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

// A folder Project may be nested in a checkout. Even a linked worktree's .git file counts.
async function plainFolder(root: string) {
  if ((await realpath(root)) !== root || !(await lstat(root)).isDirectory()) return false;
  for (let path = root; ; path = dirname(path)) {
    if (
      (await exists(join(path, ".git"))) ||
      ((await exists(join(path, "HEAD"))) && (await exists(join(path, "objects"))))
    )
      return false;
    if (path === dirname(path)) return true;
  }
}

function compatible(project: FolderProject) {
  return (
    project.lifecycle === "active" &&
    (!project.origin || project.origin === "scratch") &&
    !projectExtraFolderRoots(project).length &&
    shareableProjectName(project.name)
  );
}

function portableTurn(turn: FolderTurnState) {
  return (
    turn.status === "completed" &&
    !turn.attachments?.some((file) => file.source) &&
    !turn.describedImages &&
    !turn.wroteFiles?.truncated &&
    !turn.inputReceipt &&
    !turn.failure &&
    !turn.carriedFrom &&
    !turn.externalInput &&
    !turn.delivery &&
    !turn.steeredMessages &&
    !turn.steeredResults &&
    !turn.steeredQuestions &&
    !turn.sideChatReturns &&
    !turn.toolSteps?.length &&
    !turn.toolStepsTruncated &&
    !turn.tasks?.length &&
    !turn.extensionSelections?.length &&
    !turn.trackerMentions &&
    !turn.threadMentionIds &&
    !turn.childObservations
  );
}

export function folderMoveCommand(move: PersonalMove, threadId: string, title: string) {
  const folderTarget = move.folder;
  if (!folderTarget) throw new Error("Missing Project.");
  const { project, source } = folderTarget;
  return decodeFolderThreadCommand({
    kind: THREAD_COMMAND.folder.create,
    threadId,
    projectId: project.projectId,
    bindingRevisionId: project.bindingRevisionId,
    hostId: "local",
    title,
    providerInstanceId: move.provider,
    modelId: move.model,
    access: source.plan ? "plan" : "ask-first",
    strict: true,
  });
}

export function personalFolderMoves(options: {
  readonly persistence: PersistenceService;
  readonly service: FolderThreadService;
  readonly projection: FolderThreadProjection;
  readonly turnProjection: {
    readonly listForThread: (id: ThreadId) => ReadonlyArray<FolderTurnState>;
  };
  readonly exporter: Pick<ThreadExportService, "exportThread">;
  readonly readAttachment: FolderTurnService["readAttachment"];
  readonly busy: (id: ThreadId) => boolean;
}) {
  const { persistence, projection, turnProjection, service, busy } = options;
  const history = personalMoveHistory(persistence);
  function folderThread(id: string) {
    const source = readMoveThread(persistence.connection, id);
    if (source && hasThreadFolder(source) && !hasThreadCheckout(source)) return source;
  }
  function match(source: MoveFolderSource, project: FolderProject) {
    if (!compatible(project)) return;
    if (source.scratch) {
      if (project.origin !== "scratch" || project.version !== 1) return;
    } else if (project.origin || digest(project.name) !== source.nameDigest) return;
    const revision = project.bindingHistory.at(-1);
    const settings = projection.settings();
    const model = settings?.defaultModelId;
    const provider = settings?.defaultProviderInstanceId
      ? persistence.readProviderInstance(settings.defaultProviderInstanceId)
      : undefined;
    if (!revision || !model || !provider || !accountRunsThreads(persistence, provider)) return;
    return { project, revision, provider, model };
  }
  function current(move: PersonalMove, createdId?: string) {
    const folderTarget = move.folder;
    if (!folderTarget) return false;
    const { project } = folderTarget;
    const bound = persistence.readProject(decodeProjectId(project.projectId));
    if (bound?.type !== THREAD_ROUTE.folder) return false;
    if (
      folderTarget.source.scratch &&
      projection.list().some((t) => t.projectId === bound.id && t.id !== createdId)
    )
      return false;
    const target = match(folderTarget.source, bound);
    return Boolean(
      target &&
      target.project.id === project.projectId &&
      target.project.name === project.name &&
      target.project.version === project.version &&
      target.revision.revisionId === project.bindingRevisionId &&
      target.provider.id === move.provider &&
      target.provider.version === project.providerVersion &&
      target.model === move.model,
    );
  }
  function idle(source: Thread) {
    return (
      hasThreadFolder(source) &&
      !hasThreadCheckout(source) &&
      !busy(source.id) &&
      !persistence.journal.latestAggregateEvent({
        aggregateType: THREAD_TERMINAL_SESSION_AGGREGATE,
        aggregateId: source.id,
      }) &&
      !persistence.journal.latestAggregateEvent({
        aggregateType: "thread-moved-history",
        aggregateId: source.id,
      }) &&
      service.idleForMove(source.id) &&
      turnProjection.listForThread(source.id).every(portableTurn)
    );
  }
  return {
    history,
    idle,
    current,
    checkpointFingerprint(source: Thread) {
      return source.projectId && idle(source)
        ? { version: source.version, projectId: source.projectId }
        : undefined;
    },
    authorized: (id: string, windowId: WindowId) =>
      service.authorizeMove(windowId, decodeThreadId(id)),
    async scratchUnchanged(
      id: string,
      expected: MoveFolderSource,
      conversation: MovedConversation,
    ) {
      const source = folderThread(id);
      const project = source && persistence.readProject(source.projectId);
      if (
        !source?.bindingRevisionId ||
        project?.type !== THREAD_ROUTE.folder ||
        project.origin !== "scratch" ||
        bindingDigest(project, source.bindingRevisionId) !== expected.bindingDigest
      )
        return false;
      const current = await scratchDocuments(project.binding.canonicalRoot);
      const files = conversation.files ?? [];
      return (
        current?.files.length === files.length &&
        current.files.every(
          (file, i) => file.path === files[i]?.path && file.unstaged === files[i]?.unstaged,
        ) &&
        persistence.readProject(project.id)?.version === project.version
      );
    },
    canReceiveDocuments(move: PersonalMove, conversation: MovedConversation) {
      const folderTarget = move.folder;
      if (!folderTarget?.source.scratch || conversation.commits || !conversation.files)
        return false;
      const project = persistence.readProject(decodeProjectId(folderTarget.project.projectId));
      return (
        project?.type === THREAD_ROUTE.folder &&
        project.origin === "scratch" &&
        validScratchDocuments(project.binding.canonicalRoot, conversation.files)
      );
    },
    async target(
      source: MoveFolderSource,
      choice?: MoveProjectChoice,
      documentBytes = 0,
      resuming = false,
    ) {
      if (source.scratch && !choice) return;
      const matches = [];
      for (const project of persistence.readProjects()) {
        if (project.type !== THREAD_ROUTE.folder || (choice && project.id !== choice.projectId))
          continue;
        const candidate = match(source, project);
        if (!candidate || (choice && choice.bindingRevisionId !== candidate.revision.revisionId))
          continue;
        try {
          await service.admitsMoveProject(project.id, candidate.provider.id, candidate.model);
          const root = project.binding.canonicalRoot;
          if (!(await plainFolder(root))) continue;
          if (
            source.scratch &&
            (projection.list().some((t) => t.projectId === project.id) ||
              (!resuming && (await readdir(root)).length))
          )
            continue;
          if (documentBytes && !(await moveSpaceAvailable(root, documentBytes)))
            return { reason: "storage" as const };
          matches.push(candidate);
        } catch {
          // An unavailable folder or a refused Project is never offered.
          continue;
        }
      }
      if (matches.length > 1)
        return {
          projects: matches.map(({ project, revision }) => ({
            name: project.name,
            projectId: project.id,
            bindingRevisionId: revision.revisionId,
          })),
        };
      const found = matches[0];
      if (!found) return;
      const { project, provider, model, revision } = found;
      return {
        provider: provider.id,
        providerName: provider.displayName,
        model,
        folderProject: {
          name: project.name,
          projectId: project.id,
          bindingRevisionId: revision.revisionId,
          version: project.version,
          providerVersion: provider.version,
        },
      };
    },
    async allowsSummary(id: string) {
      const source = folderThread(id);
      if (!source) return false;
      await service.admitsMoveProject(source.projectId, source.providerInstanceId, source.modelId);
      return true;
    },
    async snapshot(source: Thread, windowId: WindowId) {
      if (
        !hasThreadFolder(source) ||
        hasThreadCheckout(source) ||
        source.lifecycle !== "active" ||
        source.snooze ||
        source.completedAt ||
        source.completionConfirmed ||
        source.completionEvidence ||
        source.forkedFrom ||
        source.coordinatorThreadId ||
        source.adoptedSession ||
        source.messageWake ||
        source.usageResume ||
        source.usageLimitHandoff ||
        source.documentDelivery ||
        source.workingFolderId ||
        (source.workingDirectory && source.workingDirectory !== ".") ||
        !idle(source)
      )
        return {
          error:
            "Finish outstanding work before moving a conversation without Project file changes.",
        } as const;
      const threadId = source.id;
      const project = persistence.readProject(source.projectId);
      if (
        project?.type !== THREAD_ROUTE.folder ||
        !source.bindingRevisionId ||
        !compatible(project) ||
        project.bindingHistory.at(-1)?.revisionId !== source.bindingRevisionId ||
        !(await plainFolder(project.binding.canonicalRoot))
      )
        return { error: "Choose a thread in a single local folder outside Git." } as const;
      const scratch = project.origin === "scratch";
      const documents = scratch ? await scratchDocuments(project.binding.canonicalRoot) : undefined;
      if (scratch && !documents)
        return {
          error:
            "The scratch folder contains a private, unreadable or unsupported item. Only ordinary text documents can move. Your work stays here.",
        } as const;
      const written = turnProjection
        .listForThread(threadId)
        .flatMap((t) => t.wroteFiles?.paths ?? []);
      const included = new Set(documents?.files.map((file) => file.path));
      if (written.some((path) => !included.has(path)))
        return {
          error:
            "A file changed by this thread cannot be included. Check the original folder before moving.",
        } as const;
      const exported = await options.exporter.exportThread(
        windowId,
        "local-window",
        { mode: THREAD_ROUTE.folder, threadId },
        { storedPrompts: true },
      );
      const localTurns = turnProjection.listForThread(threadId);
      const latest = folderThread(threadId);
      if (
        exported.kind !== "exported" ||
        exported.bundle.evidence.attachments.length ||
        exported.bundle.evidence.toolCalls?.length ||
        exported.bundle.evidence.citations.length ||
        exported.bundle.omissions.length ||
        exported.bundle.transcript.entries.length !== localTurns.length * 2 ||
        latest?.version !== source.version ||
        !idle(latest) ||
        persistence.readProject(project.id)?.version !== project.version
      )
        return {
          error: "This thread includes unsupported content or changed during review.",
        } as const;
      const previous = history.read(threadId);
      const turns = [...(previous?.turns ?? [])];
      const files = await moveAttachments(
        localTurns.map((t) => t.attachments),
        (f) => f.attachmentId,
        async (metadata) => ({
          metadata,
          bytes: await options.readAttachment(windowId, threadId, metadata),
        }),
        previous?.attachments,
      );
      if (files.error !== undefined) return { error: files.error } as const;
      for (const [index, turn] of localTurns.entries()) {
        const user = exported.bundle.transcript.entries[index * 2];
        const assistant = exported.bundle.transcript.entries[index * 2 + 1];
        if (
          turn.projectId !== project.id ||
          turn.authority.bindingRevisionId !== source.bindingRevisionId ||
          turn.authority.workingFolderId ||
          turn.authority.workingDirectory !== "." ||
          user?.role !== "user" ||
          assistant?.role !== "assistant" ||
          user.status !== "completed" ||
          assistant.status !== "completed" ||
          turn.prompt !== user.text ||
          (turn.response !== undefined && turn.response !== assistant.text)
        )
          return { error: "Only complete conversations with supported content can move." } as const;
        turns.push({
          ...files.forTurn(index),
          userText: user.text,
          createdAt: turn.acceptedAt,
          attempts: [
            {
              modelId: turn.authority.modelId,
              responses: [assistant.text],
              createdAt: turn.acceptedAt,
              updatedAt: turn.updatedAt,
            },
          ],
        });
      }
      return {
        bundle: exported.bundle,
        deliveryTarget: exported.bundle.evidence.completion?.deliveryTarget,
        artifactCount: exported.bundle.evidence.artifacts.length,
        sourceProjectId: project.id,
        revision: source.version,
        conversation: decodeMovedConversation({
          title: source.title,
          turns,
          ...files.content,
          ...(documents?.files.length ? { files: documents.files } : {}),
        }),
        ...(documents?.bytes ? { checkoutBytes: documents.bytes } : {}),
        folder: {
          ...(scratch ? { scratch: true as const } : {}),
          nameDigest: digest(scratch ? "No Project" : project.name),
          bindingDigest: bindingDigest(project, source.bindingRevisionId),
          plan: source.access === "plan",
        },
      };
    },
    async activate(
      move: PersonalMove,
      destinationThreadId: string,
      conversation: MovedConversation,
      authorized: () => boolean,
      commit: (write: () => void) => void,
    ) {
      const folderTarget = move.folder;
      if (!folderTarget || !current(move) || !authorized())
        throw new Error("The thread move changed.");
      if (folderTarget.source.scratch) {
        const project = persistence.readProject(decodeProjectId(folderTarget.project.projectId));
        if (
          project?.type !== THREAD_ROUTE.folder ||
          !(await restoreScratchDocuments(
            project.binding.canonicalRoot,
            conversation.files ?? [],
            authorized,
          )) ||
          !authorized()
        )
          throw Error("The scratch folder changed. Check its files and retry.");
      }
      const created = await service.execute(
        ROUTINE_HOST_SCOPE_ID,
        folderMoveCommand(move, destinationThreadId, conversation.title),
        {
          inheritedMark: {
            sourceLabel: "moved-thread",
            contentReference: "moved-thread-" + move.moveId,
          },
          commitPersonalMove: commit,
        },
      );
      if (
        "kind" in created &&
        created.kind === "thread-created" &&
        current(move, destinationThreadId) &&
        authorized() &&
        created.thread.strict === true &&
        created.thread.access === (folderTarget.source.plan ? "plan" : "ask-first") &&
        created.thread.providerInstanceId === move.provider &&
        created.thread.modelId === move.model &&
        !turnProjection.listForThread(created.thread.id).length
      )
        return created.thread.version;
      return undefined;
    },
  };
}
