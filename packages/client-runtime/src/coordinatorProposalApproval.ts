import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeCheckoutThreadCommand,
  decodeCodeOperationCommand,
  decodeCodePlannerProposalCommand,
  PROPOSAL_ONLY_DECLINED,
  type CheckoutThreadCommand,
  type CheckoutThreadCommandResult,
  type CodeEvidenceReference,
  type CodeOperationCommand,
  type CodeOperationResult,
  type CodePlannerProposalCommand,
  type CodePlannerProposalOutcome,
  type CodePlannerProposalRefusalReason,
  type CodePlannerView,
  type CodePlannerWorkProposal,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderModelOptionValues,
  type ThreadWithCheckout,
  type ThreadId,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import { deriveDeliveryBranch } from "@octant/domain";
import { plannerDecisionRefusal } from "./plannerDecisionRefusal";
import { takenBranchNames } from "./takenBranchNames";

/** One pending proposal as the planner view returns it, with the version a decision echoes. */
export type CoordinatorProposalEntry = CodePlannerView["proposals"][number];

/**
 * The host calls a decision needs. The paired browser passes its Code client;
 * the phone passes the same calls over its remote session. The worker's first
 * turn is started here through these calls, never through a controller that
 * drives the thread the person has selected: that controller's turn state is
 * the coordinator's, which would then read as running and refuse its sends.
 */
export interface CoordinatorProposalDecisionPort {
  readonly execute: (
    command: CheckoutThreadCommand,
  ) => Promise<CheckoutThreadCommandResult | undefined>;
  readonly executePlannerProposal: (
    command: CodePlannerProposalCommand,
  ) => Promise<CodePlannerProposalOutcome>;
  readonly putEvidence: (threadId: ThreadId, text: string) => Promise<CodeEvidenceReference>;
  readonly executeOperation: (command: CodeOperationCommand) => Promise<CodeOperationResult>;
  /**
   * The branch prefix the person chose in Settings › Worktrees. Without
   * it, or when it cannot be read, the worker's branch gets the default prefix.
   */
  readonly readBranchPrefix?: () => Promise<string | undefined>;
}

/**
 * `approved`: the worker exists and its first turn is running.
 * `not-started`: the worker exists but its first turn did not start (refused,
 * failed, interrupted or lost); the person opens it to retry.
 */
export type CoordinatorProposalApproval =
  | { readonly status: "approved"; readonly thread: ThreadWithCheckout }
  | {
      readonly status: "not-started";
      readonly thread: ThreadWithCheckout;
      readonly message: string;
    }
  | { readonly status: "refused"; readonly message: string };

/**
 * Why this proposal cannot be approved now, in the words the person reads, or
 * nothing when it can. The host says so when the coordinator ended or its place
 * is gone. Declining always works.
 */
export function coordinatorProposalApprovalBlock(
  entry: CoordinatorProposalEntry,
): string | undefined {
  if (entry.approvalBlocked === PROPOSAL_ONLY_DECLINED) return PROPOSAL_ONLY_DECLINED;
  if (entry.approvalBlocked !== undefined) {
    return `${entry.approvalBlocked} It can't be approved now, only declined.`;
  }
  const { held } = entry.proposal;
  if (held === undefined) return undefined;
  return `On hold.${held.reason === undefined ? "" : ` ${held.reason}`} Resume it before you approve it.`;
}

/** The folder and branch of work for another Project, which the host takes from that Project. */
export function coordinatorProposalPlace(
  proposal: Pick<CodePlannerWorkProposal, "workerOptions">,
): {
  readonly folder?: string;
  readonly base: { readonly from: "prerequisite" | "project" } | { readonly branch: string };
} {
  const options = proposal.workerOptions;
  return {
    ...(options?.destinationFolder === undefined
      ? {}
      : { folder: String(options.destinationFolder) }),
    base:
      options?.baseFromDependency === true
        ? { from: "prerequisite" }
        : options?.branchBase === undefined
          ? { from: "project" }
          : { branch: String(options.branchBase) },
  };
}

