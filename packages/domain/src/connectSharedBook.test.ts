import { CONNECT_SHARED_MOST, type ConnectSharedSays } from "@octant/contracts/connect-shared";
import { describe, expect, it } from "vitest";
import { numbersFrom } from "./connectLibrary.test-support";
import { digestOf } from "./connectSharedArtifact.test-support";
import {
  SHARED_OWNER,
  sharedBookUse,
  sharedFilesFor,
  sharedFilesKept,
  sharedKeysNeeded,
  sharedMayWrite,
  sharedSealsFor,
  takeSharedEntry,
  writeSharedNumbers,
  type SharedBook,
} from "./connectSharedBook";
import {
  after,
  cardName,
  entryAfter,
  fileOf,
  NAME,
  openShare,
  says,
  step,
  thingOf,
  written,
} from "./connectSharedBook.test-support";

const answerTo = (book: SharedBook | undefined, computer: string, what: ConnectSharedSays) => {
  const next = step(book, computer, what);
  return next.kind === "refused" ? next.because : "taken";
};

describe("who may write what in a book", () => {
  // Every kind of entry, by a computer of each sort, when nothing is due.
  const what = (book: SharedBook): Readonly<Record<string, ConnectSharedSays>> => ({
    open: says.open("new"),
    give: says.give(book.people.length, "view", "new"),
    right: says.right(2, "edit"),
    admit: says.admit("new"),
    drop: says.drop("new"),
    end: says.end(2),
    left: says.left,
    key: says.key(book),
    version: says.version("next"),
    bringing: says.version("next", { brings: [thingOf("picture")], shows: [[1, 1]] }),
    close: says.close,
  });
  const table = (book: SharedBook, computer: string) =>
    Object.fromEntries(
      Object.entries(what(book)).map(([kind, each]) => [
        kind,
        answerTo(book, computer, kind === "drop" ? says.drop(computer) : each),
      ]),
    );

  it("is told apart by whose card it is", () => {
    const book = openShare();
    expect(table(book, "anna")).toEqual({
      open: "broken",
      give: "taken",
      right: "taken",
      admit: "taken",
      drop: "taken",
      end: "taken",
      left: "not-allowed",
      key: "taken",
      version: "taken",
      bringing: "taken",
      close: "taken",
    });
    expect(table(book, "ben")).toEqual({
      open: "broken",
      give: "not-allowed",
      right: "not-allowed",
      admit: "taken",
      drop: "taken",
      end: "not-allowed",
      left: "taken",
      key: "taken",
      version: "taken",
      bringing: "not-allowed",
      close: "not-allowed",
    });
    expect(table(book, "cara")).toEqual({
      ...table(book, "ben"),
      key: "not-allowed",
      version: "not-allowed",
    });
    expect(new Set(Object.values(table(book, "stranger")))).toEqual(new Set(["not-in"]));
  });

  it("waits for a new key once somebody went, but for nothing that ends something", () => {
    const book = after(openShare(), "anna", says.end(2));
    expect(book.keyDue).toBe(true);
    expect(table(book, "anna")).toEqual({
      open: "broken",
      give: "key-due",
      right: "broken",
      admit: "taken",
      drop: "taken",
      end: "broken",
      left: "not-allowed",
      key: "taken",
      version: "key-due",
      bringing: "key-due",
      close: "taken",
    });
    expect(table(book, "ben")).toMatchObject({ key: "taken", version: "key-due", left: "taken" });
    expect(new Set(Object.values(table(book, "cara")))).toEqual(new Set(["not-in"]));
    const again = after(book, "ben", says.key(book));
    expect(again.keyDue).toBe(false);
    expect(answerTo(again, "ben", says.version("next"))).toBe("taken");
  });

  it("is nobody once it is closed", () => {
    const book = after(openShare(), "anna", says.close);
    for (const computer of ["anna", "ben", "cara", "stranger"]) {
      expect(new Set(Object.values(table(book, computer)))).toEqual(new Set(["closed"]));
    }
    expect(sharedFilesKept(book).size).toBe(0);
  });

  it("is only the next one, on the same share", () => {
    const book = openShare();
    const entry = entryAfter(book, "anna", says.version("next"));
    const answer = (change: Partial<typeof entry>) => {
      const next = takeSharedEntry({
        book,
        entry: { ...entry, ...change },
        digest: digestOf("x"),
        digestOf,
      });
      return next.kind === "refused" ? next.because : "taken";
    };
    expect(answer({})).toBe("taken");
    expect(answer({ place: book.place })).toBe("not-next");
    expect(answer({ place: book.place + 2 })).toBe("not-next");
    expect(answer({ previous: book.first })).toBe("not-next");
    expect(answer({ share: "5b".repeat(16) as typeof entry.share })).toBe("broken");
  });

  it("begins with its owner's own card, and at the first place", () => {
    expect(answerTo(undefined, "anna", says.open("anna", "anna-2"))).toBe("taken");
    expect(answerTo(undefined, "eve", says.open("anna"))).toBe("not-in");
    expect(answerTo(undefined, "anna", says.version("first"))).toBe("not-in");
    expect(answerTo(undefined, "anna", says.open("anna", "anna"))).toBe("broken");
  });
});

