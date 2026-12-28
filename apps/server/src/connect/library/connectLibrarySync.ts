// Keeps this computer's part of one account's artifact library in step with
// Octant Connect: reads what is new there, writes what this computer owes the
// others, and hands back what the service lost. What counts is worked out by
// `LibraryComputer`; nothing the service says is believed here beyond which
// places it has. Its caller sees to it that one thing runs at a time.
// docs/design/connect-artifact-library.md owns the rules.

import {
  CONNECT_LIBRARY_MAX_GONE,
  type ConnectLibraryNote,
} from "@octant/contracts/connect-library";
import {
  CONNECT_LIBRARY_MOST_PLACES,
  type ConnectLibraryNotTakenWhy,
  type ConnectLibraryOver,
  type ConnectLibraryPart,
  type ConnectLibraryRowHead,
  type ConnectLibraryState,
} from "@octant/contracts/connect-library-store";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import { libraryHasRoomFor } from "@octant/domain/connect-library-enclosures";
import type { LibraryExtent, LibraryGap } from "@octant/domain/connect-library-rows";
import {
  compareConnectCircles,
  readConnectCircle,
  type ConnectCircle,
} from "@octant/domain/octant-connect-circle";
import { connectCircleCrypto } from "../connectCircleKeeper";
import type { ConnectLibraryClient, LibraryReply } from "./connectLibraryClient";
import {
  turnOver,
  type LibraryComputer,
  type LibraryEnclosing,
  type LibraryFilePoint,
  type LibraryGoneFile,
  type LibraryOutgoing,
  type LibraryPlace,
} from "./connectLibraryComputer";
import type { KeptLockedFile, LibraryStore } from "./connectLibraryStore";
import type { LibraryVault } from "./connectLibraryVault";

/** What the service is asked, as `ConnectLibraryClient` does it. */
export type LibraryService = Pick<
  ConnectLibraryClient,
  "circle" | "drop" | "files" | "list" | "over" | "send" | "state"
>;

export interface LibrarySyncOptions {
  readonly computer: LibraryComputer;
  readonly store: LibraryStore;
  readonly vault: LibraryVault;
  readonly client: LibraryService;
  /** The signed list, while this computer is in on it and on no other. */
  readonly circle: () => Promise<ConnectCircle | undefined>;
  /** Connect has more of that list than the host had read. */
  readonly circleIsNewer: () => void;
  /** The acceptances whose eight digits were matched on this computer. */
  readonly matched: () => Iterable<string>;
  /** Whether the person has it on here, which they may change at any time. */
  readonly isOn: () => boolean;
  /** Whether a change, or some of what artifacts show, stays on this computer now, though signed. */
  readonly isHeldBack: (kept: KeptLockedFile) => boolean;
  readonly now: () => number;
  /** Only tests have a smaller one. */
  readonly mostParts?: number;
}

/**
 * Why something did not get there. `reading` while there is more to read than
 * goes in one turn, `waits` while this computer may not write yet, and
 * `new-row` when it had to begin another row in the middle of it.
 */
export type LibraryStop =
  | ConnectHostRefusalKind
  | Exclude<ConnectLibraryNotTakenWhy, "taken">
  | "too-large"
  | "reading"
  | "waits"
  | "new-row";

/** Why the library is no longer there for this computer. */
export interface LibraryDeleted {
  readonly at: string;
  /** Who did it, by host identity key, where that is known. */
  readonly by?: string;
  /** Whoever did it is none of the person's computers any more, so perhaps it was a thief. */
  readonly doubted?: true;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** What was read has to be this new before anything is sent. */
const FRESH_MS = MINUTE_MS;
/** What is missing is asked for again each minute at first, and shown when that did not help. */
export const LIBRARY_MISSING_SHOWN_MS = 10 * MINUTE_MS;
/** A key that came is handed on after this long, so that several go together. */
const SOON_MS = HOUR_MS;
/** There may be hours of videos to read, and whatever else waits gets its turn in between. */
const READS_FOR_MS = 20_000;
/** Refused for want of room that seemed to be there, pictures and videos wait for as long. */
const FULL_FOR_MS = HOUR_MS;
/** The service can name as many lists and gaps as it likes. */
const LISTS_AT_ONCE = 50;
const GAPS_AT_ONCE = 3;
/** The most rows that one statement names. */
const OVER_AT_ONCE = 1_000;
/**
 * An account has no more files than it has places. Each is read once as
 * something new, once where the service lost some, and once where one is
 * missing here, so whatever hands out more than that is no Octant Connect.
 */
const MOST_PARTS = 3 * CONNECT_LIBRARY_MOST_PLACES;
/** Files of an artifact whose texts are read for a note before anything else gets its turn. */
const READ_AT_ONCE = 20;
/** It begins another row only where something was wrong with the one it had. */
const ROWS_AT_ONCE = 4;

const NAMES = {
  /** Up to where each row was read, whatever was made of it. */
  asked: "asked",
  over: "over",
  /** What the service lacks of a row that this computer holds, as `Lacks`. */
  lacks: "lacks",
  /** Since when something of a row is missing here, and when it was last asked for. */
  missing: "missing",
  deleted: "deleted",
  /** What the person deleted that the service has not let go of yet, as `Going`. */
  going: "going",
  /** Since when it has files that were deleted, and when that was last asked about. */
  undeleted: "undeleted",
} as const;

type Since = readonly [since: number, asked: number];
/**
 * Files that are here without what they hold are missing by a name of their
 * own: this computer knows itself which those are. Only changes hold up others.
 */
const changesOf = (row: string): string => `${row}/changes`;
const piecesOf = (row: string): string => `${row}/pieces`;
const isOfPieces = (name: string): boolean => name.endsWith("/pieces");
const isKnownHere = (name: string): boolean => name.includes("/");
const rowOf = (name: string): string => name.replace(/\/.*$/u, "");
interface Missing {
  readonly row: string;
  readonly gaps: ReadonlyArray<LibraryGap>;
}
const placesIn = (missing: Missing | undefined): number =>
  (missing?.gaps ?? []).reduce((sum, { from, to }) => sum + to - from + 1, 0);
/** Files of an artifact that the person deleted, until the service has let go of them. */
interface Going {
  /** What its note in this computer's row is found by. */
  readonly id: string;
  readonly artifact: ConnectLibraryNote["artifact"];
  readonly files: ReadonlyArray<LibraryGoneFile>;
  /** Where a note about them is already. */
  readonly note?: LibraryPlace;
  /** The service goes by no other note about them, so this one was written for that. */
  readonly again?: true;
  /** When it did not go by that either: this computer has no right to them. */
  readonly keptAt?: number;
}
const isKept = ({ keptAt }: Going): boolean => keptAt !== undefined;
const placeOf = ({ number, row }: LibraryPlace): string => `${row}/${String(number)}`;
/** Since when it lacks something, or when that was last handed back, and whether sync was off then. */
type Lacks = readonly [at: number, wasOff: boolean];

export class LibrarySync {
  readonly #options: LibrarySyncOptions;
  readonly #computer: LibraryComputer;
  readonly #store: LibraryStore;
  readonly #client: LibraryService;
  readonly #vault: LibraryVault;
  readonly #asked: Map<string, number>;
  /** Statements that rows are over which the service was handed again since this started. */
  readonly #saidAgain = new Set<string>();
  /** The place that was asked for last where more is missing than is asked for at a time. */
  readonly #missingAt = new Map<string, number>();
  #state: ConnectLibraryState | undefined;
  /** The service's copy of the list has the acceptance that this computer goes by. */
  #isListThere = false;
  #lookedAt = -Infinity;
  /** Its row cannot go on: something is there that it never wrote, or it lost what it wrote. */
  #isLost = false;
  /** Where a file was deleted from its row, while it waits to send one to that very place. */
  #inDoubt: LibraryPlace | undefined;
  #soonSince: number | undefined;
  /** How many parts of rows came since it began to read what there was. */
  #parts = 0;
  /** When this turn of reading began, and whether the one before it left something. */
  #readsSince = 0;
  #isReading = false;
  /** When a picture or a video was refused for want of room, and how much there was then. */
  #full: { readonly at: number; readonly bytes: number; readonly mostBytes: number } | undefined;
  #going: ReadonlyArray<Going>;

