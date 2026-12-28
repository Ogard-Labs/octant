import { useContext, useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import {
  decideScreenshotPrivacyMode,
  evaluateDeviceIntegrityHeuristic,
  presentStaleHostSecurity,
  type DeviceIntegrityPresentation,
  type HostSessionHealthKind,
  type ScreenshotPrivacyDecision,
  type ScreenshotPrivacyMode,
  type StaleHostSecurityPresentation,
} from "@octant/domain";
import { MOBILE_COPY } from "../copy";
import { ChoicePill } from "../ui/ChoicePill";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { space, typography, useTheme } from "../../design-system";
import { APP_LOCK_DELAYS, AppLockDelayContext } from "./appLockDelay";
import type { MobileDeviceIntegrityPort } from "./deviceIntegrityPort";
import {
  describeKeyStorageProtection,
  type KeyStorageProtection,
  type MobileKeyStorageProtectionPort,
} from "./keyStorageProtectionPort";
import {
  describeScreenshotProtection,
  type MobileScreenshotPrivacyPort,
} from "./screenshotPrivacyPort";
import { t, tShared } from "../language/translate";

export interface PrivacySecurityPanelProps {
  readonly hostHealth: HostSessionHealthKind;
  readonly integrity: MobileDeviceIntegrityPort;
  readonly keyStorage: MobileKeyStorageProtectionPort;
  readonly screenshotPrivacy: MobileScreenshotPrivacyPort;
}

export function PrivacySecurityPanel(props: PrivacySecurityPanelProps) {
  const { colors } = useTheme();
  const lockDelay = useContext(AppLockDelayContext);
  const [busy, setBusy] = useState(false);
  const [integrityView, setIntegrityView] = useState<DeviceIntegrityPresentation>();
  const [keyStorage, setKeyStorage] = useState<KeyStorageProtection>();
  const [privacyDecision, setPrivacyDecision] = useState<ScreenshotPrivacyDecision>();
  const [nativeApply, setNativeApply] = useState<"applied" | "unavailable" | undefined>();
  const [staleView, setStaleView] = useState<StaleHostSecurityPresentation>(() =>
    presentStaleHostSecurity(props.hostHealth),
  );
  const [message, setMessage] = useState<string | undefined>();

  useEffect(() => {
    setStaleView(presentStaleHostSecurity(props.hostHealth));
  }, [props.hostHealth]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const signal = await props.integrity.probe();
      if (cancelled) return;
      setIntegrityView(evaluateDeviceIntegrityHeuristic(signal));
      const protection = await props.keyStorage.probe();
      if (cancelled) return;
      setKeyStorage(protection);
      const mode = await props.screenshotPrivacy.getMode();
      if (cancelled) return;
      setPrivacyDecision(decideScreenshotPrivacyMode(mode));
    })();
    return () => {
      cancelled = true;
    };
  }, [props.integrity, props.keyStorage, props.screenshotPrivacy]);

  const setMode = async (mode: ScreenshotPrivacyMode) => {
    if (!props.screenshotPrivacy.available) return;
    setBusy(true);
    setMessage(undefined);
    setNativeApply(undefined);
    try {
      await props.screenshotPrivacy.setMode(mode);
      const decision = decideScreenshotPrivacyMode(mode);
      setPrivacyDecision(decision);
      const applied = await props.screenshotPrivacy.apply(mode);
      setNativeApply(applied);
    } catch (cause) {
      setMessage(
        cause instanceof Error ? cause.message : t("Could not update screenshot privacy."),
      );
    } finally {
      setBusy(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        message: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          paddingHorizontal: space.xl,
          marginTop: -space.sm,
          marginBottom: space.md,
        },
      }),
    [colors],
  );
  const mode = privacyDecision?.mode;
  const applied = !busy && nativeApply !== "unavailable" && message === undefined;

  return (
    <View testID="mobile-privacy-security-panel">
      <ListSection
        footer={MOBILE_COPY.privacySecurityHelp}
        title={MOBILE_COPY.privacySecurityTitle}
      >
        {integrityView !== undefined ? (
          <ListNote
            // A caution that asks nothing: the warning glyph sets it apart, not amber.
            {...(integrityView.severity === "soft-warn"
              ? { icon: "warning-outline" as const }
              : {})}
            testID="mobile-integrity-status"
            text={tShared(integrityView.message)}
          />
        ) : null}
        {keyStorage !== undefined ? (
          <ListNote
            testID="mobile-key-storage-status"
            text={describeKeyStorageProtection(keyStorage, props.keyStorage.vault)}
          />
        ) : null}
        <ListNote last testID="mobile-stale-security-status" text={tShared(staleView.message)} />
      </ListSection>

      {lockDelay ? (
        <ListSection
          title={t("App lock")}
          footer={
            lockDelay.message ??
            t(
              "Choose how soon Octant locks when you switch apps. The same delay can apply when you lock your device.",
            )
          }
        >
          <ChoicePill
            look="setting"
            title={t("Lock after")}
            options={APP_LOCK_DELAYS}
            selected={lockDelay.selected}
            onSelect={lockDelay.choose}
            testID="mobile-lock-delay"
          />
        </ListSection>
      ) : null}

      <ListSection
        footer={
          props.screenshotPrivacy.available && applied && mode !== "hide-in-recents"
            ? privacyDecision === undefined
              ? MOBILE_COPY.screenshotPrivacyHint
              : tShared(privacyDecision.summary)
            : undefined
        }
        title={t("Screenshot privacy")}
      >
        {props.screenshotPrivacy.available ? (
          <>
            {applied && props.screenshotPrivacy.coverage !== "none" && mode !== "standard" ? (
              <ListNote
                testID="mobile-screenshot-coverage"
                text={describeScreenshotProtection(props.screenshotPrivacy.coverage)}
              />
            ) : null}
            <ListRow
              accessory={mode === "hide-in-recents" ? "check" : "none"}
              label={t("Hide in recents")}
              onPress={busy ? undefined : () => void setMode("hide-in-recents")}
              testID="mobile-screenshot-hide-recents"
            />
            <ListRow
              accessory={mode === "standard" ? "check" : "none"}
              label={t("Use standard capture")}
              last={nativeApply === undefined}
              onPress={busy ? undefined : () => void setMode("standard")}
              testID="mobile-screenshot-standard"
            />
            {nativeApply !== undefined ? (
              <ListNote
                last
                testID="mobile-screenshot-native-apply"
                text={
                  nativeApply === "applied"
                    ? t("Screenshot setting applied.")
                    : t("This device couldn’t apply the screenshot setting.")
                }
              />
            ) : null}
          </>
        ) : (
          <ListNote
            last
            testID="mobile-screenshot-unavailable"
            text={t(
              "Screenshot and app-switcher protection is unavailable in this build. Avoid capturing sensitive thread content.",
            )}
            tone={colors.textSecondary}
          />
        )}
      </ListSection>
      {message !== undefined ? <Text style={styles.message}>{tShared(message)}</Text> : null}
    </View>
  );
}
