import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasDefinition,
} from "@octant/contracts/canvas";
import {
  CANVAS_TEMPLATE_PICTURE_PLACEHOLDER,
  canvasBrandWithoutFaces,
  canvasContributedLook,
  canvasContributedLookOf,
  canvasContributedLookSource,
  canvasContributedTemplate,
  canvasLibraryLookFindings,
  canvasLibraryLookRefusal,
  canvasLookFileName,
  canvasLookFileText,
  canvasLookWithoutProjectFaces,
  canvasSavedLookOf,
  canvasSavedLookSource,
  canvasTemplateContents,
  readCanvasLookFile,
} from "./canvasLibraryPolicy";
import { CANVAS_LOOKS, canvasLookDesignSystem } from "./canvasLooks";
import { validateCanvasDefinition } from "./canvasPolicy";

const ids = {
  project: "44444444-4444-4444-8444-444444444444",
  thread: "55555555-5555-4555-8555-555555555555",
  provider: "66666666-6666-4666-8666-666666666666",
  actor: "77777777-7777-4777-8777-777777777777",
  source: "88888888-8888-4888-8888-888888888888",
} as const;

function definition(blocks: ReadonlyArray<unknown>, extras: Record<string, unknown> = {}) {
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Launch review",
    provenance: {
      mode: "work",
      hostId: "local",
      projectId: ids.project,
      threadId: ids.thread,
      actor: { kind: "local-user", actorId: ids.actor },
      providerInstanceId: ids.provider,
      modelId: "octant-test-model",
      createdAt: "2026-12-19T12:00:00.000Z",
    },
    sourceManifest: [
      {
        sourceId: ids.source,
        kind: "artifact",
        hostId: "local",
        projectId: ids.project,
        opaqueRef: "notes.md",
        displayName: "Notes",
      },
    ],
    blocks,
    ...extras,
  });
}

const design = {
  blockId: "cover",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "design",
  title: "Cover",
  size: "slide",
  assets: [
    {
      assetId: "hero",
      source: { kind: "project-file", path: "brand/hero.png" },
      description: "The launch photo",
    },
    { assetId: "hero2", source: { kind: "project-file", path: "brand/hero2.png" } },
  ],
  fonts: [
    { family: "Inter", source: { kind: "google-font" } },
    { family: "House Serif", source: { kind: "project-file", path: "fonts/house.woff2" } },
  ],
  styles: ".hero { background: url(octant-asset:hero2) center / cover; }",
  frames: [
    {
      frameId: "one",
      title: "One",
      html: '<img src="octant-asset:hero" alt="Launch"><div class="hero"></div>',
    },
  ],
};

