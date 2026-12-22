import { describe, expect, it } from "vitest";
import { decodeCanvasBlock } from "@octant/contracts";
import { CANVAS_SCHEMA_VERSION, type CanvasBlock } from "@octant/contracts/canvas";
import { chartExampleBlocks } from "@octant/domain";
import {
  canvasPreviewDesignWarnings,
  canvasPreviewWarnings,
  type CanvasPreviewPalette,
} from "./canvasPreviewWarnings";
import { canvasPreviewPalette } from "./canvasPreviewService";

function block(input: unknown): CanvasBlock {
  return decodeCanvasBlock(input);
}

function groupedBar(
  blockId: string,
  series: ReadonlyArray<{ seriesId: string; label: string; values: ReadonlyArray<number> }>,
  categories: ReadonlyArray<string>,
): CanvasBlock {
  return block({
    blockId,
    schemaVersion: 1,
    kind: "chart",
    chartType: "grouped-bar",
    title: `${blockId} grew every quarter`,
    series: series.map((item) => ({
      seriesId: item.seriesId,
      label: item.label,
      points: categories.map((category, index) => ({
        x: category,
        y: item.values[index] ?? 0,
      })),
    })),
  });
}

function richText(blockId: string): CanvasBlock {
  return block({ blockId, schemaVersion: 1, kind: "rich-text", text: "Reading." });
}

function warningsFor(
  blocks: ReadonlyArray<CanvasBlock>,
  options: {
    readonly width?: number;
    readonly palette?: CanvasPreviewPalette;
  } = {},
): ReturnType<typeof canvasPreviewWarnings> {
  return canvasPreviewWarnings({
    definition: { blocks },
    width: options.width ?? 720,
    palette: options.palette ?? canvasPreviewPalette("light"),
  });
}

