import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Alert, AppState } from "react-native";
import type {
  ConnectComputerHere,
  ConnectComputers,
} from "@octant/client-runtime/connect-computers";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import {
  PLATFORM_NAMES,
  connectAddRefusalWords,
  connectAddressName,
  connectRefusalWords,
} from "@octant/client-runtime/connect-words";
import type { ConnectAccount, ConnectAccountEntry } from "@octant/contracts/octant-connect";
import { useTheme } from "../../design-system";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SkeletonRows } from "../ui/SkeletonRows";
import { messageTime } from "../ui/turnTime";
import { ConnectAcceptance, ConnectArrival } from "./ConnectAcceptance";
import { ConnectSignIn } from "./ConnectSignIn";
import { useConnectStatus } from "./useConnectStatus";
import { refusalWords, useStep } from "./useStep";

const REFRESH_MS = 30_000;

export type PhoneConnect = Pick<
  ConnectDevice,
  | "status"
  | "subscribe"
  | "look"
  | "askEmailCode"
  | "askProvider"
  | "enterCode"
  | "stopSignIn"
  | "account"
  | "confirm"
  | "signOut"
  | "signOutEntry"
>;

export interface ConnectPanelProps {
  readonly connect: PhoneConnect;
  readonly computers: Pick<ConnectComputers, "current" | "subscribe" | "sync" | "use">;
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  /** Whether a sign-in through the service's provider is offered here. */
  readonly offersProvider: boolean;
  readonly onOpenComputer?: ((hostId: string) => void) | undefined;
  /** Opens pairing with a code, for a person who has no Octant Connect. */
  readonly onPairInstead?: (() => void) | undefined;
  /** Leaves for the threads once this phone is in; without it the computers are shown at once. */
  readonly onDone?: (() => void) | undefined;
  /** The offer to turn notifications on, shown where the steps end. */
  readonly notifications?: ReactNode;
}

/**
 * This phone's sign-in to an Octant Connect: signing in and being accepted, one
 * step at a time, then where that led, and from then on the person's computers.
 */
export function ConnectPanel(props: ConnectPanelProps) {
  const { connect } = props;
  const { colors } = useTheme();
  const status = useConnectStatus(connect);
  // Shown once, to the person who just came through the steps.
  const [arriving, setArriving] = useState(false);
  const { problem, signIn, signedIn } = status ?? {};
  const inNow = signIn === undefined && signedIn?.ended === false ? signedIn : undefined;
  const isIn = inNow?.standing.kind === "in";
  const onTheWay = status !== undefined && problem === undefined && !isIn;
  useEffect(() => {
    if (onTheWay) setArriving(true);
  }, [onTheWay]);
  if (status === undefined) return <SkeletonRows plain rows={2} />;
  if (problem !== undefined) {
    return (
      <ListSection footer={connectRefusalWords(problem)}>
        <ListRow label="This phone could not read its sign-in" last />
      </ListSection>
    );
  }
  if (inNow === undefined) {
    return (
      <ConnectSignIn
        connect={connect}
        offersProvider={props.offersProvider}
        onPairInstead={props.onPairInstead}
        status={status}
      />
    );
  }
  if (!isIn) {
    return (
      <ConnectAcceptance
        connect={connect}
        onSignOut={() => askSignOutHere(connect, inNow)}
        signedIn={inNow}
      />
    );
  }
  if (arriving && props.onDone !== undefined) {
    const { onDone } = props;
    return (
      <ConnectArrival
        computers={props.computers}
        hosts={props.hosts}
        notifications={props.notifications}
        onDone={() => {
          setArriving(false);
          onDone();
        }}
      />
    );
  }
  return (
    <>
      <Entries {...props} />
      <ListSection testID="mobile-connect-account" title="Signed in">
        <ListRow detail={connectAddressName(inNow.address)} label={inNow.email} />
        <ListRow
          accessory="none"
          label="Sign out"
          labelTone={colors.danger}
          last
          onPress={() => askSignOutHere(connect, inNow)}
          testID="mobile-connect-sign-out"
        />
      </ListSection>
    </>
  );
}

function askSignOutHere(
  connect: Pick<PhoneConnect, "signOut">,
  { address }: NonNullable<ConnectDeviceStatus["signedIn"]>,
): void {
  Alert.alert(
    "Sign out of Octant Connect?",
    "The computers this phone got through it leave the phone. What you paired with a code stays. If you sign in again, you accept this phone again.",
    [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign out",
        style: "destructive",
        onPress: () => {
          void connect.signOut().then((refusal) => {
            // The key is gone from the phone either way.
            if (refusal === undefined) return;
            Alert.alert(
              "Signed out on this phone",
              `${connectAddressName(address)} could not tell your computers. If one of them still lists this phone in Settings › Computers & devices, take it off there.`,
            );
          });
        },
      },
    ],
  );
}