describe("what a template keeps", () => {
  it("keeps typed blocks, the deck that places them, and the look", () => {
    const look = canvasLookDesignSystem("editorial", "dark");
    const source = definition(
      [
        { blockId: "title", schemaVersion: 1, kind: "heading", level: 1, text: "Launch" },
        { blockId: "note", schemaVersion: 1, kind: "rich-text", text: "Plan" },
      ],
      { designSystem: look, presentation: "sidebar" },
    );
    const kept = canvasTemplateContents(source);
    expect(kept.blocks).toEqual(source.blocks);
    expect(kept.designSystem).toEqual(look);
    expect(kept.presentation).toBe("sidebar");
    expect(kept.omitted).toEqual([]);
  });

  it("leaves out every picture and source that resolves only in its own Project, and names each", () => {
    const source = definition([
      {
        blockId: "photo",
        schemaVersion: 1,
        kind: "image",
        sourceId: ids.source,
        alt: "The team at the launch",
        title: "Team",
      },
      {
        blockId: "quote",
        schemaVersion: 1,
        kind: "citation",
        sourceId: ids.source,
        label: "Customer note",
        quote: "It just works.",
      },
      design,
    ]);
    const kept = canvasTemplateContents(source);
    expect(kept.omitted.map((omission) => [omission.what, omission.label])).toEqual([
      ["project-file", "Team"],
      ["project-source", "Customer note"],
      ["project-file", "The launch photo"],
      ["project-file", "A picture in Cover"],
      ["project-face", "House Serif"],
    ]);
    const [photo, quote, cover] = kept.blocks;
    // A picture becomes a note saying what went there, under its own id, so
    // anything that placed it still does.
    expect(photo).toMatchObject({ blockId: "photo", kind: "callout", title: "Team" });
    expect(quote).toEqual({
      blockId: "quote",
      schemaVersion: 1,
      kind: "callout",
      tone: "info",
      title: "Customer note",
      text: "It just works.",
    });
    if (cover?.kind !== "design") throw new Error("expected the design");
    expect(cover.assets).toBeUndefined();
    expect(cover.fonts).toEqual([{ family: "Inter", source: { kind: "google-font" } }]);
    // Each image reference becomes the placeholder; a longer id is not taken
    // for a shorter one.
    expect(cover.frames[0]?.html).toBe(
      `<img src="${CANVAS_TEMPLATE_PICTURE_PLACEHOLDER}" alt="Launch"><div class="hero"></div>`,
    );
    expect(cover.styles).toContain(`url(${CANVAS_TEMPLATE_PICTURE_PLACEHOLDER})`);
    // What is kept is still a Canvas the host admits, with no sources left.
    const { sourceManifest: _manifest, ...rest } = source;
    expect(() =>
      validateCanvasDefinition({ ...rest, sourceManifest: [], blocks: kept.blocks }),
    ).not.toThrow();
  });

  it("takes a slide whose picture stays behind out of the deck, names it, and still validates", () => {
    const metric = (blockId: string, label: string) => ({
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label,
      value: 12,
    });
    const photo = {
      blockId: "photo",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "image",
      generatedImageId: "99999999-9999-4999-8999-999999999999",
      alt: "The team at the launch",
    };
    const deck = (slides: ReadonlyArray<string>) => ({
      blockId: "talk",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "deck",
      title: "Launch talk",
      slides: slides.map((blockId) =>
        blockId === "photo"
          ? { slideId: blockId, blockId, title: "The team" }
          : { slideId: blockId, blockId },
      ),
    });
    const saved = (blocks: ReadonlyArray<unknown>) => {
      const { sourceManifest: _manifest, ...rest } = definition(blocks);
      const kept = canvasTemplateContents(definition(blocks));
      // What is kept is still a Canvas the host admits.
      expect(() =>
        validateCanvasDefinition({ ...rest, sourceManifest: [], blocks: kept.blocks }),
      ).not.toThrow();
      return kept;
    };

    const kept = saved([
      metric("signups", "Signups"),
      photo,
      metric("churn", "Churn"),
      deck(["signups", "photo", "churn"]),
    ]);
    expect(kept.blocks.find((block) => block.kind === "deck")).toMatchObject({
      blockId: "talk",
      slides: [{ blockId: "signups" }, { blockId: "churn" }],
    });
    expect(
      kept.omitted.map((omission) => [omission.blockId, omission.what, omission.label]),
    ).toEqual([
      ["photo", "generated-image", "The team at the launch"],
      ["talk", "generated-image", "Slide 2 of Launch talk: The team"],
    ]);

    // With fewer than two slides left it is no deck, so it becomes a note that keeps its id.
    const lone = saved([metric("signups", "Signups"), photo, deck(["signups", "photo"])]);
    expect(lone.blocks.find((block) => String(block.blockId) === "talk")).toMatchObject({
      kind: "callout",
      title: "Launch talk",
    });
    expect(lone.omitted.map((omission) => String(omission.blockId))).toEqual(["photo", "talk"]);
  });

  it("takes a design's Project face out of its brand too, so the template still validates", () => {
    const source = definition([
      {
        blockId: "cover",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "design",
        title: "Cover",
        size: "slide",
        theme: "brand",
        brand: { "color-scheme": "light", "font-heading": "'House Serif', Georgia, serif" },
        fonts: [
          { family: "House Serif", source: { kind: "project-file", path: "fonts/house.woff2" } },
        ],
        frames: [{ frameId: "one", title: "One", html: "<h1>Launch</h1>" }],
      },
    ]);
    const kept = canvasTemplateContents(source);
    const [cover] = kept.blocks;
    expect(cover?.kind === "design" ? cover.brand?.["font-heading"] : undefined).toBe(
      "Georgia, serif",
    );
    expect(cover?.kind === "design" ? cover.fonts : undefined).toBeUndefined();
    expect(kept.omitted).toEqual([
      { blockId: "cover", what: "project-face", label: "House Serif" },
    ]);
    expect(() =>
      validateCanvasDefinition({ ...source, blocks: kept.blocks, sourceManifest: [] }),
    ).not.toThrow();
  });

  it("turns an action that reaches outside the Canvas into a note, and keeps the rest", () => {
    const action = (blockId: string, command: unknown) => ({
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "action",
      label: `Action ${blockId}`,
      command,
    });
    const source = definition([
      { blockId: "chart", schemaVersion: 1, kind: "rich-text", text: "Chart" },
      action("source", { command: "canvas.open-source", sourceId: ids.source }),
      action("thread", { command: "canvas.open-thread", threadRef: "opaque:thread-abc" }),
      action("pr", { command: "canvas.open-pull-request", pullRequestRef: "ref:pr-42" }),
      action("attach", {
        command: "canvas.attach-selection",
        selection: [
          { kind: "block", blockId: "chart" },
          { kind: "source", sourceId: ids.source },
        ],
      }),
      action("refresh", { command: "canvas.request-refresh" }),
    ]);
    const kept = canvasTemplateContents(source);
    expect(kept.blocks.map((block) => block.kind)).toEqual([
      "rich-text",
      "callout",
      "callout",
      "callout",
      "action",
      "action",
    ]);
    const attach = kept.blocks[4];
    expect(attach?.kind === "action" ? attach.command : undefined).toEqual({
      command: "canvas.attach-selection",
      selection: [{ kind: "block", blockId: "chart" }],
    });
    expect(kept.omitted.map((entry) => [entry.blockId, entry.what])).toEqual([
      ["source", "project-source"],
      ["thread", "thread-link"],
      ["pr", "thread-link"],
      ["attach", "project-source"],
    ]);
    expect(() =>
      validateCanvasDefinition({ ...source, blocks: kept.blocks, sourceManifest: [] }),
    ).not.toThrow();
  });

  it("takes a Project face out of the look and out of the stacks that name it", () => {
    const look = {
      ...canvasLookDesignSystem("quiet", "light")!,
      fonts: [
        { family: "House Serif", source: { kind: "project-file", path: "fonts/house.woff2" } },
      ],
    };
    const kept = canvasTemplateContents({
      blocks: [],
      designSystem: {
        ...look,
        brand: { ...look.brand, "font-heading": "House Serif, Georgia, serif" },
      },
    } as unknown as CanvasDefinition);
    expect(kept.designSystem?.fonts).toBeUndefined();
    expect(kept.designSystem?.brand["font-heading"]).toBe("Georgia, serif");
    expect(kept.omitted).toEqual([{ what: "project-face", label: "House Serif" }]);
  });
});