/** The same as English facts on one line. */
export function coordinatorProposalPlaceFacts(
  proposal: Pick<CodePlannerWorkProposal, "workerOptions">,
): ReadonlyArray<string> {
  const { folder, base } = coordinatorProposalPlace(proposal);
  return [
    ...(folder === undefined ? [] : [`Folder: ${folder}`]),
    "branch" in base
      ? `Base: ${base.branch}`
      : base.from === "prerequisite"
        ? "Branches from prerequisite"
        : "Base: its own base branch",
  ];
}

/**
 * The model an approval starts the worker on: the one the proposal names with
 * its provider, else the coordinator's own. `name` is what the person reads.
 */
export function coordinatorProposalModel(
  proposal: Pick<CodePlannerWorkProposal, "workerOptions">,
  coordinator: Pick<ThreadWithCheckout, "providerInstanceId" | "modelId">,
): {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly name: string;
} {
  const { providerInstanceId, modelId, modelName, modelOptionValues } =
    proposal.workerOptions ?? {};
  if (providerInstanceId === undefined || modelId === undefined) {
    return {
      providerInstanceId: coordinator.providerInstanceId,
      modelId: coordinator.modelId,
      name: String(coordinator.modelId),
    };
  }
  return {
    providerInstanceId,
    modelId,
    ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
    name: modelName ?? String(modelId),
  };
}

/** Whether the person can take this proposal off hold. */
export function coordinatorProposalResumable(entry: CoordinatorProposalEntry): boolean {
  return entry.proposal.held !== undefined && entry.approvalBlocked === undefined;
}

/**
 * The level an approval from a paired client starts the worker at: the one
 * the coordinator asked for, never higher, since the host refuses a level
 * above it. A proposal that asked for no level starts at Ask first.
 */
export function coordinatorProposalLevel(entry: CoordinatorProposalEntry): ProviderExecutionPolicy {
  return entry.proposal.workerOptions?.executionPolicy ?? "approval-gated";
}

/**
 * Approve a coordinator's proposed worker from a device the host's own person
 * paired, as the coordinator's own start would have made it: a new managed
 * worktree in the coordinator's Project, from the coordinator's base branch,
 * on the provider and model the proposal names (else the coordinator's), at
 * the level it asked for. The host confirms the proposal and creates the
 * thread in one versioned command and journals the device as the actor, and
 * the proposal's request is then sent as the worker's first message.
 *
 * Work for another Project needs nothing prepared here, and the request names
 * no checkout, branch or remote: the host takes them from that Project. The
 * host also sends the first message itself where the approving window does not
 * show that Project, and says so, so the message never goes out twice.
 *
 * A paired client has no creation review, so it offers only what was asked;
 * choosing another provider, checkout or lower level stays with the review at
 * a window on the host.
 */
