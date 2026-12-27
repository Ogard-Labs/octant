import { useContext, useEffect, useEffectEvent, useState } from "react";
import type { MobileInboxRow } from "@octant/client-runtime";
import { nextThreadNeedingYou } from "../inbox/inboxFilters";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { readingKey } from "../inbox/thread/readingPositions";
import { ThreadViewsContext } from "../inbox/useThreadViews";
import { useMobileSession } from "../session/MobileSessionContext";

/** Past this the stage stops waiting for a slow computer and opens what the phone knows. */
export const STAGE_OPENING_WAIT_MS = 2_000;

/** A request the person has to answer. A finished turn is not one: opening it would mark it read. */
function asks(row: MobileInboxRow): boolean {
  return row.waitingAsk !== undefined || row.live === "needs-input";
}

/**
 * What the stage opens on with nothing chosen: the thread that waits on the
 * person, else the last one they had open, else the overview. Overview used to
 * stand there each time, saying what the list beside it already said. Decided
 * once and never over a thread already open; the overview stays a press on the
 * mark away.
 */
export function useStageOpening(props: {
  /** The stage is empty, in sight and has not been decided yet. */
  readonly open: boolean;
  readonly onThread: (row: MobileInboxRow) => void;
  readonly onOverview: () => void;
}): void {
  const { open } = props;
  const { rows, currentLists, failures, keptListRead, readingPositions } = useMobileThreads();
  const { hosts, hostsLoaded, health, transports } = useMobileSession();
  const focus = useContext(ThreadViewsContext)?.focus;
  const listed = focus?.rows ?? rows;
  // Until the phone has read which focus is on, its list is empty and says nothing.
  const focusRead = focus?.ready !== false;
  const [restoring, setRestoring] = useState(() => readingPositions.restoring() !== undefined);
  useEffect(() => {
    let gone = false;
    void readingPositions.restoring()?.then(() => {
      if (!gone) setRestoring(false);
    });
    return () => {
      gone = true;
    };
  }, [readingPositions]);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!open || !hostsLoaded) return;
    const timer = setTimeout(() => setLate(true), STAGE_OPENING_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [hostsLoaded, open]);

  const decide = useEffectEvent(() => {
    if (hosts.length === 0) return props.onOverview();
    const current = new Set(
      transports.filter((entry) => currentLists.has(entry)).map((entry) => String(entry.hostId)),
    );
    const connection = (hostId: string) =>
      health.find((entry) => String(entry.hostId) === hostId)?.kind;
    const reachable = (hostId: string) => (connection(hostId) ?? "ready") === "ready";
    // Only a list just read says who waits: a request kept from the last run
    // may have been answered since.
    const waiting = nextThreadNeedingYou(
      listed.filter((row) => asks(row) && current.has(String(row.hostId))),
      undefined,
      { reachable },
    );
    if (waiting !== undefined) return props.onThread(waiting);
    const pending = hosts.some(({ hostId }) => {
      const id = String(hostId);
      const kind = connection(id) ?? "connecting";
      return (
        !current.has(id) &&
        (kind === "ready" || kind === "connecting" || kind === "idle") &&
        !failures.some((failure) => String(failure.hostId) === id)
      );
    });
    if (!late && (pending || !keptListRead || !focusRead || restoring)) return;
    const byKey = new Map(
      listed.flatMap((row) => {
        const host = hosts.find((entry) => String(entry.hostId) === String(row.hostId));
        return host === undefined || row.sideChat !== undefined
          ? []
          : [[readingKey(host, row), row] as const];
      }),
    );
    const last = readingPositions.recent().find((key) => byKey.has(key));
    const row = last === undefined ? undefined : byKey.get(last);
    if (row === undefined) props.onOverview();
    else props.onThread(row);
  });
  useEffect(() => {
    if (open && hostsLoaded) decide();
  }, [
    currentLists,
    failures,
    focusRead,
    health,
    hosts,
    hostsLoaded,
    keptListRead,
    late,
    listed,
    open,
    restoring,
    transports,
  ]);
}
