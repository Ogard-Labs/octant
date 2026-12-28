import { describe, expect, it } from "vitest";
import {
  CANVAS_AGGREGATE_TYPE,
  CANVAS_CHOICE_SCHEMA_VERSION,
  CANVAS_CREATED,
  CANVAS_DASHBOARD_SCHEMA_VERSION,
  CANVAS_MAX_DASHBOARD_CELLS,
  CANVAS_MAX_DASHBOARD_COLUMNS,
  CANVAS_BAR_LIST_SCHEMA_VERSION,
  CANVAS_COMPARISON_MATRIX_SCHEMA_VERSION,
  CANVAS_DESIGN_ASSET_SCHEMA_VERSION,
  CANVAS_DESIGN_RUNNING_SCHEMA_VERSION,
  CANVAS_DESIGN_ASSETS_MAX_BYTES,
  CANVAS_DESIGN_DOCUMENT_SCHEMA_VERSION,
  CANVAS_MAX_DESIGN_ASSETS,
  CANVAS_MAX_DESIGN_MARKUP_LENGTH,
  CANVAS_DESIGN_SCHEMA_VERSION,
  CANVAS_DIAGRAM_KINDS_SCHEMA_VERSION,
  CANVAS_THREAD_OWNED_SCHEMA_VERSION,
  CANVAS_DECISION_FORM_SCHEMA_VERSION,
  CANVAS_DESIGN_SYSTEM_SCHEMA_VERSION,
  CANVAS_GENERATED_IMAGE_BLOCK_SCHEMA_VERSION,
  CANVAS_DESIGN_FIELDS_SCHEMA_VERSION,
  CANVAS_MAX_DESIGN_BRAND_TOKENS,
  CANVAS_MAX_DESIGN_NOTES_LENGTH,
  CANVAS_MAX_DIAGRAM_DETAIL_LENGTH,
  CANVAS_EVENT_NAMES,
  CANVAS_FLOW_CHARTS_SCHEMA_VERSION,
  CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH,
  CANVAS_MAX_FUNNEL_STAGES,
  CANVAS_MAX_RADAR_AXES,
  CANVAS_MAX_SANKEY_LINKS,
  CANVAS_MAX_SANKEY_NODES,
  CANVAS_MIN_RADAR_AXES,
  CANVAS_HEATMAP_SCHEMA_VERSION,
  CANVAS_MAX_BAR_LIST_ROWS,
  CANVAS_MAX_BLOCKS,
  CANVAS_MAX_DIAGRAM_EDGES,
  CANVAS_MAX_DIAGRAM_NODES,
  CANVAS_MAX_IMAGES,
  CANVAS_MAX_MATRIX_CRITERIA,
  CANVAS_MAX_MATRIX_NOTE_LENGTH,
  CANVAS_MAX_MATRIX_OPTIONS,
  CANVAS_MAX_MATRIX_WEIGHT,
  CANVAS_MAX_MATH_RUNS,
  CANVAS_MAX_MATH_SOURCE_LENGTH,
  CANVAS_MATH_SCHEMA_VERSION,
  CANVAS_MAX_MOCKUP_ANNOTATIONS,
  CANVAS_MAX_MOCKUP_NODES,
  CANVAS_MAX_MOCKUP_TABLE_COLUMNS,
  CANVAS_MAX_MOCKUP_VARIANTS,
  CANVAS_MOCKUP_CATALOG_SCHEMA_VERSION,
  CANVAS_MOCKUP_LEGACY_MAX_NODES,
  CANVAS_MAX_METRIC_SPARKLINE_POINTS,
  CANVAS_MAX_MINDMAP_NOTE_LENGTH,
  CANVAS_MAX_TABLE_ROWS,
  CANVAS_PRESENTATION_SCHEMA_VERSION,
  CANVAS_LOOKS_SCHEMA_VERSION,
  CANVAS_FINISHED_DOCUMENT_SCHEMA_VERSION,
  CANVAS_INLINE_REFERENCES_SCHEMA_VERSION,
  CANVAS_DECK_KIT_SCHEMA_VERSION,
  CANVAS_RUNNING_KIT_SCHEMA_VERSION,
  CANVAS_DESIGN_COMPONENTS_SCHEMA_VERSION,
  CANVAS_REACT_PROTOTYPES_SCHEMA_VERSION,
  CANVAS_WHITEBOARD_SCHEMA_VERSION,
  CANVAS_DESIGN_MOTION_SCHEMA_VERSION,
  CANVAS_DESIGN_DATA_SCHEMA_VERSION,
  CANVAS_CHANGE_CHARTS_SCHEMA_VERSION,
  CANVAS_CHART_STORY_SCHEMA_VERSION,
  CANVAS_MAX_CHART_STORY_STEPS,
  CANVAS_SHEET_SUMMARIES_SCHEMA_VERSION,
  CANVAS_WHITEBOARD_IMAGES_SCHEMA_VERSION,
  CANVAS_RUNNING_SLIDES_SCHEMA_VERSION,
  CANVAS_REVEAL_KIT_SCHEMA_VERSION,
  CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION,
  CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION,
  CANVAS_SHEET_READINGS_SCHEMA_VERSION,
  CANVAS_FILE_REFERENCES_SCHEMA_VERSION,
  CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION,
  canvasSpreadsheetNameIsValid,
  CANVAS_MAX_BULLET_BANDS,
  CANVAS_MAX_SLOPE_SERIES,
  CANVAS_MAX_WATERFALL_STEPS,
  CANVAS_MAP_SCHEMA_VERSION,
  CANVAS_REVIEW_READINGS_SCHEMA_VERSION,
  CANVAS_SCHEMA_VERSION,
  CANVAS_SHEET_TOOLS_SCHEMA_VERSION,
  CANVAS_DASHBOARD_TOOLS_SCHEMA_VERSION,
  CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION,
  CANVAS_TABLE_ROW_ID_SCHEMA_VERSION,
  CANVAS_LAYOUT_GROUPS_SCHEMA_VERSION,
  CANVAS_TREEMAP_SCHEMA_VERSION,
  CANVAS_VERSION_APPENDED,
  CanvasCreated,
  CanvasDefinition,
  CanvasVersion,
  CanvasVersionAppended,
  decodeCanvasBlock,
  decodeCanvasCreated,
  decodeCanvasDefinition,
  decodeCanvasSpreadsheetBlock,
  decodeCanvasDesignAssetMarks,
  decodeCanvasDesignAssetsOutcome,
  decodeCanvasVersionImagesRecorded,
  decodeCanvasDesignRunOutcome,
  decodeCanvasSourceManifestEntry,
  decodeCanvasVersion,
  decodeCanvasVersionAppended,
  canvasBrandScheme,
  canvasBrandUsesLookFields,
  canvasBlockUsesDeckKit,
  canvasImageBlockAssets,
  canvasImageBlockDrawsPicture,
  canvasTableRowCells,
  canvasTableRowId,
} from "./canvas";
import { CANVAS_INLINE_REFERENCE_HREF } from "./canvasInlineReference";

const ids = {
  canvas: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  block: "33333333-3333-4333-8333-333333333333",
  source: "44444444-4444-4444-8444-444444444444",
  project: "55555555-5555-4555-8555-555555555555",
  thread: "66666666-6666-4666-8666-666666666666",
  provider: "77777777-7777-4777-8777-777777777777",
  actor: "88888888-8888-4888-8888-888888888888",
} as const;

const provenance = {
  mode: "chat",
  hostId: "local",
  projectId: ids.project,
  threadId: ids.thread,
  actor: { kind: "local-user", actorId: ids.actor },
  providerInstanceId: ids.provider,
  modelId: "octant-test-model",
  createdAt: "2026-08-01T21:00:00.000Z",
} as const;

const source = {
  sourceId: ids.source,
  kind: "attachment",
  hostId: "local",
  projectId: ids.project,
  opaqueRef: "source-token-1",
  displayName: "notes.md",
} as const;

const heading = {
  blockId: ids.block,
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "heading",
  level: 1,
  text: "A bounded artifact",
} as const;

const definition = {
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Artifact contract fixture",
  provenance,
  sourceManifest: [source],
  blocks: [heading],
} as const;

