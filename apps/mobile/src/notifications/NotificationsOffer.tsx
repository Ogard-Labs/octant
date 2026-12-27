import { useEffect, useState } from "react";
import { readMobilePushStatus, type MobileRemoteTransport } from "@octant/client-runtime";
import { useTheme } from "../../design-system";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import {
  enablePhoneNotifications,
  formatEnableRefusal,
  hostDeliveryBlock,
} from "./enablePhoneNotifications";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";
import type { PushRegistrationBook } from "./pushRegistrationBook";
import { t, tShared } from "../language/translate";

export interface NotificationsOfferComputer {
  readonly hostId: string;
  readonly label: string;
  readonly transport: MobileRemoteTransport;
  readonly deviceId: () => Promise<string | undefined>;
}

/**
 * One tap for every computer that just came to this phone. It is offered only
 * for computers that can send to this phone and have not been asked to, so
 * nobody is offered something that then refuses; each computer's own page
 * keeps the choices one by one.
 */
export function NotificationsOffer(props: {
  readonly computers: ReadonlyArray<NotificationsOfferComputer>;
  readonly permission: MobileNotificationPermissionPort;
  readonly book: PushRegistrationBook;
  readonly decisionsOnly: boolean;
  readonly onRegistrationChange?: (() => void) | undefined;
}) {
  const { book, computers, permission } = props;
  const { colors } = useTheme();
  const [able, setAble] = useState<ReadonlySet<string>>(new Set());
  const [on, setOn] = useState<ReadonlyArray<string>>([]);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!permission.available) return;
    let live = true;
    void Promise.all(
      computers.map(async ({ hostId, transport }) => {
        const blocked = hostDeliveryBlock(
          await readMobilePushStatus(transport),
          permission.platform,
        );
        const asked = (await book.list()).some(
          (entry) => entry.hostId === hostId && entry.forgetPending !== true,
        );
        return blocked === undefined && !asked ? [hostId] : [];
      }),
    )
      .then((found) => {
        // What was turned on here stays listed, as on.
        if (live) setAble((before) => new Set([...before, ...found.flat()]));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [book, computers, permission]);

  const offered = computers.filter(({ hostId }) => able.has(hostId));
  if (offered.length === 0) return null;
  const left = offered.filter(({ hostId }) => !on.includes(hostId));
  const turnOn = async (): Promise<void> => {
    setBusy(true);
    setProblem(undefined);
    for (const { deviceId, hostId, label, transport } of left) {
      const result = await enablePhoneNotifications({
        transport,
        deviceId: await deviceId().catch(() => undefined),
        permission,
        book,
        decisionsOnly: props.decisionsOnly,
      }).catch(() => ({ status: "refused", reason: "host-unreachable" }) as const);
      if (result.status === "registered") setOn((before) => [...before, hostId]);
      if (result.status !== "refused") continue;
      setProblem(formatEnableRefusal(result.reason, label));
      // The phone itself said no, so the other computers would hear the same.
      if (result.reason === "permission-denied") break;
    }
    props.onRegistrationChange?.();
    setBusy(false);
  };
  return (
    <ListSection
      footer={
        props.decisionsOnly
          ? t`Hear when a thread waits for your decision, sent straight from your computers. Your focus is set to decisions only.`
          : t`Hear when a thread finishes, fails or waits for you, sent straight from your computers. Choose what you hear on each computer's page.`
      }
      testID="mobile-notifications-offer"
    >
      <ListRow
        accessory={left.length === 0 ? "check" : "none"}
        detail={
          left.length === 0 ? t`On for ${offered.map(({ label }) => label).join(", ")}` : undefined
        }
        icon="notifications-outline"
        iconTone={colors.paletteOrange}
        label={t("Notifications")}
        last={problem === undefined}
        onPress={left.length === 0 || busy ? undefined : () => void turnOn()}
        testID="mobile-notifications-turn-on"
        value={left.length === 0 ? undefined : busy ? t("Turning on…") : t("Turn on")}
        valueTone={colors.accent}
      />
      {problem === undefined ? null : (
        <ListNote last text={tShared(problem)} tone={colors.danger} />
      )}
    </ListSection>
  );
}
