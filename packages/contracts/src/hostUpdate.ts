import { Schema } from "effect";
import { AggregateId, EventActor, UtcTimestamp } from "./events";
import { decodeHostAnswer } from "./hostAnswer";

const BoundedLabel = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64));
const BoundedCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }));
const BoundedUpdateMessage = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512));
const HOST_UPDATE_DRAIN_MAX_MINUTES = 60;

// ── Host-owned update (/api/host-control/update) ────────────────────────────

export const HostUpdateHostKind = Schema.Literals(["headless", "desktop"]);
export type HostUpdateHostKind = typeof HostUpdateHostKind.Type;

export const HostUpdateRing = Schema.Literals(["stable", "candidate", "preview"]);
export type HostUpdateRing = typeof HostUpdateRing.Type;

/**
 * Drain choice sent by the requesting person-paired device or local window.
 * Matches the drain options of over-SSH updates so one confirmation governs
 * the whole fleet.
 */
export const HostUpdateDrain = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("wait"),
    minutes: Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: HOST_UPDATE_DRAIN_MAX_MINUTES }),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("stop-now") }),
]);
export type HostUpdateDrain = typeof HostUpdateDrain.Type;

/**
 * Intent-only request to `/api/host-control/update`. Accepts request id,
 * expected current version, drain choice, optional ring/version selector,
 * and typed management actions — NEVER a URL, file path, or command arguments.
 * Excess properties fail decoding closed.
 */
export const HostUpdateRequest = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("prepare"),
    requestId: AggregateId,
    expectedCurrentVersion: BoundedLabel,
    ring: Schema.optional(HostUpdateRing),
    targetVersion: Schema.optional(BoundedLabel),
  }),
  Schema.Struct({
    action: Schema.Literal("start"),
    requestId: AggregateId,
    expectedCurrentVersion: BoundedLabel,
    drain: HostUpdateDrain,
    ring: Schema.optional(HostUpdateRing),
    targetVersion: Schema.optional(BoundedLabel),
    /** When true, a drain timeout lifts the drain and defers instead of swapping. */
    deferOnTimeout: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    action: Schema.Literal("status"),
    requestId: Schema.optional(AggregateId),
  }),
  Schema.Struct({
    action: Schema.Literal("capabilities"),
  }),
  Schema.Struct({
    action: Schema.Literal("inspect"),
  }),
  Schema.Struct({
    action: Schema.Literal("set-policy"),
    policy: Schema.suspend(() => HostUpdatePolicyPatch),
  }),
  Schema.Struct({
    action: Schema.Literal("clear-quarantine"),
    version: Schema.optional(BoundedLabel),
  }),
  Schema.Struct({
    action: Schema.Literal("rollback"),
    requestId: AggregateId,
    expectedCurrentVersion: BoundedLabel,
    targetVersion: BoundedLabel,
    drain: HostUpdateDrain,
  }),
]);
export type HostUpdateRequest = typeof HostUpdateRequest.Type;

export const HOST_UPDATE_STEPS = [
  "prepare",
  "download",
  "verify",
  "drain",
  "swap",
  "health-check",
  "roll-back",
  "install",
] as const;
export const HostUpdateStep = Schema.Literals(HOST_UPDATE_STEPS);
export type HostUpdateStep = typeof HostUpdateStep.Type;

/**
 * Closed failure vocabulary for host updates and journal events. Never carries
 * raw command output, file paths, or URLs.
 */
export const HOST_UPDATE_FAILURE_REASONS = [
  "ring-no-headless-build",
  "no-newer-release",
  "version-mismatch",
  "already-updating",
  "unreachable",
  "untrusted-signature",
  "digest-mismatch",
  "build-unverified",
  "downgrade-refused",
  "backup-required",
  "drain-failed",
  "runner-launch-failed",
  "owner-stop-refused",
  "health-check-failed",
  "restore-failed",
  "recovery-required",
  "unsupported-install",
  "not-writable",
  "install-failed",
  "pinned",
  "deferred-busy",
  "outside-window",
  "quarantined",
  "externally-managed",
  "version-not-found",
  "channel-downgrade-blocked",
] as const;
export const HostUpdateFailureReason = Schema.Literals(HOST_UPDATE_FAILURE_REASONS);
export type HostUpdateFailureReason = typeof HostUpdateFailureReason.Type;