export async function approveCoordinatorProposal(input: {
  readonly port: CoordinatorProposalDecisionPort;
  readonly entry: CoordinatorProposalEntry;
  readonly coordinator: ThreadWithCheckout;
  readonly uuid?: () => string;
  readonly now?: () => Date;
}): Promise<CoordinatorProposalApproval> {
  const { entry, coordinator } = input;
  const { proposal } = entry;
  if (
    proposal.status !== "pending" ||
    proposal.fromCoordinator !== true ||
    String(proposal.plannerThreadId) !== String(coordinator.id)
  ) {
    return {
      status: "refused",
      message: "This proposal is no longer waiting in this coordinator. Refresh before deciding.",
    };
  }
  const threadId = (input.uuid ?? (() => globalThis.crypto.randomUUID()))();
  const { name: _name, ...model } = coordinatorProposalModel(proposal, coordinator);
  const worker = {
    threadId,
    projectId: proposal.projectId,
    title: proposal.title,
    ...model,
    executionPolicy: coordinatorProposalLevel(entry),
    permissionPersistence: "current-session",
  };
  let creation: Record<string, unknown>;
  if (String(proposal.projectId) !== String(coordinator.projectId)) {
    creation = { kind: "create-host-placed-worker", ...worker };
  } else {
    const prepared = await input.port.execute(
      decodeCheckoutThreadCommand({
        kind: "prepare-code-project-checkout",
        projectId: proposal.projectId,
      }),
    );
    if (prepared?.kind !== "checkout-prepared") {
      return { status: "refused", message: "The host could not prepare the Project's checkout." };
    }
    // A worker starts from the base branch on a branch of its own; the
    // coordinator's own open outcome proposal stays with the coordinator.
    const { proposedOutcome: _proposal, ...deliveryTarget } = coordinator.deliveryTarget;
    const prefix = await input.port.readBranchPrefix?.().catch(() => undefined);
    const existingBranches = await takenBranchNames(input.port.execute, proposal.projectId, prefix);
    creation = {
      kind: THREAD_COMMAND.checkout.createManaged,
      ...worker,
      bindingRevisionId: prepared.bindingRevisionId,
      deliveryTarget: {
        ...deliveryTarget,
        branchIntent: deriveDeliveryBranch({
          baseBranch: deliveryTarget.proposedBaseBranch,
          shortId: threadId.replace(/-/g, "").slice(0, 12),
          prefix,
          existingBranches,
        }),
        confirmedAt: (input.now ?? (() => new Date()))().toISOString(),
      },
      sourceBranch: deliveryTarget.proposedBaseBranch,
      startFromOrigin: false,
      ...(deliveryTarget.remoteName === undefined ? {} : { remoteName: deliveryTarget.remoteName }),
    };
  }
  let command: CodePlannerProposalCommand;
  try {
    command = decodeCodePlannerProposalCommand({
      kind: "confirm-planner-work-proposal",
      proposalId: proposal.id,
      expectedVersion: entry.proposalVersion,
      creation,
    });
  } catch {
    return { status: "refused", message: "The worker could not be described for this host." };
  }
  const outcome = await decided(input.port, command);
  if (outcome.status === "refused") return { status: "refused", message: outcome.message };
  if (
    outcome.status !== "confirmed" ||
    (outcome.creation.kind !== "managed-thread-created" &&
      outcome.creation.kind !== "thread-created") ||
    String(outcome.creation.thread.id) !== threadId
  ) {
    return { status: "refused", message: "The host did not confirm the worker it created." };
  }
  const thread = outcome.creation.thread;
  if (outcome.firstMessage === "sent") return { status: "approved", thread };
  // The worker is durable whether or not its first turn starts.
  const notStarted = (message?: string): CoordinatorProposalApproval => ({
    status: "not-started",
    thread,
    message:
      message ??
      "The worker was created, but its first message could not be sent. Open it to retry.",
  });
  let started: CodeOperationResult;
  try {
    const prompt = await input.port.putEvidence(thread.id, proposal.intent);
    const uuid = input.uuid ?? (() => globalThis.crypto.randomUUID());
    started = await input.port.executeOperation(
      decodeCodeOperationCommand({
        kind: "start-provider-turn",
        operationId: uuid(),
        threadId: thread.id,
        checkoutId: thread.checkoutId,
        sessionId: uuid(),
        prompt,
      }),
    );
  } catch {
    return notStarted();
  }
  // Only a running turn is a started worker; the host answers a refused,
  // failed or interrupted start with the same kind and another state.
  if (started.kind === "provider-turn-state" && started.state === "running") {
    return { status: "approved", thread };
  }
  return notStarted(
    started.kind === "provider-turn-state" && started.failure !== undefined
      ? `The worker was created, but its first turn did not start: ${started.failure.message} Open it to retry.`
      : undefined,
  );
}

/**
 * Sends one decision. A host that turned it away before it wrote anything gave
 * a refusal like any other. A lost reply still throws: nobody knows its outcome.
 */
async function decided(
  port: Pick<CoordinatorProposalDecisionPort, "executePlannerProposal">,
  command: CodePlannerProposalCommand,
): Promise<
  | CodePlannerProposalOutcome
  | { readonly status: "refused"; readonly reason?: undefined; readonly message: string }
