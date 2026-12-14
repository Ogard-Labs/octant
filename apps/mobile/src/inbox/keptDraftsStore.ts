import type { MobileUntracedThreadsRead } from "@octant/client-runtime";
import type { createSealedText } from "../outbox/sealedText";
import { keptDraftsText, restoreKeptDrafts } from "./keptDrafts";
import type { KeptPairing } from "./keptThreads";
import type { ThreadDrafts } from "./threadDrafts";

const READ_AGAIN_MS = 5_000;
/** How long one answer about Leave no trace stands for the writes that follow. */
const UNTRACED_FRESH_MS = 60_000;
/** A computer that does not answer in time does not hold up writing the others. */
const UNTRACED_WAIT_MS = 5_000;

/**
 * Writes the unsent drafts to the phone shortly after each change, and brings
 * them back after a restart. Nothing is written before the kept file has been
 * read, so a read that failed does not leave a restart with an empty list over
 * drafts that are still there.
 */
export function createKeptDraftsStore(ports: {
  readonly sealed: ReturnType<typeof createSealedText>;
  readonly drafts: ThreadDrafts;
  readonly now?: () => number;
  /** The threads a computer marks Leave no trace, whose drafts are never written. */
  readonly untraced?: (hostId: string) => Promise<MobileUntracedThreadsRead>;
  /** How long after the last change the drafts are written. */
  readonly writeDelayMs?: number;
}): {
  /** The computers paired now, which also starts the first read. */
  readonly setPairings: (pairings: ReadonlyArray<KeptPairing> | undefined) => void;
  readonly flush: () => Promise<void>;
  /** Settles once the kept drafts are back in memory. */
  readonly restored: Promise<void>;
} {
  const { sealed, drafts } = ports;
  const now = ports.now ?? Date.now;
  const delay = ports.writeDelayMs ?? 1_000;
  let pairings: ReadonlyArray<KeptPairing> | undefined;
  let loaded = false;
  let loading = false;
  let markRestored: () => void = () => undefined;
  const restored = new Promise<void>((resolve) => (markRestored = resolve));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastWritten: string | undefined | null = null;
  const untracedAnswers = new Map<string, { sets: ReadonlySet<string>; at: number }>();
  /** The last answer per computer; asked again when it is old, and an unreachable computer keeps its last answer. */
  const untracedNow = async (
    hostIds: ReadonlyArray<string>,
  ): Promise<ReadonlyMap<string, ReadonlySet<string>>> => {
    const ask = ports.untraced;
    if (ask !== undefined) {
      await Promise.all(
        hostIds.map(async (hostId) => {
          const known = untracedAnswers.get(hostId);
          if (known !== undefined && now() - known.at < UNTRACED_FRESH_MS) return;
          let waiting: ReturnType<typeof setTimeout> | undefined;
          const read = await Promise.race([
            ask(hostId).catch((): MobileUntracedThreadsRead => ({ status: "unavailable" })),
            new Promise<MobileUntracedThreadsRead>((resolve) => {
              waiting = setTimeout(() => resolve({ status: "unavailable" }), UNTRACED_WAIT_MS);
            }),
          ]);
          clearTimeout(waiting);
          if (read.status === "read")
            untracedAnswers.set(hostId, { sets: read.threads, at: now() });
        }),
      );
    }
    return new Map([...untracedAnswers].map(([hostId, answer]) => [hostId, answer.sets]));
  };
  const write = async () => {
    clearTimeout(timer);
    timer = undefined;
    if (!loaded || pairings === undefined) return;
    const text = keptDraftsText(
      drafts.entries(),
      pairings,
      now(),
      await untracedNow(pairings.map((pairing) => pairing.hostId)),
    );
    if (text === lastWritten) return;
    lastWritten = text;
    // Tried again with the next change.
    await sealed.keep(text).catch(() => {
      if (lastWritten === text) lastWritten = null;
    });
  };
  const schedule = () => {
    if (!loaded) return;
    clearTimeout(timer);
    timer = setTimeout(() => void write(), delay);
  };
  drafts.onChange(schedule);
  const read = () => {
    loading = true;
    sealed.load().then(
      (text) => {
        loading = false;
        const current = pairings;
        // Read again once the pairings are known.
        if (current === undefined) return;
        drafts.restore(restoreKeptDrafts(text, current, now()));
        loaded = true;
        markRestored();
        // What was dropped on the way in (old, or of a computer gone) leaves the file too.
        schedule();
      },
      () => {
        loading = false;
        setTimeout(() => {
          if (!loaded && !loading && pairings !== undefined) read();
        }, READ_AGAIN_MS);
      },
    );
  };
  const setPairings = (current: ReadonlyArray<KeptPairing> | undefined) => {
    pairings = current;
    if (current === undefined) return;
    if (!loaded && !loading) read();
    else schedule();
  };
  return { setPairings, flush: write, restored };
}
