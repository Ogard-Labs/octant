import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WindowConnectionReports } from "../transcript/ThreadConnectionNotice";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { Download } from "../ui/icons";
import "./host-connection-notice.css";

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
 * The window's one notice that this computer's host is out of reach, at the
 * foot of the workspace with Retry. The thread panes dim instead of repeating it. When
 * the host answers again it says "Reconnected" for a moment, so the change is
 * seen rather than inferred from the notice vanishing.
 */
export function HostConnectionNotice(props: {
  readonly lost: boolean;
  readonly onRetry: () => void;
  readonly recoveries: number;
  readonly onViewUpdate?: (() => void) | undefined;
}) {
  const [reconnected, setReconnected] = useState(false);
  const seen = useRef(props.recoveries);
  // "Reconnected" is for a pane whose own connection came back. A pane that
  // closed, or changed to a screen with no thread, during the outage withdrew
  // its report without the host having answered, and says nothing.
  useEffect(() => {
    const answered = props.recoveries !== seen.current;
    seen.current = props.recoveries;
    if (props.lost || !answered) {
      setReconnected(false);
      return;
    }
    setReconnected(true);
    const timer = window.setTimeout(() => setReconnected(false), RECONNECTED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [props.lost, props.recoveries]);

  if (!props.lost && !reconnected) return null;
  return (
    <div className="host-connection-row" role="status">
      {props.lost ? (
        <>
          <span>
            <strong>Can't reach this computer</strong> · Reconnecting. Your drafts are kept.
          </span>
          <OctantButton onClick={props.onRetry} size="sm" type="button" variant="secondary">
            Retry now
          </OctantButton>
          {props.onViewUpdate === undefined ? null : (
            <OctantIconButton
              label="View downloaded update"
              onClick={props.onViewUpdate}
              type="button"
            >
              <Download aria-hidden="true" size={16} />
            </OctantIconButton>
          )}
        </>
      ) : (
        "Reconnected"
      )}
    </div>
  );
}
