import type { ConnectLeaving, ConnectRefusalKind } from "@octant/contracts/octant-connect";
import type { ConnectLeaveRequest } from "@octant/contracts/octant-connect-circle";
import { libraryListsThatCount } from "@octant/domain/connect-library-rights";
import { connectMemberLeft, connectStoredMembers } from "@octant/domain/octant-connect-circle";
import {
  CONNECT_SHARE_END_PATH,
  connectMayLeave,
  connectShareEndPayload,
  connectShareMarkPayload,
} from "@octant/domain/octant-connect-policy";
import type { Circles } from "./circles.ts";
import type { ShareServiceConfig } from "./config.ts";
import { type AccountAt, monthsFrom } from "./departures.ts";
import { hmacBase64Url, keyFingerprint } from "./keys.ts";
import type { Library } from "./library.ts";
import { type Clock, WindowCounter } from "./limits.ts";
import { accountGoesMail, accountGoneMail } from "./mail.ts";
import type { ConnectRelay } from "./relay.ts";
import type { SignIn } from "./signIn.ts";
import type { ConnectStore, NamedCircle, StoredEntry } from "./store.ts";
import type { Tally } from "./tally.ts";

/** Asking for the account to go, or not after all, is open to a sign-in that nobody accepted. */
const ASKED = { windowMs: 60_000, limit: 10, capacity: 10_000 } as const;
/** How long the share service is left alone after it did not end the links of an account. */
const REST_MS = 10 * 60 * 1000;
/** Shorter than the share service takes, so a clock that is a little off does no harm. */
const ASKS_FOR_MS = 2 * 60 * 1000;
const ANSWER_MS = 20_000;
/** So long after a start nothing goes by itself. Whoever could not reach it before can still stop that. */
export const SETTLES_MS = 60 * 60 * 1000;

/** Undoes what was written down together with it. */
class NotTaken extends Error {
  readonly kind: ConnectRefusalKind;
  constructor(kind: ConnectRefusalKind) {
    super(kind);
    this.kind = kind;
  }
}

export interface LeavingDependencies {
  readonly store: ConnectStore;
  readonly library: Library;
  readonly circles: Circles;
  readonly signIn: Pick<SignIn, "mail" | "proofOf" | "proves">;
  readonly relay: Pick<ConnectRelay, "sweep">;
  readonly tally: Tally;
  readonly clock: Clock;
  readonly address: () => string;
  readonly share: ShareServiceConfig | undefined;
  readonly fetch: (input: string, init?: RequestInit) => Promise<Response>;
}

/**
 * How an account goes: who may delete it, what waits for its day, and the end
 * of its links at the share service, which hears of it from here.
 * docs/design/connect-terms-and-data.md owns the rules.
 */
export class Leaving {
  readonly #on: LeavingDependencies;
  readonly #asked: WindowCounter;
  readonly #startedAt: number;
  #restUntil = 0;
  #isEnding = false;

  constructor(dependencies: LeavingDependencies) {
    this.#on = dependencies;
    this.#startedAt = dependencies.clock();
    this.#asked = new WindowCounter({ clock: dependencies.clock, ...ASKED });
  }

  /** The milliseconds that a sign-in has to wait before it asks again. */
  take({ entryId }: StoredEntry): number {
    return this.#asked.take(entryId);
  }

  /** What finding out who may will take, as if so many bytes had been sent. */
  effort({ accountId }: StoredEntry): number {
    return this.#on.library.effort(accountId);
  }

  // Who may.

