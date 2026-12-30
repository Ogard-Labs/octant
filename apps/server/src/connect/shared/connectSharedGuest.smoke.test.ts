// The other person's side of sharing artifacts against a real Octant Connect:
// reading, fetching pictures on demand, running prototypes closed in, editing
// on cadence, merging concurrent changes, keeping 30-day work when a share
// ends or moves on, keeping a standalone copy, and beginning a share anew.

import { randomUUID } from "node:crypto";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasBlockId,
  decodeCanvasVersionId,
  type CanvasBlock,
  type CanvasDesignBlock,
} from "@octant/contracts/canvas";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import type { ConnectSharedRight } from "@octant/contracts/connect-shared";
import { afterEach, describe, expect, it } from "vitest";
import { OTHER } from "../connectHost.test-support";
import { madePicture, madeVideo, picture } from "../library/connectLibraryService.test-support";
import { isConnectorAppRunGrant } from "../../canvas/canvasDesignPage";
import {
  gives,
  paragraph,
  says,
  SharingHost,
  stopSharingHosts,
  texts,
} from "./connectSharedService.test-support";
import { sharingService } from "./connectSharedSync.test-support";

const ACTOR = decodeCanvasActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000000",
});

afterEach(stopSharingHosts);

async function shareBetweenHosts(
  may: ConnectSharedRight = "edit",
  setup?: (anna: SharingHost) => { readonly shows?: ReadonlyArray<CanvasBlock> },
) {
  const at = await sharingService();
  const anna = await SharingHost.signedIn(at, "Anna");
  const ben = await SharingHost.signedIn(at, "Ben", OTHER);
  const extra = setup?.(anna) ?? {};
  const written = await anna.has.write("Lighthouse", extra);
  const canvasId = String(written.canvasId);
  const { code, share } = await gives(anna, canvasId, may);
  await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
  await anna.looks();
  const asker = anna.status.asks[0];
  if (asker === undefined) throw new Error("Ben's ask did not arrive.");
  await anna.does({
    kind: "let-in",
    invitation: asker.invitation,
    answer: asker.answer,
    may,
    hasCompared: false,
  });
  await ben.looks();
  return { at, anna, ben, canvasId, share };
}

function docEdit(
  canvasId: string,
  expectedSequence: number,
  blocks: ReadonlyArray<CanvasBlock>,
  title?: string,
) {
  return {
    kind: "document" as const,
    command: {
      kind: "canvas-document-revise" as const,
      canvasId: canvasId as never,
      versionId: decodeCanvasVersionId(randomUUID()),
      actor: ACTOR,
      expectedSequence,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      issuedAt: decodeUtcTimestamp(new Date().toISOString()),
      blocks,
      ...(title === undefined ? {} : { title }),
    },
  };
}

