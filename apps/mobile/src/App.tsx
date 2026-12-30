import { createInMemoryExpoSecureStringStorage } from "@octant/client-runtime";
import { createAppearanceStore } from "./appearance/AppearanceStore";
import { STAGE_LABEL_TEXT_SCALE } from "./navigation/columns";
import { GestureRoot } from "./navigation/GestureRoot";
import { MobileEntryGate } from "./demo/MobileEntryGate";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  ActivityIndicator,
  Appearance,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./ui/Text";
import Constants from "expo-constants";
import * as SystemUI from "expo-system-ui";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import type { PendingThreadLink } from "./navigation/mobileDeepLinkCaptureState";
import { colorsForScheme, resolveThemeScheme, typography, useTheme } from "../design-system";
import { PairedTheme } from "./appearance/PairedTheme";
import { AppearanceProvider } from "./appearance/AppearanceContext";
import { ShellGround } from "./appearance/ShellGround";
import { resolveMobileMockScenario, type MobileMockScenario } from "./dev/mobileMockScenarioId";
import { MobileDeepLinkCapture } from "./navigation/mobileDeepLinkCapture";
import type {
  MobileComputersDeepLinkTarget,
  MobilePromptLinkTarget,
  MobileQuickActionTarget,
} from "./notifications/deepLinks";
import { RootNavigator } from "./navigation/RootNavigator";
import { createMobileReachMemory } from "./runtime/mobileListenerFetch";
import type { UnlockLocation } from "./navigation/unlockLocation";
import { LiquidGlassSurface } from "./ui/LiquidGlassSurface";
import { AppVaultGate } from "./security/AppVaultGate";
import { mobileScreenshotPrivacy } from "./security/deviceProtection";
import { createExpoBiometricAuthenticator } from "./security/expoBiometricAuthenticator";
import { MobileSessionProvider } from "./session/MobileSessionContext";
import type { MobilePairingRefusals } from "./session/MobileHostSessionHub";
import { reclaimFilePreviewCache } from "./surfaces/filePreviewCache";
import { reclaimReadAloudCache } from "./voice/expoReadAloudPlayer";
import { useDistilledFonts } from "./theme/useDistilledFonts";
import { t } from "./language/translate";

function AppShell(props: React.ComponentProps<typeof ThemedShell>) {
  return (
    <PairedTheme>
      <ThemedShell {...props} />
    </PairedTheme>
  );
}

