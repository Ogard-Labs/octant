// Whole lives of an artifact library, step by step in an order that a number
// picks: accepting, writing, deleting, taking off, starting the list over, and a
// service that loses files, holds them back or swaps in what a thief signed.

import type { ConnectLibraryKeyFile } from "@octant/contracts/connect-library";
import type { ReplicaInstanceId } from "@octant/contracts/replica-entry";
import {
  Computer,
  digestOf,
  memberOf,
  numbersFrom,
  Service,
  SignedList,
  type StoredFile,
  type Withheld,
} from "./connectLibrary.test-support";
import { libraryStretchesOf, type LibraryRowStanding } from "./connectLibraryRows";
import type { LibraryStanding } from "./connectLibraryStanding";

/** One person's computers. */
export class Home {
  readonly service = new Service();
  list = new SignedList();
  readonly computers: Computer[] = [];

  constructor(first = "a") {
    const own = this.list.start(first);
    this.service.startList(this.list);
    this.computers.push(new Computer(this.service, first, this.list, own));
  }
  get(name: string): Computer {
    const found = this.computers.find((each) => each.name === name);
    if (found === undefined) throw new Error(`Nobody is called ${name}.`);
    return found;
  }
  /** Accepted on `by`. With eight digits the two know each other from then on. */
  accept(name: string, by: string, digits: 6 | 8 = 8): Computer {
    const on = this.get(by);
    const own = this.list.accept(name, by);
    const computer = new Computer(this.service, name, this.list, own);
    on.fetch();
    if (digits === 8) {
      on.knows.add(own);
      computer.knows.add(on.own);
    }
    this.computers.push(computer);
    return computer;
  }
  /** Accepted again, on a list that was started over. */
  acceptAgain(name: string, by: string): void {
    const on = this.get(by);
    const own = this.list.accept(name, by);
    on.fetch();
    on.knows.add(own);
    const computer = this.get(name);
    computer.knows.add(on.own);
    computer.moveTo(this.list, own);
  }
  startOver(name: string): void {
    this.list = new SignedList(`list ${String(this.service.lists.size + 1)}`);
    const own = this.list.start(name);
    this.service.startList(this.list);
    this.get(name).moveTo(this.list, own);
  }
  isIn({ own }: Computer): boolean {
    const acceptance = this.list.read().computers.get(own);
    return acceptance !== undefined && acceptance.off === undefined;
  }
  sync(...names: ReadonlyArray<string>): void {
    for (const name of names) this.get(name).sync();
  }
  settle(computers: ReadonlyArray<Computer> = this.computers): void {
    for (let round = 0; round < 6; round += 1) for (const each of computers) each.sync();
  }
}

/** Three computers that know each other and have the library: b and c came in on a. */
export function three(): Home {
  const home = new Home();
  home.accept("b", "a");
  home.accept("c", "a");
  for (const each of home.computers) each.beginRow();
  home.settle();
  return home;
}

interface Written {
  readonly by: Computer;
  readonly locked: string;
  /** Which computers were not in, as far as its writer could tell. */
  readonly out: ReadonlySet<Computer>;
  /** The codes that its writer knew to be gone. */
  readonly codesGone: ReadonlySet<string>;
}

/** An end that a computer set in a row, and all that it then counted of that row. */
interface Ended {
  readonly row: string;
  readonly by: Computer;
  /** The acceptance that it had then. The end is of that one, and holds if that one took the other off. */
  readonly own: string;
  /** The key file that says so. */
  readonly file: string;
  readonly counted: ReadonlyMap<number, string>;
  /** What it had read of that row up to there and did not count any more. */
  readonly lost: ReadonlyArray<number>;
}

interface Life {
  readonly home: Home;
  readonly steps: string[];
  readonly written: Written[];
  /** Who is out now, and since which file. */
  readonly out: Map<Computer, number>;
  /** Taken off by another, so whoever has it may be a thief. */
  readonly thieves: Set<Computer>;
  readonly forged: Set<string>;
  readonly ended: Ended[];
  /** What a computer sent after another had set its end and taken it off, and that end. */
  readonly late: Map<string, Ended>;
  /** One that was stolen and is still in, once it was. */
  stolen: Computer | undefined;
  /** What honest computers had read of each row while they were in. */
  readonly known: Map<Computer, Map<string, Map<string, number>>>;
}

/** What a thief with the writing key of a computer that is off signs in the place of a real file. */
function forge(life: Life, stored: StoredFile, newest: StoredFile | undefined): StoredFile {
  const { file, row } = stored;
  const digest = digestOf(["forged", row, file.number]);
  life.forged.add(digest);
  const lie = { row: `${row}-false`, number: 1, digest: digestOf("false") };
  if (newest?.file.holds.kind !== "keys") {
    return { ...stored, file: { ...file, digest, holds: { kind: "change", seen: [lie] } } };
  }
  const knows = [...newest.file.holds.keys.knows, digestOf("accomplice")];
  const stopped = [...life.home.service.rows.keys()].map((each) => ({
    ...lie,
    row: each as ReplicaInstanceId,
    keys: { number: 1, digest: lie.digest },
    kind: "end" as const,
  }));
  const keys = { ...newest.file.holds.keys, knows, stopped, previous: file.previous };
  return { ...newest, row, file: { ...file, digest, holds: { kind: "keys", keys } } };
}

