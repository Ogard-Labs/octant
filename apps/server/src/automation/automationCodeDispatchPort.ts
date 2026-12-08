import { createHash } from "node:crypto";
import {
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  automationFollowUpTurnPrompt,
  automationIsFollowUp,
  automationRunsInThread,
  automationThreadFinishedTargetReference,
  automationThreadFinishedTurnPrompt,
  decodeCodeDeliveryTarget,
  type AutomationRun,
  type AutomationRunLevel,
  type CodeEvidenceContentId,
  type CodeEvidenceReference,
  type CodeOperationCommand,
  type CodeOperationResult,
  type CodeThreadId,
  type PermissionMode,
  type ProjectId,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import {
  clampWorkAccess,
  permissionModeOfWorkAccess,
  threadAccessOf,
  workAccessOfPermissionMode,
} from "@octant/domain";
import type {
  AutomationCodeDispatchPort,
  AutomationFirstTurnLaunchOutcome,
  AutomationThreadCreationOutcome,
} from "./automationModeDispatchPorts";
import { automationThreadTitle } from "./automationDispatchService";
import { automationDispatchPromptText, automationFileContext } from "./automationFileContext";
import type { CodeOperationExecuteOptions } from "../code/codeOperationService";
import { automationPromptDigest } from "./automationAuthorityRevalidation";
import { automationCodeOperationId } from "./automationRunIdentity";

export interface AutomationCodeRouteService {
  readonly execute: (
    scopeId: WindowId,
    command: unknown,
  ) => Promise<{
    readonly kind: string;
    readonly thread?: { readonly id: CodeThreadId; readonly checkoutId?: string };
  }>;
  readonly bootstrap: (windowId: WindowId) => Promise<{
    readonly threads: ReadonlyArray<{ readonly id: CodeThreadId; readonly checkoutId: string }>;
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
  readonly put: (text: string) => CodeEvidenceReference;
}

export type AutomationSourceBranch =
  | { readonly kind: "branch"; readonly name: string }
  | { readonly kind: "unavailable"; readonly message: string };

export interface CreateAutomationCodeDispatchPortOptions {
  readonly codeService: AutomationCodeRouteService;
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
    run: AutomationRun,
  ) => AutomationSourceBranch | Promise<AutomationSourceBranch>;
  readonly startFromOrigin?: boolean;
  readonly remoteName?: string;
  /**
   * The mode a new thread in this Project starts in now: the Project's own
   * choice, else Settings › Code › Access. Read at each run, for a routine
   * the person opted into its Project's level.
   */
  readonly projectLevel?: (projectId: ProjectId) => PermissionMode;
  readonly prepareFileInput?: (
    run: AutomationRun,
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
export function createAutomationCodeDispatchPort(
  options: CreateAutomationCodeDispatchPortOptions,
): AutomationCodeDispatchPort {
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
  options: CreateAutomationCodeDispatchPortOptions,
  input: {
    readonly run: AutomationRun;
    readonly threadId: CodeThreadId;
    readonly title: string;
    readonly scopeId: WindowId;
  },
): Promise<AutomationThreadCreationOutcome> {
  const existing = await readThreadIfPresent(options.codeService, input.scopeId, input.threadId);
  if (existing) {
    return { kind: "existing", threadId: input.threadId as never };
  }

  const snapshot = input.run.definitionSnapshot;
  if (snapshot.binding.kind !== "code") {
    return {
      kind: "failed",
      reason: "thread-creation-failed",
      message: "Code Automation binding is missing.",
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
    const created = await options.codeService.execute(input.scopeId, {
      kind: "create-managed-code-thread",
      threadId: input.threadId,
      projectId: snapshot.projectId,
      bindingRevisionId: snapshot.binding.bindingRevisionId,
      title: input.title.length > 0 ? input.title : automationThreadTitle(snapshot.displayName),
      providerInstanceId: snapshot.executionProfile.providerInstanceId,
      modelId: snapshot.executionProfile.modelId,
      // Asks first unless the person opted this routine into the level the
      // Project's new threads start at, Full access included.
      ...(options.projectLevel !== undefined && snapshot.projectLevel === "opted-in"
        ? threadAccessOf(options.projectLevel(snapshot.projectId))
        : options.projectLevel !== undefined && snapshot.runLevel !== undefined
          ? threadAccessOf(
              runLevelMode(options.projectLevel(snapshot.projectId), snapshot.runLevel),
            )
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
      message: "Managed Code thread creation did not return a thread receipt.",
    };
  } catch (error) {
    return {
      kind: "failed",
      reason: mapCreationFailure(error),
      message: error instanceof Error ? error.message : "Managed Code thread creation failed.",
    };
  }
}

async function startOrRecover(
  options: CreateAutomationCodeDispatchPortOptions,
  input: {
    readonly run: AutomationRun;
    readonly threadId: CodeThreadId;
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
      message: "The retained Code routine input does not match its dispatch intent.",
    };
  const prompt = options.evidence.put(
    input.run.occurrence.kind === "thread-finished"
      ? automationThreadFinishedTurnPrompt(
          snapshot.taskPrompt,
          automationThreadFinishedTargetReference(input.run.occurrence),
        )
      : inThisThread
        ? automationFollowUpTurnPrompt(automationDispatchPromptText(input.run))
        : automationDispatchPromptText(input.run),
  );
  const operationId = automationCodeOperationId(input.run);
  const sessionId = input.firstTurnRequestId;
  const checkoutId = await resolveCheckoutId(options, input);
  if (checkoutId === undefined) {
    return {
      kind: "failed",
      reason: "provider-launch-failed",
      message: "Code thread checkout is unavailable for the Automation first turn.",
    };
  }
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
      routineRun: { automationId: input.run.automationId, runId: input.run.id },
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
        runtimeReceipt: `code-operation:${String(operationId)}`,
        acceptedAt: options.clock(),
      };
    }
    if (result.kind === "operation-failed") {
      return {
        kind: "failed",
        reason: "provider-launch-failed",
        message: result.failure.message,
      };
    }
    return {
      kind: "failed",
      reason: "provider-launch-failed",
      message: "Code provider turn did not accept the Automation first turn.",
    };
  } catch (error) {
    return {
      kind: "failed",
      reason: "recovery-failed",
      message: error instanceof Error ? error.message : "Code provider turn recovery failed.",
    };
  }
}

/**
 * The level a run's turn in an existing thread asks for; the host only ever
 * narrows a turn. A follow-up goes into a thread a person may since have
 * widened, so its turn asks first all the same unless the person opted the
 * routine into the Project's level or picked one. An in-thread routine with
 * no stored level runs at its thread's current level, which the person set
 * themselves, so it names none; a webhook run still asks first at most.
 */
function turnExecutionPolicy(run: AutomationRun): {
  readonly executionPolicy?: ReturnType<typeof threadAccessOf>["executionPolicy"];
} {
  const snapshot = run.definitionSnapshot;
  const inThread = automationRunsInThread(snapshot);
  if ((!automationIsFollowUp(snapshot) && !inThread) || snapshot.projectLevel === "opted-in")
    return {};
  if (snapshot.runLevel !== undefined)
    return {
      executionPolicy: threadAccessOf(permissionModeOfWorkAccess(snapshot.runLevel))
        .executionPolicy,
    };
  const webhook =
    snapshot.trigger.kind === "integration-event" &&
    snapshot.trigger.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID;
  return inThread && !webhook ? {} : { executionPolicy: "approval-gated" };
}

/**
 * The mode a run uses when the person picked a level on the routine: the lower
 * of that and the mode the Project's new threads start in, so a pick lowers a
 * run and never raises it. Plan holds no level here and asks first.
 */
function runLevelMode(projectMode: PermissionMode, picked: AutomationRunLevel): PermissionMode {
  return permissionModeOfWorkAccess(
    clampWorkAccess(
      projectMode === "plan" ? "ask-first" : workAccessOfPermissionMode(projectMode),
      picked,
    ),
  );
}

async function resolveCheckoutId(
  options: CreateAutomationCodeDispatchPortOptions,
  input: {
    readonly threadId: CodeThreadId;
    readonly scopeId: WindowId;
    readonly run: AutomationRun;
  },
): Promise<string | undefined> {
  try {
    const bootstrap = await options.codeService.bootstrap(input.scopeId);
    const match = bootstrap.threads.find((thread) => String(thread.id) === String(input.threadId));
    if (match !== undefined) return String(match.checkoutId);
  } catch {
    // Fall through.
  }
  return undefined;
}

async function readThreadIfPresent(
  codeService: AutomationCodeRouteService,
  scopeId: WindowId,
  threadId: CodeThreadId,
): Promise<boolean> {
  try {
    const bootstrap = await codeService.bootstrap(scopeId);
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
