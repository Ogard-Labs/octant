import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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
import { messageTime } from "../ui/turnTime";
import {
  ConnectStep,
  StepButton,
  StepLinks,
  StepNote,
  connectProgress,
  type ConnectProgress,
} from "./ConnectStep";
import { askSignOutHere, signOutHere } from "./signOutHere";
import { refusalWords, useStep } from "./useStep";
import { t, tShared } from "../language/translate";

type SignedIn = NonNullable<ConnectDeviceStatus["signedIn"]>;

/** What is left before this phone has the person's computers. */
export function ConnectAcceptance(props: {
  readonly connect: Pick<ConnectDevice, "account" | "confirm" | "signOut" | "tryAgain">;
  readonly signedIn: SignedIn;
  /** Offered where no computer answers, since there may be none left to accept this phone. */
  readonly onDelete: () => void;
}) {
  const { connect, signedIn } = props;
  const { standing } = signedIn;
  const { busy, problem, run } = useStep();
  const progress = connectProgress("accepted", signedIn.address);
  const signOut = {
    label: t("Sign out"),
    onPress: () => askSignOutHere(connect, signedIn),
    testID: "mobile-connect-sign-out",
  };
  const goOn = [
    signOut,
    {
      danger: true,
      label: t("Delete my account…"),
      onPress: props.onDelete,
      testID: "mobile-connect-delete-account",
    },
  ];
  switch (standing.kind) {
    case "confirm": {
      const { code } = standing;
      return (
        <ConnectStep
          body={t`Your list of computers is another one now. Say yes only if you typed ${code} on one of your computers.`}
          progress={progress}
          testID="mobile-connect-confirm"
          title={t("Did you just accept this phone again?")}
        >
          <Problem words={problem} />
          <StepButton
            busy={busy}
            label={t("Yes")}
            onPress={() => void run(async () => refusalWords(await connect.confirm(code)))}
            testID="mobile-connect-accepted-it"
          />
          <StepLinks
            disabled={busy}
            links={[
              {
                danger: true,
                label: t("No, sign out"),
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
          body={t(
            "Octant stopped showing new ones. Try again when you are at your computer. If it happens again, ask whoever runs your Octant Connect to look at that server.",
          )}
          progress={progress}
          testID="mobile-connect-stopped"
          title={t("The code kept changing")}
        >
          <Problem words={problem} />
          <StepButton
            busy={busy}
            label={t("Try again")}
            onPress={() => void run(async () => refusalWords(await connect.tryAgain()))}
            testID="mobile-connect-try-again"
          />
          <StepLinks disabled={busy} links={[signOut]} />
        </ConnectStep>
      );
    case "no-computer":
      return (
        <NoComputer
          connect={connect}
          email={signedIn.email}
          left={standing.left === true}
          links={goOn}
          progress={progress}
        />
      );
    case "service-older":
      return (
        <ConnectStep
          body={t`${connectAddressName(signedIn.address)} is older than this app, so it cannot bring your computers here. Update it where it runs.`}
          progress={progress}
          testID="mobile-connect-older"
          title={t("Update Octant Connect")}
        >
          <StepLinks links={[signOut]} />
        </ConnectStep>
      );
    default: {
      const code = standing.kind === "waiting" ? standing.code : undefined;
      return code === undefined ? (
        <NoAnswerYet asked={standing.kind === "waiting"} links={goOn} progress={progress} />
      ) : (
        <ConnectStep
          body={t(
            "Octant on a computer you already use asks for this code. Type it there. You do this once.",
          )}
          progress={progress}
          testID="mobile-connect-waiting"
          title={t("Accept this phone")}
        >
          <AcceptCode code={code} />
          <Waiting words={t("Waiting for you to type it…")} />
          <StepNote
            words={[
              t(
                "Give this code to nobody. Nothing asks? Open Settings › Computers & devices on that computer.",
              ),
              t("If it asks for six digits, update Octant there first."),
            ].join(" ")}
          />
          <StepLinks links={[signOut]} />
        </ConnectStep>
      );
    }
  }
}

type Links = Parameters<typeof StepLinks>[0]["links"];

/** A computer that is on answers within seconds. */
const NO_ANSWER_MS = 10_000;

/** No code is shown before a computer has answered, so the person is told to turn one on. */
function NoAnswerYet(props: {
  /** Connect took the request; until then it is not the computers that have not answered. */
  readonly asked: boolean;
  readonly links: Links;
  readonly progress: ConnectProgress;
}) {
  const { asked, progress } = props;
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
          ? t(
              "No computer has answered yet. Open Octant on one you already use. After several tries, a new code can take ten minutes.",
            )
          : t(
              "Octant on a computer you already use asks for this phone's code. Type it there. You do this once.",
            )
      }
      progress={progress}
      testID="mobile-connect-waiting"
      title={late ? t("Turn on one of your computers") : t("Accept this phone")}
    >
      {late ? null : <Waiting words={t("Asking your computers…")} />}
      <StepLinks links={late ? props.links : props.links.slice(0, 1)} />
    </ConnectStep>
  );
}

const LOOK_MS = 30_000;

/**
 * No computer is on the list this phone could be accepted on. Where the last
 * one on it signed out, one that is signed in all the same says how to go on,
 * and none is named, since it could be a stranger's. Where there never was a
 * list, it runs an Octant that knows of none, so signing in again would change
 * nothing.
 */
function NoComputer(props: {
  readonly connect: Pick<ConnectDevice, "account">;
  readonly email: string;
  /** There was a computer on the list, and the last one signed out. */
  readonly left: boolean;
  readonly links: Links;
  readonly progress: ConnectProgress;
}) {
  const { connect, left, progress } = props;
  const [signedIn, setSignedIn] = useState<string>();
  useEffect(() => {
    let live = true;
    const look = async () => {
      const reply = await connect.account();
      if (!live || reply.status !== "ok") return;
      setSignedIn(reply.value.entries.find(({ computer }) => computer !== undefined)?.name);
    };
    void look();
    const timer = setInterval(() => void look(), LOOK_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [connect]);
  const { body, title, waiting } =
    signedIn === undefined
      ? {
          title: t("Sign in on a computer"),
          body: t`None of your computers is signed in yet. On one, open Octant › Settings › Computers & devices and sign in as ${props.email}. Then type this phone's code there.`,
          waiting: t("Waiting for your first computer…"),
        }
      : left
        ? {
            title: t("No computer is on your list"),
            body: t(
              "Open Octant on one of your computers. Settings › Computers & devices says there how to go on.",
            ),
            waiting: t("Waiting for your computer…"),
          }
        : {
            title: t("Update Octant on your computer"),
            body: t`${signedIn} is signed in, but its Octant is older than this app. Update it, and it asks for this phone's code.`,
            waiting: t("Waiting for the new version…"),
          };
  return (
    <ConnectStep body={body} progress={progress} testID="mobile-connect-no-computer" title={title}>
      <Waiting words={waiting} />
      <StepLinks links={props.links} />
    </ConnectStep>
  );
}

/** The eight digits this phone alone shows, large enough to read across a desk. */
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
        accessibilityLabel={t`Code ${props.code}`}
        accessibilityLiveRegion="polite"
        style={styles.code}
        testID="mobile-connect-join-code"
      >
        {props.code}
      </Text>
    </View>
  );
}

export function Waiting(props: { readonly words: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: "center", flexDirection: "row", gap: space.sm }}>
      <ActivityIndicator color={colors.textSecondary} size="small" />
      <Text style={{ color: colors.textSecondary, fontSize: typography.detail.fontSize }}>
        {tShared(props.words)}
      </Text>
    </View>
  );
}