/** Whatever a stolen computer can write about anything, as long as it is in. */
function tellLies(life: Life, thief: Computer, pick: (below: number) => number): void {
  const { home } = life;
  const { service } = home;
  thief.fetch();
  const one = <T>(all: ReadonlyArray<T>): T | undefined => all[pick(all.length || 1)];
  const junk = () => digestOf(["junk", thief.name, pick(1_000_000)]);
  const rows = [...service.rows];
  const point = () => {
    const [row, files] = one(rows) ?? ["", new Map<number, StoredFile>()];
    const real = one([...files.values()])?.file;
    const number = [0, 1, real?.number ?? 1, 999][pick(4)] ?? 0;
    // Now and then a true digest, which then is said of the wrong place.
    const digest = pick(3) === 0 ? (real?.digest ?? junk()) : junk();
    return { row: row as ReplicaInstanceId, number, digest };
  };
  /** Now and then it signs that something else came before, where its newest file was. */
  const otherBefore = (): string | undefined => {
    if (pick(4) > 0) return undefined;
    const own = service.rows.get(thief.row ?? "");
    if (pick(4) > 0 && (own?.size ?? 0) > 1) own?.delete(Math.max(...own.keys()));
    return junk();
  };
  const some = <T>(make: () => T): ReadonlyArray<T> => Array.from({ length: pick(5) }, make);
  const list = pick(4) === 0 ? { entries: 1000, last: junk() } : {};
  if (pick(3) === 0) {
    const kind = pick(2);
    const points = some(point).filter(({ number }) => number > 0);
    const truth = thief.held().list;
    const at = { id: truth.id, entries: truth.digests.length, last: truth.digests.at(-1) ?? "" };
    if (kind === 0) {
      thief.lockLies({ kind: "change", seen: points }, { ...at, ...list }, otherBefore());
      return;
    }
    // It may delete whatever it likes. A digest is made of what came before a file
    // too, so what it says of that is true, or else said of a file that never was.
    const gone = points.flatMap(({ row }) => {
      const stored = one([...(service.rows.get(row)?.values() ?? [])]);
      if (stored === undefined || stored.locked === undefined) return [];
      const { digest, number, previous } = stored.file;
      if (pick(2) === 0) {
        service.drop(row, stored.file);
        return [{ row, number, digest, previous }];
      }
      service.rows.get(row)?.delete(number);
      return [{ row, number, digest: junk(), previous }];
    });
    const more = points.map(({ number, row }) => ({
      row,
      number,
      digest: junk(),
      previous: junk(),
    }));
    const seen =
      pick(2) === 0 ? [] : more.map(({ digest, number, row }) => ({ row, number, digest }));
    if (points.length > 0) thief.lockLies({ kind: "note", seen, gone: [...gone, ...more] });
    return;
  }
  if (pick(6) === 0) {
    // One row more, with a key that it gives to nobody, and back to the one it had.
    const { row } = thief;
    thief.beginRow();
    thief.row = pick(2) === 0 ? row : thief.row;
  }
  const codes = home.computers.flatMap((each) => [...each.stand().codesGone.keys()]);
  const stopped = () => {
    const [to, keys] = [point(), point()];
    const kind = pick(2) === 0 ? ("end" as const) : ("reading" as const);
    return { ...to, keys: { number: keys.number, digest: keys.digest }, kind };
  };
  thief.writeKeyFile({
    ...(pick(12) === 0 ? { newCode: `code-t${String(pick(1_000_000))}` } : {}),
    ...(pick(12) === 0 ? { leaving: true as const } : {}),
    lies: {
      ring: some(junk),
      keys: (keys) => {
        const said = [...(pick(2) === 0 ? [] : keys.stopped), ...some(stopped)];
        const own = one([...(thief.cache.get(thief.row ?? "")?.values() ?? [])])?.file;
        const keysBefore =
          own === undefined || own.number >= keys.number || pick(2) === 0
            ? { number: pick(keys.number), digest: junk() }
            : { number: own.number, digest: own.digest };
        return {
          ...keys,
          previous: otherBefore() ?? keys.previous,
          previousKeys: pick(3) === 0 ? keysBefore : keys.previousKeys,
          list: { ...keys.list, ...list },
          knows: [...(pick(3) === 0 ? [] : keys.knows), ...some(junk), ...home.list.digests],
          stopped: said,
          tookOff: [...keys.tookOff, ...some(() => one(home.list.digests) ?? "")],
          codesGone: [
            ...keys.codesGone,
            ...some(() => ({ signs: one(codes) ?? junk(), why: "used" as const })),
          ],
          receivers: pick(3) === 0 ? [] : keys.receivers,
        } as ConnectLibraryKeyFile;
      },
    },
  });
}

