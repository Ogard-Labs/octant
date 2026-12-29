// The books of shared artifacts between several computers of two or three
// people, through a real Octant Connect service, and what they make of one
// that is false.

import type { ConnectShareHead } from "@octant/contracts/connect-shared-store";
import { afterEach, describe, expect, it } from "vitest";
import { cleanUp, OTHER, run, TEST_MS } from "../connectHost.test-support";
import type { SharedBookPart } from "./connectSharedClient";
import { SHARED_END_COUNTS_MS } from "./connectSharedComputer";
import { makeSharedCard, newSharedKey, sealSharedKey, sharedCardNameOf } from "./connectSharedKeys";
import { SharedRun } from "./connectSharedRun";
import { SharingComputer, sharingService, stopSharing } from "./connectSharedSync.test-support";

const CARA = "cara@example.com";
const DAY = 24 * 60 * 60 * 1000;

afterEach(async () => {
  stopSharing();
  await cleanUp();
});

/** Anna's computer shares something with Ben's, who may do so much. */
async function shared(may: "view" | "edit" = "edit") {
  const at = await sharingService({ emails: ["me@example.com", OTHER, CARA] });
  const anna = await SharingComputer.signedIn(at, "Anna");
  const ben = await SharingComputer.signedIn(at, "Ben", OTHER);
  const share = await anna.shares();
  await ben.asksBy(await anna.invites(share, may));
  await anna.letsIn();
  expect(await ben.looks()).toBeUndefined();
  expect(await anna.looks()).toBeUndefined();
  return { at, anna, ben, share };
}

/** Each looks in turn, until what one did has reached the others. */
async function allLook(...computers: ReadonlyArray<SharingComputer>): Promise<void> {
  for (let time = 0; time < 3; time += 1) {
    for (const each of computers) expect(await each.looks()).toBeUndefined();
  }
}

const cardOf = ({ computer }: SharingComputer): string => {
  const name = computer.own?.name;
  if (name === undefined) throw new Error("It has no card.");
  return name;
};