export function Problem(props: { readonly words: string | undefined }) {
  const { colors } = useTheme();
  if (props.words === undefined) return null;
  return (
    <Text style={{ color: colors.danger, fontSize: typography.detail.fontSize }}>
      {tShared(props.words)}
    </Text>
  );
}

const ARRIVING: Readonly<Record<ConnectComputerHere["here"], string>> = {
  on: t("Ready"),
  adding: t("Being added…"),
  off: t("Not on this phone"),
  waiting: t("Comes here when it can be reached"),
  changed: t("Not the computer you paired with"),
};

/**
 * Where being accepted leads: the computers as they come, and the way on. It
 * says who accepted the phone, since a phone follows its first list without
 * asking.
 */
export function ConnectArrival(props: {
  readonly connect: Pick<ConnectDevice, "signOut">;
  readonly signedIn: SignedIn;
  readonly computers: Pick<ConnectComputers, "current" | "subscribe">;
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  /** Whether a question still stands between this page and the threads. */
  readonly asksMore: boolean;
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
      : t`Accepted on ${nameOf(accepter)}, ${messageTime(at, new Date())}.\n`;
  return (
    <View testID="mobile-connect-arrival">
      <ConnectStep
        body={t`${accepted}Your computers connect by themselves. A computer you sign in later comes here too.`}
        progress={connectProgress("accepted", signedIn.address)}
        title={arrived ? t("Your computers are here") : t("This phone is accepted")}
      />
      <ListSection>
        {here === undefined || here.length === 0 ? (
          <ListNote last text={t("Looking for your computers…")} tone={colors.textSecondary} />
        ) : (
          here.map((computer, index) => (
            <ListRow
              detail={
                computer.refusal === undefined || computer.refusal === "offline"
                  ? ARRIVING[computer.here]
                  : tShared(connectAddRefusalWords(computer.refusal))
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
      <View
        style={{
          alignSelf: "center",
          maxWidth: 460 + space.md * 2,
          paddingHorizontal: space.md,
          width: "100%",
        }}
      >
        <StepButton
          label={props.asksMore ? t("Continue") : t("Start using Octant")}
          onPress={props.onDone}
          testID="mobile-connect-done"
        />
        <StepLinks
          links={[
            {
              danger: true,
              label: t("That was not you? Sign out"),
              onPress: () => askSignOutHere(connect, signedIn),
              testID: "mobile-connect-not-you",
            },
          ]}
        />
      </View>
    </View>
  );
}