describe("who is in", () => {
  it("is numbered in the order they came, and somebody who comes again is a new one", () => {
    const book = written(
      openShare(),
      ["anna", says.end(1)],
      ["anna", says.key],
      ["anna", says.give(3, "view", "ben")],
    );
    expect(book.people.map(({ isIn, may }) => [isIn, may])).toEqual([
      [true, "own"],
      [false, "edit"],
      [true, "view"],
      [true, "view"],
    ]);
    expect(book.cards[cardName("ben")]?.person).toBe(3);
    expect(answerTo(book, "anna", says.give(5, "view", "dan"))).toBe("broken");
    expect(answerTo(book, "anna", says.give(3, "view", "dan"))).toBe("broken");
  });

  it("has each card once, for one person", () => {
    const book = openShare();
    expect(answerTo(book, "anna", says.give(3, "view", "ben"))).toBe("broken");
    expect(answerTo(book, "anna", says.give(3, "view", "dan", "dan"))).toBe("broken");
    expect(answerTo(book, "ben", says.admit("cara"))).toBe("broken");
    expect(answerTo(book, "ben", says.admit("ben-2"))).toBe("broken");
    expect(answerTo(book, "ben", says.drop("cara"))).toBe("broken");
    expect(answerTo(book, "ben", says.drop("ben-2", "ben-2"))).toBe("broken");
  });

  it("remembers which card let each in or changed what they may do", () => {
    const book = after(openShare(), "anna-2", says.right(1, "view"));
    expect(book.people.map(({ by }) => by)).toEqual([
      cardName("anna"),
      cardName("anna-2"),
      cardName("anna-2"),
    ]);
    expect(book.cards[cardName("ben")]?.by).toBe(cardName("anna"));
    expect(book.cards[cardName("ben-2")]?.by).toBe(cardName("ben"));
    expect(answerTo(book, "ben", says.version("next"))).toBe("not-allowed");
    // Nothing would change, and the owner's own right is no right that is given.
    expect(answerTo(book, "anna", says.right(1, "view"))).toBe("broken");
    expect(answerTo(book, "anna", says.right(SHARED_OWNER, "view"))).toBe("broken");
  });

  it("ends for a person with their last card, and for everybody with the owner's", () => {
    const one = after(openShare(), "ben", says.drop("ben"));
    expect([one.people[1]?.isIn, one.keyDue]).toEqual([true, true]);
    expect(answerTo(one, "ben", says.left)).toBe("not-in");
    const both = after(openShare(), "ben-2", says.drop("ben", "ben-2"));
    expect(both.people[1]).toMatchObject({ isIn: false, cards: [] });
    expect(both.closed).toBeUndefined();
    expect(after(openShare(), "anna", says.drop("anna-2")).closed).toBeUndefined();
    expect(after(openShare(), "anna", says.drop("anna-2", "anna")).closed).toEqual({});
  });

  it("has at most twenty cards of one person", () => {
    const more = (count: number) =>
      Array.from({ length: count }, (_, at) => `ben-${String(at + 3)}`);
    expect(answerTo(openShare(), "ben", says.admit(...more(19)))).toBe("broken");
    const full = after(openShare(), "ben", says.admit(...more(18)));
    expect(full.people[1]?.cards.length).toBe(CONNECT_SHARED_MOST.cards);
    expect(answerTo(full, "ben", says.admit("ben-99"))).toBe("broken");
  });

  it("keeps the name of somebody who went for as long as a version of theirs is kept", () => {
    let book = written(openShare(), ["ben", says.version("by ben")], ["anna", says.end(1)]);
    expect(book.people[1]?.name).toEqual({ locked: NAME, key: 1 });
    expect(after(book, "anna", says.end(2)).people[2]?.name).toBeUndefined();
    book = after(book, "anna", says.key(book));
    for (let count = 0; count < CONNECT_SHARED_MOST.versions; count += 1) {
      expect(book.people[1]?.name).toBeDefined();
      book = after(book, "anna", says.version(`later ${String(count)}`));
    }
    expect(book.people[1]?.name).toBeUndefined();
    expect(book.people[2]?.name).toBeDefined();
  });
});

