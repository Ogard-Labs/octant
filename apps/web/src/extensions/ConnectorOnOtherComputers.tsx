import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { ConnectorCatalogEntry } from "@octant/domain";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useHostNames, useSettingsDisplay } from "../privacy/displayMask";
import { SecretStoresClientContext } from "../settings/SecretStoresClientContext";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { connectConnector } from "./connectConnector";
import { McpServerSignInControl } from "./McpServerSignInControl";
import {
  useConnectorOnOtherComputers,
  type OtherComputer,
  type OtherComputerReading,
} from "./useConnectorOnOtherComputers";

export interface ConnectorOnOtherComputersProps {
  readonly transports: HostFederationTransports | undefined;
  readonly entry: ConnectorCatalogEntry;
  readonly disabled?: boolean;
}

/**
 * A connector's state on each computer this window holds a session to, and the
 * way to connect it there. Each computer keeps its own sign-in and keys: every
 * request goes to that computer alone, over this window's own session, and no
 * token, key or approval answer is copied between computers.
 */
export function ConnectorOnOtherComputers(props: ConnectorOnOtherComputersProps) {
  const computers = useConnectorOnOtherComputers(props.transports, props.entry);
  const computerName = useHostNames(
    computers.map((computer) => computer.hostId),
    "Computer",
  );
  // Nobody linked: the section is not there, so a person with one computer sees nothing new.
  if (computers.length === 0) return null;
  return (
    <section aria-label="Your other computers" className="library-detail__computers">
      <h4 className="library-detail__label">Your other computers</h4>
      <p className="oct-meta">
        Each computer keeps its own sign-in and keys. Nothing is copied between them.
      </p>
      <ul className="library-detail__computer-list">
        {computers.map((computer) => (
          // Keys typed here go to that computer's own broker; this window's
          // secret stores must not offer to hold them.
          <SecretStoresClientContext.Provider key={computer.hostId} value={undefined}>
            <ComputerRow
              computer={computer}
              name={computerName(computer.hostId, computer.name)}
              disabled={props.disabled === true}
              entry={props.entry}
            />
          </SecretStoresClientContext.Provider>
        ))}
      </ul>
    </section>
  );
}

function connectionStateLabel(
  reading: Extract<OtherComputerReading, { readonly kind: "ready" }>,
): string {
  const { item } = reading;
  if (item.state !== "on") return item.stateLabel;
  switch (item.connection?.state) {
    case "failed":
      return "Not connecting";
    case "blocked":
      return "Blocked";
    case "off":
      return "Off";
    default:
      return "Connected";
  }
}

