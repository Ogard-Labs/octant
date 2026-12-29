import {
  GITHUB_REPOSITORY_PERMISSION_NOTICE,
  googleWorkspaceServiceForResource,
} from "@octant/domain";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { McpClientSetupInput, McpServerSignInView } from "@octant/contracts/extension-rpc";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { GoogleClientGuidance } from "../settings/GoogleClientGuidance";
import { SettingsSetupLink } from "../settings/SettingsSetupLink";
import { getInjectedHostBridge } from "../shell/hostBridge";
import { useSecretStoresClient } from "../settings/SecretStoresClientContext";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";

type SetupView = Extract<McpServerSignInView, { kind: "client-setup" }>;
type SetupMessage = string | Extract<McpServerSignInView, { kind: "refused" }>;

// Only the host's refusal can name an account or an endpoint. Keep local
// validation and save confirmations readable.
function setupMessage(problem: SetupMessage, masked: boolean) {
  if (typeof problem === "string") return problem;
  return masked ? "Client setup was refused." : problem.message;
}

interface Props {
  readonly client: Pick<ExtensionClient, "mcpServerSignIn">;
  readonly extensionId: string;
  readonly componentId: string;
  readonly disabled: boolean;
  readonly onSaved: () => void;
  readonly autoOpen?: boolean;
  readonly onAutoOpen?: () => void;
}

/** Application identity is saved separately from a person's account consent. */
export function McpClientSetupControl(props: Props) {
  const display = useSettingsDisplay();
  const [setup, setSetup] = useState<SetupView>();
  const [problem, setProblem] = useState<SetupMessage>();
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const prepare = useCallback(async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const next = await props.client.mcpServerSignIn({
        kind: "prepare-client",
        extensionId: props.extensionId as never,
        componentId: props.componentId as never,
      });
      if (!alive.current) return;
      if (next.kind === "client-setup") setSetup(next);
      else setProblem(next.kind === "refused" ? next : "This server does not offer client setup.");
    } catch {
      if (alive.current) setProblem("Couldn't read the client setup. Try again.");
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [props.client, props.extensionId, props.componentId]);
  const autoOpened = useRef(false);
  useEffect(() => {
    if (props.autoOpen !== true || props.disabled || autoOpened.current) return;
    autoOpened.current = true;
    props.onAutoOpen?.();
    void prepare();
  }, [props.autoOpen, props.disabled, props.onAutoOpen, prepare]);
  return (
    <>
      <OctantButton
        disabled={props.disabled || busy}
        onClick={() => void prepare()}
        size="sm"
        type="button"
        variant="ghost"
      >
        Client setup
      </OctantButton>
      {problem === undefined ? null : (
        <span className="mcp-sign-in__state" role="status">
          {setupMessage(problem, display.enabled)}
        </span>
      )}
      <OctantDialogPresence>
        {setup === undefined ? null : (
          <McpClientSetupDialog
            {...props}
            onSaved={() => {
              setProblem("Client setup saved.");
              props.onSaved();
            }}
            onClose={() => setSetup(undefined)}
            setup={setup}
          />
        )}
      </OctantDialogPresence>
    </>
  );
}

