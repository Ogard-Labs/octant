// Whole lives of an artifact library, step by step in an order that a number
// picks: accepting, writing, deleting, taking off, starting the list over, and a
// service that loses files, holds them back or swaps in what a thief signed.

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

export function live(seed: number, lies: boolean): Life {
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
      if (ended && file !== undefined) life.late.set(file.digest, each);
    }
    if (pick(3) > 0) each.sync();
  };

  for (let step = 0; step < 70; step += 1) {
    const inside = home.computers.filter((each) => home.isIn(each));
    const each = one(inside);
    if (each === undefined) break;
    const other = one(inside.filter((candidate) => candidate !== each));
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

/** The person loses every computer, and types a code that stood on a new one. */
function troubleRecovering(
  { forged, home, late, thieves }: Life,
  inside: ReadonlyArray<Computer>,
  unsure: ReadonlySet<string>,
): ReadonlyArray<string> {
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
  if (reaches !== found.knows.has(holder.own)) {
    trouble.push(`${holder.name} was wrong about whether ${code.signs} reaches it`);
  }
  for (const [row, { counts, reach }] of reaches ? before : []) {
    const now = after.get(row);
    if (now === undefined) trouble.push(`${code.signs} does not find ${row}`);
    // On the way it may learn of an end that this one had not heard of.
    if (unsure.has(row) || (now?.reach.kind === "end" && reach.kind !== "end")) continue;
    const has = new Set(now?.counts.map(({ digest }) => digest));
    for (const { digest, number } of counts) {
      if (!has.has(digest) && !home.service.dropped.has(digest)) {
        trouble.push(`${code.signs} does not bring back ${String(number)} of ${row}`);
      }
    }
  }
  for (const [row, { counts, reach }] of after) {
    for (const { digest, number } of counts) {
      if (late.has(digest) && found.knows.has(late.get(digest)?.own ?? "")) {
        trouble.push(`${code.signs} takes ${String(number)} of ${row}, sent after its end`);
      }
      if (reach.kind === "end" && forged.has(digest)) {
        trouble.push(`${code.signs} takes a forged file from ${row}`);
      }
    }
  }
  if (found.stand().codes.length > 0) trouble.push(`${code.signs} still stands`);
  return trouble;
}

/** Lives one life, lets everybody read all there is, and says what is not as it should be. */
export function troubleIn(seed: number, service: "honest" | "lies"): ReadonlyArray<string> {
  const life = live(seed, service === "lies");
  const { forged, home, late, out, thieves, written } = life;
  const inside = home.computers.filter((each) => home.isIn(each) && each.row !== undefined);
  // From here on the service is honest.
  home.settle(inside);
  const trouble: string[] = [];
  const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
  // Where no end could be set, a thief and the service together can show one
  // computer a file that nobody else is given. The design says so.
  const unsure = new Set(
    inside.flatMap((each) =>
      [...each.stand().rows].flatMap(([row, { counts, reach }]) =>
        reach.kind === "reading" && [reach.to, ...counts].some(({ digest }) => forged.has(digest))
          ? [row]
          : [],
      ),
    ),
  );
  // After it lost some files, somebody may have handed back the wrong one of two.
  for (const [row, stored] of home.service.rows) {
    if ([...stored.values()].some(({ file }) => forged.has(file.digest))) unsure.add(row);
  }
  const libraryOf = (each: Computer) => [...each.library()].filter(([row]) => !unsure.has(row));
  for (const each of inside) {
    const { codes, rows } = each.stand();
    const waits = each.waitsFor();
    if (waits !== undefined) trouble.push(`${each.name} waits for the ${waits}`);
    for (const [row, { counts, reach }] of rows) {
      if (reach.kind === "waits") trouble.push(`${each.name} waits for the end of ${row}`);
      for (const { digest, number } of counts) {
        const by = late.get(digest);
        // Whoever set the end is in and known, so it is known here too.
        if (by !== undefined && inside.includes(by) && each.knows.has(by.own)) {
          trouble.push(`${each.name} takes ${String(number)} of ${row}, sent after its end`);
        }
      }
      if (reach.kind === "end" && counts.some(({ digest }) => forged.has(digest))) {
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
    for (const code of codesGone) {
      if (home.service.sealedTo(`${code}-receives`).has(locked)) {
        trouble.push(`${code} opens what ${by.name} locked with ${locked}`);
      }
    }
  }
  trouble.push(...troubleRecovering(life, inside, unsure));
  if (trouble.length === 0) return [];
  return [`seed ${String(seed)}, ${service}`, ...new Set(trouble), life.steps.join(", ")];
}
