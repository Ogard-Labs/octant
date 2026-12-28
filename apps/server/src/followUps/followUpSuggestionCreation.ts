import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeCheckoutThreadCommand,
  decodeThreadWithCheckout,
  decodeThreadId,
  type ThreadId,
  decodeWindowId,
  type CheckoutThreadCommand,
  type CheckoutThreadCommandResult,
  type ThreadWithCheckout,
  type HostId,
  type NativeHarnessFollowUpCreation,
  type NativeHarnessFollowUpSuggestion,
  type NativeHarnessFollowUpTarget,
  type Project,
  type ProjectId,
  type ThreadFollowUpSuggestions,
  type WindowId,
  type FolderThreadCommandResult,
} from "@octant/contracts";
import { defaultDeliveryBranchIntent } from "@octant/domain/code-worktree-source-policy";
import type { FolderlessThreadService } from "../folderless/folderlessThreadService";
import type { InheritedExternalContentMark } from "../context/inheritedExternalContentMark";

export type FollowUpCreationOutcome =
  | {
      readonly kind: "created";
      readonly created: NativeHarnessFollowUpCreation;
      /**
       * False when the thread exists but on its default model, because the
       * suggesting one could not carry over; nothing may be sent for the
       * person to a model they did not see.
       */
      readonly onSuggestingModel: boolean;
    }
  | { readonly kind: "refused"; readonly message: string };

/** The thread a follow-up came from, and the model that offered it. */
export type FollowUpOrigin = Pick<
  ThreadFollowUpSuggestions,
  "threadId" | "mode" | "projectId" | "suggestedBy"
>;

export interface FollowUpCreationDependencies {
  readonly [THREAD_ROUTE.text]: Pick<FolderlessThreadService, "execute">;
  readonly [THREAD_ROUTE.folder]: {
    readonly execute: (
      windowId: WindowId,
      input: unknown,
      executionContext?: { readonly inheritedMark?: InheritedExternalContentMark },
    ) => Promise<FolderThreadCommandResult> | FolderThreadCommandResult;
  };
  readonly [THREAD_ROUTE.checkout]:
    | {
        readonly execute: (
          windowId: WindowId,
          command: CheckoutThreadCommand,
          signal?: AbortSignal,
          executionContext?: { readonly inheritedMark?: InheritedExternalContentMark },
        ) => Promise<CheckoutThreadCommandResult> | CheckoutThreadCommandResult;
      }
    | undefined;
  /** Whether a thread is marked as having taken in outside content, as its mark reads now. */
  readonly isMarkedWithOutsideContent: (threadId: string) => boolean;
  readonly readThreadWithCheckout: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly hostId: HostId;
  readonly uuid: () => string;
  readonly clock: () => string;
}

/**
 * Creates the thread a confirmed follow-up names through the same creation
 * command the composer would send, on the window that confirmed it, so the
 * thread lands with ordinary authority and shows up everywhere a thread
 * does. This function only creates the thread; activation decides whether to
 * send its standalone prompt on the suggesting model or leave it in the new
 * thread's composer. A new thread
 * runs on the model that suggested it, so a harness thread's follow-up stays
 * on the harness and a Claude or Codex thread's stays on that runtime; a Code
 * thread starts approval-gated, because Full access is remembered per thread
 * and nobody remembered it for this one.
 *
 * The follow-up's title and prompt were written by an agent on the thread it
 * came from, so a thread made from a marked thread starts marked
 * (`inheritedMarkFor`), journaled with its creation.
 */
