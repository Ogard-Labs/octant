import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { Text } from "../ui/Text";
import { Icon } from "../ui/Icon";
import { radii, space, typography, useTheme } from "../../design-system";
import { WelcomeReturnLink } from "../demo/MobileEntryGate";
import { showsColumns } from "../navigation/columns";
import { AppLockDelayContext, useAppLockDelay } from "./appLockDelay";
import {
  canResumeAppVault,
  unlockAppVault,
  type AppVaultUnlockResult,
  type DeviceAuthenticator,
} from "./AppVault";
import {
  createUnlockAttemptGuard,
  resolveUnlockCompletion,
  type UnlockAppState,
} from "./unlockAttemptGuard";
import { isMobileHighRiskPromptActive } from "./mobileAuthPromptState";
import { t, tShared } from "../language/translate";

const UNLOCK_MESSAGE = t("Unlock to open Octant.");
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function AppVaultGate(props: {
  readonly authenticator: DeviceAuthenticator;
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  const wide = showsColumns(useWindowDimensions().width);
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const [state, setState] = useState<"locked" | "unlocking" | "unlocked" | "away">("locked");
  const [message, setMessage] = useState(UNLOCK_MESSAGE);
  const { active: lockDelay, setting } = useAppLockDelay();
  const unlockGuard = useRef(createUnlockAttemptGuard()).current;
  const unlockInFlight = useRef(false);
  // Lifecycle events can arrive together before React commits a new screen.
  const authenticated = useRef(false);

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
        authenticated.current = true;
        setState("unlocked");
        return;
      }
      setMessage(result.status === "locked" ? result.reason : UNLOCK_MESSAGE);
      setState("locked");
    },
    [unlockGuard],
  );

  const unlock = useCallback(
    async (awayMs?: number) => {
      if (unlockInFlight.current) return;
      const attempt = unlockGuard.begin();
      pendingCompletion.current = undefined;
      unlockInFlight.current = true;
      authenticated.current = false;
      const delay = lockDelay.current;
      setState(canResumeAppVault(awayMs, delay) ? "away" : "unlocking");
      try {
        const result = await unlockAppVault(props.authenticator, awayMs, delay);
        completeUnlock(attempt, result, AppState.currentState ?? null);
      } finally {
        if (unlockGuard.isCurrent(attempt)) unlockInFlight.current = false;
      }
    },
    [props.authenticator, completeUnlock, unlockGuard, lockDelay],
  );

  useEffect(() => {
    // Ask once at launch or after a real lock. iOS can become inactive for
    // a screenshot or a system prompt without ever entering the background.
    let backgroundedAt: number | undefined;
    let onReturn: "prompt" | "manual" | undefined;
    if (AppState.currentState === "active") void unlock();
    else onReturn = "prompt";
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "inactive") return;
      if (next === "active") {
        // A suspended process may not run timers. Check elapsed time before
        // remounting anything, and fail closed if the clock moved backwards.
        const elapsed = backgroundedAt === undefined ? undefined : Date.now() - backgroundedAt;
        backgroundedAt = undefined;
        const prompt = onReturn === "prompt";
        onReturn = undefined;
        const pending = pendingCompletion.current;
        if (pending !== undefined) {
          pendingCompletion.current = undefined;
          completeUnlock(pending.attempt, pending.result, next);
        } else if (prompt) {
          if (isMobileHighRiskPromptActive()) setState("locked");
          else void unlock(elapsed);
        }
        return;
      }
      // Always disconnect while away. Only a fully open vault can resume,
      // and repeated background notifications cannot extend the window.
      if (next !== "background" || isMobileHighRiskPromptActive()) {
        backgroundedAt = undefined;
      } else if (authenticated.current) {
        backgroundedAt = Date.now();
      }
      authenticated.current = false;
      // An interrupted prompt needs an explicit retry. A late success
      // cannot unlock the next session.
      onReturn ??= unlockInFlight.current ? "manual" : "prompt";
      pendingCompletion.current = undefined;
      unlockGuard.invalidate();
      unlockInFlight.current = false;
      setMessage(UNLOCK_MESSAGE);
      setState(backgroundedAt === undefined ? "locked" : "away");
    });
    return () => {
      pendingCompletion.current = undefined;
      unlockGuard.invalidate();
      unlockInFlight.current = false;
      subscription.remove();
    };
  }, [unlock, unlockGuard, completeUnlock]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        cover: { flex: 1, backgroundColor: colors.canvas },
        // The system lock screen's shape: a centred lock, a title and one
        // sentence, and the unlock action at the bottom within thumb reach.
        // It scrolls, so at the largest text sizes the actions below the
        // sentence stay reachable instead of falling off the screen.
        shell: {
          flexGrow: 1,
          justifyContent: wide ? "center" : "space-between",
          gap: wide ? space.xl : 0,
          paddingLeft: Math.max(space.lg, insets.left + space.md),
          paddingRight: Math.max(space.lg, insets.right + space.md),
          paddingTop: wide ? Math.max(space.xl, insets.top + space.md) : insets.top + space.xxl * 2,
          paddingBottom: Math.max(space.xl, insets.bottom + space.md),
          backgroundColor: colors.canvas,
        },
        intro: {
          alignItems: "center",
          gap: space.md,
          width: "100%",
          maxWidth: 420,
          alignSelf: "center",
        },
        emblem: {
          width: 72,
          height: 72,
          borderRadius: radii.pill,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
        },
        title: {
          color: colors.textStrong,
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
          backgroundColor: colors.send,
          paddingHorizontal: space.lg,
          paddingVertical: space.sm,
        },
        buttonPressed: { opacity: 0.82 },
        buttonLabel: {
          color: colors.sendLabel,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
          textAlign: "center",
        },
      }),
    [colors, insets.bottom, insets.left, insets.right, insets.top, wide],
  );

  if (state === "unlocked") {
    return <AppLockDelayContext value={setting}>{props.children}</AppLockDelayContext>;
  }
  if (state === "away") return <View style={styles.cover} />;

  return (
    <ScrollView contentContainerStyle={styles.shell} testID="mobile-vault-locked">
      <View style={styles.intro}>
        <View style={styles.emblem}>
          <Icon color={colors.accent} name="lock-closed" size={34} />
        </View>
        <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.title}>
          {t("Unlock Octant")}
        </Text>
        <Text selectable style={styles.body}>
          {tShared(message)}
        </Text>
      </View>
      <View style={styles.actions}>
        <Pressable
          accessibilityLabel={t("Unlock Octant")}
          accessibilityRole="button"
          accessibilityState={{ busy: state === "unlocking", disabled: state === "unlocking" }}
          disabled={state === "unlocking"}
          onPress={() => void unlock()}
          style={({ pressed }) => [
            styles.button,
            pressed && state !== "unlocking" ? styles.buttonPressed : null,
          ]}
          testID="mobile-vault-unlock"
        >
          {state === "unlocking" ? (
            <ActivityIndicator color={colors.sendLabel} />
          ) : (
            <Text style={styles.buttonLabel}>{t("Unlock")}</Text>
          )}
        </Pressable>
        <WelcomeReturnLink testID="mobile-vault-welcome-return" />
      </View>
    </ScrollView>
  );
}
