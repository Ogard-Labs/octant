import { dirname } from "node:path";
import {
  decodeCodeCommand,
  decodeCodeThreadId,
  decodeProjectId,
  type WindowId,
} from "@octant/contracts";
import {
  decodeMovedConversation,
  type MoveCheckout,
  type MoveProjectChoice,
  type MovePreflightIssue,
  type PersonalMove,
  type MovedConversation,
  type MovedFile,
} from "@octant/contracts/thread-move-requests";
import { projectExtraFolderRoots } from "@octant/domain";
import type { CodeService } from "../code/codeService";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import { expandWorktreeLocation, isInsidePath } from "../code/managedWorktreeService";
import {
  movePreflightMessage,
  moveSpaceAvailable,
  journalEstimate,
  shareableProjectName,
} from "./movePreflight";
import { assessWorktreeLocation, cleanMoveCheckout } from "../code/managedWorktreeNodePorts";
import { moveFileModes, moveFileTrees, restoredMoveFiles } from "../code/moveWorkingChanges";
import type { PersistenceService } from "../persistence/persistenceService";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { ThreadExportService } from "../threadExportService";
import { personalMoveHistory } from "./personalMoveHistory";

export function managedMoveCommand(move: PersonalMove, destinationThreadId: string, title: string) {
  if (!move.code) throw new Error("Missing Code checkout.");
  const { project, checkout } = move.code;
  return decodeCodeCommand({
    kind: "create-managed-code-thread",
    threadId: destinationThreadId,
    projectId: project.projectId,
    bindingRevisionId: project.bindingRevisionId,
    title: title,
    providerInstanceId: move.provider,
    modelId: move.model,
    executionPolicy: checkout.plan ? "plan" : "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "octant/move-" + destinationThreadId.slice(0, 12),
      remoteName: "origin",
      proposedBaseRepository: project.projectId,
      proposedBaseBranch: checkout.branch,
      outcomeKind: "local-implementation",
      confirmedAt: new Date().toISOString(),
    },
    sourceBranch: checkout.branch,
    startFromOrigin: false,
    sourceRevision: checkout.head,
  });
}

