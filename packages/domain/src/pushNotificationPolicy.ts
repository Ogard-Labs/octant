import type {
  AutomationNotificationKind,
  AutomationNotificationPreferences,
  AutomationRunLifecycle,
  LiveStatusCountsV1,
  LiveStatusEventV1,
  LiveStatusRowState,
  LiveStatusRowV1,
  LiveStatusV1,
  MobileThreadViews,
  PushAlertV2,
  PushMessageV2,
  RemotePushAlertKind,
  RemotePushNotificationKind,
  RemotePushNotificationMode,
  RemotePushPreferencesV1,
  RemotePushViewProfiles,
  RemotePushUrgency,
  StableHostId,
  TaskUpdate,
  ThreadTurnProgress,
  UtcTimestamp,
} from "@octant/contracts";
import { REMOTE_PUSH_PLACEHOLDER_ALERT } from "@octant/contracts";
import { checkPushLabel } from "./pushLabelPolicy";

const MAX_TITLE_BYTES = 80;
const MAX_BODY_BYTES = 120;
const MAX_PROJECT_BYTES = 60;
const MAX_LIVE_STATUS_ROWS = 5;

const FALLBACK_COMPUTER_NAME = "your paired computer";
const FALLBACK_DESTINATION_NAME = "another computer";
const FALLBACK_DEVICE_TITLE = "New device";

declare const CHECKED_PUSH_MESSAGE_BRAND: unique symbol;

/**
 * A push message whose every free-text field has passed the host-side secret
 * check (or been replaced by its fallback / generic placeholder). Transports
 * accept only this branded type so no un-checked payload can reach APNs, FCM,
 * or a hub handoff.
 */
export type CheckedPushMessageV2 = PushMessageV2 & {
  readonly [CHECKED_PUSH_MESSAGE_BRAND]: "checked-push-message-v2";
};

function brand(message: PushMessageV2): CheckedPushMessageV2 {
  return message as CheckedPushMessageV2;
}

/**
 * Snapshot of the secret values the host holds in memory and in its local
 * credential store. When `status` is `"unavailable"` (for example, a locked or
 * unreadable keyring), the builder fails closed and emits only the generic
 * placeholder text.
 */
export type HeldSecretSnapshot =
  | { readonly status: "ready"; readonly values: ReadonlyArray<string> }
  | { readonly status: "unavailable" };

const encoder = new TextEncoder();

/** Cuts already-cleaned text to a UTF-8 byte budget, never splitting a character. */
function clampBytes(value: string, maxBytes: number): string {
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (encoder.encode(trimmed).byteLength <= maxBytes) return trimmed;
  const budget = maxBytes - encoder.encode("…").byteLength;
  let kept = "";
  let used = 0;
  for (const character of trimmed) {
    const size = encoder.encode(character).byteLength;
    if (used + size > budget) break;
    kept += character;
    used += size;
  }
  return `${kept.trimEnd()}…`;
}

const KIND_TITLE: Readonly<Record<RemotePushNotificationKind, string>> = {
  completion: "Thread completed",
  waiting: "Waiting for you",
  failure: "Thread failed",
  "approval-needed": "Approval needed",
};

// The existing delivery kind controls the phone's budget, profile and actions.
// Only these fixed status words distinguish the event on the lock screen.
export const TASK_UPDATE_TITLE: Readonly<Record<TaskUpdate, string>> = {
  "tests-failed": "Tests failed",
  "checks-failed": "Pull request checks failed",
  "merge-ready": "Pull request ready to merge",
  elapsed: "Thread still running",
};

const AUTOMATION_KIND_TITLE: Readonly<Record<AutomationNotificationKind, string>> = {
  completion: "Automation completed",
  waiting: "Automation waiting",
  failure: "Automation failed",
  "approval-needed": "Automation needs approval",
};

const MOVE_WAITING_TITLE = "A move is waiting for your phone";
/** The closed word the catch-up alert carries; the count rides in the body. */
const HELD_SUMMARY_TITLE = "More threads finished";
/** The closed word a test notification carries; nothing of any thread or person. */
const TEST_TITLE = "Test notification";

const LIVE_STATUS_PRIORITY: Readonly<Record<LiveStatusRowState, number>> = {
  "approval-needed": 0,
  "needs-input": 1,
  failed: 2,
  working: 3,
  done: 4,
};

function checkedTitled(
  kindTitle: string,
  name: string | undefined,
  threadTitles: boolean,
  heldValues: ReadonlyArray<string>,
): string {
  const shown = threadTitles ? checkPushLabel(name, heldValues) : undefined;
  return clampBytes(shown === undefined ? kindTitle : `${kindTitle}: ${shown}`, MAX_TITLE_BYTES);
}

