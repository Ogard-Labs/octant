import type { MobileCodeConversation, MobileUntracedThreadsRead } from "@octant/client-runtime";
import type { ChatThreadView, CodeThread, CodeThreadView, WorkThread } from "@octant/contracts";
import { redactSecretsInValue } from "@octant/domain/secret-guard-policy";
import { KEPT_PAGE_MAX_BYTES } from "../keptPages";
import { UNTRACED_FRESH_MS } from "../keptPagesStore";
import type { KeptPairing } from "../keptThreads";
import type { WorkTurnRun } from "./workTurnRun";

export type RecentThreadView =
  | { readonly mode: "chat"; readonly view: ChatThreadView; readonly hasEarlier: boolean }
  | { readonly mode: "work"; readonly thread: WorkThread; readonly run: WorkTurnRun }
  | {
      readonly mode: "code";
      readonly thread: CodeThread;
      readonly checkoutKind: CodeThreadView["checkout"]["kind"];
      readonly conversation: MobileCodeConversation;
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
    view.mode === "code"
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
    for (const [key, entry] of this.#entries)
      if (entry.hostId === hostId && (answer.status !== "read" || answer.threads.has(entry.ref)))
        this.#entries.delete(key);
  }

  forgetThreadsNotListed(hostId: string, listed: ReadonlySet<string>): void {
    for (const [key, entry] of this.#entries)
      if (entry.hostId === hostId && !listed.has(entry.ref)) this.#entries.delete(key);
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
