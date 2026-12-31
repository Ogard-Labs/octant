import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type {
  MemberBuildDownload,
  MemberInstallResult,
  ShieldServer,
  SshHostSessionPlan,
  SshHostSessionView,
} from "@octant/contracts/shield-servers";
import { useCallback, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { MemberBuildDownloadStatus } from "./MemberBuildDownloadStatus";
import { SshHostSessionBrowser, type SshSessionBrowser } from "./SshHostSessionBrowser";
import { clockTime } from "../lib/relativeTime";

const RENEWAL_INTERVAL_MS = 30_000;
const REFRESH_PROBLEM = "Octant could not refresh the connection status.";

type SessionState =
  | { readonly kind: "reading" | "opening" | "disconnecting" }
  | { readonly kind: "download"; readonly download: MemberBuildDownload }
  | { readonly kind: "review"; readonly plan: SshHostSessionPlan }
  | {
      readonly kind: "attached" | "detached";
      readonly session: SshHostSessionView;
      readonly refreshing?: boolean;
      readonly problem?: string;
    }
  | { readonly kind: "release-failed"; readonly message: string }
  | { readonly kind: "refused"; readonly message: string; readonly detail?: string };

interface SessionProps {
  readonly server: ShieldServer;
  readonly maskedServerLabel?: string | undefined;
  readonly memberInstall: ShieldServersClient["memberInstall"];
  readonly sshBrowser?: SshSessionBrowser | undefined;
  readonly onClose: () => void;
  readonly onAdopt?: (() => void) | undefined;
}

function reviewProblem(plan: SshHostSessionPlan): string | undefined {
  const { existing, recommendedAction, availableBuild } = plan;
  if (existing.kind === "incompatible" || existing.kind === "other-user-owned") {
    return existing.reason;
  }
  if (existing.kind === "running-compatible" && recommendedAction === "reuse-running") return;
  if (existing.kind === "installed-stopped") return;
  if (existing.kind === "none" && recommendedAction === "start-temporary" && availableBuild) return;
  return "No verified Octant build is available for this connection.";
}

function Review({
  plan,
  canAdopt,
  serverName,
}: {
  readonly plan: SshHostSessionPlan;
  readonly canAdopt: boolean;
  readonly serverName: string;
}) {
  const display = useSettingsDisplay();
  const { existing, availableBuild } = plan;
  const problem = reviewProblem(plan);
  return (
    <>
      <dl aria-label="SSH inspection" className="member-install__facts ssh-session__review">
        <dt>SSH login</dt>
        <dd>
          {display.text(plan.user, "account")}@{display.enabled ? serverName : plan.alias}
        </dd>
        <dt>Remote user</dt>
        <dd>{display.text(plan.remoteUser, "account")}</dd>
        <dt>System</dt>
        <dd>
          {display.text(plan.system, "host")} ({plan.target})
        </dd>
        <dt>Installation</dt>
        <dd>
          {existing.kind === "none"
            ? "None found"
            : existing.kind === "other-user-owned"
              ? "Owned by another user"
              : existing.kind === "incompatible"
                ? `Incompatible version ${display.text(existing.version)}`
                : `${existing.kind === "running-compatible" ? "Running" : "Stopped"} · ${display.text(existing.version)} · ${display.text(existing.owner, "account")}`}
        </dd>
        {existing.kind === "running-compatible" ? (
          <>
            <dt>Computer ID</dt>
            <dd>{display.text(existing.hostId, "host")}</dd>
            {existing.fingerprint === undefined ? null : (
              <>
                <dt>Fingerprint</dt>
                <dd>
                  <code>{display.text(existing.fingerprint, "secret")}</code>
                </dd>
              </>
            )}
          </>
        ) : null}
        {problem === undefined && availableBuild !== undefined ? (
          <>
            <dt>Verified build</dt>
            <dd>
              {display.text(availableBuild.version)} ({availableBuild.ring})
            </dd>
          </>
        ) : null}
      </dl>
      {problem !== undefined ? (
        <OctantAlert tone="danger">
          {display.enabled &&
          (existing.kind === "incompatible" || existing.kind === "other-user-owned")
            ? "Octant cannot use this installation."
            : problem}
        </OctantAlert>
      ) : display.enabled ? (
        <p className="member-install__note">
          Review the SSH login and the remote computer’s identity with masking off.
        </p>
      ) : (
        <>
          {existing.kind === "installed-stopped" ? (
            <p className="member-install__note">
              Start the installed copy with its existing manager, then review again to reuse it over
              SSH.
            </p>
          ) : null}
          {existing.kind === "running-compatible" ||
          (availableBuild !== undefined && plan.recommendedAction !== "refused") ? (
            <p className="member-install__note">
              {existing.kind === "running-compatible"
                ? "Use the running copy through SSH. Disconnecting leaves it running."
                : "A verified copy runs in a private folder over SSH only. After the last client disconnects and work finishes, Octant removes it after an idle period (normally five minutes)."}
            </p>
          ) : null}
          {canAdopt && plan.canRetryInstall ? (
            <p className="member-install__note">
              A permanent install from this computer was interrupted. Review it again to retry with
              the same signed build.
            </p>
          ) : canAdopt && existing.kind === "none" ? (
            <p className="member-install__note">
              A permanent install runs as a user service on your private network. Confirm
              installation and pair devices separately.
            </p>
          ) : null}
        </>
      )}
    </>
  );
}

function detachedStatus(session: SshHostSessionView): string {
  if (session.attachedClients > 0) {
    return session.attachedClients === 1
      ? "Disconnected. 1 other client is still connected."
      : `Disconnected. ${session.attachedClients} other clients are still connected.`;
  }
  if (session.ownership === "pre-existing") return "Disconnected. The existing copy keeps running.";
  if (session.state === "closed") return "Disconnected. The temporary copy has stopped.";
  if (session.idleShutdownAt === undefined) {
    if (session.activeTurns > 0) {
      return `Disconnected. The last check found ${session.activeTurns} active ${session.activeTurns === 1 ? "turn" : "turns"}. Octant waits for work to finish before starting the idle timer.`;
    }
    return "Disconnected. Octant is waiting to confirm the temporary copy is idle.";
  }
  return `Disconnected. The temporary copy can stop after ${clockTime(session.idleShutdownAt)} if it stays idle.`;
}

function Connected({
  session,
  serverName,
}: {
  readonly session: SshHostSessionView;
  readonly serverName: string;
}) {
  const display = useSettingsDisplay();
  const [copy, setCopy] = useState<"ready" | "copied" | "failed">("ready");
  const address =
    session.state === "connected" &&
    session.localPort !== undefined &&
    session.localEndpoint === `http://127.0.0.1:${session.localPort}`
      ? session.localEndpoint
      : undefined;
  async function copyAddress(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }
  return (
    <>
      <dl aria-label="SSH connection" className="member-install__facts">
        <dt>Connected</dt>
        <dd>
          {display.enabled ? serverName : session.alias} ·{" "}
          {session.ownership === "temporary-ssh" ? "Temporary" : "Existing installation"} ·{" "}
          {display.text(session.version)}
        </dd>
        {session.hostId === undefined ? null : (
          <>
            <dt>Computer ID</dt>
            <dd>{display.text(session.hostId, "host")}</dd>
          </>
        )}
        <dt>Connected clients</dt>
        <dd>{session.attachedClients}</dd>
        {address === undefined ? null : (
          <>
            <dt>Local address</dt>
            <dd>
              <code className="member-install__command">{display.text(address, "host")}</code>
              <OctantButton
                size="sm"
                type="button"
                variant="secondary"
                onClick={() => void copyAddress(address)}
              >
                {copy === "copied" ? "Copied" : "Copy address"}
              </OctantButton>
            </dd>
          </>
        )}
      </dl>
      {copy === "failed" ? (
        <OctantAlert tone="warning">
          {display.enabled
            ? "The address could not be copied."
            : "Select and copy the address manually."}
        </OctantAlert>
      ) : null}
      {address === undefined ? (
        <OctantAlert tone="warning">
          The local address is unavailable. Disconnect and review again.
        </OctantAlert>
      ) : (
        <p className="member-install__note">
          Use this address with an authorized client on the computer that opened the SSH connection.
          Keep this dialog open. Closing it disconnects this client.
        </p>
      )}
    </>
  );
}

function attachment(session: SshHostSessionView) {
  return {
    sshSessionId: session.sessionId,
    ...(session.attachmentId === undefined ? {} : { attachmentId: session.attachmentId }),
  };
}

function sameAttachment(before: SshHostSessionView, after: SshHostSessionView): boolean {
  return (
    before.attachmentId === after.attachmentId &&
    before.serverId === after.serverId &&
    before.hostId === after.hostId &&
    before.ownership === after.ownership &&
    before.localEndpoint === after.localEndpoint &&
    before.localPort === after.localPort &&
    before.remotePort === after.remotePort
  );
}

function refused(result: MemberInstallResult, fallback: string): SessionState {
  return {
    kind: "refused",
    message: fallback,
    ...(result.kind === "member-install-refused" ? { detail: result.message } : {}),
  };
}

export function SshHostSessionSheet({
  server,
  maskedServerLabel,
  memberInstall,
  onClose,
  onAdopt,
  sshBrowser,
}: SessionProps) {
  const display = useSettingsDisplay();
  const serverName = display.enabled ? (maskedServerLabel ?? "Server") : server.alias;
  const titleId = useId();
  const [state, setState] = useState<SessionState>({ kind: "reading" });
  const [attempt, setAttempt] = useState(0);
  const attached = useRef<SshHostSessionView | undefined>(undefined);
  const closed = useRef(false);
  const latestRead = useRef<AbortController | undefined>(undefined);
  const [reviewed, setReviewed] = useState<SshHostSessionPlan>();
  // Rebuilding the bridge wrapper for a display change must not release the attachment.
  const closeBrowser = sshBrowser?.closeSshHostSessionBrowser;
  const closeBrowsers = useCallback(
    (id: string) => {
      void closeBrowser?.(id).catch(() => undefined);
    },
    [closeBrowser],
  );
  const detach = useCallback(() => {
    latestRead.current?.abort();
    const session = attached.current;
    attached.current = undefined;
    if (session?.attachmentId !== undefined) closeBrowsers(session.attachmentId);
    return session;
  }, [closeBrowsers]);

  useEffect(() => {
    closed.current = false;
    const release = (event?: PageTransitionEvent) => {
      if (event?.persisted) return;
      closed.current = true;
      const session = detach();
      if (session !== undefined) {
        void memberInstall({
          kind: "disconnect-ssh-host-session",
          ...attachment(session),
        }).catch(() => undefined);
      }
    };
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [memberInstall, detach]);

  useEffect(() => {
    const request = new AbortController();
    memberInstall(
      { kind: "inspect-ssh-host-session", serverId: server.serverId },
      request.signal,
    ).then(
      (result) => {
        if (request.signal.aborted) return;
        if (result.kind === "ssh-host-session-plan" && result.plan.serverId === server.serverId) {
          setState({ kind: "review", plan: result.plan });
        } else if (result.kind === "member-build-download") {
          setState({ kind: "download", download: result.download });
        } else {
          setState(refused(result, "Octant could not inspect this SSH destination."));
        }
      },
      () => {
        if (!request.signal.aborted) {
          setState({ kind: "refused", message: "Octant could not inspect this SSH destination." });
        }
      },
    );
    return () => request.abort();
  }, [attempt, memberInstall, server.serverId]);

  function reviewAgain() {
    latestRead.current?.abort();
    setState({ kind: "reading" });
    setAttempt((value) => value + 1);
  }

  async function connect(plan: SshHostSessionPlan) {
    setState({ kind: "opening" });
    const { existing } = plan;
    try {
      const result = await memberInstall({
        kind: "open-ssh-host-session",
        planId: plan.planId,
        renewableAttachment: true,
        ...(existing.kind === "running-compatible"
          ? {
              mode: "reuse",
              expectedHostId: existing.hostId,
              ...(existing.fingerprint === undefined
                ? {}
                : { expectedFingerprint: existing.fingerprint }),
            }
          : { mode: "temporary" }),
      });
      if (result.kind !== "ssh-host-session") {
        setState(refused(result, "Octant could not confirm the SSH connection."));
        return;
      }
      // Keep the open reply even after dismissal. Aborting it could lose the only
      // reference to a new attachment on a session shared with other clients.
      if (closed.current) {
        await memberInstall({
          kind: "disconnect-ssh-host-session",
          ...attachment(result.session),
        });
        return;
      }
      attached.current = result.session;
      setReviewed(plan);
      setState({ kind: "attached", session: result.session });
    } catch {
      setState({ kind: "refused", message: "Octant could not confirm the SSH connection." });
    }
  }

  async function disconnect() {
    const session = detach();
    if (session === undefined) return;
    setState({ kind: "disconnecting" });
    const message = "Octant could not confirm disconnection. Other clients may still be connected.";
    try {
      const result = await memberInstall({
        kind: "disconnect-ssh-host-session",
        ...attachment(session),
      });
      if (result.kind === "ssh-host-session") {
        setState({ kind: "detached", session: result.session });
      } else {
        setState(refused(result, message));
      }
    } catch {
      // Only a named release is idempotent. Never retry a legacy decrement.
      if (session.attachmentId !== undefined) {
        attached.current = session;
        setState({ kind: "release-failed", message });
      } else {
        setState({ kind: "refused", message });
      }
    }
  }

  async function refresh(automatic = false) {
    if (state.kind !== "attached" && state.kind !== "detached") return;
    const { kind, session } = state;
    if (kind === "attached" && attached.current === undefined) return;
    latestRead.current?.abort();
    const request = new AbortController();
    latestRead.current = request;
    if (!automatic) setState({ ...state, refreshing: true });
    const problem = REFRESH_PROBLEM;
    // A stalled read must lose confirmation before the next renewal replaces it.
    const timer = window.setTimeout(() => {
      request.abort();
      setState({ kind, session, problem });
    }, RENEWAL_INTERVAL_MS / 2);
    request.signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
    try {
      const result = await memberInstall(
        {
          kind: "read-ssh-host-session",
          ...(kind === "attached" ? attachment(session) : { sshSessionId: session.sessionId }),
        },
        request.signal,
      );
      if (request.signal.aborted) return;
      if (
        result.kind === "member-install-refused" &&
        (result.reason === "session-not-found" || result.reason === "not-the-person")
      ) {
        detach();
        setState(refused(result, problem));
        return;
      }
      if (
        result.kind !== "ssh-host-session" ||
        result.session.sessionId !== session.sessionId ||
        (kind === "attached" &&
          result.session.state === "connected" &&
          !sameAttachment(session, result.session))
      ) {
        setState({
          kind,
          session,
          problem: result.kind === "member-install-refused" ? result.message : problem,
        });
        return;
      }
      // A shared session can stay connected after this dialog has detached.
      const stillAttached = kind === "attached" && result.session.state === "connected";
      if (stillAttached) attached.current = result.session;
      else detach();
      setState({
        kind: stillAttached ? "attached" : "detached",
        session: result.session,
      });
    } catch {
      if (!request.signal.aborted) setState({ kind, session, problem });
    } finally {
      window.clearTimeout(timer);
      if (latestRead.current === request) latestRead.current = undefined;
    }
  }

  const renew = useEffectEvent(() => void refresh(true));
  const attachmentId = state.kind === "attached" ? state.session.attachmentId : undefined;
  // The launch control unmounts and cancels pending grants on loss of confirmation.
  // Close signed-in windows too, even if another client keeps the forward alive.
  const unconfirmed =
    state.kind === "attached" && state.problem !== undefined ? attachmentId : undefined;
  useEffect(() => {
    if (unconfirmed !== undefined) closeBrowsers(unconfirmed);
  }, [unconfirmed, closeBrowsers]);
  useEffect(() => {
    if (attachmentId === undefined) return;
    const timer = window.setInterval(renew, RENEWAL_INTERVAL_MS);
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) renew();
    };
    window.addEventListener("pageshow", restore);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pageshow", restore);
    };
  }, [attachmentId]);

  const plan =
    state.kind === "review" && reviewProblem(state.plan) === undefined ? state.plan : undefined;
  const title = `Connect to ${serverName} over SSH`;
  return (
    <OctantDialog
      className="member-install__dialog"
      label={title}
      labelledBy={titleId}
      onClose={onClose}
      open
    >
      <OctantDialogHeader title={title} titleId={titleId} />
      {state.kind === "reading" ? (
        <p className="member-install__note" role="status">
          Inspecting {serverName}…
        </p>
      ) : null}
      {state.kind === "opening" ? (
        <p className="member-install__note" role="status">
          Connecting to {serverName}…
        </p>
      ) : null}
      {state.kind === "disconnecting" ? (
        <p className="member-install__note" role="status">
          Disconnecting…
        </p>
      ) : null}
      {state.kind === "download" ? (
        <MemberBuildDownloadStatus
          key={state.download.downloadId}
          client={{ memberInstall }}
          download={state.download}
          onReady={reviewAgain}
        />
      ) : null}
      {state.kind === "review" ? (
        <Review plan={state.plan} serverName={serverName} canAdopt={onAdopt !== undefined} />
      ) : null}
      {state.kind === "attached" || state.kind === "detached" ? (
        state.problem !== undefined ? (
          <OctantAlert tone="warning">
            {display.enabled ? REFRESH_PROBLEM : state.problem}
          </OctantAlert>
        ) : state.kind === "attached" ? (
          <>
            <Connected session={state.session} serverName={serverName} />
            {sshBrowser === undefined || reviewed === undefined ? null : (
              <SshHostSessionBrowser
                browser={sshBrowser}
                session={state.session}
                reviewed={reviewed}
                memberInstall={memberInstall}
              />
            )}
          </>
        ) : (
          <p role="status">{detachedStatus(state.session)}</p>
        )
      ) : null}
      {state.kind === "refused" || state.kind === "release-failed" ? (
        <OctantAlert tone="danger">
          {state.kind === "refused" && !display.enabled
            ? (state.detail ?? state.message)
            : state.message}
        </OctantAlert>
      ) : null}
      <OctantDialogFooter>
        {state.kind === "attached" ||
        (state.kind === "detached" && state.session.state !== "closed") ? (
          <OctantButton
            type="button"
            variant="secondary"
            onClick={() => void refresh()}
            disabled={state.refreshing}
          >
            Refresh status
          </OctantButton>
        ) : null}
        {state.kind === "attached" ? (
          <OctantButton type="button" onClick={() => void disconnect()}>
            Disconnect
          </OctantButton>
        ) : (
          <OctantButton type="button" onClick={onClose} variant="secondary">
            Close
          </OctantButton>
        )}
        {state.kind === "release-failed" ? (
          <OctantButton type="button" onClick={() => void disconnect()}>
            Retry disconnect
          </OctantButton>
        ) : null}
        {state.kind === "detached" ||
        state.kind === "refused" ||
        (state.kind === "review" &&
          (plan === undefined || plan.existing.kind === "installed-stopped")) ? (
          <OctantButton type="button" onClick={reviewAgain}>
            Review again
          </OctantButton>
        ) : null}
        {!display.enabled &&
        plan !== undefined &&
        onAdopt !== undefined &&
        (plan.existing.kind === "none" || plan.canRetryInstall) ? (
          <OctantButton type="button" variant="secondary" onClick={onAdopt}>
            {plan.canRetryInstall ? "Review install retry" : "Review permanent install"}
          </OctantButton>
        ) : null}
        {!display.enabled &&
        plan !== undefined &&
        (plan.existing.kind === "running-compatible" ||
          (plan.availableBuild !== undefined && plan.recommendedAction !== "refused")) ? (
          <OctantButton type="button" onClick={() => void connect(plan)}>
            {plan.existing.kind === "running-compatible"
              ? "Reuse running Octant"
              : "Start temporary Octant"}
          </OctantButton>
        ) : null}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