describe("letting somebody in", () => {
  it(
    "goes by an invitation, and shows each what they may see of the other",
    async () => {
      const { anna, ben, share } = await shared();
      for (const each of [anna, ben]) {
        expect(each.hasAll(share)).toBe(true);
        expect(each.names(share)).toEqual(["Anna", "Ben"]);
      }
      expect(anna.kept(share).book).toEqual(ben.kept(share).book);
      expect(anna.kept(share).addresses).toEqual({ 1: OTHER });
      expect(ben.kept(share).addresses).toEqual({ 0: "me@example.com" });
      // It was for one person.
      expect(anna.invitations.made).toEqual([]);
      expect(ben.sync.state?.answers).toEqual([]);
      // Nothing changed since, so nothing but the first answer is asked for.
      ben.instead.book = async () => {
        throw new Error("It read the book again.");
      };
      expect(await ben.looks()).toBeUndefined();
    },
    TEST_MS,
  );

  it(
    "reads an invitation in whatever it was pasted with, and says why one is no good",
    async () => {
      const at = await sharingService({ emails: ["me@example.com", OTHER, CARA] });
      const anna = await SharingComputer.signedIn(at, "Anna");
      const ben = await SharingComputer.signedIn(at, "Ben", OTHER);
      const share = await anna.shares();
      const code = await anna.invites(share, "edit");
      const message = `Anna wants to share something with you.\n> ${code.slice(0, 40)}\n> ${code.slice(40)}\nPaste it in Octant.`;
      const found = await ben.invitations.find(message);
      expect(found).toEqual({
        status: "found",
        offer: expect.stringMatching(/^[0-9a-f]{64}$/),
        from: {
          name: "Anna",
          address: "me@example.com",
          card: cardOf(anna),
          mustCompare: false,
        },
        may: "edit",
        until: anna.invitations.made[0]?.until,
        hasAsked: false,
      });
      expect(await ben.invitations.find("Hello Ben")).toEqual({ status: "no-code" });
      const copiedWrong = code.endsWith("_]")
        ? code.replace("_]", "-]")
        : code.replace(/.\]$/u, "_]");
      expect(await ben.invitations.find(copiedWrong)).toEqual({ status: "no-code" });
      expect(await anna.invitations.find(code)).toEqual({ status: "own" });
      const elsewhere = await sharingService();
      const dora = await SharingComputer.signedIn(elsewhere, "Dora");
      expect(await dora.invitations.find(code)).toEqual({
        status: "elsewhere",
        address: at.address,
      });

      // A no is told, and that person cannot ask by it again.
      await ben.asksBy(code);
      expect(await ben.invitations.find(code)).toMatchObject({ status: "found", hasAsked: true });
      expect(await anna.looks()).toBeUndefined();
      const [asker] = anna.askers;
      expect(asker).toMatchObject({ name: "Ben", address: OTHER, isNo: false, mustCompare: false });
      const { answer = "", invitation = "" } = asker ?? {};
      expect(await anna.invitations.refuse(invitation, answer)).toBeUndefined();
      await allLook(anna, ben);
      expect(ben.sync.state?.answers).toMatchObject([{ no: true, address: "me@example.com" }]);
      const letIn = { invitation, answer, hasCompared: true };
      anna.instead.add = async () => {
        throw new Error("It lets in somebody who was told no.");
      };
      expect(await anna.invitations.letIn(letIn)).toMatchObject({ why: "no-answer" });
      anna.instead.add = undefined;

      // Taken back, and too old by the clock of whoever pastes it.
      expect(await anna.invitations.takeBack(invitation)).toBeUndefined();
      expect(await ben.invitations.find(code)).toEqual({ status: "over" });
      const another = await anna.invites(share);
      ben.ahead = 8 * DAY;
      expect(await ben.invitations.find(another)).toEqual({ status: "over" });
      expect(ben.sync.hasPart).toBe(false);
    },
    TEST_MS,
  );

  it(
    "asks for the numbers when an address that is known comes with another card",
    async () => {
      const { at, anna, ben, share } = await shared();
      // Somebody in Ben's mail starts his list over, and answers in his place.
      const entryId = ben.host.connect.status().signedIn?.entryId;
      if (entryId === undefined) throw new Error("It is not signed in.");
      await run(ben.host, { kind: "sign-out-everywhere" });
      const stranger = await SharingComputer.signedIn(at, "Ben", OTHER);
      const other = await anna.shares("aaaaaaaa-0000-4000-8000-000000000002");
      await stranger.asksBy(await anna.invites(other));
      expect(await anna.looks()).toBeUndefined();
      const [asker] = anna.askers;
      expect(asker).toMatchObject({ address: OTHER, mustCompare: true });
      const { answer = "", card = "", invitation = "", offer = "" } = asker ?? {};
      const asked = { invitation, answer };
      expect(await anna.invitations.letIn({ ...asked, hasCompared: false })).toEqual({
        status: "not-compared",
      });
      // Bare hasCompared: true without expected binding is rejected.
      expect(await anna.invitations.letIn({ ...asked, hasCompared: true })).toEqual({
        status: "not-compared",
      });
      // It was given nothing of what was shared with him before.
      expect(await stranger.looks()).toBeUndefined();
      expect(stranger.computer.share(share)).toBeUndefined();
      expect(stranger.sync.there(share).head?.waitsFor).toEqual([cardOf(ben)]);
      expect(
        await anna.invitations.letIn({
          ...asked,
          hasCompared: true,
          expected: { offer, card, ownCard: cardOf(anna) },
        }),
      ).toBeUndefined();
      expect(await stranger.looks()).toBeUndefined();
      expect(stranger.hasAll(other)).toBe(true);
      // The same address comes with that card too by now.
      expect(anna.computer.isKnownOtherwise(OTHER, cardOf(stranger))).toBe(true);
      expect(await anna.looks()).toBeUndefined();
      expect(anna.computer.isKnownOtherwise(OTHER, cardOf(stranger))).toBe(false);
      expect(anna.computer.isKnownOtherwise(CARA, cardOf(stranger))).toBe(false);

      // Guest side: when the owner's account reappears with a new card, ask() requires
      // `expected` bound to the exact checked offer digest and both participating cards.
      await run(anna.host, { kind: "sign-out-everywhere", sharesAnyway: true });
      const anna2 = await SharingComputer.signedIn(at, "Anna");
      const share2 = await anna2.shares("aaaaaaaa-0000-4000-8000-000000000003");
      const code2 = await anna2.invites(share2, "view");
      const checked = await stranger.invitations.find(code2);
      expect(checked).toMatchObject({
        status: "found",
        from: { address: "me@example.com", card: cardOf(anna2), mustCompare: true },
      });
      if (checked.status !== "found") throw new Error("expected found");
      // Bare hasCompared without expected binding is rejected.
      expect(
        await stranger.invitations.ask({ pasted: code2, name: "Ben", hasCompared: true }),
      ).toEqual({ status: "not-compared" });
      // Mismatched offer digest is rejected.
      expect(
        await stranger.invitations.ask({
          pasted: code2,
          name: "Ben",
          hasCompared: true,
          expected: {
            offer: "f".repeat(64),
            card: checked.from.card,
            ownCard: cardOf(stranger),
          },
        }),
      ).toEqual({ status: "not-compared" });
      // Mismatched ownCard is rejected.
      expect(
        await stranger.invitations.ask({
          pasted: code2,
          name: "Ben",
          hasCompared: true,
          expected: {
            offer: checked.offer,
            card: checked.from.card,
            ownCard: "e".repeat(64),
          },
        }),
      ).toEqual({ status: "not-compared" });
      // Exact offer + sender card + own card succeeds.
      expect(
        await stranger.invitations.ask({
          pasted: code2,
          name: "Ben",
          hasCompared: true,
          expected: {
            offer: checked.offer,
            card: checked.from.card,
            ownCard: cardOf(stranger),
          },
        }),
      ).toEqual({ status: "asked" });
    },
    TEST_MS,
  );

  it(
    "goes on from any of the owner's computers, until one that could read the invitation is out",
    async () => {
      const at = await sharingService();
      const anna = await SharingComputer.signedIn(at, "Anna");
      const laptop = await anna.accepts("Laptop");
      const ben = await SharingComputer.signedIn(at, "Ben", OTHER);
      const share = await anna.shares();
      await allLook(laptop, anna);
      const code = await anna.invites(share);
      await ben.asksBy(code);
      // The laptop has the code too, and lets him in.
      expect(await laptop.looks()).toBeUndefined();
      expect(laptop.invitations.made[0]?.opened?.code).toBe(code);
      await laptop.letsIn();
      await allLook(anna, ben);
      expect(ben.hasAll(share)).toBe(true);
      expect(anna.names(share)).toEqual(["Anna", "Ben"]);

      const [first, second] = [await anna.invites(share), await laptop.invites(share, "edit")];
      expect(await anna.looks()).toBeUndefined();
      expect(anna.invitations.made).toHaveLength(2);
      const entryId = laptop.host.connect.status().signedIn?.entryId;
      if (entryId === undefined) throw new Error("It is not signed in.");
      await run(anna.host, { kind: "sign-out-entry", entryId });
      expect(await anna.looks()).toBeUndefined();
      expect(anna.kept(share).book.people[0]?.cards).toEqual([cardOf(anna)]);
      expect(anna.invitations.made).toEqual([]);
      for (const over of [first, second]) {
        expect(await ben.invitations.find(over)).toEqual({ status: "over" });
      }
    },
    TEST_MS,
  );
});