function checkedComputerName(computerLabel: string, heldValues: ReadonlyArray<string>): string {
  return clampBytes(
    checkPushLabel(computerLabel, heldValues) ?? FALLBACK_COMPUTER_NAME,
    MAX_TITLE_BYTES,
  );
}

function checkedComputerBody(computerLabel: string, heldValues: ReadonlyArray<string>): string {
  return clampBytes(`On ${checkedComputerName(computerLabel, heldValues)}`, MAX_BODY_BYTES);
}

interface PushAlertCommonInput {
  readonly hostId: StableHostId;
  readonly collapseId: string;
  readonly sequence: number;
  readonly occurredAt: UtcTimestamp;
  readonly heldSecrets: HeldSecretSnapshot;
}

export type PushAlertBuildInput = PushAlertCommonInput &
  (
    | {
        readonly source: "thread";
        readonly kind: RemotePushNotificationKind;
        readonly taskUpdate?: TaskUpdate | undefined;
        readonly threadId: string;
        readonly mode: RemotePushNotificationMode;
        readonly computerLabel: string;
        readonly threadTitle?: string;
        readonly projectName?: string;
        /** Whether "Show thread names" is enabled for this phone. */
        readonly threadTitles: boolean;
      }
    | {
        readonly source: "automation";
        readonly kind: AutomationNotificationKind;
        readonly threadId?: string;
        readonly mode?: RemotePushNotificationMode;
        readonly computerLabel: string;
        readonly displayName?: string;
        /** Whether "Show thread names" is enabled for this phone. */
        readonly threadTitles: boolean;
      }
    | {
        readonly source: "move-waiting";
        readonly destinationName: string;
      }
    | {
        readonly source: "device-joined";
        readonly deviceName: string;
        readonly joined: "hub" | "host";
        readonly computerLabel: string;
      }
    | {
        /** A person asked for it to see that delivery works; it names nothing but the computer. */
        readonly source: "test";
        readonly computerLabel: string;
      }
    | {
        /** Completions and failures held back by the rate budget, as one count. */
        readonly source: "held-summary";
        readonly count: number;
        readonly includesTaskUpdate?: boolean;
        readonly computerLabel: string;
      }
  );

/**
 * The single host-side alert builder every push path calls.
 *
 * Accepts only the closed set of fields authorized for push payloads: fixed
 * status words, checked short labels, routing IDs, and transport metadata.
 * Transcript text, replies, prompts, tool input, file paths, diffs, error
 * messages, and private network addresses are never inputs.
 *
 * If `heldSecrets` is `"unavailable"` (the secret check could not run), emits
 * only the generic placeholder title and body.
 */
