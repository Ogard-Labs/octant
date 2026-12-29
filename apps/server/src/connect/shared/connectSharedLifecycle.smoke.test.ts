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

    // Ben signs out on his only computer -> signs `left`, so Anna sees 0 people in the share.
    await ben.host.connect.command({ kind: "sign-out" });
    await anna.looks();
    expect(anna.own(share).people).toBe(0);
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
});
