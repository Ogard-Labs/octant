import { mobileRemoteFetch } from "../runtime/mobileRemoteFetch";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, AppState, Platform, Pressable, StyleSheet, View } from "react-native";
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
import { useTheme } from "../../design-system";
import { LiquidGlassSurface } from "../ui/LiquidGlassSurface";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
import { finishLiveMobilePairing } from "../session/mobileSessionLifecycle";
import type { MobileHostRegistry } from "./HostRegistry";
import { t, tShared } from "../language/translate";

export interface PairedHost {
  readonly hostId: string;
  readonly origin: string;
  readonly label: string;
}

export interface PairingPanelProps {
  readonly registry: MobileHostRegistry;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly bridge: RemoteSessionBridge;
  readonly deviceLabel?: string;
  readonly onPaired?: () => void;
  /**
   * Runs once the computer is connected, before the notifications step is
   * shown, so that step can reach the new computer; `onPaired` still waits for
   * Continue.
   */
  readonly onApproved?: () => void;
  /**
   * What to offer for notifications once a computer is paired. Absent in a
   * build that cannot receive push, so pairing then ends as it always did.
   * The step is optional: Continue skips it.
   */
  readonly notificationStep?: (paired: PairedHost) => ReactNode;
  /** Focused mockup layout (headline + card). Default true. */
  readonly focused?: boolean;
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
  | { readonly kind: "approved"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

export function PairingPanel(props: PairingPanelProps) {
  const { colors } = useTheme();
  const focused = props.focused !== false;
  const [pairingCode, setPairingCode] = useState("");
  const [paired, setPaired] = useState<PairedHost>();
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
        panel: { gap: mobileSpacing.md },
        headline: {
          color: colors.textStrong,
          fontSize: mobileTypography.large.fontSize,
          fontWeight: "500",
          letterSpacing: -0.3,
        },
        subhead: {
          color: colors.textSecondary,
          fontSize: mobileTypography.body.fontSize,
          lineHeight: 20,
          marginBottom: mobileSpacing.sm,
        },
        title: {
          color: colors.textStrong,
          fontSize: mobileTypography.title.fontSize,
          fontWeight: mobileTypography.title.fontWeight,
        },
        help: {
          color: colors.textSecondary,
          fontSize: mobileTypography.caption.fontSize,
          lineHeight: 18,
        },
        card: {
          padding: mobileSpacing.md,
          gap: mobileSpacing.md,
        },
        field: { gap: 6 },
        label: {
          color: colors.textSecondary,
          fontSize: mobileTypography.caption.fontSize,
          fontWeight: "500",
        },
        inputRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.sm,
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          borderRadius: mobileRadii.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: 12,
        },
        input: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: mobileTypography.body.fontSize,
          padding: 0,
        },
        button: {
          backgroundColor: colors.send,
          minHeight: 48,
          paddingVertical: 13,
          paddingHorizontal: mobileSpacing.md,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: mobileRadii.md,
        },
        buttonLabel: {
          color: colors.sendLabel,
          fontWeight: "600",
          fontSize: mobileTypography.body.fontSize,
          textAlign: "center",
        },
        buttonDisabled: { opacity: 0.4 },
        buttonSecondary: {
          marginTop: mobileSpacing.sm,
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          minHeight: 46,
          paddingVertical: 12,
          paddingHorizontal: mobileSpacing.md,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: mobileRadii.md,
        },
        buttonSecondaryLabel: {
          color: colors.textPrimary,
          fontWeight: "600",
        },
        link: { alignItems: "center", paddingVertical: mobileSpacing.xs },
        linkLabel: {
          color: colors.accent,
          fontWeight: "500",
          fontSize: mobileTypography.body.fontSize,
        },
        linkLabelSmall: {
          color: colors.accent,
          fontSize: mobileTypography.caption.fontSize,
        },
        statusBox: {
          gap: mobileSpacing.sm,
          padding: mobileSpacing.md,
          backgroundColor: colors.surface,
          borderRadius: mobileRadii.md,
        },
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
      props.onApproved?.();
      // The list waits behind the notifications step, so the choice is made
      // where the person already is rather than found later in Settings.
      if (props.notificationStep === undefined) props.onPaired?.();
      else
        setPaired({
          hostId: status.approval.hostId,
          origin: status.approval.origin,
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
      <Pressable
        accessibilityRole="button"
        onPress={() => setScanning(true)}
        style={styles.button}
        testID="mobile-pairing-scan"
      >
        <Text style={styles.buttonLabel}>{t("Scan QR code")}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => setShowCode((open) => !open)}
        style={styles.link}
        testID="mobile-pairing-enter-code"
      >
        <Text style={styles.linkLabel}>{MOBILE_COPY.pairEnterCode}</Text>
      </Pressable>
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
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setPairingCode((code) => pairingCodeAfterTogglingDetails(code, !showLink));
          setShowLink(!showLink);
        }}
        style={styles.link}
        testID="mobile-pairing-use-link"
      >
        <Text style={styles.linkLabelSmall}>{MOBILE_COPY.pairUseLink}</Text>
      </Pressable>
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
        <Pressable
          accessibilityRole="button"
          disabled={!canStart}
          onPress={() => {
            void startPairing();
          }}
          style={[styles.buttonSecondary, canStart ? null : styles.buttonDisabled]}
          testID="mobile-pairing-start"
        >
          <Text style={styles.buttonSecondaryLabel}>{MOBILE_COPY.pairStart}</Text>
        </Pressable>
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
        <View style={styles.statusBox}>
          <Text style={styles.statusTitle}>{MOBILE_COPY.pairApproveTitle}</Text>
          <Text style={styles.statusBody}>{MOBILE_COPY.pairCompareHint}</Text>
          <Text style={styles.statusBody}>
            {t`Comparison code ${phase.claim.comparisonCode} · ${phase.claim.hostDisplayName}`}
          </Text>
          {phase.notice !== undefined ? (
            <Text style={styles.error} testID="mobile-pairing-notice">
              {tShared(phase.notice)}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void pollStatus(phase);
            }}
            style={styles.buttonSecondary}
            testID="mobile-pairing-poll"
          >
            <Text style={styles.buttonSecondaryLabel}>{MOBILE_COPY.pairCheckNow}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              lifetime.current.abort();
              lifetime.current = new AbortController();
              checking.current = false;
              setPhase({ kind: "idle" });
            }}
            style={styles.link}
            testID="mobile-pairing-cancel"
          >
            <Text style={styles.linkLabel}>{t("Cancel and start over")}</Text>
          </Pressable>
        </View>
      ) : null}
      {phase.kind === "working" ? (
        <View style={styles.statusBox}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.statusBody}>{tShared(phase.message)}</Text>
        </View>
      ) : null}
      {phase.kind === "approved" ? (
        <Text style={styles.success} testID="mobile-pairing-approved">
          {tShared(phase.message)}
        </Text>
      ) : null}
      {phase.kind === "approved" && paired !== undefined && props.notificationStep !== undefined ? (
        <PairedNotificationsStep label={paired.label} onDone={() => props.onPaired?.()}>
          {props.notificationStep(paired)}
        </PairedNotificationsStep>
      ) : null}
    </>
  );

  // A refusal is shown above the fields it came from, with what was typed or
  // scanned still in them, so the person corrects the code rather than
  // starting over. A Try again step that rebuilt the fields used to lose it.
  const body = (
    <>
      {phase.kind === "failed" ? (
        <Text accessibilityLiveRegion="polite" style={styles.error} testID="mobile-pairing-failed">
          {tShared(phase.message)}
        </Text>
      ) : null}
      {phase.kind === "idle" || phase.kind === "failed" ? fields : null}
      {status}
    </>
  );

  // How to scan a code no longer applies once the computer is paired and the
  // notifications step shows under "Paired with ...".
  const showWhere = phase.kind !== "approved";
  return (
    <View style={styles.panel} testID="mobile-pairing-panel">
      {focused ? (
        <>
          <Text style={styles.headline}>{MOBILE_COPY.pairHostHeadline}</Text>
          {showWhere ? <Text style={styles.subhead}>{MOBILE_COPY.pairWhere}</Text> : null}
          <LiquidGlassSurface contentStyle={styles.card} radius={mobileRadii.lg}>
            {body}
          </LiquidGlassSurface>
        </>
      ) : (
        <>
          <Text style={styles.title}>{MOBILE_COPY.pairHostTitle}</Text>
          {showWhere ? <Text style={styles.help}>{MOBILE_COPY.pairWhere}</Text> : null}
          {body}
        </>
      )}
      {scanner}
    </View>
  );
}

/** The optional notifications step shown under "Paired with ...", skipped with Continue. */
export function PairedNotificationsStep(props: {
  readonly label: string;
  readonly onDone: () => void;
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: mobileSpacing.md }} testID="mobile-pairing-notifications">
      <Text style={{ color: colors.textSecondary, fontSize: mobileTypography.body.fontSize }}>
        {t`Want to hear from ${props.label} when a thread finishes or needs you?`}
      </Text>
      {props.children}
      {/* Centred like the panel's other text actions, and as tall as a tap
          target: the bare label measured 18 px. */}
      <Pressable
        accessibilityRole="button"
        onPress={props.onDone}
        style={{ alignItems: "center", justifyContent: "center", minHeight: 44 }}
        testID="mobile-pairing-notifications-continue"
      >
        <Text
          style={{
            color: colors.accent,
            fontSize: mobileTypography.body.fontSize,
            fontWeight: "500",
          }}
        >
          {t("Continue")}
        </Text>
      </Pressable>
    </View>
  );
}
