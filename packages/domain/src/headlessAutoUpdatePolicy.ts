import type { AppReleaseRing, AppVersion } from "@octant/contracts/app-updates";
import type {
  HostUpdateInstallOwner,
  HostUpdateMaintenanceWindow,
  HostUpdatePolicy,
  HostUpdatePolicyMode,
} from "@octant/contracts/host-update";
import { compareAppVersions } from "./appUpdatePolicy";

export type HeadlessChannelName = "stable" | "preview" | "nightly";

const DAY_INDEX: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const HOUR_MS = 60 * 60 * 1_000;
const RETRY_BACKOFF_MS: ReadonlyArray<number> = [
  5 * 60 * 1_000,
  15 * 60 * 1_000,
  45 * 60 * 1_000,
  2 * HOUR_MS,
  6 * HOUR_MS,
];

/**
 * Default policy for a headless host: `manual` so zero background network
 * traffic runs until the person explicitly opts into automatic checks or
 * updates.
 */
export function defaultHostUpdatePolicy(
  updatedAt: HostUpdatePolicy["updatedAt"],
  ring: AppReleaseRing = "stable",
): HostUpdatePolicy {
  return {
    schemaVersion: 1,
    mode: "manual",
    ring,
    cadenceHours: 24,
    updatedAt,
  };
}

export function ringForChannelName(channel: HeadlessChannelName): AppReleaseRing {
  switch (channel) {
    case "stable":
      return "stable";
    case "preview":
      return "candidate";
    case "nightly":
      return "preview";
  }
}

export function channelNameForRing(ring: AppReleaseRing): HeadlessChannelName {
  switch (ring) {
    case "stable":
      return "stable";
    case "candidate":
      return "preview";
    case "preview":
      return "nightly";
  }
}