> {
  try {
    return await port.executePlannerProposal(command);
  } catch (error) {
    const message = plannerDecisionRefusal(error);
    if (message === undefined) throw error;
    return { status: "refused", message };
  }
}

/** Decline a coordinator's proposed worker; nothing is created. */
export async function declineCoordinatorProposal(input: {
  readonly port: Pick<CoordinatorProposalDecisionPort, "executePlannerProposal">;
  readonly entry: CoordinatorProposalEntry;
}): Promise<
  { readonly status: "declined" } | { readonly status: "refused"; readonly message: string }
> {
  const outcome = await decided(input.port, {
    kind: "decline-planner-work-proposal",
    proposalId: input.entry.proposal.id,
    expectedVersion: input.entry.proposalVersion,
  });
  if (outcome.status === "declined") return { status: "declined" };
  return {
    status: "refused",
    message:
      outcome.status === "refused" ? outcome.message : "The host did not record the decline.",
  };
}

export interface CoordinatorProposalNotStartedWorker {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly message: string;
}

export interface CoordinatorProposalBatchOutcome {
  readonly approved: number;
  readonly notStarted: number;
  readonly queued?: number;
  readonly declined: number;
  readonly remaining: number;
  readonly failure?: string;
  readonly notStartedWorkers?: ReadonlyArray<CoordinatorProposalNotStartedWorker>;
}

export type CoordinatorProposalMutationResult =
  | {
      readonly status: "updated";
      readonly proposal: CodePlannerWorkProposal;
    }
  | {
      readonly status: "queued";
      readonly proposal: CodePlannerWorkProposal;
      readonly stagedStartId: string;
      readonly waitingFor: ReadonlyArray<string>;
    }
  | {
      readonly status: "refused";
      readonly reason?: CodePlannerProposalRefusalReason;
      readonly message: string;
    };

/** Apply eligible pre-approval edits to a coordinator proposal through the host. */
export async function editCoordinatorProposal(input: {
  readonly port: Pick<CoordinatorProposalDecisionPort, "executePlannerProposal">;
  readonly entry: CoordinatorProposalEntry;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly modelId?: ProviderModelId;
  readonly executionPolicy?: ProviderExecutionPolicy;
}): Promise<CoordinatorProposalMutationResult> {
  const outcome = await decided(input.port, {
    kind: "edit-planner-work-proposal",
    proposalId: input.entry.proposal.id,
    expectedVersion: input.entry.proposalVersion,
    ...(input.providerInstanceId === undefined
      ? {}
      : { providerInstanceId: input.providerInstanceId }),
    ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
    ...(input.executionPolicy === undefined ? {} : { executionPolicy: input.executionPolicy }),
  });
  if (outcome.status === "updated") {
    return {
      status: "updated",
      proposal: outcome.proposal,
    };
  }
  return {
    status: "refused",
    ...(outcome.status === "refused" && outcome.reason !== undefined
      ? { reason: outcome.reason }
      : {}),
    message: outcome.status === "refused" ? outcome.message : "The host did not record the change.",
  };
}

/** Hold one pending coordinator proposal for review before approval. */
export async function holdCoordinatorProposal(input: {
  readonly port: Pick<CoordinatorProposalDecisionPort, "executePlannerProposal">;
  readonly entry: CoordinatorProposalEntry;
}): Promise<CoordinatorProposalMutationResult> {
  const outcome = await decided(input.port, {
    kind: "hold-planner-work-proposal",
    proposalId: input.entry.proposal.id,
    expectedVersion: input.entry.proposalVersion,
  });
  if (outcome.status === "updated") {
    return {
      status: "updated",
      proposal: outcome.proposal,
    };
  }
  return {
    status: "refused",
    ...(outcome.status === "refused" && outcome.reason !== undefined
      ? { reason: outcome.reason }
      : {}),
    message:
      outcome.status === "refused" ? outcome.message : "The host could not hold the proposal.",
  };
}

