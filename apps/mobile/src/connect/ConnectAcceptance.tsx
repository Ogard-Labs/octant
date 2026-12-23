import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import type {
  ConnectComputerHere,
  ConnectComputers,
} from "@octant/client-runtime/connect-computers";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import { connectAddRefusalWords, connectAddressName } from "@octant/client-runtime/connect-words";
import { radii, space, typography, useTheme } from "../../design-system";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { CONNECT_STEPS, ConnectStep, StepButton, StepLinks } from "./ConnectStep";
import { refusalWords, useStep } from "./useStep";

type SignedIn = NonNullable<ConnectDeviceStatus["signedIn"]>;

/** What is left before this phone has the person's computers. */
export function ConnectAcceptance(props: {
  readonly connect: Pick<ConnectDevice, "account" | "confirm" | "signOut">;
  readonly signedIn: SignedIn;
  readonly onSignOut: () => void;
}) {
  const { connect, signedIn } = props;
  const { standing } = signedIn;
  const { colors } = useTheme();
  const { busy, problem, run } = useStep();
  const signOut = {
    label: "Sign out",
    onPress: props.onSignOut,
    testID: "mobile-connect-sign-out",
  };
  switch (standing.kind) {
    case "confirm": {
      const { code } = standing;
      return (
        <ConnectStep
          body="Your list of computers was started over, so this phone was accepted again. If none of your computers showed this code, someone else did it. Signing out keeps your computers off their list. Then check who can open your mail."
          step={CONNECT_STEPS}
          testID="mobile-connect-confirm"
          title="Did your computer show this code?"
        >
          <AcceptCode code={code} />
          {problem === undefined ? null : (
            <Text style={{ color: colors.danger, fontSize: typography.detail.fontSize }}>
              {problem}
            </Text>
          )}
          <StepButton
            busy={busy}
            label="Same code"
            onPress={() => void run(async () => refusalWords(await connect.confirm(code)))}
            testID="mobile-connect-same-code"
          />
          <StepLinks
            disabled={busy}
            links={[
              {
                danger: true,
                label: "Not the same, sign out",
                onPress: () =>
                  void run(async () => {
                    await connect.signOut();
                    return undefined;
                  }),
                testID: "mobile-connect-not-same",
              },
            ]}
          />
        </ConnectStep>
      );
    }
    case "no-computer":
      return <NoComputer connect={connect} email={signedIn.email} signOut={signOut} />;
    case "service-older":
      return (
        <ConnectStep
          body={`${connectAddressName(signedIn.address)} is older than this app, so it cannot bring your computers here. Update it where it runs.`}
          step={CONNECT_STEPS}
          testID="mobile-connect-older"
          title="Update Octant Connect"
        >
          <StepLinks links={[signOut]} />
        </ConnectStep>
      );
    default: {
      const code = standing.kind === "waiting" ? standing.code : undefined;
      return (
        <ConnectStep
          body="Octant on a computer you already use now asks about this phone. Accept it there if it shows the same code. You do this once."
          step={CONNECT_STEPS}
          testID="mobile-connect-waiting"
          title="Accept this phone"
        >
          {code === undefined ? (
            <Waiting words="Asking your computers…" />
          ) : (
            <>
              <AcceptCode code={code} />
              <Waiting words="Waiting for you to accept it…" />
            </>
          )}
          <Text
            style={{
              color: colors.textTertiary,
              fontSize: typography.detail.fontSize,
              lineHeight: 19,
            }}
          >
            Nothing asks? Open Settings › Computers & devices on that computer.
          </Text>
          <StepLinks links={[signOut]} />
        </ConnectStep>
      );
    }
  }
}

const LOOK_MS = 30_000;

/**
 * No computer began the list this phone could be accepted on. One that is
 * signed in all the same runs an Octant that knows no such list, so signing in
 * again there would change nothing.
 */