/** Sets the end of another's rows, and keeps what it then had of them. */
function endRows(life: Life, each: Computer, other: Computer): ReadonlyArray<Ended> {
  const { ended, forged, home, known } = life;
  learn(life, each);
  if (!each.setEnd(other.own)) return [];
  const { file } = [...(each.cache.get(each.row ?? "")?.values() ?? [])].at(-1) ?? {};
  if (file?.holds.kind !== "keys") return [];
  const theirs = new Set(
    each.held().rows.flatMap((row) => (row.entry === other.own ? row.row : [])),
  );
  const { rows } = each.stand();
  const ends = [...theirs].map((row): Ended => {
    const tops = file.holds.kind === "keys" ? file.holds.keys.stopped : [];
    const top = Math.max(0, ...tops.flatMap((stop) => (stop.row === row ? stop.number : [])));
    const counts = (rows.get(row)?.counts ?? []).filter(({ number }) => number <= top);
    const counted = new Map(counts.map(({ digest, number }) => [number, digest]));
    const lost = [...(known.get(each)?.get(row) ?? [])].flatMap(([digest, number]) => {
      const isGone = home.service.dropped.has(digest) || forged.has(digest);
      return number > top || isGone || counted.get(number) === digest ? [] : [number];
    });
    return { row, by: each, own: each.own, file: file.digest, counted, lost };
  });
  ended.push(...ends);
  return ends;
}

export function live(seed: number, lies: boolean, hasThief = false): Life {
  const pick = numbersFrom(seed);
  const one = <T>(all: ReadonlyArray<T>): T | undefined => all[pick(all.length || 1)];
  const home = new Home();
  home.get("a").beginRow();
  const life: Life = {
    home,
    steps: [],
    written: [],
    out: new Map(),
    thieves: new Set(),
    forged: new Set(),
    ended: [],
    late: new Map(),
    stolen: undefined,
    known: new Map(),
  };
  const { out, steps, thieves, written } = life;
  let made = 1;

  const goes = (each: Computer) => out.set(each, written.length);
  /** Now and then it keeps some of a row or the end of the list from a computer, or swaps files. */
  const withheld = (): Withheld => {
    if (!lies || pick(3) > 0) return {};
    const hidden = one([...home.service.rows.keys()]);
    const odd = pick(2);
    const thief = pick(2) === 0 ? one([...thieves]) : undefined;
    const theirs = thief?.cache.get(thief.row ?? "");
    const newest = [...(theirs?.values() ?? [])].findLast(
      ({ file }) => file.holds.kind === "keys" && pick(2) === 0,
    );
    return {
      entries: Math.max(1, home.list.entries.length - pick(3)),
      files: ({ file, row }) => row === hidden && (odd === 0 || file.number % 2 === 0),
      instead: (stored) =>
        thief !== undefined && stored.row === thief.row && stored.file.number % 3 !== odd
          ? forge(life, stored, newest)
          : undefined,
    };
  };
  const write = (each: Computer) => {
    const file = each.write(`${each.name} ${String(steps.length)}`);
    if (file === undefined) return undefined;
    const { locked = "" } = each.cache.get(each.row ?? "")?.get(file.number) ?? {};
    // One that is not on this list at all is out when it was on another, and new otherwise.
    const isOut = ({ list, own }: Computer) => {
      const acceptance = each.list.computers.get(own);
      return acceptance === undefined ? list.id !== each.list.id : acceptance.off !== undefined;
    };
    written.push({
      by: each,
      locked,
      out: new Set(home.computers.filter(isOut)),
      codesGone: new Set(each.stand().codesGone.keys()),
    });
    return file;
  };
  const takeOff = (each: Computer, other: Computer) => {
    // Whoever takes one off reads the list and the rows first.
    each.sync(withheld());
    const acceptance = each.list.computers.get(other.own);
    if (acceptance === undefined || acceptance.off !== undefined) return;
    const ends = endRows(life, each, other);
    if (pick(5) === 0) return;
    each.takeOff(other.own);
    goes(other);
    thieves.add(other);
    // The service may let it go on as if nothing had happened.
    for (let more = lies ? pick(4) : 0; more > 0; more -= 1) {
      other.sync({ entries: other.list.digests.length });
      const file = write(other);
      // A row that the service had kept from whoever took it off has no end.
      const end = ends.find(({ row }) => row === other.row);
      if (end !== undefined && file !== undefined) life.late.set(file.digest, end);
    }
    if (pick(3) > 0) each.sync();
  };

  let acted: Computer | undefined;
  for (let step = 0; step < 70; step += 1) {
    if (acted !== undefined) learn(life, acted);
    const inside = home.computers.filter((each) => home.isIn(each));
    const each = one(inside);
    if (each === undefined) break;
    acted = each;
    const other = one(inside.filter((candidate) => candidate !== each));
    if (hasThief && step > 15 && life.stolen === undefined && each.row !== undefined) {
      if (inside.length > 1 && pick(8) === 0) life.stolen = each;
    }
    if (each === life.stolen && pick(3) > 0) {
      steps.push(`${each.name} lies`);
      tellLies(life, each, pick);
      continue;
    }
    const what = pick(24);
    steps.push(`${each.name} ${String(what)}`);
    if (what < 6) each.sync(withheld());
    else if (what < 11) write(each);
    else if (what < 13 && home.computers.length < 9) {
      const next = home.accept(`n${String((made += 1))}`, each.name, pick(8) === 0 ? 6 : 8);
      if (pick(4) > 0) next.beginRow();
    } else if (what === 13 && each.row === undefined) each.beginRow();
    // Its data was put back from a backup, so it begins again.
    else if (what === 14 && each.row !== undefined) each.beginRow();
    else if (what === 15) {
      const files = [...each.stand().rows].flatMap(([row, { counts }]) =>
        counts.flatMap((file) => (file.holds.kind === "change" ? [{ row, file }] : [])),
      );
      const file = one(files);
      if (file !== undefined) each.deleteForGood([file]);
    } else if (what === 16 && each.row !== undefined) each.makeCode(`code-${String((made += 1))}`);
    else if (what < 19 && what > 16 && other !== undefined && inside.length > 2) {
      takeOff(each, other);
    } else if (what === 19 && inside.length > 2) {
      // It goes itself.
      each.sync(withheld());
      each.writeKeyFile({ leaving: true });
      each.takeOff(each.own);
      goes(each);
    } else if (what === 20 && pick(3) === 0) {
      for (const left of inside) if (left !== each) goes(left);
      home.startOver(each.name);
    } else if (what === 21 || what === 22) {
      // One that was left behind, or that went itself, comes back.
      const back = one([...out.keys()].filter((gone) => !thieves.has(gone)));
      if (back === undefined) continue;
      home.acceptAgain(back.name, each.name);
      out.delete(back);
    } else if (what === 23 && pick(2) === 0) home.service.putBack(pick);
  }
  return life;
}

