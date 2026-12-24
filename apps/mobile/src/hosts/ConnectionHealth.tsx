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

/** What to update before this computer and this phone understand each other again. */
export function updateGuidance(status: MobileHostHealth | undefined): string | undefined {
  if (status?.kind !== "incompatible") return undefined;
  return status.diagnosis?.nextSteps.join(" ") ?? status.detail;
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

export interface ConnectionProps {
  readonly hostId: string;
  readonly hostLabel: string;
  readonly status: MobileHostHealth | undefined;
  /** The way the connection takes when it is not a direct one. */
  readonly through?: string | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  readonly onReconnect: () => void;
  readonly onPairAgain: (() => void) | undefined;
}

/** What may be said of a connection now: only one that is up vouches for its transport. */
function connectionNow({ status, transport: known }: ConnectionProps) {
  const transport = status?.kind === "ready" ? known : undefined;
  const kind: MobileHostHealthKind =
    status?.kind === "ready" && !transport ? "unavailable" : (status?.kind ?? "idle");
  return { kind, tone: hostHealthTone(kind), transport };
}

const updatedAt = (readAt: number) =>
  `Updated ${messageTime(new Date(readAt).toISOString(), new Date())}`;

/** The one thing that gets a computer back that is not connected. */
function WayBack(props: ConnectionProps & { readonly kind: MobileHostHealthKind }) {
  const { colors } = useTheme();
  const pairAgain = props.kind === "unauthorized" ? props.onPairAgain : undefined;
  const label = pairAgain ? "Pair again" : MOBILE_COPY.settingsReconnect;
  return (
    <ListRow
      accessibilityLabel={`${label} ${pairAgain ? "with" : "to"} ${props.hostLabel}`}
      accessory="none"
      icon={pairAgain ? "qr-code-outline" : "refresh-outline"}
      iconTone={colors.paletteGreen}
      label={label}
      labelTone={colors.accent}
      last
      onPress={pairAgain ?? props.onReconnect}
      testID={pairAgain ? "mobile-health-pair-again" : `mobile-host-reconnect-${props.hostId}`}
    />
  );
}

/**
 * Whether the computer answers, first on its page: one line, the way back when
 * it does not, and what stopped it. The line opens what is known about each
 * part of the connection.
 */
export function ConnectionSummary(
  props: ConnectionProps & { readonly onOpenDetails?: (() => void) | undefined },
) {
  const { colors } = useTheme();
  const { currentLists } = useMobileThreads();
  const { hostId, status } = props;
  const { kind, tone, transport } = connectionNow(props);
  const readAt = transport && currentLists.get(transport);
  const detail = [
    ...(kind === "ready" && props.through !== undefined ? [props.through] : []),
    ...(readAt === undefined ? [] : [updatedAt(readAt)]),
    ...(kind === "stale" ? [MOBILE_COPY.settingsConnectionEnded] : []),
    ...(kind === "unauthorized" ? [MOBILE_COPY.settingsConnectionRefused] : []),
  ].join(" · ");
  return (
    <>
      <ListSection
        footer={
          kind === "incompatible" && status?.diagnosis === undefined ? status?.detail : undefined
        }
        testID={`mobile-settings-computer-${hostId}`}
      >
        <ListRow
          detail={detail === "" ? undefined : detail}
          icon="desktop-outline"
          iconTone={
            tone === "negative"
              ? colors.danger
              : tone === "held"
                ? colors.warning
                : kind === "ready"
                  ? colors.paletteGreen
                  : colors.textTertiary
          }
          label={connectionLabel(kind)}
          last={transport !== undefined}
          onPress={props.onOpenDetails}
          testID="mobile-computer-connection"
        />
        {transport === undefined ? <WayBack {...props} kind={kind} /> : null}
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

/** Each part of the connection on its own row, since any one of them can be what is wrong. */
export function ConnectionHealth(
  props: ConnectionProps & { readonly refreshKey: string; readonly onRefresh: () => void },
) {
  const { colors } = useTheme();
  const { currentLists, refreshComputer } = useMobileThreads();
  const { hostId, refreshKey } = props;
  const { kind, tone, transport } = connectionNow(props);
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
          : updatedAt(readAt);
  return (
    <ListSection testID={`mobile-computer-health-${hostId}`}>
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
        icon="chatbubbles-outline"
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
      />
      {transport === undefined ? (
        <WayBack {...props} kind={kind} />
      ) : (
        <ListRow
          accessory="none"
          disabled={refreshing}
          icon="refresh-outline"
          iconTone={colors.paletteGreen}
          label="Refresh"
          labelTone={colors.accent}
          last
          onPress={refresh}
          testID="mobile-health-refresh"
        />
      )}
    </ListSection>
  );
}