function ThemedShell(props: {
  readonly unlockLocation?: RefObject<UnlockLocation | undefined>;
  readonly mockScenario?: MobileMockScenario | undefined;
  readonly onLeaveDemo?: () => void;
  readonly onDeepLinkConsumed: () => void;
  readonly pendingDeepLinkRow?: PendingThreadLink | undefined;
  readonly pendingComputersLink?: MobileComputersDeepLinkTarget | undefined;
  readonly pendingQuickAction?: MobileQuickActionTarget | undefined;
  readonly pendingPromptLink?: MobilePromptLinkTarget | undefined;
  readonly pendingShareSignal?: number | undefined;
  readonly onShareSignalConsumed?: (() => void) | undefined;
}) {
  const { colors, scheme } = useTheme();

  // Keep the Android edge-to-edge window background aligned with the active
  // light/dark theme so system bars and predictive back reveals never flash.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.canvas).catch(() => undefined);
  }, [colors.canvas]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        shell: { flex: 1 },
        mockBannerWrap: {
          alignSelf: "center",
          marginTop: 2,
          marginBottom: 2,
        },
        // The page's title starts right under it, and a shadow would dim its words.
        mockBannerSurface: Platform.OS === "web" ? { boxShadow: "none" } : { shadowOpacity: 0 },
        mockBanner: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 14,
          paddingVertical: 6,
        },
        demoExit: { color: colors.accent, fontWeight: "600" },
        // A 44-point target around words drawn at the banner's size: it reaches
        // past the pill by as much as it grows, so the banner keeps its height.
        demoLeave: {
          minHeight: 44,
          justifyContent: "center",
          marginVertical: -15,
          marginHorizontal: -8,
          paddingHorizontal: 8,
        },
        mockBannerText: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          fontWeight: "500",
        },
      }),
    [colors],
  );

  const mockBanner =
    props.mockScenario === undefined ? undefined : (
      <SafeAreaView edges={["top"]}>
        <View accessibilityRole="text" style={styles.mockBannerWrap}>
          <LiquidGlassSurface
            contentStyle={styles.mockBanner}
            interactive
            radius={999}
            style={styles.mockBannerSurface}
            testID="mobile-mock-banner"
          >
            <Text maxFontSizeMultiplier={STAGE_LABEL_TEXT_SCALE} style={styles.mockBannerText}>
              {props.onLeaveDemo === undefined
                ? t`Mock data · ${props.mockScenario.label}`
                : t("Offline demo · sample data")}
            </Text>
            {props.onLeaveDemo === undefined ? null : (
              <Pressable
                accessibilityRole="button"
                onPress={props.onLeaveDemo}
                style={styles.demoLeave}
                testID="mobile-demo-leave"
              >
                <Text
                  maxFontSizeMultiplier={STAGE_LABEL_TEXT_SCALE}
                  style={[styles.mockBannerText, styles.demoExit]}
                >
                  {t("Leave demo")}
                </Text>
              </Pressable>
            )}
          </LiquidGlassSurface>
        </View>
      </SafeAreaView>
    );

  const shellContent = (
    <View style={styles.shell}>
      <StatusBar barStyle={scheme === "dark" ? "light-content" : "dark-content"} />
      <RootNavigator
        unlockLocation={props.unlockLocation}
        onDeepLinkConsumed={props.onDeepLinkConsumed}
        {...(mockBanner === undefined ? {} : { stageBanner: mockBanner })}
        {...(props.pendingDeepLinkRow === undefined
          ? {}
          : { pendingDeepLinkRow: props.pendingDeepLinkRow })}
        {...(props.pendingComputersLink === undefined
          ? {}
          : { pendingComputersLink: props.pendingComputersLink })}
        {...(props.pendingQuickAction === undefined
          ? {}
          : { pendingQuickAction: props.pendingQuickAction })}
        {...(props.pendingPromptLink === undefined
          ? {}
          : { pendingPromptLink: props.pendingPromptLink })}
        {...(props.pendingShareSignal === undefined
          ? {}
          : { pendingShareSignal: props.pendingShareSignal })}
        {...(props.onShareSignalConsumed === undefined
          ? {}
          : { onShareSignalConsumed: props.onShareSignalConsumed })}
      />
    </View>
  );

  return (
    <GestureRoot>
      <ShellGround>{shellContent}</ShellGround>
    </GestureRoot>
  );
}