/** What an honest computer that is in has read by now. */
function learn({ home, known, stolen }: Life, each: Computer): void {
  if (each === stolen || each.row === undefined || !home.isIn(each)) return;
  const rows = known.get(each) ?? new Map<string, Map<string, number>>();
  known.set(each, rows);
  for (const [row, { counts }] of each.stand().rows) {
    const files = rows.get(row) ?? new Map<string, number>();
    rows.set(row, files);
    for (const { digest, number } of counts) files.set(digest, number);
  }
}

/** The acceptance that a row was begun by. */
function entryOf(home: Home, row: string): string {
  const stored = [...(home.service.rows.get(row)?.values() ?? [])];
  const first = stored.find(({ file: { holds } }) => holds.kind === "keys")?.file.holds;
  return first?.kind === "keys" ? first.keys.statement.entry : "";
}

function offOf(home: Home, entry: string) {
  const lists = [...home.service.lists.values()].map((list) => list.read());
  return lists.flatMap(({ computers }) => computers.get(entry)?.off ?? [])[0];
}

/** Whether an acceptance, of whatever list, is one of the computer that was stolen. */
function isOf(home: Home, entry: string, stolen: Computer | undefined): boolean {
  if (stolen === undefined) return false;
  const lists = [...home.service.lists.values()].map((list) => list.read());
  return lists.some(({ computers }) => computers.get(entry)?.publicKey === stolen.publicKey);
}

/** Whether a computer that was stolen took off the one that a row is of. It may say what it likes of that end. */
const isEndedBy = (home: Home, row: string, stolen: Computer | undefined): boolean =>
  isOf(home, offOf(home, entryOf(home, row))?.by ?? "", stolen);

/** Who may have ended a row, and where they did, by what the lists and the files really say. */
function endsOf(home: Home, row: string): ReadonlySet<number> {
  const stored = [...(home.service.rows.get(row)?.values() ?? [])].map(({ file }) => file);
  const entry = entryOf(home, row);
  const off = offOf(home, entry);
  if (off?.by === entry) {
    return new Set(
      stored.flatMap(({ holds, number }) =>
        holds.kind === "keys" && holds.keys.leaving === true ? [number] : [],
      ),
    );
  }
  return new Set(
    [...home.service.rows.values()].flatMap((files) =>
      [...files.values()].flatMap(({ file: { holds } }) =>
        holds.kind === "keys" && holds.keys.statement.entry === off?.by
          ? holds.keys.stopped.flatMap((stop) =>
              stop.row === row && stop.kind === "end" ? [stop.number] : [],
            )
          : [],
      ),
    ),
  );
}

/** Whether an end counts for one computer: it knows who set it, and the key file that says so counts. */
const isTold = ({ knows, rows }: LibraryStanding, { file, own }: Ended): boolean =>
  knows.has(own) &&
  [...rows.values()].some(({ counts }) => counts.some(({ digest }) => digest === file));

