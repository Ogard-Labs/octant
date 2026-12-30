// Sharing an artifact as a person does it, from a computer with a journal,
// artifact sync and the library, through a real Octant Connect service.
// connectSharedHome.smoke.test.ts has how the artifact is kept in step.

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CanvasDefinition, CanvasId } from "@octant/contracts/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ME, OTHER, run, TEST_MS } from "../connectHost.test-support";
import { madePicture, picture } from "../library/connectLibraryService.test-support";
import {
  gives,
  givesTo,
  says,
  sharedWithBen,
  SharingHost,
  stopSharingHosts,
  texts,
} from "./connectSharedService.test-support";
import { SharingComputer, sharingService } from "./connectSharedSync.test-support";

const CARA = "cara@example.com";
const MINUTE = 60_000;

afterEach(stopSharingHosts);

/** Anna and Ben, each with a whole computer, and an artifact of Anna's that nobody else has yet. */
async function annaAndBen() {
  const at = await sharingService();
  const anna = await SharingHost.signedIn(at, "Anna");
  const ben = await SharingHost.signedIn(at, "Ben", OTHER);
  const { canvasId } = await anna.has.write("Lighthouse");
  return { at, anna, ben, canvasId };
}

describe("sharing an artifact", () => {
  it(
    "gives what stands there at once, takes in what somebody writes, and sends what is made here",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      expect(texts(ben.stands(share).artifact)).toEqual({ t1: "Lighthouse" });
      expect(anna.own(share)).toMatchObject({
        canvasId,
        title: "Lighthouse",
        people: 1,
        standing: { kind: "in-step" },
      });
      expect(anna.noted).toEqual([]);

      await ben.writes(share, says("t1", "A lighthouse"));
      const written = ben.kept(share).book.versions.at(-1);
      await anna.looks();
      const came = anna.head(canvasId);
      expect(texts(came.definition)).toEqual({ t1: "A lighthouse" });
      expect(came).toMatchObject({
        sequence: 2,
        createdAt: written?.at,
        createdBy: { kind: "agent", actorId: came.versionId },
        definition: { provenance: { mode: "work" } },
      });
      // It is noted before the first of it is in the artifact, and once.
      expect(anna.noted).toEqual([{ canvasId, share, at: 1 }]);

      await anna.has.write("Lighthouse", { canvasId, change: says("t2", "By the sea") });
      await anna.shares.idle();
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share).book.versions).toHaveLength(2);
      await anna.waits();
      expect(await anna.waits()).toBeUndefined();
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share).book.versions).toHaveLength(3);
      expect(texts(ben.stands(share).artifact)).toEqual({ t1: "Lighthouse", t2: "By the sea" });
      await anna.passes(10 * MINUTE);
      expect(anna.own(share).standing).toEqual({ kind: "in-step" });
      expect(anna.versions(canvasId)).toHaveLength(3);
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share).book.versions).toHaveLength(3);
    },
    TEST_MS,
  );

  it(
    "says beforehand what others will not see, and what keeps an artifact here",
    async () => {
      const at = await sharingService();
      const anna = await SharingHost.signedIn(at, "Anna");
      const linked = `[one](octant:thread/${randomUUID()}), [two](octant:canvas/${randomUUID()})`;
      const { canvasId } = await anna.has.write("Lighthouse", { change: says("t2", linked) });
      const preview = { kind: "preview", canvasId } as const;
      expect((await anna.does(preview)).preview).toEqual({
        leaves: { kind: "ready", sources: 0, links: 2 },
        known: [],
      });
      const share = { kind: "share", canvasId, may: "view", name: "Anna" } as const;
      const refusedBoth = async (kind: string, id: CanvasId = canvasId) => {
        expect(await anna.refusal({ ...preview, canvasId: id })).toBe(kind);
        expect(await anna.refusal({ ...share, canvasId: id })).toBe(kind);
      };
      anna.has.isPlan = true;
      await refusedBoth("artifact-in-plan");
      anna.has.isPlan = false;
      anna.has.isArchived = true;
      await refusedBoth("artifact-stays");
      anna.has.isArchived = false;
      await refusedBoth("artifact-elsewhere", randomUUID() as CanvasId);
      await anna.has.write("Lighthouse", { canvasId, change: says("t2", "In /Users/anna/notes") });
      expect((await anna.does(preview)).preview?.leaves).toEqual({
        kind: "held-back",
        reason: "private-text",
        blockId: "t2",
      });
      expect(await anna.refusal(share)).toBe("artifact-held-back");
      // Nothing of all this is kept, here or there.
      expect(existsSync(join(anna.has.folder, "connect-shares"))).toBe(false);
      expect(anna.status).toMatchObject({ takes: true, people: { count: 0 }, own: [], others: [] });
      expect(anna.status).not.toHaveProperty("card");
    },
    TEST_MS,
  );

  it(
    "is by an invitation, which each of them sees as far as it is theirs",
    async () => {
      const { anna, ben, canvasId } = await annaAndBen();
      const asks = { kind: "share", canvasId, may: "edit", name: "Anna" } as const;
      const { code = "", share } = await anna.does(asks);
      if (share === undefined) throw new Error("It has no share.");
      expect(anna.own(share)).toMatchObject({ title: "Lighthouse", people: 0 });
      const { list: listed } = await anna.does({ kind: "list", share });
      expect(listed?.people).toEqual([
        { person: 0, name: "Anna", may: "own", cards: [anna.status.card], own: true },
      ]);
      const [invited] = listed?.invitations ?? [];
      expect(invited).toMatchObject({ may: "edit", code });

      const pasted = `Hi Ben!\n${code}\n`;
      const { found } = await ben.does({ kind: "find", pasted });
      expect(found).toEqual({
        offer: expect.stringMatching(/^[0-9a-f]{64}$/),
        name: "Anna",
        address: ME,
        card: anna.status.card,
        may: "edit",
        until: invited?.until,
      });
      await ben.does({ kind: "ask", pasted, name: "Ben", hasCompared: false });
      expect((await ben.does({ kind: "find", pasted })).found).toMatchObject({ hasAsked: true });
      const asked = { name: "Anna", address: ME, card: anna.status.card };
      expect(ben.status.asked).toMatchObject([{ ...asked, until: invited?.until }]);
      expect(ben.status).toMatchObject({ name: "Ben", others: [] });

      await anna.looks();
      const [asker] = anna.status.asks;
      expect(asker).toEqual({
        invitation: invited?.invitation,
        offer: expect.any(String),
        answer: expect.any(String),
        share,
        title: "Lighthouse",
        name: "Ben",
        address: OTHER,
        card: ben.status.card,
        may: "edit",
        at: expect.any(String),
      });
      if (asker === undefined || found === undefined) throw new Error("He asks.");
      // Both read the same number for the same computer.
      const cards = [found.card, asker.card];
      const { numbers = [] } = await anna.does({ kind: "numbers", cards });
      expect((await ben.does({ kind: "numbers", cards })).numbers).toEqual(numbers);
      expect(new Set(numbers).size).toBe(2);

      // She changes her mind about how much he may do.
      const { answer, invitation } = asker;
      await anna.does({ kind: "let-in", invitation, answer, may: "view", hasCompared: false });
      expect(anna.status).toMatchObject({ asks: [], people: { count: 1 } });
      expect(anna.own(share).people).toBe(1);
      await ben.looks();
      const his = { share, title: "Lighthouse", from: { name: "Anna", address: ME } };
      expect(ben.status).toMatchObject({
        asked: [],
        own: [],
        others: [{ ...his, may: "view", standing: { kind: "in-step" } }],
      });
      const { list: seen } = await ben.does({ kind: "list", share });
      expect(seen).toEqual({
        share,
        people: [
          { person: 0, name: "Anna", address: ME, may: "own", cards: [anna.status.card] },
          { person: 1, name: "Ben", may: "view", cards: [ben.status.card], own: true },
        ],
        invitations: [],
      });

      // Two windows may ask for the same.
      for (let time = 0; time < 2; time += 1) {
        await anna.does({ kind: "change-right", share, person: 1, may: "edit" });
      }
      await ben.looks();
      expect(ben.status.others).toMatchObject([{ ...his, may: "edit" }]);
      for (let time = 0; time < 2; time += 1) await anna.does({ kind: "end", share, person: 1 });
      expect(anna.own(share).people).toBe(0);
      expect((await anna.does({ kind: "list", share })).list?.people).toHaveLength(1);
      await ben.looks();
      expect(ben.status.others).toEqual([]);
      expect(await ben.refusal({ kind: "list", share })).toBe("share-over");
    },
    TEST_MS,
  );

  it(
    "says why an invitation is no good, and lets nobody in by one that was refused or taken back",
    async () => {
      const { anna, ben, canvasId } = await annaAndBen();
      const { code = "", share } = await gives(anna, canvasId);
      const paste = (pasted: string) => ({ kind: "find", pasted }) as const;
      expect(await ben.refusal(paste("Come and see"))).toBe("invitation-mistyped");
      expect(await ben.refusal(paste(code.replace(/.\]$/u, "")))).toBe("invitation-mistyped");
      expect(await anna.refusal(paste(code))).toBe("invitation-own");
      const elsewhere = await sharingService();
      const dora = await SharingHost.signedIn(elsewhere, "Dora");
      expect(await dora.shares.command(paste(code))).toMatchObject({
        status: "refused",
        kind: "invitation-elsewhere",
        address: anna.status.address,
      });
      // Nothing is kept for somebody who only pasted something of no use.
      expect(existsSync(join(dora.has.folder, "connect-shares"))).toBe(false);

      await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
      await anna.looks();
      const { answer = "", invitation = "" } = anna.status.asks[0] ?? {};
      await anna.does({ kind: "refuse", invitation, answer } as never);
      expect(anna.status.asks).toEqual([]);
      await ben.looks();
      expect(ben.status.asked).toMatchObject([{ name: "Anna", isNo: true }]);
      const yes = { kind: "let-in", invitation, answer, may: "edit", hasCompared: true };
      expect(await anna.refusal(yes as never)).toBe("invitation-over");

      const { code: second = "" } = await gives(anna, canvasId);
      const { list } = await anna.does({ kind: "list", share });
      const open = list?.invitations.find((each) => each.code === second);
      if (open === undefined) throw new Error("It is not open.");
      await anna.does({ kind: "take-back", invitation: open.invitation });
      expect(await ben.refusal(paste(second))).toBe("invitation-over");
      const again = (await anna.does({ kind: "list", share })).list?.invitations ?? [];
      expect(again.map(({ code: each }) => each)).toEqual([code]);
    },
    TEST_MS,
  );

  it(
    "needs no invitation for somebody who is in something else, for as long as they are",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      const { canvasId: other } = await anna.has.write("Windmill");
      const preview = { kind: "preview", canvasId: other } as const;
      const { preview: before } = await anna.does(preview);
      expect(before?.known).toEqual([{ share, person: 1, name: "Ben", address: OTHER }]);
      const [known] = before?.known ?? [];
      if (known === undefined) throw new Error("He is not known.");
      const gives = {
        kind: "share",
        canvasId: other,
        may: "view",
        name: "Anna",
        known: { share: known.share, person: known.person },
      } as const;
      const { code, share: second } = await anna.does(gives);
      if (second === undefined) throw new Error("It has no share.");
      expect(code).toBeUndefined();
      expect(second).not.toBe(share);
      expect(await ben.looks()).toBeUndefined();
      expect(ben.names(second)).toEqual(["Anna", "Ben"]);
      expect(texts(ben.stands(second).artifact)).toEqual({ t1: "Windmill" });
      expect(anna.status.people).toMatchObject({ count: 1 });
      // He is one person to her, whichever of the two he is found in.
      expect(await anna.refusal(gives)).toBe("is-in");
      expect((await anna.does(preview)).preview?.known).toEqual([]);
      const { canvasId: beach } = await anna.has.write("Beach");
      const { preview: third } = await anna.does({ kind: "preview", canvasId: beach });
      expect(third?.known).toMatchObject([{ name: "Ben" }]);

      await anna.does({ kind: "stop", share: known.share });
      expect(anna.status.own.map(({ title }) => title)).toEqual(["Windmill"]);
      // It is over already, so nobody is asked for it.
      const asks = vi.fn(async () => ({ status: "done" }) as const);
      anna.instead.stop = asks;
      await anna.does({ kind: "stop", share: known.share });
      expect(asks).not.toHaveBeenCalled();
      delete anna.instead.stop;
      const once = { ...gives, canvasId: canvasId as CanvasId };
      expect(await anna.refusal(once)).toBe("not-met");
      await anna.does({ kind: "end", share: second, person: 1 });
      const out = { ...once, known: { share: second, person: 1 } };
      expect(await anna.refusal(out)).toBe("not-met");
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share).end).toMatchObject({ how: "closed" });
      // The artifact can be shared again, which is another share.
      const next = await givesTo(anna, ben, canvasId, "view");
      expect([share, second]).not.toContain(next);
      expect(texts(ben.stands(next).artifact)).toEqual({ t1: "Lighthouse" });
    },
    TEST_MS,
  );

  it(
    "ends for somebody who leaves, one or all of what the same person shares",
    async () => {
      const { anna, at, ben } = await annaAndBen();
      at.admin("add", CARA);
      const cara = await SharingHost.signedIn(at, "Cara", CARA);
      const shares = [];
      for (const [owner, title] of [
        [anna, "Lighthouse"],
        [cara, "Garden"],
        [anna, "Windmill"],
        [anna, "Harbour"],
      ] as const) {
        const { canvasId } = await owner.has.write(title);
        const { code = "", share } = await gives(owner, canvasId);
        await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
        await owner.looks();
        const [asker] = owner.status.asks;
        if (asker === undefined) throw new Error("He asks.");
        const { answer, invitation } = asker;
        await owner.does({ kind: "let-in", invitation, answer, may: "edit", hasCompared: false });
        await ben.looks();
        if (owner === anna) shares.push(share);
      }
      const [first] = shares;
      if (first === undefined) throw new Error("There is one.");
      const titles = () => ben.status.others.map(({ title }) => title).toSorted();
      expect(titles()).toEqual(["Garden", "Harbour", "Lighthouse", "Windmill"]);
      await ben.does({ kind: "leave", share: first });
      expect(titles()).toEqual(["Garden", "Harbour", "Windmill"]);
      await anna.looks();
      expect(anna.own(first).people).toBe(0);
      // Once more does no harm.
      await ben.does({ kind: "leave", share: first });
      const [, second] = shares;
      if (second === undefined) throw new Error("There are more.");
      await ben.does({ kind: "leave", share: second, all: true });
      expect(titles()).toEqual(["Garden"]);
      await anna.looks();
      expect(anna.status.people).toMatchObject({ count: 0 });
      // Whoever left by themselves is not brought back by her alone.
      const { canvasId: fourth } = await anna.has.write("Beach");
      expect((await anna.does({ kind: "preview", canvasId: fourth })).preview?.known).toEqual([]);
    },
    TEST_MS,
  );

  it(
    "has the two compare numbers where somebody known comes with another computer",
    async () => {
      const { anna, at, ben, canvasId, share } = await sharedWithBen();
      await anna.does({ kind: "end", share: anna.own(share).share, person: 1 });
      const { code } = await gives(anna, canvasId);
      await run(ben.host, { kind: "sign-out-everywhere" });
      const bought = await SharingComputer.signedIn(at, "Ben", OTHER);
      await bought.asksBy(code);
      await anna.looks();
      const [asker] = anna.status.asks;
      expect(asker).toMatchObject({ address: OTHER, mustCompare: true });
      const { answer = "", card = "", invitation = "", offer = "" } = asker ?? {};
      const ownCard = anna.status.card ?? "";
      const yes = { kind: "let-in", invitation, answer, may: "view" };
      expect(await anna.refusal({ ...yes, hasCompared: false } as never)).toBe("not-compared");
      // Omitting `expected` or supplying a mismatched offer/card/ownCard is refused when mustCompare is true.
      expect(await anna.refusal({ ...yes, hasCompared: true } as never)).toBe("not-compared");
      expect(
        await anna.refusal({
          ...yes,
          hasCompared: true,
          expected: { offer: "0".repeat(64), card, ownCard },
        } as never),
      ).toBe("not-compared");
      expect(
        await anna.refusal({
          ...yes,
          hasCompared: true,
          expected: { offer, card: "0".repeat(64), ownCard },
        } as never),
      ).toBe("not-compared");
      expect(
        await anna.refusal({
          ...yes,
          hasCompared: true,
          expected: { offer, card },
        } as never),
      ).toBe("not-compared");
      await anna.does({
        ...yes,
        hasCompared: true,
        expected: { offer, card, ownCard },
      } as never);
      expect(await bought.looks()).toBeUndefined();
      expect(bought.names(share)).toEqual(["Anna", "Ben"]);
    },
    TEST_MS,
  );

  it(
    "goes no further than the operator lets it",
    async () => {
      const { anna, at, ben, canvasId, share } = await sharedWithBen();
      const { canvasId: other } = await anna.has.write("Windmill");
      const more = { kind: "share", canvasId: other, may: "view", name: "Anna" } as const;
      at.admin("allowance", "people", "1");
      at.admin("add", CARA);
      const { code = "" } = await anna.does(more);
      const cara = await SharingComputer.signedIn(at, "Cara", CARA);
      await cara.asksBy(code);
      await anna.looks();
      const { answer = "", invitation = "" } = anna.status.asks[0] ?? {};
      const yes = { kind: "let-in", invitation, answer, may: "view", hasCompared: false };
      expect(await anna.refusal(yes as never)).toBe("shares-people");
      expect(anna.status.people).toEqual({ count: 1, most: 1 });
      expect(anna.status.asks).toHaveLength(1);
      at.admin("allowance", "people", "none");
      await anna.does(yes as never);
      expect(anna.status.people).toEqual({ count: 2 });

      at.admin("allowance", ME, "room", "1MB");
      const { block } = madePicture(anna.has, picture(2_000_000));
      const { canvasId: large } = await anna.has.write("Beach", { shows: [block] });
      expect(await anna.refusal({ ...more, canvasId: large })).toBe("shares-full");
      // Nobody is asked into one that has nothing in it, so that is over again.
      expect(anna.status.own).toHaveLength(2);
      at.admin("allowance", ME, "room", "100MB");
      expect(await anna.does({ ...more, canvasId: large })).toHaveProperty("code");

      at.admin("sharing", "off");
      await anna.has.write("Lighthouse", { canvasId, change: says("t2", "By the sea") });
      await anna.passes(5 * MINUTE);
      expect(anna.status.takes).toBe(false);
      expect(anna.own(share).standing).toEqual({ kind: "refused", why: "shares-off" });
      const third = await anna.has.write("Harbour");
      const begins = { ...more, canvasId: third.canvasId };
      expect(await anna.refusal(begins)).toBe("shares-off");
      expect(anna.status.own).toHaveLength(3);
      // What is there is still theirs to read and to end.
      expect(await ben.looks()).toBeUndefined();
      expect(texts(ben.stands(share).artifact)).toEqual({ t1: "Lighthouse" });
      await anna.does({ kind: "stop", share: anna.own(share).share });
      expect(anna.status.own).toHaveLength(2);
    },
    TEST_MS,
  );
});

