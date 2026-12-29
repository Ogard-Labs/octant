// Which of its person's other computers one knows, and what it states of that,
// with a signed list and a service that only this test speaks for.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectSharedStatement } from "@octant/contracts/connect-shared";
import type { LibraryAcceptance } from "@octant/domain/connect-library-rows";
import { afterEach, describe, expect, it } from "vitest";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import {
  exampleCurveKey,
  exampleHostSignature,
} from "../library/connectLibraryVectors.test-support";
import { LibraryVault } from "../library/connectLibraryVault";
import { SharedComputer } from "./connectSharedComputer";
import { makeSharedCard, sharedCardNameOf, stateSharedCard } from "./connectSharedKeys";
import { SharedStore } from "./connectSharedStore";

const cleanUp: Array<() => void> = [];
afterEach(() => cleanUp.splice(0).forEach((each) => each()));

const sha256 = (text: string) => createHash("sha256").update(text).digest();
const credentials = {
  resolve: async () => Promise.reject(new Error("Not there.")),
  set: async () => undefined,
  delete: async () => undefined,
} as never as ProviderCredentialStore;

/** A computer of the person's, as the others see it. */
class Other {
  readonly entry: string;
  readonly member: string;
  readonly #key: ReturnType<typeof exampleCurveKey>;
  readonly #card = makeSharedCard().keys;

  constructor(name: string) {
    this.entry = sha256(`${name} was let in`).toString("hex");
    this.member = name;
    this.#key = exampleCurveKey(sha256(name));
  }

