import type { MobileUntracedThreadsRead } from "@octant/client-runtime";
import type { CodeProjectPullRequestRow } from "@octant/contracts";
import type { createSealedText } from "../outbox/sealedText";
import {
  keptPagesIndexText,
  parseKeptPagesIndex,
  placePage,
  readKeptPage,
  sealablePage,
  unusedSlots,
  type KeptPageEntry,
  type KeptPageKind,
  type KeptPagePage,
  type KeptPages,
  type KeptPullRequestPage,
  type KeptThreadPage,
} from "./keptPages";
import type { KeptPairing } from "./keptThreads";

type SealedPort = ReturnType<typeof createSealedText>;

export interface KeptPagesPorts {
  /** The list of what is kept, under its own key. */
  readonly index: SealedPort;
  /** One page, under a key of its own that goes with it. */
  readonly slot: (kind: KeptPageKind, slot: number) => SealedPort;
  /** The threads the computer marks Leave no trace. */
  readonly untraced: (hostId: string) => Promise<MobileUntracedThreadsRead>;
  readonly now: () => number;
}

/** How long one answer about Leave no trace stands for the pages saved meanwhile. */
export const UNTRACED_FRESH_MS = 60_000;
const READ_AGAIN_MS = 5_000;

const threadRef = (mode: string, threadId: string) => `${mode}:${threadId}`;

/**
 * The transcript and pull request pages the phone keeps to read offline: each
 * sealed in a slot of its own, the list of them in an index. Nothing is
 * written before the index has been read, so a read that failed does not
 * leave a restart with an empty index over pages that are still there.
 */
export class KeptPagesStore implements KeptPages {
  readonly #ports: KeptPagesPorts;
  #entries: ReadonlyArray<KeptPageEntry> = [];
  #pairings: ReadonlyArray<KeptPairing> | undefined;
  #loaded = false;
  #loading = false;
  readonly #untraced = new Map<string, { read: MobileUntracedThreadsRead; at: number }>();
  // Every change goes through one chain, so two never interleave.
  #chain: Promise<void> = Promise.resolve();
  #whenLoaded: () => void = () => undefined;
  readonly #loadedSignal: Promise<void>;

