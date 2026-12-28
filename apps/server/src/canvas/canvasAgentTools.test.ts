import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  CANVAS_MAX_DESIGN_MARKUP_LENGTH,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
} from "@octant/contracts";
import {
  appWindowPrototypeExample,
  canvasChoiceQuestionFingerprint,
  canvasLookDesignSystem,
  reviewGalleryExample,
} from "@octant/domain";
import { validateCanvasDefinition } from "@octant/domain/canvas-policy";
import {
  CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION,
  CANVAS_SHEET_READINGS_SCHEMA_VERSION,
} from "@octant/contracts/canvas";
import { createManagedMcpTools } from "../providers/managedMcpTools";
import {
  CANVAS_TOOL_NAME,
  createCanvasAgentTools,
  createChildCanvasAgentTools,
} from "./canvasAgentTools";
import { inTreeCanvasDocumentRecipes } from "./canvasDocumentRecipes";
import { CANVAS_SAVE_REFUSAL } from "./canvasAuthoringGuides";
import { createCanvasPreviewService } from "./canvasPreviewService";

const windowId = "11111111-1111-4111-8111-111111111111" as never;
const projectId = "22222222-2222-4222-8222-222222222222";
const threadId = "33333333-3333-4333-8333-333333333333";
const thread = {
  id: threadId,
  projectId,
  providerInstanceId: "44444444-4444-4444-8444-444444444444",
  modelId: "octant-test-model",
} as never;

const diagram = {
  blockId: "authored-diagram",
  schemaVersion: 1,
  kind: "diagram",
  nodes: [
    { nodeId: "renderer", label: "Renderer" },
    { nodeId: "server", label: "Server" },
  ],
  edges: [{ edgeId: "commands", source: "renderer", target: "server" }],
  groups: [{ groupId: "host", label: "Host", nodeIds: ["server"] }],
};

function tools(overrides: Record<string, unknown> = {}) {
  const create = vi.fn((..._args: ReadonlyArray<unknown>) => ({
    kind: "accepted" as const,
    card: { canvasId: "canvas-1", versionId: "version-1" },
  }));
  const revise = vi.fn((..._args: ReadonlyArray<unknown>) => ({
    kind: "accepted" as const,
    receipt: { versionId: "version-2", sequence: 2 },
  }));
  const port = {
    activeContext: vi.fn(() => ({ mode: "chat", projectId })),
    project: vi.fn(async () => ({ id: projectId, type: "chat", lifecycle: "active" })),
    canvas: { create, revise, get: vi.fn(() => ({ kind: "unavailable" })) },
    markReader: vi.fn(() => ({ status: "nothing-to-mark" })),
    uuid: vi.fn(() => "55555555-5555-4555-8555-555555555555"),
    hostId: "66666666-6666-4666-8666-666666666666",
    ...overrides,
  } as never;
  return { create, revise, port, set: createCanvasAgentTools({ windowId, thread, port }) };
}