/** Which places of which rows. */
type Places = (row: string, number: number) => boolean;

/**
 * Where rows that have stopped may have lost what they had. A file is lost for
 * good that nobody who is left had, and it was perhaps all that spoke for the
 * files before it, and for files in other rows. An end names more of its row
 * than its last file, so from the next one that it names on nothing is lost.
 */
function cutOf(
  { ended, forged, home }: Life,
  inside: ReadonlyArray<Computer>,
  unsure: ReadonlySet<string>,
): Places {
  const { dropped, rows: stored } = home.service;
  const standing = inside.map((each) => each.stand().rows);
  const named = new Map<string, ReadonlySet<number>>();
  /** The last place of each row where a file ever was. */
  const last = new Map<string, number>();
  const cut = new Map<string, Set<number>>();
  const due: string[] = [];
  const lose = (row: string, from: number) => {
    const files = stored.get(row);
    const numbers = cut.get(row) ?? new Set<number>();
    cut.set(row, numbers);
    let number = Math.min(from, last.get(row) ?? 0);
    const had = numbers.size;
    for (; number > 0 && !numbers.has(number); number -= 1) {
      if (files?.has(number) === true && named.get(row)?.has(number) === true) break;
      numbers.add(number);
    }
    if (numbers.size > had) due.push(row);
  };
  /** Files that not everybody counts. */
  const doubted = [...unsure].flatMap((row) => [...(stored.get(row)?.values() ?? [])]);
  for (const [row, files] of stored) {
    const reaches = standing.flatMap((rows) => rows.get(row)?.reach ?? []);
    const ends = reaches.flatMap((reach) =>
      reach.kind === "end"
        ? libraryStretchesOf(reach.to).flatMap(({ keys, number }) => [keys.number, number])
        : [],
    );
    // An end that a stolen computer made up is no place where a file was.
    const real = ends.filter((number) => number < 900);
    if (reaches.length > 0 && reaches.every(({ kind }) => kind === "end")) {
      named.set(row, new Set(real));
    }
    last.set(row, Math.max(0, ...real, ...files.keys()));
    for (let number = last.get(row) ?? 0; number > 0; number -= 1) {
      if (!files.has(number) && !dropped.has(`${row}/${String(number)}`)) lose(row, number);
    }
    // Nobody goes by what stands past an end, such as a note about a deleted file.
    const past = [...files.keys()].filter((number) => number > Math.max(0, ...real));
    if (named.has(row) && past.length > 0) {
      cut.set(row, new Set([...(cut.get(row) ?? []), ...past]));
      due.push(row);
    }
    // Where only some have heard of the end, the others still go by that.
    const first = Math.min(
      ...reaches.flatMap((reach) => (reach.kind === "end" ? reach.to.number : [])),
    );
    doubted.push(...[...files.values()].filter(({ file }) => file.number > first));
  }
  // So what came before a deleted file is lost to some of them, when one of those says that it was.
  for (const { file } of doubted) {
    for (const { number, row } of namedBy(file)) {
      if (dropped.has(`${row}/${String(number)}`)) lose(row, number);
    }
  }
  // Whoever set an end may not have been given all that was there.
  for (const { counted, own, row } of ended) {
    if (offOf(home, entryOf(home, row))?.by !== own) continue;
    const top = Math.max(0, ...counted.keys());
    for (const number of stored.get(row)?.keys() ?? []) {
      if (number < top && !counted.has(number)) lose(row, number);
    }
  }
  // One that somebody forged takes the place of a real one where the next cannot be read.
  for (const [row, { counts, reach }] of standing.flatMap((rows) => [...rows])) {
    if (reach.kind !== "end") continue;
    for (const { digest, number } of counts) if (forged.has(digest)) lose(row, number);
  }
  const whole = new Set(
    standing.flatMap((rows) =>
      [...rows].flatMap(([row, { reach }]) => (reach.kind === "whole" ? [row] : [])),
    ),
  );
  for (let row = due.pop(); row !== undefined; row = due.pop()) {
    if (whole.has(row)) continue;
    for (const { file } of stored.get(row)?.values() ?? []) {
      if (cut.get(row)?.has(file.number) !== true) continue;
      // What an end names of a row needs nobody else to say so, unless it was deleted.
      for (const { number, row } of namedBy(file)) {
        if (!named.has(row) || dropped.has(`${row}/${String(number)}`)) lose(row, number);
      }
    }
  }
  return (row, number) => cut.get(row)?.has(number) === true;
}

/**
 * Whether a row counts a file that somebody signed after it had stopped, though
 * its end fixes what was there. It does so only up from the last place that is
 * lost, or that nobody gave this computer the key to, to the next file that the
 * end names. A key file that is not one of those which the end leads back to is
 * never one of the row.
 */
