// Host lifecycle rules for shared artifacts: revoking network access when
// somebody else writes, closing shares on artifact deletion (also queued while
// offline), auto-closing empty shares after a day, report-to operator contact,
// last-computer sign-out and account deletion, and mirror exclusion.

import { randomUUID } from "node:crypto";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasVersionId,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { decideMirrorWrite, mirrorRefusalText } from "@octant/domain";
import { afterEach, describe, expect, it } from "vitest";
import { OTHER } from "../connectHost.test-support";
import {
  gives,
  paragraph,
  SharingHost,
  stopSharingHosts,
} from "./connectSharedService.test-support";
import { sharingService } from "./connectSharedSync.test-support";

const ACTOR = decodeCanvasActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000000",
});

afterEach(stopSharingHosts);

function docEdit(canvasId: string, expectedSequence: number, blocks: ReadonlyArray<CanvasBlock>) {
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
    },
  };
}

describe("Connect shared artifacts lifecycle rules", () => {
  it("revokes network access whenever a guest's version is taken into the owner's artifact", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Prototype");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const asker = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: asker.invitation,
      answer: asker.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();

    // First edit by Ben revokes network on Anna's artifact.
    const got1 = await ben.shares.pageGet({ kind: "share", share });
    if (got1.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got1.outcome.version.canvasId), got1.outcome.version.sequence, [
        paragraph("t1", "Guest edit 1"),
      ]),
    );
    await ben.waits();
    await anna.looks();
    expect(anna.networkRevoked).toEqual([canvasId]);

    // A second edit by Ben revokes network AGAIN (even if Anna re-allowed it after edit 1).
    await ben.passes(70_000);
    const got2 = await ben.shares.pageGet({ kind: "share", share });
    if (got2.outcome.kind !== "ready") throw new Error("expected ready");
    await ben.shares.pageEdit(
      share,
      docEdit(String(got2.outcome.version.canvasId), got2.outcome.version.sequence, [
        paragraph("t1", "Guest edit 2"),
      ]),
    );
    await ben.waits();
    await anna.looks();
    expect(anna.networkRevoked).toEqual([canvasId, canvasId]);
  });

  it("closes shares when their artifact is deleted (also when offline), and reports shared people count", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Notes");
    const canvasId = String(written.canvasId);
    const { code } = await gives(anna, canvasId, "view");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const asker = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: asker.invitation,
      answer: asker.answer,
      may: "view",
      hasCompared: false,
    });
    await ben.looks();
    expect(anna.shares.sharedPeopleCount([canvasId])).toEqual({ shares: 1, people: 1 });

    // Delete while Connect is unreachable -> close is queued and sent once Connect returns.
    anna.instead.state = async () => ({ status: "refused", kind: "unreachable" });
    anna.shares.purged([canvasId]);
    await anna.shares.idle();
    expect(ben.status.others).toHaveLength(1);

    // Connect returns -> pending close drains and Ben sees the share end.
    delete anna.instead.state;
    await anna.looks();
    await ben.looks();
    expect(anna.status.own).toEqual([]);
    expect(ben.status.others).toEqual([]);
  });

  it("signs close/left when the last computer in a share signs out", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Deck");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "edit");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const asker = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: asker.invitation,
      answer: asker.answer,
      may: "edit",
      hasCompared: false,
    });
    await ben.looks();
    expect(anna.shares.lastComputerShares()).toEqual({ own: 1, others: 0 });
    expect(ben.shares.lastComputerShares()).toEqual({ own: 0, others: 1 });

    // Ben signs out on his only computer -> signs `left`, so Anna sees 0 people in the share,
    // and Ben's local share database retains no encrypted versions or wrapped share keys.
    await ben.host.connect.command({ kind: "sign-out" });
    await anna.looks();
    expect(anna.own(share).people).toBe(0);

    const { readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { openSqlite } = await import("../../persistence/sqlitePort");
    const root = join(ben.has.folder, "connect-shares");
    for (const dir of readdirSync(root)) {
      const db = openSqlite(join(root, dir, "shares.sqlite"));
      try {
        const texts = db.prepare("SELECT count(*) AS count FROM texts").get() as {
          readonly count: number;
        };
        const keys = db
          .prepare("SELECT count(*) AS count FROM secrets WHERE name LIKE 'key/%'")
          .get() as { readonly count: number };
        expect(texts.count).toBe(0);
        expect(keys.count).toBe(0);
      } finally {
        db.close();
      }
    }
  });

  it("refuses mirroring to a folder once somebody else has written in an artifact", () => {
    const decision = decideMirrorWrite({
      destination: { kind: "global-folder", canonicalRoot: "/tmp/artifacts" },
      destinationRootResolved: true,
      projectBindsRepository: false,
      outsideRootApproved: true,
      planMode: false,
      writtenByOthers: true,
    });
    expect(decision).toEqual({ decision: "refuse", reason: "written-by-others" });
    expect(mirrorRefusalText("written-by-others")).toContain("share");
  });

  it("never loses a concurrent artifact deletion queued while draining another pending close", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const artA = await anna.has.write("Artifact A");
    const artB = await anna.has.write("Artifact B");
    const canvasA = String(artA.canvasId);
    const canvasB = String(artB.canvasId);

    const { code: codeA, share: shareA } = await gives(anna, canvasA, "view");
    await ben.does({ kind: "ask", pasted: codeA, name: "Ben", hasCompared: false });
    await anna.looks();
    const askA = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: askA.invitation,
      answer: askA.answer,
      may: "view",
      hasCompared: false,
    });
    const { share: shareB } = await anna.does({
      kind: "share",
      canvasId: artB.canvasId,
      may: "view",
      name: "Anna",
      known: { share: shareA, person: 1 },
    });
    await ben.looks();
    expect(ben.status.others).toHaveLength(2);

    // Queue artifact A's close while offline.
    anna.instead.state = async () => ({ status: "refused", kind: "unreachable" });
    anna.shares.purged([canvasA]);
    await anna.shares.idle();

    // Bring Connect back, but purge artifact B IN THE MIDDLE of draining share A's close!
    delete anna.instead.state;
    let purgedDuringDrain = false;
    anna.instead.add = async (request) => {
      if (!purgedDuringDrain && request.share === shareA) {
        purgedDuringDrain = true;
        anna.shares.purged([canvasB]);
      }
      return await anna.service.add(request);
    };

    await anna.looks();
    await anna.shares.idle();
    delete anna.instead.add;
    await anna.looks();
    await ben.looks();
    expect(purgedDuringDrain).toBe(true);
    expect(anna.status.own).toEqual([]);
    expect(ben.status.others).toEqual([]);
    expect(shareB).toBeDefined();
  });

  it("propagates unresolved share checks on offline and cold-engine sign-out, allows forced local sign-out, and keeps library vs sharing take-off checks independent", async () => {
    const at = await sharingService();
    const anna = await SharingHost.signedIn(at, "Anna");
    const ben = await SharingHost.signedIn(at, "Ben", OTHER);
    const written = await anna.has.write("Important");
    const canvasId = String(written.canvasId);
    const { code, share } = await gives(anna, canvasId, "view");
    await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
    await anna.looks();
    const asker = anna.status.asks[0]!;
    await anna.does({
      kind: "let-in",
      invitation: asker.invitation,
      answer: asker.answer,
      may: "view",
      hasCompared: false,
    });
    await ben.looks();

    // Restart Ben (cold engine — local card not initialized in memory yet) while Connect is unreachable.
    await ben.restarts();
    ben.instead.state = async () => ({ status: "refused", kind: "unreachable" });
    const blocked = await ben.host.connect.command({ kind: "sign-out" });
    expect(blocked.status).toBe("refused");
    if (blocked.status === "refused") {
      expect(blocked.kind).toBe("shares-unchecked");
    }
    // Credentials are still kept so Ben can retry or explicitly force local sign-out.
    expect(blocked.connect.signedIn).toBeDefined();

    // Explicit forced local sign-out deletes local credentials even while offline!
    const forced = await ben.host.connect.command({ kind: "sign-out", sharesAnyway: true });
    expect(forced.connect.signedIn).toBeUndefined();

    // Independent take-off checks: Anna's first computer is the ONLY computer in `share`.
    // Anna accepts a second computer (Laptop), then Anna's first computer goes offline (lost)
    // before admitting Laptop into `share`. Laptop tries to take Anna's first computer off.
    const laptop = await anna.accepts("Laptop");

    // Even if library confirmation (`anyway: true`) was already passed, sharing check still returns shares-last!
    const account = await laptop.host.connect.account();
    const annaEntry =
      account.status === "ok"
        ? account.entries.find((e) => !e.current && e.computer !== undefined)
        : undefined;
    expect(annaEntry).toBeDefined();

    // Make Anna's first computer go offline (lost computer) — Laptop can STILL check & remove it via Connect without contacting it!
    anna.host.connect.stop();
    anna.shares.stop();
    const blockedTakeOff = await laptop.host.connect.command({
      kind: "sign-out-entry",
      entryId: annaEntry!.entryId,
      anyway: true,
    });
    expect(blockedTakeOff.status).toBe("refused");
    if (blockedTakeOff.status === "refused") {
      expect(blockedTakeOff.kind).toBe("shares-last");
    }

    // Confirming sharesAnyway: true removes the lost computer from the signed list cleanly!
    const removed = await laptop.host.connect.command({
      kind: "sign-out-entry",
      entryId: annaEntry!.entryId,
      anyway: true,
      sharesAnyway: true,
    });
    expect(removed.status).toBe("ok");
    expect(share).toBeDefined();
  }, 15_000);

  it("handles held-share guest departure consistently across explicit leave and leaving({all:true}) under the unsigned-deletion rule", async () => {
    const { readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { openSqlite } = await import("../../persistence/sqlitePort");

    const countsOf = (folder: string) => {
      const root = join(folder, "connect-shares");
      const dbPath = join(root, readdirSync(root)[0]!, "shares.sqlite");
      const sqlite = openSqlite(dbPath);
      try {
        const texts =
          (
            sqlite.prepare("SELECT count(*) AS count FROM texts").get() as
              | { readonly count: number }
              | undefined
          )?.count ?? 0;
        const keys =
          (
            sqlite
              .prepare("SELECT count(*) AS count FROM secrets WHERE name LIKE 'key/%'")
              .get() as { readonly count: number } | undefined
          )?.count ?? 0;
        return { texts, keys };
      } finally {
        sqlite.close();
      }
    };

    const runHeldLeave = async (mode: "explicit-leave" | "leaving-all") => {
      const at = await sharingService();
      const anna = await SharingHost.signedIn(at, "Anna");
      const ben = await SharingHost.signedIn(at, "Ben", OTHER);
      const written = await anna.has.write("Held Artifact");
      const canvasId = String(written.canvasId);
      const { code, share } = await gives(anna, canvasId, "edit");
      await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
      await anna.looks();
      const asker = anna.status.asks[0]!;
      await anna.does({
        kind: "let-in",
        invitation: asker.invitation,
        answer: asker.answer,
        may: "edit",
        hasCompared: false,
      });
      await ben.looks();
      await anna.passes(70_000);
      await ben.passes(70_000);

      // Ben creates an unsent local draft before the share becomes held.
      const got = await ben.shares.pageGet({ kind: "share", share });
      if (got.outcome.kind !== "ready") throw new Error("expected ready");
      await ben.shares.pageEdit(
        share,
        docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
          paragraph("t1", `Unsent draft before ${mode}`),
        ]),
      );
      expect(ben.status.others[0]?.unsent).toBe(true);

      // Simulate a restored held head on Connect for this share.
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

      if (mode === "explicit-leave") {
        await ben.does({ kind: "leave", share });
      } else {
        const outcome = await ben.shares.leaving({ all: true });
        expect(outcome).toEqual({ status: "ready", closed: 0, left: 1 });
      }

      // Consistent across BOTH paths:
      // 1. Unsent draft is immediately promoted to 30-day Kept work.
      expect(ben.status.work?.some((w) => w.share === share && w.kind === "unsent")).toBe(true);
      // 2. Pending departure blocks direct edits and allows preserve-work cleanly.
      const blockedDirect = await ben.shares.pageEdit(
        share,
        docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
          paragraph("t1", "Direct edit while leaving must fail"),
        ]),
      );
      expect(blockedDirect.result.kind).toBe("denied");
      const allowedPreserve = await ben.shares.pageEdit(share, {
        kind: "preserve-work",
        command: docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
          paragraph("t1", `Preserved while leaving (${mode})`),
        ]).command,
      });
      expect(allowedPreserve.result.kind).toBe("accepted");
      // 3. Under the unsigned-deletion rule, encrypted version & wrapped key remain until the owner signs end/close.
      const pending = countsOf(ben.has.folder);
      expect(pending.texts).toBeGreaterThan(0);
      expect(pending.keys).toBeGreaterThan(0);

      // Once Anna signs `end`/`close` on the book and Ben syncs, local encrypted version & wrapped key are swept!
      delete ben.instead.state;
      await anna.looks();
      await ben.looks();
      expect(countsOf(ben.has.folder)).toEqual({ texts: 0, keys: 0 });
    };

    await runHeldLeave("explicit-leave");
    await runHeldLeave("leaving-all");

    // Also verify `head.leaving === true` on a non-held share blocks direct editing and allows preserve-work.
    {
      const at = await sharingService();
      const anna = await SharingHost.signedIn(at, "Anna");
      const ben = await SharingHost.signedIn(at, "Ben", OTHER);
      const written = await anna.has.write("Pending Leave");
      const canvasId = String(written.canvasId);
      const { code, share } = await gives(anna, canvasId, "edit");
      await ben.does({ kind: "ask", pasted: code, name: "Ben", hasCompared: false });
      await anna.looks();
      const asker = anna.status.asks[0]!;
      await anna.does({
        kind: "let-in",
        invitation: asker.invitation,
        answer: asker.answer,
        may: "edit",
        hasCompared: false,
      });
      await ben.looks();
      const got = await ben.shares.pageGet({ kind: "share", share });
      if (got.outcome.kind !== "ready") throw new Error("expected ready");

      // Unsigned ask-out on a non-held share (`head.leaving === true`, `head.held !== true`).
      expect(await ben.service.stop(share)).toMatchObject({ status: "done" });
      await ben.looks();
      expect(ben.status.others).toEqual([]);

      const direct = await ben.shares.pageEdit(
        share,
        docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
          paragraph("t1", "Should be denied while leaving"),
        ]),
      );
      expect(direct.result.kind).toBe("denied");

      const preserved = await ben.shares.pageEdit(share, {
        kind: "preserve-work",
        command: docEdit(String(got.outcome.version.canvasId), got.outcome.version.sequence, [
          paragraph("t1", "Preserved during non-held pending departure"),
        ]).command,
      });
      expect(preserved.result.kind).toBe("accepted");
    }
  }, 25_000);
});