export const HostUpdateState = Schema.Literals([
  "idle",
  "preparing",
  "update-available",
  "up-to-date",
  "running",
  "waiting-for-work",
  "deferred",
  "installing",
  "updated",
  "rolled-back",
  "recovery-required",
  "refused",
  "failed",
]);
export type HostUpdateState = typeof HostUpdateState.Type;

/**
 * Current or terminal state of one host-owned update. Carries no URLs, file
 * paths, or raw command output.
 */
export const HostUpdateStatus = Schema.Struct({
  requestId: Schema.optional(AggregateId),
  hostKind: HostUpdateHostKind,
  state: HostUpdateState,
  fromVersion: BoundedLabel,
  toVersion: Schema.optional(BoundedLabel),
  ring: Schema.optional(HostUpdateRing),
  storeMigration: Schema.optional(Schema.Boolean),
  drain: Schema.optional(HostUpdateDrain),
  step: Schema.optional(HostUpdateStep),
  failureReason: Schema.optional(HostUpdateFailureReason),
  storeRestored: Schema.optional(Schema.Boolean),
  activeAgentCount: Schema.optional(BoundedCount),
  activityUnconfirmed: Schema.optional(Schema.Boolean),
  message: Schema.optional(BoundedUpdateMessage),
});
export type HostUpdateStatus = typeof HostUpdateStatus.Type;

export const HOST_UPDATE_AGGREGATE_TYPE = "host-update";
export const HOST_UPDATE_REQUESTED_EVENT_NAME = "host-update.requested@1";
export const HOST_UPDATE_STEP_EVENT_NAME = "host-update.step@1";

export const HostUpdateRequested = Schema.Struct({
  requestId: AggregateId,
  actor: EventActor,
  hostKind: HostUpdateHostKind,
  fromVersion: BoundedLabel,
  toVersion: BoundedLabel,
  ring: HostUpdateRing,
  drain: HostUpdateDrain,
  requestedAt: UtcTimestamp,
});
export type HostUpdateRequested = typeof HostUpdateRequested.Type;

export const HostUpdateStepOutcome = Schema.Literals([
  "succeeded",
  "failed",
  "rolled-back",
  "recovery-required",
  "waiting-for-work",
]);
export type HostUpdateStepOutcome = typeof HostUpdateStepOutcome.Type;

export const HostUpdateStepRecorded = Schema.Struct({
  requestId: AggregateId,
  actor: EventActor,
  hostKind: HostUpdateHostKind,
  fromVersion: BoundedLabel,
  toVersion: BoundedLabel,
  ring: HostUpdateRing,
  drain: HostUpdateDrain,
  step: HostUpdateStep,
  outcome: HostUpdateStepOutcome,
  failureReason: Schema.optional(HostUpdateFailureReason),
  storeRestored: Schema.optional(Schema.Boolean),
  recordedAt: UtcTimestamp,
});
export type HostUpdateStepRecorded = typeof HostUpdateStepRecorded.Type;

/**
 * Loopback-only server-to-desktop-main handoff payloads for `/api/desktop/host-update`.
 * Never forwarded on the private remote listener.
 */
export const DesktopHostUpdatePending = Schema.Struct({
  pending: Schema.NullOr(
    Schema.Struct({
      requestId: AggregateId,
      action: Schema.Literals(["prepare", "start"]),
      expectedCurrentVersion: BoundedLabel,
      drain: Schema.optional(HostUpdateDrain),
    }),
  ),
});
export type DesktopHostUpdatePending = typeof DesktopHostUpdatePending.Type;

