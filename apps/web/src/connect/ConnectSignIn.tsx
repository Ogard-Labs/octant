import {
  connectAddressName,
  connectCodeRefusalWords,
  connectCodeWords,
  connectRefusalWords,
} from "@octant/client-runtime/connect-words";
import { isConnectHostCommand, type ConnectHostSignIn } from "@octant/contracts/octant-connect";
import { connectAddressFromTyped } from "@octant/domain";
import {
  PUBLIC_OCTANT_CONNECT,
  PUBLIC_OCTANT_CONNECT_PAGES,
} from "@octant/domain/public-octant-connect";
import { useId, useState, type ReactNode } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { SettingRow, SettingsAddField, SettingsState } from "../settings/primitives";
import { openExternalUrl, type ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { ConnectTermsSentence } from "./ConnectTermsAndData";
import { useBrowserAnswer } from "./useBrowserAnswer";
import type { ConnectHost, ConnectLook } from "./useConnectHost";

const TURNS_ON =
  "Signing in also turns on remote access on this computer, for the devices you accept.";

/**
 * Signing this computer in to an Octant Connect: the address, then a way to
 * sign in, then the code or the browser. Rows for a Settings group and for
 * first run's Optional setup alike. A new sign-in chooses which Connect to use, and asks for an address only
 * for a service of their own. Nothing is
 * contacted before the person presses a button.
 */
export function ConnectSignIn(props: {
  readonly connect: ConnectHost;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  /** The address of a sign-in that ended, so the person need not find it again. */
  readonly startAddress?: string | undefined;
  readonly focused?: boolean;
}) {
  const { connect } = props;
  const display = useSettingsDisplay();
  const [ownServer, setOwnServer] = useState<boolean | undefined>(
    PUBLIC_OCTANT_CONNECT === undefined
      ? true
      : props.startAddress === undefined
        ? undefined
        : props.startAddress !== PUBLIC_OCTANT_CONNECT,
  );
  const [address, setAddress] = useState(
    props.startAddress === undefined || !ownServer ? "" : connectAddressName(props.startAddress),
  );
  const [found, setFound] = useState<ConnectLook>();
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState<string>();
  /** Why the browser did not sign the person in: it is about no field here. */
  const [browserProblem, setBrowserProblem] = useState<string>();
  const signIn = connect.status?.signIn;
  /** The sign-in here had ended, and the new one was for someone else. Said until the next try. */
  const anothers = connect.status?.notDone === "another-account";
  const waiting = signIn?.linking === true ? undefined : signIn;
  // Once it worked, these rows are gone for the ones of a signed-in computer.
  const stopBrowser = useBrowserAnswer(waiting, (over) =>
    setBrowserProblem(connectCodeRefusalWords("code-refused", over)),
  );
  const told = anothers ? connectRefusalWords("another-account") : browserProblem;
  const browserError =
    told === undefined ? null : <SettingsState kind="error">{told}</SettingsState>;

  const goTo = (own: boolean) => {
    setOwnServer(own || PUBLIC_OCTANT_CONNECT === undefined);
    setFound(undefined);
    setProblem(undefined);
    setBrowserProblem(undefined);
  };

  if (waiting?.returns === true) {
    return (
      <ConnectBrowserRow
        connect={connect}
        externalUrlHost={props.externalUrlHost}
        onStop={stopBrowser}
        signIn={waiting}
      />
    );
  }

  if (waiting !== undefined) {
    return (
      <ConnectCodeRow
        connect={connect}
        externalUrlHost={props.externalUrlHost}
        // A code asked for again belongs to a new request, so the old one is cleared.
        key={waiting.requestId}
        onEnded={setProblem}
        signIn={waiting}
      />
    );
  }

  if (ownServer === undefined && PUBLIC_OCTANT_CONNECT !== undefined) {
    return (
      <SettingRow
        description="Choose Octant Cloud, run by Ogard Labs, or an Octant Connect of your own."
        focused={props.focused === true}
        label="Connect service"
        more="Nothing is contacted until you continue with sign-in."
        scope="host"
        settingId="connect-address"
      >
        <div className="row">
          <OctantButton
            disabled={connect.busy}
            onClick={() => goTo(false)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Octant Cloud
          </OctantButton>
          <OctantButton
            disabled={connect.busy}
            onClick={() => goTo(true)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Use your own Connect
          </OctantButton>
        </div>
      </SettingRow>
    );
  }

  // The service Octant comes with mails a code, takes a passkey and has terms,
  // and is asked nothing just to say so.
  const service =
    found === undefined
      ? ownServer || PUBLIC_OCTANT_CONNECT === undefined
        ? undefined
        : {
            address: PUBLIC_OCTANT_CONNECT,
            email: true,
            passkeys: true,
            provider: undefined,
            terms: PUBLIC_OCTANT_CONNECT_PAGES,
          }
      : { ...found.about, passkeys: found.passkeys, terms: found.terms };
  if (service === undefined) {
    const next = async () => {
      const origin = connectAddressFromTyped(address);
      if (origin === undefined) {
        setProblem("Enter the name alone, such as octant.example.com.");
        return;
      }
      setProblem(undefined);
      setBrowserProblem(undefined);
      const answer = await connect.look(origin);
      if (typeof answer === "string") setProblem(answer);
      else setFound(answer);
    };
    return (
      <>
        <ConnectFieldRow
          autoComplete="off"
          busy={connect.busy}
          description={
            PUBLIC_OCTANT_CONNECT === undefined
              ? "Your own Octant Connect, or that of someone you trust."
              : `Your own Octant Connect, or that of someone you trust. Phone notifications still go through ${connectAddressName(PUBLIC_OCTANT_CONNECT)}, since only it can send to the Octant app.`
          }
          focused={props.focused === true}
          label="Address"
          more={`Nothing is contacted until you press Continue. ${TURNS_ON}`}
          onSubmit={next}
          placeholder="octant.example.com"
          problem={problem}
          secondary={
            PUBLIC_OCTANT_CONNECT === undefined ? null : (
              <OctantButton
                disabled={connect.busy}
                onClick={() => goTo(false)}
                size="sm"
                type="button"
                variant="ghost"
              >
                Use Octant Cloud
              </OctantButton>
            )
          }
          settingId="connect-address"
          setValue={(value) => {
            setAddress(value);
            setProblem(undefined);
          }}
          submitLabel="Continue"
          value={address}
        />
        {browserError}
      </>
    );
  }

  const askForCode = async () => {
    const command = {
      kind: "ask-email-code",
      address: service.address,
      email: email.trim(),
    } as const;
    setBrowserProblem(undefined);
    if (!isConnectHostCommand(command)) setProblem("That is not an email address.");
    else setProblem((await connect.run(command)).refused);
  };
  const askBrowser = async (kind: "ask-passkey" | "ask-provider") => {
    const { refused, status } = await connect.run({ kind, address: service.address });
    setProblem(undefined);
    setBrowserProblem(refused);
    if (refused === undefined) openSignInPage(props.externalUrlHost, status?.signIn);
  };
  const name = connectAddressName(service.address);
  const addressRow = (
    <SettingRow
      description={display.text(name, "host")}
      label="Address"
      scope="host"
      settingId="connect-address"
    >
      <OctantButton
        disabled={connect.busy}
        onClick={() => goTo(true)}
        size="sm"
        type="button"
        variant={ownServer ? "secondary" : "ghost"}
      >
        {ownServer ? "Change" : "Use another server"}
      </OctantButton>
    </SettingRow>
  );
  return (
    <>
      {ownServer ? addressRow : null}
      {service.terms === undefined ? null : (
        <ConnectTermsSentence
          address={service.address}
          externalUrlHost={props.externalUrlHost}
          pages={service.terms}
        />
      )}
      <ConnectFieldRow
        autoComplete="email"
        busy={connect.busy}
        description={
          !ownServer
            ? `${name} mails you an eight-digit code.`
            : service.email
              ? "An eight-digit code is mailed to you."
              : "It sends no mail. Print a code where it runs, and type it here."
        }
        focused={!ownServer && props.focused === true}
        label="Email address"
        {...(ownServer
          ? {}
          : { more: `Nothing is contacted until you press a button here. ${TURNS_ON}` })}
        onSubmit={askForCode}
        placeholder="you@example.com"
        problem={problem}
        setValue={(value) => {
          setEmail(value);
          setProblem(undefined);
        }}
        settingId="connect-email"
        submitLabel={service.email ? "Send code" : "Continue"}
        type="email"
        value={email}
      />
      {service.passkeys !== true ? null : (
        <SettingRow
          description="Your fingerprint, face or screen lock, if you added a passkey before."
          label="Passkey"
          scope="host"
          settingId="connect-passkey"
        >
          <OctantButton
            disabled={connect.busy}
            onClick={() => void askBrowser("ask-passkey")}
            size="sm"
            type="button"
            variant="secondary"
          >
            Use a passkey
          </OctantButton>
        </SettingRow>
      )}
      {service.provider === undefined ? null : (
        <SettingRow
          description="Opens in your browser."
          label={service.provider.name}
          scope="host"
          settingId="connect-provider"
        >
          <OctantButton
            disabled={connect.busy}
            onClick={() => void askBrowser("ask-provider")}
            size="sm"
            type="button"
            variant="secondary"
          >
            Sign in with {service.provider.name}
          </OctantButton>
        </SettingRow>
      )}
      {ownServer ? null : addressRow}
      {browserError}
    </>
  );
}

/** Stands while the browser has it: its answer comes back by itself, so there is nothing to type. */
export function ConnectBrowserRow(props: {
  readonly connect: ConnectHost;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly signIn: ConnectHostSignIn;
  /** The person stops it here, before the host is told. */
  readonly onStop: () => void;
}) {
  const { connect, signIn } = props;
  const display = useSettingsDisplay();
  return (
    <SettingRow
      description={display.text(connectCodeWords(signIn))}
      label="Finish in your browser"
      scope="host"
      settingId="connect-code"
    >
      <div className="row">
        <OctantButton
          onClick={() => openSignInPage(props.externalUrlHost, signIn)}
          size="sm"
          type="button"
          variant="secondary"
        >
          Open it again
        </OctantButton>
        <OctantButton
          disabled={connect.busy}
          onClick={() => {
            props.onStop();
            void connect.run({ kind: "stop-sign-in" });
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          Cancel
        </OctantButton>
      </div>
    </SettingRow>
  );
}

/**
 * Where the code is typed, from a mail, from the server, or from the
 * provider's page when the sign-in was asked for from the command line.
 */
function ConnectCodeRow(props: {
  readonly connect: ConnectHost;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly signIn: ConnectHostSignIn;
  /** The request is over without a sign-in: why, for the step before this one. */
  readonly onEnded: (reason: string | undefined) => void;
}) {
  const { connect, signIn } = props;
  const display = useSettingsDisplay();
  const { via } = signIn;
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string>();
  const enter = async () => {
    const { kind, refused } = await connect.run({ kind: "enter-code", code: code.trim() });
    // This row is gone if the request ended with the refusal; the step before says why.
    // Another account is no fault of a field there, and is said by itself.
    props.onEnded(kind === "another-account" ? undefined : refused);
    setProblem(refused);
  };
  return (
    <ConnectFieldRow
      autoComplete="one-time-code"
      busy={connect.busy}
      description={display.text(connectCodeWords(signIn))}
      label={
        via.kind === "email" && via.delivery === "mail" ? "Type the code from the mail" : "Code"
      }
      onSubmit={enter}
      placeholder="Code"
      problem={
        signIn.triesLeft === 0
          ? "That code has no tries left. Cancel, then ask for a new one."
          : problem
      }
      secondary={
        <>
          {via.kind !== "provider" ? null : (
            <OctantButton
              onClick={() => openSignInPage(props.externalUrlHost, signIn)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Open {via.name}
            </OctantButton>
          )}
          <OctantButton
            disabled={connect.busy}
            onClick={() => {
              props.onEnded(undefined);
              void connect.run({ kind: "stop-sign-in" });
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            Cancel
          </OctantButton>
        </>
      }
      setValue={(value) => {
        setCode(value);
        setProblem(undefined);
      }}
      settingId="connect-code"
      submitLabel="Sign in"
      value={code}
    />
  );
}

/**
 * A provider's page and a passkey's belong in the person's own browser, where
 * they are signed in to the one and have the other.
 */
export function openSignInPage(
  host: ExternalUrlHost | undefined,
  signIn: ConnectHostSignIn | undefined,
): void {
  if (signIn !== undefined && signIn.via.kind !== "email") {
    openExternalUrl(host, signIn.via.openUrl);
  }
}

function ConnectFieldRow(props: {
  readonly settingId: string;
  readonly label: string;
  readonly description: string;
  readonly more?: ReactNode;
  readonly placeholder: string;
  readonly autoComplete: string;
  readonly type?: "email";
  readonly value: string;
  readonly setValue: (value: string) => void;
  readonly submitLabel: string;
  readonly onSubmit: () => Promise<void>;
  readonly secondary?: ReactNode;
  readonly problem: string | undefined;
  readonly busy: boolean;
  readonly focused?: boolean;
}) {
  const id = useId();
  const display = useSettingsDisplay();
  const ready = !props.busy && props.value.trim() !== "";
  return (
    <SettingRow
      description={props.description}
      htmlFor={id}
      label={props.label}
      scope="host"
      settingId={props.settingId}
      {...(props.more === undefined ? {} : { more: props.more })}
      {...(props.focused === undefined ? {} : { focused: props.focused })}
    >
      <SettingsAddField
        error={
          props.problem === undefined ? undefined : (
            <OctantFieldError id={`${id}-error`}>{props.problem}</OctantFieldError>
          )
        }
      >
        <OctantInput
          {...(props.problem === undefined
            ? {}
            : { "aria-describedby": `${id}-error`, "aria-invalid": true })}
          autoComplete={props.autoComplete}
          // A code signs the person in: Settings kept out of sight empties it.
          {...(props.autoComplete === "one-time-code" ? { "data-secret": "" } : {})}
          id={id}
          {...display.field(props.value, props.setValue, "account")}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (ready) void props.onSubmit();
          }}
          placeholder={props.placeholder}
          spellCheck={false}
          type={props.type ?? "text"}
        />
        {props.secondary}
        <OctantButton
          disabled={!ready}
          onClick={() => void props.onSubmit()}
          size="sm"
          type="button"
          variant="secondary"
        >
          {props.submitLabel}
        </OctantButton>
      </SettingsAddField>
    </SettingRow>
  );
}
