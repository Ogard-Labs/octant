import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { readToolEnabledThreadWithoutFolder } from "../folderless/folderlessToolAuthority";
import {
  decodeThreadId,
  type ThreadId,
  decodeCheckoutThreadCommand,
  type CheckoutThreadCommand,
  type CheckoutThreadCommandResult,
  type ThreadWithoutFolder,
  type FolderlessThreadView,
  type FolderlessTurnId,
  type CodeOperationId,
  type ThreadWithCheckout,
  type EventEnvelope,
  type Project,
  type ProjectId,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import type { WindowId } from "@octant/contracts/shell";
import {
  folderlessTurnsThrough,
  defaultDeliveryBranchIntent,
  type CheckpointFolderlessThreadFacts,
  type CheckpointCheckoutThreadFacts,
} from "@octant/domain";
import type {
  ThreadCheckpointTextPort,
  ThreadCheckpointCheckoutPort,
} from "./threadCheckpointService";

export interface CheckpointTextPortDeps {
  readonly readThreadWithoutFolder: (threadId: ThreadId) => ThreadWithoutFolder | undefined;
  readonly readFolderlessThreadView: (threadId: ThreadId) => FolderlessThreadView | undefined;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly execute: (command: unknown) => Promise<unknown>;
}

/**
 * Chat's side of a checkpoint: the marked turn, and the branch that takes the
 * conversation up again from it.
 *
 * Restoring is the existing branch command, unchanged. Chat already knows how
 * to carry a conversation through one turn into a second thread without
 * touching the first, so a checkpoint restore adds a reason to call it rather
 * than a second way to do it.
 */
export function createCheckpointFolderlessPort(
  deps: CheckpointTextPortDeps,
): ThreadCheckpointTextPort {
  return {
    facts: (
      threadId: ThreadId,
      turnId: FolderlessTurnId,
    ): CheckpointFolderlessThreadFacts | undefined => {
      const thread = readToolEnabledThreadWithoutFolder(deps, threadId);
      if (thread === undefined) return undefined;
      const view = deps.readFolderlessThreadView(threadId);
      const project =
        thread.projectId === undefined ? undefined : deps.readProject(thread.projectId);
      return {
        mode: THREAD_ROUTE.text,
        threadId: String(thread.id),
        lifecycle: thread.lifecycle,
        // A revised turn is still journaled but is no longer part of the
        // conversation, and branching from it would show an exchange the user
        // has already replaced.
        carriesAnchor:
          view !== undefined && folderlessTurnsThrough(view.turns, turnId) !== undefined,
        ...(thread.projectId === undefined
          ? {}
          : {
              projectId: String(thread.projectId),
              projectAvailable: project?.lifecycle === "active",
            }),
      };
    },
    branch: async (input) => {
      const thread = readToolEnabledThreadWithoutFolder(deps, input.threadId);
      if (thread === undefined) return { status: "refused", reason: "thread-unavailable" };
      const result = await deps
        .execute({
          kind: THREAD_COMMAND.text.branch,
          threadId: input.threadId,
          expectedVersion: thread.version,
          turnId: input.turnId,
          title: input.title,
        })
        .catch(() => undefined);
      return isThreadCreated(result)
        ? { status: "created", threadId: decodeThreadId(result.thread.id) }
        : { status: "refused", reason: "restore-refused" };
    },
  };
}

export interface CheckpointCheckoutPortDeps {
  readonly readThreadWithCheckout: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  /** The first journaled frame of one Code operation, which starts its turn. */
  readonly readOperationStart: (operationId: CodeOperationId) => EventEnvelope | undefined;
  readonly execute: (
    authenticatedWindowId: WindowId,
    command: CheckoutThreadCommand,
  ) => Promise<CheckoutThreadCommandResult> | CheckoutThreadCommandResult;
  readonly uuid: () => string;
  readonly clock: () => string;
}

/**
 * Code's side of a checkpoint: the revision a marked turn ran on, and the new
 * thread that starts from it on its own managed worktree.
 *
 * The revision comes from the checkout snapshot Code already records before
 * every turn, so a checkpoint reads history rather than capturing anything new.
 * The restored thread starts approval-gated whatever the source thread holds —
 * a new thread has no approval receipt of its own — and takes a fresh delivery
 * branch so returning to a point never competes for the branch the original
 * work is still delivering on.
 */
export function createCheckpointCodePort(
  deps: CheckpointCheckoutPortDeps,
): ThreadCheckpointCheckoutPort {
  return {
    facts: (
      threadId: ThreadId,
      operationId: CodeOperationId,
    ): CheckpointCheckoutThreadFacts | undefined => {
      const thread = deps.readThreadWithCheckout(threadId);
      if (thread === undefined) return undefined;
      const project = deps.readProject(thread.projectId);
      const envelope = deps.readOperationStart(operationId);
      let carriesAnchor = false;
      let revision: string | undefined;
      if (envelope !== undefined) {
        try {
          const frame = decodeCodeOperationEventFrame(envelope.payload);
          carriesAnchor = String(frame.threadId) === String(threadId);
          if (carriesAnchor && frame.event.kind === "conversation-turn-started") {
            revision = frame.event.checkpoint?.head;
          }
        } catch {
          carriesAnchor = false;
        }
      }
      return {
        mode: THREAD_ROUTE.checkout,
        threadId: String(thread.id),
        lifecycle: thread.lifecycle,
        carriesAnchor,
        ...(revision === undefined ? {} : { revision }),
        projectId: String(thread.projectId),
        projectAvailable: project?.lifecycle === "active",
      };
    },
    restore: async (input) => {
      const source = deps.readThreadWithCheckout(input.sourceThreadId);
      if (source === undefined) return { status: "refused", reason: "thread-unavailable" };
      const threadId = decodeThreadId(deps.uuid());
      const confirmedAt = deps.clock();
      // A pending outcome proposal belongs to the thread it was raised on; the
      // new thread starts with the confirmed outcome and no open proposal.
      const { proposedOutcome: _pending, ...deliveryTarget } = source.deliveryTarget;
      let command: CheckoutThreadCommand;
      try {
        command = decodeCheckoutThreadCommand({
          kind: THREAD_COMMAND.checkout.createManaged,
          threadId,
          projectId: source.projectId,
          bindingRevisionId: source.bindingRevisionId,
          title: input.title,
          providerInstanceId: source.providerInstanceId,
          modelId: source.modelId,
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
          deliveryTarget: {
            ...deliveryTarget,
            branchIntent: defaultDeliveryBranchIntent(
              deliveryTarget.branchIntent,
              String(threadId).replace(/-/g, "").slice(0, 12),
            ),
            // The user asked for this thread now, and it delivers the same kind
            // of outcome the thread it came from was confirmed for. Nothing here
            // raises that outcome; only the branch it lands on is new.
            confirmedAt,
          },
          sourceBranch: deliveryTarget.branchIntent,
          startFromOrigin: false,
          sourceRevision: input.revision,
          forkedFrom: {
            threadId: input.sourceThreadId,
            throughOperationId: input.operationId,
          },
        });
      } catch {
        return { status: "refused", reason: "restore-refused" };
      }
      const result = await Promise.resolve(
        deps.execute(input.authenticatedWindowId, command),
      ).catch(() => undefined);
      return result?.kind === "managed-thread-created"
        ? { status: "created", threadId }
        : { status: "refused", reason: "restore-refused" };
    },
  };
}

function isThreadCreated(
  result: unknown,
): result is { readonly kind: "thread-created"; readonly thread: { readonly id: string } } {
  return (
    typeof result === "object" &&
    result !== null &&
    (result as { readonly kind?: unknown }).kind === "thread-created"
  );
}
