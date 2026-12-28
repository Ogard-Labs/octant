// Notifications for ordinary threads.
//
// The host observes thread lifecycle facts as the journal commits them, in
// every mode: a folderless attempt, a folder turn, or a Code provider turn that
// completed, failed, or waits on the person; a Work or Code approval request;
// and an approval or question the harness asked. The asks a host service
// holds in memory (an MCP tool approval, a memory or routine proposal, an
// image offer, a Browser approval or sign-in card) are not journaled when they
// are raised, so their services announce them here directly. Each becomes at most one
// notification per device for its thread, kind, and run, within the device's
// rate limit, and only for a device that still stands, wants that kind, and
// could read the thread.
//
// A thread move a window holds here for an owner phone is told the same way,
// once per wait and only to phones on this host's owner list: that a move
// waits and the destination's name, nothing about its threads.
//
// Every payload is built through the single domain builder (`buildPushAlert`)
// with the host's held-secret snapshot, so every free-text field passes the
// host-side secret check (failing closed to the generic placeholder when the
// check cannot run). The journal gets one receipt per notification (kind,
// device, thread, outcome, time) and nothing else; a delivery that fails never
// moves a thread, run, or approval. Nothing here logs content, tokens, or secrets.

import { createHash, createHmac } from "node:crypto";
import { Option, Schema } from "effect";
import {
  decodeRemotePushDeliveryRecordedV1,
  decodeRemotePushDeviceJoinedDeliveryRecordedV1,
  decodeRemotePushSummaryDeliveryRecordedV1,
  decodeRemotePushTestDeliveryRecordedV1,
  REMOTE_PUSH_SUMMARY_DELIVERY_EVENT_NAMES,
  REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES,
  type RemotePushTestResultV1,
  REMOTE_PUSH_DELIVERY_EVENT_NAMES,
  REMOTE_PUSH_DEVICE_JOINED_DELIVERY_EVENT_NAMES,
  type ThreadRoute,
  type CodeProjectPullRequestRow,
  type TaskUpdate,
  type TaskFollowCondition,
  type MobileThreadViews,
  type RemotePushAlertKind,
  type RemotePushDeliveryOutcome,
  type RemotePushNotificationKind,
  type StableHostId,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  buildPushAlert,
  remotePushDedupeKey,
  remotePushPreferenceAllows,
  remotePushWantsNewDevices,
  threadPushDelivery,
  type CheckedPushMessageV2,
  type HeldSecretSnapshot,
} from "@octant/domain/push-notification-policy";
import { deriveConservativeReadyToMerge } from "@octant/domain/thread-board-pull-request-policy";
import type { PushDeliveryTransport } from "../automation/pushDeliveryTransport";
import type { Journal } from "../persistence/journal";
import { COORDINATOR_ESCALATION_EVENT_NAMES } from "../coordinator/coordinatorEscalationJournal";
import { RemotePushRateWindows } from "../push/remotePushRateWindows";
import type { PushNotificationTokenStore, PushTokenRecord } from "./pushNotificationTokenStore";

/** Each notification to one device is one aggregate holding its one receipt. */
export const PUSH_DELIVERY_AGGREGATE = "remote-push-delivery";
const TEST_NOTIFICATION_INTERVAL_MS = 30_000;
const REQUEST_DELAY_MS = 3_000;

interface NotificationThread {
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly projectName?: string;
  readonly projectId?: string;
  readonly coordinator?: boolean;
  readonly filters?: MobileThreadViews["filters"];
}

interface RequestArrival {
  readonly key: string;
  readonly delayed: Set<PushTokenRecord>;
  readonly thread: NotificationThread;
  readonly eligible: ReadonlySet<PushTokenRecord>;
  readonly deadline: number;
}

export interface ThreadNotificationDeliveryOptions {
  readonly journal: Pick<Journal, "append" | "replayAggregate">;
  readonly registrations: Pick<
    PushNotificationTokenStore,
    "listDestinations" | "get" | "clear" | "setTaskFollow"
  >;
  readonly turnStartedAt?: (threadId: string) => string | undefined;
  readonly transport: PushDeliveryTransport;
  /** Whether a registered device stands (active, not revoked or expired). */
  readonly hasStanding: (hostId: string, deviceId: string) => boolean;
  /**
   * The thread's mode and title when a paired device could read it, and
   * nothing when it could not (deleted, hidden, or in a mode that is off).
   */
  readonly readThread: (threadId: string) => NotificationThread | undefined;
  /** Update the host's outstanding requests and capture this particular ask, if any. */
  readonly observeCommittedEvent: (event: CommittedFact) => (() => boolean) | undefined;
  readonly openOnDesktop: (threadId: string, mode: ThreadRoute) => boolean;
  /** The name the paired computer shows the phone. */
  readonly computerLabel: () => string;
  /** Reads the host's held secret values for the push-label secret floor. */
  readonly readHeldSecrets: () => Promise<HeldSecretSnapshot>;
  readonly clock: () => string;
  readonly uuid: () => string;
  /** The host's own actor, for the receipts it journals. */
  readonly hostActorId: string;
  /** A matching routine may hold its exact completion until the host has checked settlement. */
  readonly holdCompletion?: (threadId: string, turnId: string, deliver: () => void) => boolean;
  /** Told a fixed sentence when delivery fails; never content, a token, or a secret. */
  readonly onError?: (message: string) => void;
  /**
   * Each device's send windows, shared with automation alerts so one device
   * has one budget however its alerts arise. A host that sends nothing else
   * gets its own.
   */
  readonly rateWindows?: RemotePushRateWindows;
  /** Delayed requests and summaries never keep the host alive. */
  readonly schedule?: (run: () => void, delayMs: number) => void;
}

interface ThreadNotificationFact {
  readonly threadId: string;
  readonly kind: RemotePushNotificationKind;
  readonly runId: string;
  /** Phone receipts distinguish questions even when a provider reuses a request id. */
  readonly questionKey?: string;
  /** Only a matching task follow can receive these additional events. */
  readonly taskUpdate?: TaskUpdate;
  readonly turnId?: string;
  readonly input?: { readonly requestId: string; readonly kind: "approval" | "question" };
  readonly requestPending?: () => boolean;
}

