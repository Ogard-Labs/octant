import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import {
  connectAddressName,
  connectCodeRefusalWords,
  connectCodeWords,
  connectRefusalWords,
} from "@octant/client-runtime/connect-words";
import type { ConnectAbout, ConnectHostSignIn } from "@octant/contracts/octant-connect";
import { decodeUserEmailAddress } from "@octant/contracts/user-profile";
import {
  connectAddressFromTyped,
  readConnectTypedCode,
} from "@octant/domain/octant-connect-policy";
import { ConnectStep, StepButton, StepField, StepLinks } from "./ConnectStep";
import { openConnectTrip } from "./connectTrip";
import { keepSignInDraft, signInDraft } from "./signInDraft";
import { refusalWords, useStep } from "./useStep";
import { t, tShared } from "../language/translate";

export type PhoneSignIn = Pick<
  ConnectDevice,
  | "look"
  | "askEmailCode"
  | "offersPasskey"
  | "askPasskey"
  | "askProvider"
  | "enterCode"
  | "returned"
  | "stopSignIn"
  | "status"
>;

/**
 * Signing this phone in: the address, who the person is, then the code or the
 * browser. Nothing is contacted before Continue. The code page names the address
 * its code is for, since a code printed for another one can never work, and
 * leads back to change it.
 */
export function ConnectSignIn(props: {
  readonly connect: PhoneSignIn;
  readonly status: ConnectDeviceStatus;
  readonly offersProvider: boolean;
  /** The way in without a service, for a person who has none. */
  readonly onPairInstead?: (() => void) | undefined;
}) {
  const { connect, status } = props;
  const { failed, signIn, signedIn } = status;
  const [kept] = useState(() => signInDraft(connect));
  const [about, setAbout] = useState<ConnectAbout | undefined>(kept?.about);
  // A sign-in that ended starts from what it was made with, so the person need not find it again.
  const [address, setAddress] = useState(
    () => kept?.address ?? connectAddressName(signIn?.address ?? signedIn?.address ?? ""),
  );
  const [email, setEmail] = useState<string>(
    () =>
      kept?.email ?? (signIn?.via.kind === "email" ? signIn.via.email : (signedIn?.email ?? "")),
  );
  useEffect(() => keepSignInDraft(connect, { address, about, email }));
  // Asking again makes the code before it useless, which its mail does not say.
  const [renewed, setRenewed] = useState(false);

  if (signIn?.returns === true) return <TripStep connect={connect} signIn={signIn} />;
  if (signIn !== undefined) {
    return (
      <CodeStep
        connect={connect}
        key={signIn.requestId}
        onRenew={async (asked) => {
          // Read again when the app was closed since the service was last asked.
          const found = about ?? (await connect.look(signIn.address));
          if ("status" in found && found.status === "refused") {
            return tShared(connectRefusalWords(found.kind));
          }
          const service = "status" in found ? found.value : found;
          setAbout(service);
          const refusal = refusalWords(await connect.askEmailCode(service, asked));
          if (refusal === undefined) setRenewed(true);
          return refusal;
        }}
        renewed={renewed}
        signIn={signIn}
      />
    );
  }
  // The browser is gone by the time its answer was refused, so it is said here.
  const refused =
    failed === undefined
      ? undefined
      : tShared(connectCodeRefusalWords(failed.refusal, failed.signIn));
  if (about === undefined) {
    return (
      <AddressStep
        address={address}
        connect={connect}
        note={
          refused !== undefined || signedIn === undefined
            ? refused
            : t`This phone's sign-in to ${connectAddressName(signedIn.address)} has ended. Sign in again.`
        }
        onAddress={setAddress}
        onFound={setAbout}
        onPairInstead={props.onPairInstead}
      />
    );
  }
  return (
    <PersonStep
      about={about}
      connect={connect}
      email={email}
      note={refused}
      offersProvider={props.offersProvider}
      onAsk={() => setRenewed(false)}
      onChangeAddress={() => setAbout(undefined)}
      onEmail={setEmail}
    />
  );
}

