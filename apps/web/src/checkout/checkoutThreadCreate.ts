import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeCheckoutThreadCommand,
  decodeThreadWithCheckout,
  type CheckoutThreadCommand,
  type CheckoutThreadCommandResult,
} from "@octant/contracts/checkout-threads";
import type { AgentProfileId } from "@octant/contracts/agent-profile";
import type { CodeNewThreadWorkspace, ProjectId } from "@octant/contracts/projects";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import { codeUnavailableMessage } from "../shell/draftThreadResolution";
import type { CheckoutComposerSubmitInput } from "./composer/CheckoutComposerAdapter";

/** A provider/model pair the Code create path may start a thread with. */
export interface CheckoutProviderChoice {
  readonly instanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly label: string;
}

type PreparedCheckout = Extract<
  CheckoutThreadCommandResult,
  { readonly kind: "checkout-prepared" }
>;

export interface CheckoutThreadCreateInput {
  readonly composer: CheckoutComposerSubmitInput;
  readonly modelId: ProviderModelId;
  readonly prepared: PreparedCheckout;
  readonly projectId: ProjectId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly threadId: string;
  readonly timestamp: string;
  readonly title: string;
  /**
   * The profile the composer had selected when the thread was started. Carried
   * into the command so the server, not the renderer, narrows the thread's
   * posture to what the profile allows.
   */
  readonly profileId?: AgentProfileId;
}

/**
 * The single decision the reachable Code create path makes about a Project's
 * remembered workspace habit: which journaled command starts the
 * thread. A managed worktree keeps the existing Start-from-origin creation;
 * the current checkout binds exactly the checkout the server just prepared.
 *
 * Rejection is a value, not a throw, because "this checkout has no branch" is
 * an ordinary state the composer must report rather than a defect.
 */
export type CheckoutThreadCreatePlan =
  | { readonly kind: "command"; readonly command: CheckoutThreadCommand }
  | { readonly kind: "rejected"; readonly message: string };