export async function createFollowUp(
  dependencies: FollowUpCreationDependencies,
  input: {
    readonly windowId: string;
    readonly view: FollowUpOrigin;
    readonly creation: NativeHarnessFollowUpCreation;
  },
): Promise<FollowUpCreationOutcome> {
  const { creation, view } = input;
  const lead = view.suggestedBy;
  try {
    if (creation.kind === "same-thread")
      return { kind: "created", created: creation, onSuggestingModel: true };
    const windowId = decodeWindowId(input.windowId);
    if (creation.kind === "new-worktree") {
      return await createCheckoutThread(dependencies, {
        windowId,
        view,
        creation,
        placement: "worktree",
      });
    }
    if (creation.mode === THREAD_ROUTE.checkout) {
      return await createCheckoutThread(dependencies, {
        windowId,
        view,
        creation,
        placement: "checkout",
      });
    }
    if (creation.mode === THREAD_ROUTE.folder) {
      if (creation.projectId === undefined) {
        return refused("Choose a Project for this follow-up.");
      }
      const project = dependencies.readProject(creation.projectId);
      const binding =
        project !== undefined && "bindingHistory" in project
          ? project.bindingHistory.at(-1)
          : undefined;
      if (binding === undefined) return refused("The Project is unavailable.");
      const threadId = dependencies.uuid();
      const result = await dependencies[THREAD_ROUTE.folder].execute(
        windowId,
        {
          kind: THREAD_COMMAND.folder.create,
          threadId,
          projectId: creation.projectId,
          title: creation.title,
          providerInstanceId: lead.providerInstanceId,
          modelId: lead.modelId,
          hostId: "local",
          bindingRevisionId: binding.revisionId,
        },
        inheritedMarkFor(dependencies, view, threadId),
      );
      if (!("kind" in result) || result.kind !== "thread-created") {
        return refused("The host did not create the thread.");
      }
      return { kind: "created", created: { ...creation, threadId }, onSuggestingModel: true };
    }
    const threadId = dependencies.uuid();
    const result = await dependencies[THREAD_ROUTE.text].execute(
      {
        kind: THREAD_COMMAND.text.create,
        hostId: dependencies.hostId,
        threadId,
        title: creation.title,
        ...(creation.projectId === undefined ? {} : { projectId: creation.projectId }),
      },
      inheritedMarkFor(dependencies, view, threadId),
    );
    if (result.kind !== "thread-created") return refused("The host did not create the thread.");
    // The suggesting model carries over. A provider the new thread cannot
    // take leaves it on its default, still created, and says so.
    const alreadyOnModel =
      String(result.thread.providerInstanceId) === String(lead.providerInstanceId) &&
      String(result.thread.modelId) === String(lead.modelId);
    const onSuggestingModel =
      alreadyOnModel ||
      (await dependencies[THREAD_ROUTE.text]
        .execute({
          kind: THREAD_COMMAND.text.changeProvider,
          threadId,
          expectedVersion: result.thread.version,
          providerInstanceId: lead.providerInstanceId,
          modelId: lead.modelId,
        })
        .then(
          () => true,
          () => false,
        ));
    return { kind: "created", created: { ...creation, threadId }, onSuggestingModel };
  } catch (error) {
    // A service refusal carries a sentence worth showing; a schema dump does not.
    const message = error instanceof Error ? error.message : "";
    return refused(
      message.length > 0 && message.length <= 240 ? message : "The follow-up could not be created.",
    );
  }
}

