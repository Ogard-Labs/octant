// Keeps this computer in step with the books of what people share through
// Octant Connect: reads what is new there, does what each computer does for
// the others in a share, and adds what this one has to say. What counts is
// worked out by `SharedComputer`; nothing the service says is believed here
// beyond which shares there are. Its caller sees to it that one thing runs at
// a time. docs/design/connect-shared-artifacts.md owns the rules.

import { randomBytes } from "node:crypto";
import type { ConnectSharedSays, ConnectSharedStatement } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedAddRequest,
  ConnectShareHead,
  ConnectShares,
} from "@octant/contracts/connect-shared-store";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import {
  libraryListOf,
  type LibraryAcceptance,
  type LibraryList,
} from "@octant/domain/connect-library-rows";
import {
  SHARED_OWNER,
  type SharedRefusal,
  type SharedVersion,
} from "@octant/domain/connect-shared-book";
import { sharedMarkText } from "@octant/domain/connect-shared-forms";
import type { ConnectCircle } from "@octant/domain/octant-connect-circle";
import { publicKeyFingerprint } from "../../hub/hubCrypto";
import { readNewestCircle } from "../connectCircleKeeper";
import { turnOver } from "../library/connectLibraryComputer";
import type { ConnectSharedClient, SharedOutcome } from "./connectSharedClient";
import type { SharedComputer } from "./connectSharedComputer";
import { sealSharedKey, sharedDigestOf, signSharedEntry } from "./connectSharedKeys";
import { SharedRun, SharedRunRefused } from "./connectSharedRun";
import type { KeptShare } from "./connectSharedStore";

/** What the service is asked, as `ConnectSharedClient` does it. */
export type SharedService = Pick<
  ConnectSharedClient,
  "add" | "askSeal" | "book" | "circle" | "file" | "people" | "seal" | "setCard" | "state"
>;

export interface SharedSyncOptions {
  readonly computer: SharedComputer;
  readonly client: SharedService;
  /** The signed list, while this computer is in on it and on no other. */
  readonly circle: () => Promise<ConnectCircle | undefined>;
  /** Connect has more of that list than the host had read. */
  readonly circleIsNewer: () => void;
  /** Its host identity key, by fingerprint. */
  readonly member: () => string;
  /** The acceptances of its person's computers that it knows. */
  readonly knows: () => Iterable<string>;
  /** The digests of the pieces that stay of a share that is over, for what was written here. */
  readonly shown: (share: string) => ReadonlySet<string>;
  /** Whether something here has still to take in what is in a share that is over. */
  readonly needs: (share: string) => boolean;
  readonly now: () => number;
}

/** Why this computer does not go by the book that is there. */
export type SharedTrouble =
  /** It goes by rules that this Octant does not know. */
  | "later"
  /** Something in it cannot be, and an honest service would not have it. */
  | "wrong"
  /** It is not the one that this computer read before. */
  | "other"
  /** It is over there, and nobody signed that. */
  | "over"
  /** The service does not know it. */
  | "gone";

/** Why something did not get there. */
export type SharedStop =
  | Exclude<SharedOutcome, { readonly status: "done" }>
  | { readonly status: "trouble"; readonly trouble: SharedTrouble };