describe("createCanvasAgentTools", () => {
  it("offers one tool for authoring a Canvas", () => {
    expect(tools().set.definitions.map((definition) => definition.name)).toEqual([
      CANVAS_TOOL_NAME,
    ]);
  });

  it("gives an agent no way to share, export, or publish a public link", () => {
    const definitions = tools().set.definitions;
    const schema = JSON.stringify(definitions.map((definition) => definition.inputSchema));
    expect(JSON.parse(schema)[0].properties.operation.enum).toEqual([
      "describe",
      "list",
      "read",
      "create",
      "revise",
      "preview",
      "comment",
    ]);
    for (const word of ["export", "share", "publish", "public-link"]) {
      expect(schema).not.toContain(`"${word}"`);
    }
  });

  it("gives an agent no way to turn on a Canvas's network", () => {
    const schema = JSON.stringify(
      tools().set.definitions.map((definition) => definition.inputSchema),
    );
    // The switch is a person's, set at a route no tool reaches; the tool's
    // operations are pinned above and none of its fields names it.
    for (const word of ["network", "allowNetwork", "networkAccess", "allow-network"]) {
      expect(schema).not.toContain(`"${word}"`);
    }
  });

  it("lets an MCP agent discover the Canvas workflow and author the supplied example", async () => {
    const { create, set } = tools();
    const server = createManagedMcpTools(set.definitions, async (name, inputJson) => {
      const answer = await set.execute({ name, inputJson });
      return { resultJson: JSON.stringify(answer.result), isError: answer.isError === true };
    });
    if (server.kind !== "ready") throw new Error("Artifact tools must form a valid catalogue.");
    const client = new Client({ name: "canvas-agent", version: "1" });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const catalogue = await client.listTools();
      expect(catalogue.tools).toEqual(set.definitions);
      expect(catalogue.tools[0]?.description).toContain("describe");
      expect(catalogue.tools.map((tool) => tool.name)).not.toContain("octant_browser");
      const described = await client.callTool({
        name: CANVAS_TOOL_NAME,
        arguments: { operation: "describe" },
      });
      const content = described.content;
      if (!Array.isArray(content) || content[0]?.type !== "text")
        throw new Error("Expected JSON tool documentation.");
      const guidance = JSON.parse(content[0].text);
      const block = decodeCanvasBlock(guidance.example.blocks[0]);
      expect(block.kind).toBe("rich-text");
      const created = await client.callTool({
        name: CANVAS_TOOL_NAME,
        arguments: guidance.example,
      });
      expect(created.isError).toBe(false);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Report" }),
        expect.anything(),
        expect.anything(),
        [block],
      );
    } finally {
      await client.close();
      await server.server.close();
    }
  });

  it("explains how to create and present a Canvas without reading a Project or creating a document", async () => {
    const { create, revise, set } = tools({
      activeContext: () => {
        throw new Error("Schema discovery must not read window state.");
      },
    });

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe" }),
    });

    expect(outcome.isError).not.toBe(true);
    expect(outcome.result).toMatchObject({
      blockKinds: expect.arrayContaining(["rich-text", "diagram", "table", "chart"]),
      example: {
        operation: "create",
        blocks: [{ blockId: "summary", kind: "rich-text", text: "The report goes here." }],
      },
    });
    expect(set.definitions[0]?.description).toContain("Open artifact");
    expect(create).not.toHaveBeenCalled();
    expect(revise).not.toHaveBeenCalled();
  });

  it("lists document recipes and maps common requests to one", async () => {
    const { create, set } = tools({
      activeContext: () => {
        throw new Error("Recipe listing must not read window state.");
      },
    });
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe" }),
    });

    expect(outcome.isError).not.toBe(true);
    expect(outcome.result).toMatchObject({
      recipes: inTreeCanvasDocumentRecipes().map((recipe) => ({
        id: String(recipe.id),
        title: recipe.title,
        whenToUse: recipe.whenToUse,
        skeleton: recipe.skeleton.map((block) => ({ kind: block.kind, role: block.role })),
      })),
    });
    const recipeGuide = (outcome.result as { recipeGuide: string }).recipeGuide;
    expect(recipeGuide).toContain('"write a plan" uses implementation-plan');
    expect(recipeGuide).toContain('"review this PR" uses code-review');
    expect(recipeGuide).toContain('"summarise research" uses research-brief');
    // The deliverables people ask an assistant for most each map to a recipe.
    expect(recipeGuide).toContain('"write a memo or a one-page report" uses memo');
    expect(recipeGuide).toContain('"make slides" uses slide-deck');
    expect(recipeGuide).toContain('"show the key numbers" uses dashboard');
    expect(recipeGuide).toContain(
      '"design or redesign a website or landing page" uses design-prototype at desktop size',
    );
    expect(recipeGuide).toContain('"a prototype I can try" uses clickable-prototype');
    expect(recipeGuide).toContain('"redesign an existing website" uses website-redesign');
    expect(recipeGuide).toContain('"a UI kit or component sheet" uses ui-kit');
    expect(recipeGuide).toContain("uses architecture-diagram");
    expect(recipeGuide).toContain('"redesign the whole app window" uses app-redesign-prototype');
    expect(set.definitions[0]?.description).toContain("document recipe");
    const recipes = (
      outcome.result as {
        recipes: ReadonlyArray<{ id: string; skeleton: ReadonlyArray<{ kind: string }> }>;
      }
    ).recipes;
    // The mockup is the closed wireframe catalog: inert, and no recipe asked
    // for one before flows existed. The app-flow recipe starts from typed
    // screens on purpose — the ask is how the screens connect — so it is the
    // one recipe whose skeleton names a mockup.
    expect(
      recipes
        .filter((recipe) => recipe.skeleton.some((block) => block.kind === "mockup"))
        .map((recipe) => recipe.id),
    ).toEqual(["app-flow"]);
    expect(create).not.toHaveBeenCalled();
  });

  it("offers the Canvas tool to a Chat thread outside a Chat Project and binds its Canvas to the thread alone", async () => {
    const { projectId: _projectId, ...projectless } = thread as unknown as Record<string, unknown>;
    const create = vi.fn((..._args: ReadonlyArray<unknown>) => ({
      kind: "accepted" as const,
      card: { canvasId: "canvas-1", versionId: "version-1" },
    }));
    const threadReferenceCards = vi.fn(() => []);
    // The window's Chat Project, if it has one, is not where this Canvas goes.
    const activeContext = vi.fn(() => {
      throw new Error("A thread outside a Project never reads the window's Project.");
    });
    const set = createCanvasAgentTools({
      windowId,
      thread: projectless as never,
      port: {
        activeContext,
        project: vi.fn(),
        canvas: { create, revise: vi.fn(), get: vi.fn(), threadReferenceCards },
        markReader: vi.fn(() => ({ status: "nothing-to-mark" })),
        uuid: vi.fn(() => "55555555-5555-4555-8555-555555555555"),
        hostId: "66666666-6666-4666-8666-666666666666",
      } as never,
    });

    expect(set.definitions.map((definition) => definition.name)).toEqual([CANVAS_TOOL_NAME]);
    expect(set.definitions[0]?.description).toContain("bound to this Chat thread");

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", title: "Memo", blocks: [diagram] }),
    });
    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "chat",
        workspace: { kind: "chat-virtual", projectId: null },
        originThreadId: threadId,
        requestedAuthority: expect.objectContaining({
          filesystem: false,
          shell: false,
          git: false,
          network: false,
        }),
      }),
      { mode: "chat", projectId: null, originThreadId: threadId },
      undefined,
      [expect.objectContaining({ blockId: "authored-diagram" })],
    );

    const listed = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "list" }),
    });
    expect(listed.isError).not.toBe(true);
    expect(threadReferenceCards).toHaveBeenCalledWith({
      mode: "chat",
      threadId,
      projectId: null,
    });
    expect(activeContext).not.toHaveBeenCalled();
  });

  it("binds a host-run Chat turn's Canvas to the thread's own Chat Project, never a window's, and refuses one no longer active", async () => {
    const create = vi.fn((..._args: ReadonlyArray<unknown>) => ({
      kind: "accepted" as const,
      card: { canvasId: "canvas-1", versionId: "version-1" },
    }));
    // A routine's or a follow-up's turn has no window; what any window shows
    // is not where its Canvas goes.
    const activeContext = vi.fn(() => {
      throw new Error("A host-run turn never reads a window's Project.");
    });
    const project = vi.fn(async () => {
      throw new Error("A host-run turn never reads a window's Project list.");
    });
    const host = (lifecycle: string, type = "chat") =>
      createCanvasAgentTools({
        windowId,
        hostRun: true,
        thread,
        port: {
          activeContext,
          project,
          threadProject: vi.fn((id: string) =>
            id === projectId ? { id: projectId, type, lifecycle } : undefined,
          ),
          canvas: { create, revise: vi.fn(), get: vi.fn() },
          markReader: vi.fn(() => ({ status: "nothing-to-mark" })),
          uuid: vi.fn(() => "55555555-5555-4555-8555-555555555555"),
          hostId: "66666666-6666-4666-8666-666666666666",
        } as never,
      });
    const createMemo = (set: ReturnType<typeof host>) =>
      set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", title: "Memo", blocks: [diagram] }),
      });

    expect((await createMemo(host("active"))).isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "chat",
        workspace: { kind: "chat-virtual", projectId },
        originThreadId: threadId,
      }),
      { mode: "chat", projectId, originThreadId: threadId },
      { id: projectId, type: "chat", lifecycle: "active" },
      [expect.objectContaining({ blockId: "authored-diagram" })],
    );

    create.mockClear();
    expect((await createMemo(host("archived"))).isError).toBe(true);
    expect((await createMemo(host("active", "work"))).isError).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(activeContext).not.toHaveBeenCalled();
    expect(project).not.toHaveBeenCalled();
  });

  it("keeps the always-visible definition small in every mode and for a managed child", () => {
    const port = {
      activeContext: vi.fn(),
      project: vi.fn(),
      canvas: {},
      resolveChildWorkspace: vi.fn(),
    } as never;
    const sets = [
      createCanvasAgentTools({ windowId, thread, port }),
      createCanvasAgentTools({ windowId, mode: "work", thread, port }),
      createCanvasAgentTools({ windowId, mode: "code", thread, port }),
      ...(["work", "code"] as const).map((mode) =>
        createChildCanvasAgentTools({
          port,
          run: {
            id: "run-1",
            parentThreadId: threadId,
            mode,
            projectId,
            providerInstanceId: "44444444-4444-4444-8444-444444444444" as never,
            modelId: "octant-test-model" as never,
          },
        }),
      ),
    ];
    for (const set of sets) {
      const [definition] = set.definitions;
      if (definition === undefined) throw new Error("Expected the artifact definition.");
      // Every definition serialized to about 15,250 bytes while it carried each
      // block kind's guidance. That guidance is answered by describe now; the
      // budget catches it growing back into every turn's tool prefix. The
      // designEdits input added about 250 bytes to it, the look and template
      // guides about 150, and a finished document's guide and setup 114.
      expect(JSON.stringify(definition).length).toBeLessThanOrEqual(6_539);
    }
  });

  it.each([
    ["plan", "dependsOn"],
    ["map", "markerIds"],
    ["sequence", "activations"],
    ["state", "initial and a final state"],
    ["er", "cardinality"],
    ["swimlane", "lanes"],
    ["mindmap", "one root topic"],
    ["diagram", "nodes and edges"],
    ["chart", "sankey"],
    ["mockup", "variantId"],
    ["treemap", "never to a group"],
    ["heatmap", "calendar"],
    ["design", "Frames run no JavaScript"],
    ["bar-list", "Show all"],
    ["comparison-matrix", "recommendedOptionId"],
    ["math", "\\newcommand"],
    ["table", "{ id, cells }"],
    ["metric", "goodDirection"],
    ["dashboard", "blockId"],
    ["tabs", "may hold a dashboard"],
    ["columns", "2 to 4 tracks"],
    ["plan", "view to gantt"],
    ["diagram", "terminator (a pill)"],
    ["diagram", "left to right"],
    ["design", "32px"],
    ["choice", "their own next message in this thread"],
    ["design", "header, hero, features"],
    ["code-excerpt", "language mermaid"],
    ["chart", "referenceLines"],
    ["chart", "scale log"],
    ["metric", "target"],
    ["image", "keeps a copy"],
    ["image", "columns block"],
    ["spreadsheet", "totals row"],
    ["spreadsheet", "#NAME?"],
    ["chart", "smallMultiples"],
    ["dashboard", "filters may name"],
    ["metric", "sourceSheet { blockId, sheetId, range, total? }"],
    ["table", "keeping its sheet row's id"],
  ])(
    "answers the %s guidance from describe instead of every turn's description",
    async (kind, phrase) => {
      const { create, set } = tools();
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", blockKinds: [kind] }),
      });

      expect(outcome.isError).not.toBe(true);
      const { guidance } = outcome.result as { guidance: Readonly<Record<string, string>> };
      expect(guidance[kind]).toContain(phrase);
      expect(set.definitions[0]?.description).not.toContain(guidance[kind]);
      expect(create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["spreadsheet", "a sheet may hold cellFormats", CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION],
    ["table", "a table may instead read a range", CANVAS_SHEET_READINGS_SCHEMA_VERSION],
    ["metric", "a metric may read its value", CANVAS_SHEET_READINGS_SCHEMA_VERSION],
  ])(
    "names the Canvas schema version the %s guidance needs from its constant",
    async (kind, phrase, version) => {
      const { set } = tools();
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", blockKinds: [kind] }),
      });
      const { guidance } = outcome.result as { guidance: Readonly<Record<string, string>> };
      expect(guidance[kind]).toContain(`From artifact schema version ${String(version)} ${phrase}`);
    },
  );

  it("teaches the three tiers and the new recipes when describe names no kinds", async () => {
    const { set } = tools();
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe" }),
    });

    const result = outcome.result as {
      tierGuide: string;
      recipeGuide: string;
      previewGuide: string;
      blockKinds: ReadonlyArray<string>;
      recipes: ReadonlyArray<{
        id: string;
        skeleton: ReadonlyArray<{ kind: string; size?: string }>;
      }>;
    };
    expect(result.tierGuide).toContain("lowest tier");
    expect(result.tierGuide).toContain("Typed blocks");
    expect(result.tierGuide).toContain("static design frame");
    expect(result.tierGuide).toContain("running design frame");
    for (const kind of ["tabs", "columns", "design"]) expect(result.blockKinds).toContain(kind);
    const ids = result.recipes.map((recipe) => recipe.id);
    for (const id of [
      "article",
      "design-brief",
      "design-system",
      "clickable-prototype",
      "architecture-diagram",
      "ui-kit",
    ]) {
      expect(ids).toContain(id);
    }
    // Every recipe slot names a kind the catalogue lists, so an agent can fill it.
    for (const recipe of result.recipes) {
      for (const block of recipe.skeleton) expect(result.blockKinds).toContain(block.kind);
    }
    // An agent reads which size a design slot is drawn at.
    expect(result.recipes.find((recipe) => recipe.id === "article")?.skeleton[0]).toMatchObject({
      kind: "design",
      size: "document",
    });
    expect(result.recipeGuide).toContain('"write an article" uses article');
    expect(result.recipeGuide).toContain("clickable-prototype");
    expect(result.previewGuide).toContain("script error");
    expect(result.previewGuide).toContain("design-moves-under-reduced-motion");
  });

  it("hands the Project's brand kit to describe and tells the agent to use the brand theme", async () => {
    const brandKit = { "color-primary": "#0a7d5a", "font-heading": "georgia, serif" };
    const brandKitFor = vi.fn((_projectId: string) => ({
      source: "brand-kit" as const,
      brand: brandKit,
    }));
    const { set } = tools({ brandKit: brandKitFor });
    const design = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", blockKinds: ["design"] }),
      })
    ).result as { brandKit?: unknown; guidance?: Record<string, string> };
    expect(design.brandKit).toEqual(brandKit);
    expect(design.guidance?.design).toContain('"theme": "brand"');
    expect(design.guidance?.design).toContain("--brand-");
    // Components and React prototypes are taught where a design is.
    expect(design.guidance?.design).toContain('data-octant-component="card"');
    expect(design.guidance?.design).toContain('<script type="text/jsx">');
    expect(design.guidance?.design).toContain('"react" (React 19.3.1');
    expect(design.guidance?.design).toContain('"reveal" (reveal.js 6.0.2, Reveal');
    // A running slide is taught how to take Present's Next and Previous.
    expect(design.guidance?.design).toContain('a cancelable "octant-step" event on window');
    // A reveal.js page is told the kit takes the step for it.
    expect(design.guidance?.design).toContain("With reveal named, Octant takes the step");

    const overview = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe" }),
      })
    ).result as { brandKit?: unknown; brandKitGuidance?: string };
    expect(overview.brandKit).toEqual(brandKit);
    expect(overview.brandKitGuidance).toContain("brand kit");
    // The kit is the one of the Project the thread is bound to, never one the model names.
    expect(brandKitFor).toHaveBeenCalledWith(projectId);
  });

  it("hands describe the Project's design system so every design follows DESIGN.md", async () => {
    const brand = { "color-primary": "#123456", "font-body": "system-ui, sans-serif" };
    const { create, set } = tools({
      brandKit: async () => ({
        source: "design-system" as const,
        brand,
        path: "DESIGN.md",
        name: "Acme",
      }),
    });
    const design = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", blockKinds: ["design"] }),
      })
    ).result as { brandKit?: unknown; designSystem?: unknown; guidance?: Record<string, string> };
    expect(design.designSystem).toEqual({ path: "DESIGN.md", name: "Acme", brand });
    expect(design).not.toHaveProperty("brandKit");
    for (const item of ["document", "slide deck", "website", "UI kit", "runs script"]) {
      expect(design.guidance?.design).toContain(item);
    }
    const overview = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe" }),
      })
    ).result as { designSystem?: unknown; designSystemGuidance?: string };
    expect(overview.designSystem).toEqual({ path: "DESIGN.md", name: "Acme", brand });
    expect(overview.designSystemGuidance).toContain("design system");

    // A Canvas the agent creates follows the design system, so its typed
    // blocks draw in its colours; the model never names it.
    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Report",
        blocks: [
          {
            blockId: "summary",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "rich-text",
            text: "Numbers.",
          },
        ],
      }),
    });
    expect(created.isError).not.toBe(true);
    expect(create.mock.calls[0]?.[6]).toEqual({ name: "Acme", source: "DESIGN.md", brand });
  });

  it("lists Octant's looks and lets a created Canvas wear one, ahead of the Project's", async () => {
    const { create, set } = tools({
      brandKit: async () => ({
        source: "design-system" as const,
        brand: { "color-primary": "#123456" },
        path: "DESIGN.md",
        name: "Acme",
      }),
    });
    const overview = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe" }),
      })
    ).result as { looks?: ReadonlyArray<{ look: string }>; lookGuide?: string };
    expect(overview.looks?.map((look) => look.look)).toEqual([
      "quiet",
      "editorial",
      "stage",
      "technical",
      "studio",
      "high-contrast",
    ]);
    expect(overview.lookGuide).toContain("look: { look, scheme }");

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Launch",
        look: { look: "stage", scheme: "dark" },
        blocks: [
          {
            blockId: "deck",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "design",
            title: "Launch",
            size: "slide",
            theme: "brand",
            brand: { "color-primary": "#000000" },
            frames: [{ frameId: "intro", title: "Intro", html: "<h1>Launch</h1>" }],
          },
        ],
      }),
    });
    expect(created.isError).not.toBe(true);
    const designSystem = create.mock.calls[0]?.[6] as
      | { name: string; source: string; brand: Record<string, string> }
      | undefined;
    expect(designSystem).toMatchObject({ name: "Stage", source: "octant-look:stage" });
    expect(designSystem?.brand["color-scheme"]).toBe("dark");
    const blocks = create.mock.calls[0]?.[3] as ReadonlyArray<{ brand?: unknown }>;
    expect(blocks[0]?.brand).toEqual(designSystem?.brand);

    const refused = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        look: { look: "neon", scheme: "dark" },
        blocks: [
          { blockId: "a", schemaVersion: CANVAS_SCHEMA_VERSION, kind: "rich-text", text: "A" },
        ],
      }),
    });
    expect(refused.isError).toBe(true);
  });

  it("makes a look of its own, checked as a kept look is, and changes it on revise", async () => {
    const { create, set } = tools();
    const guide = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", guide: "look" }),
      })
    ).result as {
      lookGuide?: string;
      tokens?: ReadonlyArray<{ token: string }>;
      presets?: ReadonlyArray<{ look: string; dark: Record<string, string> }>;
    };
    expect(guide.lookGuide).toContain("Save this look");
    expect(guide.tokens?.map((entry) => entry.token)).toContain("color-chart-6");
    expect(guide.presets).toHaveLength(6);

    const studio = guide.presets?.find((preset) => preset.look === "studio")?.dark ?? {};
    const harbour = { name: "Harbour", brand: { ...studio, "color-primary": "#7dd3fc" } };
    const note = {
      blockId: "a",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      text: "A",
    };
    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", look: harbour, blocks: [note] }),
    });
    expect(created.isError).not.toBe(true);
    // The agent's own look names no source: no file or preset is behind it.
    expect(create.mock.calls[0]?.[6]).toEqual(harbour);

    const faint = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        look: { name: "Faint", brand: { ...studio, "color-text": "#2a2a2a" } },
        blocks: [note],
      }),
    });
    expect(faint.isError).toBe(true);
    expect((faint.result as { error: string }).error).toMatch(
      /^This look does not pass Octant's checks: color-text on color-background/,
    );

    const revise = vi.fn((..._args: ReadonlyArray<unknown>) => ({
      kind: "accepted" as const,
      receipt: { versionId: "version-3", sequence: 3 },
    }));
    const get = vi.fn(() => ({
      kind: "ready" as const,
      version: { sequence: 2, definition: { title: "Specimen", blocks: [note] } },
    }));
    const revising = tools({
      canvas: { create: vi.fn(), revise, get },
      markReader: vi.fn(() => ({ status: "nothing-to-mark" as const })),
    });
    const switched = await revising.set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: "77777777-7777-4777-8777-777777777777",
        expectedSequence: 2,
        look: { look: "editorial", scheme: "light" },
      }),
    });
    expect(switched.isError).not.toBe(true);
    // The look alone changes; the blocks stay as they stand, in one version.
    expect(revise).toHaveBeenCalledOnce();
    expect(revise.mock.calls[0]?.[3]).toEqual([note]);
    expect(revise.mock.calls[0]?.[6]).toMatchObject({
      name: "Editorial",
      source: "octant-look:editorial",
    });
  });

  it("teaches a finished document, carries its setup on create, and changes it alone on revise", async () => {
    const { create, set } = tools();
    const guide = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", guide: "document" }),
      })
    ).result as { documentGuide?: string; example?: { document?: unknown } };
    expect(guide.documentGuide).toContain("numbered figures");
    expect(guide.documentGuide).toContain("octant:canvas/<canvasId>");
    expect(guide.example?.document).toMatchObject({ contents: true });

    const setup = {
      subtitle: "What changed",
      date: "2026-10-04",
      page: { size: "a4", pageNumbers: true },
    };
    const note = {
      blockId: "a",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      text: "A",
    };
    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", document: setup, blocks: [note] }),
    });
    expect(created.isError).not.toBe(true);
    expect(create.mock.calls[0]?.[8]).toEqual(setup);

    const refused = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        document: { date: "4 October", page: { size: "a5" } },
        blocks: [note],
      }),
    });
    expect(refused.isError).toBe(true);
    expect((refused.result as { error: string }).error).toMatch(/guide "document"/);

    const revise = vi.fn((..._args: ReadonlyArray<unknown>) => ({
      kind: "accepted" as const,
      receipt: { versionId: "version-3", sequence: 3 },
    }));
    const get = vi.fn(() => ({
      kind: "ready" as const,
      version: { sequence: 2, definition: { title: "Report", blocks: [note] } },
    }));
    const revising = tools({
      canvas: { create: vi.fn(), revise, get },
      markReader: vi.fn(() => ({ status: "nothing-to-mark" as const })),
    });
    const changed = await revising.set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: "77777777-7777-4777-8777-777777777777",
        expectedSequence: 2,
        document: { ...setup, status: { label: "Final", tone: "success" } },
      }),
    });
    expect(changed.isError).not.toBe(true);
    // The setup alone changes; the blocks stay as they stand, in one version.
    expect(revise).toHaveBeenCalledOnce();
    expect(revise.mock.calls[0]?.[3]).toEqual([note]);
    expect(revise.mock.calls[0]?.[7]).toMatchObject({ status: { label: "Final" } });
  });

  it("lets its own look name a face it declares, and hands that face to brand designs", async () => {
    const { create, set } = tools();
    const editorial = canvasLookDesignSystem("editorial", "light")!;
    const fonts = [{ family: "Source Serif 4", source: { kind: "google-font" } }];
    const look = {
      name: "Serif house",
      brand: { ...editorial.brand, "font-heading": "'Source Serif 4', Georgia, serif" },
      fonts,
    };
    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        look,
        blocks: [
          {
            blockId: "cover",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "design",
            title: "Cover",
            size: "slide",
            theme: "brand",
            frames: [{ frameId: "one", title: "One", html: "<h1>Launch</h1>" }],
          },
        ],
      }),
    });
    expect(created.isError).not.toBe(true);
    expect(create.mock.calls[0]?.[6]).toEqual(look);
    const blocks = create.mock.calls[0]?.[3] as ReadonlyArray<{ fonts?: unknown }>;
    expect(blocks[0]?.fonts).toEqual(fonts);

    // The same stack without the declaration is outside the safe list.
    const undeclared = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        look: { name: look.name, brand: look.brand },
        blocks: [
          { blockId: "a", schemaVersion: CANVAS_SCHEMA_VERSION, kind: "rich-text", text: "A" },
        ],
      }),
    });
    expect(undeclared.isError).toBe(true);
    expect((undeclared.result as { error: string }).error).toMatch(/font-heading/);
  });

  it("refuses to save a look or a template, and says the person does", async () => {
    const { set } = tools();
    for (const operation of ["save-look", "save-template", "save"]) {
      const refused = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation, canvasId: "canvas-1" }),
      });
      expect(refused.isError).toBe(true);
      expect((refused.result as { error: string }).error).toBe(CANVAS_SAVE_REFUSAL);
    }
    const template = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", guide: "template" }),
      })
    ).result as { templateGuide?: string; kinds?: ReadonlyArray<{ kind: string }> };
    expect(template.templateGuide).toContain("Save as template");
    expect(template.kinds?.map((entry) => entry.kind)).toEqual([
      "deck",
      "document",
      "dashboard",
      "sheet",
    ]);
  });

  it("teaches deck craft, the slide kit, and builds on demand, with an example the host admits", async () => {
    const { create, set } = tools();
    const guide = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", guide: "deck" }),
      })
    ).result as {
      deckGuide: string;
      slides: string;
      builds: string;
      kit: { slide: string; parts: string; examples: ReadonlyArray<string> };
      example: Record<string, unknown>;
      checks: string;
    };
    expect(guide.deckGuide).toContain("takeaway");
    expect(guide.deckGuide).toContain("One idea per slide");
    expect(guide.slides).toContain("big-number only for a metric");
    expect(guide.builds).toContain("Reduce motion");
    expect(guide.kit.slide).toContain("oct-slide--title");
    expect(guide.kit.slide).toContain("--big-number");
    expect(guide.kit.parts).toContain("oct-slide__count");
    expect(guide.checks).toContain("32px");
    const refused = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", guide: "deck", blockKinds: ["deck"] }),
    });
    expect(refused.isError).toBe(true);

    // The example deck, with the blocks it names, is admitted as written.
    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Platform review",
        blocks: [
          {
            blockId: "slides",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "design",
            title: "Slides",
            size: "slide",
            theme: "brand",
            frames: [{ frameId: "title", title: "Title", html: guide.kit.examples[0] }],
          },
          {
            blockId: "architecture",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "diagram",
            nodes: [
              { nodeId: "web", label: "Web" },
              { nodeId: "api", label: "API" },
              { nodeId: "db", label: "Database" },
            ],
            edges: [
              { edgeId: "web-api", source: "web", target: "api" },
              { edgeId: "api-db", source: "api", target: "db" },
            ],
            groups: [
              { groupId: "clients", label: "Clients", nodeIds: ["web"] },
              { groupId: "services", label: "Services", nodeIds: ["api"] },
              { groupId: "data", label: "Data", nodeIds: ["db"] },
            ],
          },
          {
            blockId: "arr",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "metric",
            label: "Annual revenue",
            value: 12,
          },
          { ...guide.example, schemaVersion: CANVAS_SCHEMA_VERSION },
        ],
      }),
    });
    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalled();
  });

  it("offers several looks as choice options only for Canvases this thread made", async () => {
    const own = "88888888-8888-4888-8888-888888888888";
    const elsewhere = "99999999-9999-4999-8999-999999999999";
    const get = vi.fn((canvasId: string) =>
      canvasId === own || canvasId === elsewhere
        ? {
            kind: "ready" as const,
            version: {
              sequence: 1,
              definition: {
                title: "Specimen",
                blocks: [],
                provenance: {
                  threadId: canvasId === own ? threadId : "12121212-1212-4212-8212-121212121212",
                },
              },
            },
          }
        : { kind: "unavailable" as const },
    );
    const create = vi.fn((..._args: ReadonlyArray<unknown>) => ({
      kind: "accepted" as const,
      card: { canvasId: "canvas-1", versionId: "version-1" },
    }));
    const { set } = tools({ canvas: { create, revise: vi.fn(), get } });
    const choice = (canvasId: string) => ({
      blockId: "pick",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "choice",
      prompt: "Which look should we keep?",
      questions: [
        {
          id: "look",
          prompt: "Pick one",
          selection: "single",
          options: [{ id: "harbour", label: "Harbour" }],
        },
      ],
      candidates: [{ questionId: "look", optionId: "harbour", canvasId, keep: "look" }],
    });
    const offered = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", blocks: [choice(own)] }),
    });
    expect(offered.isError).not.toBe(true);
    for (const named of [elsewhere, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]) {
      const refused = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", blocks: [choice(named)] }),
      });
      expect(refused.isError).toBe(true);
      expect((refused.result as { error: string }).error).toMatch(
        /each candidate must name an artifact this thread made/,
      );
    }
    expect(create).toHaveBeenCalledOnce();

    // The guides say how: a choice whose options stand for what was made.
    for (const guide of ["look", "template"]) {
      const answer = JSON.stringify(
        (
          await set.execute({
            name: CANVAS_TOOL_NAME,
            inputJson: JSON.stringify({ operation: "describe", guide }),
          })
        ).result,
      );
      expect(answer).toContain("candidates");
    }
  });

  it("says nothing about a brand kit when the Project has none", async () => {
    const { set } = tools();
    const design = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", blockKinds: ["design"] }),
      })
    ).result as { brandKit?: unknown; guidance?: Record<string, string> };
    expect(design).not.toHaveProperty("brandKit");
    expect(design.guidance?.design).not.toContain("brand kit");
    const overview = (
      await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe" }),
      })
    ).result as Record<string, unknown>;
    expect(overview).not.toHaveProperty("brandKit");
    expect(overview).not.toHaveProperty("brandKitGuidance");
  });

  it("returns a finished running prototype with the design examples and states the bridge's limits", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["design"] }),
    });

    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
      guidance?: Record<string, string>;
    };
    const prototype = (result.examples ?? []).find((example) => example.runsScript === true);
    expect(prototype).toMatchObject({ kind: "design", runsScript: true });
    expect(result.guidance?.design).toContain("oct-article");
    expect(result.guidance?.design).toContain("octant-asset:");
    expect(result.guidance?.design).toContain("heartbeat");

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", title: "Cart", blocks: [prototype] }),
    });
    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("says which block kind fits each need when describe names no kinds", async () => {
    const { set } = tools();
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe" }),
    });

    const { blockGuide, blockKinds } = outcome.result as {
      blockGuide: Readonly<Record<string, string>>;
      blockKinds: ReadonlyArray<string>;
    };
    expect(blockGuide).toMatchObject({
      sequence: expect.stringContaining("login"),
      "comparison-matrix": expect.stringContaining("criteria"),
      design: expect.stringContaining("slide deck"),
    });
    for (const kind of Object.keys(blockGuide)) expect(blockKinds).toContain(kind);
  });

  it("discloses only the requested block schemas, including the fields needed to draw a diagram", async () => {
    const { create, set } = tools();
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["diagram"] }),
    });

    expect(outcome.isError).not.toBe(true);
    expect(outcome.result).toMatchObject({
      blockSchema: {
        type: "object",
        properties: {
          kind: { enum: ["diagram"] },
          nodes: { type: "array" },
          edges: { type: "array" },
        },
        required: expect.arrayContaining(["blockId", "schemaVersion", "kind", "nodes", "edges"]),
      },
    });
    expect(JSON.stringify(outcome.result)).not.toContain("chartType");
    expect(create).not.toHaveBeenCalled();
  });

  it("discloses the plan block's phases, tasks, and statuses to an agent that asks for it", async () => {
    const { set } = tools();
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["plan"] }),
    });

    expect(outcome.isError).not.toBe(true);
    expect(outcome.result).toMatchObject({
      blockSchema: {
        properties: {
          kind: { enum: ["plan"] },
          phases: { type: "array" },
          tasks: { type: "array" },
        },
      },
    });
    expect(JSON.stringify(outcome.result)).toContain("blocked");
  });

  it("tells an agent asking about the image block how to show a generated image", async () => {
    const { set } = tools();
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["image"] }),
    });

    expect(outcome.isError).not.toBe(true);
    expect(outcome.result).toMatchObject({
      blockSchema: { properties: { kind: { enum: ["image"] }, generatedImageId: {} } },
      guidance: { image: expect.stringContaining("generatedImageId") },
    });
  });

  it("lets an agent create a login sequence and an order state machine from the examples describe returns", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["sequence", "state"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.kind)).toEqual(["sequence", "state"]);
    const blocks = examples.map((example) => decodeCanvasBlock(example));
    expect(blocks[0]).toMatchObject({
      kind: "sequence",
      participants: expect.arrayContaining([expect.objectContaining({ label: "Person" })]),
      messages: expect.arrayContaining([expect.objectContaining({ label: "Submit credentials" })]),
    });
    expect(blocks[1]).toMatchObject({
      kind: "state",
      states: expect.arrayContaining([
        expect.objectContaining({ label: "Paid" }),
        expect.objectContaining({ label: "Closed", role: "final" }),
        expect.objectContaining({ label: "Authorized", parentId: "paid" }),
      ]),
      transitions: expect.arrayContaining([expect.objectContaining({ label: "pay" })]),
    });

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Checkout",
        blocks: examples,
      }),
    });

    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Checkout" }),
      expect.anything(),
      expect.anything(),
      blocks,
    );
  });

  it("shows an agent a short tabbed document whose tabs name blocks it also holds", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["tabs", "columns"] }),
    });
    expect(described.isError).not.toBe(true);
    const result = described.result as {
      blockSchema: unknown;
      examples?: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>;
    };
    expect(JSON.stringify(result.blockSchema)).toContain("panes");
    expect(JSON.stringify(result.blockSchema)).toContain("tracks");
    const example = result.examples?.[0] ?? [];
    expect(example[0]).toMatchObject({ kind: "tabs" });
    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", title: "Overview", blocks: example }),
    });
    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("shows an agent a styled flowchart, a toned zone map, and a Gantt plan that the policy admits", async () => {
    const { set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["diagram", "plan"] }),
    });
    expect(described.isError).not.toBe(true);
    const result = described.result as { examples?: ReadonlyArray<Record<string, unknown>> };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.blockId)).toEqual(["loop", "zones", "launch-plan"]);
    expect(JSON.stringify(examples)).toContain('"role":"decision"');
    expect(JSON.stringify(examples)).toContain('"tone":"danger"');
    expect(examples[2]).toMatchObject({ view: "gantt" });
    for (const example of examples) expect(() => decodeCanvasBlock(example)).not.toThrow();
  });

  it("imports a Mermaid flowchart as a typed diagram and keeps an unsupported one as code", async () => {
    const { create, set } = tools();
    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Flows",
        blocks: [
          {
            blockId: "loop",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "code-excerpt",
            language: "mermaid",
            code: "flowchart TD\n  a([Start]) --> b{Ready?}\n  b -->|yes| c[Ship]",
          },
          {
            blockId: "styled",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "code-excerpt",
            language: "mermaid",
            code: "flowchart TD\n  a --> b\n  b>Flag] --> c",
          },
        ],
      }),
    });
    expect(created.isError).not.toBe(true);
    expect(created.result).toMatchObject({
      mermaid: [
        { blockId: "loop", status: "imported", kind: "diagram" },
        { blockId: "styled", status: "kept-as-code", reason: "unsupported-construct", line: 3 },
      ],
    });
    const blocks = create.mock.calls[0]?.[3] as ReadonlyArray<Record<string, unknown>>;
    expect(blocks[0]).toMatchObject({
      blockId: "loop",
      kind: "diagram",
      nodes: [
        { nodeId: "a", role: "terminator" },
        { nodeId: "b", role: "decision" },
        { nodeId: "c", role: "process" },
      ],
    });
    expect(blocks[1]).toMatchObject({
      blockId: "styled",
      kind: "code-excerpt",
      language: "mermaid",
    });
  });

  it("lets an agent create an entity-relationship, a swimlane, and a mind map from the examples describe returns", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "describe",
        blockKinds: ["er", "swimlane", "mindmap"],
      }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.kind)).toEqual(["er", "swimlane", "mindmap"]);
    const blocks = examples.map((example) => decodeCanvasBlock(example));
    expect(blocks[0]).toMatchObject({
      kind: "er",
      entities: expect.arrayContaining([expect.objectContaining({ label: "Person" })]),
      relationships: expect.arrayContaining([
        expect.objectContaining({ label: "places", sourceCardinality: "one" }),
      ]),
    });
    expect(blocks[1]).toMatchObject({
      kind: "swimlane",
      lanes: expect.arrayContaining([expect.objectContaining({ label: "Support", kind: "team" })]),
      steps: expect.arrayContaining([expect.objectContaining({ label: "Is it a defect?" })]),
    });
    expect(blocks[2]).toMatchObject({
      kind: "mindmap",
      nodes: expect.arrayContaining([
        expect.objectContaining({ nodeId: "tests", parentId: "release" }),
      ]),
    });

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Order flow",
        blocks: examples,
      }),
    });

    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Order flow" }),
      expect.anything(),
      expect.anything(),
      blocks,
    );
  });

  it("lets an agent create a pie, a donut, stacked and grouped bars, a bar and line chart, a funnel, a radar, a sankey, titled charts with callouts, a waterfall, a bullet, a slope, a data story, and a benchmark against its budget from the examples describe returns", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["chart"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
      blockSchema?: { properties?: { chartType?: { enum?: ReadonlyArray<string> } } };
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.chartType)).toEqual([
      "pie",
      "donut",
      "stacked-bar",
      "grouped-bar",
      "bar-line",
      "funnel",
      "radar",
      "sankey",
      "line",
      "bar",
      "waterfall",
      "bullet",
      "slope",
      "line",
      "grouped-bar",
    ]);
    expect(examples.at(-2)).toMatchObject({ story: expect.any(Array) });
    expect(examples.at(-1)).toMatchObject({
      orientation: "horizontal",
      scale: "log",
      unit: "ms",
      valueLabels: true,
    });
    expect(result.blockSchema?.properties?.chartType?.enum).toEqual(
      expect.arrayContaining([
        "pie",
        "donut",
        "stacked-bar",
        "grouped-bar",
        "bar-line",
        "funnel",
        "radar",
        "sankey",
        "waterfall",
        "bullet",
        "slope",
      ]),
    );
    expect(JSON.stringify(described.result)).not.toContain("heatmap");
    const blocks = examples.map((example) => decodeCanvasBlock(example));
    expect(blocks.every((block) => block.kind === "chart")).toBe(true);

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Quarterly mix",
        blocks: examples,
      }),
    });

    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Quarterly mix" }),
      expect.anything(),
      expect.anything(),
      blocks,
    );

    const refused = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Broken pie",
        blocks: [
          {
            blockId: "two-pies",
            schemaVersion: 1,
            kind: "chart",
            chartType: "pie",
            series: [
              { seriesId: "a", label: "A", points: [{ x: "Product", y: 1 }] },
              { seriesId: "b", label: "B", points: [{ x: "Services", y: 1 }] },
            ],
          },
        ],
      }),
    });
    expect(refused.isError).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("lets an agent create a repository map from the treemap example describe returns", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["treemap"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
      blockSchema?: {
        properties?: { colorScale?: { anyOf?: ReadonlyArray<{ const?: string }> } };
      };
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.blockId)).toContain("repository-map");
    const blocks = examples.map((example) => decodeCanvasBlock(example));
    expect(blocks.every((block) => block.kind === "treemap")).toBe(true);

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Repository map",
        blocks: examples,
      }),
    });

    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Repository map" }),
      expect.anything(),
      expect.anything(),
      blocks,
    );

    const repositoryMap = examples.find((example) => example.blockId === "repository-map");
    expect(repositoryMap).toMatchObject({
      kind: "treemap",
      sizeBy: "loc",
      colorBy: "edits60",
      colorScale: "sequential",
    });
  });

  it("lets an agent create a matrix and a calendar from the heatmap examples describe returns", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["heatmap"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.blockId)).toEqual([
      "commits-by-hour",
      "test-failures-calendar",
    ]);
    const blocks = examples.map((example) => decodeCanvasBlock(example));
    expect(blocks.every((block) => block.kind === "heatmap")).toBe(true);

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Activity grid",
        blocks: examples,
      }),
    });

    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Activity grid" }),
      expect.anything(),
      expect.anything(),
      blocks,
    );
    expect(examples[0]).toMatchObject({ kind: "heatmap", layout: "matrix", scale: "sequential" });
    expect(examples[1]).toMatchObject({
      kind: "heatmap",
      layout: "calendar",
      scale: "diverging",
    });
  });

  it("lets an agent create a phone flow, a deck, and a themed spec document from the design examples describe returns", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["design"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
      blockSchema?: unknown;
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.size)).toEqual([
      "phone",
      "slide",
      "document",
      "phone",
      "desktop",
    ]);
    // A slide is drawn in a fixed 1920x1080 viewport and scaled as a picture, so
    // the deck an agent copies lays its slides out in pixels, never in vh or vw.
    const deck = examples.find((example) => example.size === "slide");
    expect(String(deck?.styles)).toContain("1920px");
    expect(String(deck?.styles)).not.toMatch(/\d(vh|vw)\b/);
    // The schema an agent reads names the document size and the theme field.
    expect(JSON.stringify(result.blockSchema)).toContain('"document"');
    expect(JSON.stringify(result.blockSchema)).toContain('"workspace"');
    const blocks = examples.map((example) => decodeCanvasBlock(example));

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", title: "Designs", blocks: examples }),
    });

    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Designs" }),
      expect.anything(),
      expect.anything(),
      blocks,
    );
  });

  it("lets an agent create a hottest-files list from the bar-list example describe returns", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["bar-list"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.blockId)).toContain("hottest-files");
    const blocks = examples.map((example) => decodeCanvasBlock(example));
    expect(blocks.every((block) => block.kind === "bar-list")).toBe(true);

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", title: "Hot files", blocks: examples }),
    });

    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Hot files" }),
      expect.anything(),
      expect.anything(),
      blocks,
    );
    expect(examples[0]).toMatchObject({ kind: "bar-list", scale: "sequential" });
  });

  it("lets an agent create a decision matrix from the comparison-matrix examples describe returns", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["comparison-matrix"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.blockId)).toEqual([
      "state-store-decision",
      "editor-features",
    ]);
    const blocks = examples.map((example) => decodeCanvasBlock(example));
    expect(blocks.every((block) => block.kind === "comparison-matrix")).toBe(true);

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", title: "State store", blocks: examples }),
    });

    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "State store" }),
      expect.anything(),
      expect.anything(),
      blocks,
    );
    expect(examples[0]).toMatchObject({ recommendedOptionId: "sqlite" });
  });

  it("lets an agent create display and inline math from the examples describe returns", async () => {
    const { create, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["math"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => [example.blockId, example.layout])).toEqual([
      ["bayes-theorem", "display"],
      ["queue-length", "display"],
      ["amdahl-limit", "inline"],
    ]);
    const blocks = examples.map((example) => decodeCanvasBlock(example));

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", title: "Formulas", blocks: examples }),
    });

    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Formulas" }),
      expect.anything(),
      expect.anything(),
      blocks,
    );
  });

  it("lets an agent create a repo-stats tile row and a reading judged against its budget from the metric examples describe returns", async () => {
    const { set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["metric"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
    };
    const examples = result.examples ?? [];
    expect(examples.map((example) => example.blockId)).toEqual([
      "repo-file-count",
      "repo-lines",
      "repo-coverage",
      "date-grouping",
    ]);
    const blocks = examples.map((example) => decodeCanvasBlock(example));
    expect(blocks.every((block) => block.kind === "metric")).toBe(true);
    expect(examples[1]).toMatchObject({ kind: "metric", goodDirection: "up", format: "compact" });
    expect(examples[3]).toMatchObject({ target: 16.67, goodDirection: "down", unit: "ms" });
  });

  it("describes a dashboard with an ops dashboard and a release health board that validate as written", async () => {
    const { set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["dashboard"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
    };
    const examples = result.examples ?? [];
    const dashboards = examples.filter((example) => example.kind === "dashboard");
    expect(dashboards.map((example) => example.title)).toEqual([
      "Service health",
      "Release 4.2 health",
    ]);
    // Each dashboard arrives with the blocks it places, so the examples
    // validate as one document an agent can copy.
    const blocks = examples.map((example) => decodeCanvasBlock(example));
    expect(() =>
      validateCanvasDefinition({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: "Dashboards",
        provenance: {
          mode: "chat",
          hostId: "local",
          projectId: "22222222-2222-4222-8222-222222222222",
          threadId: "33333333-3333-4333-8333-333333333333",
          actor: { kind: "local-user", actorId: "55555555-5555-4555-8555-555555555555" },
          providerInstanceId: "44444444-4444-4444-8444-444444444444",
          modelId: "octant-test-model",
          createdAt: "2026-08-01T21:00:00.000Z",
        },
        sourceManifest: [],
        blocks,
      }),
    ).not.toThrow();
  });

  it("lets an agent create and then revise a settings screen mockup from the example describe returns", async () => {
    const { create, revise, set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["mockup"] }),
    });

    expect(described.isError).not.toBe(true);
    const result = described.result as {
      examples?: ReadonlyArray<Record<string, unknown>>;
    };
    const example = result.examples?.[0];
    expect(example).toMatchObject({
      kind: "mockup",
      device: "desktop",
      title: "Settings",
    });
    const block = decodeCanvasBlock(example);
    expect(block.kind).toBe("mockup");
    if (block.kind !== "mockup") throw new Error("Settings example is not a mockup.");

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Settings",
        blocks: [example],
      }),
    });
    expect(created.isError).not.toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Settings" }),
      expect.anything(),
      expect.anything(),
      [block],
    );

    // The person asks for a styled phone version with a callout on the new
    // control: the agent revises the same block with catalog fields.
    const revisedBlock = {
      ...example,
      device: "phone",
      fidelity: "styled",
      nodes: [
        ...block.nodes,
        {
          nodeId: "two-factor",
          component: "checkbox",
          label: "Require two-factor sign-in",
          on: true,
          parentId: "profile",
        },
      ],
      annotations: [
        ...(block.annotations ?? []),
        { nodeId: "two-factor", note: "Admins can enforce this for the workspace." },
      ],
    };
    const revised = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: "canvas-1",
        expectedSequence: 1,
        title: "Settings",
        blocks: [revisedBlock],
      }),
    });
    expect(revised.isError).not.toBe(true);
    expect(revise).toHaveBeenCalledWith(
      expect.objectContaining({ canvasId: "canvas-1", expectedSequence: 1 }),
      expect.anything(),
      expect.anything(),
      [
        expect.objectContaining({
          kind: "mockup",
          device: "phone",
          fidelity: "styled",
          annotations: expect.arrayContaining([expect.objectContaining({ nodeId: "two-factor" })]),
        }),
      ],
    );

    // A component outside the closed catalog never reaches the Canvas.
    revise.mockClear();
    const refused = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: "canvas-1",
        expectedSequence: 2,
        title: "Settings",
        blocks: [
          {
            ...revisedBlock,
            nodes: [...revisedBlock.nodes, { nodeId: "embed", component: "iframe", label: "Map" }],
          },
        ],
      }),
    });
    expect(refused.isError).toBe(true);
    expect(revise).not.toHaveBeenCalled();
  });

  it("describes mockup with a wireframe settings screen and a styled set of states", async () => {
    const { set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["mockup"] }),
    });
    const examples = (described.result as { examples?: ReadonlyArray<Record<string, unknown>> })
      .examples;
    expect(examples).toEqual([
      expect.objectContaining({ blockId: "settings-screen", fidelity: "wireframe" }),
      expect.objectContaining({
        blockId: "notification-states",
        fidelity: "styled",
        variants: [
          expect.objectContaining({ label: "Loaded" }),
          expect.objectContaining({ label: "Empty" }),
          expect.objectContaining({ label: "Error" }),
        ],
      }),
    ]);
    expect(examples?.every((example) => decodeCanvasBlock(example).kind === "mockup")).toBe(true);
  });

  it.each([
    { blockKinds: [] },
    { blockKinds: ["raw-html"] },
    { blockKinds: [42] },
    { blockKinds: "diagram" },
    { blockKinds: ["diagram", "table", "chart", "heading"] },
  ])(
    "refuses invalid block schema requests without authoring a document: $blockKinds",
    async ({ blockKinds }) => {
      const { create, revise, set } = tools();
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", blockKinds }),
      });
      expect(outcome.isError).toBe(true);
      expect(create).not.toHaveBeenCalled();
      expect(revise).not.toHaveBeenCalled();
    },
  );

  it("writes an authored document into a Canvas the host opens for the thread", async () => {
    const { create, set } = tools();

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "How the host is put together",
        prompt: "Draw how the host is put together.",
        blocks: [diagram],
      }),
    });

    expect(outcome.isError).toBeUndefined();
    const call = create.mock.calls[0];
    const request = call?.[0] as Record<string, unknown>;
    expect(request).toMatchObject({
      kind: "canvas-create",
      mode: "chat",
      workspace: { kind: "chat-virtual", projectId },
      originThreadId: threadId,
      title: "How the host is put together",
    });
    // A drawing reads nothing and runs nothing, so it asks for nothing.
    expect(request["requestedAuthority"]).toMatchObject({
      filesystem: false,
      shell: false,
      git: false,
      network: false,
      tools: false,
      subagents: false,
    });
    expect(call?.[3]).toHaveLength(1);
  });

  it("refuses a block the closed catalog does not contain, naming which one", async () => {
    const { create, set } = tools();

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        blocks: [diagram, { blockId: "x", schemaVersion: 1, kind: "raw-html", html: "<script>" }],
      }),
    });

    expect(outcome).toMatchObject({ isError: true });
    expect(JSON.stringify(outcome.result)).toContain("Block 2");
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses to author into a window with no Chat Project to hold the Canvas", async () => {
    const { create, set } = tools({
      activeContext: vi.fn(() => ({ mode: "chat", projectId: null })),
    });

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", blocks: [diagram] }),
    });

    expect(outcome).toMatchObject({ isError: true });
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses to author into a Project that is not this window's own mode", async () => {
    const { create, set } = tools({
      project: vi.fn(async () => ({ id: projectId, type: "code", lifecycle: "active" })),
    });

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", blocks: [diagram] }),
    });

    expect(outcome).toMatchObject({ isError: true });
    expect(create).not.toHaveBeenCalled();
  });

  it("revises the version the author says it read, not whatever is current", async () => {
    const { revise, set } = tools();

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: "77777777-7777-4777-8777-777777777777",
        expectedSequence: 1,
        blocks: [diagram],
      }),
    });

    expect(outcome.isError).toBeUndefined();
    const call = revise.mock.calls[0];
    expect(call?.[0]).toMatchObject({ kind: "canvas-revise", expectedSequence: 1 });
    expect(call?.[3]).toHaveLength(1);
  });

  it("hands the owning thread's agent a person's saved decision answers, and no other thread", async () => {
    const canvasId = "77777777-7777-4777-8777-777777777777";
    const question = {
      id: "who",
      prompt: "Who may set it?",
      selection: "single",
      options: [
        { id: "any", label: "Any device", recommended: true },
        { id: "owner", label: "Owner devices" },
      ],
    } as const;
    const reworded = { ...question, id: "reach", prompt: "How far?" } as const;
    const form = {
      blockId: "decisions",
      schemaVersion: 29,
      kind: "choice",
      prompt: "Decisions",
      questions: [question, reworded],
    };
    const person = { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
    const saved = [
      {
        blockId: "decisions",
        questionId: "who",
        questionFingerprint: canvasChoiceQuestionFingerprint(question, {}),
        selectedOptionIds: ["any"],
        note: "Matches a local window",
        acceptedRecommendation: true,
        author: person,
        answeredAt: "2026-11-12T10:00:00.000Z",
      },
      // Answered before the agent reworded the question.
      {
        blockId: "decisions",
        questionId: "reach",
        questionFingerprint: "old",
        selectedOptionIds: ["any"],
        author: person,
        answeredAt: "2026-11-12T10:00:00.000Z",
      },
    ];
    const ownedCanvas = (owner: string) => ({
      create: vi.fn(),
      revise: vi.fn(),
      get: vi.fn(() => ({
        kind: "ready",
        version: {
          sequence: 3,
          definition: {
            title: "Decisions",
            blocks: [form],
            presentation: "sidebar",
            provenance: { mode: "chat", threadId: owner },
          },
        },
      })),
    });
    const read = await tools({
      canvas: ownedCanvas(threadId),
      choiceAnswers: vi.fn(() => saved),
    }).set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read", canvasId }),
    });
    expect(read.result).toMatchObject({
      choiceAnswers: [
        {
          blockId: "decisions",
          answered: 1,
          total: 2,
          questions: [
            {
              questionId: "who",
              status: "answered",
              selected: [{ id: "any", label: "Any device" }],
              note: "Matches a local window",
              acceptedRecommendation: true,
            },
            { questionId: "reach", status: "stale" },
          ],
        },
      ],
      choiceAnswersGuidance: expect.stringContaining("not as approval"),
    });

    const other = await tools({
      canvas: ownedCanvas("99999999-9999-4999-8999-999999999999"),
      choiceAnswers: vi.fn(() => saved),
    }).set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read", canvasId }),
    });
    expect(other.result).not.toHaveProperty("choiceAnswers");
  });

  it("hands the owning thread's agent the comments a person sent, even after a person's edit, and warns when a revision touches blocks they did not name", async () => {
    const canvasId = "77777777-7777-4777-8777-777777777777";
    const heading = {
      blockId: "title",
      schemaVersion: 1,
      kind: "heading",
      level: 1,
      text: "How the host is put together",
    };
    const request = {
      commentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      anchor: { kind: "node", blockId: "authored-diagram", nodeId: "server" },
      body: "Call this box Host",
      replies: ["And make it a terminator"],
      canvasSequence: 2,
    };
    // The head is 3: a person edited after sending at 2, before the agent ran.
    const ownedCanvas = (owner: string) => ({
      create: vi.fn(),
      revise: vi.fn(() => ({ kind: "accepted", receipt: { versionId: "v4", sequence: 4 } })),
      get: vi.fn(() => ({
        kind: "ready",
        version: {
          sequence: 3,
          definition: {
            title: "Host",
            blocks: [heading, diagram],
            presentation: "sidebar",
            provenance: { mode: "chat", threadId: owner },
          },
        },
      })),
    });
    const { set } = tools({
      canvas: ownedCanvas(threadId),
      commentRequests: vi.fn(() => [request]),
    });
    const read = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read", canvasId }),
    });
    expect(read.result).toMatchObject({
      sequence: 3,
      requestedChanges: [
        {
          commentId: request.commentId,
          anchor: request.anchor,
          comment: "Call this box Host",
          replies: ["And make it a terminator"],
        },
      ],
      requestedChangesGuidance: expect.stringContaining("keep every other block identical"),
    });

    // A thread that can read the Canvas but does not own it is not the one the
    // person asked.
    const other = tools({
      canvas: ownedCanvas("99999999-9999-4999-8999-999999999999"),
      commentRequests: vi.fn(() => [request]),
    });
    const otherRead = await other.set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read", canvasId }),
    });
    expect(otherRead.result).not.toHaveProperty("requestedChanges");
    const otherStrayed = await other.set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId,
        expectedSequence: 3,
        blocks: [{ ...heading, text: "Host" }, diagram],
      }),
    });
    expect(otherStrayed.result).not.toHaveProperty("warning");

    const renamed = {
      ...diagram,
      nodes: [diagram.nodes[0], { nodeId: "server", label: "Host", role: "terminator" }],
    };
    const focused = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId,
        expectedSequence: 3,
        blocks: [heading, renamed],
      }),
    });
    expect(focused.result).not.toHaveProperty("warning");

    const strayed = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId,
        expectedSequence: 3,
        blocks: [{ ...heading, text: "Host" }, renamed],
      }),
    });
    expect(strayed.result).toMatchObject({ sequence: 4 });
    expect((strayed.result as { warning: string }).warning).toContain("title");
  });

  it("keeps the owning thread's critique as the agent's comments anchored to layers it draws", async () => {
    const canvasId = "77777777-7777-4777-8777-777777777778";
    const design = {
      blockId: "landing",
      schemaVersion: 1,
      kind: "design",
      title: "Landing",
      size: "desktop",
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<section data-octant-id="hero"><h1 data-octant-id="title">Plan</h1></section>',
        },
      ],
    };
    const ownedCanvas = (owner: string) => ({
      create: vi.fn(),
      revise: vi.fn(),
      get: vi.fn(() => ({
        kind: "ready",
        version: {
          sequence: 5,
          definition: {
            title: "Landing",
            blocks: [design],
            presentation: "sidebar",
            provenance: { mode: "chat", threadId: owner },
          },
        },
      })),
    });
    const addAgentComments = vi.fn((input: { readonly comments: ReadonlyArray<unknown> }) => ({
      kind: "accepted" as const,
      commentIds: input.comments.map((_, index) => `comment-${String(index)}`),
    }));
    const { set } = tools({ canvas: ownedCanvas(threadId), addAgentComments });
    const findings = [
      {
        anchor: { kind: "frame", blockId: "landing", frameId: "home", elementId: "title" },
        body: "Hierarchy: the title is no larger than the body; set it to 64px.",
      },
      {
        anchor: { kind: "frame", blockId: "landing", frameId: "home" },
        body: "Spacing: 8px rhythm.",
      },
      { anchor: { kind: "block", blockId: "landing" }, body: "Contrast passes." },
    ];
    const kept = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "comment", canvasId, comments: findings }),
    });
    expect(kept.isError).not.toBe(true);
    expect(kept.result).toEqual({ canvasId, sequence: 5, commented: 3 });
    expect(addAgentComments).toHaveBeenCalledOnce();
    expect(addAgentComments.mock.calls[0]?.[0]).toMatchObject({
      author: { kind: "agent" },
      comments: findings,
    });

    const refusedWith = async (comments: unknown, owner = threadId) => {
      const calls = addAgentComments.mock.calls.length;
      const outcome = await tools({ canvas: ownedCanvas(owner), addAgentComments }).set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "comment", canvasId, comments }),
      });
      expect(outcome.isError).toBe(true);
      expect(addAgentComments.mock.calls.length).toBe(calls);
      return (outcome.result as { error: string }).error;
    };
    // A layer the frame does not draw, a frame the design does not hold, a
    // block the version does not hold, and an anchor kind an agent may not use.
    expect(
      await refusedWith([
        {
          anchor: { kind: "frame", blockId: "landing", frameId: "home", elementId: "cta" },
          body: "Make it bigger",
        },
      ]),
    ).toContain("layer cta");
    expect(
      await refusedWith([
        { anchor: { kind: "frame", blockId: "landing", frameId: "pricing" }, body: "Tighten" },
      ]),
    ).toContain("frame pricing");
    expect(
      await refusedWith([{ anchor: { kind: "block", blockId: "gone" }, body: "Remove" }]),
    ).toContain("block gone");
    expect(
      await refusedWith([
        {
          anchor: { kind: "region", blockId: "landing", x: 0, y: 0, width: 10, height: 10 },
          body: "Here",
        },
      ]),
    ).toMatch(/anchor/);
    expect(
      await refusedWith([{ anchor: { kind: "block", blockId: "landing" }, body: " " }]),
    ).toContain("body");
    expect(await refusedWith([])).toContain("one to 12");
    expect(
      await refusedWith(
        Array.from({ length: 13 }, () => ({
          anchor: { kind: "block", blockId: "landing" },
          body: "Again",
        })),
      ),
    ).toContain("one to 12");
    // A thread that can read the Canvas but did not make it does not annotate it.
    expect(
      await refusedWith(
        [{ anchor: { kind: "block", blockId: "landing" }, body: "Mine now" }],
        "99999999-9999-4999-8999-999999999999",
      ),
    ).toContain("Only the thread that made this artifact");

    // A host without comments refuses rather than pretending to keep them.
    const without = await tools({ canvas: ownedCanvas(threadId) }).set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "comment", canvasId, comments: findings }),
    });
    expect(without).toMatchObject({
      isError: true,
      result: { error: "Comments are unavailable on this host." },
    });
  });

  it("refuses a revision that does not say which version it read", async () => {
    const { revise, set } = tools();

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: "77777777-7777-4777-8777-777777777777",
        blocks: [diagram],
      }),
    });

    expect(outcome).toMatchObject({ isError: true });
    expect(revise).not.toHaveBeenCalled();
  });

  describe("revising a design with designEdits", () => {
    const canvasId = "77777777-7777-4777-8777-777777777777";
    const settings = { frameId: "settings", title: "Settings", html: "<p>Settings</p>" };

    function editable(sequence = 3) {
      const revise = vi.fn((..._args: ReadonlyArray<unknown>) => ({
        kind: "accepted" as const,
        receipt: { canvasId, versionId: "version-4", sequence: sequence + 1 },
      }));
      const get = vi.fn(() => ({
        kind: "ready" as const,
        version: {
          sequence,
          definition: {
            title: "Prototype",
            presentation: "sidebar",
            blocks: [diagram, appWindowPrototypeExample],
          },
        },
      }));
      const markReader = vi.fn(() => ({ status: "nothing-to-mark" as const }));
      const { set } = tools({ canvas: { create: vi.fn(), revise, get }, markReader });
      const edit = (input: Record<string, unknown>) =>
        set.execute({
          name: CANVAS_TOOL_NAME,
          inputJson: JSON.stringify({
            operation: "revise",
            canvasId,
            expectedSequence: sequence,
            ...input,
          }),
        });
      return { edit, markReader, revise };
    }

    it("adds a screen to a running design and keeps every other block and frame as read", async () => {
      const { edit, markReader, revise } = editable();

      const outcome = await edit({
        designEdits: [{ blockId: "app-window", frames: [settings] }],
      });

      expect(outcome.isError).toBeUndefined();
      expect(markReader).toHaveBeenCalled();
      const blocks = revise.mock.calls[0]?.[3] as ReadonlyArray<Record<string, unknown>>;
      expect(blocks).toHaveLength(2);
      expect(blocks[0]).toEqual(diagram);
      const frames = blocks[1]?.frames as ReadonlyArray<{ frameId: string; html: string }>;
      expect(frames.map((frame) => frame.frameId)).toEqual(["window", "settings"]);
      expect(frames[0]?.html).toBe(appWindowPrototypeExample.frames[0]?.html);
      expect(revise.mock.calls[0]?.[0]).toMatchObject({ expectedSequence: 3 });
    });

    it("replaces a frame with the same frameId, swaps the stylesheet, and removes a frame", async () => {
      const { edit, revise } = editable();
      await edit({
        designEdits: [{ blockId: "app-window", frames: [settings], styles: "body { margin: 0; }" }],
      });
      const redone = { ...settings, html: "<p>Settings, again</p>" };
      const second = editable();
      await second.edit({
        designEdits: [
          { blockId: "app-window", frames: [settings] },
          { blockId: "app-window", frames: [redone], removeFrameIds: ["window"] },
        ],
      });

      const first = revise.mock.calls[0]?.[3] as ReadonlyArray<Record<string, unknown>>;
      expect(first[1]?.styles).toBe("body { margin: 0; }");
      const after = second.revise.mock.calls[0]?.[3] as ReadonlyArray<Record<string, unknown>>;
      expect(after[1]?.frames).toEqual([redone]);
    });

    it("refuses edits against a version that has moved on, so a person's change is not overwritten", async () => {
      const { edit, revise } = editable(5);
      const outcome = await edit({
        expectedSequence: 3,
        designEdits: [{ blockId: "app-window", frames: [settings] }],
      });

      expect(outcome.isError).toBe(true);
      expect(JSON.stringify(outcome.result)).toContain("sequence 5");
      expect(revise).not.toHaveBeenCalled();
    });

    it("refuses an edit that names no design, a block that is not one, or a frame that is not valid", async () => {
      const { edit, revise } = editable();
      for (const designEdits of [
        [{ blockId: "missing", frames: [settings] }],
        [{ blockId: "authored-diagram", frames: [settings] }],
        [{ blockId: "app-window", removeFrameIds: ["nope"] }],
        [{ blockId: "app-window", frames: [{ frameId: "bad", title: "Bad" }] }],
        [{ blockId: "app-window", removeFrameIds: ["window"] }],
        [{ blockId: "app-window" }],
        [{ blockId: "app-window", frames: [settings], extra: true }],
      ]) {
        expect((await edit({ designEdits })).isError, JSON.stringify(designEdits)).toBe(true);
      }
      expect(revise).not.toHaveBeenCalled();
    });

    it("refuses designEdits sent with blocks, or on a create", async () => {
      const { edit, revise } = editable();
      const designEdits = [{ blockId: "app-window", frames: [settings] }];
      expect((await edit({ designEdits, blocks: [diagram] })).isError).toBe(true);
      const { set, create } = tools();
      const created = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", designEdits }),
      });
      expect(created.isError).toBe(true);
      expect(revise).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });

    it("withholds the edit when the thread could not be marked with the Canvas's outside content", async () => {
      const { edit, markReader, revise } = editable();
      markReader.mockReturnValue({ status: "refused" as never });

      const outcome = await edit({ designEdits: [{ blockId: "app-window", frames: [settings] }] });

      expect(outcome.isError).toBe(true);
      expect(revise).not.toHaveBeenCalled();
    });
  });

  describe("changing a sheet's tools with spreadsheetEdits", () => {
    const canvasId = "77777777-7777-4777-8777-777777777778";
    const sheet = {
      kind: "spreadsheet",
      blockId: "budget",
      title: "Budget",
      sheets: [
        {
          sheetId: "plan",
          name: "Plan",
          columns: [
            { id: "item", label: "Item", type: "text" },
            { id: "cost", label: "Cost", type: "number", total: "sum" },
          ],
          rows: [
            { id: "r1", cells: ["Rent", 1200] },
            { id: "r2", cells: ["Food", 400] },
          ],
          banded: true,
        },
      ],
    };

    function editable() {
      const revise = vi.fn((..._args: ReadonlyArray<unknown>) => ({
        kind: "accepted" as const,
        receipt: { canvasId, versionId: "version-3", sequence: 3 },
      }));
      const get = vi.fn(() => ({
        kind: "ready" as const,
        version: {
          sequence: 2,
          definition: { title: "Budget", presentation: "sidebar", blocks: [diagram, sheet] },
        },
      }));
      const { set } = tools({
        canvas: { create: vi.fn(), revise, get },
        markReader: vi.fn(() => ({ status: "nothing-to-mark" as const })),
      });
      const edit = (ops: ReadonlyArray<Record<string, unknown>>) =>
        set.execute({
          name: CANVAS_TOOL_NAME,
          inputJson: JSON.stringify({
            operation: "revise",
            canvasId,
            expectedSequence: 2,
            spreadsheetEdits: [{ blockId: "budget", ops }],
          }),
        });
      return { edit, revise };
    }

    it("sets a column's format and rule, formats a range, and names it, without resending a cell", async () => {
      const { edit, revise } = editable();

      const outcome = await edit([
        {
          op: "set-column",
          sheetId: "plan",
          columnId: "cost",
          format: "compact",
          validation: { kind: "range", minimum: 0 },
          total: null,
        },
        {
          op: "set-sheet-tools",
          sheetId: "plan",
          banded: null,
          cellFormats: [{ range: "B1", format: "currency", currencyCode: "NOK" }],
          dataBars: [{ ruleId: "bars", range: "B1:B2" }],
        },
        { op: "set-names", names: [{ name: "Costs", sheetId: "plan", range: "B1:B2" }] },
      ]);

      expect(outcome.isError).toBeUndefined();
      const blocks = revise.mock.calls[0]?.[3] as ReadonlyArray<Record<string, unknown>>;
      expect(blocks[0]).toEqual(diagram);
      const written = blocks[1] as {
        sheets: ReadonlyArray<Record<string, unknown> & { columns: ReadonlyArray<unknown> }>;
        names: unknown;
      };
      const [plan] = written.sheets;
      expect(plan?.columns[1]).toEqual({
        id: "cost",
        label: "Cost",
        type: "number",
        format: "compact",
        validation: { kind: "range", minimum: 0 },
      });
      expect(plan).not.toHaveProperty("banded");
      expect(plan?.cellFormats).toEqual([{ range: "B1", format: "currency", currencyCode: "NOK" }]);
      expect(plan?.dataBars).toEqual([{ ruleId: "bars", range: "B1:B2" }]);
      expect(plan?.rows).toEqual(sheet.sheets[0]?.rows);
      expect(written.names).toEqual([{ name: "Costs", sheetId: "plan", range: "B1:B2" }]);
    });

    it("refuses a tool change with a field it does not know, a bad value, or a column the sheet lacks", async () => {
      for (const op of [
        { op: "set-sheet-tools", sheetId: "plan", shaded: true },
        { op: "set-sheet-tools", sheetId: "plan", frozenRows: 40 },
        { op: "set-column", sheetId: "plan", columnId: "cost", total: "median" },
        { op: "set-column", sheetId: "plan", columnId: "missing", total: "sum" },
        { op: "set-sheet-tools", sheetId: "missing", banded: false },
      ]) {
        const { edit, revise } = editable();
        expect((await edit([op])).isError, JSON.stringify(op)).toBe(true);
        expect(revise).not.toHaveBeenCalled();
      }
    });

    it("teaches the ops in describe, not in the tool's definition", async () => {
      const { set } = tools();
      const described = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", blockKinds: ["spreadsheet"] }),
      });
      const { guidance } = described.result as { guidance: Record<string, string> };
      expect(guidance.spreadsheet).toContain("set-sheet-tools");
      expect(guidance.spreadsheet).toContain("cellFormats");
      const definition = set.definitions[0]?.inputSchema as { properties: Record<string, unknown> };
      expect(definition.properties).not.toHaveProperty("spreadsheetEdits");
    });
  });

  it("teaches an agent to build a desktop app window in steps, with a window to start from", async () => {
    const { set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["design"] }),
    });
    const { examples, guidance } = described.result as {
      examples: ReadonlyArray<Record<string, unknown>>;
      guidance: Record<string, string>;
    };

    const window = examples.find((example) => example.blockId === "app-window");
    expect(window).toMatchObject({ size: "desktop", runsScript: true });
    expect(guidance.design).toContain("designEdits");
    expect(guidance.design).toContain("1440x900");
    expect(guidance.design).toContain(String(CANVAS_MAX_DESIGN_MARKUP_LENGTH));
    expect(guidance.design).toContain("render()");
    expect(guidance.design).toContain("--accent");
    const definition = set.definitions[0]?.inputSchema as {
      properties: Record<string, unknown>;
    };
    expect(definition.properties).toHaveProperty("designEdits");
  });

  it("teaches an agent to make an animation and to read the Canvas's tables from a prototype", async () => {
    const { set } = tools();
    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["design"] }),
    });
    const { guidance } = described.result as { guidance: Record<string, string> };
    expect(guidance.design).toContain('"motion": {"seconds": 8}');
    expect(guidance.design).toContain("prefers-reduced-motion");
    expect(guidance.design).toContain('octant.data("sales")');
    expect(guidance.design).toContain("the page cannot change them");
  });

  it("reports a refusal from the Canvas service rather than a silent success", async () => {
    const { set } = tools({
      canvas: {
        create: vi.fn(() => ({
          kind: "denied" as const,
          denialCode: "unauthorized",
          message: "Artifact create is not authorized in this workspace.",
        })),
        revise: vi.fn(),
      },
    });

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", blocks: [diagram] }),
    });

    expect(outcome).toMatchObject({ isError: true });
    expect(JSON.stringify(outcome.result)).toContain("not authorized");
  });

  it("refuses an authoring call carrying no blocks at all", async () => {
    const { create, set } = tools();

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", blocks: [] }),
    });

    expect(outcome).toMatchObject({ isError: true });
    expect(create).not.toHaveBeenCalled();
  });

  describe("in a Work or Code thread", () => {
    const workspaces = {
      work: { kind: "work-root", projectId, rootId: "77777777-7777-4777-8777-777777777777" },
      code: {
        kind: "code-worktree",
        projectId,
        repositoryId: "88888888-8888-4888-8888-888888888888",
        worktreeId: "99999999-9999-4999-8999-999999999999",
      },
    } as const;

    function boundTools(mode: "work" | "code", overrides: Record<string, unknown> = {}) {
      const create = vi.fn((..._args: ReadonlyArray<unknown>) => ({
        kind: "accepted" as const,
        card: { canvasId: "canvas-1", versionId: "version-1" },
      }));
      const revise = vi.fn((..._args: ReadonlyArray<unknown>) => ({
        kind: "accepted" as const,
        receipt: { versionId: "version-2", sequence: 2 },
      }));
      const resolveWorkspace = vi.fn(() => workspaces[mode]);
      const port = {
        activeContext: vi.fn(() => {
          throw new Error("A Work or Code artifact must not follow the window's active mode.");
        }),
        project: vi.fn(async () => ({ id: projectId, type: mode, lifecycle: "active" })),
        canvas: { create, revise, get: vi.fn(() => ({ kind: "unavailable" })) },
        markReader: vi.fn(() => ({ status: "nothing-to-mark" })),
        uuid: vi.fn(() => "55555555-5555-4555-8555-555555555555"),
        hostId: "66666666-6666-4666-8666-666666666666",
        resolveWorkspace,
        ...overrides,
      } as never;
      return {
        create,
        revise,
        resolveWorkspace,
        set: createCanvasAgentTools({ windowId, mode, thread, port }),
      };
    }

    it("keeps a copy of each screenshot an image block names by file, and the block names the copy", async () => {
      const keepImageFile = vi.fn(async (input: { readonly path: string }) => ({
        status: "kept" as const,
        sha256: input.path.includes("dark") ? "a".repeat(64) : "b".repeat(64),
        byteLength: 2_048,
      }));
      const { create, set } = boundTools("code", { keepImageFile });
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "create",
          title: "Visual review",
          presentation: "inline",
          blocks: reviewGalleryExample,
        }),
      });

      expect(outcome.isError).not.toBe(true);
      expect(keepImageFile).toHaveBeenCalledWith({
        mode: "code",
        projectId,
        threadId,
        path: "review/workspace-dark.png",
      });
      const blocks = create.mock.calls[0]?.[3] as ReadonlyArray<Record<string, unknown>>;
      const images = blocks.filter((block) => block["kind"] === "image");
      expect(images.map((block) => block["keptImage"])).toEqual([
        { sha256: "a".repeat(64), byteLength: 2_048 },
        { sha256: "b".repeat(64), byteLength: 2_048 },
      ]);
      // The path is only how the agent named the picture; the Canvas never holds it.
      expect(JSON.stringify(blocks)).not.toContain("review/");
    });

    it("refuses the whole call, before anything is written, when a named screenshot cannot be kept", async () => {
      const keepImageFile = vi.fn(async () => ({
        status: "refused" as const,
        reason: "No file at review/missing.png in this thread's folder.",
      }));
      const { create, set } = boundTools("work", { keepImageFile });
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "create",
          title: "Visual review",
          blocks: [
            {
              blockId: "shot",
              schemaVersion: 33,
              kind: "image",
              file: "review/missing.png",
              alt: "x",
            },
          ],
        }),
      });

      expect(outcome.isError).toBe(true);
      expect(outcome.result).toEqual({
        error: "Image block shot: No file at review/missing.png in this thread's folder.",
      });
      expect(create).not.toHaveBeenCalled();
    });

    for (const mode of ["work", "code"] as const) {
      it(`creates a ${mode} Canvas bound to the workspace the host resolves for the thread`, async () => {
        const { create, resolveWorkspace, set } = boundTools(mode);
        const outcome = await set.execute({
          name: CANVAS_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "create", title: "Plan", blocks: [diagram] }),
        });

        expect(outcome.isError).not.toBe(true);
        expect(resolveWorkspace).toHaveBeenCalledWith({ mode, threadId });
        expect(create).toHaveBeenCalledWith(
          expect.objectContaining({ mode, workspace: workspaces[mode], originThreadId: threadId }),
          { mode, projectId, workspace: workspaces[mode], originThreadId: threadId },
          { id: projectId, type: mode, lifecycle: "active" },
          [expect.objectContaining({ kind: "diagram" })],
        );
      });

      it(`revises a ${mode} Canvas within the same resolved workspace`, async () => {
        const { revise, set } = boundTools(mode);
        const outcome = await set.execute({
          name: CANVAS_TOOL_NAME,
          inputJson: JSON.stringify({
            operation: "revise",
            canvasId: "canvas-1",
            expectedSequence: 1,
            blocks: [diagram],
          }),
        });

        expect(outcome.isError).not.toBe(true);
        expect(revise).toHaveBeenCalledWith(
          expect.objectContaining({ mode, workspace: workspaces[mode], originThreadId: threadId }),
          expect.objectContaining({ mode, workspace: workspaces[mode] }),
          expect.objectContaining({ type: mode }),
          expect.anything(),
        );
      });
    }

    it("refuses a Code thread whose checkout the host cannot resolve", async () => {
      const { create, set } = boundTools("code", { resolveWorkspace: vi.fn(() => undefined) });
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", blocks: [diagram] }),
      });

      expect(outcome.isError).toBe(true);
      expect(outcome.result).toEqual({
        error: "This Code thread's workspace is unavailable, so no artifact can be bound to it.",
      });
      expect(create).not.toHaveBeenCalled();
    });

    it("refuses a workspace that belongs to another Project than the thread", async () => {
      const { create, set } = boundTools("work", {
        resolveWorkspace: vi.fn(() => ({
          ...workspaces.work,
          projectId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        })),
      });
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", blocks: [diagram] }),
      });

      expect(outcome.isError).toBe(true);
      expect(create).not.toHaveBeenCalled();
    });

    it("refuses a thread whose Project is not of the thread's own mode", async () => {
      const { create, set } = boundTools("work", {
        project: vi.fn(async () => ({ id: projectId, type: "code", lifecycle: "active" })),
      });
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create", blocks: [diagram] }),
      });

      expect(outcome.isError).toBe(true);
      expect(outcome.result).toEqual({ error: "The artifact's Project is unavailable." });
      expect(create).not.toHaveBeenCalled();
    });

    const designGuidance = async (set: ReturnType<typeof tools>["set"]): Promise<string> => {
      const described = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "describe", blockKinds: ["design"] }),
      });
      return (described.result as { guidance?: Record<string, string> }).guidance?.design ?? "";
    };

    it("teaches an agent to put short speaker notes in each slide's notes field", async () => {
      const guidance = await designGuidance(tools().set);
      expect(guidance).toContain("speaker notes in each frame's notes field");
      expect(guidance).toContain("drop them");
    });

    it("teaches a Work or Code agent to show a Project file in a design, and a Chat agent only generated images", async () => {
      for (const mode of ["work", "code"] as const) {
        const guidance = await designGuidance(boundTools(mode).set);
        expect(guidance).toContain("octant-asset:home-shot");
        expect(guidance).toContain('"kind": "project-file"');
        expect(guidance).toContain('"kind": "generated-image"');
        expect(guidance).toContain('"kind": "browser-capture"');
        expect(guidance).toContain("never copy the page's remote images");
        expect(guidance).toContain("3 MB each and 5 MB per design");
      }
      const chat = await designGuidance(tools().set);
      expect(chat).toContain('"kind": "generated-image"');
      expect(chat).not.toContain('"kind": "project-file"');
      expect(chat).not.toContain("browser-capture");
      expect(chat).toContain("a file path is refused");
    });

    it("teaches every agent how to declare a running prototype, what stays refused, and that it is not private", async () => {
      for (const mode of ["chat", "work", "code"] as const) {
        const guidance = await designGuidance((mode === "chat" ? tools() : boundTools(mode)).set);
        expect(guidance).toContain('"runsScript": true');
        expect(guidance).toContain("<script src>");
        expect(guidance).toContain("Fetch, XHR, WebSocket, forms, and new windows are blocked");
        expect(guidance).toContain("never tell the person it cannot reach the network");
        expect(guidance).not.toContain("no network at all");
      }
    });

    it("tells the agent to deliver what the user will keep, share, or iterate on as a Canvas bound to the thread's checkout, and to keep one-off answers in the reply", () => {
      const description = boundTools("code").set.definitions[0]?.description ?? "";
      expect(description).toContain("Deliver work as an artifact rather than a long reply");
      expect(description).toContain("keep, share, present, or come back to");
      for (const deliverable of [
        "report",
        "memo",
        "plan",
        "slide deck",
        "dashboard",
        "web page",
        "design or mockup",
        "prototype",
      ]) {
        expect(description).toContain(deliverable);
      }
      expect(description).toContain("runs past a few paragraphs");
      expect(description).toContain("short answers, a one-off snippet or command");
      // The old description let the agent ask first; a deliverable the user
      // then had to request twice is the behaviour this replaces.
      expect(description).toContain("When in doubt, make the artifact");
      expect(description).not.toContain("ask whether they want it as an artifact");
      expect(description).toContain("make it look finished");
      expect(description).toContain("rich-text renders safe Markdown");
      expect(description).toContain("call describe");
      expect(description).toContain(
        "revise the thread's existing artifact instead of creating another",
      );
      expect(description).toContain("this Code thread's checkout");
      expect(description).toContain("grants no file, shell, Git, or network access");
    });

    it("tells the agent a visualization answering the question goes inline and a longer document stays in the sidebar", () => {
      for (const set of [tools().set, boundTools("work").set, boundTools("code").set]) {
        const description = set.definitions[0]?.description ?? "";
        expect(description).toContain("A visualization that answers the current question");
        for (const visual of [
          "a chart",
          "a small dashboard",
          "a diagram",
          "an interactive visual",
        ]) {
          expect(description).toContain(visual);
        }
        expect(description).toContain("goes inline");
        expect(description).toContain("Longer documents");
        expect(description).toContain("stay in the sidebar");
      }
    });

    it("asks for an inline summary of findings drawn above the reply, which then adds only what the summary does not say", () => {
      for (const set of [tools().set, boundTools("work").set, boundTools("code").set]) {
        const description = set.definitions[0]?.description ?? "";
        expect(description).toContain(
          "a summary of findings that carry numbers, a trend, or a comparison",
        );
        expect(description).toContain("above your reply");
        expect(description).toContain("reply with only what it does not already say");
        expect(description).not.toMatch(/below your reply|refer to it as below/);
      }
    });

    it("leads a visual review with its screenshots in the same inline summary", () => {
      for (const set of [tools().set, boundTools("work").set, boundTools("code").set]) {
        expect(set.definitions[0]?.description).toContain("screenshots from a visual review");
      }
    });

    it("shows a benchmark, a budgeted metric, and a screenshot gallery that the host accepts", async () => {
      const { set } = tools();
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "describe",
          blockKinds: ["chart", "metric", "image"],
        }),
      });
      const { examples } = outcome.result as {
        examples: ReadonlyArray<{ blockId: string; kind: string }>;
      };
      const ids = examples.map((example) => example.blockId);
      expect(ids).toEqual(
        expect.arrayContaining(["latency-budget", "date-grouping", "captures", "workspace-dark"]),
      );
      // A screenshot is written by file and stored as a kept copy, which the
      // tool's own create proves below; every other example decodes as written.
      for (const example of examples) {
        if (example.kind !== "image") expect(() => decodeCanvasBlock(example)).not.toThrow();
      }
    });

    it("lists the thread's Canvases with the sequence a revision must name", async () => {
      const threadReferenceCards = vi.fn(() => [{ canvasId: "canvas-1", title: "Plan" }]);
      const get = vi.fn(() => ({
        kind: "ready" as const,
        version: { sequence: 3, definition: { title: "Plan", blocks: [diagram] } },
      }));
      const { set } = boundTools("work", {
        canvas: { create: vi.fn(), revise: vi.fn(), threadReferenceCards, get },
      });
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "list" }),
      });

      expect(outcome.isError).not.toBe(true);
      expect(outcome.result).toEqual({
        canvases: [{ canvasId: "canvas-1", title: "Plan", sequence: 3 }],
      });
      expect(threadReferenceCards).toHaveBeenCalledWith({ mode: "work", threadId, projectId });
      expect(get).toHaveBeenCalledWith(
        "canvas-1",
        expect.objectContaining({ mode: "work", workspace: workspaces.work }),
        expect.objectContaining({ type: "work" }),
      );
    });

    it("reads a Canvas's current blocks so a follow-up can revise it in place", async () => {
      const get = vi.fn(() => ({
        kind: "ready" as const,
        version: { sequence: 2, definition: { title: "Plan", blocks: [diagram] } },
      }));
      const { set } = boundTools("code", {
        canvas: { create: vi.fn(), revise: vi.fn(), threadReferenceCards: vi.fn(), get },
      });
      const canvasId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "read", canvasId }),
      });

      expect(outcome.result).toEqual({ canvasId, title: "Plan", sequence: 2, blocks: [diagram] });
    });

    it("marks the reading thread for a Canvas that carries outside content before handing on its blocks", async () => {
      const get = vi.fn(() => ({
        kind: "ready" as const,
        version: { sequence: 2, definition: { title: "Hand-off", blocks: [diagram] } },
      }));
      const markReader = vi.fn(() => ({ status: "marked" as const }));
      const { set } = boundTools("work", {
        canvas: { create: vi.fn(), revise: vi.fn(), threadReferenceCards: vi.fn(), get },
        markReader,
      });
      const canvasId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "read", canvasId }),
      });

      expect(markReader).toHaveBeenCalledWith({ readerId: threadId, canvasId });
      expect(outcome.result).toMatchObject({ canvasId, blocks: [diagram] });
    });

    it("withholds a Canvas whose reader could not be marked with the outside content it carries", async () => {
      const get = vi.fn(() => ({
        kind: "ready" as const,
        version: { sequence: 2, definition: { title: "Hand-off", blocks: [diagram] } },
      }));
      const preview = vi.fn(async () => ({
        kind: "preview" as const,
        canvasId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        sequence: 2,
        width: 380,
        warnings: [],
        image: { mimeType: "image/png" as const, data: "AAAA" },
      }));
      const { set } = boundTools("code", {
        canvas: { create: vi.fn(), revise: vi.fn(), threadReferenceCards: vi.fn(), get },
        preview: { preview },
        imagesInToolResults: vi.fn(() => true),
        markReader: vi.fn(() => ({ status: "refused" as const })),
      });
      for (const operation of ["read", "preview"] as const) {
        const outcome = await set.execute({
          name: CANVAS_TOOL_NAME,
          inputJson: JSON.stringify({
            operation,
            canvasId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          }),
        });

        expect(outcome.isError).toBe(true);
        expect(outcome.images).toBeUndefined();
        expect(JSON.stringify(outcome.result)).not.toContain("Renderer");
        expect(outcome.result).toEqual({
          error:
            "That artifact carries outside content, and this thread could not be marked with it, so it was not read. Try again.",
        });
      }
    });

    it("refuses to read a Canvas the thread's scope does not authorize", async () => {
      const get = vi.fn(() => ({ kind: "unauthorized" as const, canvasId: "x" }));
      const { set } = boundTools("code", {
        canvas: { create: vi.fn(), revise: vi.fn(), threadReferenceCards: vi.fn(), get },
      });
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "read",
          canvasId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        }),
      });

      expect(outcome.isError).toBe(true);
      expect(outcome.result).toEqual({ error: "That artifact is unavailable." });
    });
  });
});

