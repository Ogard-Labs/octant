import { randomUUID } from "node:crypto";
import {
  CoordinatorStartInput,
  CoordinatorWorkerChoice,
  CoordinatorWorkerRole,
  MAX_CHECKOUT_THREAD_TITLE_LENGTH,
  MAX_COORDINATOR_START_AFTER,
  ProjectId,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
  ThreadId,
  UtcTimestamp,
  type CoordinatorAutomaticRoutingRecord,
  type CoordinatorStartInput as CoordinatorStartInputType,
  type CoordinatorWorkerChoice as CoordinatorWorkerChoiceType,
  type ProviderExecutionPolicy as ProviderExecutionPolicyType,
  type ProviderInstanceId as ProviderInstanceIdType,
  type ProviderModelId as ProviderModelIdType,
  type ProviderModelOptionValues as ProviderModelOptionValuesType,
} from "@octant/contracts";
import { Schema } from "effect";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

/**
 * Durable journal record of coordinator worker starts queued behind `after`
 * prerequisites and durable automatic-start routing history
 * (docs/design/coordinator-threads.md). One aggregate per coordinator thread,
 * so thread purge removes records cleanly and host restart recovers pending
 * starts and automatic history without losing them.
 */
export const COORDINATOR_STAGED_START_AGGREGATE_TYPE = "coordinator-staged-start";

export const COORDINATOR_STAGED_START_EVENT_NAMES = {
  queued: "coordinator.staged-start-queued@1",
  settled: "coordinator.staged-start-settled@1",
  automaticStartRecorded: "coordinator.automatic-start-recorded@1",
} as const;

const Id = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(128)),
);

const BoundedText = (max: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(max));

export const CoordinatorStagedStartQueued = Schema.Struct({
  stagedStartId: Schema.String.check(Schema.isGUID()),
  /** Where the worker goes: the coordinator's own Project, or one in its scope. */
  projectId: Id,
  /** The scope entry the work was queued under, in another Project. */
  scopeEntryId: Schema.optional(Id),
  windowId: Id,
  /** Empty for a worker made at once, which waits only for its first turn. */
  after: Schema.Array(Id).check(Schema.isMaxLength(MAX_COORDINATOR_START_AFTER)),
  baseFromDependency: Schema.optional(Schema.Literal(true)),
  profileAllowsStart: Schema.Boolean,
  assignmentId: Schema.optional(Id),
  call: CoordinatorStartInput,
  queuedAt: Schema.String.pipe(Schema.check(Schema.isMaxLength(64))),
  /**
   * Host-preserved approval metadata when this staged start came from an
   * approved coordinator proposal. Preserves exact approved executionPolicy
   * (including read-only `plan`), role choice, model, and options. Strict is
   * not among them: a worker follows its own Project and Settings.
   */
  approvedFromProposal: Schema.optional(Schema.Literal(true)),
  approvedExecutionPolicy: Schema.optional(ProviderExecutionPolicy),
  approvedProviderInstanceId: Schema.optional(ProviderInstanceId),
  approvedModelId: Schema.optional(ProviderModelId),
  approvedModelOptionValues: Schema.optional(ProviderModelOptionValues),
  approvedChoice: Schema.optional(CoordinatorWorkerChoice),
  approvedModelName: Schema.optional(BoundedText(256)),
  /** The base branch the proposal showed the person. */
  approvedBranchBase: Schema.optional(BoundedText(256)),
  approvedNeedsImages: Schema.optional(Schema.Literal(true)),
  approvedReviewedProviderKind: Schema.optional(BoundedText(128)),
});
export type CoordinatorStagedStartQueued = typeof CoordinatorStagedStartQueued.Type;

export const CoordinatorStagedStartSettled = Schema.Struct({
  stagedStartId: Schema.String.check(Schema.isGUID()),
  outcome: Schema.Literals(["dispatched", "blocked", "cancelled"]),
  workerThreadId: Schema.optional(Id),
  reason: Schema.optional(Schema.String.pipe(Schema.check(Schema.isMaxLength(400)))),
});
export type CoordinatorStagedStartSettled = typeof CoordinatorStagedStartSettled.Type;