describe("Canvas contracts", () => {
  it("round-trips a versioned definition with provenance and opaque sources", () => {
    expect(decodeCanvasDefinition(definition)).toEqual(definition);
  });

  it("round-trips an immutable Canvas version envelope", () => {
    const version = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: ids.canvas,
      versionId: ids.version,
      sequence: 1,
      definition,
      createdBy: provenance.actor,
      createdAt: "2026-08-01T21:00:01.000Z",
    } as const;
    expect(decodeCanvasVersion(version)).toEqual(version);
  });

  it("rejects unknown or malformed schema versions", () => {
    expect(() =>
      decodeCanvasDefinition({ ...definition, schemaVersion: CANVAS_SCHEMA_VERSION + 1 }),
    ).toThrow();
    expect(() => decodeCanvasDefinition({ ...definition, schemaVersion: "1" })).toThrow();
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        blocks: [{ ...heading, schemaVersion: CANVAS_SCHEMA_VERSION + 1 }],
      }),
    ).toThrow();
  });

  it("admits a Chat Canvas owned by its thread only from the version that declared it", () => {
    const threadOwned = {
      ...definition,
      provenance: { ...provenance, projectId: null },
      sourceManifest: [],
    } as const;
    expect(decodeCanvasDefinition(threadOwned)).toEqual(threadOwned);
    // A rolled-back runtime refuses it as a future version rather than
    // reading the missing Project as corruption.
    const older = CANVAS_THREAD_OWNED_SCHEMA_VERSION - 1;
    expect(() =>
      decodeCanvasDefinition({
        ...threadOwned,
        schemaVersion: older,
        blocks: [{ ...heading, schemaVersion: older }],
      }),
    ).toThrow();
    // Work and Code always have a Project to belong to.
    expect(() =>
      decodeCanvasDefinition({
        ...threadOwned,
        provenance: { ...threadOwned.provenance, mode: "work" },
      }),
    ).toThrow();
  });

  it("admits mockup blocks only under the version that declared them", () => {
    const mockup = {
      blockId: "mockup-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "mockup",
      device: "phone",
      title: "Settings",
      nodes: [{ nodeId: "screen", component: "window", label: "Settings" }],
    } as const;
    // A mockup carried by a document that declares an older version is a
    // rolled-back runtime's failure mode: the decode refuses it outright.
    expect(() =>
      decodeCanvasDefinition({ ...definition, schemaVersion: 2, blocks: [mockup] }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({ ...definition, schemaVersion: 1, blocks: [mockup] }),
    ).toThrow();
    expect(decodeCanvasDefinition({ ...definition, blocks: [mockup] })).toMatchObject({
      blocks: [mockup],
    });
    // Version 3 documents written before the presentation hint keep decoding,
    // and a version 4 document with a mockup still does too.
    expect(
      decodeCanvasDefinition({ ...definition, schemaVersion: 3, blocks: [mockup] }),
    ).toMatchObject({ blocks: [mockup] });
    expect(
      decodeCanvasDefinition({ ...definition, schemaVersion: 4, blocks: [mockup] }),
    ).toMatchObject({ blocks: [mockup] });
  });

  it("admits design blocks only under the version that declared them", () => {
    const design = {
      blockId: "design-1",
      schemaVersion: 9,
      kind: "design",
      title: "Checkout",
      size: "phone",
      frames: [{ frameId: "cart", title: "Cart", html: "<h1>Cart</h1>" }],
    } as const;
    expect(decodeCanvasDefinition({ ...definition, blocks: [design] })).toMatchObject({
      blocks: [design],
    });
    // A design arrived at version 9, after every earlier block kind and hint.
    for (const schemaVersion of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(() =>
        decodeCanvasDefinition({ ...definition, schemaVersion, blocks: [design] }),
      ).toThrow();
    }
    expect(() =>
      decodeCanvasDefinition({ ...definition, blocks: [{ ...design, frames: [] }] }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({ ...definition, blocks: [{ ...design, size: "watch" }] }),
    ).toThrow();
  });

  it("holds a whole app window in one frame and refuses a frame or stylesheet past 64 KiB", () => {
    const appWindow = {
      blockId: "window",
      schemaVersion: CANVAS_DESIGN_RUNNING_SCHEMA_VERSION,
      kind: "design",
      title: "Workspace window",
      size: "desktop",
      runsScript: true,
      frames: [{ frameId: "app", title: "App", html: "x".repeat(CANVAS_MAX_DESIGN_MARKUP_LENGTH) }],
    } as const;
    expect(CANVAS_MAX_DESIGN_MARKUP_LENGTH).toBe(65_536);
    expect(decodeCanvasDefinition({ ...definition, blocks: [appWindow] })).toMatchObject({
      blocks: [appWindow],
    });
    const over = "x".repeat(CANVAS_MAX_DESIGN_MARKUP_LENGTH + 1);
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        blocks: [{ ...appWindow, frames: [{ ...appWindow.frames[0], html: over }] }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({ ...definition, blocks: [{ ...appWindow, styles: over }] }),
    ).toThrow();
  });

  it("admits a design document and a theme only under the version that declared them", () => {
    const article = {
      blockId: "article",
      schemaVersion: CANVAS_DESIGN_DOCUMENT_SCHEMA_VERSION,
      kind: "design",
      title: "Release notes",
      size: "document",
      frames: [
        { frameId: "notes", title: "Notes", html: '<article class="oct-article"></article>' },
      ],
    } as const;
    const themedPhone = {
      ...article,
      blockId: "themed-phone",
      size: "phone",
      theme: "workspace",
    } as const;
    for (const block of [article, themedPhone, { ...article, theme: "none" } as const]) {
      expect(decodeCanvasDefinition({ ...definition, blocks: [block] })).toMatchObject({
        blocks: [block],
      });
      // An older runtime reads these as a document it cannot draw yet, not as
      // a phone design drawn without the theme it asked for.
      expect(() =>
        decodeCanvasDefinition({
          ...definition,
          schemaVersion: CANVAS_DASHBOARD_SCHEMA_VERSION,
          blocks: [{ ...block, schemaVersion: CANVAS_DASHBOARD_SCHEMA_VERSION }],
        }),
      ).toThrow();
    }
    // A version-15 phone design without a theme stays readable.
    const phone = { ...article, schemaVersion: 15, size: "phone" } as const;
    expect(
      decodeCanvasDefinition({ ...definition, schemaVersion: 15, blocks: [phone] }),
    ).toMatchObject({ blocks: [phone] });
    expect(() =>
      decodeCanvasDefinition({ ...definition, blocks: [{ ...article, theme: "sepia" }] }),
    ).toThrow();
    expect(CANVAS_DESIGN_DOCUMENT_SCHEMA_VERSION).toBe(16);
  });

  it("admits a design's declared assets only under the version that declared them", () => {
    const mockup = {
      blockId: "phone",
      schemaVersion: CANVAS_DESIGN_ASSET_SCHEMA_VERSION,
      kind: "design",
      title: "Onboarding",
      size: "phone",
      assets: [
        {
          assetId: "home-shot",
          source: { kind: "project-file", path: "screens/home.png" },
          description: "Home screen",
        },
        {
          assetId: "hero",
          source: { kind: "generated-image", imageId: "11111111-1111-4111-8111-111111111111" },
        },
      ],
      frames: [
        { frameId: "home", title: "Home", html: '<img src="octant-asset:home-shot" alt="">' },
      ],
    } as const;
    expect(decodeCanvasDefinition({ ...definition, blocks: [mockup] })).toMatchObject({
      blocks: [mockup],
    });
    // An older runtime reads a design that names assets as a newer document,
    // not as a phone design with broken images.
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: CANVAS_DESIGN_DOCUMENT_SCHEMA_VERSION,
        blocks: [{ ...mockup, schemaVersion: CANVAS_DESIGN_DOCUMENT_SCHEMA_VERSION }],
      }),
    ).toThrow();
    // The definition holds references, never bytes, and only the two sources.
    for (const source of [
      { kind: "project-file", path: "a.png", bytes: "iVBORw0KGgo=" },
      { kind: "url", url: "https://example.test/a.png" },
      { kind: "generated-image", imageId: "not-a-uuid" },
    ]) {
      expect(() =>
        decodeCanvasDefinition({
          ...definition,
          blocks: [{ ...mockup, assets: [{ assetId: "x", source }] }],
        }),
      ).toThrow();
    }
    for (const assetId of ["has space", "colon:id", "", "-leading"]) {
      expect(() =>
        decodeCanvasDefinition({
          ...definition,
          blocks: [
            { ...mockup, assets: [{ assetId, source: { kind: "project-file", path: "a.png" } }] },
          ],
        }),
      ).toThrow();
    }
    const tooMany = Array.from({ length: CANVAS_MAX_DESIGN_ASSETS + 1 }, (_, index) => ({
      assetId: `a${String(index)}`,
      source: { kind: "project-file", path: "a.png" },
    }));
    expect(() =>
      decodeCanvasDefinition({ ...definition, blocks: [{ ...mockup, assets: tooMany }] }),
    ).toThrow();
    expect(CANVAS_DESIGN_ASSET_SCHEMA_VERSION).toBe(17);
  });

  it("admits a running design only under the version that declared it", () => {
    const prototype = {
      blockId: "checkout",
      schemaVersion: CANVAS_DESIGN_RUNNING_SCHEMA_VERSION,
      kind: "design",
      title: "Checkout",
      size: "phone",
      runsScript: true,
      frames: [{ frameId: "cart", title: "Cart", html: "<button>Pay</button>" }],
    } as const;
    expect(decodeCanvasDefinition({ ...definition, blocks: [prototype] })).toMatchObject({
      blocks: [prototype],
    });
    // An older runtime reads a running design as a newer document, never as a
    // static design whose script it would silently drop.
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: CANVAS_DESIGN_ASSET_SCHEMA_VERSION,
        blocks: [{ ...prototype, schemaVersion: CANVAS_DESIGN_ASSET_SCHEMA_VERSION }],
      }),
    ).toThrow();
    // A static design says so by leaving the field out; there is no false.
    expect(() =>
      decodeCanvasDefinition({ ...definition, blocks: [{ ...prototype, runsScript: false }] }),
    ).toThrow();
    expect(CANVAS_DESIGN_RUNNING_SCHEMA_VERSION).toBe(18);
  });

  it("offers a running design's page only as a ticketed path on the host", () => {
    const ready = {
      kind: "ready",
      canvasId: "22222222-2222-4222-8222-222222222222",
      versionId: "33333333-3333-4333-8333-333333333333",
      blockId: "checkout",
      page: `/api/canvas/design-page?ticket=${"a".repeat(43)}`,
    };
    expect(decodeCanvasDesignRunOutcome(ready)).toEqual(ready);
    for (const page of [
      "https://example.test/api/canvas/design-page?ticket=" + "a".repeat(43),
      "/api/canvas/design-page?ticket=short",
      `/api/canvas/design-page?ticket=${"a".repeat(43)}&windowCapability=x`,
      `//example.test/api/canvas/design-page?ticket=${"a".repeat(43)}`,
    ]) {
      expect(() => decodeCanvasDesignRunOutcome({ ...ready, page })).toThrow();
    }
  });

  it("keeps one design's resolved images inside what a paired client's gateway forwards", () => {
    // Base64 grows bytes by a third; the remote gateway forwards 8 MiB.
    expect(Math.ceil(CANVAS_DESIGN_ASSETS_MAX_BYTES / 3) * 4 + 64 * 1024).toBeLessThan(
      8 * 1024 * 1024,
    );
    const outcome = {
      kind: "ready",
      canvasId: "22222222-2222-4222-8222-222222222222",
      versionId: "33333333-3333-4333-8333-333333333333",
      blockId: "phone",
      assets: [
        {
          assetId: "hero",
          status: "resolved",
          mediaType: "image/png",
          data: "iVBORw0KGgo=",
          mark: "unrecorded",
        },
        { assetId: "shot", status: "unavailable", reason: "changed" },
      ],
    };
    expect(decodeCanvasDesignAssetsOutcome(outcome)).toEqual(outcome);
    expect(decodeCanvasDesignAssetMarks("labelled")).toBe("labelled");
    expect(decodeCanvasDesignAssetMarks("recorded")).toBe("recorded");
    expect(() => decodeCanvasDesignAssetMarks("other")).toThrow();
    expect(() =>
      decodeCanvasDesignAssetsOutcome({
        ...outcome,
        assets: [{ assetId: "hero", status: "resolved", mediaType: "image/svg+xml", data: "" }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasDesignAssetsOutcome({
        ...outcome,
        assets: [
          {
            assetId: "hero",
            status: "resolved",
            mediaType: "image/png",
            data: "iVBORw0KGgo=",
            mark: "other",
          },
        ],
      }),
    ).toThrow();
  });

  it("decodes a version image digest record with hashes or unavailable entries and refuses image bytes", () => {
    const record = {
      canvasId: "22222222-2222-4222-8222-222222222222",
      versionId: "33333333-3333-4333-8333-333333333333",
      images: [
        {
          blockId: "phone",
          assetId: "shot",
          status: "recorded",
          sha256: "a".repeat(64),
        },
        {
          blockId: "phone",
          assetId: "missing",
          status: "unavailable",
        },
      ],
    };
    expect(decodeCanvasVersionImagesRecorded(record)).toEqual(record);
    expect(() => decodeCanvasVersionImagesRecorded({ ...record, images: [] })).toThrow();
    expect(() =>
      decodeCanvasVersionImagesRecorded({
        ...record,
        images: [{ blockId: "phone", assetId: "shot", status: "recorded", sha256: "not-hex" }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasVersionImagesRecorded({
        ...record,
        images: [
          {
            blockId: "phone",
            assetId: "shot",
            status: "recorded",
            sha256: "a".repeat(64),
            data: "iVBORw0KGgo=",
          },
        ],
      }),
    ).toThrow();
  });

  it("admits a thread presentation only under the version that declared it", () => {
    expect(
      decodeCanvasDefinition({ ...definition, schemaVersion: 4, presentation: "inline" }),
    ).toMatchObject({ presentation: "inline" });
    expect(() =>
      decodeCanvasDefinition({ ...definition, schemaVersion: 3, presentation: "inline" }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({ ...definition, schemaVersion: 4, presentation: "floating" }),
    ).toThrow();
  });

  it("rejects unknown blocks and executable or renderer-owned fields", () => {
    expect(() => decodeCanvasBlock({ ...heading, kind: "html" })).toThrow();
    expect(() => decodeCanvasBlock({ ...heading, html: "<script>alert(1)</script>" })).toThrow();
    expect(() => decodeCanvasBlock({ ...heading, css: "color: red" })).toThrow();
    expect(() => decodeCanvasBlock({ ...heading, onClick: "alert(1)" })).toThrow();
  });

  it("accepts the bounded first-party block catalog", () => {
    const blocks = [
      { ...heading },
      {
        blockId: "heading-2",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "rich-text",
        text: "A paragraph",
      },
      {
        blockId: "callout-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "callout",
        tone: "info",
        text: "Context",
      },
      {
        blockId: "link-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "link",
        label: "Octant",
        href: "https://octant.example/reports",
      },
      { blockId: "divider-1", schemaVersion: CANVAS_SCHEMA_VERSION, kind: "divider" },
      {
        blockId: "citation-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "citation",
        sourceId: ids.source,
        label: "Source",
        quote: "Bounded evidence",
      },
      {
        blockId: "metric-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "metric",
        label: "Requests",
        value: 42,
        unit: "count",
      },
      {
        blockId: "progress-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "progress",
        label: "Complete",
        value: 0.75,
      },
      {
        blockId: "status-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "status",
        label: "State",
        value: "Ready",
        tone: "success",
      },
      {
        blockId: "values-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "key-value",
        entries: [{ key: "Mode", value: "Chat" }],
      },
      {
        blockId: "table-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "table",
        columns: [{ id: "name", label: "Name", type: "text" }],
        rows: [["Octant"]],
      },
      {
        blockId: "chart-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "chart",
        chartType: "line",
        series: [{ seriesId: "requests", label: "Requests", points: [{ x: 1, y: 42 }] }],
      },
      {
        blockId: "timeline-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "timeline",
        items: [
          {
            itemId: "event-1",
            title: "Created",
            startAt: "2026-08-01T21:00:00.000Z",
          },
        ],
      },
      {
        blockId: "plan-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "plan",
        title: "Launch plan",
        view: "kanban",
        phases: [{ phaseId: "build", title: "Build" }],
        tasks: [
          {
            taskId: "api",
            phaseId: "build",
            title: "Ship the API",
            status: "doing",
            owner: { kind: "agent", label: "Codex" },
            estimate: "2d",
            notes: "Done when the contract tests pass.",
            dueAt: "2026-08-03T21:00:00.000Z",
          },
          {
            taskId: "docs",
            phaseId: "build",
            title: "Write the docs",
            status: "todo",
            dependsOn: ["api"],
          },
        ],
      },
      {
        blockId: "diagram-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "diagram",
        nodes: [
          { nodeId: "a", label: "A" },
          { nodeId: "b", label: "B" },
        ],
        edges: [{ edgeId: "a-b", source: "a", target: "b" }],
      },
      {
        blockId: "sequence-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "sequence",
        participants: [
          { participantId: "person", label: "Person" },
          { participantId: "auth", label: "Auth" },
        ],
        messages: [{ messageId: "submit", from: "person", to: "auth", label: "Sign in" }],
        activations: [
          {
            activationId: "auth-active",
            participantId: "auth",
            startMessageId: "submit",
            endMessageId: "submit",
          },
        ],
        notes: [{ noteId: "keep", text: "Credentials stay in the request" }],
      },
      {
        blockId: "state-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "state",
        states: [
          { stateId: "start", label: "Start", role: "initial" },
          { stateId: "paid", label: "Paid" },
          { stateId: "captured", label: "Captured", parentId: "paid" },
          { stateId: "closed", label: "Closed", role: "final" },
        ],
        transitions: [{ transitionId: "pay", source: "start", target: "paid", label: "pay" }],
      },
      {
        blockId: "code-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "code-excerpt",
        language: "typescript",
        code: "const safe = true;",
        sourceId: ids.source,
        startLine: 1,
        endLine: 1,
      },
      {
        blockId: "pseudo-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "pseudocode",
        code: "validate before render",
      },
      {
        blockId: "diff-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "diff",
        sourceId: ids.source,
        hunks: [
          {
            header: "@@ -1 +1 @@",
            lines: [{ kind: "context", text: "safe" }],
          },
        ],
      },
      {
        blockId: "source-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "source-reference",
        sourceId: ids.source,
        label: "Notes",
      },
      {
        blockId: "summary-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "summary",
        summaryKind: "test",
        title: "Checks",
        items: [{ label: "Contracts", value: "pass", status: "success" }],
      },
      {
        blockId: "artifact-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "artifact-reference",
        sourceId: ids.source,
        label: "Artifact",
      },
      {
        blockId: "file-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "file-reference",
        sourceId: ids.source,
        label: "File",
      },
      {
        blockId: "preview-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "preview-reference",
        sourceId: ids.source,
        label: "Preview",
      },
      {
        blockId: "browser-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "browser-reference",
        sourceId: ids.source,
        label: "Browser",
      },
      {
        blockId: "evidence-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "evidence-reference",
        sourceId: ids.source,
        label: "Evidence",
      },
      {
        blockId: "image-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "image",
        sourceId: ids.source,
        alt: "A bounded image",
      },
      {
        blockId: "mockup-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "mockup",
        device: "phone",
        title: "Settings",
        nodes: [
          { nodeId: "screen", component: "window", label: "Settings" },
          { nodeId: "save", component: "button", label: "Save", parentId: "screen" },
        ],
      },
      {
        blockId: "bar-list-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "bar-list",
        valueLabel: "Edits",
        format: "number",
        scale: "sequential",
        rows: [
          { label: "apps/web", value: 41, secondaryValue: 1189 },
          { label: "packages/domain", value: 33 },
        ],
      },
    ] as const;
    expect(decodeCanvasDefinition({ ...definition, blocks })).toMatchObject({ blocks });
  });

  it("rejects unsafe links and host paths in source entries", () => {
    expect(() =>
      decodeCanvasBlock({
        ...heading,
        kind: "link",
        label: "unsafe",
        href: "data:text/html,<script>alert(1)</script>",
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasSourceManifestEntry({ ...source, opaqueRef: "/Users/example/secret.txt" }),
    ).toThrow();
    expect(() =>
      decodeCanvasSourceManifestEntry({ ...source, displayName: "folder/secret.txt" }),
    ).toThrow();
  });

  it("keeps structural arrays bounded at the contract boundary", () => {
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        blocks: Array.from({ length: CANVAS_MAX_BLOCKS + 1 }, (_, index) => ({
          blockId: `divider-${index}`,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "divider",
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        blockId: "rows",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "table",
        columns: [{ id: "c", label: "C", type: "text" }],
        rows: Array.from({ length: CANVAS_MAX_TABLE_ROWS + 1 }, () => ["row"]),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        blockId: "diagram",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "diagram",
        nodes: Array.from({ length: CANVAS_MAX_DIAGRAM_NODES + 1 }, (_, index) => ({
          nodeId: `node-${index}`,
          label: "node",
        })),
        edges: [],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        blockId: "edges",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "diagram",
        nodes: [{ nodeId: "a", label: "A" }],
        edges: Array.from({ length: CANVAS_MAX_DIAGRAM_EDGES + 1 }, (_, index) => ({
          edgeId: `edge-${index}`,
          source: "a",
          target: "a",
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        blocks: Array.from({ length: CANVAS_MAX_IMAGES + 1 }, (_, index) => ({
          blockId: `image-${index}`,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "image",
          sourceId: ids.source,
          alt: "image",
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        blockId: "sequence",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "sequence",
        participants: Array.from({ length: CANVAS_MAX_DIAGRAM_NODES + 1 }, (_, index) => ({
          participantId: `person-${index}`,
          label: "Person",
        })),
        messages: [],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        blockId: "state",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "state",
        states: [{ stateId: "start", label: "Start" }],
        transitions: Array.from({ length: CANVAS_MAX_DIAGRAM_EDGES + 1 }, (_, index) => ({
          transitionId: `step-${index}`,
          source: "start",
          target: "start",
          label: "again",
        })),
      }),
    ).toThrow();
  });

  it("does not accept extra version or provenance fields", () => {
    expect(() => decodeCanvasDefinition({ ...definition, futureVersion: 2 })).toThrow();
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        provenance: { ...provenance, credential: "secret" },
      }),
    ).toThrow();
  });

  it("exports the schema as an Effect Schema for consumer composition", () => {
    expect(CanvasDefinition).toBeDefined();
    expect(CanvasVersion).toBeDefined();
  });
});

const versionFixture = (overrides: Record<string, unknown> = {}): CanvasVersion => {
  const version = {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: ids.canvas,
    versionId: ids.version,
    sequence: 1,
    definition,
    createdBy: provenance.actor,
    createdAt: "2026-08-01T21:00:01.000Z",
  } as const;
  return decodeCanvasVersion({ ...version, ...overrides });
};

describe("Canvas lifecycle event contracts", () => {
  it("round-trips a CanvasCreated event carrying the first immutable version", () => {
    const event = { canvasId: ids.canvas, version: versionFixture() };
    expect(decodeCanvasCreated(event)).toEqual(event);
  });

  it("round-trips a CanvasVersionAppended event carrying a later immutable version", () => {
    const appended = versionFixture({
      versionId: "33333333-3333-4333-8333-333333333333",
      sequence: 2,
      createdAt: "2026-08-01T21:00:02.000Z",
    });
    const event = { canvasId: ids.canvas, version: appended };
    expect(decodeCanvasVersionAppended(event)).toEqual(event);
  });

  it("rejects excess fields on lifecycle event payloads", () => {
    expect(() =>
      decodeCanvasCreated({ canvasId: ids.canvas, version: versionFixture(), secret: "x" }),
    ).toThrow();
    expect(() =>
      decodeCanvasVersionAppended({ canvasId: ids.canvas, version: versionFixture(), extra: 1 }),
    ).toThrow();
  });

  it("decodes a lifecycle event whose canvasId differs from the version envelope (cross-field validation is a domain concern)", () => {
    const mismatched = versionFixture({
      canvasId: "99999999-9999-4999-8999-999999999999",
    });
    expect(decodeCanvasCreated({ canvasId: ids.canvas, version: mismatched }).canvasId).toBe(
      ids.canvas,
    );
    expect(
      decodeCanvasVersionAppended({ canvasId: ids.canvas, version: mismatched }).canvasId,
    ).toBe(ids.canvas);
  });

  it("exports the Canvas aggregate type and ordered event names", () => {
    expect(CANVAS_AGGREGATE_TYPE).toBe("canvas");
    expect(CANVAS_EVENT_NAMES).toEqual([CANVAS_CREATED, CANVAS_VERSION_APPENDED]);
    expect(CanvasCreated).toBeDefined();
    expect(CanvasVersionAppended).toBeDefined();
  });
});

function chartBlock(
  chartType: string,
  series: ReadonlyArray<Record<string, unknown>>,
): Record<string, unknown> {
  return {
    blockId: "chart-shape",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "chart",
    chartType,
    series,
  };
}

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

describe("chart series shape", () => {
  it("accepts a pie, a donut, stacked and grouped bars, and a bar and line chart", () => {
    expect(
      decodeCanvasBlock(
        chartBlock("pie", [
          {
            seriesId: "share",
            label: "Share",
            points: [
              { x: "Product", y: 42 },
              { x: "Services", y: 28 },
            ],
          },
        ]),
      ).kind,
    ).toBe("chart");
    expect(
      decodeCanvasBlock(
        chartBlock("donut", [
          {
            seriesId: "cost",
            label: "Cost",
            points: [
              { x: "Compute", y: 12 },
              { x: "Storage", y: 4 },
            ],
          },
        ]),
      ),
    ).toMatchObject({ chartType: "donut" });
    expect(
      decodeCanvasBlock(
        chartBlock("stacked-bar", [
          quarters("product", [10, 14, 12]),
          quarters("services", [6, 8, 9]),
        ]),
      ),
    ).toMatchObject({ chartType: "stacked-bar" });
    expect(
      decodeCanvasBlock(
        chartBlock("grouped-bar", [
          quarters("product", [10, 14, 12]),
          quarters("services", [6, 8, 9]),
        ]),
      ),
    ).toMatchObject({ chartType: "grouped-bar" });
    expect(
      decodeCanvasBlock(
        chartBlock("bar-line", [
          quarters("revenue", [40, 52, 48], "bar"),
          quarters("margin", [12, 15, 11], "line"),
        ]),
      ),
    ).toMatchObject({
      chartType: "bar-line",
      series: [expect.objectContaining({ mark: "bar" }), expect.objectContaining({ mark: "line" })],
    });
  });

  it("rejects a pie or donut whose series are not one list of labeled non-negative slices", () => {
    expect(() =>
      decodeCanvasBlock(
        chartBlock("pie", [
          { seriesId: "a", label: "A", points: [{ x: "Product", y: 1 }] },
          { seriesId: "b", label: "B", points: [{ x: "Services", y: 1 }] },
        ]),
      ),
    ).toThrow(/Chart series do not match/);
    expect(() =>
      decodeCanvasBlock(
        chartBlock("donut", [{ seriesId: "a", label: "A", points: [{ x: 1, y: 4 }] }]),
      ),
    ).toThrow(/Chart series do not match/);
    expect(() =>
      decodeCanvasBlock(
        chartBlock("pie", [{ seriesId: "a", label: "A", points: [{ x: "Product", y: -1 }] }]),
      ),
    ).toThrow(/Chart series do not match/);
    expect(() =>
      decodeCanvasBlock(
        chartBlock("pie", [
          {
            seriesId: "a",
            label: "A",
            points: [
              { x: "Product", y: 1 },
              { x: "Product", y: 2 },
            ],
          },
        ]),
      ),
    ).toThrow(/Chart series do not match/);
  });

  it("rejects stacked or grouped bars whose series do not share categories", () => {
    expect(() =>
      decodeCanvasBlock(chartBlock("stacked-bar", [quarters("only", [1, 2, 3])])),
    ).toThrow(/Chart series do not match/);
    expect(() =>
      decodeCanvasBlock(
        chartBlock("grouped-bar", [
          quarters("product", [1, 2, 3]),
          {
            seriesId: "services",
            label: "services",
            points: [
              { x: "Q2", y: 1 },
              { x: "Q1", y: 2 },
              { x: "Q3", y: 3 },
            ],
          },
        ]),
      ),
    ).toThrow(/Chart series do not match/);
    expect(() =>
      decodeCanvasBlock(
        chartBlock("stacked-bar", [
          quarters("product", [1, 2, 3]),
          quarters("services", [1, -2, 3]),
        ]),
      ),
    ).toThrow(/Chart series do not match/);
  });

  it("rejects a bar and line chart that does not name both marks on shared categories", () => {
    expect(() =>
      decodeCanvasBlock(
        chartBlock("bar-line", [quarters("revenue", [1, 2, 3]), quarters("margin", [1, 2, 3])]),
      ),
    ).toThrow(/Chart series do not match/);
    expect(() =>
      decodeCanvasBlock(
        chartBlock("bar-line", [
          quarters("revenue", [1, 2, 3], "bar"),
          quarters("orders", [1, 2, 3], "bar"),
        ]),
      ),
    ).toThrow(/Chart series do not match/);
    expect(() =>
      decodeCanvasBlock(chartBlock("line", [quarters("requests", [1, 2, 3], "line")])),
    ).toThrow(/Chart series do not match/);
  });
});

describe("canvas number formats", () => {
  it("accepts an optional number format on a chart, a metric, and a table column", () => {
    const chart = decodeCanvasBlock({
      blockId: "chart-format",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "line",
      format: "compact",
      series: [quarters("requests", [1, 2, 3])],
    });
    expect(chart).toMatchObject({ format: "compact" });

    const metric = decodeCanvasBlock({
      blockId: "metric-format",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label: "Requests",
      value: 1_360_000,
      format: "compact",
    });
    expect(metric).toMatchObject({ format: "compact" });

    const table = decodeCanvasBlock({
      blockId: "table-format",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table",
      columns: [{ id: "size", label: "Size", type: "number", format: "bytes" }],
      rows: [[1536]],
    });
    expect(table).toMatchObject({ columns: [{ format: "bytes" }] });
  });

  it("leaves the format absent when an author does not name one", () => {
    const chart = decodeCanvasBlock({
      blockId: "chart-plain",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "line",
      series: [quarters("requests", [1, 2, 3])],
    });
    expect(chart).not.toHaveProperty("format");
  });

  it("rejects a number format outside the closed set", () => {
    expect(() =>
      decodeCanvasBlock({
        blockId: "bad-format",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "metric",
        label: "Requests",
        value: 1,
        format: "currency",
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        blockId: "bad-column-format",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "table",
        columns: [{ id: "size", label: "Size", type: "number", format: "USD" }],
        rows: [[1]],
      }),
    ).toThrow();
  });
});

describe("canvas table column displays", () => {
  it("accepts an optional display on a table column and leaves it absent otherwise", () => {
    const block = decodeCanvasBlock({
      blockId: "table-display",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table",
      columns: [
        { id: "asset", label: "Asset", type: "text" },
        { id: "requests", label: "Requests", type: "number", display: "bar" },
        { id: "errors", label: "Errors", type: "number", display: "heat" },
        { id: "state", label: "State", type: "text", display: "status" },
      ],
      rows: [["bundle.js", 1200, 3, "Ready"]],
    });

    expect(block).toMatchObject({
      columns: [{}, { display: "bar" }, { display: "heat" }, { display: "status" }],
    });
    const columns = (block as { readonly columns: ReadonlyArray<Record<string, unknown>> }).columns;
    expect(columns[0]).not.toHaveProperty("display");
  });

  it("rejects a display outside the closed set", () => {
    expect(() =>
      decodeCanvasBlock({
        blockId: "bad-column-display",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "table",
        columns: [{ id: "requests", label: "Requests", type: "number", display: "sparkline" }],
        rows: [[1]],
      }),
    ).toThrow();
  });
});

describe("treemap blocks", () => {
  const treemap = {
    blockId: "repository-map",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "treemap",
    measures: [
      { measureId: "loc", label: "Lines of code", format: "compact" },
      { measureId: "edits60", label: "Edits (60 days)" },
    ],
    sizeBy: "loc",
    colorBy: "edits60",
    colorScale: "sequential",
    startNodeId: "packages",
    nodes: [
      { nodeId: "octant", label: "octant" },
      { nodeId: "packages", label: "packages", parentId: "octant" },
      {
        nodeId: "domain",
        label: "domain",
        parentId: "packages",
        sourceId: ids.source,
        values: { loc: 52_100, edits60: 61 },
      },
    ],
  };

  it("decodes a hierarchy with measures, a size, a colour, and a start node", () => {
    const block = decodeCanvasBlock(treemap);

    expect(block).toMatchObject({
      kind: "treemap",
      sizeBy: "loc",
      colorBy: "edits60",
      colorScale: "sequential",
      startNodeId: "packages",
    });
  });

  it("admits a treemap only under the version that declared it", () => {
    // A treemap arrived at version 5: both the mockup-era v3 bound and the
    // presentation-era v4 bound refuse it as a declared future version.
    expect(() =>
      decodeCanvasDefinition({ ...definition, schemaVersion: 3, blocks: [treemap] }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({ ...definition, schemaVersion: 4, blocks: [treemap] }),
    ).toThrow();
    expect(decodeCanvasDefinition({ ...definition, blocks: [treemap] })).toMatchObject({
      blocks: [treemap],
    });
  });

  it("rejects a long label, an unknown scale, and executable fields", () => {
    expect(() =>
      decodeCanvasBlock({ ...treemap, nodes: [{ nodeId: "root", label: "x".repeat(121) }] }),
    ).toThrow();
    expect(() => decodeCanvasBlock({ ...treemap, colorScale: "rainbow" })).toThrow();
    expect(() => decodeCanvasBlock({ ...treemap, onClick: "alert(1)" })).toThrow();
  });
});

describe("heatmap blocks", () => {
  const matrix = {
    blockId: "commits-by-hour",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "heatmap",
    layout: "matrix",
    valueLabel: "Commits",
    format: "number",
    scale: "sequential",
    rows: [
      { rowId: "mon", label: "Mon" },
      { rowId: "tue", label: "Tue" },
    ],
    columns: [
      { columnId: "h09", label: "09" },
      { columnId: "h10", label: "10" },
    ],
    cells: [
      { rowId: "mon", columnId: "h09", value: 3 },
      { rowId: "tue", columnId: "h10", value: 6, note: "After the review" },
    ],
  };
  const calendar = {
    blockId: "test-failures",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "heatmap",
    layout: "calendar",
    valueLabel: "Test failures",
    scale: "diverging",
    days: [
      { date: "2026-09-01", value: 0 },
      { date: "2026-09-02", value: 2 },
    ],
  };

  it("decodes a matrix with rows, columns, and a cell per coordinate", () => {
    const block = decodeCanvasBlock(matrix);

    expect(block).toMatchObject({
      kind: "heatmap",
      layout: "matrix",
      valueLabel: "Commits",
      scale: "sequential",
    });
  });

  it("decodes a calendar with one reading per date", () => {
    const block = decodeCanvasBlock(calendar);

    expect(block).toMatchObject({ kind: "heatmap", layout: "calendar", scale: "diverging" });
  });

  it("admits a heatmap only under the version that declared it", () => {
    // A heatmap arrived at version 6: a document declaring the presentation-era
    // v4 bound or the treemap-era v5 bound refuses it as a declared future
    // version.
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: 4,
        blocks: [matrix],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: CANVAS_TREEMAP_SCHEMA_VERSION,
        blocks: [matrix],
      }),
    ).toThrow();
    expect(
      decodeCanvasDefinition({
        ...definition,
        blocks: [calendar],
      }),
    ).toMatchObject({ blocks: [calendar] });
  });

  it("rejects an unknown layout or scale, a bad date, an over-long note, and executable fields", () => {
    expect(() => decodeCanvasBlock({ ...matrix, layout: "spiral" })).toThrow();
    expect(() => decodeCanvasBlock({ ...matrix, scale: "rainbow" })).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...calendar, days: [{ date: "2026-02-30", value: 1 }] }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...matrix,
        cells: [{ rowId: "mon", columnId: "h09", value: 1, note: "x".repeat(121) }],
      }),
    ).toThrow();
    expect(() => decodeCanvasBlock({ ...matrix, onClick: "alert(1)" })).toThrow();
  });
});

describe("bar list blocks", () => {
  const barList = {
    blockId: "hottest-files",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "bar-list",
    valueLabel: "Edits",
    secondaryLabel: "Lines",
    format: "number",
    scale: "sequential",
    rows: [
      { label: "apps/web/src/canvas/blocks/ChartBlock.tsx", value: 41, secondaryValue: 1189 },
      { label: "packages/domain/src", value: 33 },
    ],
  };

  it("decodes a ranking of labeled rows with a value and an optional second value", () => {
    const block = decodeCanvasBlock(barList);

    expect(block).toMatchObject({
      kind: "bar-list",
      valueLabel: "Edits",
      scale: "sequential",
      rows: [
        { label: "apps/web/src/canvas/blocks/ChartBlock.tsx", value: 41, secondaryValue: 1189 },
        { label: "packages/domain/src", value: 33 },
      ],
    });
  });

  it("admits a bar list only under the version that declared it", () => {
    // A bar list arrived at version 7: a treemap-era v5 document and a
    // heatmap-era v6 document refuse it as a declared future version.
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: CANVAS_TREEMAP_SCHEMA_VERSION,
        blocks: [barList],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: CANVAS_HEATMAP_SCHEMA_VERSION,
        blocks: [barList],
      }),
    ).toThrow();
    expect(decodeCanvasDefinition({ ...definition, blocks: [barList] })).toMatchObject({
      blocks: [barList],
    });
  });

  it("rejects an unknown scale, an empty ranking, an over-long list, and executable fields", () => {
    expect(() => decodeCanvasBlock({ ...barList, scale: "rainbow" })).toThrow();
    expect(() => decodeCanvasBlock({ ...barList, rows: [] })).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...barList,
        rows: Array.from({ length: CANVAS_MAX_BAR_LIST_ROWS + 1 }, (_value, index) => ({
          label: `row-${String(index)}`,
          value: index,
        })),
      }),
    ).toThrow();
    expect(() => decodeCanvasBlock({ ...barList, onClick: "alert(1)" })).toThrow();
  });

  it("keeps the bar-list floor ahead of every earlier version", () => {
    expect(CANVAS_BAR_LIST_SCHEMA_VERSION).toBeGreaterThan(CANVAS_HEATMAP_SCHEMA_VERSION);
    expect(CANVAS_BAR_LIST_SCHEMA_VERSION).toBeLessThan(CANVAS_SCHEMA_VERSION);
  });
});