  /** Those lists of the account by which anybody has a right to anything. */
  #listsThatCount(accountId: string): ReadonlyArray<NamedCircle> {
    const { store } = this.#on;
    return libraryListsThatCount(store.circlesOf(accountId), store.circlesBegun(accountId));
  }

  may({ accountId, entryId, memberKey, role }: StoredEntry): ConnectLeaving {
    const { circles, library, signIn, store } = this.#on;
    const entry = store.entry(entryId);
    if (entry === undefined) return "no";
    const lists = new Map(this.#listsThatCount(accountId).map((list) => [list.id, list]));
    const linked = store.departures.linkLists(accountId).filter((id) => lists.has(id));
    const left = new Set([...linked, ...library.listsWithRows(accountId)]);
    const wasOn = (ids: Iterable<string>, key: string) =>
      [...ids].every((id) => wasOnList(lists.get(id), key));
    const mayDeleteEach = (key: string) =>
      wasOn(linked, key) && library.mayDeleteEach(accountId, key);
    const proof = signIn.proofOf(entryId);
    return connectMayLeave({
      role,
      standing: circles.standing(entry),
      isAnythingLeft: left.size > 0,
      wasOnEveryList: memberKey !== undefined && wasOn(left, memberKey),
      mayDeleteEach: memberKey !== undefined && mayDeleteEach(memberKey),
      proven: proof === "server" || (proof !== undefined && mayDeleteEach(proof.passkeyAddedBy)),
    });
  }

  /**
   * Whoever was in anywhere and was not taken off since, also while its sign-in
   * waits, or is the person, or could delete it at once.
   */
  mayKeep(asking: StoredEntry): boolean {
    const { accountId, entryId, memberKey } = asking;
    if (this.#on.signIn.proves(entryId) || this.may(asking) === "now") return true;
    if (memberKey === undefined) return false;
    const last = this.#listsThatCount(accountId).findLast(
      ({ entries }) =>
        wasOnList({ entries }, memberKey) ||
        entries.some((entry) => entry.kind === "remove" && entry.member === memberKey),
    );
    return wasOnList(last, memberKey);
  }

  // What they ask.

  /** Deletes it at once or orders it to go, and never sooner than was asked for. */
  async leave(
    asking: StoredEntry,
    { close, when }: ConnectLeaveRequest,
  ): Promise<ConnectRefusalKind | undefined> {
    const { circles, clock, signIn, store } = this.#on;
    const may = this.may(asking);
    if (may === "no" || (when === "now" && may === "later")) return "not-allowed";
    const { accountId, email, memberKey } = asking;
    if (when === "now") {
      const refused =
        close === undefined
          ? this.#forget(asking, "asked")
          : await circles.write(asking, close, (writes) => this.#forget(asking, "asked", writes));
      if (refused === undefined) this.#endLinksSoon();
      return refused;
    }
    if (!store.departures.setOrder(accountId, memberKey)) return undefined;
    const goesAt = store.departures.order(accountId)?.dueAt ?? 0;
    const about = { to: email, address: this.#on.address(), at: clock(), goesAt };
    void signIn.mail("a notice", accountGoesMail(about));
    return undefined;
  }

  keep(asking: StoredEntry): ConnectRefusalKind | undefined {
    const { departures } = this.#on.store;
    if (departures.order(asking.accountId) === undefined) return "not-found";
    if (!this.mayKeep(asking)) return "not-allowed";
    departures.takeBackOrder(asking.accountId);
    return undefined;
  }

  /** `closes` writes the end of its list. A stop in between leaves both as they were. */
  #forget(
    { accountId, email }: AccountAt,
    why: "asked" | "unused",
    closes?: () => ConnectRefusalKind | undefined,
  ): ConnectRefusalKind | undefined {
    const { address, clock, relay, signIn, store } = this.#on;
    const isListed = store.isListed(email);
    try {
      store.forget(email, () => {
        if (closes === undefined) return;
        const refused = closes();
        if (refused !== undefined) throw new NotTaken(refused);
        const list = store.circlesOf(accountId).find((each) => each.replacedAt === undefined);
        // Gone when somebody else deleted it while that was checked.
        if (list === undefined) throw new NotTaken("not-signed-in");
        store.departures.noteEndedList(list.id, list.entries);
      });
    } catch (error) {
      if (error instanceof NotTaken) return error.kind;
      throw error;
    }
    relay.sweep();
    // Whoever was taken off the list was told nothing before either.
    if (isListed) {
      const mail = accountGoneMail({ to: email, address: address(), at: clock(), why });
      void signIn.mail("a notice", mail);
    }
    return undefined;
  }

  // What is done without anybody asking.

  /** Carries out what is due, and has the links ended of each account that went, by a command too. */
  async sweep(): Promise<void> {
    const { clock, store } = this.#on;
    const { departures } = store;
    departures.dropEndedLists();
    if (clock() - this.#startedAt >= SETTLES_MS) this.#forgetDue();
    await this.#endLinks();
  }

  #forgetDue(): void {
    const { clock, store } = this.#on;
    const { departures } = store;
    for (const account of departures.dueOrders()) this.#forget(account, "asked");
    const months = departures.unusedMonths();
    if (months === undefined) return;
    const since = monthsFrom(clock(), -months);
    if (departures.unusedSetAt() > since) return;
    for (const account of departures.unusedToGo(since)) this.#forget(account, "unused");
  }

  /** What fails here is done by the next sweep. */
  #endLinksSoon(): void {
    this.#endLinks().catch(() => {
      this.#on.tally.problem("The links of a deleted account could not be ended yet.");
    });
  }

  /** One account after another. What did not work now is done again later, until it did. */
  async #endLinks(): Promise<void> {
    const { clock, store, tally } = this.#on;
    if (this.#isEnding || clock() < this.#restUntil) return;
    this.#isEnding = true;
    try {
      for (const accountId of store.departures.linksToEnd()) {
        const askedAt = clock();
        if (!(await this.#endLinksOf(accountId))) {
          this.#restUntil = clock() + REST_MS;
          tally.problem("The share service did not end the links of a deleted account yet.");
          return;
        }
        store.departures.linksEnded(accountId, askedAt);
      }
    } finally {
      this.#isEnding = false;
    }
  }

  /** By their mark, since the share service knows nothing else of whose they are. */
  async #endLinksOf(accountId: string): Promise<boolean> {
    const { clock, share } = this.#on;
    // Without a share service there never was a pass for one.
    if (share === undefined) return true;
    const mark = hmacBase64Url(share.passKey, connectShareMarkPayload(accountId));
    const expiresAt = clock() + ASKS_FOR_MS;
    const said = { shareOrigin: share.origin, mark, expiresAt };
    const signature = hmacBase64Url(share.passKey, connectShareEndPayload(said));
    try {
      const answer = await this.#on.fetch(`${share.reachedAt}${CONNECT_SHARE_END_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mark, expiresAt, signature }),
        redirect: "error",
        signal: AbortSignal.timeout(ANSWER_MS),
      });
      await answer.body?.cancel();
      return answer.ok;
    } catch {
      return false;
    }
  }
}

/** On it at its end, or taken off by nobody but itself. */
function wasOnList(list: Pick<NamedCircle, "entries"> | undefined, key: string): boolean {
  if (list === undefined) return false;
  return (
    connectStoredMembers(list.entries, keyFingerprint).has(key) || connectMemberLeft(list, key)
  );
}