  constructor(options: LibrarySyncOptions) {
    this.#options = options;
    this.#computer = options.computer;
    this.#store = options.store;
    this.#client = options.client;
    this.#vault = options.vault;
    this.#asked = new Map(this.#store.read<ReadonlyArray<[string, number]>>(NAMES.asked));
    this.#going = this.#store.read(NAMES.going) ?? [];
  }

  /** What the service said last. */
  get state(): ConnectLibraryState | undefined {
    return this.#state;
  }

  /** How many places of the rows that it reads it has asked for, of all there are. */
  get progress(): { readonly done: number; readonly total: number } {
    let done = 0;
    let total = 0;
    for (const { entry, newest, row } of this.#state?.rows ?? []) {
      if (this.#computer.isGone(row) || !this.#computer.knows(entry)) continue;
      total += newest;
      done += Math.min(newest, this.#asked.get(row) ?? 0);
    }
    return { done, total };
  }

  /** Whether the service has a file at that place, as far as it said last. */
  isThere = (row: string, number: number): boolean =>
    this.#state?.rows.some((head) => head.row === row && head.newest >= number) === true;

  /** Whether pictures and videos of that size fit beside the texts that are still to come. */
  hasRoomFor(bytes: number): boolean {
    const space = this.#state?.space;
    if (space === undefined) return false;
    const full = this.#full;
    const isAsFull =
      full !== undefined && space.bytes >= full.bytes && space.mostBytes <= full.mostBytes;
    if (isAsFull && this.#options.now() - full.at < FULL_FOR_MS) return false;
    return libraryHasRoomFor(space, bytes);
  }

  #noteFull(): void {
    const { bytes, mostBytes } = this.#state?.space ?? { bytes: 0, mostBytes: 0 };
    this.#full = { at: this.#options.now(), bytes, mostBytes };
  }

  /** The service took one of this computer's own just now, which it did not say in its last answer. */
  #noteThere({ bytes, number, row }: LibraryOutgoing): void {
    const { list, own, statement } = this.#computer;
    const state = this.#state;
    if (state === undefined || list === undefined || own === undefined) return;
    if (this.isThere(row, number)) return;
    const sentAt = new Date(this.#options.now()).toISOString();
    const had = state.rows.find((head) => head.row === row);
    const head = {
      ...(had ?? { row, list: list.id, entry: own.entry, statement, empty: 0 }),
      newest: number,
      sentAt,
    } as ConnectLibraryRowHead;
    const space = {
      ...state.space,
      bytes: state.space.bytes + bytes.byteLength,
      files: state.space.files + 1,
    };
    this.#state = { ...state, space, rows: [...state.rows.filter((each) => each !== had), head] };
  }

  /** Whether the service keeps a library for this account, or would begin one. */
  get isOffered(): boolean {
    return this.#state !== undefined && (this.#state.takes || this.#state.rows.length > 0);
  }

  get deleted(): LibraryDeleted | undefined {
    return this.#store.read(NAMES.deleted);
  }

  /** The person began again. */
  forgetDeleted(): void {
    this.#store.write(NAMES.deleted, undefined);
  }

  /** Rows with something missing for so long that the person is told. */
  heldBack(): ReadonlyArray<string> {
    const now = this.#options.now();
    const rows = [...this.#missing()].flatMap(([name, [since]]) =>
      now - since >= LIBRARY_MISSING_SHOWN_MS && !isOfPieces(name) ? [rowOf(name)] : [],
    );
    return [...new Set(rows)];
  }

  // Looking.

  /** Reads all there is, and puts right what is not. `begins` where the person has it on. */
  async look(options: { readonly begins: boolean }): Promise<LibraryStop | undefined> {
    for (let turn = 1; ; turn += 1) {
      const why = await this.#look(options);
      if (why === "new-row" && turn < ROWS_AT_ONCE) continue;
      if (why === undefined) this.#lookedAt = this.#options.now();
      return why;
    }
  }

  async #look({ begins }: { readonly begins: boolean }): Promise<LibraryStop | undefined> {
    const computer = this.#computer;
    // However many turns it takes, all of them together read no more than there can be.
    if (!this.#isReading) this.#parts = 0;
    this.#isReading = false;
    this.#readsSince = this.#options.now();
    const circle = await this.#options.circle();
    if (circle === undefined) return "not-allowed";
    const state = await this.#client.state();
    if (state.status === "refused") return state.kind;
    this.#state = state.value;
    const isPutBack = computer.isPutBack(this.#vault.mark);
    const had = computer.row;
    const notRead = await this.#readLists(circle, state.value);
    if (notRead !== undefined) return notRead;
    await this.#goByWhatIsOver(state.value.over);
    if (this.deleted !== undefined) return "over";
    computer.know(this.#options.matched());
    const notFetched = await this.#fetchAll();
    if (notFetched !== undefined) return notFetched;
    // One that has no row says nothing, and one that turned it off goes on with key files only.
    if (computer.row === undefined && !begins) return undefined;
    if (computer.row === undefined && !this.isOffered) return "off";
    const isNew = computer.row !== had;
    const cannotGoOn = !isNew && (isPutBack || this.#isLost || this.#wasOther());
    if (computer.row === undefined || cannotGoOn || computer.isRowPassed) computer.beginRow();
    this.#isLost = false;
    this.#inDoubt = undefined;
    await this.#vault.begin(computer.row ?? "");
    // What it had written there since that backup was made is read as another's would be.
    const again = await this.#fetchAll();
    if (again !== undefined) return again;
    const notBack = await this.#handBack();
    if (notBack !== undefined) return notBack;
    const notKept = await this.keepBack();
    if (notKept !== undefined) return notKept;
    const isLongDue = this.#isLongDue();
    let notSent: LibraryStop | undefined;
    for (let turn = 0; turn < 2; turn += 1) {
      computer.writeDue(isLongDue);
      notSent = await this.#push();
      // Said once more where a picture before it had no room and took it along.
      if (notSent !== undefined || computer.plan()?.when !== "now") break;
    }
    // A note has room where nothing else has, and what it says is deleted makes some.
    if (notSent !== undefined && notSent !== "full" && notSent !== "off") return notSent;
    this.#askAgain();
    const going = this.going.length;
    const notGone = await this.#letGo();
    const why = notGone ?? (this.going.length < going ? undefined : notSent);
    if (why !== undefined && why !== "waits") return why;
    return (await this.#askForMissing()) ?? why;
  }

  async #readLists(
    held: ConnectCircle,
    { rows }: ConnectLibraryState,
  ): Promise<LibraryStop | undefined> {
    const computer = this.#computer;
    const reply = await this.#client.circle();
    if (reply.status === "refused") return reply.kind;
    let circle = held;
    // Only what goes on from the list that the person's computers are on.
    const theirs = await readConnectCircle(reply.value, connectCircleCrypto);
    if (theirs?.id === held.id && compareConnectCircles(held, theirs) === "newer") {
      circle = theirs;
      this.#options.circleIsNewer();
    }
    if (computer.hasList(circle.id)) await computer.addList(circle.entries);
    computer.goBy(circle);
    const { own } = computer;
    if (own === undefined || own.off !== undefined) return "not-allowed";
    this.#isListThere = theirs?.id === circle.id && theirs.digests.includes(own.entry);
    const lists = new Set(rows.flatMap(({ list }) => (computer.hasList(list) ? [] : [list])));
    for (const id of [...lists].slice(0, LISTS_AT_ONCE)) {
      const list = await this.#client.list(id);
      if (list.status === "ok") await computer.addList(list.value);
      else if (list.kind !== "not-found") return list.kind;
    }
    return undefined;
  }

  // Rows that are over.

  #overKept(): ReadonlyArray<ConnectLibraryOver> {
    return this.#store.read<ReadonlyArray<ConnectLibraryOver>>(NAMES.over) ?? [];
  }

  async #goByWhatIsOver(all: ReadonlyArray<ConnectLibraryOver>): Promise<void> {
    const computer = this.#computer;
    for (const said of all) {
      const rows = said.over.rows.flatMap(({ row }) => (computer.isGone(row) ? [] : [row]));
      if (rows.length === 0) continue;
      const isOwn = rows.some((row) => row === computer.row);
      const by = computer.overBy(said);
      this.#store.together(() => {
        if (by !== undefined) {
          this.#store.write(NAMES.over, [...this.#overKept(), said]);
          computer.goWithout(rows);
        }
        // It cannot go on in a row that the service calls over, whoever said so.
        if (!isOwn) return;
        const { at } = said.over;
        this.#setDeleted(by === undefined ? { at, doubted: true } : { at, by: by.member });
      });
    }
    // The service was put back to before that, so it is told again.
    const there = new Set<string>(all.map(({ signature }) => signature));
    for (const said of this.#overKept()) {
      if (there.has(said.signature) || this.#saidAgain.has(said.signature)) continue;
      this.#saidAgain.add(said.signature);
      await this.#client.over(said);
    }
  }

  #setDeleted(deleted: LibraryDeleted): void {
    this.#store.write(NAMES.deleted, deleted);
    this.#setGoing([]);
    this.#computer.endRow();
  }

  /** Deletes every row that this computer has a right to, and says so for good. */
  async deleteAll(): Promise<LibraryStop | undefined> {
    const computer = this.#computer;
    const state = await this.#client.state();
    if (state.status === "refused") return state.kind;
    this.#state = state.value;
    const rows = state.value.rows.filter(({ row }) => !computer.isGone(row));
    const at = new Date(this.#options.now()).toISOString();
    for (let from = 0; from < rows.length; from += OVER_AT_ONCE) {
      const why = await this.#deleteThese(rows.slice(from, from + OVER_AT_ONCE), at);
      if (why !== undefined) return why;
    }
    this.#setDeleted({ at, ...(computer.own && { by: computer.own.member }) });
    return undefined;
  }

  /** One that it has no right to has the others refused with it, so they are said apart. */
  async #deleteThese(
    heads: ReadonlyArray<ConnectLibraryRowHead>,
    at: string,
  ): Promise<LibraryStop | undefined> {
    const said = this.#computer.sayOver(
      heads.map(({ newest, row }) => ({ row, number: newest })),
      at,
    );
    const reply = await this.#client.over(said);
    if (reply.status === "refused") {
      if (reply.kind !== "not-allowed") return reply.kind;
      if (heads.length < 2) return undefined;
      const half = Math.ceil(heads.length / 2);
      return (
        (await this.#deleteThese(heads.slice(0, half), at)) ??
        (await this.#deleteThese(heads.slice(half), at))
      );
    }
    if (reply.value === "taken") return "not-connect";
    if (reply.value !== "done") return reply.value;
    this.#store.together(() => {
      this.#store.write(NAMES.over, [...this.#overKept(), said]);
      this.#computer.goWithout(heads.map(({ row }) => row));
    });
    return undefined;
  }