/** How a share stands at the service. */
export interface SharedThere {
  /** Nothing where the service does not name it. */
  readonly head?: ConnectShareHead;
  readonly trouble?: SharedTrouble;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Another's entry comes first each time, and more often than this nobody writes at once. */
const SAID_AT_MOST = 5;
/** The service can name as many shares as it likes, and nothing is done for those that nothing speaks for. */
const MOST_UNMET = 100;
/** The owner's computers seal once more at once, and the others when none of them did. */
const OTHERS_SEAL_AFTER_MS = 5 * MINUTE_MS;
/** A share for which something was not taken is let be for so long. */
const RESTS_MS = 10 * MINUTE_MS;
const ASKS_AGAIN_MS = 24 * HOUR_MS;

const NOT_ALLOWED: SharedStop = { status: "refused", kind: "not-allowed" };
const troubled = (trouble: SharedTrouble): SharedStop => ({ status: "trouble", trouble });

/** What the rules of a book say no to here, as the service would say it. */
const BECAUSE: Readonly<Record<SharedRefusal, SharedStop>> = {
  "not-next": { status: "not-taken", why: "not-next" },
  "not-in": NOT_ALLOWED,
  "not-allowed": NOT_ALLOWED,
  "key-due": { status: "not-taken", why: "key-due" },
  closed: { status: "not-taken", why: "over" },
  full: { status: "not-taken", why: "too-many" },
  broken: { status: "not-taken", why: "broken" },
};

/** Whether the service said that about everything, and not about one share. */
export const isSharedStopOfAll = (
  stop: SharedStop,
): stop is { readonly status: "refused"; readonly kind: ConnectHostRefusalKind } =>
  stop.status === "refused" && stop.kind !== "not-allowed" && stop.kind !== "not-found";

export class SharedSync {
  readonly #options: SharedSyncOptions;
  readonly #computer: SharedComputer;
  readonly #client: SharedService;
  #state: ConnectShares | undefined;
  /** The cards of this person's computers, as the service has them. */
  #cards: ReadonlyArray<ConnectSharedStatement> = [];
  readonly #there = new Map<string, SharedThere>();
  /** Shares that are let be until then, and why. */
  readonly #rests = new Map<string, { readonly until: number; readonly stop: SharedStop }>();
  /** The present key of a share for which a seal came that holds something else. */
  readonly #gotWrong = new Map<string, number>();
  /** When this computer said last that no seal opens, and of which key. */
  readonly #askedSeal = new Map<string, { readonly key: number; readonly at: number }>();
  /** Since when a card asks for a seal. */
  readonly #asksSince = new Map<string, number>();
  /** How far the book was when the addresses were read. */
  readonly #peopleAt = new Map<string, number>();

  constructor(options: SharedSyncOptions) {
    this.#options = options;
    this.#computer = options.computer;
    this.#client = options.client;
  }

  /** What the service said last. */
  get state(): ConnectShares | undefined {
    return this.#state;
  }

  get cards(): ReadonlyArray<ConnectSharedStatement> {
    return this.#cards;
  }

  there(share: string): SharedThere {
    return this.#there.get(share) ?? {};
  }

  /** Why what this computer does for others in a share waits, where it does. */
  waits(share: string): SharedStop | undefined {
    return this.#rests.get(share)?.stop;
  }

  // Looking.

