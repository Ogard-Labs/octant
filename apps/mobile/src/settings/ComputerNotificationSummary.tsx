import { useEffect, useState } from "react";
import { readMobilePushStatus, type MobileRemoteTransport } from "@octant/client-runtime";
import type { RemotePushViewProfile, RemotePushViewProfiles } from "@octant/contracts";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import { NotificationProfileEditor } from "../inbox/NotificationProfileEditor";
import { useThreadViews } from "../inbox/useThreadViews";
import { t } from "../language/translate";
import { formatEnableRefusal, hostDeliveryBlock } from "../notifications/enablePhoneNotifications";
import type { MobileNotificationPermissionPort } from "../notifications/notificationPermissionPort";
import type { ComputerAlerts } from "../notifications/useNotifiedHosts";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";

function alertSummary(alerts: ComputerAlerts | null | undefined): string {
  if (alerts === undefined) return t("Alert settings unknown");
  if (alerts === null) return t("Alerts off");
  const off = [
    !alerts.approvals && t("Approvals"),
    !alerts.waiting && t("Questions"),
    !alerts.completions && t("Completions"),
    !alerts.failures && t("Failures"),
    !alerts.devices && t("New devices"),
  ].filter(Boolean);
  return off.length === 0 ? t("All alert types selected") : t`Off: ${off.join(", ")}`;
}

function profileSummary(profile: RemotePushViewProfile, computer: string): string {
  const completions =
    profile.completions === "off"
      ? t("Completions off")
      : profile.completions === "grouped"
        ? t("Completions grouped for one minute")
        : t("Individual completions");
  const hours = profile.quietHours;
  // The host supplies wall times, not a time zone or clock. Never use the
  // phone's time to decide whether a remote computer is quiet right now.
  if (!hours) return t`${completions} · No quiet hours`;
  const decisions = hours.immediateDecisions
    ? t("Decisions can come through")
    : t("Decisions quiet too");
  return t`${completions} · Quiet ${hours.start}–${hours.end} (${computer} local time) · ${decisions}`;
}

type Platform = MobileNotificationPermissionPort["platform"];
async function readProfiles(transport: MobileRemoteTransport, platform: Platform, label: string) {
  const status = await readMobilePushStatus(transport);
  const block = hostDeliveryBlock(status, platform);
  if (block) return formatEnableRefusal(block, label);
  if (
    status.status !== "ready" ||
    status.push.status !== "available" ||
    status.push.viewProfiles === undefined
  ) {
    return t`Check access or update Octant on ${label} to see notification profiles.`;
  }
  return status.push.viewProfiles?.profiles ?? t`Turn on phone notifications again for ${label}.`;
}

/** Mounted only when the person asks to diagnose alerts. */
export function ComputerNotificationSummary(props: {
  readonly host: MobileHostRegistration;
  readonly alerts: ComputerAlerts | null | undefined;
  readonly platform: Platform;
  readonly refreshKey: string;
  readonly onOpen: () => void;
}) {
  const shared = useThreadViews();
  const { host, alerts, refreshKey, platform } = props;
  const label = formatScreenshotSafeLabel(host.label);
  const source = shared.sources.find((s) => s.transport.hostId === host.hostId);
  const transport = alerts && !shared.demo ? source?.transport : undefined;
  const [edit, setEdit] = useState<{
    readonly transport: MobileRemoteTransport;
    readonly filterId: string;
  }>();
  const [read, setRead] = useState<{
    readonly transport: MobileRemoteTransport;
    readonly result: RemotePushViewProfiles | string;
  }>();
  useEffect(() => {
    setRead(undefined);
    if (!transport || edit) return;
    let current = true;
    void readProfiles(transport, platform, label)
      .catch(() => t`Check your connection to ${label}.`)
      .then((result) => {
        if (current) setRead({ transport, result });
      });
    return () => {
      current = false;
    };
  }, [transport, edit, refreshKey, platform, label]);
  useEffect(() => {
    if (edit && edit.transport !== transport) setEdit(undefined);
  }, [edit, transport]);
  const result = read && read.transport === transport ? read.result : undefined;
  const profiles = typeof result === "string" ? undefined : result;
  const note = !alerts
    ? undefined
    : !transport
      ? t("Reconnect and check your access to see profiles.")
      : typeof result === "string"
        ? result
        : profiles === undefined
          ? t("Checking profiles…")
          : profiles.length === 0
            ? t("No saved view overrides.")
            : undefined;
  return (
    <ListSection>
      <ListRow
        label={label}
        detail={alertSummary(alerts)}
        detailLines={3}
        onPress={props.onOpen}
        last={!alerts}
        testID={`mobile-notifications-${host.hostId}`}
      />
      {note ? <ListNote text={note} last /> : null}
      {profiles?.map(({ filterId, profile }, index) => {
        const view = source?.views?.filters.find((f) => f.id === filterId);
        return (
          <ListRow
            key={filterId}
            label={view ? formatScreenshotSafeLabel(view.name) : t("View unavailable")}
            detail={profileSummary(profile, label)}
            detailLines={5}
            onPress={view && transport ? () => setEdit({ transport, filterId }) : undefined}
            last={index === profiles.length - 1}
            testID={`mobile-notifications-profile-${host.hostId}-${filterId}`}
          />
        );
      })}
      {edit && edit.transport === transport ? (
        <BottomSheet
          visible
          size="full"
          title={t("Notification profile")}
          onClose={() => setEdit(undefined)}
        >
          <NotificationProfileEditor
            shared={shared}
            members={[{ hostId: host.hostId, filterId: edit.filterId }]}
            onClose={() => setEdit(undefined)}
          />
        </BottomSheet>
      ) : null}
    </ListSection>
  );
}
