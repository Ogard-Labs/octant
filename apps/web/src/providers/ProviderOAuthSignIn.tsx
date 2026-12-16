import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useHideAccountIdentities } from "../privacy/hideAccountIdentitiesStore";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

const MaskedIdentity = lazy(async () => {
  const module = await import("../privacy/MaskedIdentity");
  return { default: module.MaskedIdentity };
});

function signedInAccount(value: string, hiding: boolean): ReactNode {
  if (!hiding) {
    return <span className="oct-meta--mono">{value}</span>;
  }
  return (
    <Suspense
      fallback={
        <span aria-hidden="true" className="oct-meta--mono">
          ••••
        </span>
      }
    >
      <MaskedIdentity className="oct-meta--mono" kind="account" value={value} />
    </Suspense>
  );
}

export type ProviderOAuthSignInState =
  | { readonly kind: "checking" }
  | { readonly kind: "check-failed" }
  | { readonly kind: "opening-browser" }
  | { readonly kind: "completing" }
  | { readonly kind: "signing-out" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "signed-out"; readonly notice?: string }
  | { readonly kind: "awaiting-consent"; readonly detail: string; readonly href?: string }
  | { readonly kind: "signed-in"; readonly accountLabel: string }
  /** Sign-out could not reach the issuer; the sign-in is still active. */
  | { readonly kind: "not-revoked"; readonly accountLabel: string }
  /**
   * The sign-in ended, or (`interaction-required`) the organization wants the
   * person to sign in again in person, as for multi-factor authentication.
   */
  | { readonly kind: "expired"; readonly reason?: "interaction-required" }
  | { readonly kind: "refused"; readonly message: string };

export interface ProviderOAuthSignInProps {
  readonly accountLabel: string;
  readonly termsSummary: string;
  readonly termsRequired: boolean;
  readonly state: ProviderOAuthSignInState;
  readonly disabled?: boolean;
  /** The sign-in button's words, such as "Sign in with ChatGPT"; "Sign in" when absent. */
  readonly signInLabel?: string;
  /**
   * Signing out only forgets this computer's sign-in: the issuer offers no
   * revocation, as an organization directory does not.
   */
  readonly localSignOut?: boolean;
  /**
   * Starts the sign-in. When the terms still need acknowledging, the consent
   * line under the button says so, and this one click records the
   * acknowledgment before the sign-in begins.
   */
  readonly onSignIn: () => void;
  /** Absent where the endpoint takes no key, such as one a sign-in created. */
  readonly onUseApiKey?: () => void;
  readonly onCheckSignIn?: () => void;
  readonly onCheckStatus?: () => void;
  readonly onOpenUrl?: (url: string) => void;
  readonly onSignOut: () => void;
  readonly onSignOutLocally: () => void;
}

/**
 * Sign-in beside the API-key path. The component renders only the public
 * state it is given: no token, code verifier, or credential reference.
 */
