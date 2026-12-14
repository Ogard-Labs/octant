// Host-side live-status delivery for iOS Live Activities and Android ongoing
// notifications / Live Updates.
//
// Observes thread lifecycle changes across Chat, Work, and Code, builds
// checked `LiveStatusV1` payloads through the single branded domain builder
// (`buildLiveStatusPushMessage`) with the host's held-secret snapshot, enforces
// per-activity rate limits and staleness/lifetime bounds (`admitLiveStatusUpdate`),
// and delivers directly via `PushDeliveryTransport` (APNs `liveactivity` push
// type on iOS; FCM data-only without `collapse_key` on Android).
//
// Hidden threads and hidden bots are filtered out before entering the builder.
// On revoke, sign-out, or loss of standing, `endDeviceBestEffort` sends an
// `end` update before the token store drops every token for that device.

import type {
  LiveStatusCountsV1,
  LiveStatusEventV1,
  StableHostId,
  UtcTimestamp,
} from "@octant/contracts";
import {
  LIVE_STATUS_LIMITS,
  admitLiveStatusUpdate,
  buildLiveStatusPushMessage,
  type HeldSecretSnapshot,
  type LiveStatusRowInput,
} from "@octant/domain/push-notification-policy";
import type { PushDeliveryTransport } from "../automation/pushDeliveryTransport";
import type {
  LiveStatusTokenRecord,
  PushNotificationTokenStore,
} from "./pushNotificationTokenStore";

export interface LiveStatusHostSnapshot {
  readonly counts: LiveStatusCountsV1;
  readonly rows: ReadonlyArray<LiveStatusRowInput>;
}

export interface LiveStatusDeliveryOptions {
  readonly registrations: Pick<
    PushNotificationTokenStore,
    "get" | "getLiveStatus" | "listLiveStatusDestinations" | "clearLiveStatus"
  >;
  readonly transport: PushDeliveryTransport;
  readonly hasStanding: (hostId: string, deviceId: string) => boolean;
  /** Reads visible thread rows and counts; hidden threads/bots must already be filtered out. */
  readonly readSnapshot: () => LiveStatusHostSnapshot;
  readonly computerLabel: () => string;
  readonly readHeldSecrets: () => Promise<HeldSecretSnapshot>;
  readonly now: () => number;
  readonly onError?: (message: string) => void;
}

interface DeviceActivityState {
  readonly startedAtMs: number;
  readonly tokenKey: string;
  lastSentAtMs: number | undefined;
  lastFingerprint: string | undefined;
  highPrioritySentAtMs: ReadonlyArray<number>;
  deferTimer: ReturnType<typeof setTimeout> | undefined;
  workingRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  workingRefreshDeadlineMs: number | undefined;
  maxDurationTimer: ReturnType<typeof setTimeout> | undefined;
}

const LIVE_STATUS_TRIGGER_EVENTS: ReadonlySet<string> = new Set([
  "chat.attempt-updated@1",
  "chat.thread-updated@1",
  "chat.deleted@1",
  "work.turn-accepted@1",
  "work.turn-updated@1",
  "work.request-recorded@1",
  "work.thread-updated@1",
  "code.runtime-work-updated@1",
  "code.operation-event-recorded@1",
  "code.thread-updated@1",
  "native-harness-approval-asked@1",
  "native-harness-approval-settled@1",
  "native-harness-question-asked@1",
  "native-harness-question-settled@1",
]);

const CODE_LIVE_STATUS_EVENT_KINDS: ReadonlySet<string> = new Set([
  "conversation-turn-started",
  "operation-state",
  "terminal-state-changed",
  "approval-requested",
  "input-requested",
  "operation-result",
]);

function eventAffectsLiveStatus(event: {
  readonly eventName: string;
  readonly payload?: unknown;
}): boolean {
  if (!LIVE_STATUS_TRIGGER_EVENTS.has(event.eventName)) return false;
  if (event.eventName !== "code.operation-event-recorded@1") return true;
  if (typeof event.payload !== "object" || event.payload === null) return true;
  const inner = Reflect.get(event.payload, "event");
  if (typeof inner !== "object" || inner === null) return true;
  const kind = Reflect.get(inner, "kind");
  return typeof kind !== "string" || CODE_LIVE_STATUS_EVENT_KINDS.has(kind);
}

function deviceKeyOf(hostId: string, deviceId: string): string {
  return `${hostId}\0${deviceId}`;
}

export class LiveStatusDeliveryService {
  readonly #registrations: LiveStatusDeliveryOptions["registrations"];
  readonly #transport: PushDeliveryTransport;
  readonly #hasStanding: LiveStatusDeliveryOptions["hasStanding"];
  readonly #readSnapshot: LiveStatusDeliveryOptions["readSnapshot"];
  readonly #computerLabel: () => string;
  readonly #readHeldSecrets: () => Promise<HeldSecretSnapshot>;
  readonly #now: () => number;
  readonly #onError: ((message: string) => void) | undefined;
  readonly #states = new Map<string, DeviceActivityState>();
  #queue: Promise<void> = Promise.resolve();
  #refreshAllPending = false;
  #sequence = 0;
  #stopped = false;

