import type { LocalServerClient } from "@octant/client-runtime";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { LocalServerListener, RemoteServerGrantSource } from "@octant/contracts";
import type { ProjectId } from "@octant/contracts/projects";
import { localServerName } from "@octant/domain/local-server-name";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useLocalServersController } from "../environment/useLocalServersController";
import {
  REMOTE_OPEN_LIMITS,
  remoteForwardNote,
  type ActivePortForward,
  type RemoteForwardCloseOutcome,
  type RemoteForwardListOutcome,
  type RemoteForwardOutcome,
  type RemoteOpenMode,
  type RemoteOpenOutcome,
} from "../home/runningServices";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";

/**
 * The servers a thread on another computer has running, where the person
 * follows that thread from this window. Each opens in a local preview or
 * the default browser through a grant that computer gives for that thread's
 * listing, so the host re-observes the row and the thread's authority there
 * decides (maintainer decision, 2026-11-20). The page never opens as one of
 * this window's Browser tabs, which belong to threads on this computer.
 */
export function PairedComputerThreadServers(props: {
  readonly client: LocalServerClient;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  /**
   * The thread runs in its own worktree on that computer. A server in the
   * shared Project folder is no one thread's, so the host refuses its grant.
   */
  readonly inOwnWorktree: boolean;
  readonly hostName: string;
  readonly onPreview?: (source: RemoteServerGrantSource, port: number) => void;
  readonly open?: (
    source: RemoteServerGrantSource,
    mode: RemoteOpenMode,
  ) => Promise<RemoteOpenOutcome>;
  /**
   * True only when this device acts as the paired computer's person and is not
   * read-only; the computer enforces the same rule on every forward request.
   */
  readonly canForwardPorts?: boolean;
  readonly forwardPort?: (
    target: number | RemoteServerGrantSource,
  ) => Promise<RemoteForwardOutcome>;
  readonly listForwards?: () => Promise<RemoteForwardListOutcome>;
  readonly closeForward?: (forwardId: string) => Promise<RemoteForwardCloseOutcome>;
}) {
  const controller = useLocalServersController({
    client: props.client,
    threadId: props.threadId,
    projectId: props.projectId,
    enabled: true,
    poll: true,
  });
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [portInput, setPortInput] = useState("");
  const [activeForwards, setActiveForwards] = useState<ReadonlyArray<ActivePortForward>>([]);
  const forwardingEnabled = props.canForwardPorts === true && props.forwardPort !== undefined;
  const { listForwards } = props;
  const refreshForwards = useCallback(async () => {
    if (!forwardingEnabled || listForwards === undefined) return;
    const listed = await listForwards();
    if (listed.kind === "listed") {
      setActiveForwards(listed.forwards);
    }
  }, [forwardingEnabled, listForwards]);
  useEffect(() => {
    if (!forwardingEnabled) {
      setActiveForwards([]);
      return;
    }
    void refreshForwards();
  }, [forwardingEnabled, refreshForwards, props.threadId]);
  // A listing still in hand from another thread would offer that thread's
  // servers under this one's ids, which the host refuses as not listed.
  const snapshot =
    controller.snapshot !== undefined &&
    String(controller.snapshot.threadId) === String(props.threadId)
      ? controller.snapshot
      : undefined;
  const listeners = (snapshot?.currentCheckout ?? []).filter(
    (listener) => listener.openAvailable && listener.health === "listening",
  );
  // A failed first read sets an error status; a failed poll after a good one
  // keeps the last rows and only records the message, so both are shown.
  const listingFailure =
    controller.errorMessage === undefined ? null : (
      <p className="local-servers__state" role="status">
        {`Couldn't list this thread's servers on ${props.hostName}. ${controller.errorMessage}`}
      </p>
    );
  if (listeners.length === 0 && !forwardingEnabled) {
    return listingFailure === null ? null : (
      <section aria-label={`Servers on ${props.hostName}`} className="local-servers">
        {listingFailure}
      </section>
    );
  }
  // The same facts the host's grant policy refuses on, so a row never offers
  // a control that is certain to fail; the host still decides every grant.
  const refusal = (listener: LocalServerListener): string | undefined =>
    listener.startSource !== "octant"
      ? `Octant didn't start this server, so it opens only on ${props.hostName}.`
      : props.inOwnWorktree
        ? undefined
        : `This server runs in the Project folder, not this thread's own worktree, so it opens only on ${props.hostName}.`;

  const source = (listener: LocalServerListener): RemoteServerGrantSource => ({
    surface: "local-servers",
    threadId: props.threadId,
    projectId: props.projectId,
    listenerId: listener.listenerId,
  });
  const open = async (listener: LocalServerListener, mode: RemoteOpenMode) => {
    if (props.open === undefined) return;
    setBusy(String(listener.listenerId));
    setMessage(undefined);
    try {
      const outcome = await props.open(source(listener), mode);
      setMessage(outcome.kind === "refused" ? outcome.message : outcome.notice);
    } finally {
      setBusy(undefined);
    }
  };

  const startPortForward = async (busyKey: string, port: number) => {
    if (!forwardingEnabled || props.forwardPort === undefined) return;
    setBusy(busyKey);
    setMessage(undefined);
    try {
      const outcome = await props.forwardPort(port);
      if (outcome.kind === "refused") {
        setMessage(outcome.message);
      } else {
        setMessage(remoteForwardNote(outcome.localPort));
        await refreshForwards();
      }
    } finally {
      setBusy(undefined);
    }
  };

  const submitLoopbackPort = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = Number(portInput.trim());
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
      setMessage("Enter a port between 1 and 65535.");
      return;
    }
    setPortInput("");
    await startPortForward(`port:${String(parsed)}`, parsed);
  };

  const stopPortForward = async (forwardId: string) => {
    if (props.closeForward === undefined) return;
    setBusy(`close:${forwardId}`);
    setMessage(undefined);
    try {
      const outcome = await props.closeForward(forwardId);
      if (outcome.kind === "refused") {
        setMessage(outcome.message);
      } else {
        setActiveForwards((current) => current.filter((item) => item.forwardId !== forwardId));
        setMessage("Stopped port forward.");
      }
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section aria-label={`Servers on ${props.hostName}`} className="local-servers">
      {listeners.length === 0 ? null : (
        <>
          <ul className="local-servers__list">
            {listeners.map((listener) => {
              const name = `${localServerName(listener)} on port ${String(listener.port)}`;
              const working = busy === String(listener.listenerId);
              const forwardingRow = busy === `forward:${String(listener.listenerId)}`;
              const reason = refusal(listener);
              return (
                <li className="local-servers__row" key={String(listener.listenerId)}>
                  <span>{name}</span>
                  {reason !== undefined ? (
                    <span className="local-servers__state">{reason}</span>
                  ) : props.open === undefined ? null : (
                    <>
                      <OctantButton
                        aria-label={
                          props.onPreview === undefined
                            ? `Open ${name} in Octant`
                            : `Preview ${name} in this thread`
                        }
                        disabled={busy !== undefined}
                        onClick={() =>
                          props.onPreview === undefined
                            ? void open(listener, "octant-browser")
                            : props.onPreview(source(listener), listener.port)
                        }
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        {props.onPreview !== undefined
                          ? "Preview"
                          : working
                            ? "Opening…"
                            : "Open in Octant"}
                      </OctantButton>
                      <OctantButton
                        aria-label={`Open ${name} in your default browser`}
                        disabled={busy !== undefined}
                        onClick={() => void open(listener, "default-browser")}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Open in default browser
                      </OctantButton>
                    </>
                  )}
                  {forwardingEnabled ? (
                    <OctantButton
                      aria-label={`Forward port ${String(listener.port)} from ${props.hostName}`}
                      disabled={busy !== undefined}
                      onClick={() =>
                        void startPortForward(
                          `forward:${String(listener.listenerId)}`,
                          Number(listener.port),
                        )
                      }
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      {forwardingRow ? "Forwarding…" : "Forward port"}
                    </OctantButton>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {props.open === undefined ? null : (
            <p className="local-servers__state">{REMOTE_OPEN_LIMITS}</p>
          )}
        </>
      )}
      {forwardingEnabled ? (
        <div className="local-servers__forwards">
          <form
            className="local-servers__row"
            noValidate
            onSubmit={(event) => void submitLoopbackPort(event)}
          >
            <OctantInput
              aria-label={`Loopback port on ${props.hostName}`}
              disabled={busy !== undefined}
              inputMode="numeric"
              onChange={(event) => setPortInput(event.target.value)}
              placeholder="Loopback port (1–65535)"
              value={portInput}
            />
            <OctantButton disabled={busy !== undefined} size="sm" type="submit" variant="ghost">
              Forward port
            </OctantButton>
          </form>
          {activeForwards.length === 0 ? null : (
            <ul
              aria-label={`Active port forwards on ${props.hostName}`}
              className="local-servers__list"
            >
              {activeForwards.map((forward) => {
                const stopping = busy === `close:${forward.forwardId}`;
                const summary =
                  forward.localPort === undefined
                    ? `Port ${String(forward.remotePort)} on ${props.hostName}`
                    : `localhost:${String(forward.localPort)} → port ${String(forward.remotePort)} on ${props.hostName}`;
                return (
                  <li className="local-servers__row" key={forward.forwardId}>
                    <span>{summary}</span>
                    {props.closeForward === undefined ? null : (
                      <OctantButton
                        aria-label={`Stop forwarding port ${String(forward.remotePort)}`}
                        disabled={busy !== undefined}
                        onClick={() => void stopPortForward(forward.forwardId)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        {stopping ? "Stopping…" : "Stop forward"}
                      </OctantButton>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
      {listingFailure}
      {message === undefined ? null : (
        <p className="local-servers__state" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