  // Reading rows.

  /** With `everything` also what computers that it does not know wrote, for a recovery code. */
  async #fetchAll(everything = false): Promise<LibraryStop | undefined> {
    const computer = this.#computer;
    for (;;) {
      let isMore = false;
      for (const head of this.#state?.rows ?? []) {
        const { entry, list, newest, row } = head;
        if (computer.isGone(row) || !computer.hasList(list)) continue;
        // One that came to the list since says nothing yet that can be checked.
        if (computer.acceptance(entry) === undefined) continue;
        const from = this.#asked.get(row) ?? 0;
        const goesOn = everything || computer.knows(entry);
        // Of one that it does not know only the start matters: a recovery code may have signed it.
        if (from >= newest || (!goesOn && from > 0)) continue;
        const why = await this.#fetch(row, { from, newest, goesOn });
        if (why !== undefined) return why;
        isMore ||= (this.#asked.get(row) ?? 0) > from;
      }
      await computer.openMore();
      // Whom it came to know by them may have rows that it passed over.
      if (isMore) continue;
      computer.learnWhatArrived();
      return undefined;
    }
  }

  async fetchEverything(): Promise<LibraryStop | undefined> {
    this.#parts = 0;
    this.#readsSince = Infinity;
    return await this.#fetchAll(true);
  }