function takesForged({ forged, home }: Life, row: string, standing: LibraryRowStanding): boolean {
  const { counts, reach } = standing;
  if (reach.kind !== "end") return false;
  const files = new Map(counts.map((file) => [file.number, file]));
  const ends = libraryStretchesOf(reach.to);
  const named = new Set(ends.flatMap(({ keys, number }) => [keys.number, number]));
  const keyFiles = new Set(ends.map(({ keys }) => keys.number));
  let isFixed = false;
  /** The next key file that the end leads back to, as long as each of them is there. */
  let next: number | undefined;
  for (let number = reach.to.number; number > 0; number -= 1) {
    if (named.has(number)) isFixed = true;
    if (keyFiles.has(number)) next = number;
    const { digest, holds } = files.get(number) ?? {};
    if (digest === undefined) {
      if (!home.service.dropped.has(`${row}/${String(number)}`)) isFixed = false;
    } else if (forged.has(digest)) {
      if (isFixed || (holds?.kind === "keys" && next !== undefined)) return true;
    } else if (number === next) isFixed = true;
    if (number !== next) continue;
    next = holds?.kind === "keys" ? holds.keys.previousKeys.number : undefined;
  }
  return false;
}

/**
 * Whether a computer that was stolen before it said again where it had ended a
 * row said something else then. What it says right after the removal stands.
 */
function isMoved({ home, stolen }: Life, { by, counted, own, row }: Ended): boolean {
  if (by !== stolen) return false;
  const { after = 0 } = offOf(home, entryOf(home, row)) ?? {};
  const said = [...home.service.rows.values()].flatMap((files) =>
    [...files.values()].flatMap(({ file: { holds, list, number } }) =>
      holds.kind === "keys" && holds.keys.statement.entry === own && list.entries > after
        ? [{ number, statement: holds.keys.statement.number, stopped: holds.keys.stopped }]
        : [],
    ),
  );
  const [first] = said.sort(
    (one, other) => one.statement - other.statement || one.number - other.number,
  );
  const ends = first?.stopped.filter((stop) => stop.row === row && stop.kind === "end") ?? [];
  const top = Math.max(0, ...counted.keys());
  return ends.length > 0 && Math.max(...ends.map(({ number }) => number)) !== top;
}

/**
 * What the one who set an end had of that row is there for everybody who hears
 * of the end and has the key. Where a file is gone since, or nobody says to this
 * one that it was deleted, that goes on from the next file that the end names.
 */
function troubleEnding(
  life: Life,
  each: Computer,
  unsure: ReadonlySet<string>,
): ReadonlyArray<string> {
  const { ended, forged, home, stolen } = life;
  const standing = each.stand();
  const last = new Map(
    ended.flatMap((end) =>
      end.by !== stolen &&
      !unsure.has(end.row) &&
      offOf(home, entryOf(home, end.row))?.by === end.own &&
      isTold(standing, end)
        ? [[end.row, end] as const]
        : [],
    ),
  );
  return [...last].flatMap(([row, { by, counted, lost: before }]) => {
    const { counts = [], reach } = standing.rows.get(row) ?? {};
    if (reach?.kind !== "end") return [`${each.name} does not know that ${by.name} ended ${row}`];
    const has = new Map(counts.map(({ digest, number }) => [number, digest]));
    const { shut } = each.held().rows.find((one) => one.row === row) ?? {};
    const named = new Set(
      libraryStretchesOf(reach.to).flatMap(({ keys, number }) => [keys.number, number]),
    );
    const lost = before.map(
      (number) => `${by.name} left out ${String(number)} of ${row}, which it had read`,
    );
    let isLed = true;
    for (let number = Math.max(0, ...counted.keys()); number > 0; number -= 1) {
      const digest = counted.get(number);
      const isThere = home.service.rows.get(row)?.has(number) === true;
      const there = has.get(number);
      const isForged = there !== undefined && forged.has(there);
      if (named.has(number) || (there !== undefined && !isForged)) isLed = true;
      const isShut = shut?.get(number) === "no-key";
      if (isShut || isForged || (!isThere && there === undefined)) isLed = false;
      if (digest === undefined || !isLed || forged.has(digest)) continue;
      if (has.get(number) !== digest) {
        lost.push(`${each.name} has not ${String(number)} of ${row}, which ${by.name} ended`);
      }
    }
    return lost;
  });
}

const namedBy = ({ holds }: StoredFile["file"]) =>
  holds.kind === "keys"
    ? holds.keys.stopped
    : [...holds.seen, ...(holds.kind === "note" ? holds.gone : [])];