describe("a person's own computers", () => {
  it(
    "let in those that they know, drop those that are off, and are known by one another",
    async () => {
      const { anna, ben, share } = await shared();
      const laptop = await ben.accepts("Ben's laptop", OTHER);
      expect(await laptop.looks()).toBeUndefined();
      expect(laptop.sync.there(share).head).toMatchObject({ place: 0, waitsFor: [cardOf(ben)] });
      expect(laptop.computer.share(share)).toBeUndefined();
      await allLook(ben, laptop);
      expect(laptop.hasAll(share)).toBe(true);
      expect(laptop.names(share)).toEqual(["Anna", "Ben"]);
      // One that only the laptop has matched is let in by it, and known to the first by that.
      const third = await laptop.accepts("Ben's third", OTHER);
      await allLook(third, laptop, ben, anna);
      expect(third.hasAll(share)).toBe(true);
      expect(ben.computer.isOwn(cardOf(third))).toBe(true);
      expect(anna.kept(share).book.people[1]?.cards).toHaveLength(3);

      // Off the list, it is out of the share, and comes back as another card.
      const before = cardOf(laptop);
      await run(laptop.host, { kind: "sign-out" });
      await allLook(ben, anna);
      const { book } = anna.kept(share);
      expect(book.people[1]?.cards).toEqual([cardOf(ben), cardOf(third)]);
      expect(book.keyDue).toBe(true);
      expect(laptop.kept(share).end).toBeUndefined();
      expect(before).not.toBe(cardOf(ben));
    },
    TEST_MS,
  );

  it(
    "say that they wait where the two do not know each other",
    async () => {
      const at = await sharingService();
      const anna = await SharingComputer.signedIn(at, "Anna");
      const laptop = await anna.accepts("Laptop");
      const third = await laptop.accepts("Third");
      expect(await third.looks({ begins: true })).toBeUndefined();
      // The laptop is off, and nothing else says that the third one is hers.
      const share = await anna.shares();
      expect(await third.looks()).toBeUndefined();
      expect(third.sync.there(share).head?.waitsFor).toEqual([cardOf(anna)]);
      expect(third.computer.isOwn(cardOf(anna))).toBe(false);
      expect(anna.kept(share).book.people[0]?.cards).toEqual([cardOf(anna)]);
      expect(anna.computer.upkeep(share, anna.sync.cards)).toEqual({
        admit: [],
        drop: [],
        unstated: [],
      });
      await allLook(laptop, anna, laptop, third);
      expect(third.hasAll(share)).toBe(true);
    },
    TEST_MS,
  );

  it(
    "write at the same moment, and one goes on from the other",
    async () => {
      const { anna, share } = await shared();
      const laptop = await anna.accepts("Laptop");
      await allLook(laptop, anna, laptop);
      const says = (each: SharingComputer) =>
        each.sync.say(share, (run) => {
          run.key();
        });
      expect(await Promise.all([says(anna), says(laptop), says(anna)])).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
      await allLook(anna, laptop);
      expect(anna.kept(share).book).toEqual(laptop.kept(share).book);
      expect(anna.kept(share).book.key.number).toBe(4);
      expect([anna.hasAll(share), laptop.hasAll(share)]).toEqual([true, true]);
    },
    TEST_MS,
  );
});

