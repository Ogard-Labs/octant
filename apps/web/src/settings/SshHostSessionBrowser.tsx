import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import { isCanonicalLaunchSessionToken } from "@octant/contracts/launch-session";
import type { SshHostSessionPlan, SshHostSessionView } from "@octant/contracts/shield-servers";
import { useEffect, useRef, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

export type SshSessionBrowser = Pick<
  OctantHostBridge,
  "openSshHostSessionBrowser" | "closeSshHostSessionBrowser"
>;

interface Props {
  readonly browser: SshSessionBrowser;
  readonly memberInstall: ShieldServersClient["memberInstall"];
  readonly reviewed: SshHostSessionPlan;
  readonly session: SshHostSessionView;
}

export function SshHostSessionBrowser({ browser, memberInstall, reviewed, session }: Props) {
  const display = useSettingsDisplay();
  const [status, setStatus] = useState<"ready" | "opening" | "failed">("ready");
  const pending = useRef<AbortController | undefined>(undefined);
  const { attachmentId, sessionId, remotePort, localPort, localEndpoint, hostId } = session;
  const { openSshHostSessionBrowser, closeSshHostSessionBrowser } = browser;
  useEffect(() => {
    const cancel = () => pending.current?.abort();
    const pageHidden = () => {
      cancel();
      setStatus("ready");
    };
    window.addEventListener("pagehide", pageHidden);
    return () => {
      window.removeEventListener("pagehide", pageHidden);
      cancel();
    };
  }, [attachmentId, sessionId, hostId, localEndpoint, localPort, remotePort]);

  if (
    !openSshHostSessionBrowser ||
    !closeSshHostSessionBrowser ||
    !attachmentId ||
    !hostId ||
    session.state !== "connected" ||
    !Number.isInteger(remotePort) ||
    remotePort < 1 ||
    remotePort > 65535 ||
    localEndpoint !== `http://127.0.0.1:${localPort}`
  )
    return null;
  const { existing } = reviewed;
  if (
    reviewed.serverId !== session.serverId ||
    reviewed.alias !== session.alias ||
    (existing.kind === "running-compatible"
      ? session.ownership !== "pre-existing" ||
        existing.owner === "unknown" ||
        existing.hostId !== hostId ||
        existing.listenPort !== remotePort
      : session.ownership !== "temporary-ssh") ||
    reviewed.target === "darwin-arm64"
  ) {
    return (
      <p className="member-install__note">
        Octant cannot verify this installation’s owner for browser launch. The SSH connection is
        still available.
      </p>
    );
  }
  if (localPort !== remotePort || remotePort === 80) {
    return (
      <p className="member-install__note">
        Open Octant needs the same port on both computers. Port{" "}
        {display.text(String(remotePort), "host")} is unavailable for browser launch.
      </p>
    );
  }
  if (display.enabled) {
    return (
      <p className="member-install__note">
        Review the remote user with masking off before opening an isolated browser.
      </p>
    );
  }

  const launch = async () => {
    if (pending.current !== undefined) return;
    const request = new AbortController();
    pending.current = request;
    setStatus("opening");
    try {
      const result = await memberInstall(
        {
          kind: "launch-ssh-host-session",
          sshSessionId: sessionId,
          attachmentId,
          confirmLaunch: true,
        },
        request.signal,
      );
      if (request.signal.aborted) return;
      if (result.kind !== "ssh-host-launch" || !isCanonicalLaunchSessionToken(result.launchToken)) {
        setStatus("failed");
        return;
      }
      // The only recipient is the isolated desktop browser. Never place a launch
      // token in component state, a link, a copied address or an error message.
      const opened = await openSshHostSessionBrowser({
        port: remotePort,
        attachmentId,
        launchToken: result.launchToken,
      });
      if (request.signal.aborted) {
        await closeSshHostSessionBrowser(attachmentId);
        return;
      }
      setStatus(opened ? "ready" : "failed");
    } catch {
      if (!request.signal.aborted) setStatus("failed");
    } finally {
      pending.current = undefined;
    }
  };

  return (
    <>
      <p className="member-install__note">
        Open an isolated browser as {reviewed.remoteUser} on {session.alias} with that user’s Octant
        permissions. Disconnecting closes this browser.
      </p>
      {status === "failed" ? (
        <OctantAlert tone="warning">
          Could not open Octant. Check the connection or disconnect and review again.
        </OctantAlert>
      ) : null}
      <OctantButton type="button" disabled={status === "opening"} onClick={() => void launch()}>
        {status === "opening" ? "Opening Octant…" : "Open Octant"}
      </OctantButton>
    </>
  );
}
