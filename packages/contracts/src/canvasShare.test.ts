import { isCanvasShareSafeText } from "./canvasShare";
import type { SchemaAST } from "effect";
import { describe, expect, it } from "vitest";
import { CanvasBlock } from "./canvas";
import {
  CANVAS_SHARE_DESIGN_FIELDS_SCHEMA_VERSION,
  CANVAS_SHARE_FLOW_SCHEMA_VERSION,
  CANVAS_SHARE_FRAMES_SCHEMA_VERSION,
  CANVAS_SHARE_FINISHED_DOCUMENT_SCHEMA_VERSION,
  CANVAS_SHARE_LOOKS_SCHEMA_VERSION,
  CANVAS_SHARE_DECK_KIT_SCHEMA_VERSION,
  CANVAS_SHARE_DECK_BUILDS_SCHEMA_VERSION,
  CANVAS_SHARE_RUNNING_SLIDES_SCHEMA_VERSION,
  CANVAS_SHARE_REVEAL_KIT_SCHEMA_VERSION,
  CANVAS_SHARE_JSX_SCRIPT_SCHEMA_VERSION,
  CANVAS_SHARE_RUNNING_KIT_SCHEMA_VERSION,
  CANVAS_SHARE_MAP_SCHEMA_VERSION,
  CANVAS_SHARE_REACT_PROTOTYPES_SCHEMA_VERSION,
  CANVAS_SHARE_WHITEBOARD_SCHEMA_VERSION,
  CANVAS_SHARE_DESIGN_DATA_SCHEMA_VERSION,
  CANVAS_SHARE_CHANGE_CHARTS_SCHEMA_VERSION,
  CANVAS_SHARE_CHART_STORY_SCHEMA_VERSION,
  CANVAS_SHARE_SHEET_SUMMARIES_SCHEMA_VERSION,
  CANVAS_SHARE_WHITEBOARD_IMAGES_SCHEMA_VERSION,
  CANVAS_SHARE_SHEET_CELL_FORMATS_SCHEMA_VERSION,
  CANVAS_SHARE_DASHBOARD_FILTERS_SCHEMA_VERSION,
  CANVAS_SHARE_SHEET_ROWS_SCHEMA_VERSION,
  CANVAS_SHARE_SCHEMA_VERSION,
  CanvasStaticExportBlock,
  decodeCanvasStaticExportDocument,
  decodeCanvasStaticExportReceipt,
  decodeCanvasStaticExportRequest,
} from "./canvasShare";

/**
 * Every field path each block kind admits, such as `columns[].display` for a
 * table, read from the schema itself so a kind or field added to one union
 * and not the other shows up without anyone listing it.
 */
function fieldPathsByKind(union: SchemaAST.AST): ReadonlyMap<string, ReadonlySet<string>> {
  const byKind = new Map<string, Set<string>>();
  const members = union._tag === "Union" ? union.types : [union];
  for (const member of members) {
    const kind = blockKind(member);
    const paths = byKind.get(kind) ?? new Set<string>();
    collectFieldPaths(member, "", paths);
    byKind.set(kind, paths);
  }
  return byKind;
}

function blockKind(ast: SchemaAST.AST): string {
  if (ast._tag !== "Objects") throw new Error(`A block schema is a struct, not ${ast._tag}.`);
  const kind = ast.propertySignatures.find((signature) => signature.name === "kind");
  if (kind === undefined || kind.type._tag !== "Literal") {
    throw new Error("A block schema names its kind as a literal.");
  }
  return String(kind.type.literal);
}

function collectFieldPaths(ast: SchemaAST.AST, prefix: string, paths: Set<string>): void {
  switch (ast._tag) {
    case "Union":
      for (const member of ast.types) collectFieldPaths(member, prefix, paths);
      return;
    case "Arrays":
      for (const element of [...ast.elements, ...ast.rest]) {
        collectFieldPaths(element, `${prefix}[]`, paths);
      }
      return;
    case "Objects":
      for (const signature of ast.propertySignatures) {
        const path = prefix === "" ? String(signature.name) : `${prefix}.${String(signature.name)}`;
        paths.add(path);
        collectFieldPaths(signature.type, path, paths);
      }
      for (const index of ast.indexSignatures) collectFieldPaths(index.type, `${prefix}{}`, paths);
      return;
    default:
      return;
  }
}

const ids = {
  exportId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  canvas: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  project: "33333333-3333-4333-8333-333333333333",
  thread: "44444444-4444-4444-8444-444444444444",
  actor: "66666666-6666-4666-8666-666666666666",
  source: "77777777-7777-4777-8777-777777777777",
} as const;

const request = {
  schemaVersion: 1,
  kind: "canvas-static-export",
  exportId: ids.exportId,
  canvasId: ids.canvas,
  versionId: ids.version,
  expectedSequence: 1,
  hostId: "local",
  projectId: ids.project,
  channel: "static-export",
  consent: {
    acknowledgedOfflineSnapshot: true,
    acknowledgedNoCredentials: true,
    acknowledgedAt: "2026-08-04T12:00:00.000Z",
    acknowledgedBy: { kind: "local-user", actorId: ids.actor },
  },
  note: "Offline board pack for review",
} as const;

const document = {
  schemaVersion: 1,
  kind: "canvas-static-export-document",
  exportId: ids.exportId,
  canvasId: ids.canvas,
  versionId: ids.version,
  sequence: 1,
  exportedAt: "2026-08-04T12:00:01.000Z",
  title: "Weekly plan",
  channel: "static-export",
  sharingEnabled: true,
  provenance: {
    hostId: "local",
    projectId: ids.project,
    mode: "chat",
    threadId: ids.thread,
    createdAt: "2026-08-04T11:00:00.000Z",
    providerLabel: "provider",
    modelLabel: "model",
    actorKind: "local-user",
  },
  sourceManifest: [
    {
      sourceId: ids.source,
      kind: "artifact",
      displayName: "Artifact",
      opaqueRef: "artifact:one",
    },
  ],
  blocks: [
    {
      blockId: "heading-1",
      schemaVersion: 1,
      kind: "heading",
      level: 1,
      text: "Weekly plan",
    },
  ],
  threatModelId: "canvas-share-static-export-v1",
} as const;