describe("on another computer of the same person", () => {
  const entryOf = ({ host }: SharingHost) => host.connect.status().signedIn?.entryId;

  it(
    "is there once one that is in lets it in, and can be changed from there",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      const laptop = await anna.accepts("Laptop");
      await laptop.looks();
      expect(laptop.status.own).toEqual([
        { share, people: 0, standing: { kind: "waits-for", computers: [entryOf(anna)] } },
      ]);
      await anna.looks();
      await laptop.looks();
      expect(laptop.own(share)).toMatchObject({
        title: "Lighthouse",
        people: 1,
        standing: { kind: "elsewhere" },
      });
      expect(laptop.own(share)).not.toHaveProperty("canvasId");
      // It does everything but what takes the artifact itself.
      await laptop.does({
        kind: "change-right",
        share: laptop.own(share).share,
        person: 1,
        may: "view",
      });
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share).book.people[1]?.may).toBe("view");
      const { list } = await laptop.does({ kind: "list", share: laptop.own(share).share });
      expect(list?.people[1]).toMatchObject({ name: "Ben", address: OTHER });
      const { canvasId: id } = anna.own(share);
      if (id === undefined) throw new Error("It is there.");
      const gives = { kind: "share", canvasId: id, may: "view", name: "Anna" } as const;
      expect(await laptop.refusal(gives)).toBe("artifact-elsewhere");

      // Its computer goes, and Anna sees that a computer which is gone gave him that right.
      const entryId = entryOf(laptop);
      if (entryId === undefined) throw new Error("It is not signed in.");
      await run(anna.host, { kind: "sign-out-entry", entryId });
      await anna.looks();
      const { list: after } = await anna.does({ kind: "list", share: anna.own(share).share });
      expect(after?.people).toMatchObject([
        { person: 0, cards: [anna.status.card] },
        { person: 1, name: "Ben", may: "view", isByGone: true },
      ]);
      // Nobody signed that it is over, so what is there stays.
      await laptop.looks();
      expect(laptop.status).toMatchObject({ problem: "no-sign-in", own: [{ share }] });
      expect(anna.versions(canvasId)).toHaveLength(1);
    },
    TEST_MS,
  );

  it(
    "says which two do not know each other, until a third one that knows both looks",
    async () => {
      const { anna, share } = await sharedWithBen();
      const laptop = await anna.accepts("Laptop");
      const desk = await laptop.accepts("Desk");
      await desk.looks();
      await anna.looks();
      await desk.looks();
      expect(anna.status.strangers).toEqual([entryOf(desk)]);
      expect(anna.own(share).people).toBe(1);
      expect(desk.status).toMatchObject({
        strangers: [entryOf(anna)],
        own: [
          {
            share,
            standing: { kind: "waits-for", computers: [entryOf(anna)], isStranger: true },
          },
        ],
      });
      for (const each of [laptop, anna, laptop, desk, anna]) await each.looks();
      expect(desk.own(share)).toMatchObject({ title: "Lighthouse", people: 1 });
      // Each has said all that it knows, and goes by what another of them begins from now on.
      const said = vi.fn();
      for (const each of [anna, laptop, desk]) {
        each.instead.setCard = (...given) => {
          said();
          return each.service.setCard(...given);
        };
      }
      const { canvasId } = await anna.has.write("Harbour");
      const { share: next } = await gives(anna, canvasId, "view");
      for (const each of [desk, laptop, anna]) await each.looks();
      expect(desk.own(next)).toMatchObject({ title: "Harbour", standing: { kind: "elsewhere" } });
      expect(said).not.toHaveBeenCalled();
      for (const { status } of [anna, laptop, desk]) expect(status).not.toHaveProperty("strangers");
    },
    TEST_MS,
  );
});

describe("without anybody asking", () => {
  it(
    "each hears from Connect what the other did",
    async () => {
      const { anna, ben, canvasId } = await annaAndBen();
      for (const each of [anna, ben]) each.follows = true;
      const { code = "", share } = await gives(anna, canvasId);
      await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
      const [asker] = await vi.waitFor(() => {
        expect(anna.status.asks).toHaveLength(1);
        return anna.status.asks;
      }, 10_000);
      if (asker === undefined) throw new Error("He asks.");
      const { answer, invitation } = asker;
      await anna.does({ kind: "let-in", invitation, answer, may: "edit", hasCompared: false });
      const titles = ({ status }: SharingHost) => status.others.map(({ title }) => title);
      await vi.waitFor(() => expect(titles(ben)).toEqual(["Lighthouse"]), 10_000);
      const change = (definition: CanvasDefinition) => ({ ...definition, title: "The lighthouse" });
      await anna.has.write("Lighthouse", { canvasId, change });
      await vi.waitFor(() => expect(titles(ben)).toEqual(["The lighthouse"]), 10_000);
      await anna.does({ kind: "stop", share });
      await vi.waitFor(() => expect(titles(ben)).toEqual([]), 10_000);
    },
    TEST_MS,
  );
});