describe("an inline Canvas's result", () => {
  it("tells the agent the Canvas is drawn above its reply, so the reply adds only what it does not show", async () => {
    const { set } = tools({
      canvas: {
        create: vi.fn(() => ({
          kind: "accepted" as const,
          card: { canvasId: "canvas-1", versionId: "version-1", presentation: "inline" },
        })),
        revise: vi.fn(),
        get: vi.fn(() => ({ kind: "unavailable" })),
      },
    });
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "create",
        title: "Where CI time goes",
        presentation: "inline",
        blocks: [diagram],
      }),
    });

    expect(outcome.isError).not.toBe(true);
    const result = outcome.result as { presentation: string; whereShown?: string };
    expect(result.presentation).toBe("inline");
    expect(result.whereShown).toContain("above your reply");
    expect(result.whereShown).toContain("reply with only what it does not already say");
  });
});

describe("an inline Canvas's revision", () => {
  it("says the Canvas is redrawn where it first appeared and asks the reply to say what changed", async () => {
    const { set } = tools({
      canvas: {
        create: vi.fn(),
        revise: vi.fn(() => ({
          kind: "accepted" as const,
          receipt: { canvasId: "canvas-1", versionId: "version-2", sequence: 2 },
        })),
        get: vi.fn(() => ({
          kind: "ready" as const,
          version: {
            sequence: 2,
            definition: { title: "Where CI time goes", presentation: "inline", blocks: [diagram] },
          },
        })),
      },
    });
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: "canvas-1",
        expectedSequence: 1,
        title: "Where CI time goes",
        blocks: [diagram],
      }),
    });

    expect(outcome.isError).not.toBe(true);
    const result = outcome.result as { presentation?: string; whereShown?: string };
    expect(result.presentation).toBe("inline");
    expect(result.whereShown).toContain("redraws this artifact in place");
    expect(result.whereShown).toContain("say in your reply what changed");
    expect(result.whereShown).not.toContain("do not describe it");
  });
});

