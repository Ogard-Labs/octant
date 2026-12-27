// A small world for the artifact library: computers that sync with a service
// that may lie, and a thief who has everything a computer that was taken off
// ever had. Keys are names here and a seal opens for its receiver alone, so
// that thousands of orders of steps can be tried in a moment. The host's own
// tests hold the same rules to real keys.

import { createHash } from "node:crypto";
import {
  CONNECT_LIBRARY_MOST,
  type ConnectLibraryKeyFile,
  type ConnectLibraryListPoint,
} from "@octant/contracts/connect-library";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import { LIBRARY_FIRST } from "./connectLibraryForms";
import { libraryByCode, libraryCodeReaches, type LibraryQuestion } from "./connectLibraryRecovery";
import {
  libraryExtentOf,
  libraryListOf,
  libraryListPoint,
  libraryRowOf,
  type LibraryExtent,
  type LibraryFile,
  type LibraryList,
  type LibraryPoint,
  type LibraryRow,
} from "./connectLibraryRows";
import {
  libraryProgress,
  libraryStanding,
  type LibraryCode,
  type LibraryHeld,
  type LibraryStanding,
} from "./connectLibraryStanding";
import {
  libraryDeleted,
  libraryEndsOf,
  libraryLockKeysNamed,
  libraryMustWaitFor,
  librarySeenOf,
  planLibraryKeyFile,
  type LibraryKeyFilePlan,
} from "./connectLibraryWriting";

