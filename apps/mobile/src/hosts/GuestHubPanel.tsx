import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import { ThemeSwitch } from "../ui/ThemeSwitch";
import {
  joinHubAsGuest,
  type GuestJoinRefusal,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import { mobilePinnedListenerTransport } from "../runtime/mobilePinnedListenerTransport";
import { MOBILE_PRODUCT_NAME } from "../copy";
import { mobileBuildVersion } from "../session/mobileBuildVersion";
import { fonts, useTheme } from "../../design-system";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
import { PairingCodeScanner } from "./PairingCodeScanner";
import type { MobileHostRegistry } from "./HostRegistry";
import {
  finishGuestJoin,
  withAbortSignal,
  type GuestHubState,
  type GuestHubStore,
  type GuestSpokeRefusal,
} from "./hubGuestFlow";
import type { PhoneUnlockKey, UnlockKeyIdentity } from "./ownerUnlockKey";
import { t, tShared } from "../language/translate";
import { messageTime } from "../ui/turnTime";

const POLL_MS = 3_000;

// Defined here because the shared copy file is owned elsewhere in this change.
const GUEST_JOIN_REFUSAL: Readonly<Record<GuestJoinRefusal, string>> = {
  "refused-code": t("That code was refused."),
  "invitation-expired": t("This invitation expired. Get a new code on the hub."),
  "hub-declined": t("The hub declined this phone."),
  "hub-refused-join": t("The hub refused this phone."),
  "hub-answer-invalid": t("The hub's answer did not check out, so nothing was saved."),
  "device-key-lost": t("This phone lost the key it paired with. Try again."),
  "hub-unreachable": t("Couldn't reach the hub. Check that you are on the same private network."),
};

export const NOT_ACCEPTED_COPY = t("Not accepted on that computer");

type GuestPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "working" }
  | {
      readonly kind: "comparing";
      readonly hubName: string;
      readonly comparisonCode: string;
      readonly expiresAt: string;
      readonly finish: () => ReturnType<Parameters<typeof finishGuestJoin>[0]["finish"]>;
      readonly attempt: AbortController;
      readonly unlock?: UnlockKeyIdentity;
      readonly notice?: string;
    }
  | {
      readonly kind: "joined";
      readonly state: GuestHubState;
      readonly unlock?: UnlockKeyIdentity;
    }
  | { readonly kind: "failed"; readonly message: string; readonly expired?: boolean };

export interface GuestHubPanelProps {
  readonly registry: MobileHostRegistry;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly guestHubStore: GuestHubStore;
  readonly removeHost: (hostId: string, expectedKeyId: string) => Promise<unknown>;
  readonly deviceLabel?: string;
  /** Present on a build that can hold an unlock key; without it the phone joins as a plain guest. */
  readonly unlockKey?: PhoneUnlockKey;
  /** Called once the spokes that admitted the phone are in the host list. */
  readonly onJoined: () => void;
}