export const CoordinatorAutomaticStartRecorded = Schema.Struct({
  dispatchMode: Schema.Literal("automatic"),
  assignmentId: Id,
  workerThreadId: ThreadId,
  title: BoundedText(MAX_CHECKOUT_THREAD_TITLE_LENGTH),
  destinationProjectId: ProjectId,
  destinationProjectName: BoundedText(160),
  checkoutKind: Schema.optional(BoundedText(64)),
  branchBase: Schema.optional(BoundedText(256)),
  providerInstanceId: ProviderInstanceId,
  providerName: BoundedText(160),
  modelId: ProviderModelId,
  modelName: BoundedText(256),
  role: Schema.optional(CoordinatorWorkerRole),
  selectionReason: Schema.optional(BoundedText(400)),
  accessLevel: ProviderExecutionPolicy,
  strict: Schema.optional(Schema.Boolean),
  prerequisites: Schema.Array(Id).check(Schema.isMaxLength(MAX_COORDINATOR_START_AFTER)),
  recordedAt: UtcTimestamp,
});
export type CoordinatorAutomaticStartRecorded = typeof CoordinatorAutomaticStartRecorded.Type;

export function registerCoordinatorStagedStartEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(COORDINATOR_STAGED_START_EVENT_NAMES.queued, 1, CoordinatorStagedStartQueued)
    .register(COORDINATOR_STAGED_START_EVENT_NAMES.settled, 1, CoordinatorStagedStartSettled)
    .register(
      COORDINATOR_STAGED_START_EVENT_NAMES.automaticStartRecorded,
      1,
      CoordinatorAutomaticStartRecorded,
    );
}

export interface QueuedCoordinatorStart {
  readonly stagedStartId: string;
  readonly coordinatorThreadId: string;
  readonly projectId: string;
  readonly scopeEntryId?: string;
  readonly windowId: string;
  readonly after: ReadonlyArray<string>;
  readonly baseFromDependency?: true;
  readonly profileAllowsStart: boolean;
  readonly assignmentId?: string;
  readonly call: CoordinatorStartInputType;
  readonly queuedAt: string;
  readonly approvedFromProposal?: true;
  readonly approvedExecutionPolicy?: ProviderExecutionPolicyType;
  readonly approvedProviderInstanceId?: ProviderInstanceIdType;
  readonly approvedModelId?: ProviderModelIdType;
  readonly approvedModelOptionValues?: ProviderModelOptionValuesType;
  readonly approvedChoice?: CoordinatorWorkerChoiceType;
  readonly approvedModelName?: string;
  readonly approvedBranchBase?: string;
  readonly approvedNeedsImages?: true;
  readonly approvedReviewedProviderKind?: string;
}

/**
 * Whose work a thread's open queue holds: `approved` when a person approved
 * at least one of its starts, `own` when the thread queued every one by
 * itself, and nothing when the queue is empty.
 */
export function queuedStartsStanding(
  open: ReadonlyArray<Pick<QueuedCoordinatorStart, "approvedFromProposal">>,
): "approved" | "own" | undefined {
  if (open.length === 0) return undefined;
  return open.some((start) => start.approvedFromProposal === true) ? "approved" : "own";
}

export interface CoordinatorStagedStartRecord extends QueuedCoordinatorStart {
  readonly status: "queued" | "dispatched" | "blocked" | "cancelled";
  readonly workerThreadId?: string;
  readonly reason?: string;
  readonly settledAt?: string;
}

export interface CoordinatorStagedStarts {
  readonly queued: (coordinatorThreadId: string, item: CoordinatorStagedStartQueued) => void;
  readonly settled: (coordinatorThreadId: string, settled: CoordinatorStagedStartSettled) => void;
  /** Durably records an automatic-start worker's routing facts at dispatch time. */
  readonly recordAutomaticStart?: (
    coordinatorThreadId: string,
    record: CoordinatorAutomaticStartRecorded,
  ) => void;
  /** All currently queued (unsettled) staged starts across coordinators, oldest first. */
  readonly open: () => ReadonlyArray<QueuedCoordinatorStart>;
  /** Currently queued staged starts for one coordinator. */
  readonly openFor: (coordinatorThreadId: string) => ReadonlyArray<QueuedCoordinatorStart>;
  /** All recorded staged starts for one coordinator (queued, dispatched, blocked, cancelled). */
  readonly historyFor?: (
    coordinatorThreadId: string,
  ) => ReadonlyArray<CoordinatorStagedStartRecord>;
  /** Durably recorded automatic-start routing history for one coordinator. */
  readonly automaticStartsFor?: (
    coordinatorThreadId: string,
  ) => ReadonlyArray<CoordinatorAutomaticRoutingRecord>;
}