describe("the keys that a book names", () => {
  it("begin one after the other, each with room for the earlier ones that are needed", () => {
    let book = written(openShare(), ["anna", says.end(2)], ["ben", says.key]);
    expect(book.key).toMatchObject({ number: 2, is: digestOf("key 2"), holds: [1] });
    book = written(book, ["ben", says.version("second")], ["anna", says.key]);
    expect(book.key).toMatchObject({ number: 3, place: book.place, holds: [1, 2] });
    const next = says.key(book);
    if (next.kind !== "key") throw new Error("It is a key.");
    expect(answerTo(book, "anna", { ...next, number: 5 })).toBe("broken");
    expect(answerTo(book, "anna", { ...next, number: 3 })).toBe("broken");
    expect(answerTo(book, "anna", { ...next, ring: `${next.ring}r` })).toBe("broken");
    // The same key under another number could pass for the one before it.
    expect(answerTo(book, "anna", { ...next, key: book.key.is })).toBe("broken");
  });

  it("are needed until the last thing that is locked with them goes", () => {
    let book = written(openShare(), ["anna", says.end(2)], ["anna", says.key]);
    for (let count = 0; count < CONNECT_SHARED_MOST.versions; count += 1) {
      book = after(book, "anna", says.version(String(count)));
    }
    // Anna's name and Ben's are still locked with the first.
    expect(sharedKeysNeeded(book)).toEqual([1, 2]);
    book = written(book, ["ben", says.left], ["anna", says.key]);
    expect(book.key.holds).toEqual([1, 2]);
  });
});

describe("the versions of a book", () => {
  it("are the newest fifty, with what they show", () => {
    let book = after(
      openShare(),
      "anna",
      says.version("with pictures", { brings: [thingOf("a"), thingOf("b", 3)], shows: [[1, 2]] }),
    );
    expect(Object.keys(book.things)).toEqual(["1", "2"]);
    expect(sharedFilesKept(book).size).toBe(2 + 4);
    book = after(book, "anna", says.version("without the first", { shows: [[2, 2]] }));
    for (let count = 0; count < CONNECT_SHARED_MOST.versions - 1; count += 1) {
      book = after(book, "anna", says.version(String(count)));
    }
    expect(book.versions).toHaveLength(CONNECT_SHARED_MOST.versions);
    expect(Object.keys(book.things)).toEqual(["2"]);
    expect(answerTo(book, "anna", says.version("the first again", { shows: [[1, 1]] }))).toBe(
      "broken",
    );
    book = after(book, "anna", says.version("last"));
    expect(book.things).toEqual({});
    // A number is never used again, so nobody takes the new one for the old.
    expect(book.nextThing).toBe(3);
  });

  it("are also the owner's last one, for as long as there is none of theirs after it", () => {
    const files = (book: SharedBook) => book.versions.map(({ file }) => file.digest);
    const fifty = (what: string) =>
      Array.from({ length: CONNECT_SHARED_MOST.versions }, (_, at) => `${what} ${String(at)}`);
    let book = written(
      openShare(),
      ["anna", says.version("first by anna")],
      ["anna", says.version("by anna", { brings: [thingOf("a")], shows: [[1, 1]] })],
    );
    for (const name of [...fifty("early"), ...fifty("by ben")]) {
      book = after(book, "ben", says.version(name));
    }
    expect(files(book)).toEqual(["by anna", ...fifty("by ben")].map((name) => fileOf(name).digest));
    expect(Object.keys(book.things)).toEqual(["1"]);
    expect(sharedFilesKept(book).has(fileOf("a 0").digest)).toBe(true);
    book = after(book, "anna-2", says.version("again by anna"));
    expect(files(book)).toEqual(
      [...fifty("by ben").slice(1), "again by anna"].map((name) => fileOf(name).digest),
    );
    expect(book.things).toEqual({});
  });

  it("show only what is there, in the one form, and what they bring", () => {
    const book = after(
      openShare(),
      "anna",
      says.version("three", {
        brings: [thingOf("a"), thingOf("b"), thingOf("c")],
        shows: [[1, 3]],
      }),
    );
    const answer = (more: object) => answerTo(book, "anna", says.version("next", more));
    expect(
      answer({
        shows: [
          [1, 1],
          [3, 3],
        ],
      }),
    ).toBe("taken");
    for (const shows of [
      [[1, 4]],
      [[2, 1]],
      [
        [1, 1],
        [2, 2],
      ],
      [
        [3, 3],
        [1, 1],
      ],
      [
        [1, 2],
        [2, 3],
      ],
      [[1, 9_000_000_000_000]],
    ]) {
      expect(answer({ shows }), JSON.stringify(shows)).toBe("broken");
    }
    expect(answer({ brings: [thingOf("d")], shows: [[1, 3]] })).toBe("broken");
    expect(answer({ brings: [thingOf("d")], shows: [[1, 4]] })).toBe("taken");
    const big = (files: number) => ({ brings: [thingOf("d", files)], shows: [[4, 4]] });
    expect(answer(big(CONNECT_SHARED_MOST.broughtFiles))).toBe("taken");
    expect(answer(big(CONNECT_SHARED_MOST.broughtFiles + 1))).toBe("broken");
  });

  it("write the numbers of what they show as short as can be", () => {
    expect(writeSharedNumbers([5, 1, 2, 3, 9, 2, 8])).toEqual([
      [1, 3],
      [5, 5],
      [8, 9],
    ]);
    expect(writeSharedNumbers([])).toEqual([]);
  });
});