export default function App() {
  const fonts = useDistilledFonts();
  const mockScenario = useMemo(() => {
    const configured = Constants.expoConfig?.extra?.mobileMockScenario;
    const isDevelopment = typeof __DEV__ !== "undefined" && __DEV__;
    const id = resolveMobileMockScenario(configured, isDevelopment);
    if (id === undefined || !isDevelopment) return undefined;
    // Development configuration never enables a production scenario. The public
    // offline demo loads the same fixtures only after an explicit entry choice.
    const dev: typeof import("./dev/mobileMockScenario") = require("./dev/mobileMockScenario");
    return dev.createMobileMockScenario(id, { clock: () => new Date() });
  }, []);
  // Fonts load before the theme provider mounts, so follow the system setting
  // to avoid a light flash on dark phones.
  const bootColors = colorsForScheme(resolveThemeScheme("system", Appearance.getColorScheme()));
  const demoAppearance = useMemo(
    () => createAppearanceStore(createInMemoryExpoSecureStringStorage()),
    [],
  );
  const [offlineScenario, setOfflineScenario] = useState<MobileMockScenario | undefined>();
  const unlockLocation = useRef<UnlockLocation | undefined>(undefined);
  const [refusals] = useState<MobilePairingRefusals>(() => new Map());
  const [reach] = useState(createMobileReachMemory);
  const authenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  // The Android module starts with the secure window set; this applies the
  // session's choice again at launch, so a module that loaded after its
  // first foreground signal still protects the window before any thread
  // renders behind the vault.
  useEffect(() => {
    reclaimFilePreviewCache();
    reclaimReadAloudCache();
    void mobileScreenshotPrivacy.getMode().then((mode) => mobileScreenshotPrivacy.apply(mode));
  }, []);

  if (!fonts.ready) {
    return (
      <View style={[bootStyles.boot, { backgroundColor: bootColors.canvas }]}>
        <ActivityIndicator color={bootColors.primary} />
      </View>
    );
  }

  const live = (
    <AppearanceProvider>
      <MobileDeepLinkCapture>
        {(
          pendingDeepLinkRow,
          onDeepLinkConsumed,
          pendingComputersLink,
          pendingQuickAction,
          pendingShareSignal,
          onShareSignalConsumed,
          pendingPromptLink,
        ) => (
          <AppVaultGate authenticator={authenticator}>
            <MobileSessionProvider refusals={refusals} reach={reach}>
              <AppShell
                unlockLocation={unlockLocation}
                onDeepLinkConsumed={onDeepLinkConsumed}
                onShareSignalConsumed={onShareSignalConsumed}
                {...(pendingDeepLinkRow === undefined ? {} : { pendingDeepLinkRow })}
                {...(pendingComputersLink === undefined ? {} : { pendingComputersLink })}
                {...(pendingQuickAction === undefined ? {} : { pendingQuickAction })}
                {...(pendingPromptLink === undefined ? {} : { pendingPromptLink })}
                {...(pendingShareSignal === undefined ? {} : { pendingShareSignal })}
              />
            </MobileSessionProvider>
          </AppVaultGate>
        )}
      </MobileDeepLinkCapture>
    </AppearanceProvider>
  );
  if (mockScenario !== undefined)
    return (
      <SafeAreaProvider>
        <AppearanceProvider store={demoAppearance}>
          <MobileSessionProvider mockScenario={mockScenario}>
            <AppShell mockScenario={mockScenario} onDeepLinkConsumed={() => undefined} />
          </MobileSessionProvider>
        </AppearanceProvider>
      </SafeAreaProvider>
    );
  return (
    <SafeAreaProvider>
      <MobileEntryGate
        demo={(leave) => (
          <OfflineDemo
            scenario={offlineScenario}
            onLeave={() => {
              setOfflineScenario(undefined);
              leave();
            }}
            onReady={setOfflineScenario}
          />
        )}
        live={live}
        wrapEntry={(content) => (
          <AppearanceProvider store={demoAppearance}>{content}</AppearanceProvider>
        )}
      />
    </SafeAreaProvider>
  );
}

const bootStyles = StyleSheet.create({
  boot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});

function OfflineDemo(props: {
  readonly scenario: MobileMockScenario | undefined;
  readonly onReady: (scenario: MobileMockScenario) => void;
  readonly onLeave: () => void;
}) {
  useEffect(() => {
    if (props.scenario !== undefined) return;
    const fixtures: typeof import("./demo/offlineMobileDemo") = require("./demo/offlineMobileDemo");
    props.onReady(fixtures.createOfflineMobileDemo());
  }, [props.scenario, props.onReady]);
  if (props.scenario === undefined) return null;
  return (
    <MobileSessionProvider mockScenario={props.scenario} onLeaveDemo={props.onLeave}>
      <AppShell
        mockScenario={props.scenario}
        onLeaveDemo={props.onLeave}
        onDeepLinkConsumed={() => undefined}
      />
    </MobileSessionProvider>
  );
}
