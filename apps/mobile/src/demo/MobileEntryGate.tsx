import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { Text } from "../ui/Text";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { createMobileHostRegistry, type MobileHostRegistryRead } from "../hosts/HostRegistry";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { showsColumns } from "../navigation/columns";
import { LiquidGlassGroup, LiquidGlassSurface } from "../ui/LiquidGlassSurface";

const readHosts = () =>
  createMobileHostRegistry(createExpoSecureStringStorage({ persistWeb: true })).list();

/** The same test the gate makes at launch: a list it cannot read counts as no computer. */
const hasPairedComputer = (read: MobileHostRegistryRead) =>
  read.kind === "ok" && read.hosts.length > 0;

interface WelcomeReturn {
  readonly leave: () => void;
  readonly readHosts: () => Promise<MobileHostRegistryRead>;
}

const WelcomeReturnContext = createContext<WelcomeReturn | undefined>(undefined);

/**
 * The way back from the live app to the welcome choice (demo or connect),
 * offered only while this phone has no paired computer. A phone with no
 * passcode stopped at an Unlock that could never succeed, and the first-run
 * pairing screen had no exit. It reads the saved computers each time it
 * mounts, so a vault that locks again after a pairing no longer offers it.
 */
function useWelcomeReturn(): (() => void) | undefined {
  const welcome = useContext(WelcomeReturnContext);
  const [unpaired, setUnpaired] = useState(false);
  useEffect(() => {
    if (welcome === undefined) return;
    let current = true;
    void Promise.resolve()
      .then(welcome.readHosts)
      .then(
        (read) => {
          if (current) setUnpaired(!hasPairedComputer(read));
        },
        () => {
          if (current) setUnpaired(true);
        },
      );
    return () => {
      current = false;
    };
  }, [welcome]);
  return welcome !== undefined && unpaired ? welcome.leave : undefined;
}

/** "Back to start" while no computer is paired; nothing otherwise, as in the sample workspace. */
export function WelcomeReturnLink(props: { readonly testID: string }) {
  const { colors } = useTheme();
  const leave = useWelcomeReturn();
  if (leave === undefined) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={leave}
      style={({ pressed }) => [
        {
          minHeight: 44,
          alignItems: "center",
          justifyContent: "center",
          paddingVertical: space.xs,
          paddingHorizontal: space.lg,
        },
        pressed ? { opacity: 0.5 } : null,
      ]}
      testID={props.testID}
    >
      <Text
        style={{
          color: colors.accent,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
          textAlign: "center",
        }}
      >
        {MOBILE_COPY.welcomeReturn}
      </Text>
    </Pressable>
  );
}

/** No session, device-key store or deep-link consumer mounts before this choice. */
export function MobileEntryGate(props: {
  readonly live: ReactNode;
  readonly demo: (leave: () => void) => ReactNode;
  readonly readHosts?: () => Promise<MobileHostRegistryRead>;
  readonly wrapEntry?: (content: ReactNode) => ReactNode;
}) {
  const [entry, setEntry] = useState<"checking" | "welcome" | "live" | "demo">("checking");
  useEffect(() => {
    let current = true;
    let settled = false;
    const finish = (next: "welcome" | "live") => {
      if (!current || settled) return;
      settled = true;
      clearTimeout(deadline);
      setEntry(next);
    };
    // Secure-storage trouble must not block the public offline path. Once
    // offered, a late catalogue read cannot replace the person's demo choice.
    const deadline = setTimeout(() => finish("welcome"), 3000);
    void Promise.resolve()
      .then(props.readHosts ?? readHosts)
      .then(
        (result) => finish(result.kind === "ok" && result.hosts.length > 0 ? "live" : "welcome"),
        () => finish("welcome"),
      );
    return () => {
      current = false;
      clearTimeout(deadline);
    };
  }, [props.readHosts]);
  const welcomeReturn = useMemo<WelcomeReturn>(
    () => ({ leave: () => setEntry("welcome"), readHosts: props.readHosts ?? readHosts }),
    [props.readHosts],
  );
  if (entry === "live") {
    return (
      <WelcomeReturnContext.Provider value={welcomeReturn}>
        {props.live}
      </WelcomeReturnContext.Provider>
    );
  }
  const wrap = props.wrapEntry ?? ((content: ReactNode) => content);
  if (entry === "demo") return wrap(props.demo(() => setEntry("welcome")));
  return wrap(
    <MobileEntryWelcome
      checking={entry === "checking"}
      onConnect={() => setEntry("live")}
      onDemo={() => setEntry("demo")}
    />,
  );
}

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