  /**
   * Reads all that is new. A computer that has no part in any share stops after
   * the first answer, unless it `begins`. Answers why the service gave nothing
   * more, where that is so.
   */
  async read({ begins = false }: { readonly begins?: boolean } = {}): Promise<
    ConnectHostRefusalKind | undefined
  > {
    const circle = await this.#options.circle();
    if (circle === undefined) return "not-allowed";
    const state = await this.#client.state();
    if (state.status === "refused") {
      return state.kind === "not-found" ? "service-older" : state.kind;
    }
    this.#state = state.value;
    const { cards, shares } = state.value;
    if (!begins && !this.hasPart) return undefined;
    const why =
      (await this.#readList(circle, cards)) ??
      (await this.#stateCard(cards)) ??
      (await this.#readListed(shares)) ??
      (await this.#readOthers(shares));
    if (why === undefined) this.#computer.meet();
    return why;
  }

  /** Whether this person has a share, or this computer still has something of one. */
  get hasPart(): boolean {
    return (this.#state?.shares.length ?? 0) > 0 || this.#computer.shares.size > 0;
  }

  /** Does what there is to do in each share, after all of it was read. */
  async tend(): Promise<ConnectHostRefusalKind | undefined> {
    if (!this.hasPart) return undefined;
    for (const { share } of this.#state?.shares ?? []) {
      const stop = await this.#tend(share);
      if (stop !== undefined) return stop;
      await turnOver();
    }
    this.#computer.noteSeen();
    return undefined;
  }

  /** Lets go of what is over, after all else had its turn with it. */
  sweep(): void {
    if (!this.hasPart) return;
    const listed = new Set<string>(this.#state?.shares.map(({ share }) => share));
    this.#computer.sweep(listed, this.#options);
  }

  /** Notes that this person asked Connect to leave a share (pending the owner's signed `end`). */
  markLeaving(share: string): void {
    const current = this.#there.get(share);
    if (current?.head !== undefined) {
      this.#there.set(share, { ...current, head: { ...current.head, leaving: true } });
    }
    if (this.#state !== undefined) {
      this.#state = {
        ...this.#state,
        shares: this.#state.shares.map((head) =>
          head.share === share ? { ...head, leaving: true } : head,
        ),
      };
    }
  }

  /** Goes by the newest list, and by what its person's computers state there. */
  async #readList(
    held: ConnectCircle,
    statements: ReadonlyArray<ConnectSharedStatement>,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const reply = await this.#client.circle();
    if (reply.status === "refused") return reply.kind;
    const { newest } = await readNewestCircle(held, reply.value);
    if (newest !== held) this.#options.circleIsNewer();
    const list = libraryListOf(newest, publicKeyFingerprint);
    const own = ownOn(list, this.#options.member());
    if (own === undefined) return "not-allowed";
    this.#computer.goBy({ own, list }, { knows: this.#options.knows(), statements });
    return undefined;
  }

  /** States the card that it goes by, where the service does not have it. */
  async #stateCard(
    stated: ReadonlyArray<ConnectSharedStatement>,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const own = this.#computer.card(stated);
    this.#cards = stated;
    if (stated.some(({ signature }) => signature === own.signature)) return undefined;
    const reply = await this.#client.setCard(own);
    // The next look reads which one stands there, and goes on from that.
    if (reply.status === "not-taken") return "unavailable";
    return reply.status === "refused" ? reply.kind : undefined;
  }

  // Reading books.

  async #readListed(
    heads: ReadonlyArray<ConnectShareHead>,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const listed = new Set<string>(heads.map(({ share }) => share));
    for (const share of this.#there.keys()) {
      if (!listed.has(share) && this.#computer.share(share) === undefined) {
        this.#there.delete(share);
      }
    }
    for (const head of heads) {
      const { share } = head;
      const stop = this.#isAsRead(head) ? undefined : await this.#readBook(share);
      if (stop !== undefined && isSharedStopOfAll(stop)) return stop.kind;
      this.#there.set(share, { head, ...troubleIn(stop) });
    }
    return undefined;
  }

  /** Whether there is nothing to read, or nothing that this computer may read. */
  #isAsRead({ last, place, share }: ConnectShareHead): boolean {
    const computer = this.#computer;
    const kept = computer.share(share);
    // Its card was never in, so one of its person's others lets it in first.
    if (place === 0) return true;
    if (kept === undefined) return computer.unmet >= MOST_UNMET;
    const { book, end } = kept;
    if (end !== undefined) return book.closed !== undefined || place <= book.place;
    if (book.place !== place || book.last !== last) return false;
    return computer.personIn(kept) === undefined || computer.hasPresentKey(kept);
  }

  /** Those that are here, and that the service does not name any more. */
  async #readOthers(
    heads: ReadonlyArray<ConnectShareHead>,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const listed = new Set<string>(heads.map(({ share }) => share));
    for (const { book, end } of this.#computer.shares.values()) {
      const { share } = book;
      const before = this.#there.get(share);
      const isKnown = before?.trouble !== undefined && before.head === undefined;
      if (listed.has(share) || end !== undefined || isKnown) continue;
      const stop = await this.#readBook(share);
      if (stop !== undefined && isSharedStopOfAll(stop)) return stop.kind;
      this.#there.set(share, troubleIn(stop));
    }
    return undefined;
  }

  /** Reads a book to its end, with the keys that this computer is given there. */
  async #readBook(share: string): Promise<SharedStop | undefined> {
    const computer = this.#computer;
    for (;;) {
      const reply = await this.#client.book(share, computer.share(share)?.book.place ?? 0);
      if (reply.status === "refused") {
        const isGone = reply.kind === "not-found" || reply.kind === "not-allowed";
        return isGone ? troubled("gone") : reply;
      }
      const part = reply.value;
      if (part.status === "over") return troubled("over");
      const read = part.entries.length === 0 ? "read" : computer.read(share, part.entries);
      if (read === "other") return await this.#readEnd(share, part.place);
      if (read !== "read") return troubled(read);
      const book = computer.share(share)?.book;
      if (book === undefined) return troubled("wrong");
      if (book.place >= part.place) {
        const isSame = book.place === part.place && book.last === part.last;
        if (!isSame) return await this.#readEnd(share, part.place);
        const wrong = computer.openKeys(share, part.seals);
        if (wrong.length > 0) this.#gotWrong.set(share, book.key.number);
        return undefined;
      }
      // It says that there is more, and hands out none of it.
      if (part.entries.length === 0) return troubled("wrong");
      await turnOver();
    }
  }