describe("when it ends", () => {
  it(
    "takes everything off the computers of whoever is out, and keeps whom they had met for a while",
    async () => {
      const { anna, ben, share } = await shared();
      const other = await anna.shares("aaaaaaaa-0000-4000-8000-000000000002");
      const { book } = anna.kept(share);
      const card = book.cards[cardOf(ben)];
      if (card === undefined) throw new Error("He is not in.");
      const { by: _by, person: _person, ...is } = card;
      const end = { kind: "end", person: 1 } as const;
      expect(await anna.sync.say(share, (run) => run.say(end))).toBeUndefined();
      expect(await ben.looks()).toBeUndefined();
      const { end: ended } = ben.kept(share);
      expect(ended).toMatchObject({ how: "ended", by: cardOf(anna), before: { place: 2 } });
      expect(ben.computer.keys(share).size).toBe(0);
      expect(ben.computer.personIn(ben.kept(share))).toBeUndefined();
      // They share nothing now, so the service lets her give him nothing without an invitation.
      const gives = await anna.sync.say(other, (run) => {
        run.give({ may: "view", cards: [is], name: "Ben" });
      });
      expect(gives).toEqual({ status: "not-taken", why: "no-card" });

      // For thirty days he knows her by it, and what comes from her needs no word but her own.
      await ben.asksBy(await anna.invites(share));
      await anna.letsIn();
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share).end).toBeUndefined();
      expect(ben.hasAll(share)).toBe(true);
      expect(
        await anna.sync.say(other, (run) => run.give({ may: "view", cards: [is], name: "Ben" })),
      ).toBeUndefined();
      expect(await ben.looks()).toBeUndefined();
      expect(ben.hasAll(other)).toBe(true);

      expect(await anna.sync.say(share, (run) => run.say({ kind: "close" }))).toBeUndefined();
      expect(await ben.sync.say(other, (run) => run.say({ kind: "left" }))).toBeUndefined();
      await allLook(ben, anna);
      expect(ben.kept(share).end?.how).toBe("closed");
      expect(ben.kept(other).end?.how).toBe("left");
      expect(anna.kept(other).book.people[1]?.isIn).toBe(false);
      expect(anna.kept(other).end).toBeUndefined();
      ben.ahead = SHARED_END_COUNTS_MS + DAY;
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share).end).toMatchObject({ how: "closed" });
      expect(ben.kept(share).end?.before).toBeUndefined();
      expect(ben.kept(other).end?.before).toBeUndefined();
    },
    TEST_MS,
  );

  it(
    "still says whom a person has met, for what came while they were away",
    async () => {
      const { anna, ben, share } = await shared();
      const { cards } = anna.kept(share).book;
      const card = cards[cardOf(ben)];
      if (card === undefined) throw new Error("He is not in.");
      const { receives, signs } = card;
      const next = await anna.shares("aaaaaaaa-0000-4000-8000-000000000002");
      const gives = { may: "view", cards: [{ signs, receives }], name: "Ben" } as const;
      expect(await anna.sync.say(next, (run) => run.give(gives))).toBeUndefined();
      const ends = { kind: "end", person: 1 } as const;
      expect(await anna.sync.say(share, (run) => run.say(ends))).toBeUndefined();
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share).end?.how).toBe("ended");
      expect(ben.hasAll(next)).toBe(true);
    },
    TEST_MS,
  );

  it(
    "is signed by the owner for whoever asked the service, and by nobody when the owner stops it there",
    async () => {
      const { anna, ben, share } = await shared();
      expect(await ben.service.stop(share)).toMatchObject({ status: "done" });
      expect(await ben.looks()).toBeUndefined();
      expect(ben.sync.there(share).head?.leaving).toBe(true);
      expect(ben.kept(share).end).toBeUndefined();
      await allLook(anna, ben);
      expect(ben.kept(share).end?.how).toBe("ended");

      const other = await anna.shares("aaaaaaaa-0000-4000-8000-000000000002");
      await ben.asksBy(await anna.invites(other));
      await anna.letsIn();
      await allLook(ben, anna);
      expect(await anna.service.stop(other)).toMatchObject({ status: "done" });
      await allLook(ben, anna);
      // Nobody signed that, so both keep what they have, and there is nothing to do in it.
      for (const each of [anna, ben]) {
        expect(each.sync.there(other).head?.stopped).toBe(true);
        expect(each.hasAll(other)).toBe(true);
      }
      const laptop = await ben.accepts("Ben's laptop", OTHER);
      expect(await laptop.looks({ begins: true })).toBeUndefined();
      ben.instead.add = async () => {
        throw new Error("It adds to what was stopped.");
      };
      expect(await ben.looks()).toBeUndefined();
      expect(ben.computer.upkeep(other, ben.sync.cards).admit).toHaveLength(1);
      expect(await anna.sync.say(other, (run) => run.key())).toEqual({
        status: "not-taken",
        why: "over",
      });
    },
    TEST_MS,
  );
});