describe("comparison matrix blocks", () => {
  const matrix = {
    blockId: "state-store",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "comparison-matrix",
    options: [
      { optionId: "sqlite", label: "SQLite", detail: "one file per host" },
      { optionId: "postgres", label: "Postgres" },
    ],
    criteria: [
      { criterionId: "ops", label: "Operational cost", weight: 3, prefer: "lower" },
      { criterionId: "offline", label: "Works offline", weight: 2 },
      { criterionId: "licence", label: "Licence" },
    ],
    cells: [
      { criterionId: "ops", optionId: "sqlite", score: 1, note: "no server to run" },
      { criterionId: "ops", optionId: "postgres", score: 4 },
      { criterionId: "offline", optionId: "sqlite", glyph: "yes" },
      { criterionId: "offline", optionId: "postgres", glyph: "partial" },
      { criterionId: "licence", optionId: "sqlite", text: "Public domain" },
    ],
    scoreRange: { min: 1, max: 5 },
    recommendedOptionId: "sqlite",
    recommendation: "A local-first host has no server to run.",
  };

  it("decodes options, weighted criteria, and a score, text, or glyph in each cell", () => {
    const block = decodeCanvasBlock(matrix);
    expect(block).toMatchObject(matrix);
  });

  it("admits a comparison matrix only under the version that declared it", () => {
    for (const earlier of [CANVAS_DESIGN_SCHEMA_VERSION, CANVAS_BAR_LIST_SCHEMA_VERSION]) {
      expect(() =>
        decodeCanvasDefinition({ ...definition, schemaVersion: earlier, blocks: [matrix] }),
      ).toThrow();
    }
    expect(decodeCanvasDefinition({ ...definition, blocks: [matrix] })).toMatchObject({
      blocks: [matrix],
    });
    expect(CANVAS_COMPARISON_MATRIX_SCHEMA_VERSION).toBe(10);
  });

  it("refuses a cell that carries two readings or none", () => {
    expect(() =>
      decodeCanvasBlock({
        ...matrix,
        cells: [{ criterionId: "ops", optionId: "sqlite", score: 1, glyph: "yes" }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...matrix, cells: [{ criterionId: "ops", optionId: "sqlite" }] }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...matrix,
        cells: [{ criterionId: "ops", optionId: "sqlite", glyph: "maybe" }],
      }),
    ).toThrow();
  });

  it("refuses a weight past its bound, an inverted score range, and an unknown preference", () => {
    expect(() =>
      decodeCanvasBlock({
        ...matrix,
        criteria: [{ criterionId: "ops", label: "Ops", weight: CANVAS_MAX_MATRIX_WEIGHT + 1 }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...matrix,
        criteria: [{ criterionId: "ops", label: "Ops", weight: -1 }],
      }),
    ).toThrow();
    expect(() => decodeCanvasBlock({ ...matrix, scoreRange: { min: 5, max: 1 } })).toThrow();
    expect(() => decodeCanvasBlock({ ...matrix, scoreRange: { min: 3, max: 3 } })).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...matrix,
        criteria: [{ criterionId: "ops", label: "Ops", prefer: "middle" }],
      }),
    ).toThrow();
  });

  it("refuses an empty or oversized grid, a long note, and executable fields", () => {
    expect(() => decodeCanvasBlock({ ...matrix, options: [] })).toThrow();
    expect(() => decodeCanvasBlock({ ...matrix, criteria: [] })).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...matrix,
        options: Array.from({ length: CANVAS_MAX_MATRIX_OPTIONS + 1 }, (_value, index) => ({
          optionId: `option-${String(index)}`,
          label: `Option ${String(index)}`,
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...matrix,
        criteria: Array.from({ length: CANVAS_MAX_MATRIX_CRITERIA + 1 }, (_value, index) => ({
          criterionId: `criterion-${String(index)}`,
          label: `Criterion ${String(index)}`,
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...matrix,
        cells: [
          {
            criterionId: "ops",
            optionId: "sqlite",
            score: 1,
            note: "x".repeat(CANVAS_MAX_MATRIX_NOTE_LENGTH + 1),
          },
        ],
      }),
    ).toThrow();
    expect(() => decodeCanvasBlock({ ...matrix, html: "<b>x</b>" })).toThrow();
    expect(() => decodeCanvasBlock({ ...matrix, onClick: "alert(1)" })).toThrow();
  });
});

describe("math blocks", () => {
  const display = {
    blockId: "bayes",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "math",
    layout: "display",
    source: "P(A \\mid B) = \\frac{P(B \\mid A)\\,P(A)}{P(B)}",
    caption: "Bayes' theorem",
  };
  const inline = {
    blockId: "area",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "math",
    layout: "inline",
    runs: [
      { text: "A circle of radius " },
      { math: "r" },
      { text: " covers " },
      { math: "\\pi r^2" },
    ],
  };

  it("decodes a display formula with a caption and a paragraph of prose and formula runs", () => {
    expect(decodeCanvasBlock(display)).toMatchObject(display);
    // Prose keeps the spaces that separate it from the formula beside it.
    expect(decodeCanvasBlock(inline)).toMatchObject(inline);
  });

  it("admits math only under the version that declared it", () => {
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: CANVAS_COMPARISON_MATRIX_SCHEMA_VERSION,
        blocks: [display],
      }),
    ).toThrow();
    expect(decodeCanvasDefinition({ ...definition, blocks: [display, inline] })).toMatchObject({
      blocks: [display, inline],
    });
    expect(CANVAS_MATH_SCHEMA_VERSION).toBe(11);
  });

  it("refuses a run that is both prose and a formula, or neither, and a blank prose run", () => {
    expect(() => decodeCanvasBlock({ ...inline, runs: [{ text: "x", math: "x" }] })).toThrow();
    expect(() => decodeCanvasBlock({ ...inline, runs: [{}] })).toThrow();
    expect(() => decodeCanvasBlock({ ...inline, runs: [{ text: "   " }] })).toThrow();
    expect(() => decodeCanvasBlock({ ...inline, runs: [] })).toThrow();
    // A display formula has a source, not runs, and an inline paragraph the reverse.
    expect(() => decodeCanvasBlock({ ...display, runs: inline.runs })).toThrow();
    expect(() => decodeCanvasBlock({ ...inline, source: "x" })).toThrow();
  });

  it("refuses an empty or oversized formula, too many runs, an unknown layout, and markup fields", () => {
    expect(() => decodeCanvasBlock({ ...display, source: "" })).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...display, source: "x".repeat(CANVAS_MAX_MATH_SOURCE_LENGTH + 1) }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...inline,
        runs: Array.from({ length: CANVAS_MAX_MATH_RUNS + 1 }, () => ({ math: "x" })),
      }),
    ).toThrow();
    expect(() => decodeCanvasBlock({ ...display, layout: "block" })).toThrow();
    expect(() => decodeCanvasBlock({ ...display, html: "<math></math>" })).toThrow();
    expect(() => decodeCanvasBlock({ ...display, macros: { "\\f": "x" } })).toThrow();
  });
});

describe("entity-relationship, swimlane, and mind map diagram kinds", () => {
  const er = {
    blockId: "order-schema",
    schemaVersion: CANVAS_SCHEMA_VERSION,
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
  };

  it("decodes an entity-relationship block with named attributes and cardinalities", () => {
    const block = decodeCanvasBlock(er);
    expect(block.kind).toBe("er");
    if (block.kind !== "er") throw new Error("expected an er block");
    expect(block.entities).toHaveLength(2);
    expect(block.entities[0]?.attributes[0]).toMatchObject({ name: "id", key: true });
    expect(block.relationships[0]).toMatchObject({
      sourceCardinality: "one",
      targetCardinality: "many",
    });
  });

  it("rejects an entity-relationship cardinality outside the four named values", () => {
    expect(() =>
      decodeCanvasBlock({
        ...er,
        relationships: [{ ...er.relationships[0], targetCardinality: "several" }],
      }),
    ).toThrow();
  });

  it("keeps the diagram-kinds floor ahead of bar-list and below the design block", () => {
    expect(CANVAS_DIAGRAM_KINDS_SCHEMA_VERSION).toBeGreaterThan(CANVAS_BAR_LIST_SCHEMA_VERSION);
    expect(CANVAS_DESIGN_SCHEMA_VERSION).toBeGreaterThan(CANVAS_DIAGRAM_KINDS_SCHEMA_VERSION);
    expect(CANVAS_DESIGN_SCHEMA_VERSION).toBeLessThan(CANVAS_SCHEMA_VERSION);
  });

  it("refuses a diagram kind inside a document declaring an earlier version", () => {
    const definition = {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Schema",
      provenance,
      sourceManifest: [],
      blocks: [er],
    };
    for (const earlier of [
      CANVAS_BAR_LIST_SCHEMA_VERSION,
      CANVAS_HEATMAP_SCHEMA_VERSION,
      CANVAS_PRESENTATION_SCHEMA_VERSION,
    ]) {
      expect(() => decodeCanvasDefinition({ ...definition, schemaVersion: earlier })).toThrow();
    }
    expect(decodeCanvasDefinition(definition)).toMatchObject({ blocks: [er] });
  });

  it("decodes a swimlane block with ordered lanes, a decision step, and a connection", () => {
    const swimlane = {
      blockId: "support-flow",
      schemaVersion: CANVAS_SCHEMA_VERSION,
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
    };
    expect(decodeCanvasBlock(swimlane)).toMatchObject({
      kind: "swimlane",
      lanes: [
        { laneId: "customer", label: "Customer", kind: "actor" },
        { laneId: "support", label: "Support", kind: "team" },
      ],
    });
    const decoded = decodeCanvasBlock(swimlane);
    if (decoded.kind !== "swimlane") throw new Error("expected a swimlane block");
    expect(decoded.steps[1]).toMatchObject({ stepId: "triage", decision: true });
    expect(decoded.connections[0]).toMatchObject({ source: "report", target: "triage" });
  });

  it("refuses a swimlane without a lane", () => {
    expect(() =>
      decodeCanvasBlock({
        blockId: "empty-lanes",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "swimlane",
        lanes: [],
        steps: [],
        connections: [],
      }),
    ).toThrow();
  });

  it("decodes a mind map whose topics name a parent and a note", () => {
    const mindmap = {
      blockId: "release-mindmap",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "mindmap",
      nodes: [
        { nodeId: "release", label: "Release" },
        { nodeId: "tests", label: "Tests", parentId: "release", note: "green on head" },
      ],
    };
    const decoded = decodeCanvasBlock(mindmap);
    expect(decoded.kind).toBe("mindmap");
    if (decoded.kind !== "mindmap") throw new Error("expected a mindmap block");
    expect(decoded.nodes[1]).toMatchObject({
      nodeId: "tests",
      parentId: "release",
      note: "green on head",
    });
  });

  it("refuses a mind map note past its bound", () => {
    expect(() =>
      decodeCanvasBlock({
        blockId: "long-note",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "mindmap",
        nodes: [
          { nodeId: "root", label: "Root" },
          {
            nodeId: "leaf",
            label: "Leaf",
            parentId: "root",
            note: "x".repeat(CANVAS_MAX_MINDMAP_NOTE_LENGTH + 1),
          },
        ],
      }),
    ).toThrow();
  });
});

describe("metric additions", () => {
  const metric = {
    blockId: "repo-lines",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "metric",
    label: "Lines of code",
    value: 1_360_000,
    format: "compact",
    delta: 12_400,
    goodDirection: "up",
    sparkline: [1.2, 1.24, 1.27, 1.3],
    caption: "since last release",
  };

  it("decodes a metric with a direction, a sparkline, and a caption", () => {
    expect(decodeCanvasBlock(metric)).toMatchObject({
      kind: "metric",
      goodDirection: "up",
      sparkline: [1.2, 1.24, 1.27, 1.3],
      caption: "since last release",
    });
  });

  it("leaves the new metric fields absent when an author does not name them", () => {
    const block = decodeCanvasBlock({
      blockId: "metric-plain",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label: "Requests",
      value: 42,
    });
    expect(block).not.toHaveProperty("goodDirection");
    expect(block).not.toHaveProperty("sparkline");
    expect(block).not.toHaveProperty("caption");
  });

  it("admits the new metric fields only under the version that introduced them", () => {
    // A heatmap-era v6 document carrying a sparkline, a direction, or a caption
    // is a declared future version; a plain v6 metric still decodes.
    for (const field of ["sparkline", "goodDirection", "caption"] as const) {
      expect(() =>
        decodeCanvasDefinition({
          ...definition,
          schemaVersion: CANVAS_HEATMAP_SCHEMA_VERSION,
          blocks: [
            { ...metric, schemaVersion: CANVAS_HEATMAP_SCHEMA_VERSION, [field]: metric[field] },
          ],
        }),
      ).toThrow();
    }
    const {
      sparkline: _sparkline,
      goodDirection: _goodDirection,
      caption: _caption,
      ...plain
    } = metric;
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: CANVAS_HEATMAP_SCHEMA_VERSION,
        blocks: [{ ...plain, schemaVersion: CANVAS_HEATMAP_SCHEMA_VERSION }],
      }),
    ).not.toThrow();
    expect(decodeCanvasDefinition({ ...definition, blocks: [metric] })).toMatchObject({
      blocks: [metric],
    });
  });

  it("rejects a direction outside the closed set and a sparkline past the budget", () => {
    expect(() => decodeCanvasBlock({ ...metric, goodDirection: "sideways" })).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...metric,
        sparkline: Array.from(
          { length: CANVAS_MAX_METRIC_SPARKLINE_POINTS + 1 },
          (_value, index) => index,
        ),
      }),
    ).toThrow();
  });
});

