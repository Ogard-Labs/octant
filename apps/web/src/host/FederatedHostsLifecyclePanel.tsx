import { useHostNames, useSettingsDisplay } from "../privacy/displayMask";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  FederatedHostLifecycleSnapshot,
  HostFederationLifecycle,
} from "@octant/client-runtime/host-federation-lifecycle";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { OctantButton } from "../ui/base/OctantButton";
import { RotateKeyConfirm } from "./deviceConfirms";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { SettingsSection } from "../settings/primitives";
import { useHostFederationStack } from "./useHostFederationLifecycle";
import { ConnectionDiagnosisNote } from "./ConnectionDiagnosisNote";

/**
 * The computers a browser is connected to, which open Computers & devices
 * there; the desktop app lists them with everything else it is paired with.
 * One computer failing never blocks the list or actions on healthy ones.
 */

export interface FederatedHostsLifecyclePanelProps {
  readonly lifecycle: HostFederationLifecycle;
}

// Plain words for each state: the person reads how the connection is, not
// the lifecycle's own name for it.
const STATE_LABELS: Readonly<Record<FederatedHostLifecycleSnapshot["state"], string>> = {
  connecting: "Connecting",
  ready: "Connected",
  stale: "Out of date",
  incompatible: "Different Octant version",
  unauthorized: "Not allowed",
  unavailable: "Can't be reached",
};

export const hostStateLabel = (state: FederatedHostLifecycleSnapshot["state"]): string =>
  STATE_LABELS[state];

export function hostConnectionGuidance(
  snapshot: FederatedHostLifecycleSnapshot,
): string | undefined {
  if (snapshot.reasonCode === "expired" || snapshot.expiry?.expired === true) {
    return "This browser's device credential expired. Re-pair to restore access.";
  }
  if (snapshot.reasonCode === "revoked") {
    return "Access was revoked on that computer. Re-pair or remove this entry.";
  }
  if (snapshot.reasonCode === "lost-key") {
    return "This browser lost its device key. Re-pair to continue.";
  }
  if (snapshot.reasonCode === "host-changed") {
    return "That computer's identity changed. Re-pair before reconnecting.";
  }
  if (snapshot.state === "unauthorized" && snapshot.actions.canReconnect) {
    return "Session ended. Reconnect renews from this browser's device key without pairing again.";
  }
  return undefined;
}

/**
 * Whether this device's key for that computer may still open it. Remove deletes
 * the key, so it asks first here; with a key that is already dead it only
 * clears the entry from the list.
 */
function keyMayStillWork(snapshot: FederatedHostLifecycleSnapshot): boolean {
  return (
    snapshot.expiry?.expired !== true &&
    snapshot.reasonCode !== "expired" &&
    snapshot.reasonCode !== "revoked" &&
    snapshot.reasonCode !== "lost-key" &&
    snapshot.reasonCode !== "host-changed"
  );
}

export function DisconnectComputer({
  host,
  label,
}: {
  readonly host: FederatedHostLifecycleSnapshot;
  readonly label?: string;
}) {
  const display = useSettingsDisplay();
  const stack = useHostFederationStack();
  if (!stack || host.kind !== "remote" || host.state !== "ready") return null;
  return (
    <OctantButton
      type="button"
      size="sm"
      variant="secondary"
      aria-label={`Disconnect from ${label ?? display.text(host.displayName, "host")} in this window`}
      title="Keep the pairing and leave work running on the other computer."
      onClick={() => {
        // Retain the registered transport. Dropping it would reconnect on the next registry refresh.
        const slot = stack.transports.get(host.hostId);
        if (slot?.state.kind === "ready") slot.bridge?.disconnect();
      }}
    >
      Disconnect
    </OctantButton>
  );
}

/** How the computer came to this device, where a hub introduced them. */
export function hubFacts(snapshot: FederatedHostLifecycleSnapshot): ReadonlyArray<string> {
  const parts: string[] = [];
  // The hub itself is one of the computers the hub introduced this device to,
  // and holds it to its own Act list rather than a member's Act item.
  if (snapshot.role === "hub") parts.push("hub");
  // That computer admitted this device because the hub introduced it, so it
  // acts there only within that computer's Act item.
  if (snapshot.through === "hub") parts.push("Through the hub");
  return parts;
}

const THIS_COMPUTER = "This computer";

/**
 * What the computer is to this browser and where it is, after its name; the
 * host id is the row's key, not a word to read.
 */
function identityFacts(
  snapshot: FederatedHostLifecycleSnapshot,
  display: ReturnType<typeof useSettingsDisplay>,
): ReadonlyArray<string> {
  const here = snapshot.hostId === LOCAL_HOST_ID;
  // Under a display mask the row is named by number, so it still has to say it is this computer.
  const saidByName = snapshot.displayName === THIS_COMPUTER && !display.enabled;
  return [
    ...(here ? (saidByName ? [] : [THIS_COMPUTER]) : ["Paired"]),
    ...(snapshot.origin === undefined ? [] : [display.text(snapshot.origin, "host")]),
    ...hubFacts(snapshot),
  ];
}