function McpClientSetupDialog(
  props: Props & { readonly setup: SetupView; readonly onClose: () => void },
) {
  const display = useSettingsDisplay();
  const google = googleWorkspaceServiceForResource(props.setup.resource);
  const ids = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const clientIdInput = useRef<HTMLInputElement>(null);
  const secretInput = useRef<HTMLInputElement>(null);
  const secretStores = useSecretStoresClient();
  const [linkedStore, setLinkedStore] = useState(false);
  const [kind, setKind] = useState<McpClientSetupInput["kind"]>(
    google === undefined ? (props.setup.registration?.kind ?? "registered") : "registered",
  );
  const [clientId, setClientId] = useState(
    props.setup.registration?.clientId ??
      (google === undefined ? undefined : props.setup.suggestedGoogleClientId) ??
      "",
  );
  const [authentication, setAuthentication] = useState<McpClientSetupInput["authentication"]>(
    google !== undefined
      ? "none"
      : (props.setup.registration?.clientAuthentication?.method ??
          (props.setup.authenticationMethods.includes("none")
            ? "none"
            : (props.setup.authenticationMethods[0] ?? "none"))),
  );
  const [reference, setReference] = useState("");
  const [problem, setProblem] = useState<SetupMessage>();
  // A value the form still needs is said under its own field.
  const [missing, setMissing] = useState<"client" | "secret">();
  const [busy, setBusy] = useState(false);
  const [copyResult, setCopyResult] = useState<"copied" | "unavailable">();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void secretStores?.read().then(
      (view) => {
        if (alive.current && view.kind === "secret-stores-view")
          setLinkedStore(view.stores.some((store) => store.linked));
      },
      () => undefined,
    );
    return () => {
      alive.current = false;
    };
  }, [secretStores]);
  const hasSavedSecret =
    props.setup.registration?.clientId === clientId.trim() &&
    props.setup.registration.clientAuthentication?.method === authentication &&
    props.setup.registration.issuer === props.setup.issuer &&
    props.setup.registration.clientAuthentication.tokenEndpoint === props.setup.tokenEndpoint;
  const needsSecret = authentication !== "none" && !hasSavedSecret;
  const canLinkSecret = props.setup.secretStoreAvailable && linkedStore;
  // Outside Settings on the host no store can be read, linked or not, so the
  // form must not say that none is.
  const linkFirst =
    secretStores === undefined && props.setup.secretStoreAvailable
      ? "A client secret is chosen in Settings › MCP & Connectors on that computer's own window."
      : undefined;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || props.disabled) return;
    setProblem(undefined);
    setMissing(undefined);
    if (!clientId.trim()) {
      setMissing("client");
      clientIdInput.current?.focus();
      return;
    }
    if (needsSecret && (!canLinkSecret || !reference.trim())) {
      setMissing("secret");
      secretInput.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const view = await props.client.mcpServerSignIn({
        kind: "save-client",
        extensionId: props.extensionId as never,
        componentId: props.componentId as never,
        setup: {
          kind,
          binding: {
            resource: props.setup.resource,
            issuer: props.setup.issuer,
            tokenEndpoint: props.setup.tokenEndpoint,
            callback: props.setup.callback,
            ...(props.setup.mcpPermissionProfile === undefined
              ? {}
              : { mcpPermissionProfile: props.setup.mcpPermissionProfile }),
          },
          clientId: clientId.trim(),
          authentication,
          ...(authentication !== "none" && reference.trim()
            ? { secret: { store: "onepassword", reference: reference.trim() } }
            : {}),
        },
      });
      if (!alive.current) return;
      if (view.kind !== "client-configured")
        setProblem(
          view.kind === "refused" ? view : "The server is no longer available for client setup.",
        );
      else {
        props.onSaved();
        props.onClose();
      }
    } catch {
      if (alive.current)
        setProblem(
          "Couldn't confirm the save. Your entries are kept; reopen Client setup to check before saving again.",
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const copyCallback = async () => {
    try {
      await navigator.clipboard.writeText(props.setup.callback);
      if (alive.current) setCopyResult("copied");
    } catch {
      if (alive.current) setCopyResult("unavailable");
    }
  };
  // Why Save waits before anything is typed: the choice above it cannot be saved here.
  const held = !props.setup.authenticationMethods.includes(authentication)
    ? "This server does not offer that client authentication."
    : needsSecret && !canLinkSecret
      ? linkFirst === undefined
        ? "Link a password manager first."
        : "Choose the client secret on that computer."
      : undefined;
  return (
    <OctantDialog
      className="endpoint-add"
      describedBy={`${ids}-description`}
      initialFocus={google === undefined ? clientIdInput : heading}
      label="Client setup"
      labelledBy={`${ids}-title`}
      onClose={() => {
        if (!busy) props.onClose();
      }}
      open
    >
      <OctantDialogHeader
        description="Use the app identity you registered for this server. Saving does not sign you in."
        descriptionId={`${ids}-description`}
        title="Client setup"
        titleId={`${ids}-title`}
        titleRef={heading}
      />
      <form className="endpoint-flow" noValidate onSubmit={(event) => void submit(event)}>
        {google === undefined ? null : (
          <div className="endpoint-flow__group">
            <p className="endpoint-flow__hint">{google.description}</p>
            <p className="endpoint-flow__hint">
              <GoogleClientGuidance />
            </p>
            {props.setup.suggestedGoogleClientId === undefined ? null : (
              <p className="endpoint-flow__hint">
                Review the Google Desktop client ID saved on this computer before saving. Google
                still asks for consent to this service.
              </p>
            )}
            <p className="endpoint-flow__hint">
              Create a Desktop app client with Use this client for an AI-powered agent selected.
              Enable {google.api} and {google.mcpApi}. No client secret is needed.{" "}
              <SettingsSetupLink
                host={getInjectedHostBridge()}
                href={
                  google.setupGuide ??
                  "https://developers.google.com/workspace/guides/configure-mcp-servers"
                }
              >
                Google Desktop client setup
              </SettingsSetupLink>
              .
            </p>
            {google.id === "google-drive" ? (
              <p className="endpoint-flow__hint">
                This connector can read all your Drive files with drive.readonly. Write access adds
                drive.file for files authorized for this app. To select individual files instead,
                use Choose files in Cloud documents in a thread with folder access.
              </p>
            ) : google.id === "google-docs" ||
              google.id === "google-sheets" ||
              google.id === "google-slides" ? (
              <p className="endpoint-flow__hint">
                Read-only access requests{" "}
                {google.scopes.map((scope) => scope.split("/").at(-1)).join(", ")}. Editing requests{" "}
                {google.writeScopes.map((scope) => scope.split("/").at(-1)).join(", ")}. Both cover
                this service across the account.
              </p>
            ) : null}
          </div>
        )}
        {props.setup.mcpPermissionProfile === "github-repositories-read-write" ? (
          <p className="endpoint-flow__hint">{GITHUB_REPOSITORY_PERMISSION_NOTICE}</p>
        ) : null}
        <div className="endpoint-flow__field">
          <label htmlFor={`${ids}-server`}>Server</label>
          <OctantInput
            id={`${ids}-server`}
            readOnly
            value={display.text(props.setup.resource, "host")}
          />
        </div>
        <div className="endpoint-flow__field">
          <label htmlFor={`${ids}-issuer`}>Authorization server</label>
          <OctantInput
            id={`${ids}-issuer`}
            readOnly
            value={display.text(props.setup.issuer, "host")}
          />
        </div>
        <div className="endpoint-flow__field">
          <label htmlFor={`${ids}-callback`}>Callback address</label>
          <div className="endpoint-flow__add-row">
            <OctantInput
              aria-describedby={`${ids}-callback-hint`}
              id={`${ids}-callback`}
              readOnly
              value={display.text(props.setup.callback, "host")}
            />
            <OctantButton onClick={() => void copyCallback()} type="button" variant="outline">
              Copy callback
            </OctantButton>
          </div>
          <span className="endpoint-flow__hint" id={`${ids}-callback-hint`}>
            {google === undefined
              ? "Register this exact address with your app. Octant keeps it across restarts; the port must be free when you sign in."
              : "Your Desktop client receives the browser's reply on this computer. Octant keeps this loopback address across restarts; its port must be free when you sign in."}
          </span>
          <span className="endpoint-flow__hint" role="status">
            {copyResult === "copied"
              ? "Callback copied."
              : copyResult === "unavailable"
                ? display.enabled
                  ? "Copy is unavailable."
                  : "Copy is unavailable. Select and copy the callback address above."
                : null}
          </span>
        </div>
        {google !== undefined ? null : (
          <div className="endpoint-flow__field">
            <span>Client identity</span>
            <OctantToggleGroup
              aria-label="Client identity"
              onValueChange={(values) => {
                const value = values[0];
                if (value === "registered" || value === "metadata-document") {
                  setKind(value);
                  if (value === "metadata-document") setAuthentication("none");
                }
              }}
              value={[kind]}
            >
              <OctantToggleGroupItem value="registered">Registered client</OctantToggleGroupItem>
              <OctantToggleGroupItem
                disabled={!props.setup.metadataClientSupported}
                value="metadata-document"
              >
                Client metadata URL
              </OctantToggleGroupItem>
            </OctantToggleGroup>
            {props.setup.metadataClientSupported ? null : (
              <span className="endpoint-flow__hint">
                This authorization server does not advertise client metadata URLs.
              </span>
            )}
          </div>
        )}
        <div className="endpoint-flow__field">
          <label htmlFor={`${ids}-client`}>
            {kind === "metadata-document"
              ? "Client metadata URL"
              : google === undefined
                ? "Client ID"
                : "Desktop client ID"}
          </label>
          <OctantInput
            aria-describedby={`${ids}-client-hint`}
            aria-invalid={missing === "client" && clientId.trim().length === 0}
            autoComplete="off"
            id={`${ids}-client`}
            ref={clientIdInput}
            spellCheck={false}
            {...display.field(clientId, setClientId, "account")}
          />
          <span className="endpoint-flow__hint" id={`${ids}-client-hint`}>
            {kind === "metadata-document"
              ? "An HTTPS client metadata document supported by this authorization server."
              : "The public app identifier from your registration, not its client secret."}
          </span>
          {missing === "client" && clientId.trim().length === 0 ? (
            <OctantFieldError>
              {kind === "metadata-document"
                ? "Enter the client metadata URL."
                : "Enter the client ID."}
            </OctantFieldError>
          ) : null}
        </div>
        {google !== undefined || kind === "metadata-document" ? null : (
          <div className="endpoint-flow__field">
            <span>Client authentication</span>
            <OctantToggleGroup
              aria-label="Client authentication"
              onValueChange={(values) => {
                const value = values[0];
                if (
                  value === "none" ||
                  value === "client_secret_post" ||
                  value === "client_secret_basic"
                )
                  setAuthentication(value);
              }}
              value={[authentication]}
            >
              <OctantToggleGroupItem
                disabled={!props.setup.authenticationMethods.includes("none")}
                value="none"
              >
                Public client
              </OctantToggleGroupItem>
              <OctantToggleGroupItem
                disabled={!props.setup.authenticationMethods.includes("client_secret_post")}
                value="client_secret_post"
              >
                Client secret (POST)
              </OctantToggleGroupItem>
              <OctantToggleGroupItem
                disabled={!props.setup.authenticationMethods.includes("client_secret_basic")}
                value="client_secret_basic"
              >
                Client secret (Basic)
              </OctantToggleGroupItem>
            </OctantToggleGroup>
          </div>
        )}
        {authentication === "none" ? null : (
          <>
            <div className="endpoint-flow__field">
              <label htmlFor={`${ids}-destination`}>Client secret destination</label>
              <OctantInput
                id={`${ids}-destination`}
                readOnly
                value={display.text(props.setup.tokenEndpoint, "host")}
              />
            </div>
            <div className="endpoint-flow__field">
              <label htmlFor={`${ids}-secret`}>Client secret item reference</label>
              <OctantInput
                aria-describedby={`${ids}-secret-hint`}
                aria-invalid={missing === "secret" && reference.trim().length === 0}
                autoComplete="off"
                disabled={!canLinkSecret}
                id={`${ids}-secret`}
                placeholder={display.enabled ? undefined : "op://Private/My app/client secret"}
                ref={secretInput}
                spellCheck={false}
                {...display.field(reference, setReference, "secret")}
              />
              <span className="endpoint-flow__hint" id={`${ids}-secret-hint`}>
                {hasSavedSecret
                  ? "The saved secret is kept. Enter another item reference only to replace it."
                  : canLinkSecret
                    ? "An item in your linked 1Password store. Octant checks it on this computer and keeps only a reference."
                    : (linkFirst ??
                      "Link a password manager in Settings to choose a client secret. This form never takes the secret value.")}
              </span>
              {missing === "secret" && needsSecret && reference.trim().length === 0 ? (
                <OctantFieldError>Enter the client secret's item reference.</OctantFieldError>
              ) : null}
            </div>
          </>
        )}
        {problem === undefined ? null : (
          <OctantAlert tone="danger">{setupMessage(problem, display.enabled)}</OctantAlert>
        )}
        <OctantDialogFooter reason={held} reasonId={`${ids}-held`}>
          <OctantButton disabled={busy} onClick={props.onClose} type="button" variant="outline">
            Cancel
          </OctantButton>
          <OctantButton
            {...(held === undefined ? {} : { "aria-describedby": `${ids}-held` })}
            disabled={busy || props.disabled || held !== undefined}
            type="submit"
          >
            Save client setup
          </OctantButton>
        </OctantDialogFooter>
      </form>
    </OctantDialog>
  );
}