export function planCheckoutThreadCreate(
  input: CheckoutThreadCreateInput,
): CheckoutThreadCreatePlan {
  const { executionPolicy } = input.composer;
  if (executionPolicy === undefined) {
    return { kind: "rejected", message: codeUnavailableMessage({ status: "loading" }) };
  }
  const workspace: CodeNewThreadWorkspace = input.composer.workspace;
  // A thread can be sent before the host has listed the repository's refs, and
  // the composer then carries a stand-in base branch. The host reads the base
  // afterwards (the source of a managed worktree, a pull-request draft's diff),
  // so a repository on `main` got a thread based on a branch it does not have.
  // The prepared checkout is the host's own reading, so it outranks the stand-in.
  const head = input.prepared.checkout.head;
  const baseBranch =
    input.composer.baseBranchAssumed === true && head.kind === "branch"
      ? String(head.name)
      : input.composer.deliveryTarget.proposedBaseBranch;
  const deliveryTarget = {
    ...input.composer.deliveryTarget,
    proposedBaseBranch: baseBranch,
    confirmedAt: input.timestamp,
  };
  // A remote root is a folder on a server; its managed worktree is made there.
  const remoteRoot = input.prepared.checkout.kind === "remote-root";
  const linked = input.prepared.linkedCheckouts;
  // Send can overtake the composer's observation. Only the Project default
  // may yield to a plain folder. Never redirect an explicit worktree start.
  const plainFolder =
    input.prepared.checkout.kind === "plain-folder" &&
    input.prepared.checkout.availability === "available" &&
    !linked?.length;
  if (input.composer.observedPlainFolder === true && !plainFolder) {
    return {
      kind: "rejected",
      message:
        "The folder has changed. Select the Project again to review where this thread will work.",
    };
  }
  if (
    plainFolder &&
    workspace === "managed-worktree" &&
    (input.composer.worktreeFromDefault !== true || input.composer.repositories?.length)
  ) {
    return {
      kind: "rejected",
      message: "This folder has no Git repository for the requested worktree.",
    };
  }

  if (workspace === "managed-worktree" && !plainFolder) {
    const repositories = input.composer.repositories?.length
      ? input.composer.repositories
      : !remoteRoot && linked?.length
        ? input.prepared.checkout.kind === "plain-folder"
          ? linked.map((entry) => entry.checkout.repositoryId)
          : [
              input.prepared.checkout.repositoryId,
              ...linked.map((entry) => entry.checkout.repositoryId),
            ]
        : undefined;
    return {
      kind: "command",
      command: decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.createManaged,
        threadId: input.threadId,
        projectId: input.projectId,
        bindingRevisionId: input.prepared.bindingRevisionId,
        ...(input.composer.workingFolder ?? {}),
        title: input.title,
        providerInstanceId: input.providerInstanceId,
        modelId: input.modelId,
        ...(input.composer.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: input.composer.modelOptionValues }),
        ...(input.composer.helperModel === undefined
          ? {}
          : { helperModel: input.composer.helperModel }),
        executionPolicy,
        permissionPersistence: input.composer.permissionPersistence,
        ...(input.composer.autoApprove === true ? { autoApprove: true } : {}),
        deliveryTarget,
        sourceBranch: baseBranch,
        startFromOrigin: input.composer.worktreeSource.startFromOrigin,
        ...(input.composer.worktreeSource.remoteName === ""
          ? {}
          : { remoteName: input.composer.worktreeSource.remoteName }),
        ...(repositories?.length
          ? { repositories: repositories.map((repositoryId) => ({ repositoryId })) }
          : {}),
        ...(input.profileId === undefined ? {} : { profileId: input.profileId }),
        ...(input.composer.issueContext === undefined
          ? {}
          : { issueContext: input.composer.issueContext }),
        ...(input.composer.linearIssueContext === undefined
          ? {}
          : { linearIssueContext: input.composer.linearIssueContext }),
        ...(input.composer.terminalSession === undefined
          ? {}
          : { terminalSession: input.composer.terminalSession }),
      }),
    };
  }

  // A server-admitted plain folder has no Git head, and a remote root has none
  // this host reads. Detached repository heads still cannot supply the
  // checked-out branch required for Git delivery.
  if (
    input.prepared.checkout.kind !== "plain-folder" &&
    !remoteRoot &&
    input.prepared.checkout.head.kind !== "branch"
  ) {
    return {
      kind: "rejected",
      message: "Create or select a branch before starting a thread in the current checkout.",
    };
  }

  const linkedCheckouts = linked?.length
    ? linked.map((entry) => ({
        checkoutId: entry.checkout.id,
        repositoryId: entry.checkout.repositoryId,
        label: entry.label,
      }))
    : undefined;

  return {
    kind: "command",
    command: {
      kind: THREAD_COMMAND.checkout.create,
      thread: decodeThreadWithCheckout({
        id: input.threadId,
        projectId: input.projectId,
        bindingRevisionId: input.prepared.bindingRevisionId,
        repositoryId: input.prepared.checkout.repositoryId,
        checkoutId: input.prepared.checkout.id,
        ...(linkedCheckouts === undefined ? {} : { linkedCheckouts }),
        ...(input.composer.workingFolder ?? {}),
        title: input.title,
        lifecycle: "active",
        providerInstanceId: input.providerInstanceId,
        modelId: input.modelId,
        ...(input.composer.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: input.composer.modelOptionValues }),
        ...(input.composer.helperModel === undefined
          ? {}
          : { helperModel: input.composer.helperModel }),
        executionPolicy,
        permissionPersistence: input.composer.permissionPersistence,
        ...(input.composer.autoApprove === true ? { autoApprove: true } : {}),
        // Work in the existing checkout lands on the branch that checkout is
        // already on, never on a branch intent invented for a new worktree.
        deliveryTarget: {
          ...deliveryTarget,
          branchIntent:
            input.prepared.checkout.head.kind === "branch"
              ? input.prepared.checkout.head.name
              : deliveryTarget.branchIntent,
        },
        ...(input.profileId === undefined ? {} : { profileId: input.profileId }),
        version: 1,
        createdAt: input.timestamp,
        updatedAt: input.timestamp,
      }),
      ...(input.composer.issueContext === undefined
        ? {}
        : { issueContext: input.composer.issueContext }),
      ...(input.composer.linearIssueContext === undefined
        ? {}
        : { linearIssueContext: input.composer.linearIssueContext }),
      ...(input.composer.terminalSession === undefined
        ? {}
        : { terminalSession: input.composer.terminalSession }),
    },
  };
}
