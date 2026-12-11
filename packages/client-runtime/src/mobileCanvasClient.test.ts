import { describe, expect, it, vi } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasId,
  decodeCanvasVersionId,
  decodeUtcTimestamp,
} from "@octant/contracts";
import {
  changeMobileCanvasTag,
  decideMobileCanvasExport,
  listMobileArtifactLibrary,
  listMobileCanvasPublicShares,
  listMobileThreadCanvases,
  loadMobileCanvas,
  loadMobileCanvasExportOffers,
  loadMobileCanvasNetworkAccess,
  prepareMobileCanvasExport,
  reviseMobileCanvasDocument,
  reviseMobileCanvasPlanTask,
  revokeMobileCanvasPublicShare,
  setMobileCanvasNetworkAccess,
} from "./mobileCanvasClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const hostId = "11111111-1111-4111-8111-111111111111";
const canvasId = decodeCanvasId("20000000-0000-4000-8000-000000000010");
const versionId = decodeCanvasVersionId("20000000-0000-4000-8000-000000000011");
const nextVersionId = decodeCanvasVersionId("20000000-0000-4000-8000-000000000012");
const approvalId = "20000000-0000-4000-8000-000000000013" as never;
const shareId = "a".repeat(22) as never;
const now = decodeUtcTimestamp("2026-11-24T12:00:00.000Z");

function transportWith(
  handler: (request: {
    readonly method: string;
    readonly path: string;
    readonly body?: string | undefined;
  }) => Response,
): MobileRemoteTransport {
  return {
    hostId,
    authenticatedFetch: vi.fn(async (request) => handler(request)),
  };
}