  constructor(options: LiveStatusDeliveryOptions) {
    this.#registrations = options.registrations;
    this.#transport = options.transport;
    this.#hasStanding = options.hasStanding;
    this.#readSnapshot = options.readSnapshot;
    this.#computerLabel = options.computerLabel;
    this.#readHeldSecrets = options.readHeldSecrets;
    this.#now = options.now;
    this.#onError = options.onError;
  }

  /** Journal hook: schedules a live-status refresh when thread activity changes. */
  onCommittedAppend(append: {
    readonly events: ReadonlyArray<{ readonly eventName: string; readonly payload?: unknown }>;
  }): void {
    if (this.#stopped) return;
    if (!append.events.some(eventAffectsLiveStatus)) return;
    this.refreshAll();
  }

  /** Refreshes every device that opted into live status, coalescing bursts. */
  refreshAll(): void {
    if (this.#stopped || this.#refreshAllPending) return;
    this.#refreshAllPending = true;
    this.#enqueue(async () => {
      this.#refreshAllPending = false;
      if (this.#stopped) return;
      if (this.#transport.providerDelivery() !== "available") return;
      const destinations = this.#registrations.listLiveStatusDestinations();
      if (destinations.length === 0) return;
      const snapshot = this.#readSnapshot();
      const heldSecrets = await this.#readSecretsSafely();
      for (const destination of destinations) {
        await this.#deliverToDevice(destination, snapshot, heldSecrets, false);
      }
    });
  }

  /**
   * Refreshes one device immediately (e.g. after registering a live-status
   * token or toggling "Show thread names" so names disappear at once).
   */
  refreshDevice(input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly forceRedraw?: boolean;
  }): void {
    if (this.#stopped) return;
    this.#enqueue(async () => {
      const destination = this.#registrations.getLiveStatus({
        hostId: input.hostId,
        deviceId: input.deviceId,
      });
      if (destination === undefined) {
        this.#clearState(deviceKeyOf(input.hostId, input.deviceId));
        return;
      }
      if (this.#transport.providerDelivery() !== "available") return;
      const snapshot = this.#readSnapshot();
      const heldSecrets = await this.#readSecretsSafely();
      await this.#deliverToDevice(destination, snapshot, heldSecrets, input.forceRedraw === true);
    });
  }

  /**
   * Sends a best-effort Live Activity / ongoing-notification `end` update
   * before a device's tokens are deleted on revoke, sign-out, or loss of
   * standing. Captures the token synchronously before the caller clears it.
   */
  endDeviceBestEffort(input: { readonly hostId: string; readonly deviceId: string }): void {
    const key = deviceKeyOf(input.hostId, input.deviceId);
    const destination = this.#registrations.getLiveStatus(input);
    const fallbackAlert = this.#registrations.get(input);
    this.#clearState(key);
    if (destination === undefined) return;
    const token = this.#sendTokenFor(destination, fallbackAlert?.token);
    if (token === undefined) return;
    if (this.#transport.providerDelivery() !== "available") return;

    const platform = destination.platform;
    const hostId = destination.hostId as StableHostId;
    const deviceId = destination.deviceId;
    void this.#sendEnd(hostId, deviceId, platform, token);
  }

  /** Cancels all pending refresh/expiry timers on server shutdown. */
  stop(): void {
    this.#stopped = true;
    for (const key of [...this.#states.keys()]) {
      this.#clearState(key);
    }
  }

  /** Wait for queued deliveries in tests. */
  flush(): Promise<void> {
    return this.#queue;
  }

  #enqueue(work: () => Promise<void>): void {
    this.#queue = this.#queue
      .then(work)
      .catch(() => this.#report("Live status delivery stopped on an unexpected error."));
  }

  async #readSecretsSafely(): Promise<HeldSecretSnapshot> {
    try {
      return await this.#readHeldSecrets();
    } catch {
      return { status: "unavailable" };
    }
  }

  #sendTokenFor(
    destination: LiveStatusTokenRecord,
    alertToken: string | undefined,
  ): string | undefined {
    if (destination.activityToken !== undefined) return destination.activityToken;
    // Android live-status updates travel over FCM using the device's FCM token.
    if (destination.platform === "android") return alertToken;
    return undefined;
  }

  #threadTitlesFor(destination: LiveStatusTokenRecord): boolean {
    const alert = this.#registrations.get({
      hostId: destination.hostId,
      deviceId: destination.deviceId,
    });
    if (alert !== undefined) return alert.preferences.threadTitles;
    return destination.threadTitles === true;
  }

  async #deliverToDevice(
    listed: LiveStatusTokenRecord,
    snapshot: LiveStatusHostSnapshot,
    heldSecrets: HeldSecretSnapshot,
    forceRedraw: boolean,
  ): Promise<void> {
    if (this.#stopped) return;
    const current = this.#registrations.getLiveStatus({
      hostId: listed.hostId,
      deviceId: listed.deviceId,
    });
    if (current === undefined) {
      this.#clearState(deviceKeyOf(listed.hostId, listed.deviceId));
      return;
    }
    if (!this.#hasStanding(current.hostId, current.deviceId)) {
      this.#clearState(deviceKeyOf(current.hostId, current.deviceId));
      return;
    }
    const alert = this.#registrations.get({
      hostId: current.hostId,
      deviceId: current.deviceId,
    });
    const token = this.#sendTokenFor(current, alert?.token);
    if (token === undefined) return;

    const key = deviceKeyOf(current.hostId, current.deviceId);
    const nowMs = this.#now();
    let state = this.#states.get(key);
    if (state === undefined || state.tokenKey !== token) {
      this.#clearState(key);
      state = {
        startedAtMs: nowMs,
        tokenKey: token,
        lastSentAtMs: undefined,
        lastFingerprint: undefined,
        highPrioritySentAtMs: [],
        deferTimer: undefined,
        workingRefreshTimer: undefined,
        workingRefreshDeadlineMs: undefined,
        maxDurationTimer: undefined,
      };
      this.#states.set(key, state);
      this.#scheduleMaxDuration(current.hostId, current.deviceId, state);
    }

    const occurredAt = new Date(nowMs).toISOString() as UtcTimestamp;
    const staleAt = new Date(nowMs + LIVE_STATUS_LIMITS.staleAfterMs).toISOString() as UtcTimestamp;
    const threadTitles = this.#threadTitlesFor(current);

    this.#sequence += 1;
    const candidate = buildLiveStatusPushMessage({
      hostId: current.hostId as StableHostId,
      computerLabel: this.#computerLabel(),
      event: "update",
      counts: snapshot.counts,
      rows: snapshot.rows,
      threadTitles,
      sequence: this.#sequence,
      occurredAt,
      staleAt,
      heldSecrets,
    });
    if (candidate.type !== "live-status") return;

    const admission = admitLiveStatusUpdate({
      liveStatus: candidate.liveStatus,
      previousFingerprint: forceRedraw ? undefined : state.lastFingerprint,
      lastSentAtMs: forceRedraw ? undefined : state.lastSentAtMs,
      activityStartedAtMs: state.startedAtMs,
      highPrioritySentAtMs: state.highPrioritySentAtMs,
      nowMs,
    });
    state.highPrioritySentAtMs = admission.highPriorityRecent;

    if (admission.kind === "skip") {
      this.#scheduleWorkingRefresh(
        current.hostId,
        current.deviceId,
        state,
        snapshot.counts.working,
        nowMs,
      );
      return;
    }

    if (admission.kind === "end-expired") {
      this.#clearState(key);
      await this.#sendEnd(
        current.hostId as StableHostId,
        current.deviceId,
        current.platform,
        token,
      );
      return;
    }

    if (admission.kind === "defer") {
      this.#scheduleDeferredFlush(current.hostId, current.deviceId, state, admission.retryAfterMs);
      return;
    }

    this.#clearDeferTimer(state);

    // If the hourly priority-10 cap downgraded urgency to normal, rebuild the
    // checked payload at normal urgency while preserving the branded type.
    const message =
      admission.urgency === candidate.liveStatus.urgency
        ? candidate
        : ({
            ...candidate,
            liveStatus: {
              ...candidate.liveStatus,
              urgency: admission.urgency,
            },
          } as typeof candidate);

    // The alert registration can supply both title consent and the Android
    // delivery token, independently of the activity registration.
    const stillCurrent = () =>
      !this.#stopped &&
      this.#states.get(key) === state &&
      this.#hasStanding(current.hostId, current.deviceId) &&
      this.#registrations.getLiveStatus(current) === current &&
      this.#registrations.get(current) === alert;
    const outcome = await this.#sendChecked({
      hostId: current.hostId,
      deviceId: current.deviceId,
      platform: current.platform,
      token,
      message,
      current: stillCurrent,
    });
    if (!stillCurrent()) return;
    if (outcome === "destination-gone") {
      this.#clearState(key);
      this.#registrations.clearLiveStatus({ hostId: current.hostId, deviceId: current.deviceId });
      return;
    }
    if (outcome === "delivered") {
      state.lastSentAtMs = nowMs;
      state.lastFingerprint = admission.fingerprint;
      this.#scheduleWorkingRefresh(
        current.hostId,
        current.deviceId,
        state,
        snapshot.counts.working,
        nowMs,
      );
    }
  }

  async #sendEnd(
    hostId: StableHostId,
    deviceId: string,
    platform: LiveStatusTokenRecord["platform"],
    token: string,
  ): Promise<void> {
    const nowMs = this.#now();
    const occurredAt = new Date(nowMs).toISOString() as UtcTimestamp;
    const heldSecrets = await this.#readSecretsSafely();
    this.#sequence += 1;
    const message = buildLiveStatusPushMessage({
      hostId,
      computerLabel: this.#computerLabel(),
      event: "end" satisfies LiveStatusEventV1,
      counts: { needsYou: 0, failed: 0, working: 0, done: 0 },
      rows: [],
      threadTitles: false,
      sequence: this.#sequence,
      occurredAt,
      staleAt: occurredAt,
      heldSecrets,
    });
    await this.#sendChecked({ hostId: String(hostId), deviceId, platform, token, message });
  }

  async #sendChecked(input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly platform: LiveStatusTokenRecord["platform"];
    readonly token: string;
    readonly message: ReturnType<typeof buildLiveStatusPushMessage>;
    readonly current?: () => boolean;
  }): Promise<"delivered" | "destination-gone" | "failed"> {
    try {
      const result = await this.#transport.send({
        destination: {
          deviceId: input.deviceId,
          platform: input.platform,
          token: input.token,
        },
        message: input.message,
        // A final end update intentionally outlives sign-out and carries no thread rows.
        ...(input.current ? { current: input.current } : {}),
      });
      return result.kind;
    } catch {
      this.#report("A live status update failed in the push transport.");
      return "failed";
    }
  }

  #scheduleDeferredFlush(
    hostId: string,
    deviceId: string,
    state: DeviceActivityState,
    delayMs: number,
  ): void {
    if (this.#stopped || state.deferTimer !== undefined) return;
    state.deferTimer = setTimeout(
      () => {
        state.deferTimer = undefined;
        this.refreshDevice({ hostId, deviceId });
      },
      Math.max(1, delayMs),
    );
    state.deferTimer.unref?.();
  }

  #scheduleWorkingRefresh(
    hostId: string,
    deviceId: string,
    state: DeviceActivityState,
    workingCount: number,
    nowMs: number,
  ): void {
    if (this.#stopped || workingCount <= 0) {
      if (state.workingRefreshTimer !== undefined) {
        clearTimeout(state.workingRefreshTimer);
        state.workingRefreshTimer = undefined;
      }
      state.workingRefreshDeadlineMs = undefined;
      return;
    }
    // Anchor the 8-minute working refresh to the last successful delivery so
    // skipped/unchanged journal events never push the refresh past the 10-minute
    // stale deadline.
    const anchorMs = state.lastSentAtMs ?? nowMs;
    const deadlineMs = anchorMs + LIVE_STATUS_LIMITS.workingRefreshAfterMs;
    if (state.workingRefreshTimer !== undefined && state.workingRefreshDeadlineMs === deadlineMs) {
      return;
    }
    if (state.workingRefreshTimer !== undefined) {
      clearTimeout(state.workingRefreshTimer);
      state.workingRefreshTimer = undefined;
    }
    const delayMs = Math.max(1, deadlineMs - nowMs);
    state.workingRefreshDeadlineMs = deadlineMs;
    state.workingRefreshTimer = setTimeout(() => {
      state.workingRefreshTimer = undefined;
      state.workingRefreshDeadlineMs = undefined;
      this.refreshDevice({ hostId, deviceId });
    }, delayMs);
    state.workingRefreshTimer.unref?.();
  }

  #scheduleMaxDuration(hostId: string, deviceId: string, state: DeviceActivityState): void {
    if (this.#stopped) return;
    state.maxDurationTimer = setTimeout(() => {
      state.maxDurationTimer = undefined;
      this.refreshDevice({ hostId, deviceId });
    }, LIVE_STATUS_LIMITS.maxActivityDurationMs);
    state.maxDurationTimer.unref?.();
  }

  #clearDeferTimer(state: DeviceActivityState): void {
    if (state.deferTimer !== undefined) {
      clearTimeout(state.deferTimer);
      state.deferTimer = undefined;
    }
  }

  #clearState(key: string): void {
    const state = this.#states.get(key);
    if (state === undefined) return;
    if (state.deferTimer !== undefined) clearTimeout(state.deferTimer);
    if (state.workingRefreshTimer !== undefined) clearTimeout(state.workingRefreshTimer);
    if (state.maxDurationTimer !== undefined) clearTimeout(state.maxDurationTimer);
    this.#states.delete(key);
  }

  #report(message: string): void {
    try {
      this.#onError?.(message);
    } catch {
      // Reporting never stops delivery.
    }
  }
}
