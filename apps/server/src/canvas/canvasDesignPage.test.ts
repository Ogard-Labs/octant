import { CANVAS_DESIGN_ASSETS_MAX_BYTES, type CanvasDesignBlock } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import {
  CANVAS_DESIGN_EXPORT_RUNNING_POLICY,
  CANVAS_DESIGN_PAGE_POLICY,
  CONNECTOR_APP_DATA_ISLAND_ID,
  CanvasDesignRunTickets,
  canvasDesignPageHeaders,
  canvasDesignPageNetworkBase,
  canvasLibraryKitRefusalPage,
  connectorAppPagePolicy,
  isConnectorAppRunGrant,
  issueSharedDesignRun,
  renderCanvasDesignExportFrames,
  renderCanvasDesignPage,
  renderConnectorAppPage,
  type CanvasConnectorAppRunGrant,
  type CanvasDesignRunGrant,
  type CanvasRunGrant,
} from "./canvasDesignPage";

/** A design's grant, or `undefined` for none or a connector app's. */
function designGrant(grant: CanvasRunGrant | undefined): CanvasDesignRunGrant | undefined {
  return grant === undefined || isConnectorAppRunGrant(grant) ? undefined : grant;
}

function checkout(html: string): CanvasDesignBlock {
  return {
    blockId: "checkout",
    kind: "design",
    title: "Checkout",
    size: "phone",
    runsScript: true,
    assets: [
      {
        assetId: "hero",
        source: { kind: "generated-image", imageId: "44444444-4444-4444-8444-444444444444" },
      },
    ],
    frames: [{ frameId: "cart", title: "Cart", html }],
  } as unknown as CanvasDesignBlock;
}

describe("a running design's page", () => {
  it("stays within the page budget however often a large image is referenced", () => {
    // The largest image the host inlines, as base64.
    const data = "A".repeat(Math.ceil((3 * 1024 * 1024) / 3) * 4);
    const page = renderCanvasDesignPage(
      checkout(Array.from({ length: 6 }, () => '<img src="octant-asset:hero" alt="">').join("")),
      "cart",
      [{ assetId: "hero" as never, status: "resolved", mediaType: "image/png", data }],
    );
    expect(page).toContain(`src="data:image/png;base64,${data}"`);
    expect(page.split(data).length - 1).toBeLessThan(6);
    expect(page.length).toBeLessThan(
      Math.ceil(CANVAS_DESIGN_ASSETS_MAX_BYTES / 3) * 4 + 256 * 1024,
    );
    expect(page).not.toContain("octant-asset:");
  });

  it("writes an image in only where it is loaded, leaving prose and other attributes as written", () => {
    const page = renderCanvasDesignPage(
      checkout(
        '<p>Name it <code>octant-asset:hero</code>.</p><img src="octant-asset:hero" alt="octant-asset:hero">',
      ),
      "cart",
      [
        {
          assetId: "hero" as never,
          status: "resolved",
          mediaType: "image/png",
          data: "iVBORw0KGgo=",
        },
      ],
    );
    expect(page).toContain("<code>octant-asset:hero</code>");
    expect(page).toContain(
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="octant-asset:hero">',
    );
  });
});

describe("a running page's bridge asked for Present's step", () => {
  /**
   * The bridge written first in a page, run against a window of its own: the
   * parent it posts to, the listeners the page adds, and the events it
   * dispatches, so the test sees exactly what the bridge answers.
   */
  function bridgeIn(pageTakes: (step: string) => boolean) {
    const html = renderCanvasDesignPage(checkout("<p>Cart</p>"), "cart", []);
    // The bridge is the page's first script, read out by position.
    const opens = html.indexOf("<script>");
    const closes = html.indexOf("</script>", opens);
    expect(opens).toBeGreaterThanOrEqual(0);
    expect(closes).toBeGreaterThan(opens);
    const script = html.slice(opens + "<script>".length, closes);
    const posted: Array<Record<string, unknown>> = [];
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    class Asked {
      readonly type: string;
      readonly cancelable: boolean;
      readonly detail: { readonly step: string };
      defaultPrevented = false;
      constructor(type: string, init: { cancelable: boolean; detail: { step: string } }) {
        this.type = type;
        this.cancelable = init.cancelable;
        this.detail = init.detail;
      }
      preventDefault() {
        if (this.cancelable) this.defaultPrevented = true;
      }
    }
    const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
    const page = {
      parent,
      CustomEvent: Asked,
      setInterval: () => 0,
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      dispatchEvent: (event: Asked) => {
        for (const listener of listeners.get(event.type) ?? []) listener(event);
        return !event.defaultPrevented;
      },
    };
    const document = { addEventListener: () => undefined, documentElement: null };
    new Function("window", "document", script)(page, document);
    // The page's own script listens after the bridge, as it is written after it.
    page.addEventListener("octant-step", (event) => {
      const asked = event as Asked;
      if (pageTakes(asked.detail.step)) asked.preventDefault();
    });
    const heard: unknown[] = [];
    page.addEventListener("message", (event) => {
      heard.push((event as { readonly data: unknown }).data);
    });
    const ask = (data: unknown, source: unknown = parent) => {
      let stopped = false;
      const event = {
        source,
        data,
        stopImmediatePropagation: () => {
          stopped = true;
        },
      };
      for (const listener of listeners.get("message") ?? []) {
        if (stopped) break;
        listener(event);
      }
    };
    const answers = () => posted.filter((message) => message.type === "step-result");
    return { ask, answers, heard, page, parent };
  }
  const channel = "octant-design-frame@1";

  it("answers that the page used the step when its listener took it, and not otherwise", () => {
    const { ask, answers } = bridgeIn((step) => step === "next");
    ask({ channel, type: "step", step: "next", id: 1 });
    ask({ channel, type: "step", step: "previous", id: 2 });
    expect(answers()).toEqual([
      { channel, type: "step-result", id: 1, used: true },
      { channel, type: "step-result", id: 2, used: false },
    ]);
  });

  it("lets only its holder, the page, and the page's own frames message the page", () => {
    const { ask, heard, page, parent } = bridgeIn(() => false);
    const child = { parent: page };
    const grandchild = { parent: child };
    // Another page beside it in the same window, as another running prototype is.
    const beside = { parent };
    ask("from the holder");
    ask("from the page", page);
    ask("from its frame", child);
    ask("from its frame's frame", grandchild);
    ask("from no window", null);
    ask("from beside it", beside);
    ask("from a window of its own", { postMessage: () => undefined });
    expect(heard).toEqual([
      "from the holder",
      "from the page",
      "from its frame",
      "from its frame's frame",
      "from no window",
    ]);
  });

  it("answers nothing to a step it does not know, a malformed id, or a message from elsewhere", () => {
    const { ask, answers } = bridgeIn(() => true);
    ask({ channel, type: "step", step: "reload", id: 1 });
    ask({ channel, type: "step", step: "next", id: -1 });
    ask({ channel, type: "step", step: "next", id: 1.5 });
    ask({ channel: "elsewhere", type: "step", step: "next", id: 1 });
    ask({ channel, type: "step", step: "next", id: 1 }, { postMessage: () => undefined });
    expect(answers()).toEqual([]);
  });
});