describe("a book that is full", () => {
  const at = (place: number, entriesOfBen = 0): SharedBook => {
    const book = openShare();
    return {
      ...book,
      place,
      people: book.people.map((person, number) =>
        number === 1 ? { ...person, entries: entriesOfBen } : person,
      ),
    };
  };

  it("takes no more versions, and still everything that ends something", () => {
    const full = at(CONNECT_SHARED_MOST.entries);
    for (const what of [says.version("next"), says.key(full), says.admit("anna-3")]) {
      expect(answerTo(full, "anna", what)).toBe("full");
    }
    expect(answerTo(full, "anna", says.end(1))).toBe("taken");
    expect(answerTo(full, "ben", says.left)).toBe("taken");
    expect(answerTo(full, "ben", says.drop("ben-2"))).toBe("taken");
    const over = at(CONNECT_SHARED_MOST.entriesWithEnds);
    expect(answerTo(over, "ben", says.left)).toBe("full");
    // It can be closed whatever happens.
    expect(answerTo(over, "anna", says.close)).toBe("taken");
  });

  it("is full for one person before it is for the others", () => {
    const book = at(100, CONNECT_SHARED_MOST.entriesOfOne);
    expect(answerTo(book, "ben", says.version("next"))).toBe("full");
    expect(answerTo(book, "ben-2", says.admit("ben-3"))).toBe("full");
    expect(answerTo(book, "ben", says.left)).toBe("taken");
    expect(answerTo(book, "anna", says.version("next"))).toBe("taken");
    expect(answerTo(book, "anna", says.right(1, "view"))).toBe("taken");
    expect(sharedBookUse(book, 1)).toBe(1);
    expect(sharedBookUse(book, SHARED_OWNER)).toBeCloseTo(0.002);
  });
});

describe("what an entry needs beside it", () => {
  it("is a seal for each card that comes in, and for a new key one for each that is in", () => {
    const book = openShare();
    const seals = (computer: string, what: ConnectSharedSays) =>
      sharedSealsFor(what, after(book, computer, what), digestOf);
    expect(seals("anna", says.give(3, "view", "dan", "dan-2"))).toEqual([
      cardName("dan"),
      cardName("dan-2"),
    ]);
    expect(seals("ben", says.admit("ben-3"))).toEqual([cardName("ben-3")]);
    expect([...seals("anna", says.key(book))].sort()).toEqual(
      ["anna", "anna-2", "ben", "ben-2", "cara"].map(cardName).sort(),
    );
    expect(seals("anna", says.end(1))).toEqual([]);
  });

  it("is every file that it names", () => {
    const what = says.version("next", { brings: [thingOf("a", 2)], shows: [[1, 1]] });
    expect(sharedFilesFor(what)).toEqual([fileOf("next"), fileOf("a 0"), fileOf("a 1")]);
    expect(sharedFilesFor(says.close)).toEqual([]);
  });
});