describe("Connect shared artifacts (guest reading, editing, copy & beginning anew)", () => {
  it("reads an artifact, fetches pictures on demand, runs prototypes closed in, and lists history", async () => {
    const png = picture(4_000);
    const { ben, share } = await shareBetweenHosts("view", (anna) => {
      const pic = madePicture(anna.has, png);
      const proto = {
        blockId: "proto",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "design",
        title: "Interactive card",
        size: "desktop",
        runsScript: true,
        assets: [
          {
            assetId: "hero",
            source: { kind: "generated-image", imageId: pic.name.slice("generated-image:".length) },
          },
        ],
        frames: [
          {
            frameId: "home",
            title: "Home",
            html: '<img src="octant-asset:hero" alt="Hero"><button onclick="1">Go</button>',
          },
        ],
      } as unknown as CanvasDesignBlock;
      return { shows: [pic.block, proto] };
    });

    const got = await ben.shares.pageGet({ kind: "share", share });
    expect(got.outcome.kind).toBe("ready");
    if (got.outcome.kind !== "ready") return;
    expect(got.meta).toMatchObject({
      share,
      may: "view",
      standing: { kind: "in-step" },
      from: { name: "Anna" },
    });
    const { version } = got.outcome;
    expect(version.definition.title).toBe("Lighthouse");

    // Fetch design picture on demand from Connect and decrypt it.
    const assets = await ben.shares.pageDesignAssets({
      target: { kind: "share", share },
      blockId: decodeCanvasBlockId("proto"),
    });
    expect(assets.kind).toBe("ready");
    if (assets.kind === "ready") {
      expect(assets.assets).toHaveLength(1);
      expect(assets.assets[0]).toMatchObject({
        assetId: "hero",
        status: "resolved",
        data: Buffer.from(png).toString("base64"),
      });
    }

    // Running prototype ticket carries shared assets and NEVER allows network.
    const run = await ben.shares.pageDesignRun({
      target: { kind: "share", share },
      blockId: decodeCanvasBlockId("proto"),
    });
    expect(run.kind).toBe("ready");
    if (run.kind === "ready") {
      const ticket = new URL(run.page, "http://127.0.0.1").searchParams.get("ticket") ?? "";
      const grant = ben.designRunTickets.redeem(ticket);
      expect(grant).toBeDefined();
      if (grant !== undefined && !isConnectorAppRunGrant(grant)) {
        expect(grant.network).toBeUndefined();
        expect(grant.provenance).toBeUndefined();
        expect(grant.sharedAssets?.[0]).toMatchObject({ status: "resolved" });
      }
    }

    // History lists author names.
    const history = await ben.shares.pageHistory(share);
    expect(history.outcome.kind).toBe("ready");
    if (history.outcome.kind === "ready") {
      expect(history.outcome.history.entries).toHaveLength(1);
      const entryId = String(history.outcome.history.entries[0]?.versionId);
      expect(history.authors[entryId]).toMatchObject({ person: 0, name: "Anna" });
    }

    // View-only guest cannot edit.
    const refused = await ben.shares.pageEdit(
      share,
      docEdit(String(version.canvasId), version.sequence, [paragraph("t1", "Nope")]),
    );
    expect(refused.result).toMatchObject({ kind: "denied", denialCode: "unauthorized" });
  });

  it("edits as a guest on cadence, blocks disallowed content, restores earlier versions, and syncs back to the owner", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");

    const first = await ben.shares.pageGet({ kind: "share", share });
    expect(first.outcome.kind).toBe("ready");
    if (first.outcome.kind !== "ready") return;
    const { version: v1 } = first.outcome;

    // Action blocks and private paths are refused before saving.
    const actionBlock = {
      blockId: "act",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "action",
      label: "Run",
      command: { kind: "navigate-canvas", canvasId: String(v1.canvasId) },
    } as unknown as CanvasBlock;
    const refusedAction = await ben.shares.pageEdit(
      share,
      docEdit(String(v1.canvasId), v1.sequence, [...v1.definition.blocks, actionBlock]),
    );
    expect(refusedAction.result.kind).toBe("denied");

    const refusedSecret = await ben.shares.pageEdit(
      share,
      docEdit(String(v1.canvasId), v1.sequence, [
        paragraph("t1", "Token ghp_1234567890abcdef1234567890abcdef1234"),
      ]),
    );
    expect(refusedSecret.result.kind).toBe("denied");

    // New external picture cannot be added by a guest.
    const newImage = {
      blockId: "pic-new",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      alt: "Sneaky",
      generatedImageId: randomUUID(),
    } as unknown as CanvasBlock;
    const refusedImage = await ben.shares.pageEdit(
      share,
      docEdit(String(v1.canvasId), v1.sequence, [...v1.definition.blocks, newImage]),
    );
    expect(refusedImage.result.kind).toBe("denied");

    // Valid edit saves immediately as unsent draft, supports consecutive edits, then sends after 10s quiet.
    const edit1 = await ben.shares.pageEdit(
      share,
      docEdit(String(v1.canvasId), v1.sequence, [paragraph("t1", "Ben's first edit")]),
    );
    expect(edit1.result.kind).toBe("accepted");
    if (edit1.result.kind !== "accepted" || !("sequence" in edit1.result)) return;

    const edit2 = await ben.shares.pageEdit(
      share,
      docEdit(String(v1.canvasId), edit1.result.sequence, [paragraph("t1", "Ben's second edit")]),
    );
    expect(edit2.result.kind).toBe("accepted");
    expect(ben.status.others[0]?.unsent).toBe(true);

    // Wait 10s quiet so Ben's edit goes to Connect.
    const waited = await ben.waits();
    expect(waited).toBeGreaterThanOrEqual(9_500);
    expect(waited).toBeLessThanOrEqual(10_000);
    expect(ben.status.others[0]?.unsent).toBeUndefined();

    // Anna receives Ben's edit and marks her artifact as having outside content.
    await anna.looks();
    expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Ben's second edit" });
    expect(anna.noted).toHaveLength(1);

    // Ben can restore the earlier version (Anna's original), which becomes a new version in the book.
    const hist = await ben.shares.pageHistory(share);
    expect(hist.outcome.kind).toBe("ready");
    if (hist.outcome.kind !== "ready") return;
    const originalId = hist.outcome.history.entries[0]?.versionId;
    const latestSeq = hist.outcome.history.entries.at(-1)?.sequence ?? 0;
    const restored = await ben.shares.pageEdit(share, {
      kind: "restore",
      command: {
        kind: "canvas-version-restore",
        canvasId: v1.canvasId,
        versionId: decodeCanvasVersionId(randomUUID()),
        targetVersionId: originalId!,
        scope: { kind: "whole-version" },
        expectedSequence: latestSeq,
        acknowledgeConflicts: true,
        actor: ACTOR,
        issuedAt: decodeUtcTimestamp(new Date().toISOString()),
      },
    });
    expect(restored.result.kind).toBe("accepted");
    await ben.passes(70_000);
    await anna.looks();
    expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Lighthouse" });
  });

  it("merges concurrent edits by block and reports overlapping edits via both", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
    // Give both a shared starting point and advance past the 1m pace limit.
    await anna.passes(70_000);
    await ben.passes(70_000);

    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    const { version } = got.outcome;

    // Anna edits t1 and publishes to the book first.
    await anna.has.write("Lighthouse", { canvasId, change: says("t1", "Anna's line") });
    await anna.passes(70_000);

    // Meanwhile Ben (still on the old base) edits t1 too, then sends.
    const edited = await ben.shares.pageEdit(
      share,
      docEdit(String(version.canvasId), version.sequence, [paragraph("t1", "Ben's line")]),
    );
    expect(edited.result.kind).toBe("accepted");
    await ben.passes(70_000);

    // Both lines stay in the merged version, and Ben gets a `both` notice naming t1.
    expect(ben.status.others[0]?.both?.twice).toEqual(["t1"]);
    const after = await ben.shares.pageGet({ kind: "share", share });
    if (after.outcome.kind !== "ready") throw new Error("expected ready");
    expect(texts(after.outcome.version.definition).t1).toContain("Anna's line");
    expect(texts(after.outcome.version.definition).t1).toContain("Ben's line");

    // Dismissing the notice clears `both`.
    await ben.does({ kind: "both-seen", share });
    expect(ben.status.others[0]?.both).toBeUndefined();
  });

  it("keeps what Ben wrote for 30 days when a share ends, supports Keep a copy with pictures, and lets him discard it", async () => {
    const png = picture(3_000);
    const { anna, ben, share } = await shareBetweenHosts("edit", (owner) => {
      const pic = madePicture(owner.has, png);
      return { shows: [pic.block] };
    });

    // Open picture first so it is cached, then keep a copy while the share is open.
    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    const { version } = got.outcome;
    const imgBlock = version.definition.blocks.find((b) => b.kind === "image");
    expect(imgBlock).toBeDefined();

    const copyRes = await ben.does({ kind: "keep-copy", from: { kind: "share", share } });
    expect(copyRes.copied).toMatchObject({ title: "Lighthouse" });
    expect(ben.copies).toHaveLength(1);
    const copiedCanvasId = String(copyRes.copied!.canvasId);
    const enclosedNames = ben.has.enclosures.namesOf(copiedCanvasId);
    expect(enclosedNames.size).toBe(1);

    // Now Ben makes an unsent edit, and Anna stops sharing before Ben sends it.
    await ben.shares.pageEdit(
      share,
      docEdit(String(version.canvasId), version.sequence, [
        paragraph("t1", "Ben's unsent notes"),
        ...version.definition.blocks.filter((b) => b.blockId !== "t1"),
      ]),
    );
    await anna.does({ kind: "stop", share });
    await ben.looks();

    // Share is gone from Ben's list, but Ben's unsent work is preserved in status.work for 30 days.
    expect(ben.status.others).toEqual([]);
    expect(ben.status.work).toHaveLength(1);
    const work = ben.status.work![0]!;
    expect(work).toMatchObject({ share, kind: "unsent", title: "Lighthouse" });

    // Ben can read the kept work and keep a copy of it, then discard it.
    const workPage = await ben.shares.pageGet({ kind: "work", workId: work.workId });
    expect(workPage.outcome.kind).toBe("ready");
    if (workPage.outcome.kind === "ready") {
      expect(texts(workPage.outcome.version.definition).t1).toBe("Ben's unsent notes");
    }
    const copyWork = await ben.does({
      kind: "keep-copy",
      from: { kind: "work", workId: work.workId },
    });
    expect(copyWork.copied?.title).toBe("Lighthouse");
    await ben.does({ kind: "discard-work", workId: work.workId });
    expect(ben.status.work).toBeUndefined();
  });

  it("begins a share anew without a new invitation and carries over Ben's unsent edits", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
    await anna.passes(70_000);
    await ben.passes(70_000);

    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    const { version } = got.outcome;

    // Ben makes an unsent edit on the old share.
    await ben.shares.pageEdit(
      share,
      docEdit(String(version.canvasId), version.sequence, [paragraph("t1", "Carried edit")]),
    );
    expect(ben.status.others[0]?.unsent).toBe(true);

    // Anna reviews the recipient list and begins the share anew.
    const { list } = await anna.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list?.people ?? [])
          .filter((person) => person.own !== true && person.may !== "own")
          .map((person) => ({
            person: person.person,
            may: person.may as "view" | "edit",
            cards: [...person.cards],
          })),
      },
    ];
    const begun = await anna.does({ kind: "begin-anew", shares: [share], reviewed });
    const nextShare = begun.begunAnew?.[0]?.next;
    expect(nextShare).toBeDefined();
    expect(begun.begunAnew?.[0]?.reinvite).toEqual([]);

    // Ben looks -> old share closed, new share arrives with his unsent edit carried over and sends!
    await ben.looks();
    expect(ben.status.others.map((o) => o.share)).toEqual([nextShare]);
    await ben.passes(70_000);
    await anna.looks();
    expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Carried edit" });
  });

  it("warns via close-preview and preserves the standing version when the owner closes while in Plan", async () => {
    const { anna, ben, share } = await shareBetweenHosts("edit");
    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
        paragraph("t1", "Ben's unkept change"),
      ]),
    );
    await ben.waits();

    // Anna's thread is in Plan mode when she looks and decides to close.
    anna.has.isPlan = true;
    await anna.looks();
    const preview = await anna.does({ kind: "close-preview", share });
    expect(preview.closePreview?.mayLack).toBe(true);
    expect(preview.closePreview?.writers).toMatchObject([{ name: "Ben" }]);

    await anna.does({ kind: "stop", share });
    expect(anna.status.work).toHaveLength(1);
    expect(anna.status.work?.[0]).toMatchObject({ share, kind: "close-unkept" });
  });

  it("preserves Ben's unsent draft for 30 days if the owner downgrades him to view-only", async () => {
    const { anna, ben, share } = await shareBetweenHosts("edit");
    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
        paragraph("t1", "Draft before view-only"),
      ]),
    );
    expect(ben.status.others[0]?.unsent).toBe(true);

    await anna.does({ kind: "change-right", share, person: 1, may: "view" });
    await ben.looks();
    expect(ben.status.others[0]?.may).toBe("view");
    expect(ben.status.others[0]?.unsent).toBeUndefined();
    expect(ben.status.work).toHaveLength(1);
    expect(ben.status.work?.[0]).toMatchObject({ share, kind: "unsent" });
  });

  it("classifies a restored held share ahead of backup as held (not wrong), and 3-way merges carried guest edits onto the new share", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit", () => ({
      shows: [paragraph("a1", "Anna v1"), paragraph("b1", "Ben v1")],
    }));

    // Ben edits block b1 locally (unsent).
    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
        ...got.outcome.version.definition.blocks.filter((block) => String(block.blockId) !== "b1"),
        paragraph("b1", "Ben unsent edit"),
      ]),
    );
    expect(ben.status.others[0]?.unsent).toBe(true);

    // Simulate a restored service where the backup is behind Anna's local book (`held: true` + lower `place`).
    const realState = anna.instead.state;
    anna.instead.state = async () => {
      const answered = await anna.service.state();
      if (answered.status !== "ok") return answered;
      return {
        status: "ok",
        value: {
          ...answered.value,
          shares: answered.value.shares.map((s) =>
            s.share === share ? { ...s, place: 1, last: "0".repeat(64), held: true as const } : s,
          ),
        },
      };
    };
    await anna.looks();
    expect(anna.status.own.find((o) => o.share === share)?.standing).toEqual({ kind: "held" });
    anna.instead.state = realState;
    await anna.looks();

    // Anna edits block t1 on her artifact, then reviews and begins the share anew.
    await anna.has.write("Anna newer on new share", {
      canvasId,
      shows: [paragraph("a1", "Anna v1"), paragraph("b1", "Ben v1")],
    });
    const { list } = await anna.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list?.people ?? [])
          .filter((person) => person.own !== true && person.may !== "own")
          .map((person) => ({
            person: person.person,
            may: person.may as "view" | "edit",
            cards: [...person.cards],
          })),
      },
    ];
    const begun = await anna.does({ kind: "begin-anew", shares: [share], reviewed });
    const nextShare = begun.begunAnew?.[0]?.next;
    expect(nextShare).toBeDefined();

    // Ben looks -> his unsent edit on b1 carries over and 3-way merges with Anna's t1 on nextShare!
    await ben.looks();
    await ben.passes(70_000);
    await anna.looks();
    expect(texts(anna.head(canvasId).definition)).toMatchObject({
      t1: "Anna newer on new share",
      b1: "Ben unsent edit",
    });
  });

  it("allows restoring an earlier version that contained a picture removed in the current version, and enforces expectedSequence on restore", async () => {
    const png = picture(4_000);
    const { ben, share } = await shareBetweenHosts("edit", (anna) => {
      const pic = madePicture(anna.has, png);
      return { shows: [pic.block] };
    });

    // Capture the versionId that had the picture.
    const histBefore = await ben.shares.pageHistory(share);
    if (histBefore.outcome.kind !== "ready") throw new Error("expected history");
    const withPicVersionId = histBefore.outcome.history.entries[0]!.versionId;

    // Ben removes the picture and sends that version.
    const got1 = await ben.shares.pageGet({ kind: "share", share });
    if (got1.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got1.outcome.version.canvasId), got1.outcome.version.sequence, [
        paragraph("t1", "Picture removed"),
      ]),
    );
    await ben.passes(70_000);
    await ben.looks();

    const got2 = await ben.shares.pageGet({ kind: "share", share });
    if (got2.outcome.kind !== "ready") throw new Error("expected ready");

    // Stale expectedSequence on restore is refused.
    const staleRestore = await ben.shares.pageEdit(share, {
      kind: "restore",
      command: {
        kind: "canvas-version-restore",
        canvasId: got2.outcome.version.canvasId,
        versionId: decodeCanvasVersionId("99999999-9999-4999-8999-999999999991"),
        targetVersionId: withPicVersionId,
        expectedSequence: got2.outcome.version.sequence + 99,
        scope: { kind: "whole-version" },
        acknowledgeConflicts: true,
        actor: ACTOR,
        issuedAt: decodeUtcTimestamp("2026-04-01T12:00:00.000Z"),
      },
    });
    expect(staleRestore.result.kind).toBe("denied");
    if (staleRestore.result.kind === "denied") {
      expect(staleRestore.result.denialCode).toBe("stale-version");
    }

    // Valid restore brings the picture back without being rejected as a guest-added image.
    const restored = await ben.shares.pageEdit(share, {
      kind: "restore",
      command: {
        kind: "canvas-version-restore",
        canvasId: got2.outcome.version.canvasId,
        versionId: decodeCanvasVersionId("99999999-9999-4999-8999-999999999992"),
        targetVersionId: withPicVersionId,
        expectedSequence: got2.outcome.version.sequence,
        scope: { kind: "whole-version" },
        acknowledgeConflicts: true,
        actor: ACTOR,
        issuedAt: decodeUtcTimestamp("2026-04-01T12:00:00.000Z"),
      },
    });
    expect(restored.result.kind).toBe("accepted");
  });

  it("refuses Keep a copy when an uncached asset cannot be fetched or local enclosures have no room", async () => {
    const png = picture(4_000);
    const { ben, share } = await shareBetweenHosts("view", (anna) => {
      const pic = madePicture(anna.has, png);
      return { shows: [pic.block] };
    });

    // Block fetching the uncached encrypted asset from Connect.
    ben.instead.file = async () => ({ status: "refused" as const, kind: "unavailable" as const });
    const missingCopy = await ben.shares.command({
      kind: "keep-copy",
      from: { kind: "share", share },
    });
    expect(missingCopy.status).toBe("refused");
    if (missingCopy.status === "refused") {
      expect(missingCopy.kind).toBe("unavailable");
    }
    expect(ben.copies).toHaveLength(0);

    // Allow fetching, but simulate insufficient space in Ben's local enclosure store.
    delete ben.instead.file;
    const origKeepBytes = ben.has.enclosures.keepBytes.bind(ben.has.enclosures);
    ben.has.enclosures.keepBytes = () => undefined;
    try {
      const noRoomCopy = await ben.shares.command({
        kind: "keep-copy",
        from: { kind: "share", share },
      });
      expect(noRoomCopy.status).toBe("refused");
      if (noRoomCopy.status === "refused") {
        expect(noRoomCopy.kind).toBe("shares-failed");
      }
      expect(ben.copies).toHaveLength(0);
    } finally {
      ben.has.enclosures.keepBytes = origKeepBytes;
    }

    // Once fetching and local storage both work, Keep a copy succeeds completely.
    const okCopy = await ben.does({ kind: "keep-copy", from: { kind: "share", share } });
    expect(okCopy.copied).toBeDefined();
    expect(ben.copies).toHaveLength(1);
  });

  it("preserves an unsent editor buffer as 30-day kept work when edit right is revoked, without mutating the share", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");

    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    const canvasIdStr = String(got.outcome.version.canvasId);

    // While live edit right still holds, preserve-work is refused (use normal document edit).
    const whileEditable = await ben.shares.pageEdit(share, {
      kind: "preserve-work",
      command: docEdit(canvasIdStr, got.outcome.version.sequence, [
        paragraph("t1", "Still editable"),
      ]).command,
    });
    expect(whileEditable.result.kind).toBe("denied");

    // Anna downgrades Ben to view-only before Ben's local autosave fires.
    const list = await anna.does({ kind: "list", share });
    const benPerson = list.list?.people.find((each) => each.own !== true);
    if (benPerson === undefined) throw new Error("expected Ben in share");
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "view" });
    await ben.looks();

    // Preserving the pending buffer saves 30-day local work without touching the share.
    const preserved = await ben.shares.pageEdit(share, {
      kind: "preserve-work",
      command: docEdit(canvasIdStr, got.outcome.version.sequence, [
        paragraph("t1", "Ben unsent local draft"),
      ]).command,
    });
    expect(preserved.result.kind).toBe("accepted");
    const savedWork = preserved.shares.work?.find(
      (entry) => entry.share === share && entry.kind === "unsent",
    );
    expect(savedWork).toBeDefined();

    // Anna's artifact is completely untouched.
    await ben.passes(70_000);
    await anna.looks();
    expect(texts(anna.head(canvasId).definition)).toMatchObject({ t1: "Lighthouse" });

    // Ben can Keep a copy from the preserved 30-day work with his unsaved text intact.
    const keptCopy = await ben.does({
      kind: "keep-copy",
      from: { kind: "work", workId: savedWork!.workId },
    });
    expect(keptCopy.copied).toBeDefined();
    expect(texts(ben.copies.at(-1)!.definition)).toMatchObject({ t1: "Ben unsent local draft" });
  });

  it("preserves monotonic local edit sequences across background sends without false stale-version conflicts", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");

    const initial = await ben.shares.pageGet({ kind: "share", share });
    if (initial.outcome.kind !== "ready") throw new Error("expected ready");
    const cid = String(initial.outcome.version.canvasId);
    const s0 = initial.outcome.version.sequence;

    // Two consecutive local edits before background send advance sequence twice (s0 + 1, s0 + 2).
    const edit1 = await ben.shares.pageEdit(share, docEdit(cid, s0, [paragraph("t1", "Save 1")]));
    expect(edit1.result.kind).toBe("accepted");
    const s1 =
      edit1.result.kind === "accepted" && "sequence" in edit1.result ? edit1.result.sequence : 0;
    expect(s1).toBe(s0 + 1);

    const edit2 = await ben.shares.pageEdit(share, docEdit(cid, s1, [paragraph("t1", "Save 2")]));
    expect(edit2.result.kind).toBe("accepted");
    const s2 =
      edit2.result.kind === "accepted" && "sequence" in edit2.result ? edit2.result.sequence : 0;
    expect(s2).toBe(s0 + 2);

    // Background send pushes one book entry; exposed sequence stays at s2 (never goes backwards).
    await ben.passes(70_000);
    const afterSend = await ben.shares.pageGet({ kind: "share", share });
    expect(afterSend.outcome.kind).toBe("ready");
    if (afterSend.outcome.kind === "ready") {
      expect(afterSend.outcome.version.sequence).toBe(s2);
    }

    // Continuing to edit from the editor's pinned s2 succeeds instead of tripping stale-version.
    const edit3 = await ben.shares.pageEdit(share, docEdit(cid, s2, [paragraph("t1", "Save 3")]));
    expect(edit3.result.kind).toBe("accepted");
    const s3 =
      edit3.result.kind === "accepted" && "sequence" in edit3.result ? edit3.result.sequence : 0;
    expect(s3).toBe(s2 + 1);

    // Send Save 3, then have Anna write a newer version; Ben's stale s3 IS genuinely rejected.
    await ben.passes(70_000);
    await anna.looks();
    await anna.has.write("Anna newer edit", { canvasId });
    await anna.passes(70_000);
    await ben.looks();

    const staleAfterAnna = await ben.shares.pageEdit(
      share,
      docEdit(cid, s3, [paragraph("t1", "Stale write")]),
    );
    expect(staleAfterAnna.result.kind).toBe("denied");
    if (staleAfterAnna.result.kind === "denied") {
      expect(staleAfterAnna.result.denialCode).toBe("stale-version");
    }
  });

  it("evicts decoded versions when a share ends so the owner's artifact is no longer readable on the guest", async () => {
    const { anna, ben, share } = await shareBetweenHosts("view");

    // Ben opens the share, populating SharedComputer's decoded version cache.
    const beforeEnd = await ben.shares.pageGet({ kind: "share", share });
    expect(beforeEnd.outcome.kind).toBe("ready");

    // Anna stops sharing; Ben sees the signed close and sweeps the share.
    await anna.does({ kind: "stop", share });
    await ben.looks();

    // Neither pageGet nor pageHistory can return the owner's artifact after removal.
    const afterEnd = await ben.shares.pageGet({ kind: "share", share });
    expect(afterEnd.outcome.kind).toBe("unavailable");
    const historyAfterEnd = await ben.shares.pageHistory(share);
    expect(historyAfterEnd.outcome.kind).toBe("unavailable");
  });

  it("rejects stale-editor writes after a background merge and preserves sequence floor across reconcile", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit", () => ({
      shows: [paragraph("a1", "Anna block"), paragraph("b1", "Ben block")],
    }));

    // Ben makes multiple local saves on b1 so his draft sequence exceeds the book place.
    const initial = await ben.shares.pageGet({ kind: "share", share });
    if (initial.outcome.kind !== "ready") throw new Error("expected ready");
    const cid = String(initial.outcome.version.canvasId);
    const s0 = initial.outcome.version.sequence;
    let seq = s0;
    for (let i = 1; i <= 4; i += 1) {
      const res = await ben.shares.pageEdit(
        share,
        docEdit(cid, seq, [
          paragraph("t1", "Lighthouse"),
          paragraph("a1", "Anna block"),
          paragraph("b1", `Ben save ${String(i)}`),
        ]),
      );
      expect(res.result.kind).toBe("accepted");
      seq = res.result.kind === "accepted" && "sequence" in res.result ? res.result.sequence : 0;
    }
    const staleDraftSeq = seq;
    expect(staleDraftSeq).toBeGreaterThan(s0 + 3);

    // Concurrently, Anna changes a1 and publishes to Connect.
    await anna.has.write("Lighthouse", {
      canvasId,
      shows: [paragraph("a1", "Anna concurrent change"), paragraph("b1", "Ben block")],
    });
    await anna.passes(70_000);

    // Ben reads Anna's change and background-sends his merged version.
    await ben.looks();
    await ben.passes(70_000);
    await ben.looks();

    // After background merge changed the document, exposed sequence strictly advances past staleDraftSeq.
    const mergedPage = await ben.shares.pageGet({ kind: "share", share });
    expect(mergedPage.outcome.kind).toBe("ready");
    if (mergedPage.outcome.kind === "ready") {
      expect(mergedPage.outcome.version.sequence).toBeGreaterThan(staleDraftSeq);
      expect(texts(mergedPage.outcome.version.definition)).toMatchObject({
        a1: "Anna concurrent change",
        b1: "Ben save 4",
      });
    }

    // A stale editor pinned at staleDraftSeq MUST be rejected as stale-version (never overwriting Anna's a1).
    const staleAttempt = await ben.shares.pageEdit(
      share,
      docEdit(cid, staleDraftSeq, [
        paragraph("t1", "Lighthouse"),
        paragraph("a1", "Anna block"),
        paragraph("b1", "Stale overwrite"),
      ]),
    );
    expect(staleAttempt.result.kind).toBe("denied");
    if (staleAttempt.result.kind === "denied") {
      expect(staleAttempt.result.denialCode).toBe("stale-version");
    }

    // Even if reconcile runs after Anna appends another version, sequence stays monotonic above staleDraftSeq.
    await anna.has.write("Lighthouse", {
      canvasId,
      shows: [paragraph("a1", "Anna second change"), paragraph("b1", "Ben save 4")],
    });
    await anna.passes(70_000);
    await ben.looks();
    const afterReconcile = await ben.shares.pageGet({ kind: "share", share });
    expect(afterReconcile.outcome.kind).toBe("ready");
    if (afterReconcile.outcome.kind === "ready") {
      expect(afterReconcile.outcome.version.sequence).toBeGreaterThan(staleDraftSeq);
    }
  });

  it("imports a concurrent guest version that races with the owner closing the share", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");

    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
        paragraph("t1", "Concurrent guest win"),
      ]),
    );

    // Intercept Anna's close append: right before her first close hits Connect, Ben publishes his version!
    let raced = false;
    anna.instead.add = async (request) => {
      if (!raced && request.share === share) {
        raced = true;
        delete anna.instead.add;
        await ben.passes(70_000);
      }
      return await anna.service.add(request);
    };

    await anna.does({ kind: "stop", share });
    expect(raced).toBe(true);
    expect(anna.status.own).toEqual([]);
    // Anna's artifact imported Ben's concurrent version before signing the close!
    expect(texts(anna.head(canvasId).definition)).toMatchObject({ t1: "Concurrent guest win" });
  });

  it("rejects begin-anew on stale reviewed membership and resumes cleanly without parallel publishing after interruption", async () => {
    const CARA = "cara@example.com";
    const at = await sharingService({ emails: ["me@example.com", OTHER, CARA] });
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const cara = await SharingHost.signedIn(at, "Cara", CARA);
    const written = await anna.has.write("Roadmap");
    const canvasId = String(written.canvasId);
    const { code: codeBen, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: codeBen, name: "Ben", hasCompared: false });
    await anna.looks();
    const askBen = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: askBen.invitation,
      answer: askBen.answer,
      may: "edit",
      hasCompared: false,
    });

    // Capture a reviewed snapshot containing ONLY Ben before Cara joins.
    const { list: onlyBenList } = await anna.does({ kind: "list", share });
    const staleReviewed = [
      {
        share,
        people: (onlyBenList?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({ person: p.person, may: p.may as "view" | "edit", cards: [...p.cards] })),
      },
    ];

    // Now Cara joins too.
    const { code: codeCara } = await gives(anna, canvasId, "view");
    await cara.does({ kind: "ask", pasted: codeCara, name: "Cara", hasCompared: false });
    await anna.looks();
    const askCara = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: askCara.invitation,
      answer: askCara.answer,
      may: "view",
      hasCompared: false,
    });

    // Submitting the stale snapshot (without Cara) is refused with membership-changed!
    expect(
      await anna.refusal({ kind: "begin-anew", shares: [share], reviewed: staleReviewed }),
    ).toBe("membership-changed");

    // Now review the complete membership (Ben + Cara).
    const { list: fullList } = await anna.does({ kind: "list", share });
    const fullReviewed = [
      {
        share,
        people: (fullList?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({ person: p.person, may: p.may as "view" | "edit", cards: [...p.cards] })),
      },
    ];
    expect(fullReviewed[0]?.people).toHaveLength(2);

    // Interrupt the 2nd guest transfer (Cara's `give`) with a transient error.
    let addCalls = 0;
    let interruptedNextShare: string | undefined;
    anna.instead.add = async (request) => {
      if (request.share !== share) {
        addCalls += 1;
        interruptedNextShare ??= request.share;
        // Call 1: open, Call 2: version, Call 3: give Ben, Call 4: give Cara -> fail transiently!
        if (addCalls === 4) {
          return { status: "refused", kind: "unavailable" };
        }
      }
      return await anna.service.add(request);
    };

    const interrupted = await anna.refusal({
      kind: "begin-anew",
      shares: [share],
      reviewed: fullReviewed,
    });
    expect(interrupted).toBe("unavailable");
    expect(interruptedNextShare).toBeDefined();

    // While interrupted, writing locally does NOT publish in parallel to both shares.
    delete anna.instead.add;
    await anna.has.write("Roadmap mid-replacement", { canvasId });
    await anna.passes(70_000);
    await ben.looks();
    const benPage = await ben.shares.pageGet({ kind: "share", share });
    expect(benPage.outcome.kind).toBe("ready");
    if (benPage.outcome.kind === "ready") {
      expect(texts(benPage.outcome.version.definition)).toEqual({ t1: "Roadmap" });
    }

    // Retrying begin-anew reuses the SAME successor share, transfers Cara (not reinvite), and closes old share!
    const resumed = await anna.does({
      kind: "begin-anew",
      shares: [share],
      reviewed: fullReviewed,
    });
    expect(resumed.begunAnew).toEqual([{ from: share, next: interruptedNextShare, reinvite: [] }]);
    await ben.looks();
    await cara.looks();
    expect(ben.status.others.map((o) => o.share)).toEqual([interruptedNextShare]);
    expect(cara.status.others.map((o) => o.share)).toEqual([interruptedNextShare]);
  }, 15_000);

  it("recovers kept work with missing unplayed video via explicit partial copy while keeping ordinary copy atomic", async () => {
    const png = picture(4_000);
    const clipBytes = picture(16_000);
    const { anna, ben, share } = await shareBetweenHosts("edit", (owner) => {
      const pic = madePicture(owner.has, png);
      const clip = madeVideo(owner.has, clipBytes);
      return { shows: [pic.block, clip.block] };
    });

    // Block media fetches on Ben while he edits text beside the unplayed video (offline/revoked before download).
    ben.instead.file = async () => ({ status: "refused", kind: "unavailable" });
    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    const { version } = got.outcome;
    await ben.shares.pageEdit(
      share,
      docEdit(String(version.canvasId), version.sequence, [
        paragraph("t1", "Ben offline text edit"),
        ...version.definition.blocks.filter((b) => String(b.blockId) !== "t1"),
      ]),
    );
    await ben.shares.idle();

    // Anna stops sharing; Ben sees the share end and restarts Octant (even while offline).
    await anna.does({ kind: "stop", share });
    delete ben.instead.file;
    await ben.looks();
    await ben.restarts();
    ben.instead.state = async () => ({ status: "refused", kind: "unreachable" });
    await ben.looks();

    // Kept work persists across restart and reports missing media cleanly.
    const work = ben.status.work?.find((w) => w.share === share && w.kind === "unsent");
    expect(work).toBeDefined();
    expect(work?.missingMedia).toMatchObject({
      images: 1,
      videos: 1,
      total: 2,
      canFetch: false,
      digest: expect.stringMatching(/^[0-9a-f]{64}$/),
    });

    // Ordinary keep-copy refuses atomically without creating an incomplete copy.
    expect(
      await ben.refusal({ kind: "keep-copy", from: { kind: "work", workId: work!.workId } }),
    ).toBe("media-missing");
    expect(ben.copies).toHaveLength(0);

    // Wrong expectedMissingDigest is rejected with media-changed.
    expect(
      await ben.refusal({
        kind: "keep-work-without-missing-media",
        workId: work!.workId,
        expectedMissingDigest: "0".repeat(64),
      }),
    ).toBe("media-changed");
    expect(ben.copies).toHaveLength(0);

    // Explicit partial-copy recovery succeeds with Ben's edited text and inert placeholders.
    const recovered = await ben.does({
      kind: "keep-work-without-missing-media",
      workId: work!.workId,
      expectedMissingDigest: work!.missingMedia!.digest,
    });
    expect(recovered.copied?.title).toBe("Lighthouse");
    expect(ben.copies).toHaveLength(1);
    const copiedDef = ben.copies[0]!.definition;
    expect(texts(copiedDef)).toMatchObject({ t1: "Ben offline text edit" });
    expect(copiedDef.blocks.some((b) => b.kind === "video" || b.kind === "image")).toBe(false);
    expect(
      copiedDef.blocks.filter((b) => b.kind === "callout" && b.text.includes("placeholder")),
    ).toHaveLength(2);
    // Original 30-day kept work stays intact after recovery!
    expect(ben.status.work?.some((w) => w.workId === work!.workId)).toBe(true);
  });

  it("reconciles removed/downgraded access when resuming begin-anew and handles lost open responses + cross-computer suspension", async () => {
    const CARA = "cara@example.com";
    const at = await sharingService({ emails: ["me@example.com", OTHER, CARA] });
    const anna = await SharingHost.signedIn(at, "Anna");
    const annaTwo = await anna.accepts("Anna-2");
    await annaTwo.looks();
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const cara = await SharingHost.signedIn(at, "Cara", CARA);
    const written = await anna.has.write("Spec");
    const canvasId = String(written.canvasId);
    const { code: codeBen, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: codeBen, name: "Ben", hasCompared: false });
    await anna.looks();
    const askBen = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: askBen.invitation,
      answer: askBen.answer,
      may: "edit",
      hasCompared: false,
    });
    const { code: codeCara } = await gives(anna, canvasId, "edit");
    await cara.does({ kind: "ask", pasted: codeCara, name: "Cara", hasCompared: false });
    await anna.looks();
    const askCara = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: askCara.invitation,
      answer: askCara.answer,
      may: "edit",
      hasCompared: false,
    });
    await annaTwo.looks();
    await annaTwo.has.write("Spec", { canvasId });

    const reviewOf = async () => {
      const { list } = await anna.does({ kind: "list", share });
      return [
        {
          share,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
    };

    // 1. Simulate a lost `open` response: Connect commits `open`, then client sees `unavailable`.
    let droppedOpen = false;
    let committedNextShare: string | undefined;
    anna.instead.add = async (request) => {
      const reply = await anna.service.add(request);
      if (!droppedOpen && request.share !== share && reply.status === "done") {
        droppedOpen = true;
        committedNextShare = request.share;
        return { status: "refused", kind: "unavailable" };
      }
      return reply;
    };
    expect(
      await anna.refusal({ kind: "begin-anew", shares: [share], reviewed: await reviewOf() }),
    ).toBe("unavailable");
    expect(committedNextShare).toBeDefined();

    // 2. Retry adopts the committed successor, transfers Ben, then fails transiently on Cara.
    let successorAdds = 0;
    anna.instead.add = async (request) => {
      if (request.share === committedNextShare) {
        successorAdds += 1;
        // Call 1: initial version, Call 2: give Ben, Call 3: give Cara -> fail transiently!
        if (successorAdds === 3) return { status: "refused", kind: "unavailable" };
      }
      return await anna.service.add(request);
    };
    expect(
      await anna.refusal({ kind: "begin-anew", shares: [share], reviewed: await reviewOf() }),
    ).toBe("unavailable");
    delete anna.instead.add;

    // 3. Second owner computer discovers the open successor and suspends parallel publishing on BOTH books!
    await annaTwo.looks();
    await annaTwo.has.write("Parallel edit while suspended", { canvasId });
    await annaTwo.passes(70_000);
    await ben.looks();
    const benWhileSuspended = await ben.shares.pageGet({ kind: "share", share });
    if (benWhileSuspended.outcome.kind === "ready") {
      expect(texts(benWhileSuspended.outcome.version.definition)).toEqual({ t1: "Spec" });
    }

    // 4. Before retrying, Anna removes Ben and downgrades Cara to view on the predecessor.
    await anna.does({ kind: "end", share, person: 1 });
    await anna.does({ kind: "change-right", share, person: 2, may: "view" });
    const updatedReviewed = await reviewOf();
    expect(updatedReviewed[0]?.people).toHaveLength(1);
    expect(updatedReviewed[0]?.people[0]?.may).toBe("view");

    // 5. Resuming begin-anew revokes Ben from the successor (rotating key) and gives Cara view-only!
    const resumed = await anna.does({
      kind: "begin-anew",
      shares: [share],
      reviewed: updatedReviewed,
    });
    expect(resumed.begunAnew).toEqual([{ from: share, next: committedNextShare, reinvite: [] }]);
    await ben.looks();
    await cara.looks();
    expect(ben.status.others.some((o) => o.share === committedNextShare)).toBe(false);
    expect(cara.status.others.find((o) => o.share === committedNextShare)?.may).toBe("view");
  }, 20_000);

  it("defers closing when artifact is absent and local computer lacks the present key for a guest version", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const annaTwo = await anna.accepts("Anna-2");
    await annaTwo.looks();
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Keyless Close");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();

    // Ben writes a version and publishes it (so a guest version stands in the share).
    const page = await ben.shares.pageGet({ kind: "share", share });
    if (page.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(page.outcome.version.canvasId), page.outcome.version.sequence, [
        paragraph("t1", "Guest version annaTwo cannot decrypt yet"),
      ]),
    );
    await ben.waits();
    expect(ben.status.others[0]?.unsent).toBeUndefined();

    // Strip seals when annaTwo reads the book so annaTwo gets admitted into the book
    // (`elsewhere` - no local artifact) but lacks the present key (`hasPresentKey === false`).
    annaTwo.instead.book = async (targetShare, after) => {
      const reply = await annaTwo.service.book(targetShare, after);
      if (reply.status === "ok" && reply.value.status === "ok") {
        return { ...reply, value: { ...reply.value, seals: [] } };
      }
      return reply;
    };
    await annaTwo.looks();
    await anna.looks();
    await annaTwo.looks();
    // Because the artifact is absent on annaTwo, standing reports `elsewhere` even though
    // annaTwo also lacks the present key for Ben's version.
    expect(annaTwo.own(share).standing).toEqual({ kind: "elsewhere" });

    // Closing from annaTwo MUST defer (`shares-wait`) instead of discarding Ben's unread version!
    expect(await annaTwo.refusal({ kind: "stop", share })).toBe("shares-wait");
    // Share stays open on Connect so Anna's main computer can still read/take in Ben's version!
    await anna.looks();
    expect(anna.status.own.some((o) => o.share === share)).toBe(true);
  }, 15_000);

  it("handles corrupt work cache files cleanly without media-changed loops", async () => {
    const png = picture(4_000);
    const { anna, ben, share } = await shareBetweenHosts("edit", (owner) => {
      const pic = madePicture(owner.has, png);
      return { shows: [pic.block] };
    });

    // Ben caches the picture locally, edits text, then his cached piece on disk is corrupted before the share ends.
    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    const { version } = got.outcome;
    await ben.shares.command({ kind: "cache-media", target: { kind: "share", share } });
    await ben.shares.pageEdit(
      share,
      docEdit(String(version.canvasId), version.sequence, [
        paragraph("t1", "Ben edit beside corrupt cache"),
        ...version.definition.blocks.filter((b) => String(b.blockId) !== "t1"),
      ]),
    );
    await ben.shares.idle();

    // Anna stops the share so Ben preserves kept work (with the picture copied into work shown dir).
    await anna.does({ kind: "stop", share });
    await ben.looks();
    const work = ben.status.work?.find((w) => w.share === share && w.kind === "unsent");
    expect(work).toBeDefined();
    expect(work?.missingMedia).toBeUndefined();

    // Corrupt every cached work piece file on disk (truncate to 5 bytes).
    const { readdirSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const shareRoot = join(ben.has.folder, "connect-shares");
    const accountDir = readdirSync(shareRoot)[0]!;
    const workShownDir = join(shareRoot, accountDir, "work-shown", work!.workId);
    for (const file of readdirSync(workShownDir)) {
      writeFileSync(join(workShownDir, file), Buffer.from("short"));
    }

    // Status immediately sees the damaged file as missing, and partial-copy recovery matches its digest cleanly!
    const refreshedWork = ben.status.work?.find((w) => w.workId === work!.workId);
    expect(refreshedWork?.missingMedia).toMatchObject({
      images: 1,
      total: 1,
      canFetch: false,
    });
    const recovered = await ben.does({
      kind: "keep-work-without-missing-media",
      workId: work!.workId,
      expectedMissingDigest: refreshedWork!.missingMedia!.digest,
    });
    expect(recovered.copied?.title).toBe("Lighthouse");
    expect(ben.copies).toHaveLength(1);
    expect(texts(ben.copies[0]!.definition)).toMatchObject({ t1: "Ben edit beside corrupt cache" });
  }, 15_000);

  it("keeps replacement pending when predecessor close fails, blocks parallel third share, and clears stale suspension after another computer completes it", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const annaTwo = await anna.accepts("Anna-2");
    await annaTwo.looks();
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Replacement Safety");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });
    await annaTwo.looks();
    await annaTwo.has.write("Replacement Safety", { canvasId });

    const reviewOf = async (host: SharingHost) => {
      const { list } = await host.does({ kind: "list", share });
      return [
        {
          share,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
    };

    // 1. Begin anew transfers Ben to the successor, then fails on closing the predecessor.
    let nextShareId: string | undefined;
    anna.instead.add = async (request) => {
      if (request.share !== share) {
        nextShareId = request.share;
        return await anna.service.add(request);
      }
      if (nextShareId !== undefined) {
        // Fail the close of the predecessor share after Ben was transferred to the successor.
        return { status: "refused", kind: "unavailable" };
      }
      return await anna.service.add(request);
    };
    expect(
      await anna.refusal({ kind: "begin-anew", shares: [share], reviewed: await reviewOf(anna) }),
    ).toBe("unavailable");
    delete anna.instead.add;
    expect(nextShareId).toBeDefined();
    await ben.looks();
    expect(ben.status.others.some((o) => o.share === nextShareId)).toBe(true);

    // 2. While the replacement is unresolved, ordinary sharing MUST refuse instead of opening a 3rd parallel share.
    expect(
      await anna.refusal({ kind: "share", canvasId: written.canvasId, may: "view", name: "Anna" }),
    ).toBe("shares-wait");

    // 3. Anna removes Ben on the predecessor; background passes MUST NOT silently close the predecessor with Ben still in the successor!
    await anna.does({ kind: "end", share, person: 1 });
    await anna.passes(70_000);
    await anna.looks();
    expect(anna.status.own.some((o) => o.share === share)).toBe(true);

    // 4. Computer B (`annaTwo`) completes the replacement with the updated membership (Ben excluded).
    await annaTwo.looks();
    const completed = await annaTwo.does({
      kind: "begin-anew",
      shares: [share],
      reviewed: await reviewOf(annaTwo),
    });
    expect(completed.begunAnew).toEqual([{ from: share, next: nextShareId, reinvite: [] }]);
    await ben.looks();
    expect(ben.status.others.some((o) => o.share === nextShareId)).toBe(false);

    // 5. Computer A (`anna`) syncs, prunes its stale PendingReplacement, and resumes publishing on the successor!
    await anna.looks();
    await anna.has.write("Published after Computer B finished replacement", { canvasId });
    await anna.passes(70_000);
    await annaTwo.looks();
    const pageOnNext = await annaTwo.shares.pageGet({
      kind: "share",
      share: nextShareId as typeof share,
    });
    if (pageOnNext.outcome.kind !== "ready") throw new Error("expected successor ready");
    expect(texts(pageOnNext.outcome.version.definition)).toEqual({
      t1: "Published after Computer B finished replacement",
    });
  }, 20_000);

  it("persists auto-pinning media budget per unique draft snapshot across restarts without leaking to new revision-1 drafts", async () => {
    const png1 = picture(4_000);
    const png2 = picture(4_100);
    const { anna, ben, share } = await shareBetweenHosts("edit", (owner) => {
      const pic1 = madePicture(owner.has, png1);
      const pic2 = madePicture(owner.has, png2);
      return { shows: [pic1.block, pic2.block] };
    });

    // Draft #1 (revision 1): Ben edits text, auto-pin caches small media and persists snapshotId + autoPinnedBytes.
    const got1 = await ben.shares.pageGet({ kind: "share", share });
    if (got1.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got1.outcome.version.canvasId), got1.outcome.version.sequence, [
        paragraph("t1", "First draft edit"),
        ...got1.outcome.version.definition.blocks.filter((b) => String(b.blockId) !== "t1"),
      ]),
    );
    await ben.shares.idle();

    // Read persisted guest draft metadata from SQLite across a restart.
    const { readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { openSqlite } = await import("../../persistence/sqlitePort");
    const readGuestDraft = () => {
      const root = join(ben.has.folder, "connect-shares");
      const dir = readdirSync(root)[0]!;
      const db = openSqlite(join(root, dir, "shares.sqlite"));
      try {
        const row = db.prepare("SELECT kept FROM shares WHERE share = ?").get(share) as
          | { readonly kept: string }
          | undefined;
        return row === undefined ? undefined : JSON.parse(row.kept).guest?.draft;
      } finally {
        db.close();
      }
    };

    const draft1BeforeRestart = readGuestDraft();
    expect(draft1BeforeRestart?.revision).toBe(1);
    expect(typeof draft1BeforeRestart?.snapshotId).toBe("string");
    expect(draft1BeforeRestart?.autoPinnedBytes).toBeGreaterThan(0);

    // Restarting preserves snapshotId and autoPinnedBytes.
    await ben.restarts();
    await ben.looks();
    const draft1AfterRestart = readGuestDraft();
    expect(draft1AfterRestart?.snapshotId).toBe(draft1BeforeRestart?.snapshotId);
    expect(draft1AfterRestart?.autoPinnedBytes).toBe(draft1BeforeRestart?.autoPinnedBytes);

    // Send Draft #1, then start Draft #2 (also revision 1!): must get a fresh snapshotId and 0 spent bytes!
    await ben.waits();
    expect(readGuestDraft()).toBeUndefined();
    const got2 = await ben.shares.pageGet({ kind: "share", share });
    if (got2.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got2.outcome.version.canvasId), got2.outcome.version.sequence, [
        paragraph("t1", "Second draft edit"),
        ...got2.outcome.version.definition.blocks.filter((b) => String(b.blockId) !== "t1"),
      ]),
    );
    const draft2 = readGuestDraft();
    expect(draft2?.revision).toBe(1);
    expect(typeof draft2?.snapshotId).toBe("string");
    expect(draft2?.snapshotId).not.toBe(draft1BeforeRestart?.snapshotId);
    expect(draft2?.autoPinnedBytes).toBe(0);
    await anna.looks();
  }, 15_000);

  it("closes an unfinished successor when stopping the predecessor directly so a revoked guest never receives later edits", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Initial Secret");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();

    const { list } = await anna.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];

    // 1. Transfer Ben to the successor and fail closing the predecessor.
    let nextShareId: string | undefined;
    anna.instead.add = async (request) => {
      if (request.share !== share) {
        nextShareId = request.share;
        return await anna.service.add(request);
      }
      if (nextShareId !== undefined) {
        return { status: "refused", kind: "unavailable" };
      }
      return await anna.service.add(request);
    };
    expect(await anna.refusal({ kind: "begin-anew", shares: [share], reviewed })).toBe(
      "unavailable",
    );
    delete anna.instead.add;
    expect(nextShareId).toBeDefined();
    await ben.looks();
    expect(ben.status.others.some((o) => o.share === nextShareId)).toBe(true);

    // 2. Remove Ben from the predecessor, then explicitly Stop sharing for everybody on the predecessor.
    await anna.does({ kind: "end", share, person: 1 });
    await anna.does({ kind: "stop", share });

    // 3. Write a new confidential version and allow full synchronization: BOTH shares must be closed!
    await anna.has.write("Confidential after stop", { canvasId });
    await anna.passes(70_000);
    await ben.looks();
    expect(anna.status.own).toEqual([]);
    expect(ben.status.others.some((o) => o.share === share)).toBe(false);
    expect(ben.status.others.some((o) => o.share === nextShareId)).toBe(false);
    const attempt = await ben.shares.pageGet({
      kind: "share",
      share: nextShareId as typeof share,
    });
    expect(attempt.outcome.kind).toBe("unavailable");
  }, 15_000);

  it("refuses to close a predecessor during leaving({all:true}) when its successor fails to close, and ignores stale Stop on a completed replacement", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Before Replacement");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();

    const reviewOf = async (targetShare: typeof share) => {
      const { list } = await anna.does({ kind: "list", share: targetShare });
      return [
        {
          share: targetShare,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
    };

    // 1. Interrupt replacement after transferring Ben to successor, then remove Ben from predecessor.
    let nextShareId: string | undefined;
    anna.instead.add = async (request) => {
      if (request.share !== share) {
        nextShareId = request.share;
        return await anna.service.add(request);
      }
      if (nextShareId !== undefined) return { status: "refused", kind: "unavailable" };
      return await anna.service.add(request);
    };
    expect(
      await anna.refusal({ kind: "begin-anew", shares: [share], reviewed: await reviewOf(share) }),
    ).toBe("unavailable");
    delete anna.instead.add;
    expect(nextShareId).toBeDefined();
    await anna.does({ kind: "end", share, person: 1 });

    // 2. During leaving({all:true}), fail closing the successor: predecessor MUST stay open!
    anna.instead.add = async (request) => {
      if (request.share === nextShareId) return { status: "refused", kind: "unavailable" };
      return await anna.service.add(request);
    };
    const leaving = await anna.shares.leaving({ all: true });
    delete anna.instead.add;
    expect(leaving.status).toBe("incomplete");

    // 3. Accept a new owner computer and write confidential text: BOTH books stay suspended so Ben never reads it!
    const annaNew = await anna.accepts("Anna-New");
    await annaNew.looks();
    await annaNew.has.write("Confidential after removal", { canvasId });
    await annaNew.passes(70_000);
    await ben.looks();
    const benRead = await ben.shares.pageGet({
      kind: "share",
      share: nextShareId as typeof share,
    });
    if (benRead.outcome.kind === "ready") {
      expect(texts(benRead.outcome.version.definition)).toEqual({ t1: "Before Replacement" });
    }

    // 4. Complete Begin anew properly (Ben excluded), then start a second share with Ben and complete Begin anew,
    //    then submit a STALE Stop against the already-replaced predecessor: legitimate successor MUST stay open!
    const written2 = await anna.has.write("Stale Stop Check");
    const canvasId2 = String(written2.canvasId);
    const { code: code2, share: share2 } = await gives(anna, canvasId2, "edit");
    await ben.does({ kind: "ask", pasted: code2, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask2 = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask2.invitation,
      answer: ask2.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();

    const begun = await anna.does({
      kind: "begin-anew",
      shares: [share2],
      reviewed: await reviewOf(share2),
    });
    const replacedNext = begun.begunAnew?.[0]?.next;
    expect(replacedNext).toBeDefined();
    // Submit stale Stop against old share2 after replacement completed.
    await anna.does({ kind: "stop", share: share2 });
    await anna.looks();
    await ben.looks();
    expect(anna.status.own.some((o) => o.share === replacedNext)).toBe(true);
    expect(ben.status.others.some((o) => o.share === replacedNext)).toBe(true);
  }, 20_000);

  it("atomically rejects predecessor close during sign-out when another owner computer opens a replacement concurrently", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const annaTwo = await anna.accepts("Anna-2");
    await annaTwo.looks();
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Concurrent Race");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });
    await anna.looks();
    await annaTwo.looks();
    await anna.looks();
    await annaTwo.looks();
    await annaTwo.has.write("Concurrent Race", { canvasId });
    await ben.looks();

    const { list } = await annaTwo.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];

    // Right as `anna` submits its signed `close` during `leaving({all:true})`, `annaTwo`
    // concurrently starts `begin-anew` (transfers Ben into a successor, then fails closing `share`).
    let raceTriggered = false;
    let racedNextShare: string | undefined;
    anna.instead.add = async (request) => {
      if (!raceTriggered && request.share === share) {
        raceTriggered = true;
        annaTwo.instead.add = async (req2) => {
          if (req2.share !== share) {
            racedNextShare = req2.share;
            return await annaTwo.service.add(req2);
          }
          if (racedNextShare !== undefined) {
            return { status: "refused", kind: "unavailable" };
          }
          return await annaTwo.service.add(req2);
        };
        await annaTwo.refusal({ kind: "begin-anew", shares: [share], reviewed });
        delete annaTwo.instead.add;
        // Remove Ben on predecessor right after the interrupted replacement.
        await annaTwo.does({ kind: "end", share, person: 1 });
      }
      return await anna.service.add(request);
    };

    // Connect MUST atomically reject `anna`'s signed close without `next` while `racedNextShare` is open!
    const leaving = await anna.shares.leaving({ all: true });
    delete anna.instead.add;
    expect(raceTriggered).toBe(true);
    expect(racedNextShare).toBeDefined();
    expect(leaving.status).toBe("incomplete");

    // Even a newly admitted owner computer (explicitly admitted to the book!) sees the predecessor
    // still open and keeps publishing suspended!
    const annaThree = await anna.accepts("Anna-3");
    await annaThree.looks();
    await annaTwo.looks();
    await annaThree.looks();
    await annaThree.has.write("Confidential after removal", { canvasId });
    await annaThree.passes(70_000);
    await ben.looks();
    const benRead = await ben.shares.pageGet({
      kind: "share",
      share: racedNextShare as typeof share,
    });
    if (benRead.outcome.kind === "ready") {
      expect(texts(benRead.outcome.version.definition)).toEqual({ t1: "Concurrent Race" });
    }
  }, 20_000);

  it("blocks delayed replacement from disclosing confidential edits to a guest concurrently removed on another owner computer", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const annaTwo = await anna.accepts("Anna-2");
    await annaTwo.looks();
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);

    // Ben shares ANOTHER artifact with Anna so Ben remains a known guest of Anna's even after removal from `share`.
    const otherWritten = await anna.has.write("Other Shared Doc");
    const { code: otherCode, share: otherShare } = await gives(
      anna,
      String(otherWritten.canvasId),
      "view",
    );
    await ben.does({ kind: "ask", pasted: otherCode, name: "Ben", hasCompared: false });
    await anna.looks();
    const otherAsk = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: otherAsk.invitation,
      answer: otherAsk.answer,
      may: "view",
      hasCompared: false,
    });

    const written = await anna.has.write("Initial Public Text");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });
    await anna.looks();
    await annaTwo.looks();
    await anna.looks();
    await annaTwo.looks();
    await annaTwo.has.write("Confidential after removal", { canvasId });
    await ben.looks();

    const { list } = await annaTwo.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];

    // Variant 1: Right after `annaTwo` opens the successor and uploads "Confidential after removal",
    // `anna` removes Ben from the predecessor BEFORE `annaTwo` grants Ben the successor!
    let nextShareId: string | undefined;
    let removedMidFlight = false;
    annaTwo.instead.add = async (request) => {
      if (request.share !== share && request.share !== otherShare) {
        if (nextShareId === undefined) {
          nextShareId = request.share;
        } else if (
          !removedMidFlight &&
          request.entries.some(
            (entry) =>
              (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
          )
        ) {
          removedMidFlight = true;
          await anna.does({ kind: "end", share, person: 1 });
        }
      }
      return await annaTwo.service.add(request);
    };

    const refusal = await annaTwo.refusal({ kind: "begin-anew", shares: [share], reviewed });
    delete annaTwo.instead.add;
    expect(removedMidFlight).toBe(true);
    expect(nextShareId).toBeDefined();
    expect(refusal).toBe("membership-changed");

    // Ben MUST NEVER gain access to the successor or read "Confidential after removal"!
    await ben.looks();
    expect(ben.status.others.some((o) => o.share === nextShareId)).toBe(false);
    const leaked = await ben.shares.pageGet({
      kind: "share",
      share: nextShareId as typeof share,
    });
    expect(leaked.outcome.kind).toBe("unavailable");
  }, 20_000);

  it("blocks delayed replacement give after another owner computer removes the guest and completes replacement with an empty guest list", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const annaTwo = await anna.accepts("Anna-2");
    await annaTwo.looks();
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);

    // Ben shares ANOTHER artifact with Anna so Ben remains a known guest of Anna's even after removal from `share`.
    const otherWritten = await anna.has.write("Other Shared Doc");
    const { code: otherCode, share: otherShare } = await gives(
      anna,
      String(otherWritten.canvasId),
      "view",
    );
    await ben.does({ kind: "ask", pasted: otherCode, name: "Ben", hasCompared: false });
    await anna.looks();
    const otherAsk = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: otherAsk.invitation,
      answer: otherAsk.answer,
      may: "view",
      hasCompared: false,
    });

    const written = await anna.has.write("Initial Public Text");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });
    await anna.looks();
    await annaTwo.looks();
    await anna.looks();
    await annaTwo.looks();
    await annaTwo.has.write("Confidential after removal", { canvasId });
    await ben.looks();

    const { list } = await annaTwo.does({ kind: "list", share });
    const reviewedWithBen = [
      {
        share,
        people: (list?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];

    // 1. Anna-2 opens the successor and uploads "Confidential after removal".
    // 2. Right as Anna-2's delayed `give(Ben)` arrives, Anna removes Ben AND completes replacement
    //    with an empty guest list (closing `share` with `close { next: nextShareId }`).
    let nextShareId: string | undefined;
    let completedEmptyMidFlight = false;
    let sawReplacingGuard = false;
    annaTwo.instead.add = async (request) => {
      if (request.share !== share && request.share !== otherShare) {
        if (nextShareId === undefined) {
          nextShareId = request.share;
        } else if (
          !completedEmptyMidFlight &&
          request.entries.some(
            (entry) =>
              (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
          )
        ) {
          completedEmptyMidFlight = true;
          sawReplacingGuard = request.replacing === share;
          await anna.does({ kind: "end", share, person: 1 });
          const emptyCompleted = await anna.does({
            kind: "begin-anew",
            shares: [share],
            reviewed: [{ share, people: [] }],
          });
          expect(emptyCompleted.begunAnew).toEqual([
            { from: share, next: nextShareId, reinvite: [] },
          ]);
        }
      }
      return await annaTwo.service.add(request);
    };

    const refusal = await annaTwo.refusal({
      kind: "begin-anew",
      shares: [share],
      reviewed: reviewedWithBen,
    });
    delete annaTwo.instead.add;
    expect(completedEmptyMidFlight).toBe(true);
    expect(sawReplacingGuard).toBe(true);
    expect(nextShareId).toBeDefined();
    expect(refusal).toBe("share-over");

    // 3. Ben MUST NEVER receive the successor or read "Confidential after removal"!
    await ben.looks();
    expect(ben.status.others.some((o) => o.share === nextShareId)).toBe(false);
    const leaked = await ben.shares.pageGet({
      kind: "share",
      share: nextShareId as typeof share,
    });
    expect(leaked.outcome.kind).toBe("unavailable");

    // 4. Legitimate post-replacement sharing on the completed successor still works normally!
    await anna.looks();
    const { list: otherList } = await anna.does({ kind: "list", share: otherShare });
    const benInOther = otherList?.people.find((p) => p.own !== true && p.may !== "own");
    expect(benInOther).toBeDefined();
    const postShare = await anna.does({
      kind: "share",
      canvasId: written.canvasId,
      may: "view",
      name: "Anna",
      known: { share: otherShare, person: benInOther!.person },
    });
    expect(postShare.share).toBe(nextShareId);
    await ben.looks();
    expect(ben.status.others.some((o) => o.share === nextShareId)).toBe(true);
  }, 20_000);

  it("rejects predecessor close atomically when a concurrent successor write lands just before close", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const annaTwo = await anna.accepts("Anna-2");
    await annaTwo.looks();
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);

    const written = await anna.has.write("Initial Public Text");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });
    await anna.looks();
    await annaTwo.looks();
    await anna.looks();
    await annaTwo.looks();
    await annaTwo.has.write("Initial Public Text", { canvasId });
    await ben.looks();

    const { list } = await anna.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];

    let nextShareId: string | undefined;
    let sawNextHead = false;
    let racedSuccessorBeforeClose = false;
    anna.instead.add = async (request) => {
      if (request.share !== share) {
        nextShareId = request.share;
        return await anna.service.add(request);
      }
      if (
        !racedSuccessorBeforeClose &&
        nextShareId !== undefined &&
        request.entries.some(
          (entry) =>
            (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "close",
        )
      ) {
        racedSuccessorBeforeClose = true;
        sawNextHead = request.nextHead !== undefined;
        // Another owner computer mutates `nextShareId` right before `anna`'s close lands!
        await annaTwo.looks();
        await annaTwo.does({
          kind: "change-right",
          share: nextShareId as typeof share,
          person: 1,
          may: "view",
        });
      }
      return await anna.service.add(request);
    };

    // Connect MUST atomically reject `anna`'s close because `nextShareId` moved past `nextHead`!
    const refusal = await anna.refusal({
      kind: "begin-anew",
      shares: [share],
      reviewed,
    });
    delete anna.instead.add;
    expect(racedSuccessorBeforeClose).toBe(true);
    expect(sawNextHead).toBe(true);
    expect(refusal).toBe("membership-changed");
    // Predecessor stays open (never finalized blindly over a mutated successor)!
    await anna.looks();
    expect(anna.status.own.some((o) => o.share === share)).toBe(true);
  }, 20_000);

  it("revalidates refreshed successor membership and rights before capturing nextHead so a temporary concurrent upgrade never sticks", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const annaTwo = await anna.accepts("Anna-2");
    await annaTwo.looks();
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);

    const written = await anna.has.write("View-Only Review");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "view");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "view",
      hasCompared: false,
    });
    await anna.looks();
    await annaTwo.looks();
    await anna.looks();
    await annaTwo.looks();
    await annaTwo.has.write("View-Only Review", { canvasId });
    await ben.looks();

    const reviewOf = async (host: SharingHost) => {
      const { list } = await host.does({ kind: "list", share });
      return [
        {
          share,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
    };

    // 1. Interrupt initial replacement after transferring Ben (view-only) into `nextShare`.
    let nextShareId: string | undefined;
    anna.instead.add = async (request) => {
      if (request.share !== share) {
        nextShareId = request.share;
        return await anna.service.add(request);
      }
      if (nextShareId !== undefined) return { status: "refused", kind: "unavailable" };
      return await anna.service.add(request);
    };
    const reviewedView = await reviewOf(anna);
    expect(
      await anna.refusal({ kind: "begin-anew", shares: [share], reviewed: reviewedView }),
    ).toBe("unavailable");
    delete anna.instead.add;
    expect(nextShareId).toBeDefined();

    // 2. Anna resumes `begin-anew` with Ben reviewed as view-only.
    //    During Anna's second `state()` call (the pre-give refresh AFTER reconciliation),
    //    Anna-2 temporarily upgrades Ben to `edit` on `share`, resumes replacement (upgrading Ben
    //    to `edit` on `nextShare`), fails on closing `share`, and restores `share` back to `view`!
    let stateCalls = 0;
    let injectedUpgrade = false;
    anna.instead.state = async () => {
      stateCalls += 1;
      if (stateCalls === 2 && !injectedUpgrade) {
        injectedUpgrade = true;
        await annaTwo.looks();
        await annaTwo.does({ kind: "change-right", share, person: 1, may: "edit" });
        const reviewedEdit = await reviewOf(annaTwo);
        annaTwo.instead.add = async (req2) => {
          if (req2.share === share) return { status: "refused", kind: "unavailable" };
          return await annaTwo.service.add(req2);
        };
        expect(
          await annaTwo.refusal({ kind: "begin-anew", shares: [share], reviewed: reviewedEdit }),
        ).toBe("unavailable");
        delete annaTwo.instead.add;
        await annaTwo.does({ kind: "change-right", share, person: 1, may: "view" });
      }
      return await anna.service.state();
    };

    // 3. Anna's refresh imports Ben's edit upgrade on `nextShare` while `share` again matches
    //    `reviewedView`. Anna MUST detect the successor discrepancy and refuse to close!
    const refusal = await anna.refusal({
      kind: "begin-anew",
      shares: [share],
      reviewed: reviewedView,
    });
    delete anna.instead.state;
    expect(injectedUpgrade).toBe(true);
    expect(refusal).toBe("membership-changed");
    await anna.looks();
    expect(anna.status.own.some((o) => o.share === share)).toBe(true);

    // 4. Retrying `begin-anew` with `reviewedView` reconciles `nextShare` back to view-only and closes cleanly.
    const completed = await anna.does({
      kind: "begin-anew",
      shares: [share],
      reviewed: reviewedView,
    });
    expect(completed.begunAnew).toEqual([{ from: share, next: nextShareId, reinvite: [] }]);
    await ben.looks();
    const benNext = ben.status.others.find((o) => o.share === nextShareId);
    expect(benNext?.may).toBe("view");
  }, 20_000);

  it("reconciles a newly added guest computer onto the successor instead of silently omitting it on resumed begin-anew", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);

    const written = await anna.has.write("Two Computers");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();

    const reviewOf = async () => {
      const { list } = await anna.does({ kind: "list", share });
      return [
        {
          share,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
    };

    // 1. Interrupt replacement after transferring Ben (1 card) into `nextShare`.
    let nextShareId: string | undefined;
    anna.instead.add = async (request) => {
      if (request.share !== share) {
        nextShareId = request.share;
        return await anna.service.add(request);
      }
      if (nextShareId !== undefined) return { status: "refused", kind: "unavailable" };
      return await anna.service.add(request);
    };
    expect(
      await anna.refusal({ kind: "begin-anew", shares: [share], reviewed: await reviewOf() }),
    ).toBe("unavailable");
    delete anna.instead.add;
    expect(nextShareId).toBeDefined();

    // 2. Ben adds a second computer (`benTwo`) which is admitted to the predecessor `share`,
    //    while its admission to `nextShare` fails.
    const benTwo = await ben.accepts("Ben-2", OTHER);
    await benTwo.looks();
    ben.instead.add = async (request) => {
      if (request.share === nextShareId) return { status: "refused", kind: "unavailable" };
      return await ben.service.add(request);
    };
    await ben.looks();
    delete ben.instead.add;

    // 3. Anna refreshes, reviews Ben with BOTH cards, and resumes `begin-anew`.
    await anna.looks();
    const reviewedTwoCards = await reviewOf();
    expect(reviewedTwoCards[0]?.people[0]?.cards).toHaveLength(2);
    const completed = await anna.does({
      kind: "begin-anew",
      shares: [share],
      reviewed: reviewedTwoCards,
    });
    expect(completed.begunAnew).toEqual([{ from: share, next: nextShareId, reinvite: [] }]);

    // 4. Ben's second computer MUST immediately open `nextShare` (without relying on `ben` to admit it),
    //    and Ben's first computer must also keep working on `nextShare`!
    await benTwo.looks();
    expect(benTwo.status.others.some((o) => o.share === nextShareId)).toBe(true);
    const pageTwo = await benTwo.shares.pageGet({
      kind: "share",
      share: nextShareId as typeof share,
    });
    if (pageTwo.outcome.kind !== "ready") throw new Error("expected Ben-2 ready on nextShare");
    expect(texts(pageTwo.outcome.version.definition)).toEqual({ t1: "Two Computers" });

    await ben.looks();
    const pageOne = await ben.shares.pageGet({
      kind: "share",
      share: nextShareId as typeof share,
    });
    if (pageOne.outcome.kind !== "ready") throw new Error("expected Ben-1 ready on nextShare");
    expect(texts(pageOne.outcome.version.definition)).toEqual({ t1: "Two Computers" });
  }, 20_000);

  it("carries over a guest's unsent draft automatically after delayed readmission via new invitation", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
    await anna.passes(70_000);
    await ben.passes(70_000);

    // Ben makes an unsent edit on the old share.
    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
        paragraph("t1", "Delayed reinvite carried edit"),
      ]),
    );
    expect(ben.status.others[0]?.unsent).toBe(true);

    // Anna runs `begin-anew`, simulating `no-card` for Ben so he must be reinvited later.
    const { list } = await anna.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list?.people ?? [])
          .filter((person) => person.own !== true && person.may !== "own")
          .map((person) => ({
            person: person.person,
            may: person.may as "view" | "edit",
            cards: [...person.cards],
          })),
      },
    ];
    anna.instead.add = async (request) => {
      if (
        request.share !== share &&
        request.entries.some(
          (entry) => (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
        )
      ) {
        return { status: "not-taken", why: "no-card" };
      }
      return await anna.service.add(request);
    };
    const begun = await anna.does({ kind: "begin-anew", shares: [share], reviewed });
    delete anna.instead.add;
    const nextShare = begun.begunAnew?.[0]?.next;
    expect(nextShare).toBeDefined();
    expect(begun.begunAnew?.[0]?.reinvite).toHaveLength(1);

    // Ben syncs BEFORE being reinvited: old share ends and draft is promoted to 30-day kept work.
    await ben.looks();
    expect(ben.status.others).toEqual([]);
    expect(ben.status.work?.some((w) => w.share === share && w.kind === "unsent")).toBe(true);

    // Later, Anna sends a new invitation for the artifact (which now uses `nextShare`) and lets Ben in.
    const invite = await anna.does({
      kind: "share",
      canvasId: canvasId as typeof got.outcome.version.canvasId,
      may: "edit",
      name: "Anna",
    });
    expect(invite.share).toBe(nextShare);
    expect(invite.code).toBeDefined();
    await ben.does({ kind: "ask", pasted: invite.code!, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "edit",
      hasCompared: false,
    });

    // Ben looks: his unsent kept work carries over automatically into `nextShare` and sends to Anna!
    await ben.looks();
    expect(ben.status.work ?? []).toEqual([]);
    expect(ben.status.others).toMatchObject([{ share: nextShare, unsent: true }]);
    await ben.passes(70_000);
    await anna.looks();
    expect(texts(anna.head(canvasId).definition)).toEqual({
      t1: "Delayed reinvite carried edit",
    });
  }, 20_000);

  it("refuses begin-anew with artifact-elsewhere on an owner computer that does not hold the local artifact", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const annaTwo = await anna.accepts("Anna-2");
    await annaTwo.looks();
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);

    const written = await anna.has.write("Only On Computer One");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "view");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask.invitation,
      answer: ask.answer,
      may: "view",
      hasCompared: false,
    });
    await anna.looks();
    await annaTwo.looks();
    await anna.looks();
    await annaTwo.looks();

    // `annaTwo` does NOT hold the local artifact (standing is `elsewhere`).
    expect(annaTwo.own(share).canvasId).toBeUndefined();
    const { list } = await annaTwo.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];
    expect(await annaTwo.refusal({ kind: "begin-anew", shares: [share], reviewed })).toBe(
      "artifact-elsewhere",
    );
  }, 20_000);

  it("preserves unrelated owner edits on delayed readmission after preserve-work and keeps baseless drafts manual", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Two Blocks", {
      shows: [paragraph("b1", "Block 1 original"), paragraph("b2", "Block 2 original")],
    });
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask1 = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask1.invitation,
      answer: ask1.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();
    await anna.passes(70_000);
    await ben.passes(70_000);

    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    const cid = String(got.outcome.version.canvasId);
    const seq = got.outcome.version.sequence;

    // Anna independently edits Block 2 and begins anew without Ben (simulating `no-card`),
    // while Ben had an unsaved edit to Block 1 that gets saved via `preserve-work`.
    await anna.has.write("Two Blocks", {
      canvasId,
      shows: [paragraph("b1", "Block 1 original"), paragraph("b2", "Block 2 edited by Anna")],
    });
    await anna.passes(70_000);
    await anna.looks();
    await ben.looks();

    const { list } = await anna.does({ kind: "list", share });
    // Downgrade Ben to view-only before preserve-work so preserve-work captures Ben's Block 1 edit.
    const benPerson = list?.people.find((p) => p.own !== true);
    if (benPerson === undefined) throw new Error("expected Ben");
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "view" });
    await ben.looks();

    const preserved = await ben.shares.pageEdit(share, {
      kind: "preserve-work",
      command: docEdit(cid, seq, [
        paragraph("t1", "Two Blocks"),
        paragraph("b1", "Block 1 edited by Ben"),
        paragraph("b2", "Block 2 original"),
      ]).command,
    });
    expect(preserved.result.kind).toBe("accepted");
    expect(preserved.workId).toBeDefined();

    // Anna begins anew (simulating `no-card` so old share closes without Ben), then reinvites Ben.
    anna.instead.add = async (request) => {
      if (
        request.share !== share &&
        request.entries.some(
          (entry) => (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
        )
      ) {
        return { status: "not-taken", why: "no-card" };
      }
      return await anna.service.add(request);
    };
    const { list: list2 } = await anna.does({ kind: "list", share });
    const reviewed2 = [
      {
        share,
        people: (list2?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];
    const begun = await anna.does({ kind: "begin-anew", shares: [share], reviewed: reviewed2 });
    delete anna.instead.add;
    const nextShare = begun.begunAnew?.[0]?.next;
    expect(nextShare).toBeDefined();
    await ben.looks();

    // Reinvite Ben into `nextShare` with edit rights: 3-way merge MUST preserve BOTH edits!
    const invite = await anna.does({
      kind: "share",
      canvasId: canvasId as typeof got.outcome.version.canvasId,
      may: "edit",
      name: "Anna",
    });
    await ben.does({ kind: "ask", pasted: invite.code!, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask2 = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask2.invitation,
      answer: ask2.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();
    await ben.passes(70_000);
    await anna.looks();
    expect(texts(anna.head(canvasId).definition)).toEqual({
      t1: "Two Blocks",
      b1: "Block 1 edited by Ben",
      b2: "Block 2 edited by Anna",
    });

    // Now verify a baseless kept work (no trustworthy base) stays in Kept work and NEVER overwrites Anna's edits!
    const { readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { openSqlite } = await import("../../persistence/sqlitePort");

    // Anna makes another edit to b2 and begins anew without Ben (after Ben creates a preserved work
    // whose stored `base` is absent, simulating a legacy/unprovable kept work).
    const gotNext = await ben.shares.pageGet({
      kind: "share",
      share: nextShare as typeof share,
    });
    if (gotNext.outcome.kind !== "ready") throw new Error("expected ready");
    await anna.has.write("Two Blocks", {
      canvasId,
      shows: [paragraph("b1", "Block 1 edited by Ben"), paragraph("b2", "Block 2 Anna v3")],
    });
    await anna.passes(70_000);
    await anna.looks();

    // Downgrade Ben, preserve work with a non-matching sequence so no trustworthy base exists.
    const { list: listNext } = await anna.does({
      kind: "list",
      share: nextShare as typeof share,
    });
    const benNext = listNext?.people.find((p) => p.own !== true);
    if (benNext === undefined) throw new Error("expected Ben in nextShare");
    await anna.does({
      kind: "change-right",
      share: nextShare as typeof share,
      person: benNext.person,
      may: "view",
    });
    await ben.looks();
    const baseless = await ben.shares.pageEdit(nextShare as typeof share, {
      kind: "preserve-work",
      command: docEdit(String(gotNext.outcome.version.canvasId), 999, [
        paragraph("b1", "Ben baseless edit"),
        paragraph("b2", "Block 2 stale text"),
      ]).command,
    });
    expect(baseless.result.kind).toBe("accepted");
    // Confirm the saved SQLite work row has no `base`.
    const shareRoot = join(ben.has.folder, "connect-shares");
    const dbPath = join(shareRoot, readdirSync(shareRoot)[0]!, "shares.sqlite");
    const sqlite = openSqlite(dbPath);
    try {
      const row = sqlite
        .prepare("SELECT kept FROM work WHERE work_id = ?")
        .get(baseless.workId!) as { readonly kept: string } | undefined;
      expect(JSON.parse(row!.kept).base).toBeUndefined();
    } finally {
      sqlite.close();
    }

    // Begin anew again without Ben, then reinvite Ben: baseless work must stay in Kept work,
    // and Anna's Block 2 v3 edit must remain completely untouched!
    anna.instead.add = async (request) => {
      if (
        request.share !== nextShare &&
        request.entries.some(
          (entry) => (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
        )
      ) {
        return { status: "not-taken", why: "no-card" };
      }
      return await anna.service.add(request);
    };
    const { list: listNext2 } = await anna.does({
      kind: "list",
      share: nextShare as typeof share,
    });
    const reviewedNext = [
      {
        share: nextShare as typeof share,
        people: (listNext2?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];
    const begun2 = await anna.does({
      kind: "begin-anew",
      shares: [nextShare as typeof share],
      reviewed: reviewedNext,
    });
    delete anna.instead.add;
    const thirdShare = begun2.begunAnew?.[0]?.next;
    expect(thirdShare).toBeDefined();
    await ben.looks();

    const invite2 = await anna.does({
      kind: "share",
      canvasId: canvasId as typeof got.outcome.version.canvasId,
      may: "edit",
      name: "Anna",
    });
    await ben.does({ kind: "ask", pasted: invite2.code!, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask3 = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask3.invitation,
      answer: ask3.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();
    await ben.passes(70_000);
    await anna.looks();

    // Baseless work stayed in Kept work for manual recovery, and Anna's Block 2 v3 was NOT reverted!
    expect(ben.status.work?.some((w) => w.workId === baseless.workId)).toBe(true);
    expect(texts(anna.head(canvasId).definition)).toEqual({
      t1: "Two Blocks",
      b1: "Block 1 edited by Ben",
      b2: "Block 2 Anna v3",
    });
  }, 25_000);

  it("sweeps expired 30-day kept drafts before delayed carry-over and never publishes superseded drafts", async () => {
    // Part A: Expired draft (31 days old) must be swept BEFORE carry-over runs.
    {
      const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
      await anna.passes(70_000);
      await ben.passes(70_000);

      const got = await ben.shares.pageGet({ kind: "share", share });
      if (got.outcome.kind !== "ready") throw new Error("expected ready");
      await ben.shares.pageEdit(
        share,
        docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
          paragraph("t1", "Expired 31-day draft"),
        ]),
      );

      // Begin anew without Ben (`no-card`) so Ben's draft moves to 30-day Kept work.
      const { list } = await anna.does({ kind: "list", share });
      const reviewed = [
        {
          share,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
      anna.instead.add = async (request) => {
        if (
          request.share !== share &&
          request.entries.some(
            (entry) =>
              (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
          )
        ) {
          return { status: "not-taken", why: "no-card" };
        }
        return await anna.service.add(request);
      };
      const begun = await anna.does({ kind: "begin-anew", shares: [share], reviewed });
      delete anna.instead.add;
      const nextShare = begun.begunAnew?.[0]?.next;
      expect(nextShare).toBeDefined();
      await ben.looks();
      expect(ben.status.work?.some((w) => w.share === share)).toBe(true);

      // Reinvite Ben as view-only first (kept work stays parked while view-only).
      const invite = await anna.does({
        kind: "share",
        canvasId: canvasId as typeof got.outcome.version.canvasId,
        may: "view",
        name: "Anna",
      });
      await ben.does({ kind: "ask", pasted: invite.code!, name: "Ben", hasCompared: false });
      await anna.looks();
      const ask = anna.status.asks[0]!;
      await anna.does({
        kind: "let-in",
        invitation: ask.invitation,
        answer: ask.answer,
        may: "view",
        hasCompared: false,
      });
      await ben.looks();
      expect(ben.status.work?.some((w) => w.share === share)).toBe(true);

      // Age Ben's kept work by 31 days in SQLite, restart Ben, and restore edit access:
      // the expired draft must be swept BEFORE carry-over and NEVER reach Anna!
      const { readdirSync } = await import("node:fs");
      const { join } = await import("node:path");
      const { openSqlite } = await import("../../persistence/sqlitePort");
      const expiredIso = new Date(Date.now() - 31 * 24 * 60 * 60 * 1_000).toISOString();
      await ben.restarts(() => {
        const shareRoot = join(ben.has.folder, "connect-shares");
        const dbPath = join(shareRoot, readdirSync(shareRoot)[0]!, "shares.sqlite");
        const sqlite = openSqlite(dbPath);
        try {
          const rows = sqlite.prepare("SELECT work_id, kept FROM work").all() as ReadonlyArray<{
            readonly work_id: string;
            readonly kept: string;
          }>;
          for (const row of rows) {
            const parsed = JSON.parse(row.kept) as { keptAt: string };
            parsed.keptAt = expiredIso;
            sqlite
              .prepare("UPDATE work SET kept = ? WHERE work_id = ?")
              .run(JSON.stringify(parsed), row.work_id);
          }
        } finally {
          sqlite.close();
        }
      });

      const { list: nextList } = await anna.does({
        kind: "list",
        share: nextShare as typeof share,
      });
      const benPerson = nextList?.people.find((p) => p.own !== true);
      if (benPerson === undefined) throw new Error("expected Ben in nextShare");
      await anna.does({
        kind: "change-right",
        share: nextShare as typeof share,
        person: benPerson.person,
        may: "edit",
      });
      await ben.looks();
      await ben.passes(70_000);
      await anna.looks();
      expect(ben.status.work ?? []).toEqual([]);
      expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Lighthouse" });
    }

    // Part B: With two saved drafts where the newest already matches the successor,
    // clearing the newest must NOT cause the older superseded draft to auto-publish!
    {
      const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
      await anna.passes(70_000);
      await ben.passes(70_000);

      const got = await ben.shares.pageGet({ kind: "share", share });
      if (got.outcome.kind !== "ready") throw new Error("expected ready");
      const cid = String(got.outcome.version.canvasId);
      const seq = got.outcome.version.sequence;

      // Downgrade Ben so we can save two kept drafts: first an older obsolete draft, then a newer draft matching Anna's successor.
      const { list } = await anna.does({ kind: "list", share });
      const benPerson = list?.people.find((p) => p.own !== true);
      if (benPerson === undefined) throw new Error("expected Ben");
      await anna.does({ kind: "change-right", share, person: benPerson.person, may: "view" });
      await ben.looks();

      const older = await ben.shares.pageEdit(share, {
        kind: "preserve-work",
        command: docEdit(cid, seq, [paragraph("t1", "Older obsolete draft")]).command,
      });
      expect(older.result.kind).toBe("accepted");

      await ben.passes(5_000);
      const newer = await ben.shares.pageEdit(share, {
        kind: "preserve-work",
        command: docEdit(cid, seq, [paragraph("t1", "Lighthouse")]).command,
      });
      expect(newer.result.kind).toBe("accepted");
      expect(ben.status.work?.filter((w) => w.share === share)).toHaveLength(2);

      // Anna begins anew without Ben (`no-card`) keeping "Lighthouse", then reinvites Ben with edit rights.
      anna.instead.add = async (request) => {
        if (
          request.share !== share &&
          request.entries.some(
            (entry) =>
              (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
          )
        ) {
          return { status: "not-taken", why: "no-card" };
        }
        return await anna.service.add(request);
      };
      const { list: list2 } = await anna.does({ kind: "list", share });
      const reviewed = [
        {
          share,
          people: (list2?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
      const begun = await anna.does({ kind: "begin-anew", shares: [share], reviewed });
      delete anna.instead.add;
      expect(begun.begunAnew?.[0]?.next).toBeDefined();
      await ben.looks();

      const invite = await anna.does({
        kind: "share",
        canvasId: canvasId as typeof got.outcome.version.canvasId,
        may: "edit",
        name: "Anna",
      });
      await ben.does({ kind: "ask", pasted: invite.code!, name: "Ben", hasCompared: false });
      await anna.looks();
      const ask = anna.status.asks[0]!;
      await anna.does({
        kind: "let-in",
        invitation: ask.invitation,
        answer: ask.answer,
        may: "edit",
        hasCompared: false,
      });

      // First reconcile carries the newer matching draft, tend() drops it cleanly, and subsequent
      // reconciles/restarts MUST NOT carry or publish the older obsolete draft!
      await ben.looks();
      await ben.passes(70_000);
      await ben.looks();
      await ben.passes(70_000);
      await anna.looks();
      expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Lighthouse" });
      expect(ben.status.work?.some((w) => w.workId === older.workId)).toBe(true);
      expect(ben.status.work?.some((w) => w.workId === newer.workId)).toBe(false);

      // Even if the successor later receives an unsigned stop or pending departure (`stopped` / `leaving`),
      // `carriedFrom` stays intact and the obsolete predecessor draft must NEVER be moved into successor Kept work!
      const nextShareId = begun.begunAnew?.[0]?.next!;
      for (const flag of ["stopped", "leaving"] as const) {
        ben.instead.state = async () => {
          const reply = await ben.service.state();
          if (reply.status !== "ok") return reply;
          return {
            status: "ok",
            value: {
              ...reply.value,
              shares: reply.value.shares.map((head) =>
                head.share === nextShareId ? { ...head, [flag]: true as const } : head,
              ),
            },
          };
        };
        await ben.looks();
        await ben.looks();
        expect(ben.status.work?.some((w) => w.share === nextShareId)).toBe(false);
        expect(ben.status.work?.some((w) => w.workId === older.workId)).toBe(true);
      }
      delete ben.instead.state;
    }
  }, 25_000);

  it("maps synthetic guest sequences via floor during preserve-work so delayed readmission never uses a colliding later book place as base", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Floor Collision", {
      shows: [paragraph("b1", "Block 1 v1"), paragraph("b2", "Block 2 v1")],
    });
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask1 = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask1.invitation,
      answer: ask1.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();
    await anna.passes(70_000);
    await ben.passes(70_000);

    // Ben makes 3 consecutive local edits before sending -> synthetic sequence rises above book place,
    // establishing a guest floor (`sequence > place`).
    const got0 = await ben.shares.pageGet({ kind: "share", share });
    if (got0.outcome.kind !== "ready") throw new Error("expected ready");
    const cid = String(got0.outcome.version.canvasId);
    let seq = got0.outcome.version.sequence;
    for (const label of ["Draft 1", "Draft 2", "Draft 3"]) {
      const edit = await ben.shares.pageEdit(
        share,
        docEdit(cid, seq, [
          paragraph("t1", "Floor Collision"),
          paragraph("b1", label),
          paragraph("b2", "Block 2 v1"),
        ]),
      );
      if (edit.result.kind !== "accepted" || !("sequence" in edit.result)) {
        throw new Error("expected accepted");
      }
      seq = edit.result.sequence;
    }
    // Send Ben's version so book place < synthetic sequence (`floor` is established).
    await ben.passes(70_000);
    await ben.looks();
    await anna.looks();

    // Read Ben's guest-visible version (which carries the shifted synthetic sequence `shiftedSeq`).
    const gotAfterSend = await ben.shares.pageGet({ kind: "share", share });
    if (gotAfterSend.outcome.kind !== "ready") throw new Error("expected ready");
    const shiftedSeq = gotAfterSend.outcome.version.sequence;

    // Anna publishes an unrelated edit to Block 2 whose raw book `place` collides with `shiftedSeq`!
    // (Publish enough owner edits if needed so a book version lands at `place === shiftedSeq`.)
    await anna.has.write("Floor Collision", {
      canvasId,
      shows: [paragraph("b1", "Draft 3"), paragraph("b2", "Block 2 updated by Anna")],
    });
    await anna.passes(70_000);
    await anna.looks();

    // Downgrade Ben to view-only and sync so Anna's version is standing on Ben's computer.
    const { list } = await anna.does({ kind: "list", share });
    const benPerson = list?.people.find((p) => p.own !== true);
    if (benPerson === undefined) throw new Error("expected Ben");
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "view" });
    await ben.looks();

    // Ben's editor was showing `shiftedSeq` and calls `preserve-work` with an edit to Block 1 only.
    const preserved = await ben.shares.pageEdit(share, {
      kind: "preserve-work",
      command: docEdit(cid, shiftedSeq, [
        paragraph("t1", "Floor Collision"),
        paragraph("b1", "Block 1 preserved by Ben"),
        paragraph("b2", "Block 2 v1"),
      ]).command,
    });
    expect(preserved.result.kind).toBe("accepted");

    // Anna begins anew without Ben (`no-card`) and then reinvites Ben with edit rights.
    anna.instead.add = async (request) => {
      if (
        request.share !== share &&
        request.entries.some(
          (entry) => (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
        )
      ) {
        return { status: "not-taken", why: "no-card" };
      }
      return await anna.service.add(request);
    };
    const { list: list2 } = await anna.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list2?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];
    await anna.does({ kind: "begin-anew", shares: [share], reviewed });
    delete anna.instead.add;
    await ben.looks();

    const invite = await anna.does({
      kind: "share",
      canvasId: canvasId as typeof got0.outcome.version.canvasId,
      may: "edit",
      name: "Anna",
    });
    await ben.does({ kind: "ask", pasted: invite.code!, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask2 = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask2.invitation,
      answer: ask2.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();
    await ben.passes(70_000);
    await anna.looks();

    // Anna's unrelated Block 2 edit MUST NOT be reverted, and Ben's Block 1 edit merges cleanly!
    expect(texts(anna.head(canvasId).definition)).toEqual({
      t1: "Floor Collision",
      b1: "Block 1 preserved by Ben",
      b2: "Block 2 updated by Anna",
    });
  }, 25_000);

  it("advances guest sequence floor when retiring unsent drafts and refuses auto-merge on colliding draft/book sequences", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Retire Floor", {
      shows: [paragraph("b1", "Block 1 v1"), paragraph("b2", "Block 2 v1")],
    });
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask1 = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask1.invitation,
      answer: ask1.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();
    await anna.passes(70_000);
    await ben.passes(70_000);

    // 1. Ben creates unsent drafts through sequence 5 without sending.
    const got0 = await ben.shares.pageGet({ kind: "share", share });
    if (got0.outcome.kind !== "ready") throw new Error("expected ready");
    const cid = String(got0.outcome.version.canvasId);
    let seq = got0.outcome.version.sequence;
    for (let i = 1; i <= 4; i += 1) {
      const edit = await ben.shares.pageEdit(
        share,
        docEdit(cid, seq, [
          paragraph("t1", "Retire Floor"),
          paragraph("b1", `Ben unsent ${String(i)}`),
          paragraph("b2", "Block 2 v1"),
        ]),
      );
      if (edit.result.kind !== "accepted" || !("sequence" in edit.result)) {
        throw new Error("expected accepted");
      }
      seq = edit.result.sequence;
    }
    const draftSeq = seq;

    // 2. Anna independently advances the book to place >= draftSeq, editing Block 2.
    for (let i = 2; i <= draftSeq; i += 1) {
      await anna.has.write("Retire Floor", {
        canvasId,
        shows: [paragraph("b1", "Block 1 v1"), paragraph("b2", `Anna Block 2 v${String(i)}`)],
      });
      await anna.passes(70_000);
      await anna.looks();
    }
    const finalAnnaBlock2 = `Anna Block 2 v${String(draftSeq)}`;

    // 3. Anna downgrades Ben (retiring his unsent draft) and then restores edit rights.
    const { list } = await anna.does({ kind: "list", share });
    const benPerson = list?.people.find((p) => p.own !== true);
    if (benPerson === undefined) throw new Error("expected Ben");
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "view" });
    await ben.looks();

    // 3a. A colliding preserve-work using `draftSeq` has ambiguous provenance (draft vs book place)
    //     and must be saved without a merge base so delayed readmission never overwrites Anna's Block 2!
    const preserved = await ben.shares.pageEdit(share, {
      kind: "preserve-work",
      command: docEdit(cid, draftSeq, [
        paragraph("t1", "Retire Floor"),
        paragraph("b1", "Ben ambiguous preserve"),
        paragraph("b2", "Block 2 v1"),
      ]).command,
    });
    expect(preserved.result.kind).toBe("accepted");

    // 3b. Restore edit rights: Ben's stale direct edit at `draftSeq` MUST be denied (`stale-version`)!
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "edit" });
    await ben.looks();
    const staleDirect = await ben.shares.pageEdit(
      share,
      docEdit(cid, draftSeq, [
        paragraph("t1", "Retire Floor"),
        paragraph("b1", "Ben stale overwrite"),
        paragraph("b2", "Block 2 v1"),
      ]),
    );
    expect(staleDirect.result.kind).toBe("denied");
    if (staleDirect.result.kind === "denied") {
      expect(staleDirect.result.denialCode).toBe("stale-version");
    }

    // 4. Delayed readmission after `begin-anew` must keep the ambiguous preserved work manual
    //    and preserve Anna's Block 2 completely!
    anna.instead.add = async (request) => {
      if (
        request.share !== share &&
        request.entries.some(
          (entry) => (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
        )
      ) {
        return { status: "not-taken", why: "no-card" };
      }
      return await anna.service.add(request);
    };
    const { list: list2 } = await anna.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list2?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];
    await anna.does({ kind: "begin-anew", shares: [share], reviewed });
    delete anna.instead.add;
    await ben.looks();

    const invite = await anna.does({
      kind: "share",
      canvasId: canvasId as typeof got0.outcome.version.canvasId,
      may: "edit",
      name: "Anna",
    });
    await ben.does({ kind: "ask", pasted: invite.code!, name: "Ben", hasCompared: false });
    await anna.looks();
    const ask2 = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: ask2.invitation,
      answer: ask2.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();
    await ben.passes(70_000);
    await anna.looks();

    expect(ben.status.work?.some((w) => w.workId === preserved.workId)).toBe(true);
    expect(texts(anna.head(canvasId).definition)).toEqual({
      t1: "Retire Floor",
      b1: "Block 1 v1",
      b2: finalAnnaBlock2,
    });
  }, 25_000);

  it("never republishes explicitly withdrawn edits on begin-anew while retaining manual recovery in Kept work", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
    await anna.passes(70_000);
    await ben.passes(70_000);

    // 1. Ben writes an unsent draft and Anna downgrades him so it retires to Kept work.
    const got0 = await ben.shares.pageGet({ kind: "share", share });
    if (got0.outcome.kind !== "ready") throw new Error("expected ready");
    const cid = String(got0.outcome.version.canvasId);
    await ben.shares.pageEdit(
      share,
      docEdit(cid, got0.outcome.version.sequence, [paragraph("t1", "Withdrawn draft text")]),
    );
    const { list } = await anna.does({ kind: "list", share });
    const benPerson = list?.people.find((p) => p.own !== true);
    if (benPerson === undefined) throw new Error("expected Ben");
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "view" });
    await ben.looks();
    const retiredWork = ben.status.work?.find((w) => w.share === share && w.kind === "unsent");
    expect(retiredWork).toBeDefined();

    // 2. Anna restores edit rights; Ben explicitly sends two newer versions withdrawing the earlier text.
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "edit" });
    await ben.looks();

    for (const nextText of ["Interim replacement", "Final clean text"]) {
      const got = await ben.shares.pageGet({ kind: "share", share });
      if (got.outcome.kind !== "ready") throw new Error("expected ready");
      const edit = await ben.shares.pageEdit(
        share,
        docEdit(cid, got.outcome.version.sequence, [paragraph("t1", nextText)]),
      );
      expect(edit.result.kind).toBe("accepted");
      await ben.passes(70_000);
      await ben.looks();
      await anna.looks();
    }
    expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Final clean text" });

    // 3. Anna runs `begin-anew`: withdrawn draft MUST NOT resurface, while staying in Kept work for manual recovery!
    const { list: list2 } = await anna.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list2?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];
    await anna.does({ kind: "begin-anew", shares: [share], reviewed });
    await ben.looks();
    await ben.passes(70_000);
    await ben.looks();
    await anna.looks();

    expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Final clean text" });
    expect(ben.status.work?.some((w) => w.workId === retiredWork!.workId)).toBe(true);
  }, 25_000);

  it("prefers newer preserved work over an older active draft during immediate begin-anew carry-over (including manual-only fallback)", async () => {
    const runHeldCase = async (baseless: boolean) => {
      const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
      await anna.passes(70_000);
      await ben.passes(70_000);

      // 1. Ben creates an older active draft on the share.
      const got = await ben.shares.pageGet({ kind: "share", share });
      if (got.outcome.kind !== "ready") throw new Error("expected ready");
      const cid = String(got.outcome.version.canvasId);
      const savedDraft = await ben.shares.pageEdit(
        share,
        docEdit(cid, got.outcome.version.sequence, [paragraph("t1", "Older active draft")]),
      );
      if (savedDraft.result.kind !== "accepted" || !("sequence" in savedDraft.result)) {
        throw new Error("expected accepted");
      }
      const draftSeq = savedDraft.result.sequence;

      // 2. Simulate the share becoming held (`held: true`) while Ben's active draft still sits on `oldKept`.
      ben.instead.state = async () => {
        const reply = await ben.service.state();
        if (reply.status !== "ok") return reply;
        return {
          status: "ok",
          value: {
            ...reply.value,
            shares: reply.value.shares.map((head) =>
              head.share === share ? { ...head, held: true as const } : head,
            ),
          },
        };
      };
      await ben.looks();

      // 3. Ben preserves a newer unsaved dirty buffer via `preserve-work` while held.
      const preserved = await ben.shares.pageEdit(share, {
        kind: "preserve-work",
        command: docEdit(cid, baseless ? 999 : draftSeq, [
          paragraph("t1", "Newer preserved buffer"),
        ]).command,
      });
      expect(preserved.result.kind).toBe("accepted");
      delete ben.instead.state;

      // 4. Anna begins anew cleanly so `oldKept` and `nextKept` coexist on Ben (immediate carry-over path).
      const { list } = await anna.does({ kind: "list", share });
      const reviewed = [
        {
          share,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
      await anna.does({ kind: "begin-anew", shares: [share], reviewed });
      await ben.looks();
      await ben.passes(70_000);
      await ben.looks();
      await anna.looks();

      if (baseless) {
        // Manual-only newer preserved work MUST block falling back to the older active draft!
        expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Lighthouse" });
        expect(ben.status.work?.some((w) => w.workId === preserved.workId)).toBe(true);
      } else {
        // Newer preserved work with trustworthy base wins over the older active draft!
        expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Newer preserved buffer" });
      }
    };

    await runHeldCase(false);
    await runHeldCase(true);
  }, 25_000);

  it("preserves unsaved dirty edits after a signed close sweeps the share and withdraws stale carried drafts on Begin anew", async () => {
    // Part A: Owner signs `close` (sweeping keys and versions) before Ben's dirty buffer ever autosaved.
    {
      const { anna, ben, share } = await shareBetweenHosts("edit");
      const got = await ben.shares.pageGet({ kind: "share", share });
      if (got.outcome.kind !== "ready") throw new Error("expected ready");
      const cid = String(got.outcome.version.canvasId);
      const seq = got.outcome.version.sequence;

      await anna.does({ kind: "stop", share });
      await ben.looks();
      expect(ben.status.others).toEqual([]);

      const preserved = await ben.shares.pageEdit(share, {
        kind: "preserve-work",
        command: docEdit(cid, seq, [paragraph("t1", "Saved after signed close")]).command,
      });
      expect(preserved.result.kind).toBe("accepted");
      expect(preserved.workId).toBeDefined();
      const keptPage = await ben.shares.pageGet({ kind: "work", workId: preserved.workId! });
      if (keptPage.outcome.kind !== "ready") throw new Error("expected kept work ready");
      expect(texts(keptPage.outcome.version.definition)).toEqual({
        t1: "Saved after signed close",
      });
    }

    // Part B: Begin anew arrives on Ben (auto-carrying an older draft) BEFORE preserve-work arrives for a newer dirty buffer.
    {
      const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
      await anna.passes(70_000);
      await ben.passes(70_000);

      const got = await ben.shares.pageGet({ kind: "share", share });
      if (got.outcome.kind !== "ready") throw new Error("expected ready");
      const cid = String(got.outcome.version.canvasId);
      const savedDraft = await ben.shares.pageEdit(
        share,
        docEdit(cid, got.outcome.version.sequence, [paragraph("t1", "Older autosaved draft")]),
      );
      if (savedDraft.result.kind !== "accepted" || !("sequence" in savedDraft.result)) {
        throw new Error("expected accepted");
      }

      const { list } = await anna.does({ kind: "list", share });
      const reviewed = [
        {
          share,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
      await anna.does({ kind: "begin-anew", shares: [share], reviewed });
      // Both books arrive on Ben before preserve-work runs: older draft was auto-carried onto successor.
      await ben.looks();

      // Now browser preserves the newer dirty buffer from `oldShare`.
      const preserved = await ben.shares.pageEdit(share, {
        kind: "preserve-work",
        command: docEdit(cid, savedDraft.result.sequence, [paragraph("t1", "Newer unsaved buffer")])
          .command,
      });
      expect(preserved.result.kind).toBe("accepted");
      expect(preserved.workId).toBeDefined();

      // Older draft must NOT be sent to Anna, and Ben's newer buffer stays in Kept work!
      await ben.passes(70_000);
      await ben.looks();
      await anna.looks();
      expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Lighthouse" });
      const keptPage = await ben.shares.pageGet({ kind: "work", workId: preserved.workId! });
      if (keptPage.outcome.kind !== "ready") throw new Error("expected kept work ready");
      expect(texts(keptPage.outcome.version.definition)).toEqual({
        t1: "Newer unsaved buffer",
      });
    }
  }, 25_000);

  it("keeps supersession intact after discarding a newer preserved correction so withdrawn text is never republished", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
    await anna.passes(70_000);
    await ben.passes(70_000);

    const got = await ben.shares.pageGet({ kind: "share", share });
    if (got.outcome.kind !== "ready") throw new Error("expected ready");
    const cid = String(got.outcome.version.canvasId);
    const seq = got.outcome.version.sequence;

    // 1. Ben writes private text in a draft; Anna downgrades him so it retires to Kept work.
    await ben.shares.pageEdit(share, docEdit(cid, seq, [paragraph("t1", "Withdrawn secret note")]));
    const { list } = await anna.does({ kind: "list", share });
    const benPerson = list?.people.find((p) => p.own !== true);
    if (benPerson === undefined) throw new Error("expected Ben");
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "view" });
    await ben.looks();
    const olderWork = ben.status.work?.find((w) => w.share === share && w.kind === "unsent");
    expect(olderWork).toBeDefined();

    // 2. Ben preserves a newer correction removing the private text, then discards that correction.
    const correction = await ben.shares.pageEdit(share, {
      kind: "preserve-work",
      command: docEdit(cid, seq, [paragraph("t1", "Clean corrected text")]).command,
    });
    expect(correction.result.kind).toBe("accepted");
    expect(correction.workId).toBeDefined();
    await ben.does({ kind: "discard-work", workId: correction.workId! });

    // 3. Anna restores edit access and runs Begin anew: the older superseded draft MUST NOT republish!
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "edit" });
    await ben.looks();
    const { list: list2 } = await anna.does({ kind: "list", share });
    const reviewed = [
      {
        share,
        people: (list2?.people ?? [])
          .filter((p) => p.own !== true && p.may !== "own")
          .map((p) => ({
            person: p.person,
            may: p.may as "view" | "edit",
            cards: [...p.cards],
          })),
      },
    ];
    await anna.does({ kind: "begin-anew", shares: [share], reviewed });
    await ben.looks();
    await ben.passes(70_000);
    await ben.looks();
    await anna.looks();

    expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Lighthouse" });
    expect(ben.status.work?.some((w) => w.workId === olderWork!.workId)).toBe(true);
  }, 25_000);

  it("retires an active draft when preserving a replacement while held across direct Begin anew and delayed readmission", async () => {
    const setupHeldWithActiveDraft = async () => {
      const env = await shareBetweenHosts("edit");
      const { anna, ben, share } = env;
      await anna.passes(70_000);
      await ben.passes(70_000);

      const got = await ben.shares.pageGet({ kind: "share", share });
      if (got.outcome.kind !== "ready") throw new Error("expected ready");
      const cid = String(got.outcome.version.canvasId);

      // Ben writes private text into the active draft (not yet sent).
      const draftEdit = await ben.shares.pageEdit(
        share,
        docEdit(cid, got.outcome.version.sequence, [paragraph("t1", "Private text")]),
      );
      if (draftEdit.result.kind !== "accepted" || !("sequence" in draftEdit.result)) {
        throw new Error("expected accepted draft");
      }

      // Share enters held state while the older active draft is still sitting on `kept.guest.draft`.
      ben.instead.state = async () => {
        const reply = await ben.service.state();
        if (reply.status !== "ok") return reply;
        return {
          status: "ok",
          value: {
            ...reply.value,
            shares: reply.value.shares.map((head) =>
              head.share === share ? { ...head, held: true as const } : head,
            ),
          },
        };
      };
      await ben.looks();

      // Ben preserves a newer correction removing the private text while held.
      const preserved = await ben.shares.pageEdit(share, {
        kind: "preserve-work",
        command: docEdit(cid, draftEdit.result.sequence, [paragraph("t1", "Clean text")]).command,
      });
      expect(preserved.result.kind).toBe("accepted");
      expect(preserved.workId).toBeDefined();
      delete ben.instead.state;
      return { ...env, correctionWorkId: preserved.workId! };
    };

    const reinviteBen = async (anna: SharingHost, ben: SharingHost, canvasId: string) => {
      const invite = await anna.does({
        kind: "share",
        canvasId: canvasId as never,
        may: "edit",
        name: "Anna",
      });
      await ben.does({ kind: "ask", pasted: invite.code!, name: "Ben", hasCompared: false });
      await anna.looks();
      const ask = anna.status.asks[0];
      if (ask === undefined) throw new Error("expected Ben's ask");
      await anna.does({
        kind: "let-in",
        invitation: ask.invitation,
        answer: ask.answer,
        may: "edit",
        hasCompared: false,
      });
    };

    // Case 1: Preserve while held -> discard correction -> direct Begin anew -> "Private text" must NOT publish.
    {
      const { anna, ben, canvasId, share, correctionWorkId } = await setupHeldWithActiveDraft();
      await ben.does({ kind: "discard-work", workId: correctionWorkId });
      const { list } = await anna.does({ kind: "list", share });
      const reviewed = [
        {
          share,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
      await anna.does({ kind: "begin-anew", shares: [share], reviewed });
      await ben.looks();
      await ben.passes(70_000);
      await ben.looks();
      await anna.looks();
      expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Lighthouse" });
    }

    const beginAnewWithoutBen = async (
      anna: SharingHost,
      share: Awaited<ReturnType<typeof shareBetweenHosts>>["share"],
    ) => {
      anna.instead.add = async (request) => {
        if (
          request.share !== share &&
          request.entries.some(
            (entry) =>
              (JSON.parse(entry.text) as { says?: { kind?: string } }).says?.kind === "give",
          )
        ) {
          return { status: "not-taken", why: "no-card" };
        }
        return await anna.service.add(request);
      };
      const { list } = await anna.does({ kind: "list", share });
      const reviewed = [
        {
          share,
          people: (list?.people ?? [])
            .filter((p) => p.own !== true && p.may !== "own")
            .map((p) => ({
              person: p.person,
              may: p.may as "view" | "edit",
              cards: [...p.cards],
            })),
        },
      ];
      await anna.does({ kind: "begin-anew", shares: [share], reviewed });
      delete anna.instead.add;
    };

    // Case 2: Preserve while held -> Begin anew without Ben (predecessor closes) -> Ben rejoins successor by invitation.
    // The newer "Clean text" correction must NOT be superseded by the retired older draft!
    {
      const { anna, ben, canvasId, share } = await setupHeldWithActiveDraft();
      await beginAnewWithoutBen(anna, share);
      await ben.looks();
      await reinviteBen(anna, ben, canvasId);
      await ben.looks();
      await ben.passes(70_000);
      await ben.looks();
      await anna.looks();
      expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Clean text" });
    }

    // Case 3: Preserve while held -> discard correction -> Begin anew without Ben -> Ben rejoins by invitation -> nothing published.
    {
      const { anna, ben, canvasId, share, correctionWorkId } = await setupHeldWithActiveDraft();
      await ben.does({ kind: "discard-work", workId: correctionWorkId });
      await beginAnewWithoutBen(anna, share);
      await ben.looks();
      await reinviteBen(anna, ben, canvasId);
      await ben.looks();
      await ben.passes(70_000);
      await ben.looks();
      await anna.looks();
      expect(texts(anna.head(canvasId).definition)).toEqual({ t1: "Lighthouse" });
    }
  }, 30_000);

  it("preserves unsaved edits referencing an owner-added picture after signed close even when unrelated earlier Kept work exists", async () => {
    const { anna, ben, canvasId, share } = await shareBetweenHosts("edit");
    await anna.passes(70_000);
    await ben.passes(70_000);

    // 1. Create an unrelated earlier Kept work (before any picture existed on the share).
    const initial = await ben.shares.pageGet({ kind: "share", share });
    if (initial.outcome.kind !== "ready") throw new Error("expected ready");
    const cid = String(initial.outcome.version.canvasId);
    await ben.shares.pageEdit(
      share,
      docEdit(cid, initial.outcome.version.sequence, [paragraph("t1", "Earlier retired draft")]),
    );
    const { list } = await anna.does({ kind: "list", share });
    const benPerson = list?.people.find((p) => p.own !== true);
    if (benPerson === undefined) throw new Error("expected Ben");
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "view" });
    await ben.looks();
    expect(ben.status.work?.some((w) => w.share === share && w.kind === "unsent")).toBe(true);

    // 2. Anna restores edit right and adds a picture to the artifact.
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "edit" });
    const png = picture(3_000);
    const pic = madePicture(anna.has, png);
    await anna.has.write("Lighthouse", { canvasId, shows: [pic.block] });
    await anna.passes(70_000);
    await anna.looks();
    await ben.looks();

    const withPicture = await ben.shares.pageGet({ kind: "share", share });
    if (withPicture.outcome.kind !== "ready") throw new Error("expected ready with picture");
    const imageBlock = withPicture.outcome.version.definition.blocks.find(
      (b) => b.kind === "image",
    );
    expect(imageBlock).toBeDefined();

    // 3. Anna stops sharing (signed close sweeps keys and versions) before Ben saves a caption edit.
    await anna.does({ kind: "stop", share });
    await ben.looks();
    expect(ben.status.others).toEqual([]);

    // 4. Ben preserves his dirty buffer containing Anna's picture + updated caption -> MUST succeed.
    const preserved = await ben.shares.pageEdit(share, {
      kind: "preserve-work",
      command: docEdit(cid, withPicture.outcome.version.sequence, [
        paragraph("t1", "Caption for Anna's picture"),
        imageBlock!,
      ]).command,
    });
    expect(preserved.result.kind).toBe("accepted");
    expect(preserved.workId).toBeDefined();
    const keptPage = await ben.shares.pageGet({ kind: "work", workId: preserved.workId! });
    if (keptPage.outcome.kind !== "ready") throw new Error("expected kept work ready");
    expect(texts(keptPage.outcome.version.definition)).toEqual({
      t1: "Caption for Anna's picture",
    });
  }, 25_000);

  it("retains last-sent work for 30 days from share close after preserve-work without auto-republishing it", async () => {
    const { anna, ben, share } = await shareBetweenHosts("edit");
    await anna.passes(70_000);
    await ben.passes(70_000);

    // 1. Ben sends an edit so `kept.guest.lastSent` is recorded.
    const initial = await ben.shares.pageGet({ kind: "share", share });
    if (initial.outcome.kind !== "ready") throw new Error("expected ready");
    const cid = String(initial.outcome.version.canvasId);
    const sentEdit = await ben.shares.pageEdit(
      share,
      docEdit(cid, initial.outcome.version.sequence, [paragraph("t1", "Ben's sent version")]),
    );
    expect(sentEdit.result.kind).toBe("accepted");
    await ben.waits();
    await anna.looks();

    // 2. Anna downgrades Ben to view-only and Ben preserves a newer unsaved dirty buffer.
    const { list } = await anna.does({ kind: "list", share });
    const benPerson = list?.people.find((p) => p.own !== true);
    if (benPerson === undefined) throw new Error("expected Ben");
    await anna.does({ kind: "change-right", share, person: benPerson.person, may: "view" });
    await ben.looks();

    const afterSend = await ben.shares.pageGet({ kind: "share", share });
    if (afterSend.outcome.kind !== "ready") throw new Error("expected ready");
    const preserved = await ben.shares.pageEdit(share, {
      kind: "preserve-work",
      command: docEdit(cid, afterSend.outcome.version.sequence, [
        paragraph("t1", "Newer preserved buffer"),
      ]).command,
    });
    expect(preserved.result.kind).toBe("accepted");
    expect(preserved.workId).toBeDefined();

    // `lastSent` must NOT be prematurely promoted into Kept work while the share stays open.
    expect(ben.status.work?.filter((w) => w.share === share && w.kind === "sent")).toHaveLength(0);

    // 3. Age all existing Kept records by 31 days in SQLite and restart Ben while the share remains
    //    open and readable: the older unsent kept work expires, while `lastSent` stays on the share
    //    and remains eligible for full 30-day retention when the share later closes.
    const { readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { openSqlite } = await import("../../persistence/sqlitePort");
    const expiredIso = new Date(Date.now() - 31 * 24 * 60 * 60 * 1_000).toISOString();
    await ben.restarts(() => {
      const shareRoot = join(ben.has.folder, "connect-shares");
      const dbPath = join(shareRoot, readdirSync(shareRoot)[0]!, "shares.sqlite");
      const sqlite = openSqlite(dbPath);
      try {
        const rows = sqlite.prepare("SELECT work_id, kept FROM work").all() as ReadonlyArray<{
          readonly work_id: string;
          readonly kept: string;
        }>;
        for (const row of rows) {
          const parsed = JSON.parse(row.kept) as { keptAt: string };
          parsed.keptAt = expiredIso;
          sqlite
            .prepare("UPDATE work SET kept = ? WHERE work_id = ?")
            .run(JSON.stringify(parsed), row.work_id);
        }
      } finally {
        sqlite.close();
      }
    });
    await ben.looks();
    expect((ben.status.work ?? []).some((w) => w.workId === preserved.workId)).toBe(false);

    // 4. Anna now closes the share: Ben retains his sent version for a full 30 days from close.
    await anna.does({ kind: "stop", share });
    await ben.looks();
    const sentWork = ben.status.work?.find((w) => w.share === share && w.kind === "sent");
    expect(sentWork).toBeDefined();
    const sentPage = await ben.shares.pageGet({ kind: "work", workId: sentWork!.workId });
    if (sentPage.outcome.kind !== "ready") throw new Error("expected sent kept work ready");
    expect(texts(sentPage.outcome.version.definition)).toEqual({ t1: "Ben's sent version" });
  }, 25_000);
});