describe("mockup catalog", () => {
  const screen = {
    blockId: "settings",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "mockup",
    device: "browser",
    fidelity: "styled",
    title: "Settings",
    variants: [
      { variantId: "filled", label: "Filled" },
      { variantId: "empty", label: "Empty" },
    ],
    nodes: [
      { nodeId: "page", component: "stack", label: "Settings", variantId: "filled" },
      { nodeId: "title", component: "heading", label: "Settings", parentId: "page" },
      { nodeId: "plan", component: "select", label: "Plan", value: "Team", parentId: "page" },
      { nodeId: "beta", component: "checkbox", label: "Beta features", on: true, parentId: "page" },
      { nodeId: "status", component: "badge", label: "Active", tone: "success", parentId: "page" },
      { nodeId: "find", component: "icon", label: "Search", icon: "search", parentId: "page" },
      {
        nodeId: "members",
        component: "table",
        label: "Members",
        columns: ["Name", "Role"],
        rows: [["Ada", "Owner"]],
        parentId: "page",
      },
      { nodeId: "cards", component: "grid", label: "Cards", gridColumns: 2, parentId: "page" },
      { nodeId: "saved", component: "toast", label: "Saved", tone: "success", parentId: "page" },
      { nodeId: "blank", component: "stack", label: "Nothing here", variantId: "empty" },
    ],
    annotations: [{ nodeId: "plan", note: "Plan changes bill at the next cycle." }],
  } as const;

  it("decodes a styled browser screen with variants, catalog components, and a callout", () => {
    expect(decodeCanvasBlock(screen)).toMatchObject(screen);
    expect(decodeCanvasDefinition({ ...definition, blocks: [screen] })).toMatchObject({
      blocks: [screen],
    });
    expect(CANVAS_MOCKUP_CATALOG_SCHEMA_VERSION).toBe(12);
    expect(CANVAS_MOCKUP_CATALOG_SCHEMA_VERSION).toBeLessThan(CANVAS_SCHEMA_VERSION);
  });

  it("admits the catalog only under the version that declared it, and keeps a version-3 screen readable", () => {
    const legacy = {
      blockId: "legacy",
      schemaVersion: 3,
      kind: "mockup",
      device: "phone",
      title: "Settings",
      nodes: [{ nodeId: "screen", component: "window", label: "Settings" }],
    } as const;
    expect(
      decodeCanvasDefinition({ ...definition, schemaVersion: 11, blocks: [legacy] }),
    ).toMatchObject({ blocks: [legacy] });
    const older = { ...screen, schemaVersion: 11 } as const;
    expect(() =>
      decodeCanvasDefinition({ ...definition, schemaVersion: 11, blocks: [older] }),
    ).toThrow();
    for (const gated of [
      { ...legacy, device: "dock-panel" },
      { ...legacy, fidelity: "wireframe" },
      { ...legacy, nodes: [{ nodeId: "a", component: "badge", label: "New" }] },
      { ...legacy, annotations: [{ nodeId: "screen", note: "Why" }] },
      {
        ...legacy,
        nodes: Array.from({ length: CANVAS_MOCKUP_LEGACY_MAX_NODES + 1 }, (_value, index) => ({
          nodeId: `n${String(index)}`,
          component: "text",
          label: "Row",
        })),
      },
    ]) {
      expect(() =>
        decodeCanvasDefinition({ ...definition, schemaVersion: 11, blocks: [gated] }),
      ).toThrow();
      expect(() =>
        decodeCanvasDefinition({
          ...definition,
          blocks: [{ ...gated, schemaVersion: CANVAS_SCHEMA_VERSION }],
        }),
      ).not.toThrow();
    }
  });

  it("refuses a component, icon, or tone outside the closed sets", () => {
    expect(() =>
      decodeCanvasBlock({
        ...screen,
        nodes: [{ nodeId: "x", component: "iframe", label: "Embed" }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...screen,
        nodes: [{ nodeId: "x", component: "icon", label: "Logo", icon: "brand-logo" }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...screen,
        nodes: [{ nodeId: "x", component: "button", label: "Go", tone: "#ff0000" }],
      }),
    ).toThrow();
    // No markup, style, or image source rides on a node.
    expect(() =>
      decodeCanvasBlock({
        ...screen,
        nodes: [
          {
            nodeId: "x",
            component: "image-placeholder",
            label: "Hero",
            src: "https://x.test/a.png",
          },
        ],
      }),
    ).toThrow();
  });

  it("bounds nodes, variants, callouts, table width, and a custom size", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_value, index) => ({
        nodeId: `n${String(index)}`,
        component: "text",
        label: "Row",
      }));
    expect(() =>
      decodeCanvasBlock({ ...screen, variants: undefined, nodes: many(CANVAS_MAX_MOCKUP_NODES) }),
    ).not.toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...screen,
        variants: undefined,
        nodes: many(CANVAS_MAX_MOCKUP_NODES + 1),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...screen,
        variants: Array.from({ length: CANVAS_MAX_MOCKUP_VARIANTS + 1 }, (_value, index) => ({
          variantId: `v${String(index)}`,
          label: "State",
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...screen,
        annotations: Array.from({ length: CANVAS_MAX_MOCKUP_ANNOTATIONS + 1 }, () => ({
          nodeId: "plan",
          note: "Note",
        })),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...screen,
        nodes: [
          {
            nodeId: "t",
            component: "table",
            label: "Wide",
            columns: Array.from({ length: CANVAS_MAX_MOCKUP_TABLE_COLUMNS + 1 }, () => "Col"),
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...screen, device: "custom", size: { width: 600, height: 400 } }),
    ).not.toThrow();
    expect(() =>
      decodeCanvasBlock({ ...screen, device: "custom", size: { width: 100_000, height: 400 } }),
    ).toThrow();
  });
});

describe("table row ids", () => {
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

  it("decodes a table that mixes rows with a stable id and rows of bare cells", () => {
    const decoded = decodeCanvasDefinition({ ...definition, blocks: [table] });
    const block = decoded.blocks[0];
    if (block?.kind !== "table") throw new Error("expected a table");
    expect(block.rows.map(canvasTableRowId)).toEqual(["acme", undefined]);
    expect(block.rows.map(canvasTableRowCells)).toEqual([
      ["Acme", 12],
      ["Globex", 9],
    ]);
    expect(CANVAS_TABLE_ROW_ID_SCHEMA_VERSION).toBe(13);
    expect(CANVAS_SCHEMA_VERSION).toBeGreaterThanOrEqual(13);
  });

  it("admits a row id only under the version that declared it, and keeps an older table readable", () => {
    const older = { ...table, schemaVersion: 12 } as const;
    expect(() =>
      decodeCanvasDefinition({ ...definition, schemaVersion: 12, blocks: [older] }),
    ).toThrow();
    const bare = { ...older, rows: [["Acme", 12]] } as const;
    expect(
      decodeCanvasDefinition({ ...definition, schemaVersion: 12, blocks: [bare] }),
    ).toMatchObject({ blocks: [bare] });
  });

  it("refuses a row id that is not a bounded token and a keyed row with extra fields", () => {
    for (const row of [
      { id: "has space", cells: ["Acme", 12] },
      { id: "", cells: ["Acme", 12] },
      { id: "acme", cells: ["Acme", 12], index: 0 },
      { id: "acme" },
    ]) {
      expect(() => decodeCanvasBlock({ ...table, rows: [row] })).toThrow();
    }
  });
});

describe("funnel, radar, and sankey charts", () => {
  const funnel = {
    blockId: "signup-funnel",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "chart",
    chartType: "funnel",
    series: [
      {
        seriesId: "visitors",
        label: "Visitors",
        points: [
          { x: "Visited", y: 1200 },
          { x: "Signed up", y: 480 },
          { x: "Paid", y: 96 },
        ],
      },
    ],
  } as const;
  const radar = {
    blockId: "service-profile",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "chart",
    chartType: "radar",
    series: ["api", "web"].map((seriesId, index) => ({
      seriesId,
      label: seriesId.toUpperCase(),
      points: ["Speed", "Cost", "Uptime"].map((x, axis) => ({ x, y: axis + index + 1 })),
    })),
  } as const;
  const sankey = {
    blockId: "traffic",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "chart",
    chartType: "sankey",
    series: [],
    links: [
      { source: "Search", target: "Landing", value: 60 },
      { source: "Landing", target: "Signup", value: 25 },
    ],
  } as const;

  it("decodes each flow chart at the version that introduced them", () => {
    expect(CANVAS_FLOW_CHARTS_SCHEMA_VERSION).toBe(14);
    expect(CANVAS_SCHEMA_VERSION).toBeGreaterThanOrEqual(14);
    const decoded = decodeCanvasDefinition({ ...definition, blocks: [funnel, radar, sankey] });
    expect(decoded.blocks).toEqual([funnel, radar, sankey]);
  });

  it("refuses a flow chart in a document that declares an earlier version", () => {
    for (const block of [funnel, radar, sankey]) {
      const older = { ...block, schemaVersion: 13 };
      expect(() =>
        decodeCanvasDefinition({ ...definition, schemaVersion: 13, blocks: [older] }),
      ).toThrow();
    }
  });

  it("refuses links on any chart but a sankey, and a sankey that plots series", () => {
    expect(() => decodeCanvasBlock({ ...funnel, links: sankey.links })).toThrow();
    expect(() => decodeCanvasBlock({ ...sankey, series: funnel.series })).toThrow();
    expect(() => decodeCanvasBlock({ ...sankey, links: [] })).toThrow();
    expect(() => decodeCanvasBlock({ ...sankey, links: undefined })).toThrow();
  });

  it("bounds a sankey's links, nodes, and node labels", () => {
    const tooMany = Array.from({ length: CANVAS_MAX_SANKEY_LINKS + 1 }, (_value, index) => ({
      source: `s${String(index % 8)}`,
      target: `t${String(index)}`,
      value: 1,
    }));
    expect(() => decodeCanvasBlock({ ...sankey, links: tooMany })).toThrow();
    const wide = Array.from({ length: CANVAS_MAX_SANKEY_NODES }, (_value, index) => ({
      source: "Hub",
      target: `n${String(index)}`,
      value: 1,
    }));
    expect(() => decodeCanvasBlock({ ...sankey, links: wide })).toThrow();
    const longLabel = "x".repeat(CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH + 1);
    expect(() =>
      decodeCanvasBlock({
        ...sankey,
        links: [{ source: longLabel, target: "Landing", value: 1 }],
      }),
    ).toThrow();
  });

  it("asks a funnel for one series of labeled stages within the stage budget", () => {
    expect(() => decodeCanvasBlock({ ...funnel, series: radar.series })).toThrow();
    const unlabeled = [
      {
        ...funnel.series[0],
        points: [
          { x: 1, y: 5 },
          { x: 2, y: 3 },
        ],
      },
    ];
    expect(() => decodeCanvasBlock({ ...funnel, series: unlabeled })).toThrow();
    const repeated = [
      {
        ...funnel.series[0],
        points: [
          { x: "Visited", y: 5 },
          { x: "Visited", y: 3 },
        ],
      },
    ];
    expect(() => decodeCanvasBlock({ ...funnel, series: repeated })).toThrow();
    const long = [
      {
        ...funnel.series[0],
        points: Array.from({ length: CANVAS_MAX_FUNNEL_STAGES + 1 }, (_value, index) => ({
          x: `Stage ${String(index)}`,
          y: 100 - index,
        })),
      },
    ];
    expect(() => decodeCanvasBlock({ ...funnel, series: long })).toThrow();
  });

  it("asks a radar for shared labeled axes within the axis bounds", () => {
    const axes = (count: number) =>
      Array.from({ length: count }, (_value, index) => ({ x: `Axis ${String(index)}`, y: 1 }));
    const withAxes = (count: number) => ({
      ...radar,
      series: [{ seriesId: "only", label: "Only", points: axes(count) }],
    });
    expect(decodeCanvasBlock(withAxes(CANVAS_MIN_RADAR_AXES))).toBeDefined();
    expect(decodeCanvasBlock(withAxes(CANVAS_MAX_RADAR_AXES))).toBeDefined();
    expect(() => decodeCanvasBlock(withAxes(CANVAS_MIN_RADAR_AXES - 1))).toThrow();
    expect(() => decodeCanvasBlock(withAxes(CANVAS_MAX_RADAR_AXES + 1))).toThrow();
    const [first, second] = radar.series;
    if (first === undefined || second === undefined) throw new Error("expected two series");
    const misaligned = [first, { ...second, points: [...second.points].reverse() }];
    expect(() => decodeCanvasBlock({ ...radar, series: misaligned })).toThrow();
  });
});

describe("dashboard layout", () => {
  const metric = {
    blockId: "error-rate",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "metric",
    label: "Error rate",
    value: 0.004,
    format: "percent",
  } as const;
  const status = {
    blockId: "api-status",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "status",
    label: "API",
    value: "Healthy",
    tone: "success",
  } as const;
  const dashboard = {
    blockId: "ops",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "dashboard",
    title: "Service health",
    columns: 3,
    cells: [{ blockId: "error-rate" }, { blockId: "api-status", span: 2 }],
  } as const;

  it("decodes a titled grid that places other blocks by id at the version that introduced it", () => {
    expect(CANVAS_DASHBOARD_SCHEMA_VERSION).toBe(15);
    const decoded = decodeCanvasDefinition({ ...definition, blocks: [dashboard, metric, status] });
    expect(decoded.blocks).toEqual([dashboard, metric, status]);
  });

  it("refuses a dashboard in a document that declares an earlier version", () => {
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: 14,
        blocks: [{ ...dashboard, schemaVersion: 14 }, metric, status].map((block) => ({
          ...block,
          schemaVersion: 14,
        })),
      }),
    ).toThrow();
  });

  it("bounds the cell count, the column count, and each span", () => {
    const cells = Array.from({ length: CANVAS_MAX_DASHBOARD_CELLS + 1 }, (_value, index) => ({
      blockId: `cell-${String(index)}`,
    }));
    expect(() => decodeCanvasBlock({ ...dashboard, cells })).toThrow();
    expect(() => decodeCanvasBlock({ ...dashboard, cells: [] })).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...dashboard, columns: CANVAS_MAX_DASHBOARD_COLUMNS + 1 }),
    ).toThrow();
    expect(() => decodeCanvasBlock({ ...dashboard, columns: 0 })).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...dashboard,
        cells: [{ blockId: "error-rate", span: CANVAS_MAX_DASHBOARD_COLUMNS + 1 }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...dashboard, cells: [{ blockId: "error-rate", span: 1.5 }] }),
    ).toThrow();
  });

  it("refuses a cell that carries a block inline instead of naming one", () => {
    expect(() =>
      decodeCanvasBlock({ ...dashboard, cells: [{ blockId: "error-rate", block: metric }] }),
    ).toThrow();
    expect(() => decodeCanvasBlock({ ...dashboard, title: "" })).toThrow();
  });
});