/** A new-device alert this host raised, for every paired phone to hear of. */
export interface DeviceJoinedFact {
  /** The alert's own id: one notification per alert and phone (never put on the wire). */
  readonly alertId: string;
  readonly deviceName: string;
  readonly joined: "hub" | "host";
  /** A device that paired with this host is not told about itself. */
  readonly newDeviceId?: string;
}

interface DeliveryResult {
  readonly outcome: RemotePushDeliveryOutcome;
  readonly failureCategory?: string;
}

/** One notification for one device, whatever it is about. */
interface Delivery {
  readonly destination: PushTokenRecord;
  readonly requestCurrent?: () => boolean;
  /** Which budget it spends, and whether a refusal is counted for the summary. */
  readonly kind: RemotePushAlertKind;
  readonly taskUpdate?: TaskUpdate | undefined;
  readonly receiptId: string;
  readonly collapseOn: string;
  readonly buildMessage: (input: {
    readonly collapseId: string;
    readonly sequence: number;
    readonly occurredAt: UtcTimestamp;
    readonly heldSecrets: HeldSecretSnapshot;
  }) => CheckedPushMessageV2;
  /** The receipt the journal keeps for this delivery; never its text. */
  readonly receipt: (result: DeliveryResult, recordedAt: string) => ReceiptEvent;
}

interface ReceiptEvent {
  readonly eventName: string;
  readonly payload: unknown;
}

export interface CommittedFact {
  readonly eventName: string;
  readonly aggregateId: string;
  readonly payload: unknown;
}

// Only the fields a fact needs are read. The journal has already decoded each
// payload against its registered schema; these narrow it without depending on
// the rest of it.
const Id = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(Schema.check(Schema.isMaxLength(64)));
const FolderlessAttemptUpdated = Schema.Struct({
  attempt: Schema.Struct({
    id: Id,
    turnId: Schema.optional(Id),
    threadId: Id,
    outcome: Schema.String,
    pendingQuestion: Schema.optional(
      Schema.Struct({
        questionIndex: Schema.optional(Schema.Int),
        requestId: Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
          Schema.check(Schema.isMaxLength(128)),
        ),
      }),
    ),
  }),
});
const FolderTurnUpdated = Schema.Struct({
  threadId: Id,
  turnId: Id,
  status: Schema.String,
  carried: Schema.optional(Schema.Literal(true)),
});
const WorkRequestRecorded = Schema.Struct({
  kind: Schema.String,
  request: Schema.Struct({
    requestId: Id,
    threadId: Id,
    detail: Schema.Struct({ kind: Schema.String }),
  }),
});
const CheckoutRuntimeWorkUpdated = Schema.Struct({
  work: Schema.Struct({ id: Id, threadId: Id, kind: Schema.String, state: Schema.String }),
});
// A checkout turn can ask several approvals and questions; each request is its
// own run, so a second approval in one turn still reaches the phone.
const RequestId = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
  Schema.check(Schema.isMaxLength(255)),
);
const CodeOperationEventRecorded = Schema.Struct({
  threadId: Id,
  operationId: Schema.optional(Id),
  cursor: Schema.optional(Schema.Int),
  event: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("approval-requested"),
      approvalId: Id,
    }),
    Schema.Struct({ kind: Schema.Literal("input-requested"), requestId: RequestId }),
  ]),
});
const HarnessAsked = Schema.Struct({ id: Id });
const EscalationRaised = Schema.Struct({
  escalationId: Id,
  asks: Schema.Literal("person"),
});
const EscalationPassedOn = Schema.Struct({ escalationId: Id });

const TestResult = Schema.Struct({
  threadId: Id,
  event: Schema.Struct({
    kind: Schema.Literal("operation-result"),
    result: Schema.Struct({
      kind: Schema.Literal("repository-test-state"),
      testRunId: Id,
      state: Schema.String,
      verdict: Schema.optional(Schema.String),
    }),
  }),
});

const WatchWake = Schema.Struct({
  threadId: Id,
  target: Schema.Struct({ projectId: Id, number: Schema.Number }),
  change: Schema.Struct({
    kind: Schema.Literal("woke"),
    headSha: Id,
    signals: Schema.Array(Schema.Struct({ kind: Schema.String })),
  }),
});

function failedCheck(event: CommittedFact): ThreadNotificationFact | undefined {
  if (event.eventName === "thread.checkout.operation-event-recorded@1") {
    const frame = read(TestResult, event.payload);
    const result = frame?.event.result;
    if (
      frame &&
      result &&
      (result.state === "failed" || (result.state === "completed" && result.verdict === "failed"))
    ) {
      return {
        threadId: frame.threadId,
        kind: "failure",
        taskUpdate: "tests-failed",
        runId: `test:${result.testRunId}`,
      };
    }
  }
  if (
    event.eventName === "checkout.project-pull-request-watch-recorded@1" ||
    event.eventName === "checkout.project-pull-request-watch-recorded@2"
  ) {
    const wake = read(WatchWake, event.payload);
    if (wake?.change.signals.some((signal) => signal.kind === "checks-failed")) {
      return {
        threadId: wake.threadId,
        kind: "failure",
        taskUpdate: "checks-failed",
        runId: `pr:${wake.target.projectId}:${wake.target.number}:${wake.change.headSha}`,
      };
    }
  }
  return undefined;
}

function matchesFollow(condition: TaskFollowCondition, fact: ThreadNotificationFact): boolean {
  switch (condition.kind) {
    case "input":
      return fact.kind === "approval-needed" || fact.kind === "waiting";
    case "completion":
      return fact.kind === "completion" && !fact.taskUpdate;
    case "failure":
      return fact.kind === "failure";
    case "merge-ready":
      return fact.taskUpdate === "merge-ready";
    case "elapsed":
      return fact.taskUpdate === "elapsed";
  }
}

type ObservedPullRequest = Pick<
  CodeProjectPullRequestRow,
  "state" | "draft" | "checks" | "review" | "mergeability" | "headSha" | "number"