describe("a running document design drawn from a named frame", () => {
  const report = {
    blockId: "report",
    kind: "design",
    title: "Report",
    size: "document",
    runsScript: true,
    frames: [
      { frameId: "summary", title: "Summary", html: "<h1>Summary</h1>" },
      { frameId: "detail", title: "Detail", html: '<p id="detail">Detail</p>' },
    ],
  } as unknown as CanvasDesignBlock;
  const rule = ".octant-frame:not([data-start]) { display: none; }";

  it("shows that frame alone, as a deck slide does, and every frame otherwise", () => {
    const sole = renderCanvasDesignPage(
      report,
      "detail",
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      true,
    );
    expect(sole).toContain(rule);
    expect(sole).toContain('<div class="octant-frame" id="detail" data-start>');
    expect(sole).toContain('<div class="octant-frame" id="summary">');
    // The design's own Run names no frame: the document reads whole.
    expect(renderCanvasDesignPage(report, "summary", [])).not.toContain(rule);
    // A device size already shows one frame at a time and is left as it was.
    const phone = { ...report, size: "phone" } as unknown as CanvasDesignBlock;
    expect(
      renderCanvasDesignPage(phone, "detail", [], undefined, undefined, undefined, undefined, true),
    ).not.toContain(rule);
  });
});

