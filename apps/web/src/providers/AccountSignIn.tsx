import {
  ACP_DEVICE_PAGES,
  type ProviderAuthenticationAttempt,
  type ProviderInstance,
  type ProviderInstanceId,
} from "@octant/contracts";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { separateAcpBrowserSignIn } from "./providerSettingsPresentation";
import type { ProviderAuthenticationOutcome } from "./useProviderController";

/** The displayed computer name, including a remote selection in Settings. */
export const ProviderComputerNameContext = createContext<string | undefined>(undefined);

/** Only accounts that own their login through the selected CLI. */
export function signsInWithOwnCli(instance: ProviderInstance): boolean {
  if (instance.driverKind === "codex" || separateAcpBrowserSignIn(instance)) return true;
  if (instance.driverKind === "antigravity") {
    return (
      instance.configuration.authentication === undefined ||
      instance.configuration.authentication === "provider-owned"
    );
  }
  if (instance.driverKind === "grok") {
    return (
      instance.configuration.authentication === undefined ||
      instance.configuration.authentication === "subscription"
    );
  }
  return (
    instance.driverKind === "claude" &&
    "authentication" in instance.configuration &&
    instance.configuration.authentication === "subscription"
  );
}

/** How often the card asks whether the person finished signing in. */
const CHECK_INTERVAL_MS = 2_000;

/** A client-only desktop may have no browser bridge or popup support. */
function CopySignInLink({ url }: { readonly url: string }) {
  const [result, setResult] = useState<"copied" | "manual">();
  const link = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (result === "manual") {
      link.current?.focus();
      link.current?.select();
    }
  }, [result]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setResult("copied");
    } catch {
      setResult("manual");
    }
  };
  return result === "manual" ? (
    <OctantInput
      aria-label="Sign-in link to copy"
      className="settings-view__text-input"
      onFocus={(event) => event.currentTarget.select()}
      readOnly
      ref={link}
      value={url}
    />
  ) : (
    <OctantButton onClick={() => void copy()} size="sm" type="button" variant="ghost">
      {result === "copied" ? "Link copied" : "Copy sign-in link"}
    </OctantButton>
  );
}

type SignInState =
  | { readonly kind: "idle" }
  | { readonly kind: "starting" }
  | {
      readonly kind: "waiting";
      readonly attempt: ProviderAuthenticationAttempt;
      readonly nextUserCode?: string;
    }
  | { readonly kind: "signed-in" };

/**
 * The selected host runs the CLI. The person opens its page here and either
 * enters a device code there or pastes the provider's answer back here.
 */
