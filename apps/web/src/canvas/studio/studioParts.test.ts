import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasDesignBlock,
} from "@octant/contracts/canvas";
import type { PickerGroup } from "@octant/domain";
import { applyDesignFrameLayerOps, canvasDesignMarkupRefusal } from "@octant/domain";
import { studioExploreBriefs, studioExploreModelOptions } from "./StudioAgentDialogs";
import { STUDIO_SECTION_PATTERNS, studioIconMarkup } from "./studioAssets";
import { studioFramesPrintDocument } from "./studioPrintFrames";

function block(): CanvasDesignBlock {
  const decoded = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "site",
    kind: "design",
    title: "Site",
    size: "desktop",
    frames: [
      {
        frameId: "home",
        title: "Home",
        customSize: { width: 1200, height: 800 },
        html: '<section data-octant-id="root"><h1 data-octant-id="title">Hi</h1></section>',
      },
      {
        frameId: "post",
        title: "Post",
        customSize: { width: 1080, height: 1080 },
        html: '<section data-octant-id="root"><p data-octant-id="body">Post</p></section>',
      },
      { frameId: "about", title: "About", html: '<section data-octant-id="root"></section>' },
    ],
  });
  if (decoded.kind !== "design") throw new Error("Expected a design block.");
  return decoded;
}

const groups = [
  {
    instance: { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", displayName: "Provider A" },
    sections: [
      { id: "tool-capable", models: [{ model: { id: "model-a", displayName: "Model A" } }] },
      { id: "chat-only", models: [{ model: { id: "model-chat", displayName: "Chat only" } }] },
    ],
  },
] as unknown as ReadonlyArray<PickerGroup>;

describe("Design Studio parts", () => {
  it("offers the thread's own routing and each tool-capable model for a direction", () => {
    const options = studioExploreModelOptions(groups);
    expect(options.map((option) => option.label)).toEqual(["This thread's own routing", "Model A"]);
    expect(options[1]?.group).toBe("Provider A");
  });

  it("refuses directions until each has its own name, a brief, and a model it can run on", () => {
    const options = studioExploreModelOptions(groups);
    const model = options[1]?.id ?? "";
    expect(studioExploreBriefs([{ name: "A", brief: "x", model: "routing" }], options)).toEqual({
      ok: false,
      reason: "Explore needs at least two directions.",
    });
    expect(
      studioExploreBriefs(
        [
          { name: "Bold", brief: "x", model: "routing" },
          { name: "bold ", brief: "y", model: "routing" },
        ],
        options,
      ),
    ).toEqual({ ok: false, reason: "Give each direction its own name." });
    expect(
      studioExploreBriefs(
        [
          { name: "Bold", brief: "x", model: "routing" },
          { name: "Calm", brief: "  ", model: "routing" },
        ],
        options,
      ),
    ).toEqual({ ok: false, reason: "Write a brief for Calm." });
    const made = studioExploreBriefs(
      [
        { name: "Bold", brief: " Big type ", model },
        { name: "Calm", brief: "Air", model: "routing" },
      ],
      options,
    );
    expect(made).toEqual({
      ok: true,
      briefs: [
        {
          name: "Bold",
          brief: "Big type",
          providerInstanceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          modelId: "model-a",
          modelLabel: "Model A",
        },
        { name: "Calm", brief: "Air" },
      ],
    });
  });

  it("keeps only an icon's shape, which a static frame accepts as a layer", () => {
    const holder = document.createElement("div");
    holder.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" onload="x()" class="icon"><path d="M2 2h16v16H2z" fill-rule="evenodd" style="color:red" onclick="y()"/><script>z()</script></svg>';
    const svg = holder.querySelector("svg");
    if (svg === null) throw new Error("Expected an svg.");
    const markup = studioIconMarkup(svg, 'Star"<');
    expect(markup).toBe(
      '<svg viewBox="0 0 20 20" width="32" height="32" fill="currentColor" role="img" aria-label="Star"><path d="M2 2h16v16H2z" fill-rule="evenodd"/></svg>',
    );
    expect(canvasDesignMarkupRefusal(markup ?? "")).toBe(undefined);
    const empty = document.createElement("div");
    empty.innerHTML = '<svg viewBox="0 0 20 20"><circle r="4"/></svg>';
    expect(studioIconMarkup(empty.firstElementChild ?? empty, "x")).toBe(undefined);
  });

  it("inserts every page section as layers a static frame accepts", () => {
    const frame = block().frames[0];
    if (frame === undefined) throw new Error("Expected a frame.");
    for (const pattern of STUDIO_SECTION_PATTERNS) {
      expect(canvasDesignMarkupRefusal(pattern.html), pattern.id).toBe(undefined);
      expect(pattern.html).not.toMatch(/<script|<a\b|\son\w+=|style=/i);
      const outcome = applyDesignFrameLayerOps({
        frame,
        ops: [{ op: "insert-html", parentId: "root", html: pattern.html }],
      });
      expect(outcome.ok, pattern.id).toBe(true);
    }
  });

  it("prints the chosen frames one to a sheet at their own size, with no script", () => {
    const html = studioFramesPrintDocument(block(), ["post", "home"], { assetUrls: new Map() });
    expect(html).toBeDefined();
    expect(html).toContain("@page octant-sheet-1 { size: 1200px 800px; margin: 0; }");
    expect(html).toContain("@page octant-sheet-2 { size: 1080px 1080px; margin: 0; }");
    expect(html).toContain("break-after: page");
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script\b/i);
    expect(html).toContain('<div class="octant-frame" id="home" data-start>');
    expect(html).toContain('<div class="octant-frame" id="post">');
    expect(html).not.toContain('id="about"');
    expect(studioFramesPrintDocument(block(), ["gone"], { assetUrls: new Map() })).toBe(undefined);
  });
});
