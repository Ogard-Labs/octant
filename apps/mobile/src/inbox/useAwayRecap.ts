import { THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { Schema } from "effect";
import { keepReadCursors, loadReadCursors } from "./readCursorFile";
import type {
  MobileHostRead,
  MobileInboxHostFailure,
  MobileInboxRow,
} from "@octant/client-runtime";
import { useMobileSession } from "../session/MobileSessionContext";
import { liveStatusStateForInboxRow } from "../notifications/liveStatusSync";
import { mobileThreadShelf } from "./threadArrangement";
import { lifecycleNeedsPerson } from "./threadRowState";
import type { KeptPairing } from "./keptThreads";

export interface RecapItem {
  readonly kind: "decision" | "failed" | "finished";
  readonly row: MobileInboxRow;
}

export interface VisitBriefing {
  readonly items: ReadonlyArray<RecapItem>;
  /** Computers compared with a previous visit in every mode. */
  readonly compared: ReadonlySet<string>;
}

// An ask can arrive without advancing the turn journal, even on a thread
// with no position. Remember only the affected ids, never the ask or title.
interface Position {
  readonly sequence: number;
  readonly attention: ReadonlyMap<string, "decision" | "failed">;
}

interface Visit {
  readonly positions: ReadonlyMap<string, Position>;
  readonly compared: ReadonlySet<string>;
  /** Absent until the first successful read of this mode after returning. */
  readonly items: ReadonlyMap<string, ReadonlyMap<string, RecapItem>>;
  readonly dismissed: boolean;
}

type Answer = MobileHostRead | Pick<MobileInboxHostFailure, "hostId" | "category">;
const noItems: ReadonlyArray<RecapItem> = [];

// A discarded background process and a vault lock both start a fresh visit.
// Only positions and the IDs already needing attention survive either one.
const decodePositions = Schema.decodeUnknownSync(
  Schema.Record(
    Schema.String,
    Schema.Struct({
      sequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      attention: Schema.Record(Schema.String, Schema.Literals(["decision", "failed"])),
    }),
  ),
);

function restorePositions(): Visit["positions"] {
  try {
    const saved = decodePositions(JSON.parse(loadReadCursors("recap") ?? "{}"));
    return new Map(
      Object.entries(saved).map(([id, p]) => [
        id,
        { sequence: p.sequence, attention: new Map(Object.entries(p.attention)) },
      ]),
    );
  } catch {
    return new Map();
  }
}

const start = (positions: Visit["positions"]): Visit => ({
  positions,
  compared: new Set(),
  items: new Map(),
  dismissed: false,
});
const modes = THREAD_ROUTES;
const key = (host: KeptPairing, mode: MobileInboxRow["mode"]) =>
  `${host.hostId}:${host.hostKeyFingerprint}:${host.keyId}:${mode}`;

function outcome(row: MobileInboxRow, now: Date): RecapItem["kind"] | undefined {
  if (row.completedAt || (row.snooze && mobileThreadShelf(row, now) !== "active")) return undefined;
  const state = liveStatusStateForInboxRow(row, now);
  if (
    state === "approval-needed" ||
    state === "needs-input" ||
    row.reviewState === "changes-requested"
  )
    return "decision";
  if (state === "working" || row.limited !== undefined) return undefined;
  if (state === "failed") return "failed";
  if (row.waitingSince !== undefined || lifecycleNeedsPerson(row.status)) return undefined;
  return "finished";
}

function observe(visit: Visit, host: KeptPairing, answer: Answer, now: Date): Visit {
  const positions = new Map(visit.positions);
  const compared = new Set(visit.compared);
  const items = new Map(visit.items);
  const failure = "rows" in answer ? answer.failure : answer;
  for (const mode of modes) {
    const id = key(host, mode);
    if (!("rows" in answer) || failure) {
      if (failure?.category === "rejected") positions.delete(id);
      compared.delete(id);
      if (items.has(id)) items.set(id, new Map());
      continue;
    }
    if (answer.modes !== "all" && !answer.modes.has(mode)) continue;
    const before = positions.get(id);
    const offered = items.get(id);
    if (before && offered === undefined) compared.add(id);
    let sequence = before?.sequence ?? 0;
    const attention = new Map<string, "decision" | "failed">();
    const next = new Map<string, RecapItem>();
    for (const row of answer.rows) {
      if (row.hostId !== host.hostId || row.mode !== mode) continue;
      sequence = Math.max(sequence, row.lastSequence ?? 0);
      const kind = outcome(row, now);
      if (!kind) continue;
      if (kind !== "finished") attention.set(row.threadId, kind);
      if (!before) continue;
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
  return { ...visit, positions, items, compared };
}

export function useAwayRecap() {
  const { hosts, hostsLoaded, hostsError, health, transports, environment } = useMobileSession();
  const live = environment.kind === "live";
  const [visit, setVisit] = useState(() => start(live ? restorePositions() : new Map()));
  const beginVisit = useCallback(() => setVisit((current) => start(current.positions)), []);
  const dismiss = useCallback(
    () =>
      setVisit((current) => ({
        ...current,
        dismissed: true,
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
  const stored = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!live || !hostsLoaded || hostsError !== undefined) return;
    const text = JSON.stringify(
      Object.fromEntries(
        [...visit.positions].map(([id, p]) => [
          id,
          { sequence: p.sequence, attention: Object.fromEntries(p.attention) },
        ]),
      ),
    );
    if (stored.current !== text) {
      keepReadCursors(text, "recap");
      stored.current = text;
    }
  }, [live, hostsLoaded, hostsError, visit.positions]);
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
      const compared = new Set([...current.compared].filter((id) => connected.has(id)));
      return positions.size === current.positions.size && items.size === current.items.size
        ? current
        : { ...current, positions, items, compared };
    });
  }, [health, hosts, hostsError, hostsLoaded, ready]);
  const items = useMemo(
    () =>
      ready.flatMap((host) =>
        modes.flatMap((mode) => [...(visit.items.get(key(host, mode))?.values() ?? [])]),
      ),
    [ready, visit.items],
  );
  const briefing = useMemo<VisitBriefing>(
    () => ({
      items,
      compared: new Set(
        ready
          .filter((host) => modes.every((mode) => visit.compared.has(key(host, mode))))
          .map((host) => host.hostId),
      ),
    }),
    [items, ready, visit.compared],
  );
  return {
    items: visit.dismissed || items.length === 0 ? noItems : items,
    briefing,
    dismiss,
    beginVisit,
    note,
  };
}