/** What honest computers had read is still there, and no row ends where nobody could end it. */
function troubleLosing(
  life: Life,
  inside: ReadonlyArray<Computer>,
  unsure: ReadonlySet<string>,
): ReadonlyArray<string> {
  const { forged, home, known } = life;
  return inside.flatMap((each) => {
    const { rows } = each.stand();
    return [...(known.get(each) ?? [])].flatMap(([row, files]) => {
      const { counts = [], reach } = rows.get(row) ?? {};
      if (unsure.has(row)) return [];
      if (reach?.kind === "end") {
        const isTrue = endsOf(home, row).has(reach.to.number);
        return isTrue ? [] : [`${each.name} ends ${row} at ${String(reach.to.number)}`];
      }
      // One that went itself wrote nothing after it said so.
      const to = reach?.kind === "left" ? reach.to.number : Infinity;
      const has = new Set(counts.map(({ digest }) => digest));
      const lost = [...files].filter(
        ([digest, number]) =>
          number <= to &&
          !has.has(digest) &&
          !home.service.dropped.has(digest) &&
          !forged.has(digest),
      );
      return lost.length === 0
        ? []
        : [`${each.name} lost ${String(lost.length)} of ${row}, which it had read`];
    });
  });
}

/** The person loses every computer, and types a code that stood on a new one. */
function troubleRecovering(
  life: Life,
  inside: ReadonlyArray<Computer>,
  unsure: ReadonlySet<string>,
): ReadonlyArray<string> {
  const { forged, home, late, stolen, thieves } = life;
  const holder = inside.find((each) => each.stand().codes.length > 0);
  const code = holder?.stand().codes[0];
  if (holder === undefined || code === undefined) return [];
  const before = holder.stand().rows;
  const reaches = holder.isReachedBy(code.signs);
  const list = new SignedList("after everything was lost");
  const own = list.start("z");
  home.service.startList(list);
  const found = new Computer(home.service, "z", list, own);
  // The person answers what they are asked, and nothing else.
  const theirs = new Set(
    home.computers.filter((each) => !thieves.has(each)).map(({ name }) => memberOf(name)),
  );
  const had = new Set<string>();
  const trouble: string[] = [];
  for (;;) {
    const asks = found.recover(code.signs, had);
    if (asks === undefined) return [`${code.signs} opens nothing`];
    const yes = asks.filter(({ member }) => theirs.has(member) && !had.has(member));
    if (yes.length === 0) break;
    for (const { member } of yes) had.add(member);
  }
  found.beginRow(code.signs);
  found.sync();
  const after = found.stand().rows;
  const isCut = cutOf(life, [found], unsure);
  trouble.push(...troubleEnding(life, found, unsure));
  if (reaches !== found.knows.has(holder.own)) {
    trouble.push(`${holder.name} was wrong about whether ${code.signs} reaches it`);
  }
  for (const [row, { counts, reach }] of reaches ? before : []) {
    const now = after.get(row);
    if (now === undefined && counts.length > 0) {
      trouble.push(`${code.signs} does not find ${row}`);
    }
    // On the way it may learn of an end that this one had not heard of.
    if (unsure.has(row) || (now?.reach.kind === "end" && reach.kind !== "end")) continue;
    if (isEndedBy(home, row, stolen)) continue;
    const has = new Set(now?.counts.map(({ digest }) => digest));
    for (const { digest, number } of counts) {
      if (now?.reach.kind !== "whole" && isCut(row, number)) continue;
      const isGone = home.service.dropped.has(digest) || forged.has(digest);
      if (!has.has(digest) && !isGone) {
        trouble.push(`${code.signs} does not bring back ${String(number)} of ${row}`);
      }
    }
  }
  for (const [row, standing] of after) {
    for (const { digest, number } of standing.counts) {
      const end = late.get(digest);
      if (end !== undefined && isTold(found.stand(), end) && !isMoved(life, end)) {
        trouble.push(`${code.signs} takes ${String(number)} of ${row}, sent after its end`);
      }
    }
    if (takesForged(life, row, standing) && !isEndedBy(home, row, stolen)) {
      trouble.push(`${code.signs} takes a forged file from ${row}`);
    }
  }
  if (found.stand().codes.length > 0) trouble.push(`${code.signs} still stands`);
  return trouble;
}