describe("canvasPreviewWarnings", () => {
  it("names the frames and the id of each design image the host could not draw, never the bytes", () => {
    const design = block({
      blockId: "phone",
      schemaVersion: 17,
      kind: "design",
      title: "Onboarding",
      size: "phone",
      styles: ".brand { background: url(octant-asset:logo); }",
      assets: [
        { assetId: "shot", source: { kind: "project-file", path: "screens/home.png" } },
        { assetId: "shot-2", source: { kind: "project-file", path: "screens/two.png" } },
        { assetId: "logo", source: { kind: "project-file", path: "logo.png" } },
        {
          assetId: "hero",
          source: { kind: "generated-image", imageId: "11111111-1111-4111-8111-111111111111" },
        },
      ],
      frames: [
        { frameId: "home", title: "Home", html: '<img src="octant-asset:shot" alt="">' },
        { frameId: "two", title: "Two", html: '<img src="octant-asset:shot-2" alt="">' },
      ],
    });
    const warnings = canvasPreviewWarnings({
      definition: { blocks: [design] },
      width: 720,
      palette: canvasPreviewPalette("light"),
      designAssets: new Map([
        [
          "phone",
          [
            { assetId: "shot", status: "unavailable", reason: "refused" },
            { assetId: "shot-2", status: "resolved", mediaType: "image/png", data: "iVBORw0KGgo=" },
            { assetId: "logo", status: "unavailable", reason: "missing" },
          ] as never,
        ],
      ]),
    });
    expect(warnings).toEqual([
      {
        kind: "design-asset-unavailable",
        blockId: "phone",
        assetId: "shot",
        reason: "refused",
        frameIds: ["home"],
      },
      {
        kind: "design-asset-unavailable",
        blockId: "phone",
        assetId: "logo",
        reason: "missing",
        frameIds: ["home", "two"],
      },
      // Not resolved at all reads as refused, as a reader would see it.
      {
        kind: "design-asset-unavailable",
        blockId: "phone",
        assetId: "hero",
        reason: "refused",
        frameIds: [],
      },
    ]);
    expect(JSON.stringify(warnings)).not.toContain("iVBOR");
  });

  it("tells the author when an image block's generated image is gone, and stays quiet when it draws", () => {
    const cover = (blockId: string) =>
      block({
        blockId,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "image",
        generatedImageId: "22222222-2222-4222-8222-222222222222",
        alt: "Cover art",
      });
    const warnings = canvasPreviewWarnings({
      definition: { blocks: [cover("drawn"), cover("deleted")] },
      width: 720,
      palette: canvasPreviewPalette("light"),
      designAssets: new Map([
        [
          "drawn",
          [
            { assetId: "image", status: "resolved", mediaType: "image/png", data: "iVBORw0KGgo=" },
          ] as never,
        ],
        ["deleted", [{ assetId: "image", status: "unavailable", reason: "missing" }] as never],
      ]),
    });
    expect(warnings).toEqual([
      {
        kind: "design-asset-unavailable",
        blockId: "deleted",
        assetId: "image",
        reason: "missing",
        frameIds: [],
      },
    ]);
  });

  it("reports nothing for a document that reads cleanly", () => {
    const blocks = [
      richText("summary"),
      groupedBar(
        "revenue",
        [
          { seriesId: "this", label: "This year", values: [1, 2, 3] },
          { seriesId: "last", label: "Last year", values: [2, 3, 4] },
        ],
        ["Q1", "Q2", "Q3"],
      ),
    ];
    expect(warningsFor(blocks)).toEqual([]);
  });

  it("reports a category label whose slot cannot hold it", () => {
    const blocks = [
      groupedBar(
        "revenue",
        [
          { seriesId: "this", label: "This year", values: [1, 2] },
          { seriesId: "last", label: "Last year", values: [2, 3] },
        ],
        ["Northern territory operations", "Southern territory operations"],
      ),
    ];
    const warnings = warningsFor(blocks, { width: 380 });
    expect(warnings).toContainEqual({
      kind: "clipped-label",
      blockId: "revenue",
      label: "Northern territory operations",
      availablePx: expect.any(Number),
    });
  });

  it("measures a chart on its side by its gutter, where a long name is cut and a short one is whole", () => {
    const sideways = (labels: ReadonlyArray<string>) =>
      block({
        blockId: "latency",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "chart",
        chartType: "bar",
        title: "Two searches miss the budget",
        orientation: "horizontal",
        series: [
          {
            seriesId: "p99",
            label: "p99",
            points: labels.map((x, index) => ({ x, y: index + 1 })),
          },
        ],
      });
    // Upright, these names would each overflow a narrow category slot.
    expect(warningsFor([sideways(["Date grouping", "Gmail text search"])], { width: 380 })).toEqual(
      [],
    );
    expect(
      warningsFor([sideways(["Gmail index rebuild across every mailbox the account holds"])], {
        width: 380,
      }),
    ).toContainEqual({
      kind: "clipped-label",
      blockId: "latency",
      label: "Gmail index rebuild across every mailbox the account holds",
      availablePx: expect.any(Number),
    });
  });

  it("tells the author when an image block's kept screenshot did not draw", () => {
    const screenshot = block({
      blockId: "workspace",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      keptImage: { sha256: "d".repeat(64), byteLength: 2_048 },
      alt: "The workspace in dark mode",
    });
    const warnings = canvasPreviewWarnings({
      definition: { blocks: [screenshot] },
      width: 720,
      palette: canvasPreviewPalette("light"),
      designAssets: new Map([
        ["workspace", [{ assetId: "image", status: "unavailable", reason: "missing" }] as never],
      ]),
    });
    expect(warnings).toEqual([
      {
        kind: "design-asset-unavailable",
        blockId: "workspace",
        assetId: "image",
        reason: "missing",
        frameIds: [],
      },
    ]);
  });

  it("reports a legend with more series than the frame fits in one row", () => {
    const labels = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    const blocks = [
      groupedBar(
        "scores",
        labels.map((label, index) => ({
          seriesId: `series-${label}`,
          label: `Series ${label}`,
          values: [index + 1],
        })),
        ["Only category"],
      ),
    ];
    const warnings = warningsFor(blocks, { width: 360 });
    expect(warnings).toContainEqual({
      kind: "legend-overflow",
      blockId: "scores",
      seriesCount: 10,
      fits: expect.any(Number),
    });
  });

  it("reports two callouts drawn over each other on a narrow chart, and none when they part", () => {
    const readings = [10, 10, 11, 10, 11, 11, 12, 12, 11, 12, 13, 13];
    const months = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
    const chart = block({
      blockId: "visits",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "line",
      title: "Visits rose after launch",
      series: [
        {
          seriesId: "visits",
          label: "Visits",
          points: readings.map((y, index) => ({
            x: `${months[index] ?? ""}${String(index + 1)}`,
            y,
            ...(index === 4 ? { note: "Launch week" } : {}),
            ...(index === 5 ? { note: "Price change" } : {}),
          })),
        },
      ],
    });
    expect(warningsFor([chart], { width: 360 })).toContainEqual({
      kind: "overlapping-labels",
      blockId: "visits",
      labels: ["Launch week", "Price change"],
    });
    expect(
      warningsFor([chart], { width: 1100 }).filter(
        (warning) => warning.kind === "overlapping-labels",
      ),
    ).toEqual([]);
  });

  it("reports a chart where every series carries no reading", () => {
    const blocks = [
      groupedBar(
        "flat",
        [
          { seriesId: "this", label: "This year", values: [0, 0] },
          { seriesId: "last", label: "Last year", values: [0, 0] },
        ],
        ["Q1", "Q2"],
      ),
    ];
    const warnings = warningsFor(blocks);
    expect(warnings.filter((warning) => warning.kind === "empty-series")).toHaveLength(2);
    expect(warnings).toContainEqual({
      kind: "empty-series",
      blockId: "flat",
      seriesLabel: "This year",
    });
  });

  it("reports a chart with no series at all as empty", () => {
    const blocks = [
      block({
        blockId: "blank",
        schemaVersion: 1,
        kind: "chart",
        chartType: "bar",
        title: "Nothing yet",
        series: [],
      }),
    ];
    expect(warningsFor(blocks)).toEqual([{ kind: "empty-series", blockId: "blank" }]);
  });

  it("does not warn about the length of a long reading document", () => {
    const blocks = Array.from({ length: 40 }, (_unused, index) => richText(`block-${index}`));
    expect(warningsFor(blocks)).toEqual([]);
  });

  it("reports a sankey as no empty series and a funnel's long stage as no clipped slot", () => {
    const blocks = chartExampleBlocks().filter(
      (candidate) =>
        candidate.chartType === "sankey" ||
        candidate.chartType === "funnel" ||
        candidate.chartType === "radar",
    );
    expect(blocks).toHaveLength(3);
    // The examples teach a chart's shape and leave its finding to the author,
    // so their missing titles are not what this measures.
    expect(
      warningsFor(blocks, { width: 360 }).filter(
        (warning) => warning.kind !== "chart-without-title",
      ),
    ).toEqual([]);
  });

  it("measures a chart placed in a dashboard at its cell's width, not the document's", () => {
    const chart = groupedBar(
      "spend",
      [
        { seriesId: "a", label: "Plan", values: [1, 2, 3, 4] },
        { seriesId: "b", label: "Actual", values: [2, 2, 3, 5] },
      ],
      ["Compute nodes", "Object storage", "Network egress", "Support plans"],
    );
    const tile = block({
      blockId: "api",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "status",
      label: "API",
      value: "Healthy",
      tone: "success",
    });
    const dashboard = (span: number) =>
      block({
        blockId: "board",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "dashboard",
        title: "Board",
        columns: 4,
        cells: [{ blockId: "spend", span }, { blockId: "api" }],
      });
    // Alone at 1100px every label has room.
    expect(warningsFor([chart], { width: 1100 })).toEqual([]);
    // A quarter of a four-column grid is too narrow for the same labels.
    const narrow = warningsFor([dashboard(1), chart, tile], { width: 1100 });
    expect(narrow.some((warning) => warning.kind === "clipped-label")).toBe(true);
    // The whole row is the document's width less the cell's frame.
    expect(warningsFor([dashboard(4), chart, tile], { width: 1100 })).toEqual([]);
  });

  it("reports ink that does not clear its contrast target on the surface", () => {
    const blocks = [
      groupedBar(
        "revenue",
        [
          { seriesId: "this", label: "This year", values: [1] },
          { seriesId: "last", label: "Last year", values: [2] },
        ],
        ["Q1"],
      ),
    ];
    const washed: CanvasPreviewPalette = {
      workspace: "#ffffff",
      ink: "#111111",
      muted: "#ffffff",
      accent: "#111111",
      series: ["#eeeeee"],
    };
    const warnings = warningsFor(blocks, { palette: washed });
    const contrast = warnings.filter((warning) => warning.kind === "contrast-below-target");
    expect(contrast).toContainEqual({
      kind: "contrast-below-target",
      blockId: "revenue",
      foreground: "#ffffff",
      background: "#ffffff",
      ratio: 1,
      target: 4.5,
    });
    expect(contrast.some((warning) => warning.target === 3)).toBe(true);
  });

  it("leaves the built-in themes free of contrast warnings", () => {
    const blocks = [
      groupedBar(
        "revenue",
        [
          { seriesId: "this", label: "This year", values: [1] },
          { seriesId: "last", label: "Last year", values: [2] },
        ],
        ["Q1"],
      ),
    ];
    for (const theme of ["light", "dark"] as const) {
      const warnings = warningsFor(blocks, { palette: canvasPreviewPalette(theme) });
      expect(warnings.filter((warning) => warning.kind === "contrast-below-target")).toEqual([]);
    }
  });

  it("warns about a flow screen no transition reaches, and not the first screen", () => {
    const mockup = (blockId: string) =>
      block({
        blockId,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "mockup",
        device: "phone",
        title: blockId,
        nodes: [{ nodeId: "window", component: "window", label: blockId }],
      });
    const flow = block({
      blockId: "app-flow",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "flow",
      title: "Search flow",
      screens: [
        { screenId: "s1", blockId: "search" },
        { screenId: "s2", blockId: "results" },
        { screenId: "s3", blockId: "site", frameId: "about" },
      ],
      edges: [{ edgeId: "go", fromScreenId: "s1", toScreenId: "s2" }],
    });
    const design = block({
      blockId: "site",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Site",
      size: "desktop",
      frames: [
        { frameId: "home", title: "Home", html: "<h1>Home</h1>" },
        { frameId: "about", title: "About", html: "<h1>About</h1>" },
      ],
    });
    const warnings = warningsFor([mockup("search"), mockup("results"), design, flow]);
    expect(warnings).toEqual([
      {
        kind: "flow-unreachable-screen",
        blockId: "app-flow",
        screenId: "s3",
        label: "About",
      },
    ]);
  });

  it("reports what a reader of the finished document would trip over", () => {
    const blocks = [
      block({
        blockId: "h2",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "heading",
        level: 2,
        text: "Summary",
      }),
      block({
        blockId: "h4",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "heading",
        level: 4,
        text: "Deep",
      }),
      block({
        blockId: "claim",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "rich-text",
        text: "A claim.[^source]",
      }),
    ];
    expect(warningsFor(blocks)).toEqual([
      { kind: "heading-level-skipped", blockId: "h4", level: 4, previousLevel: 2 },
      { kind: "footnote-missing", blockId: "claim", label: "source" },
    ]);
  });

  it("reports a chart with too many series to follow and no title stating its finding", () => {
    const crowded = block({
      blockId: "regions",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "line",
      series: Array.from({ length: 7 }, (_unused, index) => ({
        seriesId: `r${String(index)}`,
        label: `R${String(index + 1)}`,
        points: [
          { x: "Q1", y: index + 1 },
          { x: "Q2", y: index + 2 },
        ],
      })),
    });
    const warnings = warningsFor([crowded], { width: 1200 });
    expect(warnings).toContainEqual({
      kind: "chart-many-series",
      blockId: "regions",
      seriesCount: 7,
      limit: 6,
    });
    expect(warnings).toContainEqual({ kind: "chart-without-title", blockId: "regions" });
  });

  it("reports a sheet's formula errors and its columns without a header", () => {
    const sheet = block({
      blockId: "budget",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "spreadsheet",
      title: "Budget",
      sheets: [
        {
          sheetId: "plan",
          name: "Plan",
          columns: [
            { id: "c1", label: "Team", type: "text" },
            { id: "c2", label: "B", type: "number" },
            { id: "c3", label: "SKU", type: "text" },
          ],
          rows: [
            { id: "r1", cells: ["Design", { formula: "=1/0", error: "#DIV/0!" }, "A-1"] },
            { id: "r2", cells: ["Platform", { formula: "=B1*2", error: "#DIV/0!" }, "A-2"] },
          ],
        },
      ],
    });
    expect(warningsFor([sheet])).toEqual([
      {
        kind: "sheet-formula-errors",
        blockId: "budget",
        sheet: "Plan",
        count: 2,
        cells: [
          { cell: "B1", error: "#DIV/0!" },
          { cell: "B2", error: "#DIV/0!" },
        ],
      },
      { kind: "sheet-column-without-header", blockId: "budget", sheet: "Plan", column: "B" },
    ]);
  });
});

