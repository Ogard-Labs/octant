// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { CANVAS_DESIGN_BRIDGE_CHANNEL } from "@octant/contracts/canvas";
import {
  INLINE_CANVAS_MAX_HEIGHT,
  INLINE_CANVAS_MIN_HEIGHT,
  inlineCanvasAllowsLoad,
  inlineCanvasAllowsSrcdocLoad,
  inlineCanvasHostBaseUrl,
  inlineCanvasHostShellHtml,
  inlineCanvasSrcdocShellHtml,
  inlineCanvasThemeMessage,
  readInlineCanvasHeightMessage,
  resolveInlineCanvasPageUrl,
} from "./inlineCanvasPageUrl";

const TICKET = "A".repeat(43);
const PAGE = `/api/canvas/design-page?ticket=${TICKET}`;
const SRC = `https://mac.tail1.ts.net${PAGE}`;

function mountShell(html: string) {
  const frame = document.createElement("iframe");
  frame.id = "octant-frame";
  document.body.append(frame);
  const script = new DOMParser()
    .parseFromString(html, "text/html")
    .querySelector("script")?.textContent;
  if (!script) throw new Error("Missing shell script");
  new Function(script)();
  return frame;
}

describe("inline canvas native WebView rules", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    delete (window as unknown as Record<string, unknown>).ReactNativeWebView;
  });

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

  it("derives the same-origin baseUrl for the local WebView shell so iframe requests stay same-origin", () => {
    expect(inlineCanvasHostBaseUrl(SRC)).toBe("https://mac.tail1.ts.net/");
    expect(inlineCanvasHostBaseUrl("not-a-url")).toBe("about:blank");
  });

  it("wraps the ticketed design page in a sandboxed iframe shell that relays real bridge size messages", () => {
    const html = inlineCanvasHostShellHtml(SRC, 'Revenue "Q4" <draft>');
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).toContain(`src="${SRC}"`);
    expect(html).toContain('title="Revenue &quot;Q4&quot; &lt;draft&gt;"');
    expect(html).toContain(JSON.stringify(CANVAS_DESIGN_BRIDGE_CHANNEL));

    // Execute the shell script directly in jsdom and send the real `type: "size"`
    // payload emitted by `canvasDesignPage.ts`.
    const posted: string[] = [];
    (window as unknown as Record<string, unknown>).ReactNativeWebView = {
      postMessage: vi.fn((payload: string) => {
        posted.push(payload);
      }),
    };
    const frame = mountShell(html);

    // Real bridge payload from `canvasDesignPage.ts`: `{ channel, type: "size", height }`.
    window.dispatchEvent(
      new MessageEvent("message", {
        source: frame.contentWindow,
        data: { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "size", height: 412 },
      }),
    );
    // Wrong type or wrong source must be ignored.
    window.dispatchEvent(
      new MessageEvent("message", {
        source: frame.contentWindow,
        data: { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "heartbeat", height: 999 },
      }),
    );
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "size", height: 500 },
      }),
    );

    expect(posted).toEqual([JSON.stringify({ height: 412 })]);
  });

  it.each([
    ["ticketed", inlineCanvasHostShellHtml(SRC, "Visual")],
    ["pinned", inlineCanvasSrcdocShellHtml("<p>Visual</p>", "Visual")],
  ])("relays only native theme messages to the existing %s frame", (_kind, html) => {
    const frame = mountShell(html);
    if (!frame.contentWindow) throw new Error("Missing visual frame");
    const post = vi.spyOn(frame.contentWindow, "postMessage");
    const theme = { scheme: "dark", tokens: [["--oct-bg", "rgb(17, 17, 17)"]] } as const;
    const data = inlineCanvasThemeMessage(theme);
    const expected = { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "theme", ...theme };
    expect(JSON.parse(data)).toEqual(expected);
    window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow }));
    window.dispatchEvent(new MessageEvent("message", { data, source: window }));
    window.dispatchEvent(new MessageEvent("message", { data: "invalid JSON" }));
    document.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify({ ...expected, type: "size" }) }),
    );
    document.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify({ ...expected, scheme: "unknown" }) }),
    );
    expect(post).not.toHaveBeenCalled();

    // iOS dispatches on window, Android on document, optionally bubbling.
    window.dispatchEvent(new MessageEvent("message", { data }));
    expect(post).toHaveBeenCalledExactlyOnceWith(expected, "*");
    for (const bubbles of [false, true]) {
      post.mockClear();
      document.dispatchEvent(new MessageEvent("message", { data, bubbles }));
      expect(post).toHaveBeenCalledExactlyOnceWith(expected, "*");
    }
    frame.remove();
    window.dispatchEvent(new MessageEvent("message", { data }));
    expect(post).toHaveBeenCalledOnce();
  });

  it("restricts top-frame loads to the local shell origin and subframe loads to the exact ticket URL", () => {
    expect(
      inlineCanvasAllowsLoad(SRC, { url: "https://mac.tail1.ts.net/", isTopFrame: true }),
    ).toBe(true);
    expect(inlineCanvasAllowsLoad(SRC, { url: "https://mac.tail1.ts.net", isTopFrame: true })).toBe(
      true,
    );
    expect(inlineCanvasAllowsLoad(SRC, { url: "about:blank", isTopFrame: true })).toBe(true);
    expect(inlineCanvasAllowsLoad(SRC, { url: "about:srcdoc", isTopFrame: true })).toBe(true);
    expect(inlineCanvasAllowsLoad(SRC, { url: SRC, isTopFrame: true })).toBe(false);
    expect(
      inlineCanvasAllowsLoad(SRC, { url: "https://mac.tail1.ts.net/other", isTopFrame: true }),
    ).toBe(false);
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

  it("wraps pinned-transport HTML in a sandboxed srcdoc iframe shell that blocks network URLs and relays size messages", () => {
    const pageHtml = '<!doctype html><html><body><p>"Hi" & <script>1</script></p></body></html>';
    const html = inlineCanvasSrcdocShellHtml(pageHtml, "Pinned visual");
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain("srcdoc=");
    expect(html).not.toContain('src="https://');
    expect(html).toContain("&lt;script&gt;1&lt;/script&gt;");

    expect(inlineCanvasAllowsSrcdocLoad({ url: "about:blank", isTopFrame: true })).toBe(true);
    expect(inlineCanvasAllowsSrcdocLoad({ url: "about:srcdoc", isTopFrame: false })).toBe(true);
    expect(inlineCanvasAllowsSrcdocLoad({ url: SRC, isTopFrame: false })).toBe(false);
    expect(inlineCanvasAllowsSrcdocLoad({ url: "https://evil.example", isTopFrame: false })).toBe(
      false,
    );

    const posted: string[] = [];
    (window as unknown as Record<string, unknown>).ReactNativeWebView = {
      postMessage: vi.fn((payload: string) => {
        posted.push(payload);
      }),
    };
    const frame = mountShell(html);
    window.dispatchEvent(
      new MessageEvent("message", {
        source: frame.contentWindow,
        data: { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "size", height: 480 },
      }),
    );
    expect(posted).toEqual([JSON.stringify({ height: 480 })]);
  });
});