export const DesktopHostUpdateReport = Schema.Struct({
  requestId: AggregateId,
  state: Schema.Literals([
    "update-available",
    "up-to-date",
    "running",
    "waiting-for-work",
    "installing",
    "updated",
    "refused",
    "failed",
  ]),
  fromVersion: BoundedLabel,
  toVersion: Schema.optional(BoundedLabel),
  ring: Schema.optional(HostUpdateRing),
  step: Schema.optional(HostUpdateStep),
  failureReason: Schema.optional(HostUpdateFailureReason),
  activeAgentCount: Schema.optional(BoundedCount),
  activityUnconfirmed: Schema.optional(Schema.Boolean),
  message: Schema.optional(BoundedUpdateMessage),
});
export type DesktopHostUpdateReport = typeof DesktopHostUpdateReport.Type;

// ── Host update policy, capabilities and management snapshot ────────────────

export const HOST_UPDATE_POLICY_MODES = [
  "manual",
  "notify",
  "download",
  "install-when-idle",
  "scheduled",
  "pinned",
] as const;
export const HostUpdatePolicyMode = Schema.Literals(HOST_UPDATE_POLICY_MODES);
export type HostUpdatePolicyMode = typeof HostUpdatePolicyMode.Type;

export const HostUpdateMaintenanceWindow = Schema.Struct({
  /** 0 = Sunday .. 6 = Saturday; omitted or empty means every day. */
  daysOfWeek: Schema.optional(
    Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
  ),
  startHour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
  startMinute: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 59 })),
  durationMinutes: Schema.Int.check(Schema.isBetween({ minimum: 15, maximum: 720 })),
  timeZone: BoundedLabel,
});
export type HostUpdateMaintenanceWindow = typeof HostUpdateMaintenanceWindow.Type;

export const HostUpdatePolicy = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  mode: HostUpdatePolicyMode,
  ring: HostUpdateRing,
  pinnedVersion: Schema.optional(BoundedLabel),
  cadenceHours: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 168 })),
  maintenanceWindow: Schema.optional(HostUpdateMaintenanceWindow),
  updatedAt: UtcTimestamp,
});
export type HostUpdatePolicy = typeof HostUpdatePolicy.Type;

export const HostUpdatePolicyPatch = Schema.Struct({
  mode: Schema.optional(HostUpdatePolicyMode),
  ring: Schema.optional(HostUpdateRing),
  pinnedVersion: Schema.optional(Schema.NullOr(BoundedLabel)),
  cadenceHours: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 168 }))),
  maintenanceWindow: Schema.optional(Schema.NullOr(HostUpdateMaintenanceWindow)),
});
export type HostUpdatePolicyPatch = typeof HostUpdatePolicyPatch.Type;

export const HostUpdateInstallOwner = Schema.Literals([
  "self-managed",
  "self-built",
  "desktop",
  "package-manager",
  "container",
  "temporary-ssh",
  "unknown-legacy",
  "none",
]);
export type HostUpdateInstallOwner = typeof HostUpdateInstallOwner.Type;

export const HostUpdateCapabilities = Schema.Struct({
  managementApiVersion: BoundedCount,
  minManagementApiVersion: BoundedCount,
  wireVersion: BoundedLabel,
  minWireVersion: BoundedLabel,
  maxWireVersion: BoundedLabel,
  hostKind: HostUpdateHostKind,
  owner: HostUpdateInstallOwner,
  origin: BoundedLabel,
  canCheck: Schema.Boolean,
  canSelfUpdate: Schema.Boolean,
  canChangePolicy: Schema.Boolean,
  canRollback: Schema.Boolean,
  canRestart: Schema.Boolean,
  canSchedule: Schema.Boolean,
  supportedChannels: Schema.Array(HostUpdateRing),
  skipReason: Schema.optional(BoundedUpdateMessage),
});
export type HostUpdateCapabilities = typeof HostUpdateCapabilities.Type;