const REPLAY_BATCH_SIZE = 1_000;
const decodeQueued = Schema.decodeUnknownSync(CoordinatorStagedStartQueued, {
  onExcessProperty: "error",
});
const decodeSettled = Schema.decodeUnknownSync(CoordinatorStagedStartSettled, {
  onExcessProperty: "error",
});
const decodeAutomaticStart = Schema.decodeUnknownSync(CoordinatorAutomaticStartRecorded, {
  onExcessProperty: "error",
});

export function createCoordinatorStagedStartJournal(options: {
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly connection: SqliteConnection;
  readonly clock: () => string;
  readonly uuid?: () => string;
  readonly redact?: (text: string) => string;
}): CoordinatorStagedStarts {
  const uuid = options.uuid ?? randomUUID;
  const redact = options.redact;
  const scrub = (item: CoordinatorStagedStartQueued): CoordinatorStagedStartQueued =>
    redact === undefined
      ? item
      : {
          ...item,
          call: {
            ...item.call,
            title: redact(item.call.title).trim() || item.call.title,
            prompt: redact(item.call.prompt).trim() || item.call.prompt,
            ...(item.call.why === undefined
              ? {}
              : { why: redact(item.call.why).trim() || item.call.why }),
          },
          ...(item.approvedChoice?.why === undefined
            ? {}
            : {
                approvedChoice: {
                  ...item.approvedChoice,
                  why: redact(item.approvedChoice.why).trim() || item.approvedChoice.why,
                },
              }),
        };
  const scrubAutomatic = (
    record: CoordinatorAutomaticStartRecorded,
  ): CoordinatorAutomaticStartRecorded =>
    redact === undefined
      ? record
      : {
          ...record,
          title: redact(record.title).trim() || record.title,
          ...(record.selectionReason === undefined
            ? {}
            : {
                selectionReason: redact(record.selectionReason).trim() || record.selectionReason,
              }),
        };
  const append = (coordinatorThreadId: string, eventName: string, payload: unknown) => {
    options.journal.append({
      aggregate: {
        aggregateType: COORDINATOR_STAGED_START_AGGREGATE_TYPE,
        aggregateId: coordinatorThreadId,
      },
      expectedVersion: readAggregateVersion(
        options.connection,
        COORDINATOR_STAGED_START_AGGREGATE_TYPE,
        coordinatorThreadId,
      ),
      events: [
        {
          eventId: uuid(),
          eventName,
          eventVersion: 1,
          correlationId: uuid(),
          actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: options.clock() as never,
          payload,
        },
      ],
    });
  };
  const replay = (): {
    readonly staged: ReadonlyArray<CoordinatorStagedStartRecord>;
    readonly automatic: ReadonlyMap<string, ReadonlyArray<CoordinatorAutomaticRoutingRecord>>;
  } => {
    const records = new Map<string, CoordinatorStagedStartRecord>();
    const automaticByCoordinator = new Map<
      string,
      Map<string, CoordinatorAutomaticRoutingRecord>
    >();
    let afterSequence = 0;
    for (;;) {
      const batch = options.journal.replayAggregateType({
        aggregateType: COORDINATOR_STAGED_START_AGGREGATE_TYPE,
        afterSequence,
        limit: REPLAY_BATCH_SIZE,
      });
      for (const frame of batch) {
        if (frame.eventName === COORDINATOR_STAGED_START_EVENT_NAMES.queued) {
          const item = decodeQueued(frame.payload);
          records.set(item.stagedStartId, {
            stagedStartId: item.stagedStartId,
            coordinatorThreadId: frame.aggregateId,
            projectId: item.projectId,
            ...(item.scopeEntryId === undefined ? {} : { scopeEntryId: item.scopeEntryId }),
            windowId: item.windowId,
            after: item.after,
            ...(item.baseFromDependency === undefined
              ? {}
              : { baseFromDependency: item.baseFromDependency }),
            profileAllowsStart: item.profileAllowsStart,
            ...(item.assignmentId === undefined ? {} : { assignmentId: item.assignmentId }),
            call: item.call,
            queuedAt: item.queuedAt,
            ...(item.approvedFromProposal === undefined
              ? {}
              : { approvedFromProposal: item.approvedFromProposal }),
            ...(item.approvedExecutionPolicy === undefined
              ? {}
              : { approvedExecutionPolicy: item.approvedExecutionPolicy }),
            ...(item.approvedProviderInstanceId === undefined
              ? {}
              : { approvedProviderInstanceId: item.approvedProviderInstanceId }),
            ...(item.approvedModelId === undefined
              ? {}
              : { approvedModelId: item.approvedModelId }),
            ...(item.approvedModelOptionValues === undefined
              ? {}
              : { approvedModelOptionValues: item.approvedModelOptionValues }),
            ...(item.approvedChoice === undefined ? {} : { approvedChoice: item.approvedChoice }),
            ...(item.approvedModelName === undefined
              ? {}
              : { approvedModelName: item.approvedModelName }),
            ...(item.approvedBranchBase === undefined
              ? {}
              : { approvedBranchBase: item.approvedBranchBase }),
            ...(item.approvedNeedsImages === undefined
              ? {}
              : { approvedNeedsImages: item.approvedNeedsImages }),
            ...(item.approvedReviewedProviderKind === undefined
              ? {}
              : { approvedReviewedProviderKind: item.approvedReviewedProviderKind }),
            status: "queued",
          });
        } else if (frame.eventName === COORDINATOR_STAGED_START_EVENT_NAMES.settled) {
          const settled = decodeSettled(frame.payload);
          const existing = records.get(settled.stagedStartId);
          if (existing !== undefined) {
            records.set(settled.stagedStartId, {
              ...existing,
              status: settled.outcome,
              ...(settled.workerThreadId === undefined
                ? {}
                : { workerThreadId: settled.workerThreadId }),
              ...(settled.reason === undefined ? {} : { reason: settled.reason }),
              settledAt: String(frame.occurredAt),
            });
          }
        } else if (
          frame.eventName === COORDINATOR_STAGED_START_EVENT_NAMES.automaticStartRecorded
        ) {
          const record = decodeAutomaticStart(frame.payload);
          const map =
            automaticByCoordinator.get(frame.aggregateId) ??
            new Map<string, CoordinatorAutomaticRoutingRecord>();
          map.set(String(record.workerThreadId), record);
          automaticByCoordinator.set(frame.aggregateId, map);
        }
        afterSequence = frame.globalSequence;
      }
      if (batch.length < REPLAY_BATCH_SIZE) break;
    }
    const automatic = new Map<string, ReadonlyArray<CoordinatorAutomaticRoutingRecord>>();
    for (const [coordinatorId, map] of automaticByCoordinator) {
      automatic.set(coordinatorId, [...map.values()]);
    }
    return { staged: [...records.values()], automatic };
  };
  const replayOpen = (): ReadonlyArray<QueuedCoordinatorStart> =>
    replay().staged.filter((item) => item.status === "queued");
  return {
    queued: (coordinatorThreadId, item) =>
      append(coordinatorThreadId, COORDINATOR_STAGED_START_EVENT_NAMES.queued, scrub(item)),
    settled: (coordinatorThreadId, settled) =>
      append(coordinatorThreadId, COORDINATOR_STAGED_START_EVENT_NAMES.settled, settled),
    recordAutomaticStart: (coordinatorThreadId, record) =>
      append(
        coordinatorThreadId,
        COORDINATOR_STAGED_START_EVENT_NAMES.automaticStartRecorded,
        scrubAutomatic(record),
      ),
    open: () => replayOpen(),
    openFor: (coordinatorThreadId) =>
      replayOpen().filter((item) => item.coordinatorThreadId === coordinatorThreadId),
    historyFor: (coordinatorThreadId) =>
      replay().staged.filter((item) => item.coordinatorThreadId === coordinatorThreadId),
    automaticStartsFor: (coordinatorThreadId) => replay().automatic.get(coordinatorThreadId) ?? [],
  };
}