export function ProviderOAuthSignIn(props: ProviderOAuthSignInProps) {
  const hiding = useHideAccountIdentities();
  const busy = ["checking", "opening-browser", "completing", "signing-out"].includes(
    props.state.kind,
  );
  const disabled = props.disabled === true || busy;
  const signedIn = props.state.kind === "signed-in" || props.state.kind === "not-revoked";
  // Terms are a line under the button, not a step before it: acknowledging
  // first and then signing in was two clicks for one decision.
  const showConsent = props.termsRequired && !signedIn && !busy;
  const consentId = useId();
  return (
    <div className="provider-card__edit-actions provider-oauth-sign-in" aria-busy={busy}>
      {busy ? (
        <p role="status">
          {props.state.kind === "checking"
            ? "Checking sign-in…"
            : props.state.kind === "opening-browser"
              ? "Opening your browser…"
              : props.state.kind === "completing"
                ? "Checking browser completion…"
                : "Signing out…"}
        </p>
      ) : null}
      {props.state.kind === "check-failed" ? (
        <OctantAlert tone="warning">
          Couldn't confirm your sign-in status. Check again before signing in or out.
        </OctantAlert>
      ) : null}
      {props.state.kind === "cancelled" ? (
        <p role="status">Sign-in cancelled. You can try again when you're ready.</p>
      ) : null}
      {props.state.kind === "signed-in" ? (
        <p role="status">Signed in as {signedInAccount(props.state.accountLabel, hiding)}</p>
      ) : null}
      {props.state.kind === "signed-out" && props.state.notice !== undefined ? (
        <p role="status">{props.state.notice}</p>
      ) : null}
      {props.state.kind === "not-revoked" ? (
        <p role="status">
          Couldn't reach the sign-in service to end the sign-in for{" "}
          {signedInAccount(props.state.accountLabel, hiding)}, so it is still active. Try again, or
          sign out on this computer only.
        </p>
      ) : null}
      {props.state.kind === "expired" ? (
        <p>
          {props.state.reason === "interaction-required"
            ? "Your organization asks you to sign in again in person, for example to complete multi-factor authentication."
            : "Your sign-in expired. Sign in again to use it."}
        </p>
      ) : null}
      {props.state.kind === "refused" ? (
        <OctantAlert tone="warning">{props.state.message}</OctantAlert>
      ) : null}
      {props.state.kind === "awaiting-consent" ? (
        <p aria-live="polite">
          {props.state.detail}
          {props.state.href === undefined ? null : (
            <>
              {" "}
              <a
                href={props.state.href}
                onClick={
                  props.onOpenUrl === undefined
                    ? undefined
                    : (event) => {
                        if (
                          props.state.kind !== "awaiting-consent" ||
                          props.state.href === undefined
                        )
                          return;
                        event.preventDefault();
                        props.onOpenUrl?.(props.state.href);
                      }
                }
                rel="noopener noreferrer"
                target="_blank"
              >
                Open the sign-in page
              </a>
            </>
          )}
        </p>
      ) : null}
      {props.state.kind === "awaiting-consent" && props.onCheckSignIn !== undefined ? (
        <OctantButton
          disabled={disabled}
          onClick={props.onCheckSignIn}
          size="sm"
          type="button"
          variant="secondary"
        >
          I've finished in the browser
        </OctantButton>
      ) : null}
      {props.state.kind === "check-failed" ? (
        <OctantButton
          disabled={disabled}
          onClick={props.onCheckStatus}
          size="sm"
          type="button"
          variant="secondary"
        >
          Check sign-in status
        </OctantButton>
      ) : null}
      {signedIn ||
      busy ||
      props.state.kind === "awaiting-consent" ||
      props.state.kind === "check-failed" ? null : (
        <OctantButton
          {...(showConsent ? { "aria-describedby": consentId } : {})}
          disabled={disabled}
          onClick={props.onSignIn}
          size="sm"
          type="button"
        >
          {props.state.kind === "expired" ? "Sign in again" : (props.signInLabel ?? "Sign in")}
        </OctantButton>
      )}
      {props.onUseApiKey === undefined ? null : (
        <OctantButton
          disabled={disabled}
          onClick={props.onUseApiKey}
          size="sm"
          type="button"
          variant="secondary"
        >
          Use an API key
        </OctantButton>
      )}
      {signedIn ? (
        <p className="provider-oauth-sign-in__consent">
          {props.localSignOut === true
            ? "Sign out removes this computer's saved sign-in. It does not end your organization session, which your organization's own sign-out or policies end."
            : "Sign out removes this computer's saved sign-in and asks the provider to revoke it when supported. It does not remove every connection from your provider account."}
        </p>
      ) : null}
      {signedIn ? (
        <OctantButton
          disabled={disabled}
          onClick={props.onSignOut}
          size="sm"
          type="button"
          variant="destructive"
        >
          Sign out
        </OctantButton>
      ) : null}
      {props.state.kind === "not-revoked" ? (
        <OctantButton
          disabled={disabled}
          onClick={props.onSignOutLocally}
          size="sm"
          type="button"
          variant="secondary"
        >
          Sign out on this computer only
        </OctantButton>
      ) : null}
      {showConsent ? (
        <p className="provider-oauth-sign-in__consent" id={consentId}>
          {signInConsent(props.termsSummary)}
        </p>
      ) : null}
    </div>
  );
}