export function buildPushAlert(input: PushAlertBuildInput): CheckedPushMessageV2 {
  const kind: RemotePushAlertKind =
    input.source === "move-waiting"
      ? "move-waiting"
      : input.source === "device-joined"
        ? "device-joined"
        : input.source === "test"
          ? "test"
          : input.source === "held-summary"
            ? "held-summary"
            : input.kind;
  const urgency = remotePushUrgency(kind);
  const routing =
    input.source === "thread"
      ? { threadId: input.threadId, mode: input.mode }
      : input.source === "automation"
        ? input.threadId === undefined
          ? {}
          : {
              threadId: input.threadId,
              ...(input.mode === undefined ? {} : { mode: input.mode }),
            }
        : {};

  if (input.heldSecrets.status === "unavailable") {
    const alert: PushAlertV2 = {
      version: 2,
      kind,
      hostId: input.hostId,
      ...routing,
      title: REMOTE_PUSH_PLACEHOLDER_ALERT.title,
      body: REMOTE_PUSH_PLACEHOLDER_ALERT.body,
      collapseId: input.collapseId,
      urgency,
      sequence: input.sequence,
      occurredAt: input.occurredAt,
    };
    return brand({ type: "alert", alert });
  }

  const held = input.heldSecrets.values;
  let title: string;
  let body: string;

  switch (input.source) {
    case "thread": {
      title = checkedTitled(
        input.taskUpdate ? TASK_UPDATE_TITLE[input.taskUpdate] : KIND_TITLE[input.kind],
        input.threadTitle,
        input.threadTitles,
        held,
      );
      const shownProject = input.threadTitles ? checkPushLabel(input.projectName, held) : undefined;
      const computer = checkedComputerName(input.computerLabel, held);
      body =
        shownProject === undefined
          ? clampBytes(`On ${computer}`, MAX_BODY_BYTES)
          : clampBytes(
              `${clampBytes(shownProject, MAX_PROJECT_BYTES)} · On ${computer}`,
              MAX_BODY_BYTES,
            );
      break;
    }
    case "automation":
      title = checkedTitled(
        AUTOMATION_KIND_TITLE[input.kind],
        input.displayName,
        input.threadTitles,
        held,
      );
      body = checkedComputerBody(input.computerLabel, held);
      break;
    case "move-waiting": {
      const destination = checkPushLabel(input.destinationName, held) ?? FALLBACK_DESTINATION_NAME;
      title = MOVE_WAITING_TITLE;
      body = clampBytes(`To ${destination}`, MAX_BODY_BYTES);
      break;
    }
    case "test":
      title = TEST_TITLE;
      body = checkedComputerBody(input.computerLabel, held);
      break;
    case "held-summary":
      title = input.includesTaskUpdate ? "More thread updates" : HELD_SUMMARY_TITLE;
      body = clampBytes(
        `${String(input.count)} more · On ${checkedComputerName(input.computerLabel, held)}`,
        MAX_BODY_BYTES,
      );
      break;
    case "device-joined": {
      // Private addresses are deliberately excluded from readable push payloads.
      const device = checkPushLabel(input.deviceName, held);
      title =
        device === undefined
          ? FALLBACK_DEVICE_TITLE
          : clampBytes(`New device: ${device}`, MAX_TITLE_BYTES);
      body =
        input.joined === "hub"
          ? "Joined the hub"
          : clampBytes(
              `Paired with ${checkedComputerName(input.computerLabel, held)}`,
              MAX_BODY_BYTES,
            );
      break;
    }
  }

  const alert: PushAlertV2 = {
    version: 2,
    kind,
    hostId: input.hostId,
    ...routing,
    title,
    body,
    collapseId: input.collapseId,
    urgency,
    sequence: input.sequence,
    occurredAt: input.occurredAt,
  };
  return brand({ type: "alert", alert });
}

export interface LiveStatusRowInput {
  readonly threadId: string;
  readonly mode: RemotePushNotificationMode;
  readonly status: LiveStatusRowState;
  readonly title?: string;
  readonly projectName?: string;
  readonly updatedAt: UtcTimestamp;
  readonly turnStartedAt?: UtcTimestamp;
  readonly turnProgress?: ThreadTurnProgress;
}

/** Project just time and numbers, even when a live turn also knows tool arguments. */
export function liveStatusProgress<T extends string>(
  row: {
    readonly turnStartedAt?: T | undefined;
    readonly turnProgress?: ThreadTurnProgress | undefined;
  },
  status: LiveStatusRowState,
  nowMs: number,
) {
  if (status === "done" || status === "failed") return {};
  const { turnStartedAt, turnProgress } = row;
  return {
    ...(turnStartedAt !== undefined && Date.parse(turnStartedAt) <= nowMs ? { turnStartedAt } : {}),
    ...(turnProgress === undefined
      ? {}
      : {
          turnProgress: {
            completed: turnProgress.completed,
            ...(turnProgress.total === undefined ? {} : { total: turnProgress.total }),
          },
        }),
  };
}

export interface LiveStatusBuildInput {
  readonly hostId: StableHostId;
  readonly computerLabel: string;
  readonly event: LiveStatusEventV1;
  readonly counts: LiveStatusCountsV1;
  readonly rows: ReadonlyArray<LiveStatusRowInput>;
  /** Whether "Show thread names" is enabled for this phone. */
  readonly threadTitles: boolean;
  readonly sequence: number;
  readonly occurredAt: UtcTimestamp;
  readonly staleAt: UtcTimestamp;
  readonly heldSecrets: HeldSecretSnapshot;
}

/**
 * Builds a checked live-status push message for iOS Live Activities and Android
 * Live Updates: at most five rows ordered needs-you, failed, working, done.
 * When `heldSecrets` is unavailable, emits the generic computer label and omits
 * every thread title and project name.
 */
