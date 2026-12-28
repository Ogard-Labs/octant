import {
  CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION,
  CANVAS_FILE_REFERENCES_SCHEMA_VERSION,
  CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION,
  CANVAS_MAX_TEXT_LENGTH,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasVersion,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { decodeCanvasComment } from "@octant/contracts/canvas-board";
import {
  CANVAS_SHARE_LAYOUT_GROUPS_SCHEMA_VERSION,
  CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
  CANVAS_SHARE_MAX_FOOTNOTE_LENGTH,
  CANVAS_SHARE_MAX_FOOTNOTES,
  CANVAS_SHARE_SCHEMA_VERSION,
  decodeCanvasStaticExportDocument,
  decodeCanvasStaticExportRequest,
  type CanvasStaticExportBlock,
} from "@octant/contracts/canvas-share";
import { describe, expect, it } from "vitest";
import {
  CANVAS_DOCUMENT_MAX_FOOTNOTE_LENGTH,
  CANVAS_DOCUMENT_MAX_FOOTNOTES,
} from "./canvasDocumentPolicy";
import { barListExamples } from "./canvasBarListExamples";
import {
  chartExamples,
  profitBridgeExample,
  regionTargetsExample,
  satisfactionShiftExample,
  serviceProfileRadarExample,
  signupFunnelExample,
  trafficSankeyExample,
} from "./canvasChartExamples";
import { comparisonMatrixExamples } from "./canvasComparisonMatrixExamples";
import { opsDashboardExample } from "./canvasDashboardExamples";
import { canvasDesignPageData, canvasSharedDesignPageData } from "./canvasDesignData";
import { mathExamples } from "./canvasMathExamples";
import {
  cartPrototypeExample,
  launchDeckExample,
  onboardingFlowExample,
} from "./canvasDesignExamples";
import {
  loginSequenceExample,
  orderSchemaExample,
  orderStateExample,
  releaseMindmapExample,
  supportFlowExample,
} from "./canvasDiagramExamples";
import { heatmapExamples } from "./canvasHeatmapExamples";
import { designBriefExample, launchGanttExample } from "./canvasLayoutExamples";
import { metricExamples } from "./canvasMetricExamples";
import { mockupExamples } from "./canvasMockupExamples";
import { treemapExamples } from "./canvasTreemapExamples";
import type { UtcTimestamp } from "@octant/contracts/events";
import {
  buildCanvasPublicShareDocument,
  buildCanvasStaticExportDocument,
  CanvasSharePolicyRejected,
  CANVAS_SHARE_THREAT_MODEL_ID,
  validateCanvasStaticExportRequest,
  type CanvasSharePolicyContext,
  canvasShareImageKey,
  canvasShareImageSources,
  type CanvasShareResolvedImages,
} from "./canvasSharePolicy";

function exportStaticDocument(input: {
  readonly request: unknown;
  readonly current: unknown;
  readonly context: CanvasSharePolicyContext;
  readonly images?: CanvasShareResolvedImages;
}) {
  const version = decodeCanvasVersion(input.current);
  const validated = validateCanvasStaticExportRequest({
    request: input.request,
    current: version,
    context: input.context,
  });
  const document = buildCanvasStaticExportDocument({
    request: validated,
    current: version,
    exportedAt: input.context.nowIso as UtcTimestamp,
    ...(input.images === undefined ? {} : { images: input.images }),
  });
  return { document, consent: validated.consent, note: validated.note };
}

const ids = {
  exportId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  canvas: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  project: "33333333-3333-4333-8333-333333333333",
  thread: "44444444-4444-4444-8444-444444444444",
  actor: "66666666-6666-4666-8666-666666666666",
  source: "77777777-7777-4777-8777-777777777777",
  provider: "55555555-5555-4555-8555-555555555555",
} as const;

const current = {
  schemaVersion: 1,
  canvasId: ids.canvas,
  versionId: ids.version,
  sequence: 2,
  createdBy: { kind: "local-user", actorId: ids.actor },
  createdAt: "2026-08-04T11:00:00.000Z",
  definition: {
    schemaVersion: 1,
    title: "Weekly plan",
    provenance: {
      hostId: "local",
      projectId: ids.project,
      actor: { kind: "local-user", actorId: ids.actor },
      providerInstanceId: ids.provider,
      modelId: "octant-test-model",
      createdAt: "2026-08-04T11:00:00.000Z",
      mode: "chat",
      threadId: ids.thread,
    },
    sourceManifest: [
      {
        sourceId: ids.source,
        kind: "artifact",
        hostId: "local",
        projectId: ids.project,
        opaqueRef: "artifact:one",
        displayName: "Artifact",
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
      {
        blockId: "source-1",
        schemaVersion: 1,
        kind: "source-reference",
        label: "Artifact",
        sourceId: ids.source,
      },
    ],
  },
} as const;

const request = {
  schemaVersion: 1,
  kind: "canvas-static-export",
  exportId: ids.exportId,
  canvasId: ids.canvas,
  versionId: ids.version,
  expectedSequence: 2,
  hostId: "local",
  projectId: ids.project,
  channel: "static-export",
  consent: {
    acknowledgedOfflineSnapshot: true,
    acknowledgedNoCredentials: true,
    acknowledgedAt: "2026-08-04T12:00:00.000Z",
    acknowledgedBy: { kind: "local-user", actorId: ids.actor },
  },
} as const;

const context = {
  sharingEnabled: true,
  hostId: "local",
  projectId: ids.project,
  nowIso: "2026-08-04T12:00:01.000Z",
  actor: { kind: "local-user" as const, actorId: ids.actor },
} as const;

/** The denial a share policy refused with, or undefined when it admitted the share. */
function shareDenial(share: () => unknown): string | undefined {
  try {
    share();
  } catch (error) {
    if (error instanceof CanvasSharePolicyRejected) return error.denialCode;
    throw error;
  }
  return undefined;
}

describe("Canvas share policy", () => {
  it("builds a sanitized static export when consent and scope match", () => {
    const receipt = exportStaticDocument({ request, current, context });
    expect(receipt.consent).toEqual(request.consent);
    expect(receipt.document.threatModelId).toBe(CANVAS_SHARE_THREAT_MODEL_ID);
    expect(receipt.document.provenance).toEqual({
      hostId: "local",
      projectId: ids.project,
      mode: "chat",
      threadId: ids.thread,
      createdAt: "2026-08-04T11:00:00.000Z",
      providerLabel: "provider",
      modelLabel: "octant-test-model",
      actorKind: "local-user",
    });
    expect(receipt.document.sourceManifest).toEqual([
      {
        sourceId: ids.source,
        kind: "artifact",
        displayName: "Artifact",
        opaqueRef: "artifact:one",
      },
    ]);
    expect(receipt.document.blocks).toEqual([
      {
        blockId: "heading-1",
        schemaVersion: 1,
        kind: "heading",
        level: 1,
        text: "Weekly plan",
      },
      {
        blockId: "source-1",
        schemaVersion: 1,
        kind: "source-reference",
        label: "Artifact",
      },
    ]);
  });

  it("shares a plan's phases and tasks without the source ids that only resolve on this host", () => {
    const plan = {
      blockId: "plan-1",
      schemaVersion: 1,
      kind: "plan",
      title: "Launch plan",
      phases: [{ phaseId: "build", title: "Build" }],
      tasks: [
        {
          taskId: "api",
          phaseId: "build",
          title: "Ship the API",
          status: "doing",
          sourceIds: [ids.source],
        },
      ],
    } as const;
    const receipt = exportStaticDocument({
      request,
      current: { ...current, definition: { ...current.definition, blocks: [plan] } },
      context,
    });
    expect(receipt.document.blocks).toEqual([
      {
        ...plan,
        tasks: [{ taskId: "api", phaseId: "build", title: "Ship the API", status: "doing" }],
      },
    ]);
  });

  it("shares a table's rows as their cells, without the row ids comments anchor to", () => {
    const table = {
      blockId: "vendors",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table",
      columns: [
        { id: "vendor", label: "Vendor", type: "text" },
        { id: "price", label: "Price", type: "number" },
      ],
      rows: [{ id: "acme", cells: ["Acme", 12] }, ["Globex", 9]],
    } as const;
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blocks: [table],
        },
      }),
      context,
    });
    expect(receipt.document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    expect(receipt.document.blocks).toEqual([
      {
        ...table,
        schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
        rows: [
          ["Acme", 12],
          ["Globex", 9],
        ],
      },
    ]);
  });

  it("shares a finished document's header, numbered figures, and notes as plain text", () => {
    const chart = {
      blockId: "growth",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "line",
      series: [{ seriesId: "s", label: "Signups", points: [{ x: "Q1", y: 3 }] }],
      figure: { caption: "Signups by quarter" },
    } as const;
    const text = {
      blockId: "intro",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      // A Canvas and a thread named inline leave as their names alone.
      text: "Signups grew ([the chart](#block-growth)), as [the plan](octant:canvas/6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b) set out.[^fx]\n\n[^fx]: At constant rates, per [the review](octant:thread/6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b).",
    } as const;
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          document: {
            subtitle: "What changed",
            status: { label: "Draft", tone: "info" },
            contents: true,
            page: { size: "a4", cover: true, header: "Private header" },
          },
          blocks: [text, chart],
        },
      }),
      context,
    });
    expect(receipt.document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    // The page setup is for paper on this host; the share carries the reading.
    expect(receipt.document.document).toEqual({
      subtitle: "What changed",
      status: { label: "Draft", tone: "info" },
      contents: true,
      figures: [{ blockId: "growth", label: "Figure 1", caption: "Signups by quarter" }],
      notes: [{ number: 1, text: "At constant rates, per the review." }],
    });
    const { figure: _figure, ...plainChart } = chart;
    expect(receipt.document.blocks).toEqual([
      {
        ...text,
        schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
        text: "Signups grew (Figure 1), as the plan set out.[1]",
      },
      { ...plainChart, schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION },
    ]);
  });

  it("holds a document's notes to the bounds the write policy holds them to", () => {
    expect(CANVAS_DOCUMENT_MAX_FOOTNOTES).toBe(CANVAS_SHARE_MAX_FOOTNOTES);
    expect(CANVAS_DOCUMENT_MAX_FOOTNOTE_LENGTH).toBe(CANVAS_SHARE_MAX_FOOTNOTE_LENGTH);
  });

  it("shares an older block's notes within the share's bounds", () => {
    // A block written before the finished-document version is not held to the
    // note bounds when it is saved, so the share holds it instead.
    const older = {
      blockId: "intro",
      schemaVersion: 38,
      kind: "rich-text",
      text: `One[^a] two[^b]\n\n[^a]:\n[^b]: ${"long ".repeat(1_000).trim()}`,
    } as const;
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blocks: [older],
        },
      }),
      context,
    });
    const notes = receipt.document.document?.notes ?? [];
    expect(notes.map((note) => note.number)).toEqual([2]);
    expect(notes[0]?.text).toHaveLength(CANVAS_SHARE_MAX_FOOTNOTE_LENGTH);
    expect(notes[0]?.text.endsWith("…")).toBe(true);
  });

  it("shares a funnel, a radar, and a sankey with every stage, axis, and flow", () => {
    const blocks = [signupFunnelExample, serviceProfileRadarExample, trafficSankeyExample];
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: { ...current.definition, schemaVersion: CANVAS_SCHEMA_VERSION, blocks },
      }),
      context,
    });
    expect(receipt.document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    expect(receipt.document.blocks).toEqual(
      blocks.map((block) => ({ ...block, schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION })),
    );
  });

  it("shares a waterfall's totals, a bullet's targets and bands, and a slope's readings", () => {
    const blocks = [profitBridgeExample, regionTargetsExample, satisfactionShiftExample];
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: { ...current.definition, schemaVersion: CANVAS_SCHEMA_VERSION, blocks },
      }),
      context,
    });
    expect(receipt.document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    // The titles stay behind as every chart's do; the readings leave whole.
    const withoutHeading = (block: Record<string, unknown>) => {
      const { title: _title, subtitle: _subtitle, ...rest } = block;
      return { ...rest, schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION };
    };
    expect(receipt.document.blocks).toEqual(blocks.map((block) => withoutHeading(block)));
  });

  it("shares a mockup with its library components and definitions at share version 13, refused by version 12", () => {
    const library = {
      blockId: "inbox",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "mockup",
      device: "phone",
      title: "Inbox",
      definitions: [
        {
          defId: "row",
          label: "Row",
          nodes: [{ nodeId: "r1", component: "list-row", label: "One" }],
        },
      ],
      nodes: [
        { nodeId: "window", component: "window", label: "Inbox" },
        { nodeId: "load", parentId: "window", component: "progress", label: "Sync", progress: 40 },
        { nodeId: "first", parentId: "window", component: "instance", label: "Row", defId: "row" },
      ],
    };
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blocks: [library],
        },
      }),
      context,
    });
    expect(receipt.document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    expect(receipt.document.blocks).toEqual([
      {
        ...library,
        schemaVersion: Math.min(library.schemaVersion, CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION),
      },
    ]);
    expect(() =>
      decodeCanvasStaticExportDocument({ ...receipt.document, schemaVersion: 12 }),
    ).toThrow();
  });

  it("shares a deck's slides without the presenter's notes", () => {
    const metric = {
      blockId: "signups",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label: "Signups",
      value: 1200,
    };
    const chartBlock = {
      blockId: "trend",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "line",
      series: [{ seriesId: "s", label: "Signups", points: [{ x: "Q1", y: 3 }] }],
    };
    const deck = {
      blockId: "talk",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "deck",
      title: "Review",
      slides: [
        { slideId: "one", blockId: "signups", notes: "Pause here for questions." },
        { slideId: "two", blockId: "trend" },
      ],
    };
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blocks: [metric, chartBlock, deck],
        },
      }),
      context,
    });
    const shared = receipt.document.blocks.find((block) => block.blockId === "talk");
    expect(shared).toEqual({
      ...deck,
      schemaVersion: Math.min(deck.schemaVersion, CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION),
      slides: [
        { slideId: "one", blockId: "signups" },
        { slideId: "two", blockId: "trend" },
      ],
    });
    expect(JSON.stringify(receipt.document)).not.toContain("Pause here");
  });

  it("shares a flow without its transitions' motion, at a block version the share names", () => {
    const screen = (blockId: string, title: string) =>
      decodeCanvasBlock({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        blockId,
        kind: "mockup",
        device: "phone",
        title,
        nodes: [{ nodeId: "next", component: "button", label: "Next" }],
      });
    const flow = decodeCanvasBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "signup",
      kind: "flow",
      title: "Sign up",
      screens: [
        { screenId: "welcome", blockId: "welcome-screen" },
        { screenId: "done", blockId: "done-screen" },
      ],
      edges: [
        {
          edgeId: "go",
          fromScreenId: "welcome",
          toScreenId: "done",
          fromNodeId: "next",
          label: "Next",
          transition: "push",
        },
      ],
    });
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blocks: [screen("welcome-screen", "Welcome"), screen("done-screen", "Done"), flow],
        },
      }),
      context,
    });
    expect(receipt.document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    const shared = receipt.document.blocks.find((block) => block.blockId === "signup");
    expect(shared).toMatchObject({
      schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
      // A flow that never named its layout leaves laid out automatically.
      layout: "auto",
      edges: [{ edgeId: "go", fromScreenId: "welcome", toScreenId: "done", label: "Next" }],
    });
    expect(JSON.stringify(shared)).not.toContain("push");
    expect(decodeCanvasStaticExportDocument(receipt.document).blocks).toHaveLength(3);
  });

  it("shares a slide's builds but not the deck's transition or a table row's builds", () => {
    const chartBlock = {
      blockId: "trend",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "line",
      series: [
        { seriesId: "s", label: "Signups", points: [{ x: "Q1", y: 3 }] },
        { seriesId: "t", label: "Trials", points: [{ x: "Q1", y: 5 }] },
      ],
    };
    const tableBlock = {
      blockId: "rows",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table",
      columns: [{ id: "name", label: "Name", type: "text" }],
      rows: [{ id: "first", cells: ["Ada"] }],
    };
    const deck = {
      blockId: "talk",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "deck",
      title: "Review",
      transition: "fade",
      slides: [
        {
          slideId: "one",
          blockId: "trend",
          builds: [{ anchor: "s" }, { anchor: "t", entrance: "rise" }],
        },
        { slideId: "two", blockId: "rows", builds: [{ anchor: "first" }] },
      ],
    };
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blocks: [chartBlock, tableBlock, deck],
        },
      }),
      context,
    });
    const shared = receipt.document.blocks.find((block) => block.blockId === "talk");
    const { transition: _transition, ...withoutTransition } = deck;
    expect(shared).toEqual({
      ...withoutTransition,
      schemaVersion: Math.min(deck.schemaVersion, CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION),
      slides: [
        {
          slideId: "one",
          blockId: "trend",
          builds: [{ anchor: "s" }, { anchor: "t", entrance: "rise" }],
        },
        { slideId: "two", blockId: "rows" },
      ],
    });
    // An older share version cannot carry the builds.
    expect(() =>
      decodeCanvasStaticExportDocument({ ...receipt.document, schemaVersion: 32 }),
    ).toThrow();
  });

  it("shares a slide that runs script with the still the host drew of it", () => {
    const still = {
      mediaType: "image/png" as const,
      data: "iVBORw0KGgo=",
      byteLength: 8,
      sha256: "c".repeat(64),
    };
    const scene = {
      blockId: "orbit",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Orbit",
      size: "slide",
      runsScript: true,
      frames: [{ frameId: "scene", title: "Scene", html: '<p id="count">0</p>' }],
    };
    const total = {
      blockId: "total",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label: "Signups",
      value: 1200,
    };
    const deck = {
      blockId: "talk",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "deck",
      title: "Talk",
      slides: [
        { slideId: "a", blockId: "orbit", frameId: "scene" },
        { slideId: "b", blockId: "total" },
      ],
    };
    const definition = {
      ...current.definition,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      provenance: { ...current.definition.provenance, mode: "work" },
      blocks: [scene, total, deck],
    };
    const stillKey = canvasShareImageKey({
      kind: "slide-still",
      deckBlockId: "talk",
      slideId: "a",
    } as never);
    // The host draws a still only for a slide that runs script.
    expect(canvasShareImageSources(definition as never)).toEqual([
      { kind: "slide-still", deckBlockId: "talk", slideId: "a" },
    ]);
    const shared = (images: ReadonlyMap<string, typeof still>) =>
      decodeCanvasStaticExportDocument(
        exportStaticDocument({
          request: {
            ...request,
            consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
          },
          current: { ...current, schemaVersion: CANVAS_SCHEMA_VERSION, definition },
          context,
          images,
        }).document,
      );
    const drawn = shared(new Map([[stillKey, still]]));
    expect(drawn.images).toEqual([{ imageRef: "image-1", ...still }]);
    expect(drawn.blocks.find((block) => block.blockId === "talk")).toMatchObject({
      slides: [
        { slideId: "a", blockId: "orbit", frameId: "scene", still: "image-1" },
        { slideId: "b", blockId: "total" },
      ],
    });
    // A slide the host could not draw leaves without a still.
    const undrawn = shared(new Map());
    expect(undrawn.images ?? []).toEqual([]);
    const slides = undrawn.blocks.find((block) => block.kind === "deck");
    expect(slides?.kind === "deck" ? slides.slides[0] : undefined).not.toHaveProperty("still");
  });

  it("shares a dashboard with the blocks it places, so a reader draws the same grid", () => {
    const blocks = [...opsDashboardExample];
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: { ...current.definition, schemaVersion: CANVAS_SCHEMA_VERSION, blocks },
      }),
      context,
    });
    expect(receipt.document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    expect(receipt.document.blocks[0]).toEqual({
      ...opsDashboardExample[0],
      schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
    });
    expect(receipt.document.blocks.map((block) => block.blockId)).toEqual(
      blocks.map((block) => block.blockId),
    );
  });

  it("round-trips entity-relationship, swimlane, and mind map blocks through the static export", () => {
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
        lanes: [{ laneId: "support", label: "Support", kind: "team" }],
        steps: [{ stepId: "triage", laneId: "support", label: "Is it a defect?", decision: true }],
        connections: [],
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
    const receipt = exportStaticDocument({
      request,
      current: {
        ...current,
        schemaVersion: 8,
        definition: { ...current.definition, schemaVersion: 8, blocks },
      },
      context,
    });
    expect(receipt.document.blocks).toEqual(blocks);
  });

  it("shares a decision form's questions and sections at the current share version, never an answer", () => {
    const form = decodeCanvasBlock({
      blockId: "decisions",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "choice",
      prompt: "Decisions",
      questions: [
        {
          id: "who",
          prompt: "Who?",
          selection: "single",
          options: [{ id: "any", label: "Anyone" }],
        },
      ],
      sections: [{ id: "access", title: "Access", intro: "Who may set it", questionIds: ["who"] }],
    });
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blocks: [form],
        },
      }),
      context,
    });
    expect(receipt.document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    expect(decodeCanvasStaticExportDocument(receipt.document).blocks).toEqual([
      { ...form, schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION },
    ]);
  });

  it("shares a choice whose options stand for looks without the Canvases they name", () => {
    const question = {
      id: "look",
      prompt: "Which look should we keep?",
      selection: "single",
      options: [{ id: "harbour", label: "Harbour" }],
    } as const;
    const offer = decodeCanvasBlock({
      blockId: "offer",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "choice",
      prompt: "Looks",
      questions: [question],
      candidates: [
        {
          questionId: "look",
          optionId: "harbour",
          canvasId: "abababab-abab-4bab-8bab-abababababab",
          keep: "look",
        },
      ],
    });
    const receipt = exportStaticDocument({
      request,
      current: decodeCanvasVersion({
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blocks: [offer],
        },
      }),
      context,
    });
    expect(decodeCanvasStaticExportDocument(receipt.document).blocks).toEqual([
      {
        blockId: "offer",
        schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
        kind: "choice",
        prompt: "Looks",
        questions: [question],
      },
    ]);
    expect(JSON.stringify(receipt.document)).not.toContain("abababab-abab-4bab-8bab-abababababab");
  });

  it("shares every block an agent is shown as an example, and a design only once its markup is acknowledged", () => {
    const atCurrentVersion = (blocks: ReadonlyArray<unknown>) => ({
      ...current,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      definition: { ...current.definition, schemaVersion: CANVAS_SCHEMA_VERSION, blocks },
    });
    const examples = [
      ...chartExamples,
      ...metricExamples,
      ...treemapExamples,
      ...heatmapExamples,
      ...barListExamples,
      ...comparisonMatrixExamples,
      ...mathExamples,
      loginSequenceExample,
      orderStateExample,
      orderSchemaExample,
      supportFlowExample,
      releaseMindmapExample,
      ...mockupExamples,
    ];
    const receipt = exportStaticDocument({
      request,
      current: atCurrentVersion(examples),
      context,
    });
    // The snapshot record and the share panel both read a shared document
    // through this decode, so an example it refuses is one nobody can share.
    // Each block names at most the newest Canvas version this share version
    // represents, and a chart leaves without the callouts a share predates.
    expect(decodeCanvasStaticExportDocument(receipt.document).blocks).toEqual(
      examples.map((block) => ({
        ...withoutChartCallouts(block),
        schemaVersion: Math.min(block.schemaVersion, CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION),
      })),
    );

    const acknowledged = {
      ...request,
      consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
    };
    for (const design of [onboardingFlowExample, launchDeckExample, cartPrototypeExample]) {
      // The secret filter reads values, not markup, so a design leaves only
      // when the sharer has said they know it leaves as written.
      expect(
        shareDenial(() =>
          exportStaticDocument({ request, current: atCurrentVersion([design]), context }),
        ),
      ).toBe("consent-required");
      const shared = exportStaticDocument({
        request: acknowledged,
        current: atCurrentVersion([design]),
        context,
      });
      expect(decodeCanvasStaticExportDocument(shared.document).blocks).toEqual([
        {
          ...design,
          schemaVersion: Math.min(design.schemaVersion, CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION),
        },
      ]);
    }
  });

  it("shares a design without the images it declares, which resolve only on this host", () => {
    const design = {
      ...onboardingFlowExample,
      assets: [{ assetId: "shot", source: { kind: "project-file", path: "screens/home.png" } }],
    };
    const shared = exportStaticDocument({
      request: {
        ...request,
        consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
      },
      current: {
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          provenance: { ...current.definition.provenance, mode: "work" },
          blocks: [design],
        },
      },
      context,
    });
    expect(shared.document.blocks[0]).not.toHaveProperty("assets");
    expect(JSON.stringify(shared.document)).not.toContain("screens/home.png");
  });

  it("carries every image a document shows, once each, by the share's own name and never by a host id or path", () => {
    const imageId = "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a";
    const missingId = "8b8b8b8b-8b8b-4b8b-8b8b-8b8b8b8b8b8b";
    const pixel = {
      mediaType: "image/png" as const,
      data: "iVBORw0KGgo=",
      byteLength: 8,
      sha256: "a".repeat(64),
    };
    const image = (blockId: string, generatedImageId: string) => ({
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      generatedImageId,
      alt: "A lighthouse at dusk",
      caption: "Cover art",
    });
    const unusedId = "7c7c7c7c-7c7c-4c7c-8c7c-7c7c7c7c7c7c";
    const design = {
      ...onboardingFlowExample,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      styles:
        ".hero { background: url(octant-asset:hero); } /* .old { background: url(octant-asset:hidden); } */",
      frames: [
        {
          frameId: "home",
          title: "Home",
          // A CSS comment opener in text is only text: the image after it shows.
          html: '<div class="hero"></div><p>Matches docs/*</p><img src="octant-asset:shot" alt="Home"><!-- <img src="octant-asset:hidden"> --><style>/* .x { background: url(octant-asset:hidden); } */</style>',
        },
      ],
      assets: [
        { assetId: "hero", source: { kind: "generated-image", imageId } },
        { assetId: "shot", source: { kind: "project-file", path: "screens/home.png" } },
        // Declared but named nowhere, so never shown and never shared.
        { assetId: "unused", source: { kind: "generated-image", imageId: unusedId } },
        // Named only inside comments, which are never drawn.
        { assetId: "hidden", source: { kind: "project-file", path: "private/plan.png" } },
      ],
    };
    const shared = exportStaticDocument({
      request: {
        ...request,
        consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
      },
      current: {
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          provenance: { ...current.definition.provenance, mode: "work" },
          blocks: [image("cover", imageId), image("gone", missingId), design],
        },
      },
      context,
      images: new Map([
        [canvasShareImageKey({ kind: "generated-image", imageId } as never), pixel],
        [
          canvasShareImageKey({ kind: "project-file", path: "screens/home.png" }),
          { ...pixel, sha256: "f".repeat(64) },
        ],
        [
          canvasShareImageKey({ kind: "generated-image", imageId: unusedId } as never),
          { ...pixel, sha256: "0".repeat(64) },
        ],
        [
          canvasShareImageKey({ kind: "project-file", path: "private/plan.png" }),
          { ...pixel, sha256: "1".repeat(64) },
        ],
      ]),
    });
    const document = decodeCanvasStaticExportDocument(shared.document);
    expect(document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    expect(document.images).toEqual([
      { imageRef: "image-1", ...pixel },
      { imageRef: "image-2", ...pixel, sha256: "f".repeat(64) },
    ]);
    expect(document.blocks[0]).toMatchObject({ kind: "image", imageRef: "image-1" });
    // An image the host could not resolve reads as its description.
    expect(document.blocks[1]).not.toHaveProperty("imageRef");
    // The same generated image shown again is the same share image.
    expect(document.blocks[2]).toMatchObject({
      kind: "design",
      assets: [
        { assetId: "hero", imageRef: "image-1" },
        { assetId: "shot", imageRef: "image-2" },
      ],
    });
    expect(JSON.stringify(document)).not.toContain(imageId);
    expect(JSON.stringify(document)).not.toContain("screens/home.png");
    expect(JSON.stringify(document)).not.toContain("0".repeat(64));
    expect(JSON.stringify(document)).not.toContain("1".repeat(64));
    expect(
      canvasShareImageSources({ blocks: [design] } as never).map((source) => source.kind),
    ).toEqual(["generated-image", "project-file"]);
  });

  it("carries an image block's kept screenshot as a share image and leads its caption with the badge and title", () => {
    const pixel = {
      mediaType: "image/png" as const,
      data: "iVBORw0KGgo=",
      byteLength: 8,
      sha256: "c".repeat(64),
    };
    const screenshot = {
      blockId: "workspace-dark",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      keptImage: { sha256: "c".repeat(64), byteLength: 8 },
      alt: "The full workspace in dark mode",
      title: "Full workspace (dark)",
      badge: { label: "P1", tone: "danger" },
      caption: "Toolbar pills break after late width-based insertion.",
    };
    const shared = exportStaticDocument({
      request,
      current: {
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          provenance: { ...current.definition.provenance, mode: "code" },
          blocks: [screenshot],
        },
      },
      context,
      images: new Map([
        [canvasShareImageKey({ kind: "kept-image", sha256: "c".repeat(64), byteLength: 8 }), pixel],
      ]),
    });
    const document = decodeCanvasStaticExportDocument(shared.document);
    expect(document.images).toEqual([{ imageRef: "image-1", ...pixel }]);
    expect(document.blocks[0]).toEqual({
      blockId: "workspace-dark",
      schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
      kind: "image",
      alt: "The full workspace in dark mode",
      caption: "[P1] Full workspace (dark): Toolbar pills break after late width-based insertion.",
      imageRef: "image-1",
    });
    // The digest names host storage, so it stays behind; the picture is the share's own image.
    expect(document.blocks[0]).not.toHaveProperty("keptImage");
  });

  it("shares a picture on a whiteboard as the image block it names, with the share's own image and no host id", () => {
    const imageId = "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a";
    const pixel = {
      mediaType: "image/png" as const,
      data: "iVBORw0KGgo=",
      byteLength: 8,
      sha256: "d".repeat(64),
    };
    const sketch = {
      blockId: "sketch",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      generatedImageId: imageId,
      alt: "A sketch of the sign-up screen",
    };
    const picture = {
      itemId: "screen",
      type: "image",
      imageBlockId: "sketch",
      x: 300,
      y: 20,
      width: 320,
      height: 200,
    };
    const board = {
      blockId: "flow",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "whiteboard",
      items: [{ itemId: "start", type: "note", text: "Open the app", x: 20, y: 20 }, picture],
    };
    const shared = exportStaticDocument({
      request,
      current: {
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          provenance: { ...current.definition.provenance, mode: "work" },
          blocks: [sketch, board],
        },
      },
      context,
      images: new Map([
        [canvasShareImageKey({ kind: "generated-image", imageId } as never), pixel],
      ]),
    });
    const document = decodeCanvasStaticExportDocument(shared.document);
    expect(document.images).toEqual([{ imageRef: "image-1", ...pixel }]);
    expect(document.blocks[0]).toMatchObject({ kind: "image", imageRef: "image-1" });
    const sharedBoard = document.blocks[1];
    if (sharedBoard?.kind !== "whiteboard") throw new Error("expected a whiteboard");
    expect(sharedBoard.items[1]).toEqual(picture);
    expect(JSON.stringify(document)).not.toContain(imageId);
  });

  it("shares a validated brand and richer diagram fields at the current share version, and leaves presenter notes and a captured page behind", () => {
    const captureId = "66666666-6666-4666-8666-666666666666";
    const design = {
      ...onboardingFlowExample,
      theme: "brand",
      brand: { "color-primary": "#1a73e8", "radius-card": "8px" },
      frames: [{ ...onboardingFlowExample.frames[0], notes: "Open with the demo." }],
      assets: [{ assetId: "shot", source: { kind: "browser-capture", captureId } }],
      components: [{ componentId: "chip", name: "Chip", html: '<span class="chip">New</span>' }],
    };
    const diagram = {
      blockId: "arch",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "diagram",
      nodes: [{ nodeId: "db", label: "Orders", icon: "database", detail: "Postgres" }],
      edges: [],
      groups: [
        { groupId: "region", label: "Region", nodeIds: [] },
        { groupId: "data", label: "Data", nodeIds: ["db"], parentGroupId: "region" },
      ],
    };
    const share = (blocks: ReadonlyArray<unknown>) =>
      exportStaticDocument({
        request: {
          ...request,
          consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
        },
        current: {
          ...current,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          definition: {
            ...current.definition,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            provenance: { ...current.definition.provenance, mode: "work" },
            blocks,
          },
        },
        context,
      });
    const receipt = share([design, diagram]);
    expect(receipt.document.schemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    expect(CANVAS_SHARE_SCHEMA_VERSION).toBe(39);
    expect(CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION).toBe(56);
    // A share names blocks up to the newest Canvas version it carries
    // anything of. Version 54 adds only a flow transition's motion, which
    // stays behind; version 57 names a Project's files, which every share
    // writes as their names alone; and version 58 is the Canvas's own setting
    // for how its agent edits, which no share carries. So a share still names
    // blocks up to version 56.
    expect(CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION).toBeLessThan(
      CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
    );
    expect(CANVAS_FILE_REFERENCES_SCHEMA_VERSION).toBe(CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION + 1);
    expect(CANVAS_SCHEMA_VERSION).toBe(CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION);
    // A design's instances leave as drawn, so its components stay behind.
    const { assets: _assets, components: _components, ...withoutAssets } = design;
    expect(receipt.document.blocks).toEqual([
      {
        ...withoutAssets,
        schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
        frames: [onboardingFlowExample.frames[0]],
      },
      { ...diagram, schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION },
    ]);
    expect(JSON.stringify(receipt.document)).not.toContain(captureId);
    expect(JSON.stringify(receipt.document)).not.toContain("Open with the demo.");
    expect(JSON.stringify(receipt.document)).not.toContain('class=\\"chip\\"');
  });

  it("shares the tables a running design reads and leaves its motion behind", () => {
    const sales = {
      blockId: "sales",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table",
      columns: [{ id: "month", label: "Month", type: "text" }],
      rows: [["May"]],
    };
    const teaser = {
      ...onboardingFlowExample,
      runsScript: true,
      motion: { seconds: 8 },
      data: [{ name: "sales", blockId: "sales" }],
    };
    const receipt = exportStaticDocument({
      request: {
        ...request,
        consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
      },
      current: {
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          provenance: { ...current.definition.provenance, mode: "work" },
          blocks: [sales, teaser],
        },
      },
      context,
    });
    const document = decodeCanvasStaticExportDocument(receipt.document);
    expect(document.blocks[1]).toMatchObject({
      kind: "design",
      runsScript: true,
      data: [{ name: "sales", blockId: "sales" }],
    });
    expect(document.blocks[1]).not.toHaveProperty("motion");
  });

  it("gives a running design the same rows from a share as in Octant, without a totals row", () => {
    const sheet = (blockId: string) => ({
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "spreadsheet",
      title: "Budget",
      sheets: [
        {
          sheetId: "plan",
          name: "Plan",
          columns: [
            { id: "item", label: "Item", type: "text" },
            { id: "amount", label: "Amount", type: "number", total: "sum" },
          ],
          rows: [
            { id: "r1", cells: ["Rent", 100] },
            { id: "r2", cells: ["Food", 200] },
          ],
        },
      ],
    });
    const calculator = {
      ...onboardingFlowExample,
      runsScript: true,
      data: [{ name: "budget", blockId: "budget" }],
    };
    const version = {
      ...current,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      definition: {
        ...current.definition,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        provenance: { ...current.definition.provenance, mode: "work" },
        blocks: [sheet("budget"), calculator, sheet("summary")],
      },
    };
    const receipt = exportStaticDocument({
      request: {
        ...request,
        consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
      },
      current: version,
      context,
    });
    const live = decodeCanvasVersion(version).definition.blocks;
    const liveDesign = live.find(
      (block): block is Extract<CanvasBlock, { readonly kind: "design" }> =>
        block.kind === "design",
    );
    const sharedDesign = receipt.document.blocks.find(
      (block): block is Extract<CanvasStaticExportBlock, { readonly kind: "design" }> =>
        block.kind === "design",
    );
    if (liveDesign === undefined || sharedDesign === undefined) {
      throw new Error("Expected the design in the artifact and in its share.");
    }
    const inOctant = canvasDesignPageData(liveDesign, live);
    expect(inOctant.sources.budget).toMatchObject({
      sheets: [
        {
          rows: [
            { item: "Rent", amount: 100 },
            { item: "Food", amount: 200 },
          ],
        },
      ],
    });
    expect(canvasSharedDesignPageData(sharedDesign, receipt.document.blocks)).toEqual(inOctant);
    const rowIds = (blocks: ReadonlyArray<{ readonly blockId: unknown }>, blockId: string) => {
      const block = blocks.find((candidate) => String(candidate.blockId) === blockId) as
        | {
            readonly blockId: unknown;
            readonly sheets: ReadonlyArray<{
              readonly rows: ReadonlyArray<{ readonly id: unknown }>;
            }>;
          }
        | undefined;
      return block?.sheets[0]?.rows.map((row) => String(row.id));
    };
    // A sheet no design reads still carries its totals as a last row.
    expect(rowIds(receipt.document.blocks, "summary")).toEqual(["r1", "r2", "totals"]);
    expect(rowIds(receipt.document.blocks, "budget")).toEqual(["r1", "r2"]);
    // A public link leaves the sheet the same way.
    const payload = buildCanvasPublicShareDocument({
      definition: decodeCanvasVersion(version).definition,
      publishedAt: "2026-10-20T10:00:00.000Z",
      markupAcknowledged: true,
    });
    expect(rowIds(payload.blocks, "budget")).toEqual(["r1", "r2"]);
    expect(rowIds(payload.blocks, "summary")).toEqual(["r1", "r2", "totals"]);
  });

  it("refuses a brand value that could load something, and never lets private notes block or leave with a share", () => {
    const share = (design: unknown) =>
      shareDenial(() =>
        exportStaticDocument({
          request: {
            ...request,
            consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
          },
          current: {
            ...current,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            definition: {
              ...current.definition,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              blocks: [design],
            },
          },
          context,
        }),
      );
    expect(
      share({
        ...onboardingFlowExample,
        theme: "brand",
        brand: { "color-primary": "url(https://example.test/a.png)" },
      }),
    ).toBe("unsafe-payload");
    const receipt = exportStaticDocument({
      request: {
        ...request,
        consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
      },
      current: {
        ...current,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        definition: {
          ...current.definition,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          blocks: [
            {
              ...onboardingFlowExample,
              frames: [
                {
                  ...onboardingFlowExample.frames[0],
                  notes: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
                },
              ],
            },
          ],
        },
      },
      context,
    });
    expect(JSON.stringify(receipt.document)).not.toContain("ghp_");
  });

  it("refuses an acknowledged design whose own id or frame id reads as a credential", () => {
    const share = (design: unknown) =>
      shareDenial(() =>
        exportStaticDocument({
          request: {
            ...request,
            consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
          },
          current: {
            ...current,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            definition: {
              ...current.definition,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              blocks: [design],
            },
          },
          context,
        }),
      );
    // An id is not markup, so the acknowledgement does not cover it.
    expect(
      share({ ...onboardingFlowExample, blockId: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" }),
    ).toBe("unsafe-payload");
    expect(
      share({
        ...onboardingFlowExample,
        frames: [
          {
            frameId: "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            title: "Welcome",
            html: "<p>Hello</p>",
          },
        ],
      }),
    ).toBe("unsafe-payload");
  });

  it("refuses an acknowledged design whose markup holds what reads as a credential", () => {
    const leaking = {
      ...onboardingFlowExample,
      frames: [
        {
          frameId: "welcome",
          title: "Welcome",
          html: "<p>Use ghp_abcdefghijklmnopqrstuvwxyz0123456789 to sign in.</p>",
        },
      ],
    };
    expect(
      shareDenial(() =>
        exportStaticDocument({
          request: {
            ...request,
            consent: { ...request.consent, acknowledgedMarkupSharedAsWritten: true },
          },
          current: {
            ...current,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            definition: {
              ...current.definition,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              blocks: [leaking],
            },
          },
          context,
        }),
      ),
    ).toBe("unsafe-payload");
  });

  it("excludes board comments from a static export by default", () => {
    const comment = decodeCanvasComment({
      commentId: "88888888-8888-4888-8888-888888888888",
      anchor: { kind: "block", blockId: "heading-1" },
      author: { kind: "local-user", actorId: ids.actor },
      body: "Keep this discussion local.",
      createdAt: "2026-08-04T11:30:00.000Z",
    });
    const commentBearingCurrent = {
      ...decodeCanvasVersion(current),
      comments: [comment],
    };
    expect(commentBearingCurrent.comments).toHaveLength(1);

    const document = buildCanvasStaticExportDocument({
      request: decodeCanvasStaticExportRequest(request),
      current: commentBearingCurrent,
      exportedAt: context.nowIso,
    });
    expect("comments" in document).toBe(false);
  });

  it("keeps local Canvas usable when sharing is disabled", () => {
    expect(() =>
      validateCanvasStaticExportRequest({
        request,
        current: current as never,
        context: { ...context, sharingEnabled: false },
      }),
    ).toThrowError(CanvasSharePolicyRejected);
    try {
      validateCanvasStaticExportRequest({
        request,
        current: current as never,
        context: { ...context, sharingEnabled: false },
      });
    } catch (error) {
      expect(error).toBeInstanceOf(CanvasSharePolicyRejected);
      expect((error as CanvasSharePolicyRejected).denialCode).toBe("sharing-disabled");
    }
  });

  it("rejects stale versions and secret-shaped block payloads", () => {
    expect(() =>
      exportStaticDocument({
        request: { ...request, expectedSequence: 1 },
        current,
        context,
      }),
    ).toThrowError(/stale/i);

    expect(() =>
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            blocks: [
              {
                blockId: "kv-1",
                schemaVersion: 1,
                kind: "key-value",
                entries: [{ key: "api_key", value: "sk-1234567890abcdef" }],
              },
            ],
          },
        },
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);
  });

  it("rejects credential-bearing URLs embedded in export fields", () => {
    expect(() =>
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            blocks: [
              {
                blockId: "link-1",
                schemaVersion: 1,
                kind: "link",
                label: "Signed artifact",
                href: "https://example.test/file?token=opaque-secret",
              },
            ],
          },
        },
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);

    try {
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            blocks: [
              {
                blockId: "link-2",
                schemaVersion: 1,
                kind: "link",
                label: "Signed artifact",
                href: "https://example.test/file?X-Amz-Signature=abc123&X-Amz-Credential=AKIA",
              },
            ],
          },
        },
        context,
      });
      throw new Error("expected credential-bearing signed URL rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(CanvasSharePolicyRejected);
      expect((error as CanvasSharePolicyRejected).denialCode).toBe("unsafe-payload");
    }
  });

  it("rejects broader credential shapes outside the sk-/Bearer/private-key subset", () => {
    for (const secret of [
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "sk-proj-abcdefghijklmnopqrstuvwxyz",
      "AKIAIOSFODNN7EXAMPLE",
      "Basic dXNlcjpwYXNzd29yZA==",
    ]) {
      expect(() =>
        exportStaticDocument({
          request,
          current: {
            ...current,
            definition: {
              ...current.definition,
              blocks: [
                {
                  blockId: "rich-1",
                  schemaVersion: 1,
                  kind: "rich-text",
                  text: `token ${secret}`,
                },
              ],
            },
          },
          context,
        }),
      ).toThrowError(CanvasSharePolicyRejected);
    }
  });

  it("rejects embedded credential-bearing URLs in prose and absolute host paths", () => {
    expect(() =>
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            blocks: [
              {
                blockId: "rich-url",
                schemaVersion: 1,
                kind: "rich-text",
                text: "Download from https://example.test/file?token=opaque-secret",
              },
            ],
          },
        },
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);

    expect(() =>
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            blocks: [
              {
                blockId: "file-1",
                schemaVersion: 1,
                kind: "file-reference",
                label: "Plan",
                sourceId: ids.source,
                detail: "/Volumes/Private/plan.md",
              },
            ],
          },
        },
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);
  });

  it("scans a long run of scheme letters in linear time and still finds a URL after it", () => {
    const rich = (text: string) => ({
      request,
      current: {
        ...current,
        definition: {
          ...current.definition,
          blocks: [{ blockId: "rich-long", schemaVersion: 1, kind: "rich-text" as const, text }],
        },
      },
      context,
    });
    const started = performance.now();
    expect(() => exportStaticDocument(rich("A".repeat(CANVAS_MAX_TEXT_LENGTH)))).not.toThrow();
    expect(performance.now() - started).toBeLessThan(500);
    expect(() =>
      exportStaticDocument(
        rich(`${"A".repeat(20_000)} see 1https://example.test/file?token=opaque-secret`),
      ),
    ).toThrowError(CanvasSharePolicyRejected);
  });

  it("requires authenticated local-user consent bound to the caller", () => {
    expect(() =>
      validateCanvasStaticExportRequest({
        request: {
          ...request,
          consent: {
            ...request.consent,
            acknowledgedBy: { kind: "system", actorId: ids.actor },
          },
        },
        current: current as never,
        context,
      }),
    ).toThrowError(/consent|local-user|malformed/i);

    expect(() =>
      validateCanvasStaticExportRequest({
        request: {
          ...request,
          consent: {
            ...request.consent,
            acknowledgedBy: {
              kind: "local-user",
              actorId: "99999999-9999-4999-8999-999999999999",
            },
          },
        },
        current: current as never,
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);
  });

  it("rejects secret-bearing model labels and non-http credential URLs", () => {
    expect(() =>
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            provenance: {
              ...current.definition.provenance,
              modelId: "sk-1234567890abcdef",
            },
          },
        },
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);

    expect(() =>
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            blocks: [
              {
                blockId: "rich-1",
                schemaVersion: 1,
                kind: "rich-text",
                text: "postgres://alice:password@db.example.com/app",
              },
            ],
          },
        },
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);
  });

  it("preserves optional operator notes on receipts", () => {
    const receipt = exportStaticDocument({
      request: { ...request, note: "Offline board pack for review" },
      current,
      context,
    });
    expect(receipt.note).toBe("Offline board pack for review");
  });

  it("rejects filesystem URLs and absolute host paths outside the old root allowlist", () => {
    expect(() =>
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            blocks: [
              {
                blockId: "rich-file",
                schemaVersion: 1,
                kind: "rich-text",
                text: "Open file:///etc/passwd",
              },
            ],
          },
        },
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);

    expect(() =>
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            blocks: [
              {
                blockId: "rich-path",
                schemaVersion: 1,
                kind: "rich-text",
                text: "Config at /Library/Preferences/com.example.plist",
              },
            ],
          },
        },
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);
  });

  it("rejects OAuth-style code and session query parameters in export payloads", () => {
    expect(() =>
      exportStaticDocument({
        request,
        current: {
          ...current,
          definition: {
            ...current.definition,
            blocks: [
              {
                blockId: "link-oauth",
                schemaVersion: 1,
                kind: "link",
                label: "Callback",
                href: "https://idp.example/callback?code=oauth-secret",
              },
            ],
          },
        },
        context,
      }),
    ).toThrowError(CanvasSharePolicyRejected);
  });
});