describe("what a choice that offers looks keeps", () => {
  it("keeps the questions and leaves the Canvases its options name", () => {
    const source = definition([
      {
        blockId: "pick",
        schemaVersion: 1,
        kind: "choice",
        prompt: "Which look should we keep?",
        questions: [
          {
            id: "look",
            prompt: "Pick one",
            selection: "single",
            options: [
              { id: "harbour", label: "Harbour" },
              { id: "dune", label: "Dune" },
            ],
          },
        ],
        candidates: [
          { questionId: "look", optionId: "harbour", canvasId: ids.source, keep: "look" },
        ],
      },
    ]);
    const kept = canvasTemplateContents(source);
    const { candidates: _candidates, ...questions } = source.blocks[0] as Record<string, unknown>;
    expect(kept.blocks[0]).toEqual(questions);
    expect(kept.omitted).toEqual([
      { blockId: "pick", what: "thread-link", label: "Which look should we keep?" },
    ]);
  });
});

describe("looks and templates a skill offers", () => {
  const studio = canvasLookDesignSystem("studio", "dark")!.brand;
  const harbour = {
    name: "Harbour",
    brand: { ...studio, "color-primary": "#7dd3fc" } as typeof studio,
  };

  it("admits a look that passes a kept look's checks, and names it by its own source", () => {
    expect(canvasContributedLook(harbour)).toEqual({ kind: "look", designSystem: harbour });
    const source = canvasContributedLookSource("11111111-1111-4111-8111-111111111111");
    expect(canvasContributedLookOf({ source })).toBe("11111111-1111-4111-8111-111111111111");
    expect(canvasContributedLookOf({ source: canvasSavedLookSource("x") })).toBeUndefined();
    expect(canvasSavedLookOf({ source })).toBeUndefined();
  });

  it("refuses a weak look, one with no scheme, and one that takes a preset's name", () => {
    expect(
      canvasContributedLook({ ...harbour, brand: { ...harbour.brand, "color-text": "#2a2a2a" } }),
    ).toMatchObject({ kind: "refused", message: expect.stringMatching(/color-text/) });
    const { ["color-scheme"]: _scheme, ...schemeless } = harbour.brand;
    expect(canvasContributedLook({ ...harbour, brand: schemeless })).toMatchObject({
      kind: "refused",
      message: expect.stringMatching(/names no color-scheme/),
    });
    for (const look of CANVAS_LOOKS) {
      expect(
        canvasContributedLook({ ...harbour, name: ` ${look.name.toUpperCase()} ` }),
      ).toMatchObject({ kind: "refused", message: expect.stringMatching(/cannot replace/) });
    }
  });

  it("takes a Project face out of a skill's look, which resolves under no Project", () => {
    const look = {
      name: "House",
      brand: { ...harbour.brand, "font-heading": "'House Serif', Georgia, serif" },
      fonts: [
        { family: "House Serif", source: { kind: "project-file", path: "fonts/house.woff2" } },
      ],
    } as const;
    const reading = canvasContributedLook(look);
    expect(reading.kind).toBe("look");
    if (reading.kind !== "look") return;
    expect(reading.designSystem.fonts).toBeUndefined();
    expect(reading.designSystem.brand["font-heading"]).toBe("Georgia, serif");
  });

  it("keeps a template as a saved one is kept, and refuses one whose look falls short", () => {
    const reading = canvasContributedTemplate({
      blocks: [
        { blockId: "title", schemaVersion: 1, kind: "heading", level: 1, text: "Launch" },
        {
          blockId: "photo",
          schemaVersion: 1,
          kind: "image",
          browserCaptureId: "99999999-9999-4999-8999-999999999999",
          alt: "The checkout page",
        },
      ] as never,
      presentation: "sidebar",
      look: harbour,
    });
    expect(reading.kind).toBe("template");
    if (reading.kind !== "template") return;
    expect(reading.contents.designSystem).toEqual(harbour);
    expect(reading.contents.presentation).toBe("sidebar");
    expect(reading.contents.omitted.map((omission) => omission.what)).toEqual(["browser-capture"]);
    expect(
      canvasContributedTemplate({
        blocks: [],
        look: { ...harbour, brand: { ...harbour.brand, "color-text": "#2a2a2a" } },
      }).kind,
    ).toBe("refused");
  });
});

