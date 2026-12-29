// A person's own artifact and what others get of it, kept in step by a
// computer with a journal, artifact sync and the library, through a real
// Octant Connect service.

import { randomUUID } from "node:crypto";
import {
  CANVAS_SCHEMA_VERSION,
  type CanvasDefinition,
  type CanvasId,
} from "@octant/contracts/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ME, run, TEST_MS } from "../connectHost.test-support";
import {
  digestOf,
  madePicture,
  madeVideo,
  picture,
  projectFile,
} from "../library/connectLibraryService.test-support";
import {
  says,
  sharedWithBen,
  stopSharingHosts,
  texts,
  withBlock,
  type SharingHost,
} from "./connectSharedService.test-support";
import type { SharingComputer } from "./connectSharedSync.test-support";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const EVERYTHING = { kind: "turn-on", send: "everything" } as const;

afterEach(stopSharingHosts);

type Block = CanvasDefinition["blocks"][number];
const block = (blockId: string, fields: object): Block =>
  ({ blockId, schemaVersion: CANVAS_SCHEMA_VERSION, ...fields }) as unknown as Block;

/** Each version of an artifact here, the first one first. */
const written = (host: SharingHost, canvasId: string) =>
  host.versions(canvasId).map(({ definition }) => texts(definition));

/** The texts that somebody has of a share after another look. */
async function gets(guest: SharingComputer, share: string) {
  expect(await guest.looks()).toBeUndefined();
  return texts(guest.stands(share).artifact);
}

const digestsOf = (...all: ReadonlyArray<{ readonly bytes: Uint8Array }>) =>
  all.map(({ bytes }) => digestOf(bytes)).toSorted();

/** How many versions the book has, as somebody reads it. */
const sentTo = (guest: SharingComputer, share: string): number =>
  guest.kept(share).book.versions.length;

