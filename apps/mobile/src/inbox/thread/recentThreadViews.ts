import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  MobileCheckoutConversation,
  MobileHostRead,
  MobileUntracedThreadsRead,
} from "@octant/client-runtime";
import type {
  FolderlessThreadView,
  ThreadWithCheckout,
  CheckoutThreadView,
  ThreadWithFolderGrant,
} from "@octant/contracts";
import { redactSecretsInValue } from "@octant/domain/secret-guard-policy";
import { KEPT_PAGE_MAX_BYTES } from "../keptPages";
import { UNTRACED_FRESH_MS } from "../keptPagesStore";
import type { KeptPairing } from "../keptThreads";
import type { FolderTurnRun } from "./folderTurnRun";

export type RecentThreadView =
  | {
      readonly mode: typeof THREAD_ROUTE.text;
      readonly view: FolderlessThreadView;
      readonly hasEarlier: boolean;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly thread: ThreadWithFolderGrant;
      readonly run: FolderTurnRun;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly thread: ThreadWithCheckout;
      readonly checkoutKind: CheckoutThreadView["checkout"]["kind"];
      readonly conversation: MobileCheckoutConversation;
      readonly anchor: string | undefined;
    };

const MAX_RECENT_THREADS = 10;

interface Entry {
  readonly hostId: string;
  readonly ref: string;
  readonly view: RecentThreadView;
}

/** Code's text is also the next read's knownText. Never reuse a redacted replacement. */
function fits(entry: Entry): boolean {
  const { view } = entry;
  const candidate =
    view.mode === THREAD_ROUTE.checkout
      ? {
          ...entry,
          view: {
            ...view,
            conversation: { ...view.conversation, text: [...view.conversation.text] },
          },
        }
      : entry;
  const json = JSON.stringify(candidate);
  return (
    json.length <= KEPT_PAGE_MAX_BYTES &&
    new TextEncoder().encode(json).length <= KEPT_PAGE_MAX_BYTES &&
    redactSecretsInValue(candidate) === candidate
  );
}

/** Owned by one unlocked provider. Only leaving a thread changes the order. */
export class RecentThreadViews {
  readonly #now: () => number;
  readonly #entries = new Map<string, Entry>();
  readonly #visits = new Set<{
    readonly hostId: string;
    readonly ref: string;
    readonly mode: RecentThreadView["mode"];
    readonly invalidate: () => void;
  }>();
  readonly #privacy = new Map<
    string,
    { readonly at: number; readonly threads: ReadonlySet<string> }
  >();
  #pairings: ReadonlyArray<KeptPairing> = [];

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  #paired(pairing: KeptPairing): boolean {
    return this.#pairings.some(
      (host) =>
        host.hostId === pairing.hostId &&
        host.keyId === pairing.keyId &&
        host.hostKeyFingerprint === pairing.hostKeyFingerprint,
    );
  }

  setPairings(pairings: ReadonlyArray<KeptPairing> | undefined): void {
    const before = this.#pairings;
    this.#pairings = pairings ?? [];
    for (const host of before) {
      if (!this.#paired(host)) this.noteUntraced(host.hostId, { status: "unavailable" });
    }
  }

  noteUntraced(hostId: string, answer: MobileUntracedThreadsRead): void {
    if (answer.status === "read" && this.#pairings.some((host) => host.hostId === hostId))
      this.#privacy.set(hostId, { at: this.#now(), threads: answer.threads });
    else this.#privacy.delete(hostId);
    this.#drop(hostId, (ref) => answer.status !== "read" || answer.threads.has(ref));
  }

  /** An open screen must not put a removed entry back when it leaves. */
  watch(
    hostId: string,
    mode: RecentThreadView["mode"],
    threadId: string,
    invalidate: () => void,
  ): () => void {
    const visit = { hostId, mode, ref: `${mode}:${threadId}`, invalidate };
    this.#visits.add(visit);
    return () => {
      this.#visits.delete(visit);
    };
  }

  #drop(hostId: string, matches: (ref: string, mode: RecentThreadView["mode"]) => boolean): void {
    for (const [key, entry] of this.#entries)
      if (entry.hostId === hostId && matches(entry.ref, entry.view.mode)) this.#entries.delete(key);
    for (const visit of this.#visits)
      if (visit.hostId === hostId && matches(visit.ref, visit.mode)) visit.invalidate();
  }

  forgetThread(hostId: string, mode: RecentThreadView["mode"], threadId: string): void {
    this.#drop(hostId, (ref) => ref === `${mode}:${threadId}`);
  }

  /** Neither a failed read nor a bounded page says which threads were removed. */
  noteList(answer: MobileHostRead): void {
    if (answer.failure !== undefined || answer.olderSettled !== undefined) return;
    const listed = new Set(answer.rows.map((row) => `${row.mode}:${row.threadId}`));
    this.forgetThreadsNotListed(answer.hostId, listed, answer.modes);
  }

  forgetThreadsNotListed(
    hostId: string,
    listed: ReadonlySet<string>,
    modes: MobileHostRead["modes"] = "all",
  ): void {
    this.#drop(hostId, (ref, mode) => (modes === "all" || modes.has(mode)) && !listed.has(ref));
  }

  #eligible(entry: Entry): boolean {
    const answer = this.#privacy.get(entry.hostId);
    return (
      answer !== undefined &&
      this.#now() - answer.at < UNTRACED_FRESH_MS &&
      !answer.threads.has(entry.ref) &&
      fits(entry)
    );
  }

  keep(pairing: KeptPairing, threadId: string, view: RecentThreadView): void {
    if (!this.#paired(pairing)) return;
    const { hostId } = pairing;
    const ref = `${view.mode}:${threadId}`;
    const key = `${hostId}:${ref}`;
    const entry = { hostId, ref, view };
    this.#entries.delete(key);
    if (!this.#eligible(entry)) return;
    this.#entries.set(key, entry);
    if (this.#entries.size > MAX_RECENT_THREADS) {
      const oldest = this.#entries.keys().next();
      if (!oldest.done) this.#entries.delete(oldest.value);
    }
  }

  read(
    pairing: KeptPairing,
    thread: { readonly mode: RecentThreadView["mode"]; readonly threadId: string },
  ): RecentThreadView | undefined {
    if (!this.#paired(pairing)) return undefined;
    const key = `${pairing.hostId}:${thread.mode}:${thread.threadId}`;
    const entry = this.#entries.get(key);
    if (entry === undefined) return undefined;
    if (this.#eligible(entry)) return entry.view;
    this.#entries.delete(key);
    return undefined;
  }
}
