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
  /** Counts the times a pane that reported a loss got its connection back. */
  readonly recoveries: number;
} {
  const [recoveries, setRecoveries] = useState(0);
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
  const recovered = useCallback(() => setRecoveries((count) => count + 1), []);
  const reports = useMemo(() => ({ report, recovered }), [report, recovered]);
  const retry = useCallback(() => {
    for (const run of latest.current.values()) run();
  }, []);
  return { reports, lost: retries.size > 0, retry, recoveries };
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
  readonly recoveries: number;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [reconnected, setReconnected] = useState(false);
  const seen = useRef(props.recoveries);
  // "Reconnected" is for a pane whose own connection came back. A pane that
  // closed, or changed to a screen with no thread, during the outage withdrew
  // its report without the host having answered, and says nothing.
  useEffect(() => {
    if (props.recoveries === seen.current) return;
    seen.current = props.recoveries;
    setDismissed(false);
    if (props.lost) return;
    setReconnected(true);
    const timer = window.setTimeout(() => setReconnected(false), RECONNECTED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [props.lost, props.recoveries]);
  useEffect(() => {
    if (props.lost) {
      setReconnected(false);
      return;
    }
    // A report withdrawn without the host answering (a pane closed during the
    // outage) never bumps `recoveries`, so a dismissal ends here too.
    setDismissed(false);
  }, [props.lost]);
  if (props.lost) {
    return dismissed ? null : (
      <OctantToast
        action={{ label: "Retry now", onSelect: props.onRetry, inPlace: true }}
        detail="Reconnecting. Your drafts are kept."
        lasting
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
