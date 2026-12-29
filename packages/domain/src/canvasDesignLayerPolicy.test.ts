import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { CanvasDesignFrameId, type CanvasDesignFrame } from "@octant/contracts/canvas";
import {
  applyDesignFrameLayerOps,
  ensureDesignLayerIds,
  normalizeGoogleFontFamily,
  parseDesignLayerOp,
  parseInlineStyle,
  readDesignFrameLayers,
  serializeInlineStyle,
  sniffWoff2FontBytes,
} from "./canvasDesignLayerPolicy";

const decodeFrameId = Schema.decodeUnknownSync(CanvasDesignFrameId);

function sampleFrame(html: string): CanvasDesignFrame {
  return {
    frameId: decodeFrameId("home"),
    title: "Home",
    html,
  };
}

describe("canvasDesignLayerPolicy", () => {
  it("stamps deterministic data-octant-id attributes onto editable HTML elements and keeps SVG as one leaf layer", () => {
    const { html, assignedIds } = ensureDesignLayerIds(
      '<section class="hero"><h1>Ship faster</h1><svg width="24" height="24"><path d="M0 0h24"/></svg></section>',
    );
    expect(assignedIds.length).toBe(3);
    const layers = readDesignFrameLayers(html);
    expect(layers.map((layer) => layer.tag)).toEqual(["section", "h1", "svg"]);
    expect(layers[0]?.childIds).toEqual([layers[1]?.id, layers[2]?.id]);
    expect(layers[1]?.textPreview).toBe("Ship faster");
  });

  it("applies insert-html, set-text, set-style, duplicate, reorder, and delete atomically while preserving untouched layers", () => {
    const frame = sampleFrame(
      '<main data-octant-id="root"><h1 data-octant-id="title" style="color: #111">Old title</h1><p data-octant-id="manual">Keep my manual copy</p></main>',
    );
    const result = applyDesignFrameLayerOps({
      frame,
      ops: [
        { op: "set-text", targetId: "title", text: "New & improved" },
        {
          op: "set-style",
          targetId: "title",
          styles: { fontSize: null, "font-size": "48px", "text-wrap": "balance" },
        },
        {
          op: "insert-html",
          parentId: "root",
          html: '<button data-octant-id="cta" style="padding: 10px 16px">Start</button>',
        },
        { op: "duplicate", targetId: "cta", count: 1 },
        { op: "reorder", targetId: "cta", parentId: "root", beforeId: "manual" },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.frame.html).toContain("New &amp; improved");
    expect(result.frame.html).toContain("Keep my manual copy");
    expect(result.frame.html).toContain("font-size: 48px");
    expect(result.frame.html).toContain("text-wrap: balance");
    const layers = readDesignFrameLayers(result.frame.html);
    const rootChildren = layers.find((layer) => layer.id === "root")?.childIds ?? [];
    expect(rootChildren[0]).toBe("title");
    expect(rootChildren[1]).toBe("cta");
    expect(rootChildren[2]).toBe("manual");
    expect(rootChildren).toHaveLength(4);
  });

  it("refuses unsafe markup, remote CSS url(), event handlers on static frames, and reorder cycles", () => {
    const frame = sampleFrame(
      '<div data-octant-id="outer"><div data-octant-id="inner">Hi</div></div>',
    );
    const badScript = applyDesignFrameLayerOps({
      frame,
      ops: [{ op: "insert-html", parentId: "outer", html: "<script>alert(1)</script>" }],
    });
    expect(badScript.ok).toBe(false);

    const badCss = applyDesignFrameLayerOps({
      frame,
      ops: [
        {
          op: "set-style",
          targetId: "outer",
          styles: { "background-image": 'url("https://evil.example/x.png")' },
        },
      ],
    });
    expect(badCss.ok).toBe(false);

    const badAttr = applyDesignFrameLayerOps({
      frame,
      ops: [{ op: "set-attribute", targetId: "outer", attributes: { onclick: "alert(1)" } }],
    });
    expect(badAttr.ok).toBe(false);

    const cycle = applyDesignFrameLayerOps({
      frame,
      ops: [{ op: "reorder", targetId: "outer", parentId: "inner" }],
    });
    expect(cycle.ok).toBe(false);
  });

  it("sniffs valid WOFF2 font headers and validates Google Font family names", () => {
    const woff2 = new Uint8Array(64);
    woff2.set([0x77, 0x4f, 0x46, 0x32], 0);
    expect(sniffWoff2FontBytes(woff2)).toBe(true);
    expect(sniffWoff2FontBytes(new Uint8Array([0x77, 0x4f, 0x46, 0x32]))).toBe(false);
    expect(sniffWoff2FontBytes(new Uint8Array(64))).toBe(false);

    expect(normalizeGoogleFontFamily("  Fraunces  ")).toBe("Fraunces");
    expect(normalizeGoogleFontFamily("Plus Jakarta Sans")).toBe("Plus Jakarta Sans");
    expect(normalizeGoogleFontFamily("Inter; @import url(https://evil.test)")).toBeUndefined();
    expect(normalizeGoogleFontFamily("")).toBeUndefined();

    const parsed = parseInlineStyle("background: rgba(0, 0, 0, 0.5); font-size: 16px");
    expect(parsed).toEqual({ background: "rgba(0, 0, 0, 0.5)", "font-size": "16px" });
    expect(serializeInlineStyle(parsed)).toBe("background: rgba(0, 0, 0, 0.5); font-size: 16px");
  });

  it("reserves explicit fragment IDs before stamping missing IDs and refuses colliding IDs", () => {
    const frame = sampleFrame('<main data-octant-id="root"></main>');
    const inserted = applyDesignFrameLayerOps({
      frame,
      ops: [
        { op: "insert-html", parentId: "root", html: '<p data-octant-id="p-2">A</p>' },
        { op: "insert-html", parentId: "root", html: "<p>B</p>" },
      ],
    });
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;
    const layers = readDesignFrameLayers(inserted.frame.html);
    const ids = layers.map((layer) => layer.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("p-2");

    const collision = applyDesignFrameLayerOps({
      frame: inserted.frame,
      ops: [{ op: "insert-html", parentId: "root", html: '<p data-octant-id="p-2">Dup</p>' }],
    });
    expect(collision.ok).toBe(false);
    if (collision.ok) return;
    expect(collision.message).toContain('layer id "p-2" already exists');
  });

  it("preserves full decoded textContent beyond the 64-character textPreview cap", () => {
    const longText =
      "Describe the UI, bento card, or layout in your thread — fast & reliable editing with zero truncation past 64 characters.";
    const html = `<section data-octant-id="root"><p data-octant-id="subcopy">Describe the UI, bento card, or layout in your thread — fast &amp; reliable editing with zero truncation past 64 characters.</p></section>`;
    const layers = readDesignFrameLayers(html);
    const subcopy = layers.find((layer) => layer.id === "subcopy");
    expect(subcopy?.textPreview).toBe(
      "Describe the UI, bento card, or layout in your thread — fast &…",
    );
    expect(subcopy?.readingText).toBe(longText);
    expect(subcopy?.textContent).toBe(longText);
  });

  it("reads a layer as its own text, or as the text of the layers inside it, each apart", () => {
    const layers = readDesignFrameLayers(
      '<div data-octant-id="card"><h3 data-octant-id="name">Shared</h3><p data-octant-id="body">Everyone <b>edits</b> one plan.</p></div>',
    );
    const read = (id: string) => layers.find((layer) => layer.id === id);
    expect(read("card")).toMatchObject({
      textPreview: "Shared Everyone edits one plan.",
      readingText: "Shared Everyone edits one plan.",
    });
    // Inline markup stays part of the sentence it sits in.
    expect(read("body")?.textPreview).toBe("Everyone edits one plan.");
    expect(read("name")?.textPreview).toBe("Shared");
  });

  it("tells a layer's own words from those of the layers inside it, and reads its name", () => {
    const layers = readDesignFrameLayers(
      [
        '<main data-octant-id="root"><section data-octant-id="hero-band">',
        '<h1 data-octant-id="h1"><span data-octant-id="span">Plan the trip</span></h1>',
        '<a data-octant-id="cta" href="#x"><span data-octant-id="span-2">Start</span></a>',
        '<a data-octant-id="card" href="#y"><h3 data-octant-id="h3">Shared</h3><p data-octant-id="p">One plan.</p></a>',
        '<div data-octant-id="div-3" aria-label="Prices"><p data-octant-id="p-2">Free</p></div>',
        '<div data-octant-id="f1"><p data-octant-id="p-3">Calm</p></div>',
        "</section></main>",
      ].join(""),
    );
    const read = (id: string) => layers.find((layer) => layer.id === id);
    const showing = layers.filter((layer) => layer.showsText).map((layer) => layer.id);
    expect(showing).toEqual(["h1", "span", "cta", "span-2", "h3", "p", "p-2", "p-3"]);
    expect(read("hero-band")?.name).toBe("Hero band");
    expect(read("div-3")?.name).toBe("Prices");
    for (const id of ["root", "f1", "span-2", "h1"]) expect(read(id)?.name).toBeUndefined();
  });

  it("preserves case-sensitive CSS custom property names across parseInlineStyle and set-style", () => {
    const frame = sampleFrame(
      '<div data-octant-id="card" style="--brandColor: red; color: var(--brandColor); Padding-Top: 8px">Hi</div>',
    );
    const updated = applyDesignFrameLayerOps({
      frame,
      ops: [
        {
          op: "set-style",
          targetId: "card",
          styles: { width: "320px", "--accentInk": "#111" },
        },
      ],
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.frame.html).toContain("--brandColor: red");
    expect(updated.frame.html).toContain("color: var(--brandColor)");
    expect(updated.frame.html).toContain("--accentInk: #111");
    expect(updated.frame.html).toContain("padding-top: 8px");
  });

  it("rejects colliding data-octant-id renames in set-attribute and reserves renamed IDs", () => {
    const frame = sampleFrame(
      '<main data-octant-id="root"><p data-octant-id="a">One</p><p data-octant-id="b">Two</p></main>',
    );
    const directCollision = applyDesignFrameLayerOps({
      frame,
      ops: [{ op: "set-attribute", targetId: "a", attributes: { "data-octant-id": "b" } }],
    });
    expect(directCollision.ok).toBe(false);
    if (directCollision.ok) return;
    expect(directCollision.message).toContain('layer id "b" already exists');

    const renameThenCollide = applyDesignFrameLayerOps({
      frame,
      ops: [
        { op: "set-attribute", targetId: "a", attributes: { "data-octant-id": "hero" } },
        { op: "insert-html", parentId: "root", html: '<p data-octant-id="hero">Dup</p>' },
      ],
    });
    expect(renameThenCollide.ok).toBe(false);
    if (renameThenCollide.ok) return;
    expect(renameThenCollide.message).toContain('layer id "hero" already exists');
  });

  it("preserves numeric and named HTML character references when round-tripping attributes", () => {
    const html =
      '<div data-octant-id="box"><input value="&#x41;" title="A&nbsp;B &mdash; C" style="color:&#35;fff"></div>';
    const normalized = ensureDesignLayerIds(html).html;
    expect(normalized).toContain('value="&#x41;"');
    expect(normalized).toContain('title="A&nbsp;B &mdash; C"');
    expect(normalized).toContain('style="color:&#35;fff"');
    expect(normalized).not.toContain("&amp;#");
    expect(normalized).not.toContain("&amp;nbsp;");

    // Even when a style edit re-serializes `style`, decoded `&#35;` produces valid `#fff`.
    const styled = applyDesignFrameLayerOps({
      frame: sampleFrame(normalized),
      ops: [{ op: "set-style", targetId: "input-2", styles: { width: "160px" } }],
    });
    expect(styled.ok).toBe(true);
    if (!styled.ok) return;
    expect(styled.frame.html).toContain("color: #fff");
    expect(styled.frame.html).toContain('value="&#x41;"');
    expect(styled.frame.html).toContain('title="A&nbsp;B &mdash; C"');
  });

  it("preserves literal HTML inside textarea elements without parsing or stamping child layers", () => {
    const html = "<section><textarea><b>example</b><unclosed></textarea></section>";
    const normalized = ensureDesignLayerIds(html).html;
    expect(normalized).toContain("><b>example</b><unclosed></textarea>");
    const layers = readDesignFrameLayers(normalized);
    expect(layers.map((layer) => layer.tag)).toEqual(["section", "textarea"]);
  });

  it("honors HTML implicit end tags so sibling list items, paragraphs, and table cells stay siblings", () => {
    const normalizedList = ensureDesignLayerIds("<ul><li>One<li>Two</ul>").html;
    const listLayers = readDesignFrameLayers(normalizedList);
    expect(
      listLayers.map((layer) => ({ id: layer.id, tag: layer.tag, parentId: layer.parentId })),
    ).toEqual([
      { id: "ul-1", tag: "ul", parentId: undefined },
      { id: "li-2", tag: "li", parentId: "ul-1" },
      { id: "li-3", tag: "li", parentId: "ul-1" },
    ]);

    const deletedSecond = applyDesignFrameLayerOps({
      frame: sampleFrame(normalizedList),
      ops: [{ op: "delete", targetId: "li-3" }],
    });
    expect(deletedSecond.ok).toBe(true);
    if (!deletedSecond.ok) return;
    expect(deletedSecond.frame.html).toContain(">One</li>");
    expect(deletedSecond.frame.html).not.toContain("Two");

    const paragraphLayers = readDesignFrameLayers(
      ensureDesignLayerIds("<p>First<p>Second<div>Third</div>").html,
    );
    expect(paragraphLayers.map((layer) => ({ tag: layer.tag, depth: layer.depth }))).toEqual([
      { tag: "p", depth: 0 },
      { tag: "p", depth: 0 },
      { tag: "div", depth: 0 },
    ]);

    const tableLayers = readDesignFrameLayers(
      ensureDesignLayerIds("<table><tr><td>A<td>B<tr><td>C</table>").html,
    );
    expect(tableLayers.map((layer) => ({ tag: layer.tag, depth: layer.depth }))).toEqual([
      { tag: "table", depth: 0 },
      { tag: "tr", depth: 1 },
      { tag: "td", depth: 2 },
      { tag: "td", depth: 2 },
      { tag: "tr", depth: 1 },
      { tag: "td", depth: 2 },
    ]);
  });

  it("decodes named character references in textContent so set-text does not double-escape them", () => {
    const html =
      '<p data-octant-id="note">Copyright &copy; 2026 &mdash; Caf&eacute;&hellip; &#X41;</p>';
    const layers = readDesignFrameLayers(html);
    const note = layers.find((layer) => layer.id === "note");
    expect(note?.textContent).toBe("Copyright © 2026 — Café… A");

    const edited = applyDesignFrameLayerOps({
      frame: sampleFrame(html),
      ops: [{ op: "set-text", targetId: "note", text: `${note?.textContent ?? ""}!` }],
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.frame.html).toContain(">Copyright © 2026 — Café… A!</p>");
    expect(edited.frame.html).not.toContain("&amp;copy;");
  });

  it("releases deleted and replaced subtree IDs so delete-and-replace atomic batches can reuse them", () => {
    const html =
      '<section data-octant-id="root"><div data-octant-id="card"><h2 data-octant-id="card-title">Old</h2></div></section>';
    const replaced = applyDesignFrameLayerOps({
      frame: sampleFrame(html),
      ops: [
        { op: "delete", targetId: "card" },
        {
          op: "insert-html",
          parentId: "root",
          html: '<div data-octant-id="card"><h2 data-octant-id="card-title">New</h2></div>',
        },
      ],
    });
    expect(replaced.ok).toBe(true);
    if (!replaced.ok) return;
    expect(replaced.frame.html).toContain(
      '<div data-octant-id="card"><h2 data-octant-id="card-title">New</h2></div>',
    );
    expect(replaced.frame.html).not.toContain("Old");

    const clearedAndReused = applyDesignFrameLayerOps({
      frame: sampleFrame(replaced.frame.html),
      ops: [
        { op: "set-text", targetId: "card", text: "Plain" },
        {
          op: "insert-html",
          parentId: "root",
          html: '<h2 data-octant-id="card-title">Recovered</h2>',
        },
      ],
    });
    expect(clearedAndReused.ok).toBe(true);
    if (!clearedAndReused.ok) return;
    expect(clearedAndReused.frame.html).toContain('<h2 data-octant-id="card-title">Recovered</h2>');
  });

  it("preserves !important inline declarations and cascade ordering across unrelated set-style edits", () => {
    const html =
      '<div data-octant-id="box" style="color: red !important; color: blue; margin-left: 10px; margin: 40px">Hi</div>';
    expect(parseInlineStyle("color: red !important; color: blue")).toEqual({
      color: "red !important",
    });
    expect(parseInlineStyle("color: red !important; color: green !important")).toEqual({
      color: "green !important",
    });

    const edited = applyDesignFrameLayerOps({
      frame: sampleFrame(html),
      ops: [
        { op: "set-style", targetId: "box", styles: { width: "200px", "margin-left": "50px" } },
      ],
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.frame.html).toContain("color: red !important");
    expect(edited.frame.html).not.toContain("color: blue");
    const marginIdx = edited.frame.html.indexOf("margin: 40px");
    const marginLeftIdx = edited.frame.html.indexOf("margin-left: 50px");
    expect(marginIdx).toBeGreaterThan(-1);
    expect(marginLeftIdx).toBeGreaterThan(marginIdx);
  });

  it("preserves literal less-than signs in text without inventing spurious elements", () => {
    const comparison = '<p data-octant-id="p">x < y and y > z</p>';
    expect(ensureDesignLayerIds(comparison).html).toBe(comparison);
    const comparisonLayers = readDesignFrameLayers(comparison);
    expect(comparisonLayers.map((layer) => layer.id)).toEqual(["p"]);
    expect(comparisonLayers[0]?.textContent).toBe("x < y and y > z");

    const beforeTag = '<p data-octant-id="p">a < 5<span data-octant-id="s">ok</span></p>';
    expect(ensureDesignLayerIds(beforeTag).html).toBe(beforeTag);
    expect(readDesignFrameLayers(beforeTag).map((layer) => layer.id)).toEqual(["p", "s"]);
  });

  it("disambiguates duplicate existing layer IDs during normalization and refuses ambiguous trees in layer ops", () => {
    const duplicateHtml =
      '<main><p data-octant-id="copy">One</p><p data-octant-id="copy">Two</p></main>';

    // Direct targeted ops refuse an ambiguous un-normalized tree rather than deleting both nodes.
    const refused = applyDesignFrameLayerOps({
      frame: sampleFrame(duplicateHtml),
      ops: [{ op: "delete", targetId: "copy" }],
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.message).toContain('duplicate data-octant-id "copy"');
    }

    // Normalization disambiguates the second occurrence so deleting `copy` removes only `One`.
    const normalized = ensureDesignLayerIds(duplicateHtml);
    const layers = readDesignFrameLayers(normalized.html);
    const ids = layers.map((layer) => layer.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("copy");

    const deleted = applyDesignFrameLayerOps({
      frame: sampleFrame(normalized.html),
      ops: [{ op: "delete", targetId: "copy" }],
    });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.frame.html).not.toContain(">One<");
    expect(deleted.frame.html).toContain(">Two<");
  });

  it("ignores CSS comments containing semicolons or colons when parsing and re-serializing inline styles", () => {
    expect(
      parseInlineStyle(
        '/* lead: note */ color: red /* keep; this */ !important /* end */; width: 100px; content: "/* literal; */"',
      ),
    ).toEqual({
      color: "red   !important",
      width: "100px",
      content: '"/* literal; */"',
    });

    const html =
      '<div data-octant-id="box" style="color:red /* keep; this */; width:100px">Hi</div>';
    const edited = applyDesignFrameLayerOps({
      frame: sampleFrame(html),
      ops: [{ op: "set-style", targetId: "box", styles: { height: "50px" } }],
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.frame.html).toContain("color: red");
    expect(edited.frame.html).toContain("width: 100px");
    expect(edited.frame.html).toContain("height: 50px");
    expect(edited.frame.html).not.toContain("/*");
  });

  it("refuses malformed layer operations with unknown op names or missing required fields", () => {
    expect(
      parseDesignLayerOp({ op: "set-styles", targetId: "box", styles: { color: "red" } }),
    ).toEqual({
      ok: false,
      message: expect.stringContaining('Unknown layer op "set-styles"'),
    });
    expect(parseDesignLayerOp({ op: "set-style", targetId: "box" })).toEqual({
      ok: false,
      message: expect.stringContaining("set-style requires styles"),
    });
    expect(parseDesignLayerOp({ op: "set-style", targetId: "box", styles: { color: 42 } })).toEqual(
      {
        ok: false,
        message: expect.stringContaining('styles["color"] must be a string or null'),
      },
    );
    expect(parseDesignLayerOp({ op: "delete", targetId: "box", extra: true })).toEqual({
      ok: false,
      message: expect.stringContaining('does not accept field "extra"'),
    });
    expect(parseDesignLayerOp({ op: "duplicate", targetId: "box", count: 0 })).toEqual({
      ok: false,
      message: expect.stringContaining("count must be an integer between 1 and 12"),
    });
  });
});
