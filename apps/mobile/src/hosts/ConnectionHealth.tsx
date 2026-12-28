import { useEffect, useState } from "react";
import {
  fetchMobilePushDeliveries,
  hostConnectionStoppedAt,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { useTheme } from "../../design-system";
import { MOBILE_COPY, mobileHostHealthLabel } from "../copy";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import type { MobileHostHealth, MobileHostHealthKind } from "../session/MobileHostSessionHub";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { messageTime } from "../ui/turnTime";
import { ConnectionDiagnosisPanel } from "./ConnectionDiagnosisPanel";
import { hostHealthTone } from "./hostHealthTone";
import { useLastContact } from "./useLastContact";
import { t, tShared } from "../language/translate";

export function connectionLabel(kind: MobileHostHealthKind): string {
  if (kind === "unauthorized") return t("Access denied");
  if (kind === "incompatible") return t("Update Octant");
  if (kind === "connecting") return t("Connecting…");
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
  if (result.status === "update-host") return t("Update Octant on this computer");
  if (result.status !== "loaded" || result.hostId !== transport.hostId) return t("Unavailable");
  const last = result.deliveries[0];
  if (last === undefined) return t("None in the last 7 days");
  const outcome = { delivered: t("Sent"), failed: t("Failed"), "rate-limited": t("Rate limited") };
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
  t`Updated ${messageTime(new Date(readAt).toISOString(), new Date())}`;

/** The one thing that gets a computer back that is not connected. */
function WayBack(props: ConnectionProps & { readonly kind: MobileHostHealthKind }) {
  const { colors } = useTheme();
  const pairAgain = props.kind === "unauthorized" ? props.onPairAgain : undefined;
  const label = pairAgain ? t("Pair again") : MOBILE_COPY.settingsReconnect;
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
  const { hostId, status } = props;
  const { kind, tone, transport } = connectionNow(props);
  const contact = useLastContact(hostId);
  const reason =
    kind === "stale"
      ? MOBILE_COPY.settingsConnectionEnded
      : kind === "unauthorized"
        ? MOBILE_COPY.settingsConnectionRefused
        : kind === "unavailable" && status?.diagnosis !== undefined
          ? tShared(hostConnectionStoppedAt(status.diagnosis))
          : kind === "unavailable"
            ? t("Check that the computer is awake and Octant is open.")
            : undefined;
  const detail = [
    contact,
    ...(kind === "ready" && props.through !== undefined ? [props.through] : []),
    ...(reason ? [reason] : []),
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
          detail={detail}
          detailLines={4}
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
      ? t("Unavailable")
      : refreshing
        ? t("Updating…")
        : readAt === undefined
          ? t("No confirmed update")
          : updatedAt(readAt);
  return (
    <ListSection testID={`mobile-computer-health-${hostId}`}>
      <ListRow
        icon="link-outline"
        iconTone={colors.paletteTeal}
        label={t("Pairing")}
        detail={
          kind === "unauthorized"
            ? t("Refused")
            : transport
              ? t("Confirmed")
              : t("Saved on this phone")
        }
      />
      <ListRow
        icon="desktop-outline"
        iconTone={colors.paletteBlue}
        label={t("Connection")}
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
        label={t("Thread sync")}
        detail={sync}
      />
      <ListRow
        icon="notifications-outline"
        iconTone={colors.paletteOrange}
        label={t("Last thread notification")}
        detail={
          transport === undefined || !mobileNotificationPort.available
            ? t("Unavailable")
            : receipt?.transport === transport
              ? tShared(receipt.detail)
              : t("Checking…")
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
          label={t("Refresh")}
          labelTone={colors.accent}
          last
          onPress={refresh}
          testID="mobile-health-refresh"
        />
      )}
    </ListSection>
  );
}
