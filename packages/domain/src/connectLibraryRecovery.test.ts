import { describe, expect, it } from "vitest";
import { Computer, memberOf, SignedList } from "./connectLibrary.test-support";
import { Home } from "./connectLibraryLife.test-support";

/** Computers that know each other and have the library, all let in by the first. */
function home(...names: ReadonlyArray<string>): Home {
  const made = new Home();
  for (const name of names) made.accept(name, "a");
  for (const each of made.computers) each.beginRow();
  made.settle();
  return made;
}

/** The person has nothing left but the code, and types it on a new computer. */
function recovered(all: Home, code: string, hadAfterwards: ReadonlyArray<string> = []) {
  const name = `new ${String(all.service.lists.size)}`;
  const list = new SignedList(name);
  const own = list.start(name);
  all.service.startList(list);
  const computer = new Computer(all.service, name, list, own);
  const asks = computer.recover(code, new Set(hadAfterwards.map(memberOf)));
  if (asks !== undefined) computer.beginRow(code);
  return { computer, asks: asks?.map(({ member }) => member) };
}

const digestsOf = (computer: Computer, row: string | undefined) =>
  computer
    .stand()
    .rows.get(row ?? "")
    ?.counts.map(({ digest }) => digest) ?? [];

/** What it says in its first key file of a row that has stopped. */
const saidOf = (all: Home, computer: Computer, row: string | undefined) => {
  const [first] = [...(all.service.rows.get(computer.row ?? "")?.values() ?? [])];
  const holds = first?.file.holds;
  const stopped = holds?.kind === "keys" ? holds.keys.stopped : [];
  return stopped.filter((each) => each.row === row).map(({ kind, number }) => [kind, number]);
};

describe("a library that is opened with the recovery code", () => {
  it("has what everybody had, also what they wrote after the code was made", () => {
    const all = home("b", "c");
    const [a, b, c] = all.computers as [Computer, Computer, Computer];
    a.write("before");
    a.makeCode("code");
    all.settle();
    // Two that came in later, and one that went.
    const d = all.accept("d", "b");
    d.beginRow();
    all.settle();
    for (const each of all.computers) expect(each.write("after")).toBeDefined();
    all.settle();
    c.writeKeyFile({ leaving: true });
    c.takeOff(c.own);
    all.settle([a, b, d]);
    expect(b.isReachedBy("code")).toBe(true);

    const { asks, computer } = recovered(all, "code");
    expect(asks).toEqual([]);
    for (const { row } of all.computers) {
      expect(digestsOf(computer, row)).toEqual(digestsOf(b, row));
    }
    expect(computer.stand().codes).toEqual([]);
    const [first] = [...(all.service.rows.get(computer.row ?? "")?.values() ?? [])];
    expect(first?.file.holds).toMatchObject({
      code: "code",
      keys: { codes: [], codesGone: [{ signs: "code", why: "used" }] },
    });
  });

  it("begins with all that was there when the code was made, whoever is gone", () => {
    const all = home("b");
    const [a, b] = all.computers as [Computer, Computer];
    b.write("read by a");
    a.sync();
    a.write("which says so");
    a.makeCode("code");
    const [ours, theirs] = [digestsOf(a, a.row), digestsOf(a, b.row)];
    // Both went, and the service has lost what they said when they did.
    for (const each of [a, b]) each.takeOff(each.own);
    const { computer } = recovered(all, "code");
    expect(digestsOf(computer, a.row)).toEqual(ours);
    expect(digestsOf(computer, b.row)).toEqual(theirs);
  });

  it("goes to an end that was set on one list, also where another did not know of it", () => {
    const all = home("b", "c");
    const [a, b, c] = all.computers as [Computer, Computer, Computer];
    a.makeCode("code");
    all.settle();
    b.setEnd(c.own);
    const end = digestsOf(b, c.row);
    c.fetch({ files: ({ row }) => row === b.row });
    c.write("after the end");
    a.fetch({ files: ({ row }) => row === b.row });
    a.stand();
    b.takeOff(c.own);
    b.sync();
    all.startOver("a");
    expect(digestsOf(a, c.row).length).toBeGreaterThan(end.length);
    expect(digestsOf(recovered(all, "code").computer, c.row)).toEqual(end);
  });

  it("goes to that end also where whoever went on had never heard of the one that set it", () => {
    const all = home("c");
    const [a, c] = all.computers as [Computer, Computer];
    const b = all.accept("b", "c");
    c.sync();
    b.beginRow();
    b.sync();
    b.makeCode("code");
    c.sync();
    expect(c.write("before the end")).toBeDefined();
    b.sync();
    b.setEnd(c.own);
    const end = digestsOf(b, c.row);
    const after = c.write("after the end");
    // It never sees that c knew b, so it does not know b either.
    a.fetch({
      files: ({ file: { holds }, row }) =>
        row === b.row ||
        (row === c.row && holds.kind === "keys" && holds.keys.knows.includes(b.own)),
    });
    a.stand();
    b.takeOff(c.own);
    b.sync();
    all.startOver("a");
    expect(a.knows.has(b.own)).toBe(false);
    expect(digestsOf(a, c.row)).toContain(after?.digest);
    const { computer } = recovered(all, "code");
    expect(digestsOf(computer, c.row)).toEqual(end);
    expect(saidOf(all, computer, c.row)).toEqual([["end", end.length]]);
  });

  it("has nothing that was written with the keys of one that had signed itself out", () => {
    const all = home("b", "c");
    const [a, b, c] = all.computers as [Computer, Computer, Computer];
    a.makeCode("code");
    all.settle();
    c.writeKeyFile({ leaving: true });
    const left = [...(all.service.rows.get(c.row ?? "")?.values() ?? [])].map(({ file }) => file);
    c.lockLies({ kind: "change", seen: [] }, undefined, "another");
    // One reads that, is not shown that c went, and goes on on another list.
    b.fetch({ files: ({ file }) => file.digest === left.at(-1)?.digest });
    b.stand();
    c.takeOff(c.own);
    all.startOver("b");
    all.settle([b]);
    expect(
      b
        .stand()
        .rows.get(c.row ?? "")
        ?.counts.at(-1)?.number,
    ).toBe(left.length + 1);
    const { computer } = recovered(all, "code");
    expect(digestsOf(computer, c.row)).toEqual(left.map(({ digest }) => digest));
    expect(saidOf(all, computer, c.row)).toEqual([["reading", left.length]]);
  });

  it("is not there without the file that the code was made in", () => {
    const all = home("b");
    const [a, b] = all.computers as [Computer, Computer];
    a.makeCode("code");
    all.settle();
    expect(recovered(all, "another").asks).toBeUndefined();
    // The code signs once more when it is used, and that file names the first.
    expect(recovered(all, "code").asks).toEqual([]);
    const row = all.service.rows.get(a.row ?? "");
    const made = [...(row?.values() ?? [])].find(({ file: { holds } }) =>
      holds.kind === "keys" ? holds.code === "code" : false,
    );
    expect(b.isReachedBy("code")).toBe(true);
    row?.delete(made?.file.number ?? 0);
    expect(b.isReachedBy("code")).toBe(false);
    expect(recovered(all, "code").asks).toBeUndefined();
  });

  it("is followed over the lists that were started since", () => {
    const all = home("b");
    const [a, b] = all.computers as [Computer, Computer];
    a.makeCode("code");
    a.write("on the first");
    all.settle();
    const first = a.row;
    all.startOver("b");
    all.acceptAgain("a", "b");
    all.settle();
    b.write("on the second");
    all.settle();
    const { computer } = recovered(all, "code");
    for (const row of [first, a.row, b.row]) {
      expect(digestsOf(computer, row)).toEqual(digestsOf(b, row));
    }
  });

  it("has nothing of a library that the service made up", () => {
    const all = home("b");
    const [a] = all.computers as [Computer];
    a.makeCode("code");
    all.settle();
    const theirs = new SignedList("made up");
    const own = theirs.start("x");
    all.service.startList(theirs);
    const stranger = new Computer(all.service, "x", theirs, own);
    for (const each of all.computers) stranger.knows.add(each.own);
    stranger.beginRow();
    stranger.write("made up");
    const { computer } = recovered(all, "code");
    expect(computer.knows.has(own)).toBe(false);
    expect([...computer.stand().rows.keys()]).not.toContain(stranger.row);
    expect(digestsOf(computer, a.row)).toEqual(digestsOf(a, a.row));
  });
});