describe("tabs and columns layout groups", () => {
  const definition = {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Design brief",
    provenance,
    sourceManifest: [],
  } as const;
  const text = (blockId: string, schemaVersion: number = CANVAS_SCHEMA_VERSION) => ({
    blockId,
    schemaVersion,
    kind: "rich-text",
    text: blockId,
  });
  const tabs = {
    blockId: "brief",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "tabs",
    panes: [
      { label: "Metrics", blockIds: ["a"] },
      { label: "Loop", blockIds: ["b"] },
    ],
  } as const;

  it("decodes tabs and columns at the version that introduced them", () => {
    const columns = {
      blockId: "row",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "columns",
      tracks: [{ blockIds: ["c"] }, { blockIds: ["d"] }],
    };
    const decoded = decodeCanvasDefinition({
      ...definition,
      blocks: [tabs, columns, text("a"), text("b"), text("c"), text("d")],
    });
    expect(decoded.blocks[0]).toEqual(tabs);
    expect(decoded.blocks[1]).toEqual(columns);
    expect(CANVAS_LAYOUT_GROUPS_SCHEMA_VERSION).toBe(19);
    expect(CANVAS_THREAD_OWNED_SCHEMA_VERSION).toBe(20);
    expect(CANVAS_DESIGN_FIELDS_SCHEMA_VERSION).toBe(21);
    expect(CANVAS_DECISION_FORM_SCHEMA_VERSION).toBe(29);
    expect(CANVAS_GENERATED_IMAGE_BLOCK_SCHEMA_VERSION).toBe(30);
    expect(CANVAS_REVIEW_READINGS_SCHEMA_VERSION).toBe(33);
    expect(CANVAS_MAP_SCHEMA_VERSION).toBe(34);
    expect(CANVAS_LOOKS_SCHEMA_VERSION).toBe(35);
    expect(CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION).toBeGreaterThan(CANVAS_LOOKS_SCHEMA_VERSION);
    // The deck kit and the running kit follow the choice candidates, in turn;
    // then the finished document, inline references, sheet tools, and
    // dashboard tools; then design components, React prototypes, whiteboards,
    // a design's motion, and a design's data, and the newest is the current
    // version.
    expect(CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION).toBe(36);
    expect(CANVAS_DECK_KIT_SCHEMA_VERSION).toBe(CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION + 1);
    expect(CANVAS_RUNNING_KIT_SCHEMA_VERSION).toBe(CANVAS_DECK_KIT_SCHEMA_VERSION + 1);
    expect(CANVAS_FINISHED_DOCUMENT_SCHEMA_VERSION).toBe(39);
    expect(CANVAS_INLINE_REFERENCES_SCHEMA_VERSION).toBe(40);
    expect(CANVAS_SHEET_TOOLS_SCHEMA_VERSION).toBe(41);
    expect(CANVAS_DASHBOARD_TOOLS_SCHEMA_VERSION).toBe(42);
    expect(CANVAS_DESIGN_COMPONENTS_SCHEMA_VERSION).toBe(CANVAS_DASHBOARD_TOOLS_SCHEMA_VERSION + 1);
    expect(CANVAS_REACT_PROTOTYPES_SCHEMA_VERSION).toBe(
      CANVAS_DESIGN_COMPONENTS_SCHEMA_VERSION + 1,
    );
    expect(CANVAS_WHITEBOARD_SCHEMA_VERSION).toBe(CANVAS_REACT_PROTOTYPES_SCHEMA_VERSION + 1);
    expect(CANVAS_DESIGN_MOTION_SCHEMA_VERSION).toBe(CANVAS_WHITEBOARD_SCHEMA_VERSION + 1);
    expect(CANVAS_DESIGN_DATA_SCHEMA_VERSION).toBe(CANVAS_DESIGN_MOTION_SCHEMA_VERSION + 1);
    expect(CANVAS_CHANGE_CHARTS_SCHEMA_VERSION).toBe(CANVAS_DESIGN_DATA_SCHEMA_VERSION + 1);
    expect(CANVAS_CHART_STORY_SCHEMA_VERSION).toBe(CANVAS_CHANGE_CHARTS_SCHEMA_VERSION + 1);
    expect(CANVAS_SHEET_SUMMARIES_SCHEMA_VERSION).toBe(CANVAS_CHART_STORY_SCHEMA_VERSION + 1);
    expect(CANVAS_WHITEBOARD_IMAGES_SCHEMA_VERSION).toBe(CANVAS_SHEET_SUMMARIES_SCHEMA_VERSION + 1);
    expect(CANVAS_RUNNING_SLIDES_SCHEMA_VERSION).toBe(CANVAS_WHITEBOARD_IMAGES_SCHEMA_VERSION + 1);
    expect(CANVAS_REVEAL_KIT_SCHEMA_VERSION).toBe(CANVAS_RUNNING_SLIDES_SCHEMA_VERSION + 1);
    expect(CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION).toBe(CANVAS_REVEAL_KIT_SCHEMA_VERSION + 1);
    expect(CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION).toBe(
      CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION + 1,
    );
    expect(CANVAS_SHEET_READINGS_SCHEMA_VERSION).toBe(CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION + 1);
    expect(CANVAS_FILE_REFERENCES_SCHEMA_VERSION).toBe(CANVAS_SHEET_READINGS_SCHEMA_VERSION + 1);
    expect(CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION).toBe(CANVAS_FILE_REFERENCES_SCHEMA_VERSION + 1);
    expect(CANVAS_SCHEMA_VERSION).toBe(CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION);
  });

  it("gates having the agent suggest its changes at its own version", () => {
    const at = (schemaVersion: number) => ({
      ...definition,
      schemaVersion,
      agentEdits: "suggest",
      blocks: [text("summary", schemaVersion)],
    });
    expect(decodeCanvasDefinition(at(CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION)).agentEdits).toBe(
      "suggest",
    );
    expect(() => decodeCanvasDefinition(at(CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION - 1))).toThrow(
      `Having the agent suggest its changes requires artifact schema version ${String(CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION)}.`,
    );
    // Direct edits are the absence of the setting; no other value is a setting.
    expect(() =>
      decodeCanvasDefinition({
        ...at(CANVAS_AGENT_SUGGESTIONS_SCHEMA_VERSION),
        agentEdits: "direct",
      }),
    ).toThrow();
  });

  it("gates a metric or table that reads a sheet at its own version", () => {
    const sheet = {
      blockId: "book",
      kind: "spreadsheet",
      title: "Budget",
      sheets: [
        {
          sheetId: "spend",
          name: "Spend",
          columns: [
            { id: "team", label: "Team", type: "text" },
            { id: "cost", label: "Cost", type: "number" },
          ],
          rows: [
            { id: "design", cells: ["Design", 120] },
            { id: "platform", cells: ["Platform", 80] },
          ],
        },
      ],
    };
    const metric = {
      blockId: "total",
      kind: "metric",
      label: "Total cost",
      value: 200,
      sourceSheet: { blockId: "book", sheetId: "spend", range: "B1:B2", total: "sum" },
    };
    const table = {
      blockId: "teams",
      kind: "table",
      columns: [{ id: "team", label: "Team", type: "text" }],
      rows: [],
      sourceSheet: { blockId: "book", sheetId: "spend", range: "A1:B2" },
    };
    const document = (blocks: ReadonlyArray<Record<string, unknown>>, schemaVersion: number) => ({
      ...definition,
      schemaVersion,
      blocks: blocks.map((block) => ({ ...block, schemaVersion })),
    });
    for (const reader of [metric, table]) {
      expect(
        decodeCanvasDefinition(document([sheet, reader], CANVAS_SHEET_READINGS_SCHEMA_VERSION))
          .blocks[1],
      ).toMatchObject({ sourceSheet: reader.sourceSheet });
      expect(() =>
        decodeCanvasDefinition(document([sheet, reader], CANVAS_SHEET_READINGS_SCHEMA_VERSION - 1)),
      ).toThrow(
        `A metric or table that reads a sheet requires artifact schema version ${String(CANVAS_SHEET_READINGS_SCHEMA_VERSION)}.`,
      );
    }
    expect(() =>
      decodeCanvasDefinition(
        document(
          [sheet, { ...metric, sourceSheet: { ...metric.sourceSheet, total: "median" } }],
          CANVAS_SHEET_READINGS_SCHEMA_VERSION,
        ),
      ),
    ).toThrow();
  });

  it("gates a design's motion at version 46 and its data at version 47", () => {
    const running = {
      blockId: "teaser",
      kind: "design",
      title: "Teaser",
      size: "desktop",
      runsScript: true,
      frames: [{ frameId: "home", title: "Home", html: "<h1>Hello</h1>" }],
    };
    const sales = {
      blockId: "sales",
      kind: "table",
      columns: [{ id: "month", label: "Month", type: "text" }],
      rows: [["May"]],
    };
    const document = (blocks: ReadonlyArray<Record<string, unknown>>, schemaVersion: number) => ({
      ...definition,
      schemaVersion,
      blocks: blocks.map((block) => ({ ...block, schemaVersion })),
    });
    const animated = { ...running, motion: { seconds: 12 } };
    expect(decodeCanvasDefinition(document([animated], 46)).blocks[0]).toMatchObject({
      motion: { seconds: 12 },
    });
    expect(() => decodeCanvasDefinition(document([animated], 45))).toThrow(
      "A design's motion requires artifact schema version 46.",
    );
    for (const seconds of [0, 61, 2.5]) {
      expect(() =>
        decodeCanvasDefinition(document([{ ...running, motion: { seconds } }], 46)),
      ).toThrow();
    }
    const reading = { ...running, data: [{ name: "sales", blockId: "sales" }] };
    expect(decodeCanvasDefinition(document([sales, reading], 47)).blocks[1]).toMatchObject({
      data: [{ name: "sales", blockId: "sales" }],
    });
    expect(() => decodeCanvasDefinition(document([sales, reading], 46))).toThrow(
      "A design that reads the artifact's tables and sheets requires artifact schema version 47.",
    );
    for (const name of ["Sales", "1st", "sales data", ""]) {
      expect(() =>
        decodeCanvasDefinition(
          document([sales, { ...running, data: [{ name, blockId: "sales" }] }], 47),
        ),
      ).toThrow();
    }
  });

  it("gates a running design's brand and kit libraries at version 38", () => {
    const running = {
      blockId: "scene",
      schemaVersion: 38,
      kind: "design",
      title: "Scene",
      size: "desktop",
      runsScript: true,
      frames: [{ frameId: "start", title: "Start", html: "<canvas></canvas>" }],
    };
    const document = (block: Record<string, unknown>, schemaVersion: number) => ({
      ...definition,
      schemaVersion,
      blocks: [{ ...block, schemaVersion }],
    });
    for (const block of [
      { ...running, libraries: ["three", "d3", "anime"] },
      { ...running, theme: "brand", brand: { "color-primary": "#1a73e8" } },
    ]) {
      expect(decodeCanvasDefinition(document(block, 38)).blocks[0]).toMatchObject(block);
      expect(() => decodeCanvasDefinition(document(block, 37))).toThrow(
        "Running brands and kit libraries require artifact schema version 38.",
      );
    }
    expect(() => decodeCanvasDefinition(document({ ...running, libraries: [] }, 38))).toThrow();
    expect(() =>
      decodeCanvasDefinition(document({ ...running, libraries: ["jquery"] }, 38)),
    ).toThrow();
    // A static design with a brand keeps its earlier floor.
    const { runsScript: _runsScript, ...still } = running;
    expect(() =>
      decodeCanvasDefinition(
        document({ ...still, theme: "brand", brand: { "color-primary": "#1a73e8" } }, 37),
      ),
    ).not.toThrow();
  });

  it("gates design components at version 43 and React prototypes at version 44", () => {
    const site = {
      blockId: "site",
      schemaVersion: 43,
      kind: "design",
      title: "Site",
      size: "desktop",
      frames: [{ frameId: "home", title: "Home", html: "<h1>Home</h1>" }],
    };
    const document = (block: Record<string, unknown>, schemaVersion: number) => ({
      ...definition,
      schemaVersion,
      blocks: [{ ...block, schemaVersion }],
    });
    const components = {
      ...site,
      components: [
        { componentId: "card", name: "Card", html: "<article>Card</article>", exposes: ["color"] },
      ],
    };
    expect(decodeCanvasDefinition(document(components, 43)).blocks[0]).toMatchObject(components);
    expect(() => decodeCanvasDefinition(document(components, 42))).toThrow(
      "Design components require artifact schema version 43.",
    );
    expect(() =>
      decodeCanvasDefinition(
        document(
          { ...components, components: [{ ...components.components[0], exposes: ["Color"] }] },
          43,
        ),
      ),
    ).toThrow();
    const running = { ...site, runsScript: true };
    for (const block of [
      { ...running, libraries: ["react"] },
      {
        ...running,
        libraries: ["d3"],
        frames: [
          {
            frameId: "home",
            title: "Home",
            html: '<div id="root"></div><script type="text/jsx">render(<b>1</b>);</script>',
          },
        ],
      },
    ]) {
      expect(decodeCanvasDefinition(document(block, 44)).blocks[0]).toMatchObject({
        ...block,
        schemaVersion: 44,
      });
      expect(() => decodeCanvasDefinition(document(block, 43))).toThrow(
        "React in the kit and scripts written as JSX require artifact schema version 44.",
      );
    }
    // The other kit libraries keep their earlier floor.
    expect(() =>
      decodeCanvasDefinition(document({ ...running, libraries: ["three"] }, 43)),
    ).not.toThrow();
  });

  it("recognises an inline reference to a Canvas or a thread, and nothing else", () => {
    const id = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
    expect(CANVAS_INLINE_REFERENCE_HREF.exec(`octant:canvas/${id}`)?.slice(1)).toEqual([
      "canvas",
      id,
    ]);
    expect(CANVAS_INLINE_REFERENCE_HREF.exec(`octant:thread/${id}`)?.slice(1)).toEqual([
      "thread",
      id,
    ]);
    for (const href of [
      `octant:file/${id}`,
      `octant:canvas/${id.toUpperCase()}`,
      `octant:canvas/${id}/extra`,
      "octant:canvas/not-an-id",
      `https://example.com/octant:canvas/${id}`,
    ]) {
      expect(CANVAS_INLINE_REFERENCE_HREF.test(href)).toBe(false);
    }
  });

  describe("finished documents at version 39", () => {
    const chart = {
      blockId: "growth",
      schemaVersion: 39,
      kind: "chart" as const,
      chartType: "line" as const,
      series: [{ seriesId: "s", label: "Signups", points: [{ x: "Q1", y: 3 }] }],
      figure: { caption: "Signups by quarter" },
    };
    const setup = {
      subtitle: "What changed",
      byline: "Finance",
      date: "2026-10-04",
      status: { label: "Draft", tone: "info" as const },
      contents: true as const,
      page: {
        size: "a4" as const,
        margins: "wide" as const,
        cover: true as const,
        footer: "Internal",
        pageNumbers: true as const,
      },
    };

    it("carries a document setup and a figure caption", () => {
      const decoded = decodeCanvasDefinition({
        ...definition,
        schemaVersion: 39,
        document: setup,
        blocks: [chart],
      });
      expect(decoded.document).toEqual(setup);
      expect(decoded.blocks[0]).toEqual(chart);
    });

    it("leaves refusing them under an older version to the domain policy, so the decode carries them", () => {
      // canvasPolicy.test.ts refuses both under version 38; the decode floor
      // table does not hold them.
      const decoded = decodeCanvasDefinition({
        ...definition,
        schemaVersion: 38,
        document: setup,
        blocks: [{ ...chart, schemaVersion: 38 }],
      });
      expect(decoded.document).toEqual(setup);
      expect(decoded.blocks).toHaveLength(1);
    });

    it("refuses a date that is not a calendar date and a figure on a block that cannot be one", () => {
      expect(() =>
        decodeCanvasDefinition({
          ...definition,
          schemaVersion: 39,
          document: { date: "4 October" },
          blocks: [],
        }),
      ).toThrow();
      expect(() =>
        decodeCanvasDefinition({
          ...definition,
          schemaVersion: 39,
          document: { date: "2026-02-30" },
          blocks: [],
        }),
      ).toThrow(/real calendar date/);
      expect(() =>
        decodeCanvasDefinition({
          ...definition,
          schemaVersion: 39,
          blocks: [
            {
              blockId: "p",
              schemaVersion: 39,
              kind: "rich-text",
              text: "Body",
              figure: { caption: "Not a figure" },
            },
          ],
        }),
      ).toThrow();
    });
  });

  describe("sheet tools at version 41", () => {
    const budget = (schemaVersion: number, sheet: Record<string, unknown> = {}) => ({
      blockId: "budget",
      schemaVersion,
      kind: "spreadsheet" as const,
      title: "Budget",
      sheets: [
        {
          sheetId: "costs",
          name: "Costs",
          columns: [
            {
              id: "team",
              label: "Team",
              type: "text" as const,
              validation: { kind: "list" as const, values: ["Design", "Platform"] },
            },
            {
              id: "cost",
              label: "Cost",
              type: "number" as const,
              validation: { kind: "range" as const, minimum: 0 },
              total: "sum" as const,
            },
          ],
          rows: [{ id: "r1", cells: ["Design", 120] }],
          banded: true,
          dataBars: [{ ruleId: "cost-bars", range: "B1:B1" }],
          ...sheet,
        },
      ],
    });

    it("carries a column's validation and total and a sheet's banding and data bars", () => {
      const decoded = decodeCanvasDefinition({
        ...definition,
        schemaVersion: 41,
        blocks: [budget(41)],
      });
      expect(decoded.blocks[0]).toEqual(budget(41));
    });

    it("leaves refusing them under an older version to the domain policy, so the decode carries them", () => {
      // canvasPolicy.test.ts refuses each of them under version 40; the decode
      // floor table does not hold them.
      const decoded = decodeCanvasDefinition({
        ...definition,
        schemaVersion: 40,
        blocks: [budget(40)],
      });
      expect(decoded.blocks).toHaveLength(1);
    });

    it("refuses an empty list, a list past the cap, too many bars, and an unknown total", () => {
      const withRule = (validation: unknown) => ({
        ...budget(41),
        sheets: [
          {
            sheetId: "costs",
            name: "Costs",
            columns: [{ id: "cost", label: "Cost", type: "number" as const, validation }],
            rows: [],
          },
        ],
      });
      const decode = (block: unknown) =>
        decodeCanvasDefinition({ ...definition, schemaVersion: 41, blocks: [block] });
      // A range's bounds are the policy's to check (canvasPolicy.test.ts).
      expect(() => decode(withRule({ kind: "list", values: [] }))).toThrow();
      expect(() =>
        decode(
          withRule({
            kind: "list",
            values: Array.from({ length: 65 }, (_, index) => `Value ${String(index)}`),
          }),
        ),
      ).toThrow();
      expect(decode(withRule({ kind: "range", maximum: 10 })).blocks).toHaveLength(1);
      expect(() =>
        decode(
          budget(41, {
            dataBars: Array.from({ length: 9 }, (_, index) => ({
              ruleId: `bars-${String(index)}`,
              range: "B1:B1",
            })),
          }),
        ),
      ).toThrow();
      expect(() =>
        decode(
          budget(41, {
            columns: [{ id: "cost", label: "Cost", type: "number" as const, total: "median" }],
          }),
        ),
      ).toThrow();
    });
  });

  describe("dashboard filters and small multiples at version 42", () => {
    const chart = (schemaVersion: number, fields: Record<string, unknown> = {}) => ({
      blockId: "regions",
      schemaVersion,
      kind: "chart" as const,
      chartType: "line" as const,
      title: "Every region grew",
      series: [
        { seriesId: "north", label: "North", points: [{ x: "Q1", y: 1 }] },
        { seriesId: "south", label: "South", points: [{ x: "Q1", y: 2 }] },
      ],
      ...fields,
    });
    const board = (schemaVersion: number, fields: Record<string, unknown> = {}) => ({
      blockId: "board",
      schemaVersion,
      kind: "dashboard" as const,
      title: "Regions",
      cells: [{ blockId: "regions" }],
      ...fields,
    });
    const decode = (schemaVersion: number, blocks: ReadonlyArray<unknown>) =>
      decodeCanvasDefinition({ ...definition, schemaVersion, blocks });

    it("carries a chart's small multiples and a dashboard's filters", () => {
      const blocks = [
        chart(42, { smallMultiples: true }),
        board(42, { filters: ["region", "month"] }),
      ];
      expect(decode(42, blocks).blocks).toEqual(blocks);
    });

    it("leaves refusing them under an older version to the domain policy", () => {
      // canvasPolicy.test.ts refuses each under version 41.
      expect(decode(41, [chart(41, { smallMultiples: true })]).blocks).toHaveLength(1);
      expect(decode(41, [chart(41), board(41)]).blocks).toHaveLength(2);
    });

    it("refuses no filters, more than three, and small multiples set to false", () => {
      expect(() => decode(42, [chart(42), board(42, { filters: [] })])).toThrow();
      expect(() => decode(42, [chart(42), board(42, { filters: ["a", "b", "c", "d"] })])).toThrow();
      expect(() => decode(42, [chart(42, { smallMultiples: false })])).toThrow();
    });
  });

  it("gates Design Studio custom frame sizes and declarative design fonts at version 32", () => {
    const studioDesign = {
      blockId: "studio-bento",
      schemaVersion: 32,
      kind: "design" as const,
      title: "Release bento",
      size: "desktop" as const,
      fonts: [
        {
          family: "Fraunces",
          source: { kind: "google-font" as const, weights: [400, 600], italic: true },
        },
      ],
      frames: [
        {
          frameId: "bento",
          title: "Release bento",
          customSize: { width: 1200, height: 920 },
          html: '<section data-octant-id="hero"><h1>Hello</h1></section>',
        },
      ],
    };
    const decoded = decodeCanvasDefinition({
      ...definition,
      schemaVersion: 32,
      blocks: [studioDesign],
    });
    expect(decoded.blocks[0]?.kind).toBe("design");
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: 31,
        blocks: [{ ...studioDesign, schemaVersion: 31 }],
      }),
    ).toThrow(/32/);
  });

  describe("review readings at version 33", () => {
    const benchmark = {
      blockId: "latency",
      schemaVersion: 33,
      kind: "chart" as const,
      chartType: "grouped-bar" as const,
      orientation: "horizontal" as const,
      scale: "log" as const,
      unit: "ms",
      valueLabels: true as const,
      referenceLines: [
        { value: 8.33, label: "8.3 ms (120 Hz)", tone: "success" as const },
        { value: 16.67, label: "16.7 ms budget", tone: "danger" as const, flags: "above" as const },
      ],
      series: [
        {
          seriesId: "small",
          label: "2,541 messages",
          points: [
            { x: "Scroll 25 rows (p99)", y: 1.17 },
            { x: "Gmail text search", y: 51.5, note: "3× budget" },
          ],
        },
        {
          seriesId: "large",
          label: "5,041 messages",
          points: [
            { x: "Scroll 25 rows (p99)", y: 1.13 },
            { x: "Gmail text search", y: 144.1 },
          ],
        },
      ],
    };
    const metric = {
      blockId: "scroll",
      schemaVersion: 33,
      kind: "metric" as const,
      label: "Scroll 25 rows (p99)",
      value: 1.17,
      unit: "ms",
      target: 8.33,
      goodDirection: "down" as const,
    };
    const screenshot = {
      blockId: "workspace-dark",
      schemaVersion: 33,
      kind: "image" as const,
      keptImage: { sha256: "c".repeat(64), byteLength: 48_213 },
      alt: "The full workspace in dark mode",
      title: "Full workspace (dark)",
      badge: { label: "P1", tone: "danger" as const },
      caption: "Toolbar pills break after late width-based insertion.",
    };

    it("decodes every new field at version 33 and refuses each one under it as a future version", () => {
      const decoded = decodeCanvasDefinition({
        ...definition,
        schemaVersion: 33,
        blocks: [benchmark, metric, screenshot],
      });
      expect(decoded.blocks.map((block) => block.kind)).toEqual(["chart", "metric", "image"]);
      for (const block of [benchmark, metric, screenshot]) {
        expect(() =>
          decodeCanvasDefinition({
            ...definition,
            schemaVersion: 32,
            blocks: [{ ...block, schemaVersion: 32 }],
          }),
        ).toThrow(/version 33/);
      }
    });

    it("refuses a grouped-bar callout under version 33, where an older runtime never drew one", () => {
      const called = {
        ...benchmark,
        schemaVersion: 32,
        orientation: undefined,
        scale: undefined,
        unit: undefined,
        valueLabels: undefined,
        referenceLines: undefined,
      };
      expect(() =>
        decodeCanvasDefinition({ ...definition, schemaVersion: 32, blocks: [called] }),
      ).toThrow(/version 33/);
    });

    it.each([
      [
        "a pie that lies horizontally",
        { chartType: "pie", orientation: "horizontal" },
        /Only a bar or grouped bar chart lies horizontally/,
      ],
      [
        "value labels on a line",
        { chartType: "line", valueLabels: true },
        /Only a bar or grouped bar chart writes each value/,
      ],
      ["a unit on a pie", { chartType: "pie", unit: "ms" }, /writes a unit after its readings/],
      [
        "a flagging line on a line chart",
        { chartType: "line", referenceLines: [{ value: 5, label: "Limit", flags: "above" }] },
        /flags the bars past a reference line/,
      ],
      [
        "a reference line on a pie",
        { chartType: "pie", referenceLines: [{ value: 5, label: "Limit" }] },
        /draws reference lines/,
      ],
      [
        "five reference lines",
        {
          chartType: "bar",
          referenceLines: [1, 2, 3, 4, 5].map((value) => ({ value, label: `L${String(value)}` })),
        },
        /Expected an array of at most 4 items|at most 4/,
      ],
      ["a stacked bar on a log scale", { chartType: "stacked-bar", scale: "log" }, /log scale/],
      [
        "a log scale over a zero reading",
        { chartType: "bar", scale: "log", points: [{ x: "Idle", y: 0 }] },
        /every reading and reference line is above zero/,
      ],
      [
        "a log scale under a negative reference line",
        { chartType: "bar", scale: "log", referenceLines: [{ value: -1, label: "Floor" }] },
        /every reading and reference line is above zero/,
      ],
    ])("refuses %s with the rule it broke", (_name, fields, message) => {
      const { chartType, points, ...rest } = fields as {
        readonly chartType: string;
        readonly points?: ReadonlyArray<{ readonly x: string; readonly y: number }>;
      };
      const twoSeries = chartType === "stacked-bar";
      const series = [
        {
          seriesId: "a",
          label: "A",
          points: points ?? [
            { x: "One", y: 2 },
            { x: "Two", y: 3 },
          ],
        },
        ...(twoSeries
          ? [
              {
                seriesId: "b",
                label: "B",
                points: [
                  { x: "One", y: 1 },
                  { x: "Two", y: 4 },
                ],
              },
            ]
          : []),
      ];
      expect(() =>
        decodeCanvasBlock({
          blockId: "chart",
          schemaVersion: 33,
          kind: "chart",
          chartType,
          series,
          ...rest,
        }),
      ).toThrow(message);
    });

    it("refuses an image block that names two pictures or none", () => {
      expect(() =>
        decodeCanvasBlock({
          ...screenshot,
          browserCaptureId: "22222222-2222-4222-8222-222222222222",
        }),
      ).toThrow(/exactly one of sourceId, generatedImageId, keptImage, or browserCaptureId/);
      const { keptImage: _keptImage, ...none } = screenshot;
      expect(() => decodeCanvasBlock(none)).toThrow(/exactly one of/);
    });

    it("declares an image block's kept copy as the one asset the host resolves, by digest and size", () => {
      const keptImage = { sha256: "c".repeat(64), byteLength: 48_213 };
      expect(canvasImageBlockAssets({ keptImage })).toEqual([
        { assetId: "image", source: { kind: "kept-image", ...keptImage } },
      ]);
      expect(canvasImageBlockDrawsPicture({})).toBe(false);
      // A path never reaches a definition: the host keeps the file's bytes when the block is written.
      expect(() =>
        decodeCanvasBlock({ ...screenshot, keptImage: undefined, projectFile: "a.png" }),
      ).toThrow();
      expect(() =>
        decodeCanvasBlock({ ...screenshot, keptImage: { sha256: "not-a-digest", byteLength: 1 } }),
      ).toThrow();
    });
  });

  it("gates video, spreadsheet, mockup layout/style, flow scenarios, and directions at version 31", () => {
    const videoBlock = {
      blockId: "clip-1",
      schemaVersion: 31,
      kind: "video",
      generatedVideoJobId: "11111111-1111-4111-8111-111111111111",
      alt: "Launch teaser",
      caption: "Generated product clip",
    } as const;
    const spreadsheetBlock = {
      blockId: "sheet-1",
      schemaVersion: 31,
      kind: "spreadsheet",
      title: "Q1 Model",
      sheets: [
        {
          sheetId: "main",
          name: "Summary",
          columns: [
            { id: "item", label: "Item", type: "text" as const },
            {
              id: "amount",
              label: "Amount",
              type: "currency" as const,
              currencyCode: "USD" as const,
            },
          ],
          rows: [
            { id: "r1", cells: ["Revenue", 1200] },
            { id: "r2", cells: ["Total", { formula: "=SUM(B1:B1)", cached: 1200 }] },
          ],
        },
      ],
    } as const;
    const decoded = decodeCanvasDefinition({
      ...definition,
      schemaVersion: 31,
      blocks: [videoBlock, spreadsheetBlock],
    });
    expect(decoded.blocks).toHaveLength(2);
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: 30,
        blocks: [videoBlock],
      }),
    ).toThrow(/artifact schema version 31/);
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: 30,
        blocks: [spreadsheetBlock],
      }),
    ).toThrow(/artifact schema version 31/);
  });

  it("lets an image block draw a generated image from version 30, and keeps the reference through a version round trip", () => {
    const generated = {
      blockId: "generated",
      schemaVersion: CANVAS_GENERATED_IMAGE_BLOCK_SCHEMA_VERSION,
      kind: "image",
      generatedImageId: "11111111-1111-4111-8111-111111111111",
      alt: "A lighthouse at dusk",
      caption: "Cover art",
    } as const;
    const current = {
      ...definition,
      schemaVersion: CANVAS_GENERATED_IMAGE_BLOCK_SCHEMA_VERSION,
      blocks: [generated],
    };
    expect(decodeCanvasDefinition(current).blocks).toEqual([generated]);
    // A replayed version decodes the same envelope the journal stored.
    const version = {
      schemaVersion: CANVAS_GENERATED_IMAGE_BLOCK_SCHEMA_VERSION,
      canvasId: ids.canvas,
      versionId: ids.version,
      sequence: 2,
      definition: current,
      createdBy: provenance.actor,
      createdAt: "2026-08-01T21:00:01.000Z",
    } as const;
    expect(decodeCanvasVersion(version).definition.blocks).toEqual([generated]);
    expect(() =>
      decodeCanvasDefinition({ ...current, schemaVersion: CANVAS_DECISION_FORM_SCHEMA_VERSION }),
    ).toThrow(/generated image requires artifact schema version 30/);
    expect(() => decodeCanvasBlock({ ...generated, sourceId: ids.source })).toThrow();
    const { generatedImageId: _omitted, ...neither } = generated;
    expect(() => decodeCanvasBlock(neither)).toThrow();
    expect(() => decodeCanvasBlock({ ...generated, generatedImageId: "not-a-uuid" })).toThrow();
  });

  it("keeps every version through the current one decodable when it gates nothing new", () => {
    for (const schemaVersion of [15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]) {
      const decoded = decodeCanvasDefinition({
        ...definition,
        schemaVersion,
        blocks: [text("a", schemaVersion)],
      });
      expect(decoded.schemaVersion).toBe(schemaVersion);
    }
  });

  it("decodes a tab that holds a dashboard, which places the tiles", () => {
    const board = {
      blockId: "board",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "dashboard",
      title: "Launch metrics",
      cells: [{ blockId: "dau" }],
    } as const;
    const dau = {
      blockId: "dau",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label: "Daily players",
      value: 48200,
    } as const;
    const withBoard = {
      ...tabs,
      panes: [
        { label: "Metrics", blockIds: ["board"] },
        { label: "Loop", blockIds: ["b"] },
      ],
    } as const;
    const decoded = decodeCanvasDefinition({
      ...definition,
      blocks: [withBoard, board, dau, text("b")],
    });
    expect(decoded.blocks.slice(0, 2)).toEqual([withBoard, board]);
  });

  it("refuses tabs in a document that declares the version before them", () => {
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: 18,
        blocks: [{ ...tabs, schemaVersion: 18 }, text("a", 18), text("b", 18)],
      }),
    ).toThrow();
  });

  it("refuses a tab strip of one pane, an unlabeled pane, and an empty pane", () => {
    const [first, second] = tabs.panes;
    expect(() => decodeCanvasBlock({ ...tabs, panes: [first] })).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...tabs, panes: [{ ...first, label: "" }, second] }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...tabs, panes: [{ ...first, blockIds: [] }, second] }),
    ).toThrow();
  });
});

