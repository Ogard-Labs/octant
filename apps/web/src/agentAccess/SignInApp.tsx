import type { AgentGrantView, AgentOAuthConnectionId } from "@octant/contracts";
import { useEffect, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import type { AgentEndpoint } from "./agentEndpoints";
import { useCopy } from "./ConnectAnApp";
import { absoluteTimeFormatter, absoluteDay, clockTime } from "../lib/relativeTime";

/** A one-time sign-in code for a grant, shown until the person is done with it. */
export interface SignInCodeShown {
  readonly grantName: string;
  readonly code: string;
  readonly expiresAt: string;
}

const SOURCE_LABELS: Readonly<Record<NonNullable<AgentGrantView["lastSourceClass"]>, string>> = {
  loopback: "on this computer",
  "lan-private": "over your LAN",
  tailscale: "over Tailscale",
};

function timeLeft(expiresAt: string, now: number): string | undefined {
  const seconds = Math.ceil((Date.parse(expiresAt) - now) / 1_000);
  if (seconds <= 0) return undefined;
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function SignInCodePanel(props: {
  readonly shown: SignInCodeShown;
  readonly endpoints: ReadonlyArray<AgentEndpoint>;
  readonly onDone: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const { copied, copy } = useCopy();
  const left = timeLeft(props.shown.expiresAt, now);
  return (
    <div className="settings-panel__stack">
      <OctantField>
        <OctantFieldLabel htmlFor="sign-in-code">Sign-in code</OctantFieldLabel>
        <OctantInput id="sign-in-code" readOnly spellCheck={false} value={props.shown.code} />
      </OctantField>
      <p className="oct-meta">
        {left === undefined
          ? "This code has expired. Make a new one."
          : `Works once, only for ${props.shown.grantName}, for ${left} more (until ${clockTime(props.shown.expiresAt)}).`}
      </p>
      {props.endpoints.map((endpoint) => (
        <div className="host-settings__controls" key={endpoint.id}>
          <span className="oct-meta">{`${endpoint.label}: ${endpoint.url}`}</span>
          <OctantButton
            aria-label={`Copy ${endpoint.label} address`}
            onClick={() => copy(endpoint.id, endpoint.url)}
            size="sm"
            type="button"
            variant="secondary"
          >
            {copied === endpoint.id ? "Copied address" : "Copy address"}
          </OctantButton>
        </div>
      ))}
      <div className="host-settings__controls">
        <OctantButton
          disabled={left === undefined}
          onClick={() => copy("code", props.shown.code)}
          size="sm"
          type="button"
          variant="secondary"
        >
          {copied === "code" ? "Copied" : "Copy"}
        </OctantButton>
        <OctantButton onClick={props.onDone} size="sm" type="button" variant="secondary">
          Done
        </OctantButton>
      </div>
    </div>
  );
}

/** The apps signed in under a grant, each with a Sign out when this window may end it. */
export function SignedInApps(props: {
  readonly view: AgentGrantView;
  readonly busy: boolean;
  readonly onSignOut?: (connectionId: AgentOAuthConnectionId, clientName: string) => void;
}) {
  const signIns = props.view.signIns ?? [];
  if (signIns.length === 0) return null;
  return (
    <>
      {signIns.map((signIn) => (
        <div className="host-settings__controls" key={String(signIn.connectionId)}>
          <span className="oct-meta">
            {[
              `Calls itself ${signIn.clientName}`,
              `signed in ${absoluteTimeFormatter.format(signIn.signedInAt)}`,
              signIn.lastUsedAt === undefined
                ? "not used yet"
                : `last used ${absoluteTimeFormatter.format(signIn.lastUsedAt)}${signIn.lastSourceClass === undefined ? "" : ` ${SOURCE_LABELS[signIn.lastSourceClass]}`}`,
              `ends ${absoluteDay(signIn.expiresAt)}`,
            ].join(" · ")}
          </span>
          {props.onSignOut === undefined ? null : (
            <OctantButton
              aria-label={`Sign out ${signIn.clientName}`}
              disabled={props.busy}
              onClick={() => props.onSignOut?.(signIn.connectionId, signIn.clientName)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Sign out
            </OctantButton>
          )}
        </div>
      ))}
    </>
  );
}
