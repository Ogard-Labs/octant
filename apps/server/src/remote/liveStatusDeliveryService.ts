// Host-side live-status delivery for iOS Live Activities and Android ongoing
// notifications / Live Updates.
//
// Observes thread lifecycle changes across Chat, Work, and Code, builds
// checked `LiveStatusV1` payloads through the single branded domain builder
// (`buildLiveStatusPushMessage`) with the host's held-secret snapshot, enforces
// per-activity rate limits and staleness/lifetime bounds (`admitLiveStatusUpdate`),
// and delivers via `PushDeliveryTransport` (APNs `liveactivity` push type on
// iOS; FCM data-only without `collapse_key` on Android).
//
// An activity is addressed one of three ways:
// - `activity`: an iPhone started it while Octant was open and registered its
//   token. The host updates it and ends it.
// - `channel`: the host starts it by push to the iPhone's push-to-start token
//   and follows it over an Apple broadcast channel it made for that phone, so
//   the card appears, moves and goes with the app closed and the phone locked.
//   Through a notification service the service holds that channel, and this
//   host the one secret that updates and ends the card.
// - `notification`: Android's ongoing notification, posted by the first update.
//
// Whichever it is, the host ends it once nothing has been working or waiting
// for 15 minutes, and after 7 hours 45 minutes.
//
// A channel carries one card. When the card ends, or its registration goes,
// the channel is retired: the card is sent `end`, the channel is kept while
// that card could still be on a phone, so Apple holds the end for a phone that
// was out of reach, and then it is deleted. The next card gets a new channel,
// so an end kept for the last one can never meet it.
//
// Through a notification service, none of this begins before the phone's person
// has turned notifications on: until then no token, count or name goes to it.
//
// Hidden threads and hidden bots are filtered out before entering the builder.
// On revoke, sign-out, or loss of standing, `endDeviceBestEffort` sends an
// `end` update before the token store drops every token for that device.

import { COORDINATOR_ESCALATION_EVENT_NAMES } from "../coordinator/coordinatorEscalationJournal";
import {
  HOST_PUSH_SENDER_EVENT_NAMES,
  type LiveStatusCountsV1,
  type LiveStatusEventV1,
  type StableHostId,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  LIVE_STATUS_LIMITS,
  admitLiveStatusStart,
  admitLiveStatusUpdate,
  buildLiveStatusPushMessage,
  liveStatusIsActive,
  liveStatusStateFingerprint,
  type CheckedPushMessageV2,
  type HeldSecretSnapshot,
  type LiveStatusRowInput,
} from "@octant/domain/push-notification-policy";
import {
  LIVE_STATUS_CARD_REACH_MS,
  UNNAMED_COMPUTER_LABEL,
} from "@octant/domain/phone-notification-service-policy";
import {
  liveActivityChannelKey as channelKeyOf,
  type LiveActivityChannelRef,
  type LiveActivityChannelSendResult,
  type LiveActivityChannelTransport,
  type PushDeliveryTransport,
} from "../automation/pushDeliveryTransport";
import type {
  LiveStatusTokenRecord,
  PushNotificationTokenStore,
  RetiredLiveStatusChannel,
} from "./pushNotificationTokenStore";

export interface LiveStatusHostSnapshot {
  readonly counts: LiveStatusCountsV1;
  readonly rows: ReadonlyArray<LiveStatusRowInput>;
}

