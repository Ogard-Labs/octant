import type { ConnectSharedEntry } from "@octant/contracts/connect-shared";
import { describe, expect, it } from "vitest";
import { digestOf } from "./connectSharedArtifact.test-support";
import { takeSharedEntry, type SharedBook } from "./connectSharedBook";
import {
  after,
  cardName,
  cardOf,
  entryAfter,
  openShare,
  says,
  written,
} from "./connectSharedBook.test-support";
import {
  sharedMet,
  sharedUpkeep,
  type SharedKnowledge,
  type SharedOwnCard,
} from "./connectSharedMeeting";

/** Another share, begun by a computer, with whoever else is in it. */
function another(
  number: number,
  owner: ReadonlyArray<string>,
  ...guests: ReadonlyArray<ReadonlyArray<string>>
): SharedBook {
  const share = String(number).padStart(32, "0") as ConnectSharedEntry["share"];
  const [first = ""] = owner;
  let book: SharedBook | undefined;
  for (const what of [
    says.open(...owner),
    ...guests.map((guest, at) => says.give(at + 1, "view", ...guest)),
  ]) {
    const entry = { ...entryAfter(book, first, what), share };
    const step = takeSharedEntry({
      book,
      entry,
      digest: digestOf(JSON.stringify(entry)),
      digestOf,
    });
    if (step.kind === "refused") throw new Error(step.because);
    book = step.book;
  }
  if (book === undefined) throw new Error("Nothing was written.");
  return book;
}

const NOTHING: SharedKnowledge = { began: new Set(), isOwn: () => false, met: [] };
const known = (
  books: ReadonlyArray<SharedBook>,
  computer: string,
  more: Partial<SharedKnowledge>,
) => [...sharedMet(books, cardName(computer), { ...NOTHING, ...more })];

describe("which books a computer goes by", () => {
  const book = openShare();

  it("are none on the service's word alone", () => {
    for (const computer of ["anna", "ben", "ben-2", "cara", "eve"]) {
      expect(known([book], computer, {})).toEqual([]);
    }
  });

  it("are those that it began, or was offered and asked for", () => {
    expect(known([book], "ben", { began: new Set([book.first]) })).toEqual([book.share]);
    expect(known([another(2, ["eve"], ["ben"])], "ben", { began: new Set([book.first]) })).toEqual(
      [],
    );
  });

  it("are those that a computer of its own person's let it into", () => {
    const isOwn = (card: string) => card === cardName("ben");
    expect(known([book], "ben-2", { isOwn })).toEqual([book.share]);
    // Anna let Ben's first one in, and that one says nothing of itself.
    expect(known([book], "ben", { isOwn })).toEqual([]);
    expect(known([book], "anna-2", { isOwn: (card) => card === cardName("anna") })).toEqual([
      book.share,
    ]);
  });

  it("are those of an owner whom it has met as a guest", () => {
    const next = another(2, ["anna"], ["ben"]);
    expect(known([next], "ben", { met: [book] })).toEqual([next.share]);
    // Somebody else with a made-up card for Anna.
    expect(known([another(3, ["eve"], ["ben"])], "ben", { met: [book] })).toEqual([]);
  });

  it("are not those that another guest begins, who says that the owner is one of theirs", () => {
    // Ben's own share, with a card of Anna's as if it were his.
    const false1 = another(4, ["ben", "anna"], ["cara"]);
    expect(known([false1], "cara", { met: [book] })).toEqual([]);
    // Two guests of one share have not met.
    expect(known([another(5, ["ben"], ["cara"])], "cara", { met: [book] })).toEqual([]);
  });

  it("are never said to be its own person's by whom it has met", () => {
    // Anna, who is a guest of Ben's, gets a share that is said to be hers.
    const ofBen = another(6, ["ben"], ["anna"]);
    const planted = another(7, ["ben", "anna"]);
    expect(known([planted], "anna", { met: [ofBen] })).toEqual([]);
  });

  it("are not those of a computer that the owner took off", () => {
    const without = after(book, "anna", says.drop("anna-2"));
    const byOld = another(8, ["anna-2"], ["ben"]);
    expect(known([byOld], "ben", { met: [without] })).toEqual([]);
    // What she shared from it before is found, since one that is in has written there since.
    const before = another(9, ["anna-2", "anna"], ["ben"]);
    expect(known([before], "ben", { met: [without] })).toEqual([]);
    const entry = { ...entryAfter(before, "anna", says.drop("anna-2")), share: before.share };
    const since = takeSharedEntry({ book: before, entry, digest: digestOf("since"), digestOf });
    if (since.kind === "refused") throw new Error(since.because);
    expect(known([since.book], "ben", { met: [without] })).toEqual([before.share]);
  });

  it("can be known by one another, in whatever order they come", () => {
    // Met by the first card alone, the second share by that, and the third by the second.
    const second = another(10, ["anna", "anna-3"], ["ben"]);
    const third = another(11, ["anna-3"], ["ben"]);
    for (const books of [
      [second, third],
      [third, second],
    ]) {
      expect(known(books, "ben", { met: [book] }).sort()).toEqual([second.share, third.share]);
    }
    expect(known([third], "ben", { met: [book] })).toEqual([]);
  });
});

