import {
  CONNECT_SHARED_MAX_FILE_BYTES,
  CONNECT_SHARED_RULES,
  type ConnectSharedSeal,
  type ConnectSharedStatement,
} from "@octant/contracts/connect-shared";
import type {
  ConnectInvitationAnswerRequest,
  ConnectInvitationFound,
  ConnectInvitationRequest,
  ConnectSharedAddRequest,
  ConnectSharedBookPart,
  ConnectSharedPeople,
  ConnectShareHead,
  ConnectShares,
} from "@octant/contracts/connect-shared-store";
import { SHARED_OWNER } from "@octant/domain/connect-shared-book";
import {
  SHARED_FILE_START,
  SHARED_FIRST,
  sharedStatementText,
} from "@octant/domain/connect-shared-forms";
import type { KeptRoom } from "./keptRoom.ts";
import { sha256Hex } from "./keys.ts";
import { LIBRARY_KEY_FILE_CRYPTO } from "./libraryKeys.ts";
import { type Clock, WindowCounter } from "./limits.ts";
import { type Listed, listOf, whoAsks } from "./listed.ts";
import {
  cardNameOf,
  type NotTaken,
  notTaken,
  type Refused,
  refused,
  SharedAdding,
  type SharedAsker,
  sharedRoomFits,
} from "./sharedAdding.ts";
import { SharedInvitations, type Told } from "./sharedInvitations.ts";
import {
  type SharedListing,
  sharedLengthOf,
  type SharedRecords,
  type StoredShare,
  type StoredSharedFile,
  type StoredSharedPerson,
} from "./sharedRecords.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";

const MIB = 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** No locked file is smaller: every one is filled up to this at least. */
const LEAST_FILE_BYTES = 4 * 1024;
const MOST_FILES = 200_000;
/** About how much of a book one answer brings. One entry always fits. */
const PART = { bytes: MIB, entries: 10_000 } as const;
const PIECE_BYTES = 256 * 1024;
/** Files that a guest sends in a day, and how often a card says that no seal opens. */
const FILES = { windowMs: DAY, limit: 1_000, capacity: 100_000 } as const;
const ASKS = { windowMs: DAY, limit: 50, capacity: 100_000 } as const;
/** How long a file waits for the entry that names it. */
const UNNAMED_MS = DAY;
/** How long what nobody knows stays on the disk, as it may be a backup on its way back. */
const UNKNOWN_MS = HOUR;

type Done = { readonly status: "done" };
const DONE: Done = { status: "done" };
type Outcome = Done | Refused | NotTaken;

/** Where a file goes that somebody wants to send. */
interface FilePlace {
  readonly status: "may";
  readonly ownerId: string;
  readonly accountId: string;
  readonly person: number;
  /** One that is known here and whose bytes are lost. */
  readonly lost: StoredSharedFile | undefined;
  readonly replacementCredit: number;
}

/**
 * Keeps what people share with each other: the book of each share, its locked
 * files and who may ask for them. It opens none of it. Every computer checks
 * the same book again, so what is found here keeps strangers and mistakes out,
 * and nobody has to believe it.
 */
export class Shares {
  readonly #store: ConnectStore;
  readonly #records: SharedRecords;
  readonly #room: KeptRoom;
  readonly #changed: (accountId: string) => void;
  readonly #reportTo: string | undefined;
  readonly #adding: SharedAdding;
  readonly #invitations: SharedInvitations;
  readonly #sent: WindowCounter;
  readonly #asked: WindowCounter;

  constructor(options: {
    readonly store: ConnectStore;
    readonly room: KeptRoom;
    readonly clock: Clock;
    /** The computers of an account are told that there is something new. */
    readonly changed: (accountId: string) => void;
    /** Whom to write to about misuse, when set in configuration. */
    readonly reportTo?: string | undefined;
  }) {
    const { changed, clock, reportTo, room, store } = options;
    this.#store = store;
    this.#records = store.shares;
    this.#room = room;
    this.#changed = changed;
    this.#reportTo = reportTo;
    this.#adding = new SharedAdding({ store, room, clock });
    this.#invitations = new SharedInvitations(store, clock);
    this.#sent = new WindowCounter({ clock, ...FILES });
    this.#asked = new WindowCounter({ clock, ...ASKS });
  }