describe("mobile Canvas client", () => {
  it("lists thread canvases and library artifacts and maps 403 mutation refusals to typed denials", async () => {
    const requests: Array<{ readonly method: string; readonly path: string }> = [];
    const transport = transportWith((request) => {
      requests.push({ method: request.method, path: request.path });
      if (request.path.startsWith("/api/canvas/thread-reference-cards")) {
        return Response.json({
          mode: "chat",
          threadId: "40000000-0000-4000-8000-000000000001",
          projectId: null,
          cards: [],
        });
      }
      if (request.path === "/api/artifacts/library") {
        return Response.json({
          kind: "artifact-library-listing",
          entries: [],
          projects: [],
          tags: [],
          matchCount: 0,
          truncated: false,
          generatedAt: now,
        });
      }
      if (request.path.startsWith("/api/canvas/get")) {
        return Response.json({ kind: "unavailable", canvasId, reason: "Not found" });
      }
      return new Response(JSON.stringify({ message: "Forbidden for watching device." }), {
        status: 403,
      });
    });

    const cards = await listMobileThreadCanvases(transport, {
      mode: "chat",
      threadId: "40000000-0000-4000-8000-000000000001",
      projectId: null,
    });
    expect(cards.cards).toEqual([]);

    const library = await listMobileArtifactLibrary(transport, { tab: "all" });
    expect(library.entries).toEqual([]);

    const missing = await loadMobileCanvas(transport, String(canvasId));
    expect(missing).toEqual({ kind: "unavailable", canvasId, reason: "Not found" });

    expect(
      await reviseMobileCanvasDocument(transport, {
        kind: "canvas-document-revise",
        canvasId,
        versionId: nextVersionId,
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" as never },
        issuedAt: now,
        blocks: [
          {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            blockId: "plan-1" as never,
            kind: "plan",
            title: "Board",
            phases: [{ phaseId: "p1" as never, title: "Todo" }],
            tasks: [],
          },
        ],
      }),
    ).toEqual({
      kind: "denied",
      denialCode: "unauthorized",
      message: "Forbidden for watching device.",
    });

    expect(
      await reviseMobileCanvasPlanTask(transport, {
        kind: "canvas-plan-task-revise",
        canvasId,
        versionId: nextVersionId,
        blockId: "plan-1" as never,
        taskId: "task-1" as never,
        status: "done",
        expectedSequence: 1,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" as never },
        issuedAt: now,
      }),
    ).toEqual({
      kind: "denied",
      denialCode: "unauthorized",
      message: "Forbidden for watching device.",
    });

    expect(
      await changeMobileCanvasTag(transport, {
        kind: "canvas-tag-add",
        canvasId,
        tag: "launch" as never,
        issuedAt: now,
      }),
    ).toEqual({
      kind: "denied",
      denialCode: "unauthorized",
      message: "Forbidden for watching device.",
    });

    expect(
      await prepareMobileCanvasExport(transport, {
        schemaVersion: 1,
        kind: "canvas-export-prepare",
        canvasId,
        versionId,
        expectedSequence: 1,
        targetId: "public-link" as never,
        format: "share-document",
      }),
    ).toEqual({
      kind: "refused",
      code: "unauthorized",
      message: "Forbidden for watching device.",
    });

    expect(
      await decideMobileCanvasExport(transport, {
        schemaVersion: 1,
        kind: "canvas-export-decision",
        canvasId,
        approvalId,
        decision: "approved",
      }),
    ).toEqual({
      kind: "refused",
      code: "unauthorized",
      message: "Forbidden for watching device.",
    });

    expect(
      await revokeMobileCanvasPublicShare(transport, {
        schemaVersion: 1,
        kind: "canvas-public-share-revoke",
        canvasId,
        publicShareId: shareId,
      }),
    ).toEqual({
      kind: "refused",
      code: "unauthorized",
      message: "Forbidden for watching device.",
    });

    expect(await loadMobileCanvasNetworkAccess(transport, String(canvasId))).toEqual({
      kind: "canvas-network-access-refused",
      reason: "local-window-required",
      message: "Forbidden for watching device.",
    });

    expect(
      await setMobileCanvasNetworkAccess(transport, {
        schemaVersion: 1,
        kind: "set-canvas-network-access",
        canvasId,
        allowed: true,
      }),
    ).toEqual({
      kind: "canvas-network-access-refused",
      reason: "local-window-required",
      message: "Forbidden for watching device.",
    });

    expect(requests.map((entry) => `${entry.method} ${entry.path.split("?")[0]}`)).toEqual([
      "GET /api/canvas/thread-reference-cards",
      "POST /api/artifacts/library",
      "GET /api/canvas/get",
      "POST /api/canvas/document-revise",
      "POST /api/canvas/plan-revise",
      "POST /api/artifacts/tag",
      "POST /api/canvas/export-prepare",
      "POST /api/canvas/export-decide",
      "POST /api/canvas/public-share-revoke",
      "GET /api/canvas/network-access",
      "POST /api/canvas/network-access",
    ]);
  });

  it("loads public shares, export offers, and toggles Canvas network access for a host-person session", async () => {
    const transport = transportWith((request) => {
      if (request.path.startsWith("/api/canvas/public-shares")) {
        return Response.json({
          schemaVersion: 1,
          kind: "canvas-public-share-list",
          canvasId,
          enabled: true,
          serviceUrl: "https://share.example.test",
          shares: [],
        });
      }
      if (request.path.startsWith("/api/canvas/export-targets")) {
        return Response.json({
          schemaVersion: 1,
          kind: "canvas-export-offers",
          canvasId,
          versionId,
          sequence: 1,
          targets: [
            {
              targetId: "public-link",
              label: "Public link",
              description: "Publish a read-only link.",
              formats: ["share-document"],
              status: "ready",
            },
          ],
          history: [],
        });
      }
      return Response.json({
        kind: "canvas-network-access",
        canvasId,
        allowed: request.method === "POST",
      });
    });

    expect(await listMobileCanvasPublicShares(transport, String(canvasId))).toMatchObject({
      enabled: true,
      serviceUrl: "https://share.example.test",
    });
    expect(await loadMobileCanvasExportOffers(transport, String(canvasId))).toMatchObject({
      targets: [{ targetId: "public-link", status: "ready" }],
    });
    expect(await loadMobileCanvasNetworkAccess(transport, String(canvasId))).toEqual({
      kind: "canvas-network-access",
      canvasId,
      allowed: false,
    });
    expect(
      await setMobileCanvasNetworkAccess(transport, {
        schemaVersion: 1,
        kind: "set-canvas-network-access",
        canvasId,
        allowed: true,
      }),
    ).toEqual({
      kind: "canvas-network-access",
      canvasId,
      allowed: true,
    });
  });
});
