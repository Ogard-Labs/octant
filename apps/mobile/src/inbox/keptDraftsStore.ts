import type { createSealedText } from "../outbox/sealedText";
import { keptDraftsText, restoreKeptDrafts } from "./keptDrafts";
import type { KeptPairing } from "./keptThreads";
import type { ThreadDrafts } from "./threadDrafts";

const READ_AGAIN_MS = 5_000;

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
  /** How long after the last change the drafts are written. */
  readonly writeDelayMs?: number;
}): {
  /** The computers paired now, which also starts the first read. */
  readonly setPairings: (pairings: ReadonlyArray<KeptPairing> | undefined) => void;
  readonly flush: () => Promise<void>;
} {
  const { sealed, drafts } = ports;
  const now = ports.now ?? Date.now;
  const delay = ports.writeDelayMs ?? 1_000;
  let pairings: ReadonlyArray<KeptPairing> | undefined;
  let loaded = false;
  let loading = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastWritten: string | undefined | null = null;
  const write = async () => {
    clearTimeout(timer);
    timer = undefined;
    if (!loaded || pairings === undefined) return;
    const text = keptDraftsText(drafts.entries(), pairings, now());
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
  return { setPairings, flush: write };
}
