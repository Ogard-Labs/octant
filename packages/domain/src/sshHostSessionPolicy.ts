/**
 * Pure lifecycle and ownership decisions for SSH-only devbox sessions.
 *
 * Core invariants (maintainer decision, 2026-12-18):
 * - Prefer reusing a verified, compatible running Octant host without adopting
 *   or taking control of another user's service.
 * - Never stop a pre-existing Octant host when an SSH session disconnects.
 * - For an ephemeral runtime started by Octant over SSH, never kill it while
 *   other clients remain attached or while agent turns are still active; stop
 *   only after the last client disconnects, active turns drain to zero, and
 *   the idle timeout expires.
 */

export type SshHostExistingState =
  | { readonly kind: "none" }
  | {
      readonly kind: "running-compatible";
      readonly hostId: string;
      readonly version: string;
      readonly owner: string;
      readonly listenPort: number;
      readonly fingerprint?: string | undefined;
    }
  | {
      readonly kind: "installed-stopped";
      readonly version: string;
      readonly owner: string;
      readonly storeVersion: number;
    }
  | { readonly kind: "incompatible"; readonly version: string; readonly reason: string }
  | { readonly kind: "other-user-owned"; readonly reason: string };

export type SshHostSessionMode = "temporary" | "reuse";
export type SshHostSessionOwnership = "temporary-ssh" | "pre-existing";
export type SshHostRecommendedAction =
  | "reuse-running"
  | "start-temporary"
  | "adopt-persistent"
  | "refused";

export const DEFAULT_SSH_SESSION_IDLE_TIMEOUT_MINUTES = 5;
export const MIN_SSH_SESSION_IDLE_TIMEOUT_MINUTES = 1;
export const MAX_SSH_SESSION_IDLE_TIMEOUT_MINUTES = 60;

export function recommendSshHostAction(input: {
  readonly existing: SshHostExistingState;
  readonly hasVerifiedBuild: boolean;
}): SshHostRecommendedAction {
  switch (input.existing.kind) {
    case "running-compatible":
      return "reuse-running";
    case "other-user-owned":
    case "incompatible":
      return "refused";
    case "installed-stopped":
      return input.existing.owner === "self-managed" || input.existing.owner === "package-manager"
        ? "adopt-persistent"
        : input.hasVerifiedBuild
          ? "start-temporary"
          : "refused";
    case "none":
      return input.hasVerifiedBuild ? "start-temporary" : "refused";
  }
}

export type SshHostOpenDecision =
  | { readonly allowed: true; readonly ownership: SshHostSessionOwnership }
  | {
      readonly allowed: false;
      readonly reason:
        | "identity-mismatch"
        | "incompatible-existing"
        | "other-user-owned"
        | "existing-running"
        | "no-running-host"
        | "no-build";
      readonly message: string;
    };

export function decideSshHostSessionOpen(input: {
  readonly existing: SshHostExistingState;
  readonly requestedMode: SshHostSessionMode;
  readonly hasVerifiedBuild: boolean;
  readonly expectedHostId?: string;
  readonly expectedFingerprint?: string;
}): SshHostOpenDecision {
  const { existing, requestedMode } = input;
  if (existing.kind === "other-user-owned") {
    return { allowed: false, reason: "other-user-owned", message: existing.reason };
  }
  if (existing.kind === "incompatible") {
    return { allowed: false, reason: "incompatible-existing", message: existing.reason };
  }
  if (requestedMode === "reuse") {
    if (existing.kind !== "running-compatible") {
      return {
        allowed: false,
        reason: "no-running-host",
        message: "No compatible running Octant host was found on this SSH destination to reuse.",
      };
    }
    if (input.expectedHostId !== undefined && existing.hostId !== input.expectedHostId) {
      return {
        allowed: false,
        reason: "identity-mismatch",
        message: `Remote host identity '${existing.hostId}' does not match expected '${input.expectedHostId}'.`,
      };
    }
    if (
      input.expectedFingerprint !== undefined &&
      existing.fingerprint !== undefined &&
      existing.fingerprint !== input.expectedFingerprint
    ) {
      return {
        allowed: false,
        reason: "identity-mismatch",
        message: "Remote host key fingerprint changed; refusing to reconnect without re-review.",
      };
    }
    return { allowed: true, ownership: "pre-existing" };
  }
  // requestedMode === "temporary"
  if (existing.kind === "running-compatible") {
    return {
      allowed: false,
      reason: "existing-running",
      message:
        "A compatible Octant host is already running on this server. Reuse it over SSH or adopt it explicitly instead of starting a second runtime.",
    };
  }
  if (!input.hasVerifiedBuild) {
    return {
      allowed: false,
      reason: "no-build",
      message: "No verified signed headless build for this server target is ready yet.",
    };
  }
  return { allowed: true, ownership: "temporary-ssh" };
}

export type SshHostDisconnectDecision =
  | { readonly action: "keep-connected"; readonly remainingClients: number }
  | { readonly action: "close-tunnel-only" }
  | { readonly action: "wait-for-active-turns"; readonly activeTurns: number | undefined }
  | { readonly action: "schedule-idle-stop"; readonly stopAtMs: number }
  | { readonly action: "stop-temporary-now" };

export function decideSshHostDisconnect(input: {
  readonly ownership: SshHostSessionOwnership;
  readonly remainingClients: number;
  /** Only a fresh, confirmed zero can start or complete the idle interval. */
  readonly activeTurns: number | undefined;
  readonly nowMs: number;
  readonly idleTimeoutMs: number;
  readonly idleDeadlineMs?: number;
}): SshHostDisconnectDecision {
  if (input.remainingClients > 0) {
    return { action: "keep-connected", remainingClients: input.remainingClients };
  }
  if (input.ownership === "pre-existing") {
    return { action: "close-tunnel-only" };
  }
  if (input.activeTurns !== 0) {
    return { action: "wait-for-active-turns", activeTurns: input.activeTurns };
  }
  const deadline = input.idleDeadlineMs ?? input.nowMs + Math.max(0, input.idleTimeoutMs);
  if (input.nowMs >= deadline) {
    return { action: "stop-temporary-now" };
  }
  return { action: "schedule-idle-stop", stopAtMs: deadline };
}