> & {
  readonly projectId: string;
  readonly linkedThreads: ReadonlyArray<{ readonly threadId: string }>;
};

function read<A, I>(schema: Schema.Codec<A, I>, value: unknown): A | undefined {
  return Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value));
}

/** A turn that ended or parked; an interrupted or cancelled one notifies nothing. */
function lifecycleKind(state: string): RemotePushNotificationKind | undefined {
  switch (state) {
    case "completed":
      return "completion";
    case "failed":
      return "failure";
    case "waiting":
      return "waiting";
    default:
      return undefined;
  }
}

function fact(
  threadId: string,
  kind: RemotePushNotificationKind | undefined,
  runId: string,
  inputKind?: "approval" | "question",
): ThreadNotificationFact | undefined {
  return kind === undefined
    ? undefined
    : {
        threadId,
        kind,
        runId,
        ...(inputKind === undefined ? {} : { input: { requestId: runId, kind: inputKind } }),
      };
}

/** The notification a committed event calls for, if any. */
export function threadNotificationFactOf(event: CommittedFact): ThreadNotificationFact | undefined {
  switch (event.eventName) {
    case "thread.text.attempt-updated@1": {
      const attempt = read(FolderlessAttemptUpdated, event.payload)?.attempt;
      if (attempt === undefined) return undefined;
      const kind = lifecycleKind(attempt.outcome);
      if (kind === undefined) return undefined;
      const question = kind === "waiting" ? attempt.pendingQuestion : undefined;
      return {
        threadId: attempt.threadId,
        kind,
        runId: attempt.id,
        ...(attempt.turnId === undefined ? {} : { turnId: attempt.turnId }),
        ...(question === undefined
          ? {}
          : {
              input: { requestId: question.requestId, kind: "question" },
              questionKey: JSON.stringify([attempt.id, question.requestId, question.questionIndex]),
            }),
      };
    }
    case "thread.folder.turn-updated@1": {
      const turn = read(FolderTurnUpdated, event.payload);
      // A fork's copy of a source turn finished nowhere; nobody is owed a push.
      if (turn === undefined || turn.carried === true) return undefined;
      return fact(turn.threadId, lifecycleKind(turn.status), turn.turnId);
    }
    case "thread.folder.request-recorded@1": {
      const frame = read(WorkRequestRecorded, event.payload);
      if (frame === undefined || frame.kind !== "requested") return undefined;
      const kind =
        frame.request.detail.kind === "approval"
          ? "approval-needed"
          : frame.request.detail.kind === "user-input"
            ? "waiting"
            : undefined;
      return fact(
        frame.request.threadId,
        kind,
        frame.request.requestId,
        kind === "approval-needed" ? "approval" : "question",
      );
    }
    case "thread.checkout.runtime-work-updated@1": {
      const work = read(CheckoutRuntimeWorkUpdated, event.payload)?.work;
      if (work === undefined || work.kind !== "provider-turn") return undefined;
      return fact(work.threadId, lifecycleKind(work.state), work.id);
    }
    case "thread.checkout.operation-event-recorded@1": {
      const frame = read(CodeOperationEventRecorded, event.payload);
      if (frame === undefined) return undefined;
      if (frame.event.kind === "input-requested") {
        // Replaying the same frame must leave a later follow intact. A new
        // frame in this turn or another can ask under the same provider id.
        const { requestId } = frame.event;
        return {
          threadId: frame.threadId,
          kind: "waiting",
          runId: requestId,
          input: { requestId, kind: "question" },
          questionKey: JSON.stringify([
            frame.operationId ?? event.aggregateId,
            requestId,
            frame.cursor,
          ]),
        };
      }
      return {
        threadId: frame.threadId,
        kind: "approval-needed",
        runId: frame.event.approvalId,
        input: { requestId: frame.event.approvalId, kind: "approval" },
      };
    }
    // The harness session aggregate is keyed by its thread.
    case "native-harness-approval-asked@1": {
      const asked = read(HarnessAsked, event.payload);
      return asked === undefined
        ? undefined
        : fact(event.aggregateId, "approval-needed", asked.id, "approval");
    }
    case "native-harness-question-asked@1": {
      const asked = read(HarnessAsked, event.payload);
      return asked === undefined
        ? undefined
        : fact(event.aggregateId, "waiting", asked.id, "question");
    }
    // A worker's request counts from when it asks the person: at once, or when
    // its coordinator left it unanswered. Keyed by the worker's thread; the
    // request's own words stay in the thread.
    case COORDINATOR_ESCALATION_EVENT_NAMES.raised:
    case COORDINATOR_ESCALATION_EVENT_NAMES.passedOn: {
      const asked =
        event.eventName === COORDINATOR_ESCALATION_EVENT_NAMES.raised
          ? read(EscalationRaised, event.payload)
          : read(EscalationPassedOn, event.payload);
      return asked === undefined
        ? undefined
        : fact(event.aggregateId, "waiting", asked.escalationId, "question");
    }
    default:
      return undefined;
  }
}

function notificationKey(observed: ThreadNotificationFact): string {
  return remotePushDedupeKey({ ...observed, runId: observed.questionKey ?? observed.runId });
}