export function AccountSignIn(props: {
  readonly instance: ProviderInstance;
  readonly disabled: boolean;
  readonly onBegin: (
    instance: ProviderInstance,
  ) => Promise<ProviderAuthenticationAttempt | undefined>;
  readonly onComplete: (
    instanceId: ProviderInstanceId,
    attemptId: ProviderAuthenticationAttempt["attemptId"],
    code?: string,
  ) => Promise<ProviderAuthenticationOutcome>;
  readonly onCancel?:
    | ((
        instanceId: ProviderInstanceId,
        attemptId: ProviderAuthenticationAttempt["attemptId"],
      ) => Promise<void>)
    | undefined;
  readonly onWaitingChange?: (waiting: boolean) => void;
  readonly onSignedIn: () => void;
  readonly onOpenExternalUrl?: (url: string) => void;
  /**
   * Leaves out the Sign in button while nothing is under way, for a card that
   * offers signing in from its "…" menu; each new `startRequest` starts it.
   */
  readonly withoutButton?: boolean;
  readonly startRequest?: number;
}) {
  const { id: instanceId, displayName } = props.instance;
  const [state, setState] = useState<SignInState>({ kind: "idle" });
  const [code, setCode] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const computer = useContext(ProviderComputerNameContext);
  const latest = useRef(props);
  latest.current = props;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const attempt = state.kind === "waiting" ? state.attempt : undefined;

  // One way out of waiting for both the regular check and a pasted code, so
  // a sign-in the code finished is not lost to a later check that finds the
  // attempt already gone. Only the first answer for an attempt counts.
  const finishedAttempt = useRef<string | undefined>(undefined);
  const finish = (attemptId: string, outcome: ProviderAuthenticationOutcome) => {
    if (
      !mounted.current ||
      attempt?.attemptId !== attemptId ||
      outcome === "pending" ||
      finishedAttempt.current === attemptId
    )
      return;
    if (typeof outcome === "object") {
      // Kilo can ask for organization approval after personal approval.
      // Keep the same attempt object so polling and cancellation stay in place.
      if (
        props.instance.driverKind === "kilo" &&
        attempt.userCode !== undefined &&
        attempt.signInUrl === ACP_DEVICE_PAGES.kilo[0] &&
        outcome.nextUserCode !== attempt.userCode
      ) {
        setState((current) =>
          current.kind === "waiting" &&
          current.attempt === attempt &&
          current.nextUserCode !== outcome.nextUserCode
            ? { ...current, nextUserCode: outcome.nextUserCode }
            : current,
        );
      }
      return;
    }
    finishedAttempt.current = attemptId;
    if (outcome === "completed") {
      setState({ kind: "signed-in" });
      latest.current.onSignedIn();
    } else {
      setState({ kind: "idle" });
    }
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useEffect(() => {
    if (attempt === undefined) return undefined;
    const waitingChanged = latest.current.onWaitingChange;
    // Capture the originating computer, including when the picker changes.
    const cancel = latest.current.onCancel;
    waitingChanged?.(true);
    let stopped = false;
    let checking = false;
    const check = async () => {
      if (checking || stopped) return;
      if (Date.now() >= Date.parse(attempt.expiresAt)) {
        setState({ kind: "idle" });
        return;
      }
      checking = true;
      const outcome = await latest.current.onComplete(instanceId, attempt.attemptId);
      checking = false;
      if (!stopped) finishRef.current(attempt.attemptId, outcome);
    };
    const timer = setInterval(() => void check(), CHECK_INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
      waitingChanged?.(false);
      if (finishedAttempt.current !== attempt.attemptId) {
        void cancel?.(instanceId, attempt.attemptId);
      }
    };
  }, [attempt, instanceId]);

  const begin = async () => {
    setState({ kind: "starting" });
    setSubmitted(false);
    setCode("");
    const started = await props.onBegin(props.instance);
    if (!mounted.current || instanceId !== latest.current.instance.id) {
      if (started !== undefined) void props.onCancel?.(instanceId, started.attemptId);
      return;
    }
    setState(started === undefined ? { kind: "idle" } : { kind: "waiting", attempt: started });
  };

  // A menu's Sign in asks by counting up; the first value is where it starts.
  const handledRequest = useRef(props.startRequest);
  const beginRef = useRef(begin);
  beginRef.current = begin;
  useEffect(() => {
    if (props.startRequest === handledRequest.current) return;
    handledRequest.current = props.startRequest;
    void beginRef.current();
  }, [props.startRequest]);

  const openPage = (url: string) => {
    if (props.onOpenExternalUrl !== undefined) props.onOpenExternalUrl(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  };

  const submitCode = async () => {
    const value = code.trim();
    if (attempt === undefined || value.length === 0 || submitted) return;
    setCode("");
    setSubmitted(true);
    // The CLI takes the code on its input; whether it worked shows on the next check.
    const outcome = await props.onComplete(instanceId, attempt.attemptId, value);
    finishRef.current(attempt.attemptId, outcome);
  };

  if (state.kind !== "waiting") {
    return (
      <>
        {props.withoutButton === true ? null : (
          <OctantButton
            aria-label={`Sign in ${displayName}`}
            disabled={props.disabled || state.kind === "starting"}
            onClick={() => void begin()}
            size="sm"
            type="button"
            variant="secondary"
          >
            {state.kind === "starting" ? "Opening sign-in…" : "Sign in"}
          </OctantButton>
        )}
        {state.kind === "starting" && props.withoutButton ? (
          <p className="provider-card__guidance" role="status">
            Opening sign-in…
          </p>
        ) : null}
        {state.kind === "signed-in" ? (
          <p className="provider-card__guidance" role="status">
            Signed in.
          </p>
        ) : null}
      </>
    );
  }

  return (
    <div className="account-sign-in" role="group" aria-label={`Sign in ${displayName}`}>
      <p className="provider-card__guidance" role="status">
        {computer === undefined ? (
          "Finish signing in in your browser."
        ) : (
          <>
            Sign in to <strong>{displayName}</strong> on <strong>{computer}</strong>.
          </>
        )}
        {state.attempt.userCode === undefined ? null : (
          <>
            {" "}
            {state.nextUserCode === undefined
              ? "Enter"
              : "To connect your organization, enter"}{" "}
            <code>{state.nextUserCode ?? state.attempt.userCode}</code> on the sign-in page. Only
            use this code if you started this sign-in.
          </>
        )}
        {submitted ? " Checking the code…" : null}
      </p>
      <OctantButton
        onClick={() => openPage(state.attempt.signInUrl)}
        size="sm"
        type="button"
        variant="ghost"
      >
        Open sign-in page
      </OctantButton>
      <CopySignInLink url={state.attempt.signInUrl} />
      {state.attempt.codeEntry === true && !submitted ? (
        <form
          className="account-sign-in__code"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submitCode();
          }}
        >
          <OctantInput
            aria-label="Code from the sign-in page"
            autoComplete="off"
            className="settings-view__text-input"
            onChange={(event) => setCode(event.target.value)}
            placeholder="Sign-in code"
            spellCheck={false}
            type="password"
            value={code}
          />
          <OctantButton disabled={code.trim().length === 0} size="sm" type="submit">
            Use code
          </OctantButton>
        </form>
      ) : null}
      <OctantButton
        onClick={() => {
          setCode("");
          setState({ kind: "idle" });
        }}
        size="sm"
        type="button"
        variant="ghost"
      >
        Cancel
      </OctantButton>
    </div>
  );
}
