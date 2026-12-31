import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Alert, AppState } from "react-native";
import type {
  ConnectComputerHere,
  ConnectComputers,
} from "@octant/client-runtime/connect-computers";
import type { ConnectDevice } from "@octant/client-runtime/connect-device";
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
import {
  ConnectDeleteAccount,
  ConnectGoesSection,
  ConnectTermsRows,
  useConnectNotices,
} from "./ConnectTermsAndData";
import { dropSignInDraft } from "./signInDraft";
import { askSignOutHere } from "./signOutHere";
import { useConnectStatus } from "./useConnectStatus";
import { refusalWords, useStep } from "./useStep";
import { t, tShared } from "../language/translate";

const REFRESH_MS = 30_000;

export type PhoneConnect = Pick<
  ConnectDevice,
  | "status"
  | "subscribe"
  | "look"
  | "terms"
  | "askEmailCode"
  | "offersPasskey"
  | "askPasskey"
  | "askProvider"
  | "enterCode"
  | "returned"
  | "stopSignIn"
  | "account"
  | "confirm"
  | "tryAgain"
  | "signOut"
  | "signOutEntry"
  | "notices"
  | "acceptTerms"
  | "leaving"
  | "deleteAccount"
  | "keepAccount"
>;

export interface ConnectPanelProps {
  readonly connect: PhoneConnect;
  readonly computers: Pick<ConnectComputers, "current" | "subscribe" | "sync" | "use" | "replace">;
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  /** Whether a sign-in through the service's provider is offered here. */
  readonly offersProvider: boolean;
  readonly onOpenComputer?: ((hostId: string) => void) | undefined;
  /** Opens pairing with a code, for a person who has no Octant Connect. */
  readonly onPairInstead?: (() => void) | undefined;
  /** Leaves for the threads once this phone is in; without it the computers are shown at once. */
  readonly onDone?: (() => void) | undefined;
  /**
   * The question about notifications the way in ends on, which leads to the
   * threads itself. Absent where this phone can have none.
   */
  readonly notificationStep?: ((onDone: () => void) => ReactNode) | undefined;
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
  const [asking, setAsking] = useState(false);
  const { problem, signIn, signedIn } = status ?? {};
  const inNow = signIn === undefined && signedIn?.ended === false ? signedIn : undefined;
  const isIn = inNow?.standing.kind === "in";
  const onTheWay = status !== undefined && problem === undefined && !isIn;
  useEffect(() => {
    if (onTheWay) setArriving(true);
  }, [onTheWay]);
  const isSignedIn = inNow !== undefined;
  const [deleting, setDeleting] = useState(false);
  const { notices, refresh } = useConnectNotices(connect, inNow?.entryId);
  useEffect(() => {
    if (isSignedIn) dropSignInDraft(connect);
    else setDeleting(false);
  }, [connect, isSignedIn]);
  if (status === undefined) return <SkeletonRows plain rows={2} />;
  if (problem !== undefined) {
    return (
      <ListSection footer={tShared(connectRefusalWords(problem))}>
        <ListRow label={t("This phone could not read its sign-in")} last />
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
  if (deleting) {
    return (
      <ConnectDeleteAccount
        connect={connect}
        onClose={() => {
          setDeleting(false);
          void refresh();
        }}
        signedIn={inNow}
      />
    );
  }
  const goes =
    notices?.goesAt === undefined ? null : (
      <ConnectGoesSection
        address={inNow.address}
        connect={connect}
        goesAt={notices.goesAt}
        onAnswered={refresh}
      />
    );
  if (!isIn) {
    return (
      <>
        {goes}
        <ConnectAcceptance connect={connect} onDelete={() => setDeleting(true)} signedIn={inNow} />
      </>
    );
  }
  if (arriving && props.onDone !== undefined) {
    const { notificationStep, onDone } = props;
    const leave = () => {
      setArriving(false);
      onDone();
    };
    if (asking && notificationStep !== undefined) return notificationStep(leave);
    return (
      <ConnectArrival
        asksMore={notificationStep !== undefined}
        computers={props.computers}
        connect={connect}
        hosts={props.hosts}
        onDone={notificationStep === undefined ? leave : () => setAsking(true)}
        signedIn={inNow}
      />
    );
  }
  return (
    <>
      {goes}
      <Entries {...props} />
      <ListSection testID="mobile-connect-account" title={t("Signed in")}>
        <ListRow detail={connectAddressName(inNow.address)} label={inNow.email} />
        {notices?.terms === undefined ? null : (
          <ConnectTermsRows connect={connect} onAnswered={refresh} terms={notices.terms} />
        )}
        <ListRow
          accessory="none"
          label={t("Sign out")}
          labelTone={colors.danger}
          onPress={() => askSignOutHere(connect, inNow)}
          testID="mobile-connect-sign-out"
        />
        <ListRow
          accessory="none"
          label={t("Delete my account…")}
          labelTone={colors.danger}
          last
          onPress={() => setDeleting(true)}
          testID="mobile-connect-delete-account"
        />
      </ListSection>
    </>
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
    setProblem(reply.status === "ok" ? undefined : tShared(connectRefusalWords(reply.kind)));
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
      t`Sign out ${name}?`,
      computer === undefined
        ? t(
            "It can no longer use Octant Connect. If you lost it, sign it out on one of your computers instead, in Settings › Computers & devices. That also takes it off all of them.",
          )
        : t(
            "It can no longer be reached through Octant Connect. To take it off your other apps too, sign it out on one of your computers, in Settings › Computers & devices.",
          ),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Sign out"),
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
  const attempt = (step: Promise<void>): void =>
    void step.catch(() => setProblem(t("Couldn't do that. Try again.")));
  const askReplace = (hostId: string, name: string): void =>
    Alert.alert(
      t`Replace ${name}?`,
      t(
        "This computer is not the one you paired with. Replace it only if you reinstalled Octant there.",
      ),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Replace"),
          style: "destructive",
          onPress: () => attempt(computers.replace(hostId)),
        },
      ],
    );
  // A phone cannot take a computer off the list, so it does not offer to sign one out.
  const askComputer = (computer: ConnectComputerHere, name: string): void => {
    const { here: has, hostId } = computer;
    Alert.alert(name, hereWords(computer), [
      ...(has === "changed"
        ? [{ text: t("Replace…"), onPress: () => askReplace(hostId, name) }]
        : []),
      has === "off"
        ? { text: t("Show on this phone"), onPress: () => attempt(computers.use(hostId, true)) }
        : { text: t("Take off this phone"), onPress: () => attempt(computers.use(hostId, false)) },
      { text: t("Cancel"), style: "cancel" },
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
          footer={t(
            "They connect by themselves. Touch and hold one to take it off this phone. Sign one out in Settings › Computers & devices on a computer.",
          )}
          title={t("Your computers")}
        >
          {here.length + strangers.length === 0 ? (
            <ListNote
              last
              text={t(
                "No computer is signed in now. On a computer, sign in in Settings › Computers & devices.",
              )}
              tone={colors.textSecondary}
            />
          ) : null}
          {here.map((computer, index) => {
            const name =
              hosts.find(({ hostId }) => hostId === computer.hostId)?.label ?? computer.name;
            const ask = () => askComputer(computer, name);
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
                iconColor={computer.here === "on" ? colors.textPrimary : colors.textTertiary}
                key={computer.hostId}
                label={name}
                last={index === here.length + strangers.length - 1}
                longPressLabel={t("Computer actions")}
                onLongPress={ask}
                onPress={opens ?? ask}
                testID={`mobile-connect-computer-${computer.hostId}`}
              />
            );
          })}
          {strangers.map((entry, index) => (
            <ListRow
              accessory="none"
              detail={
                entry.computer?.online === true
                  ? t`Online · Not accepted yet`
                  : t`Offline · Not accepted yet`
              }
              icon="desktop-outline"
              iconColor={colors.textTertiary}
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
        <ListSection title={here === undefined ? t("Your computers") : undefined}>
          <ListNote
            last
            testID="mobile-connect-list-problem"
            text={tShared(problem)}
            tone={colors.danger}
          />
        </ListSection>
      )}
      {devices.length === 0 ? null : (
        <ListSection title={t("Your devices")}>
          {devices.map((entry, index) => (
            <ListRow
              accessory="none"
              detail={`${tShared(PLATFORM_NAMES[entry.platform])} · ${
                entry.current
                  ? t("This phone")
                  : t`Last used ${messageTime(entry.lastUsedAt, new Date())}`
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
  off: t("Not on this phone"),
  adding: t("Being added"),
  waiting: t("Not on this phone yet"),
  changed: t("Not the computer you paired with"),
};

const hereWords = ({ here, online, reachable, refusal }: ConnectComputerHere): string =>
  [
    online ? t("Online") : t("Offline"),
    ...(here === "on" ? [] : [NOT_HERE[here]]),
    ...(here === "on" && online && !reachable && refusal === undefined
      ? [t("Not reached through Connect")]
      : []),
    // Said only where it is news: the row says already that it is offline.
    ...(refusal === undefined || refusal === "offline"
      ? []
      : [tShared(connectAddRefusalWords(refusal))]),
  ].join(" · ");