export function buildLiveStatusPushMessage(input: LiveStatusBuildInput): CheckedPushMessageV2 {
  const sorted = [...input.rows]
    .sort((left, right) => {
      const priority = LIVE_STATUS_PRIORITY[left.status] - LIVE_STATUS_PRIORITY[right.status];
      if (priority !== 0) return priority;
      return String(right.updatedAt).localeCompare(String(left.updatedAt));
    })
    .slice(0, MAX_LIVE_STATUS_ROWS);

  const urgent = sorted.some(
    (row) =>
      row.status === "approval-needed" || row.status === "needs-input" || row.status === "failed",
  );
  const urgency: RemotePushUrgency = urgent ? "high" : "normal";

  if (input.heldSecrets.status === "unavailable") {
    const liveStatus: LiveStatusV1 = {
      version: 1,
      hostId: input.hostId,
      computerName: FALLBACK_COMPUTER_NAME,
      event: input.event,
      counts: input.counts,
      rows: sorted.map((row) => ({
        threadId: row.threadId,
        mode: row.mode,
        status: row.status,
        ...liveStatusProgress(row, row.status, Date.parse(input.occurredAt)),
        updatedAt: row.updatedAt,
      })),
      sequence: input.sequence,
      occurredAt: input.occurredAt,
      staleAt: input.staleAt,
      urgency,
    };
    return brand({ type: "live-status", liveStatus });
  }

  const held = input.heldSecrets.values;
  const rows: ReadonlyArray<LiveStatusRowV1> = sorted.map((row) => {
    const checkedTitle = input.threadTitles ? checkPushLabel(row.title, held) : undefined;
    const checkedProject = input.threadTitles ? checkPushLabel(row.projectName, held) : undefined;
    return {
      threadId: row.threadId,
      mode: row.mode,
      status: row.status,
      ...liveStatusProgress(row, row.status, Date.parse(input.occurredAt)),
      ...(checkedTitle === undefined ? {} : { title: clampBytes(checkedTitle, MAX_TITLE_BYTES) }),
      ...(checkedProject === undefined
        ? {}
        : { projectName: clampBytes(checkedProject, MAX_PROJECT_BYTES) }),
      updatedAt: row.updatedAt,
    };
  });

  const liveStatus: LiveStatusV1 = {
    version: 1,
    hostId: input.hostId,
    computerName: checkedComputerName(input.computerLabel, held),
    event: input.event,
    counts: input.counts,
    rows,
    sequence: input.sequence,
    occurredAt: input.occurredAt,
    staleAt: input.staleAt,
    urgency,
  };
  return brand({ type: "live-status", liveStatus });
}

/** Keep pilot taps on the paired computer or a fixed list. No thread link or reply action. */
export function genericPushAlert(
  message: CheckedPushMessageV2,
  hideThread: boolean,
): CheckedPushMessageV2 {
  if (message.type !== "alert") return message;
  const { threadId, mode, ...alert } = message.alert;
  // The native clients reserve this exact pair for an unavailable secret
  // check. Never promote that fallback to a checked, actionable update.
  const fallback =
    alert.title === REMOTE_PUSH_PLACEHOLDER_ALERT.title &&
    alert.body === REMOTE_PUSH_PLACEHOLDER_ALERT.body;
  return brand({
    type: "alert",
    alert: {
      ...alert,
      ...(fallback
        ? REMOTE_PUSH_PLACEHOLDER_ALERT
        : { title: "Octant", body: "Open Octant to see the update." }),
      ...(!hideThread && threadId !== undefined
        ? { threadId, ...(mode === undefined ? {} : { mode }) }
        : {}),
    },
  });
}

function fallbackAlertTitleForKind(kind: RemotePushAlertKind): string {
  switch (kind) {
    case "test":
      return TEST_TITLE;
    case "held-summary":
      return HELD_SUMMARY_TITLE;
    case "move-waiting":
      return MOVE_WAITING_TITLE;
    case "device-joined":
      return FALLBACK_DEVICE_TITLE;
    default:
      return KIND_TITLE[kind];
  }
}

function fallbackAlertBodyForKind(kind: RemotePushAlertKind): string {
  switch (kind) {
    case "move-waiting":
      return `To ${FALLBACK_DESTINATION_NAME}`;
    case "device-joined":
      return `Paired with ${FALLBACK_COMPUTER_NAME}`;
    default:
      return `On ${FALLBACK_COMPUTER_NAME}`;
  }
}

/**
 * Hub-side re-check before delivering a spoke's `HubPushHandoffV2`. Re-runs
 * `checkPushLabel` against the hub's own held secrets and credential patterns
 * so a spoke's message cannot leak a secret the hub holds, and fails closed to
 * the generic placeholder when the hub's check cannot run.
 */