  // Who asks.

  /**
   * What answering will take, for a computer that may ask at all, as if so many
   * bytes had been sent: reading its list, and a book or all that there is.
   */
  mayAsk(asking: StoredEntry, about?: "all" | string): { readonly effort: number } | undefined {
    const { accountId } = asking;
    if (whoAsks(this.#store, asking) === undefined) return undefined;
    const lists = this.#store.circlesLength(accountId) * 4;
    if (about === undefined) return { effort: lists };
    const more =
      about === "all"
        ? this.#records.countWith(accountId) * 512
        : this.#records.bookLength(about) * 4;
    return { effort: lists + more };
  }

  #cardOf({ accountId, own }: Listed): string | undefined {
    return this.#records.statement(accountId, own.entry)?.card;
  }

  /** A computer that is in, with the card that it stated. */
  #asker(asking: StoredEntry): SharedAsker | undefined {
    const listed = whoAsks(this.#store, asking);
    const card = listed === undefined ? undefined : this.#cardOf(listed);
    return card === undefined ? undefined : { accountId: asking.accountId, card };
  }

  /** The share, and who the asking computer is in it, where its card is in now. */
  #within(
    asking: StoredEntry,
    share: string,
  ):
    | { readonly asker: SharedAsker; readonly held: StoredShare; readonly person: number }
    | Refused {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    const held = this.#records.share(share);
    const own = this.#records.card(share, asker.card, asker.accountId);
    if (held === undefined || own === undefined) {
      const isTheirs = this.#records.personOf(share, asker.accountId) !== undefined;
      return refused(isTheirs ? "not-allowed" : "not-found");
    }
    return own.outPlace === undefined
      ? { asker, held, person: own.person }
      : refused("not-allowed");
  }