export const HostUpdateHistoryEntry = Schema.Struct({
  requestId: AggregateId,
  actorKind: BoundedLabel,
  fromVersion: BoundedLabel,
  toVersion: BoundedLabel,
  ring: HostUpdateRing,
  outcome: HostUpdateStepOutcome,
  step: HostUpdateStep,
  failureReason: Schema.optional(HostUpdateFailureReason),
  storeRestored: Schema.optional(Schema.Boolean),
  recordedAt: UtcTimestamp,
});
export type HostUpdateHistoryEntry = typeof HostUpdateHistoryEntry.Type;

export const HostUpdateRollbackCandidate = Schema.Struct({
  version: BoundedLabel,
  storeVersion: BoundedCount,
  compatible: Schema.Boolean,
  reason: Schema.optional(BoundedUpdateMessage),
});
export type HostUpdateRollbackCandidate = typeof HostUpdateRollbackCandidate.Type;

export const HostUpdateManagementSnapshot = Schema.Struct({
  capabilities: HostUpdateCapabilities,
  status: HostUpdateStatus,
  policy: HostUpdatePolicy,
  history: Schema.Array(HostUpdateHistoryEntry),
  runningVersion: BoundedLabel,
  selectedVersion: Schema.optional(BoundedLabel),
  serviceState: Schema.optional(BoundedLabel),
  bootReady: Schema.optional(Schema.Boolean),
  lastCheckAt: Schema.optional(UtcTimestamp),
  nextCheckAt: Schema.optional(UtcTimestamp),
  availableVersion: Schema.optional(BoundedLabel),
  quarantinedVersions: Schema.Array(BoundedLabel),
  rollbackCandidate: Schema.optional(HostUpdateRollbackCandidate),
  workInFlightCount: BoundedCount,
  pendingApprovalCount: BoundedCount,
});
export type HostUpdateManagementSnapshot = typeof HostUpdateManagementSnapshot.Type;

// ── Decoders ────────────────────────────────────────────────────────────────

export const decodeHostUpdateRequest = Schema.decodeUnknownSync(HostUpdateRequest, {
  onExcessProperty: "error",
});
export const decodeHostUpdateStatus = Schema.decodeUnknownSync(HostUpdateStatus, {
  onExcessProperty: "error",
});
export const decodeHostUpdateStatusAnswer = decodeHostAnswer(HostUpdateStatus);
export const decodeHostUpdateRequested = Schema.decodeUnknownSync(HostUpdateRequested, {
  onExcessProperty: "error",
});
export const decodeHostUpdateStepRecorded = Schema.decodeUnknownSync(HostUpdateStepRecorded, {
  onExcessProperty: "error",
});
export const decodeDesktopHostUpdatePending = Schema.decodeUnknownSync(DesktopHostUpdatePending, {
  onExcessProperty: "error",
});
export const decodeDesktopHostUpdateReport = Schema.decodeUnknownSync(DesktopHostUpdateReport, {
  onExcessProperty: "error",
});
export const decodeHostUpdatePolicy = Schema.decodeUnknownSync(HostUpdatePolicy, {
  onExcessProperty: "error",
});
export const decodeHostUpdatePolicyPatch = Schema.decodeUnknownSync(HostUpdatePolicyPatch, {
  onExcessProperty: "error",
});
export const decodeHostUpdateCapabilities = Schema.decodeUnknownSync(HostUpdateCapabilities, {
  onExcessProperty: "error",
});
export const decodeHostUpdateCapabilitiesAnswer = decodeHostAnswer(HostUpdateCapabilities);
export const decodeHostUpdateManagementSnapshot = Schema.decodeUnknownSync(
  HostUpdateManagementSnapshot,
  { onExcessProperty: "error" },
);
export const decodeHostUpdateManagementSnapshotAnswer = decodeHostAnswer(
  HostUpdateManagementSnapshot,
);
