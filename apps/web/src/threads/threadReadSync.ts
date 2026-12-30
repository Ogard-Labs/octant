import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  createThreadReadOutbox,
  type ThreadReadOutbox,
  type ThreadReadSendOutcome,
  type ThreadReadSendRequest,
} from "@octant/client-runtime/thread-read-outbox";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";

type Mode = ThreadRoute;

/** What one mode's read-cursor store hands its moves to. */
export interface ReadCursorSync {
  readonly moved: (threadId: string, sequence: number) => void;
  readonly markedUnread: (threadId: string) => void;
  readonly flush: () => void;
}

/**
 * Carries this window's reads to the host that keeps them for its person, so
 * Finished clears in their other windows and on their paired phone.
 * The local cursor stores stay as the cache and as the whole answer for a host
 * that does not share read state.
 */
export interface ThreadReadSync {
  forMode(mode: Mode): ReadCursorSync;
  /** Whether the host's list rows carried read state on the latest read. */
  observe(shared: boolean): void;
  pendingMarkedUnread(mode: Mode, threadId: string): boolean;
  readSinceHostMark(mode: Mode, threadId: string): boolean;
  /** Tells when either answer above changed because its time ran out. */
  subscribe(listener: () => void): () => void;
  flush(): Promise<void>;
}

export function createThreadReadSync(options: {
  readonly send: (request: ThreadReadSendRequest) => Promise<ThreadReadSendOutcome>;
}): ThreadReadSync {
  const outbox: ThreadReadOutbox = createThreadReadOutbox({ send: options.send });
  return {
    forMode: (mode) => ({
      moved: (threadId, sequence) => outbox.moved(mode, threadId, sequence),
      markedUnread: (threadId) => outbox.markedUnread(mode, threadId),
      flush: () => void outbox.flush(),
    }),
    observe: (shared) => outbox.setShared(shared),
    pendingMarkedUnread: (mode, threadId) => outbox.pendingMarkedUnread(mode, threadId),
    readSinceHostMark: (mode, threadId) => outbox.readSinceHostMark(mode, threadId),
    subscribe: (listener) => outbox.subscribe(listener),
    flush: () => outbox.flush(),
  };
}

/** The read state a host sent on list rows, by thread id; empty for rows that carry none. */
export function hostReadStates(
  rows: ReadonlyArray<{
    readonly threadId: string;
    readonly readThrough?: number | undefined;
    readonly markedUnread?: true | undefined;
  }>,
): ReadonlyMap<string, ThreadReadState> {
  const states = new Map<string, ThreadReadState>();
  for (const row of rows) {
    if (row.readThrough === undefined) continue;
    states.set(row.threadId, {
      readThrough: row.readThrough,
      markedUnread: row.markedUnread === true,
    });
  }
  return states;
}

/**
 * How a thread reads here once the host's state is known: its position joins
 * this device's cursor (read when either has read it), and the host's Mark
 * unread replaces this device's own mark. With no host state, this device's
 * own cursor and mark decide, as before.
 */
export function readStateOf(input: {
  readonly threadId: string;
  readonly localReadThrough: number;
  readonly localMarkedUnread: boolean;
  readonly host: ReadonlyMap<string, ThreadReadState>;
  readonly pendingMarkedUnread: boolean;
  readonly readSinceHostMark: boolean;
}): { readonly readSequence: number; readonly markedUnread: boolean } {
  const host = input.host.get(input.threadId);
  if (host === undefined) {
    return { readSequence: input.localReadThrough, markedUnread: input.localMarkedUnread };
  }
  return {
    readSequence: Math.max(input.localReadThrough, host.readThrough),
    markedUnread: (host.markedUnread && !input.readSinceHostMark) || input.pendingMarkedUnread,
  };
}