describe("a Chat thread's Canvas reads", () => {
  const canvasId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const get = () => ({
    kind: "ready" as const,
    version: { sequence: 2, definition: { title: "Hand-off", blocks: [diagram] } },
  });

  it("does not look for a mark when describing", async () => {
    const markReader = vi.fn(() => ({ status: "marked" as const }));
    const { set } = tools({ markReader });

    await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe" }),
    });

    expect(markReader).not.toHaveBeenCalled();
  });

  it("hands on a clean Canvas without marking the thread", async () => {
    const markReader = vi.fn(() => ({ status: "nothing-to-mark" as const }));
    const { set } = tools({
      canvas: { create: vi.fn(), revise: vi.fn(), threadReferenceCards: vi.fn(), get },
      markReader,
    });

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read", canvasId }),
    });

    expect(markReader).toHaveBeenCalledWith({ readerId: threadId, canvasId });
    expect(outcome.result).toMatchObject({ canvasId, blocks: [diagram] });
  });

  it("withholds a marked Canvas when the thread cannot be marked", async () => {
    const { set } = tools({
      canvas: { create: vi.fn(), revise: vi.fn(), threadReferenceCards: vi.fn(), get },
      markReader: vi.fn(() => ({ status: "refused" as const })),
    });

    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read", canvasId }),
    });

    expect(outcome.isError).toBe(true);
  });
});

