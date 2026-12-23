import {
  acpAgentProfile,
  isAcpAgentKind,
  type ProviderInstance,
  type ProviderObservedState,
} from "@octant/contracts";
import {
  CLAUDE_ACCOUNT_PROFILE,
  CODEX_ACCOUNT_PROFILE,
  formatAntigravitySignInCommand,
  formatIsolatedAcpSignInCommand,
  formatProviderAccountSignInCommand,
  formatProviderAccountStatusCommand,
  formatOpenCodeAuthCommand,
} from "@octant/domain";
import { Check, Copy, Terminal } from "../../ui/icons";
import { useContext, useRef, useState, type ReactNode } from "react";
import { ProviderComputerNameContext } from "../AccountSignIn";
import { SettingsDisclosure } from "../../settings/primitives";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { ProviderGlyph } from "../ProviderGlyph";
import { providerRefusalGuidance } from "../providerSettingsPresentation";

/** The command the host shows for this account's sign-in, or the guidance text. */
function signInFor(instance: ProviderInstance): {
  readonly command?: string;
  readonly status?: string;
  readonly guidance: string;
} {
  if (instance.driverKind === "opencode") {
    if (instance.configuration.serverUrl !== undefined)
      return {
        guidance: `Check the connection to ${instance.configuration.serverUrl}. Manage providers and updates on that server.`,
      };
    return {
      command: formatOpenCodeAuthCommand(instance.configuration.binaryPath, "login"),
      status: formatOpenCodeAuthCommand(instance.configuration.binaryPath, "list"),
      guidance:
        "Sign in to a model provider in your terminal, then check the connection. Install or update Octant’s copy in Providers and Models.",
    };
  }
  const configuration = instance.configuration;
  if (instance.driverKind === "claude" || instance.driverKind === "codex") {
    const claude = instance.driverKind === "claude";
    const profile = claude ? CLAUDE_ACCOUNT_PROFILE : CODEX_ACCOUNT_PROFILE;
    if (claude && "authentication" in configuration && configuration.authentication === "api-key") {
      return { guidance: "This account signs in with the API key you gave. Check the connection." };
    }
    if (claude && "authentication" in configuration && configuration.authentication === "gateway") {
      return {
        guidance:
          "This account signs in to your gateway with the token you gave. Check the connection.",
      };
    }
    const binaryPath = "binaryPath" in configuration ? configuration.binaryPath : "";
    const stateDirectory =
      "configDirectory" in configuration && configuration.configDirectory !== undefined
        ? configuration.configDirectory
        : "codexHome" in configuration
          ? configuration.codexHome
          : undefined;
    const directory = stateDirectory === undefined ? {} : { stateDirectory };
    return {
      command: formatProviderAccountSignInCommand({ profile, binaryPath, ...directory }),
      status: formatProviderAccountStatusCommand({ profile, binaryPath, ...directory }),
      guidance:
        "Run this unmodified command in a terminal. Octant never reads, stores, or injects the login.",
    };
  }
  if (
    isAcpAgentInstance(instance) &&
    (instance.configuration.authentication === "isolated-google" ||
      instance.configuration.authentication === "isolated-account")
  ) {
    if (instance.isolatedAccountHome === undefined)
      return { guidance: "Refresh Providers to get the sign-in command for this account." };
    const profile = acpAgentProfile(instance.driverKind);
    return instance.configuration.authentication === "isolated-google"
      ? {
          command: formatAntigravitySignInCommand(
            instance.configuration.binaryPath,
            instance.isolatedAccountHome,
          ),
          guidance:
            "Run this command in a terminal on the computer running Octant, then sign in to Google.",
        }
      : {
          command: formatIsolatedAcpSignInCommand(
            instance.configuration.binaryPath,
            instance.isolatedAccountHome,
            profile.signInArgs,
          ),
          guidance: `Run this command in a terminal on the computer running Octant to sign into ${profile.name} for this separate account.`,
        };
  }
  if (isAcpAgentInstance(instance)) {
    const profile = acpAgentProfile(instance.driverKind);
    return {
      guidance:
        "authentication" in configuration && configuration.authentication === "api-key"
          ? "This account signs in with the API key you gave. Check the connection."
          : "authentication" in configuration && configuration.authentication === "agent-platform"
            ? "This account signs in to its Google Cloud project with this computer's Application Default Credentials. Check the connection."
            : profile.signInGuidance,
    };
  }
  return {
    guidance: "Sign in with the provider's own CLI in a terminal, then check the connection.",
  };
}

function isAcpAgentInstance(instance: ProviderInstance): instance is ProviderInstance & {
  readonly driverKind: Parameters<typeof acpAgentProfile>[0];
} {
  return isAcpAgentKind(instance.driverKind);
}

interface ConnectProps {
  readonly instance: ProviderInstance | undefined;
  readonly observed: ProviderObservedState | undefined;
  readonly providerName: string;
}