describe("Canvas share contracts", () => {
  it("round-trips an explicit-consent static export request", () => {
    expect(decodeCanvasStaticExportRequest(request)).toEqual(request);
  });

  it("rejects missing consent acknowledgements", () => {
    expect(() =>
      decodeCanvasStaticExportRequest({
        ...request,
        consent: {
          ...request.consent,
          acknowledgedOfflineSnapshot: false,
        },
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportRequest({
        ...request,
        consent: {
          acknowledgedOfflineSnapshot: true,
          acknowledgedAt: request.consent.acknowledgedAt,
          acknowledgedBy: request.consent.acknowledgedBy,
        },
      }),
    ).toThrow();
  });

  it("rejects system actors as consent principals", () => {
    expect(() =>
      decodeCanvasStaticExportRequest({
        ...request,
        consent: {
          ...request.consent,
          acknowledgedBy: { kind: "system", actorId: ids.actor },
        },
      }),
    ).toThrow();
  });

  it("rejects export documents with unknown or source-bound block payloads", () => {
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        blocks: [
          {
            blockId: "mystery-1",
            schemaVersion: 1,
            kind: "executable-plugin",
            payload: { token: "sk-1234567890abcdef" },
          },
        ],
      }),
    ).toThrow();

    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        blocks: [
          {
            blockId: "source-1",
            schemaVersion: 1,
            kind: "source-reference",
            label: "Artifact",
            sourceId: ids.source,
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects non-static channels and public-link shapes", () => {
    expect(() =>
      decodeCanvasStaticExportRequest({
        ...request,
        channel: "authenticated-snapshot",
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportRequest({
        ...request,
        publicUrl: "https://example.com/share",
      }),
    ).toThrow();
  });

  it("round-trips a sanitized static export document and receipt", () => {
    expect(decodeCanvasStaticExportDocument(document)).toEqual(document);
    const receipt = {
      schemaVersion: 1,
      kind: "canvas-static-export-receipt",
      exportId: ids.exportId,
      canvasId: ids.canvas,
      versionId: ids.version,
      sequence: 1,
      exportedAt: document.exportedAt,
      channel: "static-export",
      document,
      consent: request.consent,
      note: "Offline board pack for review",
    } as const;
    expect(decodeCanvasStaticExportReceipt(receipt)).toEqual(receipt);
  });

  it("round-trips sequence, state, and mockup blocks in a static export document", () => {
    const blocks = [
      {
        blockId: "login",
        schemaVersion: 1,
        kind: "sequence",
        participants: [
          { participantId: "person", label: "Person" },
          { participantId: "auth", label: "Auth" },
        ],
        messages: [{ messageId: "submit", from: "person", to: "auth", label: "Submit" }],
      },
      {
        blockId: "order",
        schemaVersion: 1,
        kind: "state",
        states: [
          { stateId: "start", label: "Start", role: "initial" },
          { stateId: "placed", label: "Placed" },
        ],
        transitions: [{ transitionId: "place", source: "start", target: "placed", label: "place" }],
      },
      {
        blockId: "settings",
        schemaVersion: 1,
        kind: "mockup",
        device: "phone",
        title: "Settings",
        nodes: [
          { nodeId: "window", component: "window", label: "Settings" },
          { nodeId: "wifi", component: "toggle", label: "Wi-Fi", parentId: "window", on: true },
        ],
      },
    ];
    const exported = { ...document, schemaVersion: 2, blocks };
    expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
    // A v1 share document carrying a mockup is a rolled-back runtime's failure
    // mode: the decode refuses it instead of dropping the block.
    expect(() => decodeCanvasStaticExportDocument({ ...document, blocks })).toThrow();
  });

  it("round-trips a catalog mockup only under the share version that declared it", () => {
    const mockup = {
      blockId: "settings",
      schemaVersion: 12,
      kind: "mockup",
      device: "dock-panel",
      fidelity: "styled",
      title: "Settings",
      variants: [
        { variantId: "a", label: "A" },
        { variantId: "b", label: "B" },
      ],
      nodes: [
        { nodeId: "a-root", component: "stack", label: "Option A", variantId: "a" },
        { nodeId: "save", component: "button", label: "Save", tone: "accent", parentId: "a-root" },
        { nodeId: "b-root", component: "stack", label: "Option B", variantId: "b" },
        {
          nodeId: "people",
          component: "table",
          label: "People",
          columns: ["Name"],
          rows: [["Ada"]],
          parentId: "b-root",
        },
      ],
      annotations: [{ nodeId: "save", note: "Saves every section at once." }],
    };
    const exported = { ...document, schemaVersion: 6, blocks: [mockup] };
    expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 5, blocks: [mockup] }),
    ).toThrow();
  });

  it("round-trips funnel, radar, and sankey charts only under the share version that declared them", () => {
    const blocks = [
      {
        blockId: "funnel",
        schemaVersion: 14,
        kind: "chart",
        chartType: "funnel",
        series: [
          {
            seriesId: "visitors",
            label: "Visitors",
            points: [
              { x: "Visited", y: 100 },
              { x: "Paid", y: 10 },
            ],
          },
        ],
      },
      {
        blockId: "radar",
        schemaVersion: 14,
        kind: "chart",
        chartType: "radar",
        series: [
          {
            seriesId: "api",
            label: "API",
            points: [
              { x: "Speed", y: 4 },
              { x: "Cost", y: 2 },
              { x: "Uptime", y: 5 },
            ],
          },
        ],
      },
      {
        blockId: "sankey",
        schemaVersion: 14,
        kind: "chart",
        chartType: "sankey",
        series: [],
        links: [{ source: "Search", target: "Signup", value: 12 }],
      },
    ];
    for (const block of blocks) {
      const exported = { ...document, schemaVersion: 7, blocks: [block] };
      expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
      expect(() =>
        decodeCanvasStaticExportDocument({
          ...document,
          schemaVersion: 6,
          blocks: [{ ...block, schemaVersion: 12 }],
        }),
      ).toThrow();
    }
  });

  it("round-trips a dashboard and the blocks it places only under the share version that declared it", () => {
    const blocks = [
      {
        blockId: "board",
        schemaVersion: 15,
        kind: "dashboard",
        title: "Service health",
        columns: 3,
        cells: [{ blockId: "api" }, { blockId: "latency", span: 2 }],
      },
      {
        blockId: "api",
        schemaVersion: 15,
        kind: "status",
        label: "API",
        value: "Healthy",
        tone: "success",
      },
      {
        blockId: "latency",
        schemaVersion: 15,
        kind: "metric",
        label: "p95 latency",
        value: 212,
      },
    ];
    const exported = { ...document, schemaVersion: 8, blocks };
    expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 7, blocks }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 8,
        blocks: [{ ...blocks[0], title: "token sk-live-0123456789abcdef0123456789" }],
      }),
    ).toThrow();
  });

  it("round-trips entity-relationship, swimlane, and mind map blocks in a static export document", () => {
    const blocks = [
      {
        blockId: "order-schema",
        schemaVersion: 8,
        kind: "er",
        entities: [
          {
            entityId: "person",
            label: "Person",
            attributes: [{ attributeId: "person-id", name: "id", type: "uuid", key: true }],
          },
          {
            entityId: "order",
            label: "Order",
            attributes: [{ attributeId: "order-id", name: "id", type: "uuid", key: true }],
          },
        ],
        relationships: [
          {
            relationshipId: "person-places-order",
            source: "person",
            target: "order",
            sourceCardinality: "one",
            targetCardinality: "many",
            label: "places",
          },
        ],
      },
      {
        blockId: "support-flow",
        schemaVersion: 8,
        kind: "swimlane",
        lanes: [
          { laneId: "customer", label: "Customer", kind: "actor" },
          { laneId: "support", label: "Support", kind: "team" },
        ],
        steps: [
          { stepId: "report", laneId: "customer", label: "Report" },
          { stepId: "triage", laneId: "support", label: "Is it a defect?", decision: true },
        ],
        connections: [{ connectionId: "report-triage", source: "report", target: "triage" }],
      },
      {
        blockId: "release-mindmap",
        schemaVersion: 8,
        kind: "mindmap",
        nodes: [
          { nodeId: "release", label: "Release" },
          { nodeId: "tests", label: "Tests", parentId: "release", note: "green on head" },
        ],
      },
    ];
    const exported = { ...document, blocks };
    expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
  });

  it("round-trips pie, donut, stacked-bar, grouped-bar, and bar-line charts in a static export document", () => {
    const quarters = (id: string, values: ReadonlyArray<number>, mark?: "bar" | "line") => ({
      seriesId: id,
      label: id,
      points: [
        { x: "Q1", y: values[0] ?? 0 },
        { x: "Q2", y: values[1] ?? 0 },
        { x: "Q3", y: values[2] ?? 0 },
      ],
      ...(mark === undefined ? {} : { mark }),
    });
    const charts = [
      {
        blockId: "pie-1",
        schemaVersion: 1,
        kind: "chart",
        chartType: "pie",
        series: [
          {
            seriesId: "share",
            label: "Share",
            points: [
              { x: "Product", y: 42 },
              { x: "Services", y: 28 },
            ],
          },
        ],
      },
      {
        blockId: "donut-1",
        schemaVersion: 1,
        kind: "chart",
        chartType: "donut",
        series: [
          {
            seriesId: "cost",
            label: "Cost",
            points: [
              { x: "Compute", y: 12 },
              { x: "Storage", y: 4 },
            ],
          },
        ],
      },
      {
        blockId: "stacked-1",
        schemaVersion: 1,
        kind: "chart",
        chartType: "stacked-bar",
        series: [quarters("product", [10, 14, 12]), quarters("services", [6, 8, 9])],
      },
      {
        blockId: "grouped-1",
        schemaVersion: 1,
        kind: "chart",
        chartType: "grouped-bar",
        series: [quarters("product", [10, 14, 12]), quarters("services", [6, 8, 9])],
      },
      {
        blockId: "combo-1",
        schemaVersion: 1,
        kind: "chart",
        chartType: "bar-line",
        series: [
          quarters("revenue", [40, 52, 48], "bar"),
          quarters("margin", [12, 15, 11], "line"),
        ],
      },
    ] as const;
    for (const block of charts) {
      const exported = { ...document, blocks: [block] };
      expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
    }
  });

  it("shares a metric with its number format, sparkline, direction, and caption", () => {
    const exported = {
      ...document,
      blocks: [
        {
          blockId: "metric-trend",
          schemaVersion: 1,
          kind: "metric",
          label: "Lines of code",
          value: 1_360_000,
          format: "compact",
          delta: 12_400,
          goodDirection: "up",
          sparkline: [1.2, 1.24, 1.27, 1.3],
          caption: "since last release",
        },
      ],
    };
    expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
  });

  it("shares a comparison matrix with its weights, readings, notes, and recommendation from share version 4", () => {
    const matrix = {
      blockId: "state-store",
      schemaVersion: 10,
      kind: "comparison-matrix",
      options: [
        { optionId: "sqlite", label: "SQLite", detail: "One file per host" },
        { optionId: "postgres", label: "Postgres" },
      ],
      criteria: [
        { criterionId: "ops", label: "Operational cost", weight: 2, prefer: "lower" },
        { criterionId: "offline", label: "Works offline" },
        { criterionId: "licence", label: "Licence" },
      ],
      cells: [
        { criterionId: "ops", optionId: "sqlite", score: 1, note: "No server to run" },
        { criterionId: "offline", optionId: "postgres", glyph: "partial" },
        { criterionId: "licence", optionId: "sqlite", text: "Public domain" },
      ],
      scoreRange: { min: 1, max: 5 },
      recommendedOptionId: "sqlite",
      recommendation: "No server to run.",
    };
    const exported = { ...document, schemaVersion: 4, blocks: [matrix] };
    expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 3, blocks: [matrix] }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 4,
        blocks: [{ ...matrix, recommendation: "token sk-proj-abcdefghijklmnopqrstu" }],
      }),
    ).toThrow();
  });

  it("shares a display formula and a paragraph with inline formulas from share version 5", () => {
    const blocks = [
      {
        blockId: "bayes",
        schemaVersion: 11,
        kind: "math",
        layout: "display",
        source: "P(A \\mid B) = \\frac{P(B \\mid A)\\,P(A)}{P(B)}",
        caption: "Bayes' theorem",
      },
      {
        blockId: "area",
        schemaVersion: 11,
        kind: "math",
        layout: "inline",
        runs: [{ text: "A circle covers " }, { math: "\\pi r^2" }, { text: "." }],
      },
    ];
    const exported = { ...document, schemaVersion: 5, blocks };
    expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 4, blocks }),
    ).toThrow();
    // The secret filter reads formula sources and prose like any other export text.
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 5,
        blocks: [{ ...blocks[0], source: "\\text{sk-proj-abcdefghijklmnopqrstu}" }],
      }),
    ).toThrow();
  });

  it("shares treemaps, heatmaps, bar lists, number formats, table displays, and a dragged board from share version 3", () => {
    const blocks = [
      {
        blockId: "repository-map",
        schemaVersion: 5,
        kind: "treemap",
        measures: [{ measureId: "loc", label: "Lines of code", format: "compact" }],
        sizeBy: "loc",
        colorBy: "loc",
        colorScale: "sequential",
        startNodeId: "octant",
        nodes: [
          { nodeId: "octant", label: "octant" },
          { nodeId: "contracts", label: "contracts", parentId: "octant", values: { loc: 38_400 } },
        ],
      },
      {
        blockId: "commits-by-hour",
        schemaVersion: 6,
        kind: "heatmap",
        layout: "matrix",
        valueLabel: "Commits",
        format: "number",
        scale: "sequential",
        rows: [{ rowId: "mon", label: "Mon" }],
        columns: [{ columnId: "h09", label: "09" }],
        cells: [{ rowId: "mon", columnId: "h09", value: 3, note: "After the review" }],
      },
      {
        blockId: "test-failures",
        schemaVersion: 6,
        kind: "heatmap",
        layout: "calendar",
        scale: "diverging",
        days: [{ date: "2026-10-01", value: 2, note: "Flaky on CI" }],
      },
      {
        blockId: "hottest-files",
        schemaVersion: 7,
        kind: "bar-list",
        valueLabel: "Edits",
        secondaryLabel: "Lines",
        format: "number",
        secondaryFormat: "compact",
        scale: "sequential",
        rows: [{ label: "packages/contracts/src/canvas.ts", value: 19, secondaryValue: 1_290 }],
      },
      {
        blockId: "revenue",
        schemaVersion: 1,
        kind: "chart",
        chartType: "line",
        format: "compact",
        series: [{ seriesId: "revenue", label: "Revenue", points: [{ x: "Q1", y: 1_200_000 }] }],
      },
      {
        blockId: "coverage",
        schemaVersion: 1,
        kind: "table",
        columns: [
          { id: "file", label: "File", type: "text" },
          { id: "covered", label: "Covered", type: "number", format: "percent", display: "bar" },
          { id: "state", label: "State", type: "status", display: "status" },
        ],
        rows: [["canvas.ts", 0.82, "ok"]],
      },
      {
        blockId: "board",
        schemaVersion: 2,
        kind: "diagram",
        layout: "manual",
        nodes: [
          { nodeId: "web", label: "Web", x: 40, y: 40, positioned: true },
          { nodeId: "db", label: "Database" },
        ],
        edges: [{ edgeId: "web-db", source: "web", target: "db" }],
      },
    ];
    const exported = { ...document, schemaVersion: 3, blocks };
    expect(decodeCanvasStaticExportDocument(exported)).toEqual(exported);
    // A version 2 share is what a runtime without these wrote, so one that
    // carries any of them is refused rather than drawn without its readings.
    for (const block of blocks) {
      expect(() =>
        decodeCanvasStaticExportDocument({ ...document, schemaVersion: 2, blocks: [block] }),
      ).toThrow();
    }
  });

  it("carries every Canvas block kind and field except the ones a share refuses or drops", () => {
    const live = fieldPathsByKind(CanvasBlock.ast);
    const shared = fieldPathsByKind(CanvasStaticExportBlock.ast);
    // An action names a command only this host runs, so a share refuses it. A
    // source id resolves only against the host that wrote it, so a share
    // drops every one, and a design's declared images with them: an asset
    // names a Project file or an image job. A table row's id is what a comment
    // anchors to and a share carries no comments, so a keyed row leaves as its
    // cells. A chart's title, subtitle, and point callouts arrived after
    // share version 11 and the share service refuses a format it does not
    // know, so a shared chart leaves as its readings.
    const refusedKinds = new Set(["action"]);
    const flattened = new Set([
      "deck.slides[].notes",
      // A share moves between slides by its links, without motion.
      "deck.transition",
      // The moment a poster shows is of video bytes that never leave.
      "video.posterAt",
      "table.rows[].id",
      "table.rows[].cells",
      "chart.title",
      "chart.subtitle",
      "chart.series[].points[].note",
      "chart.series[].points[].emphasis",
    ]);
    const dropped = (kind: string, path: string) =>
      /(?:^|\.)sourceIds?$/.test(path) ||
      flattened.has(`${kind}.${path}`) ||
      (kind === "design" && /^(?:assets|fonts)(?:$|\[|\.)/.test(path)) ||
      // A design's frames hold its instances as drawn, so a share leaves
      // without the components they were drawn from.
      (kind === "design" && /^components(?:$|\[|\.)/.test(path)) ||
      // A design's motion is the length a recording takes, and a reader of a
      // share records nothing.
      (kind === "design" && /^motion(?:$|\.)/.test(path)) ||
      // A generated image or video, a kept copy, and a Browser capture
      // resolve only under this host's authority; the picture leaves as one
      // of the share's images, and a title and badge fold into the caption.
      (kind === "image" &&
        /^(?:generatedImageId|keptImage|browserCaptureId|title|badge)(?:$|\.)/.test(path)) ||
      // A chart's orientation, scale, unit, reference lines, and value labels,
      // and a metric's target, arrived after the share service last changed,
      // so a shared chart or metric leaves as its readings.
      (kind === "chart" &&
        /^(?:orientation|scale|unit|referenceLines|valueLabels)(?:$|\[|\.)/.test(path)) ||
      (kind === "metric" && path === "target") ||
      (kind === "video" && path === "generatedVideoJobId") ||
      // A figure's caption leaves resolved, with its number, in the share's
      // document setup, so a shared block carries none of its own.
      /^figure(?:$|\.)/.test(path) ||
      // An option that stands for a look or a template names a Canvas of
      // this host, so a shared choice leaves without that link.
      (kind === "choice" && /^candidates(?:$|\[|\.)/.test(path)) ||
      // A chart, metric, or table drawn from a sheet leaves as what it read
      // from the sheet; a snapshot carries a metric's or table's rows apart.
      ((kind === "chart" || kind === "metric" || kind === "table") &&
        /^sourceSheet(?:$|\[|\.)/.test(path)) ||
      // A sheet's validation rules, banding, and data bars are the grid's
      // tools and stay on the host; its totals leave as a last row of values.
      (kind === "spreadsheet" &&
        /^sheets\[\]\.(?:banded|dataBars|columns\[\]\.(?:validation|total))(?:$|\[|\.)/.test(
          path,
        )) ||
      // A sheet's names are how its formulas read, so they stay on the host;
      // a summary leaves as the table the host computed, not how it groups.
      (kind === "spreadsheet" &&
        /^(?:names|sheets\[\]\.summaries\[\]\.(?:groupBy|values))(?:$|\[|\.)/.test(path)) ||
      // A dashboard's filters leave as the host worked them out, not as the
      // sheet's columns they name; small multiples are drawn on the host, and
      // a share draws a chart's series together.
      (kind === "dashboard" && path === "filters") ||
      (kind === "chart" && path === "smallMultiples") ||
      // Interactive flow state-machine metadata degrades to static links in
      // shares, and a transition's motion stays behind as a deck's does.
      (kind === "flow" &&
        /^(?:scenarios|screens\[\]\.presentation|edges\[\]\.(?:action|validateScreen|asyncOutcome|transition))(?:$|\[|\.)/.test(
          path,
        ));
    const missing: string[] = [];
    for (const [kind, paths] of live) {
      const sharedPaths = shared.get(kind);
      if (refusedKinds.has(kind)) {
        expect(sharedPaths).toBeUndefined();
        continue;
      }
      if (sharedPaths === undefined) {
        missing.push(kind);
        continue;
      }
      for (const path of paths) {
        if (!dropped(kind, path) && !sharedPaths.has(path)) missing.push(`${kind}.${path}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("carries a running design's brand and kit libraries from share version 24", () => {
    const prototype = {
      blockId: "scene",
      schemaVersion: 18,
      kind: "design",
      title: "Scene",
      size: "desktop",
      runsScript: true,
      theme: "brand",
      brand: { "color-primary": "#1a73e8" },
      libraries: ["three", "anime"],
      frames: [{ frameId: "start", title: "Start", html: "<canvas></canvas>" }],
    };
    expect(CANVAS_SHARE_RUNNING_KIT_SCHEMA_VERSION).toBe(24);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_RUNNING_KIT_SCHEMA_VERSION,
      blocks: [prototype],
    });
    expect(shared.blocks).toEqual([prototype]);
    const { libraries: _libraries, ...branded } = prototype;
    const { theme: _theme, brand: _brand, ...kitted } = prototype;
    for (const block of [branded, kitted]) {
      expect(() =>
        decodeCanvasStaticExportDocument({ ...document, schemaVersion: 23, blocks: [block] }),
      ).toThrow("Running brands and kit libraries require artifact share version 24.");
    }
    // A static design's brand keeps its earlier floor.
    const { runsScript: _runsScript, ...still } = branded;
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 23, blocks: [still] }),
    ).not.toThrow();
  });

  it("carries a whiteboard from share version 27", () => {
    const board = {
      blockId: "retro",
      schemaVersion: 45,
      kind: "whiteboard",
      items: [
        { itemId: "kept", type: "note", text: "Pairing on reviews", x: 40, y: 80 },
        { itemId: "goal", type: "shape", shape: "ellipse", x: 300, y: 80, width: 120, height: 80 },
      ],
      connectors: [{ connectorId: "next", from: "kept", to: "goal" }],
      sections: [{ sectionId: "kept", label: "Went well", x: 0, y: 40, width: 260, height: 200 }],
    };
    expect(CANVAS_SHARE_WHITEBOARD_SCHEMA_VERSION).toBe(27);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_WHITEBOARD_SCHEMA_VERSION,
      blocks: [board],
    });
    expect(shared.blocks).toEqual([board]);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 26, blocks: [board] }),
    ).toThrow("Whiteboard blocks require artifact share version 27.");
  });

  it("carries the tables and sheets a running design reads from share version 28", () => {
    const sales = {
      blockId: "sales",
      schemaVersion: 47,
      kind: "table",
      columns: [{ id: "month", label: "Month", type: "text" }],
      rows: [["May"]],
    };
    const calculator = {
      blockId: "calculator",
      schemaVersion: 47,
      kind: "design",
      title: "Calculator",
      size: "phone",
      runsScript: true,
      data: [{ name: "sales", blockId: "sales" }],
      frames: [{ frameId: "start", title: "Start", html: "<output></output>" }],
    };
    expect(CANVAS_SHARE_DESIGN_DATA_SCHEMA_VERSION).toBe(28);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_DESIGN_DATA_SCHEMA_VERSION,
      blocks: [sales, calculator],
    });
    expect(shared.blocks).toEqual([sales, calculator]);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 27,
        blocks: [sales, calculator],
      }),
    ).toThrow(
      "A design that reads the artifact's tables and sheets requires artifact share version 28.",
    );
  });

  it("carries a waterfall's totals and a bullet's targets and bands from share version 29", () => {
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
            { x: "Closing", y: 140, total: true },
          ],
        },
      ],
    };
    const bullet = {
      blockId: "targets",
      schemaVersion: 48,
      kind: "chart",
      chartType: "bullet",
      series: [
        {
          seriesId: "sales",
          label: "Sales",
          points: [{ x: "North", y: 84, target: 90, bands: [60, 80, 100] }],
        },
      ],
    };
    const slope = {
      blockId: "shift",
      schemaVersion: 48,
      kind: "chart",
      chartType: "slope",
      series: [
        {
          seriesId: "team",
          label: "Team",
          points: [
            { x: "Spring", y: 7.2 },
            { x: "Autumn", y: 8.1 },
          ],
        },
      ],
    };
    expect(CANVAS_SHARE_CHANGE_CHARTS_SCHEMA_VERSION).toBe(29);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_CHANGE_CHARTS_SCHEMA_VERSION,
      blocks: [waterfall, bullet, slope],
    });
    expect(shared.blocks).toEqual([waterfall, bullet, slope]);
    for (const block of [waterfall, bullet, slope]) {
      expect(() =>
        decodeCanvasStaticExportDocument({ ...document, schemaVersion: 28, blocks: [block] }),
      ).toThrow("Waterfall, bullet, and slope charts require artifact share version 29.");
    }
  });

  it("carries a chart's data story from share version 30 and holds it to the chart", () => {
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
            { x: "Q3", y: 760 },
          ],
        },
      ],
      story: [
        { stepId: "start", label: "Start", text: "Where the year began." },
        {
          stepId: "turn",
          label: "Turn",
          text: "Where it turned.",
          range: { from: "Q2", to: "Q3" },
          note: { seriesId: "team", x: "Q3", text: "Launch" },
        },
      ],
    };
    expect(CANVAS_SHARE_CHART_STORY_SCHEMA_VERSION).toBe(30);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_CHART_STORY_SCHEMA_VERSION,
      blocks: [story],
    });
    expect(shared.blocks).toEqual([story]);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 29, blocks: [story] }),
    ).toThrow("A chart's data story requires artifact share version 30.");
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_CHART_STORY_SCHEMA_VERSION,
        blocks: [
          {
            ...story,
            story: [story.story[0], { ...story.story[1], highlight: ["pro"] }],
          },
        ],
      }),
    ).toThrow();
  });

  it("carries a sheet's summaries as computed tables from share version 31", () => {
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
          rows: [
            { id: "r1", cells: ["North", 120] },
            { id: "r2", cells: ["South", 80] },
          ],
          summaries: [
            {
              summaryId: "by-team",
              title: "Cost by Team",
              columns: ["Team", "Total of Cost"],
              rows: [
                ["North", 120],
                ["South", 80],
              ],
              total: ["All rows", 200],
            },
          ],
        },
      ],
    };
    expect(CANVAS_SHARE_SHEET_SUMMARIES_SCHEMA_VERSION).toBe(31);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_SHEET_SUMMARIES_SCHEMA_VERSION,
      blocks: [book],
    });
    expect(shared.blocks).toEqual([book]);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 30, blocks: [book] }),
    ).toThrow("A sheet's summaries require artifact share version 31.");
    const [sheet] = book.sheets;
    const [summary] = sheet?.summaries ?? [];
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_SHEET_SUMMARIES_SCHEMA_VERSION,
        blocks: [
          {
            ...book,
            sheets: [{ ...sheet, summaries: [{ ...summary, total: ["All rows"] }] }],
          },
        ],
      }),
    ).toThrow("A shared summary's rows each hold one value a column.");
    // A block's names never leave: a share evaluates no formula.
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_SHEET_SUMMARIES_SCHEMA_VERSION,
        blocks: [{ ...book, names: [{ name: "Costs", sheetId: "seats", range: "B1:B2" }] }],
      }),
    ).toThrow();
  });

  it("carries a picture on a whiteboard from share version 32 as the image block it names", () => {
    const image = {
      imageRef: "image-1",
      mediaType: "image/png",
      byteLength: 8,
      sha256: "a".repeat(64),
      data: "iVBORw0KGgo=",
    };
    const sketch = {
      blockId: "sketch",
      schemaVersion: 51,
      kind: "image",
      alt: "A sketch of the new onboarding screen",
      imageRef: "image-1",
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
    expect(CANVAS_SHARE_WHITEBOARD_IMAGES_SCHEMA_VERSION).toBe(32);
    const shared = {
      ...document,
      schemaVersion: CANVAS_SHARE_WHITEBOARD_IMAGES_SCHEMA_VERSION,
      blocks: [sketch, board],
      images: [image],
    };
    expect(decodeCanvasStaticExportDocument(shared)).toEqual(shared);
    expect(() => decodeCanvasStaticExportDocument({ ...shared, schemaVersion: 31 })).toThrow(
      "A picture on a whiteboard requires artifact share version 32.",
    );
    // The board names the picture; its bytes leave only as the image block's.
    const [item] = board.items;
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...shared,
        blocks: [sketch, { ...board, items: [{ ...item, imageRef: "image-1" }] }],
      }),
    ).toThrow();
  });

  it("carries a slide that runs script, and its still, from share version 34", () => {
    const still = {
      imageRef: "image-1",
      mediaType: "image/png",
      byteLength: 8,
      sha256: "b".repeat(64),
      data: "iVBORw0KGgo=",
    };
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
        { slideId: "a", blockId: "orbit", frameId: "scene", still: "image-1" },
        { slideId: "b", blockId: "total" },
      ],
    };
    expect(CANVAS_SHARE_RUNNING_SLIDES_SCHEMA_VERSION).toBe(34);
    const shared = {
      ...document,
      schemaVersion: CANVAS_SHARE_RUNNING_SLIDES_SCHEMA_VERSION,
      blocks: [scene, total, deck],
      images: [still],
    };
    expect(decodeCanvasStaticExportDocument(shared)).toEqual(shared);
    expect(() => decodeCanvasStaticExportDocument({ ...shared, schemaVersion: 33 })).toThrow(
      "A slide that runs script, and its still, require artifact share version 34.",
    );
    // A slide that runs script needs the version even when the host drew no still.
    const undrawn = {
      ...deck,
      slides: [
        { slideId: "a", blockId: "orbit", frameId: "scene" },
        { slideId: "b", blockId: "total" },
      ],
    };
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 33,
        blocks: [scene, total, undrawn],
      }),
    ).toThrow("A slide that runs script, and its still, require artifact share version 34.");
    // A still is one of the share's images, so it names one the share carries.
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_RUNNING_SLIDES_SCHEMA_VERSION,
        blocks: [scene, total, deck],
      }),
    ).toThrow();
  });

  it("carries reveal.js from the kit from share version 35", () => {
    const slideshow = {
      blockId: "talk",
      schemaVersion: 53,
      kind: "design",
      title: "Talk",
      size: "slide",
      runsScript: true,
      libraries: ["reveal"],
      frames: [
        {
          frameId: "show",
          title: "Show",
          html: '<div class="reveal"><div class="slides"><section>One</section></div></div><script>Reveal.initialize();</script>',
        },
      ],
    };
    expect(CANVAS_SHARE_REVEAL_KIT_SCHEMA_VERSION).toBe(35);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_REVEAL_KIT_SCHEMA_VERSION,
      blocks: [slideshow],
    });
    expect(shared.blocks).toEqual([slideshow]);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 34,
        blocks: [{ ...slideshow, schemaVersion: 52 }],
      }),
    ).toThrow("reveal.js in the kit requires artifact share version 35.");
  });

  it("carries a running frame's JSX as plain script from share version 36, only beside the JSX", () => {
    const jsx = '<div id="root"></div><script type="text/jsx">render(<b>1</b>);</script>';
    const script = '<div id="root"></div><script>render(React.createElement("b"));</script>';
    const prototype = {
      blockId: "counter",
      schemaVersion: 53,
      kind: "design",
      title: "Counter",
      size: "phone",
      runsScript: true,
      libraries: ["react"],
      frames: [{ frameId: "start", title: "Start", html: jsx, runningHtml: script }],
    };
    expect(CANVAS_SHARE_JSX_SCRIPT_SCHEMA_VERSION).toBe(36);
    const at = (schemaVersion: number, block: Record<string, unknown>) =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion, blocks: [block] });
    expect(at(CANVAS_SHARE_JSX_SCRIPT_SCHEMA_VERSION, prototype).blocks).toEqual([prototype]);
    const requirement =
      "A running frame's JSX carried as plain script requires artifact share version 36";
    expect(() => at(35, prototype)).toThrow(requirement);
    // Never beside a frame with no JSX, nor holding JSX itself, nor where
    // nothing runs.
    const frame = prototype.frames[0];
    expect(() => at(36, { ...prototype, frames: [{ ...frame, html: "<p>Plain</p>" }] })).toThrow(
      requirement,
    );
    expect(() => at(36, { ...prototype, frames: [{ ...frame, runningHtml: jsx }] })).toThrow(
      requirement,
    );
    const { runsScript: _runs, libraries: _libraries, ...still } = prototype;
    expect(() => at(36, still)).toThrow(requirement);
  });

  it("carries a format on a range of cells from share version 37", () => {
    const book = {
      blockId: "costs",
      schemaVersion: 55,
      kind: "spreadsheet",
      title: "Costs",
      sheets: [
        {
          sheetId: "costs",
          name: "Costs",
          columns: [
            { id: "item", label: "Item", type: "text" },
            { id: "cost", label: "Cost", type: "number" },
          ],
          rows: [
            { id: "r1", cells: ["Sketches", 120] },
            { id: "r2", cells: ["Share", 0.25] },
          ],
          cellFormats: [
            { range: "B1", format: "currency", currencyCode: "NOK" },
            { range: "B2", format: "percent" },
          ],
        },
      ],
    };
    expect(CANVAS_SHARE_SHEET_CELL_FORMATS_SCHEMA_VERSION).toBe(37);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_SHEET_CELL_FORMATS_SCHEMA_VERSION,
      blocks: [book],
    });
    expect(shared.blocks).toEqual([book]);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 36, blocks: [book] }),
    ).toThrow("A format on a range of cells requires artifact share version 37.");
    const [sheet] = book.sheets;
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_SHEET_CELL_FORMATS_SCHEMA_VERSION,
        blocks: [
          { ...book, sheets: [{ ...sheet, cellFormats: [{ range: "B", format: "number" }] }] },
        ],
      }),
    ).toThrow("A cell format names cells of its own sheet, such as B2 or B2:D9.");
  });

  it("carries React from the kit from share version 26", () => {
    const prototype = {
      blockId: "counter",
      schemaVersion: 44,
      kind: "design",
      title: "Counter",
      size: "phone",
      runsScript: true,
      libraries: ["react"],
      frames: [
        {
          frameId: "start",
          title: "Start",
          html: '<div id="root"></div><script type="text/jsx">ReactDOM.createRoot(root).render(<b>1</b>);</script>',
        },
      ],
    };
    expect(CANVAS_SHARE_REACT_PROTOTYPES_SCHEMA_VERSION).toBe(26);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_REACT_PROTOTYPES_SCHEMA_VERSION,
      blocks: [prototype],
    });
    expect(shared.blocks).toEqual([prototype]);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 25, blocks: [prototype] }),
    ).toThrow("React in the kit requires artifact share version 26.");
    // The other kit libraries keep their earlier floor.
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 25,
        blocks: [
          {
            ...prototype,
            libraries: ["three"],
            frames: [{ ...prototype.frames[0], html: "<canvas></canvas>" }],
          },
        ],
      }),
    ).not.toThrow();
  });

  it("carries a design's frames from share version 10 and refuses them under an earlier one", () => {
    const design = {
      blockId: "spec",
      schemaVersion: 16,
      kind: "design",
      title: "Search ranking spec",
      size: "document",
      frames: [{ frameId: "spec", title: "Spec", html: "<article><h1>Ranking</h1></article>" }],
    };
    const prototype = {
      ...design,
      blockId: "cart",
      size: "phone",
      runsScript: true,
      frames: [{ frameId: "cart", title: "Cart", html: '<button onclick="add()">Add</button>' }],
    };
    expect(CANVAS_SHARE_FRAMES_SCHEMA_VERSION).toBe(10);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: 10,
      blocks: [design, prototype],
    });
    expect(shared.blocks).toEqual([design, prototype]);
    // A viewer that only knows version 9 never drew a frame under the frame
    // policy, so a version 9 document may not hand it one.
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 9, blocks: [design] }),
    ).toThrow();
    // A shared design names no image source: those resolve only on this host.
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 10,
        blocks: [
          {
            ...design,
            assets: [{ assetId: "shot", source: { kind: "project-file", path: "a.png" } }],
          },
        ],
      }),
    ).toThrow();
    // And a version this runtime has not learned is still a future version.
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_SCHEMA_VERSION + 1,
        blocks: [],
      }),
    ).toThrow();
  });

  it("carries the generated images a document shows from share version 18, each named by a block and within the budget", () => {
    const image = {
      imageRef: "image-1",
      mediaType: "image/png",
      byteLength: 8,
      sha256: "a".repeat(64),
      data: "iVBORw0KGgo=",
    };
    const cover = {
      blockId: "cover",
      schemaVersion: 30,
      kind: "image",
      alt: "A lighthouse at dusk",
      imageRef: "image-1",
    };
    const shared = { ...document, schemaVersion: 18, blocks: [cover], images: [image] };
    expect(decodeCanvasStaticExportDocument(shared)).toEqual(shared);
    // A reader that only knows version 17 never drew a shared picture.
    expect(() => decodeCanvasStaticExportDocument({ ...shared, schemaVersion: 17 })).toThrow();
    // Every image is shown by a block, and every block names an image carried.
    expect(() => decodeCanvasStaticExportDocument({ ...shared, blocks: [] })).toThrow();
    expect(() =>
      decodeCanvasStaticExportDocument({ ...shared, blocks: [{ ...cover, imageRef: "image-2" }] }),
    ).toThrow();
    // The declared length is the bytes the image holds.
    expect(() =>
      decodeCanvasStaticExportDocument({ ...shared, images: [{ ...image, byteLength: 9 }] }),
    ).toThrow();
    // Only a raster image leaves.
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...shared,
        images: [{ ...image, mediaType: "image/svg+xml" }],
      }),
    ).toThrow();
    // A shared design carries generated images only by the share's own name.
    expect(
      decodeCanvasStaticExportDocument({
        ...shared,
        blocks: [
          {
            blockId: "phone",
            schemaVersion: 30,
            kind: "design",
            title: "Onboarding",
            size: "phone",
            frames: [
              { frameId: "home", title: "Home", html: '<img src="octant-asset:hero" alt="">' },
            ],
            assets: [{ assetId: "hero", imageRef: "image-1" }],
          },
        ],
      }).blocks[0],
    ).toMatchObject({ assets: [{ assetId: "hero", imageRef: "image-1" }] });
  });

  it("carries frame notes, a brand, and richer diagram fields from share version 11 and refuses them under an earlier one", () => {
    const design = {
      blockId: "deck",
      schemaVersion: 21,
      kind: "design",
      title: "Launch deck",
      size: "slide",
      theme: "brand",
      brand: { "color-primary": "#1a73e8", "radius-card": "8px" },
      frames: [{ frameId: "intro", title: "Intro", html: "<h1>Hi</h1>", notes: "Open with it." }],
    };
    const diagram = {
      blockId: "arch",
      schemaVersion: 21,
      kind: "diagram",
      nodes: [{ nodeId: "db", label: "Orders", icon: "database", detail: "Postgres" }],
      edges: [],
      groups: [
        { groupId: "region", label: "Region", nodeIds: [] },
        { groupId: "data", label: "Data", nodeIds: ["db"], parentGroupId: "region" },
      ],
    };
    expect(CANVAS_SHARE_DESIGN_FIELDS_SCHEMA_VERSION).toBe(11);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: 11,
      blocks: [design, diagram],
    });
    expect(shared.blocks).toEqual([design, diagram]);
    for (const block of [design, diagram]) {
      expect(() =>
        decodeCanvasStaticExportDocument({ ...document, schemaVersion: 10, blocks: [block] }),
      ).toThrow();
    }
  });

  it("carries a choice's questions from share version 16, refuses it earlier, and refuses secret-bearing option text", () => {
    const choice = {
      blockId: "pick",
      schemaVersion: 27,
      kind: "choice",
      prompt: "Which rollout?",
      questions: [
        {
          id: "rollout",
          prompt: "Rollout",
          selection: "single",
          options: [
            { id: "staged", label: "Staged" },
            { id: "all", label: "All at once" },
          ],
        },
      ],
    };
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: 16,
      blocks: [choice],
    });
    expect(shared.blocks).toEqual([choice]);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 15, blocks: [choice] }),
    ).toThrow();
    const [question] = choice.questions;
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 16,
        blocks: [
          {
            ...choice,
            questions: [
              {
                ...question,
                options: [{ id: "k", label: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789" }],
              },
            ],
          },
        ],
      }),
    ).toThrow();
  });

  it("carries a flow from share version 12 and refuses it under an earlier one", () => {
    const flow = {
      blockId: "app-flow",
      schemaVersion: 23,
      kind: "flow",
      title: "Search flow",
      layout: "manual",
      screens: [
        { screenId: "search", blockId: "search-mockup", x: 40, y: 40, positioned: true },
        { screenId: "results", blockId: "site-design", frameId: "results" },
      ],
      edges: [
        {
          edgeId: "run-search",
          fromScreenId: "search",
          toScreenId: "results",
          fromNodeId: "search-button",
          label: "Run search",
          tone: "accent",
        },
      ],
    };
    expect(CANVAS_SHARE_FLOW_SCHEMA_VERSION).toBe(12);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: 12,
      blocks: [flow],
    });
    expect(shared.blocks).toEqual([flow]);
    // A viewer that only knows version 11 never placed a screen on a board, so
    // a version 11 document may not hand it a flow.
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 11, blocks: [flow] }),
    ).toThrow();
  });

  it("rejects secret-bearing export text and credential query URLs at decode time", () => {
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        blocks: [
          {
            blockId: "rich-1",
            schemaVersion: 1,
            kind: "rich-text",
            text: "token ghp_abcdefghijklmnopqrstuvwx",
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        blocks: [
          {
            blockId: "link-1",
            schemaVersion: 1,
            kind: "link",
            label: "Artifact",
            href: "https://example.test/file?token=opaque-secret",
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects secret-bearing labels and host paths at decode time", () => {
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        blocks: [
          {
            blockId: "metric-1",
            schemaVersion: 1,
            kind: "metric",
            label: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
            value: 1,
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        blocks: [
          {
            blockId: "rich-path",
            schemaVersion: 1,
            kind: "rich-text",
            text: "See /Users/alice/project/.env for details",
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        blocks: [
          {
            blockId: "rich-file-url",
            schemaVersion: 1,
            kind: "rich-text",
            text: "file:///etc/passwd",
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects authenticated-snapshot documents inside static-export receipts", () => {
    expect(() =>
      decodeCanvasStaticExportReceipt({
        schemaVersion: 1,
        kind: "canvas-static-export-receipt",
        exportId: ids.exportId,
        canvasId: ids.canvas,
        versionId: ids.version,
        sequence: 1,
        exportedAt: document.exportedAt,
        channel: "static-export",
        document: {
          ...document,
          channel: "authenticated-snapshot",
          threatModelId: "canvas-share-authenticated-snapshot-v1",
        },
        consent: request.consent,
      }),
    ).toThrow();
  });

  it("rejects secret-bearing document titles at decode time", () => {
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        title: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        title: "See /Users/alice/project/.env for details",
      }),
    ).toThrow();
  });

  it("carries a map block from share version 21 and refuses it under version 20 or with secret-shaped notes", () => {
    const map = {
      blockId: "route-map",
      schemaVersion: 34,
      kind: "map" as const,
      title: "Kyoto walk",
      markers: [
        { markerId: "m1", label: "Fushimi Inari", lat: 34.9671, lng: 135.7727, order: 1 },
        { markerId: "m2", label: "Kiyomizu-dera", lat: 34.9949, lng: 135.785, order: 2 },
      ],
      routes: [{ routeId: "r1", markerIds: ["m1", "m2"], style: "solid" as const }],
    };
    expect(CANVAS_SHARE_MAP_SCHEMA_VERSION).toBe(21);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_MAP_SCHEMA_VERSION,
      blocks: [map],
    });
    expect(shared.blocks).toEqual([map]);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 20, blocks: [map] }),
    ).toThrow(/21/);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_MAP_SCHEMA_VERSION,
        blocks: [
          {
            ...map,
            markers: [
              {
                ...map.markers[0],
                note: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
              },
            ],
          },
        ],
      }),
    ).toThrow();
  });

  it("carries a dashboard's filters from share version 38, as the host worked them out", () => {
    const chart = {
      blockId: "spend",
      schemaVersion: 42,
      kind: "chart",
      chartType: "bar",
      series: [
        {
          seriesId: "series-1",
          label: "Cost",
          points: [
            { x: "Design", y: 120 },
            { x: "Platform", y: 80 },
            { x: "Support", y: 40 },
          ],
        },
      ],
    };
    const dashboard = {
      blockId: "board",
      schemaVersion: 42,
      kind: "dashboard",
      title: "Spend",
      cells: [{ blockId: "spend" }],
      filters: {
        filters: [{ label: "Region", values: ["North", "South"] }],
        charts: [{ blockId: "spend", points: [[0], [1], [-1]] }],
      },
    };
    expect(CANVAS_SHARE_DASHBOARD_FILTERS_SCHEMA_VERSION).toBe(38);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_DASHBOARD_FILTERS_SCHEMA_VERSION,
      blocks: [dashboard, chart],
    });
    expect(shared.blocks).toEqual([dashboard, chart]);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: 37,
        blocks: [dashboard, chart],
      }),
    ).toThrow("A dashboard's filters require artifact share version 38.");
    const withFilters = (filters: unknown, blocks: ReadonlyArray<unknown> = [chart]) =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_DASHBOARD_FILTERS_SCHEMA_VERSION,
        blocks: [{ ...dashboard, filters }, ...blocks],
      });
    const regions = [{ label: "Region", values: ["North", "South"] }];
    // A value the filter does not list, a point without a value for each
    // filter, a chart the dashboard does not place, or one whose points do
    // not line up with the chart's are all refused.
    expect(() =>
      withFilters({ filters: regions, charts: [{ blockId: "spend", points: [[0], [1], [2]] }] }),
    ).toThrow();
    expect(() =>
      withFilters({ filters: regions, charts: [{ blockId: "spend", points: [[0], [1], []] }] }),
    ).toThrow();
    expect(() =>
      withFilters({ filters: regions, charts: [{ blockId: "other", points: [[0], [1], [0]] }] }),
    ).toThrow();
    expect(() =>
      withFilters({ filters: regions, charts: [{ blockId: "spend", points: [[0], [1]] }] }),
    ).toThrow("A dashboard's filters reach only charts the share holds, point for point.");
  });

  it("carries the rows behind a metric or table from share version 39", () => {
    const sheetRows = {
      sheetName: "Spend",
      columns: [
        { id: "team", label: "Team", type: "text" },
        { id: "cost", label: "Cost", type: "currency", currencyCode: "USD" },
      ],
      rows: [
        { rowNumber: 2, cells: ["Design", 120] },
        { rowNumber: 3, cells: ["Platform", 80] },
      ],
    };
    const metric = {
      blockId: "total",
      schemaVersion: 56,
      kind: "metric",
      label: "Total cost",
      value: 200,
      sheetRows,
    };
    const table = {
      blockId: "teams",
      schemaVersion: 56,
      kind: "table",
      columns: [
        { id: "team", label: "Team", type: "text" },
        { id: "cost", label: "Cost", type: "number" },
      ],
      rows: [
        ["Design", 120],
        ["Platform", 80],
      ],
      sheetRows,
    };
    expect(CANVAS_SHARE_SHEET_ROWS_SCHEMA_VERSION).toBe(39);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_SHEET_ROWS_SCHEMA_VERSION,
      blocks: [metric, table],
    });
    expect(shared.blocks).toEqual([metric, table]);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...document, schemaVersion: 38, blocks: [metric] }),
    ).toThrow("The rows behind a metric or table require artifact share version 39.");
    // A row short of a value, or a table whose rows behind it are not its
    // own rows one for one, is refused.
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_SHEET_ROWS_SCHEMA_VERSION,
        blocks: [{ ...metric, sheetRows: { ...sheetRows, rows: [{ rowNumber: 2, cells: [1] }] } }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_SHEET_ROWS_SCHEMA_VERSION,
        blocks: [{ ...table, rows: [["Design", 120]] }],
      }),
    ).toThrow();
  });

  it("carries a look from share version 22 and refuses it earlier or without a scheme", () => {
    const look = {
      "color-scheme": "dark",
      "color-primary": "#7dd3fc",
      "font-body": "Geist, sans-serif",
    };
    expect(CANVAS_SHARE_LOOKS_SCHEMA_VERSION).toBe(22);
    expect(CANVAS_SHARE_FINISHED_DOCUMENT_SCHEMA_VERSION).toBe(25);
    expect(CANVAS_SHARE_SCHEMA_VERSION).toBe(39);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_LOOKS_SCHEMA_VERSION,
      blocks: [],
      look,
    });
    expect(shared.look).toEqual(look);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_MAP_SCHEMA_VERSION,
        blocks: [],
        look,
      }),
    ).toThrow(/22/);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_LOOKS_SCHEMA_VERSION,
        blocks: [],
        look: { "color-primary": "#7dd3fc" },
      }),
    ).toThrow(/scheme/);
  });

  it("carries a document's header, figures, and notes from share version 25 and refuses them earlier", () => {
    const setup = {
      subtitle: "What changed",
      byline: "Finance",
      date: "2026-10-04",
      status: { label: "Draft", tone: "info" },
      contents: true,
      figures: [{ blockId: "growth", label: "Figure 1", caption: "Signups by quarter" }],
      notes: [{ number: 1, text: "At constant exchange rates." }],
    };
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_FINISHED_DOCUMENT_SCHEMA_VERSION,
      blocks: [],
      document: setup,
    });
    expect(shared.document).toEqual(setup);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_LOOKS_SCHEMA_VERSION,
        blocks: [],
        document: setup,
      }),
    ).toThrow(/25/);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_FINISHED_DOCUMENT_SCHEMA_VERSION,
        blocks: [],
        document: { notes: [{ number: 1, text: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" }] },
      }),
    ).toThrow();
  });
});

describe("the deck kit in a share", () => {
  const metric = (blockId: string, version = 37) => ({
    blockId,
    schemaVersion: version,
    kind: "metric",
    label: "ARR",
    value: 12,
  });
  const deck = (extra: Record<string, unknown> = {}, version = 37) => ({
    blockId: "deck",
    schemaVersion: version,
    kind: "deck",
    title: "Review",
    slides: [
      { slideId: "a", blockId: "one" },
      { slideId: "b", blockId: "two" },
    ],
    ...extra,
  });

  it("carries a slide's title, takeaway, and layout and a deck's frame from share version 23", () => {
    const dressed = deck({
      header: "Platform review",
      footer: "Octant",
      slides: [
        { slideId: "a", blockId: "one", title: "Revenue doubled", layout: "big-number" },
        { slideId: "b", blockId: "two", takeaway: "Twelve million a year." },
      ],
    });
    expect(CANVAS_SHARE_DECK_KIT_SCHEMA_VERSION).toBe(23);
    const shared = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_DECK_KIT_SCHEMA_VERSION,
      blocks: [metric("one"), metric("two"), dressed],
    });
    expect(shared.blocks[2]).toEqual(dressed);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_LOOKS_SCHEMA_VERSION,
        blocks: [metric("one", 35), metric("two", 35), { ...dressed, schemaVersion: 35 }],
      }),
    ).toThrow(/23/);
  });

  it("carries a slide's builds from share version 33 and refuses them before it", () => {
    const withBuilds = deck({
      slides: [
        { slideId: "a", blockId: "one", builds: [{ anchor: "x", entrance: "fade" }] },
        { slideId: "b", blockId: "two" },
      ],
    });
    const decoded = decodeCanvasStaticExportDocument({
      ...document,
      schemaVersion: CANVAS_SHARE_DECK_BUILDS_SCHEMA_VERSION,
      blocks: [metric("one"), metric("two"), withBuilds],
    });
    const shared = decoded.blocks.find((block) => block.kind === "deck");
    expect(shared?.kind === "deck" ? shared.slides[0]?.builds : undefined).toEqual([
      { anchor: "x", entrance: "fade" },
    ]);
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_DECK_BUILDS_SCHEMA_VERSION - 1,
        blocks: [metric("one"), metric("two"), withBuilds],
      }),
    ).toThrow();
    // The transition still stays on the host.
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_DECK_BUILDS_SCHEMA_VERSION,
        blocks: [metric("one"), metric("two"), deck({ transition: "fade" })],
      }),
    ).toThrow();
  });

  it("refuses a deck's transition, and a slide's builds at the deck kit's version", () => {
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_DECK_KIT_SCHEMA_VERSION,
        blocks: [metric("one"), metric("two"), deck({ transition: "fade" })],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_DECK_KIT_SCHEMA_VERSION,
        blocks: [
          metric("one"),
          metric("two"),
          deck({
            slides: [
              { slideId: "a", blockId: "one", builds: [{ anchor: "x" }] },
              { slideId: "b", blockId: "two" },
            ],
          }),
        ],
      }),
    ).toThrow();
  });

  it("refuses a slide of a kind decks learned at version 23 in an earlier share", () => {
    const words = { blockId: "two", schemaVersion: 35, kind: "rich-text", text: "Why now" };
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...document,
        schemaVersion: CANVAS_SHARE_LOOKS_SCHEMA_VERSION,
        blocks: [metric("one", 35), words, deck({}, 35)],
      }),
    ).toThrow(/23/);
  });
});

it("checks embedded credential URLs after long scheme-less text and punctuation", () => {
  const prefix = "A".repeat(32768);
  expect(isCanvasShareSafeText(prefix)).toBe(true);
  expect(isCanvasShareSafeText(`${prefix} https://example.test/?access_token=fixture`)).toBe(false);
  expect(
    isCanvasShareSafeText(
      "Read (https://example.test/?safe=fixture), then https://example.test/#token=fixture.",
    ),
  ).toBe(false);
  expect(isCanvasShareSafeText("Read https://example.test/?safe=fixture.")).toBe(true);
});
