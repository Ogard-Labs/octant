import { THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import type { MobileInboxRow } from "@octant/client-runtime";
import { readableActivitySequence, threadReadsUnread } from "@octant/domain/thread-read-policy";

/**
 * How far this phone has read each thread, as the journal position its computer
 * reports, kept by computer and mode: a computer answers for its modes apart,
 * and one that answered first must not say how far another had come. A
 * computer that keeps its person's read state also reports how far they have
 * read each thread; a thread counts as read when the computer or this phone has
 * read it (maintainer decision, 2026-12-13). From a computer that reports none,
 * and where this phone is a hub guest, these cursors alone decide.
 */
export type ReadCursors = Readonly<Record<string, ModeCursors>>;

interface ModeCursors {
  /** Where the computer's threads stood when the phone first saw it: all of that is read. */
  readonly baseline: number;
  /** Threads opened past the baseline, the one read longest ago first. */
  readonly read: Readonly<Record<string, number>>;
  /**
   * Threads the person marked unread, by the position they stood at: a thread
   * at the baseline has no read entry below it to step back to. Opening the
   * thread clears the mark.
   */
  readonly markedUnread?: Readonly<Record<string, number>>;
}

export const NO_READ_CURSORS: ReadCursors = {};

/**
 * Per computer and mode, about 200 KB kept. The oldest 500 were once evicted
 * in the order they were read, and a thread read a day ago then came back as
 * Finished once a few hundred newer ones had been opened.
 */
const MAX_TRACKED_THREADS = 5_000;

const modeKey = (row: MobileInboxRow): string => `${row.hostId}:${row.mode}`;

/** A first look at a computer starts with nothing to review, not its whole past. */
export function seedRead(cursors: ReadCursors, rows: ReadonlyArray<MobileInboxRow>): ReadCursors {
  const baselines = new Map<string, number>();
  for (const row of rows) {
    const key = modeKey(row);
    if (row.lastSequence !== undefined && cursors[key] === undefined)
      baselines.set(key, Math.max(baselines.get(key) ?? 0, row.lastSequence));
  }
  if (baselines.size === 0) return cursors;
  return {
    ...cursors,
    ...Object.fromEntries([...baselines].map(([key, baseline]) => [key, { baseline, read: {} }])),
  };
}

/**
 * `readSinceHostMark` says this phone read the thread after its computer's rows
 * last reported it marked unread, so that mark is already answered even though
 * the read is still on its way to the computer.
 */
export function isUnread(
  cursors: ReadCursors,
  row: MobileInboxRow,
  readSinceHostMark = false,
): boolean {
  const mode = cursors[modeKey(row)];
  if (mode === undefined || row.lastSequence === undefined) return false;
  // A mark made here keeps the thread unread on this phone, even where the
  // computer shares read state: it is this phone's own, as on the desktop.
  const marked = mode.markedUnread?.[row.threadId];
  const markedHere = marked !== undefined && row.lastSequence >= marked;
  const hostMarked = row.hostMarkedUnread === true && !readSinceHostMark;
  const effectiveSequence = readableActivitySequence({
    lastSequence: row.lastSequence,
    routineBackgroundOnly: row.routineBackgroundOnly,
    notableLastSequence: row.notableLastSequence,
  });
  return threadReadsUnread({
    lastSequence: effectiveSequence,
    local: {
      readThrough: Math.max(mode.baseline, mode.read[row.threadId] ?? 0),
      markedUnread: markedHere,
    },
    host:
      row.hostReadThrough === undefined
        ? undefined
        : {
            readThrough: row.hostReadThrough,
            markedUnread: hostMarked,
          },
    pendingMarkedUnread: markedHere,
  });
}

/** Puts an opened thread back to unread, on this phone only. */
export function markUnread(cursors: ReadCursors, row: MobileInboxRow): ReadCursors {
  const mode = cursors[modeKey(row)];
  if (mode === undefined || row.lastSequence === undefined || isUnread(cursors, row))
    return cursors;
  return {
    ...cursors,
    [modeKey(row)]: {
      ...mode,
      markedUnread: { ...mode.markedUnread, [row.threadId]: row.lastSequence },
    },
  };
}

export function markRead(cursors: ReadCursors, row: MobileInboxRow): ReadCursors {
  const mode = cursors[modeKey(row)];
  if (mode === undefined || row.lastSequence === undefined || !isUnread(cursors, row))
    return cursors;
  const { [row.threadId]: _earlier, ...others } = mode.read;
  const { [row.threadId]: _marked, ...stillMarked } = mode.markedUnread ?? {};
  const { markedUnread: _all, ...rest } = mode;
  const read = [...Object.entries(others), [row.threadId, row.lastSequence] as const];
  return {
    ...cursors,
    [modeKey(row)]: {
      ...rest,
      read: Object.fromEntries(read.slice(-MAX_TRACKED_THREADS)),
      ...(Object.keys(stillMarked).length === 0 ? {} : { markedUnread: stillMarked }),
    },
  };
}

/**
 * Drops the entries that no longer say anything: a thread that is no longer
 * listed, and one at or below the baseline, which reads as read without an
 * entry. Unlike evicting the oldest, this cannot turn a thread that is still
 * listed back into Finished. A thread unarchived later has lost its entry and
 * may read Finished once. `listed` names the threads of each `host:mode` that
 * a complete read of that computer returned; a computer and mode it does not
 * name keep every entry, since a failed read says nothing about what is gone.
 */
export function pruneReadCursors(
  cursors: ReadCursors,
  listed: ReadonlyMap<string, ReadonlySet<string>>,
): ReadCursors {
  let changed = false;
  const next: Record<string, ModeCursors> = {};
  for (const [key, mode] of Object.entries(cursors)) {
    const threads = listed.get(key);
    if (threads === undefined) {
      next[key] = mode;
      continue;
    }
    const read = Object.entries(mode.read).filter(
      ([threadId, sequence]) => threads.has(threadId) && sequence > mode.baseline,
    );
    const marked = Object.entries(mode.markedUnread ?? {}).filter(([threadId]) =>
      threads.has(threadId),
    );
    if (
      read.length === Object.keys(mode.read).length &&
      marked.length === Object.keys(mode.markedUnread ?? {}).length
    ) {
      next[key] = mode;
      continue;
    }
    changed = true;
    const { markedUnread: _dropped, ...rest } = mode;
    next[key] = {
      ...rest,
      read: Object.fromEntries(read),
      ...(marked.length === 0 ? {} : { markedUnread: Object.fromEntries(marked) }),
    };
  }
  return changed ? next : cursors;
}

/** The threads each `host:mode` of the given computers lists in `rows`, for `pruneReadCursors`. */
export function listedThreadsByHostMode(
  rows: ReadonlyArray<MobileInboxRow>,
  hostIds: Iterable<string>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const listed = new Map<string, Set<string>>();
  for (const hostId of hostIds)
    for (const mode of THREAD_ROUTES) listed.set(`${hostId}:${mode}`, new Set());
  for (const row of rows) listed.get(modeKey(row))?.add(row.threadId);
  return listed;
}

/** A computer taken off the phone leaves no trace of its threads here. */
export function forgetHosts(cursors: ReadCursors, kept: ReadonlySet<string>): ReadCursors {
  const entries = Object.entries(cursors).filter(([key]) =>
    kept.has(key.slice(0, key.lastIndexOf(":"))),
  );
  return entries.length === Object.keys(cursors).length ? cursors : Object.fromEntries(entries);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What the phone kept, or nothing at all when it cannot be read whole. */
export function parseReadCursors(kept: string | null): ReadCursors {
  if (kept === null) return NO_READ_CURSORS;
  try {
    const parsed: unknown = JSON.parse(kept);
    if (!isRecord(parsed)) return NO_READ_CURSORS;
    const cursors: Record<string, ModeCursors> = {};
    for (const [key, mode] of Object.entries(parsed)) {
      if (!isRecord(mode) || typeof mode.baseline !== "number" || !isRecord(mode.read))
        return NO_READ_CURSORS;
      const read: Record<string, number> = {};
      for (const [threadId, sequence] of Object.entries(mode.read)) {
        if (typeof sequence !== "number") return NO_READ_CURSORS;
        read[threadId] = sequence;
      }
      const markedUnread: Record<string, number> = {};
      if (mode.markedUnread !== undefined) {
        if (!isRecord(mode.markedUnread)) return NO_READ_CURSORS;
        for (const [threadId, sequence] of Object.entries(mode.markedUnread)) {
          if (typeof sequence !== "number") return NO_READ_CURSORS;
          markedUnread[threadId] = sequence;
        }
      }
      cursors[key] = {
        baseline: mode.baseline,
        read,
        ...(Object.keys(markedUnread).length === 0 ? {} : { markedUnread }),
      };
    }
    return cursors;
  } catch {
    return NO_READ_CURSORS;
  }
}