describe("a managed child's Canvas tool", () => {
  const runId = "12121212-1212-4121-8121-121212121212";
  const parentThreadId = threadId;
  const workspace = {
    kind: "work-root" as const,
    projectId,
    rootId: "77777777-7777-4777-8777-777777777777",
  };

  function childTools(
    resolution: {
      readonly status: "ready" | "refused";
      readonly reason?: "unresolved" | "foreign-project";
      readonly binding?: {
        readonly mode: "work";
        readonly projectId: string;
        readonly workspace: typeof workspace;
        readonly project: {
          readonly id: string;
          readonly type: "work";
          readonly lifecycle: "active";
        };
      };
    } = {
      status: "ready",
      binding: {
        mode: "work",
        projectId,
        workspace,
        project: { id: projectId, type: "work", lifecycle: "active" },
      },
    },
    overrides: Record<string, unknown> = {},
  ) {
    const create = vi.fn((..._args: ReadonlyArray<unknown>) => ({
      kind: "accepted" as const,
      card: { canvasId: "canvas-1", versionId: "version-1" },
    }));
    const revise = vi.fn((..._args: ReadonlyArray<unknown>) => ({
      kind: "accepted" as const,
      receipt: { versionId: "version-2", sequence: 2 },
    }));
    const resolveChildWorkspace = vi.fn(() => resolution);
    const port = {
      activeContext: vi.fn(() => {
        throw new Error("A child artifact must not follow the window.");
      }),
      project: vi.fn(async () => {
        throw new Error("A child artifact must not ask the window for a Project.");
      }),
      canvas: {
        create,
        revise,
        threadReferenceCards: vi.fn(() => []),
        get: vi.fn(() => ({ kind: "unavailable" })),
      },
      markReader: vi.fn(() => ({ status: "nothing-to-mark" })),
      uuid: vi.fn(() => "55555555-5555-4555-8555-555555555555"),
      hostId: "66666666-6666-4666-8666-666666666666",
      resolveChildWorkspace,
      ...overrides,
    } as never;
    return {
      create,
      revise,
      resolveChildWorkspace,
      set: createChildCanvasAgentTools({
        port,
        run: {
          id: runId,
          parentThreadId,
          mode: "work",
          projectId,
          providerInstanceId: "44444444-4444-4444-8444-444444444444" as never,
          modelId: "octant-test-model" as never,
        },
      }),
    };
  }

  it("is not offered to a Chat run or a run with no Project, where every call is refused", async () => {
    const port = { resolveChildWorkspace: vi.fn() } as never;
    const run = {
      id: runId,
      parentThreadId,
      providerInstanceId: "44444444-4444-4444-8444-444444444444" as never,
      modelId: "octant-test-model" as never,
    };
    const sets = [
      createChildCanvasAgentTools({ port, run: { ...run, mode: "chat", projectId } }),
      createChildCanvasAgentTools({ port, run: { ...run, mode: "chat" } }),
      createChildCanvasAgentTools({ port, run: { ...run, mode: "work" } }),
    ];

    for (const set of sets) {
      expect(set.definitions).toEqual([]);
      expect(await set.execute({ name: CANVAS_TOOL_NAME, inputJson: "{}" })).toMatchObject({
        isError: true,
      });
    }
    expect(childTools().set.definitions.map((definition) => definition.name)).toEqual([
      CANVAS_TOOL_NAME,
    ]);
  });

  it("marks the child's own run, not its parent, when the child reads a Canvas", async () => {
    const markReader = vi.fn(() => ({ status: "marked" as const }));
    const canvasId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const { set } = childTools(undefined, {
      canvas: {
        create: vi.fn(),
        revise: vi.fn(),
        threadReferenceCards: vi.fn(() => []),
        get: vi.fn(() => ({
          kind: "ready" as const,
          version: { sequence: 1, definition: { title: "Hand-off", blocks: [diagram] } },
        })),
      },
      markReader,
    });
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read", canvasId }),
    });

    expect(outcome.isError).not.toBe(true);
    expect(markReader).toHaveBeenCalledWith({ readerId: runId, canvasId });
  });

  it("lists the Canvas tool for a child", () => {
    expect(childTools().set.definitions.map((definition) => definition.name)).toEqual([
      CANVAS_TOOL_NAME,
    ]);
  });

  it("creates and revises inside the child's host-resolved workspace and records the child as author", async () => {
    const { create, revise, resolveChildWorkspace, set } = childTools();
    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", title: "Plan", blocks: [diagram] }),
    });
    expect(created.isError).not.toBe(true);
    expect(resolveChildWorkspace).toHaveBeenCalledWith({ runId });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "work",
        workspace,
        originThreadId: parentThreadId,
      }),
      expect.objectContaining({ mode: "work", projectId, workspace }),
      expect.objectContaining({ id: projectId, type: "work" }),
      [expect.objectContaining({ kind: "diagram" })],
      expect.objectContaining({ kind: "agent", actorId: runId }),
    );

    const revised = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: "77777777-7777-4777-8777-777777777777",
        expectedSequence: 1,
        blocks: [diagram],
      }),
    });
    expect(revised.isError).not.toBe(true);
    expect(revise).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace,
        originThreadId: parentThreadId,
        actor: expect.objectContaining({ kind: "agent", actorId: runId }),
      }),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it("refuses a write when the child's checkout cannot be resolved", async () => {
    const { create, set } = childTools({ status: "refused", reason: "unresolved" });
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", blocks: [diagram] }),
    });
    expect(outcome.isError).toBe(true);
    expect(outcome.result).toEqual({
      error: "This run's workspace is unavailable, so no artifact can be bound to it.",
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses a write aimed at another Project", async () => {
    const { create, set } = childTools({ status: "refused", reason: "foreign-project" });
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", blocks: [diagram] }),
    });
    expect(outcome.isError).toBe(true);
    expect(outcome.result).toEqual({ error: "The artifact's Project is unavailable." });
    expect(create).not.toHaveBeenCalled();
  });
});