export function useLifecycleSnapshots(
  lifecycle: HostFederationLifecycle,
): ReadonlyArray<FederatedHostLifecycleSnapshot> {
  return useSyncExternalStore(
    (listener) => lifecycle.subscribe(listener),
    () => lifecycle.list(),
    () => lifecycle.list(),
  );
}

export function FederatedHostsLifecyclePanel(
  props: FederatedHostsLifecyclePanelProps & {
    /** What else the page's one list holds, after the computers. */
    readonly children?: ReactNode;
  },
) {
  const display = useSettingsDisplay();
  const snapshots = useLifecycleSnapshots(props.lifecycle);
  const hostName = useHostNames(
    snapshots.map((item) => item.hostId),
    "Computer",
  );
  const [busyHostId, setBusyHostId] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [asking, setAsking] = useState<{
    readonly action: "rotate" | "revoke" | "remove";
    readonly hostId: string;
    readonly displayName: string;
  }>();
  const askOpener = useRef<HTMLElement | null>(null);
  const askingName = asking === undefined ? "" : hostName(asking.hostId, asking.displayName);

  useEffect(() => {
    void props.lifecycle.sync().catch((error: unknown) => {
      setMessage(
        error instanceof Error ? error.message : "Could not refresh connected computer status.",
      );
    });
  }, [props.lifecycle]);

  const runAction = useCallback(
    async (hostId: string, action: "reconnect" | "rotate" | "revoke" | "remove") => {
      setBusyHostId(hostId);
      setMessage(undefined);
      try {
        if (action === "reconnect") {
          const result = await props.lifecycle.reconnect(hostId);
          setMessage(
            result.ok
              ? result.replayCursor !== undefined
                ? `Reconnected ${hostId}; resuming from ${result.replayCursor}.`
                : `Reconnected ${hostId}.`
              : (result.reason ?? `Could not reconnect ${hostId}.`),
          );
          return;
        }
        if (action === "rotate") {
          const result = await props.lifecycle.rotateKey?.(hostId);
          setMessage(
            result === undefined
              ? `Could not rotate the device key for ${hostId}.`
              : !result.ok
                ? (result.reason ?? `Could not rotate the device key for ${hostId}.`)
                : (result.warning ?? `Rotated the device key for ${hostId} and reconnected.`),
          );
          return;
        }
        if (action === "revoke") {
          const result = await props.lifecycle.revoke(hostId);
          setMessage(
            result.warning ??
              (result.localCredentialRemoved
                ? `Revoked and cleared credentials for ${hostId}.`
                : `Revoked ${hostId}; local credential cleanup incomplete.`),
          );
          return;
        }
        const result = await props.lifecycle.removeLocal(hostId);
        setMessage(
          result.warning ??
            (result.localCredentialRemoved
              ? `Removed ${hostId} from this browser.`
              : `Removed ${hostId}; local credential cleanup incomplete.`),
        );
      } catch (error) {
        setMessage(
          error instanceof Error ? error.message : `The ${action} request could not be completed.`,
        );
      } finally {
        setBusyHostId(undefined);
      }
    },
    [props.lifecycle],
  );

  return (
    <SettingsSection
      className="federated-hosts-lifecycle"
      description="Each computer keeps its own connection: a problem with one never blocks the others. Only a lost, revoked or expired key needs a new pairing."
      id="settings-federated-hosts"
      title="Your computers and devices"
    >
      <ul className="setgroup federated-hosts-lifecycle__list">
        {snapshots.map((snapshot) => {
          const guidance = hostConnectionGuidance(snapshot);
          const busy = busyHostId === snapshot.hostId;
          const isLocal = snapshot.hostId === LOCAL_HOST_ID;
          const facts = identityFacts(snapshot, display);
          return (
            <li
              className="setrow federated-hosts-lifecycle__item"
              data-host-id={snapshot.hostId}
              data-host-state={snapshot.state}
              key={snapshot.hostId}
            >
              <span className="setrow-label">
                {hostName(snapshot.hostId, snapshot.displayName)}
              </span>
              <p className="setrow-hint">
                {facts.length === 0 ? null : (
                  <>
                    <span className="federated-hosts-lifecycle__facts">{facts.join(" · ")}</span>
                    {" · "}
                  </>
                )}
                <span className="federated-hosts-lifecycle__state">
                  {STATE_LABELS[snapshot.state]}
                </span>
                {guidance !== undefined ? (
                  <span className="federated-hosts-lifecycle__guidance">{guidance}</span>
                ) : snapshot.reason !== undefined ? (
                  <span className="federated-hosts-lifecycle__guidance">
                    {display.text(snapshot.reason)}
                  </span>
                ) : null}
              </p>
              {snapshot.failedConnection !== undefined &&
              (snapshot.state === "incompatible" ||
                snapshot.state === "unauthorized" ||
                snapshot.state === "unavailable") ? (
                <div className="setrow-hint federated-hosts-lifecycle__diagnosis">
                  <ConnectionDiagnosisNote failedConnection={snapshot.failedConnection} />
                </div>
              ) : null}
              <div className="setrow-control federated-hosts-lifecycle__actions">
                {snapshot.actions.canReconnect ? (
                  <OctantButton
                    disabled={busy}
                    onClick={() => void runAction(snapshot.hostId, "reconnect")}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Reconnect
                  </OctantButton>
                ) : null}
                {snapshot.actions.canRotateKey === true &&
                props.lifecycle.rotateKey !== undefined ? (
                  <OctantButton
                    aria-haspopup="dialog"
                    disabled={busy}
                    onClick={(event) => {
                      askOpener.current = event.currentTarget;
                      setAsking({
                        action: "rotate",
                        hostId: snapshot.hostId,
                        displayName: snapshot.displayName,
                      });
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Rotate key…
                  </OctantButton>
                ) : null}
                {snapshot.actions.canRevoke ? (
                  <OctantButton
                    aria-haspopup="dialog"
                    disabled={busy}
                    onClick={(event) => {
                      askOpener.current = event.currentTarget;
                      setAsking({
                        action: "revoke",
                        hostId: snapshot.hostId,
                        displayName: snapshot.displayName,
                      });
                    }}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    Revoke
                  </OctantButton>
                ) : null}
                {snapshot.actions.canRemove && !isLocal ? (
                  <OctantButton
                    disabled={busy}
                    onClick={(event) => {
                      if (!keyMayStillWork(snapshot)) {
                        void runAction(snapshot.hostId, "remove");
                        return;
                      }
                      askOpener.current = event.currentTarget;
                      setAsking({
                        action: "remove",
                        hostId: snapshot.hostId,
                        displayName: snapshot.displayName,
                      });
                    }}
                    size="sm"
                    type="button"
                    variant={keyMayStillWork(snapshot) ? "destructive" : "secondary"}
                  >
                    Remove
                  </OctantButton>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {props.children}
      <OctantDialogPresence>
        {asking === undefined ? null : asking.action === "rotate" ? (
          <RotateKeyConfirm
            computer={askingName}
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              setAsking(undefined);
              void runAction(asking.hostId, "rotate");
            }}
            restoreFocus={askOpener}
          />
        ) : (
          <OctantConfirmDialog
            confirmLabel={asking.action === "revoke" ? "Revoke access" : "Remove computer"}
            destructive
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              setAsking(undefined);
              void runAction(asking.hostId, asking.action);
            }}
            restoreFocus={askOpener}
            title={
              asking.action === "revoke"
                ? `Revoke access to ${askingName}?`
                : `Remove ${askingName}?`
            }
          >
            {asking.action === "revoke"
              ? `This device loses access to ${askingName} immediately and must pair again to return. Other devices paired with ${askingName} keep their access.`
              : `This device forgets its key for ${askingName} and must pair again to return. ${askingName} keeps listing this device until you revoke it there.`}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      {message !== undefined ? (
        <p className="settings-section-line" role="status">
          {display.text(message)}
        </p>
      ) : null}
    </SettingsSection>
  );
}

/**
 * A known reason in words after the state; a code a person cannot act on is
 * left out rather than shown raw in brackets.
 */
const REASON_WORDS: Readonly<Record<string, string>> = {
  expired: "credential expired",
  revoked: "access revoked",
  "lost-key": "device key lost",
  "host-changed": "its identity changed",
  offline: "offline",
};

function reasonWords(code: string | undefined): string {
  const words = code === undefined ? undefined : REASON_WORDS[code];
  return words === undefined ? "" : ` · ${words}`;
}

/** Compact shell strip summarizing non-ready federated hosts. */
export function FederatedHostsLifecycleStrip(props: FederatedHostsLifecyclePanelProps) {
  const snapshots = useLifecycleSnapshots(props.lifecycle);
  const hostName = useHostNames(
    snapshots.map((item) => item.hostId),
    "Computer",
  );
  const attention = snapshots.filter(
    (entry) => entry.hostId !== LOCAL_HOST_ID && entry.state !== "ready",
  );
  if (attention.length === 0) return null;
  return (
    <div
      aria-label="Connected computer attention"
      className="federated-hosts-lifecycle-strip"
      role="status"
    >
      {attention.map((entry) => (
        <span data-host-id={entry.hostId} key={entry.hostId}>
          {hostName(entry.hostId, entry.displayName)}: {STATE_LABELS[entry.state]}
          {reasonWords(entry.reasonCode)}
        </span>
      ))}
    </div>
  );
}