/** The person's computers, and which of them this phone shows; then their other devices. */
function Entries(props: ConnectPanelProps) {
  const { computers, connect, hosts } = props;
  const { colors } = useTheme();
  const here = useSyncExternalStore(computers.subscribe, computers.current);
  const [account, setAccount] = useState<ConnectAccount>();
  const { busy, problem, run, setProblem } = useStep();
  const refresh = useCallback(async () => {
    const reply = await connect.account();
    if (reply.status === "ok") setAccount(reply.value);
    setProblem(reply.status === "ok" ? undefined : connectRefusalWords(reply.kind));
  }, [connect, setProblem]);
  useEffect(() => {
    void refresh();
    void computers.sync().catch(() => undefined);
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [computers, refresh]);

  const askSignOut = ({ computer, entryId }: ConnectAccountEntry, name: string): void =>
    Alert.alert(
      `Sign out ${name}?`,
      computer === undefined
        ? "It can no longer use Octant Connect. If you lost it, sign it out on one of your computers instead, in Settings › Computers & devices. That also takes it off all of them."
        : "It can no longer be reached through Octant Connect. To take it off your other apps too, sign it out on one of your computers, in Settings › Computers & devices.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: () =>
            void run(async () => {
              const refusal = refusalWords(await connect.signOutEntry(entryId));
              if (refusal === undefined) await refresh();
              return refusal;
            }),
        },
      ],
    );
  const askComputer = (
    computer: ConnectComputerHere,
    name: string,
    entry: ConnectAccountEntry | undefined,
  ): void => {
    const { hostId } = computer;
    const use = (on: boolean) => () =>
      void computers.use(hostId, on).catch(() => setProblem("Couldn't do that. Try again."));
    Alert.alert(name, hereWords(computer), [
      computer.here === "off"
        ? { text: "Show on this phone", onPress: use(true) }
        : { text: "Take off this phone", onPress: use(false) },
      ...(entry === undefined
        ? []
        : [
            {
              text: "Sign out…",
              style: "destructive" as const,
              onPress: () => askSignOut(entry, name),
            },
          ]),
      { text: "Cancel", style: "cancel" },
    ]);
  };

  // Signed in and not in the list the computers keep: one that waits to be
  // accepted, or whose Octant is older than that list.
  const strangers = (account?.entries ?? []).filter(
    ({ computer, entryId }) =>
      computer !== undefined && here?.some((each) => each.entryId === entryId) === false,
  );
  const devices = [...(account?.entries ?? [])]
    .filter(({ computer }) => computer === undefined)
    .sort((left, right) => left.name.localeCompare(right.name));
  return (
    <>
      {here === undefined ? (
        // What went wrong stands in its place, until the next look reads the list.
        problem === undefined ? (
          <SkeletonRows plain rows={2} />
        ) : null
      ) : (
        <ListSection
          footer="They connect by themselves, at home and away. Touch and hold one to take it off this phone or sign it out."
          title="Your computers"
        >
          {here.length + strangers.length === 0 ? (
            <ListNote
              last
              text="No computer is signed in now. On a computer, sign in in Settings › Computers & devices."
              tone={colors.textSecondary}
            />
          ) : null}
          {here.map((computer, index) => {
            const name =
              hosts.find(({ hostId }) => hostId === computer.hostId)?.label ?? computer.name;
            const entry = account?.entries.find(({ entryId }) => entryId === computer.entryId);
            const ask = () => askComputer(computer, name, entry);
            const { onOpenComputer } = props;
            const opens =
              computer.here === "on" && onOpenComputer !== undefined
                ? () => onOpenComputer(computer.hostId)
                : undefined;
            return (
              <ListRow
                accessory={opens === undefined ? "none" : "chevron"}
                detail={hereWords(computer)}
                icon="desktop-outline"
                iconTone={computer.here === "on" ? colors.paletteBlue : colors.textTertiary}
                key={computer.hostId}
                label={name}
                last={index === here.length + strangers.length - 1}
                longPressLabel="Computer actions"
                onLongPress={ask}
                onPress={opens ?? ask}
                testID={`mobile-connect-computer-${computer.hostId}`}
              />
            );
          })}
          {strangers.map((entry, index) => (
            <ListRow
              accessory="none"
              detail={`${entry.computer?.online === true ? "Online" : "Offline"} · Not accepted yet`}
              icon="desktop-outline"
              iconTone={colors.textTertiary}
              key={entry.entryId}
              label={entry.name}
              last={index === strangers.length - 1}
              onPress={busy ? undefined : () => askSignOut(entry, entry.name)}
              testID={`mobile-connect-entry-${entry.entryId}`}
            />
          ))}
        </ListSection>
      )}
      {problem === undefined ? null : (
        <ListSection title={here === undefined ? "Your computers" : undefined}>
          <ListNote last testID="mobile-connect-list-problem" text={problem} tone={colors.danger} />
        </ListSection>
      )}
      {devices.length === 0 ? null : (
        <ListSection title="Your devices">
          {devices.map((entry, index) => (
            <ListRow
              accessory="none"
              detail={`${PLATFORM_NAMES[entry.platform]} · ${
                entry.current
                  ? "This phone"
                  : `Last used ${messageTime(entry.lastUsedAt, new Date())}`
              }`}
              key={entry.entryId}
              label={entry.name}
              last={index === devices.length - 1}
              onPress={busy || entry.current ? undefined : () => askSignOut(entry, entry.name)}
              testID={`mobile-connect-entry-${entry.entryId}`}
            />
          ))}
        </ListSection>
      )}
    </>
  );
}

/** Where a computer is that this phone does not show yet; one it shows says only that it answers. */
const NOT_HERE: Readonly<Record<Exclude<ConnectComputerHere["here"], "on">, string>> = {
  off: "Not on this phone",
  adding: "Being added",
  waiting: "Not on this phone yet",
};

const hereWords = ({ here, online, refusal }: ConnectComputerHere): string =>
  [
    online ? "Online" : "Offline",
    ...(here === "on" ? [] : [NOT_HERE[here]]),
    // Said only where it is news: the row says already that it is offline.
    ...(refusal === undefined || refusal === "offline" ? [] : [connectAddRefusalWords(refusal)]),
  ].join(" · ");