/** Resume one held coordinator proposal so it can be approved. */
export async function resumeCoordinatorProposal(input: {
  readonly port: Pick<CoordinatorProposalDecisionPort, "executePlannerProposal">;
  readonly entry: CoordinatorProposalEntry;
}): Promise<CoordinatorProposalMutationResult> {
  const outcome = await decided(input.port, {
    kind: "resume-planner-work-proposal",
    proposalId: input.entry.proposal.id,
    expectedVersion: input.entry.proposalVersion,
  });
  if (outcome.status === "updated") {
    return {
      status: "updated",
      proposal: outcome.proposal,
    };
  }
  return {
    status: "refused",
    ...(outcome.status === "refused" && outcome.reason !== undefined
      ? { reason: outcome.reason }
      : {}),
    message:
      outcome.status === "refused" ? outcome.message : "The host could not resume the proposal.",
  };
}

/** Queue one dependent coordinator proposal to start once its prerequisites settle. */
export async function queueCoordinatorProposal(input: {
  readonly port: Pick<CoordinatorProposalDecisionPort, "executePlannerProposal">;
  readonly entry: CoordinatorProposalEntry;
}): Promise<CoordinatorProposalMutationResult> {
  const outcome = await decided(input.port, {
    kind: "queue-planner-work-proposal",
    proposalId: input.entry.proposal.id,
    expectedVersion: input.entry.proposalVersion,
  });
  if (outcome.status === "queued") {
    return {
      status: "queued",
      proposal: outcome.proposal,
      stagedStartId: outcome.stagedStartId,
      waitingFor: outcome.waitingFor.map(String),
    };
  }
  return {
    status: "refused",
    ...(outcome.status === "refused" && outcome.reason !== undefined
      ? { reason: outcome.reason }
      : {}),
    message:
      outcome.status === "refused" ? outcome.message : "The host could not queue the proposal.",
  };
}

/** Hold or resume a batch of coordinator proposals sequentially. */
export async function setCoordinatorProposalBatchHold(input: {
  readonly port: Pick<CoordinatorProposalDecisionPort, "executePlannerProposal">;
  readonly entries: ReadonlyArray<CoordinatorProposalEntry>;
  readonly held: boolean;
}): Promise<{
  readonly updated: number;
  readonly remaining: number;
  readonly failure?: string;
}> {
  let updated = 0;
  for (let index = 0; index < input.entries.length; index += 1) {
    const entry = input.entries[index];
    if (entry === undefined) continue;
    const outcome = input.held
      ? await holdCoordinatorProposal({ port: input.port, entry })
      : await resumeCoordinatorProposal({ port: input.port, entry });
    if (outcome.status === "updated") {
      updated += 1;
      continue;
    }
    return {
      updated,
      remaining: input.entries.length - index,
      failure:
        outcome.status === "refused" ? outcome.message : "The host did not record the change.",
    };
  }
  return { updated, remaining: 0 };
}

/**
 * Approves a batch of pending coordinator proposals sequentially using the exact
 * same versioned command path as single-proposal approval. Proposals with
 * unsettled prerequisites are queued on the host without creating a thread
 * yet; immediate proposals start right away. A caller that knows which
 * prerequisites settled passes `settledIds`. One that does not, such as a
 * paired browser with no graph, leaves it out, and every proposal that names
 * a prerequisite is queued. The host starts it on its next sweep when the
 * prerequisites already settled. Stops on the first refusal so no later
 * proposal runs past an unexpected host error.
 */
