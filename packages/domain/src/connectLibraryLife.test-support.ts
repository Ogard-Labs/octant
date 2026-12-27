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
import type { LibraryRowStanding } from "./connectLibraryRows";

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

interface Life {
  readonly home: Home;
  readonly steps: string[];
  readonly written: Written[];
  /** Who is out now, and since which file. */
  readonly out: Map<Computer, number>;
  /** Taken off by another, so whoever has it may be a thief. */
  readonly thieves: Set<Computer>;
  readonly forged: Set<string>;
  /** What a computer sent after another had set its end and taken it off, and that other one. */
  readonly late: Map<string, Computer>;
  /** Rows in which a stolen computer signed that something else came before a file of its own. */
  readonly parted: Set<string>;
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
  const some = <T>(make: () => T): ReadonlyArray<T> => Array.from({ length: pick(5) }, make);
  const list = pick(4) === 0 ? { entries: 1000, last: junk() } : {};
  if (pick(3) === 0) {
    const kind = pick(2);
    const points = some(point).filter(({ number }) => number > 0);
    const truth = thief.held().list;
    const at = { id: truth.id, entries: truth.digests.length, last: truth.digests.at(-1) ?? "" };
    if (kind === 0) {
      // It may hide what came before in its own row, as it may delete that.
      const before = pick(10) === 0 ? junk() : undefined;
      if (before !== undefined) life.parted.add(thief.row ?? "");
      thief.lockLies({ kind: "change", seen: points }, { ...at, ...list }, before);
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
        return {
          ...keys,
          list: { ...keys.list, ...list },
          knows: [...(pick(3) === 0 ? [] : keys.knows), ...some(junk), ...home.list.digests],
          stopped: [...new Map(said.map((each) => [each.row, each])).values()],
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
    late: new Map(),
    parted: new Set(),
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
    const ended = each.setEnd(other.own);
    if (pick(5) === 0) return;
    each.takeOff(other.own);
    goes(other);
    thieves.add(other);
    // The service may let it go on as if nothing had happened.
    for (let more = lies ? pick(4) : 0; more > 0; more -= 1) {
      other.sync({ entries: other.list.digests.length });
      const file = write(other);
      // A row that the service had kept from whoever took it off has no end.
      const hasEnd = ended && endsOf(home, other.row ?? "").size > 0;
      if (hasEnd && file !== undefined) life.late.set(file.digest, each);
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

/** Whether a computer that was stolen took off the one that a row is of. It may say what it likes of that end. */
function isEndedBy(home: Home, row: string, stolen: Computer | undefined): boolean {
  if (stolen === undefined) return false;
  const by = offOf(home, entryOf(home, row))?.by ?? "";
  const lists = [...home.service.lists.values()].map((list) => list.read());
  return lists.some(({ computers }) => computers.get(by)?.publicKey === stolen.publicKey);
}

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

/**
 * How far rows that have stopped may have lost what they had. A file is lost
 * for good that nobody who is left had, and it was perhaps all that spoke for
 * the files before it, and for files in other rows.
 */
function cutOf({ home }: Life, inside: ReadonlyArray<Computer>): ReadonlyMap<string, number> {
  const all = new Map<string, number>();
  const standing = inside.map((each) => each.stand().rows);
  for (const [row, files] of home.service.rows) {
    const ends = standing.flatMap((rows) => {
      const reach = rows.get(row)?.reach;
      // An end that a stolen computer made up is no place where a file was.
      return reach?.kind === "end" && reach.to.number < 900 ? [reach.to.number] : [];
    });
    for (let number = Math.max(0, ...ends, ...files.keys()); number > 0; number -= 1) {
      if (files.has(number) || home.service.dropped.has(`${row}/${String(number)}`)) continue;
      all.set(row, Math.max(number, all.get(row) ?? 0));
      break;
    }
  }
  if (all.size === 0) return all;
  const whole = new Set(
    standing.flatMap((rows) =>
      [...rows].flatMap(([row, { reach }]) => (reach.kind === "whole" ? [row] : [])),
    ),
  );
  const due = [...all.keys()];
  for (let row = due.pop(); row !== undefined; row = due.pop()) {
    if (whole.has(row)) continue;
    for (const { file } of home.service.rows.get(row)?.values() ?? []) {
      if (file.number >= (all.get(row) ?? 0)) continue;
      for (const point of namedBy(file)) {
        if (point.number < (all.get(point.row) ?? 0)) continue;
        all.set(point.row, point.number + 1);
        due.push(point.row);
      }
    }
  }
  return all;
}

/**
 * Whether a row counts a file that somebody signed after it had stopped, though
 * its end fixes what was there. It does so only up from the last place that is
 * lost, or that nobody gave this computer the key to.
 */
function takesForged({ forged, home }: Life, row: string, standing: LibraryRowStanding): boolean {
  const { counts, reach } = standing;
  if (reach.kind !== "end") return false;
  const digests = new Map(counts.map(({ digest, number }) => [number, digest]));
  for (let number = reach.to.number; number > 0; number -= 1) {
    const digest = digests.get(number);
    if (digest !== undefined && forged.has(digest)) return true;
    if (digest === undefined && !home.service.dropped.has(`${row}/${String(number)}`)) return false;
  }
  return false;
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
  const cut = cutOf(life, inside);
  return inside.flatMap((each) => {
    const { rows } = each.stand();
    return [...(known.get(each) ?? [])].flatMap(([row, files]) => {
      const { counts = [], reach } = rows.get(row) ?? {};
      if (unsure.has(row)) return [];
      if (reach?.kind === "end") {
        const isTrue = endsOf(home, row).has(reach.to.number);
        return isTrue ? [] : [`${each.name} ends ${row} at ${String(reach.to.number)}`];
      }
      // Before one that is not there, a file of a row that stopped has nothing to show for it.
      const last = counts.findLastIndex(({ number }, at) => counts[at - 1]?.number !== number - 1);
      const gap = Math.max(counts[last]?.number ?? 0, cut.get(row) ?? 0);
      const from = reach?.kind === "reading" ? gap : 0;
      const has = new Set(counts.map(({ digest }) => digest));
      const lost = [...files].filter(
        ([digest, number]) =>
          number > from &&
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
  const { home, late, stolen, thieves } = life;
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
  const cut = cutOf(life, [found]);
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
    if (isEndedBy(home, row, stolen) || life.parted.has(row)) continue;
    const has = new Set(now?.counts.map(({ digest }) => digest));
    for (const { digest, number } of counts) {
      if (now?.reach.kind !== "whole" && number < (cut.get(row) ?? 0)) continue;
      if (!has.has(digest) && !home.service.dropped.has(digest)) {
        trouble.push(`${code.signs} does not bring back ${String(number)} of ${row}`);
      }
    }
  }
  for (const [row, standing] of after) {
    for (const { digest, number } of standing.counts) {
      // What one said of an end may be past its own, once another took it off too.
      const by = late.get(digest);
      if (by !== undefined && !thieves.has(by) && found.knows.has(by.own)) {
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
      by.setEnd(stolen.own);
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
  const cut = cutOf(life, inside);
  const isCut = (row: string, number: number) => number < (cut.get(row) ?? 0);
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
        const by = late.get(digest);
        // Whoever set the end is in and known, so it is known here too.
        if (by !== undefined && inside.includes(by) && each.knows.has(by.own)) {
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
    // A stolen computer gives its own keys to whomever it likes.
    for (const code of by === stolen ? [] : codesGone) {
      if (home.service.sealedTo(`${code}-receives`).has(locked)) {
        trouble.push(`${code} opens what ${by.name} locked with ${locked}`);
      }
    }
  }
  trouble.push(...troubleLosing(life, inside, unsure));
  trouble.push(...troubleRecovering(life, inside, unsure));
  if (trouble.length === 0) return [];
  return [`seed ${String(seed)}, ${service}, ${who}`, ...new Set(trouble), life.steps.join(", ")];
}