export const digestOf = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The same numbers for the same seed, so a failing run can be run again. */
export function numbersFrom(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return (below) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

export const memberOf = (publicKey: string): string => digestOf(["member", publicKey]);

/** One signed list, as far as it goes. The service holds it and may show less. */
export class SignedList {
  readonly entries: ConnectCircleEntry[] = [];
  readonly digests: string[] = [];
  readonly #read = new Map<number, LibraryList>();
  /** Two lists that one computer started are not the same list. */
  readonly #at: string;

  constructor(at = "first") {
    this.#at = at;
  }

  #add(change: object, by: string): string {
    const previous = this.digests.at(-1) ?? LIBRARY_FIRST;
    const entry = { ...change, previous, by, at: this.#at, signature: "" };
    this.entries.push(entry as unknown as ConnectCircleEntry);
    const digest = digestOf(entry);
    this.digests.push(digest);
    return digest;
  }
  start(publicKey: string): string {
    const member = { role: "computer", publicKey, hostId: publicKey };
    return this.#add({ kind: "start", member }, memberOf(publicKey));
  }
  accept(publicKey: string, by: string): string {
    const member = { role: "computer", publicKey, hostId: publicKey };
    return this.#add({ kind: "accept", member }, memberOf(by));
  }
  remove(publicKey: string, by: string): string {
    return this.#add({ kind: "remove", member: memberOf(publicKey) }, memberOf(by));
  }
  /** The first `length` entries, as one who was shown no more reads them. */
  read(length: number = this.entries.length): LibraryList {
    const digests = this.digests.slice(0, length);
    const list =
      this.#read.get(digests.length) ??
      libraryListOf(
        { id: digests[0] ?? LIBRARY_FIRST, entries: this.entries.slice(0, length), digests },
        memberOf,
      );
    this.#read.set(digests.length, list);
    return list;
  }
}

/** A file as the service holds it: a change says nothing until it is opened with its key. */
export interface StoredFile {
  readonly row: string;
  readonly file: LibraryFile;
  /** Which lock key it takes. A key file takes none. */
  readonly locked?: string;
  /** Who gets which lock keys from a key file, by receiving key or a code's. */
  readonly rings?: ReadonlyMap<string, ReadonlySet<string>>;
  /** The keys in it, which its own computer keeps a note of. */
  readonly ring?: ReadonlySet<string>;
  readonly broken?: true;
}

export class Service {
  readonly lists = new Map<string, SignedList>();
  current: SignedList | undefined;
  readonly rows = new Map<string, Map<number, StoredFile>>();
  /** What was ever deleted for good, by digest and by place. */
  readonly dropped = new Set<string>();

  drop(row: string, { digest, number }: LibraryPoint): void {
    this.rows.get(row)?.delete(number);
    this.dropped.add(digest).add(`${row}/${String(number)}`);
  }
  /** It was put back from a backup, so the newest files of some rows are gone. */
  putBack(pick: (below: number) => number): void {
    for (const row of this.rows.values()) {
      for (let less = pick(4); less > 0 && row.size > 1; less -= 1) {
        row.delete(Math.max(...row.keys()));
      }
    }
  }
  put(stored: StoredFile): boolean {
    const row = this.rows.get(stored.row) ?? new Map<number, StoredFile>();
    this.rows.set(stored.row, row);
    if (row.has(stored.file.number)) return false;
    row.set(stored.file.number, stored);
    return true;
  }
  /** Every lock key that was ever sealed to one receiving key, a computer's or a code's. */
  sealedTo(receivingKey: string): ReadonlySet<string> {
    return new Set(
      [...this.rows.values()].flatMap((row) =>
        [...row.values()].flatMap(({ rings }) => [...(rings?.get(receivingKey) ?? [])]),
      ),
    );
  }
  startList(list: SignedList): void {
    this.current = list;
    this.lists.set(list.read(1).id, list);
  }
}

const LIMITS = [
  ["knows", CONNECT_LIBRARY_MOST.knows],
  ["stopped", CONNECT_LIBRARY_MOST.rows],
  ["codes", CONNECT_LIBRARY_MOST.codes],
  ["codesGone", CONNECT_LIBRARY_MOST.codesGone],
  ["receivers", 300],
  ["tookOff", 300],
] as const;

/** What a stolen computer that is still in writes into its own row instead of the truth. */
export interface Lies {
  readonly keys?: (keys: ConnectLibraryKeyFile) => ConnectLibraryKeyFile;
  /** Keys beside the true ones in its ring. */
  readonly ring?: ReadonlyArray<string>;
}

/** What a service that lies keeps from one computer. */
export interface Withheld {
  readonly files?: (stored: StoredFile) => boolean;
  /** How many entries of the list it is shown. */
  readonly entries?: number;
  /** Another file in the place of the one that is there. */
  readonly instead?: (stored: StoredFile) => StoredFile | undefined;
}

export class Computer {
  readonly name: string;
  readonly publicKey: string;
  list: LibraryList;
  own: string;
  knows = new Set<string>();
  read: ReadonlyMap<string, LibraryExtent> = new Map();
  readonly keys = new Set<string>();
  readonly service: Service;
  /** Everything it was ever handed, by row and number: it keeps the first it had. */
  readonly cache = new Map<string, Map<number, StoredFile>>();
  row: string | undefined;
  statement = 0;
  #lockKey = "";
  #before: LibraryStanding | undefined;
  /** Every receiving key it had, whose seals it can open. */
  readonly #receiving = new Set<string>();
  readonly #codes = new Set<string>();
  #made = 0;

  constructor(service: Service, name: string, list: SignedList, own: string) {
    this.service = service;
    this.name = name;
    this.publicKey = name;
    this.list = list.read();
    this.own = own;
  }

  #next(what: string): string {
    this.#made += 1;
    return `${this.name}-${what}-${String(this.#made)}`;
  }

  /**
   * The person lost every computer and types the code on this one. Answers
   * which computers they have to be asked about, or nothing for a code that no
   * file was made with. `beginRow` then brings along what was found.
   */
  recover(
    code: string,
    hadAfterwards: ReadonlySet<string> = new Set(),
  ): ReadonlyArray<LibraryQuestion> | undefined {
    this.fetch();
    this.#codes.add(`${code}-receives`);
    for (;;) {
      const lists = [...this.service.lists.values()].map((list) => list.read());
      const found = libraryByCode({ signs: code, lists, rows: this.#rows(), hadAfterwards });
      if (found === undefined) return undefined;
      if (this.#takeKeys(found.standing, () => true)) continue;
      this.#before = found.standing;
      for (const entry of found.standing.knows) this.knows.add(entry);
      return found.asks;
    }
  }

  /** Whether a code that stands would bring back what this one has. */
  isReachedBy(code: string): boolean {
    const lists = [...this.service.lists.values()].map((list) => list.read());
    // A file that the service lost helps nobody who begins from the code.
    const rows = this.#rows(
      ({ file, row }) => this.service.rows.get(row)?.has(file.number) === true,
    );
    return libraryCodeReaches({ held: { ...this.held(), rows }, lists, signs: code });
  }

  /** Takes the keys that it is given in files that count, and says whether there was a new one. */
  #takeKeys({ rows }: LibraryStanding, mayTake: (file: LibraryFile) => boolean): boolean {
    let more = false;
    const named = libraryLockKeysNamed(this.#rows());
    for (const [row, { counts }] of rows) {
      for (const file of counts) {
        if (file.holds.kind !== "keys" || !mayTake(file)) continue;
        const rings = this.cache.get(row)?.get(file.number)?.rings;
        for (const to of [...this.#receiving, ...this.#codes]) {
          for (const key of rings?.get(to) ?? []) {
            if (this.keys.has(key) || !named.has(key)) continue;
            this.keys.add(key);
            more = true;
          }
        }
      }
    }
    return more;
  }

  /** Turns the library on, or begins again after its data was put back from a backup. */
  beginRow(code?: string, lies?: Lies): void {
    this.statement += 1;
    this.row = this.#next("row");
    this.#receiving.add(`${this.row}-receives`);
    this.writeKeyFile({
      ...(code === undefined ? {} : { code }),
      ...(lies === undefined ? {} : { lies }),
    });
  }

  held(): LibraryHeld {
    return {
      list: this.list,
      earlier: [...this.service.lists.values()].flatMap((list) => {
        const read = list.read();
        return read.id === this.list.id ? [] : [read];
      }),
      own: this.own,
      knows: this.knows,
      rows: this.#rows(),
      read: this.read,
    };
  }

  #rows(isThere: (stored: StoredFile) => boolean = () => true): ReadonlyArray<LibraryRow> {
    const lists = [...this.service.lists.values()].map((list) => list.read());
    return [...this.cache].flatMap(([row, all]) => {
      const stored = new Map([...all].filter(([, one]) => isThere(one)));
      const files = new Map<number, LibraryFile>();
      const shut = new Map<number, "no-key" | "broken">();
      const locks = new Set([...stored.values()].flatMap(({ locked }) => locked ?? []));
      for (const [number, { broken, file, locked }] of stored) {
        if (broken === true) shut.set(number, "broken");
        else if (locked !== undefined && !this.keys.has(locked)) shut.set(number, "no-key");
        else files.set(number, file);
      }
      return libraryRowOf({ row, lists, files, shut, locks }) ?? [];
    });
  }

  /** Fetches, opens what it can and works out what counts. */
  fetch(withheld: Withheld = {}): void {
    const { service } = this;
    const counted = new Set(
      [...libraryStanding(this.held()).rows.values()].flatMap((each) =>
        each.counts.map(({ digest }) => digest),
      ),
    );
    const counts = ({ file }: StoredFile) => counted.has(file.digest);
    const list = service.lists.get(this.list.id);
    if (list !== undefined) {
      const shown = Math.min(withheld.entries ?? Infinity, list.entries.length);
      if (shown > this.list.digests.length) this.list = list.read(shown);
    }
    for (const [row, stored] of service.rows) {
      const cached = this.cache.get(row) ?? new Map<number, StoredFile>();
      this.cache.set(row, cached);
      for (const [number, one] of stored) {
        if (withheld.files?.(one) === true) continue;
        const shown = withheld.instead?.(one) ?? one;
        const had = cached.get(number);
        // It keeps what it had, unless that is not a file the row counts.
        if (had === undefined || (had.file.digest !== shown.file.digest && !counts(had))) {
          cached.set(number, shown);
        }
      }
    }
  }

  /** Works out what counts, and takes the keys it is given, until neither changes. */
  stand(): LibraryStanding {
    for (;;) {
      const standing = libraryStanding(this.held());
      for (const entry of standing.knows) this.knows.add(entry);
      // A key is taken only with the list as far as the file names it.
      const more = this.#takeKeys(
        standing,
        ({ list }) => list.id !== this.list.id || libraryListPoint(this.list, list) === "held",
      );
      if (more) continue;
      this.read = libraryProgress(this.read, standing);
      return standing;
    }
  }

  #point(): ConnectLibraryListPoint {
    const { digests, id } = this.list;
    return { id, entries: digests.length, last: digests.at(-1) ?? LIBRARY_FIRST };
  }

  #place(): { readonly number: number; readonly previous: string } {
    const own = this.cache.get(this.row ?? "") ?? new Map<number, StoredFile>();
    const last = Math.max(0, ...own.keys());
    return { number: last + 1, previous: own.get(last)?.file.digest ?? LIBRARY_FIRST };
  }

  /** Its newest key file by this acceptance, and which keys that one hands on. */
  #newest():
    | { readonly keys: ConnectLibraryKeyFile; readonly ring: ReadonlySet<string> }
    | undefined {
    const own = [...(this.cache.get(this.row ?? "")?.values() ?? [])];
    const { file, ring } = own.findLast(({ file: { holds } }) => holds.kind === "keys") ?? {};
    return file?.holds.kind === "keys" && ring !== undefined
      ? { keys: file.holds.keys, ring }
      : undefined;
  }

  #lastKeys(): LibraryPoint {
    const own = [...(this.cache.get(this.row ?? "")?.values() ?? [])].map(({ file }) => file);
    return libraryExtentOf(own).keys;
  }

  #send(stored: StoredFile): void {
    const own = this.cache.get(stored.row) ?? new Map<number, StoredFile>();
    this.cache.set(stored.row, own.set(stored.file.number, stored));
    this.service.put(stored);
  }

  plan(ends?: ReadonlyArray<LibraryExtent & { readonly row: string }>) {
    const standing = this.stand();
    const newest = this.#newest();
    return planLibraryKeyFile({
      held: this.held(),
      standing,
      lockKeys: this.keys,
      ...(newest === undefined ? {} : { newest }),
      ...(ends === undefined ? {} : { ends }),
      ...(this.#before === undefined ? {} : { earlier: this.#before }),
    });
  }

  /** Writes a key file when one is due, or whenever it has something of its own to say. */
  writeKeyFile(
    say: {
      readonly ends?: ReadonlyArray<LibraryExtent & { readonly row: string }>;
      readonly leaving?: true;
      readonly code?: string;
      readonly newCode?: string;
      readonly lies?: Lies;
    } = {},
  ): void {
    const { row } = this;
    if (row === undefined) return;
    const planned = this.plan(say.ends);
    if (planned === undefined && Object.keys(say).length === 0) return;
    const plan = planned ?? this.#again();
    if (plan === undefined) return;
    const place = this.#place();
    const replaced =
      say.newCode === undefined
        ? []
        : plan.codes.map(({ signs }) => ({ signs, why: "replaced" as const }));
    if (plan.lockKey === "new" || (say.newCode !== undefined && plan.codes.length > 0)) {
      this.#lockKey = this.#next("lock");
      this.keys.add(this.#lockKey);
    }
    const ring = new Set([this.#lockKey, ...plan.ring]);
    const codes: LibraryCode[] =
      say.newCode === undefined
        ? [...plan.codes]
        : [
            {
              signs: say.newCode,
              receives: `${say.newCode}-receives`,
              made: { row, number: place.number },
            },
          ];
    const told = {
      format: "octant.library-key-file/1",
      row,
      ...place,
      previousKeys: this.#lastKeys(),
      list: this.#point(),
      statement: {
        entry: this.own,
        number: this.statement,
        writingKey: `${row}-writes`,
        receivingKey: `${row}-receives`,
        signature: "",
      },
      lockKey: this.#lockKey,
      ring: "",
      receivers: plan.receivers.map((each) => ({ ...each, sealedBy: "", sealed: "" })),
      knows: plan.knows,
      stopped: plan.stopped,
      tookOff: plan.tookOff,
      ...(say.leaving === undefined ? {} : { leaving: say.leaving }),
      codes: codes.map((each) => ({ ...each, sealedBy: "", sealed: "" })),
      codesGone: [...plan.codesGone, ...replaced],
    } as unknown as ConnectLibraryKeyFile;
    const keys = say.lies?.keys?.(told) ?? told;
    for (const [what, most] of LIMITS) {
      if (keys[what].length > most) throw new Error(`Nobody can write so many ${what}.`);
    }
    const handed = new Set([...ring, ...(say.lies?.ring ?? [])]);
    if (handed.size > CONNECT_LIBRARY_MOST.lockKeys) throw new Error("The ring is too large.");
    const rings = new Map<string, ReadonlySet<string>>([
      ...plan.receivers.flatMap(({ entry, receivingKey }) =>
        keys.receivers.some((each) => each.entry === entry)
          ? [[receivingKey, handed] as const]
          : [],
      ),
      ...codes.map(({ receives }) => [receives, handed] as const),
    ]);
    const code = say.code ?? say.newCode;
    if (code !== undefined) this.#codes.add(`${code}-receives`);
    this.#send({
      row,
      ring,
      rings,
      file: {
        number: place.number,
        previous: keys.previous,
        digest: digestOf(keys),
        list: keys.list,
        holds: { kind: "keys", keys, ...(code === undefined ? {} : { code }) },
      },
    });
    this.#before = undefined;
  }

  /** What its newest key file says, to say once more with something added. */
  #again(): LibraryKeyFilePlan | undefined {
    const plan = planLibraryKeyFile({
      held: this.held(),
      standing: this.stand(),
      lockKeys: this.keys,
    });
    return plan === undefined ? undefined : { ...plan, lockKey: "same" };
  }

  /** Reads all there is and says what it has to; `now` leaves out what may wait an hour. */
  sync(withheld: Withheld = {}): void {
    this.fetch(withheld);
    this.stand();
    if (this.row === undefined) return;
    this.#handBack();
    for (let round = 0; round < 4 && this.plan() !== undefined; round += 1) this.writeKeyFile();
  }

  /** Files that count and that the service lost, before anything new. */
  #handBack(): void {
    const standing = this.stand();
    const isDeleted = libraryDeleted(standing);
    for (const [row, { counts }] of standing.rows) {
      for (const file of counts) {
        const stored = this.cache.get(row)?.get(file.number);
        if (stored !== undefined && !isDeleted(row, file)) this.service.put(stored);
      }
    }
  }

  waitsFor(): "list" | "key-file" | undefined {
    return libraryMustWaitFor({ standing: this.stand(), plan: this.plan() });
  }

  #seen() {
    return librarySeenOf({ held: this.held(), standing: this.stand(), row: this.row ?? "" });
  }

  /** Sends one change, unless it has to wait. Answers where it went. */
  write(text: string): LibraryFile | undefined {
    if (this.row === undefined || this.waitsFor() !== undefined) return undefined;
    return this.#lock({ kind: "change", seen: this.#seen() }, text);
  }

  /** Deletes for good: a note first, and then the service drops the files. */
  deleteForGood(files: ReadonlyArray<{ readonly row: string; readonly file: LibraryFile }>): void {
    if (this.row === undefined || files.length === 0 || this.waitsFor() !== undefined) return;
    const gone = files.map(({ file: { digest, number, previous }, row }) => ({
      row,
      number,
      digest,
      previous,
    }));
    this.#lock({ kind: "note", seen: this.#seen(), gone }, "note");
    for (const { row, ...file } of gone) this.service.drop(row, file);
  }

  /** A locked file that says what it likes, whether or not it has to wait. */
  lockLies(holds: LibraryFile["holds"], list?: ConnectLibraryListPoint, previous?: string): void {
    if (this.row === undefined || this.#lockKey === "") return;
    this.#lock(holds, "lies", list, previous);
  }

  #lock(
    holds: LibraryFile["holds"],
    text: string,
    list = this.#point(),
    previous = this.#place().previous,
  ): LibraryFile {
    const row = this.row ?? "";
    const place = { ...this.#place(), previous };
    const file = { ...place, list, holds, digest: digestOf([row, place, list, holds, text]) };
    this.#send({ row, file, locked: this.#lockKey });
    return file;
  }

  /** The first half of taking another off: the end in its own row. Stopping here changes nothing. */
  setEnd(entry: string): boolean {
    const acceptance = this.list.computers.get(entry);
    if (acceptance === undefined || this.row === undefined) return false;
    const standing = this.stand();
    const found = libraryEndsOf({
      held: this.held(),
      standing,
      lockKeys: this.keys,
      acceptance,
    });
    if (found === undefined) return false;
    this.writeKeyFile({ ends: found.ends });
    return true;
  }

  /** The other half: off the list, which the service then shows. */
  takeOff(entry: string): void {
    const acceptance = this.list.computers.get(entry);
    const list = this.service.lists.get(this.list.id);
    if (acceptance === undefined || list === undefined) return;
    list.remove(acceptance.publicKey, this.publicKey);
    this.fetch();
  }

  makeCode(code: string): void {
    this.writeKeyFile({ newCode: code });
  }

  /** Goes on on another list, and brings what it has along. */
  moveTo(list: SignedList, own: string): void {
    this.#before = this.stand();
    this.knows = new Set([...this.knows, own]);
    this.list = list.read();
    this.own = own;
    this.statement = 0;
    if (this.row !== undefined) this.beginRow();
  }

  /** Every lock key it could get out of what the service holds, were it handed all of it. */
  couldOpenWith(codes: "with its codes" | "without its codes"): ReadonlySet<string> {
    const keys = new Set(this.keys);
    const has = [...this.#receiving, ...(codes === "with its codes" ? this.#codes : [])];
    for (const to of has) for (const key of this.service.sealedTo(to)) keys.add(key);
    return keys;
  }

  /**
   * What counts for it, as text two computers can compare. Files deleted for
   * good are left out, since one may still have them and another never had.
   */
  library(leavesOut?: (row: string, number: number) => boolean): ReadonlyMap<string, string> {
    const { dropped } = this.service;
    return new Map(
      [...this.stand().rows]
        .flatMap(([row, { counts, reach }]) => {
          const kept = counts.filter(
            ({ digest, number }) =>
              !dropped.has(digest) && (reach.kind === "whole" || leavesOut?.(row, number) !== true),
          );
          // How far a reading goes is what counts, and an end is a place of its own.
          const to = reach.kind === "end" ? String(reach.to.number) : "";
          const text = [reach.kind, to, ...kept.map(({ digest }) => digest)].join(" ");
          return kept.length === 0 ? [] : [[row, text] as const];
        })
        .sort(([one], [other]) => (one < other ? -1 : 1)),
    );
  }
}