/** The one consent line a sign-in button carries while its terms are unacknowledged. */
export function signInConsent(termsSummary: string): string {
  return `Opens your browser. Signing in accepts these terms: ${termsSummary}`;
}

export interface ProviderOAuthCommand {
  readonly kind:
    | "status"
    | "acknowledge"
    | "begin"
    | "poll"
    | "sign-out"
    | "sign-out-locally"
    | "connect-aws-profile"
    | "connect-access-keys";
  readonly instanceId: string;
  readonly descriptorId: string;
  readonly attemptId?: string;
  /** Amazon Bedrock: the person's AWS profile, read by the host's broker in place. */
  readonly awsProfile?: string;
  /** Amazon Bedrock: one-time 6-digit MFA code for a profile role declaring `mfa_serial`. */
  readonly mfaCode?: string;
  /** Amazon Bedrock: a long-lived key pair, kept by the host's broker alone. */
  readonly accessKeys?: { readonly accessKeyId: string; readonly secretAccessKey: string };
}

export interface ProviderOAuthCommandResult {
  readonly kind:
    | "signed-out"
    | "signed-out-locally"
    | "not-revoked"
    | "awaiting-consent"
    | "signed-in"
    | "expired"
    | "refused";
  readonly termsRequired?: boolean;
  readonly accountLabel?: string;
  readonly authorizationUrl?: string;
  readonly userCode?: string;
  readonly verificationUri?: string;
  readonly reason?: string;
  readonly attemptId?: string;
}