  /** The book there is another than the one here. Its owner may have closed it all the same. */
  async #readEnd(share: string, place: number): Promise<SharedStop | undefined> {
    const reply = await this.#client.book(share, place - 1);
    if (reply.status === "refused") return isSharedStopOfAll(reply) ? reply : troubled("other");
    const last = reply.value.status === "ok" ? reply.value.entries.at(-1) : undefined;
    const isClosed = last !== undefined && this.#computer.closedElsewhere(share, last);
    return isClosed ? undefined : troubled("other");
  }

  // What each computer does for the others in a share.

  async #tend(share: string): Promise<ConnectHostRefusalKind | undefined> {
    const { head, trouble } = this.there(share);
    const kept = this.#computer.share(share);
    const isIn = kept?.isMet === true && this.#computer.personIn(kept) !== undefined;
    if (!isIn || head === undefined || trouble !== undefined || head.stopped === true) {
      return undefined;
    }
    const rests = this.#rests.get(share);
    if (rests === undefined || rests.until <= this.#options.now()) {
      this.#rests.delete(share);
      const stop =
        head.held === true
          ? undefined
          : ((await this.#getKey(share)) ??
            (await this.#putRight(share, head)) ??
            (await this.#sealForOthers(share, head)));
      if (stop !== undefined && isSharedStopOfAll(stop)) return stop.kind;
      if (stop?.status === "trouble") this.#there.set(share, { head, trouble: stop.trouble });
      else if (stop !== undefined) {
        this.#rests.set(share, { until: this.#options.now() + RESTS_MS, stop });
      }
    }
    const stop = (await this.#readPeople(share)) ?? (await this.#readStanding(share));
    if (stop !== undefined && isSharedStopOfAll(stop)) return stop.kind;
    if (stop?.status === "trouble") this.#there.set(share, { head, trouble: stop.trouble });
    return undefined;
  }

  /** Says that no seal opens to the present key, or begins another where one was wrong. */
  async #getKey(share: string): Promise<SharedStop | undefined> {
    const computer = this.#computer;
    const kept = computer.share(share);
    if (kept === undefined || computer.hasPresentKey(kept)) return undefined;
    const { number } = kept.book.key;
    if (computer.isOwnersIn(kept) && this.#gotWrong.get(share) === number) {
      return await this.say(share, (run, { book }) => {
        if (book.key.number === number) run.key();
      });
    }
    const now = this.#options.now();
    const asked = this.#askedSeal.get(share);
    if (asked?.key === number && now - asked.at < ASKS_AGAIN_MS) return undefined;
    const reply = await this.#client.askSeal(share, number);
    if (reply.status !== "done") return reply;
    this.#askedSeal.set(share, { key: number, at: now });
    return undefined;
  }

  /** Drops and lets in its person's own computers, and signs for those who asked to be out. */
  async #putRight(
    share: string,
    { leaves = [] }: ConnectShareHead,
  ): Promise<SharedStop | undefined> {
    const computer = this.#computer;
    return await this.say(share, (run, kept) => {
      const { admit, drop } = computer.upkeep(share, this.#cards);
      if (drop.length > 0) run.say({ kind: "drop", cards: drop });
      for (const person of computer.isOwnersIn(kept) ? leaves : []) {
        const isIn = person !== SHARED_OWNER && run.book.people[person]?.isIn === true;
        if (isIn) run.say({ kind: "end", person });
      }
      if (admit.length > 0 && computer.hasPresentKey(kept)) run.admit(admit);
    });
  }

  async #sealForOthers(
    share: string,
    { asks = [] }: ConnectShareHead,
  ): Promise<SharedStop | undefined> {
    const computer = this.#computer;
    const kept = computer.share(share);
    if (kept === undefined) return undefined;
    const { cards, key: present } = kept.book;
    const { number } = present;
    const key = computer.keys(share).get(number);
    const now = this.#options.now();
    for (const name of key === undefined ? [] : asks) {
      const card = cards[name];
      if (key === undefined || card === undefined) continue;
      const asker = `${share} ${name} ${String(number)}`;
      const since = this.#asksSince.get(asker) ?? now;
      this.#asksSince.set(asker, since);
      const isAtOnce = computer.isOwnersIn(kept) || card.person === computer.personIn(kept);
      if (!isAtOnce && now - since < OTHERS_SEAL_AFTER_MS) continue;
      const reply = await this.#client.seal(share, sealSharedKey({ share, number, key }, card));
      if (reply.status !== "done") return reply;
      this.#asksSince.delete(asker);
    }
    return undefined;
  }

  /** Whose accounts they are that this person shares with, as far as the service says so. */
  async #readPeople(share: string): Promise<SharedStop | undefined> {
    const computer = this.#computer;
    const kept = computer.share(share);
    if (kept === undefined) return undefined;
    const { addresses = {}, book } = kept;
    const isOwner = computer.isOwnersIn(kept);
    const isLacking = book.people.some(
      ({ isIn }, person) =>
        isIn && (person === SHARED_OWNER) !== isOwner && addresses[person] === undefined,
    );
    if (!isLacking || this.#peopleAt.get(share) === book.place) return undefined;
    const reply = await this.#client.people(share);
    if (reply.status === "refused") return reply;
    this.#peopleAt.set(share, book.place);
    computer.addAddresses(share, reply.value);
    return undefined;
  }

  // Versions.

  /** Fetches the text of the version that stands, passing over those that nobody can use. */
  async #readStanding(share: string): Promise<SharedStop | undefined> {
    const computer = this.#computer;
    for (;;) {
      const kept = computer.share(share);
      if (kept === undefined || !computer.hasPresentKey(kept)) return undefined;
      const { standing } = computer.standing(kept);
      if (standing.kind !== "waits") return undefined;
      const stop = await this.fetch(share, standing.at);
      if (stop !== undefined) return stop;
      await turnOver();
    }
  }

  /** Has the file of a version here. */
  async fetch(share: string, at: SharedVersion): Promise<SharedStop | undefined> {
    const computer = this.#computer;
    if (computer.hasText(share, at)) return undefined;
    const reply = await this.#client.file(share, at.file.digest);
    if (reply.status === "refused") return reply;
    return computer.addText(share, at, reply.value) ? undefined : troubled("wrong");
  }

  // Saying something.

  /**
   * Adds to a book what `build` makes of it as it is by then, unless that says
   * why not. When somebody else's entry comes first, that is read, and it is
   * built once more.
   */
  async say(
    share: string,
    build: (
      run: SharedRun,
      kept: KeptShare,
    ) => SharedStop | undefined | void | Promise<SharedStop | undefined>,
    options?: {
      readonly nextHead?: ConnectSharedAddRequest["nextHead"];
      readonly onlyIfEmpty?: true;
      readonly replacing?: ConnectShareHead["share"];
    },
  ): Promise<SharedStop | undefined> {
    const computer = this.#computer;
    let stop: SharedStop | undefined;
    for (let time = 0; time < SAID_AT_MOST; time += 1) {
      const { own } = computer;
      const kept = computer.share(share);
      if (own === undefined || kept === undefined || computer.personIn(kept) === undefined) {
        return kept?.end === undefined ? NOT_ALLOWED : BECAUSE.closed;
      }
      const keys = computer.keys(share);
      const run = new SharedRun({ share, book: kept.book, keys, own, at: this.#at });
      try {
        const notSaid = await build(run, kept);
        if (notSaid !== undefined) return notSaid;
      } catch (error) {
        if (error instanceof SharedRunRefused) return BECAUSE[error.because];
        throw error;
      }
      const { made, request } = run;
      if (request.entries.length === 0) return undefined;
      const reply = await this.#client.add({
        ...request,
        ...(options?.onlyIfEmpty === true ? { onlyIfEmpty: true as const } : {}),
        ...(options?.replacing === undefined ? {} : { replacing: options.replacing }),
        ...(options?.nextHead === undefined ? {} : { nextHead: options.nextHead }),
      });
      if (reply.status === "done") {
        computer.wrote(share, { entries: request.entries, keys: made });
        return undefined;
      }
      stop = reply;
      const isBehind =
        reply.status === "not-taken" && (reply.why === "not-next" || reply.why === "key-due");
      if (!isBehind) return reply;
      const previousPlace = kept.book.place;
      const notRead = await this.#readBook(share);
      if (notRead !== undefined) return notRead;
      // When Connect rejects a guarded replacement write with `not-next` even though `share`
      // itself did not advance, the replacement guard itself failed (predecessor or successor changed).
      if (
        (options?.replacing !== undefined || options?.nextHead !== undefined) &&
        reply.why === "not-next" &&
        computer.share(share)?.book.place === previousPlace
      ) {
        return reply;
      }
    }
    return stop;
  }

  /**
   * Signs a `close` directly on top of the service's head when the service was
   * put back from a backup and has an earlier place than this computer's book.
   */
  async closeHeld(
    share: string,
    head: Pick<ConnectShareHead, "place" | "last">,
    next?: string,
    nextHead?: ConnectSharedAddRequest["nextHead"],
  ): Promise<SharedStop | undefined> {
    const computer = this.#computer;
    const { own } = computer;
    const kept = computer.share(share);
    if (
      own === undefined ||
      kept === undefined ||
      kept.isMet !== true ||
      !computer.isOwnersIn(kept)
    ) {
      return NOT_ALLOWED;
    }
    const { signed } = signSharedEntry(
      {
        format: "octant.share-entry/1",
        share: share as ConnectShareHead["share"],
        place: head.place + 1,
        previous: head.last,
        at: this.#at(),
        card: own.name,
        says:
          next === undefined
            ? { kind: "close" }
            : { kind: "close", next: next as ConnectShareHead["share"] },
      } as Parameters<typeof signSharedEntry>[0],
      own,
    );
    const reply = await this.#client.add({
      share: share as ConnectShareHead["share"],
      entries: [signed],
      seals: [],
      ...(nextHead === undefined ? {} : { nextHead }),
    });
    if (reply.status !== "done") return reply;
    computer.closedElsewhere(share, signed);
    return undefined;
  }

  /** Says it in the book here alone, since the service has none that it could go into. */
  sayHere(share: string, build: (run: SharedRun) => void): void {
    const computer = this.#computer;
    const { own } = computer;
    const kept = computer.share(share);
    if (own === undefined || kept === undefined || computer.personIn(kept) === undefined) return;
    const keys = computer.keys(share);
    const run = new SharedRun({ share, book: kept.book, keys, own, at: this.#at });
    build(run);
    computer.wrote(share, { entries: run.request.entries, keys: run.made });
  }

  /** Begins a share of an artifact, with nobody in it but the computers of this person. */
  async begin({
    after,
    canvasId,
    name,
    share: chosenShare,
  }: {
    readonly canvasId: string;
    /** What this person goes by. */
    readonly name: string;
    /** The share that it goes on from. */
    readonly after?: Extract<ConnectSharedSays, { readonly kind: "open" }>["after"];
    /** Pre-selected share ID so an interrupted `open` can be resumed deterministically. */
    readonly share?: string;
  }): Promise<{ readonly status: "begun"; readonly share: string } | SharedStop> {
    const computer = this.#computer;
    const { own } = computer;
    if (own === undefined) return NOT_ALLOWED;
    const share = chosenShare ?? randomBytes(16).toString("hex");
    const run = new SharedRun({ share, own, at: this.#at });
    run.open({
      cards: computer.cardsToBegin(this.#cards),
      mark: sharedDigestOf(sharedMarkText(share, canvasId)),
      name,
      ...(after === undefined ? {} : { after }),
    });
    // Before it is sent, so that it is this computer's own also when no answer comes.
    computer.begins(run.book.first);
    const { made, request } = run;
    const reply = await this.#client.add(request);
    if (reply.status !== "done") return reply;
    computer.wrote(share, { entries: request.entries, keys: made });
    computer.meet();
    const { last, place } = run.book;
    // As the service says it from now on, so what goes into it need not wait for the next look.
    const head = { share, person: SHARED_OWNER, place, last } as ConnectShareHead;
    this.#there.set(share, { head });
    return { status: "begun", share };
  }

  readonly #at = (): string => new Date(this.#options.now()).toISOString();
}

const troubleIn = (stop: SharedStop | undefined): Pick<SharedThere, "trouble"> =>
  stop?.status === "trouble" ? { trouble: stop.trouble } : {};

/** The acceptance by which a computer is in on a list now. */
function ownOn({ computers }: LibraryList, member: string): LibraryAcceptance | undefined {
  const own = [...computers.values()].findLast((each) => each.member === member);
  return own?.off === undefined ? own : undefined;
}