describe("a running design's brand and kit libraries", () => {
  const scene = (overrides: Record<string, unknown>): CanvasDesignBlock =>
    ({
      blockId: "scene",
      kind: "design",
      title: "Scene",
      size: "desktop",
      runsScript: true,
      frames: [
        {
          frameId: "start",
          title: "Start",
          html: '<div class="oct-card" id="mark"></div><script>window.__drawn = true;</script>',
        },
      ],
      ...overrides,
    }) as unknown as CanvasDesignBlock;

  it("writes the brand's checked tokens and the frame kit ahead of the design's own styles", () => {
    const page = renderCanvasDesignPage(
      scene({
        theme: "brand",
        brand: { "color-primary": "#0a7d5a", "color-secondary": "red; } body { display: none" },
        styles: ".own { color: var(--brand-color-primary); }",
      }),
      "start",
      [],
    );
    expect(page).toContain("--brand-color-primary: #0a7d5a;");
    expect(page).toContain("--oct-accent: #0a7d5a;");
    // The token that would end its rule is left out, not written.
    expect(page).not.toContain("red; }");
    expect(page).not.toContain("body { display: none");
    expect(page).toContain(".oct-card");
    expect(page.indexOf("--brand-color-primary")).toBeLessThan(page.indexOf(".own {"));
    // The brand is the page's only theme, and its policy is the running one.
    expect(page).not.toContain("color-scheme: light; background: white");
    expect(canvasDesignPageHeaders("text/html")["content-security-policy"]).toBe(
      CANVAS_DESIGN_PAGE_POLICY,
    );
  });

  it("writes each named library once, after the bridge and before the design's markup", () => {
    const page = renderCanvasDesignPage(
      scene({ libraries: ["anime", "three", "d3"] }),
      "start",
      [],
    );
    const bridge = page.indexOf("octant-design-frame@1");
    const three = page.indexOf('globalThis["THREE"] = Object.freeze');
    const d3 = page.indexOf("https://d3js.org v7.9.2");
    const anime = page.indexOf("Anime.js - UMD minified bundle");
    const markup = page.indexOf('id="mark"');
    expect(bridge).toBeGreaterThan(-1);
    expect([bridge < three, three < d3, d3 < anime, anime < markup]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(page.split("https://d3js.org v7.9.2").length).toBe(2);
    expect(page.length).toBeLessThan(8 * 1024 * 1024);
    // A design that names none carries none.
    const plain = renderCanvasDesignPage(scene({}), "start", []);
    expect(plain).not.toContain("THREE");
    expect(plain).not.toContain("d3js.org");
  });

  it("writes reveal.js's stylesheet after its script and ahead of the design's own styles", () => {
    const talk = scene({ libraries: ["reveal"], styles: ".own { color: teal; }" });
    const page = renderCanvasDesignPage(talk, "start", []);
    const script = page.indexOf("reveal.js 6.0.2, from Octant's library kit");
    const style = page.indexOf("<style>/*! reveal.js 6.0.2's stylesheet");
    expect(script).toBeGreaterThan(-1);
    expect([script < style, style < page.indexOf(".own {")]).toEqual([true, true]);
    expect(page).toContain("> .reveal { height: 100vh; }");
    // An exported page carries it too, as it carries the script.
    const [frame] = renderCanvasDesignExportFrames(talk) ?? [];
    expect(frame?.page).toContain("reveal.js 6.0.2's stylesheet");
    // A design that names no library with a stylesheet has none.
    expect(renderCanvasDesignPage(scene({ libraries: ["d3"] }), "start", [])).not.toContain(
      "stylesheet, from Octant's library kit",
    );
  });

  it("carries the libraries and the brand into an exported running page", () => {
    const [frame] =
      renderCanvasDesignExportFrames(
        scene({ libraries: ["d3"], theme: "brand", brand: { "color-primary": "#0a7d5a" } }),
      ) ?? [];
    expect(frame?.sandbox).toBe("allow-scripts");
    expect(frame?.page).toContain("https://d3js.org v7.9.2");
    expect(frame?.page).toContain("--brand-color-primary: #0a7d5a;");
    expect(frame?.page).toContain(CANVAS_DESIGN_EXPORT_RUNNING_POLICY);
  });

  it("carries each library's licence notices, the bundled packages' included, into an exported page", () => {
    const [frame] = renderCanvasDesignExportFrames(scene({ libraries: ["d3"] })) ?? [];
    const page = frame?.page ?? "";
    // D3's own, and those of the packages its published file bundles.
    expect(page).toContain("Copyright 2010-2026 Mike Bostock\n\nPermission to use");
    expect(page).toContain("Copyright (c) 2026, Mapbox");
    expect(page).toContain(
      "This is free and unencumbered software released into the public domain.",
    );
    expect(page.indexOf("Mapbox")).toBeLessThan(page.indexOf("https://d3js.org v7.9.2"));
  });

  it("gives images only what the cap leaves beside the kit, so the page is never served cut short", () => {
    // Two images near the host's per-design limit, written as base64, which
    // fit a page together but not beside every kit library.
    const first = "A".repeat(Math.ceil((2.5 * 1024 * 1024) / 3) * 4);
    const second = "B".repeat(Math.ceil((2.5 * 1024 * 1024) / 3) * 4);
    const asset = (assetId: string) => ({
      assetId,
      source: { kind: "generated-image", imageId: "44444444-4444-4444-8444-444444444444" },
    });
    const page = renderCanvasDesignPage(
      scene({
        libraries: ["three", "d3", "anime"],
        assets: [asset("first"), asset("second")],
        frames: [
          {
            frameId: "start",
            title: "Start",
            html: '<img src="octant-asset:first"><img src="octant-asset:second"><img src="octant-asset:first">',
          },
        ],
      }),
      "start",
      [
        { assetId: "first" as never, status: "resolved", mediaType: "image/png", data: first },
        { assetId: "second" as never, status: "resolved", mediaType: "image/png", data: second },
      ],
    );
    expect(Buffer.byteLength(page, "utf8")).toBeLessThanOrEqual(8 * 1024 * 1024 - 64 * 1024);
    expect(page).toContain('globalThis["THREE"] = Object.freeze');
    expect(page.split(first).length - 1).toBe(1);
    // The image declared second does not fit beside the kit, so it draws its placeholder.
    expect(page).not.toContain(second);
    expect(page).toContain("data:image/svg+xml;base64,");
    expect(page).not.toContain("octant-asset:");
    // Without the kit, both fit.
    const plain = renderCanvasDesignPage(
      scene({
        assets: [asset("first"), asset("second")],
        frames: [
          {
            frameId: "start",
            title: "Start",
            html: '<img src="octant-asset:first"><img src="octant-asset:second">',
          },
        ],
      }),
      "start",
      [
        { assetId: "first" as never, status: "resolved", mediaType: "image/png", data: first },
        { assetId: "second" as never, status: "resolved", mediaType: "image/png", data: second },
      ],
    );
    expect(plain).toContain(second);
    expect(Buffer.byteLength(plain, "utf8")).toBeLessThanOrEqual(8 * 1024 * 1024 - 64 * 1024);
  });

  it("refuses whole a page whose markup and libraries alone pass the cap", () => {
    const page = renderCanvasDesignPage(
      scene({
        libraries: ["three"],
        frames: [{ frameId: "start", title: "Start", html: `<p>${"字".repeat(2_200_000)}</p>` }],
      }),
      "start",
      [],
    );
    expect(Buffer.byteLength(page, "utf8")).toBeLessThanOrEqual(8 * 1024 * 1024 - 64 * 1024);
    expect(page).toContain("This prototype is too large to draw with its kit libraries.");
    expect(page).toContain("octant-design-frame@1");
    expect(page).not.toContain("THREE");
  });

  it("says why in place of a design whose library could not be written in", () => {
    const served = canvasLibraryKitRefusalPage("three.js", "It is <missing>.");
    expect(served).toContain("octant-design-frame@1");
    expect(served).toContain("throw new Error(");
    expect(served).toContain("\\u003cmissing\\u003e");
    expect(served).toContain("It is &lt;missing&gt;.");
    expect(served).not.toContain("<missing>");
    const exported = canvasLibraryKitRefusalPage("three.js", "It is missing.", false);
    expect(exported).not.toContain("<script");
    expect(exported).toContain("This prototype uses three.js from Octant's library kit");
  });
});

describe("a running design that reads the Canvas's tables and sheets", () => {
  const calculator = (overrides: Record<string, unknown> = {}): CanvasDesignBlock =>
    ({
      blockId: "calculator",
      kind: "design",
      title: "Calculator",
      size: "phone",
      runsScript: true,
      data: [{ name: "sales", blockId: "sales" }],
      frames: [
        {
          frameId: "start",
          title: "Start",
          html: '<output id="total"></output><script>total.value = octant.data("sales").rows.length;</script>',
        },
      ],
      ...overrides,
    }) as unknown as CanvasDesignBlock;
  const data = {
    sources: {
      sales: {
        kind: "table" as const,
        columns: [{ id: "month", label: "Month", type: "text" }],
        rows: [{ month: "</script><script>alert(1)</script>" }],
      },
    },
    leftOut: [],
  };

  it("writes the values after the kit and before the design's markup, and no closing tag", () => {
    const page = renderCanvasDesignPage(
      calculator({ libraries: ["d3"] }),
      "start",
      [],
      undefined,
      undefined,
      undefined,
      data,
    );
    const kit = page.indexOf("https://d3js.org v7.9.2");
    const reader = page.indexOf('Object.defineProperty(window, "octant"');
    const markup = page.indexOf('id="total"');
    expect([kit > -1, kit < reader, reader < markup]).toEqual([true, true, true]);
    expect(page).not.toContain("<script>alert(1)");
    expect(page).toContain("\\u003c/script>\\u003cscript>alert(1)");
    // The page's policy is the running one: the values ask the host for nothing.
    expect(canvasDesignPageHeaders("text/html")["content-security-policy"]).toBe(
      CANVAS_DESIGN_PAGE_POLICY,
    );
  });

  it("gives a reader that finds nothing when no values were handed over, and none to a design that reads none", () => {
    const empty = renderCanvasDesignPage(calculator(), "start", []);
    expect(empty).toContain('Object.defineProperty(window, "octant"');
    expect(empty).toContain("Octant left out the data source");
    const plain = renderCanvasDesignPage(
      calculator({ data: undefined }),
      "start",
      [],
      undefined,
      undefined,
      undefined,
      data,
    );
    expect(plain).not.toContain('Object.defineProperty(window, "octant"');
  });

  it("carries the values into an exported running page", () => {
    const [frame] =
      renderCanvasDesignExportFrames(calculator(), undefined, undefined, undefined, data) ?? [];
    expect(frame?.sandbox).toBe("allow-scripts");
    expect(frame?.page).toContain('Object.defineProperty(window, "octant"');
    expect(frame?.page).not.toContain("<script>alert(1)");
  });

  it("reads a shared snapshot's own tables when the ticket is issued", () => {
    const tickets = new CanvasDesignRunTickets();
    const page = issueSharedDesignRun(
      tickets,
      {
        canvasId: "11111111-1111-4111-8111-111111111111",
        versionId: "22222222-2222-4222-8222-222222222222",
        blocks: [
          {
            blockId: "sales",
            kind: "table",
            columns: [{ id: "month", label: "Month", type: "text" }],
            rows: [["May"]],
          },
          calculator(),
        ],
      } as never,
      { blockId: "calculator" as never },
    );
    const grant = designGrant(tickets.redeem(page?.split("ticket=")[1] ?? ""));
    expect(grant?.data).toEqual({
      sources: {
        sales: {
          kind: "table",
          columns: [{ id: "month", label: "Month", type: "text" }],
          rows: [{ month: "May" }],
        },
      },
      leftOut: [],
    });
  });
});

describe("a running design's page with its Canvas's network on", () => {
  const base = canvasDesignPageNetworkBase("http://127.0.0.1:4455", "t".repeat(43));

  it("names its own proxy paths for a script, an image, and a font, and leaves every other directive alone", () => {
    expect(base).toBe(`http://127.0.0.1:4455/api/canvas/network/${"t".repeat(43)}/`);
    const policy = canvasDesignPageHeaders("text/html", base)["content-security-policy"] ?? "";
    // A script asks anywhere under the page's own path; an image and a font
    // load from one path each. Media, frames, forms, and the sandbox are as
    // they were, so there is still no WebSocket, media, or navigation.
    const changed: Record<string, string> = {
      "connect-src 'none'": `connect-src ${base}`,
      "img-src data: blob:": `img-src data: blob: ${base}image`,
      "font-src data:": `font-src data: ${base}font`,
    };
    expect(policy.split("; ")).toEqual(
      CANVAS_DESIGN_PAGE_POLICY.split("; ").map((directive) => changed[directive] ?? directive),
    );
    expect(policy).toContain("media-src data: blob:;");
    expect(policy).not.toMatch(/wss?:/);
    // Without a base, the page keeps the policy that names nothing.
    expect(canvasDesignPageHeaders("text/html")["content-security-policy"]).toBe(
      CANVAS_DESIGN_PAGE_POLICY,
    );
  });

  it("routes a fetch through the proxy path only when the host hands the page one", () => {
    const block = checkout("<p>Cart</p><script>function pay() {}</script>");
    expect(renderCanvasDesignPage(block, "cart", [])).not.toContain("/api/canvas/network/");
    const page = renderCanvasDesignPage(block, "cart", [], base);
    expect(page).toContain(`var base = ${JSON.stringify(base)};`);
    expect(page.indexOf(base)).toBeLessThan(page.indexOf("function pay()"));
  });

  /** The host's script, run as a page would run it, over a stand-in for the page. */
  function runNetworkScript(images: ReadonlyArray<{ src: string }> = []) {
    const page = renderCanvasDesignPage(checkout("<p>Cart</p>"), "cart", [], base);
    const script = page.split("<script>")[2]?.split("</script>")[0] ?? "";
    const calls: Array<readonly [unknown, unknown]> = [];
    const pageWindow = {
      fetch: (input: unknown, init?: unknown): Promise<unknown> => {
        calls.push([input, init]);
        return Promise.resolve("answered");
      },
    };
    const elements = images.map((image) => ({
      tagName: "IMG",
      getAttribute: () => image.src,
      setAttribute: (_name: string, value: string) => {
        image.src = value;
      },
    }));
    // A stand-in for the browser's image element: `src` is an accessor on the
    // prototype and `setAttribute` is inherited, as in a browser.
    class FakeElement {
      loads: string[] = [];
      setAttribute(name: string, value: string) {
        if (name === "src") this.loads.push(value);
      }
    }
    class FakeImage extends FakeElement {
      get src() {
        return this.loads.at(-1) ?? "";
      }
      set src(value: string) {
        this.loads.push(value);
      }
    }
    let loaded: (() => void) | undefined;
    new Function("window", "document", "location", "HTMLImageElement", script)(
      pageWindow,
      {
        baseURI: "http://127.0.0.1:4455/api/canvas/design-page?ticket=x",
        addEventListener: (_name: string, listener: () => void) => {
          loaded = listener;
        },
        querySelectorAll: (selector: string) => (selector === "img[src]" ? elements : []),
      },
      { origin: "null" },
      FakeImage,
    );
    loaded?.();
    return { pageWindow, calls, Image: FakeImage };
  }

  it("sends a page's fetch of another address to the proxy as a bare GET", async () => {
    const { pageWindow, calls } = runNetworkScript();
    await pageWindow.fetch("https://api.example.com/v1?q=a b", {
      headers: { authorization: "Bearer page-secret" },
      credentials: "include",
    });
    expect(calls[0]?.[0]).toBe(
      `${base}fetch?url=${encodeURIComponent("https://api.example.com/v1?q=a%20b")}`,
    );
    expect(calls[0]?.[1]).toEqual({
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: undefined,
    });

    // The page's own proxy path is left as asked, not asked for through itself.
    await pageWindow.fetch(`${base}fetch?url=https%3A%2F%2Fapi.example.com%2F`);
    expect(calls[1]?.[0]).toBe(`${base}fetch?url=https%3A%2F%2Fapi.example.com%2F`);
  });

  it("sends a POST's JSON string as JSON and drops every header the page chose", async () => {
    const { pageWindow, calls } = runNetworkScript();
    await pageWindow.fetch("https://api.example.com/rpc", {
      method: "post",
      headers: { authorization: "Bearer page-secret", "content-type": "text/plain", cookie: "a=1" },
      credentials: "include",
      body: '{"ask":1}',
    });
    expect(calls[0]?.[0]).toBe(
      `${base}fetch?url=${encodeURIComponent("https://api.example.com/rpc")}`,
    );
    expect(calls[0]?.[1]).toEqual({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"ask":1}',
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: undefined,
    });
  });

  it("offers no method but GET and POST, and no body but a JSON string", async () => {
    const { pageWindow, calls } = runNetworkScript();
    for (const method of ["PUT", "DELETE", "PATCH", "HEAD"]) {
      await expect(
        pageWindow.fetch("https://api.example.com/", { method, body: "{}" }),
      ).rejects.toThrow(/GET, and POST with a JSON body/);
    }
    await expect(
      pageWindow.fetch("https://api.example.com/", { method: "POST", body: new Uint8Array(2) }),
    ).rejects.toThrow(/JSON string/);
    await expect(pageWindow.fetch("https://api.example.com/", { method: "POST" })).rejects.toThrow(
      /JSON string/,
    );
    expect(calls).toHaveLength(0);
  });

  it("points an image at another address to the page's image path, and leaves its own alone", () => {
    const images = [
      { src: "https://cdn.example.com/logo.png?v=1" },
      { src: "data:image/png;base64,iVBORw0KGgo=" },
      { src: `${base}image?url=https%3A%2F%2Fcdn.example.com%2Fa.png` },
    ];
    runNetworkScript(images);
    expect(images.map((image) => image.src)).toEqual([
      `${base}image?url=${encodeURIComponent("https://cdn.example.com/logo.png?v=1")}`,
      "data:image/png;base64,iVBORw0KGgo=",
      `${base}image?url=https%3A%2F%2Fcdn.example.com%2Fa.png`,
    ]);
  });

  it("sends an image a script preloads without ever adding it to the page to the image path", () => {
    const { Image } = runNetworkScript();
    const proxied = `${base}image?url=${encodeURIComponent("https://cdn.example.com/hero.png")}`;
    const preloaded = new Image();
    preloaded.src = "https://cdn.example.com/hero.png";
    // The browser is asked for the proxied address and never the one as written.
    expect(preloaded.loads).toEqual([proxied]);
    // Reading it back gives the address the element really loads.
    expect(preloaded.src).toBe(proxied);

    const byAttribute = new Image();
    byAttribute.setAttribute("src", "https://cdn.example.com/hero.png");
    byAttribute.setAttribute("alt", "https://cdn.example.com/hero.png");
    expect(byAttribute.loads).toEqual([proxied]);

    // Inline, in-memory, and already proxied addresses are left as written.
    for (const address of ["data:image/png;base64,iVBORw0KGgo=", "blob:null/1234", proxied]) {
      const image = new Image();
      image.src = address;
      image.setAttribute("src", address);
      expect(image.loads).toEqual([address, address]);
    }
  });

  it("is never the policy an exported file carries", () => {
    expect(CANVAS_DESIGN_EXPORT_RUNNING_POLICY).toContain("connect-src 'none'");
    expect(CANVAS_DESIGN_EXPORT_RUNNING_POLICY).not.toContain("/api/canvas/network/");
  });
});

