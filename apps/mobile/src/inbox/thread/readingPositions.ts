import type { MobileInboxRow } from "@octant/client-runtime";
import type { KeptPairing } from "../keptThreads";

/** The row at the top of a thread's transcript, and how far the reader is scrolled past its start. */
export interface ReadingPosition {
  readonly rowKey: string;
  readonly offset: number;
  readonly oldest?: string | undefined;
}

/** Only host-reported facts. No message bodies, file names or rendered nodes. */
export interface TurnMark {
  readonly status: string;
  readonly files?: number | undefined;
  readonly truncated?: boolean | undefined;
}

export interface MarkedRow {
  readonly key: string;
  readonly mark?: TurnMark;
}

export type LastRead =
  | (TurnMark & { readonly key: string; readonly oldest?: string | undefined })
  | null;

const pairing = (host: KeptPairing) =>
  JSON.stringify([host.hostId, host.hostKeyFingerprint, host.keyId]);

export function readingKey(host: KeptPairing, thread: Pick<MobileInboxRow, "mode" | "threadId">) {
  return `${pairing(host)}:${thread.mode}:${thread.threadId}`;
}

/** Null means the previous transcript was empty. A missing key may have been rewound. */
export function changedRows(rows: ReadonlyArray<MarkedRow>, before: LastRead | undefined) {
  if (before === undefined) return [];
  let start = 0;
  if (before !== null) {
    const index = rows.findIndex((row) => row.key === before.key);
    const held = rows[index]?.mark;
    if (held === undefined) return [];
    // When a Chat reply arrives, its outcome moves from the prompt to
    // the last reply part. The prompt itself has already been read.
    const changed =
      held.status !== "message" &&
      (held.status !== before.status ||
        held.files !== before.files ||
        held.truncated !== before.truncated);
    start = changed ? index : index + 1;
  }
  return rows.slice(start).filter((row) => row.mark !== undefined);
}

interface Visit {
  readonly position: ReadingPosition | undefined;
  readonly latest: LastRead | undefined;
}

/** The place on screen and the newest row seen are independent when reading back. */
export function createReadingPositions(limit = 50) {
  const kept = new Map<string, Visit>();
  function record(thread: string, visit: Visit) {
    kept.delete(thread);
    kept.set(thread, visit);
    for (const oldest of kept.keys()) {
      if (kept.size <= limit) break;
      kept.delete(oldest);
    }
  }
  return {
    read: (thread: string) => kept.get(thread)?.position,
    keep: (thread: string, position: ReadingPosition | undefined) =>
      record(thread, { position, latest: kept.get(thread)?.latest }),
    latest: (thread: string) => kept.get(thread)?.latest,
    note: (thread: string, latest: LastRead) =>
      record(thread, { position: kept.get(thread)?.position, latest }),
    setPairings(hosts: ReadonlyArray<KeptPairing> | undefined) {
      if (hosts === undefined) return;
      const prefixes = hosts.map((host) => `${pairing(host)}:`);
      for (const key of kept.keys()) {
        if (!prefixes.some((prefix) => key.startsWith(prefix))) kept.delete(key);
      }
    },
  };
}

export const liveReadingPositions = createReadingPositions();

// A demo's drafts belong to just that demo. Leaving it releases its reading history too.
const demos = new WeakMap<object, typeof liveReadingPositions>();
export function demoReadingPositions(drafts: object) {
  let positions = demos.get(drafts);
  if (!positions) {
    positions = createReadingPositions();
    demos.set(drafts, positions);
  }
  return positions;
}
