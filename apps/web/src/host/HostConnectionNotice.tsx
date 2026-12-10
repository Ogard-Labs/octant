import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WindowConnectionReports } from "../transcript/ThreadConnectionNotice";
import { OctantToast } from "../ui/base/OctantToast";

/** How long "Reconnected" stays before the notice leaves. */
const RECONNECTED_NOTICE_MS = 4_000;

/**
 * Collects the panes that report this computer's host out of reach. The window
 * says it once, however many panes are open, and Retry tries the host through
 * each of them.
 */
export function useHostConnectionReports(): {
  readonly reports: WindowConnectionReports;
  readonly lost: boolean;
  readonly retry: () => void;
} {
  const [retries, setRetries] = useState<ReadonlyMap<string, () => void>>(new Map());
  const latest = useRef(retries);
  latest.current = retries;
  const report = useCallback((key: string, retry: (() => void) | undefined) => {
    setRetries((current) => new Map(current).set(key, retry ?? (() => undefined)));
    return () =>
      setRetries((current) => {
        if (!current.has(key)) return current;
        const next = new Map(current);
        next.delete(key);
        return next;
      });
  }, []);
  const reports = useMemo(() => ({ report }), [report]);
  const retry = useCallback(() => {
    for (const run of latest.current.values()) run();
  }, []);
  return { reports, lost: retries.size > 0, retry };
}

/**
 * The window's one notice that this computer's host is out of reach, in the
 * notice stack with Retry. The thread panes dim instead of repeating it. When
 * the host answers again it says "Reconnected" for a moment, so the change is
 * seen rather than inferred from the notice vanishing.
 */
export function HostConnectionNotice(props: {
  readonly lost: boolean;
  readonly onRetry: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [reconnected, setReconnected] = useState(false);
  const wasLost = useRef(false);
  useEffect(() => {
    if (props.lost) {
      wasLost.current = true;
      setReconnected(false);
      return;
    }
    setDismissed(false);
    if (!wasLost.current) return;
    wasLost.current = false;
    setReconnected(true);
    const timer = window.setTimeout(() => setReconnected(false), RECONNECTED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [props.lost]);
  if (props.lost) {
    return dismissed ? null : (
      <OctantToast
        action={{ label: "Retry now", onSelect: props.onRetry, inPlace: true }}
        detail="Reconnecting. Your drafts are kept."
        onDismiss={() => setDismissed(true)}
        title="Can't reach this computer"
        tone="warning"
      />
    );
  }
  return reconnected ? (
    <OctantToast
      detail="Octant on this computer is back."
      onDismiss={() => setReconnected(false)}
      title="Reconnected"
      tone="success"
    />
  ) : null;
}
