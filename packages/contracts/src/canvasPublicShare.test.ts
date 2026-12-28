import { describe, expect, it } from "vitest";
import { decodeCanvasExportDecideRequest, isCanvasExportImplementedFormat } from "./canvasExport";
import {
  decodeCanvasPublicShareCreateRequest,
  decodeCanvasPublicShareIncomingCreateRequest,
  decodeCanvasPublicShareDocument,
  decodeCanvasPublicShareId,
  decodeCanvasPublicShareOwnerSecret,
  decodeCanvasPublicShareServiceUrl,
} from "./canvasPublicShare";
import { CANVAS_SHARE_SCHEMA_VERSION } from "./canvasShare";

const document = {
  schemaVersion: 1,
  kind: "canvas-public-share-document",
  shareSchemaVersion: CANVAS_SHARE_SCHEMA_VERSION,
  title: "Launch plan",
  publishedAt: "2026-10-20T10:00:00.000Z",
  blocks: [{ blockId: "intro", schemaVersion: 1, kind: "heading", level: 1, text: "Launch" }],
};

describe("a public share document", () => {
  it("carries the shared blocks and no host, Project, thread, or Canvas identity", () => {
    expect(decodeCanvasPublicShareDocument(document).blocks).toHaveLength(1);
    for (const field of ["canvasId", "hostId", "projectId", "provenance", "sourceManifest"]) {
      expect(() => decodeCanvasPublicShareDocument({ ...document, [field]: "x" })).toThrow();
    }
  });

  it("refuses an action block", () => {
    const action = { blockId: "go", schemaVersion: 1, kind: "action", label: "Run" };
    expect(() => decodeCanvasPublicShareDocument({ ...document, blocks: [action] })).toThrow();
  });

  it("draws a waterfall, bullet, or slope chart only from share version 29", () => {
    const waterfall = {
      blockId: "bridge",
      schemaVersion: 48,
      kind: "chart",
      chartType: "waterfall",
      series: [
        {
          seriesId: "profit",
          label: "Profit",
          points: [
            { x: "Opening", y: 100, total: true },
            { x: "Sales", y: 40 },
          ],
        },
      ],
    };
    expect(
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 29, blocks: [waterfall] })
        .blocks,
    ).toEqual([waterfall]);
    expect(() =>
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 28, blocks: [waterfall] }),
    ).toThrow("Waterfall, bullet, and slope charts require artifact share version 29.");
  });

  it("carries a chart's data story only from share version 30", () => {
    const story = {
      blockId: "plans",
      schemaVersion: 49,
      kind: "chart",
      chartType: "line",
      series: [
        {
          seriesId: "team",
          label: "Team",
          points: [
            { x: "Q1", y: 410 },
            { x: "Q2", y: 520 },
          ],
        },
      ],
      story: [
        { stepId: "start", label: "Start", text: "Where the year began." },
        { stepId: "end", label: "End", text: "Where it ended.", highlight: ["team"] },
      ],
    };
    expect(
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 30, blocks: [story] })
        .blocks,
    ).toEqual([story]);
    expect(() =>
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 29, blocks: [story] }),
    ).toThrow("A chart's data story requires artifact share version 30.");
  });

  it("carries a sheet's summaries only from share version 31", () => {
    const book = {
      blockId: "seats",
      schemaVersion: 50,
      kind: "spreadsheet",
      title: "Seats",
      sheets: [
        {
          sheetId: "seats",
          name: "Seats",
          columns: [
            { id: "team", label: "Team", type: "text" },
            { id: "cost", label: "Cost", type: "number" },
          ],
          rows: [{ id: "r1", cells: ["North", 120] }],
          summaries: [
            {
              summaryId: "by-team",
              title: "Cost by Team",
              columns: ["Team", "Total of Cost"],
              rows: [["North", 120]],
              total: ["All rows", 120],
            },
          ],
        },
      ],
    };
    expect(
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 31, blocks: [book] })
        .blocks,
    ).toEqual([book]);
    expect(() =>
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 30, blocks: [book] }),
    ).toThrow("A sheet's summaries require artifact share version 31.");
  });

  it("carries a picture on a whiteboard only from share version 32", () => {
    // An image the share does not carry still names its block, which the
    // board draws as its frame and alt text.
    const sketch = {
      blockId: "sketch",
      schemaVersion: 51,
      kind: "image",
      alt: "A sketch of the new onboarding screen",
    };
    const board = {
      blockId: "workshop",
      schemaVersion: 51,
      kind: "whiteboard",
      items: [
        {
          itemId: "sketch-on-board",
          type: "image",
          imageBlockId: "sketch",
          x: 0,
          y: 0,
          width: 320,
          height: 200,
        },
      ],
    };
    expect(
      decodeCanvasPublicShareDocument({
        ...document,
        shareSchemaVersion: 32,
        blocks: [sketch, board],
      }).blocks,
    ).toEqual([sketch, board]);
    expect(() =>
      decodeCanvasPublicShareDocument({
        ...document,
        shareSchemaVersion: 31,
        blocks: [sketch, board],
      }),
    ).toThrow("A picture on a whiteboard requires artifact share version 32.");
  });

  it("carries a slide's builds only from share version 33", () => {
    const metric = (blockId: string) => ({
      blockId,
      schemaVersion: 37,
      kind: "metric",
      label: "Signups",
      value: 1200,
    });
    const deck = {
      blockId: "talk",
      schemaVersion: 37,
      kind: "deck",
      title: "Review",
      slides: [
        { slideId: "a", blockId: "one", builds: [{ anchor: "x", entrance: "rise" }] },
        { slideId: "b", blockId: "two" },
      ],
    };
    const blocks = [metric("one"), metric("two"), deck];
    expect(
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 33, blocks }).blocks,
    ).toEqual(blocks);
    expect(() =>
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 32, blocks }),
    ).toThrow("A slide's builds require artifact share version 33.");
  });

  it("carries a slide that runs script only from share version 34", () => {
    const scene = {
      blockId: "orbit",
      schemaVersion: 52,
      kind: "design",
      title: "Orbit",
      size: "slide",
      runsScript: true,
      frames: [{ frameId: "scene", title: "Scene", html: "<p>Orbit</p>" }],
    };
    const total = {
      blockId: "total",
      schemaVersion: 52,
      kind: "metric",
      label: "Signups",
      value: 1200,
    };
    const deck = {
      blockId: "talk",
      schemaVersion: 52,
      kind: "deck",
      title: "Talk",
      slides: [
        { slideId: "a", blockId: "orbit", frameId: "scene" },
        { slideId: "b", blockId: "total" },
      ],
    };
    const blocks = [scene, total, deck];
    expect(
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 34, blocks }).blocks,
    ).toEqual(blocks);
    expect(() =>
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 33, blocks }),
    ).toThrow("A slide that runs script, and its still, require artifact share version 34.");
  });

  it("carries reveal.js from the kit from share version 35", () => {
    const blocks = [
      {
        blockId: "talk",
        schemaVersion: 53,
        kind: "design",
        title: "Talk",
        size: "slide",
        runsScript: true,
        libraries: ["reveal"],
        frames: [{ frameId: "show", title: "Show", html: '<div class="reveal"></div>' }],
      },
    ];
    expect(
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 35, blocks }).blocks,
    ).toEqual(blocks);
    expect(() =>
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 34, blocks }),
    ).toThrow("reveal.js in the kit requires artifact share version 35.");
  });

  it("carries a running frame's JSX as plain script from share version 36", () => {
    const blocks = [
      {
        blockId: "counter",
        schemaVersion: 53,
        kind: "design",
        title: "Counter",
        size: "phone",
        runsScript: true,
        libraries: ["react"],
        frames: [
          {
            frameId: "start",
            title: "Start",
            html: '<script type="text/jsx">render(<b>1</b>);</script>',
            runningHtml: '<script>render(React.createElement("b"));</script>',
          },
        ],
      },
    ];
    expect(
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 36, blocks }).blocks,
    ).toEqual(blocks);
    expect(() =>
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 35, blocks }),
    ).toThrow("A running frame's JSX carried as plain script requires artifact share version 36");
  });

  it("carries a range of cells in a format of its own only from share version 37", () => {
    const sheet = {
      blockId: "usage",
      schemaVersion: 55,
      kind: "spreadsheet",
      title: "Usage",
      sheets: [
        {
          sheetId: "usage",
          name: "Usage",
          columns: [
            { id: "item", label: "Item", type: "text" },
            { id: "value", label: "Value", type: "number" },
          ],
          rows: [{ id: "r1", cells: ["Hosting", 4250] }],
          cellFormats: [{ range: "B1", format: "currency", currencyCode: "NOK" }],
        },
      ],
    };
    expect(
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 37, blocks: [sheet] })
        .blocks,
    ).toEqual([sheet]);
    expect(() =>
      decodeCanvasPublicShareDocument({ ...document, shareSchemaVersion: 36, blocks: [sheet] }),
    ).toThrow("A format on a range of cells requires artifact share version 37.");
  });

  it("carries no dashboard filters, which nothing on a public link could set", () => {
    const chart = {
      blockId: "spend",
      schemaVersion: 42,
      kind: "chart",
      chartType: "bar",
      series: [{ seriesId: "series-1", label: "Cost", points: [{ x: "Design", y: 120 }] }],
    };
    const dashboard = {
      blockId: "board",
      schemaVersion: 42,
      kind: "dashboard",
      title: "Spend",
      cells: [{ blockId: "spend" }],
    };
    expect(
      decodeCanvasPublicShareDocument({ ...document, blocks: [dashboard, chart] }).blocks,
    ).toEqual([dashboard, chart]);
    expect(() =>
      decodeCanvasPublicShareDocument({
        ...document,
        blocks: [
          {
            ...dashboard,
            filters: {
              filters: [{ label: "Region", values: ["North"] }],
              charts: [{ blockId: "spend", points: [[0]] }],
            },
          },
          chart,
        ],
      }),
    ).toThrow("A public link draws a dashboard unfiltered and carries no filters.");
  });

  it("writes a metric's reading and carries none of the rows behind it", () => {
    const metric = {
      blockId: "total",
      schemaVersion: 56,
      kind: "metric",
      label: "Total cost",
      value: 200,
    };
    expect(decodeCanvasPublicShareDocument({ ...document, blocks: [metric] }).blocks).toEqual([
      metric,
    ]);
    expect(() =>
      decodeCanvasPublicShareDocument({
        ...document,
        blocks: [
          {
            ...metric,
            sheetRows: {
              sheetName: "Spend",
              columns: [{ id: "cost", label: "Cost", type: "number" }],
              rows: [{ rowNumber: 2, cells: [200] }],
            },
          },
        ],
      }),
    ).toThrow("A public link carries no rows behind a reading.");
  });

  it("refuses a title that names a file on the host", () => {
    expect(() =>
      decodeCanvasPublicShareDocument({ ...document, title: "See /Users/someone/notes.md" }),
    ).toThrow();
  });
});