describe("the person's looks", () => {
  it("names a saved look in its design system's source", () => {
    const source = canvasSavedLookSource("11111111-1111-4111-8111-111111111111");
    expect(canvasSavedLookOf({ source })).toBe("11111111-1111-4111-8111-111111111111");
    expect(canvasSavedLookOf({ source: "octant-look:quiet" })).toBeUndefined();
    expect(canvasSavedLookOf(undefined)).toBeUndefined();
  });

  it("admits every preset and names what a weak look falls short on", () => {
    for (const look of CANVAS_LOOKS) {
      for (const scheme of ["light", "dark"] as const) {
        expect(canvasLibraryLookFindings(canvasLookDesignSystem(look.id, scheme)!)).toEqual([]);
      }
    }
    const studio = canvasLookDesignSystem("studio", "light")!.brand;
    const faint = { brand: { ...studio, "color-text": "#dddddd" } };
    expect(canvasLibraryLookRefusal(canvasLibraryLookFindings(faint))).toMatch(
      /^This look does not pass Octant's checks: color-text on color-background/,
    );
    const partial = {
      brand: { "color-scheme": "light", "color-background": "#ffffff", "color-text": "#111111" },
    };
    expect(canvasLibraryLookRefusal(canvasLibraryLookFindings(partial))).toMatch(
      /names no color-surface, color-muted,/,
    );
    expect(canvasLibraryLookRefusal([])).toBeUndefined();
  });

  it("refuses a colour the checks cannot measure", () => {
    const studio = canvasLookDesignSystem("studio", "dark")!.brand;
    const findings = canvasLibraryLookFindings({
      brand: { ...studio, "color-text": "rgb(250 250 250)" },
    });
    expect(findings).toEqual([
      { check: "token", message: "color-text is not a hex colour the checks can measure" },
    ]);
  });

  it("measures a look that names the faces it declares, and keeps only cached ones", () => {
    const quiet = canvasLookDesignSystem("quiet", "light")!;
    const look = {
      ...quiet,
      brand: { ...quiet.brand, "font-heading": "'Source Serif 4', 'House Serif', Georgia, serif" },
      fonts: [
        { family: "Source Serif 4", source: { kind: "google-font" as const } },
        {
          family: "House Serif",
          source: { kind: "project-file" as const, path: "fonts/house.woff2" },
        },
      ],
    };
    expect(canvasLibraryLookFindings(look)).toEqual([]);
    // Undeclared, the same stack is a finding.
    expect(canvasLibraryLookRefusal(canvasLibraryLookFindings({ brand: look.brand }))).toMatch(
      /font-heading names a font outside the safe list/,
    );
    const kept = canvasLookWithoutProjectFaces(look);
    expect(kept.designSystem.fonts?.map((font) => font.family)).toEqual(["Source Serif 4"]);
    expect(kept.designSystem.brand["font-heading"]).toBe("'Source Serif 4', Georgia, serif");
    expect(kept.omitted).toEqual([{ what: "project-face", label: "House Serif" }]);
    expect(canvasLookWithoutProjectFaces(quiet)).toEqual({ designSystem: quiet, omitted: [] });
  });

  it("drops a family from a font stack, and a stack it empties", () => {
    expect(
      canvasBrandWithoutFaces(
        { "font-body": "'House Sans', system-ui", "font-mono": "House Sans", "color-text": "#111" },
        ["house sans"],
      ),
    ).toEqual({ "font-body": "system-ui", "color-text": "#111" });
  });
});