/** Begins a key, and gives somebody's card something else than that. */
async function sealsWrong(by: SharingComputer, share: string, whom: string): Promise<void> {
  const { own } = by.computer;
  const { book } = by.kept(share);
  const card = book.cards[whom];
  if (own === undefined || card === undefined) throw new Error("One of them is not in.");
  const keys = by.computer.keys(share);
  const run = new SharedRun({ share, book, keys, own, at: () => new Date().toISOString() });
  run.key();
  const { number } = run.book.key;
  const wrong = sealSharedKey({ share, number, key: newSharedKey() }, card);
  const seals = run.request.seals.map((seal) => (seal.card === whom ? wrong : seal));
  expect(await by.service.add({ ...run.request, seals })).toEqual({ status: "done" });
  expect(await by.looks()).toBeUndefined();
}

describe("the keys", () => {
  it(
    "are begun anew by the owner who got one that does not fit",
    async () => {
      const { anna, ben, share } = await shared();
      await sealsWrong(ben, share, cardOf(anna));
      expect(await anna.looks()).toBeUndefined();
      const { book, sealedWrong } = anna.kept(share);
      expect(book.key.number).toBe(3);
      expect(sealedWrong).toEqual([1]);
      expect(anna.hasAll(share)).toBe(true);
      expect(await ben.looks()).toBeUndefined();
      expect(ben.hasAll(share)).toBe(true);
      // The names were locked with an earlier one, which he passed on as it was.
      expect(anna.names(share)).toEqual(["Anna", "Ben"]);
    },
    TEST_MS,
  );

  it(
    "are sealed once more for a guest who got one that does not fit",
    async () => {
      const { at, anna, ben, share } = await shared();
      const cara = await SharingComputer.signedIn(at, "Cara", CARA);
      await cara.asksBy(await anna.invites(share));
      await anna.letsIn();
      await allLook(cara, ben);
      await sealsWrong(ben, share, cardOf(cara));
      expect(await cara.looks()).toBeUndefined();
      expect(cara.hasAll(share)).toBe(false);
      expect(cara.kept(share).sealedWrong).toEqual([1]);
      // Ben waits a while, so that the owner does it first.
      expect(await ben.looks()).toBeUndefined();
      expect(await cara.looks()).toBeUndefined();
      expect(cara.hasAll(share)).toBe(false);
      expect(await anna.looks()).toBeUndefined();
      expect(await cara.looks()).toBeUndefined();
      expect(cara.hasAll(share)).toBe(true);
      expect(anna.kept(share).book.key.number).toBe(2);

      // While she is away, another guest does it after some minutes.
      await sealsWrong(anna, share, cardOf(cara));
      await allLook(cara, ben);
      expect(cara.hasAll(share)).toBe(false);
      ben.ahead = 6 * 60_000;
      await allLook(ben, cara);
      expect(cara.hasAll(share)).toBe(true);
    },
    TEST_MS,
  );
});

