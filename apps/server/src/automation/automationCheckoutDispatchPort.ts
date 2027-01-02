import { THREAD_PROTOCOL, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  automationFollowUpTurnPrompt,
  automationIsFollowUp,
  automationRunsInThread,
  automationThreadFinishedTargetReference,
  automationThreadFinishedTurnPrompt,
  decodeCodeDeliveryTarget,
  type AutomationThreadRun,
  type CodeEvidenceContentId,
  type CodeEvidenceReference,
  type CodeOperationCommand,
  type CodeOperationResult,
  type ThreadId,
  type PermissionMode,
  type ProjectId,
  type ProviderExecutionPolicy,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { permissionModeOfFolderThreadAccess, threadAccessOf } from "@octant/domain";
import type {
  AutomationCheckoutDispatchPort,
  AutomationFirstTurnLaunchOutcome,
  AutomationThreadCreationOutcome,
} from "./automationModeDispatchPorts";
import { automationThreadTitle } from "./automationDispatchService";
import {
  automationDispatchPromptText,
  automationFileContext,
  automationTurnTask,
} from "./automationFileContext";
import { automationMessageSender } from "./automationMessageSender";
import type { CodeOperationExecuteOptions } from "../checkout/codeOperationService";
import { automationPromptDigest } from "./automationAuthorityRevalidation";
import { automationCodeOperationId } from "./automationRunIdentity";

export interface AutomationCheckoutThreadRouteService {
  readonly execute: (
    scopeId: WindowId,
    command: unknown,
  ) => Promise<{
    readonly kind: string;
    readonly thread?: { readonly id: ThreadId; readonly checkoutId?: string };
  }>;
  readonly bootstrap: (windowId: WindowId) => Promise<{
    readonly threads: ReadonlyArray<{
      readonly id: ThreadId;
      readonly checkoutId: string;
      readonly executionPolicy: ProviderExecutionPolicy;
    }>;
  }>;
}

export interface AutomationCodeOperationService {
  readonly execute: (
    windowId: WindowId,
    command: unknown,
    options?: CodeOperationExecuteOptions,
  ) => Promise<CodeOperationResult>;
}

export interface AutomationCodeEvidencePort {
  readonly put: (text: string, metadata?: { readonly sentFor?: ThreadId }) => CodeEvidenceReference;
}

export type AutomationSourceBranch =
  | { readonly kind: "branch"; readonly name: string }
  | { readonly kind: "unavailable"; readonly message: string };

export interface CreateAutomationCheckoutDispatchPortOptions {
  readonly checkoutThreadService: AutomationCheckoutThreadRouteService;
  readonly operations: AutomationCodeOperationService;
  readonly evidence: AutomationCodeEvidencePort;
  readonly clock: () => UtcTimestamp;
  readonly uuid: () => string;
  /**
   * Source branch for managed worktree creation. Defaults to `development`.
   * The Automation definition binding validates the Project/checkout; the
   * delivery branch is derived deterministically from the occurrence.
   */
  readonly sourceBranch?: string;
  /**
   * The branch a run's managed worktree starts from, or why there is none.
   * A server Project's is read on its server, so it may wait on the
   * connection, and a server that cannot be reached is why.
   */
  readonly sourceBranchForRun?: (
    run: AutomationThreadRun,
  ) => AutomationSourceBranch | Promise<AutomationSourceBranch>;
  readonly startFromOrigin?: boolean;
  readonly remoteName?: string;
  /**
   * Starts the playbook a routine names in its coordinator thread, once per
   * routine run, or says why it cannot: the thread no longer coordinates or
   * the playbook is gone. Absent, a routine that names a playbook runs nothing.
   */
  readonly startPlaybookRun?: (input: {
    readonly threadId: string;
    readonly projectId: string;
    readonly name: string;
    readonly automationId: string;
    readonly automationRunId: string;
  }) =>
    | { readonly status: "started"; readonly playbookRunId: string; readonly steps: number }
    | { readonly status: "refused"; readonly message: string };
  /**
   * The run `startPlaybookRun` already started for this routine run, if any.
   * A recovered dispatch keeps that run and recovers its turn even if the
   * thread has since left coordinating or entered Plan.
   */
  readonly startedPlaybookRun?: (input: {
    readonly threadId: string;
    readonly automationRunId: string;
  }) => { readonly playbookRunId: string; readonly steps: number } | undefined;
  /**
   * Stops the run `startPlaybookRun` started for this routine run when the
   * provider did not accept the routine's turn, journaled as the host's.
   */
  readonly stopPlaybookRun?: (input: {
    readonly threadId: string;
    readonly automationRunId: string;
  }) => void;
  /**
   * The mode a new thread in this Project starts in now: the Project's own
   * choice, else Settings › Threads › Access. Read at each run, for a routine
   * the person opted into its Project's level.
   */
  readonly projectLevel?: (projectId: ProjectId) => PermissionMode;
  readonly prepareFileInput?: (
    run: AutomationThreadRun,
    input: Parameters<NonNullable<CodeOperationExecuteOptions["prepareTurnInput"]>>[0],
  ) => Promise<(() => boolean) | undefined>;
}

/**
 * Production Code adapter for Automation A4. Creates approval-gated threads
 * (or, for a routine the person opted into it, threads at the level the
 * Project's new threads start at)
 * through the ordinary managed-worktree command path and starts/recovers the
 * first provider turn through CodeOperationService.execute (which owns the
 * stale-`running` recovery seam).
 */
export function createAutomationCheckoutDispatchPort(
  options: CreateAutomationCheckoutDispatchPortOptions,
): AutomationCheckoutDispatchPort {
  return {
    async createApprovalGatedThread(input) {
      return createManagedThread(options, input);
    },
    async startOrRecoverFirstTurn(input) {
      return startOrRecover(options, input);
    },
  };
}

async function createManagedThread(
  options: CreateAutomationCheckoutDispatchPortOptions,
  input: {
    readonly run: AutomationThreadRun;
    readonly threadId: ThreadId;
    readonly title: string;
    readonly scopeId: WindowId;
  },
): Promise<AutomationThreadCreationOutcome> {
  const existing = await readThreadIfPresent(
    options.checkoutThreadService,
    input.scopeId,
    input.threadId,
  );
  if (existing) {
    return { kind: "existing", threadId: input.threadId as never };
  }

  const snapshot = input.run.definitionSnapshot;
  if (snapshot.binding.kind !== THREAD_ROUTE.checkout) {
    return {
      kind: "failed",
      reason: "thread-creation-failed",
      message: "Automation binding is missing.",
    };
  }
  const now = options.clock();
  const source: AutomationSourceBranch =
    options.sourceBranchForRun === undefined
      ? { kind: "branch", name: options.sourceBranch ?? "development" }
      : await options.sourceBranchForRun(input.run);
  if (source.kind === "unavailable")
    return { kind: "failed", reason: "unavailable", message: source.message };
  const sourceBranch = source.name;
  const deliveryTarget = decodeCodeDeliveryTarget({
    branchIntent: automationDeliveryBranch(String(input.run.occurrenceKey)),
    remoteName: options.remoteName ?? "origin",
    proposedBaseRepository: String(snapshot.binding.repositoryId),
    proposedBaseBranch: sourceBranch,
    outcomeKind: "local-implementation",
    confirmedAt: snapshot.deliveryTarget.confirmedAt,
  });

  try {
    const created = await options.checkoutThreadService.execute(input.scopeId, {
      kind: THREAD_COMMAND.checkout.createManaged,
      threadId: input.threadId,
      projectId: snapshot.projectId,
      bindingRevisionId: snapshot.binding.bindingRevisionId,
      title: input.title.length > 0 ? input.title : automationThreadTitle(snapshot.displayName),
      providerInstanceId: snapshot.executionProfile.providerInstanceId,
      modelId: snapshot.executionProfile.modelId,
      // Asks first unless the person opted this routine into the level the
      // Project's new threads start at, or gave it a level, Full access
      // included: a routine runs at the level it was given.
      ...(options.projectLevel !== undefined && snapshot.projectLevel === "opted-in"
        ? threadAccessOf(options.projectLevel(snapshot.projectId))
        : snapshot.runLevel !== undefined
          ? threadAccessOf(permissionModeOfFolderThreadAccess(snapshot.runLevel))
          : { executionPolicy: "approval-gated" as const }),
      permissionPersistence: snapshot.executionProfile.permissionPersistence,
      deliveryTarget,
      sourceBranch,
      startFromOrigin: options.startFromOrigin ?? false,
      ...(options.remoteName === undefined ? {} : { remoteName: options.remoteName }),
    });
    if (created.kind === "managed-thread-created" && created.thread !== undefined) {
      return {
        kind: "created",
        threadId: created.thread.id as never,
        createdAt: now,
      };
    }
    if (created.kind === "thread-created" && created.thread !== undefined) {
      return {
        kind: "created",
        threadId: created.thread.id as never,
        createdAt: now,
      };
    }
    return {
      kind: "failed",
      reason: "thread-creation-failed",
      message: "The host did not confirm that the managed thread was created.",
    };
  } catch (error) {
    return {
      kind: "failed",
      reason: mapCreationFailure(error),
      message: error instanceof Error ? error.message : "Managed thread creation failed.",
    };
  }
}

/**
 * The run a routine that names a playbook starts before its turn. Only a
 * routine that runs in its own thread names one, so the run starts in the
 * coordinator thread the routine belongs to.
 */
function startNamedPlaybook(
  options: CreateAutomationCheckoutDispatchPortOptions,
  run: AutomationThreadRun,
  threadId: ThreadId,
  executionPolicy: ProviderExecutionPolicy,
):
  | { readonly status: "started"; readonly playbookRunId: string; readonly steps: number }
  | { readonly status: "refused"; readonly message: string }
  | undefined {
  const name = run.definitionSnapshot.playbookName;
  if (name === undefined) return undefined;
  // A launch already under way is recovered by its operation, not checked
  // again: refusing it now would say nothing was sent when a turn was, and
  // leave the run it started undriven and unstopped.
  const earlier = options.startedPlaybookRun?.({
    threadId: String(threadId),
    automationRunId: String(run.id),
  });
  if (earlier !== undefined) return { status: "started", ...earlier };
  if (
    run.definitionSnapshot.targetPolicy !== "same-thread" ||
    options.startPlaybookRun === undefined
  ) {
    return { status: "refused", message: "Playbooks are unavailable on this computer." };
  }
  // Plan is read-only, and starting a run is a write the coordinator's own
  // tool refuses there too; this turn would run at the thread's level.
  if (executionPolicy === "plan") {
    return {
      status: "refused",
      message: "The thread has Plan access, which is read-only, so its playbook did not start.",
    };
  }
  return options.startPlaybookRun({
    threadId: String(threadId),
    projectId: String(run.definitionSnapshot.projectId),
    name,
    automationId: String(run.automationId),
    automationRunId: String(run.id),
  });
}

async function startOrRecover(
  options: CreateAutomationCheckoutDispatchPortOptions,
  input: {
    readonly run: AutomationThreadRun;
    readonly threadId: ThreadId;
    readonly firstTurnRequestId: string;
    readonly promptDigest: string;
    readonly scopeId: WindowId;
  },
): Promise<AutomationFirstTurnLaunchOutcome> {
  const snapshot = input.run.definitionSnapshot;
  const inThisThread = snapshot.targetPolicy === "same-thread";
  if (input.promptDigest !== automationPromptDigest(automationDispatchPromptText(input.run)))
    return {
      kind: "failed",
      reason: "recovery-failed",
      message: "The saved automation input does not match this run.",
      sentNothing: true,
    };
  const thread = await resolveThread(options, input);
  const checkoutId = thread?.checkoutId;
  if (thread === undefined || checkoutId === undefined) {
    return {
      kind: "failed",
      reason: "provider-launch-failed",
      message: "The thread’s checkout is unavailable for the automation’s first turn.",
      sentNothing: true,
    };
  }
  // Plan on the thread wins over a routine's stored level: the turn is
  // clamped to Plan there, so a run started for it would go undriven.
  const runLevel = turnExecutionPolicy(input.run).executionPolicy;
  const playbook = startNamedPlaybook(
    options,
    input.run,
    input.threadId,
    thread.executionPolicy === "plan" ? "plan" : (runLevel ?? thread.executionPolicy),
  );
  if (playbook?.status === "refused") {
    return {
      kind: "failed",
      reason: "playbook-not-started",
      message: playbook.message,
      sentNothing: true,
    };
  }
  // A run this turn was to drive is stopped when no turn ran, so no run is
  // left that nothing drives; the automation's next run starts a fresh one.
  const turnNotAccepted = <T>(failure: T): T => {
    if (playbook !== undefined) {
      options.stopPlaybookRun?.({
        threadId: String(input.threadId),
        automationRunId: String(input.run.id),
      });
    }
    return failure;
  };
  const promptText =
    input.run.occurrence.kind === "thread-finished"
      ? automationThreadFinishedTurnPrompt(
          snapshot.taskPrompt,
          automationThreadFinishedTargetReference(input.run.occurrence),
        )
      : inThisThread
        ? automationFollowUpTurnPrompt(automationDispatchPromptText(input.run))
        : automationDispatchPromptText(input.run);
  const turnText =
    playbook === undefined
      ? promptText
      : // The run's id and size only: a playbook's name is the person's or an
        // agent's text, and the turn is the host's own words.
        `${promptText}\n\nThis automation started playbook run ${playbook.playbookRunId} (${String(playbook.steps)} steps). Read it and drive it with octant_playbooks.`;
  const prompt = options.evidence.put(turnText, { sentFor: input.threadId });
  const operationId = automationCodeOperationId(input.run);
  const sessionId = input.firstTurnRequestId;
  const command: CodeOperationCommand = {
    kind: "start-provider-turn",
    threadId: input.threadId,
    checkoutId: checkoutId as never,
    operationId,
    sessionId: sessionId as never,
    prompt,
    ...turnExecutionPolicy(input.run),
    // A clean session with nothing handed over, as the person chose for each run.
    ...(input.run.definitionSnapshot.sessionPolicy === "fresh-each-run"
      ? { freshContext: true }
      : {}),
  };
  try {
    // The run this turn is for, handed over here and nowhere else, so only
    // this turn can report the run's result.
    const result = await options.operations.execute(input.scopeId, command, {
      routineRun: {
        automationId: input.run.automationId,
        runId: input.run.id,
        ...(snapshot.quietWhenNothingToDo === true ? { quietWhenNothingToDo: true } : {}),
        ...(turnAutoApprove(input.run) ? { autoApprove: true as const } : {}),
      },
      sender: automationMessageSender(
        input.run,
        turnText,
        input.run.occurrence.kind === "thread-finished"
          ? snapshot.taskPrompt
          : automationTurnTask(input.run),
      ),
      ...(automationFileContext(input.run) !== undefined
        ? {
            prepareTurnInput: (preparation) =>
              options.prepareFileInput?.(input.run, preparation) ?? Promise.resolve(undefined),
          }
        : {}),
    });
    if (
      result.kind === "provider-turn-state" &&
      (result.state === "running" || result.state === "waiting")
    ) {
      return {
        kind: "accepted",
        runtimeReceipt: `${THREAD_PROTOCOL.checkoutOperation}:${String(operationId)}`,
        acceptedAt: options.clock(),
      };
    }
    if (result.kind === "operation-failed") {
      return turnNotAccepted({
        kind: "failed",
        reason: "provider-launch-failed",
        message: result.failure.message,
      });
    }
    const failure = {
      kind: "failed",
      reason: "provider-launch-failed",
      message: "The provider did not accept the automation’s first turn.",
    } as const;
    // A recovered turn that completed, or that the person interrupted, was
    // accepted and may have begun steps, so its run stays for the person.
    if (
      result.kind === "provider-turn-state" &&
      (result.state === "completed" || result.state === "interrupted")
    ) {
      return failure;
    }
    return turnNotAccepted(failure);
  } catch (error) {
    return turnNotAccepted({
      kind: "failed",
      reason: "recovery-failed",
      message: error instanceof Error ? error.message : "Provider turn recovery failed.",
    });
  }
}

/**
 * The level a run's turn in an existing thread asks for: the level the
 * routine was given, when it has one. A follow-up or an in-thread routine
 * with no stored level runs at its thread's current level, which the person
 * set themselves, so it names none.
 */
function turnExecutionPolicy(run: AutomationThreadRun): {
  readonly executionPolicy?: ReturnType<typeof threadAccessOf>["executionPolicy"];
} {
  const snapshot = run.definitionSnapshot;
  if (
    (!automationIsFollowUp(snapshot) && !automationRunsInThread(snapshot)) ||
    snapshot.projectLevel === "opted-in" ||
    snapshot.runLevel === undefined
  )
    return {};
  return {
    executionPolicy: threadAccessOf(permissionModeOfFolderThreadAccess(snapshot.runLevel))
      .executionPolicy,
  };
}

/**
 * Whether a run's turn in an existing thread was given Auto, which shares
 * Ask first's posture and differs only here; the thread's own Auto does not
 * stand in for it (see {@link turnExecutionPolicy}).
 */
function turnAutoApprove(run: AutomationThreadRun): boolean {
  const snapshot = run.definitionSnapshot;
  return (
    turnExecutionPolicy(run).executionPolicy !== undefined &&
    snapshot.runLevel !== undefined &&
    threadAccessOf(permissionModeOfFolderThreadAccess(snapshot.runLevel)).autoApprove
  );
}

/** The thread's checkout and current level, read once for the turn. */
async function resolveThread(
  options: CreateAutomationCheckoutDispatchPortOptions,
  input: {
    readonly threadId: ThreadId;
    readonly scopeId: WindowId;
    readonly run: AutomationThreadRun;
  },
): Promise<
  { readonly checkoutId: string; readonly executionPolicy: ProviderExecutionPolicy } | undefined
> {
  try {
    const bootstrap = await options.checkoutThreadService.bootstrap(input.scopeId);
    const match = bootstrap.threads.find((thread) => String(thread.id) === String(input.threadId));
    if (match !== undefined)
      return { checkoutId: String(match.checkoutId), executionPolicy: match.executionPolicy };
  } catch {
    // Fall through.
  }
  return undefined;
}

async function readThreadIfPresent(
  checkoutThreadService: AutomationCheckoutThreadRouteService,
  scopeId: WindowId,
  threadId: ThreadId,
): Promise<boolean> {
  try {
    const bootstrap = await checkoutThreadService.bootstrap(scopeId);
    return bootstrap.threads.some((thread) => String(thread.id) === String(threadId));
  } catch {
    return false;
  }
}

function automationDeliveryBranch(occurrenceKey: string): string {
  const digest = createHash("sha256")
    .update("octant.automation-delivery-branch.v1\0")
    .update(occurrenceKey)
    .digest("hex")
    .slice(0, 12);
  return `automation/${digest}`;
}

function mapCreationFailure(
  error: unknown,
): "thread-creation-failed" | "unavailable" | "unauthorized" | "conflict" {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("unauthorized")) return "unauthorized";
  if (message.includes("conflict") || message.includes("already exists")) return "conflict";
  if (message.includes("unavailable") || message.includes("waiting")) return "unavailable";
  return "thread-creation-failed";
}

export function automationCodeEvidenceFromText(): {
  readonly put: (value: string) => CodeEvidenceReference;
} {
  return {
    put: (value: string) => {
      const bytes = new TextEncoder().encode(value);
      const digest = createHash("sha256").update(bytes).digest("hex");
      const idBytes = Buffer.from(digest.slice(0, 32), "hex");
      idBytes[6] = ((idBytes[6] as number) & 0x0f) | 0x40;
      idBytes[8] = ((idBytes[8] as number) & 0x3f) | 0x80;
      const hex = idBytes.toString("hex");
      const contentId =
        `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}` as CodeEvidenceContentId;
      return {
        contentId,
        digest,
        byteLength: bytes.byteLength,
      };
    },
  };
}
