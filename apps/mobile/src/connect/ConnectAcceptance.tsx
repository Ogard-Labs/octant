import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import type {
  ConnectComputerHere,
  ConnectComputers,
} from "@octant/client-runtime/connect-computers";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import {
  connectAddRefusalWords,
  connectAddressName,
  connectAskedAgo,
} from "@octant/client-runtime/connect-words";
import { radii, space, typography, useTheme } from "../../design-system";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { CONNECT_STEPS, ConnectStep, StepButton, StepLinks } from "./ConnectStep";
import { askSignOutHere, signOutHere } from "./signOutHere";
import { refusalWords, useStep } from "./useStep";

type SignedIn = NonNullable<ConnectDeviceStatus["signedIn"]>;

/** What is left before this phone has the person's computers. */
export function ConnectAcceptance(props: {
  readonly connect: Pick<ConnectDevice, "account" | "confirm" | "signOut" | "tryAgain">;
  readonly signedIn: SignedIn;
}) {
  const { connect, signedIn } = props;
  const { standing } = signedIn;
  const { busy, problem, run } = useStep();
  const signOut = {
    label: "Sign out",
    onPress: () => askSignOutHere(connect, signedIn),
    testID: "mobile-connect-sign-out",
  };
  switch (standing.kind) {
    case "confirm": {
      const { code } = standing;
      return (
        <ConnectStep
          body={`Your list of computers was started over. Say yes only if you typed ${code} on one of your computers.`}
          step={CONNECT_STEPS}
          testID="mobile-connect-confirm"
          title="Did you just accept this phone again?"
        >
          <Problem words={problem} />
          <StepButton
            busy={busy}
            label="Yes"
            onPress={() => void run(async () => refusalWords(await connect.confirm(code)))}
            testID="mobile-connect-accepted-it"
          />
          <StepLinks
            disabled={busy}
            links={[
              {
                danger: true,
                label: "No, sign out",
                onPress: () =>
                  void run(async () => {
                    await signOutHere(connect, signedIn);
                    return undefined;
                  }),
                testID: "mobile-connect-not-accepted",
              },
            ]}
          />
        </ConnectStep>
      );
    }
    case "stopped":
      return (
        <ConnectStep
          body="Octant stopped showing new ones. Try again when you are at your computer. If it happens again, check your Octant Connect."
          step={CONNECT_STEPS}
          testID="mobile-connect-stopped"
          title="The code kept changing"
        >
          <Problem words={problem} />
          <StepButton
            busy={busy}
            label="Try again"
            onPress={() => void run(async () => refusalWords(await connect.tryAgain()))}
            testID="mobile-connect-try-again"
          />
          <StepLinks disabled={busy} links={[signOut]} />
        </ConnectStep>
      );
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
      return code === undefined ? (
        <NoAnswerYet asked={standing.kind === "waiting"} signOut={signOut} />
      ) : (
        <ConnectStep
          body="Octant on a computer you already use asks for this code. Type it there. You do this once."
          step={CONNECT_STEPS}
          testID="mobile-connect-waiting"
          title="Accept this phone"
        >
          <AcceptCode code={code} />
          <Waiting words="Waiting for you to type it…" />
          <Quiet words="Give this code to nobody. Nothing asks? Open Settings › Octant Connect on that computer." />
          <StepLinks links={[signOut]} />
        </ConnectStep>
      );
    }
  }
}

type Link = Parameters<typeof StepLinks>[0]["links"][number];

/** A computer that is on answers within seconds. */
const NO_ANSWER_MS = 10_000;

/** No code is shown before a computer has answered, so the person is told to turn one on. */
function NoAnswerYet(props: {
  /** Connect took the request; until then it is not the computers that have not answered. */
  readonly asked: boolean;
  readonly signOut: Link;
}) {
  const { asked } = props;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => setLate(true), NO_ANSWER_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [asked]);
  return (
    <ConnectStep
      body={
        late
          ? "None of them has answered. Open Octant on one, and it asks for this phone's code."
          : "Octant on a computer you already use asks for this phone's code. Type it there. You do this once."
      }
      step={CONNECT_STEPS}
      testID="mobile-connect-waiting"
      title={late ? "Turn on one of your computers" : "Accept this phone"}
    >
      {late ? null : <Waiting words="Asking your computers…" />}
      <StepLinks links={[props.signOut]} />
    </ConnectStep>
  );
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
  readonly signOut: Link;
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
          ? `None of your computers is signed in yet. On one, open Octant › Settings › Octant Connect and sign in as ${props.email}. Then type this phone's code there.`
          : `${older} is signed in, but its Octant is older than this app. Update it, and it asks for this phone's code.`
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

/** The six digits this phone alone shows, large enough to read across a desk. */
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

/** What is said beside the code, below what the person came for. */
function Quiet(props: { readonly words: string }) {
  const { colors } = useTheme();
  return (
    <Text
      style={{ color: colors.textTertiary, fontSize: typography.detail.fontSize, lineHeight: 19 }}
    >
      {props.words}
    </Text>
  );
}

function Problem(props: { readonly words: string | undefined }) {
  const { colors } = useTheme();
  if (props.words === undefined) return null;
  return (
    <Text style={{ color: colors.danger, fontSize: typography.detail.fontSize }}>
      {props.words}
    </Text>
  );
}

const ARRIVING: Readonly<Record<ConnectComputerHere["here"], string>> = {
  on: "Ready",
  adding: "Being added…",
  off: "Not on this phone",
  waiting: "Comes here when it can be reached",
  changed: "Not the computer you paired with",
};

/**
 * Where being accepted leads: the computers as they come, what the phone may
 * tell the person about them, and the way into the app. It says who accepted
 * the phone, since a phone follows its first list without asking.
 */
export function ConnectArrival(props: {
  readonly connect: Pick<ConnectDevice, "signOut">;
  readonly signedIn: SignedIn;
  readonly computers: Pick<ConnectComputers, "current" | "subscribe">;
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  /** The offer to turn notifications on, where this phone can have them. */
  readonly notifications?: ReactNode;
  readonly onDone: () => void;
}) {
  const { connect, signedIn } = props;
  const { standing } = signedIn;
  const { colors } = useTheme();
  const here = useSyncExternalStore(props.computers.subscribe, props.computers.current);
  const arrived = here?.some((computer) => computer.here === "on") === true;
  const nameOf = ({ hostId, name }: ConnectComputerHere): string =>
    props.hosts.find((host) => host.hostId === hostId)?.label ?? name;
  const { by, at } = standing.kind === "in" ? standing : {};
  const accepter = here?.find(({ identityFingerprint }) => identityFingerprint === by);
  const accepted =
    accepter === undefined || at === undefined
      ? ""
      : `Accepted on ${nameOf(accepter)} ${connectAskedAgo(at, Date.now())}.\n`;
  return (
    <View testID="mobile-connect-arrival">
      <ConnectStep
        body={`${accepted}They connect by themselves, at home and away. A computer you sign in later comes here too.`}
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
              label={nameOf(computer)}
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
        <StepLinks
          links={[
            {
              danger: true,
              label: "That was not you? Sign out",
              onPress: () => askSignOutHere(connect, signedIn),
              testID: "mobile-connect-not-you",
            },
          ]}
        />
      </View>
    </View>
  );
}
