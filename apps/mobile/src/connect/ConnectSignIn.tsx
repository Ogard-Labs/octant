import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import {
  connectAddressName,
  connectCodeRefusalWords,
  connectCodeWords,
  connectRefusalWords,
} from "@octant/client-runtime/connect-words";
import type {
  ConnectAbout,
  ConnectAddress,
  ConnectHostRefusalKind,
  ConnectHostSignIn,
  ConnectTerms,
} from "@octant/contracts/octant-connect";
import { decodeUserEmailAddress } from "@octant/contracts/user-profile";
import {
  connectAddressFromTyped,
  readConnectTypedCode,
} from "@octant/domain/octant-connect-policy";
import {
  PUBLIC_OCTANT_CONNECT,
  PUBLIC_OCTANT_CONNECT_PAGES,
} from "@octant/domain/public-octant-connect";
import {
  ConnectStep,
  StepButton,
  StepField,
  StepLinks,
  StepNote,
  connectProgress,
} from "./ConnectStep";
import { ConnectTermsSentence } from "./ConnectTermsAndData";
import { openConnectTrip } from "./connectTrip";
import { keepSignInDraft, signInDraft } from "./signInDraft";
import { refusalWords, useStep } from "./useStep";
import { t, tShared } from "../language/translate";

export type PhoneSignIn = Pick<
  ConnectDevice,
  | "look"
  | "terms"
  | "askEmailCode"
  | "offersPasskey"
  | "askPasskey"
  | "askProvider"
  | "enterCode"
  | "returned"
  | "stopSignIn"
  | "status"
>;

/** Asks an address what it is and what signing in there accepts, so that the second is never late. */
type Find = (
  address: string,
) => Promise<
  | { readonly status: "ok"; readonly value: ConnectAbout }
  | { readonly status: "refused"; readonly kind: ConnectHostRefusalKind }
>;

/**
 * Signing this phone in: the address, who the person is, then the code or the
 * browser. A new sign-in first chooses which Connect to use; only a service
 * of their own needs an address. Nothing is contacted before they press a
 * button. The code page names the address its code is for, since a code printed
 * for another one can never work, and leads back to change it.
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
  const [terms, setTerms] = useState<ConnectTerms | undefined>(kept?.terms);
  // A sign-in that ended starts from what it was made with, so the person need not find it again.
  const started = signIn?.address ?? signedIn?.address;
  const [ownServer, setOwnServer] = useState<boolean | undefined>(() =>
    kept !== undefined
      ? kept.ownServer
      : PUBLIC_OCTANT_CONNECT === undefined
        ? true
        : started === undefined
          ? undefined
          : started !== PUBLIC_OCTANT_CONNECT,
  );
  const here = ownServer === false ? PUBLIC_OCTANT_CONNECT : undefined;
  const [address, setAddress] = useState(
    () => kept?.address ?? (here === undefined ? connectAddressName(started ?? "") : ""),
  );
  const [email, setEmail] = useState<string>(
    () =>
      kept?.email ?? (signIn?.via.kind === "email" ? signIn.via.email : (signedIn?.email ?? "")),
  );
  useEffect(() => keepSignInDraft(connect, { address, about, terms, email, ownServer }));
  const find: Find = async (at) => {
    // The service Octant comes with has its pages here, so it is not asked for them.
    const [found, accepts] = await Promise.all([
      connect.look(at),
      at === PUBLIC_OCTANT_CONNECT ? undefined : connect.terms(at),
    ]);
    if (found.status === "ok") {
      setAbout(found.value);
      setTerms(accepts);
    }
    return found;
  };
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
          const found = about ?? (await find(signIn.address));
          if ("status" in found && found.status === "refused") {
            return tShared(connectRefusalWords(found.kind));
          }
          const service = "status" in found ? found.value : found;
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
  const note =
    refused !== undefined || signedIn === undefined || about !== undefined
      ? refused
      : t`This phone's sign-in to ${connectAddressName(signedIn.address)} has ended. Sign in again.`;
  if (ownServer === undefined && PUBLIC_OCTANT_CONNECT !== undefined) {
    return (
      <ConnectStep
        body={t("Octant Cloud is run by Ogard Labs. Or use an Octant Connect of your own.")}
        note={tShared(note)}
        title={t("Choose your Octant Connect")}
      >
        <StepButton
          label={t("Octant Cloud")}
          onPress={() => setOwnServer(false)}
          testID="mobile-connect-use-octants"
        />
        <StepButton
          label={t("Use your own Connect")}
          onPress={() => setOwnServer(true)}
          secondary
          testID="mobile-connect-use-own"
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
  const service = about?.address ?? here;
  if (service === undefined) {
    return (
      <AddressStep
        address={address}
        find={find}
        note={note}
        onAddress={setAddress}
        onPairInstead={props.onPairInstead}
        onUseOctants={() => setOwnServer(false)}
      />
    );
  }
  return (
    <PersonStep
      about={about}
      address={service}
      connect={connect}
      email={email}
      find={find}
      note={note}
      offersProvider={props.offersProvider}
      onAsk={() => setRenewed(false)}
      onChangeAddress={() => {
        setAbout(undefined);
        setOwnServer(true);
      }}
      onEmail={setEmail}
      pages={service === PUBLIC_OCTANT_CONNECT ? PUBLIC_OCTANT_CONNECT_PAGES : terms}
    />
  );
}

function AddressStep(props: {
  readonly find: Find;
  readonly address: string;
  readonly note: string | undefined;
  readonly onAddress: (address: string) => void;
  readonly onPairInstead: (() => void) | undefined;
  /** Back to the service Octant comes with. */
  readonly onUseOctants: () => void;
}) {
  const { address, find } = props;
  const { busy, problem, run, setProblem } = useStep();
  return (
    <ConnectStep
      body={t("Your own, or that of someone you trust.")}
      note={tShared(props.note)}
      progress={connectProgress("address", undefined)}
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
            const found = await find(origin);
            return found.status === "refused"
              ? tShared(connectRefusalWords(found.kind))
              : undefined;
          })
        }
        problem={problem}
        testID="mobile-connect-address"
        value={address}
      />
      {PUBLIC_OCTANT_CONNECT === undefined ? (
        props.onPairInstead === undefined ? null : (
          <StepLinks
            links={[
              {
                label: t("I have none. Pair with a code"),
                onPress: props.onPairInstead,
                testID: "mobile-connect-pair-instead",
              },
            ]}
          />
        )
      ) : (
        <>
          <StepNote
            testID="mobile-connect-own-notifications"
            words={t`Notifications still come through ${connectAddressName(PUBLIC_OCTANT_CONNECT)}, since only it can send to this app.`}
          />
          <StepLinks
            disabled={busy}
            links={[
              {
                label: t("Use Octant Cloud"),
                onPress: props.onUseOctants,
                testID: "mobile-connect-use-octants",
              },
            ]}
          />
        </>
      )}
    </ConnectStep>
  );
}

