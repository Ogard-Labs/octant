import { useCallback, useEffect, useMemo, useState, type ComponentProps } from "react";
import { Alert, AppState, Linking, Platform, Pressable, StyleSheet, View } from "react-native";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import {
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
  ConnectPlatform,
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

const PLATFORMS: Readonly<Record<ConnectPlatform, string>> = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  ios: "iPhone or iPad",
  android: "Android",
  browser: "Browser",
};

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
  | "signOut"
  | "signOutEntry"
>;

export interface ConnectPanelProps {
  readonly connect: PhoneConnect;
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  /** Whether a sign-in through the service's provider is offered here. */
  readonly offersProvider: boolean;
  readonly onOpenComputer?: ((hostId: string) => void) | undefined;
  readonly onAddComputer?: (() => void) | undefined;
}

/**
 * This phone's sign-in to an Octant Connect: the address, a way to sign in,
 * the code, and then the person's computers and devices. Nothing is contacted
 * before Continue, and reading the list opens nothing.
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
  const { connect, hosts, signedIn } = props;
  const { colors } = useTheme();
  const [account, setAccount] = useState<ConnectAccount>();
  const { busy, problem, run, setProblem } = useStep();
  const refresh = useCallback(async () => {
    const reply = await connect.account();
    if (reply.status === "ok") setAccount(reply.value);
    setProblem(reply.status === "ok" ? undefined : connectRefusalWords(reply.kind));
  }, [connect, setProblem]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const pairedWith = ({ computer }: ConnectAccountEntry) =>
    // A name on the list proves nothing; the pairing record says which computer it is.
    hosts.find(
      (host) =>
        host.hostId === computer?.hostId &&
        host.hostKeyFingerprint === computer.identityFingerprint,
    );
  const askSignOut = (entry: ConnectAccountEntry, name: string): void =>
    Alert.alert(
      `Sign out ${name}?`,
      entry.computer === undefined
        ? "It can no longer use Octant Connect. It stays paired with your computers and still connects directly. If you lost it, revoke it on each computer too."
        : "It leaves this list, and connections to it through Octant Connect close. Devices stay paired with it.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: () =>
            void run(async () => {
              const refusal = refusalWords(await connect.signOutEntry(entry.entryId));
              if (refusal === undefined) await refresh();
              return refusal;
            }),
        },
      ],
    );
  const askComputer = (entry: ConnectAccountEntry): void => {
    const paired = pairedWith(entry);
    const name = paired?.label ?? entry.name;
    const open =
      paired === undefined
        ? props.onAddComputer
        : props.onOpenComputer && (() => props.onOpenComputer?.(paired.hostId));
    Alert.alert(name, computerWords(entry, paired !== undefined), [
      ...(open === undefined
        ? []
        : [{ text: paired === undefined ? "Add computer" : "Open", onPress: open }]),
      { text: "Sign out…", style: "destructive", onPress: () => askSignOut(entry, name) },
      { text: "Cancel", style: "cancel" },
    ]);
  };
  const askSignOutHere = (): void =>
    Alert.alert(
      "Sign out of Octant Connect?",
      "This phone stays paired with your computers and still connects directly. It can no longer reach them through Octant Connect.",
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
                `${connectAddressName(signedIn.address)} did not hear of it. Sign this phone out from another device too.`,
              );
              return undefined;
            });
          },
        },
      ],
    );

  const entries = [...(account?.entries ?? [])].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
  const computers = entries.filter(({ computer }) => computer !== undefined);
  const devices = entries.filter(({ computer }) => computer === undefined);
  return (
    <>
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
      {account === undefined ? (
        problem === undefined ? (
          <SkeletonRows plain rows={3} />
        ) : null
      ) : (
        <>
          <ListSection
            footer="Being on this list opens nothing. Pair with each computer once, on the same network, using its own code."
            title="Computers"
          >
            {computers.length === 0 ? (
              <ListNote
                last
                text="No computer is listed yet. List one in Settings › Octant Connect on that computer."
                tone={colors.textSecondary}
              />
            ) : null}
            {computers.map((entry, index) => {
              const paired = pairedWith(entry);
              return (
                <ListRow
                  accessory="none"
                  detail={computerWords(entry, paired !== undefined)}
                  icon="desktop-outline"
                  iconTone={paired === undefined ? undefined : colors.paletteBlue}
                  key={entry.entryId}
                  label={paired?.label ?? entry.name}
                  last={index === computers.length - 1}
                  onPress={busy ? undefined : () => askComputer(entry)}
                  testID={`mobile-connect-entry-${entry.entryId}`}
                />
              );
            })}
          </ListSection>
          <ListSection title="Devices">
            {devices.map((entry, index) => (
              <ListRow
                accessory="none"
                detail={`${PLATFORMS[entry.platform]} · ${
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
        </>
      )}
    </>
  );
}

function computerWords({ computer, lastUsedAt }: ConnectAccountEntry, paired: boolean): string {
  return [
    computer?.online === true ? "Online" : `Last seen ${messageTime(lastUsedAt, new Date())}`,
    ...(computer?.reachable === true ? ["Reachable through Connect"] : []),
    paired ? "Paired" : "Not paired",
  ].join(" · ");
}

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
