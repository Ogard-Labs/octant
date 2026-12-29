import { describe, expect, it, vi } from "vitest";
import type { CanvasBlock } from "@octant/contracts/canvas";
import { decodeCanvasBlock, decodeCanvasId } from "@octant/contracts";
import { createCanvasPreviewService } from "./canvasPreviewService";
import type { CanvasPreviewRenderer } from "./canvasPreviewRenderer";

const canvasId = decodeCanvasId("77777777-7777-4777-8777-777777777777");

function definitionBlock(): CanvasBlock {
  return decodeCanvasBlock({
    blockId: "revenue",
    schemaVersion: 1,
    kind: "chart",
    chartType: "grouped-bar",
    // A chart with its finding as its title, so the chart checks have
    // nothing to say and these tests see only what they are about.
    title: "Last year sold more in the first quarter",
    series: [
      { seriesId: "this", label: "This year", points: [{ x: "Q1", y: 1 }] },
      { seriesId: "last", label: "Last year", points: [{ x: "Q1", y: 2 }] },
    ],
  });
}

const definition = {
  title: "Revenue",
  presentation: "sidebar" as const,
  blocks: [definitionBlock()],
};

function canvasStub() {
  return {
    get: () => ({
      kind: "ready" as const,
      version: {
        canvasId,
        versionId: "version-1",
        sequence: 1,
        definition,
      },
    }),
    history: () => ({
      kind: "ready" as const,
      history: { canvasId, currentVersionId: "version-1", entries: [] },
    }),
  } as never;
}

function rendererStub(outcome: Awaited<ReturnType<CanvasPreviewRenderer["render"]>>) {
  return {
    available: vi.fn(async () => outcome.kind === "rendered"),
    render: vi.fn(async () => outcome),
  } satisfies CanvasPreviewRenderer;
}

const context = { mode: "chat" as const, projectId: "22222222-2222-4222-8222-222222222222" };
const project = { id: context.projectId, type: "chat" as const, lifecycle: "active" as const };

function request(overrides: Record<string, unknown> = {}) {
  return {
    canvasId,
    threadKey: "thread-a",
    width: "sidebar" as const,
    theme: "light" as const,
    imagesInToolResults: true,
    ...overrides,
  };
}