  /**
   * What came is counted, and not how far a row is said to go: somebody at a
   * computer that is in can have it said to go very far with a few small files.
   */
  async #files(
    row: string,
    after: number,
  ): Promise<LibraryReply<ReadonlyArray<ConnectLibraryPart>>> {
    const reply = await this.#client.files(row, after);
    if (reply.status === "refused") return reply;
    this.#parts += Math.max(1, reply.value.length);
    const isTooMany = this.#parts > (this.#options.mostParts ?? MOST_PARTS);
    return isTooMany ? { status: "refused", kind: "not-connect" } : reply;
  }

  /** No further than the service said that the row goes, or it could go on for ever. */
  async #fetch(
    row: string,
    { from, goesOn, newest }: { from: number; newest: number; goesOn: boolean },
  ): Promise<LibraryStop | undefined> {
    for (let after = from; ;) {
      const reply = await this.#files(row, after);
      if (reply.status === "refused") return reply.kind === "not-found" ? undefined : reply.kind;
      const parts = reply.value.filter(({ number }) => after < number && number <= newest);
      const isOther = this.#takeParts(row, parts);
      const last = reply.value.at(-1);
      // Its own row is read once more as that of another when it has begun a new one.
      if (isOther || last === undefined) return undefined;
      this.#setAsked(row, Math.min(last.number, newest));
      if (last.kind !== "more" || last.number <= after || last.number >= newest || !goesOn) {
        return undefined;
      }
      if (this.#isTurnOver()) {
        this.#isReading = true;
        return "reading";
      }
      after = last.number;
    }
  }

  #isTurnOver = (): boolean => this.#options.now() - this.#readsSince >= READS_FOR_MS;

  /** Says whether something was there that this computer should have written itself. */
  #takeParts(row: string, parts: ReadonlyArray<ConnectLibraryPart>): boolean {
    let isOther = false;
    this.#store.together(() => {
      for (const part of parts) {
        if (part.kind !== "keys" && part.kind !== "locked") continue;
        const { bytes, kind, number } = part;
        if (this.#computer.take({ row, number }, kind, bytes) === "other") isOther = true;
      }
    });
    if (isOther) this.#isLost = true;
    return isOther;
  }

  /**
   * Whether a file was deleted at a place that this computer waits to send one
   * to. Either that very file had got there and the answer was lost, or it was
   * another. A note says so, which may have come after all was read, so that is
   * left to the next look.
   */
  #isInDoubt(place: LibraryPlace, parts: ReadonlyArray<ConnectLibraryPart>): boolean {
    const isGone = parts.some(({ kind, number }) => kind === "dropped" && number === place.number);
    if (isGone) this.#inDoubt = place;
    return isGone;
  }

  /** Whether no note that there is speaks of the file that it has for that place. */
  #wasOther(): boolean {
    const place = this.#inDoubt;
    return (
      place !== undefined &&
      this.#computer.waiting().some((each) => placeOf(each) === placeOf(place))
    );
  }

  #setAsked(row: string, number: number): void {
    if ((this.#asked.get(row) ?? 0) >= number) return;
    this.#asked.set(row, number);
    this.#store.write(NAMES.asked, [...this.#asked]);
  }

  // What is missing here.

  #missing(): Map<string, Since> {
    return new Map(this.#store.read<ReadonlyArray<[string, Since]>>(NAMES.missing));
  }

  #gaps(): ReadonlyMap<string, Missing> {
    const computer = this.#computer;
    const known = (this.#state?.rows ?? []).filter(
      ({ entry, list }) => computer.knows(entry) && computer.hasList(list),
    );
    const files = computer.gaps(known.map(({ newest, row }) => ({ row, number: newest })));
    const { changes, others } = computer.lost();
    return new Map([
      ...[...files].map(([row, gaps]) => [row, { row, gaps }] as const),
      ...[...changes].map(([row, gaps]) => [changesOf(row), { row, gaps }] as const),
      ...[...others].map(([row, gaps]) => [piecesOf(row), { row, gaps }] as const),
    ]);
  }

  /** The service may have it after all, or may have handed out something else than it has. */
  async #askForMissing(): Promise<LibraryStop | undefined> {
    const now = this.#options.now();
    const had = this.#missing();
    const missing = new Map<string, Since>();
    this.#readsSince = now;
    let why: LibraryStop | undefined;
    for (const [name, each] of this.#gaps()) {
      const [since, asked] = had.get(name) ?? [now, -Infinity];
      const every = now - since < LIBRARY_MISSING_SHOWN_MS ? MINUTE_MS : HOUR_MS;
      const isDue = now - asked >= every && why === undefined;
      missing.set(name, [since, isDue ? now : asked]);
      if (isDue) why = await this.#askFor(name, each);
      if (why !== "reading") continue;
      // It goes on at once where that brought something, and otherwise when it is due again.
      const left = this.#gaps().get(name);
      this.#isReading = placesIn(left) < placesIn(each);
      if (this.#isReading) missing.set(name, [since, 0]);
      else why = undefined;
    }
    if (missing.size > 0 || had.size > 0) {
      await this.#computer.openMore();
      const still = this.#gaps();
      this.#store.write(
        NAMES.missing,
        [...missing].filter(([name]) => still.has(name)),
      );
    }
    return why;
  }

  /**
   * Some at a time, and next time those after them. It reads on for as long as
   * that brings any. Where it knows by itself what is missing, it asks for all
   * of that, for a turn at a time.
   */
  async #askFor(name: string, { gaps, row }: Missing): Promise<LibraryStop | undefined> {
    if (this.#state?.rows.some((head) => head.row === row) !== true) return undefined;
    const at = this.#missingAt.get(name) ?? 0;
    const inOrder = [...gaps].sort((one, other) => one.from - other.from);
    const next = [...inOrder.filter(({ from }) => from > at), ...inOrder];
    const isMissing = ({ kind, number }: ConnectLibraryPart) =>
      (kind === "keys" || kind === "locked") &&
      gaps.some((gap) => gap.from <= number && number <= gap.to);
    const most = isKnownHere(name) ? gaps.length : Math.min(GAPS_AT_ONCE, gaps.length);
    const came = new Set<number>();
    for (const { from, to } of next.slice(0, most)) {
      // Whatever lies behind a gap comes along with it.
      if (came.has(to)) continue;
      for (let after = from - 1; ;) {
        if (this.#isTurnOver()) return "reading";
        this.#missingAt.set(name, after + 1);
        const reply = await this.#files(row, after);
        if (reply.status === "refused") return reply.kind === "not-found" ? undefined : reply.kind;
        const found = reply.value.filter(isMissing);
        this.#takeParts(row, found);
        for (const { number } of found) came.add(number);
        const last = reply.value.at(-1);
        if (found.length === 0 || last?.kind !== "more" || last.number <= after) break;
        after = last.number;
      }
    }
    return undefined;
  }

  // What the service lost.

  /**
   * What is missing of its own row goes back before anything new is written,
   * and what is missing of another's once that computer had a day to do it.
   * While sync is off only key files do, and the rest as soon as it is on.
   */
  async #handBack(): Promise<LibraryStop | undefined> {
    const computer = this.#computer;
    const now = this.#options.now();
    const state = this.#state;
    if (state === undefined) return undefined;
    const had = new Map(this.#store.read<ReadonlyArray<[string, Lacks]>>(NAMES.lacks));
    const lacks = new Map<string, Lacks>();
    const heads = new Map<string, ConnectLibraryRowHead>(
      state.rows.map((head) => [head.row, head]),
    );
    const over = new Set<string>(
      state.over.flatMap((said) => said.over.rows.map(({ row }) => row)),
    );
    let why: LibraryStop | undefined;
    for (const row of this.#store.rows.keys()) {
      if (computer.isGone(row) || over.has(row)) continue;
      const head = heads.get(row);
      const mine = computer.mayHandBack(row);
      const last = mine.at(-1) ?? 0;
      if (last === 0 || (head?.empty === 0 && head.newest >= last)) continue;
      const isOwn = row === computer.row;
      const isShort = isOwn && (head?.newest ?? 0) < last;
      const before = had.get(row) ?? [isOwn ? 0 : now, false];
      const [at, wasOff] = before;
      const isDue = isShort || now - at >= DAY_MS || (wasOff && this.#options.isOn());
      lacks.set(row, before);
      if (!isDue || why !== undefined) continue;
      why = await this.#handBackRow(row, head, mine);
      // Tried once more a day later when that does not make it whole.
      lacks.set(row, [now, !this.#options.isOn()]);
    }
    if (had.size > 0 || lacks.size > 0) this.#store.write(NAMES.lacks, [...lacks]);
    return why;
  }

  /** Answers only what keeps this computer from going on itself. */
  async #handBackRow(
    row: string,
    head: ConnectLibraryRowHead | undefined,
    mine: ReadonlyArray<number>,
  ): Promise<LibraryStop | undefined> {
    const computer = this.#computer;
    const isOwn = row === computer.row;
    const there = await this.#placesOf(row, head);
    if (typeof there === "string") return there;
    for (const number of mine) {
      if (there(number)) continue;
      const isChange = this.#store.file(row, number)?.kind === "locked";
      const goesOn = () => !isChange || this.#options.isOn();
      if (!goesOn()) {
        // Nothing of its own goes in past that place, and what it has to say does not wait for it.
        if (isOwn && number > (head?.newest ?? 0)) return this.#lose();
        continue;
      }
      const file = computer.outgoing({ row, number });
      if (file === undefined) {
        // The person deleted here what it held, and its own row does not go on without it.
        if (isOwn) return this.#lose();
        continue;
      }
      const reply = await this.#client.send(file, goesOn);
      if (reply.status === "refused") {
        // It may have no right to that one.
        return reply.kind === "not-allowed" && !isOwn ? undefined : reply.kind;
      }
      if (reply.value === "done" || reply.value === "taken") continue;
      return isOwn ? this.#stopAt(reply.value) : undefined;
    }
    return undefined;
  }

  /** Which places of a row the service has. All are asked for only where some in between are empty. */
  async #placesOf(
    row: string,
    head: ConnectLibraryRowHead | undefined,
  ): Promise<((number: number) => boolean) | LibraryStop> {
    if (head === undefined) return () => false;
    if (head.empty === 0) return (number) => number <= head.newest;
    const places = new Set<number>();
    for (let after = 0; ;) {
      const reply = await this.#files(row, after);
      if (reply.status === "refused") return reply.kind;
      for (const { kind, number } of reply.value) {
        if (kind !== "end" && kind !== "more") places.add(number);
      }
      const last = reply.value.at(-1);
      if (last?.kind !== "more" || last.number <= after || last.number >= head.newest) {
        return (number) => places.has(number);
      }
      after = last.number;
    }
  }

  // Sending.

  #isLongDue(): boolean {
    const now = this.#options.now();
    const isSoon = this.#computer.plan()?.when === "soon";
    this.#soonSince = isSoon ? (this.#soonSince ?? now) : undefined;
    return this.#soonSince !== undefined && now - this.#soonSince >= SOON_MS;
  }

  #lose(): "new-row" {
    this.#isLost = true;
    return "new-row";
  }

  /** The service takes nothing more in this row when somebody without a computer had it deleted. */
  #stopAt(why: Exclude<ConnectLibraryNotTakenWhy, "taken">): LibraryStop {
    if (why === "over") this.#setDeleted({ at: new Date(this.#options.now()).toISOString() });
    return why;
  }

  /**
   * While it is off here, no change goes out any more, nothing does of an
   * artifact that the person deleted here for good, and what one shows does not
   * while its thread is in Plan. One that was signed before and did not get
   * there is taken back, unless the service has it after all and only its answer
   * was lost.
   */
  async keepBack(): Promise<LibraryStop | undefined> {
    const computer = this.#computer;
    const next = () => computer.waiting().find((place) => !this.#mayGo(place));
    for (let place = next(); place !== undefined; place = next()) {
      const { number, row } = place;
      const { mark } = this.#vault;
      if (mark?.row === row && mark.number >= number) {
        const there = await this.#client.files(row, number - 1);
        if (there.status === "refused" && there.kind !== "not-found") return there.kind;
        const all = there.status === "ok" ? there.value : [];
        const parts = all.filter((part) => part.number === number);
        if (this.#takeParts(row, parts)) return "new-row";
        if (next()?.number !== number) continue;
        if (this.#isInDoubt(place, parts)) return "new-row";
        await this.#vault.back({ row, number: number - 1 });
        if (next()?.number !== number) continue;
      }
      computer.takeBack(place);
      if (next()?.number === number) return "broken";
    }
    return undefined;
  }

  /** Whether it may go out just now, which can change while it waits. Key files always do. */
  #mayGo({ number, row }: { readonly row: string; readonly number: number }): boolean {
    const kept = this.#store.file(row, number);
    if (kept?.kind !== "locked") return true;
    if (!this.#options.isOn() || kept.forgotten === true) return false;
    return !this.#options.isHeldBack(kept);
  }

  /** Whether it is of the pictures, videos and fonts, which wait where texts still go. */
  #isEnclosure({ number, row }: { readonly row: string; readonly number: number }): boolean {
    const kept = this.#store.file(row, number);
    return kept?.kind === "locked" && kept.encloses !== undefined;
  }

  /**
   * Sends what it wrote, first to last, and says why the rest has to wait. A
   * picture without room is taken back, with whatever was written after it.
   */
  async #push(): Promise<LibraryStop | undefined> {
    const computer = this.#computer;
    for (let began = 0; ;) {
      const [place] = computer.waiting();
      if (place === undefined) return undefined;
      // It may be turned off at any time: since the one before went out, or while this one waits.
      const goesOn = () => this.#mayGo(place);
      if (!goesOn()) {
        if (!this.#options.isOn()) return "waits";
        const notKept = await this.keepBack();
        if (notKept !== undefined) return notKept;
        continue;
      }
      const file = computer.outgoing(place);
      if (file === undefined) return this.#lose();
      // Known before it goes out, so a copy from before that is never taken for what is there.
      await this.#vault.reach(place);
      if (!goesOn()) return "waits";
      const reply = await this.#client.send(file, goesOn);
      if (reply.status === "refused") return reply.kind;
      switch (reply.value) {
        case "done":
          computer.setSent(place, true);
          this.#setAsked(place.row, place.number);
          this.#noteThere(file);
          break;
        case "taken": {
          // It arrived and the answer was lost, or this computer is not the only one that writes here.
          const there = await this.#client.files(place.row, place.number - 1);
          if (there.status === "refused") return there.kind;
          const parts = there.value.slice(0, 1);
          if (this.#takeParts(place.row, parts)) return "new-row";
          const [next] = computer.waiting();
          if (next?.number !== place.number) break;
          return this.#isInDoubt(place, parts) ? "new-row" : "broken";
        }
        case "full":
        case "off":
        case "broken":
          // A key file waits where it is: what it says has to be said.
          if (file.kind === "keys") return reply.value;
          await this.#vault.back({ ...place, number: place.number - 1 });
          if (reply.value === "full" && this.#isEnclosure(place)) {
            this.#noteFull();
            computer.takeBack(place);
            break;
          }
          computer.takeBack(place);
          return reply.value;
        case "not-next": {
          // With the list there, only a statement from before a backup keeps a row from beginning.
          if (place.number > 1 || !this.#isListThere || began === ROWS_AT_ONCE) return reply.value;
          began += 1;
          computer.beginRow({ above: 2 * computer.statement + 50 });
          await this.#vault.begin(computer.row ?? "");
          break;
        }
        case "over":
          return this.#stopAt(reply.value);
      }
    }
  }

  /** It was read within the minute, and the host has heard of no change to the list since. */
  async #isFresh(): Promise<boolean> {
    if (this.#options.now() - this.#lookedAt > FRESH_MS) return false;
    const circle = await this.#options.circle();
    const { list } = this.#computer;
    return circle?.id === list?.id && (circle?.digests.length ?? 0) <= (list?.digests.length ?? 0);
  }

  /** Reads what is new where that was a while ago, and says why nothing may be written yet. */
  async #mayWrite(): Promise<LibraryStop | undefined> {
    const why = (await this.#isFresh()) ? undefined : await this.look({ begins: true });
    return why ?? (this.#options.isOn() ? undefined : "waits");
  }

  /**
   * Sends one change, or answers why not yet. Asked again with the same name it
   * goes on with what was signed then, and never signs another for that place.
   * Nothing is signed any more once nobody has asked for it after all.
   */
  async publish(
    asked: Parameters<LibraryComputer["write"]>[0],
    isAsked: () => boolean = () => true,
  ): Promise<{ readonly row: string; readonly number: number } | LibraryStop | "withdrawn"> {
    const computer = this.#computer;
    for (;;) {
      if (computer.written(asked.queueId) === undefined) {
        const not = await this.#mayWrite();
        if (not !== undefined) return not;
        if (!isAsked()) return "withdrawn";
        computer.writeDue(false);
        const wrote = computer.write(asked);
        if (typeof wrote === "string") return wrote === "too-large" ? wrote : "waits";
      }
      const why = await this.#push();
      const { row } = computer;
      const at = computer.written(asked.queueId);
      if (row !== undefined && at?.sent === true) return { row, number: at.number };
      // It is written once more where a picture before it had no room and took it along.
      if (why !== undefined || at !== undefined) return why ?? "waits";
    }
  }

  /**
   * Sends what a version shows, or a piece of that, once nothing else waits.
   * Answers why it did not get there, which is `full` where it has no room.
   */
  async enclose(what: LibraryEnclosing): Promise<LibraryStop | "unread" | undefined> {
    const computer = this.#computer;
    // What waited may have taken a while.
    const not = (await this.#mayWrite()) ?? (await this.#push()) ?? (await this.#mayWrite());
    if (not !== undefined) return not;
    computer.writeDue(false);
    const wrote = computer.enclose(what);
    if (typeof wrote === "string") {
      return wrote === "too-large" || wrote === "unread" ? wrote : "waits";
    }
    const why = await this.#push();
    const kept = this.#store.file(computer.row ?? "", wrote.number);
    return why ?? (kept?.kind === "locked" && kept.sent ? undefined : "full");
  }

  /**
   * Says something of this computer's own, and has it there. A change or a
   * picture that waited before it and has no room is taken back, and that takes
   * along what was said after it, so then it is said once more.
   */
  async say(write: () => void): Promise<LibraryStop | undefined> {
    const notKept = await this.keepBack();
    if (notKept !== undefined) return notKept;
    const last = () => this.#store.last(this.#computer.row ?? "");
    for (let turn = 0; ; turn += 1) {
      write();
      const { row } = this.#computer;
      const said = last();
      const why = await this.#push();
      const isTakenBack = this.#computer.row === row && last() < said;
      if (!isTakenBack || turn > 0) return why;
    }
  }

  // Deleting an artifact.

  #setGoing(going: ReadonlyArray<Going>): void {
    this.#going = going;
    this.#store.write(NAMES.going, going.length === 0 ? undefined : going);
  }

  /** What it has not let go of yet, by what each deletion is of. */
  get going(): ReadonlyArray<Pick<Going, "artifact" | "files">> {
    return this.#going.filter((each) => !isKept(each));
  }

  /** What it keeps of that, since this computer has no right to it. */
  get kept(): ReadonlyArray<Pick<Going, "artifact" | "files">> {
    return this.#going.filter(isKept);
  }

  isGoing = (canvasId: string): boolean =>
    this.going.some(({ artifact }) => artifact.canvasId === canvasId);

  /**
   * How many files the service has that a note says were deleted, beside those
   * that this computer knows it has. It says how many places of each row ever
   * had a file, and of all rows together how many have one now, so this is as
   * much as can be told.
   */
  get undeleted(): number {
    const { rows, space } = this.#state ?? { rows: [], space: { files: 0 } };
    const heads = new Map<string, number>(rows.map(({ newest, row }) => [row, newest]));
    const isThere = ({ number, row }: LibraryPlace) => number <= (heads.get(row) ?? 0);
    // A note can speak of a file that never was, and deletes nothing by that.
    const isTrue = ({ digest, number, row }: LibraryFilePoint) => {
      const kept = this.#store.file(row, number);
      return kept === undefined || kept.kind === "shut" || kept.file.digest === digest;
    };
    const notes = this.#computer.notes().filter(isThere);
    const deleted = new Set(
      notes.flatMap(({ gone }) =>
        gone.filter((file) => isThere(file) && isTrue(file)).map(placeOf),
      ),
    );
    for (const { files } of this.#going) for (const file of files) deleted.delete(placeOf(file));
    const had = rows.reduce((sum, { empty, newest }) => sum + newest - empty, 0);
    return Math.max(0, deleted.size - (had - space.files));
  }

  /**
   * Deletes these files of an artifact for good. What does not get there now
   * goes with a later look, and what is sent of the artifact later stays. From
   * the moment that it is `certain` it goes on by itself, after a restart too.
   * That is told what its notes are asked for by, before any of them is written.
   * `isPart` when the service keeps some, which this computer has no right to.
   * Answers only why where that was before it began.
   */
  async delete(
    artifact: ConnectLibraryNote["artifact"],
    points: ReadonlyArray<LibraryFilePoint>,
    certain: (notes: ReadonlyArray<string>) => void = () => undefined,
  ): Promise<LibraryStop | { readonly why: LibraryStop | undefined; readonly isPart: boolean }> {
    const files: LibraryGoneFile[] = [];
    for (const [at, point] of points.entries()) {
      if (at % READ_AT_ONCE === READ_AT_ONCE - 1) await turnOver();
      const previous = this.#computer.heldAt(point)?.file.previous;
      if (previous === undefined) continue;
      const text = this.#store.textDigest(point.row, point.number);
      const read = text === undefined ? await this.#textDigestOf(point) : { text };
      if (typeof read === "string") return read;
      if (read !== undefined) files.push({ ...point, previous, text: read.text });
    }
    const going: Going[] = [];
    for (let from = 0; from < files.length; from += CONNECT_LIBRARY_MAX_GONE) {
      const some = files.slice(from, from + CONNECT_LIBRARY_MAX_GONE);
      going.push({ id: crypto.randomUUID(), artifact, files: some });
    }
    // Before the rest, since this computer may stop in between: what waited would go out after it.
    certain(going.map(({ id }) => id));
    this.#setGoing([...this.#going, ...going]);
    const why = await this.#letGo();
    const isPart = this.kept.some((each) => each.artifact.canvasId === artifact.canvasId);
    return { why, isPart };
  }

  /**
   * An Octant from before let go of that along with the text, once the person
   * had deleted the artifact here for good. Nothing where the service has no
   * such file either.
   */
  async #textDigestOf(
    point: LibraryFilePoint,
  ): Promise<{ readonly text: string } | LibraryStop | undefined> {
    const { number, row } = point;
    const reply = await this.#client.files(row, number - 1);
    if (reply.status === "refused") return reply.kind === "not-found" ? undefined : reply.kind;
    const part = reply.value.find((each) => each.number === number);
    if (part?.kind !== "locked") return undefined;
    const text = this.#computer.textDigestIn(point, part.bytes);
    return text === undefined ? undefined : { text };
  }

  /**
   * A service that was put back to before something was deleted may have it
   * again, whoever hands it the note. So once it has had more than it should
   * for a while, this computer asks again for all that it ever deleted, each
   * day until that is gone. Until then another computer may still be at it.
   */
  #askAgain(): void {
    const now = this.#options.now();
    const before = this.#store.read<Since>(NAMES.undeleted);
    if (this.undeleted === 0) {
      if (before !== undefined) this.#store.write(NAMES.undeleted, undefined);
      return;
    }
    const [since, asked] = before ?? [now, 0];
    const isDue = now - since >= HOUR_MS && now - asked >= DAY_MS;
    this.#store.write(NAMES.undeleted, [since, isDue ? now : asked]);
    if (!isDue) return;
    const known = new Set(this.#going.flatMap(({ files }) => files.map(placeOf)));
    // The newest first: where the service did not go by an earlier one, that was written for it.
    const isNow = ({ row }: LibraryPlace) => Number(row === this.#computer.row);
    const own = this.#computer
      .notes()
      .filter(({ isOwn }) => isOwn)
      .sort((one, other) => isNow(other) - isNow(one) || other.number - one.number);
    const again: Going[] = [];
    for (const { number, row } of own) {
      const said = this.#computer.noteAt({ row, number });
      const files = said?.files.filter((file) => !known.has(placeOf(file))) ?? [];
      if (said === undefined || files.length === 0) continue;
      for (const file of files) known.add(placeOf(file));
      const { artifact } = said;
      again.push({ id: crypto.randomUUID(), artifact, files, note: { row, number } });
    }
    this.#setGoing([...this.#going, ...again]);
  }

  /**
   * Has the service let go of what the person deleted, one note after another.
   * While it is off here no note goes out, and those that are there still do
   * their work. Where it does not get to that, it is asked again with the next
   * look, and nothing else waits for it.
   */
  async #letGo(): Promise<LibraryStop | undefined> {
    const all = [...this.#going];
    let why: LibraryStop | undefined;
    let isLess = false;
    for (const each of all) {
      const { again, artifact, files, id, keptAt } = each;
      const now = this.#options.now();
      if (keptAt !== undefined && now - keptAt < DAY_MS) continue;
      const isSaid = each.note !== undefined || this.#computer.written(id)?.sent === true;
      if (!isSaid && !this.#options.isOn()) continue;
      const note = await this.#sayGone(each);
      if (typeof note === "string" && note !== "nothing") {
        why = note;
        break;
      }
      const left = note === "nothing" ? [] : await this.#drop(note, files);
      // It lost that note, which is handed back first, and the others need not wait for that.
      if (left === "no-note") continue;
      if (left === "later") break;
      isLess ||= left.length < files.length;
      const next: Going[] = [];
      if (left.length > 0 && again === true) next.push({ ...each, files: left, keptAt: now });
      if (left.length > 0 && again !== true) {
        // It goes by no note that another computer handed it, or that is older than the files
        // are there. With one from now, it says whether this computer has a right to them.
        next.push({ id: crypto.randomUUID(), artifact, files: left, again: true });
        all.push(...next);
      }
      this.#setGoing(this.#going.flatMap((one) => (one.id === id ? next : [one])));
    }
    if (isLess) {
      const state = await this.#client.state();
      if (state.status === "ok") this.#state = state.value;
    }
    return why;
  }

  /** Where the note about it is, once the service has that, or `nothing` where none is needed. */
  async #sayGone({
    artifact,
    files,
    id: queueId,
    note,
  }: Going): Promise<LibraryPlace | "nothing" | LibraryStop> {
    if (note !== undefined) return note;
    const computer = this.#computer;
    let isNothing = false;
    let why: LibraryStop | undefined;
    if (computer.written(queueId)?.sent !== true) {
      why = await this.say(() => {
        if (computer.written(queueId) !== undefined) return;
        computer.writeDue(false);
        isNothing = computer.writeNote({ queueId, artifact, files }) === "nothing";
      });
    }
    const at = computer.written(queueId);
    if (at?.sent === true) return { row: computer.row ?? "", number: at.number };
    return isNothing ? "nothing" : (why ?? "waits");
  }

  /**
   * Answers what the service does not let go of by that note, or by one that it
   * has no more. Asked for each row by itself, since one that this computer has
   * no right to has all of them refused. Whatever else it may answer, or
   * something that stands before it, says nothing of that.
   */
  async #drop(
    note: LibraryPlace,
    files: ReadonlyArray<LibraryGoneFile>,
  ): Promise<ReadonlyArray<LibraryGoneFile> | "no-note" | "later"> {
    // Another file may have come to that place since, and nobody means that one.
    const held = files.filter((file) => this.#computer.heldAt(file)?.sent === true);
    const left: LibraryGoneFile[] = [];
    for (const [row, all] of Map.groupBy(held, (file) => file.row)) {
      const some = all.filter(({ number }) => this.isThere(row, number));
      if (some.length === 0) continue;
      const places = some.map(({ number }) => ({ row, number }));
      const reply = await this.#client.drop({ note, files: places });
      const answer = reply.status === "refused" ? reply.kind : reply.value;
      // Nobody may be able to hand back one that was in an earlier row of this computer.
      const isGone = answer === "not-found" && note.row !== this.#computer.row;
      if (answer === "not-allowed" || isGone) left.push(...some);
      else if (answer === "not-found") return "no-note";
      else if (answer !== "done") return "later";
    }
    return left;
  }

  // Taking others off.

  /**
   * Ends the rows of computers that are about to be taken off, and has that
   * there. `none` when it can set no end though there is something to end, and
   * `short` when an end leaves out what this computer cannot read yet.
   */
  async end(
    members: ReadonlyArray<string>,
    options: { readonly anyway: boolean },
  ): Promise<LibraryStop | "none" | "short" | undefined> {
    const computer = this.#computer;
    const ends: Array<LibraryExtent & { readonly row: string }> = [];
    let lacks: "none" | "short" | undefined;
    for (const member of members) {
      const entry = computer.acceptanceNow(member)?.entry;
      if (this.#state?.rows.some((head) => head.entry === entry) !== true) continue;
      const found = computer.row === undefined ? undefined : computer.endsFor(member);
      if (found === undefined) lacks = "none";
      else if (found.leftOut > 0) lacks ??= "short";
      ends.push(...(found?.ends ?? []));
    }
    if (lacks !== undefined && !options.anyway) return lacks;
    if (ends.length === 0) return undefined;
    return await this.say(() => computer.setEnds(ends));
  }
}