export function recheckHubPushMessage(
  message: PushMessageV2,
  heldSecrets: HeldSecretSnapshot,
): CheckedPushMessageV2 {
  if (message.type === "alert") {
    const { alert } = message;
    if (heldSecrets.status === "unavailable") {
      return brand({
        type: "alert",
        alert: {
          ...alert,
          title: REMOTE_PUSH_PLACEHOLDER_ALERT.title,
          body: REMOTE_PUSH_PLACEHOLDER_ALERT.body,
        },
      });
    }
    const checkedTitle = checkPushLabel(alert.title, heldSecrets.values);
    const checkedBody = checkPushLabel(alert.body, heldSecrets.values);
    return brand({
      type: "alert",
      alert: {
        ...alert,
        title:
          checkedTitle === undefined
            ? fallbackAlertTitleForKind(alert.kind)
            : clampBytes(checkedTitle, MAX_TITLE_BYTES),
        body:
          checkedBody === undefined
            ? fallbackAlertBodyForKind(alert.kind)
            : clampBytes(checkedBody, MAX_BODY_BYTES),
      },
    });
  }

  const { liveStatus } = message;
  if (heldSecrets.status === "unavailable") {
    return brand({
      type: "live-status",
      liveStatus: {
        ...liveStatus,
        computerName: FALLBACK_COMPUTER_NAME,
        rows: liveStatus.rows.map((row) => ({
          threadId: row.threadId,
          mode: row.mode,
          status: row.status,
          ...liveStatusProgress(row, row.status, Date.parse(liveStatus.occurredAt)),
          updatedAt: row.updatedAt,
        })),
      },
    });
  }
  const held = heldSecrets.values;
  return brand({
    type: "live-status",
    liveStatus: {
      ...liveStatus,
      computerName: checkedComputerName(liveStatus.computerName, held),
      rows: liveStatus.rows.map((row) => {
        const title = checkPushLabel(row.title, held);
        const projectName = checkPushLabel(row.projectName, held);
        return {
          threadId: row.threadId,
          mode: row.mode,
          status: row.status,
          ...liveStatusProgress(row, row.status, Date.parse(liveStatus.occurredAt)),
          ...(title === undefined ? {} : { title: clampBytes(title, MAX_TITLE_BYTES) }),
          ...(projectName === undefined
            ? {}
            : { projectName: clampBytes(projectName, MAX_PROJECT_BYTES) }),
          updatedAt: row.updatedAt,
        };
      }),
    },
  });
}

/** Whether a phone hears about new devices: on unless it turned them off. */
export function remotePushWantsNewDevices(preferences: RemotePushPreferencesV1): boolean {
  return preferences.newDevices !== false;
}

/** Map notifiable Automation run lifecycles onto push kinds. */
export function automationNotificationKindForLifecycle(
  lifecycle: AutomationRunLifecycle,
): AutomationNotificationKind | undefined {
  switch (lifecycle) {
    case "awaiting-confirmation":
    case "waiting":
      return "waiting";
    case "completed":
      return "completion";
    case "failed":
      return "failure";
    default:
      return undefined;
  }
}

export function isAutomationNotificationKindEnabled(
  preferences: AutomationNotificationPreferences,
  kind: AutomationNotificationKind,
): boolean {
  if (!preferences.enabled) return false;
  switch (kind) {
    case "waiting":
      return preferences.waiting;
    case "approval-needed":
      return preferences.approvalNeeded;
    case "failure":
      return preferences.failure;
    case "completion":
      return preferences.completion;
  }
}

/**
 * The phone's per-kind switch is checked first. Only explicitly profiled
 * matches compete, so an unconfigured All view cannot undo quiet hours.
 * Times are zero-padded HH:mm in the paired computer's local time.
 */
export function threadPushDelivery(
  profiles: RemotePushViewProfiles,
  filters: MobileThreadViews["filters"],
  thread: {
    readonly mode: RemotePushNotificationMode;
    readonly coordinator?: boolean;
    readonly projectId?: string;
  },
  kind: RemotePushNotificationKind,
  time: string,
): "immediate" | "grouped" | "off" {
  let result: "grouped" | "off" | undefined;
  const decision = kind === "approval-needed" || kind === "waiting";
  for (const { filterId, profile } of profiles) {
    const view = filters.find((filter) => filter.id === filterId);
    if (!view) continue;
    if (
      view.mode === "coordinators"
        ? !thread.coordinator
        : view.mode !== "all" && view.mode !== thread.mode
    )
      continue;
    if (
      view.projectIds.length &&
      (thread.projectId === undefined || !view.projectIds.includes(thread.projectId))
    )
      continue;
    result ??= "off";
    const hours = profile.quietHours;
    if (hours && !(decision && hours.immediateDecisions)) {
      const quiet =
        hours.start < hours.end
          ? time >= hours.start && time < hours.end
          : time >= hours.start || time < hours.end;
      if (quiet) continue;
    }
    if (kind !== "completion" || profile.completions === "immediate") return "immediate";
    if (profile.completions === "grouped") result = "grouped";
  }
  return result ?? "immediate";
}