describe("Canvas preview through the tool", () => {
  const previewCanvasId = "77777777-7777-4777-8777-777777777777";

  function previewPort(
    imagesInToolResults: (input: unknown) => boolean,
    preview: (request: { readonly imagesInToolResults: boolean }) => unknown,
  ) {
    return tools({
      imagesInToolResults: vi.fn(imagesInToolResults),
      preview: { preview: vi.fn(async (request: unknown) => preview(request as never)) },
    }).set;
  }

  it("hands the tool row a reference to the version it drew, never the picture", async () => {
    const set = previewPort(
      () => true,
      () => ({
        kind: "preview",
        canvasId: previewCanvasId,
        versionId: "version-3",
        sequence: 3,
        width: 760,
        height: 420,
        warnings: [],
        image: { mimeType: "image/png" as const, data: "AAAA" },
      }),
    );
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "preview", canvasId: previewCanvasId }),
    });
    expect(outcome.isError).not.toBe(true);
    expect(outcome.canvasPreview).toEqual({ canvasId: previewCanvasId, versionId: "version-3" });
    expect(JSON.stringify(outcome.canvasPreview)).not.toContain("AAAA");
  });

  it("reports the warnings and the reason a model that cannot take images got no picture", async () => {
    const set = previewPort(
      () => false,
      (request) => ({
        kind: "preview",
        canvasId: previewCanvasId,
        sequence: 1,
        width: 380,
        height: 360,
        warnings: [{ kind: "empty-series", blockId: "revenue" }],
        ...(request.imagesInToolResults
          ? {}
          : { imageOmitted: "provider-cannot-take-images" as const }),
      }),
    );
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "preview",
        canvasId: previewCanvasId,
        width: "inline",
      }),
    });
    expect(outcome.isError).not.toBe(true);
    expect(outcome.images).toBeUndefined();
    expect(outcome.result).toMatchObject({
      canvasId: previewCanvasId,
      warnings: [{ kind: "empty-series", blockId: "revenue" }],
      imagesInToolResults: false,
      imageIncluded: false,
      imageOmitted: "provider-cannot-take-images",
    });
  });

  it.each([
    [
      "no-browser",
      "No picture was taken because this host has no browser to draw the artifact, so rely on the listed warnings only.",
    ],
    [
      "no-renderer",
      "No picture was taken because this build carries no artifact preview page, so rely on the listed warnings only.",
    ],
    [
      "render-failed",
      "No picture was taken because the preview page did not settle or the screenshot failed, so rely on the listed warnings only.",
    ],
    [
      "provider-cannot-take-images",
      "No picture was taken because the model driving this turn cannot be shown images in a tool result, so rely on the listed warnings only.",
    ],
  ] as const)(
    "says in one plain sentence that no picture was taken and why when the reason is %s",
    async (imageOmitted, sentence) => {
      const set = previewPort(
        () => imageOmitted !== "provider-cannot-take-images",
        () => ({
          kind: "preview",
          canvasId: previewCanvasId,
          sequence: 1,
          width: 720,
          warnings: [{ kind: "empty-series", blockId: "revenue" }],
          imageOmitted,
        }),
      );
      const outcome = await set.execute({
        name: CANVAS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "preview", canvasId: previewCanvasId }),
      });
      expect(outcome.isError).not.toBe(true);
      expect(outcome.images).toBeUndefined();
      expect(outcome.result).toMatchObject({
        imageIncluded: false,
        imageOmitted,
        imageOmittedNote: sentence,
        warnings: [{ kind: "empty-series", blockId: "revenue" }],
      });
    },
  );

  it("attaches the picture to a model that takes images in a tool result", async () => {
    const set = previewPort(
      () => true,
      () => ({
        kind: "preview",
        canvasId: previewCanvasId,
        sequence: 1,
        width: 720,
        height: 360,
        warnings: [],
        image: { mimeType: "image/png" as const, data: "AAAA" },
      }),
    );
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "preview", canvasId: previewCanvasId }),
    });
    expect(outcome.isError).not.toBe(true);
    expect(outcome.images).toEqual([{ mimeType: "image/png", data: "AAAA" }]);
    expect(outcome.result).toMatchObject({
      imagesInToolResults: true,
      imageIncluded: true,
    });
  });

  it("carries a prototype from describe to create to a preview that returns the error it threw", async () => {
    // What the preview browser read from this prototype, recorded from the
    // real-browser smoke: the bridge's report of the uncaught error.
    const recorded = {
      blockId: "cart-prototype",
      measured: true,
      scriptErrors: ["Uncaught ReferenceError: missingFunction is not defined"],
      overflow: [],
      contrast: [],
    };
    let written: ReadonlyArray<unknown> = [];
    const render = vi.fn(async () => ({
      kind: "rendered" as const,
      png: new Uint8Array([1]),
      height: 400,
      designs: [recorded],
    }));
    const { create, set } = tools({
      imagesInToolResults: vi.fn(() => true),
      preview: createCanvasPreviewService({
        canvas: {
          get: () => ({
            kind: "ready" as const,
            version: {
              canvasId: previewCanvasId,
              versionId: "version-1",
              sequence: 1,
              definition: { blocks: written, provenance: {} },
            },
          }),
          history: () => ({ kind: "ready" as const, history: { entries: [] } }),
        } as never,
        renderer: { available: async () => true, render },
      }),
    });

    const overview = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe" }),
    });
    const { recipes, tierGuide } = overview.result as {
      tierGuide: string;
      recipes: ReadonlyArray<{ id: string; skeleton: ReadonlyArray<{ kind: string }> }>;
    };
    expect(tierGuide).toContain("running design frame");
    const recipe = recipes.find((entry) => entry.id === "clickable-prototype");
    expect(recipe?.skeleton[0]?.kind).toBe("design");

    const described = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "describe", blockKinds: ["design"] }),
    });
    const example = (
      described.result as { examples: ReadonlyArray<Record<string, unknown>> }
    ).examples.find((entry) => entry.runsScript === true);
    if (example === undefined) throw new Error("Describe returned no running prototype.");
    const frames = example.frames as ReadonlyArray<{ html: string }>;
    const prototype = {
      ...example,
      frames: frames.map((frame) => ({
        ...frame,
        html: `${frame.html}<script>missingFunction()</script>`,
      })),
    };

    const created = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "create", title: "Cart", blocks: [prototype] }),
    });
    expect(created.isError).not.toBe(true);
    written = create.mock.calls[0]?.[3] as ReadonlyArray<unknown>;

    const looked = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "preview", canvasId: previewCanvasId }),
    });
    expect(looked.isError).not.toBe(true);
    // The preview ran the page a reader's frame is served, with its bridge.
    expect(render).toHaveBeenCalledWith(
      expect.objectContaining({
        designPages: [
          {
            blockId: "cart-prototype",
            html: expect.stringContaining("<script>missingFunction()</script>"),
          },
        ],
      }),
    );
    expect(looked.result).toMatchObject({
      imageIncluded: true,
      warnings: [
        {
          kind: "design-script-error",
          blockId: "cart-prototype",
          message: "Uncaught ReferenceError: missingFunction is not defined",
        },
      ],
    });
  });

  it("refuses a preview that names no Canvas", async () => {
    const set = previewPort(
      () => true,
      () => ({ kind: "unavailable", message: "unused" }),
    );
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "preview" }),
    });
    expect(outcome.isError).toBe(true);
    expect(outcome.result).toEqual({
      error: "A preview needs the canvasId of the artifact to look at.",
    });
  });

  it("applies incremental designEdits frameEdits layerOps and fonts without clobbering untouched elements", async () => {
    const initialDesign = decodeCanvasBlock({
      blockId: "hero-design",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Release bento",
      size: "desktop",
      frames: [
        {
          frameId: "bento",
          title: "Release bento",
          html: '<section data-octant-id="root"><h1 data-octant-id="heading">Old heading</h1><p data-octant-id="manual">Hand-edited note</p></section>',
        },
      ],
    });
    let currentBlocks: ReadonlyArray<unknown> = [initialDesign];
    const revise = vi.fn((_req, _ctx, _proj, nextBlocks: ReadonlyArray<unknown>) => {
      currentBlocks = nextBlocks;
      return {
        kind: "accepted" as const,
        receipt: {
          canvasId: previewCanvasId,
          versionId: "33333333-3333-4333-8333-333333333333",
          sequence: 2,
        },
      };
    });
    const { set } = tools({
      canvas: {
        get: vi.fn(() => ({
          kind: "ready" as const,
          version: {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            canvasId: previewCanvasId,
            versionId: "22222222-2222-4222-8222-222222222222",
            sequence: 1,
            definition: {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              title: "Release bento",
              provenance: {
                mode: "chat",
                hostId: "local",
                projectId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                threadId: "66666666-6666-4666-8666-666666666666",
                actor: { kind: "local-user", actorId: "88888888-8888-4888-8888-888888888888" },
                providerInstanceId: "77777777-7777-4777-8777-777777777777",
                modelId: "octant-test-model",
                createdAt: "2026-11-29T00:00:00.000Z",
              },
              sourceManifest: [],
              blocks: currentBlocks,
            },
            createdBy: { kind: "local-user", actorId: "88888888-8888-4888-8888-888888888888" },
            createdAt: "2026-11-29T00:00:00.000Z",
          },
        })) as never,
        revise: revise as never,
      },
    });
    const outcome = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: previewCanvasId,
        expectedSequence: 1,
        designEdits: [
          {
            blockId: "hero-design",
            fonts: [{ family: "Fraunces", source: { kind: "google-font", weights: [400, 600] } }],
            frameEdits: [
              {
                frameId: "bento",
                customSize: { width: 1200, height: 900 },
                layerOps: [
                  { op: "set-text", targetId: "heading", text: "Octant Design Studio" },
                  {
                    op: "set-style",
                    targetId: "heading",
                    styles: { "font-family": '"Fraunces", serif' },
                  },
                ],
              },
            ],
          },
        ],
      }),
    });
    expect(outcome.isError).not.toBe(true);
    const updated = currentBlocks[0] as {
      fonts?: ReadonlyArray<{ family: string }>;
      frames: ReadonlyArray<{ html: string; customSize?: { width: number; height: number } }>;
    };
    expect(updated.fonts?.[0]?.family).toBe("Fraunces");
    expect(updated.frames[0]?.customSize).toEqual({ width: 1200, height: 900 });
    expect(updated.frames[0]?.html).toContain("Octant Design Studio");
    expect(updated.frames[0]?.html).toContain("Hand-edited note");
  });

  it("refuses malformed designEdits frameEdits layerOps atomically without invoking revise", async () => {
    const initialDesign = decodeCanvasBlock({
      blockId: "hero-design",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Release bento",
      size: "desktop",
      frames: [
        {
          frameId: "bento",
          title: "Release bento",
          html: '<section data-octant-id="root"><h1 data-octant-id="heading">Old</h1><p data-octant-id="body">Keep</p></section>',
        },
      ],
    });
    const revise = vi.fn();
    const { set } = tools({
      canvas: {
        get: vi.fn(() => ({
          kind: "ready" as const,
          version: {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            canvasId: previewCanvasId,
            versionId: "22222222-2222-4222-8222-222222222222",
            sequence: 1,
            definition: {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              title: "Release bento",
              provenance: {
                mode: "chat",
                hostId: "local",
                projectId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                threadId: "66666666-6666-4666-8666-666666666666",
                actor: { kind: "local-user", actorId: "88888888-8888-4888-8888-888888888888" },
                providerInstanceId: "77777777-7777-4777-8777-777777777777",
                modelId: "octant-test-model",
                createdAt: "2026-11-29T00:00:00.000Z",
              },
              sourceManifest: [],
              blocks: [initialDesign],
            },
            createdBy: { kind: "local-user", actorId: "88888888-8888-4888-8888-888888888888" },
            createdAt: "2026-11-29T00:00:00.000Z",
          },
        })) as never,
        revise: revise as never,
      },
    });

    const misspelledOp = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: previewCanvasId,
        expectedSequence: 1,
        designEdits: [
          {
            blockId: "hero-design",
            frameEdits: [
              {
                frameId: "bento",
                layerOps: [
                  { op: "delete", targetId: "heading" },
                  { op: "set-styles", targetId: "body", styles: { color: "red" } },
                ],
              },
            ],
          },
        ],
      }),
    });
    expect(misspelledOp.isError).toBe(true);
    expect(misspelledOp.result).toEqual({
      error: expect.stringContaining('Unknown layer op "set-styles"'),
    });
    expect(revise).not.toHaveBeenCalled();

    const missingStyles = await set.execute({
      name: CANVAS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "revise",
        canvasId: previewCanvasId,
        expectedSequence: 1,
        designEdits: [
          {
            blockId: "hero-design",
            frameEdits: [
              {
                frameId: "bento",
                layerOps: [{ op: "set-style", targetId: "body" }],
              },
            ],
          },
        ],
      }),
    });
    expect(missingStyles.isError).toBe(true);
    expect(missingStyles.result).toEqual({
      error: expect.stringContaining("set-style requires styles"),
    });
    expect(revise).not.toHaveBeenCalled();
  });
});
