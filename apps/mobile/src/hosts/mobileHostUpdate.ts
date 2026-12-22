import { decodeAppVersion } from "@octant/contracts/app-updates";
import { REMOTE_ACCESS_PROTOCOL_VERSION } from "@octant/contracts";
import type { HostUpdateManagementSnapshot, HostUpdateStatus } from "@octant/contracts/host-update";
import {
  CURRENT_MANAGEMENT_API_VERSION,
  classifyHostCompatibility,
  compareAppVersions,
  fleetUpdateSkipMessage,
} from "@octant/domain";
import type { ActiveHostUpdateRecord } from "./hostUpdateRequestStore";

export function managementBlock(snapshot: HostUpdateManagementSnapshot): string | undefined {
  const caps = snapshot.capabilities;
  if (caps.minManagementApiVersion > CURRENT_MANAGEMENT_API_VERSION) {
    return "Update this phone’s Octant app to manage this computer.";
  }
  if (caps.managementApiVersion < CURRENT_MANAGEMENT_API_VERSION) {
    return "Run octant update directly on this computer once.";
  }
  const compatibility = classifyHostCompatibility({
    identityVerified: true,
    revoked: false,
    authorizedForUpdate: true,
    clientWireVersion: REMOTE_ACCESS_PROTOCOL_VERSION,
    hostCapabilities: caps,
    hasVerifiedSshRoute: false,
  });
  if (
    compatibility.kind !== "compatible" &&
    compatibility.kind !== "work-incompatible-management-supported"
  ) {
    return compatibility.message;
  }
  return undefined;
}

export function inProgress(status: HostUpdateStatus) {
  return (
    status.state === "preparing" ||
    status.state === "running" ||
    status.state === "waiting-for-work" ||
    status.state === "installing"
  );
}

export function updateBlock(snapshot: HostUpdateManagementSnapshot, target: string | undefined) {
  const { policy, capabilities } = snapshot;
  if (capabilities.hostKind === "desktop")
    return "Update on the desktop. The phone cannot confirm which version the desktop would install.";
  if (!capabilities.canSelfUpdate || !capabilities.canCheck) {
    return capabilities.skipReason ?? "This installation does not support updates from the phone.";
  }
  if (policy.mode === "pinned" || policy.pinnedVersion !== undefined)
    return fleetUpdateSkipMessage("pinned");
  if (target !== undefined) {
    try {
      if (
        compareAppVersions(decodeAppVersion(target), decodeAppVersion(snapshot.runningVersion)) <= 0
      ) {
        return "Only a newer release can be installed from the phone.";
      }
    } catch {
      return "Cannot verify these versions. Check the release on the computer.";
    }
  }
  if (target !== undefined && snapshot.quarantinedVersions.includes(target)) {
    return "This version is quarantined. Review recovery on the computer first.";
  }
  if (!capabilities.supportedChannels.includes(policy.ring))
    return fleetUpdateSkipMessage("ring-no-headless-build");
  return undefined;
}

// A second restart loses the process-local status map. Only a terminal journal
// step for this exact request can replace it. A successful download is not an install.
function journalResult(
  snapshot: HostUpdateManagementSnapshot,
  requestId: string,
): HostUpdateStatus | undefined {
  const entry = snapshot.history.find((item) => item.requestId === requestId);
  if (entry === undefined || entry.outcome === "waiting-for-work") return undefined;
  if (entry.outcome === "succeeded" && entry.step !== "health-check" && entry.step !== "install")
    return undefined;
  return {
    hostKind: snapshot.capabilities.hostKind,
    requestId: entry.requestId,
    fromVersion: entry.fromVersion,
    toVersion: entry.toVersion,
    ring: entry.ring,
    step: entry.step,
    state: entry.outcome === "succeeded" ? "updated" : entry.outcome,
    ...(entry.failureReason === undefined ? {} : { failureReason: entry.failureReason }),
    ...(entry.storeRestored === undefined ? {} : { storeRestored: entry.storeRestored }),
  };
}

export type Observation =
  | { readonly kind: "confirmed"; readonly status: HostUpdateStatus }
  | { readonly kind: "waiting"; readonly message: string; readonly retry?: boolean };

export function observeRequest(
  saved: ActiveHostUpdateRecord,
  answer: HostUpdateStatus,
  snapshot: HostUpdateManagementSnapshot,
): Observation {
  const status =
    answer.state !== "idle"
      ? answer
      : snapshot.status.requestId === saved.requestId
        ? snapshot.status
        : journalResult(snapshot, saved.requestId);
  if (status === undefined || status.state === "idle" || status.state === "update-available") {
    return {
      kind: "waiting",
      message: "The computer has not confirmed this update yet.",
      retry:
        status?.state === "update-available" &&
        Date.now() - Date.parse(saved.startedAt) >= 30_000 &&
        snapshot.runningVersion === saved.fromVersion &&
        snapshot.policy.ring === saved.ring &&
        snapshot.status.state === "update-available" &&
        snapshot.status.requestId === saved.requestId &&
        status.requestId === saved.requestId &&
        status.toVersion === saved.targetVersion &&
        status.fromVersion === saved.fromVersion &&
        status.ring === saved.ring,
    };
  }
  if (
    status.requestId !== saved.requestId ||
    status.hostKind !== snapshot.capabilities.hostKind ||
    (status.toVersion !== undefined &&
      status.toVersion !== saved.targetVersion &&
      status.state !== "refused") ||
    (saved.ring !== undefined &&
      status.ring !== undefined &&
      saved.ring !== status.ring &&
      status.state !== "refused") ||
    (saved.fromVersion !== undefined &&
      status.fromVersion !== saved.fromVersion &&
      status.state !== "refused")
  ) {
    return {
      kind: "waiting",
      message: "The response does not match the saved update. Check this computer before retrying.",
    };
  }
  if (
    status.state === "updated" ||
    status.state === "rolled-back" ||
    status.state === "up-to-date"
  ) {
    const expected = status.state === "rolled-back" ? status.fromVersion : saved.targetVersion;
    if (snapshot.runningVersion !== expected) {
      return {
        kind: "waiting",
        message: `Waiting to verify Octant ${expected}. This computer reports ${snapshot.runningVersion}.`,
      };
    }
  }
  return { kind: "confirmed", status };
}

export function updateSummary(status: HostUpdateStatus, version: string) {
  const target = status.toVersion === undefined ? "" : " to " + status.toVersion;
  switch (status.state) {
    case "idle":
      return undefined;
    case "preparing":
      return "Checking for updates…";
    case "update-available":
      return undefined;
    case "up-to-date":
      return "Up to date.";
    case "waiting-for-work":
      return "Waiting for active work to finish before restart.";
    case "installing":
      return "Installing" + target + "…";
    case "running":
      return "Updating" + target + "…";
    case "updated":
      return status.toVersion === version
        ? "Updated to " + version + "."
        : "Check the running version on this computer.";
    case "rolled-back":
      if (status.fromVersion !== version) return "Check the running version on this computer.";
      return (
        "Rolled back to " +
        status.fromVersion +
        "." +
        (status.storeRestored ? " Data restored." : "")
      );
    case "recovery-required":
      return "Recovery required. Check the installation and backup on this computer before updating again.";
    case "deferred":
      return "Update deferred. Check again when work has finished.";
    case "refused":
      return "Update refused. " + (status.message ?? "Check for updates again.");
    case "failed":
      return "Update failed. " + (status.message ?? "Check for updates again.");
  }
}
