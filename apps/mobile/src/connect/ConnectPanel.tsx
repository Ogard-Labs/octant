import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { Alert, AppState, Linking, Platform, Pressable, StyleSheet, View } from "react-native";
import type {
  ConnectComputerHere,
  ConnectComputers,
} from "@octant/client-runtime/connect-computers";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import {
  PLATFORM_NAMES,
  connectAddRefusalWords,
  connectAddressName,
  connectCodeWords,
  connectRefusalWords,
} from "@octant/client-runtime/connect-words";
import type {
  ConnectAbout,
  ConnectAccount,
  ConnectAccountEntry,
  ConnectHostRefusalKind,
  ConnectHostSignIn,
} from "@octant/contracts/octant-connect";
import { decodeUserEmailAddress } from "@octant/contracts/user-profile";
import { connectAddressFromTyped } from "@octant/domain/octant-connect-policy";
import { radii, space, typography, useTheme } from "../../design-system";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SkeletonRows } from "../ui/SkeletonRows";
import { Text, TextInput } from "../ui/Text";
import { messageTime } from "../ui/turnTime";
import { useConnectStatus } from "./useConnectStatus";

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
}

/**
 * This phone's sign-in to an Octant Connect: the address, a way to sign in,
 * the code from the mail, the code a computer accepts it by, and then the
 * person's computers. Nothing is contacted before Continue.
 */
export function ConnectPanel(props: ConnectPanelProps) {
  const { connect } = props;
  const status = useConnectStatus(connect);
  if (status === undefined) return <SkeletonRows plain rows={2} />;
  const { problem, signIn, signedIn } = status;
  if (problem !== undefined) {
    return (
      <ListSection footer={connectRefusalWords(problem)}>
        <ListRow label="This phone could not read its sign-in" last />
      </ListSection>
    );
  }
  if (signIn !== undefined) {
    return <CodeStep connect={connect} key={signIn.requestId} signIn={signIn} />;
  }
  if (signedIn === undefined || signedIn.ended) {
    return (
      <AddressStep
        connect={connect}
        ended={signedIn !== undefined}
        offersProvider={props.offersProvider}
        startAddress={signedIn?.address}
      />
    );
  }
  return <Account {...props} signedIn={signedIn} />;
}

function AddressStep(props: {
  readonly connect: PhoneConnect;
  readonly offersProvider: boolean;
  /** The address of a sign-in that ended, so the person need not find it again. */
  readonly startAddress: string | undefined;
  readonly ended: boolean;
}) {
  const { connect } = props;
  const { colors } = useTheme();
  const [address, setAddress] = useState(connectAddressName(props.startAddress ?? ""));
  const [about, setAbout] = useState<ConnectAbout>();
  const [email, setEmail] = useState("");
  const { busy, problem, run, setProblem } = useStep();

  if (about === undefined) {
    return (
      <FieldStep
        action="Continue"
        busy={busy}
        footer="Your own Octant Connect, or that of someone you trust. Nothing is contacted until you press Continue. Ogard Labs runs no Octant Connect."
        input={{ keyboardType: "url" }}
        label="Address"
        note={
          props.ended
            ? `This phone's sign-in to ${connectAddressName(props.startAddress ?? "")} has ended. Sign in again.`
            : undefined
        }
        onChange={(value) => {
          setAddress(value);
          setProblem(undefined);
        }}
        onSubmit={() =>
          run(async () => {
            const origin = connectAddressFromTyped(address);
            if (origin === undefined) return "Enter the name alone, such as octant.example.com.";
            const found = await connect.look(origin);
            if (found.status === "refused") return connectRefusalWords(found.kind);
            setAbout(found.value);
            return undefined;
          })
        }
        placeholder="octant.example.com"
        problem={problem}
        testID="mobile-connect-address"
        value={address}
      />
    );
  }

  const provider = props.offersProvider ? about.provider : undefined;
  return (
    <>
      <ListSection>
        <ListRow
          accessory="none"
          detail={connectAddressName(about.address)}
          label="Address"
          last
          onPress={
            busy
              ? undefined
              : () => {
                  setAbout(undefined);
                  setProblem(undefined);
                }
          }
          testID="mobile-connect-change-address"
          value="Change"
          valueTone={colors.accent}
        />
      </ListSection>
      <FieldStep
        action={about.email ? "Send code" : "Continue"}
        busy={busy}
        footer={
          about.email
            ? "An eight-digit code is mailed to you."
            : "It sends no mail. Print a code where it runs, and type it here."
        }
        input={{
          autoComplete: "email",
          keyboardType: "email-address",
          textContentType: "emailAddress",
        }}
        label="Email address"
        onChange={(value) => {
          setEmail(value);
          setProblem(undefined);
        }}
        onSubmit={() =>
          run(async () => {
            let asked;
            try {
              asked = decodeUserEmailAddress(email.trim());
            } catch {
              return "That is not an email address.";
            }
            return refusalWords(await connect.askEmailCode(about, asked));
          })
        }
        placeholder="you@example.com"
        problem={problem}
        testID="mobile-connect-email"
        value={email}
      />
      {provider === undefined ? null : (
        <ListSection footer="Opens in your browser, which then shows a code to type here.">
          <ListRow
            accessory="none"
            label={`Sign in with ${provider.name}`}
            labelTone={colors.accent}
            last
            onPress={
              busy
                ? undefined
                : () =>
                    void run(async () => {
                      const refusal = refusalWords(await connect.askProvider(about));
                      openProviderPage((await connect.status()).signIn);
                      return refusal;
                    })
            }
            testID="mobile-connect-provider"
          />
        </ListSection>
      )}
    </>
  );
}

