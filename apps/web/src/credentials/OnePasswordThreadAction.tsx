import { useState } from "react";
import { Schema } from "effect";
import {
  createPairedCredentialRequestsClient,
  type PairedCredentialRequestsPort,
} from "@octant/client-runtime/paired-credential-requests-client";
import {
  CredentialRequestActionsView,
  CredentialRequestStartResult,
  type CredentialRequestActionsView as ActionsView,
} from "@octant/contracts/credential-request";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { useHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { OctantButton } from "../ui/base/OctantButton";
import { KeyRound } from "../ui/icons";
import { refreshCredentialRequests } from "./CredentialRequests";
import "./credentialRequests.css";

export interface OnePasswordThreadActionProps {
  readonly threadId: string;
  readonly threadRoute: ThreadRoute;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  readonly paired?: PairedCredentialRequestsPort | undefined;
  readonly disabled?: boolean | undefined;
}

const decodeActions = Schema.decodeUnknownSync(CredentialRequestActionsView, {
  onExcessProperty: "error",
});
const decodeStart = Schema.decodeUnknownSync(CredentialRequestStartResult, {
  onExcessProperty: "error",
});

function loopbackEndpoint(
  serverUrl: string | undefined,
  path: string,
  params?: Readonly<Record<string, string>>,
): string | undefined {
  if (serverUrl === undefined) return undefined;
  try {
    const url = new URL(path, serverUrl);
    if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      return undefined;
    }
    if (params !== undefined) {
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

/**
 * Person-initiated 1Password entry point in any thread (no model turn needed).
 * Fetches permitted actions on demand for the authorized owner only, respects
 * Broadcast masking, and opens the exact same private Sign-in card above the
 * composer on selection.
 */
export function OnePasswordThreadAction(props: OnePasswordThreadActionProps) {
  const hideIdentities = useHideAccountIdentities();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [startingId, setStartingId] = useState<string>();
  const [view, setView] = useState<ActionsView>();
  const [error, setError] = useState<string>();

  const canReach =
    props.paired !== undefined ||
    (props.serverUrl !== undefined && props.windowCapability !== undefined);
  if (!canReach || props.disabled === true) return null;

  const loadActions = async () => {
    setLoading(true);
    setError(undefined);
    try {
      if (props.paired !== undefined) {
        const client = createPairedCredentialRequestsClient(props.paired);
        setView(await client.actions(props.threadId, props.threadRoute));
      } else {
        const url = loopbackEndpoint(props.serverUrl, "/api/credential-requests/actions", {
          threadId: props.threadId,
          threadRoute: props.threadRoute,
        });
        if (url === undefined || props.windowCapability === undefined) return;
        const response = await fetch(url, {
          headers: { "x-octant-window-capability": props.windowCapability },
          cache: "no-store",
        });
        if (!response.ok) throw new Error("unavailable");
        setView(decodeActions(await response.json()));
      }
    } catch {
      setError("Could not load 1Password actions right now.");
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    void loadActions();
  };

  const start = async (operationId: string) => {
    setStartingId(operationId);
    setError(undefined);
    try {
      let result: typeof CredentialRequestStartResult.Type;
      if (props.paired !== undefined) {
        const client = createPairedCredentialRequestsClient(props.paired);
        result = await client.start({
          threadId: props.threadId,
          threadRoute: props.threadRoute,
          operationId,
        });
      } else {
        const url = loopbackEndpoint(props.serverUrl, "/api/credential-requests/start");
        if (url === undefined || props.windowCapability === undefined) return;
        const response = await fetch(url, {
          method: "POST",
          cache: "no-store",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": props.windowCapability,
          },
          body: JSON.stringify({
            threadId: props.threadId,
            threadRoute: props.threadRoute,
            operationId,
          }),
        });
        result = decodeStart(await response.json());
      }
      if (result.status === "started") {
        setOpen(false);
        refreshCredentialRequests({
          threadId: props.threadId,
          serverUrl: props.serverUrl,
          windowCapability: props.windowCapability,
          paired: props.paired,
        });
      } else {
        setError(result.reason ?? "That 1Password action could not be started.");
      }
    } catch {
      setError("Could not start that 1Password action right now.");
    } finally {
      setStartingId(undefined);
    }
  };

  const shownComputer =
    view?.hostLabel === undefined
      ? "this computer"
      : hideIdentities
        ? "this computer"
        : view.hostLabel;

  return (
    <div className="onepassword-thread-action">
      <OctantButton
        aria-expanded={open}
        aria-label="1Password actions"
        onClick={toggle}
        size="sm"
        type="button"
        variant="ghost"
      >
        <KeyRound aria-hidden="true" size={14} />
        <span>1Password</span>
      </OctantButton>
      {!open ? null : (
        <div
          aria-label="1Password actions menu"
          className="onepassword-thread-action__panel"
          role="region"
        >
          {loading ? (
            <p role="status">Loading 1Password actions…</p>
          ) : error !== undefined ? (
            <p role="alert">{error}</p>
          ) : view === undefined ? null : !view.available ? (
            <p role="status">
              {view.unavailableReason ?? "No 1Password actions are available in this thread."}
            </p>
          ) : (
            view.operations.map((operation) => (
              <div className="onepassword-thread-action__item" key={operation.id}>
                <OctantButton
                  disabled={startingId !== undefined}
                  onClick={() => void start(operation.id)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {operation.label}
                </OctantButton>
                <span className="credential-request-card__destination">
                  {operation.consumer} · on {shownComputer}
                  {operation.managedBindings.length > 0
                    ? ` · ${
                        hideIdentities
                          ? `${String(operation.managedBindings.length)} connected`
                          : operation.managedBindings.map((item) => item.displayName).join(", ")
                      }`
                    : ""}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