function receiptAggregateId(destination: PushTokenRecord, dedupeKey: string): string {
  const bytes = createHash("sha256")
    .update(`remote-push-delivery:${destination.hostId}:${destination.deviceId}:${dedupeKey}`)
    .digest();
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** 22 unpadded base64url chars derived per destination and collapse subject. */
export function derivePushCollapseId(collapseKey: string, subject: string): string {
  const key = Buffer.from(collapseKey, "base64url");
  return createHmac("sha256", key)
    .update(subject, "utf8")
    .digest()
    .subarray(0, 16)
    .toString("base64url");
}

const FAILURE_CATEGORY = /^[a-z0-9-]{1,64}$/;

export class ThreadNotificationDeliveryService {
  readonly #journal: ThreadNotificationDeliveryOptions["journal"];
  readonly #registrations: ThreadNotificationDeliveryOptions["registrations"];
  readonly #transport: PushDeliveryTransport;
  readonly #hasStanding: ThreadNotificationDeliveryOptions["hasStanding"];
  readonly #readThread: ThreadNotificationDeliveryOptions["readThread"];
  readonly #observeCommittedEvent: ThreadNotificationDeliveryOptions["observeCommittedEvent"];
  readonly #openOnDesktop: ThreadNotificationDeliveryOptions["openOnDesktop"];
  #stopped = false;
  readonly #turnStartedAt: ThreadNotificationDeliveryOptions["turnStartedAt"];
  readonly #computerLabel: () => string;
  readonly #readHeldSecrets: () => Promise<HeldSecretSnapshot>;
  readonly #clock: () => string;
  readonly #uuid: () => string;
  readonly #hostActorId: string;
  readonly #holdCompletion: ThreadNotificationDeliveryOptions["holdCompletion"];
  readonly #onError: ((message: string) => void) | undefined;
  readonly #rateWindows: RemotePushRateWindows;
  readonly #schedule: (run: () => void, delayMs: number) => void;
  // A task update can describe work that hasn't finished yet.
  readonly #heldTaskUpdates = new Set<string>();
  // A replay can arrive before the first device has written its receipt.
  readonly #pendingRequests = new Set<string>();
  readonly #grouped = new Map<
    string,
    Map<string, Pick<ThreadNotificationFact, "threadId" | "taskUpdate">>
  >();
  readonly #lastTestAt = new Map<string, number>();
  /** Ready notifications go out one at a time. Timers wait outside this queue. */
  #queue: Promise<void> = Promise.resolve();
  #sequence = 0;

  constructor(options: ThreadNotificationDeliveryOptions) {
    this.#journal = options.journal;
    this.#registrations = options.registrations;
    this.#transport = options.transport;
    this.#hasStanding = options.hasStanding;
    this.#readThread = options.readThread;
    this.#observeCommittedEvent = options.observeCommittedEvent;
    this.#openOnDesktop = options.openOnDesktop;
    this.#turnStartedAt = options.turnStartedAt;
    this.#computerLabel = options.computerLabel;
    this.#readHeldSecrets = options.readHeldSecrets;
    this.#clock = options.clock;
    this.#uuid = options.uuid;
    this.#hostActorId = options.hostActorId;
    this.#holdCompletion = options.holdCompletion;
    this.#onError = options.onError;
    this.#rateWindows = options.rateWindows ?? new RemotePushRateWindows();
    this.#schedule =
      options.schedule ??
      ((run, delayMs) => {
        setTimeout(run, delayMs).unref();
      });
    // The first completion a device's budget turns away starts one summary for it.
    this.#rateWindows.onFirstHold((deviceKey) => this.#scheduleSummary(deviceKey));
  }

  /** The single entry point `journal.subscribeCommitted` feeds. */
  onCommittedAppend(append: { readonly events: ReadonlyArray<CommittedFact> }): void {
    for (const event of append.events) {
      const observed = threadNotificationFactOf(event) ?? failedCheck(event);
      // Re-observing an ask would replace the original pending check and
      // let the same event consume a second one-time follow.
      if (observed?.input && this.#pendingRequests.has(notificationKey(observed))) continue;
      const requestPending = this.#observeCommittedEvent(event);
      if (!observed) continue;
      if (observed.input) {
        if (requestPending) this.#enqueue({ ...observed, requestPending });
        continue;
      }
      if (observed.kind === "completion" && observed.taskUpdate === undefined) {
        try {
          if (
            this.#holdCompletion?.(observed.threadId, observed.runId, () => this.#enqueue(observed))
          )
            continue;
        } catch {
          // If the host cannot identify the run, deliver the ordinary completion.
        }
      }
      this.#enqueue(observed);
    }
  }

  /** Await ready deliveries without advancing any pending timers. */
  flush(): Promise<void> {
    return this.#queue;
  }

  stop(): void {
    this.#stopped = true;
  }

  threadMode(threadId: string) {
    return this.#readThread(threadId)?.mode;
  }

  /** Only rows from this refresh, never untouched Projects or stale snapshots. */
  observePullRequests(freshRows: ReadonlyArray<ObservedPullRequest>): void {
    for (const row of freshRows) {
      if (row.state !== "open") continue;
      const failing = row.checks === "failing";
      if (
        !failing &&
        (row.draft ||
          !deriveConservativeReadyToMerge({ ...row, state: "open", freshness: "fresh" }))
      )
        continue;
      for (const { threadId } of row.linkedThreads) {
        this.#enqueue({
          threadId,
          kind: failing ? "failure" : "completion",
          taskUpdate: failing ? "checks-failed" : "merge-ready",
          runId: `pr:${row.projectId}:${row.number}:${row.headSha ?? "unknown"}`,
        });
      }
    }
  }

  checkElapsed(): void {
    const now = Date.parse(this.#clock());
    for (const device of this.#registrations.listDestinations()) {
      for (const { threadId, condition } of device.taskFollows ?? []) {
        if (condition.kind !== "elapsed") continue;
        const started = this.#turnStartedAt?.(threadId);
        if (started && now - Date.parse(started) >= condition.minutes * 60_000) {
          this.#enqueue(
            {
              threadId,
              kind: "completion",
              taskUpdate: "elapsed",
              runId: `elapsed:${started}:${condition.minutes}`,
            },
            [device],
          );
        }
      }
    }
  }

  #enqueue(
    observed: ThreadNotificationFact,
    devices = this.#registrations.listDestinations(),
  ): void {
    const targets = observed.taskUpdate
      ? devices.filter((device) =>
          device.taskFollows?.some(
            (entry) =>
              entry.threadId === observed.threadId && matchesFollow(entry.condition, observed),
          ),
        )
      : devices;
    if (!targets.length) return;
    // A slow send must neither extend the grace period nor revive a request
    // that arrived during quiet hours or with the phone's switch off.
    let arrival: RequestArrival | undefined;
    if (observed.requestPending) {
      const key = notificationKey(observed);
      if (this.#pendingRequests.has(key)) return;
      try {
        const now = this.#clock();
        const thread = this.#readThread(observed.threadId);
        if (!thread) return;
        const available = this.#transport.providerDelivery() === "available";
        arrival = {
          key,
          delayed: new Set(),
          thread,
          deadline: Date.parse(now) + REQUEST_DELAY_MS,
          eligible: new Set(
            targets.filter(
              (device) =>
                available &&
                this.#hasStanding(device.hostId, device.deviceId) &&
                this.#deliveryFor(device, thread, observed.kind, now) === "immediate",
            ),
          ),
        };
        this.#pendingRequests.add(key);
      } catch {
        this.#report("A thread notification request could not be checked.");
        return;
      }
    }
    this.#queue = this.#queue
      .then(() => this.#notify(observed, targets, arrival))
      .catch(() => this.#report("Thread notification delivery stopped on an unexpected error."));
  }

  /**
   * An ask a host service began to hold for the person: told like a journaled
   * approval request, once per ask and device, under the phone's Approval
   * needed setting. The notification names the thread and nothing of the ask.
   */
  notifyWaitingAsk(
    ask: { readonly threadId: string; readonly askId: string },
    requestPending: () => boolean,
  ): void {
    this.#enqueue({
      threadId: ask.threadId,
      kind: "approval-needed",
      runId: ask.askId,
      requestPending,
    });
  }

  /**
   * A new device joined this host's hub or paired with it: every phone paired
   * here hears of it, unless it turned new devices off (maintainer decision,
   * 2026-11-19). A second call for the same alert sends nothing more.
   */
  notifyDeviceJoined(fact: DeviceJoinedFact): void {
    this.#queue = this.#queue
      .then(() => this.#notifyDeviceJoined(fact))
      .catch(() => this.#report("A new-device notification stopped on an unexpected error."));
  }

  async #notifyDeviceJoined(fact: DeviceJoinedFact): Promise<void> {
    if (this.#transport.providerDelivery() !== "available") return;
    for (const listed of this.#registrations.listDestinations()) {
      const destination = this.#current(listed);
      if (destination === undefined) continue;
      if (fact.newDeviceId !== undefined && destination.deviceId === fact.newDeviceId) continue;
      if (!remotePushWantsNewDevices(destination.preferences)) continue;
      await this.#deliver({
        destination,
        kind: "device-joined",
        receiptId: receiptAggregateId(destination, `device-joined:${fact.alertId}`),
        collapseOn: `device-joined:${fact.alertId}`,
        buildMessage: ({ collapseId, sequence, occurredAt, heldSecrets }) =>
          buildPushAlert({
            source: "device-joined",
            hostId: destination.hostId as StableHostId,
            deviceName: fact.deviceName,
            joined: fact.joined,
            computerLabel: this.#computerLabel(),
            collapseId,
            sequence,
            occurredAt,
            heldSecrets,
          }),
        receipt: (result, recordedAt) => ({
          eventName: REMOTE_PUSH_DEVICE_JOINED_DELIVERY_EVENT_NAMES.recorded,
          payload: decodeRemotePushDeviceJoinedDeliveryRecordedV1({
            hostId: destination.hostId,
            deviceId: destination.deviceId,
            alertId: fact.alertId,
            ...result,
            recordedAt,
          }),
        }),
      });
    }
  }

  async #notify(
    observed: ThreadNotificationFact,
    devices: ReadonlyArray<PushTokenRecord>,
    arrival?: RequestArrival,
  ): Promise<void> {
    const thread = arrival?.thread ?? this.#readThread(observed.threadId);
    if (thread === undefined) return;
    try {
      for (const listed of devices) {
        await this.#notifyDevice(observed, thread, listed, arrival);
      }
    } finally {
      if (arrival && !arrival.delayed.size) this.#pendingRequests.delete(arrival.key);
    }
  }

  #deliveryFor(
    destination: PushTokenRecord,
    thread: NotificationThread,
    kind: RemotePushNotificationKind,
    at?: string,
  ) {
    if (!remotePushPreferenceAllows(destination.preferences, kind)) return "off";
    if (!destination.viewProfiles?.length) return "immediate";
    const localTime = new Date(at ?? this.#clock()).toTimeString().slice(0, 5);
    return threadPushDelivery(
      destination.viewProfiles,
      thread.filters ?? [],
      thread,
      kind,
      localTime,
    );
  }

  async #notifyDevice(
    observed: ThreadNotificationFact,
    thread: NotificationThread,
    listed: PushTokenRecord,
    arrival?: RequestArrival,
  ): Promise<void> {
    let destination = this.#current(listed);
    if (!destination || destination.collapseKey !== listed.collapseKey) return;
    const follow = destination.taskFollows?.find((entry) => entry.threadId === observed.threadId);
    const { requestPending, threadId } = observed;
    if (requestPending && !arrival && follow) return;
    if (!follow && observed.taskUpdate) return;
    // A new follow can match another check run on the same commit. Ordinary
    // alerts keep their event identity across registration changes and replay.
    const key = notificationKey(observed);
    const receiptId = receiptAggregateId(
      destination,
      observed.taskUpdate ? `task:${destination.updatedAt}:${key}` : key,
    );
    const pending = this.#grouped.get(destination.collapseKey);
    if (pending?.has(receiptId)) return;
    if (follow) {
      // A queued event predating a replacement cannot spend the new choice.
      if (
        !listed.taskFollows?.includes(follow) ||
        !matchesFollow(follow.condition, observed) ||
        this.#receipted(receiptId)
      )
        return;
      // Consume before yielding. A suppressed match is not replayed on wake.
      this.#registrations.setTaskFollow(
        destination,
        observed.threadId,
        null,
        this.#clock(),
        "host",
      );
      destination = this.#current(listed);
      if (!destination) return;
    }
    if (requestPending && arrival) {
      // Consume a task follow in commit order above. Never spend a replacement
      // on this request or delay unrelated notifications behind its timer.
      if (!arrival.eligible.has(listed) || this.#receipted(receiptId)) return;
      const release = async () => {
        if (this.#stopped || !requestPending()) return;
        const current = this.#readThread(threadId);
        if (!current || this.#openOnDesktop(threadId, current.mode)) return;
        await this.#notifyDevice(observed, current, listed);
      };
      const remaining = arrival.deadline - Date.parse(this.#clock());
      if (remaining <= 0) return release();
      this.#schedule(() => {
        this.#queue = this.#queue
          .then(release)
          .finally(() => {
            arrival.delayed.delete(listed);
            if (!arrival.delayed.size) this.#pendingRequests.delete(arrival.key);
          })
          .catch(() => this.#report("A delayed thread notification could not be checked."));
      }, remaining);
      arrival.delayed.add(listed);
      return;
    }
    if (this.#transport.providerDelivery() !== "available") return;
    const delivery = this.#deliveryFor(destination, thread, observed.kind);
    if (delivery === "off") return;
    if (delivery === "grouped") {
      if (this.#receipted(receiptId)) return;
      const entry = {
        threadId: observed.threadId,
        ...(observed.taskUpdate ? { taskUpdate: observed.taskUpdate } : {}),
      };
      if (pending) pending.set(receiptId, entry);
      else {
        this.#grouped.set(destination.collapseKey, new Map([[receiptId, entry]]));
        this.#scheduleSummary(
          `${destination.hostId}\0${destination.deviceId}`,
          destination.collapseKey,
          60_000,
        );
      }
      return;
    }
    await this.#deliver({
      destination,
      kind: observed.kind,
      ...(requestPending
        ? {
            requestCurrent: () => {
              if (this.#stopped || !requestPending()) return false;
              const current = this.#readThread(threadId);
              return (
                current !== undefined &&
                !this.#openOnDesktop(threadId, current.mode) &&
                this.#deliveryFor(destination, current, observed.kind) === "immediate"
              );
            },
          }
        : {}),
      taskUpdate: observed.taskUpdate,
      ...this.#threadReceipt(
        destination,
        receiptId,
        observed.threadId,
        observed.kind,
        observed.taskUpdate,
      ),
      collapseOn: observed.threadId,
      buildMessage: ({ collapseId, sequence, occurredAt, heldSecrets }) =>
        buildPushAlert({
          source: "thread",
          kind: observed.kind,
          taskUpdate: observed.taskUpdate,
          hostId: destination.hostId as StableHostId,
          threadId: observed.threadId,
          mode: thread.mode,
          computerLabel: this.#computerLabel(),
          threadTitle: thread.title,
          ...(thread.projectName === undefined ? {} : { projectName: thread.projectName }),
          threadTitles: destination.preferences.threadTitles,
          collapseId,
          sequence,
          occurredAt,
          heldSecrets,
        }),
    });
  }

  #threadReceipt(
    destination: PushTokenRecord,
    receiptId: string,
    threadId: string,
    kind: RemotePushNotificationKind,
    taskUpdate?: TaskUpdate,
  ): Pick<Delivery, "receiptId" | "receipt"> {
    return {
      receiptId,
      receipt: (result, recordedAt) => ({
        eventName: REMOTE_PUSH_DELIVERY_EVENT_NAMES.recorded,
        payload: decodeRemotePushDeliveryRecordedV1({
          hostId: destination.hostId,
          deviceId: destination.deviceId,
          threadId,
          kind,
          ...(taskUpdate ? { taskUpdate } : {}),
          ...result,
          recordedAt,
        }),
      }),
    };
  }

  /**
   * The destination as it stands now, after earlier sends yielded: a revoke or
   * sign-out that landed since leaves no registration or no standing.
   */
  #current(listed: PushTokenRecord): PushTokenRecord | undefined {
    const destination = this.#registrations.get({
      hostId: listed.hostId,
      deviceId: listed.deviceId,
    });
    if (destination === undefined) return undefined;
    if (!this.#hasStanding(destination.hostId, destination.deviceId)) return undefined;
    return destination;
  }

  /**
   * A test notification to one device's own registration, for a person who
   * wants to see that delivery works. It takes one per thirty seconds per
   * device and also counts in the device's shared windows, so the twelve-a-minute
   * hard line holds for tests too.
   * Its receipt is its own event, so the phone's Inbox never lists it.
   */
  async sendTest(input: {
    readonly deviceId: string;
    readonly hostId?: string;
  }): Promise<RemotePushTestResultV1> {
    const listed = this.#registrations
      .listDestinations()
      .find(
        (entry) =>
          entry.deviceId === input.deviceId &&
          (input.hostId === undefined || entry.hostId === input.hostId),
      );
    const destination = listed === undefined ? undefined : this.#current(listed);
    if (destination === undefined) return { outcome: "destination-gone" };

    const recordedAt = this.#clock();
    const key = `${destination.hostId}\0${destination.deviceId}`;
    const last = this.#lastTestAt.get(key);
    if (last !== undefined && Date.parse(recordedAt) - last < TEST_NOTIFICATION_INTERVAL_MS) {
      return { outcome: "rate-limited" };
    }
    if (this.#rateWindows.admit(key, "test", Date.parse(recordedAt)) === "rate-limited") {
      return { outcome: "rate-limited" };
    }
    this.#lastTestAt.set(key, Date.parse(recordedAt));

    let heldSecrets: HeldSecretSnapshot;
    try {
      heldSecrets = await this.#readHeldSecrets();
    } catch {
      heldSecrets = { status: "unavailable" };
    }
    if (this.#current(destination) !== destination) return { outcome: "destination-gone" };
    this.#sequence += 1;
    const message = buildPushAlert({
      source: "test",
      hostId: destination.hostId as StableHostId,
      computerLabel: this.#computerLabel(),
      collapseId: derivePushCollapseId(destination.collapseKey, `test:${this.#uuid()}`),
      sequence: this.#sequence,
      occurredAt: recordedAt as UtcTimestamp,
      heldSecrets,
    });
    let sent: Awaited<ReturnType<PushDeliveryTransport["send"]>>;
    try {
      sent = await this.#transport.send({
        destination: {
          deviceId: destination.deviceId,
          platform: destination.platform,
          token: destination.token,
        },
        message,
        current: () => this.#current(destination) === destination,
      });
    } catch {
      this.#report("A test notification failed in the push transport.");
      sent = { kind: "failed", retryable: false, category: "transport-error" };
    }
    let result: RemotePushTestResultV1;
    switch (sent.kind) {
      case "delivered":
        result = { outcome: "delivered" };
        break;
      case "destination-gone":
        this.#clearGone(destination);
        result = { outcome: "destination-gone" };
        break;
      case "failed":
        result = {
          outcome: "failed",
          failureCategory: FAILURE_CATEGORY.test(sent.category) ? sent.category : "transport-error",
        };
        break;
    }
    this.#recordTest(destination, result);
    return result;
  }

  #recordTest(destination: PushTokenRecord, result: RemotePushTestResultV1): void {
    const occurredAt = this.#clock();
    try {
      const eventId = this.#uuid();
      this.#journal.append({
        aggregate: { aggregateType: PUSH_DELIVERY_AGGREGATE, aggregateId: eventId },
        expectedVersion: 0,
        events: [
          {
            eventId,
            eventName: REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES.recorded,
            eventVersion: 1,
            correlationId: eventId,
            actor: { kind: "system", actorId: this.#hostActorId },
            occurredAt,
            payload: decodeRemotePushTestDeliveryRecordedV1({
              hostId: destination.hostId,
              deviceId: destination.deviceId,
              outcome: result.outcome,
              ...(result.failureCategory === undefined
                ? {}
                : { failureCategory: result.failureCategory }),
              recordedAt: occurredAt,
            }),
          },
        ],
      });
    } catch {
      this.#report("A test notification receipt could not be journaled.");
    }
  }

  async #deliver(delivery: Delivery): Promise<void> {
    const { destination, receiptId } = delivery;
    if (this.#receipted(receiptId)) return;

    const recordedAt = this.#clock();
    const deviceKey = `${destination.hostId}\0${destination.deviceId}`;
    // A completion or failure over its budget is counted by the windows and
    // told later as one summary; an approval or waiting alert has its own budget.
    const release = this.#rateWindows.reserve(deviceKey, delivery.kind, Date.parse(recordedAt));
    if (release === "rate-limited") {
      if (delivery.taskUpdate) this.#heldTaskUpdates.add(deviceKey);
      this.#receipt(delivery, { outcome: "rate-limited" });
      return;
    }

    let heldSecrets: HeldSecretSnapshot;
    try {
      heldSecrets = await this.#readHeldSecrets();
    } catch {
      heldSecrets = { status: "unavailable" };
    }

    // The store replaces the record on any token or preference change. The
    // payload below was approved for exactly this registration.
    if (this.#current(destination) !== destination || delivery.requestCurrent?.() === false) {
      release();
      return;
    }

    this.#sequence += 1;
    const message = delivery.buildMessage({
      collapseId: derivePushCollapseId(destination.collapseKey, delivery.collapseOn),
      sequence: this.#sequence,
      occurredAt: recordedAt as UtcTimestamp,
      heldSecrets,
    });

    let withdrawn = false;
    const current = () => {
      const allowed =
        this.#current(destination) === destination &&
        (delivery.requestCurrent?.() ??
          (message.type !== "alert" ||
            message.alert.threadId === undefined ||
            this.#readThread(message.alert.threadId) !== undefined));
      if (!allowed) withdrawn = true;
      return allowed;
    };
    let result: Awaited<ReturnType<PushDeliveryTransport["send"]>>;
    try {
      result = await this.#transport.send({
        destination: {
          deviceId: destination.deviceId,
          platform: destination.platform,
          token: destination.token,
        },
        message,
        current,
        ...(delivery.requestCurrent ? { pendingRequest: true } : {}),
      });
    } catch {
      this.#report("A thread notification failed in the push transport.");
      result = { kind: "failed", retryable: false, category: "transport-error" };
    }
    switch (result.kind) {
      case "delivered":
        this.#receipt(delivery, { outcome: "delivered" });
        return;
      case "destination-gone":
        this.#clearGone(destination);
        this.#receipt(delivery, { outcome: "destination-gone" });
        return;
      case "failed":
        // The direct sender and handoff transport stop on a failed consent
        // check. An uncertain send still counts even if consent later changed.
        if (
          withdrawn &&
          delivery.requestCurrent &&
          !result.retryable &&
          (result.category === "provider-unavailable" ||
            result.category === "destination-without-standing")
        ) {
          release();
          return;
        }
        this.#receipt(delivery, {
          outcome: "failed",
          failureCategory: FAILURE_CATEGORY.test(result.category)
            ? result.category
            : "transport-error",
        });
        return;
    }
  }

  #scheduleSummary(deviceKey: string, groupKey?: string, initialDelay?: number): void {
    const now = Date.parse(this.#clock());
    const delayMs =
      initialDelay ?? Math.max(0, this.#rateWindows.nextNormalSlotAt(deviceKey, now) - now);
    this.#schedule(() => {
      this.#queue = this.#queue
        .then(() => this.#sendSummary(deviceKey, groupKey))
        .catch(() => this.#report("A held-notifications summary stopped on an unexpected error."));
    }, delayMs);
  }

  /**
   * Once a device's window frees, the completions and failures it held back
   * arrive as one alert with their count, so a burst is never silently lost.
   */
  async #sendSummary(deviceKey: string, groupKey?: string): Promise<void> {
    const group = groupKey === undefined ? undefined : this.#grouped.get(groupKey);
    if (!group && this.#rateWindows.heldCount(deviceKey) === 0) return;
    const listed = this.#registrations
      .listDestinations()
      .find((entry) => `${entry.hostId}\0${entry.deviceId}` === deviceKey);
    const destination = listed === undefined ? undefined : this.#current(listed);
    if (
      destination === undefined ||
      this.#transport.providerDelivery() !== "available" ||
      (groupKey !== undefined && destination.collapseKey !== groupKey)
    ) {
      if (groupKey === undefined) {
        this.#rateWindows.takeHeld(deviceKey);
        this.#heldTaskUpdates.delete(deviceKey);
      } else this.#grouped.delete(groupKey);
      return;
    }
    const recordedAt = this.#clock();
    if (!this.#rateWindows.wouldAdmit(deviceKey, "held-summary", Date.parse(recordedAt))) {
      this.#scheduleSummary(deviceKey, groupKey);
      return;
    }
    // Re-read the current view, quiet hours, and per-kind settings before a
    // delayed send. A view or thread that went away cannot contribute a count.
    if (groupKey !== undefined) this.#grouped.delete(groupKey);
    const stillGrouped = (threadId: string) => {
      const thread = this.#readThread(threadId);
      return (
        thread !== undefined && this.#deliveryFor(destination, thread, "completion") === "grouped"
      );
    };
    const entries = group && [...group].filter(([, entry]) => stillGrouped(entry.threadId));
    const includesTaskUpdate = entries
      ? entries.some(([, entry]) => entry.taskUpdate !== undefined)
      : this.#heldTaskUpdates.delete(deviceKey);
    const count = entries?.length ?? this.#rateWindows.takeHeld(deviceKey);
    if (!count) return;
    this.#rateWindows.admit(deviceKey, "held-summary", Date.parse(recordedAt));
    let heldSecrets: HeldSecretSnapshot;
    try {
      heldSecrets = await this.#readHeldSecrets();
    } catch {
      heldSecrets = { status: "unavailable" };
    }
    if (this.#current(destination) !== destination) return;
    this.#sequence += 1;
    const message = buildPushAlert({
      source: "held-summary",
      includesTaskUpdate,
      hostId: destination.hostId as StableHostId,
      computerLabel: this.#computerLabel(),
      count,
      collapseId: derivePushCollapseId(
        destination.collapseKey,
        group ? "grouped-completions" : "held-summary",
      ),
      sequence: this.#sequence,
      occurredAt: recordedAt as UtcTimestamp,
      heldSecrets,
    });
    let sent: Awaited<ReturnType<PushDeliveryTransport["send"]>>;
    try {
      sent = await this.#transport.send({
        destination: {
          deviceId: destination.deviceId,
          platform: destination.platform,
          token: destination.token,
        },
        message,
        current: () =>
          this.#current(destination) === destination &&
          (entries?.every(([, entry]) => stillGrouped(entry.threadId)) ?? true),
      });
    } catch {
      this.#report("A held-notifications summary failed in the push transport.");
      sent = { kind: "failed", retryable: false, category: "transport-error" };
    }
    let outcome: RemotePushDeliveryOutcome;
    let failureCategory: string | undefined;
    switch (sent.kind) {
      case "delivered":
        outcome = "delivered";
        break;
      case "destination-gone":
        this.#clearGone(destination);
        outcome = "destination-gone";
        break;
      case "failed":
        outcome = "failed";
        failureCategory = FAILURE_CATEGORY.test(sent.category) ? sent.category : "transport-error";
        break;
    }
    this.#recordSummary(destination, count, outcome, failureCategory);
    for (const [receiptId, { threadId, taskUpdate }] of entries ?? []) {
      this.#receipt(
        this.#threadReceipt(destination, receiptId, threadId, "completion", taskUpdate),
        failureCategory === undefined ? { outcome } : { outcome, failureCategory },
      );
    }
  }

  #recordSummary(
    destination: PushTokenRecord,
    heldCount: number,
    outcome: RemotePushDeliveryOutcome,
    failureCategory: string | undefined,
  ): void {
    const occurredAt = this.#clock();
    try {
      const eventId = this.#uuid();
      this.#journal.append({
        aggregate: { aggregateType: PUSH_DELIVERY_AGGREGATE, aggregateId: eventId },
        expectedVersion: 0,
        events: [
          {
            eventId,
            eventName: REMOTE_PUSH_SUMMARY_DELIVERY_EVENT_NAMES.recorded,
            eventVersion: 1,
            correlationId: eventId,
            actor: { kind: "system", actorId: this.#hostActorId },
            occurredAt,
            payload: decodeRemotePushSummaryDeliveryRecordedV1({
              hostId: destination.hostId,
              deviceId: destination.deviceId,
              heldCount,
              outcome,
              ...(failureCategory === undefined ? {} : { failureCategory }),
              recordedAt: occurredAt,
            }),
          },
        ],
      });
    } catch {
      this.#report("A held-notifications summary receipt could not be journaled.");
    }
  }

  #receipted(receiptId: string): boolean {
    return (
      this.#journal.replayAggregate({
        aggregateType: PUSH_DELIVERY_AGGREGATE,
        aggregateId: receiptId,
        afterVersion: 0,
        limit: 1,
      }).length > 0
    );
  }

  #receipt(delivery: Pick<Delivery, "receiptId" | "receipt">, result: DeliveryResult): void {
    const occurredAt = this.#clock();
    try {
      const { eventName, payload } = delivery.receipt(result, occurredAt);
      const eventId = this.#uuid();
      this.#journal.append({
        aggregate: { aggregateType: PUSH_DELIVERY_AGGREGATE, aggregateId: delivery.receiptId },
        // The first receipt for this notification wins; a second is refused.
        expectedVersion: 0,
        events: [
          {
            eventId,
            eventName,
            eventVersion: 1,
            correlationId: eventId,
            actor: { kind: "system", actorId: this.#hostActorId },
            occurredAt,
            payload,
          },
        ],
      });
    } catch {
      this.#report("A thread notification receipt could not be journaled.");
    }
  }

  #clearGone(destination: PushTokenRecord): void {
    if (this.#registrations.get(destination) !== destination) return;
    try {
      this.#registrations.clear({
        hostId: destination.hostId,
        deviceId: destination.deviceId,
        reason: "destination-gone",
        now: this.#clock(),
      });
    } catch {
      // The registration file already dropped it before the journal failed.
      this.#report("A gone push destination was dropped but its clear was not journaled.");
    }
  }

  #report(message: string): void {
    try {
      this.#onError?.(message);
    } catch {
      // Reporting never stops delivery.
    }
  }
}