/** Whether a phone asked to hear about this kind. */
export function remotePushPreferenceAllows(
  preferences: RemotePushPreferencesV1,
  kind: RemotePushNotificationKind,
): boolean {
  switch (kind) {
    case "approval-needed":
      return preferences.approvalNeeded;
    case "waiting":
      return preferences.waiting;
    case "failure":
      return preferences.failure;
    case "completion":
      return preferences.completion;
  }
}

/**
 * One notification per thread, kind, and run. A run is the turn (a Chat
 * attempt, a folder turn, a Code provider turn) for lifecycle facts, and the
 * request itself for an approval or a question, since one turn can ask several.
 */
export function remotePushDedupeKey(input: {
  readonly threadId: string;
  readonly kind: RemotePushNotificationKind;
  readonly runId: string;
}): string {
  return `${input.threadId}:${input.kind}:${input.runId}`;
}

/**
 * Per-device budgets, each over any sixty seconds. What waits on the person
 * (approval-needed, waiting) has its own budget of six, so a burst of
 * completions cannot hide it; everything else shares another six. A device
 * never gets more than twelve in any sixty seconds. The bound protects the
 * person's phone from spam or phishing through a leaked platform token
 * (threat model P4). What the normal budget turns away is counted and sent
 * once as a "More threads finished" summary. (maintainer decision, 2026-12-13)
 */
export const REMOTE_PUSH_RATE_LIMITS = {
  urgent: { maximum: 6, windowMs: 60_000 },
  normal: { maximum: 6, windowMs: 60_000 },
  device: { maximum: 12, windowMs: 60_000 },
} as const;

export type RemotePushRateBucket = "urgent" | "normal";

/** Approval-needed and waiting alerts have their own budget; every other kind shares one. */
export function remotePushRateBucket(kind: RemotePushAlertKind): RemotePushRateBucket {
  return kind === "approval-needed" || kind === "waiting" ? "urgent" : "normal";
}

/** A device's send times (ms) in each budget, as last admitted. */
export interface RemotePushRateState {
  readonly urgent: ReadonlyArray<number>;
  readonly normal: ReadonlyArray<number>;
}

export type RemotePushRateAdmission =
  | {
      readonly kind: "admit";
      readonly bucket: RemotePushRateBucket;
      readonly recent: RemotePushRateState;
    }
  | {
      readonly kind: "rate-limited";
      readonly bucket: RemotePushRateBucket;
      readonly recent: RemotePushRateState;
    };

export function admitRemotePushByRate(input: {
  readonly recent: RemotePushRateState;
  readonly kind: RemotePushAlertKind;
  readonly now: number;
}): RemotePushRateAdmission {
  const bucket = remotePushRateBucket(input.kind);
  const live = (times: ReadonlyArray<number>, windowMs: number) =>
    times.filter((sentAt) => sentAt > input.now - windowMs);
  const recent: RemotePushRateState = {
    urgent: live(input.recent.urgent, REMOTE_PUSH_RATE_LIMITS.urgent.windowMs),
    normal: live(input.recent.normal, REMOTE_PUSH_RATE_LIMITS.normal.windowMs),
  };
  const inDeviceWindow =
    live(recent.urgent, REMOTE_PUSH_RATE_LIMITS.device.windowMs).length +
    live(recent.normal, REMOTE_PUSH_RATE_LIMITS.device.windowMs).length;
  if (
    recent[bucket].length >= REMOTE_PUSH_RATE_LIMITS[bucket].maximum ||
    inDeviceWindow >= REMOTE_PUSH_RATE_LIMITS.device.maximum
  ) {
    return { kind: "rate-limited", bucket, recent };
  }
  return {
    kind: "admit",
    bucket,
    recent: { ...recent, [bucket]: [...recent[bucket], input.now] },
  };
}

/** What waits on the person goes at high urgency; the rest at normal. */
export function remotePushUrgency(kind: RemotePushAlertKind): RemotePushUrgency {
  // A device the person did not add is worth seeing at once.
  return kind === "approval-needed" ||
    kind === "waiting" ||
    kind === "move-waiting" ||
    kind === "device-joined" ||
    kind === "test"
    ? "high"
    : "normal";
}