/** Lives one life, lets everybody read all there is, and says what is not as it should be. */
export function troubleIn(
  seed: number,
  service: "honest" | "lies",
  who: "alone" | "with a thief" = "alone",
): ReadonlyArray<string> {
  const life = live(seed, service === "lies", who === "with a thief");
  const { forged, home, late, out, stolen, thieves, written } = life;
  const inside = home.computers.filter(
    (each) => each !== stolen && home.isIn(each) && each.row !== undefined,
  );
  // From here on the service is honest.
  home.settle(inside);
  if (stolen !== undefined && home.isIn(stolen)) {
    for (const each of inside) learn(life, each);
    // The person finds out, or whoever has it has seen enough.
    const [by] = inside;
    if (by === undefined) return [];
    if (seed % 4 === 0) stolen.takeOff(stolen.own);
    else {
      endRows(life, by, stolen);
      by.takeOff(stolen.own);
    }
    out.set(stolen, written.length);
    thieves.add(stolen);
    home.settle(inside);
  }
  const trouble: string[] = [];
  const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
  // Where no end could be set, a thief and the service together can show one
  // computer a file that nobody else is given. The design says so.
  const unsure = new Set(
    inside.flatMap((each) =>
      [...each.stand().rows].flatMap(([row, { counts, reach }]) =>
        reach.kind === "reading" &&
        [reach.to, ...counts, ...[each.read.get(row) ?? []].flat()].some(({ digest }) =>
          forged.has(digest),
        )
          ? [row]
          : [],
      ),
    ),
  );
  // After it lost some files, somebody may have handed back the wrong one of two.
  for (const [row, stored] of home.service.rows) {
    if ([...stored.values()].some(({ file }) => forged.has(file.digest))) unsure.add(row);
  }
  // What such a row says about the end of another is as unsure as the row itself.
  for (let had = -1; had < unsure.size;) {
    had = unsure.size;
    const by = new Set([...unsure].map((row) => entryOf(home, row)));
    for (const row of home.service.rows.keys()) {
      if (by.has(offOf(home, entryOf(home, row))?.by ?? "")) unsure.add(row);
    }
  }
  const isCut = cutOf(life, inside, unsure);
  const libraryOf = (each: Computer) =>
    [...each.library(isCut)].filter(([row]) => !unsure.has(row) && !isEndedBy(home, row, stolen));
  for (const each of inside) {
    const { codes, rows } = each.stand();
    const waits = each.waitsFor();
    if (waits !== undefined) trouble.push(`${each.name} waits for the ${waits}`);
    for (const [row, standing] of rows) {
      const { counts, reach } = standing;
      if (reach.kind === "waits") trouble.push(`${each.name} waits for the end of ${row}`);
      for (const { digest, number } of counts) {
        const end = late.get(digest);
        if (end !== undefined && isTold(each.stand(), end) && !isMoved(life, end)) {
          trouble.push(`${each.name} takes ${String(number)} of ${row}, sent after its end`);
        }
      }
      if (takesForged(life, row, standing) && !isEndedBy(home, row, stolen)) {
        trouble.push(`${each.name} takes a forged file from ${row}`);
      }
    }
    for (const other of inside) {
      if (!each.knows.has(other.own) || !other.knows.has(each.own)) continue;
      if (!same(libraryOf(each), libraryOf(other))) {
        trouble.push(`${each.name} and ${other.name} have two libraries`);
      }
      if (!same(codes, other.stand().codes)) {
        trouble.push(`${each.name} and ${other.name} have different codes`);
      }
      // Everything the other wrote by this acceptance is there and open.
      const { missing = [], reach } = rows.get(other.row ?? "") ?? {};
      if (reach?.kind !== "whole") trouble.push(`${each.name} has not all of ${other.name}`);
      for (const { from, to } of missing) {
        for (let number = from; number <= to; number += 1) {
          // A deletion whose note was lost with its row looks like a loss, and is said to be one.
          if (!home.service.dropped.has(`${other.row ?? ""}/${String(number)}`)) {
            trouble.push(`${each.name} misses ${String(number)} of ${other.name}`);
          }
        }
      }
    }
  }
  for (const [gone, since] of out) {
    // One that went itself is no thief, so a code that it made may still stand.
    const opens = gone.couldOpenWith(thieves.has(gone) ? "with its codes" : "without its codes");
    // What one thief had when it was still in, another may have from it.
    const others = [...thieves].filter((thief) => forged.size > 0 && thief !== gone);
    for (const { by, locked, out: known } of written.slice(since)) {
      if (others.some(({ keys }) => keys.has(locked))) continue;
      if (by !== gone && known.has(gone) && opens.has(locked)) {
        trouble.push(`${gone.name} can open what ${by.name} locked with ${locked}`);
      }
    }
  }
  for (const { by, codesGone, locked } of written) {
    // A stolen computer gives every key it has to whomever it likes, and may keep from
    // one that has the key from there that a code is gone.
    for (const code of stolen?.keys.has(locked) === true ? [] : codesGone) {
      if (home.service.sealedTo(`${code}-receives`).has(locked)) {
        trouble.push(`${code} opens what ${by.name} locked with ${locked}`);
      }
    }
  }
  // Nobody hands a code anything when they say themselves that it is gone.
  for (const [row, stored] of home.service.rows) {
    if (isOf(home, entryOf(home, row), stolen)) continue;
    for (const { file, rings } of stored.values()) {
      if (file.holds.kind !== "keys" || forged.has(file.digest)) continue;
      for (const { signs } of file.holds.keys.codesGone) {
        if (rings?.has(`${signs}-receives`) !== true) continue;
        trouble.push(
          `${String(file.number)} of ${row} hands keys to ${signs}, which it says is gone`,
        );
      }
    }
  }
  trouble.push(...troubleLosing(life, inside, unsure));
  for (const each of inside) trouble.push(...troubleEnding(life, each, unsure));
  trouble.push(...troubleRecovering(life, inside, unsure));
  if (trouble.length === 0) return [];
  return [`seed ${String(seed)}, ${service}, ${who}`, ...new Set(trouble), life.steps.join(", ")];
}