function AddressStep(props: {
  readonly connect: PhoneSignIn;
  readonly address: string;
  readonly note: string | undefined;
  readonly onAddress: (address: string) => void;
  readonly onFound: (about: ConnectAbout) => void;
  readonly onPairInstead: (() => void) | undefined;
}) {
  const { address, connect } = props;
  const { busy, problem, run, setProblem } = useStep();
  return (
    <ConnectStep
      body={t("Your own, or that of someone you trust. Ogard Labs runs none.")}
      note={tShared(props.note)}
      step={1}
      title={t("Where is your Octant Connect?")}
    >
      <StepField
        action={t("Continue")}
        busy={busy}
        input={{
          enterKeyHint: "go",
          keyboardType: "url",
          placeholder: "octant.example.com",
        }}
        label={t("Address")}
        onChange={(value) => {
          props.onAddress(value);
          setProblem(undefined);
        }}
        onSubmit={() =>
          void run(async () => {
            const origin = connectAddressFromTyped(address);
            if (origin === undefined) return t("Enter the name alone, such as octant.example.com.");
            const found = await connect.look(origin);
            if (found.status === "refused") return tShared(connectRefusalWords(found.kind));
            props.onFound(found.value);
            return undefined;
          })
        }
        problem={problem}
        testID="mobile-connect-address"
        value={address}
      />
      {props.onPairInstead === undefined ? null : (
        <StepLinks
          links={[
            {
              label: t("I have none. Pair with a code"),
              onPress: props.onPairInstead,
              testID: "mobile-connect-pair-instead",
            },
          ]}
        />
      )}
    </ConnectStep>
  );
}

function PersonStep(props: {
  readonly connect: PhoneSignIn;
  readonly about: ConnectAbout;
  readonly email: string;
  readonly note: string | undefined;
  readonly offersProvider: boolean;
  readonly onAsk: () => void;
  readonly onChangeAddress: () => void;
  readonly onEmail: (email: string) => void;
}) {
  const { about, connect, email } = props;
  const { busy, problem, run, setProblem } = useStep();
  const provider = props.offersProvider ? about.provider : undefined;
  const name = connectAddressName(about.address);
  const [passkey, setPasskey] = useState(false);
  useEffect(() => {
    let live = true;
    void connect.offersPasskey(about.address).then((offers) => {
      if (live) setPasskey(offers);
    });
    return () => {
      live = false;
    };
  }, [about.address, connect]);
  const goToBrowser = (ask: PhoneSignIn["askPasskey"]) => () =>
    void run(async () => {
      const refusal = refusalWords(await ask(about));
      if (refusal === undefined) void openConnectTrip((await connect.status()).signIn, connect);
      return refusal;
    });
  return (
    <ConnectStep
      body={
        about.email
          ? t`${name} mails you an eight-digit code.`
          : t`${name} sends no mail. You print a code where it runs, for this address.`
      }
      note={tShared(props.note)}
      step={2}
      title={t("What is your email address?")}
    >
      <StepField
        action={about.email ? t("Send code") : t("Continue")}
        busy={busy}
        input={{
          autoComplete: "email",
          autoFocus: true,
          enterKeyHint: "go",
          keyboardType: "email-address",
          placeholder: "you@example.com",
          textContentType: "emailAddress",
        }}
        label={t("Email address")}
        onChange={(value) => {
          props.onEmail(value);
          setProblem(undefined);
        }}
        onSubmit={() =>
          void run(async () => {
            let asked;
            try {
              asked = decodeUserEmailAddress(email.trim());
            } catch {
              return t("That is not an email address.");
            }
            props.onAsk();
            return refusalWords(await connect.askEmailCode(about, asked));
          })
        }
        problem={problem}
        testID="mobile-connect-email"
        value={email}
      />
      {passkey ? (
        <StepButton
          disabled={busy}
          label={t("Use a passkey")}
          onPress={goToBrowser((service) => connect.askPasskey(service))}
          secondary
          testID="mobile-connect-passkey"
        />
      ) : null}
      {provider === undefined ? null : (
        <StepButton
          disabled={busy}
          label={t`Sign in with ${provider.name}`}
          onPress={goToBrowser((service) => connect.askProvider(service))}
          secondary
          testID="mobile-connect-provider"
        />
      )}
      <StepLinks
        disabled={busy}
        links={[
          {
            label: t("Use another Octant Connect"),
            onPress: props.onChangeAddress,
            testID: "mobile-connect-change-address",
          },
        ]}
      />
    </ConnectStep>
  );
}