function ComputerRow(props: {
  readonly computer: OtherComputer;
  readonly name: string;
  readonly entry: ConnectorCatalogEntry;
  readonly disabled: boolean;
}) {
  const display = useSettingsDisplay();
  const { computer, entry, name } = props;
  const { reading } = computer;
  const titleId = useId();
  const keyErrorId = `${titleId}-key-error`;
  const [key, setKey] = useState("");
  const [keyMissing, setKeyMissing] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [signingIn, setSigningIn] = useState(false);
  const [fresh, setFresh] = useState<{
    readonly extensionId?: string;
    readonly componentId?: string;
  }>();
  // The reading that still said "Not added" when Connect there succeeded. The
  // button stays off until that computer is read again, so a second press
  // cannot send a second add.
  const [connectedFrom, setConnectedFrom] = useState<OtherComputerReading>();
  const ready = reading.kind === "ready";
  useEffect(() => {
    // That computer's session went away. A sign-in begun over it cannot be
    // finished, and mounting the control again when it returns would begin a
    // new one the person did not ask for.
    if (ready) return;
    setSigningIn(false);
    setFresh(undefined);
  }, [ready]);
  const needsKey = entry.auth.kind === "key" || entry.auth.kind === "command";
  const keyLabel = entry.auth.kind === "command" ? display.text(entry.auth.secret.label) : "Key";
  const connectorName = display.text(entry.displayName);
  const connectName = `Connect ${connectorName} on ${name}`;
  const connectOff = props.disabled || connecting || connectedFrom === reading;

  const connect = async (
    client: Extract<OtherComputerReading, { readonly kind: "ready" }>["client"],
  ) => {
    if (needsKey && key.trim() === "") {
      setKeyMissing(true);
      return;
    }
    setConnecting(true);
    setProblem(undefined);
    const result = await connectConnector(client, entry, needsKey ? key.trim() : undefined);
    setConnecting(false);
    if (result.kind === "failed") {
      setProblem(result.failure.message);
      return;
    }
    setConnectedFrom(reading);
    setKey("");
    setFresh({
      ...(result.extensionId === undefined ? {} : { extensionId: result.extensionId }),
      ...(result.componentId === undefined ? {} : { componentId: result.componentId }),
    });
    if (entry.auth.kind === "sign-in") setSigningIn(true);
    computer.refresh();
  };

  const submitKey = (event: FormEvent<HTMLFormElement>, client: Parameters<typeof connect>[0]) => {
    event.preventDefault();
    void connect(client);
  };

  let body: React.ReactNode;
  switch (reading.kind) {
    case "reading":
      body = <span className="oct-meta">Reading…</span>;
      break;
    case "unreachable":
      body = (
        <span className="oct-meta">
          Can&apos;t reach {name}. Check that it&apos;s on and on the same network.
        </span>
      );
      break;
    case "update":
      body = <span className="oct-meta">Update Octant on {name} to connect it there.</span>;
      break;
    case "refused":
      body = (
        <span className="oct-meta">
          {display.enabled ? "Could not read the connection." : reading.message}
        </span>
      );
      break;
    case "ready": {
      const { item, client } = reading;
      const added = item.packageRef !== undefined;
      if (reading.viewOnly) {
        body = (
          <>
            <span>{added ? "Added" : "Not added"}</span>
            <span className="oct-meta">
              View only. Connect it from {name}&apos;s own Octant window.
            </span>
          </>
        );
        break;
      }
      const needsSignIn = item.connection?.state === "needs-sign-in";
      const signInExtension = item.packageRef?.extensionId ?? fresh?.extensionId;
      const signInComponent = item.mcpComponentId ?? fresh?.componentId;
      const registered = entry.auth.kind === "sign-in" && entry.auth.clientSetup === "registered";
      body = (
        <>
          <span>
            {!added ? "Not added" : needsSignIn ? "Needs sign-in" : connectionStateLabel(reading)}
          </span>
          {added && !needsSignIn && connectionStateLabel(reading) !== "Connected" ? (
            <span className="oct-meta">Change it on {name}.</span>
          ) : null}
          {added && needsSignIn && entry.auth.kind === "sign-in" && !signingIn ? (
            <OctantButton
              aria-label={`Finish ${connectorName} sign-in on ${name}`}
              disabled={props.disabled}
              onClick={() => setSigningIn(true)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Finish sign-in
            </OctantButton>
          ) : null}
          {!added && !needsKey ? (
            <OctantButton
              aria-label={connectName}
              disabled={connectOff}
              onClick={() => void connect(client)}
              size="sm"
              type="button"
            >
              {connecting ? "Connecting…" : "Connect there"}
            </OctantButton>
          ) : null}
          {!added && needsKey ? (
            <form
              aria-label={`${connectorName} key for ${name}`}
              className="library-detail__key"
              noValidate
              onSubmit={(event) => submitKey(event, client)}
            >
              <OctantInput
                aria-describedby={keyMissing ? keyErrorId : undefined}
                aria-invalid={keyMissing || undefined}
                aria-label={`${keyLabel} for ${name}`}
                autoComplete="off"
                {...display.field(
                  key,
                  (value) => {
                    setKey(value);
                    setKeyMissing(false);
                  },
                  "secret",
                )}
                placeholder="Paste the key"
                required
                spellCheck={false}
                type="password"
              />
              <OctantButton aria-label={connectName} disabled={connectOff} type="submit">
                {connecting ? "Connecting…" : "Connect there"}
              </OctantButton>
              {keyMissing ? (
                <OctantFieldError id={keyErrorId}>Enter a key to connect.</OctantFieldError>
              ) : null}
              <span className="oct-meta">Kept in {name}&apos;s credential store.</span>
            </form>
          ) : null}
          {entry.auth.kind === "sign-in" &&
          signingIn &&
          signInExtension !== undefined &&
          signInComponent !== undefined ? (
            <div className="library-detail__signin">
              <McpServerSignInControl
                autoBegin={!registered}
                autoSetup={registered && fresh !== undefined}
                {...(registered && entry.auth.setupGuide !== undefined
                  ? {
                      registration: {
                        guideUrl: entry.auth.setupGuide,
                        requestedScopes: entry.auth.requestedScopes ?? [],
                        ...(entry.auth.writeRequestedScopes === undefined
                          ? {}
                          : { writeRequestedScopes: entry.auth.writeRequestedScopes }),
                        ...(entry.auth.setupSteps === undefined
                          ? {}
                          : { setupSteps: entry.auth.setupSteps }),
                        ...(entry.auth.permissionNotice === undefined
                          ? {}
                          : { permissionNotice: entry.auth.permissionNotice }),
                      },
                    }
                  : {})}
                client={client}
                componentId={signInComponent}
                computerName={computer.name}
                disabled={props.disabled}
                extensionId={signInExtension}
                onChanged={computer.refresh}
              />
            </div>
          ) : null}
        </>
      );
      break;
    }
  }

  return (
    <li aria-label={`${connectorName} on ${name}`} className="library-detail__computer">
      <strong className="library-detail__computer-name">{name}</strong>
      {body}
      {/* A route missing on Connect turns the row into "Update Octant"; the
          request's own failure is not said beside it. */}
      {problem === undefined || !ready ? null : (
        <OctantAlert tone="warning">{display.enabled ? "Could not connect." : problem}</OctantAlert>
      )}
      {reading.kind === "ready" && !reading.viewOnly && reading.item.packageRef === undefined ? (
        <span className="oct-meta">
          Connect there adds it to {name}, trusts it and turns it on there. Tool calls on {name}{" "}
          follow its own approvals.
        </span>
      ) : null}
    </li>
  );
}
