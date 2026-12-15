import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import type {
  MobileHostRead,
  MobileInboxHostFailure,
  MobileInboxRow,
} from "@octant/client-runtime";
import { useMobileSession } from "../session/MobileSessionContext";
import { liveStatusStateForInboxRow } from "../notifications/liveStatusSync";
import { mobileThreadShelf } from "./threadArrangement";
import { lifecycleNeedsPerson } from "./inboxWorkPresentation";
import type { KeptPairing } from "./keptThreads";

export interface RecapItem {
  readonly kind: "decision" | "failed" | "finished";
  readonly row: MobileInboxRow;
}

// An ask can arrive without advancing the turn journal, even on a thread
// with no position. Remember only the affected ids, never the ask or title.
interface Position {
  readonly sequence: number;
  readonly attention: ReadonlyMap<string, "decision" | "failed">;
}

interface Visit {
  readonly positions: ReadonlyMap<string, Position>;
  /** Absent until the first successful read of this mode after returning. */
  readonly items: ReadonlyMap<string, ReadonlyMap<string, RecapItem>>;
  readonly dismissed: boolean;
}

type Answer = MobileHostRead | Pick<MobileInboxHostFailure, "hostId" | "category">;
const noItems: ReadonlyArray<RecapItem> = [];

// The vault unmounts the provider on lock. Only positions survive, in memory.
let livePositions: Visit["positions"] = new Map();
const start = (positions: Visit["positions"]): Visit => ({
  positions,
  items: new Map(),
  dismissed: false,
});
const modes = ["chat", "work", "code"] as const;
const key = (host: KeptPairing, mode: MobileInboxRow["mode"]) =>
  `${host.hostId}:${host.hostKeyFingerprint}:${host.keyId}:${mode}`;

function outcome(row: MobileInboxRow, now: Date): RecapItem["kind"] | undefined {
  if (row.completedAt || (row.snooze && mobileThreadShelf(row, now) !== "active")) return undefined;
  const state = liveStatusStateForInboxRow(row);
  if (state === "approval-needed" || state === "needs-input") return "decision";
  if (state === "working" || row.limited !== undefined) return undefined;
  if (state === "failed") return "failed";
  if (
    row.waitingSince !== undefined ||
    lifecycleNeedsPerson(row.status) ||
    row.reviewState === "changes-requested"
  )
    return undefined;
  return "finished";
}

function observe(visit: Visit, host: KeptPairing, answer: Answer, now: Date): Visit {
  const positions = new Map(visit.positions);
  const items = new Map(visit.items);
  const failure = "rows" in answer ? answer.failure : answer;
  for (const mode of modes) {
    const id = key(host, mode);
    if (!("rows" in answer) || failure) {
      if (failure?.category === "rejected") positions.delete(id);
      if (items.has(id)) items.set(id, new Map());
      continue;
    }
    if (answer.modes !== "all" && !answer.modes.has(mode)) continue;
    const before = positions.get(id);
    const offered = items.get(id);
    let sequence = before?.sequence ?? 0;
    const attention = new Map<string, "decision" | "failed">();
    const next = new Map<string, RecapItem>();
    for (const row of answer.rows) {
      if (row.hostId !== host.hostId || row.mode !== mode) continue;
      sequence = Math.max(sequence, row.lastSequence ?? 0);
      const kind = outcome(row, now);
      if (!kind) continue;
      if (kind !== "finished") attention.set(row.threadId, kind);
      if (!before || visit.dismissed) continue;
      // Later feed reads can remove or refresh an entry, never add foreground activity.
      if (offered === undefined) {
        const advanced = (row.lastSequence ?? 0) > before.sequence;
        if (!advanced && (kind === "finished" || before.attention.get(row.threadId) === kind))
          continue;
      } else {
        const previous = offered.get(row.threadId);
        if (previous?.kind !== kind || previous.row.lastSequence !== row.lastSequence) continue;
      }
      next.set(row.threadId, { kind, row });
    }
    positions.set(id, { sequence, attention });
    items.set(id, next);
  }
  return { ...visit, positions, items };
}

export function useAwayRecap() {
  const { hosts, hostsLoaded, hostsError, health, transports, environment } = useMobileSession();
  const live = environment.kind === "live";
  const [visit, setVisit] = useState(() => start(live ? livePositions : new Map()));
  const beginVisit = useCallback(() => setVisit((current) => start(current.positions)), []);
  const dismiss = useCallback(
    () =>
      setVisit((current) => ({
        ...current,
        dismissed: true,
        items: new Map(),
      })),
    [],
  );
  const ready = useMemo(
    () =>
      hosts.filter(
        (host) =>
          hostsLoaded &&
          hostsError === undefined &&
          health.some((entry) => entry.hostId === host.hostId && entry.kind === "ready") &&
          transports.some((entry) => entry.hostId === host.hostId),
      ),
    [health, hosts, hostsError, hostsLoaded, transports],
  );
  // A health update must not trigger another list request. Accept only a
  // response for the registration the read started under, still connected.
  const readyNow = useRef(ready);
  readyNow.current = ready;
  const note = useCallback(
    (answer: Answer) => {
      const host = hosts.find((entry) => entry.hostId === answer.hostId);
      if (!host || !readyNow.current.includes(host) || AppState.currentState === "background")
        return;
      const now = new Date();
      setVisit((current) => observe(current, host, answer, now));
    },
    [hosts],
  );
  useEffect(() => {
    if (live) livePositions = visit.positions;
  }, [live, visit.positions]);
  useEffect(() => {
    if (!hostsLoaded || hostsError !== undefined) return;
    const paired = new Set(
      hosts.flatMap((host) =>
        health.some((entry) => entry.hostId === host.hostId && entry.kind === "unauthorized")
          ? []
          : modes.map((mode) => key(host, mode)),
      ),
    );
    const connected = new Set(ready.flatMap((host) => modes.map((mode) => key(host, mode))));
    setVisit((current) => {
      const positions = new Map([...current.positions].filter(([id]) => paired.has(id)));
      const items = new Map([...current.items].filter(([id]) => connected.has(id)));
      return positions.size === current.positions.size && items.size === current.items.size
        ? current
        : { ...current, positions, items };
    });
  }, [health, hosts, hostsError, hostsLoaded, ready]);
  const items = useMemo(
    () =>
      ready.flatMap((host) =>
        modes.flatMap((mode) => [...(visit.items.get(key(host, mode))?.values() ?? [])]),
      ),
    [ready, visit.items],
  );
  return { items: items.length === 0 ? noItems : items, dismiss, beginVisit, note };
}
