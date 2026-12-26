import { decodeAppVersion } from "@octant/contracts/app-updates";
import type { HostUpdateManagementSnapshot, HostUpdateStatus } from "@octant/contracts/host-update";
import { compareAppVersions, fleetUpdateSkipMessage } from "@octant/domain";
import type { ActiveHostUpdateRecord } from "./hostUpdateRequestStore";
import { t, tShared } from "../language/translate";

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
    return t(
      "Update on the desktop. The phone cannot confirm which version the desktop would install.",
    );
  if (!capabilities.canSelfUpdate || !capabilities.canCheck) {
    return (
      capabilities.skipReason ?? t("This installation does not support updates from the phone.")
    );
  }
  if (policy.mode === "pinned" || policy.pinnedVersion !== undefined)
    return tShared(fleetUpdateSkipMessage("pinned"));
  if (target !== undefined) {
    try {
      if (
        compareAppVersions(decodeAppVersion(target), decodeAppVersion(snapshot.runningVersion)) <= 0
      ) {
        return t("Only a newer release can be installed from the phone.");
      }
    } catch {
      return t("Cannot verify these versions. Check the release on the computer.");
    }
  }
  if (target !== undefined && snapshot.quarantinedVersions.includes(target)) {
    return t("This version is quarantined. Review recovery on the computer first.");
  }
  if (!capabilities.supportedChannels.includes(policy.ring))
    return tShared(fleetUpdateSkipMessage("ring-no-headless-build"));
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
      message: t("The computer has not confirmed this update yet."),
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
      message: t(
        "The response does not match the saved update. Check this computer before retrying.",
      ),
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
        message: t`Waiting to verify Octant ${expected}. This computer reports ${snapshot.runningVersion}.`,
      };
    }
  }
  return { kind: "confirmed", status };
}

export function updateSummary(status: HostUpdateStatus, version: string) {
  const target = status.toVersion;
  switch (status.state) {
    case "idle":
      return undefined;
    case "preparing":
      return t("Checking for updates…");
    case "update-available":
      return undefined;
    case "up-to-date":
      return t("Up to date.");
    case "waiting-for-work":
      return t("Waiting for active work to finish before restart.");
    case "installing":
      return target === undefined ? t("Installing…") : t`Installing to ${target}…`;
    case "running":
      return target === undefined ? t("Updating…") : t`Updating to ${target}…`;
    case "updated":
      return status.toVersion === version
        ? t`Updated to ${version}.`
        : t("Check the running version on this computer.");
    case "rolled-back":
      if (status.fromVersion !== version) return t("Check the running version on this computer.");
      return (
        t`Rolled back to ${status.fromVersion}.` +
        (status.storeRestored ? t(" Data restored.") : "")
      );
    case "recovery-required":
      return t(
        "Recovery required. Check the installation and backup on this computer before updating again.",
      );
    case "deferred":
      return t("Update deferred. Check again when work has finished.");
    case "refused":
      return t("Update refused. ") + (status.message ?? t("Check for updates again."));
    case "failed":
      return t("Update failed. ") + (status.message ?? t("Check for updates again."));
  }
}
