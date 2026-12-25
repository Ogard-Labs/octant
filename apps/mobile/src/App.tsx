import { createInMemoryExpoSecureStringStorage } from "@octant/client-runtime";
import { createAppearanceStore } from "./appearance/AppearanceStore";
import { GestureRoot } from "./navigation/GestureRoot";
import { MobileEntryGate } from "./demo/MobileEntryGate";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  ActivityIndicator,
  Appearance,
  Pressable,
  StatusBar,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "./ui/Text";
import Constants from "expo-constants";
import * as SystemUI from "expo-system-ui";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import type { PendingThreadLink } from "./navigation/mobileDeepLinkCaptureState";
import {
  colorsForScheme,
  hasActiveGroundPicture,
  resolveThemeScheme,
  ScreenCanvas,
  typography,
  useTheme,
} from "../design-system";
import { PairedTheme } from "./appearance/PairedTheme";
import { AppearanceProvider, useAppearance } from "./appearance/AppearanceContext";
import { showsColumns } from "./navigation/columns";
import { resolveMobileMockScenario, type MobileMockScenario } from "./dev/mobileMockScenarioId";
import { MobileDeepLinkCapture } from "./navigation/mobileDeepLinkCapture";
import type {
  MobileComputersDeepLinkTarget,
  MobilePromptLinkTarget,
  MobileQuickActionTarget,
} from "./notifications/deepLinks";
import { RootNavigator } from "./navigation/RootNavigator";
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
  const { colors, increasedContrast, reduceTransparency, scheme } = useTheme();
  const appearance = useAppearance();
  const { width } = useWindowDimensions();
  const wide = showsColumns(width);
  const hasPicture = hasActiveGroundPicture({
    picture: appearance.preferences.picture,
    customImageUri: appearance.preferences.customImageUri,
    increasedContrast,
  });
  // Paint one full-window ScreenCanvas at the shell root on wide workbenches
  // and whenever the top demo/mock banner is shown so the active theme and
  // background extend all the way to y = 0 behind the status bar and banner.
  // Narrow live phones keep ScreenCanvas per native tab inside UITabBarController
  // (which already starts at y = 0 without a duplicate background GL layer).
  const rootGround = wide || props.mockScenario !== undefined;
  const topStripBackground = hasPicture
    ? reduceTransparency
      ? colors.stageVeilDense
      : colors.stageVeil
    : colors.canvas;

  // Keep the Android edge-to-edge window background aligned with the active
  // light/dark theme so system bars and predictive back reveals never flash.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.canvas).catch(() => undefined);
  }, [colors.canvas]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        safeArea: {
          flex: 1,
          backgroundColor: rootGround && hasPicture ? "transparent" : colors.canvas,
        },
        mockBannerSafeArea: {
          backgroundColor: topStripBackground,
        },
        mockBannerWrap: {
          alignSelf: "center",
          marginTop: 2,
          marginBottom: 2,
        },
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
    [colors, hasPicture, rootGround, topStripBackground],
  );

  const mockBanner =
    props.mockScenario === undefined ? undefined : (
      <SafeAreaView edges={["top"]} style={wide ? undefined : styles.mockBannerSafeArea}>
        <View accessibilityRole="text" style={styles.mockBannerWrap}>
          <LiquidGlassSurface
            contentStyle={styles.mockBanner}
            interactive
            radius={999}
            testID="mobile-mock-banner"
          >
            <Text maxFontSizeMultiplier={1.3} style={styles.mockBannerText}>
              {props.onLeaveDemo === undefined
                ? `Mock data · ${props.mockScenario.label}`
                : "Offline demo · sample data"}
            </Text>
            {props.onLeaveDemo === undefined ? null : (
              <Pressable
                accessibilityRole="button"
                onPress={props.onLeaveDemo}
                style={styles.demoLeave}
                testID="mobile-demo-leave"
              >
                <Text maxFontSizeMultiplier={1.3} style={[styles.mockBannerText, styles.demoExit]}>
                  Leave demo
                </Text>
              </Pressable>
            )}
          </LiquidGlassSurface>
        </View>
      </SafeAreaView>
    );

  const shellContent = (
    <View style={styles.safeArea}>
      <StatusBar barStyle={scheme === "dark" ? "light-content" : "dark-content"} />
      {wide ? null : mockBanner}
      <RootNavigator
        unlockLocation={props.unlockLocation}
        onDeepLinkConsumed={props.onDeepLinkConsumed}
        {...(wide && mockBanner !== undefined ? { stageBanner: mockBanner } : {})}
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
      {rootGround ? (
        <ScreenCanvas
          customImageUri={appearance.preferences.customImageUri}
          effect={appearance.preferences.effect}
          picture={appearance.preferences.picture}
          root
          veil="none"
        >
          {shellContent}
        </ScreenCanvas>
      ) : (
        shellContent
      )}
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
            <MobileSessionProvider refusals={refusals}>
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