describe("Canvas share of tabs, columns, diagram styles, and the Gantt view", () => {
  const brief = decodeCanvasVersion({
    ...current,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    definition: {
      ...current.definition,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blocks: [...designBriefExample, launchGanttExample],
    },
  });

  it("round-trips the tabs, columns, every block they name, the styled diagrams, and the Gantt plan", () => {
    const receipt = exportStaticDocument({ request, current: brief, context });
    expect(receipt.document.schemaVersion).toBeGreaterThanOrEqual(
      CANVAS_SHARE_LAYOUT_GROUPS_SCHEMA_VERSION,
    );
    const decoded = decodeCanvasStaticExportDocument(JSON.parse(JSON.stringify(receipt.document)));
    // A share names each block at most the newest version share version 9 represents.
    expect(decoded.blocks).toEqual(
      [...designBriefExample, launchGanttExample].map((block) => ({
        ...block,
        schemaVersion: Math.min(block.schemaVersion, CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION),
      })),
    );
  });

  it("is refused by a decoder that declares the previous share version", () => {
    const receipt = exportStaticDocument({ request, current: brief, context });
    // The same diagram without its styles is one an older decoder reads...
    const plainLoop = receipt.document.blocks
      .filter((block) => block.blockId === "loop")
      .map((block) =>
        block.kind === "diagram"
          ? {
              ...block,
              schemaVersion: 14,
              edges: block.edges.map(({ style: _style, tone: _tone, ...edge }) => edge),
            }
          : block,
      );
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...receipt.document,
        schemaVersion: CANVAS_SHARE_LAYOUT_GROUPS_SCHEMA_VERSION - 1,
        blocks: plainLoop,
      }),
    ).not.toThrow();
    // ...but a styled diagram or a Gantt view alone is refused.
    for (const blockId of ["loop", "launch-plan"]) {
      expect(() =>
        decodeCanvasStaticExportDocument({
          ...receipt.document,
          schemaVersion: CANVAS_SHARE_LAYOUT_GROUPS_SCHEMA_VERSION - 1,
          blocks: receipt.document.blocks
            .filter((block) => block.blockId === blockId)
            .map((block) => ({ ...block, schemaVersion: 14 })),
        }),
      ).toThrow();
    }
    expect(() =>
      decodeCanvasStaticExportDocument({
        ...receipt.document,
        schemaVersion: CANVAS_SHARE_LAYOUT_GROUPS_SCHEMA_VERSION - 1,
      }),
    ).toThrow();
  });
});