  get acceptance(): LibraryAcceptance {
    return { entry: this.entry, member: this.member, publicKey: this.#key.publicKey };
  }
  readonly sign = (text: string): string => exampleHostSignature(this.#key.privateKey, text);

  states(knows: ReadonlyArray<Other>, sign = this.sign): ConnectSharedStatement {
    const of = { entry: this.entry, number: 1, knows: knows.map(({ entry }) => entry) };
    return stateSharedCard(of, this.#card, sign);
  }
}

const [one, two, three, four, five, six] = ["one", "two", "three", "four", "five", "six"].map(
  (name) => new Other(name),
) as [Other, Other, Other, Other, Other, Other];
const all = [one, two, three, four, five, six];

const list = (off: ReadonlyArray<Other> = [], on: ReadonlyArray<Other> = all) => ({
  own: one.acceptance,
  list: {
    id: "list",
    digests: [],
    computers: new Map(
      on.map((each) => {
        const goes = { after: 9, entry: "off", by: one.entry };
        return [each.entry, { ...each.acceptance, ...(off.includes(each) ? { off: goes } : {}) }];
      }),
    ),
  },
});

/** The first of them, which `restarts` with what is on its disk. */
async function computerOfOne() {
  const folder = mkdtempSync(join(tmpdir(), "octant-shared-computer-"));
  const store = new SharedStore(folder);
  cleanUp.push(() => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const vault = await LibraryVault.make(credentials);
  const restarts = () => new SharedComputer({ store, vault, sign: one.sign, now: Date.now });
  return { computer: restarts(), restarts };
}

const said = ({ card, knows, number }: ConnectSharedStatement) => ({
  card: sharedCardNameOf(card),
  number,
  knows,
});

describe("whom a computer knows of its person's", () => {
  it("is who it matched digits with, and outward from there whom those know", async () => {
    const { computer, restarts } = await computerOfOne();
    const stated = [
      three.states([four]),
      two.states([one, three]),
      four.states([]),
      five.states([one, six]),
      six.states([five, one]),
    ];
    computer.goBy(list(), { knows: [two.entry], statements: stated });
    // The two that only know each other, and say that they know this one, prove nothing.
    expect(computer.strangers(stated)).toEqual(["five", "six"]);
    expect(computer.card(stated).knows).toEqual(
      [two, three, four].map(({ entry }) => entry).sort(),
    );
    const again = restarts();
    again.goBy(list(), { knows: [], statements: stated });
    expect(again.strangers(stated)).toEqual(["five", "six"]);
  });

  it("is learned from nobody who is off, whose word is not theirs or who is not on the list", async () => {
    const { computer } = await computerOfOne();
    const stated = [two.states([three]), three.states([four]), four.states([])];
    const known = { knows: [two.entry], statements: stated };
    computer.goBy(list([three]), known);
    expect(computer.strangers(stated)).toEqual(["four"]);
    const forged = [two.states([five], six.sign), five.states([])];
    computer.goBy(list(), { knows: [two.entry], statements: forged });
    expect(computer.strangers(forged)).toEqual(["five"]);
    computer.goBy(list([], [one, two]), { knows: [], statements: [two.states([five])] });
    computer.goBy(list(), { knows: [], statements: forged });
    expect(computer.strangers(forged)).toEqual(["five"]);
    // What it learned while that one was in, it knows from then on.
    computer.goBy(list(), known);
    computer.goBy(list([three]), known);
    expect(computer.strangers(stated)).toEqual([]);
    // It says so of those that are in.
    expect(computer.card(stated).knows).toEqual([two, four].map(({ entry }) => entry).sort());
  });
});

describe("the card that a computer goes by", () => {
  it("is stated once more when it knows one more, and not when one has gone", async () => {
    const { computer, restarts } = await computerOfOne();
    computer.goBy(list(), { knows: [], statements: [] });
    const first = computer.card([]);
    expect(first).toMatchObject({ entry: one.entry, number: 1, knows: [] });
    expect(computer.card([first])).toBe(first);
    // Its answer got lost, or the service was put back from before that.
    expect(computer.card([])).toBe(first);

    computer.goBy(list(), { knows: [two.entry, three.entry], statements: [first] });
    const second = computer.card([first]);
    const knows = [two.entry, three.entry].sort();
    expect(said(second)).toEqual({ ...said(first), number: 2, knows });
    expect(computer.card([first])).toBe(second);
    expect(computer.card([second])).toBe(second);
    computer.goBy(list([two]), { knows: [], statements: [second] });
    expect(computer.card([second])).toBe(second);

    const again = restarts();
    again.goBy(list(), { knows: [], statements: [second] });
    expect(again.card([second])).toEqual(second);
    expect(again.own?.name).toBe(sharedCardNameOf(second.card));
  });

  it("stays after a backup, with what it had said since, and is a new one where another was stated", async () => {
    const { computer } = await computerOfOne();
    computer.goBy(list(), { knows: [], statements: [] });
    const first = computer.card([]);
    const { own } = computer;
    if (own === undefined) throw new Error("It has a card.");
    // It had said more before what is on its disk was put back.
    const since = stateSharedCard(
      { entry: one.entry, number: 4, knows: [two.entry] },
      own,
      one.sign,
    );
    computer.goBy(list(), { knows: [], statements: [since] });
    const next = computer.card([since]);
    expect(said(next)).toEqual({ ...said(first), number: 5, knows: [two.entry] });

    const elsewhere = stateSharedCard(
      { entry: one.entry, number: 6, knows: [] },
      makeSharedCard().keys,
      one.sign,
    );
    computer.goBy(list(), { knows: [], statements: [elsewhere] });
    const other = computer.card([elsewhere]);
    expect(other).toMatchObject({ number: 7, knows: [two.entry] });
    expect([own.name, sharedCardNameOf(elsewhere.card)]).not.toContain(
      sharedCardNameOf(other.card),
    );
    expect(computer.own?.name).toBe(sharedCardNameOf(other.card));
  });

  it("is one more for each time that it was let in, and is not begun with for whom it does not know", async () => {
    const { computer } = await computerOfOne();
    const stated = [two.states([]), three.states([]), four.states([])];
    computer.goBy(list([three]), { knows: [two.entry, three.entry], statements: stated });
    const first = computer.card(stated);
    expect(computer.cardsToBegin([...stated, first])).toEqual([first.card, stated[0]?.card]);

    const again = new Other("one");
    const { list: before } = list([one]);
    const acceptance = { ...again.acceptance, entry: sha256("let in once more").toString("hex") };
    const computers = new Map([...before.computers, [acceptance.entry, acceptance] as const]);
    computer.goBy(
      { own: acceptance, list: { ...before, computers } },
      { knows: [], statements: [] },
    );
    expect(computer.own).toBeUndefined();
    const next = computer.card([first]);
    expect(next).toMatchObject({ entry: acceptance.entry, number: 1 });
    expect(sharedCardNameOf(next.card)).not.toBe(sharedCardNameOf(first.card));
  });
});
