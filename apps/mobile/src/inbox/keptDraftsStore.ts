import type { MobileUntracedThreadsRead } from "@octant/client-runtime";
import type { createSealedText } from "../outbox/sealedText";
import { keptDraftsText, restoreKeptDrafts } from "./keptDrafts";
import type { KeptPairing } from "./keptThreads";
import type { ThreadDrafts } from "./threadDrafts";

const READ_AGAIN_MS = 5_000;
/** Draft keys begin with the computer's key and id, which binds them to it. */
const prefixOf = (pairing: KeptPairing) => `${pairing.hostKeyFingerprint}:${pairing.hostId}:`;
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
  readonly ready: () => boolean;
} {
  const { sealed, drafts } = ports;
  const now = ports.now ?? Date.now;
  const delay = ports.writeDelayMs ?? 1_000;
  let pairings: ReadonlyArray<KeptPairing> | undefined;
  // The last pairings known, kept while they cannot be told.
  let lastKnown: ReadonlyArray<KeptPairing> = [];
  let loaded = false;
  let loading = false;
  let markRestored: () => void = () => undefined;
  const restored = new Promise<void>((resolve) => (markRestored = resolve));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastWritten: string | undefined | null = null;
  const untracedAnswers = new Map<string, { sets: ReadonlySet<string>; at: number }>();
  // The threads whose drafts the file held when it was read: written under an
  // earlier answer, they stay kept while this run has none for their computer.
  const keptBefore = new Set<string>();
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
    const untraced = await untracedNow(pairings.map((pairing) => pairing.hostId));
    // Read after the wait, so a write that waited longer never keeps older
    // words than one that started after it.
    const current = pairings;
    if (current === undefined) return;
    // A computer whose Leave no trace list this run has not read may name any
    // new thread: its new drafts stay in memory until it answers. Before a
    // restart the last answer was in memory only.
    const unknown =
      ports.untraced === undefined
        ? []
        : current.filter((pairing) => !untraced.has(pairing.hostId));
    const entries = drafts
      .entries()
      .filter(
        (entry) =>
          keptBefore.has(entry.thread) ||
          !unknown.some((pairing) => entry.thread.startsWith(prefixOf(pairing))),
      );
    const text = keptDraftsText(entries, current, now(), untraced);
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
        const kept = restoreKeptDrafts(text, current, now());
        for (const entry of kept) keptBefore.add(entry.thread);
        drafts.restore(kept);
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
    if (current === undefined) {
      pairings = current;
      return;
    }
    // A computer paired again (a new key on either side) or no longer listed
    // takes what was written under the pairing before. Draft keys name only
    // the computer, so without this its drafts were kept under the new one.
    const gone = lastKnown.filter(
      (before) =>
        !current.some(
          (after) =>
            after.hostId === before.hostId &&
            after.hostKeyFingerprint === before.hostKeyFingerprint &&
            after.keyId === before.keyId,
        ),
    );
    pairings = current;
    lastKnown = current;
    if (gone.length > 0) {
      drafts.keepOnly((thread) => !gone.some((before) => thread.startsWith(prefixOf(before))));
      for (const before of gone)
        for (const thread of [...keptBefore])
          if (thread.startsWith(prefixOf(before))) keptBefore.delete(thread);
    }
    if (!loaded && !loading) read();
    else schedule();
  };
  return { setPairings, flush: write, restored, ready: () => loaded && pairings !== undefined };
}