describe("deck checks", () => {
  const sentence = (count: number) =>
    Array.from({ length: count }, (_, at) => `word${String(at)}`).join(" ");
  const slides = block({
    blockId: "slides",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "design",
    title: "Slides",
    size: "slide",
    frames: [
      {
        frameId: "title",
        title: "Title",
        html: '<section class="oct-slide oct-slide--title"><h1>Q4</h1></section>',
      },
      {
        frameId: "dense",
        title: "Dense",
        html: `<section class="oct-slide"><p>${sentence(70)}</p></section>`,
      },
      { frameId: "a", title: "A", html: '<section class="oct-slide"><h2>A</h2></section>' },
      { frameId: "b", title: "B", html: '<section class="oct-slide"><h2>B</h2></section>' },
    ],
  });
  const why = block({
    blockId: "why",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "rich-text",
    text: sentence(50),
  });
  const system = block({
    blockId: "system",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "diagram",
    nodes: Array.from({ length: 13 }, (_, at) => ({
      nodeId: `n${String(at)}`,
      label: `Node ${String(at)}`,
    })),
    edges: [{ edgeId: "e", source: "n0", target: "n1" }],
  });
  const deck = block({
    blockId: "review",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "deck",
    title: "Review",
    slides: [
      { slideId: "s1", blockId: "slides", frameId: "title" },
      { slideId: "s2", blockId: "slides", frameId: "dense" },
      { slideId: "s3", blockId: "why", title: "Why now", takeaway: sentence(12) },
      { slideId: "s4", blockId: "system", title: "Everything" },
      { slideId: "s5", blockId: "slides", frameId: "a" },
      { slideId: "s6", blockId: "slides", frameId: "b" },
    ],
  });

  it("names a slide past the word budget and a diagram too dense for a slide", () => {
    const warnings = warningsFor([slides, why, system, deck]).filter((warning) =>
      warning.kind.startsWith("deck-"),
    );
    expect(warnings).toEqual([
      { kind: "deck-slide-wordy", blockId: "review", slideId: "s2", words: 70, budget: 60 },
      { kind: "deck-slide-wordy", blockId: "review", slideId: "s3", words: 64, budget: 60 },
      { kind: "deck-diagram-dense", blockId: "review", slideId: "s4", nodes: 13, crossings: 0 },
    ]);
  });

  it("names small text, text in the margins or over a picture, and a header that moves", () => {
    const footer = { text: "Octant #", x: 96, y: 974, width: 1728, height: 34 };
    const warnings = canvasPreviewDesignWarnings(
      [
        {
          blockId: "slides",
          measured: true,
          scriptErrors: [],
          overflow: [],
          contrast: [],
          slides: [
            // An opening slide sets its own frame.
            { frameId: "title", opening: true },
            {
              frameId: "dense",
              opening: false,
              small: { text: "Source", fontPx: 18, minimumPx: 32 },
              outside: "Edge",
              unscrimmed: "Over the photo",
              footer,
            },
            { frameId: "a", opening: false, footer },
            { frameId: "b", opening: false, footer: { ...footer, y: 940 } },
          ],
        },
      ],
      [slides, why, system, deck],
    );
    expect(warnings).toEqual([
      {
        kind: "slide-text-small",
        blockId: "slides",
        frameId: "dense",
        text: "Source",
        fontPx: 18,
        minimumPx: 32,
      },
      { kind: "slide-text-outside-margins", blockId: "slides", frameId: "dense", text: "Edge" },
      {
        kind: "slide-text-over-picture",
        blockId: "slides",
        frameId: "dense",
        text: "Over the photo",
      },
      { kind: "deck-frame-inconsistent", blockId: "review", part: "footer", slideIds: ["s6"] },
    ]);
  });
});

describe("diagram checks", () => {
  const diagram = (
    blockId: string,
    count: number,
    edges: ReadonlyArray<readonly [string, string]>,
  ) =>
    block({
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "diagram",
      nodes: Array.from({ length: count }, (_, at) => ({
        nodeId: `n${String(at)}`,
        label: `Node ${String(at)}`,
      })),
      edges: edges.map(([source, target]) => ({ edgeId: `${source}-${target}`, source, target })),
    });

  it("names a diagram with more nodes than its drawn size keeps readable, and leaves a small one alone", () => {
    const warnings = warningsFor([
      diagram("everything", 31, [["n0", "n1"]]),
      diagram("pipeline", 4, [
        ["n0", "n1"],
        ["n1", "n2"],
        ["n2", "n3"],
      ]),
    ]).filter((warning) => warning.kind === "diagram-dense");
    expect(warnings).toEqual([
      { kind: "diagram-dense", blockId: "everything", nodes: 31, crossings: 0 },
    ]);
  });
});