describe("a false service", () => {
  it(
    "shows nothing that nobody but itself speaks for",
    async () => {
      const { ben, share } = await shared();
      const { keys: own } = makeSharedCard();
      const made = "f".repeat(32);
      const run = new SharedRun({ share: made, own, at: () => new Date().toISOString() });
      run.open({ cards: [own.card], mark: "0".repeat(64), name: "Anna" });
      const { computer } = ben;
      if (computer.own === undefined) throw new Error("He has no card.");
      run.give({ may: "edit", cards: [computer.own.card], name: "Ben" });
      const { book, request } = run;
      const head = { share: made, person: 1, place: 2, last: book.last } as ConnectShareHead;
      ben.instead.state = async () => {
        const said = await ben.service.state();
        if (said.status !== "ok") return said;
        return { status: "ok", value: { ...said.value, shares: [head, ...said.value.shares] } };
      };
      ben.instead.book = async (asked, after) => {
        if (asked !== made) throw new Error("Nothing else is new.");
        const seals = request.seals
          .filter((seal) => seal.card === computer.own?.name)
          .map((seal) => ({ by: own.name, seal }));
        const entries = request.entries.slice(after);
        return { status: "ok", value: { status: "ok", entries, place: 2, last: book.last, seals } };
      };
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(made).isMet).toBeUndefined();
      expect(ben.kept(made).addresses).toBeUndefined();
      expect(ben.hasAll(share)).toBe(true);
      // Once it is not named any more, nothing is left of it.
      ben.instead.state = undefined;
      expect(await ben.looks()).toBeUndefined();
      expect(ben.computer.share(made)).toBeUndefined();
      expect(sharedCardNameOf(own.card)).toBe(own.name);
    },
    TEST_MS,
  );

  it(
    "is stopped at the first entry that was changed, left out or never written",
    async () => {
      const { anna, ben, share } = await shared();
      const says = async () =>
        expect(await anna.sync.say(share, (run) => run.key())).toBeUndefined();
      await says();
      await says();
      const { place } = ben.kept(share).book;
      type Part = Extract<SharedBookPart, { readonly status: "ok" }>;
      const hands = (change: (part: Part) => Part) => {
        ben.instead.book = async (...asked) => {
          const part = await ben.service.book(...asked);
          const { status } = part;
          return status === "ok" && part.value.status === "ok"
            ? { status, value: change(part.value) }
            : part;
        };
      };
      for (const [change, trouble] of [
        [(part) => ({ ...part, entries: part.entries.slice(1) }), "other"],
        [(part) => ({ ...part, entries: [] }), "wrong"],
        [
          (part) => ({
            ...part,
            entries: part.entries.map(({ signature, text }) => ({
              text: text.replace('"number": 2', '"number": 3'),
              signature,
            })),
          }),
          "wrong",
        ],
      ] satisfies ReadonlyArray<readonly [Parameters<typeof hands>[0], string]>) {
        hands(change);
        expect(await ben.looks()).toBeUndefined();
        expect(ben.sync.there(share).trouble).toBe(trouble);
        expect(ben.kept(share).book.place).toBe(place);
      }
      ben.instead.book = undefined;
      expect(await ben.looks()).toBeUndefined();
      expect(ben.sync.there(share).trouble).toBeUndefined();
      expect(ben.kept(share).book).toEqual(anna.kept(share).book);
      expect(ben.hasAll(share)).toBe(true);
    },
    TEST_MS,
  );

  it(
    "that was put back keeps nobody from an end that the owner signs there",
    async () => {
      const { anna, ben, share } = await shared();
      const { book: early } = anna.kept(share);
      expect(await anna.sync.say(share, (run) => run.key())).toBeUndefined();
      expect(await ben.looks()).toBeUndefined();
      const { own } = anna.computer;
      if (own === undefined) throw new Error("She has no card.");
      /** The book as it was before the key, with what somebody adds to it. */
      const putBack = (more: SharedRun | undefined) => {
        const place = more?.book.place ?? early.place;
        const last = more?.book.last ?? early.last;
        ben.instead.state = async () => {
          const said = await ben.service.state();
          if (said.status !== "ok") return said;
          const shares = said.value.shares.map((head) => ({ ...head, place, last, held: true }));
          return { status: "ok", value: { ...said.value, shares: shares as never } };
        };
        ben.instead.book = async (asked, after) => {
          const entries = after >= early.place ? (more?.request.entries ?? []) : [];
          return { status: "ok", value: { status: "ok", entries, place, last, seals: [] } };
        };
      };
      const at = () => new Date().toISOString();
      putBack(undefined);
      expect(await ben.looks()).toBeUndefined();
      expect(ben.sync.there(share)).toMatchObject({ trouble: "other", head: { held: true } });
      // Ben's own word for it does not end it for Anna, nor anybody else's.
      const { keys: stranger } = makeSharedCard();
      const byAnna = new SharedRun({ share, book: early, own, at });
      byAnna.say({ kind: "close", next: "a".repeat(32) as never });
      const [entry] = byAnna.request.entries;
      if (entry === undefined) throw new Error("It says nothing.");
      const forged = {
        ...entry,
        signature: Buffer.from(stranger.sign("a"), "base64").toString("base64"),
      };
      expect(ben.computer.closedElsewhere(share, forged)).toBe(false);
      expect(ben.kept(share).end).toBeUndefined();
      putBack(byAnna);
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share)).toMatchObject({
        book: { closed: { next: "a".repeat(32) }, place: early.place + 1 },
        end: { how: "closed", by: own.name },
      });
      expect(ben.sync.there(share).trouble).toBeUndefined();
    },
    TEST_MS,
  );
});