function MobileEntryWelcome(props: {
  readonly checking: boolean;
  readonly onConnect: () => void;
  readonly onDemo: () => void;
}) {
  const { colors } = useTheme();
  const wide = showsColumns(useWindowDimensions().width);
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        // On a phone, the words sit at the top and the two choices stay pinned
        // at the bottom within thumb reach. On an iPad/wide screen, centering
        // them together avoids a 900pt void between the title and the buttons.
        screen: { flex: 1, backgroundColor: colors.canvas },
        words: {
          flexGrow: 1,
          justifyContent: wide ? "center" : "flex-start",
          paddingLeft: Math.max(space.lg, insets.left + space.md),
          paddingRight: Math.max(space.lg, insets.right + space.md),
          paddingTop: insets.top + (wide ? space.xxl : space.xxl * 2),
          paddingBottom: wide ? Math.max(space.lg, insets.bottom + space.md) : space.lg,
        },
        wideGroup: {
          gap: space.xl,
          width: "100%",
          maxWidth: 440,
          alignSelf: "center",
        },
        checking: { flex: 1, justifyContent: "center", alignItems: "center" },
        intro: { gap: space.md, width: "100%", maxWidth: 420, alignSelf: "center" },
        actions: {
          gap: space.sm,
          width: "100%",
          maxWidth: wide ? 440 : 420 + space.lg * 2,
          alignSelf: "center",
          paddingLeft: wide ? 0 : Math.max(space.lg, insets.left + space.md),
          paddingRight: wide ? 0 : Math.max(space.lg, insets.right + space.md),
          paddingTop: space.sm,
          paddingBottom: wide ? 0 : Math.max(space.xl, insets.bottom + space.md),
        },
        title: {
          color: colors.textPrimary,
          fontSize: typography.hero.fontSize,
          fontWeight: "700",
          letterSpacing: -0.9,
          lineHeight: 40,
          textAlign: wide ? "center" : "left",
        },
        body: {
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
          lineHeight: 24,
          textAlign: wide ? "center" : "left",
        },
        // A minimum height, not a fixed one: at the largest text sizes the
        // label wraps and the button grows with it instead of overflowing.
        button: {
          minHeight: 50,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radii.pill,
          paddingHorizontal: space.lg,
          paddingVertical: space.sm,
        },
        buttonFill: {
          width: "100%",
        },
        label: {
          color: colors.sendLabel,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
          textAlign: "center",
        },
        secondaryLabel: { color: colors.accent },
        note: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
          textAlign: "center",
          marginTop: space.xs,
        },
      }),
    [colors, insets.bottom, insets.left, insets.right, insets.top, wide],
  );
  if (props.checking) {
    return (
      <View style={[styles.screen, styles.checking]} testID="mobile-entry">
        <ActivityIndicator color={colors.accent} accessibilityLabel="Checking paired computers" />
      </View>
    );
  }
  const introBlock = (
    <View style={styles.intro}>
      {/* At the largest sizes the 34pt title broke "workspace" mid-word. */}
      <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.title}>
        {MOBILE_COPY.entryTitle}
      </Text>
      <Text style={styles.body}>
        Connect to Octant on your own computer, or explore a sample workspace first. No Octant
        account is needed.
      </Text>
    </View>
  );
  const actionsBlock = (
    <LiquidGlassGroup style={styles.actions}>
      <LiquidGlassSurface
        interactive
        radius={radii.pill}
        style={styles.buttonFill}
        tintColor={colors.accent}
      >
        <Pressable
          accessibilityRole="button"
          onPress={props.onConnect}
          style={({ pressed }) => [styles.button, pressed ? { opacity: 0.85 } : null]}
          testID="mobile-entry-connect"
        >
          <Text style={styles.label}>Connect a computer</Text>
        </Pressable>
      </LiquidGlassSurface>
      <LiquidGlassSurface interactive radius={radii.pill} style={styles.buttonFill}>
        <Pressable
          accessibilityRole="button"
          onPress={props.onDemo}
          style={({ pressed }) => [styles.button, pressed ? { opacity: 0.6 } : null]}
          testID="mobile-entry-demo"
        >
          <Text style={[styles.label, styles.secondaryLabel]}>Explore offline demo</Text>
        </Pressable>
      </LiquidGlassSurface>
      <Text style={styles.note}>
        The demo uses sample data. It never connects to a computer or changes your accounts.
      </Text>
    </LiquidGlassGroup>
  );
  return (
    <View style={styles.screen} testID="mobile-entry">
      {wide ? (
        <ScrollView contentContainerStyle={styles.words}>
          <View style={styles.wideGroup}>
            {introBlock}
            {actionsBlock}
          </View>
        </ScrollView>
      ) : (
        <>
          <ScrollView contentContainerStyle={styles.words}>{introBlock}</ScrollView>
          {actionsBlock}
        </>
      )}
    </View>
  );
}