describe("look files", () => {
  it("round-trips a look through its file", () => {
    const look = canvasLookDesignSystem("stage", "dark")!;
    const text = canvasLookFileText(look);
    expect(JSON.parse(text)).toMatchObject({ kind: "octant-look", version: 1, name: "Stage" });
    const read = readCanvasLookFile(text);
    expect(read).toEqual({ kind: "look", designSystem: { name: "Stage", brand: look.brand } });
    expect(canvasLookFileName("Fintech launch, dark")).toBe("fintech-launch-dark.octant-look.json");
    expect(canvasLookFileName("!!!")).toBe("look.octant-look.json");
    // A long run of punctuation reads in one pass, and a cut name never ends in a dash.
    expect(canvasLookFileName(`${"-!".repeat(50_000)}x`)).toBe("x.octant-look.json");
    expect(canvasLookFileName(`${"a".repeat(63)} b`)).toBe(`${"a".repeat(63)}.octant-look.json`);
  });

  it("refuses a file that is not JSON, not a look file, or names no scheme", () => {
    expect(readCanvasLookFile("not json")).toMatchObject({ kind: "refused" });
    expect(readCanvasLookFile('{"kind":"theme"}')).toMatchObject({
      kind: "refused",
      message: expect.stringContaining('"kind": "octant-look"'),
    });
    expect(
      readCanvasLookFile(
        JSON.stringify({
          kind: "octant-look",
          version: 1,
          name: "Flat",
          brand: { "color-text": "#111" },
        }),
      ),
    ).toMatchObject({ kind: "refused", message: expect.stringContaining("color-scheme") });
  });
});