it(
  "says why there is nothing to share by, and takes no part where nothing is shared",
  async () => {
    const at = await sharingService();
    const anna = await SharingComputer.signedIn(at, "Anna");
    expect(await anna.looks()).toBeUndefined();
    expect(anna.computer.own).toBeUndefined();
    expect(anna.sync.state).toMatchObject({ takes: true, shares: [], cards: [] });
    const share = await anna.shares();
    at.admin("sharing", "off");
    expect(await anna.looks()).toBeUndefined();
    expect(anna.sync.state).toMatchObject({ takes: false, shares: [{ share }] });
    expect(await anna.sync.begin({ canvasId: "b", name: "Anna" })).toEqual({
      status: "not-taken",
      why: "off",
    });
    expect(await anna.invitations.invite({ share, may: "view", name: "Anna" })).toMatchObject({
      why: "off",
    });
    // What it has is there again after a restart.
    const card = cardOf(anna);
    await anna.restarts();
    expect(await anna.looks()).toBeUndefined();
    expect(cardOf(anna)).toBe(card);
    expect(anna.hasAll(share)).toBe(true);
    anna.instead.state = async () => ({ status: "refused", kind: "not-found" });
    expect(await anna.looks()).toBe("service-older");
    expect(anna.hasAll(share)).toBe(true);
  },
  TEST_MS,
);
