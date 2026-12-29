import { mobileRemoteFetch } from "../runtime/mobileRemoteFetch";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, Platform, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import { Icon } from "../ui/Icon";
import {
  createRemotePairingClient,
  isRemotePairingFailure,
  openAppPairingCode,
  readPairingFragment,
  type RemoteDeviceKeyStore,
  type RemotePairingClaim,
  type RemotePairingClient,
  type RemoteSessionBridge,
} from "@octant/client-runtime";
import { mobilePinnedListenerTransport } from "../runtime/mobilePinnedListenerTransport";
import { PairingCodeScanner } from "./PairingCodeScanner";
import { pairingCodeAfterTogglingDetails } from "./pairingScanGate";
import {
  pairingFailureMessage,
  pairingPollDelayMs,
  pairingStatusFailureKeepsClaim,
} from "./pairingStatusPolicy";
import { MOBILE_COPY, MOBILE_PRODUCT_NAME } from "../copy";
import { mobileBuildVersion } from "../session/mobileBuildVersion";
import { radii, space, typography, useTheme } from "../../design-system";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { ToolButton } from "../ui/ToolButton";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { finishLiveMobilePairing } from "../session/mobileSessionLifecycle";
import type { MobileHostRegistry } from "./HostRegistry";
import { t, tShared } from "../language/translate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { messageTime } from "../ui/turnTime";

export interface PairedHost {
  readonly hostId: string;
  readonly label: string;
}

export interface PairingPanelProps {
  readonly registry: MobileHostRegistry;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly bridge: RemoteSessionBridge;
  readonly deviceLabel?: string;
  /** Runs once the computer is connected; the page around the panel leads on from there. */
  readonly onPaired?: (paired: PairedHost) => void;
  /** Open the QR scanner as soon as the screen appears (the first-run path). */
  readonly openScanner?: boolean;
}

interface PendingPhase {
  readonly kind: "pending";
  readonly claim: RemotePairingClaim;
  readonly ticketProof: string;
  /** The client a pairing code opened, held to the code's pin. */
  readonly client?: RemotePairingClient;
  /** Why the last check did not settle; the claim stays pending so the ticket is not lost. */
  readonly notice?: string;
  /** The host refused a check for speed, so the next one waits longer. */
  readonly rateLimited?: boolean;
}

/**
 * The computer's address and ticket from the pairing link its Settings ›
 * Remote access shows for a listener with a trusted certificate. The person
 * pastes the link whole; the desktop never shows its parts on their own.
 */
function readPairingLink(text: string) {
  const ticket = readPairingFragment(text);
  return ticket === undefined ? undefined : { origin: new URL(text).origin, ticket };
}

type PairingPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "working"; readonly message: string }
  | PendingPhase
  | { readonly kind: "expired"; readonly computer: string }
  | { readonly kind: "approved"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

export function PairingPanel(props: PairingPanelProps) {
  const { colors } = useTheme();
  const [pairingCode, setPairingCode] = useState("");
  const [scanning, setScanning] = useState(props.openScanner === true);
  const [showCode, setShowCode] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [linkInput, setLinkInput] = useState("");
  const [phase, setPhase] = useState<PairingPhase>({ kind: "idle" });
  const deviceKeyStore = props.deviceKeyStore;
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    const current = new AbortController();
    lifetime.current = current;
    return () => current.abort();
  }, []);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        inset: { paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.sm },
        help: { color: colors.textSecondary, ...typography.detail },
        field: { gap: space.xs, paddingHorizontal: space.md, paddingBottom: space.sm },
        label: {
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        inputRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          borderRadius: radii.sm,
          paddingHorizontal: space.md,
        },
        input: {
          flex: 1,
          minHeight: MIN_TAP_TARGET,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          padding: 0,
        },
        actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
        statusTitle: {
          color: colors.textPrimary,
          fontWeight: "500",
        },
        statusBody: {
          color: colors.textSecondary,
        },
        success: {
          color: colors.success,
        },
        error: {
          color: colors.danger,
        },
      }),
    [colors],
  );

  const defaultDeviceLabel =
    props.deviceLabel ??
    (Platform.OS === "ios" && Platform.isPad
      ? t`${MOBILE_PRODUCT_NAME} on iPad`
      : t`${MOBILE_PRODUCT_NAME} Mobile`);

  const startPairingFromCode = async (code: string) => {
    const signal = lifetime.current.signal;
    setPhase({ kind: "working", message: MOBILE_COPY.pairContacting });
    try {
      const opened = await openAppPairingCode({
        code,
        transport: mobilePinnedListenerTransport,
        webBuildVersion: mobileBuildVersion(),
        deviceKeyStore,
      });
      if (signal.aborted) return;
      if (opened.status !== "opened") {
        setPhase({ kind: "failed", message: opened.message });
        return;
      }
      const claimed = await opened.claim(defaultDeviceLabel);
      if (signal.aborted) return;
      if (claimed.status !== "claimed") {
        setPhase({ kind: "failed", message: claimed.message });
        return;
      }
      setPhase({
        kind: "pending",
        claim: claimed.claim,
        ticketProof: opened.ticket.ticketProof,
        client: opened.client,
      });
    } catch (error) {
      // Without this a network failure leaves the "Contacting host" spinner up for good.
      if (!signal.aborted) setPhase({ kind: "failed", message: pairingFailureMessage(error) });
    }
  };

  const startPairing = async () => {
    if (pairingCode.trim().length > 0) {
      await startPairingFromCode(pairingCode);
      return;
    }
    const link = linkInput.trim();
    if (!link.startsWith("https://")) {
      setPhase({ kind: "failed", message: MOBILE_COPY.pairLinkInsecure });
      return;
    }
    const read = readPairingLink(link);
    if (read === undefined) {
      setPhase({ kind: "failed", message: MOBILE_COPY.pairLinkIncomplete });
      return;
    }

    const signal = lifetime.current.signal;
    setPhase({ kind: "working", message: MOBILE_COPY.pairContacting });
    try {
      const client = createRemotePairingClient({
        baseUrl: `${read.origin}/`,
        fetch: mobileRemoteFetch,
        webBuildVersion: mobileBuildVersion(),
        deviceKeyStore,
      });
      const hostHello = await client.requestHostHello();
      if (signal.aborted) return;
      const claim = await client.claimPairing({
        ticket: read.ticket,
        deviceLabel: defaultDeviceLabel,
        hostHello,
      });
      if (signal.aborted) return;
      setPhase({ kind: "pending", claim, ticketProof: read.ticket.ticketProof });
    } catch (error) {
      if (!signal.aborted) {
        setPhase({
          kind: "failed",
          message: isRemotePairingFailure(error) ? error.message : MOBILE_COPY.pairFailedGeneric,
        });
      }
    }
  };

  const checking = useRef(false);
  const pollStatus = async (current: PendingPhase) => {
    // A manual check and the timer can coincide; one request at a time keeps the host's rate limit.
    if (checking.current) return;
    checking.current = true;
    const signal = lifetime.current.signal;
    const keepPending = (notice: string, rateLimited: boolean) => {
      if (!signal.aborted) setPhase({ ...current, notice, rateLimited });
    };
    try {
      const origin = current.claim.origin;
      const client =
        current.client ??
        createRemotePairingClient({
          baseUrl: `${origin}/`,
          fetch: mobileRemoteFetch,
          webBuildVersion: mobileBuildVersion(),
          deviceKeyStore,
        });
      const status = await client.pollPairingStatus({
        ticket: { ticketId: current.claim.ticketId, ticketProof: current.ticketProof },
        claim: current.claim,
      });
      if (signal.aborted) return;
      if (status.kind === "pending") {
        // Keep the client a code opened, so the next check stays on its pin.
        setPhase({
          kind: "pending",
          claim: status.claim,
          ticketProof: current.ticketProof,
          ...(current.client === undefined ? {} : { client: current.client }),
        });
        return;
      }
      if (status.kind === "failed") {
        if (status.category === "expired") {
          // An expired claim cannot be corrected. Keep its display name only.
          setPairingCode("");
          setLinkInput("");
          setPhase({
            kind: "expired",
            computer: formatScreenshotSafeLabel(current.claim.hostDisplayName),
          });
          return;
        }
        if (pairingStatusFailureKeepsClaim(status)) {
          keepPending(status.message, status.category === "rate-limited");
          return;
        }
        setPhase({ kind: "failed", message: status.message });
        return;
      }
      const connected = await finishLiveMobilePairing({
        registry: props.registry,
        bridge: props.bridge,
        approval: status.approval,
        signal,
        registration: {
          hostId: status.approval.hostId,
          origin: status.approval.origin,
          label: current.claim.hostDisplayName,
          keyId: status.approval.deviceKeyId,
          credentialGeneration: status.approval.credentialGeneration,
          hostKeyFingerprint: current.claim.hostKeyFingerprint,
        },
      });
      if (signal.aborted) return;
      if (!connected) {
        setPhase({
          kind: "failed",
          message: t(
            "Pairing was approved on the computer, but connecting failed. Start pairing again.",
          ),
        });
        return;
      }
      setPhase({
        kind: "approved",
        message: t`Paired with ${current.claim.hostDisplayName}.`,
      });
      props.onPaired?.({
        hostId: status.approval.hostId,
        label: current.claim.hostDisplayName,
      });
    } catch (error) {
      keepPending(
        isRemotePairingFailure(error)
          ? error.message
          : t("Couldn't reach the computer yet. Still waiting for approval."),
        isRemotePairingFailure(error) && error.category === "rate-limited",
      );
    } finally {
      checking.current = false;
    }
  };

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      setAppActive(next === "active");
    });
    return () => subscription.remove();
  }, []);

  // Each check replaces the phase, which re-arms this timer; approval, failure
  // and unmount end the loop.
  useEffect(() => {
    if (phase.kind !== "pending" || !appActive) return;
    const timer = setTimeout(
      () => {
        void pollStatus(phase);
      },
      pairingPollDelayMs(phase.rateLimited === true ? "rate-limited" : "ok"),
    );
    return () => clearTimeout(timer);
  }, [phase, appActive]);

  const textField = (input: {
    readonly label: string;
    readonly icon: "key-outline" | "link-outline";
    readonly placeholder: string;
    readonly value: string;
    readonly onChangeText: (value: string) => void;
    readonly testID: string;
  }) => (
    <View style={styles.field}>
      <Text style={styles.label}>{input.label}</Text>
      <View style={styles.inputRow}>
        <Icon color={colors.textTertiary} name={input.icon} size={18} />
        <TextInput
          accessibilityLabel={input.label}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={input.onChangeText}
          placeholder={input.placeholder}
          placeholderTextColor={colors.textTertiary}
          style={styles.input}
          testID={input.testID}
          value={input.value}
        />
      </View>
    </View>
  );

  // Start pairing waits for something to send: an empty code otherwise fell
  // through to the link check and answered "must start with https://".
  const canStart =
    (showCode && pairingCode.trim().length > 0) || (showLink && linkInput.trim().length > 0);

  const fields = (
    <>
      <ListRow
        icon="qr-code-outline"
        label={phase.kind === "expired" ? t("Scan a new code") : t("Scan QR code")}
        labelTone={colors.accent}
        iconColor={colors.accent}
        onPress={() => setScanning(true)}
        testID="mobile-pairing-scan"
      />
      <ListRow
        icon="key-outline"
        label={MOBILE_COPY.pairEnterCode}
        expanded={showCode}
        onPress={() => setShowCode((open) => !open)}
        testID="mobile-pairing-enter-code"
        last={showCode}
      />
      {showCode
        ? textField({
            label: MOBILE_COPY.pairCodeLabel,
            icon: "key-outline",
            placeholder: MOBILE_COPY.pairCodePlaceholder,
            value: pairingCode,
            onChangeText: setPairingCode,
            testID: "mobile-pairing-code",
          })
        : null}
      <ListRow
        label={MOBILE_COPY.pairUseLink}
        icon="link-outline"
        last
        expanded={showLink}
        onPress={() => {
          setPairingCode((code) => pairingCodeAfterTogglingDetails(code, !showLink));
          setShowLink(!showLink);
        }}
        testID="mobile-pairing-use-link"
      />
      {showLink
        ? textField({
            label: MOBILE_COPY.pairLinkLabel,
            icon: "link-outline",
            placeholder: MOBILE_COPY.pairLinkPlaceholder,
            value: linkInput,
            onChangeText: setLinkInput,
            testID: "mobile-pairing-link",
          })
        : null}
      {showCode || showLink ? (
        <View style={styles.inset}>
          <ToolButton
            primary
            label={MOBILE_COPY.pairStart}
            disabled={!canStart}
            onPress={() => void startPairing()}
            testID="mobile-pairing-start"
          />
        </View>
      ) : null}
    </>
  );

  const scanner = (
    <PairingCodeScanner
      onClose={() => setScanning(false)}
      onPasteInstead={() => {
        setScanning(false);
        setShowCode(true);
      }}
      onScanned={(code) => {
        setScanning(false);
        setPairingCode(code);
        void startPairingFromCode(code);
      }}
      visible={scanning}
    />
  );

  const status = (
    <>
      {phase.kind === "pending" ? (
        <View style={styles.inset}>
          <Text style={styles.statusTitle}>{MOBILE_COPY.pairApproveTitle}</Text>
          <Text style={styles.statusBody} testID="mobile-pairing-scope">
            {[
              phase.claim.deviceLabel || defaultDeviceLabel,
              t("Choose access on the computer"),
              t`Request expires ${messageTime(phase.claim.expiresAt, new Date())}`,
            ].join(" · ")}
          </Text>
          <Text style={styles.statusBody}>{MOBILE_COPY.pairCompareHint}</Text>
          <Text style={styles.statusBody}>
            {t`Comparison code ${phase.claim.comparisonCode} · ${phase.claim.hostDisplayName}`}
          </Text>
          {phase.notice !== undefined ? (
            <Text style={styles.error} testID="mobile-pairing-notice">
              {tShared(phase.notice)}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <ToolButton
              primary
              label={MOBILE_COPY.pairCheckNow}
              onPress={() => void pollStatus(phase)}
              testID="mobile-pairing-poll"
            />
            <ToolButton
              label={t("Cancel and start over")}
              onPress={() => {
                lifetime.current.abort();
                lifetime.current = new AbortController();
                checking.current = false;
                setPhase({ kind: "idle" });
              }}
              testID="mobile-pairing-cancel"
            />
          </View>
        </View>
      ) : null}
      {phase.kind === "working" ? (
        <View style={styles.inset}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.statusBody}>{tShared(phase.message)}</Text>
        </View>
      ) : null}
      {phase.kind === "approved" ? (
        <Text style={[styles.inset, styles.success]} testID="mobile-pairing-approved">
          {tShared(phase.message)}
        </Text>
      ) : null}
    </>
  );

  // A refusal is shown above the fields it came from, with what was typed or
  // scanned still in them, so the person corrects the code rather than
  // starting over. A Try again step that rebuilt the fields used to lose it.
  const body = (
    <>
      {phase.kind === "expired" ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.inset, styles.error]}
          testID="mobile-pairing-expired"
        >
          {t`The code for ${phase.computer} expired. Create a new one on that computer.`}
        </Text>
      ) : null}
      {phase.kind === "failed" ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.inset, styles.error]}
          testID="mobile-pairing-failed"
        >
          {tShared(phase.message)}
        </Text>
      ) : null}
      {phase.kind === "idle" || phase.kind === "failed" || phase.kind === "expired" ? fields : null}
      {status}
    </>
  );

  // How to scan a code no longer applies once the computer is paired.
  return (
    <View testID="mobile-pairing-panel">
      <ListSection title={MOBILE_COPY.pairHostTitle}>
        {phase.kind === "idle" || phase.kind === "failed" || phase.kind === "expired" ? (
          <View style={styles.inset}>
            <Text style={styles.help}>{MOBILE_COPY.pairWhere}</Text>
          </View>
        ) : null}
        {body}
      </ListSection>
      {scanner}
    </View>
  );
}