function PersonStep(props: {
  readonly connect: PhoneSignIn;
  readonly address: ConnectAddress;
  /** What the service said of itself; absent until the one Octant comes with is first asked. */
  readonly about: ConnectAbout | undefined;
  /** What signing in there accepts, and its privacy notice, where it has any. */
  readonly pages: Pick<ConnectTerms, "privacy" | "terms"> | undefined;
  readonly find: Find;
  readonly email: string;
  readonly note: string | undefined;
  readonly offersProvider: boolean;
  readonly onAsk: () => void;
  readonly onChangeAddress: () => void;
  readonly onEmail: (email: string) => void;
}) {
  const { about, address, connect, email } = props;
  const { busy, problem, run, setProblem } = useStep();
  const provider = props.offersProvider ? about?.provider : undefined;
  const name = connectAddressName(address);
  // The service Octant comes with has passkeys, and is asked nothing just to say so.
  const [passkey, setPasskey] = useState(about === undefined);
  const known = about !== undefined;
  useEffect(() => {
    if (!known) return;
    let live = true;
    void connect.offersPasskey(address).then((offers) => {
      if (live) setPasskey(offers);
    });
    return () => {
      live = false;
    };
  }, [address, connect, known]);
  /** Asks the service first what it is, where this is the first the person wants of it. */
  const withService = async (
    ask: (service: ConnectAbout) => Promise<string | undefined>,
  ): Promise<string | undefined> => {
    if (about !== undefined) return await ask(about);
    const found = await props.find(address);
    if (found.status === "refused") return tShared(connectRefusalWords(found.kind));
    return await ask(found.value);
  };
  const goToBrowser = (ask: PhoneSignIn["askPasskey"]) => () =>
    void run(() =>
      withService(async (service) => {
        const refusal = refusalWords(await ask(service));
        if (refusal === undefined) void openConnectTrip((await connect.status()).signIn, connect);
        return refusal;
      }),
    );
  return (
    <ConnectStep
      body={
        about?.email !== false
          ? t`${name} mails you an eight-digit code.`
          : t`${name} sends no mail. You print a code where it runs, for this address.`
      }
      note={tShared(props.note)}
      progress={connectProgress("person", address)}
      title={t("What is your email address?")}
    >
      {props.pages === undefined ? null : (
        <ConnectTermsSentence address={address} pages={props.pages} />
      )}
      <StepField
        action={about?.email !== false ? t("Send code") : t("Continue")}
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
            return await withService(async (service) =>
              refusalWords(await connect.askEmailCode(service, asked)),
            );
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
            label: t("Use another server"),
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
      progress={connectProgress("code", signIn.address)}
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
      progress={connectProgress("code", signIn.address)}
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
