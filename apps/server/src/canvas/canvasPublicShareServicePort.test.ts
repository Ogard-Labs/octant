import { describe, expect, it } from "vitest";
import {
  decodeCanvasPublicShareDocument,
  decodeCanvasPublicShareId,
  decodeCanvasPublicShareServiceUrl,
} from "@octant/contracts/canvas-public-share";
import { CANVAS_SHARE_SCHEMA_VERSION } from "@octant/contracts/canvas-share";
import { createHttpCanvasPublicShareServicePort } from "./canvasPublicShareServicePort";

describe("public share transport", () => {
  it("keeps owned-create rejection from falling back to a legacy publication", async () => {
    const requests: Array<string> = [];
    const fetch = Object.assign(
      async (
        _input: Parameters<typeof globalThis.fetch>[0],
        init?: Parameters<typeof globalThis.fetch>[1],
      ) => {
        if (typeof init?.body !== "string") throw Error("Expected a JSON request.");
        requests.push(init.body);
        return Response.json(
          {
            schemaVersion: 1,
            kind: "canvas-public-share-refused",
            code: "malformed",
            message: "Unsupported creation request.",
          },
          { status: 400 },
        );
      },
      { preconnect: () => undefined },
    );
    const port = createHttpCanvasPublicShareServicePort(fetch);
    const outcome = await port.create({
      serviceUrl: decodeCanvasPublicShareServiceUrl("https://share.example"),
      shareId: decodeCanvasPublicShareId("B".repeat(22)),
      ownerSecret: "k".repeat(43),
      document: decodeCanvasPublicShareDocument({
        schemaVersion: 1,
        kind: "canvas-public-share-document",
        shareSchemaVersion: CANVAS_SHARE_SCHEMA_VERSION,
        title: "Example",
        publishedAt: "2026-11-08T10:00:00.000Z",
        blocks: [],
      }),
      expiry: { kind: "days", days: 30 },
    });
    expect(outcome).toMatchObject({ kind: "refused", code: "malformed" });
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0] ?? "null")).toMatchObject({
      kind: "canvas-public-share-owned-create",
      shareId: "B".repeat(22),
      ownerSecret: "k".repeat(43),
    });
  });

  const link = {
    serviceUrl: decodeCanvasPublicShareServiceUrl("https://share.example"),
    shareId: decodeCanvasPublicShareId("B".repeat(22)),
    ownerSecret: "k".repeat(43),
  };
  const document = decodeCanvasPublicShareDocument({
    schemaVersion: 1,
    kind: "canvas-public-share-document",
    shareSchemaVersion: CANVAS_SHARE_SCHEMA_VERSION,
    title: "Example",
    publishedAt: "2026-11-08T10:00:00.000Z",
    blocks: [],
  });
  const thirtyDays = { kind: "days", days: 30 } as const;

  it("sends a pass with a new link and with one that gets new days, and none to revoke one", async () => {
    const passes: Array<string | null> = [];
    const fetch = Object.assign(
      async (
        _input: Parameters<typeof globalThis.fetch>[0],
        init?: Parameters<typeof globalThis.fetch>[1],
      ) => {
        passes.push(new Headers(init?.headers).get("octant-connect-pass"));
        return Response.json({}, { status: 500 });
      },
      { preconnect: () => undefined },
    );
    const asked: Array<string> = [];
    const port = createHttpCanvasPublicShareServicePort(fetch, async ({ shareId }) => {
      asked.push(String(shareId));
      return `v2.${String(asked.length)}`;
    });
    await port.create({ ...link, document, expiry: thirtyDays });
    await port.update({ ...link, document, expiry: thirtyDays });
    await port.revoke(link);
    expect(passes).toEqual(["v2.1", "v2.2", null]);
    expect(asked).toEqual([String(link.shareId), String(link.shareId)]);
  });

  it.each([
    ["100", { mostLinks: 100 }],
    [undefined, {}],
    ["0", {}],
    ["many", {}],
    ["100, 5", {}],
  ])(
    "reads how many links the account may have from a refusal that says %s",
    async (most, says) => {
      const refusal = {
        schemaVersion: 1,
        kind: "canvas-public-share-refused",
        code: "unauthorized",
        message: "This account has as many links as it may.",
      };
      const headers = new Headers(most === undefined ? {} : { "octant-share-most-links": most });
      const fetch = Object.assign(async () => Response.json(refusal, { status: 403, headers }), {
        preconnect: () => undefined,
      });
      const port = createHttpCanvasPublicShareServicePort(fetch);
      expect(await port.create({ ...link, document, expiry: thirtyDays })).toEqual({
        kind: "refused",
        code: "unauthorized",
        message: refusal.message,
        ...says,
      });
    },
  );
});
