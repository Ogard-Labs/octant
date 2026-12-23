import { useEffect, useState } from "react";
import { fetchMobilePushDeliveries, type MobileRemoteTransport } from "@octant/client-runtime";
import { useTheme } from "../../design-system";
import { MOBILE_COPY, mobileHostHealthLabel } from "../copy";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import type { MobileHostHealth, MobileHostHealthKind } from "../session/MobileHostSessionHub";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { messageTime } from "../ui/turnTime";
import { ConnectionDiagnosisPanel } from "./ConnectionDiagnosisPanel";
import { hostHealthTone } from "./hostHealthTone";

export function connectionLabel(kind: MobileHostHealthKind): string {
  if (kind === "unauthorized") return "Access denied";
  if (kind === "incompatible") return "Update Octant";
  if (kind === "connecting") return "Connecting…";
  return mobileHostHealthLabel(kind);
}

// The newest receipt is for a thread alert, not a test. "Delivered" means the
// notification service accepted it, not that a banner appeared on this phone.
async function lastThreadNotification(transport: MobileRemoteTransport): Promise<string> {
  const result = await fetchMobilePushDeliveries(transport);
  if (result.status === "update-host") return "Update Octant on this computer";
  if (result.status !== "loaded" || result.hostId !== transport.hostId) return "Unavailable";
  const last = result.deliveries[0];
  if (last === undefined) return "None in the last 7 days";
  const outcome = { delivered: "Sent", failed: "Failed", "rate-limited": "Rate limited" };
  return `${outcome[last.outcome]} · ${messageTime(last.recordedAt, new Date())}`;
}

export function ConnectionHealth(props: {
  readonly hostId: string;
  readonly status: MobileHostHealth | undefined;
  /** The way the connection takes when it is not a direct one. */
  readonly through?: string | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  readonly refreshKey: string;
  readonly onRefresh: () => void;
  readonly onReconnect: () => void;
  readonly onPairAgain: (() => void) | undefined;
}) {
  const { colors } = useTheme();
  const { currentLists, refreshComputer } = useMobileThreads();
  const { status, hostId, refreshKey } = props;
  const transport = status?.kind === "ready" ? props.transport : undefined;
  const kind = status?.kind === "ready" && !transport ? "unavailable" : (status?.kind ?? "idle");
  const tone = hostHealthTone(kind);
  const [refreshing, setRefreshing] = useState(false);
  const readAt = transport && currentLists.get(transport);
  const [receipt, setReceipt] = useState<{
    readonly transport: MobileRemoteTransport;
    readonly detail: string;
  }>();
  useEffect(() => {
    setReceipt(undefined);
    if (transport === undefined || !mobileNotificationPort.available) return;
    let active = true;
    void lastThreadNotification(transport).then((detail) => {
      if (active) setReceipt({ transport, detail });
    });
    return () => {
      active = false;
    };
  }, [transport, refreshKey]);

  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    props.onRefresh();
    void refreshComputer(hostId).finally(() => setRefreshing(false));
  };
  const sync =
    transport === undefined
      ? "Unavailable"
      : refreshing
        ? "Updating…"
        : readAt === undefined
          ? "No confirmed update"
          : `Updated ${messageTime(new Date(readAt).toISOString(), new Date())}`;
  const pairAgain = kind === "unauthorized" ? props.onPairAgain : undefined;
  return (
    <>
      <ListSection
        title="Connection health"
        footer={
          kind === "incompatible" && status?.diagnosis === undefined ? status?.detail : undefined
        }
        testID={`mobile-settings-computer-${hostId}`}
        {...(transport === undefined || refreshing
          ? {}
          : {
              action: { label: "Refresh", onPress: refresh, testID: "mobile-health-refresh" },
            })}
      >
        <ListRow
          icon="link-outline"
          iconTone={colors.paletteTeal}
          label="Pairing"
          detail={
            kind === "unauthorized" ? "Refused" : transport ? "Confirmed" : "Saved on this phone"
          }
        />
        <ListRow
          icon="desktop-outline"
          iconTone={colors.paletteBlue}
          label="Connection"
          detail={
            kind === "ready" && props.through !== undefined
              ? `${connectionLabel(kind)} · ${props.through}`
              : connectionLabel(kind)
          }
          detailTone={
            tone === "negative" ? colors.danger : tone === "held" ? colors.warning : undefined
          }
        />
        <ListRow
          icon="refresh-outline"
          iconTone={colors.palettePurple}
          label="Thread sync"
          detail={sync}
        />
        <ListRow
          icon="notifications-outline"
          iconTone={colors.paletteOrange}
          label="Last thread notification"
          detail={
            transport === undefined || !mobileNotificationPort.available
              ? "Unavailable"
              : receipt?.transport === transport
                ? receipt.detail
                : "Checking…"
          }
          last={transport !== undefined}
        />
        {transport !== undefined ? null : (
          <ListRow
            accessory="none"
            icon={pairAgain ? "qr-code-outline" : "refresh-outline"}
            label={pairAgain ? "Pair again" : MOBILE_COPY.settingsReconnect}
            labelTone={colors.accent}
            last
            onPress={pairAgain ?? props.onReconnect}
            testID={pairAgain ? "mobile-health-pair-again" : `mobile-host-reconnect-${hostId}`}
          />
        )}
      </ListSection>
      {status?.diagnosis !== undefined &&
      (kind === "unavailable" || kind === "unauthorized" || kind === "incompatible") ? (
        <ConnectionDiagnosisPanel
          diagnosis={status.diagnosis}
          testID={`mobile-host-diagnosis-${hostId}`}
        />
      ) : null}
    </>
  );
}
