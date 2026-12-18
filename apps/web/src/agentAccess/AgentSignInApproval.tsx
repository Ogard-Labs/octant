import type {
  AgentGrantClient,
  AgentSignInClient,
} from "@octant/client-runtime/agent-grant-client";
import type { AgentOAuthSignInRequestView } from "@octant/contracts";
import { useEffect, useState } from "react";
import { failureMessage } from "../lib/failureMessage";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantSelectField } from "../ui/base/OctantSelect";

type Loaded =
  | { readonly kind: "loading" }
  | { readonly kind: "request"; readonly request: AgentOAuthSignInRequestView }
  | { readonly kind: "gone"; readonly message: string };

/**
 * Where a paired browser answers an app's sign-in: it shows who is asking and
 * where the sign-in returns. A device at Full picks a grant and approves; any
 * paired device may deny. The host decides what each device may do.
 */
export function AgentSignInApproval(props: {
  readonly requestId: string;
  readonly signIns: AgentSignInClient;
  readonly grants: AgentGrantClient;
  /** True for a device paired by the host's person at Full. */
  readonly canApprove: boolean;
  readonly onNewGrant: () => void;
  readonly navigate?: (url: string) => void;
}) {
  const { requestId, signIns, grants, canApprove } = props;
  const navigate = props.navigate ?? ((url: string) => globalThis.location.assign(url));
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [choices, setChoices] = useState<
    ReadonlyArray<{ readonly id: string; readonly label: string }>
  >([]);
  const [grantId, setGrantId] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let current = true;
    signIns.read(requestId).then(
      (answer) => {
        if (!current) return;
        setLoaded(
          answer.kind === "request"
            ? { kind: "request", request: answer.request }
            : {
                kind: "gone",
                message:
                  answer.kind === "refused" ? answer.message : "That sign-in is no longer waiting.",
              },
        );
      },
      (error: unknown) => {
        if (current)
          setLoaded({
            kind: "gone",
            message: failureMessage(error, "That sign-in is not available."),
          });
      },
    );
    return () => {
      current = false;
    };
  }, [requestId, signIns]);

  useEffect(() => {
    if (!canApprove) return undefined;
    let current = true;
    grants.grants().then(
      (answer) => {
        if (!current || answer.kind !== "grants") return;
        const active = answer.grants
          .filter((view) => view.grant.state === "active")
          .map((view) => ({ id: String(view.grant.grantId), label: view.grant.name }));
        setChoices(active);
        setGrantId((previous) => previous || (active[0]?.id ?? ""));
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [canApprove, grants]);

  const answer = async (work: () => ReturnType<AgentSignInClient["deny"]>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await work();
      if (result.kind === "redirect") navigate(result.url);
      else if (result.kind === "refused") setProblem(result.message);
      else setProblem("Octant answered in a way this page does not understand.");
    } catch (error) {
      setProblem(failureMessage(error, "Octant could not answer that sign-in."));
    } finally {
      setBusy(false);
    }
  };

  if (loaded.kind === "loading") return <OctantEmpty state="loading" title="Reading the sign-in" />;
  if (loaded.kind === "gone") {
    return (
      <OctantEmpty
        message={loaded.message}
        role="alert"
        state="warning"
        title="This sign-in is not waiting"
      />
    );
  }
  const { request } = loaded;
  return (
    <section aria-label="Sign in an app" className="settings-panel__stack">
      <h1 className="remote-shell__title">Sign in an app</h1>
      <p>{`An app that calls itself ${request.clientName} wants to sign in to Octant.`}</p>
      <p className="oct-meta">{`Signing in at ${request.origin}, ${request.originKind === "tailscale" ? "over Tailscale" : "on this computer"}.`}</p>
      <p className="oct-meta">{`It returns to ${request.returnAddress}`}</p>
      {request.returnsToThisComputer ? null : (
        <OctantAlert tone="warning">
          This address is not on this computer. Approve only if you started this sign-in and trust
          that address.
        </OctantAlert>
      )}
      {canApprove ? (
        choices.length === 0 ? (
          <p className="oct-meta">Make a grant first, then come back to this sign-in.</p>
        ) : (
          <OctantField>
            <OctantFieldLabel htmlFor="sign-in-grant">Grant</OctantFieldLabel>
            <OctantSelectField
              id="sign-in-grant"
              onValueChange={setGrantId}
              options={choices}
              value={grantId}
            />
          </OctantField>
        )
      ) : (
        <p className="oct-meta">This browser can deny a sign-in, not approve it.</p>
      )}
      {problem === undefined ? null : <OctantAlert tone="danger">{problem}</OctantAlert>}
      <div className="host-settings__controls">
        {canApprove ? (
          <OctantButton
            disabled={busy || grantId === ""}
            onClick={() => void answer(() => signIns.approve(requestId, grantId))}
            size="sm"
            type="button"
            variant="default"
          >
            Approve
          </OctantButton>
        ) : null}
        <OctantButton
          disabled={busy}
          onClick={() => void answer(() => signIns.deny(requestId))}
          size="sm"
          type="button"
          variant="secondary"
        >
          Deny
        </OctantButton>
        {canApprove ? (
          <OctantButton onClick={props.onNewGrant} size="sm" type="button" variant="secondary">
            New grant…
          </OctantButton>
        ) : null}
      </div>
    </section>
  );
}