export async function approveCoordinatorProposalBatch(input: {
  readonly port: CoordinatorProposalDecisionPort;
  readonly entries: ReadonlyArray<CoordinatorProposalEntry>;
  readonly coordinator: ThreadWithCheckout;
  readonly settledIds?: ReadonlySet<string>;
  readonly uuid?: () => string;
  readonly now?: () => Date;
}): Promise<CoordinatorProposalBatchOutcome> {
  let approved = 0;
  let notStarted = 0;
  let queued = 0;
  const notStartedWorkers: CoordinatorProposalNotStartedWorker[] = [];
  const pendingIds = new Set(input.entries.map((entry) => String(entry.proposal.id)));
  const ordered = [
    ...input.entries.filter((entry) => !waitsOnPrerequisites(entry, pendingIds, input.settledIds)),
    ...input.entries.filter((entry) => waitsOnPrerequisites(entry, pendingIds, input.settledIds)),
  ];
  for (let index = 0; index < ordered.length; index += 1) {
    const entry = ordered[index];
    if (entry === undefined) continue;
    if (waitsOnPrerequisites(entry, pendingIds, input.settledIds)) {
      const outcome = await queueCoordinatorProposal({ port: input.port, entry });
      if (outcome.status === "queued") {
        queued += 1;
        continue;
      }
      return {
        approved,
        notStarted,
        ...(queued > 0 ? { queued } : {}),
        declined: 0,
        remaining: ordered.length - index,
        failure:
          outcome.status === "refused" ? outcome.message : "The host could not queue the proposal.",
        ...(notStartedWorkers.length > 0 ? { notStartedWorkers } : {}),
      };
    }
    const outcome = await approveCoordinatorProposal({
      port: input.port,
      entry,
      coordinator: input.coordinator,
      ...(input.uuid === undefined ? {} : { uuid: input.uuid }),
      ...(input.now === undefined ? {} : { now: input.now }),
    });
    if (outcome.status === "approved") {
      approved += 1;
      continue;
    }
    if (outcome.status === "not-started") {
      notStarted += 1;
      notStartedWorkers.push({
        threadId: outcome.thread.id,
        title: outcome.thread.title,
        message: outcome.message,
      });
      continue;
    }
    return {
      approved,
      notStarted,
      ...(queued > 0 ? { queued } : {}),
      declined: 0,
      remaining: ordered.length - index,
      failure: outcome.message,
      ...(notStartedWorkers.length > 0 ? { notStartedWorkers } : {}),
    };
  }
  return {
    approved,
    notStarted,
    ...(queued > 0 ? { queued } : {}),
    declined: 0,
    remaining: 0,
    ...(notStartedWorkers.length > 0 ? { notStartedWorkers } : {}),
  };
}

function waitsOnPrerequisites(
  entry: CoordinatorProposalEntry,
  pendingIds: ReadonlySet<string>,
  settledIds: ReadonlySet<string> | undefined,
): boolean {
  const after = entry.proposal.workerOptions?.after;
  if (after === undefined || after.length === 0) return false;
  // Without a settled set the caller cannot tell, and the host can. It starts
  // a queued assignment as soon as its prerequisites are settled.
  if (settledIds === undefined) return true;
  return after.some((depId) => {
    const key = String(depId);
    return pendingIds.has(key) || !settledIds.has(key);
  });
}

/** Whether a proposal names work that must settle before it starts. */
export function coordinatorProposalHasPrerequisites(entry: CoordinatorProposalEntry): boolean {
  return (entry.proposal.workerOptions?.after?.length ?? 0) > 0;
}

/**
 * Declines a batch of pending coordinator proposals sequentially using the
 * versioned decline command. Stops on the first refusal.
 */
export async function declineCoordinatorProposalBatch(input: {
  readonly port: Pick<CoordinatorProposalDecisionPort, "executePlannerProposal">;
  readonly entries: ReadonlyArray<CoordinatorProposalEntry>;
}): Promise<CoordinatorProposalBatchOutcome> {
  let declined = 0;
  for (let index = 0; index < input.entries.length; index += 1) {
    const entry = input.entries[index];
    if (entry === undefined) continue;
    const outcome = await declineCoordinatorProposal({ port: input.port, entry });
    if (outcome.status === "declined") {
      declined += 1;
      continue;
    }
    return {
      approved: 0,
      notStarted: 0,
      declined,
      remaining: input.entries.length - index,
      failure: outcome.message,
    };
  }
  return { approved: 0, notStarted: 0, declined, remaining: 0 };
}
