import { SavedTranscriptRowKey } from "./readingPositionMigration";
import { Schema } from "effect";
import type { createSealedText } from "../../outbox/sealedText";
import type { MobileInboxRow, MobileUntracedThreadsRead } from "@octant/client-runtime";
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

// Project through the same narrow schema in both directions. A transcript
// row can also carry rendered content, which never belongs in this file.
const visits = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      thread: Schema.String,
      position: Schema.optional(
        Schema.Struct({
          rowKey: SavedTranscriptRowKey,
          offset: Schema.Number.check(Schema.isFinite()),
          oldest: Schema.optional(SavedTranscriptRowKey),
        }),
      ),
      latest: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            key: SavedTranscriptRowKey,
            oldest: Schema.optional(SavedTranscriptRowKey),
            status: Schema.String,
            files: Schema.optional(Schema.Int),
            truncated: Schema.optional(Schema.Boolean),
          }),
        ),
      ),
    }),
  ),
);

/** The place on screen and the newest row seen are independent when reading back. */
export function createReadingPositions(limit = 50, sealed?: ReturnType<typeof createSealedText>) {
  const kept = new Map<string, Visit>();
  const untraced = new Map<string, MobileUntracedThreadsRead>();
  let prefixes = new Map<string, string>();
  let lastSaved: string | undefined | null;
  let writing: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const restored = new Set<string>();
  let loaded = false;
  let loading = false;
  let finish: () => void = () => undefined;
  let pending =
    sealed &&
    new Promise<void>((resolve) => {
      finish = resolve;
    });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const prefixFor = (thread: string) => {
    for (const prefix of prefixes.values()) if (thread.startsWith(prefix)) return prefix;
    return undefined;
  };
  // Only records eligible for the pairing's reading history can be suggested.
  // Until that computer answers, keep only previously verified visits.
  function mayKeep(thread: string) {
    if (!sealed) return true;
    const prefix = prefixFor(thread);
    if (!prefix) return false;
    const answer = untraced.get(prefix);
    if (answer?.status === "refused") return false;
    return answer?.status === "read"
      ? !answer.threads.has(thread.slice(prefix.length))
      : restored.has(thread);
  }
  const flush = async () => {
    clearTimeout(timer);
    if (!sealed || !loaded) return;
    const entries: Array<Visit & { readonly thread: string }> = [];
    for (const [thread, visit] of kept) {
      if (mayKeep(thread)) entries.push({ thread, ...visit });
    }
    const text = entries.length ? JSON.stringify(visits(entries)) : undefined;
    if (text === lastSaved) return writing;
    lastSaved = text;
    writing = sealed.keep(text).catch(() => {
      if (lastSaved === text) lastSaved = null;
    });
    return writing;
  };
  function record(thread: string, visit: Visit) {
    kept.delete(thread);
    kept.set(thread, visit);
    for (const oldest of kept.keys()) {
      if (kept.size <= limit) break;
      kept.delete(oldest);
      restored.delete(oldest);
    }
    if (!loading) changed();
    if (!loaded) return;
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), 500);
  }
  const restore = async () => {
    if (!sealed || loaded || loading) return;
    loading = true;
    try {
      const text = await sealed.load();
      lastSaved = text ?? undefined;
      const current = [...kept];
      try {
        for (const { thread, position, latest } of visits(JSON.parse(text ?? "[]"))) {
          if (!prefixFor(thread)) continue;
          restored.add(thread);
          record(thread, { position, latest });
        }
      } catch {
        // An obsolete or broken cache starts a fresh visit.
      }
      for (const [thread, visit] of current) record(thread, visit);
      loaded = true;
      await flush();
    } catch {
      // Leave an unread file alone and try again when the pairings refresh.
    } finally {
      loading = false;
      finish();
      pending = undefined;
      changed();
    }
  };
  return {
    restoring: () => pending,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    maySuggest: mayKeep,
    recent: () => [...kept.keys()].reverse().filter(mayKeep),
    flush,
    read: (thread: string) => kept.get(thread)?.position,
    keep: (thread: string, position: ReadingPosition | undefined) =>
      record(thread, { position, latest: kept.get(thread)?.latest }),
    latest: (thread: string) => kept.get(thread)?.latest,
    note: (thread: string, latest: LastRead) =>
      record(thread, { position: kept.get(thread)?.position, latest }),
    noteUntraced(hostId: string, answer: MobileUntracedThreadsRead) {
      const prefix = prefixes.get(hostId);
      if (!prefix || answer.status === "unavailable") return;
      untraced.set(prefix, answer);
      changed();
      void flush();
    },
    setPairings(hosts: ReadonlyArray<KeptPairing> | undefined) {
      if (hosts === undefined) return;
      prefixes = new Map(hosts.map((host) => [host.hostId, `${pairing(host)}:`]));
      for (const prefix of untraced.keys()) if (!prefixFor(prefix)) untraced.delete(prefix);
      for (const key of kept.keys()) {
        if (prefixFor(key)) continue;
        kept.delete(key);
        restored.delete(key);
      }
      changed();
      if (!loaded) void restore();
      else void flush();
    },
  };
}

export type ReadingPositions = ReturnType<typeof createReadingPositions>;