/**
 * Live Activity (iOS) and Android Live Update cadence and lifecycle bounds:
 * - Urgent updates (approval-needed, needs-input, failed): priority 10 at once,
 *   capped at 12 per rolling hour per activity.
 * - Normal updates (working, done): priority 5, at most once every 30 seconds.
 * - Stale deadline: 10 minutes after last update; refreshed at 8 minutes while
 *   anything is working or waiting, so neither goes "Out of date" on a card
 *   nobody is updating from the app.
 * - Maximum activity duration: 7 hours 45 minutes (before Apple's 8-hour cap).
 * - Idle end: with nothing working or waiting for 15 minutes the host ends the
 *   activity, so a finished run does not sit on the Lock Screen for hours.
 * - Start by push: at most one a minute and six an hour per phone.
 */
export const LIVE_STATUS_LIMITS = {
  highPriorityMaxPerHour: 12,
  highPriorityWindowMs: 3_600_000,
  normalMinIntervalMs: 30_000,
  staleAfterMs: 10 * 60_000,
  workingRefreshAfterMs: 8 * 60_000,
  maxActivityDurationMs: (7 * 60 + 45) * 60_000,
  idleEndAfterMs: 15 * 60_000,
  startMinIntervalMs: 60_000,
  startMaxPerHour: 6,
  startWindowMs: 3_600_000,
} as const;

/**
 * Whether the computer has something a person would watch: a turn running or
 * a wait on them. A failure or a finished run alone starts nothing and keeps
 * nothing open; the card shows them only until the idle end.
 */
export function liveStatusIsActive(counts: LiveStatusCountsV1): boolean {
  return counts.working > 0 || counts.needsYou > 0;
}

/**
 * The line a push-started activity announces itself with, and the same words
 * the card's own summary uses: closed words and counts, never a label.
 */
export function liveStatusSummary(counts: LiveStatusCountsV1): string {
  const parts: Array<string> = [];
  if (counts.needsYou > 0 && counts.failed > 0) {
    parts.push(`${counts.needsYou + counts.failed} need you`);
  } else if (counts.needsYou > 0) {
    parts.push(`${counts.needsYou} waiting`);
  } else if (counts.failed > 0) {
    parts.push(`${counts.failed} failed`);
  }
  if (counts.working > 0) parts.push(`${counts.working} working`);
  if (parts.length === 0) return counts.done > 0 ? `${counts.done} done` : "Idle";
  return parts.join(" · ");
}

export type LiveStatusStartAdmission =
  | { readonly kind: "start"; readonly recentStartsAtMs: ReadonlyArray<number> }
  | {
      readonly kind: "defer";
      readonly retryAfterMs: number;
      readonly recentStartsAtMs: ReadonlyArray<number>;
    };

/**
 * Decides whether the host may start a phone's activity by push now. Every
 * attempt counts, accepted or not, so a refused start is not repeated in a
 * loop against Apple's own budget.
 */
export function admitLiveStatusStart(input: {
  readonly recentStartsAtMs: ReadonlyArray<number>;
  readonly nowMs: number;
}): LiveStatusStartAdmission {
  const recent = input.recentStartsAtMs.filter(
    (startedAt) => startedAt > input.nowMs - LIVE_STATUS_LIMITS.startWindowMs,
  );
  const last = recent.at(-1);
  if (last !== undefined && input.nowMs - last < LIVE_STATUS_LIMITS.startMinIntervalMs) {
    return {
      kind: "defer",
      retryAfterMs: LIVE_STATUS_LIMITS.startMinIntervalMs - (input.nowMs - last),
      recentStartsAtMs: recent,
    };
  }
  const oldest = recent[0];
  if (oldest !== undefined && recent.length >= LIVE_STATUS_LIMITS.startMaxPerHour) {
    return {
      kind: "defer",
      retryAfterMs: Math.max(1, oldest + LIVE_STATUS_LIMITS.startWindowMs - input.nowMs),
      recentStartsAtMs: recent,
    };
  }
  return { kind: "start", recentStartsAtMs: [...recent, input.nowMs] };
}

/**
 * Deterministic fingerprint of the user-visible live-status state (ignoring
 * transport sequence and timestamps) so identical states are never resent.
 */
export function liveStatusStateFingerprint(liveStatus: LiveStatusV1): string {
  return JSON.stringify({
    computerName: liveStatus.computerName,
    counts: liveStatus.counts,
    rows: liveStatus.rows.map((row) => ({
      threadId: row.threadId,
      mode: row.mode,
      status: row.status,
      title: row.title ?? null,
      projectName: row.projectName ?? null,
      turnStartedAt: row.turnStartedAt,
      turnProgress: row.turnProgress,
    })),
  });
}