/** Joins a hub as a guest with the hub's join code, then adds every spoke that admits the phone. */
export function GuestHubPanel(props: GuestHubPanelProps) {
  const { registry, deviceKeyStore, guestHubStore, removeHost, unlockKey, onJoined } = props;
  const { colors } = useTheme();
  const [code, setCode] = useState("");
  const [scanning, setScanning] = useState(false);
  const [asOwner, setAsOwner] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [phase, setPhase] = useState<GuestPhase>({ kind: "idle" });
  const deviceLabel = props.deviceLabel ?? t`${MOBILE_PRODUCT_NAME} Mobile`;
  const onJoinedRef = useRef(onJoined);
  onJoinedRef.current = onJoined;
  const activeCheck = useRef<AbortController | undefined>(undefined);
  const lifetime = useRef(new AbortController());
  const resetAttempt = useCallback(() => {
    lifetime.current.abort();
    activeCheck.current = undefined;
    const next = new AbortController();
    lifetime.current = next;
    return next;
  }, []);
  useEffect(() => {
    const current = new AbortController();
    lifetime.current = current;
    return () => {
      lifetime.current.abort();
      activeCheck.current = undefined;
    };
  }, []);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      setAppActive(next === "active");
    });
    return () => subscription.remove();
  }, []);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: { gap: mobileSpacing.md },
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
        input: {
          backgroundColor: colors.surfaceElevated,
          borderRadius: mobileRadii.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: 12,
          color: colors.textPrimary,
          fontSize: mobileTypography.body.fontSize,
        },
        button: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.accent,
          paddingVertical: mobileSpacing.sm,
          alignItems: "center",
          borderRadius: mobileRadii.pill,
        },
        buttonLabel: { color: colors.accent, fontWeight: "500" },
        link: { alignItems: "center", paddingVertical: mobileSpacing.xs },
        linkLabel: {
          color: colors.accent,
          fontWeight: "500",
          fontSize: mobileTypography.body.fontSize,
        },
        box: {
          gap: mobileSpacing.sm,
          padding: mobileSpacing.md,
          backgroundColor: colors.surface,
          borderRadius: mobileRadii.md,
        },
        boxTitle: { color: colors.textPrimary, fontWeight: "500" },
        body: { color: colors.textSecondary },
        mono: {
          color: colors.textSecondary,
          fontFamily: fonts.mono,
          fontSize: mobileTypography.micro.fontSize,
        },
        switchRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        },
        error: { color: colors.danger },
      }),
    [colors],
  );

  const begin = async (hubCode: string) => {
    const attempt = resetAttempt();
    const signal = attempt.signal;
    setPhase({ kind: "working" });
    let unlock: UnlockKeyIdentity | undefined;
    if (asOwner && unlockKey !== undefined) {
      try {
        unlock = await unlockKey.ensure();
      } catch {
        if (!signal.aborted) {
          setPhase({
            kind: "failed",
            message: t(
              "Couldn't create the owner unlock key in this phone's secure storage. Check that Face ID, a fingerprint, or a device passcode is enabled and try again.",
            ),
          });
        }
        return;
      }
      if (signal.aborted) return;
    }
    try {
      const started = await joinHubAsGuest({
        code: hubCode,
        deviceLabel,
        transport: withAbortSignal(mobilePinnedListenerTransport, signal),
        webBuildVersion: mobileBuildVersion(),
        deviceKeyStore,
        ...(unlock === undefined ? {} : { ownerUnlockPublicKey: unlock.publicKey }),
      });
      if (signal.aborted) return;
      if (started.status !== "awaiting-approval") {
        setPhase({ kind: "failed", message: started.message });
        return;
      }
      setPhase({
        kind: "comparing",
        hubName: started.hubName,
        comparisonCode: started.comparisonCode,
        expiresAt: started.expiresAt,
        finish: started.finish,
        attempt,
        ...(unlock === undefined ? {} : { unlock }),
      });
    } catch {
      if (!signal.aborted) setPhase({ kind: "failed", message: t("Couldn't reach the hub.") });
    }
  };

  const check = useCallback(
    async (current: Extract<GuestPhase, { kind: "comparing" }>) => {
      const attempt = current.attempt;
      const signal = attempt.signal;
      if (signal.aborted || activeCheck.current === attempt) return;
      activeCheck.current = attempt;
      try {
        const outcome = await finishGuestJoin({
          finish: current.finish,
          deviceLabel,
          owner: current.unlock !== undefined,
          store: guestHubStore,
          transport: mobilePinnedListenerTransport,
          deviceKeyStore,
          registry,
          removeHost,
          signal,
        });
        if (signal.aborted || outcome.status === "canceled") return;
        if (outcome.status === "waiting") {
          const { notice: _cleared, ...base } = current;
          setPhase({ ...base });
          return;
        }
        if (outcome.status === "refused") {
          const expired = outcome.kind === "invitation-expired";
          if (expired) setCode("");
          setPhase({ kind: "failed", message: GUEST_JOIN_REFUSAL[outcome.kind], expired });
          return;
        }
        setPhase({
          kind: "joined",
          state: outcome.state,
          ...(current.unlock === undefined ? {} : { unlock: current.unlock }),
        });
        onJoinedRef.current();
      } catch {
        if (!signal.aborted) {
          setPhase({
            ...current,
            notice: t("Couldn't reach the hub yet. Still waiting for approval."),
          });
        }
      } finally {
        if (activeCheck.current === attempt) activeCheck.current = undefined;
      }
    },
    [deviceKeyStore, deviceLabel, guestHubStore, registry, removeHost],
  );

  // Each check that finds the hub still waiting replaces the phase, which re-arms this timer.
  // Polling pauses while the app is backgrounded and resumes when active.
  useEffect(() => {
    if (phase.kind !== "comparing" || !appActive) return;
    const timer = setTimeout(() => void check(phase), POLL_MS);
    return () => clearTimeout(timer);
  }, [phase, appActive, check]);

  return (
    <View style={styles.panel} testID="mobile-guest-hub-panel">
      <Text style={styles.title}>{t("Join a hub as a guest")}</Text>
      {phase.kind === "idle" ? (
        <>
          <Text style={styles.help}>
            {t(
              "A guest runs no agents. Each computer on the hub decides whether to let this phone in. Paste or scan the hub's join code.",
            )}
          </Text>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setCode}
            placeholder={t("Hub join code")}
            placeholderTextColor={colors.textTertiary}
            style={styles.input}
            testID="mobile-guest-hub-code"
            value={code}
          />
          {props.unlockKey === undefined ? null : (
            <View style={styles.switchRow}>
              <Text style={styles.body}>{t("This is an owner code")}</Text>
              <ThemeSwitch
                accessibilityLabel={t("This is an owner code")}
                onValueChange={setAsOwner}
                testID="mobile-guest-hub-owner"
                value={asOwner}
              />
            </View>
          )}
          {props.unlockKey !== undefined && asOwner ? (
            <Text style={styles.help}>
              {t(
                "The phone makes an unlock key. Its private half stays in this phone's secure storage and opens only after Face ID, a fingerprint, or your passcode.",
              )}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => setScanning(true)}
            style={styles.button}
            testID="mobile-guest-hub-scan"
          >
            <Text style={styles.buttonLabel}>{t("Scan the hub's QR code")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={code.trim().length === 0}
            onPress={() => void begin(code.trim())}
            style={styles.button}
            testID="mobile-guest-hub-start"
          >
            <Text style={styles.buttonLabel}>{t("Join the hub")}</Text>
          </Pressable>
        </>
      ) : null}
      {phase.kind === "working" ? (
        <View style={styles.box}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.body}>{t("Contacting the hub…")}</Text>
        </View>
      ) : null}
      {phase.kind === "comparing" ? (
        <View style={styles.box} testID="mobile-guest-hub-comparing">
          <Text style={styles.boxTitle}>{t("Approve on the hub")}</Text>
          <Text style={styles.body}>
            {[
              deviceLabel,
              phase.unlock === undefined
                ? t("Guest access requested")
                : t("Owner access requested"),
              t`Invitation expires ${messageTime(phase.expiresAt, new Date())}`,
            ].join(" · ")}
          </Text>
          <Text
            style={styles.body}
          >{t`Comparison code ${phase.comparisonCode} · ${phase.hubName}. Approve only if the hub shows the same code.`}</Text>
          {phase.notice === undefined ? null : (
            <Text style={styles.error} testID="mobile-guest-hub-notice">
              {tShared(phase.notice)}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              resetAttempt();
              setPhase({ kind: "idle" });
            }}
            style={styles.link}
            testID="mobile-guest-hub-cancel"
          >
            <Text style={styles.linkLabel}>{t("Cancel and start over")}</Text>
          </Pressable>
        </View>
      ) : null}
      {phase.kind === "joined" ? (
        <View style={styles.box} testID="mobile-guest-hub-joined">
          <Text style={styles.boxTitle}>{t("Joined the hub")}</Text>
          <Text style={styles.body}>
            {phase.state.spokes.length === 1
              ? t("1 computer let this phone in.")
              : t`${phase.state.spokes.length} computers let this phone in.`}
          </Text>
          <GuestHubRefusals refused={phase.state.notAccepted} />
          {phase.unlock === undefined ? null : (
            <View testID="mobile-guest-hub-unlock-key">
              <Text style={styles.help}>
                {t(
                  "The hub passes this phone's unlock key to each computer. Its person confirms the phone there by name and fingerprint, so there is nothing to copy.",
                )}
              </Text>
              <Text selectable style={styles.mono}>
                {phase.unlock.fingerprint}
              </Text>
            </View>
          )}
        </View>
      ) : null}
      {phase.kind === "failed" ? (
        <View style={styles.box}>
          <Text style={styles.error} testID="mobile-guest-hub-failed">
            {tShared(phase.message)}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => setPhase({ kind: "idle" })}
            style={styles.button}
            testID="mobile-guest-hub-retry"
          >
            <Text style={styles.buttonLabel}>
              {phase.expired ? t("Use a new code") : t("Try again")}
            </Text>
          </Pressable>
        </View>
      ) : null}
      <PairingCodeScanner
        onClose={() => setScanning(false)}
        // The join code field is always shown here, so closing the sheet is enough.
        onPasteInstead={() => setScanning(false)}
        onScanned={(scanned) => {
          setScanning(false);
          setCode(scanned);
          void begin(scanned);
        }}
        visible={scanning}
      />
    </View>
  );
}

/** Spokes that refused the phone: named, with no action. */
export function GuestHubRefusals(props: { readonly refused: ReadonlyArray<GuestSpokeRefusal> }) {
  const { colors } = useTheme();
  if (props.refused.length === 0) return null;
  return (
    <View testID="mobile-guest-hub-refusals">
      {props.refused.map((spoke) => (
        <Text
          key={spoke.memberId}
          style={{
            color: colors.textSecondary,
            fontSize: mobileTypography.caption.fontSize,
            paddingVertical: mobileSpacing.xs,
          }}
        >
          {spoke.name} · {tShared(NOT_ACCEPTED_COPY)}
        </Text>
      ))}
    </View>
  );
}
