import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { CanvasDesignFrameId, type CanvasDesignFrame } from "@octant/contracts/canvas";
import {
  applyDesignFrameLayerOps,
  parseDesignLayerOp,
  readDesignFrameLayers,
  readDesignFrameLinks,
  readDesignResponsiveRules,
} from "./canvasDesignLayerPolicy";

const frameId = Schema.decodeUnknownSync(CanvasDesignFrameId);

function frame(html: string): CanvasDesignFrame {
  return { frameId: frameId("home"), title: "Home", html };
}

const page =
  '<main data-octant-id="root"><h1 data-octant-id="title" style="font-size: 64px">Plan trips</h1><p data-octant-id="lede">Together</p><a data-octant-id="cta" href="#old">Start</a></main>';

describe("responsive styles", () => {
  it("writes a style for one width as a rule that beats the layer's own style, and keeps the inline style", () => {
    const outcome = applyDesignFrameLayerOps({
      frame: frame(page),
      ops: [
        {
          op: "set-style",
          targetId: "title",
          styles: { "font-size": "32px", "line-height": "1.1" },
          media: { maxWidth: 390 },
        },
      ],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.frame.html).toContain('style="font-size: 64px"');
    expect(outcome.frame.html.startsWith("<style data-octant-responsive")).toBe(true);
    expect(outcome.frame.html).toContain(
      '@media (max-width: 390px) {\n[data-octant-id="title"] { font-size: 32px !important; line-height: 1.1 !important; }\n}',
    );
    expect(readDesignResponsiveRules(outcome.frame.html)).toEqual([
      { maxWidth: 390, layerId: "title", styles: { "font-size": "32px", "line-height": "1.1" } },
    ]);
    // The stylesheet is not a layer, so the Layers panel and the agent's
    // layer reads see the same tree as before.
    expect(readDesignFrameLayers(outcome.frame.html).map((layer) => layer.id)).toEqual([
      "root",
      "title",
      "lede",
      "cta",
    ]);
  });

  it("orders widths widest first so the narrowest matching rule wins, merges, and removes", () => {
    let html = page;
    for (const op of [
      {
        op: "set-style",
        targetId: "title",
        styles: { "font-size": "40px" },
        media: { maxWidth: 820 },
      },
      {
        op: "set-style",
        targetId: "title",
        styles: { "font-size": "32px" },
        media: { maxWidth: 390 },
      },
      { op: "set-style", targetId: "lede", styles: { display: "none" }, media: { maxWidth: 390 } },
      { op: "set-style", targetId: "title", styles: { color: "red" }, media: { maxWidth: 390 } },
    ] as const) {
      const outcome = applyDesignFrameLayerOps({ frame: frame(html), ops: [op] });
      expect(outcome.ok).toBe(true);
      if (outcome.ok) html = outcome.frame.html;
    }
    const rules = readDesignResponsiveRules(html);
    expect(rules.map((rule) => [rule.maxWidth, rule.layerId])).toEqual([
      [820, "title"],
      [390, "lede"],
      [390, "title"],
    ]);
    expect(rules[2]?.styles).toEqual({ "font-size": "32px", color: "red" });
    expect(html.indexOf("max-width: 820px")).toBeLessThan(html.indexOf("max-width: 390px"));

    let cleared = html;
    for (const op of [
      {
        op: "set-style",
        targetId: "title",
        styles: { "font-size": null, color: null },
        media: { maxWidth: 390 },
      },
      { op: "set-style", targetId: "lede", styles: { display: null }, media: { maxWidth: 390 } },
      {
        op: "set-style",
        targetId: "title",
        styles: { "font-size": null },
        media: { maxWidth: 820 },
      },
    ] as const) {
      const outcome = applyDesignFrameLayerOps({ frame: frame(cleared), ops: [op] });
      expect(outcome.ok).toBe(true);
      if (outcome.ok) cleared = outcome.frame.html;
    }
    expect(cleared).toBe(page);
  });

  it("gives a duplicated layer, and every layer inside it, its original's rule for each width", () => {
    const phone = applyDesignFrameLayerOps({
      frame: frame(page),
      ops: [
        {
          op: "set-style",
          targetId: "title",
          styles: { "font-size": "32px" },
          media: { maxWidth: 390 },
        },
      ],
    });
    if (!phone.ok) throw new Error(phone.message);

    const copied = applyDesignFrameLayerOps({
      frame: phone.frame,
      ops: [{ op: "duplicate", targetId: "title" }],
    });
    if (!copied.ok) throw new Error(copied.message);
    const copy = copied.duplicatedIdMap.title;
    expect(copy).toBeDefined();
    // The copy keeps the 64px it was drawn with, and is 32px on a phone.
    expect(readDesignFrameLayers(copied.frame.html).map((layer) => layer.id)).toContain(copy);
    expect(copied.frame.html.match(/font-size: 64px/g)).toHaveLength(2);
    expect(readDesignResponsiveRules(copied.frame.html)).toEqual(
      expect.arrayContaining([
        { maxWidth: 390, layerId: "title", styles: { "font-size": "32px" } },
        { maxWidth: 390, layerId: String(copy), styles: { "font-size": "32px" } },
      ]),
    );

    // Copying the page twice copies the heading's rule into each copy.
    const pages = applyDesignFrameLayerOps({
      frame: phone.frame,
      ops: [{ op: "duplicate", targetId: "root", count: 2 }],
    });
    if (!pages.ok) throw new Error(pages.message);
    const rules = readDesignResponsiveRules(pages.frame.html);
    const layers = new Set(readDesignFrameLayers(pages.frame.html).map((layer) => layer.id));
    expect(rules).toHaveLength(3);
    expect(new Set(rules.map((rule) => rule.layerId)).size).toBe(3);
    for (const rule of rules) {
      expect(rule).toMatchObject({ maxWidth: 390, styles: { "font-size": "32px" } });
      expect(layers.has(rule.layerId)).toBe(true);
    }
  });

  it("refuses a value that could leave its declaration, a width out of range, and a missing layer", () => {
    for (const value of [
      "red; } body { color: blue",
      "1px</style><script>",
      "url(x)\\",
      "red !important",
    ]) {
      const outcome = applyDesignFrameLayerOps({
        frame: frame(page),
        ops: [
          {
            op: "set-style",
            targetId: "title",
            styles: { color: value },
            media: { maxWidth: 390 },
          },
        ],
      });
      expect(outcome.ok).toBe(false);
    }
    expect(
      parseDesignLayerOp({
        op: "set-style",
        targetId: "title",
        styles: { color: "red" },
        media: { maxWidth: 100 },
      }),
    ).toMatchObject({ ok: false });
    expect(
      parseDesignLayerOp({
        op: "set-style",
        targetId: "title",
        styles: { color: "red" },
        media: { maxWidth: 390, minWidth: 1 },
      }),
    ).toMatchObject({ ok: false });
    expect(
      applyDesignFrameLayerOps({
        frame: frame(page),
        ops: [
          {
            op: "set-style",
            targetId: "missing",
            styles: { color: "red" },
            media: { maxWidth: 390 },
          },
        ],
      }),
    ).toMatchObject({ ok: false });
  });

  it("refuses a remote load in a responsive value as it does in an inline one", () => {
    const outcome = applyDesignFrameLayerOps({
      frame: frame(page),
      ops: [
        {
          op: "set-style",
          targetId: "title",
          styles: { background: "url(https://example.com/x.png)" },
          media: { maxWidth: 390 },
        },
      ],
    });
    expect(outcome.ok).toBe(false);
  });

  it("leaves a responsive stylesheet it did not write alone", () => {
    const written = `<style data-octant-responsive="">h1 { color: red }</style>${page}`;
    const outcome = applyDesignFrameLayerOps({
      frame: frame(written),
      ops: [
        { op: "set-style", targetId: "title", styles: { color: "blue" }, media: { maxWidth: 390 } },
      ],
    });
    expect(outcome).toMatchObject({ ok: false, message: expect.stringContaining("did not write") });
  });
});

describe("frame links", () => {
  it("points a link's own href at the frame and reads it back", () => {
    const outcome = applyDesignFrameLayerOps({
      frame: frame(page),
      ops: [{ op: "link", targetId: "cta", frameId: "checkout" }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.frame.html).toContain('href="#checkout"');
    expect(readDesignFrameLinks(outcome.frame.html)).toEqual([
      { layerId: "cta", frameId: "checkout" },
    ]);
  });

  it("puts a link that takes no room around a layer that is not one, then moves and removes it", () => {
    const linked = applyDesignFrameLayerOps({
      frame: frame(page),
      ops: [{ op: "link", targetId: "title", frameId: "detail" }],
    });
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    expect(linked.createdIds).toEqual(["title-link"]);
    expect(linked.frame.html).toContain(
      '<a data-octant-id="title-link" data-octant-link="" href="#detail" style="display:contents;color:inherit;text-decoration:none"><h1 data-octant-id="title"',
    );
    expect(readDesignFrameLinks(linked.frame.html)).toContainEqual({
      layerId: "title",
      frameId: "detail",
    });

    const moved = applyDesignFrameLayerOps({
      frame: linked.frame,
      ops: [{ op: "link", targetId: "title", frameId: "summary" }],
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.frame.html).toContain('href="#summary"');
    expect(moved.frame.html.match(/data-octant-link/g)).toHaveLength(1);

    const removed = applyDesignFrameLayerOps({
      frame: moved.frame,
      ops: [{ op: "link", targetId: "title", frameId: null }],
    });
    expect(removed.ok).toBe(true);
    if (removed.ok) expect(removed.frame.html).toBe(page);
  });

  it("refuses to nest links or put one in a button, and refuses a frame id that is not one", () => {
    const nested =
      '<a data-octant-id="outer" href="#a"><span data-octant-id="inner">Go</span></a><button data-octant-id="buy"><span data-octant-id="label">Buy</span></button>';
    for (const targetId of ["inner", "buy", "label"]) {
      expect(
        applyDesignFrameLayerOps({
          frame: frame(nested),
          ops: [{ op: "link", targetId, frameId: "b" }],
        }).ok,
      ).toBe(false);
    }
    expect(parseDesignLayerOp({ op: "link", targetId: "title", frameId: "a b" })).toMatchObject({
      ok: false,
    });
    expect(parseDesignLayerOp({ op: "link", targetId: "title" })).toMatchObject({ ok: false });
  });

  it("names how a link moves to its frame, keeps it when the link moves, and drops it with the link", () => {
    const pushed = applyDesignFrameLayerOps({
      frame: frame(page),
      ops: [{ op: "link", targetId: "title", frameId: "detail", transition: "push" }],
    });
    expect(pushed.ok).toBe(true);
    if (!pushed.ok) return;
    expect(pushed.frame.html).toContain(
      '<a data-octant-id="title-link" data-octant-link="" href="#detail" data-octant-transition="push" style=',
    );
    expect(readDesignFrameLinks(pushed.frame.html)).toContainEqual({
      layerId: "title",
      frameId: "detail",
      transition: "push",
    });

    // A move that names no motion keeps the one the link has.
    const moved = applyDesignFrameLayerOps({
      frame: pushed.frame,
      ops: [{ op: "link", targetId: "title", frameId: "summary" }],
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(readDesignFrameLinks(moved.frame.html)).toContainEqual({
      layerId: "title",
      frameId: "summary",
      transition: "push",
    });

    // A cut takes the motion off; an author's own link takes it too.
    const cut = applyDesignFrameLayerOps({
      frame: moved.frame,
      ops: [
        { op: "link", targetId: "title", frameId: "summary", transition: null },
        { op: "link", targetId: "cta", frameId: "checkout", transition: "fade" },
      ],
    });
    expect(cut.ok).toBe(true);
    if (!cut.ok) return;
    expect(readDesignFrameLinks(cut.frame.html)).toEqual([
      { layerId: "title", frameId: "summary" },
      { layerId: "cta", frameId: "checkout", transition: "fade" },
    ]);

    // Removing the author's link removes its motion with its address.
    const unlinked = applyDesignFrameLayerOps({
      frame: cut.frame,
      ops: [{ op: "link", targetId: "cta", frameId: null }],
    });
    expect(unlinked.ok).toBe(true);
    if (unlinked.ok) expect(unlinked.frame.html).not.toContain("data-octant-transition");
  });

  it("refuses a motion Octant does not draw, and a motion with no frame to move to", () => {
    expect(
      parseDesignLayerOp({ op: "link", targetId: "title", frameId: "a", transition: "push" }),
    ).toEqual({
      ok: true,
      op: { op: "link", targetId: "title", frameId: "a", transition: "push" },
    });
    expect(
      parseDesignLayerOp({ op: "link", targetId: "title", frameId: "a", transition: null }),
    ).toEqual({ ok: true, op: { op: "link", targetId: "title", frameId: "a", transition: null } });
    expect(
      parseDesignLayerOp({ op: "link", targetId: "title", frameId: "a", transition: "spin" }),
    ).toMatchObject({ ok: false });
    expect(
      parseDesignLayerOp({ op: "link", targetId: "title", frameId: null, transition: "fade" }),
    ).toMatchObject({ ok: false });
  });
});