describe("what others write", () => {
  it(
    "comes together with what was made here meanwhile, and goes to them after a moment",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      await anna.passes(5 * MINUTE);
      await anna.has.write("Lighthouse", { canvasId, change: says("t2", "By the sea") });
      await ben.writes(share, says("t1", "A lighthouse"));
      await anna.looks();
      expect(written(anna, canvasId)).toEqual([
        { t1: "Lighthouse" },
        { t1: "Lighthouse", t2: "By the sea" },
        { t1: "A lighthouse" },
        { t1: "A lighthouse", t2: "By the sea" },
      ]);
      expect(anna.own(share)).not.toHaveProperty("both");
      const waited = await anna.waits();
      expect(waited).toBeGreaterThan(9 * SECOND);
      expect(waited).toBeLessThanOrEqual(10 * SECOND);
      expect(await gets(ben, share)).toEqual({ t1: "A lighthouse", t2: "By the sea" });
      expect(sentTo(ben, share)).toBe(3);
      await anna.passes(10 * MINUTE);
      expect(anna.versions(canvasId)).toHaveLength(4);
      await ben.looks();
      expect(sentTo(ben, share)).toBe(3);
    },
    TEST_MS,
  );

  it(
    "stands beside what was written here in the same place, and that is said until it was seen",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      await anna.has.write("Lighthouse", { canvasId, change: says("t1", "An old one") });
      await ben.writes(share, says("t1", "A new one"));
      await anna.looks();
      const { definition, versionId } = anna.head(canvasId);
      expect(texts(definition)).toEqual({ t1: "A new one\n\nAn old one" });
      const both = { versionId, twice: ["t1"], aside: [] };
      expect(anna.own(share)).toMatchObject({ standing: { kind: "in-step" }, both });
      await anna.restarts();
      await anna.passes(5 * MINUTE);
      expect(anna.own(share).both).toEqual(both);
      expect(await gets(ben, share)).toEqual({ t1: "A new one\n\nAn old one" });
      await anna.does({ kind: "both-seen", share: anna.own(share).share });
      expect(anna.own(share)).not.toHaveProperty("both");
      await anna.restarts();
      await anna.looks();
      expect(anna.own(share)).not.toHaveProperty("both");
    },
    TEST_MS,
  );

  it(
    "has nothing in it that points home, and that is back where it stood",
    async () => {
      const [source, talk] = [randomUUID(), randomUUID()];
      const { anna, ben, canvasId, share } = await sharedWithBen({
        first: (has) => {
          const cited = { kind: "citation", sourceId: source, label: "A book", quote: "It is" };
          return {
            shows: [madePicture(has).block, block("said", cited)],
            change: (definition) => ({
              ...says("t1", `Lighthouse, see [the talk](octant:thread/${talk})`)(definition),
              sourceManifest: [
                {
                  sourceId: source,
                  kind: "file",
                  hostId: "local",
                  projectId: definition.provenance.projectId,
                  opaqueRef: "shelf-book.md",
                  displayName: "The book of the shelf",
                },
              ] as unknown as CanvasDefinition["sourceManifest"],
            }),
          };
        },
      });
      const own = anna.head(canvasId).definition;
      const image = own.blocks.find(({ kind }) => kind === "image");
      const imageId = image?.kind === "image" ? image.generatedImageId : undefined;
      const { projectId, providerInstanceId, threadId } = own.provenance;
      const { artifact, shows } = ben.stands(share);
      const sent = JSON.stringify([artifact, [...shows]]);
      expect(sent).toContain("the talk");
      const home = [canvasId, source, talk, imageId, projectId, providerInstanceId, threadId];
      for (const each of [...home, "shelf", "octant-test-model"]) {
        expect(each).toBeDefined();
        expect(sent).not.toContain(each);
      }

      await ben.writes(share, (there) => ({
        ...there,
        blocks: there.blocks.map((each) =>
          each.kind === "rich-text"
            ? { ...each, text: each.text.replace("Lighthouse", "A lighthouse") }
            : each,
        ),
      }));
      await anna.looks();
      const text = `A lighthouse, see [the talk](octant:thread/${talk})`;
      expect(anna.head(canvasId).definition).toEqual(says("t1", text)(own));
    },
    TEST_MS,
  );

  it(
    "is answered with what stands here where the artifact cannot take it",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen({
        // One in a chat has no folder, and so none of the pictures that are kept from one.
        first: () => ({
          change: ({ provenance, ...definition }) => ({
            ...definition,
            provenance: { ...provenance, mode: "chat" } as CanvasDefinition["provenance"],
          }),
        }),
      });
      await anna.passes(5 * MINUTE);
      const keptImage = { sha256: "cd".repeat(32), byteLength: 4 };
      await ben.writes(
        share,
        withBlock(block("kept", { kind: "image", keptImage, alt: "One from a folder" })),
      );
      await anna.looks();
      expect(anna.versions(canvasId)).toHaveLength(1);
      expect(anna.own(share).standing).toEqual({ kind: "in-step" });
      expect(await gets(ben, share)).toEqual({ t1: "Lighthouse" });
      expect(sentTo(ben, share)).toBe(3);
      expect(ben.stands(share).artifact.blocks).toHaveLength(1);
    },
    TEST_MS,
  );

  it(
    "is passed over where nobody can use it",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      const command = { command: "canvas.request-refresh" };
      await ben.writes(share, withBlock(block("act", { kind: "action", label: "Do it", command })));
      await anna.passes(5 * MINUTE);
      expect(anna.own(share).standing).toEqual({ kind: "in-step" });
      expect(anna.versions(canvasId)).toHaveLength(1);
      expect(anna.noted).toEqual([]);
      expect(await gets(ben, share)).toEqual({ t1: "Lighthouse" });
      expect(sentTo(ben, share)).toBe(2);
      await ben.writes(share, says("t1", "A lighthouse"));
      await anna.looks();
      expect(written(anna, canvasId)).toEqual([{ t1: "Lighthouse" }, { t1: "A lighthouse" }]);
    },
    TEST_MS,
  );

  it(
    "is put together with what was made here also when Octant stops in between",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      await anna.has.write("Lighthouse", { canvasId, change: says("t2", "By the sea") });
      await ben.writes(share, says("t1", "A lighthouse"));
      await ben.writes(share, says("t3", "In the north"));
      anna.room = 1;
      await anna.looks();
      expect(anna.own(share).standing).toEqual({ kind: "not-taken" });
      expect(written(anna, canvasId).at(-1)).toEqual({ t1: "A lighthouse" });
      await anna.restarts();
      anna.room = Infinity;
      await anna.passes(5 * MINUTE);
      const all = { t1: "A lighthouse", t2: "By the sea", t3: "In the north" };
      expect(texts(anna.head(canvasId).definition)).toEqual(all);
      expect(anna.own(share)).toMatchObject({ standing: { kind: "in-step" } });
      expect(anna.own(share)).not.toHaveProperty("both");
      expect(await gets(ben, share)).toEqual(all);
      const many = anna.versions(canvasId).length;
      await anna.restarts();
      await anna.passes(5 * MINUTE);
      expect(anna.versions(canvasId)).toHaveLength(many);
    },
    TEST_MS,
  );

  it.each([
    ["is in Plan", "plan", "isPlan"],
    ["was archived", "thread", "isArchived"],
  ] as const)(
    "waits while the thread %s, and nothing made there goes to them",
    async (_why, kind, is) => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      anna.has[is] = true;
      await anna.has.write("Lighthouse", { canvasId, change: says("t2", "By the sea") });
      await ben.writes(share, says("t1", "A lighthouse"));
      await anna.passes(30 * MINUTE);
      expect(anna.own(share).standing).toEqual({ kind });
      expect(anna.versions(canvasId)).toHaveLength(2);
      expect(await gets(ben, share)).toEqual({ t1: "A lighthouse" });
      expect(sentTo(ben, share)).toBe(2);
      anna.has[is] = false;
      await anna.looks();
      const all = { t1: "A lighthouse", t2: "By the sea" };
      expect(texts(anna.head(canvasId).definition)).toEqual(all);
      await anna.waits();
      expect(await gets(ben, share)).toEqual(all);
    },
    TEST_MS,
  );

  it(
    "comes once the thread takes something again, also where the share is over by then",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      anna.has.isPlan = true;
      await ben.writes(share, says("t1", "A lighthouse"));
      await anna.looks();
      await anna.does({ kind: "stop", share: anna.own(share).share });
      expect(anna.status.own).toEqual([]);
      await anna.restarts();
      await anna.passes(5 * MINUTE);
      expect(anna.versions(canvasId)).toHaveLength(1);
      anna.has.isPlan = false;
      await anna.passes(5 * MINUTE);
      expect(written(anna, canvasId)).toEqual([{ t1: "Lighthouse" }, { t1: "A lighthouse" }]);
      expect(await ben.looks()).toBeUndefined();
      expect(ben.kept(share).end).toMatchObject({ how: "closed" });
    },
    TEST_MS,
  );
});