describe("a computer that was taken off", () => {
  /** Off the first list, and in again on the second, where it wrote what nobody read. */
  function backOnAnother(...names: ReadonlyArray<string>): Home {
    const all = home("b", "c");
    const a = all.get("a");
    a.makeCode("code");
    all.settle();
    for (const name of names) {
      a.setEnd(all.get(name).own);
      a.takeOff(all.get(name).own);
    }
    a.sync();
    all.startOver("a");
    for (const name of names) all.acceptAgain(name, "a");
    all.settle([a, ...names.map((name) => all.get(name))]);
    return all;
  }

  it("is asked about where it has a row on another list, and counts by the answer", () => {
    const all = backOnAnother("c");
    const [a, , c] = all.computers as [Computer, Computer, Computer];
    c.write("read by a");
    a.sync();
    a.write("which says so");
    const read = digestsOf(a, c.row);
    c.write("read by nobody");
    const no = recovered(all, "code");
    expect(no.asks).toEqual([memberOf("c")]);
    expect(digestsOf(no.computer, c.row)).toEqual(read);
  });

  it("counts whole when the person had it afterwards", () => {
    const all = backOnAnother("c");
    const c = all.get("c");
    c.write("read by nobody");
    const yes = recovered(all, "code", ["c"]);
    expect(yes.asks).toEqual([]);
    expect(digestsOf(yes.computer, c.row)).toEqual(digestsOf(c, c.row));
  });

  it("counts whole when it was let in again on the same list, unless by one like it", () => {
    for (const isByAThief of [false, true]) {
      const all = home("b", "c");
      const [a, b, c] = all.computers as [Computer, Computer, Computer];
      a.makeCode("code");
      all.settle();
      a.setEnd(c.own);
      a.takeOff(c.own);
      a.sync();
      b.sync();
      all.acceptAgain("c", isByAThief ? "b" : "a");
      all.settle();
      const read = digestsOf(a, c.row);
      a.write("which says so");
      c.write("read by nobody");
      if (isByAThief) {
        a.setEnd(b.own);
        a.takeOff(b.own);
        a.sync();
      }
      const { asks, computer } = recovered(all, "code");
      expect(asks).toEqual(isByAThief ? [memberOf("c")] : []);
      expect(digestsOf(computer, c.row)).toEqual(isByAThief ? read : digestsOf(c, c.row));
      if (!isByAThief) continue;
      // The person says that it was theirs all along.
      expect(digestsOf(recovered(all, "code", ["c"]).computer, c.row)).toEqual(digestsOf(c, c.row));
    }
  });

  it("does not vouch for another that was taken off", () => {
    const all = backOnAnother("b", "c");
    const [a, b, c] = all.computers as [Computer, Computer, Computer];
    a.write("read this far");
    const read = digestsOf(a, c.row).length;
    c.write("read by b alone");
    b.sync();
    b.write("which says so");
    // Not even where one that nobody took off had read what b says of c.
    a.sync({ files: (stored) => stored.row === c.row });
    expect(a.write("so far with b")).toBeDefined();
    const { asks, computer } = recovered(all, "code");
    expect(asks).toEqual([memberOf("b"), memberOf("c")]);
    expect(digestsOf(computer, c.row).length).toBe(read);
    // With the word that b was theirs all along, what b had read counts too.
    const { computer: another } = recovered(all, "code", ["b"]);
    expect(digestsOf(another, c.row).length).toBeGreaterThan(read);
  });

  it("took nobody off, where the person had the other afterwards", () => {
    const all = home("b", "c");
    const [a, b, c] = all.computers as [Computer, Computer, Computer];
    a.makeCode("code");
    all.settle();
    // Whoever has b ends c where it was, and a sees that too late.
    const early = digestsOf(a, c.row).length;
    b.setEnd(c.own);
    b.takeOff(c.own);
    c.sync({ entries: 3 });
    c.write("what the person did next");
    b.sync();
    a.setEnd(b.own);
    a.takeOff(b.own);
    a.sync();
    const no = recovered(all, "code");
    expect(no.asks).toEqual([memberOf("c")]);
    expect(digestsOf(no.computer, c.row).length).toBe(early);
    const { computer } = recovered(all, "code", ["c"]);
    expect(digestsOf(computer, c.row)).toEqual(digestsOf(c, c.row));
  });
});

