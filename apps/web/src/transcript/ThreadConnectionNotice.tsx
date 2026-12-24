import { LOCAL_HOST_ID, type HostId } from "@octant/contracts/host";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * Whether the thread around a composer has lost its host connection. The
 * thread's workspace provides it, so surfaces hoisted into the composer (the
 * subagent tray) can step back without the pane threading it through.
 */
export const ThreadConnectionLostContext = createContext(false);

/**
 * Where a thread on this computer reports that the host is out of reach, so
 * the window says it once, at the foot of the workspace, instead of every pane saying
 * it again (maintainer request, 2026-12-10). `report` registers a loss and
 * returns the call that withdraws it; `retry` tries the host now. Without a
 * window to report to (a pane drawn alone), the thread says it itself.
 */
export interface WindowConnectionReports {
  readonly report: (key: string, retry: (() => void) | undefined) => () => void;
  /** A pane that had reported a loss has its connection back (not merely gone). */
  readonly recovered: () => void;
}
export const WindowConnectionContext = createContext<WindowConnectionReports | undefined>(
  undefined,
);

/** A thread lives on another computer only when it carries a host other than this one's. */
export function onAnotherComputer(hostId: HostId | undefined): boolean {
  return hostId !== undefined && String(hostId) !== String(LOCAL_HOST_ID);
}

/**
 * Whether the window, rather than the pane, says this thread's lost
 * connection. A pane dims only when the window took its report, so a pane
 * drawn with no window (the remote browser client) keeps its own notice at
 * full strength.
 */
export function useWindowSaysConnection(anotherComputer: boolean): boolean {
  return useContext(WindowConnectionContext) !== undefined && !anotherComputer;
}

/** How long "Reconnected" stays before the thread goes back to being quiet. */
export const RECONNECTED_NOTICE_MS = 4_000;

/**
 * The one place a thread says its host connection is lost: its composer's
 * pill, before any other message, since it is why Send is held.
 *
 * A lost connection used to surface as a banner, a transcript note, a line in
 * the subagent strip and a queue row, all describing the same condition in
 * four voices. This notice is the only one that speaks; the strip and queue
 * dim and disable their controls instead. When the host answers again it says
 * "Reconnected" on the quiet line for a moment, so the change is seen rather
 * than inferred from the notice vanishing.
 */
export function useThreadConnectionNotice(input: {
  readonly connected: boolean;
  /** Tries the host now instead of waiting for the next automatic attempt. */
  readonly onRetry?: () => void;
  /**
   * The thread is on another computer than this window's host: its loss is
   * its own, said in its pane. A thread on this computer leaves the saying to
   * the window.
   */
  readonly anotherComputer?: boolean;
}): ComposerNoticeItem | undefined {
  const windowConnection = useContext(WindowConnectionContext);
  const reportKey = useId();
  const reports = windowConnection !== undefined && input.anotherComputer !== true;
  const report = windowConnection?.report;
  const recovered = windowConnection?.recovered;
  const reported = useRef(false);
  useEffect(() => {
    if (!reports) return;
    if (!input.connected) {
      reported.current = true;
      return;
    }
    if (!reported.current) return;
    reported.current = false;
    recovered?.();
  }, [reports, input.connected, recovered]);
  // Read when Retry is pressed, so a new function each render does not
  // withdraw and report the loss again.
  const retry = useRef(input.onRetry);
  retry.current = input.onRetry;
  useEffect(() => {
    if (!reports || report === undefined || input.connected) return;
    return report(reportKey, () => retry.current?.());
  }, [reports, report, input.connected, reportKey]);
  const [reconnected, setReconnected] = useState(false);
  const wasLost = useRef(false);
  useEffect(() => {
    if (!input.connected) {
      wasLost.current = true;
      setReconnected(false);
      return;
    }
    if (!wasLost.current) return;
    wasLost.current = false;
    setReconnected(true);
    const timer = window.setTimeout(() => setReconnected(false), RECONNECTED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [input.connected]);

  if (reports) return undefined;
  if (!input.connected) {
    return {
      key: "thread-connection",
      tone: "warning",
      holdsSend: true,
      title: "Can't reach this computer",
      text: "Reconnecting. Your draft is kept.",
      ...(input.onRetry === undefined
        ? {}
        : {
            action: (
              <OctantButton onClick={input.onRetry} size="sm" type="button" variant="secondary">
                Retry now
              </OctantButton>
            ),
          }),
    };
  }
  return reconnected
    ? { key: "thread-connection", tone: "neutral", transient: true, text: "Reconnected" }
    : undefined;
}