export interface LiveStatusDeliveryOptions {
  readonly registrations: Pick<
    PushNotificationTokenStore,
    | "get"
    | "getLiveStatus"
    | "listLiveStatusDestinations"
    | "clearLiveStatus"
    | "noteLiveStatus"
    | "listRetiredLiveStatusChannels"
    | "retireLiveStatusChannel"
    | "forgetRetiredLiveStatusChannel"
    | "onLiveStatusChannelRetired"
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

type ActivityAddress =
  | { readonly kind: "activity"; readonly token: string }
  | { readonly kind: "channel"; readonly startToken: string }
  | { readonly kind: "notification"; readonly token: string };

interface DeviceActivityState {
  readonly address: ActivityAddress;
  readonly addressKey: string;
  /** Whether a card is believed to be on the phone now. */
  live: boolean;
  startedAtMs: number;
  /** When nothing was first seen working or waiting; undefined while something is. The idle end counts from here. */
  idleSinceMs: number | undefined;
  lastSentAtMs: number | undefined;
  lastFingerprint: string | undefined;
  highPrioritySentAtMs: ReadonlyArray<number>;
  startsAtMs: ReadonlyArray<number>;
  deferTimer: ReturnType<typeof setTimeout> | undefined;
  workingRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  workingRefreshDeadlineMs: number | undefined;
  maxDurationTimer: ReturnType<typeof setTimeout> | undefined;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  startRetryTimer: ReturnType<typeof setTimeout> | undefined;
}

/** After Apple did not take an end or a deletion, how long before the host asks again. */
const RETIRED_CHANNEL_RETRY_MS = 10 * 60_000;

/**
 * After Apple did not take one, how long the host leaves the other retired
 * channels before it goes on with them. Each call can take the sender's whole
 * timeout, and the same queue carries every card's updates and a phone's
 * registration, so an Apple that cannot be reached is asked one thing at a time.
 */
const RETIRED_CHANNEL_YIELD_MS = 60_000;

/**
 * How long after its start was sent a card can still appear on a phone: Apple
 * holds the start until its state goes out of date, and the phone then takes a
 * moment to follow its channel. An `end` that goes out sooner than this may
 * come before the card it is for, which then never hears it.
 */
const START_REACH_MS = LIVE_STATUS_LIMITS.staleAfterMs + 60_000;

/**
 * The reasons a send carries when Apple, or the notification service on the
 * way to it, gave no answer at all. Every other refusal says that nothing was
 * delivered; these do not.
 */
const UNANSWERED: ReadonlySet<string> = new Set(["platform-unreachable", "service-unreachable"]);

/** What this host knows of the `end` it sent on a channel. */
interface ChannelEnd {
  /** When Apple took the end, or answered that the channel is gone. */
  readonly endedAtMs?: number;
  /** Apple no longer has the channel, so nothing waits on it. */
  readonly gone?: boolean;
  /** Nothing is asked of Apple for this channel before this time. */
  readonly notBeforeMs: number;
}

const LIVE_STATUS_TRIGGER_EVENTS: ReadonlySet<string> = new Set([
  "thread.text.attempt-updated@1",
  "thread.updated@1",
  "thread.text.deleted@1",
  "thread.folder.turn-accepted@1",
  "thread.folder.turn-updated@1",
  "thread.folder.request-recorded@1",
  "thread.checkout.runtime-work-updated@1",
  "thread.checkout.operation-event-recorded@1",
  "native-harness-approval-asked@1",
  "native-harness-approval-settled@1",
  "native-harness-question-asked@1",
  "native-harness-question-settled@1",
  ...Object.values(COORDINATOR_ESCALATION_EVENT_NAMES),
  // Phone notifications switched off or on: cards are taken back, or started, at once.
  HOST_PUSH_SENDER_EVENT_NAMES.changed,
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
  if (event.eventName !== "thread.checkout.operation-event-recorded@1") return true;
  if (typeof event.payload !== "object" || event.payload === null) return true;
  const inner = Reflect.get(event.payload, "event");
  if (typeof inner !== "object" || inner === null) return true;
  const kind = Reflect.get(inner, "kind");
  return typeof kind !== "string" || CODE_LIVE_STATUS_EVENT_KINDS.has(kind);
}

function deviceKeyOf(hostId: string, deviceId: string): string {
  return `${hostId}\0${deviceId}`;
}

function addressKeyOf(address: ActivityAddress): string {
  return address.kind === "channel"
    ? `channel\0${address.startToken}`
    : `${address.kind}\0${address.token}`;
}

function timestampMs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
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
  /**
   * Phones whose own card went away under an update, which is what swiping it
   * off looks like from here. No card is started for one until the work at
   * hand has rested, so a card the person dismissed does not come straight back.
   */
  readonly #heldStarts = new Set<string>();
  /** The ends sent on channels, kept for a retired channel until it is deleted. */
  readonly #channelEnds = new Map<string, ChannelEnd>();
  readonly #stopWatchingRetired: () => void;
  #queue: Promise<void> = Promise.resolve();
  #refreshAllPending = false;
  #retiredPassPending = false;
  #retiredTimer: ReturnType<typeof setTimeout> | undefined;
  /** After Apple refused a take-back, no pass asks for another before this time. */
  #retiredYieldUntilMs = 0;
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
    // Whichever call lets a registration go, its channel is taken back at once.
    this.#stopWatchingRetired = options.registrations.onLiveStatusChannelRetired(() =>
      this.#takeBackRetiredSoon(),
    );
  }

  /** Journal hook: schedules a live-status refresh when thread activity changes. */
  onCommittedAppend(append: {
    readonly events: ReadonlyArray<{ readonly eventName: string; readonly payload?: unknown }>;
  }): void {
    if (this.#stopped) return;
    if (!append.events.some(eventAffectsLiveStatus)) return;
    this.refreshAll();
  }

  /**
   * Refreshes every device that follows live status, coalescing bursts. After
   * a restart the first call also picks up each activity this host started, so
   * a card it left on a phone is still updated and ended.
   */
  refreshAll(): void {
    if (this.#stopped || this.#refreshAllPending) return;
    this.#refreshAllPending = true;
    this.#enqueue(async () => {
      this.#refreshAllPending = false;
      if (this.#stopped) return;
      if (this.#transport.providerDelivery() === "available") {
        const destinations = this.#registrations.listLiveStatusDestinations();
        if (destinations.length > 0) {
          const snapshot = this.#readSnapshot();
          const heldSecrets = await this.#readSecretsSafely();
          for (const destination of destinations) {
            await this.#deliverToDevice(destination, snapshot, heldSecrets, false);
          }
        }
      } else {
        await this.#takeBackUnmovedCards();
      }
      // A channel is taken back with phone notifications off too.
      await this.#takeBackRetiredChannels();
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
        this.#heldStarts.delete(deviceKeyOf(input.hostId, input.deviceId));
        return;
      }
      if (this.#transport.providerDelivery() !== "available") {
        await this.#takeBackUnmovedCards(destination);
        return;
      }
      const snapshot = this.#readSnapshot();
      const heldSecrets = await this.#readSecretsSafely();
      await this.#deliverToDevice(destination, snapshot, heldSecrets, input.forceRedraw === true);
    });
  }

  /**
   * Settles, after a phone registered, whether this host starts its Live
   * Activity by push, and remembers the answer so the host goes on doing what
   * it told the phone. The phone's channel is made first: the host says it
   * starts the activity only once Apple has taken its key for a channel.
   */
  prepareStartByPush(input: {
    readonly hostId: string;
    readonly deviceId: string;
  }): Promise<boolean> {
    return new Promise((resolve) => {
      this.#enqueue(async () => {
        let starts = false;
        try {
          starts = await this.#prepareStartByPush(input);
        } finally {
          resolve(starts);
        }
      });
    });
  }

  /**
   * Whether this phone's live status waits for its person. An iPhone follows
   * live status without having been asked about notifications. Straight to
   * Apple that tells nobody new, but a notification service would learn the
   * phone's token and what its card says, so there it begins only once the
   * person has turned notifications on for this computer.
   */
  waitsForPerson(device: { readonly hostId: string; readonly deviceId: string }): boolean {
    return (
      this.#transport.liveStatusPassesService?.() === true &&
      this.#registrations.get(device) === undefined
    );
  }

  /**
   * Ends the activity an iPhone started itself once the phone stops reporting
   * its token, so a card the host no longer updates does not stay behind
   * beside the one the host starts.
   */
  endPhoneStartedActivity(input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly token: string;
  }): void {
    if (this.#stopped) return;
    this.#enqueue(async () => {
      if (this.#transport.providerDelivery() !== "available") return;
      if (!this.#hasStanding(input.hostId, input.deviceId) || this.waitsForPerson(input)) return;
      await this.#sendEnd(input.hostId as StableHostId, input.deviceId, "ios", input.token);
    });
  }

  /**
   * Sends a best-effort Live Activity / ongoing-notification `end` update
   * before a device's tokens are deleted on revoke, sign-out, or loss of
   * standing. The phone's own token is captured synchronously, before the
   * caller clears it. A card this host started needs no capture: the cleared
   * registration retires its channel, and the retired channel ends the card.
   */
  endDeviceBestEffort(input: { readonly hostId: string; readonly deviceId: string }): void {
    const key = deviceKeyOf(input.hostId, input.deviceId);
    const destination = this.#registrations.getLiveStatus(input);
    const fallbackAlert = this.#registrations.get(input);
    this.#clearState(key);
    this.#heldStarts.delete(key);
    if (destination === undefined) return;
    const address = this.#addressFor(destination, fallbackAlert?.token);
    if (address === undefined || address.kind === "channel") return;
    this.#enqueue(async () => {
      if (this.#transport.providerDelivery() !== "available") return;
      await this.#sendEnd(
        destination.hostId as StableHostId,
        destination.deviceId,
        destination.platform,
        address.token,
      );
    });
  }

  /** Cancels all pending refresh/expiry timers on server shutdown. */
  stop(): void {
    this.#stopped = true;
    this.#stopWatchingRetired();
    for (const key of [...this.#states.keys()]) {
      this.#clearState(key);
    }
    this.#heldStarts.clear();
    if (this.#retiredTimer !== undefined) clearTimeout(this.#retiredTimer);
    this.#retiredTimer = undefined;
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

  /** How this device's activity is reached now, or undefined when the host has no way to. */
  #addressFor(
    destination: LiveStatusTokenRecord,
    alertToken: string | undefined,
  ): ActivityAddress | undefined {
    if (this.waitsForPerson(destination)) return undefined;
    if (destination.platform === "android") {
      // Android live-status updates travel over FCM using the device's FCM token.
      const token = destination.activityToken ?? alertToken;
      return token === undefined ? undefined : { kind: "notification", token };
    }
    // An activity the phone reports is the one on its screen; the host follows it.
    if (destination.activityToken !== undefined) {
      return { kind: "activity", token: destination.activityToken };
    }
    if (
      destination.startsByPush === true &&
      destination.pushToStartToken !== undefined &&
      this.#transport.liveActivityChannels?.available() === true
    ) {
      return { kind: "channel", startToken: destination.pushToStartToken };
    }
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

  /**
   * What a card calls this computer. A notification service can read a card,
   * so through one the computer is named only where thread names are on. The
   * phone puts back the name it knows the computer by.
   */
  #computerLabelFor(threadTitles: boolean): string {
    return !threadTitles && this.#transport.liveStatusPassesService?.() === true
      ? UNNAMED_COMPUTER_LABEL
      : this.#computerLabel();
  }

  async #prepareStartByPush(input: {
    readonly hostId: string;
    readonly deviceId: string;
  }): Promise<boolean> {
    const record = this.#registrations.getLiveStatus(input);
    if (record === undefined) return false;
    const channels = this.#transport.liveActivityChannels;
    const able =
      !this.#stopped &&
      record.platform === "ios" &&
      record.pushToStartToken !== undefined &&
      channels !== undefined &&
      channels.available() &&
      this.#hasStanding(record.hostId, record.deviceId) &&
      !this.waitsForPerson(input);
    const starts =
      able &&
      (record.broadcastChannel !== undefined || (await this.#createChannel(input)) !== undefined);
    if (starts !== (record.startsByPush === true)) {
      this.#registrations.noteLiveStatus({ ...input, startsByPush: starts });
      // The answer changes what the host does for this phone now: start its
      // card, or end the one it started.
      this.refreshDevice(input);
    }
    return starts;
  }

  /** Makes this device's channel and records it; undefined when Apple gave none. */
  async #createChannel(input: {
    readonly hostId: string;
    readonly deviceId: string;
  }): Promise<LiveActivityChannelRef | undefined> {
    const channels = this.#transport.liveActivityChannels;
    if (channels === undefined) return undefined;
    let made: Awaited<ReturnType<typeof channels.create>>;
    try {
      made = await channels.create();
    } catch {
      this.#report("A Live Activity channel could not be made in the push transport.");
      return undefined;
    }
    if (made.kind !== "created") {
      // A closed reason word only: which setting or capability Apple found missing.
      this.#report(`Live Activities cannot start by push yet (${made.category}).`);
      return undefined;
    }
    const noted = this.#registrations.noteLiveStatus({ ...input, broadcastChannel: made.channel });
    if (noted === undefined) {
      // The registration went while Apple answered. Nothing holds this channel
      // now, so it is let go like any other and deleted, however often that takes.
      this.#registrations.retireLiveStatusChannel({ channel: made.channel, hostId: input.hostId });
      return undefined;
    }
    return made.channel;
  }

  async #deliverToDevice(
    listed: LiveStatusTokenRecord,
    snapshot: LiveStatusHostSnapshot,
    heldSecrets: HeldSecretSnapshot,
    forceRedraw: boolean,
  ): Promise<void> {
    if (this.#stopped) return;
    const device = { hostId: listed.hostId, deviceId: listed.deviceId };
    const key = deviceKeyOf(device.hostId, device.deviceId);
    let record = this.#registrations.getLiveStatus(device);
    if (record === undefined) {
      this.#clearState(key);
      return;
    }
    if (!this.#hasStanding(record.hostId, record.deviceId)) {
      this.#clearState(key);
      return;
    }
    const alert = this.#registrations.get(device);
    const address = this.#addressFor(record, alert?.token);

    // A card this host started is taken back when the phone's registration no
    // longer asks the host to start one (the phone reports its own, or it was
    // told the host does not start it), when this host is told to stop sending,
    // when the person chose another way that reaches no iPhone, and when that
    // way is a service this phone's person has not let it use. A host that only
    // has no key at hand keeps the card on record and picks it up when it has.
    const asksForStart =
      record.activityToken === undefined &&
      record.startsByPush === true &&
      record.pushToStartToken !== undefined;
    if (
      record.platform === "ios" &&
      record.remoteActivityStartedAt !== undefined &&
      (!asksForStart ||
        this.#transport.liveActivityChannels?.stopped() === true ||
        this.waitsForPerson(device) ||
        (address === undefined && this.#leftBehind(record)))
    ) {
      record = await this.#takeBackStartedCard(record);
      if (record === undefined) {
        this.#clearState(key);
        return;
      }
    }
    if (address === undefined) {
      this.#clearState(key);
      return;
    }

    const nowMs = this.#now();
    const addressKey = addressKeyOf(address);
    let state = this.#states.get(key);
    if (state === undefined || state.addressKey !== addressKey) {
      this.#clearState(key);
      // The phone's own activity is live by its report. One the host starts is
      // live only while its stored start time says so, which survives a restart.
      const startedAtMs =
        address.kind === "activity" ? nowMs : timestampMs(record.remoteActivityStartedAt);
      state = {
        address,
        addressKey,
        live: startedAtMs !== undefined,
        startedAtMs: startedAtMs ?? nowMs,
        idleSinceMs: undefined,
        lastSentAtMs: undefined,
        lastFingerprint: undefined,
        highPrioritySentAtMs: [],
        startsAtMs: [],
        deferTimer: undefined,
        workingRefreshTimer: undefined,
        workingRefreshDeadlineMs: undefined,
        maxDurationTimer: undefined,
        idleTimer: undefined,
        startRetryTimer: undefined,
      };
      this.#states.set(key, state);
      if (state.live) this.#scheduleMaxDuration(device.hostId, device.deviceId, state, nowMs);
    }

    const active = liveStatusIsActive(snapshot.counts);
    if (active) state.idleSinceMs = undefined;
    else state.idleSinceMs ??= nowMs;

    if (!state.live) {
      // Nothing is on the phone, and a finished or failed run alone puts nothing there.
      if (!active) {
        this.#heldStarts.delete(key);
        return;
      }
      if (address.kind === "channel") {
        if (this.#heldStarts.has(key)) return;
        await this.#startByPush({
          record,
          state,
          key,
          startToken: address.startToken,
          snapshot,
          heldSecrets,
          nowMs,
        });
        return;
      }
      // Android posts its notification from the first update it receives.
      state.live = true;
      state.startedAtMs = nowMs;
      state.lastSentAtMs = undefined;
      state.lastFingerprint = undefined;
      this.#scheduleMaxDuration(device.hostId, device.deviceId, state, nowMs);
    }

    if (
      state.idleSinceMs !== undefined &&
      nowMs - state.idleSinceMs >= LIVE_STATUS_LIMITS.idleEndAfterMs
    ) {
      await this.#endActivity(record, state);
      return;
    }
    // Armed before anything is sent, so a card whose last update is held back
    // or refused is still ended on time.
    this.#scheduleIdleEnd(device.hostId, device.deviceId, state, nowMs);

    const occurredAt = new Date(nowMs).toISOString() as UtcTimestamp;
    const staleAt = new Date(nowMs + LIVE_STATUS_LIMITS.staleAfterMs).toISOString() as UtcTimestamp;

    this.#sequence += 1;
    const threadTitles = this.#threadTitlesFor(record);
    const candidate = buildLiveStatusPushMessage({
      hostId: record.hostId as StableHostId,
      computerLabel: this.#computerLabelFor(threadTitles),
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
      this.#scheduleFollowUps(device.hostId, device.deviceId, state, snapshot, nowMs);
      return;
    }

    if (admission.kind === "end-expired") {
      await this.#endActivity(record, state);
      // Work that outlasts one card gets the next one where the host can start it.
      if (active && address.kind !== "activity") this.refreshDevice(device);
      return;
    }

    if (admission.kind === "defer") {
      this.#scheduleDeferredFlush(device.hostId, device.deviceId, state, admission.retryAfterMs);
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
    const sentFor = record;
    const stillCurrent = () =>
      !this.#stopped &&
      this.#states.get(key) === state &&
      this.#hasStanding(sentFor.hostId, sentFor.deviceId) &&
      this.#registrations.getLiveStatus(sentFor) === sentFor &&
      this.#registrations.get(sentFor) === alert;
    const outcome =
      address.kind === "channel"
        ? await this.#broadcastChecked(sentFor.broadcastChannel, message, stillCurrent)
        : await this.#sendChecked({
            hostId: sentFor.hostId,
            deviceId: sentFor.deviceId,
            platform: sentFor.platform,
            token: address.token,
            message,
            current: stillCurrent,
          });
    if (!stillCurrent()) return;
    if (outcome === "channel-gone") {
      // The channel carries no more of this card: Apple no longer knows it, or
      // it was made for another app or environment than this host sends with
      // now. The card is let go with it. The channel is still sent the card's
      // end where it was made, and deleted at once if Apple reports it gone;
      // the next refresh starts a new card on a new channel.
      this.#clearTimers(state);
      state.live = false;
      this.#registrations.noteLiveStatus({
        ...device,
        broadcastChannel: null,
        remoteActivityStartedAt: null,
      });
      if (active) this.#scheduleStartRetry(device.hostId, device.deviceId, state, 1);
      return;
    }
    if (outcome === "destination-gone") {
      this.#clearState(key);
      if (sentFor.pushToStartToken !== undefined && sentFor.platform === "ios") {
        // Only the activity went; the phone can still be sent a new one, once
        // the work it was dismissed over has rested.
        this.#heldStarts.add(key);
        this.#registrations.noteLiveStatus({ ...device, dropActivityToken: true });
      } else {
        this.#registrations.clearLiveStatus(device);
      }
      return;
    }
    if (outcome === "delivered") {
      state.lastSentAtMs = nowMs;
      state.lastFingerprint = admission.fingerprint;
      if (address.kind === "notification" && sentFor.remoteActivityStartedAt === undefined) {
        this.#registrations.noteLiveStatus({
          ...device,
          remoteActivityStartedAt: new Date(state.startedAtMs).toISOString(),
        });
      }
      this.#scheduleFollowUps(device.hostId, device.deviceId, state, snapshot, nowMs);
    }
  }

  /**
   * Starts this phone's Live Activity with one push to its push-to-start
   * token, naming the channel the card then follows.
   */
  async #startByPush(input: {
    readonly record: LiveStatusTokenRecord;
    readonly state: DeviceActivityState;
    readonly key: string;
    readonly startToken: string;
    readonly snapshot: LiveStatusHostSnapshot;
    readonly heldSecrets: HeldSecretSnapshot;
    readonly nowMs: number;
  }): Promise<void> {
    const { state, key, nowMs } = input;
    const device = { hostId: input.record.hostId, deviceId: input.record.deviceId };
    const channels = this.#transport.liveActivityChannels;
    if (channels === undefined) return;

    const admission = admitLiveStatusStart({ recentStartsAtMs: state.startsAtMs, nowMs });
    state.startsAtMs = admission.recentStartsAtMs;
    if (admission.kind === "defer") {
      this.#scheduleStartRetry(device.hostId, device.deviceId, state, admission.retryAfterMs);
      return;
    }

    const channel = input.record.broadcastChannel ?? (await this.#createChannel(device));
    if (channel === undefined) {
      // Apple gave no channel for this card; asked again as a refused start is.
      if (this.#states.get(key) === state) {
        this.#scheduleStartRetry(
          device.hostId,
          device.deviceId,
          state,
          LIVE_STATUS_LIMITS.startMinIntervalMs,
        );
      }
      return;
    }
    const record = this.#registrations.getLiveStatus(device);
    if (record === undefined || this.#states.get(key) !== state) return;
    const alert = this.#registrations.get(device);

    this.#sequence += 1;
    const threadTitles = this.#threadTitlesFor(record);
    const message = buildLiveStatusPushMessage({
      hostId: record.hostId as StableHostId,
      computerLabel: this.#computerLabelFor(threadTitles),
      event: "start",
      counts: input.snapshot.counts,
      rows: input.snapshot.rows,
      threadTitles,
      sequence: this.#sequence,
      occurredAt: new Date(nowMs).toISOString() as UtcTimestamp,
      staleAt: new Date(nowMs + LIVE_STATUS_LIMITS.staleAfterMs).toISOString() as UtcTimestamp,
      heldSecrets: input.heldSecrets,
    });
    if (message.type !== "live-status") return;

    const stillCurrent = () =>
      !this.#stopped &&
      this.#states.get(key) === state &&
      this.#hasStanding(record.hostId, record.deviceId) &&
      this.#registrations.getLiveStatus(record) === record &&
      this.#registrations.get(record) === alert;
    let sent: LiveActivityChannelSendResult | undefined;
    try {
      sent = await channels.start({
        destination: {
          deviceId: record.deviceId,
          platform: record.platform,
          token: input.startToken,
        },
        channel,
        message,
        current: stillCurrent,
      });
    } catch {
      this.#report("A Live Activity start failed in the push transport.");
    }

    if (sent === undefined || (sent.kind === "failed" && UNANSWERED.has(sent.category))) {
      // Apple never answered, so the card may be on the phone all the same.
      // The channel is let go as one that carried a card: the end reaches the
      // card if there is one, and the next try starts on a channel of its own.
      const current = stillCurrent();
      this.#retireCardChannel(device, channel, nowMs);
      if (current) {
        this.#scheduleStartRetry(
          device.hostId,
          device.deviceId,
          state,
          LIVE_STATUS_LIMITS.startMinIntervalMs,
        );
      }
      return;
    }

    if (sent.kind === "delivered") {
      if (!stillCurrent()) {
        // The phone was revoked or changed its registration while Apple took
        // the start. The card is on the phone and nothing will follow it now,
        // so it is ended and its channel goes with it.
        this.#retireCardChannel(device, channel, nowMs);
        await this.#sendChannelEnd(record.hostId as StableHostId, channel);
        return;
      }
      state.live = true;
      state.startedAtMs = nowMs;
      state.lastSentAtMs = nowMs;
      state.lastFingerprint = liveStatusStateFingerprint(message.liveStatus);
      this.#registrations.noteLiveStatus({
        ...device,
        remoteActivityStartedAt: new Date(nowMs).toISOString(),
      });
      this.#scheduleMaxDuration(device.hostId, device.deviceId, state, nowMs);
      this.#scheduleFollowUps(device.hostId, device.deviceId, state, input.snapshot, nowMs);
      return;
    }
    if (!stillCurrent()) return;
    if (sent.kind === "destination-gone") {
      // The push-to-start token is spent. The phone sends a new one when it next opens.
      this.#clearState(key);
      this.#registrations.noteLiveStatus({
        ...device,
        dropPushToStartToken: true,
        startsByPush: false,
      });
      return;
    }
    if (sent.kind === "channel-gone") {
      this.#registrations.noteLiveStatus({ ...device, broadcastChannel: null });
    }
    // A refused start is tried again, no sooner than the start limits allow.
    this.#scheduleStartRetry(
      device.hostId,
      device.deviceId,
      state,
      LIVE_STATUS_LIMITS.startMinIntervalMs,
    );
  }

  /**
   * Lets a channel go as one that carried a card from `startedAtMs`. It is
   * written down with that time before anything is sent on it: an end Apple
   * does not take, and a restart, then still find a card to end.
   */
  #retireCardChannel(
    device: { readonly hostId: string; readonly deviceId: string },
    channel: LiveActivityChannelRef,
    startedAtMs: number,
  ): void {
    const held = this.#registrations.getLiveStatus(device)?.broadcastChannel;
    if (held !== undefined && channelKeyOf(held) === channelKeyOf(channel)) {
      this.#registrations.noteLiveStatus({
        ...device,
        remoteActivityStartedAt: null,
        broadcastChannel: null,
      });
    }
    this.#registrations.retireLiveStatusChannel({
      channel,
      hostId: device.hostId,
      cardStartedAt: new Date(startedAtMs).toISOString(),
    });
  }

  /**
   * Ends the card and forgets it. An iPhone's own activity token dies with its
   * activity, so the token goes too, and the phone registers the next card's
   * when it starts one. A card the host started takes its channel with it,
   * and the host starts the next one on a new channel.
   */
  async #endActivity(record: LiveStatusTokenRecord, state: DeviceActivityState): Promise<void> {
    const device = { hostId: record.hostId, deviceId: record.deviceId };
    const hostId = record.hostId as StableHostId;
    this.#clearTimers(state);
    state.live = false;
    state.lastSentAtMs = undefined;
    state.lastFingerprint = undefined;
    if (state.address.kind === "channel") {
      await this.#takeBackStartedCard(record);
      return;
    }
    await this.#sendEnd(hostId, record.deviceId, record.platform, state.address.token);
    if (state.address.kind === "activity") {
      // With no token to start the next card, nothing is left to reach the phone by.
      if (record.pushToStartToken === undefined) this.#registrations.clearLiveStatus(device);
      else this.#registrations.noteLiveStatus({ ...device, dropActivityToken: true });
    } else {
      this.#registrations.noteLiveStatus({ ...device, remoteActivityStartedAt: null });
    }
  }

  async #endMessage(
    hostId: StableHostId,
    channel?: LiveActivityChannelRef,
  ): Promise<CheckedPushMessageV2> {
    const nowMs = this.#now();
    const occurredAt = new Date(nowMs).toISOString() as UtcTimestamp;
    const heldSecrets = await this.#readSecretsSafely();
    this.#sequence += 1;
    return buildLiveStatusPushMessage({
      hostId,
      // A card ends the way it started, whichever way the host sends by now.
      computerLabel:
        channel !== undefined && "service" in channel
          ? UNNAMED_COMPUTER_LABEL
          : this.#computerLabelFor(false),
      event: "end" satisfies LiveStatusEventV1,
      counts: { needsYou: 0, failed: 0, working: 0, done: 0 },
      rows: [],
      threadTitles: false,
      sequence: this.#sequence,
      occurredAt,
      staleAt: occurredAt,
      heldSecrets,
    });
  }

  async #sendEnd(
    hostId: StableHostId,
    deviceId: string,
    platform: LiveStatusTokenRecord["platform"],
    token: string,
  ): Promise<void> {
    const message = await this.#endMessage(hostId);
    // A final end update intentionally outlives sign-out and carries no thread rows.
    await this.#sendChecked({ hostId: String(hostId), deviceId, platform, token, message });
  }

  /**
   * Ends the card on a channel. It is a take-back, so it goes out whatever the
   * sending switch says. What Apple answered is remembered for the channel: a
   * card is not ended twice, and an end Apple did not take waits before it is
   * tried again.
   */
  async #sendChannelEnd(
    hostId: StableHostId,
    channel: LiveActivityChannelRef,
  ): Promise<"ended" | "gone" | "failed"> {
    const channels = this.#transport.liveActivityChannels;
    if (channels === undefined) return "failed";
    let kind: LiveActivityChannelSendResult["kind"];
    try {
      kind = (await channels.end({ channel, message: await this.#endMessage(hostId, channel) }))
        .kind;
    } catch {
      this.#report("A live status end failed in the push transport.");
      kind = "failed";
    }
    const nowMs = this.#now();
    if (kind === "failed") {
      this.#channelEnds.set(channelKeyOf(channel), {
        notBeforeMs: nowMs + RETIRED_CHANNEL_RETRY_MS,
      });
      return "failed";
    }
    // Anything but a delivery says Apple has no such channel to end a card on.
    const gone = kind !== "delivered";
    this.#channelEnds.set(channelKeyOf(channel), { endedAtMs: nowMs, gone, notBeforeMs: 0 });
    return gone ? "gone" : "ended";
  }

  /**
   * Ends a card this host started and lets its channel go, so nothing of it
   * is left for a later card to meet. An end Apple did not take is tried
   * again from the retired channel. Answers the record as it then is.
   */
  async #takeBackStartedCard(
    record: LiveStatusTokenRecord,
  ): Promise<LiveStatusTokenRecord | undefined> {
    if (record.broadcastChannel !== undefined) {
      await this.#sendChannelEnd(record.hostId as StableHostId, record.broadcastChannel);
    }
    return this.#registrations.noteLiveStatus({
      hostId: record.hostId,
      deviceId: record.deviceId,
      remoteActivityStartedAt: null,
      broadcastChannel: null,
    });
  }

  /** Whether this device's card was started in a way the host no longer sends. */
  #leftBehind(record: LiveStatusTokenRecord): boolean {
    const channel = record.broadcastChannel;
    return (
      channel !== undefined && this.#transport.liveActivityChannels?.follows(channel) === false
    );
  }

  /**
   * With phone notifications off, the audience closed, or another way chosen
   * than the one a card was started in, nothing moves that card, so it is ended
   * rather than left to go out of date. A host that only has no key at hand is
   * not stopped, and keeps its cards.
   */
  async #takeBackUnmovedCards(only?: {
    readonly hostId: string;
    readonly deviceId: string;
  }): Promise<void> {
    const stopped = this.#transport.liveActivityChannels?.stopped() === true;
    const records = only === undefined ? this.#registrations.listLiveStatusDestinations() : [only];
    for (const listed of records) {
      const record = this.#registrations.getLiveStatus(listed);
      if (record?.platform !== "ios" || record.remoteActivityStartedAt === undefined) continue;
      if (!stopped && !this.#leftBehind(record)) continue;
      this.#clearState(deviceKeyOf(record.hostId, record.deviceId));
      await this.#takeBackStartedCard(record);
    }
  }

  async #sendChecked(input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly platform: LiveStatusTokenRecord["platform"];
    readonly token: string;
    readonly message: CheckedPushMessageV2;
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
        ...(input.current ? { current: input.current } : {}),
      });
      return result.kind;
    } catch {
      this.#report("A live status update failed in the push transport.");
      return "failed";
    }
  }

  async #broadcastChecked(
    channel: LiveActivityChannelRef | undefined,
    message: CheckedPushMessageV2,
    current?: () => boolean,
  ): Promise<"delivered" | "destination-gone" | "channel-gone" | "failed"> {
    const channels = this.#transport.liveActivityChannels;
    if (channels === undefined) return "failed";
    // A card with no channel on record has nothing left to follow.
    if (channel === undefined) return "channel-gone";
    try {
      const result = await channels.broadcast({
        channel,
        message,
        ...(current ? { current } : {}),
      });
      return result.kind;
    } catch {
      this.#report("A live status update failed in the push transport.");
      return "failed";
    }
  }

  /** Queues one pass over the retired channels, however many were just retired. */
  #takeBackRetiredSoon(): void {
    if (this.#stopped || this.#retiredPassPending) return;
    this.#retiredPassPending = true;
    this.#enqueue(async () => {
      this.#retiredPassPending = false;
      await this.#takeBackRetiredChannels();
    });
  }

  /**
   * Takes back every channel this host let go of. One that had a card is sent
   * `end` and then kept while that card can still be on a phone: Apple holds
   * the end for a phone that was out of reach, and deleting the channel sooner
   * would take the end away with it. Then, like a channel that never had a
   * card, it is deleted. What Apple did not take is asked again ten minutes
   * on, and ends the pass, so the rest wait a minute and not behind it. Each
   * pass starts with the channel due longest.
   */
  async #takeBackRetiredChannels(): Promise<void> {
    const channels = this.#transport.liveActivityChannels;
    if (channels === undefined || this.#stopped) return;
    if (this.#now() < this.#retiredYieldUntilMs) {
      // Apple refused one a moment ago. Whatever asked for this pass, a
      // refresh or a channel just let go, it waits out the same minute.
      this.#scheduleRetiredChannels(this.#retiredYieldUntilMs);
      return;
    }
    let wakeAtMs: number | undefined;
    const wakeBy = (atMs: number) => {
      wakeAtMs = Math.min(wakeAtMs ?? atMs, atMs);
    };
    // The channel due longest is asked first, so channels Apple keeps refusing
    // take their turns and hold back none let go after them.
    const dueAtMs = (retired: RetiredLiveStatusChannel) =>
      this.#channelEnds.get(channelKeyOf(retired.channel))?.notBeforeMs ?? 0;
    const owed = [...this.#registrations.listRetiredLiveStatusChannels()].sort(
      (first, second) => dueAtMs(first) - dueAtMs(second),
    );
    for (const [index, retired] of owed.entries()) {
      const step = await this.#takeBackRetiredChannel(channels, retired);
      if (step.nextAtMs !== undefined) wakeBy(step.nextAtMs);
      if (!step.refused) continue;
      // Apple did not take this one. The rest wait a little, not behind it.
      this.#retiredYieldUntilMs = this.#now() + RETIRED_CHANNEL_YIELD_MS;
      if (index < owed.length - 1) wakeBy(this.#retiredYieldUntilMs);
      break;
    }
    const retiredNow = new Set(
      this.#registrations
        .listRetiredLiveStatusChannels()
        .map((retired) => channelKeyOf(retired.channel)),
    );
    for (const key of [...this.#channelEnds.keys()]) {
      if (!retiredNow.has(key)) this.#channelEnds.delete(key);
    }
    this.#scheduleRetiredChannels(wakeAtMs);
  }

  /**
   * One retired channel's next step. Answers when it wants another, which is
   * never once it is deleted, and whether Apple refused what was asked of it.
   */
  async #takeBackRetiredChannel(
    channels: LiveActivityChannelTransport,
    retired: RetiredLiveStatusChannel,
  ): Promise<{ readonly nextAtMs?: number; readonly refused: boolean }> {
    const key = channelKeyOf(retired.channel);
    const known = this.#channelEnds.get(key);
    if (known !== undefined && this.#now() < known.notBeforeMs) {
      return { nextAtMs: known.notBeforeMs, refused: false };
    }
    const cardStartedAtMs = timestampMs(retired.cardStartedAt);
    let ended = known?.endedAtMs === undefined ? undefined : known;
    // An end Apple took while the start could still arrive may have come before
    // its card. It is sent once more when the start can arrive no longer.
    const startArrivesByMs =
      cardStartedAtMs === undefined ? undefined : cardStartedAtMs + START_REACH_MS;
    const cameEarly = (end: ChannelEnd | undefined): boolean =>
      startArrivesByMs !== undefined &&
      end?.endedAtMs !== undefined &&
      end.gone !== true &&
      end.endedAtMs < startArrivesByMs;
    if (
      cardStartedAtMs !== undefined &&
      startArrivesByMs !== undefined &&
      (ended === undefined || (cameEarly(ended) && this.#now() >= startArrivesByMs)) &&
      this.#now() < cardStartedAtMs + LIVE_STATUS_CARD_REACH_MS
    ) {
      const outcome = await this.#sendChannelEnd(retired.hostId as StableHostId, retired.channel);
      ended = this.#channelEnds.get(key);
      if (outcome === "failed") {
        return {
          nextAtMs: ended?.notBeforeMs ?? this.#now() + RETIRED_CHANNEL_RETRY_MS,
          refused: true,
        };
      }
    }
    // A channel with no card on record is owed nothing but its deletion.
    const deleteAtMs =
      cardStartedAtMs === undefined || ended?.gone === true
        ? 0
        : cardStartedAtMs + LIVE_STATUS_CARD_REACH_MS;
    const waitUntilMs =
      startArrivesByMs !== undefined && cameEarly(ended)
        ? Math.min(startArrivesByMs, deleteAtMs)
        : deleteAtMs;
    if (this.#now() < waitUntilMs) {
      this.#channelEnds.set(key, { ...ended, notBeforeMs: waitUntilMs });
      return { nextAtMs: waitUntilMs, refused: false };
    }
    let removed = false;
    try {
      removed = await channels.remove(retired.channel);
    } catch {
      removed = false;
    }
    if (removed) {
      this.#registrations.forgetRetiredLiveStatusChannel(retired.channel);
      this.#channelEnds.delete(key);
      return { refused: false };
    }
    const retryAtMs = this.#now() + RETIRED_CHANNEL_RETRY_MS;
    this.#channelEnds.set(key, { ...ended, notBeforeMs: retryAtMs });
    return { nextAtMs: retryAtMs, refused: true };
  }

  /** Wakes the host for the retired channel that wants it first, with nothing else to do so. */
  #scheduleRetiredChannels(wakeAtMs: number | undefined): void {
    if (this.#retiredTimer !== undefined) clearTimeout(this.#retiredTimer);
    this.#retiredTimer = undefined;
    if (this.#stopped || wakeAtMs === undefined) return;
    this.#retiredTimer = setTimeout(
      () => {
        this.#retiredTimer = undefined;
        this.#takeBackRetiredSoon();
      },
      Math.max(1, wakeAtMs - this.#now()),
    );
    this.#retiredTimer.unref?.();
  }

  #scheduleFollowUps(
    hostId: string,
    deviceId: string,
    state: DeviceActivityState,
    snapshot: LiveStatusHostSnapshot,
    nowMs: number,
  ): void {
    this.#scheduleWorkingRefresh(
      hostId,
      deviceId,
      state,
      liveStatusIsActive(snapshot.counts),
      nowMs,
    );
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

  #scheduleStartRetry(
    hostId: string,
    deviceId: string,
    state: DeviceActivityState,
    delayMs: number,
  ): void {
    if (this.#stopped || state.startRetryTimer !== undefined) return;
    state.startRetryTimer = setTimeout(
      () => {
        state.startRetryTimer = undefined;
        this.refreshDevice({ hostId, deviceId });
      },
      Math.max(1, delayMs),
    );
    state.startRetryTimer.unref?.();
  }

  #scheduleWorkingRefresh(
    hostId: string,
    deviceId: string,
    state: DeviceActivityState,
    active: boolean,
    nowMs: number,
  ): void {
    if (this.#stopped || !active) {
      if (state.workingRefreshTimer !== undefined) {
        clearTimeout(state.workingRefreshTimer);
        state.workingRefreshTimer = undefined;
      }
      state.workingRefreshDeadlineMs = undefined;
      return;
    }
    // Anchor the 8-minute refresh of running or waiting work to the last
    // successful delivery so skipped/unchanged journal events never push the
    // refresh past the 10-minute stale deadline.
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

  /** While nothing is working or waiting, wakes the device when its idle time is up. */
  #scheduleIdleEnd(
    hostId: string,
    deviceId: string,
    state: DeviceActivityState,
    nowMs: number,
  ): void {
    if (state.idleTimer !== undefined) {
      clearTimeout(state.idleTimer);
      state.idleTimer = undefined;
    }
    if (this.#stopped || state.idleSinceMs === undefined || !state.live) return;
    const delayMs = Math.max(1, state.idleSinceMs + LIVE_STATUS_LIMITS.idleEndAfterMs - nowMs);
    state.idleTimer = setTimeout(() => {
      state.idleTimer = undefined;
      this.refreshDevice({ hostId, deviceId });
    }, delayMs);
    state.idleTimer.unref?.();
  }

  #scheduleMaxDuration(
    hostId: string,
    deviceId: string,
    state: DeviceActivityState,
    nowMs: number,
  ): void {
    if (state.maxDurationTimer !== undefined) {
      clearTimeout(state.maxDurationTimer);
      state.maxDurationTimer = undefined;
    }
    if (this.#stopped) return;
    const delayMs = Math.max(
      1,
      state.startedAtMs + LIVE_STATUS_LIMITS.maxActivityDurationMs - nowMs,
    );
    state.maxDurationTimer = setTimeout(() => {
      state.maxDurationTimer = undefined;
      this.refreshDevice({ hostId, deviceId });
    }, delayMs);
    state.maxDurationTimer.unref?.();
  }

  #clearDeferTimer(state: DeviceActivityState): void {
    if (state.deferTimer !== undefined) {
      clearTimeout(state.deferTimer);
      state.deferTimer = undefined;
    }
  }

  #clearTimers(state: DeviceActivityState): void {
    this.#clearDeferTimer(state);
    if (state.workingRefreshTimer !== undefined) clearTimeout(state.workingRefreshTimer);
    if (state.maxDurationTimer !== undefined) clearTimeout(state.maxDurationTimer);
    if (state.idleTimer !== undefined) clearTimeout(state.idleTimer);
    if (state.startRetryTimer !== undefined) clearTimeout(state.startRetryTimer);
    state.workingRefreshTimer = undefined;
    state.workingRefreshDeadlineMs = undefined;
    state.maxDurationTimer = undefined;
    state.idleTimer = undefined;
    state.startRetryTimer = undefined;
  }

  #clearState(key: string): void {
    const state = this.#states.get(key);
    if (state === undefined) return;
    this.#clearTimers(state);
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
