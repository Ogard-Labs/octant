import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { useTheme } from "../../design-system";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import type {
  MobileNotificationPermissionPort,
  NotificationPermissionStatus,
} from "../notifications/notificationPermissionPort";
import { unavailableCopy } from "../notifications/PushNotificationsPanel";
import { useNotifiedHosts } from "../notifications/useNotifiedHosts";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { t } from "../language/translate";

/** Which computers may notify this phone, and the way to each one's own choices. */
export function NotificationSettings(props: {
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  readonly permission: Pick<
    MobileNotificationPermissionPort,
    "available" | "unavailableReason" | "getStatus"
  >;
  readonly refreshKey: string;
  readonly onOpenComputer: (hostId: string) => void;
}) {
  const { colors } = useTheme();
  const { permission, refreshKey } = props;
  const notified = useNotifiedHosts({ enabled: true, refreshKey });
  const [status, setStatus] = useState<NotificationPermissionStatus>();
  useEffect(() => {
    if (!permission.available) return;
    let live = true;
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
              notified === undefined ? undefined : notified.has(host.hostId) ? t("On") : t("Off")
            }
          />
        ))}
      </ListSection>
    </>
  );
}
