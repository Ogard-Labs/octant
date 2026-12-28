import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  decodeAutomationRun,
  decodeFolderlessSubmissionId,
  decodeFolderTurnId,
  decodeCodeOperationId,
  deriveAutomationOccurrenceKey,
  type AutomationDefinition,
  type AutomationDefinitionSnapshot,
  type AutomationFirstTurnRequestId,
  type AutomationOccurrence,
  type AutomationOccurrenceKeyText,
  type AutomationRun,
  type AutomationRunId,
  type AutomationThreadDefinition,
  type AutomationThreadDefinitionSnapshot,
  type AutomationThreadRun,
  type UtcTimestamp,
} from "@octant/contracts";

/**
 * Derive a stable UUID from an occurrence identity so retried commands,
 * scheduler restarts, and crash recovery all name the same aggregate.
 * Formatted as a version-4/variant-1 UUID to satisfy the strict contract id
 * schemas while remaining fully deterministic.
 */
export function deterministicAutomationUuid(seed: string): string {
  const bytes = createHash("sha256").update(seed).digest();
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function automationFolderTurnId(run: AutomationRun) {
  return decodeFolderTurnId(
    deterministicAutomationUuid(
      `automation-${THREAD_PROTOCOL.folderTurn}:${String(run.occurrenceKey)}`,
    ),
  );
}

export function automationCodeOperationId(run: AutomationRun) {
  return decodeCodeOperationId(
    deterministicAutomationUuid(
      `automation-${THREAD_ROUTE.checkout}-op:${String(run.occurrenceKey)}`,
    ),
  );
}

/**
 * The submission identity a folderless run's task turn is sent under. The dispatch
 * port sends with it, so a retry finds the turn it already sent, and the
 * scheduler finds the same turn by it to read the run's outcome.
 */
export function automationFolderlessSubmissionId(run: AutomationRun) {
  return decodeFolderlessSubmissionId(
    deterministicAutomationUuid(
      `automation-${THREAD_PROTOCOL.textTurn}:${String(run.occurrenceKey)}`,
    ),
  );
}

/** The durable one-run-per-occurrence claim identity. */
export function automationRunIdForOccurrence(
  occurrenceKey: AutomationOccurrenceKeyText,
): AutomationRunId {
  return deterministicAutomationUuid(`automation-run:${occurrenceKey}`) as AutomationRunId;
}

/** The idempotent first-turn request identity retried across restarts. */
export function automationFirstTurnRequestIdForOccurrence(
  occurrenceKey: AutomationOccurrenceKeyText,
): AutomationFirstTurnRequestId {
  return deterministicAutomationUuid(
    `automation-first-turn:${occurrenceKey}`,
  ) as AutomationFirstTurnRequestId;
}

export interface BuildAutomationRunForOccurrenceInput {
  readonly definition: AutomationDefinition;
  readonly occurrence: AutomationOccurrence;
  readonly now: UtcTimestamp;
}

/**
 * Build the queued version-1 run for one occurrence of a definition. The run
 * id doubles as the occurrence claim, so building the same occurrence twice
 * always names the same aggregate. The definition and authority snapshots are
 * copied immutably from the exact definition revision that owns the
 * occurrence; the caller must pass that revision.
 */
export function buildAutomationRunForOccurrence(
  input: BuildAutomationRunForOccurrenceInput & { readonly definition: AutomationThreadDefinition },
): AutomationThreadRun;
export function buildAutomationRunForOccurrence(
  input: BuildAutomationRunForOccurrenceInput,
): AutomationRun;
export function buildAutomationRunForOccurrence(
  input: BuildAutomationRunForOccurrenceInput,
): AutomationRun {
  const { definition, occurrence, now } = input;
  const occurrenceKey = deriveAutomationOccurrenceKey(occurrence);
  return decodeAutomationRun({
    id: automationRunIdForOccurrence(occurrenceKey),
    automationId: definition.id,
    occurrence,
    occurrenceKey,
    scheduledAt: occurrence.kind === "scheduled" ? occurrence.scheduledAt : null,
    claimedAt: now,
    definitionSnapshot: captureAutomationDefinitionSnapshot(definition),
    ...(definition.targetPolicy === "workflow-run"
      ? {}
      : {
          authoritySnapshot: {
            ...definition.authorityProfile,
            capturedAt: now,
          },
        }),
    firstTurnRequestId: automationFirstTurnRequestIdForOccurrence(occurrenceKey),
    lifecycle: "queued",
    notificationRefs: [],
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

/** Capture the same closed definition used by dispatch and source preflight. */
export function captureAutomationDefinitionSnapshot(
  definition: AutomationThreadDefinition,
): AutomationThreadDefinitionSnapshot;
export function captureAutomationDefinitionSnapshot(
  definition: AutomationDefinition,
): AutomationDefinitionSnapshot;
export function captureAutomationDefinitionSnapshot(
  definition: AutomationDefinition,
): AutomationDefinitionSnapshot {
  const shared = {
    automationId: definition.id,
    definitionRevision: definition.definitionRevision,
    displayName: definition.displayName,
    hostId: definition.hostId,
    mode: definition.mode,
    projectId: definition.projectId,
    projectVersion: definition.projectVersion,
    binding: definition.binding,
    trigger: definition.trigger,
    missedRunPolicy: definition.missedRunPolicy,
  };
  if (definition.targetPolicy === "workflow-run") {
    return {
      ...shared,
      mode: definition.mode,
      targetPolicy: definition.targetPolicy,
      workflow: definition.workflow,
    };
  }
  return {
    ...shared,
    taskPrompt: definition.taskPrompt,
    executionProfile: definition.executionProfile,
    authorityProfile: definition.authorityProfile,
    deliveryTarget: definition.deliveryTarget,
    targetPolicy: definition.targetPolicy,
    ...(definition.projectLevel === undefined ? {} : { projectLevel: definition.projectLevel }),
    ...(definition.runLevel === undefined ? {} : { runLevel: definition.runLevel }),
    ...(definition.quietWhenNothingToDo === true ? { quietWhenNothingToDo: true as const } : {}),
    ...(definition.agentMerge === undefined ? {} : { agentMerge: definition.agentMerge }),
    ...(definition.sessionPolicy === undefined ? {} : { sessionPolicy: definition.sessionPolicy }),
    ...(definition.playbookName === undefined ? {} : { playbookName: definition.playbookName }),
  };
}