describe("a shared prototype's page", () => {
  const canvasId = "11111111-1111-4111-8111-111111111111";
  const versionId = "22222222-2222-4222-8222-222222222222";
  const prototype = {
    blockId: "cart",
    schemaVersion: 18,
    kind: "design",
    title: "Cart",
    size: "phone",
    runsScript: true,
    frames: [
      { frameId: "cart", title: "Cart", html: '<button onclick="add()">Add</button>' },
      { frameId: "paid", title: "Paid", html: "<p>Paid</p>" },
    ],
  };
  const still = { ...prototype, blockId: "still", runsScript: undefined };
  const document = { canvasId, versionId, blocks: [prototype, still] } as never;

  it("is ticketed once for a running design the snapshot holds, from the frame asked for", () => {
    const tickets = new CanvasDesignRunTickets();
    const page = issueSharedDesignRun(tickets, document, {
      blockId: "cart" as never,
      frameId: "paid" as never,
    });
    expect(page).toMatch(/^\/api\/canvas\/design-page\?ticket=[A-Za-z0-9_-]{43}$/);
    const grant = designGrant(tickets.redeem(page?.split("ticket=")[1] ?? ""));
    expect(grant).toMatchObject({ canvasId, versionId, blockId: "cart", startFrameId: "paid" });
    // A shared design never carries the authority to resolve a live image.
    expect(grant?.provenance).toBeUndefined();
    expect(grant?.sharedAssets).toEqual([]);
    // A share never carries the sharer's "Allow network": a reader's page
    // can ask this host to fetch nothing.
    expect(grant?.network).toBeUndefined();
    // A frame the reader named is drawn alone, as a deck slide shows it.
    expect(grant?.soleFrame).toBe(true);
    // The ticket opened once.
    expect(tickets.redeem(page?.split("ticket=")[1] ?? "")).toBeUndefined();
    // Without a named frame the page opens on the first, with the others.
    const first = issueSharedDesignRun(tickets, document, { blockId: "cart" as never });
    expect(
      designGrant(tickets.redeem(first?.split("ticket=")[1] ?? ""))?.soleFrame,
    ).toBeUndefined();
  });

  it("draws a shared prototype's images from the bytes the snapshot carries, never a live read", () => {
    const tickets = new CanvasDesignRunTickets();
    const withImage = {
      ...prototype,
      frames: [{ frameId: "cart", title: "Cart", html: '<img src="octant-asset:hero" alt="">' }],
      assets: [{ assetId: "hero", imageRef: "image-1" }],
    };
    const page = issueSharedDesignRun(
      tickets,
      {
        canvasId,
        versionId,
        blocks: [withImage],
        images: [
          {
            imageRef: "image-1",
            mediaType: "image/png",
            byteLength: 8,
            sha256: "a".repeat(64),
            data: "iVBORw0KGgo=",
          },
        ],
      } as never,
      { blockId: "cart" as never },
    );
    const grant = designGrant(tickets.redeem(page?.split("ticket=")[1] ?? ""));
    expect(grant?.provenance).toBeUndefined();
    expect(grant?.sharedAssets).toEqual([
      { assetId: "hero", status: "resolved", mediaType: "image/png", data: "iVBORw0KGgo=" },
    ]);
  });

  it("is not offered for a static design, an unknown block, an unknown frame, or a host without tickets", () => {
    const tickets = new CanvasDesignRunTickets();
    expect(issueSharedDesignRun(tickets, document, { blockId: "still" as never })).toBeUndefined();
    expect(issueSharedDesignRun(tickets, document, { blockId: "gone" as never })).toBeUndefined();
    expect(
      issueSharedDesignRun(tickets, document, {
        blockId: "cart" as never,
        frameId: "nowhere" as never,
      }),
    ).toBeUndefined();
    expect(issueSharedDesignRun(undefined, document, { blockId: "cart" as never })).toBeUndefined();
  });
});