describe("public share identities", () => {
  it("accepts only 22-character URL-safe ids, which hold 128 bits", () => {
    expect(String(decodeCanvasPublicShareId("AbCdEfGhIjKlMnOpQrSt_-"))).toHaveLength(22);
    expect(() => decodeCanvasPublicShareId("short")).toThrow();
    expect(() => decodeCanvasPublicShareId("AbCdEfGhIjKlMnOpQrSt+/")).toThrow();
  });

  it("accepts only 43-character owner secrets", () => {
    expect(() => decodeCanvasPublicShareOwnerSecret("a".repeat(43))).not.toThrow();
    expect(() => decodeCanvasPublicShareOwnerSecret("a".repeat(42))).toThrow();
  });
});

describe("a public share service address", () => {
  it("is https, or http only on the loopback address", () => {
    expect(() => decodeCanvasPublicShareServiceUrl("https://canvas.octant.sh")).not.toThrow();
    expect(() => decodeCanvasPublicShareServiceUrl("http://127.0.0.1:4100")).not.toThrow();
    expect(() => decodeCanvasPublicShareServiceUrl("http://canvas.example")).toThrow();
    expect(() => decodeCanvasPublicShareServiceUrl("https://user:pw@canvas.example")).toThrow();
  });
});

describe("link terms on the wire", () => {
  it("requires explicit owned-create identity and makes a legacy create decoder refuse it", () => {
    const owned = {
      schemaVersion: 1,
      kind: "canvas-public-share-owned-create",
      document,
      shareId: "B".repeat(22),
      ownerSecret: "k".repeat(43),
      expiry: { kind: "days", days: 30 },
    };
    expect(decodeCanvasPublicShareIncomingCreateRequest(owned).kind).toBe(
      "canvas-public-share-owned-create",
    );
    expect(() => decodeCanvasPublicShareCreateRequest(owned)).toThrow();
    expect(() =>
      decodeCanvasPublicShareIncomingCreateRequest({ ...owned, shareId: "short" }),
    ).toThrow();
    expect(() =>
      decodeCanvasPublicShareIncomingCreateRequest({ ...owned, ownerSecret: "short" }),
    ).toThrow();
  });

  it("bounds the expiry at 365 days and the password at 8 characters", () => {
    const create = { schemaVersion: 1, kind: "canvas-public-share-create", document };
    expect(() =>
      decodeCanvasPublicShareCreateRequest({ ...create, expiry: { kind: "days", days: 30 } }),
    ).not.toThrow();
    expect(() =>
      decodeCanvasPublicShareCreateRequest({ ...create, expiry: { kind: "never" } }),
    ).not.toThrow();
    expect(() =>
      decodeCanvasPublicShareCreateRequest({ ...create, expiry: { kind: "days", days: 366 } }),
    ).toThrow();
    expect(() =>
      decodeCanvasPublicShareCreateRequest({
        ...create,
        expiry: { kind: "days", days: 30 },
        password: "short",
      }),
    ).toThrow();
  });

  it("lets the export decision carry the person's expiry and password", () => {
    const decided = decodeCanvasExportDecideRequest({
      schemaVersion: 1,
      kind: "canvas-export-decision",
      canvasId: "11111111-1111-4111-8111-111111111111",
      approvalId: "44444444-4444-4444-8444-444444444444",
      decision: "approved",
      link: { expiry: { kind: "never" }, password: "correct horse" },
    });
    expect(decided.link?.expiry.kind).toBe("never");
    expect(isCanvasExportImplementedFormat("share-document")).toBe(true);
  });
});