export function personalCodeMoves(options: {
  readonly persistence: PersistenceService;
  readonly service: CodeService;
  readonly exporter: Pick<ThreadExportService, "exportThread">;
  readonly busy: (id: string) => boolean;
}) {
  const { persistence, service, busy } = options;
  const history = personalMoveHistory(persistence);
  const thread = (id: string) => persistence.readCodeThread(decodeCodeThreadId(id));
  const provider = () => {
    const model = persistence.readCodeSettings()?.settings.defaultModel;
    const instance = model && persistence.readProviderInstance(model.providerInstanceId);
    if (!model || !instance?.enabled) return;
    return {
      provider: model.providerInstanceId,
      providerName: instance.displayName,
      providerVersion: instance.version,
      model: model.modelId,
    };
  };
  const target = async (
    checkout: MoveCheckout,
    bytes: number,
    choice?: MoveProjectChoice,
    withFiles = false,
  ) => {
    const settings = provider();
    if (!settings) return;
    const { providerVersion, ...configured } = settings;
    const matches = [];
    let issue: MovePreflightIssue | undefined;
    for (const project of persistence.readProjects()) {
      if (
        project.type !== "code" ||
        (choice && project.id !== choice.projectId) ||
        !shareableProjectName(project.name) ||
        project.lifecycle !== "active" ||
        projectExtraFolderRoots(project).length
      )
        continue;
      const revision = project.bindingHistory.at(-1);
      if (
        !revision ||
        (choice && choice.bindingRevisionId !== revision.revisionId) ||
        !(await service.admitsMoveProject(project.id, configured.provider, configured.model))
      )
        continue;
      const root = project.binding.canonicalRoot;
      const local = await cleanMoveCheckout(root, checkout);
      if ("reason" in local) {
        if (local.reason !== "origin") issue = local.reason;
        continue;
      }
      const location = resolveWorktreeSettingsForProject(
        persistence.readCodeSettings()?.settings.worktrees,
        project.id,
      ).location;
      const directory = location === undefined ? dirname(root) : expandWorktreeLocation(location);
      const base = directory ? await assessWorktreeLocation(directory) : undefined;
      if (
        !base ||
        (base.status !== "ready" && base.status !== "will-create") ||
        isInsidePath(base.resolvedPath, root) ||
        !(await moveSpaceAvailable(
          base.resolvedPath,
          local.bytes + journalEstimate(bytes),
          base.status === "will-create",
        ))
      ) {
        issue = "location";
        continue;
      }
      matches.push({
        projectId: project.id,
        bindingRevisionId: revision.revisionId,
        name: project.name,
        ...(choice || withFiles
          ? { versions: { project: project.version, provider: providerVersion } }
          : {}),
      });
    }
    if (matches.length > 1)
      return {
        projects: matches.map(({ name, projectId, bindingRevisionId }) => ({
          name,
          projectId,
          bindingRevisionId,
        })),
      };
    const project = matches[0];
    if (matches.length === 1 && project) return { ...configured, project };
    if (!matches.length && issue) return { reason: issue };
  };
  function current(move: PersonalMove) {
    const settings = provider();
    if (
      !move.code ||
      !settings ||
      settings.provider !== move.provider ||
      settings.model !== move.model
    )
      return false;
    const project = persistence.readProject(decodeProjectId(move.code.project.projectId));
    const versions = move.code.project.versions;
    return (
      project?.type === "code" &&
      project.lifecycle === "active" &&
      (!versions ||
        (project.name === move.code.project.name &&
          project.version === versions.project &&
          settings.providerVersion === versions.provider)) &&
      project.bindingHistory.at(-1)?.revisionId === move.code.project.bindingRevisionId
    );
  }
  function idle(id: string, revision: number) {
    const source = thread(id);
    if (!source || source.version !== revision || busy(id)) return false;
    const activity = service.threadActivity(source.id);
    return (
      !activity.executing &&
      !activity.awaitingInput &&
      !persistence.readCodeFileReferences(source.id).some((file) => file.state === "saving") &&
      !persistence
        .readCodeRuntimeWorks(source.id)
        .some(({ work }) => ["running", "waiting", "ambiguous"].includes(work.state))
    );
  }
  return {
    idle,
    target,
    provider,
    current,
    history,
    async canReceiveFiles(move: PersonalMove, files: readonly MovedFile[]) {
      if (!move.code || !current(move)) return false;
      const project = persistence.readProject(decodeProjectId(move.code.project.projectId));
      return (
        project?.type === "code" &&
        !!(await moveFileModes(project.binding.canonicalRoot, move.code.checkout.head, files))
      );
    },
    owns: (id: string) => thread(id) !== undefined,
    async authorized(id: string, windowId: WindowId) {
      await service.read(windowId, decodeCodeThreadId(id));
    },
    async snapshot(id: string, windowId: WindowId) {
      const source = thread(id);
      if (
        !source ||
        source.lifecycle !== "active" ||
        source.completedAt ||
        source.snooze ||
        source.usageResume ||
        source.coordinator ||
        source.coordinatorThreadId ||
        source.usageLimitHandoff ||
        source.documentDelivery ||
        source.forkedFrom ||
        source.workingFolderId ||
        source.linkedCheckouts?.length ||
        (source.workingDirectory && source.workingDirectory !== ".") ||
        source.profileId ||
        source.toolConstraints?.length ||
        source.profileContext ||
        !idle(id, source.version)
      )
        return {
          error: "Finish work, approvals and terminals before moving an independent Code thread.",
        } as const;
      const root = await service.moveRoot(windowId, source);
      if (!root) return { error: "Choose a Code thread with its own available checkout." } as const;
      const local = await cleanMoveCheckout(root);
      if ("reason" in local) return { error: movePreflightMessage(local.reason) } as const;
      const exported = await options.exporter.exportThread(windowId, "local-window", {
        mode: "code",
        threadId: id,
      });
      if (
        exported.kind !== "exported" ||
        exported.bundle.evidence.artifacts.length ||
        exported.bundle.evidence.attachments.length ||
        exported.bundle.omissions.some((row) => row.kind !== "bulk-outside-journal") ||
        !idle(id, source.version)
      )
        return {
          error: "The complete text history of this Code thread could not be moved.",
        } as const;
      const entries = exported.bundle.transcript.entries;
      const turns = [...(history.read(id) ?? [])];
      for (let index = 0; index < entries.length; index += 2) {
        const user = entries[index];
        const answer = entries[index + 1];
        if (user?.role !== "user" || answer?.role !== "assistant")
          return { error: "Only completed Code conversations can move." } as const;
        turns.push({
          userText: user.text,
          createdAt: user.occurredAt,
          attempts: [
            {
              modelId: source.modelId,
              responses: [answer.text],
              createdAt: user.occurredAt,
              updatedAt: answer.occurredAt,
            },
          ],
        });
      }
      const checkout = { ...local.checkout, plan: source.executionPolicy === "plan" };
      return {
        revision: source.version,
        checkout,
        upstream: { ahead: local.ahead, behind: local.behind },
        conversation: decodeMovedConversation({
          title: source.title,
          turns,
          ...(local.files ? { files: local.files } : {}),
        }),
      };
    },
    async activate(
      move: PersonalMove,
      destinationThreadId: string,
      conversation: MovedConversation,
      authorized: () => boolean,
      commit: (write: () => void) => void,
    ) {
      if (!move.code || !current(move) || !authorized()) throw new Error("Code move changed.");
      const project = persistence.readProject(decodeProjectId(move.code.project.projectId));
      if (project?.type !== "code") throw new Error("Code move changed.");
      const movedFiles = conversation.files
        ? await moveFileTrees(
            project.binding.canonicalRoot,
            move.code.checkout.head,
            conversation.files,
          )
        : undefined;
      if (!current(move) || !authorized()) throw new Error("Code move changed.");
      const expected = move.code.checkout;
      await service.execute(
        ROUTINE_HOST_SCOPE_ID,
        managedMoveCommand(move, destinationThreadId, conversation.title),
        undefined,
        {
          ...(movedFiles ? { movedFiles } : {}),
          async inspectMovedCheckout(root) {
            const local = await cleanMoveCheckout(root);
            if (
              "reason" in local ||
              !authorized() ||
              !current(move) ||
              local.checkout.repository !== expected.repository ||
              local.checkout.head !== expected.head ||
              local.checkout.branch !== "octant/move-" + destinationThreadId.slice(0, 12)
            )
              return "changed";
            if (!local.files) return movedFiles ? "clean" : "ready";
            if (
              !conversation.files ||
              !movedFiles ||
              JSON.stringify(local.files) !== JSON.stringify(conversation.files)
            )
              return "changed";
            return (await restoredMoveFiles(root, conversation.files, movedFiles.index))
              ? "ready"
              : "changed";
          },
          inheritedMark: {
            sourceLabel: "moved-thread",
            contentReference: "moved-thread-" + move.moveId,
          },
          onCreationBoundary: () => {
            if (!current(move) || !authorized()) throw new Error("Code move changed.");
          },
          commitPersonalMove: commit,
        },
      );
    },
  };
}