export function ProviderOAuthSignInPanel(props: {
  readonly instanceId: string;
  readonly descriptorId: string;
  readonly accountLabel: string;
  readonly termsSummary: string;
  readonly disabled?: boolean;
  readonly signInLabel?: string;
  /** Signing out forgets this computer's sign-in only; see `ProviderOAuthSignIn`. */
  readonly localSignOut?: boolean;
  readonly onUseApiKey?: () => void;
  /**
   * Begin the sign-in once, as soon as the host reports the person signed
   * out. Set when the person already chose to sign in elsewhere, such as the
   * first-run choice or a row's Sign in button.
   */
  readonly startSignIn?: boolean;
  /**
   * The click that set `startSignIn` sat beside the terms' consent line, so
   * it may record the acknowledgment. Without it, a sign-in that still needs
   * the terms waits for a click on this panel's own button and consent line.
   */
  readonly consentShown?: boolean;
  /** Told each state the panel settles on, so the page around it can follow. */
  readonly onStateChange?: (state: ProviderOAuthSignInState) => void;
  readonly run?: (command: ProviderOAuthCommand) => Promise<ProviderOAuthCommandResult | undefined>;
  readonly openUrl?: (url: string) => void;
}) {
  const [termsRequired, setTermsRequired] = useState(true);
  const [state, setState] = useState<ProviderOAuthSignInState>({ kind: "checking" });
  const [attemptId, setAttemptId] = useState<string>();
  const [statusKnown, setStatusKnown] = useState(false);
  const started = useRef(false);
  const { run, openUrl, instanceId, descriptorId, onStateChange } = props;
  // The settings controller hands this panel a new `run` on every render.
  // Keying the effects on its identity re-ran the status check whenever the
  // settings re-rendered while the person was in the browser, which reset the
  // attempt to signed-out and stopped the poll, so a sign-in the issuer had
  // completed was never collected. The effects read the latest `run` instead.
  const runRef = useRef(run);
  runRef.current = run;
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;
  const termsRequiredRef = useRef(termsRequired);
  termsRequiredRef.current = termsRequired;
  const canRun = run !== undefined;
  // A second click must not begin another attempt while acknowledgment runs.
  const signingIn = useRef(false);
  const signIn = () => {
    const current = runRef.current;
    if (current === undefined || signingIn.current) return;
    signingIn.current = true;
    setState({ kind: "opening-browser" });
    void (async () => {
      try {
        // The click that starts the sign-in is the acknowledgment: the button
        // carries the consent line, and the host still records it through its
        // own command before it will begin.
        if (termsRequiredRef.current) {
          const acknowledged = await current({ kind: "acknowledge", instanceId, descriptorId });
          if (acknowledged?.termsRequired !== undefined)
            setTermsRequired(acknowledged.termsRequired);
          if (
            acknowledged === undefined ||
            acknowledged.kind === "refused" ||
            acknowledged.termsRequired === true
          ) {
            apply(acknowledged ?? unreadable, setState, setTermsRequired, setAttemptId);
            return;
          }
        }
        const result = await current({ kind: "begin", instanceId, descriptorId });
        apply(result ?? unreadable, setState, setTermsRequired, setAttemptId, openUrl);
      } catch {
        apply(unreadable, setState, setTermsRequired, setAttemptId);
      } finally {
        signingIn.current = false;
      }
    })();
  };

  // The surrounding row shares the explicit pending state, never a signed-out placeholder.
  useEffect(() => {
    if (canRun) onStateChangeRef.current?.(state);
  }, [canRun, state]);

  useEffect(() => {
    const current = runRef.current;
    setState({ kind: "checking" });
    setStatusKnown(false);
    setAttemptId(undefined);
    started.current = false;
    if (!canRun || current === undefined) return;
    let cancelled = false;
    void current({ kind: "status", instanceId, descriptorId })
      .catch(() => undefined)
      .then((result) => {
        if (cancelled) return;
        if (result === undefined || result.kind === "refused") setState({ kind: "check-failed" });
        else apply(result, setState, setTermsRequired, setAttemptId);
        setStatusKnown(true);
      });
    return () => {
      cancelled = true;
    };
  }, [canRun, descriptorId, instanceId]);

  const polling = useRef(false);
  const checkSignIn = (manual = false) => {
    if (polling.current || attemptId === undefined) return;
    polling.current = true;
    if (manual) setState({ kind: "completing" });
    void runRef
      .current?.({ kind: "poll", instanceId, descriptorId, attemptId })
      .catch(() => undefined)
      .then((result) => {
        if (result !== undefined) apply(result, setState, setTermsRequired, setAttemptId);
        else
          setState({
            kind: "awaiting-consent",
            detail:
              "Couldn't check sign-in. Try checking again, or return here when this computer is available.",
          });
      })
      .finally(() => {
        polling.current = false;
      });
  };

  useEffect(() => {
    if (!canRun || attemptId === undefined || state.kind !== "awaiting-consent") return;
    const timer = setInterval(() => checkSignIn(), 2000);
    return () => clearInterval(timer);
  }, [attemptId, canRun, descriptorId, instanceId, state.kind]);

  useEffect(() => {
    if (props.startSignIn !== true || started.current || !statusKnown) return;
    if (state.kind === "signed-in" || state.kind === "awaiting-consent") {
      started.current = true;
      return;
    }
    // An expired sign-in never restarts by itself: the host's expired answer
    // does not say whether the terms changed since, so the person signs in
    // again from the button that carries the consent line.
    if (state.kind !== "signed-out") return;
    if (termsRequired && props.consentShown !== true) return;
    started.current = true;
    signIn();
  });

  return (
    <ProviderOAuthSignIn
      accountLabel={props.accountLabel}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      {...(props.signInLabel === undefined ? {} : { signInLabel: props.signInLabel })}
      {...(props.localSignOut === true ? { localSignOut: true } : {})}
      onSignIn={signIn}
      {...(openUrl === undefined ? {} : { onOpenUrl: openUrl })}
      onCheckSignIn={() => checkSignIn(true)}
      onCheckStatus={() => {
        setState({ kind: "checking" });
        void run?.({ kind: "status", instanceId, descriptorId })
          .catch(() => undefined)
          .then((result) => {
            if (result === undefined || result.kind === "refused")
              setState({ kind: "check-failed" });
            else apply(result, setState, setTermsRequired, setAttemptId);
          });
      }}
      onSignOut={() => {
        setState({ kind: "signing-out" });
        void run?.({
          kind: "sign-out",
          instanceId,
          descriptorId,
        })
          .catch(() => undefined)
          .then((result) => {
            if (result === undefined) setState({ kind: "check-failed" });
            else apply(result, setState, setTermsRequired, setAttemptId);
          });
      }}
      onSignOutLocally={() => {
        setState({ kind: "signing-out" });
        void run?.({
          kind: "sign-out-locally",
          instanceId,
          descriptorId,
        })
          .catch(() => undefined)
          .then((result) => {
            if (result === undefined) setState({ kind: "check-failed" });
            else apply(result, setState, setTermsRequired, setAttemptId);
          });
      }}
      {...(props.onUseApiKey === undefined ? {} : { onUseApiKey: props.onUseApiKey })}
      state={state}
      termsRequired={termsRequired}
      termsSummary={props.termsSummary}
    />
  );
}