export type LiveStatusUpdateAdmission =
  | {
      readonly kind: "send";
      readonly urgency: RemotePushUrgency;
      readonly fingerprint: string;
      readonly highPriorityRecent: ReadonlyArray<number>;
    }
  | {
      readonly kind: "skip";
      readonly reason: "unchanged";
      readonly highPriorityRecent: ReadonlyArray<number>;
    }
  | {
      readonly kind: "defer";
      readonly retryAfterMs: number;
      readonly highPriorityRecent: ReadonlyArray<number>;
    }
  | {
      readonly kind: "end-expired";
      readonly highPriorityRecent: ReadonlyArray<number>;
    };

/**
 * Decides whether a checked `LiveStatusV1` update should be sent now, skipped
 * as identical, deferred for rate spacing, or turned into an `end` because the
 * activity reached its 7h 45m lifetime bound.
 */
export function admitLiveStatusUpdate(input: {
  readonly liveStatus: LiveStatusV1;
  readonly previousFingerprint: string | undefined;
  readonly lastSentAtMs: number | undefined;
  readonly activityStartedAtMs: number;
  readonly highPrioritySentAtMs: ReadonlyArray<number>;
  readonly nowMs: number;
}): LiveStatusUpdateAdmission {
  const highPriorityRecent = input.highPrioritySentAtMs.filter(
    (sentAt) => sentAt > input.nowMs - LIVE_STATUS_LIMITS.highPriorityWindowMs,
  );
  const fingerprint = liveStatusStateFingerprint(input.liveStatus);

  if (input.liveStatus.event === "end") {
    return { kind: "send", urgency: "normal", fingerprint, highPriorityRecent };
  }

  if (input.nowMs - input.activityStartedAtMs >= LIVE_STATUS_LIMITS.maxActivityDurationMs) {
    return { kind: "end-expired", highPriorityRecent };
  }

  const unchanged =
    input.previousFingerprint !== undefined && fingerprint === input.previousFingerprint;
  // A wait on the person is refreshed like running work, quietly: it is an
  // unchanged state, so it never spends the priority-10 budget.
  const isWorkingRefresh =
    unchanged &&
    liveStatusIsActive(input.liveStatus.counts) &&
    input.lastSentAtMs !== undefined &&
    input.nowMs - input.lastSentAtMs >= LIVE_STATUS_LIMITS.workingRefreshAfterMs;

  if (unchanged && !isWorkingRefresh && input.liveStatus.event !== "start") {
    return { kind: "skip", reason: "unchanged", highPriorityRecent };
  }

  if (input.liveStatus.urgency === "high" && !isWorkingRefresh) {
    if (highPriorityRecent.length < LIVE_STATUS_LIMITS.highPriorityMaxPerHour) {
      return {
        kind: "send",
        urgency: "high",
        fingerprint,
        highPriorityRecent: [...highPriorityRecent, input.nowMs],
      };
    }
    // Hourly priority-10 cap reached: downgrade to normal priority and honor 30s spacing.
    if (
      input.lastSentAtMs !== undefined &&
      input.nowMs - input.lastSentAtMs < LIVE_STATUS_LIMITS.normalMinIntervalMs
    ) {
      return {
        kind: "defer",
        retryAfterMs: LIVE_STATUS_LIMITS.normalMinIntervalMs - (input.nowMs - input.lastSentAtMs),
        highPriorityRecent,
      };
    }
    return { kind: "send", urgency: "normal", fingerprint, highPriorityRecent };
  }

  if (
    input.liveStatus.event !== "start" &&
    !isWorkingRefresh &&
    input.lastSentAtMs !== undefined &&
    input.nowMs - input.lastSentAtMs < LIVE_STATUS_LIMITS.normalMinIntervalMs
  ) {
    return {
      kind: "defer",
      retryAfterMs: LIVE_STATUS_LIMITS.normalMinIntervalMs - (input.nowMs - input.lastSentAtMs),
      highPriorityRecent,
    };
  }

  return { kind: "send", urgency: "normal", fingerprint, highPriorityRecent };
}

/**
 * Unfinished live-status or widget rows display "Out of date" once the
 * snapshot passes its 10-minute stale deadline without a refresh.
 */
export function isLiveStatusRowOutOfDate(
  status: LiveStatusRowState,
  staleAt: string,
  nowMs: number,
): boolean {
  if (status === "done" || status === "failed") return false;
  const staleAtMs = Date.parse(staleAt);
  if (!Number.isFinite(staleAtMs)) return true;
  return nowMs >= staleAtMs;
}