function NoComputer(props: {
  readonly connect: Pick<ConnectDevice, "account">;
  readonly email: string;
  readonly signOut: Parameters<typeof StepLinks>[0]["links"][number];
}) {
  const { connect } = props;
  const [older, setOlder] = useState<string>();
  useEffect(() => {
    let live = true;
    const look = async () => {
      const reply = await connect.account();
      if (!live || reply.status !== "ok") return;
      setOlder(reply.value.entries.find(({ computer }) => computer !== undefined)?.name);
    };
    void look();
    const timer = setInterval(() => void look(), LOOK_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [connect]);
  return (
    <ConnectStep
      body={
        older === undefined
          ? `None of your computers is signed in yet. On one, open Octant › Settings › Computers & devices and sign in as ${props.email}. Then accept this phone there.`
          : `${older} is signed in, but its Octant is older than this app. Update Octant there, and it asks about this phone.`
      }
      step={CONNECT_STEPS}
      testID="mobile-connect-no-computer"
      title={older === undefined ? "Sign in on a computer" : "Update Octant on your computer"}
    >
      <Waiting
        words={
          older === undefined ? "Waiting for your first computer…" : "Waiting for the new version…"
        }
      />
      <StepLinks links={[props.signOut]} />
    </ConnectStep>
  );
}

/** The six digits both screens show, large enough to read across a desk. */
function AcceptCode(props: { readonly code: string }) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        well: {
          alignItems: "center",
          backgroundColor: colors.surfaceElevatedSolid,
          borderColor: colors.hairline,
          borderRadius: radii.lg,
          borderWidth: StyleSheet.hairlineWidth,
          paddingVertical: space.lg,
        },
        code: {
          color: colors.textStrong,
          fontSize: typography.hero.fontSize,
          fontVariant: ["tabular-nums"],
          fontWeight: "600",
          letterSpacing: 3,
        },
      }),
    [colors],
  );
  return (
    <View style={styles.well}>
      <Text
        accessibilityLabel={`Code ${props.code}`}
        accessibilityLiveRegion="polite"
        style={styles.code}
        testID="mobile-connect-join-code"
      >
        {props.code}
      </Text>
    </View>
  );
}

function Waiting(props: { readonly words: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: "center", flexDirection: "row", gap: space.sm }}>
      <ActivityIndicator color={colors.textSecondary} size="small" />
      <Text style={{ color: colors.textSecondary, fontSize: typography.detail.fontSize }}>
        {props.words}
      </Text>
    </View>
  );
}

const ARRIVING: Readonly<Record<ConnectComputerHere["here"], string>> = {
  on: "Ready",
  adding: "Being added…",
  off: "Not on this phone",
  waiting: "Comes here when it can be reached",
};

/**
 * Where being accepted leads: the computers as they come, what the phone may
 * tell the person about them, and the way into the app.
 */
export function ConnectArrival(props: {
  readonly computers: Pick<ConnectComputers, "current" | "subscribe">;
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  /** The offer to turn notifications on, where this phone can have them. */
  readonly notifications?: ReactNode;
  readonly onDone: () => void;
}) {
  const { colors } = useTheme();
  const here = useSyncExternalStore(props.computers.subscribe, props.computers.current);
  const arrived = here?.some((computer) => computer.here === "on") === true;
  return (
    <View testID="mobile-connect-arrival">
      <ConnectStep
        body="They connect by themselves, at home and away. A computer you sign in later comes here too."
        step={CONNECT_STEPS}
        title={arrived ? "Your computers are here" : "This phone is accepted"}
      />
      <ListSection>
        {here === undefined || here.length === 0 ? (
          <ListNote last text="Looking for your computers…" tone={colors.textSecondary} />
        ) : (
          here.map((computer, index) => (
            <ListRow
              detail={
                computer.refusal === undefined || computer.refusal === "offline"
                  ? ARRIVING[computer.here]
                  : connectAddRefusalWords(computer.refusal)
              }
              icon="desktop-outline"
              iconTone={computer.here === "on" ? colors.paletteBlue : colors.textTertiary}
              key={computer.hostId}
              label={
                props.hosts.find(({ hostId }) => hostId === computer.hostId)?.label ?? computer.name
              }
              last={index === here.length - 1}
              testID={`mobile-connect-arrived-${computer.hostId}`}
              {...(computer.here === "on" ? { accessory: "check" as const } : {})}
            />
          ))
        )}
      </ListSection>
      {props.notifications}
      <View
        style={{
          alignSelf: "center",
          maxWidth: 460 + space.md * 2,
          paddingHorizontal: space.md,
          width: "100%",
        }}
      >
        <StepButton
          label="Start using Octant"
          onPress={props.onDone}
          testID="mobile-connect-done"
        />
      </View>
    </View>
  );
}