  /** Tells whose computers have something new, and answers whoever did it. */
  #tell(outcome: Told | Refused | NotTaken): Outcome {
    if (outcome.status !== "done") return outcome;
    for (const accountId of new Set(outcome.told)) this.#changed(accountId);
    return DONE;
  }

  // What there is.

  state(asking: StoredEntry): ConnectShares | Refused {
    const listed = whoAsks(this.#store, asking);
    if (listed === undefined) return refused("not-allowed");
    const { accountId } = asking;
    const card = this.#cardOf(listed);
    const { people } = this.#store.allowances.of(accountId);
    const asks = card === undefined ? undefined : this.#records.asksFor(card);
    const leaves = this.#records.leaves(accountId);
    const heads = this.#records.listings(accountId, card).flatMap((listing) => {
      const head = this.#headOf(listing);
      if (head === undefined) return [];
      const its = asks?.get(listing.share) ?? [];
      const going = leaves.get(listing.share) ?? [];
      return [
        {
          ...head,
          ...(its.length === 0 ? {} : { asks: its.slice(0, 1_000) }),
          ...(going.length === 0 ? {} : { leaves: going }),
        },
      ];
    });
    const reportTo = this.#records.reportTo() ?? this.#reportTo;
    return {
      status: "ok",
      rules: CONNECT_SHARED_RULES,
      takes: this.#records.takes(),
      ...(reportTo === undefined ? {} : { reportTo }),
      space: {
        bytes: this.#store.keptBytes(accountId),
        mostBytes: this.#room.mostOf(accountId),
      },
      people: {
        count: this.#records.guestsOf(accountId).size,
        ...(Number.isFinite(people) ? { most: people } : {}),
      },
      cards: this.#records.statements(accountId).map(({ statement }) => statement),
      shares: heads,
      invitations: this.#invitations.made(accountId, card),
      answers: this.#invitations.given(accountId),
    };
  }

  /** Nothing for a share that is over for this person, and that this computer never was in. */
  #headOf(listing: SharedListing): ConnectShareHead | undefined {
    const { asksOut, card, isHeld, isStopped, outAt, overAt, person, share } = listing;
    const isOver = overAt !== undefined || outAt !== undefined;
    if (card === "never" && isOver) return undefined;
    const waitsFor = card === "in" || isOver ? [] : this.#records.cardsIn(share, person);
    const upTo =
      card === "in"
        ? { place: listing.place, last: listing.last }
        : card === "never"
          ? { place: 0, last: SHARED_FIRST }
          : {
              place: card.outPlace,
              last: this.#records.digestAt(share, card.outPlace) ?? SHARED_FIRST,
            };
    return {
      share,
      person,
      ...upTo,
      ...(waitsFor.length === 0 ? {} : { waitsFor }),
      ...(isHeld && overAt === undefined ? { held: true } : {}),
      ...(isStopped ? { stopped: true } : {}),
      ...(asksOut && !isOver ? { leaving: true } : {}),
    } as ConnectShareHead;
  }

  /** The card that a computer goes by from now on, which it states with its own identity. */
  setCard(asking: StoredEntry, statement: ConnectSharedStatement): Outcome {
    const listed = whoAsks(this.#store, asking);
    const { card, entry, knows, number, signature } = statement;
    if (listed === undefined || listed.own.entry !== entry) return refused("not-allowed");
    const crypto = LIBRARY_KEY_FILE_CRYPTO;
    if (!crypto.isSigningKey(card.signs) || !crypto.isReceivingKey(card.receives)) {
      return notTaken("broken");
    }
    const name = cardNameOf(card);
    const text = sharedStatementText({ entry, knows, number }, name);
    if (!crypto.holdsByHost(listed.own.publicKey, text, signature)) return refused("bad-proof");
    const { accountId } = asking;
    const before = this.#records.statement(accountId, entry);
    if (before !== undefined && before.statement.number >= number) {
      const isSame = sharedStatementText(before.statement, before.card) === text;
      return isSame ? DONE : notTaken("not-next");
    }
    // Two keys that another computer goes by are in books, and everybody there can read them.
    const others = this.#records.statementOf(name);
    if (others !== undefined && (others.accountId !== accountId || others.card !== before?.card)) {
      return notTaken("no-card");
    }
    this.#records.setStatement({ accountId, card: name, statement });
    return this.#tell({ status: "done", told: [accountId] });
  }

  // A book.

  read(asking: StoredEntry, share: string, after: number): ConnectSharedBookPart {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    const { accountId, card } = asker;
    const held = this.#records.share(share);
    if (held === undefined) {
      return this.#records.isForgotten(share) ? { status: "over" } : refused("not-found");
    }
    const own = this.#records.card(share, card, accountId);
    if (own === undefined) {
      const isTheirs = this.#records.personOf(share, accountId) !== undefined;
      return refused(isTheirs ? "not-allowed" : "not-found");
    }
    const { outPlace } = own;
    const place = outPlace ?? held.place;
    const entries = [];
    let bytes = 0;
    for (const entry of this.#records.entries(share, after, place)) {
      entries.push(entry);
      bytes += sharedLengthOf(entry);
      if (bytes >= PART.bytes || entries.length >= PART.entries) break;
    }
    return {
      status: "ok",
      entries,
      place,
      last: outPlace === undefined ? held.last : (this.#records.digestAt(share, place) ?? ""),
      seals: outPlace === undefined ? [...this.#records.sealsFor(share, card)] : [],
    };
  }

  async add(asking: StoredEntry, request: ConnectSharedAddRequest): Promise<Outcome> {
    return this.#tell(await this.#adding.add(() => this.#asker(asking), request));
  }

  /** The owner sees the address of everybody, and the others see the owner's. */
  people(asking: StoredEntry, share: string): ConnectSharedPeople {
    if (whoAsks(this.#store, asking) === undefined) return refused("not-allowed");
    const own = this.#records.personOf(share, asking.accountId);
    if (own === undefined) return refused("not-found");
    const isOwner = own.person === SHARED_OWNER;
    const people = this.#records
      .addresses(share)
      .filter(({ person }) => (person === SHARED_OWNER) !== isOwner)
      .map(({ email, person }) => ({ person, address: email }));
    return { status: "ok", people } as ConnectSharedPeople;
  }

  // Seals.

  /** No seal here opens for the computer that asks, so others in the share make it one more. */
  askSeal(asking: StoredEntry, share: string, key: number): Outcome {
    const within = this.#within(asking, share);
    if ("status" in within) return within;
    const { asker, held } = within;
    if (held.overAt !== undefined) return notTaken("over");
    if (held.isHeld) return notTaken("held");
    if (key !== held.key) return notTaken("not-next");
    if (this.#records.hasAsked(share, asker.card)) return DONE;
    if (this.#asked.take(`${share} ${asker.card}`) > 0) return notTaken("too-many");
    this.#records.ask(share, asker.card);
    return this.#tell({ status: "done", told: this.#records.accountsIn(share) });
  }

  seal(asking: StoredEntry, share: string, seal: ConnectSharedSeal): Outcome {
    const within = this.#within(asking, share);
    if ("status" in within) return within;
    const { asker, held } = within;
    if (held.overAt !== undefined) return notTaken("over");
    if (seal.key !== held.key) return notTaken("not-next");
    // Another was quicker, or it is out by now.
    if (!this.#records.hasAsked(share, seal.card)) return DONE;
    this.#records.addSeal(share, asker.card, seal);
    const whose = this.#records.statementOf(seal.card)?.accountId;
    return this.#tell({ status: "done", told: whose === undefined ? [] : [whose] });
  }

  // Files.

  /**
   * Asked before the bytes come, so that nothing is read that cannot be kept.
   * One that is here already is done.
   */
  async mayAddFile(
    asking: StoredEntry,
    share: string,
    digest: string,
    bytes: number,
  ): Promise<FilePlace | Outcome> {
    const known = this.#records.file(share, digest);
    const isThere = known !== undefined && (await this.#records.disk.has(share, known));
    // The disk was waited for, so what holds now is asked after it.
    const within = this.#within(asking, share);
    if ("status" in within) return within;
    const { asker, held, person } = within;
    const own = this.#records.personOf(share, asker.accountId);
    if (held.overAt !== undefined || held.ownerId === undefined) return notTaken("over");
    if (own === undefined || !mayWrite(own)) return refused("not-allowed");
    if (held.isHeld) return notTaken("held");
    if (!this.#records.takes()) return notTaken("off");
    if (bytes < LEAST_FILE_BYTES || bytes > CONNECT_SHARED_MAX_FILE_BYTES) {
      return notTaken("broken");
    }
    if (known !== undefined && known.bytes !== bytes) return notTaken("broken");
    if (isThere) return DONE;
    const { accountId } = asker;
    const { ownerId } = held;
    const whose = { ownerId, from: accountId };
    const replacementCredit = this.#replacementCredit(ownerId, share, person, held);
    const fits =
      this.#records.space(ownerId).files < MOST_FILES &&
      sharedRoomFits(this.#store, this.#room, whose, bytes, replacementCredit);
    return fits
      ? { status: "may", ownerId, accountId, person, lost: known, replacementCredit }
      : notTaken("full");
  }

  #replacementCredit(
    ownerId: string,
    share: string,
    person: number,
    held: { readonly after?: string | undefined },
  ): number {
    if (person !== SHARED_OWNER || held.after === undefined) return 0;
    const predecessor = this.#records.share(held.after);
    if (
      predecessor === undefined ||
      predecessor.overAt !== undefined ||
      predecessor.ownerId !== ownerId
    ) {
      return 0;
    }
    return this.#records.book(share)?.versions.length === 0
      ? this.#records.shareFileBytes(predecessor.share)
      : 0;
  }

  async addFile(
    asking: StoredEntry,
    share: string,
    digest: string,
    bytes: Uint8Array,
  ): Promise<Outcome> {
    if (sha256Hex(bytes) !== digest || !startsRight(bytes)) return notTaken("broken");
    const place = await this.mayAddFile(asking, share, digest, bytes.byteLength);
    if (place.status !== "may") return place;
    const { accountId, lost, ownerId, person } = place;
    const isGuest = person !== SHARED_OWNER;
    const heldNow = this.#records.share(share);
    const creditBefore =
      heldNow === undefined ? 0 : this.#replacementCredit(ownerId, share, person, heldNow);
    // Re-check room synchronously immediately before reserving so concurrent uploads cannot
    // race across the microtask boundary returned by `await this.mayAddFile(...)`.
    const fitsBefore =
      this.#records.space(ownerId).files < MOST_FILES &&
      sharedRoomFits(
        this.#store,
        this.#room,
        { ownerId, from: accountId },
        bytes.byteLength,
        creditBefore,
      );
    if (!fitsBefore) return notTaken("full");
    if (isGuest && this.#sent.take(accountId) > 0) return notTaken("too-many");
    const { disk } = this.#records;
    let released = false;
    const giveBackRaw = this.#room.take(ownerId, bytes.byteLength, accountId);
    const giveBack = () => {
      if (released) return;
      released = true;
      giveBackRaw();
    };
    try {
      const name = await disk.write(share, bytes);
      const within = this.#within(asking, share);
      const own =
        "status" in within ? undefined : this.#records.personOf(share, within.asker.accountId);
      const now = this.#records.file(share, digest);
      const refusal: Outcome | undefined =
        "status" in within
          ? within
          : within.held.overAt !== undefined || within.held.ownerId === undefined
            ? notTaken("over")
            : own === undefined || !mayWrite(own)
              ? refused("not-allowed")
              : within.held.isHeld
                ? notTaken("held")
                : !this.#records.takes()
                  ? notTaken("off")
                  : undefined;
      if (refusal !== undefined) {
        giveBack();
        await disk.remove(share, [name]);
        return refusal;
      }
      const creditAfter =
        "status" in within
          ? 0
          : this.#replacementCredit(ownerId, share, within.person, within.held);
      // Our own upload is already reserved in `this.#room`, so `bytes = 0` checks whether
      // persisted usage + all in-flight uploads (including this one) still fit within limits.
      const fitsNow =
        now !== undefined ||
        (this.#records.space(ownerId).files < MOST_FILES &&
          sharedRoomFits(this.#store, this.#room, { ownerId, from: accountId }, 0, creditAfter));
      if (!fitsNow) {
        giveBack();
        await disk.remove(share, [name]);
        return notTaken("full");
      }
      // Somebody may have sent the same while the disk was writing.
      if (now === undefined) {
        this.#records.putFile(share, { digest, bytes: bytes.byteLength, name, person });
      } else if (now.name === lost?.name) {
        this.#records.replaceFile(share, digest, name);
      } else {
        await disk.remove(share, [name]);
      }
      return DONE;
    } finally {
      giveBack();
    }
  }

  /** A file that an entry names, a piece at a time. */
  async file(
    asking: StoredEntry,
    share: string,
    digest: string,
  ): Promise<
    | {
        readonly status: "ok";
        readonly bytes: number;
        readonly pieces: () => AsyncGenerator<Uint8Array>;
      }
    | Refused
  > {
    const within = this.#within(asking, share);
    if ("status" in within) return within;
    const file = this.#records.file(share, digest);
    const { disk } = this.#records;
    if (file?.isNamed !== true || !(await disk.has(share, file))) return refused("not-found");
    return {
      status: "ok",
      bytes: file.bytes,
      pieces: () => disk.pieces(share, file, PIECE_BYTES),
    };
  }

  // Invitations.

  invite(asking: StoredEntry, request: ConnectInvitationRequest): Outcome {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    return this.#tell(this.#invitations.invite(asker, request));
  }

  takeBack(asking: StoredEntry, name: string): Outcome {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    return this.#tell(this.#invitations.takeBack(asker, name));
  }

  refuse(asking: StoredEntry, name: string, answer: string): Outcome {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    return this.#tell(this.#invitations.refuse(asker, name, answer));
  }

  invitation(asking: StoredEntry, name: string): ConnectInvitationFound {
    return whoAsks(this.#store, asking) === undefined
      ? refused("not-allowed")
      : this.#invitations.find(asking.accountId, name);
  }

  answer(asking: StoredEntry, request: ConnectInvitationAnswerRequest): Outcome {
    const asker = this.#asker(asking);
    if (asker === undefined) return refused("not-allowed");
    return this.#tell(this.#invitations.answer(asker, request));
  }

  // How one ends without a signature.

  /**
   * By any computer that is in on its person's list, also one whose card never
   * was in the share. The owner stops it for everybody, and somebody else asks
   * to be out.
   */
  async stop(asking: StoredEntry, share: string): Promise<Outcome> {
    if (whoAsks(this.#store, asking) === undefined) return refused("not-allowed");
    const { accountId } = asking;
    const held = this.#records.share(share);
    const own = this.#records.personOf(share, accountId);
    if (held === undefined && this.#records.isForgotten(share)) return DONE;
    if (held === undefined || own === undefined) return refused("not-found");
    if (held.overAt !== undefined || own.outAt !== undefined || own.asksOut) return DONE;
    if (own.person !== SHARED_OWNER) {
      this.#records.askOut(share, own.person);
      const { ownerId } = held;
      const told = ownerId === undefined ? [accountId] : [accountId, ownerId];
      return this.#tell({ status: "done", told });
    }
    // Stop deepest unfinished open descendants and the predecessor inside one atomic
    // SQLite transaction BEFORE awaiting disk cleanup, so no concurrent request can
    // interleave or leave the database half-stopped.
    const { targets, told } = this.#records.together(() => {
      const heldNow = this.#records.share(share);
      const ownNow = this.#records.personOf(share, accountId);
      if (
        heldNow === undefined ||
        ownNow === undefined ||
        heldNow.overAt !== undefined ||
        ownNow.outAt !== undefined ||
        ownNow.person !== SHARED_OWNER
      ) {
        return { targets: [] as string[], told: [] as string[] };
      }
      const toStop: string[] = [];
      const seen = new Set<string>([share]);
      const walk = (parent: string): void => {
        for (const child of this.#records.openSuccessorsOf(parent)) {
          if (seen.has(child)) continue;
          seen.add(child);
          walk(child);
          toStop.push(child);
        }
      };
      walk(share);
      toStop.push(share);

      const accounts = new Set<string>();
      for (const target of toStop) {
        for (const account of this.#records.accountsIn(target)) accounts.add(account);
        this.#records.stop(target);
      }
      return { targets: toStop, told: [...accounts] };
    });
    for (const target of targets) {
      await this.#records.disk.removeFolder(target);
    }
    return this.#tell({ status: "done", told });
  }

  // What is done without anybody asking.

  /** Ends what is due: invitations, files that nothing names, and books of shares that are long over. */
  async sweep(): Promise<void> {
    this.#records.sweep();
    for (const { name, share } of this.#records.dropUnnamed(UNNAMED_MS)) {
      await this.#records.disk.remove(share, [name]);
    }
  }

  /** Looks the whole disk over, and forgets the cards of computers that are long off. */
  async lookOver(unknownMs = UNKNOWN_MS): Promise<void> {
    const { disk } = this.#records;
    const open = new Set(this.#records.open());
    await disk.removeUnnamed("", unknownMs, open);
    for (const share of open) {
      const names = new Set(this.#records.files(share).map(({ name }) => name));
      await disk.removeUnnamed(share, unknownMs, names);
    }
    this.#records.sweepStatements((accountId) => {
      const computers = listOf(this.#store, accountId)?.computers ?? new Map<string, never>();
      return new Set(
        [...computers.values()].flatMap(({ entry, off }) => (off === undefined ? [entry] : [])),
      );
    });
  }
}

const mayWrite = ({ may, outAt }: StoredSharedPerson): boolean =>
  outAt === undefined && may !== "view";

const START = Buffer.from(SHARED_FILE_START, "ascii");
const startsRight = (bytes: Uint8Array): boolean => START.every((byte, at) => bytes[at] === byte);