function apply(
  result: ProviderOAuthCommandResult,
  setState: (state: ProviderOAuthSignInState) => void,
  setTermsRequired: (value: boolean) => void,
  setAttemptId: (value: string | undefined) => void,
  openUrl?: (url: string) => void,
) {
  if (result.termsRequired !== undefined) setTermsRequired(result.termsRequired);
  if (result.kind === "signed-out") {
    setAttemptId(undefined);
    setState({ kind: "signed-out" });
    return;
  }
  if (result.kind === "signed-out-locally") {
    setAttemptId(undefined);
    setState({
      kind: "signed-out",
      notice:
        "Signed out on this computer. The sign-in service wasn't told, so the sign-in stays valid there until it expires.",
    });
    return;
  }
  if (result.kind === "not-revoked") {
    setAttemptId(undefined);
    setState({ kind: "not-revoked", accountLabel: result.accountLabel ?? "this account" });
    return;
  }
  if (result.kind === "signed-in") {
    setAttemptId(undefined);
    setState({ kind: "signed-in", accountLabel: result.accountLabel ?? "Signed in" });
    return;
  }
  if (result.kind === "expired") {
    setAttemptId(undefined);
    setState(
      result.reason === "interaction-required"
        ? { kind: "expired", reason: "interaction-required" }
        : { kind: "expired" },
    );
    return;
  }
  if (result.kind === "refused") {
    setAttemptId(undefined);
    setState(
      result.reason === "denied"
        ? { kind: "cancelled" }
        : { kind: "refused", message: refusalMessage(result.reason) },
    );
    return;
  }
  setAttemptId(result.attemptId);
  const href = result.authorizationUrl ?? result.verificationUri;
  if (href !== undefined) openUrl?.(href);
  const detail =
    result.userCode !== undefined
      ? `Enter code ${result.userCode} at the verification page.`
      : "Continue in the browser to finish signing in.";
  setState(
    href === undefined
      ? { kind: "awaiting-consent", detail }
      : { kind: "awaiting-consent", detail, href },
  );
}

/** What a sign-in request that got no readable answer shows: never a silent idle. */
const unreadable: ProviderOAuthCommandResult = { kind: "refused", reason: "unavailable" };

/**
 * A refusal in words a person can act on. The host's reason codes are not
 * shown as they are; an unknown one still says the sign-in did not finish.
 */
function refusalMessage(reason: string | undefined): string {
  switch (reason) {
    case "denied":
      return "The sign-in was cancelled in the browser.";
    case "timeout":
      return "The sign-in took too long. Try signing in again.";
    case "state-mismatch":
    case "verifier-mismatch":
    case "exchange-refused":
      return "The sign-in service refused the sign-in. Try signing in again.";
    case "terms-required":
      return "The sign-in terms weren't recorded. Try signing in again.";
    case "local-host-required":
      return "Sign in from Octant on this computer.";
    case "unknown-instance":
    case "unsupported-driver":
    case "endpoint-mismatch":
    case "invalid":
      return "This endpoint can't use this sign-in.";
    case "unavailable":
      return "Octant couldn't finish the sign-in. Try signing in again.";
    default:
      return "Sign-in was refused.";
  }
}