describe("design fields and richer diagrams", () => {
  const document = {
    schemaVersion: CANVAS_DESIGN_FIELDS_SCHEMA_VERSION,
    title: "Launch deck",
    provenance,
    sourceManifest: [],
  } as const;
  const deck = {
    blockId: "deck",
    schemaVersion: CANVAS_DESIGN_FIELDS_SCHEMA_VERSION,
    kind: "design",
    title: "Launch deck",
    size: "slide",
    theme: "brand",
    brand: { "color-primary": "#1a73e8", "font-heading": "Georgia, serif", "radius-card": "8px" },
    frames: [
      { frameId: "intro", title: "Intro", html: "<h1>Hi</h1>", notes: "Open with the demo." },
      { frameId: "close", title: "Close", html: "<h1>Bye</h1>" },
    ],
    assets: [
      {
        assetId: "shot",
        source: { kind: "browser-capture", captureId: "99999999-9999-4999-8999-999999999999" },
      },
    ],
  } as const;
  const architecture = {
    blockId: "arch",
    schemaVersion: CANVAS_DESIGN_FIELDS_SCHEMA_VERSION,
    kind: "diagram",
    nodes: [
      { nodeId: "web", label: "Web app", icon: "browser", detail: "React" },
      { nodeId: "db", label: "Orders", icon: "database" },
    ],
    edges: [{ edgeId: "e1", source: "web", target: "db" }],
    groups: [
      { groupId: "region", label: "Region", nodeIds: [] },
      { groupId: "data", label: "Data", nodeIds: ["db"], parentGroupId: "region" },
    ],
  } as const;

  it("decodes frame notes, a brand, a captured-page asset, and diagram icons and nesting at version 21", () => {
    const decoded = decodeCanvasDefinition({ ...document, blocks: [deck, architecture] });
    expect(decoded.blocks).toEqual([deck, architecture]);
  });

  it("keeps a version 20 document without the new fields decodable", () => {
    const older = {
      ...document,
      schemaVersion: 20,
      blocks: [
        {
          ...architecture,
          schemaVersion: 20,
          nodes: [{ nodeId: "web", label: "Web app" }],
          edges: [],
          groups: [{ groupId: "region", label: "Region", nodeIds: ["web"] }],
        },
        {
          ...deck,
          schemaVersion: 20,
          theme: "workspace",
          brand: undefined,
          assets: undefined,
          frames: [{ frameId: "intro", title: "Intro", html: "<h1>Hi</h1>" }],
        },
      ],
    };
    expect(decodeCanvasDefinition(older).schemaVersion).toBe(20);
  });

  it("refuses each new field in a document that declares version 20", () => {
    const frameNotes = { ...deck, theme: undefined, brand: undefined, assets: undefined };
    const brandOnly = { ...deck, frames: [deck.frames[1]], assets: undefined };
    const captureOnly = { ...deck, theme: undefined, brand: undefined, frames: [deck.frames[1]] };
    for (const block of [frameNotes, brandOnly, captureOnly, architecture]) {
      expect(() =>
        decodeCanvasDefinition({
          ...document,
          schemaVersion: 20,
          blocks: [{ ...block, schemaVersion: 20 }],
        }),
      ).toThrow();
    }
  });

  it("bounds notes, the brand, the node detail, and the icon list", () => {
    const [intro] = deck.frames;
    const tooLong = "x".repeat(CANVAS_MAX_DESIGN_NOTES_LENGTH + 1);
    expect(() => decodeCanvasBlock({ ...deck, frames: [{ ...intro, notes: tooLong }] })).toThrow();
    expect(() => decodeCanvasBlock({ ...deck, frames: [{ ...intro, notes: "" }] })).toThrow();
    const crowded = Object.fromEntries(
      Array.from({ length: CANVAS_MAX_DESIGN_BRAND_TOKENS + 1 }, (_value, index) => [
        `color-c${String(index)}`,
        "#fff",
      ]),
    );
    expect(() => decodeCanvasBlock({ ...deck, brand: crowded })).toThrow();
    expect(() => decodeCanvasBlock({ ...deck, brand: { "margin-top": "4px" } })).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...architecture,
        nodes: [
          { nodeId: "web", label: "Web", detail: "d".repeat(CANVAS_MAX_DIAGRAM_DETAIL_LENGTH + 1) },
        ],
        groups: [],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...architecture,
        nodes: [{ nodeId: "web", label: "Web", icon: "vendor-logo" }],
        groups: [],
      }),
    ).toThrow();
  });
});

describe("chart titles and point callouts", () => {
  const trend = {
    blockId: "subscribers",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "chart",
    chartType: "line",
    title: "Up 2,304 subscribers this year",
    subtitle: "Email subscribers per month",
    series: [
      {
        seriesId: "subscribers",
        label: "Subscribers",
        points: [
          { x: "Jan", y: 7_808, note: "+344" },
          { x: "Feb", y: 8_320 },
          { x: "Sep", y: 9_400, emphasis: true },
        ],
      },
    ],
  } as const;

  it("decodes a chart that states its finding and calls out its readings", () => {
    expect(decodeCanvasBlock(trend)).toMatchObject({
      title: "Up 2,304 subscribers this year",
      subtitle: "Email subscribers per month",
      series: [{ points: [{ note: "+344" }, { x: "Feb" }, { emphasis: true }] }],
    });
  });

  it("refuses a title, subtitle, note, or emphasis in a document older than the version that introduced them", () => {
    const older = { ...trend, schemaVersion: CANVAS_DESIGN_FIELDS_SCHEMA_VERSION };
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: CANVAS_DESIGN_FIELDS_SCHEMA_VERSION,
        blocks: [older],
      }),
    ).toThrow(/schema version 22/);
    const { title: _title, subtitle: _subtitle, ...untitled } = older;
    expect(() =>
      decodeCanvasDefinition({
        ...definition,
        schemaVersion: CANVAS_DESIGN_FIELDS_SCHEMA_VERSION,
        blocks: [
          {
            ...untitled,
            series: [{ ...older.series[0], points: [{ x: "Jan", y: 1, emphasis: true }] }],
          },
        ],
      }),
    ).toThrow(/schema version 22/);
  });

  it("refuses a callout on a chart with no single point to label", () => {
    expect(() =>
      decodeCanvasBlock({
        ...trend,
        chartType: "pie",
        series: [{ seriesId: "s", label: "Share", points: [{ x: "A", y: 1, note: "most" }] }],
      }),
    ).toThrow();
  });

  it("refuses more than twelve notes on one chart", () => {
    const points = Array.from({ length: 13 }, (_, index) => ({
      x: String(index),
      y: index,
      note: `+${String(index)}`,
    }));
    expect(() =>
      decodeCanvasBlock({ ...trend, series: [{ seriesId: "s", label: "S", points }] }),
    ).toThrow();
  });
});

describe("choice block", () => {
  const choice = {
    blockId: "pick-plan",
    schemaVersion: CANVAS_CHOICE_SCHEMA_VERSION,
    kind: "choice",
    prompt: "Which rollout should we take?",
    questions: [
      {
        id: "rollout",
        prompt: "Rollout",
        selection: "single",
        options: [
          { id: "staged", label: "Staged", description: "Ten percent a day", recommended: true },
          { id: "all", label: "All at once" },
        ],
      },
      {
        id: "regions",
        prompt: "Regions first",
        selection: "multiple",
        options: [
          { id: "eu", label: "Europe" },
          { id: "us", label: "Americas" },
        ],
        allowCustom: false,
      },
    ],
  } as const;
  const document = {
    schemaVersion: CANVAS_CHOICE_SCHEMA_VERSION,
    title: "Rollout",
    provenance,
    sourceManifest: [],
  } as const;

  it("decodes a prompt with questions shaped like the inline questionnaire", () => {
    expect(decodeCanvasDefinition({ ...document, blocks: [choice] }).blocks).toEqual([choice]);
  });

  it("refuses a document that declares a version before the choice block", () => {
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: CANVAS_CHOICE_SCHEMA_VERSION - 1,
        blocks: [{ ...choice, schemaVersion: CANVAS_CHOICE_SCHEMA_VERSION - 1 }],
      }),
    ).toThrow(/choice block requires artifact schema version 27/);
  });

  it("holds the questionnaire's per-question bounds: at least one question with distinct ids and valid limits", () => {
    const [first, second] = choice.questions;
    expect(() => decodeCanvasBlock({ ...choice, questions: [] })).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...choice, questions: [first, { ...second, id: "rollout" }] }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...choice, questions: [{ ...first, maxSelections: 2 }] }),
    ).toThrow();
    expect(() => decodeCanvasBlock({ ...choice, prompt: "" })).toThrow();
    expect(() => decodeCanvasBlock({ ...choice, prompt: "x".repeat(1_025) })).toThrow();
  });

  it("asks as many questions as a long decision list needs, unlike the four of an inline questionnaire", () => {
    const [first] = choice.questions;
    const questions = Array.from({ length: 40 }, (_, n) => ({ ...first, id: `q${String(n)}` }));
    expect(decodeCanvasBlock({ ...choice, questions })).toMatchObject({ questions });
  });

  it("groups questions into sections at version 29 and refuses a grouping that misplaces one", () => {
    const [first] = choice.questions;
    const questions = [
      { ...first, id: "a", allowNote: false },
      { ...first, id: "b" },
    ];
    const sections = [
      { id: "s1", title: "Access", intro: "Who may do it", questionIds: ["a"] },
      { id: "s2", title: "Reach", questionIds: ["b"] },
    ];
    const form = {
      ...choice,
      schemaVersion: CANVAS_DECISION_FORM_SCHEMA_VERSION,
      questions,
      sections,
    };
    expect(
      decodeCanvasDefinition({
        ...document,
        schemaVersion: CANVAS_DECISION_FORM_SCHEMA_VERSION,
        blocks: [form],
      }).blocks,
    ).toEqual([form]);
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: 28,
        blocks: [{ ...form, schemaVersion: 28 }],
      }),
    ).toThrow(/sections and per-question notes require artifact schema version 29/);
    for (const bad of [
      [{ id: "s1", title: "Only", questionIds: ["a"] }],
      [
        { id: "s1", title: "A", questionIds: ["a", "b"] },
        { id: "s2", title: "B", questionIds: ["b"] },
      ],
      [
        { id: "s1", title: "A", questionIds: ["a"] },
        { id: "s1", title: "B", questionIds: ["b"] },
      ],
      [{ id: "s1", title: "A", questionIds: ["a", "zz", "b"] }],
    ]) {
      expect(() => decodeCanvasBlock({ ...form, sections: bad })).toThrow();
    }
  });

  it("refuses an answer or any field the block does not define", () => {
    expect(() => decodeCanvasBlock({ ...choice, answer: ["staged"] })).toThrow();
  });

  it("names the Canvas behind an option as a look or a template from its own version", () => {
    const candidates = [
      {
        questionId: "rollout",
        optionId: "staged",
        canvasId: "00000000-0000-4000-8000-0000000000c1",
        keep: "look",
      },
      {
        questionId: "rollout",
        optionId: "staged",
        canvasId: "00000000-0000-4000-8000-0000000000c1",
        keep: "template",
      },
    ] as const;
    const offered = {
      ...choice,
      schemaVersion: CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION,
      candidates,
    };
    expect(
      decodeCanvasDefinition({
        ...document,
        schemaVersion: CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION,
        blocks: [offered],
      }).blocks,
    ).toEqual([offered]);
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION - 1,
        blocks: [{ ...offered, schemaVersion: CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION - 1 }],
      }),
    ).toThrow(/candidates require artifact schema version/);
    const [look] = candidates;
    for (const bad of [
      [{ ...look, questionId: "nowhere" }],
      [{ ...look, optionId: "eu" }],
      [look, look],
      [{ ...look, keep: "file" }],
      [{ ...look, canvasId: "not-a-canvas" }],
    ]) {
      expect(() => decodeCanvasBlock({ ...offered, candidates: bad })).toThrow();
    }
  });
});

