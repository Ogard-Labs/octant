import {
  connectAddressName,
  connectCodeRefusalWords,
  connectCodeWords,
  connectRefusalWords,
} from "@octant/client-runtime/connect-words";
import { isConnectHostCommand, type ConnectHostSignIn } from "@octant/contracts/octant-connect";
import { connectAddressFromTyped } from "@octant/domain";
import { useId, useState, type ReactNode } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { SettingRow, SettingsAddField, SettingsState } from "../settings/primitives";
import { openExternalUrl, type ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { useBrowserAnswer } from "./useBrowserAnswer";
import type { ConnectHost, ConnectLook } from "./useConnectHost";

/**
 * Signing this computer in to an Octant Connect: the address, then a way to
 * sign in, then the code or the browser. Rows for a Settings group and for
 * first run's Optional setup alike. Nothing is contacted before Continue.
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
  const [address, setAddress] = useState(
    props.startAddress === undefined ? "" : connectAddressName(props.startAddress),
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

  if (found === undefined) {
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
          description="Your own Octant Connect, or that of someone you trust."
          focused={props.focused === true}
          label="Address"
          more="Nothing is contacted until you press Continue. Signing in also turns on remote access on this computer, for the devices you accept. Ogard Labs runs no Octant Connect."
          onSubmit={next}
          placeholder="octant.example.com"
          problem={problem}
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
  const { about } = found;

  const askForCode = async () => {
    const command = {
      kind: "ask-email-code",
      address: about.address,
      email: email.trim(),
    } as const;
    setBrowserProblem(undefined);
    if (!isConnectHostCommand(command)) setProblem("That is not an email address.");
    else setProblem((await connect.run(command)).refused);
  };
  const askBrowser = async (kind: "ask-passkey" | "ask-provider") => {
    const { refused, status } = await connect.run({ kind, address: about.address });
    setProblem(undefined);
    setBrowserProblem(refused);
    if (refused === undefined) openSignInPage(props.externalUrlHost, status?.signIn);
  };
  return (
    <>
      <SettingRow
        description={display.text(connectAddressName(about.address), "host")}
        label="Address"
        scope="host"
        settingId="connect-address"
      >
        <OctantButton
          disabled={connect.busy}
          onClick={() => {
            setFound(undefined);
            setProblem(undefined);
            setBrowserProblem(undefined);
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          Change
        </OctantButton>
      </SettingRow>
      <ConnectFieldRow
        autoComplete="email"
        busy={connect.busy}
        description={
          about.email
            ? "An eight-digit code is mailed to you."
            : "It sends no mail. Print a code where it runs, and type it here."
        }
        label="Email address"
        onSubmit={askForCode}
        placeholder="you@example.com"
        problem={problem}
        setValue={(value) => {
          setEmail(value);
          setProblem(undefined);
        }}
        settingId="connect-email"
        submitLabel={about.email ? "Send code" : "Continue"}
        type="email"
        value={email}
      />
      {found.passkeys !== true ? null : (
        <SettingRow
          description="Sign in with your fingerprint, face or screen lock, if you added a passkey in Octant before."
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
      {about.provider === undefined ? null : (
        <SettingRow
          description="Opens in your browser."
          label={about.provider.name}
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
            Sign in with {about.provider.name}
          </OctantButton>
        </SettingRow>
      )}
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
