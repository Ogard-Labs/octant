import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { McpServerSignInView } from "@octant/contracts/extension-rpc";
import { useCallback, useEffect, useRef, useState } from "react";
import { McpClientSetupControl } from "./McpClientSetupControl";
import { McpSignInLink } from "./McpSignInLink";
import { useSettingsDisplay } from "../privacy/displayMask";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import "./mcp-sign-in.css";

export interface McpServerSignInControlProps {
  readonly client: Pick<ExtensionClient, "mcpServerSignIn" | "relayMcpServerSignIn">;
  readonly extensionId: string;
  readonly componentId: string;
  readonly disabled: boolean;
  /**
   * Set when the sign-in runs on another computer of the person's: the copy
   * names it instead of saying "here", because the account is signed in there.
   */
  readonly computerName?: string;
  /** How often an open sign-in is asked about, in milliseconds. */
  readonly pollIntervalMs?: number;
  /** Start the sign-in as soon as the host says the server is signed out; the person just asked to connect. */
  readonly autoBegin?: boolean;
  readonly autoSetup?: boolean;
  readonly onAutoSetup?: () => void;
  readonly googleWriteLabel?: string;
  readonly registration?: {
    readonly guideUrl: string;
    readonly requestedScopes: readonly string[];
    readonly writeRequestedScopes?: readonly string[];
    readonly setupSteps?: readonly string[];
    readonly permissionNotice?: string;
  };
  /**
   * The host already said the server needs a sign-in, so a first read that
   * fails offers Check sign-in rather than showing nothing.
   */
  readonly knownToNeedSignIn?: boolean;
  /** Told when the sign-in state changes after the first read, so a listing beside it can read again. */
  readonly onChanged?: (view: McpServerSignInView) => void;
}

const reachesEveryAgent = (computerName: string | undefined) =>
  computerName === undefined
    ? "One sign-in here reaches every agent that can carry Octant's tools. No token is written into those agents' own files."
    : `One sign-in on ${computerName} reaches every agent there that can carry Octant's tools. No token is written into those agents' own files.`;

/**
 * Sign in to a hosted server a person added. The control reads its state
 * from the host, opens the sign-in page in the browser, asks the host until
 * the page is done, and offers Sign out afterwards. A command server, or one
 * that never asked for a sign-in, shows nothing.
 */