  constructor(ports: KeptPagesPorts) {
    this.#ports = ports;
    this.#loadedSignal = new Promise((resolve) => {
      this.#whenLoaded = resolve;
    });
  }

  /** The computers paired now, which starts the first read of the index. */
  setPairings(pairings: ReadonlyArray<KeptPairing> | undefined): void {
    this.#pairings = pairings;
    if (pairings === undefined) return;
    if (!this.#loaded) {
      if (!this.#loading) this.#read();
      return;
    }
    this.#queue(async () => {
      const kept = this.#entries.filter((entry) => this.#paired(entry));
      await this.#drop(this.#entries.filter((entry) => !kept.includes(entry)));
      await this.#writeIndex(kept);
    });
  }

  #read(): void {
    this.#loading = true;
    this.#ports.index.load().then(
      (text) => {
        this.#loading = false;
        const pairings = this.#pairings;
        if (pairings === undefined) return;
        this.#queue(async () => {
          this.#entries = parseKeptPagesIndex(text, pairings);
          this.#loaded = true;
          this.#whenLoaded();
          // Slots no entry holds are left from a crash or a cleared cache, or are
          // the pages of a computer that is gone.
          for (const kind of ["thread", "pull-request"] as const)
            for (const slot of unusedSlots(this.#entries, kind))
              await this.#ports
                .slot(kind, slot)
                .keep(undefined)
                .catch(() => undefined);
          if ((keptPagesIndexText(this.#entries) ?? null) !== text)
            await this.#writeIndex(this.#entries);
        });
      },
      () => {
        this.#loading = false;
        setTimeout(() => {
          if (!this.#loaded && !this.#loading && this.#pairings !== undefined) this.#read();
        }, READ_AGAIN_MS);
      },
    );
  }

  #paired(entry: KeptPageEntry): boolean {
    return (
      this.#pairings?.some(
        (pairing) =>
          pairing.hostId === entry.hostId &&
          pairing.hostKeyFingerprint === entry.fingerprint &&
          pairing.keyId === entry.keyId,
      ) ?? false
    );
  }

  #queue(work: () => Promise<void>): Promise<void> {
    this.#chain = this.#chain.then(work).catch(() => undefined);
    return this.#chain;
  }

  async #writeIndex(entries: ReadonlyArray<KeptPageEntry>): Promise<void> {
    this.#entries = entries;
    await this.#ports.index.keep(keptPagesIndexText(entries)).catch(() => undefined);
  }

  /** Removes the pages' slots, which takes each one's key with it. */
  async #drop(dropped: ReadonlyArray<KeptPageEntry>): Promise<void> {
    for (const entry of dropped)
      await this.#ports
        .slot(entry.kind, entry.slot)
        .keep(undefined)
        .catch(() => undefined);
  }

  async #removeWhere(match: (entry: KeptPageEntry) => boolean): Promise<void> {
    const dropped = this.#entries.filter(match);
    if (dropped.length === 0) return;
    await this.#drop(dropped);
    await this.#writeIndex(this.#entries.filter((entry) => !dropped.includes(entry)));
  }

  async #keep(
    kind: KeptPageKind,
    hostId: string,
    ref: string,
    page: KeptPagePage,
    row?: CodeProjectPullRequestRow,
  ): Promise<void> {
    const pairing = this.#pairings?.find((candidate) => candidate.hostId === hostId);
    if (pairing === undefined) return;
    const same = (entry: KeptPageEntry) =>
      entry.kind === kind && entry.hostId === hostId && entry.ref === ref;
    const sealed = sealablePage(page);
    if (sealed.status === "too-large") {
      await this.#removeWhere(same);
      return;
    }
    const placed = placePage(this.#entries, kind, hostId, ref);
    // A new page takes the evicted one's slot under a new key, so the old
    // page is not left readable under it.
    if (placed.evicted !== undefined) await this.#drop([placed.evicted]);
    try {
      await this.#ports.slot(kind, placed.slot).keep(sealed.text);
    } catch {
      await this.#removeWhere(same);
      return;
    }
    const entry: KeptPageEntry = {
      kind,
      slot: placed.slot,
      hostId,
      fingerprint: pairing.hostKeyFingerprint,
      keyId: pairing.keyId,
      ref,
      savedAt: new Date(this.#ports.now()).toISOString(),
      ...(row === undefined ? {} : { row }),
    };
    await this.#writeIndex([
      ...this.#entries.filter((other) => other !== placed.evicted && !same(other)),
      entry,
    ]);
  }

  async #untracedFor(hostId: string): Promise<MobileUntracedThreadsRead> {
    const cached = this.#untraced.get(hostId);
    if (cached !== undefined && this.#ports.now() - cached.at < UNTRACED_FRESH_MS)
      return cached.read;
    const read = await this.#ports.untraced(hostId);
    if (read.status === "read") this.#untraced.set(hostId, { read, at: this.#ports.now() });
    return read;
  }

  async noteThreadPage(
    hostId: string,
    mode: KeptThreadPage["mode"],
    threadId: string,
    page: KeptThreadPage,
  ): Promise<void> {
    const ref = threadRef(mode, threadId);
    await this.#loadedSignal;
    // Asked outside the chain: a slow computer holds up this page and no other.
    const read = await this.#untracedFor(hostId);
    return this.#queue(async () => {
      // Only a computer that said the thread is traced lets it be kept.
      if (read.status !== "read" || read.threads.has(ref)) {
        await this.#removeWhere(
          (entry) => entry.kind === "thread" && entry.hostId === hostId && entry.ref === ref,
        );
        return;
      }
      await this.#keep("thread", hostId, ref, page);
    });
  }

  async notePullRequestPage(hostId: string, ref: string, page: KeptPullRequestPage): Promise<void> {
    // Waited for outside the chain, which the first read of the index runs in.
    await this.#loadedSignal;
    return this.#queue(async () => {
      await this.#keep("pull-request", hostId, ref, page, page.row);
    });
  }

  /** The computer's answer about Leave no trace: pages it names go, and so do all if it will not say. */
  async noteUntraced(hostId: string, read: MobileUntracedThreadsRead): Promise<void> {
    // It stands from now, not from its turn in the chain: a page saved while
    // the index is still being read shares this answer and asks for no other.
    if (read.status === "read") this.#untraced.set(hostId, { read, at: this.#ports.now() });
    await this.#loadedSignal;
    return this.#queue(async () => {
      if (read.status === "unavailable") return;
      await this.#removeWhere(
        (entry) =>
          entry.kind === "thread" &&
          entry.hostId === hostId &&
          (read.status === "refused" || read.threads.has(entry.ref)),
      );
    });
  }

  async forgetPullRequestPage(hostId: string, ref: string): Promise<void> {
    await this.#loadedSignal;
    return this.#queue(async () => {
      await this.#removeWhere(
        (entry) => entry.kind === "pull-request" && entry.hostId === hostId && entry.ref === ref,
      );
    });
  }

  /** A thread list the computer answered without these threads: they are gone from it. */
  async forgetThreadsNotListed(hostId: string, listed: ReadonlySet<string>): Promise<void> {
    await this.#loadedSignal;
    return this.#queue(async () => {
      await this.#removeWhere(
        (entry) => entry.kind === "thread" && entry.hostId === hostId && !listed.has(entry.ref),
      );
    });
  }

  async #page(
    kind: KeptPageKind,
    hostId: string,
    ref: string,
  ): Promise<{ readonly text: string; readonly savedAt: string } | undefined> {
    await this.#loadedSignal;
    const entry = this.#entries.find(
      (other) => other.kind === kind && other.hostId === hostId && other.ref === ref,
    );
    if (entry === undefined) return undefined;
    const text = await this.#ports
      .slot(entry.kind, entry.slot)
      .load()
      .catch(() => undefined);
    if (text === undefined) return undefined;
    // A slot that no longer loads (the system cleared the cache) is not kept.
    if (text === null) {
      void this.#queue(() => this.#removeWhere((other) => other === entry));
      return undefined;
    }
    return { text, savedAt: entry.savedAt };
  }

  async threadPage(hostId: string, mode: KeptThreadPage["mode"], threadId: string) {
    const kept = await this.#page("thread", hostId, threadRef(mode, threadId));
    const page = kept === undefined ? undefined : readKeptPage(kept.text, "thread");
    return kept === undefined || page === undefined || page.mode !== mode
      ? undefined
      : { page, savedAt: kept.savedAt };
  }

  async pullRequestPage(hostId: string, ref: string) {
    const kept = await this.#page("pull-request", hostId, ref);
    const page = kept === undefined ? undefined : readKeptPage(kept.text, "pull-request");
    return kept === undefined || page === undefined ? undefined : { page, savedAt: kept.savedAt };
  }

  whenLoaded(): Promise<void> {
    return this.#loadedSignal;
  }

  pullRequestRows(hostId: string): ReadonlyArray<CodeProjectPullRequestRow> {
    return this.#entries
      .filter((entry) => entry.kind === "pull-request" && entry.hostId === hostId)
      .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt))
      .flatMap((entry) => (entry.row === undefined ? [] : [entry.row]));
  }
}
