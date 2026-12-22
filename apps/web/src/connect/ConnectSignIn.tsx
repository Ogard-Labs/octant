import {
  isConnectHostCommand,
  type ConnectAbout,
  type ConnectHostSignIn,
} from "@octant/contracts/octant-connect";
import { connectAddressFromTyped } from "@octant/domain";
import { useId, useState, type ReactNode } from "react";
import { SettingRow, SettingsAddField } from "../settings/primitives";
import { openExternalUrl, type ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { connectAddressName, type ConnectHost } from "./useConnectHost";

/**
 * Signing this computer in to an Octant Connect: the address, then a way to
 * sign in, then the code. Rows for a Settings group and for first run's
 * Optional setup alike. Nothing is contacted before Continue.
 */
export function ConnectSignIn(props: {
  readonly connect: ConnectHost;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  /** The address of a sign-in that ended, so the person need not find it again. */
  readonly startAddress?: string | undefined;
  readonly focused?: boolean;
}) {
  const { connect } = props;
  const [address, setAddress] = useState(
    props.startAddress === undefined ? "" : connectAddressName(props.startAddress),
  );
  const [about, setAbout] = useState<ConnectAbout>();
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState<string>();
  const waiting = connect.status?.signIn;

  if (waiting !== undefined && waiting.linking !== true) {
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

  if (about === undefined) {
    const next = async () => {
      const origin = connectAddressFromTyped(address);
      if (origin === undefined) {
        setProblem("Enter the name alone, such as octant.example.com.");
        return;
      }
      setProblem(undefined);
      const found = await connect.look(origin);
      if (typeof found === "string") setProblem(found);
      else setAbout(found);
    };
    return (
      <ConnectFieldRow
        autoComplete="off"
        busy={connect.busy}
        description="Your own Octant Connect, or that of someone you trust."
        focused={props.focused === true}
        label="Address"
        more="Nothing is contacted until you press Continue. Ogard Labs runs no Octant Connect."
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
    );
  }

  const askForCode = async () => {
    const command = {
      kind: "ask-email-code",
      address: about.address,
      email: email.trim(),
    } as const;
    if (!isConnectHostCommand(command)) setProblem("That is not an email address.");
    else setProblem((await connect.run(command)).refused);
  };
  const askProvider = async () => {
    const { refused, status } = await connect.run({
      kind: "ask-provider",
      address: about.address,
    });
    setProblem(refused);
    openProviderPage(props.externalUrlHost, status?.signIn);
  };
  return (
    <>
      <SettingRow
        description={connectAddressName(about.address)}
        label="Address"
        scope="host"
        settingId="connect-address"
      >
        <OctantButton
          disabled={connect.busy}
          onClick={() => {
            setAbout(undefined);
            setProblem(undefined);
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
      {about.provider === undefined ? null : (
        <SettingRow
          description="Opens in your browser, which then shows a code to type here."
          label={about.provider.name}
          scope="host"
          settingId="connect-provider"
        >
          <OctantButton
            disabled={connect.busy}
            onClick={() => void askProvider()}
            size="sm"
            type="button"
            variant="secondary"
          >
            Sign in with {about.provider.name}
          </OctantButton>
        </SettingRow>
      )}
    </>
  );
}

/** Where the code is typed, whichever way it reached the person. */
export function ConnectCodeRow(props: {
  readonly connect: ConnectHost;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly signIn: ConnectHostSignIn;
  /** The request is over without a sign-in: why, for the step before this one. */
  readonly onEnded: (reason: string | undefined) => void;
}) {
  const { connect, signIn } = props;
  const { via } = signIn;
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string>();
  const enter = async () => {
    const { refused } = await connect.run({ kind: "enter-code", code: code.trim() });
    // This row is gone if the request ended with the refusal; the step before says why.
    props.onEnded(refused);
    setProblem(refused);
  };
  return (
    <ConnectFieldRow
      autoComplete="one-time-code"
      busy={connect.busy}
      description={codeSource(signIn)}
      label="Code"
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
              onClick={() => openProviderPage(props.externalUrlHost, signIn)}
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
      submitLabel={signIn.linking === true ? "Link" : "Sign in"}
      value={code}
    />
  );
}

/** The provider's page belongs in the person's own browser, where they are signed in to it. */
export function openProviderPage(
  host: ExternalUrlHost | undefined,
  signIn: ConnectHostSignIn | undefined,
): void {
  if (signIn?.via.kind === "provider") openExternalUrl(host, signIn.via.openUrl);
}

function codeSource({ address, linking, via }: ConnectHostSignIn): string {
  if (via.kind === "provider") {
    return `${linking === true ? "Choose the account to link" : "Sign in"} with ${via.name} in your browser, then type the code it shows.`;
  }
  switch (via.delivery) {
    case "mail":
      return `If ${via.email} may sign in to ${connectAddressName(address)}, a code is on its way to it.`;
    case "too-many":
      return `Too many codes were asked for ${via.email}. Wait an hour, or print one where Octant Connect runs.`;
    case "not-set-up":
      return `Print a code for ${via.email} where Octant Connect runs.`;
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
          id={id}
          onChange={(event) => props.setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (ready) void props.onSubmit();
          }}
          placeholder={props.placeholder}
          spellCheck={false}
          type={props.type ?? "text"}
          value={props.value}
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