async function createCheckoutThread(
  dependencies: FollowUpCreationDependencies,
  input: {
    readonly windowId: ReturnType<typeof decodeWindowId>;
    readonly view: FollowUpOrigin;
    readonly creation: Exclude<NativeHarnessFollowUpCreation, { readonly kind: "same-thread" }>;
    readonly placement: "checkout" | "worktree";
  },
): Promise<FollowUpCreationOutcome> {
  const checkoutThreads = dependencies[THREAD_ROUTE.checkout];
  if (checkoutThreads === undefined)
    return refused("General threads are unavailable on this host.");
  const parent = dependencies.readThreadWithCheckout(decodeThreadId(input.view.threadId));
  if (parent === undefined) return refused("The thread this follow-up came from is unavailable.");
  const projectId = input.creation.projectId ?? parent.projectId;
  const prepared = await checkoutThreads.execute(
    input.windowId,
    decodeCheckoutThreadCommand({ kind: "prepare-code-project-checkout", projectId }),
  );
  if (prepared.kind !== "checkout-prepared") {
    return refused("The checkout could not be prepared.");
  }
  const now = dependencies.clock();
  const threadId = dependencies.uuid();
  const lead = input.view.suggestedBy;
  if (input.placement === "worktree") {
    // A fresh task starts from the base branch on a branch of its own: the
    // parent's branch is already checked out in the parent's worktree, and an
    // open outcome proposal belongs to the parent, not to this thread.
    const { proposedOutcome: _parentProposal, ...deliveryTarget } = parent.deliveryTarget;
    const result = await checkoutThreads.execute(
      input.windowId,
      decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.createManaged,
        threadId,
        projectId,
        bindingRevisionId: prepared.bindingRevisionId,
        title: input.creation.title,
        providerInstanceId: lead.providerInstanceId,
        modelId: lead.modelId,
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          ...deliveryTarget,
          branchIntent: defaultDeliveryBranchIntent(
            deliveryTarget.proposedBaseBranch,
            threadId.replace(/-/g, "").slice(0, 12),
          ),
          confirmedAt: now,
        },
        sourceBranch: deliveryTarget.proposedBaseBranch,
        startFromOrigin: false,
        remoteName: deliveryTarget.remoteName,
      }),
      undefined,
      inheritedMarkFor(dependencies, input.view, threadId),
    );
    if (result.kind !== "managed-thread-created")
      return refused("The host did not create the worktree thread.");
    return {
      kind: "created",
      created: { ...input.creation, threadId },
      onSuggestingModel: true,
    };
  }
  if (prepared.checkout.head.kind !== "branch") {
    return refused("Create or select a branch before starting a thread in the current checkout.");
  }
  const thread = decodeThreadWithCheckout({
    id: threadId,
    projectId,
    bindingRevisionId: prepared.bindingRevisionId,
    repositoryId: prepared.checkout.repositoryId,
    checkoutId: prepared.checkout.id,
    title: input.creation.title,
    lifecycle: "active",
    providerInstanceId: lead.providerInstanceId,
    modelId: lead.modelId,
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    // Work in the existing checkout lands on the branch it is already on.
    deliveryTarget: {
      ...parent.deliveryTarget,
      branchIntent: prepared.checkout.head.name,
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  const result = await checkoutThreads.execute(
    input.windowId,
    decodeCheckoutThreadCommand({ kind: THREAD_COMMAND.checkout.create, thread }),
    undefined,
    inheritedMarkFor(dependencies, input.view, threadId),
  );
  if (result.kind !== "thread-created") return refused("The host did not create the thread.");
  return { kind: "created", created: { ...input.creation, threadId }, onSuggestingModel: true };
}

/**
 * The mark a thread made from a follow-up starts with: the agent that wrote
 * the follow-up had read what marked its thread, so the text can carry it.
 * Read when the thread is made, like a fork's: a thread a person cleared
 * passes on nothing.
 */
function inheritedMarkFor(
  dependencies: Pick<FollowUpCreationDependencies, "isMarkedWithOutsideContent">,
  view: FollowUpOrigin,
  threadId: string,
): { readonly inheritedMark?: InheritedExternalContentMark } {
  if (!dependencies.isMarkedWithOutsideContent(String(view.threadId))) return {};
  return {
    inheritedMark: {
      sourceLabel: "follow-up",
      contentReference: `follow-up-${String(view.threadId)}-${threadId}`,
    },
  };
}

function refused(message: string): FollowUpCreationOutcome {
  return { kind: "refused", message };
}

/**
 * What activating a suggestion would create on this thread, decided by the
 * host rather than the model: a new thread lands in the same mode and
 * Project, and only a checkout thread in a Project can take a worktree. An
 * explicit `target` override lets the person choose to run any suggestion in
 * the current thread ("Do it here") or in a new thread.
 */
export function previewFollowUpCreation(
  view: ThreadFollowUpSuggestions,
  suggestion: NativeHarnessFollowUpSuggestion,
  targetOverride?: NativeHarnessFollowUpTarget,
): NativeHarnessFollowUpCreation | undefined {
  const target = targetOverride ?? suggestion.target;
  if (target === "same-thread") return { kind: "same-thread", threadId: view.threadId };
  if (target === "new-thread") {
    return {
      kind: "new-thread",
      mode: view.mode,
      ...(view.projectId === undefined ? {} : { projectId: view.projectId }),
      title: suggestion.title,
    };
  }
  if (view.mode !== THREAD_ROUTE.checkout || view.projectId === undefined) return undefined;
  return {
    kind: "new-worktree",
    mode: THREAD_ROUTE.checkout,
    projectId: view.projectId,
    title: suggestion.title,
  };
}