describe("a public link's payload", () => {
  const atVersion = (blocks: ReadonlyArray<unknown>) =>
    decodeCanvasVersion({
      ...current,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      definition: {
        ...current.definition,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        provenance: { ...current.definition.provenance, mode: "work" },
        blocks,
      },
    });
  const publishedAt = "2026-10-20T10:00:00.000Z";

  it("is the filtered share document without host, Project, thread, Canvas, or source identity", () => {
    const payload = buildCanvasPublicShareDocument({
      definition: atVersion(current.definition.blocks).definition,
      publishedAt,
      markupAcknowledged: false,
    });
    const snapshot = buildCanvasStaticExportDocument({
      request: decodeCanvasStaticExportRequest(request),
      current: atVersion(current.definition.blocks),
      exportedAt: publishedAt,
    });
    expect(payload.blocks).toEqual(snapshot.blocks);
    const wire = JSON.stringify(payload);
    for (const id of [ids.canvas, ids.version, ids.project, ids.thread, ids.source, ids.provider]) {
      expect(wire).not.toContain(id);
    }
    expect(payload).not.toHaveProperty("provenance");
    expect(payload).not.toHaveProperty("sourceManifest");
  });

  it("carries a design's frames only with the acknowledgement, and never its declared images", () => {
    const design = {
      ...onboardingFlowExample,
      assets: [{ assetId: "shot", source: { kind: "project-file", path: "screens/home.png" } }],
    };
    expect(
      shareDenial(() =>
        buildCanvasPublicShareDocument({
          definition: atVersion([design]).definition,
          publishedAt,
          markupAcknowledged: false,
        }),
      ),
    ).toBe("consent-required");
    const payload = buildCanvasPublicShareDocument({
      definition: atVersion([design]).definition,
      publishedAt,
      markupAcknowledged: true,
    });
    expect(payload.blocks[0]).not.toHaveProperty("assets");
    expect(JSON.stringify(payload)).not.toContain("screens/home.png");
  });

  it("carries a running frame's JSX as plain script beside it when the host's transform is given", () => {
    const counter = {
      blockId: "counter",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Counter",
      size: "phone",
      runsScript: true,
      libraries: ["react"],
      frames: [
        {
          frameId: "start",
          title: "Start",
          html: '<div id="root"></div><script type="text/jsx">render(<b>1</b>);</script>',
        },
        { frameId: "plain", title: "Plain", html: "<p>Plain</p><script>go();</script>" },
        {
          frameId: "broken",
          title: "Broken",
          html: '<script type="text/jsx">broken(</script>',
        },
      ],
    };
    const transform = (source: string) =>
      source.includes("broken")
        ? ({ ok: false, message: "Unexpected token" } as const)
        : ({ ok: true, code: 'render(React.createElement("b", null, "1"));' } as const);
    const payload = buildCanvasPublicShareDocument({
      definition: atVersion([counter]).definition,
      publishedAt,
      markupAcknowledged: true,
      jsxTransform: transform,
    });
    expect(payload.shareSchemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    const shared = payload.blocks[0];
    if (shared?.kind !== "design") throw new Error("expected the design");
    const [start, plain, broken] = shared.frames;
    // The author's JSX leaves as written, and beside it the script it runs as.
    expect(start?.html).toContain('type="text/jsx"');
    expect(start?.runningHtml).toBe(
      '<div id="root"></div><script>render(React.createElement("b", null, "1"));</script>',
    );
    // A frame with no JSX, and JSX that does not transform, carry none.
    expect(plain).not.toHaveProperty("runningHtml");
    expect(broken).not.toHaveProperty("runningHtml");
    // Without the transform nothing is carried beside the JSX.
    const untransformed = buildCanvasPublicShareDocument({
      definition: atVersion([counter]).definition,
      publishedAt,
      markupAcknowledged: true,
    });
    const kept = untransformed.blocks[0];
    if (kept?.kind !== "design") throw new Error("expected the design");
    expect(kept.frames.some((frame) => frame.runningHtml !== undefined)).toBe(false);
  });

  it("refuses an action block", () => {
    const action = {
      blockId: "action-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "action",
      label: "Refresh",
      command: { command: "canvas.request-refresh" },
    };
    expect(
      shareDenial(() =>
        buildCanvasPublicShareDocument({
          definition: atVersion([action]).definition,
          publishedAt,
          markupAcknowledged: true,
        }),
      ),
    ).toBe("unsafe-payload");
  });

  it("takes its link-preview summary from the first reading text", () => {
    const payload = buildCanvasPublicShareDocument({
      definition: atVersion([
        ...current.definition.blocks,
        { blockId: "body", schemaVersion: 1, kind: "rich-text", text: "We **ship** on Friday." },
      ]).definition,
      publishedAt,
      markupAcknowledged: false,
    });
    expect(payload.summary).toBe("We ship on Friday.");
  });

  it("carries a map block cleanly in a public share document", () => {
    const map = {
      blockId: "route-map",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "map" as const,
      title: "Kyoto stops",
      markers: [
        { markerId: "m1", label: "Fushimi Inari", lat: 34.9671, lng: 135.7727, order: 1 },
        { markerId: "m2", label: "Kiyomizu-dera", lat: 34.9949, lng: 135.785, order: 2 },
      ],
      routes: [{ routeId: "r1", markerIds: ["m1", "m2"], style: "solid" as const }],
    };
    const payload = buildCanvasPublicShareDocument({
      definition: atVersion([map]).definition,
      publishedAt,
      markupAcknowledged: false,
    });
    // A share names a block at most at the newest version it carries.
    expect(payload.blocks).toEqual([
      {
        ...map,
        schemaVersion: Math.min(CANVAS_SCHEMA_VERSION, CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION),
      },
    ]);
  });

  it("leaves a sheet's rules, banding, and bars on the host and carries its totals as a row", () => {
    const sheet = {
      blockId: "budget",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "spreadsheet" as const,
      title: "Budget",
      sheets: [
        {
          sheetId: "plan",
          name: "Plan",
          columns: [
            {
              id: "team",
              label: "Team",
              type: "text" as const,
              validation: { kind: "list" as const, values: ["Design", "Platform"] },
            },
            { id: "cost", label: "Cost", type: "number" as const, total: "sum" as const },
          ],
          rows: [
            { id: "r1", cells: ["Design", 120] },
            { id: "totals", cells: ["Platform", 80] },
          ],
          banded: true,
          dataBars: [{ ruleId: "bars", range: "B1:B2" }],
        },
      ],
    };
    const payload = buildCanvasPublicShareDocument({
      definition: atVersion([sheet]).definition,
      publishedAt,
      markupAcknowledged: false,
    });
    expect(payload.blocks).toEqual([
      {
        ...sheet,
        schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
        sheets: [
          {
            sheetId: "plan",
            name: "Plan",
            columns: [
              { id: "team", label: "Team", type: "text" },
              { id: "cost", label: "Cost", type: "number" },
            ],
            rows: [
              { id: "r1", cells: ["Design", 120] },
              { id: "totals", cells: ["Platform", 80] },
              { id: "totals-2", cells: ["Total", 200] },
            ],
          },
        ],
      },
    ]);
  });

  it("carries a sheet's summaries as the tables the host computed and leaves its names behind", () => {
    const book = {
      blockId: "seats",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "spreadsheet" as const,
      title: "Seats",
      sheets: [
        {
          sheetId: "seats",
          name: "Seats",
          columns: [
            { id: "team", label: "Team", type: "text" as const },
            { id: "cost", label: "Cost", type: "number" as const, total: "sum" as const },
          ],
          rows: [
            { id: "r1", cells: ["North", 120] },
            { id: "r2", cells: ["South", 80] },
            // As the host stores it: computed, reading the name.
            { id: "r3", cells: ["North", { formula: "=SUM(Costs)/10", cached: 20 }] },
          ],
          summaries: [
            {
              summaryId: "by-team",
              groupBy: ["team"],
              values: [{ columnId: "cost", total: "sum" as const }],
            },
          ],
        },
      ],
      names: [{ name: "Costs", sheetId: "seats", range: "B1:B2" }],
    };
    const payload = buildCanvasPublicShareDocument({
      definition: atVersion([book]).definition,
      publishedAt,
      markupAcknowledged: false,
    });
    expect(payload.shareSchemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
    const [shared] = payload.blocks;
    expect(shared).not.toHaveProperty("names");
    expect(shared).toMatchObject({
      sheets: [
        {
          // The totals row joins the rows; the summary was computed before it.
          rows: [
            { id: "r1", cells: ["North", 120] },
            { id: "r2", cells: ["South", 80] },
            { id: "r3", cells: ["North", { formula: "=SUM(Costs)/10", cached: 20 }] },
            { id: "totals", cells: ["Total", 220] },
          ],
          summaries: [
            {
              summaryId: "by-team",
              title: "Cost by Team",
              columns: ["Team", "Total of Cost"],
              rows: [
                ["North", 140],
                ["South", 80],
              ],
              total: ["All rows", 220],
            },
          ],
        },
      ],
    });
  });

  it("carries a range of cells in its own format, which the share viewer reads its numbers in", () => {
    const book = {
      blockId: "costs",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "spreadsheet" as const,
      title: "Costs",
      sheets: [
        {
          sheetId: "costs",
          name: "Costs",
          columns: [
            { id: "item", label: "Item", type: "text" as const },
            { id: "cost", label: "Cost", type: "number" as const },
          ],
          rows: [
            { id: "r1", cells: ["Sketches", 120] },
            { id: "r2", cells: ["Share", 0.25] },
          ],
          cellFormats: [{ range: "B2", format: "percent" as const }],
        },
      ],
    };
    const payload = buildCanvasPublicShareDocument({
      definition: atVersion([book]).definition,
      publishedAt,
      markupAcknowledged: false,
    });
    expect(payload.blocks[0]).toMatchObject({
      sheets: [{ cellFormats: [{ range: "B2", format: "percent" }] }],
    });
  });

  it("starts a dashboard unfiltered and draws a chart's series together", () => {
    const sheet = {
      blockId: "orders",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "spreadsheet" as const,
      title: "Orders",
      sheets: [
        {
          sheetId: "q1",
          name: "Q1",
          columns: [
            { id: "month", label: "Month", type: "text" as const },
            { id: "north", label: "North", type: "number" as const },
            { id: "south", label: "South", type: "number" as const },
          ],
          rows: [{ id: "r1", cells: ["Jan", 3, 4] }],
        },
      ],
    };
    const chart = {
      blockId: "by-month",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart" as const,
      chartType: "line" as const,
      smallMultiples: true as const,
      series: [],
      sourceSheet: {
        blockId: "orders",
        sheetId: "q1",
        categoryRange: "A1:A1",
        series: [
          { label: "North", valueRange: "B1:B1" },
          { label: "South", valueRange: "C1:C1" },
        ],
      },
    };
    const board = {
      blockId: "board",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "dashboard" as const,
      title: "Orders",
      cells: [{ blockId: "by-month" }],
      filters: ["month"],
    };
    const payload = buildCanvasPublicShareDocument({
      definition: atVersion([sheet, chart, board]).definition,
      publishedAt,
      markupAcknowledged: false,
    });
    const shared = (blockId: string) =>
      payload.blocks.find((block) => String(block.blockId) === blockId);
    expect(shared("by-month")).not.toHaveProperty("smallMultiples");
    expect(shared("board")).not.toHaveProperty("filters");
    expect(shared("board")).toMatchObject({ cells: [{ blockId: "by-month" }] });

    // A snapshot's reader sets the filters in Octant, from what the host
    // worked out: the values, and which one each of the chart's points holds.
    const snapshot = buildCanvasStaticExportDocument({
      request: decodeCanvasStaticExportRequest(request),
      current: atVersion([sheet, chart, board]),
      exportedAt: publishedAt,
    });
    expect(snapshot.blocks.find((block) => String(block.blockId) === "board")).toMatchObject({
      filters: {
        filters: [{ label: "Month", values: ["Jan"] }],
        charts: [{ blockId: "by-month", points: [[0]] }],
      },
    });
  });

  it("carries the rows behind a metric or table to a snapshot, and none to a public link", () => {
    const sheet = {
      blockId: "orders",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "spreadsheet" as const,
      title: "Orders",
      sheets: [
        {
          sheetId: "q1",
          name: "Q1",
          columns: [
            { id: "month", label: "Month", type: "text" as const },
            { id: "north", label: "North", type: "number" as const },
          ],
          rows: [
            { id: "r1", cells: ["Jan", 3] },
            { id: "r2", cells: ["Feb", 5] },
          ],
        },
      ],
    };
    const metric = {
      blockId: "north-total",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric" as const,
      label: "North",
      value: 8,
      sourceSheet: { blockId: "orders", sheetId: "q1", range: "B1:B2", total: "sum" as const },
    };
    const table = {
      blockId: "months",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table" as const,
      columns: [
        { id: "month", label: "Month", type: "text" as const },
        { id: "north", label: "North", type: "number" as const },
      ],
      rows: [
        { id: "r1", cells: ["Jan", 3] },
        { id: "r2", cells: ["Feb", 5] },
      ],
      sourceSheet: { blockId: "orders", sheetId: "q1", range: "A1:B2" },
    };
    const rows = {
      sheetName: "Q1",
      columns: [
        { id: "month", label: "Month", type: "text" },
        { id: "north", label: "North", type: "number" },
      ],
      rows: [
        { rowNumber: 1, cells: ["Jan", 3] },
        { rowNumber: 2, cells: ["Feb", 5] },
      ],
    };
    const snapshot = buildCanvasStaticExportDocument({
      request: decodeCanvasStaticExportRequest(request),
      current: atVersion([sheet, metric, table]),
      exportedAt: publishedAt,
    });
    const inSnapshot = (blockId: string) =>
      snapshot.blocks.find((block) => String(block.blockId) === blockId);
    // The sheet's address stays behind; the rows leave as values.
    expect(inSnapshot("north-total")).not.toHaveProperty("sourceSheet");
    expect(inSnapshot("north-total")).toMatchObject({ value: 8, sheetRows: rows });
    expect(inSnapshot("months")).toMatchObject({
      rows: [
        ["Jan", 3],
        ["Feb", 5],
      ],
      sheetRows: rows,
    });
    // A table whose rows no longer match its range travels without them.
    const shortened = buildCanvasStaticExportDocument({
      request: decodeCanvasStaticExportRequest(request),
      current: atVersion([sheet, { ...table, rows: [{ id: "r1", cells: ["Jan", 3] }] }]),
      exportedAt: publishedAt,
    });
    expect(shortened.blocks.find((block) => String(block.blockId) === "months")).not.toHaveProperty(
      "sheetRows",
    );

    const payload = buildCanvasPublicShareDocument({
      definition: atVersion([sheet, metric, table]).definition,
      publishedAt,
      markupAcknowledged: false,
    });
    for (const block of payload.blocks) {
      expect(block).not.toHaveProperty("sheetRows");
      expect(block).not.toHaveProperty("sourceSheet");
    }
  });

  it("carries the Canvas's look when its design system names a scheme, and only then", () => {
    const look = {
      "color-scheme": "dark",
      "color-background": "#101014",
      "color-primary": "#7dd3fc",
      "font-heading": "Fraunces, serif",
    };
    const definition = atVersion([]).definition;
    const withLook = buildCanvasPublicShareDocument({
      definition: { ...definition, designSystem: { name: "Stage", brand: look } },
      publishedAt,
      markupAcknowledged: false,
    });
    expect(withLook.look).toEqual(look);
    const withoutScheme = buildCanvasPublicShareDocument({
      definition: {
        ...definition,
        designSystem: { name: "Brand", brand: { "color-primary": "#7dd3fc" } },
      },
      publishedAt,
      markupAcknowledged: false,
    });
    expect(withoutScheme.look).toBeUndefined();
    // A face the look declares stays on the host; its stacks fall back.
    const declared = buildCanvasPublicShareDocument({
      definition: {
        ...definition,
        designSystem: {
          name: "Stage",
          brand: { ...look, "font-body": "'Source Serif 4', Georgia, serif" },
          fonts: [{ family: "Source Serif 4", source: { kind: "google-font" } }],
        },
      },
      publishedAt,
      markupAcknowledged: false,
    });
    expect(declared.look?.["font-body"]).toBe("Georgia, serif");
    expect(() =>
      buildCanvasPublicShareDocument({
        definition: {
          ...definition,
          designSystem: {
            name: "Stage",
            brand: { ...look, "color-primary": "url(https://example.test/x)" },
          },
        },
        publishedAt,
        markupAcknowledged: false,
      }),
    ).toThrow();
  });
});

/** A chart as share version 11 carries it: its readings, without title or callouts. */
function withoutChartCallouts(block: {
  readonly kind: string;
  readonly schemaVersion: number;
}): Record<string, unknown> {
  // A metric's target, like a chart's callouts and readings, predates the
  // share service's last change, so it stays behind.
  if (block.kind === "metric") {
    const { target: _target, ...metric } = block as Record<string, unknown>;
    return metric;
  }
  if (block.kind !== "chart" || !("series" in block) || !Array.isArray(block.series)) {
    return block;
  }
  const {
    title: _title,
    subtitle: _subtitle,
    orientation: _orientation,
    scale: _scale,
    unit: _unit,
    referenceLines: _referenceLines,
    valueLabels: _valueLabels,
    ...chart
  } = block as Record<string, unknown>;
  return {
    ...chart,
    series: block.series.map((series: { readonly points: ReadonlyArray<object> }) => ({
      ...series,
      points: series.points.map((point) => {
        const { note: _note, emphasis: _emphasis, ...reading } = point as Record<string, unknown>;
        return reading;
      }),
    })),
  };
}
