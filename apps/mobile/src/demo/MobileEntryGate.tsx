import {
  createContext,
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
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { Text } from "../ui/Text";
import { space, typography, useTheme } from "../../design-system";
import { StartChoices } from "../connect/StartChoices";
import { MOBILE_COPY } from "../copy";
import { createMobileHostRegistry, type MobileHostRegistryRead } from "../hosts/HostRegistry";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { showsColumns } from "../navigation/columns";
import { t } from "../language/translate";

const readHosts = () =>
  createMobileHostRegistry(createExpoSecureStringStorage({ persistWeb: true })).list();

/** The same test the gate makes at launch: a list it cannot read counts as no computer. */
const hasPairedComputer = (read: MobileHostRegistryRead) =>
  read.kind === "ok" && read.hosts.length > 0;

/** What the person chose on the first screen: signing in, or pairing one computer. */
export type WelcomeChoice = "connect" | "pair";

interface WelcomeReturn {
  readonly leave: () => void;
  readonly readHosts: () => Promise<MobileHostRegistryRead>;
  readonly takeChoice: () => WelcomeChoice | undefined;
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

const NO_CHOICE = (): undefined => undefined;

/**
 * What was chosen on the first screen, for the app to open once it is unlocked.
 * It is given once: the app that locks and unlocks again starts where it is.
 */
export function useWelcomeChoice(): () => WelcomeChoice | undefined {
  return useContext(WelcomeReturnContext)?.takeChoice ?? NO_CHOICE;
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
  const choice = useRef<WelcomeChoice>(undefined);
  const takeChoice = useCallback(() => {
    const chosen = choice.current;
    choice.current = undefined;
    return chosen;
  }, []);
  const welcomeReturn = useMemo<WelcomeReturn>(
    () => ({
      leave: () => setEntry("welcome"),
      readHosts: props.readHosts ?? readHosts,
      takeChoice,
    }),
    [props.readHosts, takeChoice],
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
      onChoose={(chosen) => {
        choice.current = chosen;
        setEntry("live");
      }}
      onDemo={() => setEntry("demo")}
    />,
  );
}

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

function MobileEntryWelcome(props: {
  readonly checking: boolean;
  readonly onChoose: (choice: WelcomeChoice) => void;
  readonly onDemo: () => void;
}) {
  const { colors } = useTheme();
  const wide = showsColumns(useWindowDimensions().width);
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        // One column that scrolls whole: the words, the two ways in, the demo.
        // It stands at the foot of a phone, within thumb reach, and in the
        // middle of an iPad, and starts at the top once it is taller than either.
        screen: { flex: 1, backgroundColor: colors.canvas },
        content: {
          flexGrow: 1,
          justifyContent: wide ? "center" : "flex-end",
          paddingLeft: Math.max(space.lg, insets.left + space.md),
          paddingRight: Math.max(space.lg, insets.right + space.md),
          paddingTop: insets.top + space.xl,
          paddingBottom: Math.max(space.lg, insets.bottom + space.sm),
        },
        column: { gap: space.xl, width: "100%", maxWidth: 460, alignSelf: "center" },
        checking: { flex: 1, justifyContent: "center", alignItems: "center" },
        intro: { gap: space.sm },
        title: {
          color: colors.textStrong,
          fontSize: typography.hero.fontSize,
          fontWeight: "700",
          letterSpacing: -0.9,
          lineHeight: 38,
        },
        body: {
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
          lineHeight: 23,
        },
        demo: { minHeight: 48, alignItems: "center", justifyContent: "center", gap: 2 },
        demoLabel: {
          color: colors.accent,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
          textAlign: "center",
        },
        note: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
          textAlign: "center",
        },
      }),
    [colors, insets.bottom, insets.left, insets.right, insets.top, wide],
  );
  if (props.checking) {
    return (
      <View style={[styles.screen, styles.checking]} testID="mobile-entry">
        <ActivityIndicator
          color={colors.accent}
          accessibilityLabel={t("Checking paired computers")}
        />
      </View>
    );
  }
  return (
    <View style={styles.screen} testID="mobile-entry">
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.column}>
          <View style={styles.intro}>
            {/* At the largest sizes the 34pt title broke "workspace" mid-word. */}
            <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.title}>
              {MOBILE_COPY.entryTitle}
            </Text>
            <Text style={styles.body}>{MOBILE_COPY.entryBody}</Text>
          </View>
          <StartChoices
            onConnect={() => props.onChoose("connect")}
            onPair={() => props.onChoose("pair")}
            testIDs={{ connect: "mobile-entry-connect", pair: "mobile-entry-pair" }}
          />
          <Pressable
            accessibilityHint={MOBILE_COPY.entryDemoNote}
            accessibilityLabel={MOBILE_COPY.entryDemo}
            accessibilityRole="button"
            onPress={props.onDemo}
            style={({ pressed }) => [styles.demo, pressed ? { opacity: 0.5 } : null]}
            testID="mobile-entry-demo"
          >
            <Text style={styles.demoLabel}>{MOBILE_COPY.entryDemo}</Text>
            <Text style={styles.note}>{MOBILE_COPY.entryDemoNote}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