function CodeStep(props: { readonly connect: PhoneConnect; readonly signIn: ConnectHostSignIn }) {
  const { connect, signIn } = props;
  const { via } = signIn;
  const { colors } = useTheme();
  const [code, setCode] = useState("");
  const { busy, problem, run, setProblem } = useStep();
  return (
    <>
      <FieldStep
        action="Sign in"
        busy={busy}
        footer={connectCodeWords(signIn)}
        input={{
          autoCapitalize: "characters",
          autoComplete: "one-time-code",
          textContentType: "oneTimeCode",
        }}
        label="Code"
        onChange={(value) => {
          setCode(value);
          setProblem(undefined);
        }}
        onSubmit={() => run(async () => refusalWords(await connect.enterCode(code.trim())))}
        placeholder="Code"
        problem={
          signIn.triesLeft === 0
            ? "That code has no tries left. Cancel, then ask for a new one."
            : problem
        }
        testID="mobile-connect-code"
        value={code}
      />
      <ListSection>
        {via.kind === "provider" ? (
          <ListRow
            accessory="none"
            label={`Open ${via.name}`}
            labelTone={colors.accent}
            onPress={() => openProviderPage(signIn)}
            testID="mobile-connect-open-provider"
          />
        ) : null}
        <ListRow
          accessory="none"
          label="Cancel"
          labelTone={colors.accent}
          last
          onPress={busy ? undefined : () => void run(async () => void (await connect.stopSignIn()))}
          testID="mobile-connect-cancel"
        />
      </ListSection>
    </>
  );
}

function Account(
  props: ConnectPanelProps & {
    readonly signedIn: NonNullable<ConnectDeviceStatus["signedIn"]>;
  },
) {
  const { connect, signedIn } = props;
  const { colors } = useTheme();
  const { busy, problem, run } = useStep();
  const askSignOutHere = (): void =>
    Alert.alert(
      "Sign out of Octant Connect?",
      "The computers this phone got through it leave the phone. What you paired with a code stays. If you sign in again, you accept this phone again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: () => {
            void run(async () => {
              // The key is gone from the phone either way.
              if ((await connect.signOut()) === undefined) return undefined;
              Alert.alert(
                "Signed out on this phone",
                `${connectAddressName(signedIn.address)} did not hear of it. Sign this phone out on one of your computers too.`,
              );
              return undefined;
            });
          },
        },
      ],
    );
  return (
    <>
      {signedIn.standing.kind === "in" ? null : (
        <Standing connect={connect} standing={signedIn.standing} />
      )}
      <ListSection testID="mobile-connect-account" title="Signed in">
        {problem === undefined ? null : (
          <ListNote testID="mobile-connect-problem" text={problem} tone={colors.danger} />
        )}
        <ListRow detail={connectAddressName(signedIn.address)} label={signedIn.email} />
        <ListRow
          accessory="none"
          label="Sign out"
          labelTone={colors.danger}
          last
          onPress={busy ? undefined : askSignOutHere}
          testID="mobile-connect-sign-out"
        />
      </ListSection>
      {signedIn.standing.kind === "in" ? <Entries {...props} /> : null}
    </>
  );
}