describe("map block at version 34", () => {
  const mapBlock = {
    blockId: "kyoto-route",
    schemaVersion: CANVAS_MAP_SCHEMA_VERSION,
    kind: "map" as const,
    title: "Two days in Kyoto",
    subtitle: "Six stops from Fushimi Inari to Arashiyama",
    markers: [
      {
        markerId: "inari",
        label: "Fushimi Inari Taisha",
        lat: 34.9671,
        lng: 135.7727,
        order: 1,
        note: "Start at 07:00 before the tour groups.",
        tone: "success" as const,
      },
      {
        markerId: "kiyomizu",
        label: "Kiyomizu-dera",
        lat: 34.9949,
        lng: 135.785,
        order: 2,
        note: "Walk down Sannenzaka afterwards.",
      },
    ],
    routes: [
      {
        routeId: "day-1",
        label: "Day 1 walk",
        markerIds: ["inari", "kiyomizu"],
        style: "solid" as const,
        tone: "success" as const,
        distanceLabel: "11.4 km",
        durationLabel: "2 days",
      },
    ],
  };

  const document = {
    schemaVersion: CANVAS_MAP_SCHEMA_VERSION,
    title: "Kyoto weekend",
    provenance: {
      hostId: "11111111-1111-4111-8111-111111111111",
      projectId: "22222222-2222-4222-8222-222222222222",
      mode: "chat" as const,
      threadId: "33333333-3333-4333-8333-333333333333",
      providerInstanceId: "44444444-4444-4444-8444-444444444444",
      modelId: "octant-test-model",
      actor: { kind: "agent" as const, actorId: "55555555-5555-4555-8555-555555555555" },
      createdAt: "2026-12-05T10:00:00.000Z",
    },
    sourceManifest: [],
  };

  it("decodes a map block at version 34 and refuses it at version 33", () => {
    const decoded = decodeCanvasDefinition({ ...document, blocks: [mapBlock] });
    expect(decoded.blocks).toEqual([mapBlock]);
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: 33,
        blocks: [{ ...mapBlock, schemaVersion: 33 }],
      }),
    ).toThrow(/34/);
  });

  it("refuses out-of-range Web Mercator coordinates and invalid zoom levels", () => {
    expect(() =>
      decodeCanvasBlock({
        ...mapBlock,
        markers: [{ ...mapBlock.markers[0], lat: 89.5 }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...mapBlock,
        zoom: 19,
      }),
    ).toThrow();
  });
});

describe("whiteboard block at version 45", () => {
  const board = {
    blockId: "retro",
    schemaVersion: CANVAS_WHITEBOARD_SCHEMA_VERSION,
    kind: "whiteboard" as const,
    title: "Sprint retro",
    items: [
      { itemId: "kept", type: "note" as const, text: "Pairing on reviews", x: 40, y: 80 },
      {
        itemId: "change",
        type: "note" as const,
        text: "Fewer status meetings",
        x: 420,
        y: 80,
        tone: "accent" as const,
      },
      {
        itemId: "heading",
        type: "text" as const,
        text: "What next",
        x: 40,
        y: 0,
        size: "title" as const,
      },
      {
        itemId: "goal",
        type: "shape" as const,
        shape: "diamond" as const,
        label: "Ship weekly",
        x: 260,
        y: 320,
        width: 160,
        height: 120,
      },
    ],
    connectors: [{ connectorId: "to-goal", from: "kept", to: "goal", label: "leads to" }],
    sections: [
      { sectionId: "went-well", label: "Went well", x: 0, y: 40, width: 360, height: 240 },
    ],
  };
  const document = {
    schemaVersion: CANVAS_WHITEBOARD_SCHEMA_VERSION,
    title: "Retro board",
    provenance,
    sourceManifest: [],
  } as const;

  it("decodes a whiteboard at version 45 and refuses it at version 44", () => {
    const decoded = decodeCanvasDefinition({ ...document, blocks: [board] });
    expect(decoded.blocks).toEqual([board]);
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: 44,
        blocks: [{ ...board, schemaVersion: 44 }],
      }),
    ).toThrow(/45/);
  });

  it("refuses an empty board, a fractional position, a shape without a size, and a warning tint", () => {
    expect(() => decodeCanvasBlock({ ...board, items: [] })).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...board, items: [{ ...board.items[0], x: 12.5 }] }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...board,
        items: [{ itemId: "box", type: "shape", shape: "rectangle", x: 0, y: 0 }],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasBlock({ ...board, items: [{ ...board.items[0], x: 20_001 }] }),
    ).toThrow();
    // A tint groups notes; the warning role reads as amber, so a board has none.
    expect(() =>
      decodeCanvasBlock({ ...board, items: [{ ...board.items[0], tone: "warning" }] }),
    ).toThrow();
  });
});

/** The item a fixture holds at an index it always fills. */
function present<T>(item: T | undefined): T {
  if (item === undefined) throw new Error("Expected the fixture to hold this item.");
  return item;
}

describe("waterfall, bullet, and slope charts at version 48", () => {
  const waterfall = {
    blockId: "bridge",
    schemaVersion: CANVAS_CHANGE_CHARTS_SCHEMA_VERSION,
    kind: "chart" as const,
    chartType: "waterfall" as const,
    unit: "k",
    series: [
      {
        seriesId: "profit",
        label: "Profit",
        points: [
          { x: "Opening", y: 100, total: true as const },
          { x: "Sales", y: 40 },
          { x: "Costs", y: -15 },
          { x: "Closing", y: 125, total: true as const },
        ],
      },
    ],
  };
  const bullet = {
    blockId: "targets",
    schemaVersion: CANVAS_CHANGE_CHARTS_SCHEMA_VERSION,
    kind: "chart" as const,
    chartType: "bullet" as const,
    series: [
      {
        seriesId: "sales",
        label: "Sales",
        points: [
          { x: "North", y: 84, target: 90, bands: [60, 80, 100] },
          { x: "South", y: 112, target: 100 },
        ],
      },
    ],
  };
  const slope = {
    blockId: "shift",
    schemaVersion: CANVAS_CHANGE_CHARTS_SCHEMA_VERSION,
    kind: "chart" as const,
    chartType: "slope" as const,
    series: ["team", "free"].map((seriesId, index) => ({
      seriesId,
      label: seriesId,
      points: [
        { x: "Spring", y: 7 + index },
        { x: "Autumn", y: 8 - index },
      ],
    })),
  };
  const document = {
    schemaVersion: CANVAS_CHANGE_CHARTS_SCHEMA_VERSION,
    title: "Quarter in review",
    provenance,
    sourceManifest: [],
  } as const;

  it("decodes each at version 48 and refuses it in a document that declares 47", () => {
    const decoded = decodeCanvasDefinition({ ...document, blocks: [waterfall, bullet, slope] });
    expect(decoded.blocks).toEqual([waterfall, bullet, slope]);
    for (const block of [waterfall, bullet, slope]) {
      expect(() =>
        decodeCanvasDefinition({
          ...document,
          schemaVersion: 47,
          blocks: [{ ...block, schemaVersion: 47 }],
        }),
      ).toThrow("Waterfall, bullet, and slope charts require artifact schema version 48.");
    }
  });

  it("asks a waterfall for one series of labeled steps within the step budget", () => {
    expect(() =>
      decodeCanvasBlock({ ...waterfall, series: [...waterfall.series, ...slope.series] }),
    ).toThrow(/one series of labeled steps/);
    const steps = Array.from({ length: CANVAS_MAX_WATERFALL_STEPS + 1 }, (_value, index) => ({
      x: `Step ${String(index)}`,
      y: 1,
    }));
    expect(() =>
      decodeCanvasBlock({ ...waterfall, series: [{ ...waterfall.series[0], points: steps }] }),
    ).toThrow(/at most 32 steps/);
    expect(() =>
      decodeCanvasBlock({
        ...waterfall,
        series: [
          {
            ...waterfall.series[0],
            points: [
              { x: "Sales", y: 1 },
              { x: "Sales", y: 2 },
            ],
          },
        ],
      }),
    ).toThrow(/each step once/);
  });

  it("asks every bullet row for its target and holds its bands to three", () => {
    const [north, south] = present(bullet.series[0]).points;
    if (north === undefined || south === undefined) throw new Error("Expected two rows.");
    expect(() =>
      decodeCanvasBlock({
        ...bullet,
        series: [{ ...bullet.series[0], points: [north, { x: south.x, y: south.y }] }],
      }),
    ).toThrow(/Every bullet row names its target/);
    expect(() =>
      decodeCanvasBlock({
        ...bullet,
        series: [
          {
            ...bullet.series[0],
            points: [
              {
                ...north,
                bands: Array.from({ length: CANVAS_MAX_BULLET_BANDS + 1 }, (_v, i) => i + 1),
              },
            ],
          },
        ],
      }),
    ).toThrow();
  });

  it("asks every slope series for two readings at the same two categories", () => {
    const [team, free] = slope.series;
    if (team === undefined || free === undefined) throw new Error("Expected two series.");
    expect(() =>
      decodeCanvasBlock({
        ...slope,
        series: [team, { ...free, points: [...free.points, { x: "Winter", y: 6 }] }],
      }),
    ).toThrow(/same two categories/);
    expect(() =>
      decodeCanvasBlock({
        ...slope,
        series: [team, { ...free, points: [free.points[1], free.points[0]] }],
      }),
    ).toThrow(/same two categories/);
    expect(() =>
      decodeCanvasBlock({
        ...slope,
        series: [{ ...team, points: [team.points[0], { x: "Spring", y: 9 }] }],
      }),
    ).toThrow(/two different categories/);
    const many = Array.from({ length: CANVAS_MAX_SLOPE_SERIES + 1 }, (_value, index) => ({
      ...team,
      seriesId: `s${String(index)}`,
    }));
    expect(() => decodeCanvasBlock({ ...slope, series: many })).toThrow(/at most 24 series/);
  });

  it("keeps a total to a waterfall, a target and bands to a bullet, and all three off a sheet", () => {
    expect(() =>
      decodeCanvasBlock({
        ...slope,
        series: [
          {
            ...slope.series[0],
            points: [{ x: "Spring", y: 7, total: true }, present(slope.series[0]).points[1]],
          },
        ],
      }),
    ).toThrow(/Only a waterfall chart marks a step as a total/);
    expect(() =>
      decodeCanvasBlock({
        ...waterfall,
        series: [{ ...waterfall.series[0], points: [{ x: "Opening", y: 100, target: 120 }] }],
      }),
    ).toThrow(/Only a bullet chart names a target or bands/);
    expect(() =>
      decodeCanvasBlock({
        ...waterfall,
        series: [],
        sourceSheet: {
          blockId: "sheet",
          sheetId: "main",
          categoryRange: "A2:A5",
          series: [{ label: "Profit", valueRange: "B2:B5" }],
        },
      }),
    ).toThrow(/holds its own readings rather than reading a sheet/);
    // Nor does a point of any other chart that reads a sheet carry them.
    const sheetBound = {
      blockId: "sheet-bars",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: "bar",
      sourceSheet: {
        blockId: "sheet",
        sheetId: "main",
        categoryRange: "A2:A5",
        series: [{ label: "Profit", valueRange: "B2:B5" }],
      },
    };
    for (const field of [{ total: true }, { target: 120 }, { bands: [80, 100] }]) {
      expect(() =>
        decodeCanvasBlock({
          ...sheetBound,
          series: [
            { seriesId: "profit", label: "Profit", points: [{ x: "Q1", y: 100, ...field }] },
          ],
        }),
      ).toThrow(/A chart that reads a sheet marks no point with total, target, or bands/);
    }
    expect(decodeCanvasBlock({ ...sheetBound, series: [] })).toMatchObject({ chartType: "bar" });
    // A unit follows every reading on these charts, as on a bar chart.
    expect(decodeCanvasBlock({ ...bullet, unit: "k" })).toMatchObject({ unit: "k" });
  });
});

describe("a chart's data story at version 49", () => {
  const chart = {
    blockId: "plans",
    schemaVersion: CANVAS_CHART_STORY_SCHEMA_VERSION,
    kind: "chart" as const,
    chartType: "line" as const,
    series: [
      {
        seriesId: "team",
        label: "Team",
        points: [
          { x: "Q1", y: 410 },
          { x: "Q2", y: 520 },
          { x: "Q3", y: 760 },
          { x: "Q4", y: 980 },
        ],
      },
      {
        seriesId: "pro",
        label: "Pro",
        points: [
          { x: "Q1", y: 690 },
          { x: "Q2", y: 720 },
          { x: "Q3", y: 740 },
          { x: "Q4", y: 760 },
        ],
      },
    ],
    story: [
      { stepId: "start", label: "Pro led", text: "Pro began ahead.", highlight: ["pro"] },
      {
        stepId: "turn",
        label: "Team caught up",
        text: "Team grew through the summer.",
        range: { from: "Q2", to: "Q4" },
        note: { seriesId: "team", x: "Q3", text: "Launch" },
      },
    ],
  };
  const document = {
    schemaVersion: CANVAS_CHART_STORY_SCHEMA_VERSION,
    title: "Plans",
    provenance,
    sourceManifest: [],
  } as const;
  const withStep = (step: Record<string, unknown>) => ({
    ...chart,
    story: [chart.story[0], { stepId: "next", label: "Next", text: "Then.", ...step }],
  });

  it("decodes a story at version 49 and refuses it in a document that declares 48", () => {
    expect(decodeCanvasDefinition({ ...document, blocks: [chart] }).blocks).toEqual([chart]);
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: 48,
        blocks: [{ ...chart, schemaVersion: 48 }],
      }),
    ).toThrow("A chart's data story requires artifact schema version 49.");
  });

  it("tells a story only on a line, area, scatter, bar, or grouped bar chart of its own readings", () => {
    expect(() =>
      decodeCanvasBlock({
        ...chart,
        chartType: "pie",
        series: [chart.series[0]],
        story: [
          { stepId: "a", label: "A", text: "A." },
          { stepId: "b", label: "B", text: "B." },
        ],
      }),
    ).toThrow(/Only a line, area, scatter, bar, or grouped bar chart tells a data story/);
    expect(() => decodeCanvasBlock({ ...chart, smallMultiples: true })).toThrow(
      /rather than as small multiples/,
    );
    expect(() =>
      decodeCanvasBlock({
        ...chart,
        series: [],
        sourceSheet: {
          blockId: "sheet",
          sheetId: "main",
          categoryRange: "A2:A5",
          series: [{ label: "Team", valueRange: "B2:B5" }],
        },
      }),
    ).toThrow(/tells a data story holds its own readings/);
  });

  it("holds a story to two to twelve steps, each listed once", () => {
    expect(() => decodeCanvasBlock({ ...chart, story: [chart.story[0]] })).toThrow();
    const many = Array.from({ length: CANVAS_MAX_CHART_STORY_STEPS + 1 }, (_value, index) => ({
      stepId: `s${String(index)}`,
      label: "Step",
      text: "Text.",
    }));
    expect(() => decodeCanvasBlock({ ...chart, story: many })).toThrow();
    expect(() =>
      decodeCanvasBlock({
        ...chart,
        story: [chart.story[0], { ...chart.story[1], stepId: "start" }],
      }),
    ).toThrow(/lists each step once/);
  });

  it("names only series, categories, and readings the chart holds", () => {
    expect(() => decodeCanvasBlock(withStep({ highlight: ["free"] }))).toThrow(
      /highlights only series the chart holds/,
    );
    expect(() => decodeCanvasBlock(withStep({ highlight: ["team", "team"] }))).toThrow(
      /highlights each series once/,
    );
    for (const range of [
      { from: "Q4", to: "Q2" },
      { from: "Q2", to: "Q2" },
      { from: "Q0", to: "Q2" },
      { from: 1, to: 2 },
    ]) {
      expect(() => decodeCanvasBlock(withStep({ range }))).toThrow(/story step's range/);
    }
    expect(() =>
      decodeCanvasBlock(withStep({ note: { seriesId: "team", x: "Q9", text: "Gone" } })),
    ).toThrow(/note sits on a reading the chart holds/);
    expect(() =>
      decodeCanvasBlock(
        withStep({
          range: { from: "Q3", to: "Q4" },
          note: { seriesId: "pro", x: "Q1", text: "Before" },
        }),
      ),
    ).toThrow(/note sits on a reading inside its range/);
  });

  it("reads a range over numbers as an interval that keeps a reading of every series", () => {
    const numeric = {
      ...chart,
      chartType: "scatter" as const,
      series: [
        {
          seriesId: "a",
          label: "A",
          points: [
            { x: 1, y: 2 },
            { x: 4, y: 3 },
          ],
        },
        {
          seriesId: "b",
          label: "B",
          points: [
            { x: 2, y: 5 },
            { x: 9, y: 1 },
          ],
        },
      ],
      story: [
        { stepId: "all", label: "All", text: "Every reading." },
        { stepId: "early", label: "Early", text: "The first readings.", range: { from: 0, to: 3 } },
      ],
    };
    expect(decodeCanvasBlock(numeric)).toMatchObject({ story: numeric.story });
    expect(() =>
      decodeCanvasBlock({
        ...numeric,
        story: [numeric.story[0], { ...numeric.story[1], range: { from: 0, to: 1.5 } }],
      }),
    ).toThrow(/keeps a reading of every series/);
    expect(() =>
      decodeCanvasBlock({
        ...numeric,
        story: [numeric.story[0], { ...numeric.story[1], range: { from: "Q1", to: "Q2" } }],
      }),
    ).toThrow(/story step's range/);
  });
});

describe("looks at version 35", () => {
  const document = {
    schemaVersion: CANVAS_LOOKS_SCHEMA_VERSION,
    title: "Quarterly review",
    provenance,
    sourceManifest: [],
  } as const;
  const look = {
    "color-scheme": "dark",
    "color-background": "#101014",
    "color-text": "#f4f4f5",
    "color-primary": "#7dd3fc",
    "font-heading": "Fraunces, serif",
    "font-body": "Plus Jakarta Sans, sans-serif",
  } as const;
  const deck = {
    blockId: "deck",
    schemaVersion: CANVAS_LOOKS_SCHEMA_VERSION,
    kind: "design",
    title: "Quarter in review",
    size: "slide",
    theme: "brand",
    brand: look,
    frames: [{ frameId: "intro", title: "Intro", html: "<h1>Q4</h1>" }],
  } as const;

  it("reads a brand's scheme and whether it uses the look fields", () => {
    expect(canvasBrandScheme(look)).toBe("dark");
    expect(canvasBrandScheme({ "color-scheme": " Light " })).toBe("light");
    expect(canvasBrandScheme({ "color-scheme": "#ffffff" })).toBeUndefined();
    expect(canvasBrandScheme({ "color-primary": "#1a73e8" })).toBeUndefined();
    expect(canvasBrandUsesLookFields(look)).toBe(true);
    expect(canvasBrandUsesLookFields({ "font-body": "Geist Mono, monospace" })).toBe(true);
    expect(canvasBrandUsesLookFields({ "font-body": "Georgia, serif" })).toBe(false);
    expect(canvasBrandUsesLookFields({ "color-scheme": "#000000" })).toBe(false);
    expect(canvasBrandUsesLookFields(undefined)).toBe(false);
  });

  it("decodes a look on a design and on the design system at version 35", () => {
    const decoded = decodeCanvasDefinition({
      ...document,
      designSystem: { name: "Stage", brand: look },
      blocks: [deck],
    });
    expect(decoded.designSystem?.brand).toEqual(look);
    expect(decoded.blocks).toEqual([deck]);
  });

  it("refuses a look in a document that declares version 34", () => {
    const older = { ...document, schemaVersion: CANVAS_MAP_SCHEMA_VERSION };
    expect(() =>
      decodeCanvasDefinition({
        ...older,
        blocks: [{ ...deck, schemaVersion: CANVAS_MAP_SCHEMA_VERSION }],
      }),
    ).toThrow(/35/);
    expect(() =>
      decodeCanvasDefinition({
        ...older,
        designSystem: { name: "Editorial", brand: { "font-heading": "Fraunces, serif" } },
        blocks: [],
      }),
    ).toThrow(/35/);
  });

  it("keeps a version 34 brand without a scheme or a bundled face decodable", () => {
    const brand = { "color-primary": "#1a73e8", "font-heading": "Georgia, serif" };
    const decoded = decodeCanvasDefinition({
      ...document,
      schemaVersion: CANVAS_MAP_SCHEMA_VERSION,
      designSystem: { name: "Brand", brand },
      blocks: [{ ...deck, schemaVersion: CANVAS_MAP_SCHEMA_VERSION, brand }],
    });
    expect(decoded.schemaVersion).toBe(CANVAS_MAP_SCHEMA_VERSION);
  });
});