/** What the last check found, in the host's own words. */
function ConnectionResult(props: ConnectProps & { readonly probing: boolean }) {
  if (props.probing) return <p role="status">Checking the connection…</p>;
  if (props.observed === undefined || props.instance === undefined) {
    return null;
  }
  if (props.observed.readiness === "ready") {
    const count = props.observed.models.length;
    return (
      <OctantAlert tone="success">
        Connected{count === 0 ? "" : `, ${count} ${count === 1 ? "model" : "models"} found`}.
      </OctantAlert>
    );
  }
  const refusal = providerRefusalGuidance(props.instance, props.observed);
  return (
    <OctantAlert tone="warning">
      {refusal === undefined
        ? (props.observed.message ?? `${props.providerName} is not ready yet.`)
        : `${refusal.reason} ${refusal.nextStep}`}
    </OctantAlert>
  );
}

export function WizardConnectStep(
  props: ConnectProps & { readonly probing: boolean; readonly signIn?: ReactNode },
) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");
  const command = useRef<HTMLTextAreaElement>(null);
  const [expanded, setExpanded] = useState(false);
  const computer = useContext(ProviderComputerNameContext) ?? "the computer running this provider";
  const instance = props.instance;
  if (instance === undefined) return <p role="status">Adding the account…</p>;
  const signIn = signInFor(instance);
  const copy = async () => {
    if (!signIn.command) return;
    try {
      await navigator.clipboard.writeText(signIn.command);
      setCopyState("copied");
    } catch {
      command.current?.focus();
      command.current?.select();
      setCopyState("manual");
    }
  };
  const separateGoogle =
    props.signIn &&
    instance.driverKind === "antigravity" &&
    instance.configuration.authentication === "isolated-google";
  const fallback =
    signIn.command === undefined ? null : (
      <div className="add-provider-wizard__command" data-expanded={expanded}>
        <div className="add-provider-wizard__command-head">
          <span>
            <Terminal size={16} aria-hidden="true" />
            Sign-in command
          </span>
          <OctantButton
            aria-label="Copy sign-in command"
            onClick={() => void copy()}
            size="sm"
            type="button"
            variant="outline"
          >
            {copyState === "copied" ? <Check size={16} /> : <Copy size={16} />}
            <span aria-live="polite">{copyState === "copied" ? "Copied" : "Copy"}</span>
          </OctantButton>
        </div>
        <div className="add-provider-wizard__command-body">
          <OctantTextarea
            unstyled
            ref={command}
            className="add-provider-wizard__command-text"
            aria-label="Account sign-in command"
            readOnly
            spellCheck={false}
            rows={5}
            value={signIn.command}
          />
        </div>
        {signIn.command.length > 180 ? (
          <OctantButton
            className="add-provider-wizard__expand"
            variant="ghost"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Show less" : "Show full command"}
          </OctantButton>
        ) : null}
        {copyState === "manual" ? (
          <p className="add-provider-wizard__hint" role="status">
            Copy the selected command using your keyboard.
          </p>
        ) : null}
      </div>
    );
  return (
    <section className="add-provider-wizard__connect">
      <h3 className="add-provider-wizard__account">
        <ProviderGlyph
          driverKind={instance.driverKind}
          displayName={props.providerName}
          size={20}
        />
        {instance.displayName}
      </h3>
      <div aria-live="polite" className="add-provider-wizard__result">
        <ConnectionResult {...props} />
      </div>
      {props.observed?.readiness === "ready" ? null : (
        <>
          {props.signIn}
          <p className="add-provider-wizard__lead">
            {separateGoogle ? (
              "Sign in to Google in your browser and paste the code here."
            ) : props.signIn ? (
              <>Or sign in from a terminal on {computer}.</>
            ) : (
              signIn.guidance
            )}
          </p>
          {separateGoogle && fallback ? (
            <SettingsDisclosure
              title={`Terminal command for older versions on ${computer}`}
              variant="inline"
            >
              {fallback}
            </SettingsDisclosure>
          ) : (
            fallback
          )}
        </>
      )}
    </section>
  );
}

export function WizardDoneStep(props: ConnectProps) {
  const instance = props.instance;
  const ready = props.observed?.readiness === "ready";
  return (
    <section>
      <p className="add-provider-wizard__lead">
        {instance?.displayName ?? props.providerName} was added.
      </p>
      <dl className="add-provider-wizard__summary">
        <dt>Provider</dt>
        <dd>{props.providerName}</dd>
        <dt>Connection</dt>
        <dd>
          {ready
            ? "Connected"
            : "Not confirmed yet. Check the connection from its row in Providers."}
        </dd>
        {instance?.driverKind === "opencode" && instance.configuration.serverUrl !== undefined ? (
          <>
            <dt>Server</dt>
            <dd>
              <code>{instance.configuration.serverUrl}</code>
            </dd>
          </>
        ) : instance !== undefined && "binaryPath" in instance.configuration ? (
          <>
            <dt>Binary</dt>
            <dd>
              <code>{instance.configuration.binaryPath}</code>
            </dd>
          </>
        ) : null}
      </dl>
    </section>
  );
}