/** Deterministic non-cryptographic jitter so fleets do not stampede a feed. */
export function deterministicJitterMs(
  hostId: string,
  cycleBucket: number,
  maxJitterMs: number,
): number {
  if (maxJitterMs <= 0) return 0;
  const input = `${hostId}:${cycleBucket}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % maxJitterMs;
}

export function nextRetryDelayMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 0;
  const index = Math.min(consecutiveFailures - 1, RETRY_BACKOFF_MS.length - 1);
  return RETRY_BACKOFF_MS[index] ?? 6 * HOUR_MS;
}

/**
 * Returns true when `nowMs` falls inside `window` in its IANA time zone.
 * Handles DST transitions and windows that cross midnight; invalid time zones
 * fail closed (`false`).
 */
export function isInsideMaintenanceWindow(
  nowMs: number,
  window: HostUpdateMaintenanceWindow,
): boolean {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: window.timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return false;
  }
  const parts = formatter.formatToParts(new Date(nowMs));
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  const hourStr = parts.find((p) => p.type === "hour")?.value;
  const minuteStr = parts.find((p) => p.type === "minute")?.value;
  if (weekday === undefined || hourStr === undefined || minuteStr === undefined) return false;
  const day = DAY_INDEX[weekday];
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  if (day === undefined || !Number.isFinite(hour) || !Number.isFinite(minute)) return false;

  const allowedDays =
    window.daysOfWeek !== undefined && window.daysOfWeek.length > 0
      ? new Set(window.daysOfWeek)
      : undefined;
  const nowMinutes = (hour % 24) * 60 + minute;
  const startMinutes = window.startHour * 60 + window.startMinute;
  const endMinutes = startMinutes + window.durationMinutes;

  if (endMinutes <= 1_440) {
    if (allowedDays !== undefined && !allowedDays.has(day)) return false;
    return nowMinutes >= startMinutes && nowMinutes < endMinutes;
  }
  // Overnight window: either same-day tail or next-day overflow.
  if (nowMinutes >= startMinutes && (allowedDays === undefined || allowedDays.has(day))) {
    return true;
  }
  const yesterday = (day + 6) % 7;
  const overflow = endMinutes - 1_440;
  return nowMinutes < overflow && (allowedDays === undefined || allowedDays.has(yesterday));
}

export function shouldQuarantineVersion(input: {
  readonly outcome: "updated" | "failed" | "rolled-back" | "recovery-required";
  readonly consecutiveFailures: number;
}): boolean {
  if (input.outcome === "rolled-back" || input.outcome === "recovery-required") return true;
  return input.outcome === "failed" && input.consecutiveFailures >= 3;
}

export interface AutoUpdateEvaluationInput {
  readonly hostId: string;
  readonly policy: HostUpdatePolicy;
  readonly installOwner: HostUpdateInstallOwner;
  readonly nowMs: number;
  readonly installedVersion: string;
  readonly installedStoreVersion: number;
  readonly available?: {
    readonly version: string;
    readonly ring: AppReleaseRing;
    readonly storeVersion: number;
    readonly downloaded: boolean;
  };
  readonly lastCheckAtMs?: number;
  readonly lastFailureAtMs?: number;
  readonly consecutiveFailures: number;
  readonly quarantinedVersions: ReadonlyArray<string>;
  readonly workInFlightCount: number;
  readonly pendingApprovalCount: number;
  readonly updateInFlight: boolean;
  readonly maxJitterMs?: number;
}

export type AutoUpdateDecision =
  | {
      readonly kind: "idle";
      readonly reason:
        | "manual"
        | "pinned"
        | "external-owner"
        | "update-in-flight"
        | "backoff"
        | "not-due"
        | "up-to-date";
      readonly nextCheckAtMs?: number;
    }
  | { readonly kind: "check"; readonly ring: AppReleaseRing }
  | { readonly kind: "download"; readonly version: string; readonly ring: AppReleaseRing }
  | {
      readonly kind: "defer";
      readonly reason:
        | "busy"
        | "pending-approval"
        | "outside-window"
        | "quarantined"
        | "pinned"
        | "store-downgrade"
        | "wrong-ring"
        | "notify-only"
        | "download-only"
        | "missing-window";
      readonly version: string;
    }
  | { readonly kind: "install"; readonly version: string; readonly ring: AppReleaseRing };

export function evaluateAutoUpdateCycle(input: AutoUpdateEvaluationInput): AutoUpdateDecision {
  if (input.policy.mode === "manual") {
    return { kind: "idle", reason: "manual" };
  }
  if (input.policy.mode === "pinned" || input.policy.pinnedVersion !== undefined) {
    return { kind: "idle", reason: "pinned" };
  }
  if (input.installOwner !== "self-managed") {
    return { kind: "idle", reason: "external-owner" };
  }
  if (input.updateInFlight) {
    return { kind: "idle", reason: "update-in-flight" };
  }
  if (input.consecutiveFailures > 0 && input.lastFailureAtMs !== undefined) {
    const retryAt = input.lastFailureAtMs + nextRetryDelayMs(input.consecutiveFailures);
    if (input.nowMs < retryAt) {
      return { kind: "idle", reason: "backoff", nextCheckAtMs: retryAt };
    }
  }

  const cadenceMs = Math.max(1, input.policy.cadenceHours) * HOUR_MS;
  const jitter = deterministicJitterMs(
    input.hostId,
    Math.floor(input.nowMs / cadenceMs),
    input.maxJitterMs ?? Math.min(30 * 60 * 1_000, Math.floor(cadenceMs / 4)),
  );
  // If the system clock moved backward past lastCheckAtMs, treat a check as due.
  const checkDue =
    input.lastCheckAtMs === undefined ||
    input.nowMs < input.lastCheckAtMs ||
    input.nowMs >= input.lastCheckAtMs + cadenceMs + jitter;

  if (checkDue) {
    return { kind: "check", ring: input.policy.ring };
  }

  const nextCheckAtMs =
    input.lastCheckAtMs === undefined
      ? input.nowMs + cadenceMs
      : input.lastCheckAtMs + cadenceMs + jitter;
  const candidate = input.available;
  if (candidate === undefined || candidate.version === input.installedVersion) {
    return { kind: "idle", reason: "up-to-date", nextCheckAtMs };
  }
  if (candidate.ring !== input.policy.ring) {
    return { kind: "defer", reason: "wrong-ring", version: candidate.version };
  }
  if (candidate.storeVersion < input.installedStoreVersion) {
    return { kind: "defer", reason: "store-downgrade", version: candidate.version };
  }
  // An unattended selection is never an explicit request to downgrade.
  // Preview and Nightly labels can also describe the same build.
  if (compareVersionStrings(candidate.version, input.installedVersion) <= 0) {
    return { kind: "idle", reason: "up-to-date", nextCheckAtMs };
  }
  if (input.quarantinedVersions.includes(candidate.version)) {
    return { kind: "defer", reason: "quarantined", version: candidate.version };
  }

  const mode: HostUpdatePolicyMode = input.policy.mode;
  if (mode === "notify") {
    return { kind: "defer", reason: "notify-only", version: candidate.version };
  }
  if (!candidate.downloaded) {
    return { kind: "download", version: candidate.version, ring: candidate.ring };
  }
  if (mode === "download") {
    return { kind: "defer", reason: "download-only", version: candidate.version };
  }
  if (mode === "scheduled") {
    if (input.policy.maintenanceWindow === undefined) {
      return { kind: "defer", reason: "missing-window", version: candidate.version };
    }
    if (!isInsideMaintenanceWindow(input.nowMs, input.policy.maintenanceWindow)) {
      return { kind: "defer", reason: "outside-window", version: candidate.version };
    }
  }
  if (input.pendingApprovalCount > 0) {
    return { kind: "defer", reason: "pending-approval", version: candidate.version };
  }
  if (input.workInFlightCount > 0) {
    return { kind: "defer", reason: "busy", version: candidate.version };
  }
  return { kind: "install", version: candidate.version, ring: candidate.ring };
}

export type ChannelTransitionDecision =
  | { readonly kind: "up-to-date" }
  | {
      readonly kind: "install";
      readonly targetVersion: string;
      readonly storeMigration: boolean;
      readonly crossChannel: boolean;
    }
  | {
      readonly kind: "hold-until-newer";
      readonly reason: "older-store-version" | "older-version";
      readonly message: string;
    };

export function evaluateChannelTransition(input: {
  readonly currentRing: AppReleaseRing;
  readonly currentVersion: string;
  readonly currentStoreVersion: number;
  readonly targetRing: AppReleaseRing;
  readonly targetVersion: string;
  readonly targetStoreVersion: number;
  readonly allowSameStoreExact?: boolean;
}): ChannelTransitionDecision {
  const crossChannel = input.currentRing !== input.targetRing;
  if (input.targetStoreVersion < input.currentStoreVersion) {
    return {
      kind: "hold-until-newer",
      reason: "older-store-version",
      message: `${channelNameForRing(input.targetRing)} (${input.targetVersion}) uses store schema ${input.targetStoreVersion}, older than this host's schema ${input.currentStoreVersion}. Wait for a release with schema ${input.currentStoreVersion}+ (or restore an earlier backup offline) so no data is lost.`,
    };
  }
  if (input.targetVersion === input.currentVersion && !crossChannel) {
    return { kind: "up-to-date" };
  }
  const cmp = compareVersionStrings(input.targetVersion, input.currentVersion);
  if (cmp === 0) {
    return { kind: "up-to-date" };
  }
  if (cmp < 0 && input.targetStoreVersion !== input.currentStoreVersion) {
    return {
      kind: "hold-until-newer",
      reason: "older-version",
      message: "Installing an older release requires the same store schema as the current release.",
    };
  }
  if (cmp < 0 && input.allowSameStoreExact !== true) {
    return {
      kind: "hold-until-newer",
      reason: "older-version",
      message: `${channelNameForRing(input.targetRing)} (${input.targetVersion}) is older than the installed ${input.currentVersion}. Octant does not silently downgrade; keep the desired channel saved until a newer compatible release publishes, or run an explicit rollback.`,
    };
  }
  return {
    kind: "install",
    targetVersion: input.targetVersion,
    storeMigration: input.targetStoreVersion > input.currentStoreVersion,
    crossChannel,
  };
}

function compareVersionStrings(left: string, right: string): number {
  const pattern =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:preview|candidate)\.\d{8}\.(0|[1-9]\d*))?$/;
  if (pattern.test(left) && pattern.test(right)) {
    return compareAppVersions(left as AppVersion, right as AppVersion);
  }
  return left.localeCompare(right, undefined, { numeric: true });
}
