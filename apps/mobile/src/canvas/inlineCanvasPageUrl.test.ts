import { describe, expect, it } from "vitest";
import { CANVAS_DESIGN_BRIDGE_CHANNEL } from "@octant/contracts/canvas";
import {
  INLINE_CANVAS_MAX_HEIGHT,
  INLINE_CANVAS_MIN_HEIGHT,
  inlineCanvasAllowsLoad,
  inlineCanvasHostShellHtml,
  readInlineCanvasHeightMessage,
  resolveInlineCanvasPageUrl,
} from "./inlineCanvasPageUrl";

const TICKET = "A".repeat(43);
const PAGE = `/api/canvas/design-page?ticket=${TICKET}`;
const SRC = `https://mac.tail1.ts.net${PAGE}`;

describe("inline canvas native WebView rules", () => {
  it("accepts only single-use design-page URLs on the paired host origin", () => {
    expect(resolveInlineCanvasPageUrl("https://mac.tail1.ts.net/", PAGE)).toBe(SRC);
    expect(
      resolveInlineCanvasPageUrl(
        "https://mac.tail1.ts.net",
        "/api/canvas/design-page?ticket=short",
      ),
    ).toBeUndefined();
    expect(resolveInlineCanvasPageUrl("https://user:pass@mac.tail1.ts.net", PAGE)).toBeUndefined();
    expect(
      resolveInlineCanvasPageUrl("https://mac.tail1.ts.net", "/api/other?ticket=" + TICKET),
    ).toBeUndefined();
    expect(resolveInlineCanvasPageUrl("javascript:alert(1)", PAGE)).toBeUndefined();
  });

  it("wraps the ticketed design page in a sandboxed iframe shell that relays height messages", () => {
    const html = inlineCanvasHostShellHtml(SRC, 'Revenue "Q4" <draft>');
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).toContain(`src="${SRC}"`);
    expect(html).toContain('title="Revenue &quot;Q4&quot; &lt;draft&gt;"');
    expect(html).toContain(JSON.stringify(CANVAS_DESIGN_BRIDGE_CHANNEL));
  });

  it("restricts top-frame loads to the local shell and subframe loads to the exact ticket URL", () => {
    expect(inlineCanvasAllowsLoad(SRC, { url: "about:blank", isTopFrame: true })).toBe(true);
    expect(inlineCanvasAllowsLoad(SRC, { url: "about:srcdoc", isTopFrame: true })).toBe(true);
    expect(inlineCanvasAllowsLoad(SRC, { url: SRC, isTopFrame: true })).toBe(false);
    expect(inlineCanvasAllowsLoad(SRC, { url: "https://evil.example", isTopFrame: true })).toBe(
      false,
    );

    expect(inlineCanvasAllowsLoad(SRC, { url: SRC, isTopFrame: false })).toBe(true);
    expect(inlineCanvasAllowsLoad(SRC, { url: "about:blank", isTopFrame: false })).toBe(true);
    expect(
      inlineCanvasAllowsLoad(SRC, {
        url: `https://mac.tail1.ts.net/api/canvas/design-page?ticket=${"B".repeat(43)}`,
        isTopFrame: false,
      }),
    ).toBe(false);
    expect(inlineCanvasAllowsLoad(SRC, { url: "https://evil.example", isTopFrame: false })).toBe(
      false,
    );
  });

  it("clamps valid height messages and ignores malformed payloads", () => {
    expect(readInlineCanvasHeightMessage(JSON.stringify({ height: 320.2 }))).toBe(321);
    expect(readInlineCanvasHeightMessage(JSON.stringify({ height: 20 }))).toBe(
      INLINE_CANVAS_MIN_HEIGHT,
    );
    expect(readInlineCanvasHeightMessage(JSON.stringify({ height: 9000 }))).toBe(
      INLINE_CANVAS_MAX_HEIGHT,
    );
    expect(readInlineCanvasHeightMessage("{not json")).toBeUndefined();
    expect(readInlineCanvasHeightMessage(JSON.stringify({ height: "400" }))).toBeUndefined();
  });
});