export function McpServerSignInControl(props: McpServerSignInControlProps) {
  const display = useSettingsDisplay();
  const [view, setView] = useState<McpServerSignInView>();
  // A first read that failed shows Check sign-in with no attempt known, and
  // Cancel there would sign out the account the server already holds.
  const [attemptUnknown, setAttemptUnknown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [relayInput, setRelayInput] = useState("");
  const [relayError, setRelayError] = useState<string | undefined>();
  const [pollNonce, setPollNonce] = useState(0);
  const { client, extensionId, componentId } = props;
  const thatComputer = props.computerName ?? "this computer";
  const target = { extensionId: extensionId as never, componentId: componentId as never };
  const polling = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requestGeneration = useRef(0);

  const ask = useCallback(
    async (request: Parameters<typeof client.mcpServerSignIn>[0], interactive = true) => {
      const generation = interactive ? ++requestGeneration.current : requestGeneration.current;
      if (interactive) {
        clearTimeout(polling.current);
        polling.current = undefined;
        setBusy(true);
        setRelayError(undefined);
      }
      try {
        const next = await client.mcpServerSignIn(request);
        if (generation !== requestGeneration.current) return undefined;
        setAttemptUnknown(false);
        setView(next);
        if (next.kind !== "awaiting-consent") {
          setRelayInput("");
          setRelayError(undefined);
        }
        return next;
      } catch {
        if (generation !== requestGeneration.current) return undefined;
        setView((current) => {
          if (request.kind === "poll" || request.kind === "status")
            return {
              kind: "status-unavailable",
              message: `Sign-in status is unavailable. Check sign-in or cancel this attempt when ${thatComputer} is available.`,
            };
          if (
            request.kind === "sign-out" &&
            (current?.kind === "signed-in" ||
              current?.kind === "sign-in-again" ||
              current?.kind === "sign-out-pending")
          )
            return {
              kind: "sign-out-pending",
              message: `Sign-out is not confirmed. Finish signing out when ${thatComputer} is available.`,
            };
          if (
            request.kind === "sign-out" &&
            (current?.kind === "awaiting-consent" ||
              current?.kind === "awaiting-device-code" ||
              current?.kind === "cancel-pending" ||
              current?.kind === "status-unavailable")
          )
            return {
              kind: "cancel-pending",
              message: `Sign-in cancellation is not confirmed. Try Cancel sign-in again when ${thatComputer} is available.`,
            };
          return {
            kind: "refused",
            reason: "unavailable",
            message: "Sign-in is unavailable right now.",
          };
        });
        return undefined;
      } finally {
        if (interactive && generation === requestGeneration.current) setBusy(false);
      }
    },
    [client, thatComputer],
  );

  const submitRelay = useCallback(
    async (attemptId: string) => {
      const callbackUrl = relayInput.trim();
      if (callbackUrl.length === 0 || client.relayMcpServerSignIn === undefined) return;
      const generation = ++requestGeneration.current;
      clearTimeout(polling.current);
      polling.current = undefined;
      setBusy(true);
      setRelayInput("");
      setRelayError(undefined);
      try {
        const result = await client.relayMcpServerSignIn({ attemptId, callbackUrl });
        if (generation !== requestGeneration.current) return;
        if (result.kind === "retry") {
          setRelayError(result.message);
          setPollNonce((count) => count + 1);
          return;
        }
        setView(result);
      } catch {
        if (generation !== requestGeneration.current) return;
        setRelayError("Could not send that callback address. Try again or cancel sign-in.");
        setPollNonce((count) => count + 1);
      } finally {
        if (generation === requestGeneration.current) setBusy(false);
      }
    },
    [client, relayInput],
  );

  useEffect(() => {
    let cancelled = false;
    const generation = ++requestGeneration.current;
    setBusy(false);
    client
      .mcpServerSignIn({ kind: "status", ...target })
      .then((next) => {
        if (cancelled || generation !== requestGeneration.current) return;
        if (next.kind === "signed-out" && props.autoBegin === true) {
          void ask({ kind: "begin", ...target });
          return;
        }
        setAttemptUnknown(false);
        setView(next);
      })
      .catch(() => {
        if (cancelled || generation !== requestGeneration.current) return;
        setAttemptUnknown(props.knownToNeedSignIn === true);
        setView(
          props.knownToNeedSignIn === true
            ? {
                kind: "status-unavailable",
                message: `Sign-in status is unavailable. Check sign-in when ${thatComputer} is available.`,
              }
            : undefined,
        );
      });
    return () => {
      cancelled = true;
      ++requestGeneration.current;
    };
    // The target is the two ids; a new object each render must not re-ask.
  }, [client, extensionId, componentId]);

  // The first read only shows the state; a later change (signed in, signed
  // out, setup saved) is news to whoever lists this server.
  const shownKind = useRef<McpServerSignInView["kind"] | undefined>(undefined);
  const onChanged = useRef(props.onChanged);
  onChanged.current = props.onChanged;
  useEffect(() => {
    if (view === undefined) return;
    const previous = shownKind.current;
    shownKind.current = view.kind;
    if (previous !== undefined && previous !== view.kind) onChanged.current?.(view);
  }, [view]);

  useEffect(() => {
    if (view?.kind !== "awaiting-consent" && view?.kind !== "awaiting-device-code") return;
    const attemptId = view.attemptId;
    const scheduledGeneration = requestGeneration.current;
    polling.current = setTimeout(() => {
      if (scheduledGeneration !== requestGeneration.current) return;
      void ask({ kind: "poll", ...target, attemptId }, false);
    }, props.pollIntervalMs ?? 2_000);
    return () => clearTimeout(polling.current);
  }, [view, pollNonce, ask, props.pollIntervalMs]);

  if (
    view === undefined ||
    view.kind === "not-applicable" ||
    view.kind === "client-setup" ||
    view.kind === "client-configured"
  )
    return null;
  const setup = (
    <McpClientSetupControl
      key={`${extensionId}:${componentId}`}
      client={client}
      autoOpen={props.autoSetup === true && view.kind === "client-setup-required"}
      {...(props.onAutoSetup === undefined ? {} : { onAutoOpen: props.onAutoSetup })}
      extensionId={extensionId}
      componentId={componentId}
      disabled={props.disabled || busy}
      onSaved={() => {
        void ask({ kind: "status", ...target });
      }}
    />
  );
  const computerName =
    props.computerName === undefined ? undefined : display.text(props.computerName, "host");
  const registration =
    props.registration === undefined ? null : (
      <span className="mcp-sign-in__account mcp-sign-in__state">
        <span>
          Use an eligible app you register with this service. Save client setup before signing in.
        </span>
        <McpSignInLink href={props.registration.guideUrl}>App registration guide</McpSignInLink>
        {props.registration.setupSteps === undefined ? null : (
          <ol className="mcp-sign-in__steps">
            {props.registration.setupSteps.map((step) => (
              <li key={step}>{display.text(step)}</li>
            ))}
          </ol>
        )}
        {props.registration.writeRequestedScopes !== undefined &&
        props.registration.writeRequestedScopes.length > 0 ? (
          <>
            <span>
              Read-write permission:{" "}
              {display.text(props.registration.writeRequestedScopes.join(", "), "account")}
            </span>
            {props.registration.requestedScopes.length === 0 ? null : (
              <span>
                Read-only permission:{" "}
                {display.text(props.registration.requestedScopes.join(", "), "account")}
              </span>
            )}
          </>
        ) : props.registration.requestedScopes.length === 0 ? null : (
          <span>
            Requested permission:{" "}
            {display.text(props.registration.requestedScopes.join(", "), "account")}
          </span>
        )}
        {props.registration.permissionNotice === undefined ? null : (
          <span>{display.text(props.registration.permissionNotice)}</span>
        )}
      </span>
    );
  if (view.kind === "client-setup-required")
    return (
      <div className="mcp-sign-in">
        <span className="mcp-sign-in__state" role="status">
          {display.enabled ? "Set up a client before signing in." : view.message}
        </span>
        {registration}
        {setup}
      </div>
    );
  const signIn = (
    <>
      {props.googleWriteLabel === undefined ? null : (
        <OctantButton
          disabled={props.disabled || busy}
          onClick={() => void ask({ kind: "begin", ...target, googleAccess: "read-write" })}
          size="sm"
          type="button"
        >
          {display.text(props.googleWriteLabel)}
        </OctantButton>
      )}
      <OctantButton
        disabled={props.disabled || busy}
        onClick={() => void ask({ kind: "begin", ...target })}
        size="sm"
        type="button"
        variant="secondary"
      >
        {props.googleWriteLabel !== undefined
          ? "Sign in for read-only access"
          : view.kind === "sign-in-again"
            ? "Sign in again"
            : "Sign in"}
      </OctantButton>
    </>
  );
  if (view.kind === "signed-out") {
    return (
      <div className="mcp-sign-in">
        <span className="mcp-sign-in__state">Not signed in</span>
        <span className="mcp-sign-in__state">{reachesEveryAgent(computerName)}</span>
        {registration}
        {signIn}
        {setup}
      </div>
    );
  }
  if (view.kind === "sign-in-again") {
    return (
      <div className="mcp-sign-in">
        <span className="mcp-sign-in__state">{reachesEveryAgent(computerName)}</span>
        <span className="mcp-sign-in__state" role="status">
          {view.reason === "account-changed"
            ? "Check the connected account and sign in again"
            : view.reason === "permission-missing"
              ? "The account did not grant the required permission"
              : view.reason === "permission-mismatch"
                ? "Review the app permissions and sign in with only the requested access"
                : view.reason === "identity-unavailable"
                  ? "The account could not be verified. Sign in again"
                  : view.reason === "revoked"
                    ? "Access was revoked"
                    : "The sign-in expired"}
        </span>
        {registration}
        {signIn}
        {setup}
      </div>
    );
  }
  if (view.kind === "awaiting-device-code") {
    return (
      <div className="mcp-sign-in">
        <span className="mcp-sign-in__account mcp-sign-in__state" role="status">
          <span>
            Confirm this code at {display.text(view.issuerHost, "host")}:{" "}
            <code className="mcp-sign-in__code">{display.text(view.userCode, "secret")}</code>
          </span>
          <McpSignInLink href={view.verificationUriComplete ?? view.verificationUri}>
            {display.enabled
              ? "Open verification page"
              : `Open verification page (${view.verificationUri})`}
          </McpSignInLink>
        </span>
        <OctantButton
          disabled={props.disabled || busy}
          onClick={() => void ask({ kind: "sign-out", ...target })}
          size="sm"
          type="button"
          variant="ghost"
        >
          Cancel sign-in
        </OctantButton>
      </div>
    );
  }
  if (
    view.kind === "awaiting-consent" ||
    view.kind === "cancel-pending" ||
    view.kind === "status-unavailable"
  ) {
    const showRelay =
      view.kind === "awaiting-consent" &&
      view.relayable === true &&
      client.relayMcpServerSignIn !== undefined;
    return (
      <div className="mcp-sign-in">
        <span className="mcp-sign-in__state" role="status">
          {view.kind === "awaiting-consent" ? (
            <>
              {showRelay
                ? "Open the sign-in page, then copy the localhost callback address your browser lands on and paste it below."
                : "Finish signing in in your browser."}{" "}
              <McpSignInLink href={view.authorizationUrl}>Open the sign-in page</McpSignInLink>
            </>
          ) : !display.enabled ? (
            view.message
          ) : view.kind === "cancel-pending" ? (
            "Sign-in cancellation is not confirmed."
          ) : (
            "Sign-in status is unavailable."
          )}
        </span>
        {showRelay ? (
          <div className="mcp-sign-in__relay">
            <OctantInput
              aria-label="Callback address"
              autoComplete="off"
              className="mcp-sign-in__relay-input"
              // The address carries the sign-in's code, so Settings kept out of
              // sight with typed text still in it empties this field.
              data-secret=""
              disabled={props.disabled || busy}
              placeholder={
                display.enabled ? undefined : "http://127.0.0.1:.../oauth/callback?code=..."
              }
              spellCheck={false}
              type="url"
              {...display.field(relayInput, setRelayInput, "secret")}
            />
            <OctantButton
              disabled={props.disabled || busy || relayInput.trim().length === 0}
              onClick={() => void submitRelay(view.attemptId)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Finish sign-in
            </OctantButton>
            {relayError === undefined ? null : (
              <span className="mcp-sign-in__relay-error" role="status">
                {display.enabled ? "Try again or cancel sign-in." : relayError}
              </span>
            )}
          </div>
        ) : null}
        {view.kind === "status-unavailable" ? (
          <OctantButton
            disabled={props.disabled || busy}
            onClick={() => void ask({ kind: "status", ...target })}
            size="sm"
            type="button"
            variant="secondary"
          >
            Check sign-in
          </OctantButton>
        ) : null}
        {view.kind === "status-unavailable" && attemptUnknown ? null : (
          <OctantButton
            disabled={props.disabled || busy}
            onClick={() => void ask({ kind: "sign-out", ...target })}
            size="sm"
            type="button"
            variant="ghost"
          >
            Cancel sign-in
          </OctantButton>
        )}
      </div>
    );
  }
  if (view.kind === "sign-out-pending")
    return (
      <div className="mcp-sign-in">
        <span className="mcp-sign-in__state" role="status">
          {display.enabled ? "Sign-out is not confirmed." : view.message}
        </span>
        <OctantButton
          disabled={props.disabled || busy}
          onClick={() => void ask({ kind: "sign-out", ...target })}
          size="sm"
          type="button"
          variant="ghost"
        >
          Finish signing out
        </OctantButton>
      </div>
    );
  if (view.kind === "signed-in") {
    return (
      <div className="mcp-sign-in">
        <span className="mcp-sign-in__state" role="status">
          Signed in through {display.text(view.issuer, "host")}
        </span>
        {view.googleAccess === undefined ? null : (
          <span className="mcp-sign-in__state">
            {view.googleAccess === "read-only"
              ? "Read-only access"
              : display.text(props.googleWriteLabel ?? "Reads and writes")}
          </span>
        )}
        {view.account !== undefined ||
        (props.registration !== undefined && view.googleAccess === undefined) ? (
          <span className="mcp-sign-in__account mcp-sign-in__state">
            <span>
              Reported workspace ID:{" "}
              {view.account?.workspaceId === undefined ? (
                "Not reported"
              ) : display.enabled ? (
                display.text(view.account.workspaceId, "account")
              ) : (
                <MaskedIdentity kind="account" value={view.account.workspaceId} />
              )}
            </span>
            <span>
              Reported user ID:{" "}
              {view.account?.userId === undefined ? (
                "Not reported"
              ) : display.enabled ? (
                display.text(view.account.userId, "account")
              ) : (
                <MaskedIdentity kind="account" value={view.account.userId} />
              )}
            </span>
            <span>
              Last reported permissions:{" "}
              {view.account?.grantedScopes === undefined
                ? "Not reported"
                : display.text(view.account.grantedScopes.join(", "), "account")}
            </span>
            <span>Tools are checked when selected for an authorized thread.</span>
          </span>
        ) : null}
        <OctantButton
          disabled={props.disabled || busy}
          onClick={() => void ask({ kind: "sign-out", ...target })}
          size="sm"
          type="button"
          variant="ghost"
        >
          Sign out
        </OctantButton>
        {setup}
      </div>
    );
  }
  return (
    <div className="mcp-sign-in">
      <span className="mcp-sign-in__state" role="status">
        {display.enabled ? "Sign-in is unavailable." : view.message}
      </span>
      {view.kind === "refused" && view.reason === "no-sign-in-offered" ? null : (
        <>
          {signIn}
          {setup}
        </>
      )}
    </div>
  );
}