describe("what a computer does for its person's others", () => {
  const stated = (
    computer: string,
    standing: SharedOwnCard["standing"],
    { entry = computer, number = 1 }: { readonly entry?: string; readonly number?: number } = {},
  ): SharedOwnCard => ({
    statement: { entry: digestOf(entry), number },
    name: cardName(computer),
    card: cardOf(computer),
    standing,
  });
  const none = { admit: [], drop: [], unstated: [] };

  it("is to let in those that it knows, and no others", () => {
    const statements = [
      stated("ben", "known"),
      stated("ben-2", "known"),
      stated("ben-3", "known"),
      stated("ben-4", "unknown"),
      stated("ben-5", "over"),
    ];
    expect(sharedUpkeep(openShare(), cardName("ben"), statements)).toEqual({
      ...none,
      admit: [cardOf("ben-3")],
    });
  });

  it("is to drop one that was signed out, or has another card by now", () => {
    const book = openShare();
    expect(
      sharedUpkeep(book, cardName("ben"), [stated("ben", "known"), stated("ben-2", "over")]),
    ).toEqual({ ...none, drop: [cardName("ben-2")] });
    // The same computer lost its keys and made new ones.
    expect(
      sharedUpkeep(book, cardName("ben"), [
        stated("ben", "known"),
        stated("ben-2", "known"),
        stated("ben-new", "known", { entry: "ben-2", number: 2 }),
      ]),
    ).toEqual({ ...none, admit: [cardOf("ben-new")], drop: [cardName("ben-2")] });
  });

  it("is to let one be that nobody states, and to say so", () => {
    expect(sharedUpkeep(openShare(), cardName("ben"), [stated("ben", "known")])).toEqual({
      ...none,
      unstated: [cardName("ben-2")],
    });
  });

  it("is nothing when it is out itself, or the share is over", () => {
    const statements = [stated("ben", "known"), stated("ben-3", "known"), stated("ben-2", "over")];
    expect(
      sharedUpkeep(after(openShare(), "anna", says.end(1)), cardName("ben"), statements),
    ).toEqual(none);
    expect(
      sharedUpkeep(after(openShare(), "anna", says.close), cardName("ben"), statements),
    ).toEqual(none);
  });

  it("lets in no more than there is room for", () => {
    const more = Array.from({ length: 30 }, (_, at) => stated(`ben-${String(at + 3)}`, "known"));
    const book = openShare();
    const { admit } = sharedUpkeep(book, cardName("ben"), more);
    expect(admit).toHaveLength(18);
    const full = written(book, ["ben", { kind: "admit", cards: [...admit] }]);
    expect(sharedUpkeep(full, cardName("ben"), more).admit).toEqual([]);
  });
});