/** The person is in their browser. Its answer goes to the sign-in by itself, so there is nothing to type. */
function TripStep(props: { readonly connect: PhoneSignIn; readonly signIn: ConnectHostSignIn }) {
  const { connect, signIn } = props;
  const { busy, run } = useStep();
  return (
    <ConnectStep
      body={tShared(connectCodeWords(signIn))}
      step={3}
      testID="mobile-connect-trip"
      title={t("Finish in your browser")}
    >
      <StepButton
        label={t("Open it again")}
        onPress={() => void openConnectTrip(signIn, connect)}
        secondary
        testID="mobile-connect-open-again"
      />
      <StepLinks
        disabled={busy}
        links={[
          {
            label: t("Sign in another way"),
            onPress: () => void run(async () => refusalWords(await connect.stopSignIn())),
            testID: "mobile-connect-cancel",
          },
        ]}
      />
    </ConnectStep>
  );
}

function CodeStep(props: {
  readonly connect: PhoneSignIn;
  readonly signIn: ConnectHostSignIn;
  readonly renewed: boolean;
  readonly onRenew: (
    email: Extract<ConnectHostSignIn["via"], { readonly kind: "email" }>["email"],
  ) => Promise<string | undefined>;
}) {
  const { connect, signIn } = props;
  const { via } = signIn;
  const [code, setCode] = useState("");
  const { busy, problem, run, setProblem } = useStep();
  const mailed = via.kind === "email" && via.delivery === "mail";
  const spent = signIn.triesLeft === 0;
  const enter = (typed: string): void =>
    void run(async () => {
      const refusal = await connect.enterCode(typed.trim());
      return refusal === undefined ? undefined : tShared(connectCodeRefusalWords(refusal, signIn));
    });
  // A whole code is sent as it is finished, typed, pasted or filled in from the
  // mail, and never the same one twice.
  const entered = useRef("");
  useEffect(() => {
    const { kind } = readConnectTypedCode(code);
    const whole = kind === "server" || (kind === "digits" && mailed);
    if (!whole || busy || spent || entered.current === code) return;
    entered.current = code;
    enter(code);
  });
  return (
    <ConnectStep
      body={tShared(connectCodeWords(signIn))}
      note={
        props.renewed && mailed ? t("A new code was asked for. Only the newest works.") : undefined
      }
      step={3}
      title={mailed ? t("Type the code from the mail") : t("Enter the code")}
    >
      <StepField
        action={t("Sign in")}
        busy={busy}
        code
        input={{
          autoCapitalize: "characters",
          autoComplete: "one-time-code",
          autoFocus: true,
          enterKeyHint: "go",
          // Opens on digits, and still reaches the letters of a printed code.
          ...(Platform.OS === "ios" && mailed
            ? { keyboardType: "numbers-and-punctuation" as const }
            : {}),
          placeholder: mailed ? "0000 0000" : "XXXX-XXXX-XXXX-XXXX",
          textContentType: "oneTimeCode",
        }}
        label={t("Code")}
        onChange={(value) => {
          setCode(groupedCode(value));
          setProblem(undefined);
        }}
        onSubmit={() => enter(code)}
        problem={spent ? t("That code has no tries left. Ask for a new one.") : problem}
        testID="mobile-connect-code"
        value={code}
      />
      <StepLinks
        disabled={busy}
        links={[
          ...(mailed
            ? [
                {
                  label: t("Send a new code"),
                  onPress: () => void run(() => props.onRenew(via.email)),
                  testID: "mobile-connect-new-code",
                },
              ]
            : []),
          {
            label: t("Use another email address"),
            onPress: () => void run(async () => refusalWords(await connect.stopSignIn())),
            testID: "mobile-connect-cancel",
          },
        ]}
      />
    </ConnectStep>
  );
}

/** What was typed, in the groups it is read in: `1234 5678`, or `ABCD-EFGH-…` as a server prints it. */
export function groupedCode(typed: string): string {
  const bare = typed.replace(/[^0-9a-z]/gi, "").toUpperCase();
  return /^\d{0,8}$/.test(bare)
    ? bare.replace(/^(\d{4})(?=\d)/, "$1 ")
    : bare.slice(0, 16).replace(/(.{4})(?=.)/g, "$1-");
}