describe("what others wrote before a share was stopped", () => {
  it(
    "is all in the artifact, also where that is the first thing after a start",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      const { share: own } = anna.own(share);
      await ben.writes(share, says("t1", "A lighthouse"));
      await ben.writes(share, says("t2", "By the sea"));
      await anna.restarts();
      await anna.does({ kind: "stop", share: own });
      expect(written(anna, canvasId)).toEqual([
        { t1: "Lighthouse" },
        { t1: "A lighthouse" },
        { t1: "A lighthouse", t2: "By the sea" },
      ]);
      expect(anna.status.own).toEqual([]);
    },
    TEST_MS,
  );
});

describe("what is made here", () => {
  it(
    "goes on from what somebody wrote at the very moment that it goes",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      await anna.has.write("Lighthouse", { canvasId, change: says("t2", "By the sea") });
      const { instead } = anna;
      instead.sendFile = async (...given) => {
        delete instead.sendFile;
        await ben.writes(share, says("t1", "A lighthouse"));
        return await anna.service.sendFile(...given);
      };
      await anna.passes(5 * MINUTE);
      const all = { t1: "A lighthouse", t2: "By the sea" };
      expect(texts(anna.head(canvasId).definition)).toEqual(all);
      expect(await gets(ben, share)).toEqual(all);
      expect(sentTo(ben, share)).toBe(3);
    },
    TEST_MS,
  );

  it(
    "goes once nothing changed for a moment, within two minutes, and once a minute at most",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      const writes = (text: string) =>
        anna.has.write("Lighthouse", { canvasId, change: says("t2", text) });
      // The first one went when it was shared.
      await writes("One");
      const paced = await anna.waits();
      expect(paced).toBeGreaterThan(50 * SECOND);
      expect(paced).toBeLessThanOrEqual(60 * SECOND);
      expect(await gets(ben, share)).toMatchObject({ t2: "One" });

      await anna.passes(5 * MINUTE);
      let passed = 0;
      for (; sentTo(ben, share) === 2 && passed < 5 * MINUTE; passed += 9 * SECOND) {
        await writes(`After ${String(passed)}`);
        await anna.passes(9 * SECOND);
        await ben.looks();
      }
      expect(passed).toBeGreaterThan(110 * SECOND);
      expect(passed).toBeLessThan(130 * SECOND);
      expect(sentTo(ben, share)).toBe(3);
    },
    TEST_MS,
  );

  it(
    "stays while something in it is private, and what others write comes all the same",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      const secret = `sk-${"a1".repeat(12)}`;
      await anna.has.write("Lighthouse", {
        canvasId,
        change: (artifact) => ({
          ...says("t2", `The key is ${secret}`)(artifact),
          title: "The key to the lighthouse",
        }),
      });
      await anna.passes(5 * MINUTE);
      expect(anna.own(share).title).toBe("The key to the lighthouse");
      expect(ben.stands(share).artifact.title).toBe("Lighthouse");
      const standing = { kind: "held-back", reason: "private-text", blockId: "t2" };
      expect(anna.own(share).standing).toEqual(standing);
      await ben.writes(share, says("t1", "A lighthouse"));
      await anna.passes(5 * MINUTE);
      expect(anna.own(share).standing).toEqual(standing);
      const { definition } = anna.head(canvasId);
      expect(texts(definition)).toEqual({ t1: "A lighthouse", t2: `The key is ${secret}` });
      expect(await gets(ben, share)).toEqual({ t1: "A lighthouse" });
      expect(sentTo(ben, share)).toBe(2);
      const all = { t1: "A lighthouse", t2: "The key is under the mat" };
      await anna.has.write("A lighthouse", { canvasId, change: says("t2", all.t2) });
      await anna.passes(5 * MINUTE);
      expect(anna.own(share).standing).toEqual({ kind: "in-step" });
      expect(await gets(ben, share)).toEqual(all);
    },
    TEST_MS,
  );

  it(
    "waits until there is room for it, and says that there is none",
    async () => {
      const { anna, at, ben, canvasId, share } = await sharedWithBen();
      at.admin("allowance", ME, "room", "1MB");
      const cover = madePicture(anna.has, picture(2_000_000));
      await anna.has.write("Lighthouse", { canvasId, shows: [cover.block] });
      await anna.passes(5 * MINUTE);
      expect(anna.own(share).standing).toEqual({ kind: "refused", why: "shares-full" });
      at.admin("allowance", ME, "room", "5MB");
      await anna.passes(5 * MINUTE);
      await ben.looks();
      expect(sentTo(ben, share)).toBe(1);
      await anna.passes(6 * MINUTE);
      expect(anna.own(share).standing).toEqual({ kind: "in-step" });
      await gets(ben, share);
      expect(await ben.sees(share)).toEqual(digestsOf(cover));
    },
    TEST_MS,
  );
});