describe("the deck kit at version 37", () => {
  const document = {
    schemaVersion: CANVAS_DECK_KIT_SCHEMA_VERSION,
    title: "Platform review",
    provenance,
    sourceManifest: [],
  } as const;
  const at = (version: number) => ({ schemaVersion: version });
  const system = (version: number) => ({
    ...at(version),
    blockId: "system",
    kind: "diagram",
    nodes: [
      { nodeId: "web", label: "Web" },
      { nodeId: "api", label: "API" },
    ],
    edges: [{ edgeId: "web-api", source: "web", target: "api" }],
  });
  const arr = (version: number) => ({
    ...at(version),
    blockId: "arr",
    kind: "metric",
    label: "ARR",
    value: 12,
  });
  const deck = (version: number, extra: Record<string, unknown> = {}) => ({
    ...at(version),
    blockId: "deck",
    kind: "deck",
    title: "Platform review",
    slides: [
      { slideId: "a", blockId: "arr" },
      { slideId: "b", blockId: "arr" },
    ],
    ...extra,
  });

  it("decodes a slide's title, takeaway, layout, and builds, and a deck's transition and frame", () => {
    const dressed = deck(CANVAS_DECK_KIT_SCHEMA_VERSION, {
      transition: "push",
      header: "Platform review",
      footer: "Octant",
      slides: [
        {
          slideId: "a",
          blockId: "system",
          title: "Two tiers carry every request",
          takeaway: "The API is the only door.",
          layout: "split",
          builds: [{ anchor: "web" }, { anchor: "api", entrance: "fade" }],
        },
        { slideId: "b", blockId: "arr", layout: "big-number" },
      ],
    });
    const decoded = decodeCanvasDefinition({
      ...document,
      blocks: [
        system(CANVAS_DECK_KIT_SCHEMA_VERSION),
        arr(CANVAS_DECK_KIT_SCHEMA_VERSION),
        dressed,
      ],
    });
    expect(decoded.blocks[2]).toEqual(dressed);
  });

  it("decodes an image's focus and aspect and a video's poster moment", () => {
    const image = {
      ...at(CANVAS_DECK_KIT_SCHEMA_VERSION),
      blockId: "hero",
      kind: "image",
      keptImage: { sha256: "c".repeat(64), byteLength: 48_213 },
      alt: "A team at a whiteboard",
      focus: { x: 30, y: 60 },
      aspect: "16:9",
    };
    const decoded = decodeCanvasDefinition({ ...document, blocks: [image] });
    expect(decoded.blocks[0]).toMatchObject({ focus: { x: 30, y: 60 }, aspect: "16:9" });
    expect(() =>
      decodeCanvasDefinition({ ...document, blocks: [{ ...image, focus: { x: 101, y: 0 } }] }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({ ...document, blocks: [{ ...image, aspect: "2:1" }] }),
    ).toThrow();
  });

  it("refuses a build anchor that is not a token and an entrance or transition it does not know", () => {
    const blocks = (extra: Record<string, unknown>, slide: Record<string, unknown> = {}) => [
      system(CANVAS_DECK_KIT_SCHEMA_VERSION),
      arr(CANVAS_DECK_KIT_SCHEMA_VERSION),
      deck(CANVAS_DECK_KIT_SCHEMA_VERSION, {
        ...extra,
        slides: [
          { slideId: "a", blockId: "system", ...slide },
          { slideId: "b", blockId: "arr" },
        ],
      }),
    ];
    expect(() =>
      decodeCanvasDefinition({ ...document, blocks: blocks({}, { builds: [{ anchor: 'a"]' }] }) }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        blocks: blocks({}, { builds: [{ anchor: "web", entrance: "bounce" }] }),
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasDefinition({ ...document, blocks: blocks({ transition: "cube" }) }),
    ).toThrow();
  });

  it("refuses the kit's fields and the new slide kinds in a document that declares version 36", () => {
    const older = { ...document, schemaVersion: CANVAS_CHOICE_CANDIDATES_SCHEMA_VERSION };
    expect(() =>
      decodeCanvasDefinition({
        ...older,
        blocks: [arr(36), deck(36, { transition: "fade" })],
      }),
    ).toThrow(/37/);
    expect(() =>
      decodeCanvasDefinition({
        ...older,
        blocks: [
          system(36),
          arr(36),
          deck(36, {
            slides: [
              { slideId: "a", blockId: "system" },
              { slideId: "b", blockId: "arr" },
            ],
          }),
        ],
      }),
    ).toThrow(/37/);
    // A version 36 deck of the kinds it always showed still decodes.
    expect(decodeCanvasDefinition({ ...older, blocks: [arr(36), deck(36)] }).schemaVersion).toBe(
      36,
    );
  });

  it("says which blocks carry the kit", () => {
    const blocks = [system(37), arr(37)] as never;
    expect(canvasBlockUsesDeckKit(deck(37) as never, blocks)).toBe(false);
    expect(canvasBlockUsesDeckKit(deck(37, { footer: "Octant" }) as never, blocks)).toBe(true);
    expect(
      canvasBlockUsesDeckKit(
        deck(37, {
          slides: [
            { slideId: "a", blockId: "system" },
            { slideId: "b", blockId: "arr" },
          ],
        }) as never,
        blocks,
      ),
    ).toBe(true);
    expect(canvasBlockUsesDeckKit(arr(37) as never, blocks)).toBe(false);
  });
});

describe("a sheet's named ranges and summaries at version 50", () => {
  const sheet = {
    sheetId: "seats",
    name: "Seats",
    columns: [
      { id: "team", label: "Team", type: "text" as const },
      { id: "cost", label: "Cost", type: "number" as const },
    ],
    rows: [
      { id: "r1", cells: ["North", 120] },
      { id: "r2", cells: ["South", 80] },
    ],
  };
  const summary = {
    summaryId: "by-team",
    groupBy: ["team"],
    values: [{ columnId: "cost", total: "sum" as const }],
  };
  const book = {
    blockId: "seats-book",
    schemaVersion: CANVAS_SHEET_SUMMARIES_SCHEMA_VERSION,
    kind: "spreadsheet" as const,
    title: "Seats",
    sheets: [{ ...sheet, summaries: [summary] }],
    names: [{ name: "Costs", sheetId: "seats", range: "B1:B2" }],
  };
  const document = {
    schemaVersion: CANVAS_SHEET_SUMMARIES_SCHEMA_VERSION,
    title: "Seats",
    provenance,
    sourceManifest: [],
  } as const;

  it("decodes names and summaries at version 50 and refuses either in a document that declares 49", () => {
    expect(decodeCanvasDefinition({ ...document, blocks: [book] }).blocks).toEqual([book]);
    const { names: _names, ...summariesOnly } = book;
    const namesOnly = { ...book, sheets: [sheet] };
    for (const older of [summariesOnly, namesOnly]) {
      expect(() =>
        decodeCanvasDefinition({
          ...document,
          schemaVersion: 49,
          blocks: [{ ...older, schemaVersion: 49 }],
        }),
      ).toThrow("Named ranges and sheet summaries require artifact schema version 50.");
    }
  });

  it("names a range with a word no formula reads as anything else", () => {
    for (const name of ["Costs", "_total", "Q4_sales", "Rate2", "Year2026Q4", "FY20261231"]) {
      expect(canvasSpreadsheetNameIsValid(name)).toBe(true);
    }
    for (const name of ["Q4", "FY2026", "true", "R2C3", "R", "c", "Q4.Sales", "2026", "Net cost"]) {
      expect(canvasSpreadsheetNameIsValid(name)).toBe(false);
    }
    // A workbook reads these as cells, past the five digits a formula here reads.
    for (const name of ["FY202612", "Q100000", "AB123456", "XFD1048576", "rc", "R1", "C12"]) {
      expect(canvasSpreadsheetNameIsValid(name)).toBe(false);
    }
    expect(() =>
      decodeCanvasSpreadsheetBlock({
        ...book,
        names: [{ name: "Q4", sheetId: "seats", range: "B1" }],
      }),
    ).toThrow("does not read as a cell");
    expect(() =>
      decodeCanvasSpreadsheetBlock({
        ...book,
        names: [{ name: "Costs", sheetId: "seats", range: "$B$1:$B$2" }],
      }),
    ).toThrow("A named range is written as one cell or two corners");
  });

  it("refuses a name used twice or on a sheet the block does not hold", () => {
    expect(() =>
      decodeCanvasSpreadsheetBlock({
        ...book,
        names: [...book.names, { name: "COSTS", sheetId: "seats", range: "B1" }],
      }),
    ).toThrow("A spreadsheet names each range once, ignoring case.");
    expect(() =>
      decodeCanvasSpreadsheetBlock({
        ...book,
        names: [{ name: "Costs", sheetId: "gone", range: "B1" }],
      }),
    ).toThrow("A named range sits on a sheet the spreadsheet holds.");
  });

  it("holds a summary to the sheet's columns", () => {
    const withSummary = (next: Record<string, unknown>) => ({
      ...book,
      sheets: [{ ...sheet, summaries: [{ ...summary, ...next }] }],
    });
    expect(() => decodeCanvasSpreadsheetBlock(withSummary({ groupBy: ["region"] }))).toThrow(
      "A summary reads only columns its sheet holds.",
    );
    expect(() => decodeCanvasSpreadsheetBlock(withSummary({ groupBy: ["team", "team"] }))).toThrow(
      "A summary groups by each column once.",
    );
    expect(() =>
      decodeCanvasSpreadsheetBlock(
        withSummary({
          values: [
            { columnId: "cost", total: "sum" },
            { columnId: "cost", total: "sum" },
          ],
        }),
      ),
    ).toThrow("A summary reads each total of a column once.");
    expect(() => decodeCanvasSpreadsheetBlock(withSummary({ groupBy: [] }))).toThrow();
    expect(() =>
      decodeCanvasSpreadsheetBlock({
        ...book,
        sheets: [{ ...sheet, summaries: [summary, summary] }],
      }),
    ).toThrow("A sheet lists each summary once.");
  });
});

describe("an interactive slide at version 52", () => {
  const runner = {
    blockId: "orbit",
    schemaVersion: CANVAS_RUNNING_SLIDES_SCHEMA_VERSION,
    kind: "design" as const,
    title: "Orbit",
    size: "slide" as const,
    runsScript: true,
    frames: [
      {
        frameId: "scene",
        title: "Scene",
        html: '<p id="count">0</p><script>document.body.dataset.ready = "yes";</script>',
      },
    ],
  };
  // A deck holds at least two slides: the running one and a static one.
  const still = {
    blockId: "still",
    schemaVersion: CANVAS_RUNNING_SLIDES_SCHEMA_VERSION,
    kind: "design" as const,
    title: "Still",
    size: "slide" as const,
    frames: [{ frameId: "scene", title: "Scene", html: "<p>Still</p>" }],
  };
  const deck = {
    blockId: "talk",
    schemaVersion: CANVAS_RUNNING_SLIDES_SCHEMA_VERSION,
    kind: "deck" as const,
    title: "Talk",
    slides: [
      { slideId: "one", blockId: "orbit", frameId: "scene" },
      { slideId: "two", blockId: "still", frameId: "scene" },
    ],
  };
  const document = {
    schemaVersion: CANVAS_RUNNING_SLIDES_SCHEMA_VERSION,
    title: "Talk",
    provenance,
    sourceManifest: [],
  } as const;

  it("decodes a slide that shows a running design at version 52 and refuses it in a document that declares 51", () => {
    expect(decodeCanvasDefinition({ ...document, blocks: [runner, still, deck] }).blocks).toEqual([
      runner,
      still,
      deck,
    ]);
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: 51,
        blocks: [
          { ...runner, schemaVersion: 51 },
          { ...still, schemaVersion: 51 },
          { ...deck, schemaVersion: 51 },
        ],
      }),
    ).toThrow(
      "A deck slide that shows a design that runs script requires artifact schema version 52.",
    );
  });

  it("leaves a running design that no slide shows, and a deck of static designs, at their own floors", () => {
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: 51,
        blocks: [
          { ...runner, schemaVersion: 51 },
          { ...still, schemaVersion: 51 },
          {
            ...deck,
            schemaVersion: 51,
            slides: [
              { slideId: "one", blockId: "still", frameId: "scene" },
              { slideId: "two", blockId: "still", frameId: "scene" },
            ],
          },
        ],
      }),
    ).not.toThrow();
  });
});

describe("reveal.js from the kit at version 53", () => {
  const slideshow = {
    blockId: "talk",
    schemaVersion: CANVAS_REVEAL_KIT_SCHEMA_VERSION,
    kind: "design" as const,
    title: "Talk",
    size: "slide" as const,
    runsScript: true,
    libraries: ["reveal" as const],
    frames: [
      {
        frameId: "show",
        title: "Show",
        html: '<div class="reveal"><div class="slides"><section>One</section><section>Two</section></div></div><script>Reveal.initialize({ hash: false });</script>',
      },
    ],
  };
  const document = {
    schemaVersion: CANVAS_REVEAL_KIT_SCHEMA_VERSION,
    title: "Talk",
    provenance,
    sourceManifest: [],
  } as const;

  it("decodes a design that names reveal.js at version 53 and refuses it in a document that declares 52", () => {
    expect(decodeCanvasDefinition({ ...document, blocks: [slideshow] }).blocks).toEqual([
      slideshow,
    ]);
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: 52,
        blocks: [{ ...slideshow, schemaVersion: 52 }],
      }),
    ).toThrow("reveal.js in the kit requires artifact schema version 53.");
  });

  it("leaves the kit's other libraries at their own floor", () => {
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: 52,
        blocks: [{ ...slideshow, schemaVersion: 52, libraries: ["d3" as const] }],
      }),
    ).not.toThrow();
  });
});

describe("a flow transition's motion at version 54", () => {
  const screen = (blockId: string, title: string) => ({
    blockId,
    schemaVersion: CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION,
    kind: "mockup" as const,
    device: "phone" as const,
    title,
    nodes: [{ nodeId: "next", component: "button" as const, label: "Next" }],
  });
  const flow = (transition: unknown) => ({
    blockId: "signup",
    schemaVersion: CANVAS_FLOW_TRANSITIONS_SCHEMA_VERSION,
    kind: "flow" as const,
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
        ...(transition === undefined ? {} : { transition }),
      },
    ],
  });
  const document = (blocks: ReadonlyArray<Record<string, unknown>>, schemaVersion: number) => ({
    schemaVersion,
    title: "Sign up",
    provenance,
    sourceManifest: [],
    blocks: blocks.map((block) => ({ ...block, schemaVersion })),
  });
  const screens = [screen("welcome-screen", "Welcome"), screen("done-screen", "Done")];

  it("decodes a fade or a push at version 54 and refuses either in a document that declares 53", () => {
    for (const transition of ["fade", "push"]) {
      expect(
        decodeCanvasDefinition(document([...screens, flow(transition)], 54)).blocks[2],
      ).toMatchObject({ edges: [{ transition }] });
      expect(() => decodeCanvasDefinition(document([...screens, flow(transition)], 53))).toThrow(
        "A flow transition's motion requires artifact schema version 54.",
      );
    }
    // A flow without one, the cut every older flow makes, decodes at 53.
    expect(decodeCanvasDefinition(document([...screens, flow(undefined)], 53)).blocks).toHaveLength(
      3,
    );
  });

  it("refuses a transition it does not draw", () => {
    expect(() => decodeCanvasDefinition(document([...screens, flow("spin")], 54))).toThrow();
    expect(() => decodeCanvasDefinition(document([...screens, flow("none")], 54))).toThrow();
  });
});

describe("a picture on a whiteboard at version 51", () => {
  const picture = {
    blockId: "sketch",
    schemaVersion: CANVAS_WHITEBOARD_IMAGES_SCHEMA_VERSION,
    kind: "image" as const,
    alt: "A sketch of the new onboarding screen",
    generatedImageId: "11111111-1111-4111-8111-111111111111",
  };
  const board = {
    blockId: "workshop",
    schemaVersion: CANVAS_WHITEBOARD_IMAGES_SCHEMA_VERSION,
    kind: "whiteboard" as const,
    items: [
      { itemId: "idea", type: "note" as const, text: "Start from the sketch", x: 0, y: 0 },
      {
        itemId: "sketch-on-board",
        type: "image" as const,
        imageBlockId: "sketch",
        x: 200,
        y: 0,
        width: 320,
        height: 200,
      },
    ],
  };
  const document = {
    schemaVersion: CANVAS_WHITEBOARD_IMAGES_SCHEMA_VERSION,
    title: "Workshop",
    provenance,
    sourceManifest: [],
  } as const;

  it("decodes a picture item at version 51 and refuses it in a document that declares 50", () => {
    expect(decodeCanvasDefinition({ ...document, blocks: [picture, board] }).blocks).toEqual([
      picture,
      board,
    ]);
    expect(() =>
      decodeCanvasDefinition({
        ...document,
        schemaVersion: 50,
        blocks: [
          { ...picture, schemaVersion: 50 },
          { ...board, schemaVersion: 50 },
        ],
      }),
    ).toThrow("A picture on a whiteboard requires artifact schema version 51.");
  });

  it("holds a picture to a box and a block name, with no source of its own", () => {
    const withPicture = (next: Record<string, unknown>) => ({
      ...document,
      blocks: [picture, { ...board, items: [{ ...board.items[1], ...next }] }],
    });
    expect(() => decodeCanvasDefinition(withPicture({ width: undefined }))).toThrow();
    expect(() => decodeCanvasDefinition(withPicture({ height: 10 }))).toThrow();
    expect(() =>
      decodeCanvasDefinition(
        withPicture({ generatedImageId: "11111111-1111-4111-8111-111111111111" }),
      ),
    ).toThrow();
  });
});

describe("a range of cells in a format of its own at version 55", () => {
  const sheet = {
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
  };
  const book = (cellFormats: ReadonlyArray<unknown>, schemaVersion: number) => ({
    blockId: "costs-book",
    schemaVersion,
    kind: "spreadsheet" as const,
    title: "Costs",
    sheets: [{ ...sheet, cellFormats }],
  });
  const document = (schemaVersion: number, cellFormats: ReadonlyArray<unknown>) => ({
    schemaVersion,
    title: "Costs",
    provenance,
    sourceManifest: [],
    blocks: [book(cellFormats, schemaVersion)],
  });
  const formats = [
    { range: "B2", format: "percent" },
    { range: "B1:B1", format: "currency", currencyCode: "NOK" },
  ];

  it("decodes cell formats at version 55 and refuses them in a document that declares 54", () => {
    expect(decodeCanvasDefinition(document(55, formats)).blocks[0]).toEqual(book(formats, 55));
    expect(() => decodeCanvasDefinition(document(54, formats))).toThrow(
      "A format on a range of cells requires artifact schema version 55.",
    );
  });

  it("holds a cell format to its own sheet's cells, and a currency code to a currency", () => {
    expect(() =>
      decodeCanvasDefinition(document(55, [{ range: "Other!B2", format: "number" }])),
    ).toThrow("A cell format names cells of its own sheet, such as B2 or B2:D9.");
    // A row or a column past what a sheet holds names a cell never drawn.
    for (const range of ["B0", "B1001", "B2:B100000", "BA2", "A1:B2:C3"]) {
      expect(() => decodeCanvasDefinition(document(55, [{ range, format: "number" }]))).toThrow(
        "A cell format names cells of its own sheet, such as B2 or B2:D9.",
      );
    }
    expect(
      decodeCanvasDefinition(document(55, [{ range: "AZ1:AZ1000", format: "number" }])).blocks,
    ).toHaveLength(1);
    expect(() =>
      decodeCanvasDefinition(
        document(55, [{ range: "B2", format: "number", currencyCode: "EUR" }]),
      ),
    ).toThrow("Only a currency format names a currency.");
  });
});