describe("any order of entries", () => {
  // The rules once more, written the other way around: from the list of what
  // was taken, who is in and who may write is worked out for one person at a time.
  type Line = { readonly computer: string; readonly says: ConnectSharedSays };
  const everybody = ["anna", "anna-2", "ben", "ben-2", "cara", "dan", "eve"];

  function inAfter(lines: ReadonlyArray<Line>): ReadonlyMap<string, number> {
    const holder = new Map<string, number>();
    let people = 0;
    const go = (person: number) => {
      for (const [card, of] of holder) if (of === person) holder.delete(card);
    };
    for (const { computer, says: what } of lines) {
      const who = holder.get(cardName(computer)) ?? 0;
      if (what.kind === "open") {
        for (const each of everybody) {
          if (what.cards.some(({ signs }) => signs === `${each} signs`))
            holder.set(cardName(each), 0);
        }
        people = 1;
      }
      if (what.kind === "give" || what.kind === "admit") {
        const person = what.kind === "give" ? people : who;
        if (what.kind === "give") people += 1;
        for (const each of everybody) {
          if (what.cards.some(({ signs }) => signs === `${each} signs`)) {
            holder.set(cardName(each), person);
          }
        }
      }
      if (what.kind === "drop") for (const card of what.cards) holder.delete(card);
      if (what.kind === "end") go(what.person);
      if (what.kind === "left") go(who);
    }
    return holder;
  }

  it("lets nobody in and gives no right without a card of the owner's", () => {
    let takenInAll = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const below = numbersFrom(seed);
      const pick = <Item>(items: ReadonlyArray<Item>): Item => {
        const item = items[below(items.length)];
        if (item === undefined) throw new Error("Nothing to pick from.");
        return item;
      };
      const lines: Line[] = [{ computer: "anna", says: says.open("anna", "anna-2") }];
      let book = after(undefined, "anna", says.open("anna", "anna-2"));
      for (let turn = 0; turn < 60; turn += 1) {
        const computer = pick(everybody);
        const person = below(book.people.length + 1);
        const what = pick<ConnectSharedSays>([
          says.give(book.people.length, pick(["view", "edit"]), pick(everybody)),
          says.right(person, pick(["view", "edit"])),
          says.admit(pick(everybody)),
          says.drop(pick(everybody)),
          says.end(person),
          says.left,
          says.key(book),
          says.key(book),
          says.version(`${String(seed)} ${String(turn)}`),
        ]);
        const before = book;
        const next = step(before, computer, what);
        if (next.kind === "refused") continue;
        takenInAll += 1;
        book = next.book;
        lines.push({ computer, says: what });
        const signer = before.cards[cardName(computer)];
        expect(signer).toBeDefined();
        // A new person, and more than somebody could do before, come from the owner alone.
        book.people.forEach((now, number) => {
          const was = before.people[number];
          if (was === undefined || (was.may === "view" && now.may === "edit")) {
            expect(signer?.person).toBe(SHARED_OWNER);
          }
          // Whoever is out stays out.
          if (was?.isIn === false) expect(now.isIn).toBe(false);
        });
        // A card that comes in is of a new person or of whoever let it in.
        for (const [name, card] of Object.entries(book.cards)) {
          if (before.cards[name] !== undefined) continue;
          expect([signer?.person, before.people.length]).toContain(card.person);
          expect(card.by).toBe(cardName(computer));
        }
        // Nothing is written under a key that somebody has who is out by now.
        if (what.kind === "version") expect(before.keyDue).toBe(false);
        const inNow = new Map(
          Object.entries(book.cards).map(([name, { person: of }]) => [name, of] as const),
        );
        if (book.closed === undefined) expect(inNow).toEqual(inAfter(lines));
        for (const [number, { cards, isIn }] of book.people.entries()) {
          expect(isIn).toBe(cards.length > 0);
          expect(sharedMayWrite(book, number) && !isIn).toBe(false);
        }
        // It is plain data: read back from a store, it goes on the same.
        expect(JSON.parse(JSON.stringify(book))).toEqual(book);
        if (book.closed !== undefined) break;
      }
    }
    expect(takenInAll).toBeGreaterThan(4_000);
  });

  it("reads a book of a thousand people and many versions in a moment", () => {
    let book = after(undefined, "anna", says.open("anna"));
    for (let person = 1; person <= 1_000; person += 1) {
      book = after(book, "anna", says.give(person, "view", `p${String(person)}`));
    }
    const began = performance.now();
    for (let count = 0; count < 1_000; count += 1) {
      book = after(book, "anna", says.version(String(count)));
    }
    expect(performance.now() - began).toBeLessThan(5_000);
    expect(book.place).toBe(2_001);
  });
});
