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
  fetchMobileCanvasDesignPageHtml,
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

  it("fetches ticketed Canvas design-page HTML over the authenticated route, falls back on 404, and enforces the 8 MiB UTF-8 cap", async () => {
    const ticket = "T".repeat(43);
    const seen: Array<{ method: string; path: string; query?: string | undefined }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(async (request) => {
        seen.push({ method: request.method, path: request.path, query: request.query });
        return new Response("<!doctype html><html><body>OK</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }),
    };

    const ok = await fetchMobileCanvasDesignPageHtml(
      transport,
      `/api/canvas/design-page?ticket=${ticket}`,
    );
    expect(ok).toEqual({ kind: "ready", html: "<!doctype html><html><body>OK</body></html>" });
    expect(seen).toEqual([
      { method: "GET", path: "/api/canvas/design-page-document", query: `?ticket=${ticket}` },
    ]);

    // Older hosts returning 404 on `/api/canvas/design-page-document` fall back once to `/api/canvas/design-page`.
    const fallbackSeen: string[] = [];
    const olderHostTransport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(async (request) => {
        fallbackSeen.push(request.path);
        if (request.path === "/api/canvas/design-page-document") {
          return new Response("Not Found", { status: 404 });
        }
        return new Response("<!doctype html><html><body>Legacy</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }),
    };
    const fallbackOk = await fetchMobileCanvasDesignPageHtml(
      olderHostTransport,
      `/api/canvas/design-page?ticket=${ticket}`,
    );
    expect(fallbackOk).toEqual({
      kind: "ready",
      html: "<!doctype html><html><body>Legacy</body></html>",
    });
    expect(fallbackSeen).toEqual(["/api/canvas/design-page-document", "/api/canvas/design-page"]);

    // Valid image-heavy HTML larger than 2 MiB and within 8 MiB succeeds.
    const largeValidHtml = `<!doctype html><html><body>${"a".repeat(2_600_000)}</body></html>`;
    const largeTransport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(
        async () =>
          new Response(largeValidHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      ),
    };
    const largeOk = await fetchMobileCanvasDesignPageHtml(
      largeTransport,
      `/api/canvas/design-page?ticket=${ticket}`,
    );
    expect(largeOk).toEqual({ kind: "ready", html: largeValidHtml });

    // Multi-byte UTF-8 HTML whose JS length is below 8M chars but whose UTF-8 byte length exceeds 8 MiB is refused.
    const overCapUtf8Html = `<!doctype html><html><body>${"€".repeat(3_000_000)}</body></html>`;
    const overCapTransport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(
        async () =>
          new Response(overCapUtf8Html, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      ),
    };
    const overCap = await fetchMobileCanvasDesignPageHtml(
      overCapTransport,
      `/api/canvas/design-page?ticket=${ticket}`,
    );
    expect(overCap.kind).toBe("unavailable");

    const badPath = await fetchMobileCanvasDesignPageHtml(transport, "/api/other?ticket=" + ticket);
    expect(badPath.kind).toBe("unavailable");
    expect(seen).toHaveLength(1);

    const nonHtmlTransport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(async () => Response.json({ error: "nope" })),
    };
    expect(
      (
        await fetchMobileCanvasDesignPageHtml(
          nonHtmlTransport,
          `/api/canvas/design-page?ticket=${ticket}`,
        )
      ).kind,
    ).toBe("unavailable");
  });
});