describe("whoever has a computer that was taken off", () => {
  it("leads nobody to a list of their own", () => {
    const all = home("b");
    const [a, b] = all.computers as [Computer, Computer];
    a.makeCode("code");
    all.settle();
    a.setEnd(b.own);
    a.takeOff(b.own);
    a.sync();
    const theirs = new SignedList("the thief's");
    const own = theirs.start("b");
    const friend = theirs.accept("x", "b");
    all.service.startList(theirs);
    b.moveTo(theirs, own);
    const accomplice = new Computer(all.service, "x", theirs, friend);
    b.knows.add(friend);
    accomplice.knows.add(own);
    accomplice.beginRow();
    accomplice.write("made up");
    b.sync();
    const { asks, computer } = recovered(all, "code");
    expect(asks).toEqual([memberOf("b")]);
    expect(computer.knows.has(own) || computer.knows.has(friend)).toBe(false);
    expect([...computer.stand().rows.keys()].sort()).toEqual(
      [a.row, "b-row-1", computer.row].sort(),
    );
  });

  it("does not say how far one had come that nobody else can speak for", () => {
    const all = home("b", "d");
    const [a, b, d] = all.computers as [Computer, Computer, Computer];
    a.makeCode("code");
    all.settle();
    a.setEnd(b.own);
    a.takeOff(b.own);
    a.sync();
    all.startOver("a");
    all.acceptAgain("b", "a");
    all.acceptAgain("d", "a");
    all.settle();
    a.write("read this far");
    const read = digestsOf(a, d.row);
    d.write("read by b alone");
    b.sync();
    d.takeOff(d.own);
    // It says so in a key file, since that row goes no further.
    b.sync();
    expect(digestsOf(b, d.row).length).toBeGreaterThan(read.length);
    expect(digestsOf(recovered(all, "code").computer, d.row)).toEqual(read);
  });
});

describe("whether a code reaches a computer", () => {
  it("is no for one that whoever made the code never knew", () => {
    const all = home("b");
    const [a, b] = all.computers as [Computer, Computer];
    const late = all.accept("late", "a", 6);
    late.knows.add(a.own);
    late.beginRow();
    a.makeCode("code");
    late.sync();
    expect(late.stand().codes.map(({ signs }) => signs)).toEqual(["code"]);
    expect(late.isReachedBy("code")).toBe(false);
    b.sync();
    expect(b.isReachedBy("code")).toBe(true);
    late.makeCode("its own");
    expect(late.isReachedBy("its own")).toBe(true);
  });
});
