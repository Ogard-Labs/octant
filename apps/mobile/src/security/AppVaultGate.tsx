import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../ui/Text";
import { Icon } from "../ui/Icon";
import { radii, space, typography, useTheme } from "../../design-system";
import { WelcomeReturnLink } from "../demo/MobileEntryGate";
import { showsColumns } from "../navigation/columns";
import { unlockAppVault, type AppVaultUnlockResult, type DeviceAuthenticator } from "./AppVault";
import {
  createUnlockAttemptGuard,
  resolveUnlockCompletion,
  shouldPreserveVaultForAppState,
  shouldSuppressAutoUnlockAfterPrompt,
  type UnlockAppState,
} from "./unlockAttemptGuard";
import { isMobileHighRiskPromptActive } from "./mobileAuthPromptState";

const UNLOCK_MESSAGE = "Unlock to open Octant.";

export function AppVaultGate(props: {
  readonly authenticator: DeviceAuthenticator;
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  const wide = showsColumns(useWindowDimensions().width);
  const [state, setState] = useState<"locked" | "unlocking" | "unlocked">("locked");
  const [message, setMessage] = useState(UNLOCK_MESSAGE);
  const unlockGuard = useRef(createUnlockAttemptGuard()).current;
  const unlockInFlight = useRef(false);
  const suppressNextActiveUnlock = useRef(false);

  const pendingCompletion = useRef<
    { readonly attempt: number; readonly result: AppVaultUnlockResult } | undefined
  >(undefined);

  const completeUnlock = useCallback(
    (attempt: number, result: AppVaultUnlockResult, appState: UnlockAppState) => {
      const completion = resolveUnlockCompletion({
        appState,
        attemptCurrent: unlockGuard.isCurrent(attempt),
        resultStatus: result.status,
      });
      if (completion === "ignore") return;
      if (completion === "defer") {
        // iOS may resolve Face ID before emitting the active transition that dismisses it.
        pendingCompletion.current = { attempt, result };
        return;
      }
      if (completion === "unlock") {
        setState("unlocked");
        return;
      }
      setMessage(result.status === "locked" ? result.reason : UNLOCK_MESSAGE);
      setState("locked");
    },
    [unlockGuard],
  );

  const unlock = useCallback(async () => {
    const attempt = unlockGuard.begin();
    pendingCompletion.current = undefined;
    unlockInFlight.current = true;
    setState("unlocking");
    try {
      const result = await unlockAppVault(props.authenticator);
      completeUnlock(attempt, result, AppState.currentState ?? null);
    } finally {
      unlockInFlight.current = false;
    }
  }, [props.authenticator, completeUnlock, unlockGuard]);

  useEffect(() => {
    void unlock();
  }, [unlock]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        const pending = pendingCompletion.current;
        if (pending !== undefined) {
          pendingCompletion.current = undefined;
          suppressNextActiveUnlock.current = false;
          completeUnlock(pending.attempt, pending.result, next);
          return;
        }
        if (suppressNextActiveUnlock.current) {
          suppressNextActiveUnlock.current = false;
          return;
        }
        if (unlockInFlight.current) return;
        void unlock();
        return;
      }
      if (
        shouldPreserveVaultForAppState({
          nextState: next,
          highRiskPromptInFlight: isMobileHighRiskPromptActive(),
          vaultUnlockInFlight: unlockInFlight.current,
        })
      ) {
        suppressNextActiveUnlock.current = true;
        return;
      }
      suppressNextActiveUnlock.current = shouldSuppressAutoUnlockAfterPrompt(
        unlockInFlight.current,
      );
      pendingCompletion.current = undefined;
      unlockGuard.invalidate();
      setMessage(UNLOCK_MESSAGE);
      setState("locked");
    });
    return () => {
      pendingCompletion.current = undefined;
      unlockGuard.invalidate();
      subscription.remove();
    };
  }, [unlock, unlockGuard, completeUnlock]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        // The system lock screen's shape: a centred lock, a title and one
        // sentence, and the unlock action at the bottom within thumb reach.
        // It scrolls, so at the largest text sizes the actions below the
        // sentence stay reachable instead of falling off the screen.
        shell: {
          flexGrow: 1,
          justifyContent: wide ? "center" : "space-between",
          gap: wide ? space.xl : 0,
          paddingHorizontal: space.lg,
          paddingTop: wide ? space.xl : space.xxl * 2,
          paddingBottom: space.xl,
          backgroundColor: colors.canvas,
        },
        intro: {
          alignItems: "center",
          gap: space.md,
          width: "100%",
          maxWidth: 420,
          alignSelf: "center",
        },
        title: {
          color: colors.textPrimary,
          fontSize: typography.large.fontSize,
          fontWeight: "700",
          letterSpacing: -0.7,
          textAlign: "center",
        },
        body: {
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
          lineHeight: 24,
          textAlign: "center",
        },
        actions: { gap: space.sm, width: "100%", maxWidth: 420, alignSelf: "center" },
        // A minimum height, so the label can wrap at the largest text sizes.
        button: {
          alignItems: "center",
          justifyContent: "center",
          minHeight: 50,
          borderRadius: radii.md,
          backgroundColor: colors.accent,
          paddingHorizontal: space.lg,
          paddingVertical: space.sm,
        },
        buttonLabel: {
          color: colors.sendLabel,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
          textAlign: "center",
        },
      }),
    [colors, wide],
  );

  if (state === "unlocked") return props.children;

  return (
    <ScrollView contentContainerStyle={styles.shell} testID="mobile-vault-locked">
      <View style={styles.intro}>
        <Icon color={colors.accent} name="lock-closed" size={44} />
        <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.title}>
          Unlock Octant
        </Text>
        <Text selectable style={styles.body}>
          {message}
        </Text>
      </View>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={state === "unlocking"}
          onPress={() => void unlock()}
          style={styles.button}
          testID="mobile-vault-unlock"
        >
          {state === "unlocking" ? (
            <ActivityIndicator color={colors.sendLabel} />
          ) : (
            <Text style={styles.buttonLabel}>Unlock</Text>
          )}
        </Pressable>
        <WelcomeReturnLink testID="mobile-vault-welcome-return" />
      </View>
    </ScrollView>
  );
}