describe("a brand design's export", () => {
  const branded = (brand: Record<string, string>): CanvasDesignBlock =>
    ({
      blockId: "site",
      kind: "design",
      title: "Site",
      size: "desktop",
      theme: "brand",
      brand,
      frames: [{ frameId: "home", title: "Home", html: '<div class="oct-card">Hello</div>' }],
    }) as unknown as CanvasDesignBlock;

  it("draws the brand tokens and the frame kit without any window's theme", () => {
    const frames = renderCanvasDesignExportFrames(
      branded({ "color-primary": "#0a7d5a", "font-heading": "georgia, serif" }),
    );
    const page = frames?.[0]?.page ?? "";
    expect(page).toContain("--brand-color-primary: #0a7d5a;");
    expect(page).toContain("--oct-accent: #0a7d5a;");
    expect(page).toContain("--brand-font-heading: georgia, serif;");
    expect(page).toContain(".oct-card");
    expect(page).toContain('class="oct-card"');
  });

  it("never writes a brand value that could close the rule or load something", () => {
    const page =
      renderCanvasDesignExportFrames(
        branded({
          "color-primary": "red; } body { display: none",
          "color-secondary": "url(https://example.com/a.png)",
          "radius-card": "12px",
        }),
      )?.[0]?.page ?? "";
    expect(page).not.toContain("red; }");
    expect(page).not.toContain("--brand-color-primary");
    expect(page).not.toContain("example.com");
    expect(page).toContain("--brand-radius-card: 12px;");
  });

  it("honors per-frame customSize dimensions in server-side export frames", () => {
    const mixed = {
      blockId: "mixed",
      kind: "design",
      title: "Mixed",
      size: "desktop",
      frames: [
        {
          frameId: "desk",
          title: "Desktop",
          customSize: { width: 1200, height: 900 },
          html: "<section>Desktop</section>",
        },
        {
          frameId: "phone",
          title: "Phone",
          customSize: { width: 390, height: 844 },
          html: "<section>Phone</section>",
        },
      ],
    } as unknown as CanvasDesignBlock;
    const exported = renderCanvasDesignExportFrames(mixed);
    expect(exported).toHaveLength(2);
    expect(exported?.[0]).toMatchObject({ width: 1200, height: 900 });
    expect(exported?.[0]?.page).toContain('content="width=1200"');
    expect(exported?.[1]).toMatchObject({ width: 390, height: 844 });
    expect(exported?.[1]?.page).toContain('content="width=390"');
  });

  it("embeds verified resolved WOFF2 fonts as @font-face rules in server exports and running pages", () => {
    const design = {
      blockId: "brand-doc",
      kind: "design",
      title: "Branded",
      size: "desktop",
      styles: "body { font-family: 'Playfair Display', serif; }",
      frames: [{ frameId: "home", title: "Home", html: "<h1>Editorial</h1>" }],
    } as unknown as CanvasDesignBlock;
    const fonts = [
      {
        family: "Playfair Display",
        weight: "700",
        style: "normal" as const,
        status: "resolved" as const,
        mediaType: "font/woff2" as const,
        data: "d09GMgABAAAAAA==",
      },
      {
        family: "Missing Font",
        weight: "400",
        style: "normal" as const,
        status: "unavailable" as const,
        reason: "missing" as const,
      },
    ];

    const exported = renderCanvasDesignExportFrames(design, undefined, undefined, fonts);
    expect(exported?.[0]?.page).toContain(
      '@font-face{font-family:"Playfair Display";font-weight:700;font-style:normal;font-display:swap;src:url(data:font/woff2;base64,d09GMgABAAAAAA==) format("woff2");}',
    );
    expect(exported?.[0]?.page).not.toContain("Missing Font");

    const page = renderCanvasDesignPage(design, "home", [], undefined, fonts);
    expect(page).toContain('font-family:"Playfair Display"');
    expect(page).toContain("data:font/woff2;base64,d09GMgABAAAAAA==");
  });

  it("bounds combined inlined image and font bytes in running design pages below 8 MiB", () => {
    const heavy = {
      blockId: "heavy-page",
      kind: "design",
      title: "Heavy",
      size: "desktop",
      runsScript: true,
      assets: [
        { assetId: "img-a", source: { kind: "generated-image", imageId: "a" } },
        { assetId: "img-b", source: { kind: "generated-image", imageId: "b" } },
      ],
      frames: [
        {
          frameId: "home",
          title: "Home",
          html: '<img src="octant-asset:img-a"><img src="octant-asset:img-b">',
        },
      ],
    } as unknown as CanvasDesignBlock;
    const assets = [
      {
        assetId: "img-a" as never,
        status: "resolved" as const,
        mediaType: "image/png" as const,
        data: "A".repeat(3_900_000),
      },
      {
        assetId: "img-b" as never,
        status: "resolved" as const,
        mediaType: "image/png" as const,
        data: "B".repeat(2_900_000),
      },
    ];
    const largeFont = "C".repeat(660_000);
    const fonts = [
      {
        family: "Heavy A",
        weight: "400",
        style: "normal" as const,
        status: "resolved" as const,
        mediaType: "font/woff2" as const,
        data: largeFont,
      },
      {
        family: "Heavy B",
        weight: "400",
        style: "normal" as const,
        status: "resolved" as const,
        mediaType: "font/woff2" as const,
        data: largeFont,
      },
      {
        family: "Heavy C",
        weight: "400",
        style: "normal" as const,
        status: "resolved" as const,
        mediaType: "font/woff2" as const,
        data: largeFont,
      },
      {
        family: "Small Face",
        weight: "400",
        style: "normal" as const,
        status: "resolved" as const,
        mediaType: "font/woff2" as const,
        data: "d09GMgABAAAAAA==",
      },
    ];

    const page = renderCanvasDesignPage(heavy, "home", assets, undefined, fonts);
    expect(Buffer.byteLength(page, "utf8")).toBeLessThan(8 * 1024 * 1024);
    expect(page).toContain('font-family:"Small Face"');
    expect(page).not.toContain('font-family:"Heavy C"');
  });

  it("renders workspace theme tokens, semantic aliases, 8px gutter, device-width viewport, and live theme bridge on inline visual running documents", () => {
    const inlineVisual = {
      blockId: "inline-visual",
      kind: "design",
      title: "Interface Audit",
      size: "document",
      theme: "workspace",
      runsScript: true,
      styles: ".panel { background: var(--card); color: var(--foreground); }",
      frames: [
        {
          frameId: "page",
          title: "Interface Audit",
          customSize: { width: 728, height: 640 },
          html: '<div class="panel"><button onclick="toggle()">Compare</button></div><script>function toggle(){}</script>',
        },
      ],
    } as unknown as CanvasDesignBlock;
    const page = renderCanvasDesignPage(inlineVisual, "page", [], undefined, [], {
      scheme: "dark",
      tokens: [
        ["--oct-bg", "#141416"],
        ["--oct-fg", "#f2f2f5"],
        ["--oct-surface", "#1c1c20"],
      ],
    });
    expect(page).toContain('content="width=device-width"');
    expect(page).toContain("color-scheme: dark;");
    expect(page).toContain("--oct-bg: #141416;");
    expect(page).toContain("--background: var(--oct-bg);");
    expect(page).toContain("--card: var(--oct-surface);");
    expect(page).toContain("background: transparent;");
    expect(page).toContain("padding: 8px;");
    expect(page).toContain('event.data.type !== "theme"');
    expect(page).toContain("paddingTop");
    expect(page).toContain("MutationObserver");
    // The emitted bridge script must parse as valid JavaScript and emit
    // heartbeats, root-padded size measurements, and live theme updates.
    const openTag = "<script>";
    const closeTag = "</script>";
    const scriptStart = page.indexOf(openTag);
    const scriptEnd =
      scriptStart === -1 ? -1 : page.indexOf(closeTag, scriptStart + openTag.length);
    const bridgeScript =
      scriptStart !== -1 && scriptEnd !== -1
        ? page.slice(scriptStart + openTag.length, scriptEnd)
        : undefined;
    expect(bridgeScript).toBeDefined();
    const posted: Array<unknown> = [];
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    const docListeners = new Map<string, Array<() => void>>();
    const styleProps = new Map<string, string>();
    const rootStyle = {
      colorScheme: "",
      setProperty: (name: string, value: string) => styleProps.set(name, value),
    };
    const fakeHost = {
      postMessage: (msg: unknown) => posted.push(msg),
    };
    const fakeWindow = {
      parent: fakeHost,
      setInterval: () => 1,
      // The bridge keeps its own dispatch, as a window has, for Present's steps.
      dispatchEvent: () => true,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      getComputedStyle: () => ({ paddingTop: "8px", paddingBottom: "8px" }),
    };
    const fakeDocument = {
      documentElement: { style: rootStyle },
      body: { getBoundingClientRect: () => ({ height: 320 }) },
      addEventListener: (type: string, fn: () => void) => {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
    };
    const runBridge = new Function(
      "window",
      "document",
      "ResizeObserver",
      "MutationObserver",
      bridgeScript ?? "",
    );
    runBridge(fakeWindow, fakeDocument, undefined, undefined);
    expect(posted).toContainEqual({ channel: "octant-design-frame@1", type: "heartbeat" });
    for (const fn of docListeners.get("DOMContentLoaded") ?? []) fn();
    expect(posted).toContainEqual({ channel: "octant-design-frame@1", type: "size", height: 336 });
    for (const fn of listeners.get("message") ?? []) {
      fn({
        source: fakeHost,
        data: {
          channel: "octant-design-frame@1",
          type: "theme",
          scheme: "light",
          tokens: [
            ["--oct-bg", "#ffffff"],
            ["--oct-fg", "bad; }"],
            ["--other", "#000000"],
          ],
        },
      });
    }
    expect(rootStyle.colorScheme).toBe("light");
    expect(styleProps.get("--oct-bg")).toBe("#ffffff");
    expect(styleProps.has("--oct-fg")).toBe(false);
    expect(styleProps.has("--other")).toBe(false);
  });
});

describe("connector app page", () => {
  const app = (
    overrides: Partial<CanvasConnectorAppRunGrant> = {},
  ): CanvasConnectorAppRunGrant => ({
    kind: "connector-app",
    html: '<!doctype html><html><head><title>Forecast</title></head><body><div data-octant-block="x">Sunny</div></body></html>',
    inputJson: '{"city":"Oslo"}',
    resultJson: '{"content":[{"type":"text","text":"Sunny"}]}',
    domains: {
      connect: ["https://api.weather.test"],
      resource: ["https://cdn.weather.test"],
      frame: [],
    },
    permissions: [],
    strict: false,
    platform: "web",
    ...overrides,
  });
  const island = (html: string): unknown => {
    const match = new RegExp(
      `<script type="application/json" id="${CONNECTOR_APP_DATA_ISLAND_ID}">([\\s\\S]*?)</script>`,
    ).exec(html);
    return match === null ? undefined : JSON.parse(match[1] ?? "");
  };

  it("puts the paired app policy ahead of all markup and keeps its device id out of the page", () => {
    const grant = app({
      issuedTo: "remote-device:one",
      platform: "mobile",
      html: "<script>window.loaded = true</script><body>Forecast</body>",
    });
    for (const strict of [true, false]) {
      const { html } = renderConnectorAppPage({ ...grant, strict });
      const expected = connectorAppPagePolicy(strict ? undefined : grant.domains).replace(
        "sandbox allow-scripts allow-forms; ",
        "",
      );
      const head = html.slice(0, html.indexOf("<script>"));
      expect(head).toContain(`<meta http-equiv="Content-Security-Policy" content="${expected}">`);
      expect(html).not.toContain("remote-device:one");
      expect(html).toContain(grant.html);
      expect(island(html)).toMatchObject({ platform: "mobile" });
    }
  });

  it("an app's page is served with its input and result, and is not passed through the importer", () => {
    const { html, leftOut } = renderConnectorAppPage(app());
    // The page is served as stored: markup the design importer would rewrite
    // or refuse stays exactly as the app wrote it.
    expect(html).toContain('<div data-octant-block="x">Sunny</div>');
    expect(html.indexOf("<head>")).toBeLessThan(html.indexOf(CONNECTOR_APP_DATA_ISLAND_ID));
    expect(html.indexOf(CONNECTOR_APP_DATA_ISLAND_ID)).toBeLessThan(html.indexOf("<title>"));
    expect(island(html)).toMatchObject({
      inputJson: '{"city":"Oslo"}',
      resultJson: '{"content":[{"type":"text","text":"Sunny"}]}',
      platform: "web",
    });
    expect(leftOut).toEqual([]);
    // A part over its bound was left out when kept; the page says so.
    const without = renderConnectorAppPage(app({ resultJson: undefined }));
    expect(without.leftOut).toEqual(["result"]);
    expect(island(without.html)).not.toHaveProperty("resultJson");
  });

  it("offers the phone both inline and full-screen display modes", () => {
    const { html } = renderConnectorAppPage(app({ platform: "mobile" }));
    expect(island(html)).toMatchObject({ platform: "mobile" });
    expect(html).toContain('availableDisplayModes: ["inline", "fullscreen"]');
  });

  it("the bridge goes into the real head, not a head named inside a comment or script", () => {
    const bridgeAt = (html: string) => html.indexOf("<script>");
    const commented = renderConnectorAppPage(
      app({
        html: '<!DOCTYPE html><!-- <head> --><html lang="en"><HEAD data-x="a>b"><script>start()</script></HEAD><body>Sunny</body></html>',
      }),
    ).html;
    // Inside the real head, ahead of the page's own script.
    const realHead = commented.indexOf('<HEAD data-x="a>b">') + '<HEAD data-x="a>b">'.length;
    expect(bridgeAt(commented)).toBe(realHead);
    expect(commented.indexOf(CONNECTOR_APP_DATA_ISLAND_ID)).toBeLessThan(
      commented.indexOf("start()"),
    );
    expect(commented.startsWith("<!DOCTYPE html><!-- <head> -->")).toBe(true);

    // A script before any head opens the head itself, so the bridge gets a
    // head of its own ahead of it rather than one named inside the script.
    const scripted = renderConnectorAppPage(
      app({ html: '<html><script>document.write("<head>")</script><body>Sunny</body></html>' }),
    ).html;
    expect(scripted.startsWith("<html><head><script>")).toBe(true);
    expect(scripted.indexOf(CONNECTOR_APP_DATA_ISLAND_ID)).toBeLessThan(
      scripted.indexOf("document.write"),
    );

    // Body content before any head: the page has none, so one is put first.
    const bodyFirst = renderConnectorAppPage(
      app({ html: "<p>Sunny</p><textarea><head></textarea>" }),
    ).html;
    expect(bodyFirst.startsWith("<head><script>")).toBe(true);
    expect(bodyFirst.endsWith("</head><p>Sunny</p><textarea><head></textarea>")).toBe(true);
  });

  it("a page with only a doctype keeps its doctype first and gets the bridge right after it", () => {
    // A head put before the doctype would drop the page into quirks mode.
    const html = renderConnectorAppPage(
      app({ html: "<!doctype html>\n<!-- app -->\n<div>Sunny</div>" }),
    ).html;
    expect(html.startsWith("<!doctype html>\n<!-- app --><head><script>")).toBe(true);
    expect(html.endsWith("</head>\n<div>Sunny</div>")).toBe(true);
  });

  it("an app's page may reach only the domains it declares, and none in Strict", () => {
    const open = connectorAppPagePolicy(app().domains);
    expect(open).toContain("sandbox allow-scripts allow-forms;");
    expect(open).toContain("connect-src https://api.weather.test");
    expect(open).toMatch(/script-src 'unsafe-inline'[^;]* https:\/\/cdn\.weather\.test/);
    // A connect domain is reachable by fetch only, never a script source.
    expect(/script-src [^;]*/.exec(open)?.[0]).not.toContain("api.weather.test");
    expect(open).toContain("form-action 'none'");
    expect(open).toContain("base-uri 'none'");
    // Anything but an https or wss origin is never a source.
    const odd = connectorAppPagePolicy({
      connect: [
        "http://plain.test",
        "https://a.test; script-src *",
        "*",
        "https://*.wild.test",
        "wss://live.test",
      ],
      resource: [],
      frame: [],
    });
    expect(odd).not.toContain("plain.test");
    expect(odd).not.toContain("script-src *");
    // The desktop routes exact names only, so no platform's policy names a wildcard.
    expect(odd).not.toContain("wild.test");
    expect(odd).toContain("connect-src wss://live.test");
    // Strict: the same page, forms only, and no network at all.
    const strict = connectorAppPagePolicy(undefined);
    expect(strict).toBe(
      CANVAS_DESIGN_PAGE_POLICY.replace(
        "sandbox allow-scripts;",
        "sandbox allow-scripts allow-forms;",
      ),
    );
    expect(strict).not.toContain("weather.test");
    expect(canvasDesignPageHeaders("text/html", undefined, strict)["content-security-policy"]).toBe(
      strict,
    );
  });

  it("a result holding </script> cannot end the data island", () => {
    const hostile =
      '{"content":[{"type":"text","text":"</script><script>alert(1)</script>\u2028<!--"}]}';
    const { html } = renderConnectorAppPage(app({ resultJson: hostile }));
    const start = html.indexOf(`id="${CONNECTOR_APP_DATA_ISLAND_ID}">`);
    const end = html.indexOf("</script>", start);
    const body = html.slice(start, end);
    expect(body).not.toContain("<");
    expect(body).not.toContain("\u2028");
    expect(island(html)).toMatchObject({ resultJson: hostile });
  });
});
