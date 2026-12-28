import { THREAD_ROUTE, MOVE_FIELD, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import { movedThreadBranchIntent } from "../checkout/leftoverCreationSweep";
import type { CodeOperationRuntime } from "../checkout/codeOperationRuntime";
import type { CodeOperationServiceOptions } from "../checkout/codeOperationService";
import type { WorktreePreparationService } from "../checkout/worktreePreparationService";
import { INCOMING_MOVE, moveHead, threadMoveHeld } from "../persistence/threadMoveOwnership";
import { basename, dirname } from "node:path";
import {
  decodeCheckoutThreadCommand,
  decodeThreadId,
  decodeProjectId,
  type Thread,
  type WindowId,
} from "@octant/contracts";
import { readMoveCheckout } from "./moveThread";
import {
  decodeMovedConversation,
  type MoveCheckout,
  type MoveProjectChoice,
  type MovePreflightIssue,
  type MoveRuleFile,
  type PersonalMove,
  type MovedConversation,
} from "@octant/contracts/thread-move-requests";
import { projectExtraFolderRoots } from "@octant/domain";
import { hasThreadCheckout } from "@octant/domain/thread-policy";
import type { CheckoutThreadService } from "../checkout/checkoutThreadService";
import { GitMutationPort } from "../checkout/gitMutationPort";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import { expandWorktreeLocation, isInsidePath } from "../checkout/managedWorktreeService";
import {
  movePreflightMessage,
  moveSpaceAvailable,
  journalEstimate,
  shareableProjectName,
} from "./movePreflight";
import { assessWorktreeLocation, cleanMoveCheckout } from "../checkout/managedWorktreeNodePorts";
import {
  moveFileModes,
  moveFileTrees,
  readMoveCommits,
  restoreMoveCommits,
  restoredInventory,
  restoredMoveFiles,
  type NewFileSelection,
} from "../checkout/moveWorkingChanges";
import type { PersistenceService } from "../persistence/persistenceService";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { ThreadExportService } from "../threadExportService";
import { moveCheckpointFiles } from "./moveCheckpoints";
import { gitHandovers } from "./gitHandovers";
import { moveAttachments } from "./moveAttachments";
import { personalMoveHistory } from "./personalMoveHistory";

export function managedMoveCommand(
  move: PersonalMove | Pick<PersonalMove, typeof THREAD_ROUTE.checkout | "model" | "provider">,
  destinationThreadId: string,
  title: string,
) {
  const checkoutTarget = move[THREAD_ROUTE.checkout];
  if (!checkoutTarget) throw new Error("Missing checkout.");
  const { project, checkout } = checkoutTarget;
  return decodeCheckoutThreadCommand({
    kind: THREAD_COMMAND.checkout.createManaged,
    threadId: destinationThreadId,
    projectId: project.projectId,
    bindingRevisionId: project.bindingRevisionId,
    title: title,
    providerInstanceId: move.provider,
    modelId: move.model,
    executionPolicy: checkout.plan ? "plan" : "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: movedThreadBranchIntent(destinationThreadId),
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

export function moveProvider(persistence: PersistenceService) {
  const model = persistence.readCheckoutSettings()?.settings.defaultModel;
  const instance = model && persistence.readProviderInstance(model.providerInstanceId);
  if (!model || !instance?.enabled) return;
  return {
    provider: model.providerInstanceId,
    providerName: instance.displayName,
    providerVersion: instance.version,
    model: model.modelId,
  };
}

function currentCheckoutTarget(persistence: PersistenceService, move: PersonalMove) {
  const checkoutTarget = move[THREAD_ROUTE.checkout];
  const settings = moveProvider(persistence);
  if (
    !checkoutTarget ||
    !settings ||
    settings.provider !== move.provider ||
    settings.model !== move.model
  )
    return false;
  const project = persistence.readProject(decodeProjectId(checkoutTarget.project.projectId));
  const versions = checkoutTarget.project.versions;
  return (
    project?.type === THREAD_ROUTE.checkout &&
    project.lifecycle === "active" &&
    (!move[MOVE_FIELD.continueCheckout] ||
      (versions !== undefined && !project.actions?.some((action) => action.preparesWorktrees))) &&
    (!versions ||
      (project.name === checkoutTarget.project.name &&
        project.version === versions.project &&
        settings.providerVersion === versions.provider)) &&
    project.bindingHistory.at(-1)?.revisionId === checkoutTarget.project.bindingRevisionId
  );
}

export async function inspectMovedCheckoutTurn(
  persistence: PersistenceService,
  preparation: Pick<WorktreePreparationService, "context" | "inspect">,
  {
    thread,
    checkout,
    root,
    operationId,
  }: Parameters<NonNullable<CodeOperationServiceOptions["inspectMovedTurn"]>>[0],
): Promise<(() => boolean) | undefined> {
  const active = moveHead(persistence.journal, INCOMING_MOVE, operationId)?.record;
  if (active?.phase !== "active") return;
  const { move, [MOVE_FIELD.checkoutStart]: checkoutStart } = active;
  const checkoutTarget = move[THREAD_ROUTE.checkout];
  if (
    active.destinationThreadId !== thread.id ||
    !active.move[MOVE_FIELD.continueCheckout] ||
    !checkoutTarget ||
    !checkoutStart ||
    checkout.kind !== "managed-worktree"
  )
    return;
  const { project, checkout: expected } = checkoutTarget;
  const branch = movedThreadBranchIntent(thread.id);
  const current = () => {
    const bound = readMoveCheckout(persistence.connection, thread.id);
    const local = persistence.readCodeCheckout(checkout.id);
    return (
      thread.version === checkoutStart.expectedVersion &&
      bound?.version === thread.version &&
      bound.lifecycle === "active" &&
      bound.strict === true &&
      !bound.autoApprove &&
      thread.strict === true &&
      !thread.autoApprove &&
      thread.executionPolicy === bound.executionPolicy &&
      bound.executionPolicy === (expected.plan ? "plan" : "approval-gated") &&
      bound.providerInstanceId === move.provider &&
      bound.modelId === move.model &&
      thread.providerInstanceId === move.provider &&
      thread.modelId === move.model &&
      bound.projectId === project.projectId &&
      bound.bindingRevisionId === project.bindingRevisionId &&
      bound.checkoutId === checkoutStart.checkoutId &&
      checkout.id === bound.checkoutId &&
      thread.checkoutId === checkout.id &&
      local?.kind === "managed-worktree" &&
      local.repositoryId === bound.repositoryId &&
      local.availability === "available" &&
      local.ownershipReceiptId === checkout.ownershipReceiptId &&
      local.head.kind === "branch" &&
      local.head.name === branch &&
      local.head.oid === expected.head &&
      !threadMoveHeld(persistence.journal, thread.id) &&
      currentCheckoutTarget(persistence, move)
    );
  };
  if (!current()) return;
  try {
    const context = await preparation.context({
      receiptId: checkout.ownershipReceiptId,
      threadId: thread.id,
      checkoutId: checkout.id,
      projectId: thread.projectId,
      root,
      executionPolicy: thread.executionPolicy,
      current,
    });
    if (!context || !context.recipeCurrent()) return;
    const setup = await preparation.inspect(context);
    if (setup.status !== "available" || setup.view.preparation !== undefined) return;
    // The journal alone cannot see a branch switch or edits made outside Octant.
    const restored = active.restoredInventory;
    const local = await cleanMoveCheckout(root, undefined, restored ? { restored } : undefined);
    if (
      "reason" in local ||
      local.checkout.branch !== branch ||
      local.checkout.repository !== expected.repository ||
      local.checkout.head !== expected.head
    )
      return;
    const previous = personalMoveHistory(persistence).read(thread.id, true);
    if (!previous) return;
    const commits =
      expected.commits && (await readMoveCommits(root, expected.commits.base, expected.head));
    if (expected.commits && commits?.length !== expected.commits.count) return;
    const conversation = decodeMovedConversation({
      ...(commits ? { commits } : {}),
      ...previous,
      title: thread.title,
      ...(local.files ? { files: local.files } : {}),
    });
    if (createHash("sha256").update(JSON.stringify(conversation)).digest("hex") !== move.digest)
      return;
    return context.current;
  } catch {
    return;
  }
}

export function personalCheckoutMoves(options: {
  readonly persistence: PersistenceService;
  readonly service: CheckoutThreadService;
  readonly fileWriter?: GitMutationPort;
  readonly exporter: Pick<ThreadExportService, "codeForMove">;
  readonly readRepositoryTestStatus?: CodeOperationRuntime["readRepositoryTestStatus"];
  readonly busy: (id: string) => boolean;
}) {
  const { persistence, service, busy, fileWriter = new GitMutationPort() } = options;
  const history = personalMoveHistory(persistence);
  const thread = (id: string) => readMoveCheckout(persistence.connection, id);
  const provider = () => moveProvider(persistence);
  const target = async (
    checkout: MoveCheckout,
    bytes: number,
    choice?: MoveProjectChoice,
    withFiles = false,
    offerContinuation = false,
    findBase = false,
  ) => {
    const settings = provider();
    if (!settings) return;
    const { providerVersion, ...configured } = settings;
    const matches = [];
    let issue: { reason: MovePreflightIssue; rule?: MoveRuleFile } | undefined;
    for (const project of persistence.readProjects()) {
      if (
        project.type !== THREAD_ROUTE.checkout ||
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
      const local = await cleanMoveCheckout(root, checkout, undefined, findBase);
      if ("reason" in local) {
        // An unrelated dirty copy must not hide a usable base in another Project.
        if (local.reason !== "origin" && issue?.reason !== "revision") {
          const rule = local.path && basename(local.path).toLowerCase();
          issue =
            rule === ".gitignore" || rule === ".gitattributes"
              ? { reason: local.reason, rule }
              : { reason: local.reason };
        }
        continue;
      }
      if (withFiles && !(await fileWriter.canRestoreWorkingTree(root))) {
        if (issue?.reason !== "revision") issue = { reason: "checkout" };
        continue;
      }
      const location = resolveWorktreeSettingsForProject(
        persistence.readCheckoutSettings()?.settings.worktrees,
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
        if (issue?.reason !== "revision") issue = { reason: "location" };
        continue;
      }
      matches.push({
        base: local.checkout.head,
        projectId: project.id,
        bindingRevisionId: revision.revisionId,
        name: project.name,
        ...(choice || withFiles || offerContinuation || checkout.commits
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
    if (matches.length === 1 && matches[0]) {
      const { base, ...project } = matches[0];
      if (findBase) return { base };
      const destination = persistence.readProject(project.projectId);
      const canContinue =
        offerContinuation &&
        destination?.type === THREAD_ROUTE.checkout &&
        !destination.actions?.some((action) => action.preparesWorktrees);
      return {
        ...configured,
        project,
        ...(canContinue ? { [MOVE_FIELD.canStartCheckout]: true as const } : {}),
      };
    }
    if (issue) return issue;
    if (!choice && !findBase) return { reason: "origin" as const };
  };
  const current = (move: PersonalMove) => currentCheckoutTarget(persistence, move);
  function idle(source: Thread) {
    if (!hasThreadCheckout(source) || busy(source.id)) return false;
    const activity = service.threadActivity(source.id);
    return (
      !activity.executing &&
      !activity.awaitingInput &&
      !persistence.readCodeFileReferences(source.id).some((file) => file.state === "saving") &&
      !persistence
        .readCheckoutRuntimeWorks(source.id)
        .some(({ work }) => ["running", "waiting", "ambiguous"].includes(work.state))
    );
  }
  return {
    handovers: gitHandovers({ persistence, service, provider, history, managedMoveCommand }),
    idle,
    target,
    provider,
    current,
    history,
    firstTurn(id: string) {
      const created = thread(id);
      if (created) return { expectedVersion: created.version, checkoutId: created.checkoutId };
    },
    async canReceiveFiles(move: PersonalMove, { files, commits }: MovedConversation) {
      const checkoutTarget = move[THREAD_ROUTE.checkout];
      if (!checkoutTarget || !current(move)) return false;
      const project = persistence.readProject(decodeProjectId(checkoutTarget.project.projectId));
      if (project?.type !== THREAD_ROUTE.checkout) return false;
      const { checkout } = checkoutTarget;
      const root = project.binding.canonicalRoot;
      if (files && !(await fileWriter.canRestoreWorkingTree(root))) return false;
      if (checkout.commits)
        return (
          !!checkoutTarget.project.versions &&
          commits?.length === checkout.commits.count &&
          restoreMoveCommits(root, checkout.commits.base, checkout.head, commits, files, false)
        );
      return !commits && !!files && !!(await moveFileModes(root, checkout.head, files));
    },
    async checkpointFingerprint(source: Thread, windowId: WindowId) {
      if (!hasThreadCheckout(source) || !idle(source) || source.markedDoneAt) return;
      const root = await service.moveRoot(windowId, source);
      const files = root && (await moveCheckpointFiles(root));
      return files ? { version: source.version, projectId: source.projectId, files } : undefined;
    },
    async authorized(id: string, windowId: WindowId) {
      await service.read(windowId, decodeThreadId(id));
    },
    async testVerdict(id: string, windowId: WindowId) {
      const source = thread(id);
      if (!source || !options.readRepositoryTestStatus) return;
      const { result } = await options.readRepositoryTestStatus(
        windowId,
        source.id,
        source.checkoutId,
      );
      if (result?.state === "completed") return result.verdict;
    },
    async allowsSummary(id: string) {
      const source = thread(id);
      return (
        !!source &&
        service.admitsMoveProject(source.projectId, source.providerInstanceId, source.modelId)
      );
    },
    async snapshot(
      source: Thread,
      windowId: WindowId,
      selection?: NewFileSelection,
      base?: string,
    ) {
      if (
        !hasThreadCheckout(source) ||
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
        !idle(source)
      )
        return {
          error:
            "Only independent threads can move. Finish pending work, resolve approvals and close terminals first.",
        } as const;
      const root = await service.moveRoot(windowId, source);
      if (!root) return { error: "Choose a thread with its own available checkout." } as const;
      const local = await cleanMoveCheckout(root, undefined, selection);
      if ("reason" in local) return { error: movePreflightMessage(local.reason) } as const;
      const { exported, turns: localTurns } = await options.exporter.codeForMove(
        windowId,
        source.id,
      );
      const latest = thread(source.id);
      if (
        exported.kind !== "exported" ||
        exported.bundle.evidence.attachments.length ||
        exported.bundle.omissions.some((row) => row.kind !== "bulk-outside-journal") ||
        latest?.version !== source.version ||
        !idle(latest)
      )
        return {
          error: "The complete text history of this thread could not be moved.",
        } as const;
      const entries = exported.bundle.transcript.entries;
      if (
        localTurns.length * 2 !== entries.length ||
        localTurns.some(
          (turn) =>
            turn.status !== "completed" || turn.steeredMessages?.length || turn.describedImages,
        )
      )
        return { error: "Each turn must be complete and contain only supported content." } as const;
      const previous = history.read(source.id);
      const turns = [...(previous?.turns ?? [])];
      const files = await moveAttachments(
        localTurns.map((t) => t.attachments),
        (f) => f.attachmentId,
        async (metadata) => ({
          metadata,
          bytes: await service.readAttachment(windowId, source.id, metadata),
        }),
        previous?.attachments,
      );
      if (files.error !== undefined) return { error: files.error } as const;
      for (let index = 0; index < entries.length; index += 2) {
        const user = entries[index];
        const answer = entries[index + 1];
        if (user?.role !== "user" || answer?.role !== "assistant")
          return {
            error: "Each message needs a completed reply before this thread can move.",
          } as const;
        turns.push({
          ...files.forTurn(index / 2),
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
      const commits = base ? await readMoveCommits(root, base, local.checkout.head) : undefined;
      if (base && !commits)
        return {
          error:
            "The destination needs the same commit or a direct ancestor with only unsigned, ordinary text commits in between. Nothing was pushed.",
        } as const;
      const checkout = {
        ...local.checkout,
        plan: source.executionPolicy === "plan",
        ...(base && commits ? { commits: { base, count: commits.length } } : {}),
      };
      return {
        revision: source.version,
        bundle: exported.bundle,
        artifactCount: exported.bundle.evidence.artifacts.length,
        sourceProjectId: source.projectId,
        checkout,
        checkoutBytes: local.bytes,
        ...(local.newFiles ? { newFiles: local.newFiles } : {}),
        upstream: { ahead: local.ahead, behind: local.behind },
        conversation: decodeMovedConversation({
          ...(commits ? { commits } : {}),
          title: source.title,
          turns,
          ...files.content,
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
      const checkoutTarget = move[THREAD_ROUTE.checkout];
      if (!checkoutTarget || !current(move) || !authorized())
        throw new Error("The thread move changed.");
      const project = persistence.readProject(decodeProjectId(checkoutTarget.project.projectId));
      if (project?.type !== THREAD_ROUTE.checkout) throw new Error("The thread move changed.");
      const expected = checkoutTarget.checkout;
      if (
        expected.commits &&
        (!conversation.commits ||
          !(await restoreMoveCommits(
            project.binding.canonicalRoot,
            expected.commits.base,
            expected.head,
            conversation.commits,
            conversation.files,
            true,
          )) ||
          !current(move) ||
          !authorized())
      )
        throw new Error("The thread history changed.");
      const movedFiles = conversation.files
        ? await moveFileTrees(
            project.binding.canonicalRoot,
            checkoutTarget.checkout.head,
            conversation.files,
          )
        : undefined;
      if (!current(move) || !authorized()) throw new Error("The thread move changed.");
      await service.execute(
        ROUTINE_HOST_SCOPE_ID,
        managedMoveCommand(move, destinationThreadId, conversation.title),
        undefined,
        {
          ...(movedFiles ? { movedFiles } : {}),
          async inspectMovedCheckout(root) {
            const restored = restoredInventory(conversation.files);
            const local = await cleanMoveCheckout(
              root,
              undefined,
              restored ? { restored } : undefined,
            );
            if (
              "reason" in local ||
              !authorized() ||
              !current(move) ||
              local.checkout.repository !== expected.repository ||
              local.checkout.head !== expected.head ||
              local.checkout.branch !== movedThreadBranchIntent(destinationThreadId)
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
            if (!current(move) || !authorized()) throw new Error("The thread move changed.");
          },
          commitPersonalMove: commit,
        },
      );
    },
  };
}