describe("createCanvasPreviewService", () => {
  it("resolves a design's images before drawing it and warns about each it could not draw", async () => {
    const design = decodeCanvasBlock({
      blockId: "phone",
      schemaVersion: 17,
      kind: "design",
      title: "Onboarding",
      size: "phone",
      assets: [
        { assetId: "shot", source: { kind: "project-file", path: "screens/home.png" } },
        { assetId: "other", source: { kind: "project-file", path: "../other.png" } },
      ],
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<img src="octant-asset:shot" alt=""><img src="octant-asset:other" alt="">',
        },
      ],
    });
    const provenance = { mode: "work", projectId: context.projectId, threadId: "thread-a" };
    const canvas = {
      get: () => ({
        kind: "ready" as const,
        version: {
          canvasId,
          versionId: "version-1",
          sequence: 1,
          definition: { ...definition, provenance, blocks: [design] },
        },
      }),
      history: () => ({ kind: "ready" as const, history: { entries: [] } }),
    } as never;
    const resolved = [
      { assetId: "shot", status: "resolved", mediaType: "image/png", data: "iVBORw0KGgo=" },
      { assetId: "other", status: "unavailable", reason: "refused" },
    ] as never;
    const resolveDesignAssets = vi.fn(async () => resolved);
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1]),
      height: 10,
      designs: [],
    });
    const service = createCanvasPreviewService({ canvas, renderer, resolveDesignAssets });

    const outcome = await service.preview(request(), context, project);

    expect(resolveDesignAssets).toHaveBeenCalledWith(design, provenance, {
      canvasId,
      versionId: "version-1",
      marks: "labelled",
    });
    expect(outcome).toMatchObject({
      kind: "preview",
      warnings: [
        {
          kind: "design-asset-unavailable",
          blockId: "phone",
          assetId: "other",
          reason: "refused",
          frameIds: ["home"],
        },
      ],
    });
    expect(renderer.render).toHaveBeenCalledWith(
      expect.objectContaining({ designAssets: [{ blockId: "phone", assets: resolved }] }),
    );
  });

  it("runs a prototype in the preview and returns the script error it threw, its overflow, and its faint text", async () => {
    const prototype = decodeCanvasBlock({
      blockId: "cart",
      schemaVersion: 18,
      kind: "design",
      title: "Cart",
      size: "phone",
      runsScript: true,
      frames: [{ frameId: "cart", title: "Cart", html: "<script>missing()</script>" }],
    });
    const canvas = {
      get: () => ({
        kind: "ready" as const,
        version: {
          canvasId,
          versionId: "version-1",
          sequence: 1,
          definition: { ...definition, blocks: [prototype] },
        },
      }),
      history: () => ({ kind: "ready" as const, history: { entries: [] } }),
    } as never;
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1]),
      height: 10,
      designs: [
        {
          blockId: "cart",
          measured: true,
          scriptErrors: ["Uncaught ReferenceError: missing is not defined"],
          overflow: [{ frameId: "cart", overflowPx: 120 }],
          contrast: [
            {
              frameId: "cart",
              text: "Total",
              foreground: "#bbbbbb",
              background: "#ffffff",
              ratio: 1.92,
              target: 4.5,
            },
          ],
        },
      ],
    });
    const service = createCanvasPreviewService({ canvas, renderer });

    // A model that is shown no picture still gets what the drawn frames read as.
    const outcome = await service.preview(
      request({ imagesInToolResults: false }),
      context,
      project,
    );

    // The page the preview runs is the page a reader's frame is served.
    expect(renderer.render).toHaveBeenCalledWith(
      expect.objectContaining({
        designPages: [
          {
            blockId: "cart",
            html: expect.stringMatching(
              /octant-design-frame@1[\s\S]*<script>missing\(\)<\/script>/,
            ),
          },
        ],
      }),
    );
    expect(outcome).toMatchObject({
      kind: "preview",
      imageOmitted: "provider-cannot-take-images",
      warnings: [
        {
          kind: "design-script-error",
          blockId: "cart",
          message: "Uncaught ReferenceError: missing is not defined",
        },
        { kind: "design-frame-overflow", blockId: "cart", frameId: "cart", overflowPx: 120 },
        {
          kind: "design-contrast-below-target",
          blockId: "cart",
          frameId: "cart",
          text: "Total",
          ratio: 1.92,
          target: 4.5,
        },
      ],
    });
    expect(outcome).not.toHaveProperty("image");
  });

  it("attaches a PNG and the warnings when a browser exists and the model takes images", async () => {
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1, 2, 3, 4]),
      height: 480,
      designs: [],
    });
    const service = createCanvasPreviewService({ canvas: canvasStub(), renderer });
    const outcome = await service.preview(request(), context, project);
    expect(outcome.kind).toBe("preview");
    if (outcome.kind !== "preview") return;
    expect(outcome.image?.mimeType).toBe("image/png");
    expect(outcome.image?.data).toBe(Buffer.from([1, 2, 3, 4]).toString("base64"));
    expect(outcome.imageOmitted).toBeUndefined();
    expect(outcome.sequence).toBe(1);
    // The height reported is the picture's own, not an estimate from the blocks.
    expect(outcome.height).toBe(480);
  });

  it("draws an inline preview the way the thread places it, in the chosen theme", async () => {
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1]),
      height: 200,
      designs: [],
    });
    const service = createCanvasPreviewService({ canvas: canvasStub(), renderer });
    await service.preview(request({ width: "inline", theme: "dark" }), context, project);
    expect(renderer.render).toHaveBeenCalledWith(
      expect.objectContaining({ placement: "thread", theme: "dark", definition }),
    );
  });

  it("draws an inline preview at the thread's default column width", async () => {
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1]),
      height: 200,
      designs: [],
    });
    const service = createCanvasPreviewService({ canvas: canvasStub(), renderer });
    const outcome = await service.preview(request({ width: "inline" }), context, project);
    expect(renderer.render).toHaveBeenCalledWith(expect.objectContaining({ width: 760 }));
    expect(outcome).toMatchObject({ kind: "preview", width: 760 });
  });

  it("warns when an inline Canvas is taller than the thread shows whole, and not when it fits", async () => {
    const preview = async (height: number) =>
      createCanvasPreviewService({
        canvas: canvasStub(),
        renderer: rendererStub({ kind: "rendered", png: new Uint8Array([1]), height, designs: [] }),
      }).preview(request({ width: "inline" }), context, project);

    const tall = await preview(2_100);
    expect(tall.kind === "preview" ? tall.warnings : []).toContainEqual({
      kind: "inline-past-cap",
      height: 2_100,
      cap: 2_000,
    });
    // A benchmark summary with a review's screenshots is about 1,480px at the thread's width.
    const fits = await preview(2_000);
    expect(fits.kind === "preview" ? fits.warnings : []).toEqual([]);
  });

  it("does not warn about height for a sidebar Canvas, which the thread does not draw whole", async () => {
    const outcome = await createCanvasPreviewService({
      canvas: canvasStub(),
      renderer: rendererStub({
        kind: "rendered",
        png: new Uint8Array([1]),
        height: 3_000,
        designs: [],
      }),
    }).preview(request({ width: "sidebar" }), context, project);
    expect(outcome.kind === "preview" ? outcome.warnings : []).toEqual([]);
  });

  it("names a build without the preview page and a failed look apart from a missing browser", async () => {
    for (const [reason, omitted] of [
      ["no-renderer", "no-renderer"],
      ["failed", "render-failed"],
    ] as const) {
      const renderer: CanvasPreviewRenderer = {
        available: async () => true,
        render: async () => ({ kind: "unavailable", reason }),
      };
      const service = createCanvasPreviewService({ canvas: canvasStub(), renderer });
      const outcome = await service.preview(request({ threadKey: reason }), context, project);
      expect(outcome.kind).toBe("preview");
      if (outcome.kind !== "preview") return;
      expect(outcome.imageOmitted).toBe(omitted);
      expect(outcome.height).toBeUndefined();
    }
  });

  it("returns the warnings and says why when the model cannot take images", async () => {
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1]),
      height: 480,
      designs: [],
    });
    const service = createCanvasPreviewService({ canvas: canvasStub(), renderer });
    const outcome = await service.preview(
      request({ imagesInToolResults: false }),
      context,
      project,
    );
    expect(outcome.kind).toBe("preview");
    if (outcome.kind !== "preview") return;
    expect(outcome.image).toBeUndefined();
    expect(outcome.imageOmitted).toBe("provider-cannot-take-images");
    expect(outcome.warnings).toEqual([]);
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it("returns the warnings and says why when the host has no browser", async () => {
    const renderer = rendererStub({ kind: "unavailable", reason: "no-browser" });
    const service = createCanvasPreviewService({ canvas: canvasStub(), renderer });
    const outcome = await service.preview(request(), context, project);
    expect(outcome.kind).toBe("preview");
    if (outcome.kind !== "preview") return;
    expect(outcome.image).toBeUndefined();
    expect(outcome.imageOmitted).toBe("no-browser");
  });

  it("holds one preview in flight per thread", async () => {
    let release: (() => void) | undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const renderer: CanvasPreviewRenderer = {
      available: async () => true,
      render: async () => {
        await blocked;
        return { kind: "rendered", png: new Uint8Array([1]), height: 480, designs: [] };
      },
    };
    const service = createCanvasPreviewService({ canvas: canvasStub(), renderer });
    const first = service.preview(request(), context, project);
    const second = await service.preview(request(), context, project);
    expect(second.kind).toBe("busy");
    release?.();
    expect((await first).kind).toBe("preview");
  });

  it("rate limits repeated previews of the same thread", async () => {
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1]),
      height: 480,
      designs: [],
    });
    const service = createCanvasPreviewService({
      canvas: canvasStub(),
      renderer,
      previewsPerWindow: 2,
      windowMs: 60_000,
    });
    expect((await service.preview(request(), context, project)).kind).toBe("preview");
    expect((await service.preview(request(), context, project)).kind).toBe("preview");
    expect((await service.preview(request(), context, project)).kind).toBe("rate-limited");
  });

  it("refuses a version the Canvas does not have", async () => {
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1]),
      height: 480,
      designs: [],
    });
    const service = createCanvasPreviewService({ canvas: canvasStub(), renderer });
    const outcome = await service.preview(request({ version: 9 }), context, project);
    expect(outcome.kind).toBe("unavailable");
  });

  it("resolves the faces a look declares for the typed blocks drawn in it", async () => {
    const fonts = [{ family: "Source Serif 4", source: { kind: "google-font" as const } }];
    const canvas = {
      get: () => ({
        kind: "ready" as const,
        version: {
          canvasId,
          versionId: "version-1",
          sequence: 1,
          definition: {
            title: "Serif house",
            presentation: "sidebar" as const,
            provenance: { mode: "chat", projectId: context.projectId, threadId: "thread-a" },
            designSystem: {
              name: "Serif house",
              brand: { "color-scheme": "light", "font-heading": "'Source Serif 4', serif" },
              fonts,
            },
            blocks: [{ blockId: "a", schemaVersion: 1, kind: "rich-text", text: "A" }],
          },
        },
      }),
      history: () => ({
        kind: "ready" as const,
        history: { canvasId, currentVersionId: "version-1", entries: [] },
      }),
    } as never;
    const face = {
      family: "Source Serif 4",
      weight: "400",
      style: "normal" as const,
      status: "resolved" as const,
      mediaType: "font/woff2" as const,
      data: "d09GMgABAAAAAA==",
    };
    const resolveDesignFonts = vi.fn(async () => [face]);
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1]),
      height: 480,
      designs: [],
    });
    const service = createCanvasPreviewService({ canvas, renderer, resolveDesignFonts });
    const outcome = await service.preview(request(), context, project);
    expect(outcome.kind).toBe("preview");
    expect(resolveDesignFonts).toHaveBeenCalledWith(
      { fonts },
      expect.objectContaining({ projectId: context.projectId }),
      { canvasId, versionId: "version-1" },
    );
    expect(renderer.render).toHaveBeenCalledWith(expect.objectContaining({ lookFonts: [face] }));
  });

  it("resolves declared design fonts and forwards them to static preview assets and running pages", async () => {
    const staticDesign = decodeCanvasBlock({
      blockId: "hero-static",
      schemaVersion: 32,
      kind: "design",
      title: "Hero",
      size: "desktop",
      fonts: [{ family: "Playfair Display", source: { kind: "google-font", weights: [700] } }],
      frames: [{ frameId: "home", title: "Home", html: "<h1>Hero</h1>" }],
    });
    const runningDesign = decodeCanvasBlock({
      blockId: "hero-run",
      schemaVersion: 32,
      kind: "design",
      title: "Proto",
      size: "desktop",
      runsScript: true,
      fonts: [{ family: "Playfair Display", source: { kind: "google-font", weights: [700] } }],
      frames: [{ frameId: "home", title: "Home", html: "<h1>Proto</h1>" }],
    });
    const canvas = {
      get: () => ({
        kind: "ready" as const,
        version: {
          canvasId,
          versionId: "version-1",
          sequence: 1,
          definition: {
            title: "Branded",
            presentation: "sidebar" as const,
            provenance: { mode: "chat", projectId: context.projectId, threadId: "thread-a" },
            blocks: [staticDesign, runningDesign],
          },
        },
      }),
      history: () => ({
        kind: "ready" as const,
        history: { canvasId, currentVersionId: "version-1", entries: [] },
      }),
    } as never;
    const resolvedFace = {
      family: "Playfair Display",
      weight: "700",
      style: "normal" as const,
      status: "resolved" as const,
      mediaType: "font/woff2" as const,
      data: "d09GMgABAAAAAA==",
    };
    const resolveDesignFonts = vi.fn(async () => [resolvedFace]);
    const renderer = rendererStub({
      kind: "rendered",
      png: new Uint8Array([1]),
      height: 480,
      designs: [],
    });

    const service = createCanvasPreviewService({ canvas, renderer, resolveDesignFonts });
    const outcome = await service.preview(request(), context, project);
    expect(outcome.kind).toBe("preview");
    expect(resolveDesignFonts).toHaveBeenCalledTimes(2);
    expect(renderer.render).toHaveBeenCalledWith(
      expect.objectContaining({
        designAssets: expect.arrayContaining([
          expect.objectContaining({ blockId: "hero-static", resolvedFonts: [resolvedFace] }),
          expect.objectContaining({ blockId: "hero-run", resolvedFonts: [resolvedFace] }),
        ]),
        designPages: [
          expect.objectContaining({
            blockId: "hero-run",
            html: expect.stringContaining(
              '@font-face{font-family:"Playfair Display";font-weight:700;font-style:normal;font-display:swap;src:url(data:font/woff2;base64,d09GMgABAAAAAA==) format("woff2");}',
            ),
          }),
        ],
      }),
    );
  });
});