describe("what an artifact shows", () => {
  it(
    "goes along where it is small, and with a later version where it is large",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      const fetches = vi.fn();
      anna.instead.file = async (...given) => {
        fetches();
        return await anna.service.file(...given);
      };
      const small = madePicture(anna.has, picture(300_000));
      const large = madeVideo(anna.has, picture(9_000_000));
      await anna.has.write("Lighthouse", { canvasId, shows: [large.block, small.block] });
      await anna.passes(5 * MINUTE);
      await ben.looks();
      const shown = ben
        .kept(share)
        .book.versions.map(({ shows }) =>
          shows.reduce((sum, [from, to]) => sum + to - from + 1, 0),
        );
      expect(shown).toEqual([0, 1, 2]);
      expect(await ben.sees(share)).toEqual(digestsOf(large, small));
      expect(ben.stands(share).artifact.blocks).toHaveLength(3);
      expect(anna.own(share)).not.toHaveProperty("lacks");
      // Neither is sent again with a version that only says something else.
      const sendFile = vi.fn(async () => ({ status: "done" }) as const);
      await anna.has.write("Lighthouse", {
        canvasId,
        shows: [large.block, small.block],
        change: says("t2", "By the sea"),
      });
      const { instead } = anna;
      instead.sendFile = async (...given) => {
        sendFile();
        delete instead.sendFile;
        return await anna.service.sendFile(...given);
      };
      await anna.passes(5 * MINUTE);
      expect(sendFile).toHaveBeenCalledTimes(1);
      expect(await gets(ben, share)).toMatchObject({ t2: "By the sea" });
      expect(await ben.sees(share)).toHaveLength(2);
      // What it has sent itself it does not fetch.
      expect(fetches).not.toHaveBeenCalled();
    },
    TEST_MS,
  );

  it(
    "lacks a font that was never downloaded here, and that is said",
    async () => {
      const { anna, ben, share } = await sharedWithBen({
        first: () => ({
          change: withBlock(
            block("page", {
              kind: "design",
              title: "Front page",
              size: "desktop",
              fonts: [{ family: "Inter", source: { kind: "google-font", weights: [400] } }],
              frames: [{ frameId: "home", title: "Home", html: "<h1>Lighthouse</h1>" }],
            }),
          ),
        }),
      });
      expect(anna.own(share)).toMatchObject({
        lacks: { missing: 1 },
        standing: { kind: "in-step" },
      });
      expect(ben.stands(share).artifact.blocks[1]).toMatchObject({ fonts: [{ family: "Inter" }] });
    },
    TEST_MS,
  );

  it(
    "is what it was when the version was made, and what it lacks is said",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      const path = "home/hero.png";
      const design = projectFile(anna.has, path);
      const film = madeVideo(anna.has, picture(5_000));
      anna.has.videos.clear();
      const shows = [design.block, film.block];
      await anna.has.write("Lighthouse", { canvasId, shows });
      await anna.shares.idle();
      // The file changes before that version goes, and nobody made another one since.
      const after = projectFile(anna.has, path);
      await anna.passes(5 * MINUTE);
      expect(anna.own(share).lacks).toEqual({ missing: 1 });
      await ben.looks();
      expect(await ben.sees(share)).toEqual(digestsOf(design));
      expect(sentTo(ben, share)).toBe(2);

      // The film is ready, so the same version goes once more, now with that.
      anna.has.videos.set(film.name.slice("video:".length), film.bytes);
      anna.has.collector.sourcesChanged();
      await anna.shares.idle();
      expect(anna.own(share)).not.toHaveProperty("lacks");
      await ben.looks();
      expect(await ben.sees(share)).toEqual(digestsOf(design, film));
      expect(sentTo(ben, share)).toBe(3);
      expect(anna.versions(canvasId)).toHaveLength(2);

      await anna.has.write("Lighthouse", { canvasId, shows, change: says("t2", "By the sea") });
      await anna.passes(5 * MINUTE);
      await ben.looks();
      expect(await ben.sees(share)).toEqual(digestsOf(after, film));
    },
    TEST_MS,
  );
});

