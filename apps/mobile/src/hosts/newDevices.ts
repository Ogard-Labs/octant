import type { MobileRemoteTransport } from "@octant/client-runtime";
import { readMobileNewDeviceAlerts } from "@octant/client-runtime/new-device-alerts-client";
import { NEW_DEVICE_ALERTS_PATH, type NewDeviceAlertView } from "@octant/contracts";
import { t } from "../language/translate";

export interface NewDeviceRow {
  readonly key: string;
  readonly hostId: string;
  readonly alertId: string;
  readonly kind: NewDeviceAlertView["kind"];
  /** Present for directly paired devices; used by Remove when the host lets this phone remove here. */
  readonly deviceId?: string;
  /** True when the host admits this phone to remove directly paired devices and dismiss their alerts. */
  readonly removesHere: boolean;
  /** The computer that raised the alert, as this phone paired it. */
  readonly computer: string;
  readonly title: string;
  readonly detail: string;
  readonly fingerprint: string;
  readonly raisedAt: string;
}

export interface NewDevicesReading {
  readonly rows: ReadonlyArray<NewDeviceRow>;
  /** Computers that did not answer, by name, so a quiet list is not read as "none". */
  readonly unanswered: ReadonlyArray<string>;
}

export type MobileNewDeviceActionResult =
  | { readonly status: "ok" }
  | { readonly status: "refused"; readonly message: string };

/**
 * Every paired computer's new-device alerts, newest first (maintainer
 * decision, 2026-11-19). A phone paired at Full by the host's person receives
 * `removesHere: true` and may remove a directly paired device or dismiss its
 * alert; restricted and hub-introduced sessions read only.
 */
export async function readNewDevicesAcross(input: {
  /** Every paired computer, so one without a usable connection is named, not dropped. */
  readonly hostIds: ReadonlyArray<string>;
  readonly transports: ReadonlyArray<MobileRemoteTransport>;
  readonly computerName: (hostId: string) => string;
  readonly signal?: AbortSignal;
}): Promise<NewDevicesReading> {
  const rows: NewDeviceRow[] = [];
  const unanswered: string[] = [];
  const reachable = input.transports.filter((transport) =>
    input.hostIds.some((hostId) => hostId === transport.hostId),
  );
  for (const hostId of input.hostIds) {
    if (!reachable.some((transport) => transport.hostId === hostId)) {
      unanswered.push(input.computerName(hostId));
    }
  }
  await Promise.all(
    reachable.map(async (transport) => {
      const computer = input.computerName(transport.hostId);
      const list = await readMobileNewDeviceAlerts({
        transport,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      if (list === undefined) {
        unanswered.push(computer);
        return;
      }
      for (const alert of list.alerts)
        rows.push(newDeviceRow(transport.hostId, computer, alert, list.removesHere));
    }),
  );
  rows.sort((left, right) => right.raisedAt.localeCompare(left.raisedAt));
  unanswered.sort();
  return { rows, unanswered };
}

/** Revokes a directly paired device on one host over this phone's authenticated session. */
export async function revokeMobilePairedDevice(input: {
  readonly transport: MobileRemoteTransport;
  readonly deviceId: string;
}): Promise<MobileNewDeviceActionResult> {
  try {
    const response = await input.transport.authenticatedFetch({
      method: "POST",
      path: "/api/remote/devices/revoke",
      body: JSON.stringify({ deviceId: input.deviceId }),
      headers: { "content-type": "application/json" },
    });
    if (response.ok) return { status: "ok" };
    return { status: "refused", message: t("Couldn't remove that device. Try again.") };
  } catch {
    return { status: "refused", message: t("Couldn't reach that computer. Try again.") };
  }
}

/** Dismisses a directly paired device's alert on one host over this phone's authenticated session. */
export async function dismissMobileNewDeviceAlert(input: {
  readonly transport: MobileRemoteTransport;
  readonly alertId: string;
}): Promise<MobileNewDeviceActionResult> {
  try {
    const response = await input.transport.authenticatedFetch({
      method: "POST",
      path: `${NEW_DEVICE_ALERTS_PATH}/dismiss`,
      body: JSON.stringify({ alertId: input.alertId }),
      headers: { "content-type": "application/json" },
    });
    if (response.ok) return { status: "ok" };
    return { status: "refused", message: t("Couldn't dismiss that alert. Try again.") };
  } catch {
    return { status: "refused", message: t("Couldn't reach that computer. Try again.") };
  }
}

function newDeviceRow(
  hostId: string,
  computer: string,
  alert: NewDeviceAlertView,
  removesHere: boolean,
): NewDeviceRow {
  // Each computer on a hub reports the same join, so say which one this is.
  const where =
    alert.kind === "hub-member"
      ? t`joined the hub, seen by ${computer}`
      : t`paired with ${computer}`;
  return {
    key: `${hostId}:${String(alert.alertId)}`,
    hostId,
    alertId: String(alert.alertId),
    kind: alert.kind,
    ...(alert.kind === "paired-device" ? { deviceId: alert.deviceId } : {}),
    removesHere: removesHere && alert.kind === "paired-device",
    computer,
    title: `${alert.name} ${where}`,
    detail: [alert.privateAddress, alert.kind === "hub-member" ? alert.role : t("paired device")]
      .filter((part) => part !== undefined)
      .join(" · "),
    fingerprint:
      alert.kind === "hub-member" ? alert.identityKeyFingerprint : alert.deviceKeyFingerprint,
    raisedAt: String(alert.raisedAt),
  };
}
