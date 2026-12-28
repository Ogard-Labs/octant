import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { useTheme } from "../../design-system";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import { FocusProfiles } from "../inbox/FocusProfiles";
import type {
  MobileNotificationPermissionPort,
  NotificationPermissionStatus,
} from "../notifications/notificationPermissionPort";
import { unavailableCopy } from "../notifications/PushNotificationsPanel";
import { useComputerAlerts } from "../notifications/useNotifiedHosts";
import { ComputerNotificationSummary } from "./ComputerNotificationSummary";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { t } from "../language/translate";

/** Which computers may notify this phone, and the way to each one's own choices. */
export function NotificationSettings(props: {
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  readonly permission: Pick<
    MobileNotificationPermissionPort,
    "available" | "unavailableReason" | "getStatus" | "platform"
  >;
  readonly refreshKey: string;
  readonly summary?: boolean;
  readonly onOpenComputer: (hostId: string) => void;
}) {
  const { colors } = useTheme();
  const { permission, refreshKey } = props;
  const notified = useComputerAlerts({ enabled: true, refreshKey });
  const [expanded, setExpanded] = useState(props.summary === true);
  const [status, setStatus] = useState<NotificationPermissionStatus>();
  useEffect(() => {
    if (!permission.available) return;
    let live = true;
    setStatus(undefined);
    void permission.getStatus().then(
      (next) => {
        if (live) setStatus(next);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [permission, refreshKey]);

  if (!permission.available) {
    return (
      <ListSection>
        <ListNote
          last
          testID="mobile-notifications-unavailable"
          text={unavailableCopy(permission.unavailableReason)}
        />
      </ListSection>
    );
  }
  return (
    <>
      <ListSection>
        <ListRow
          label={t("Why am I quiet?")}
          detail={
            status === "granted"
              ? t("Phone permission allowed")
              : status === "denied"
                ? t("Phone permission denied")
                : status === "undetermined"
                  ? t("Turn on alerts for a computer to ask for permission.")
                  : t("Phone permission unknown")
          }
          detailLines={3}
          accessory="none"
          value={expanded ? t("Hide") : t("Show")}
          onPress={() => setExpanded((visible) => !visible)}
          testID="mobile-notifications-summary"
          last
        />
      </ListSection>
      {status === "denied" ? (
        <ListSection
          footer={t(
            "This phone does not allow notifications from Octant, so no computer can reach you.",
          )}
        >
          <ListRow
            accessory="none"
            label={t("Allow in the phone's settings")}
            labelTone={colors.accent}
            last
            onPress={() => void Linking.openSettings().catch(() => undefined)}
            testID="mobile-notifications-allow"
          />
        </ListSection>
      ) : null}
      {expanded ? (
        <>
          <FocusProfiles />
          {props.hosts.map((host) => (
            <ComputerNotificationSummary
              key={host.hostId}
              host={host}
              alerts={notified === undefined ? undefined : (notified.get(host.hostId) ?? null)}
              platform={permission.platform}
              refreshKey={refreshKey}
              onOpen={() => props.onOpenComputer(host.hostId)}
            />
          ))}
          <ListNote
            text={t(
              "While a thread is open, its completions and failures appear without a banner or sound.",
            )}
            last
          />
        </>
      ) : (
        <ListSection
          title={t("Computers")}
          footer={t("Choose a computer for its alerts, live status and thread names.")}
        >
          {props.hosts.map((host, index) => (
            <ListRow
              key={host.hostId}
              label={host.label}
              last={index === props.hosts.length - 1}
              onPress={() => props.onOpenComputer(host.hostId)}
              testID={`mobile-notifications-${host.hostId}`}
              value={
                status === "denied"
                  ? t("Blocked")
                  : notified === undefined
                    ? undefined
                    : notified.has(host.hostId)
                      ? t("On")
                      : t("Off")
              }
            />
          ))}
        </ListSection>
      )}
    </>
  );
}