describe("on several computers of the same person", () => {
  /** The same artifact is in a thread on another one of Anna's, which also shares it from then on. */
  async function onTwo({ withLibrary = false } = {}) {
    const shared = await sharedWithBen();
    const { anna, at, canvasId, share } = shared;
    at.admin("library", "on");
    const laptop = await anna.accepts("Laptop");
    if (withLibrary) await turnsOn(anna, laptop);
    const { createdAt, definition: content, versionId } = anna.head(canvasId);
    if (withLibrary) await reaches(laptop, canvasId, String(versionId));
    laptop.has.adopt({ canvasId, versionId: String(versionId), content, createdAt });
    // It states its card, the other one lets that in, and then it finds the artifact.
    for (const each of [laptop, anna, laptop]) await each.looks();
    expect(laptop.own(share)).toMatchObject({ canvasId, standing: { kind: "in-step" } });
    return { ...shared, laptop };
  }
  async function turnsOn(...all: ReadonlyArray<SharingHost>) {
    for (const { has } of all) {
      await has.does({ kind: "look" });
      await has.does(EVERYTHING);
    }
  }
  /** Until sync has brought a version to a computer. */
  const reaches = async (host: SharingHost, canvasId: string, versionId: string) =>
    await vi.waitFor(() => {
      const there = host.has.artifacts.state().artifacts.find((each) => each.canvasId === canvasId);
      expect(there?.versions.map((each) => String(each.versionId))).toContain(versionId);
    }, 10_000);

  it(
    "comes to the same, and only the one where something was made sends it",
    async () => {
      const { anna, ben, canvasId, laptop, share } = await onTwo({ withLibrary: true });
      await ben.writes(share, says("t1", "A lighthouse"));
      await Promise.all([anna.looks(), laptop.looks()]);
      expect(laptop.head(canvasId).versionId).toBe(anna.head(canvasId).versionId);
      expect(written(laptop, canvasId)).toEqual([{ t1: "Lighthouse" }, { t1: "A lighthouse" }]);
      expect(laptop.noted).toEqual([{ canvasId, share, at: 1 }]);
      // Both gave the same version to the library, which takes one of them.
      await vi.waitFor(() => {
        for (const { has } of [anna, laptop]) {
          expect(has.standing()).toBe("in-step");
          expect(has.waiting()).toBe(0);
        }
      }, 10_000);

      const change = says("t2", "By the sea");
      const { versionId } = await laptop.has.write("A lighthouse", { canvasId, change });
      await reaches(anna, canvasId, String(versionId));
      await laptop.waits();
      expect(await gets(ben, share)).toEqual({ t1: "A lighthouse", t2: "By the sea" });
      await anna.passes(10 * MINUTE);
      expect(anna.head(canvasId).versionId).toBe(versionId);
      expect(anna.versions(canvasId)).toHaveLength(3);
      await ben.looks();
      expect(sentTo(ben, share)).toBe(3);
    },
    TEST_MS,
  );

  it(
    "sends what another one made when that one did not",
    async () => {
      const { anna, ben, canvasId, laptop, share } = await onTwo({ withLibrary: true });
      const change = says("t2", "By the sea");
      const { versionId } = await laptop.has.write("Lighthouse", { canvasId, change });
      await reaches(anna, canvasId, String(versionId));
      expect(anna.has.syncedArtifacts.takeIn(canvasId as CanvasId, String(versionId))).toBe(true);
      await anna.passes(4 * MINUTE);
      await ben.looks();
      expect(sentTo(ben, share)).toBe(1);
      await anna.passes(2 * MINUTE);
      expect(await gets(ben, share)).toEqual({ t1: "Lighthouse", t2: "By the sea" });
      await laptop.passes(5 * MINUTE);
      expect(laptop.own(share).standing).toEqual({ kind: "in-step" });
      await ben.looks();
      expect(sentTo(ben, share)).toBe(2);
    },
    TEST_MS,
  );

  it(
    "waits for what another one sent, until that comes from there or its computer is out",
    async () => {
      const { anna, ben, canvasId, laptop, share } = await onTwo();
      await laptop.has.write("Lighthouse", { canvasId, change: says("t2", "By the sea") });
      await laptop.waits();
      await ben.writes(share, says("t1", "A lighthouse"));
      await anna.passes(5 * MINUTE);
      const on = laptop.host.connect.status().signedIn?.entryId;
      if (on === undefined) throw new Error("It is not signed in.");
      expect(anna.own(share).standing).toEqual({ kind: "behind", on });
      expect(anna.versions(canvasId)).toHaveLength(1);
      expect(sentTo(ben, share)).toBe(3);
      await run(anna.host, { kind: "sign-out-entry", entryId: on });
      await anna.looks();
      const all = { t1: "A lighthouse", t2: "By the sea" };
      expect(written(anna, canvasId)).toEqual([
        { t1: "Lighthouse" },
        { t1: "Lighthouse", t2: "By the sea" },
        all,
      ]);
      expect(anna.own(share).standing).toEqual({ kind: "in-step" });
      await anna.passes(10 * MINUTE);
      expect(await gets(ben, share)).toEqual(all);
      expect(sentTo(ben, share)).toBe(3);
    },
    TEST_MS,
  );

  it(
    "goes on with what another one sent as soon as that is there",
    async () => {
      const { anna, ben, canvasId, laptop, share } = await onTwo();
      const change = says("t2", "By the sea");
      const made = await laptop.has.write("Lighthouse", { canvasId, change });
      await laptop.waits();
      await ben.writes(share, says("t1", "A lighthouse"));
      await anna.passes(5 * MINUTE);
      expect(anna.own(share).standing).toMatchObject({ kind: "behind" });
      const { createdAt, definition: content, versionId } = made;
      anna.has.adopt({ canvasId, versionId: String(versionId), content, createdAt });
      await anna.shares.idle();
      expect(anna.own(share).standing).toEqual({ kind: "in-step" });
      expect(texts(anna.head(canvasId).definition)).toEqual({
        t1: "A lighthouse",
        t2: "By the sea",
      });
    },
    TEST_MS,
  );

  it(
    "has back what it had sent itself when its journal comes from a backup",
    async () => {
      const { anna, ben, canvasId, share } = await sharedWithBen();
      const goesBack = anna.has.backup();
      await anna.has.write("Lighthouse", { canvasId, change: says("t2", "By the sea") });
      await anna.waits();
      await ben.writes(share, says("t1", "A lighthouse"));
      await anna.restarts(goesBack);
      expect(anna.versions(canvasId)).toHaveLength(1);
      await anna.passes(5 * MINUTE);
      const all = { t1: "A lighthouse", t2: "By the sea" };
      expect(written(anna, canvasId)).toEqual([
        { t1: "Lighthouse" },
        { t1: "Lighthouse", t2: "By the sea" },
        all,
      ]);
      expect(await gets(ben, share)).toEqual(all);
      expect(sentTo(ben, share)).toBe(3);
    },
    TEST_MS,
  );
});