/** What is left before this phone has the person's computers. */
function Standing(props: {
  readonly connect: PhoneConnect;
  readonly standing: NonNullable<ConnectDeviceStatus["signedIn"]>["standing"];
}) {
  const { connect, standing } = props;
  const { colors } = useTheme();
  const { busy, problem, run } = useStep();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        code: {
          color: colors.textPrimary,
          fontSize: typography.hero.fontSize,
          fontVariant: ["tabular-nums"],
          fontWeight: "600",
          letterSpacing: 2,
          paddingVertical: space.lg,
          textAlign: "center",
        },
      }),
    [colors],
  );
  const shown = (code: string) => (
    <Text
      accessibilityLabel={`Code ${code}`}
      accessibilityLiveRegion="polite"
      style={styles.code}
      testID="mobile-connect-join-code"
    >
      {code}
    </Text>
  );
  switch (standing.kind) {
    case "waiting":
      return (
        <ListSection
          footer="Open Octant on a computer you already use. It asks whether to accept this phone, and must show the same code. You do this once."
          testID="mobile-connect-waiting"
          title="Accept this phone"
        >
          {standing.code === undefined ? (
            <ListNote last text="Waiting for one of your computers…" tone={colors.textSecondary} />
          ) : (
            shown(standing.code)
          )}
        </ListSection>
      );
    case "confirm": {
      const { code } = standing;
      return (
        <ListSection
          footer="Your list of computers was started over, so this phone was accepted again. If none of your computers showed this code, someone else did it. Signing out keeps your computers off their list, and you check who can open your mail."
          testID="mobile-connect-confirm"
          title="Did your computer show this code?"
        >
          {shown(code)}
          {problem === undefined ? null : <ListNote text={problem} tone={colors.danger} />}
          <ListRow
            accessory="none"
            label="Same code"
            onPress={
              busy
                ? undefined
                : () => void run(async () => refusalWords(await connect.confirm(code)))
            }
            testID="mobile-connect-same-code"
          />
          <ListRow
            accessory="none"
            label="Not the same, sign out"
            labelTone={colors.danger}
            last
            onPress={
              busy
                ? undefined
                : () =>
                    void run(async () => {
                      await connect.signOut();
                      return undefined;
                    })
            }
            testID="mobile-connect-not-same"
          />
        </ListSection>
      );
    }
    case "no-computer":
      return (
        <ListSection testID="mobile-connect-no-computer" title="Accept this phone">
          <ListNote
            last
            text="None of your computers is signed in yet. On a computer, open Settings › Octant Connect and sign in with the same address. Then accept this phone there."
          />
        </ListSection>
      );
    case "service-older":
      return (
        <ListSection testID="mobile-connect-older" title="Update Octant Connect">
          <ListNote
            last
            text="This Octant Connect is older than this app, so it cannot bring your computers here. Update it where it runs."
          />
        </ListSection>
      );
    default:
      return <SkeletonRows plain rows={2} />;
  }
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
        ? "It can no longer use Octant Connect. If you lost it, sign it out on one of your computers instead, in Settings › Octant Connect. That also takes it off all of them."
        : "It can no longer be reached through Octant Connect. To take it off your other apps too, sign it out on one of your computers, in Settings › Octant Connect.",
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
    const { onOpenComputer } = props;
    const use = (on: boolean) => () =>
      void computers.use(hostId, on).catch(() => setProblem("Couldn't do that. Try again."));
    Alert.alert(name, hereWords(computer), [
      ...(computer.here === "on" && onOpenComputer !== undefined
        ? [{ text: "Open", onPress: () => onOpenComputer(hostId) }]
        : []),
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

  const devices = [...(account?.entries ?? [])]
    .filter(({ computer }) => computer === undefined)
    .sort((left, right) => left.name.localeCompare(right.name));
  return (
    <>
      {here === undefined ? (
        <SkeletonRows plain rows={2} />
      ) : (
        <ListSection
          footer="They connect by themselves, at home and away. Tap one to take it off this phone."
          title="Your computers"
        >
          {here.length === 0 ? (
            <ListNote
              last
              text="No computer is signed in now. On a computer, sign in in Settings › Octant Connect."
              tone={colors.textSecondary}
            />
          ) : null}
          {here.map((computer, index) => {
            const name =
              hosts.find(({ hostId }) => hostId === computer.hostId)?.label ?? computer.name;
            const entry = account?.entries.find(
              (each) => each.computer?.identityFingerprint === computer.identityFingerprint,
            );
            return (
              <ListRow
                accessory={computer.here === "on" ? "check" : "none"}
                detail={hereWords(computer)}
                icon="desktop-outline"
                iconTone={computer.here === "on" ? colors.paletteBlue : undefined}
                key={computer.hostId}
                label={name}
                last={index === here.length - 1}
                onPress={() => askComputer(computer, name, entry)}
                testID={`mobile-connect-computer-${computer.hostId}`}
              />
            );
          })}
        </ListSection>
      )}
      {problem === undefined ? null : (
        <ListSection>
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

const HERE: Readonly<Record<ConnectComputerHere["here"], string>> = {
  on: "On this phone",
  off: "Not on this phone",
  adding: "Being added",
  waiting: "Not on this phone yet",
};

const hereWords = ({ here, online, refusal }: ConnectComputerHere): string =>
  [
    online ? "Online" : "Offline",
    HERE[here],
    // Said only where it is news: the row says already that it is offline.
    ...(refusal === undefined || refusal === "offline" ? [] : [connectAddRefusalWords(refusal)]),
  ].join(" · ");

const refusalWords = (kind: ConnectHostRefusalKind | undefined): string | undefined =>
  kind === undefined ? undefined : connectRefusalWords(kind);

/** The provider's page belongs in the person's own browser, where they are signed in to it. */
function openProviderPage(signIn: ConnectHostSignIn | undefined): void {
  if (signIn?.via.kind === "provider") {
    void Linking.openURL(signIn.via.openUrl).catch(() => undefined);
  }
}

/** One request at a time, and why the last one did not do what was asked. */
function useStep() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const run = useCallback(async (step: () => Promise<string | undefined>): Promise<void> => {
    setBusy(true);
    try {
      setProblem(await step());
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, problem, run, setProblem };
}

function FieldStep(props: {
  readonly label: string;
  readonly footer: string;
  readonly note?: string | undefined;
  readonly placeholder: string;
  readonly input: Partial<ComponentProps<typeof TextInput>>;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly action: string;
  readonly onSubmit: () => Promise<void>;
  readonly problem: string | undefined;
  readonly busy: boolean;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        input: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          minHeight: Platform.OS === "android" ? 48 : 44,
          paddingHorizontal: space.md,
          paddingVertical: 12,
        },
        below: {
          gap: space.md,
          marginBottom: space.lg,
          maxWidth: 720,
          paddingHorizontal: space.md,
          width: "100%",
          alignSelf: "center",
        },
        problem: {
          color: colors.danger,
          fontSize: typography.detail.fontSize,
          lineHeight: 18,
          paddingHorizontal: space.md,
        },
        button: {
          alignItems: "center",
          backgroundColor: colors.send,
          borderRadius: radii.md,
          justifyContent: "center",
          minHeight: 48,
          paddingHorizontal: space.md,
          paddingVertical: 13,
        },
        buttonLabel: {
          color: colors.sendLabel,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
          textAlign: "center",
        },
      }),
    [colors],
  );
  const ready = !props.busy && props.value.trim() !== "";
  return (
    <>
      <ListSection footer={props.footer} title={props.label}>
        {props.note === undefined ? null : <ListNote text={props.note} />}
        <TextInput
          accessibilityLabel={props.label}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!props.busy}
          onChangeText={props.onChange}
          onSubmitEditing={() => {
            if (ready) void props.onSubmit();
          }}
          placeholder={props.placeholder}
          placeholderTextColor={colors.textTertiary}
          spellCheck={false}
          style={styles.input}
          testID={props.testID}
          value={props.value}
          {...props.input}
        />
      </ListSection>
      <View style={styles.below}>
        {props.problem === undefined ? null : (
          <Text
            accessibilityLiveRegion="polite"
            style={styles.problem}
            testID="mobile-connect-problem"
          >
            {props.problem}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy: props.busy, disabled: !ready }}
          disabled={!ready}
          onPress={() => void props.onSubmit()}
          style={[styles.button, ready ? null : { opacity: 0.4 }]}
          testID={`${props.testID}-submit`}
        >
          <Text style={styles.buttonLabel}>{props.action}</Text>
        </Pressable>
      </View>
    </>
  );
}
