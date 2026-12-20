import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeCanvasBlockId, decodeCanvasDefinition } from "@octant/contracts/canvas";
import {
  CANVAS_PREVIEW_BROWSER_ARGS,
  CANVAS_PREVIEW_ORIGIN,
  canvasExportSheetsPage,
  canvasPreviewAssetPath,
  canvasPreviewDesignPageIndex,
  canvasPreviewPageWithInput,
  createPlaywrightCanvasPreviewRenderer,
  standaloneHtmlPreviewDocument,
} from "./canvasPreviewRenderer";

const root = "/srv/octant/web/dist/canvas-preview";

describe("canvas preview requests", () => {
  it("answers a request for one of the preview page's own built files", () => {
    expect(canvasPreviewAssetPath(`${CANVAS_PREVIEW_ORIGIN}/assets/page-abc.js`, root)).toBe(
      `${root}/assets/page-abc.js`,
    );
  });

  it("refuses any other origin, a path out of the preview folder, and the folder itself", () => {
    expect(canvasPreviewAssetPath("https://example.com/assets/page.js", root)).toBeUndefined();
    expect(canvasPreviewAssetPath("http://127.0.0.1:4100/api/canvas", root)).toBeUndefined();
    // The URL parser folds a dot segment away before the path is read, so it
    // can only ever land inside the folder.
    expect(canvasPreviewAssetPath(`${CANVAS_PREVIEW_ORIGIN}/%2e%2e/index.html`, root)).toBe(
      `${root}/index.html`,
    );
    expect(
      canvasPreviewAssetPath(`${CANVAS_PREVIEW_ORIGIN}/assets/%2e%2e%2f%2e%2e%2fsecret`, root),
    ).toBeUndefined();
    expect(canvasPreviewAssetPath(`${CANVAS_PREVIEW_ORIGIN}/`, root)).toBeUndefined();
    expect(canvasPreviewAssetPath("data:text/html,hi", root)).toBeUndefined();
  });
});

describe("a running design's page in the preview", () => {
  it("is answered only at its position under the preview origin", () => {
    expect(canvasPreviewDesignPageIndex(`${CANVAS_PREVIEW_ORIGIN}/design-page/0`)).toBe(0);
    expect(canvasPreviewDesignPageIndex(`${CANVAS_PREVIEW_ORIGIN}/design-page/12`)).toBe(12);
    for (const url of [
      "http://example.test/design-page/0",
      `${CANVAS_PREVIEW_ORIGIN}/design-page/`,
      `${CANVAS_PREVIEW_ORIGIN}/design-page/0?ticket=x`,
      `${CANVAS_PREVIEW_ORIGIN}/design-page/../canvas-preview.html`,
      `${CANVAS_PREVIEW_ORIGIN}/design-page/1e3`,
      "not a url",
    ]) {
      expect(canvasPreviewDesignPageIndex(url), url).toBeUndefined();
    }
  });

  it("starts the preview browser with no route out for what interception cannot see", () => {
    expect(CANVAS_PREVIEW_BROWSER_ARGS).toEqual([
      "--proxy-server=socks5://127.0.0.1:1",
      "--proxy-bypass-list=<-loopback>",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    ]);
  });
});

const definition = decodeCanvasDefinition({
  schemaVersion: 1,
  title: "</script><script>alert(1)</script>",
  provenance: {
    hostId: "host-1",
    projectId: "22222222-2222-4222-8222-222222222222",
    mode: "chat",
    threadId: "33333333-3333-4333-8333-333333333333",
    actor: { kind: "agent", actorId: "44444444-4444-4444-8444-444444444444" },
    providerInstanceId: "55555555-5555-4555-8555-555555555555",
    modelId: "model",
    createdAt: "2026-10-07T00:00:00.000Z",
  },
  sourceManifest: [],
  blocks: [],
});

describe("canvas preview page input", () => {
  it("writes the document into the page as data that cannot close its own block", () => {
    const page = canvasPreviewPageWithInput("<html><head></head><body></body></html>", {
      definition,
      theme: "dark",
      placement: "thread",
    });
    if (page === undefined) throw new Error("The page was refused.");
    const start = page.indexOf('<script type="application/json" id="canvas-preview-data">');
    const end = page.indexOf("</script>", start);
    const data = page.slice(start, end);
    expect(data).not.toContain("</");
    expect(data).not.toContain("<script>");
    const json = data.slice(data.indexOf(">") + 1);
    expect(JSON.parse(json)).toMatchObject({
      theme: "dark",
      placement: "thread",
      definition: { title: "</script><script>alert(1)</script>" },
    });
  });

  it("names the deck the page draws slides for, when it draws a deck", () => {
    const page = canvasPreviewPageWithInput("<html><head></head><body></body></html>", {
      definition,
      theme: "light",
      placement: "document",
      deckBlockId: decodeCanvasBlockId("review"),
    });
    if (page === undefined) throw new Error("The page was refused.");
    const start = page.indexOf('id="canvas-preview-data">') + 'id="canvas-preview-data">'.length;
    const json = page.slice(start, page.indexOf("</script>", start));
    expect(JSON.parse(json)).toMatchObject({ deckBlockId: "review" });
  });

  it("refuses a page without a head", () => {
    expect(
      canvasPreviewPageWithInput("<body></body>", {
        definition,
        theme: "light",
        placement: "document",
      }),
    ).toBeUndefined();
  });

  it("says a build without the preview page has no renderer, before starting a browser", async () => {
    const emptyAssets = await mkdtemp(join(tmpdir(), "octant-canvas-preview-"));
    try {
      const renderer = createPlaywrightCanvasPreviewRenderer({
        webAssetsPath: emptyAssets,
        executableCandidates: ["/nonexistent/chromium"],
        executable: async () => true,
      });
      await expect(
        renderer.render({ definition, width: 400, theme: "light", placement: "document" }),
      ).resolves.toEqual({ kind: "unavailable", reason: "no-renderer" });
    } finally {
      await rm(emptyAssets, { recursive: true, force: true });
    }
  });

  it("reports a browser that will not start as a failed look instead of throwing", async () => {
    const assets = await mkdtemp(join(tmpdir(), "octant-canvas-preview-"));
    try {
      await mkdir(join(assets, "canvas-preview"));
      await writeFile(
        join(assets, "canvas-preview", "canvas-preview.html"),
        "<html><head></head><body></body></html>",
      );
      const renderer = createPlaywrightCanvasPreviewRenderer({
        webAssetsPath: assets,
        executableCandidates: ["/nonexistent/chromium"],
        executable: async () => true,
        launch: async () => {
          throw new Error("Chromium refused to start.");
        },
      });
      await expect(
        renderer.render({ definition, width: 400, theme: "light", placement: "document" }),
      ).resolves.toEqual({ kind: "unavailable", reason: "failed" });
    } finally {
      await rm(assets, { recursive: true, force: true });
    }
  });
});

describe("picture export of a design", () => {
  const frames = [
    { page: "<p>a</p>", sandbox: "" as const, width: 390, height: 844 },
    { page: "<p>b</p>", sandbox: "" as const, width: 390, height: 844 },
  ];

  /** A browser whose pages record what they are asked to do. */
  function recordingBrowser(log: string[]) {
    let tabs = 0;
    const newPage = async () => {
      const id = `tab${String(tabs)}`;
      tabs += 1;
      log.push(`open ${id}`);
      return {
        goto: async () => undefined,
        evaluate: async () => undefined,
        waitForTimeout: async () => undefined,
        locator: () => ({
          nth: (index: number) => ({
            screenshot: async () => {
              log.push(`${id} screenshot ${String(index)}`);
              return new Uint8Array([index]);
            },
          }),
        }),
        setContent: async (html: string) => {
          log.push(`${id} setContent ${html.includes("<iframe") ? "frames" : "images"}`);
        },
        pdf: async () => {
          log.push(`${id} pdf`);
          return new Uint8Array([37]);
        },
      };
    };
    return {
      newContext: async (options: { deviceScaleFactor?: number }) => {
        log.push(`scale ${String(options.deviceScaleFactor)}`);
        return { route: async () => undefined, newPage, close: async () => undefined };
      },
      close: async () => undefined,
    };
  }

  async function exportAs(format: "png" | "pdf", log: string[]) {
    const assets = await mkdtemp(join(tmpdir(), "octant-canvas-export-"));
    try {
      const renderer = createPlaywrightCanvasPreviewRenderer({
        webAssetsPath: assets,
        executableCandidates: ["/nonexistent/chromium"],
        executable: async () => true,
        // The fake carries only the calls an export makes.
        launch: async () => recordingBrowser(log) as never,
      });
      return await renderer.renderPictures({
        format,
        theme: "light",
        subject: { kind: "frames", frames },
      });
    } finally {
      await rm(assets, { recursive: true, force: true });
    }
  }

  it("prints a PDF from a page of the frames' pictures instead of from the live frames", async () => {
    const log: string[] = [];
    await expect(exportAs("pdf", log)).resolves.toEqual({
      kind: "rendered",
      files: [new Uint8Array([37])],
    });
    expect(log).toEqual([
      "scale 2",
      "open tab0",
      "tab0 screenshot 0",
      "tab0 screenshot 1",
      "open tab1",
      "tab1 setContent images",
      "tab1 pdf",
    ]);
  });

  it("keeps PNG export a picture per frame at the screen's scale", async () => {
    const log: string[] = [];
    await expect(exportAs("png", log)).resolves.toEqual({
      kind: "rendered",
      files: [new Uint8Array([0]), new Uint8Array([1])],
    });
    expect(log[0]).toBe("scale 1");
    expect(log.some((entry) => entry.includes("pdf"))).toBe(false);
  });

  describe("a deck's slides", () => {
    /** A preview page that says it is ready and holds two slides. */
    function slidesBrowser(log: string[], printsAsDrawn: ReadonlyArray<boolean>) {
      const tab = {
        goto: async () => undefined,
        waitForSelector: async () => undefined,
        getAttribute: async () => "ready",
        waitForFunction: async (_check: unknown, selector: unknown) => {
          log.push(`settle ${String(selector)}`);
        },
        waitForTimeout: async () => undefined,
        evaluate: async (fn: { readonly name: string }, arg: unknown) => {
          if (fn.name === "readSlidesPrintAsDrawn") {
            log.push("read print");
            return printsAsDrawn;
          }
          const placed = arg as { readonly slides: ReadonlyArray<string | null> };
          log.push(
            `place ${placed.slides.map((slide) => (slide === null ? "drawn" : "picture")).join(" ")}`,
          );
          return undefined;
        },
        locator: (selector: string) => ({
          count: async () => 2,
          nth: (index: number) => ({
            screenshot: async () => {
              log.push(`screenshot ${selector} ${String(index)}`);
              return new Uint8Array([index]);
            },
          }),
        }),
        pdf: async (options: { readonly preferCSSPageSize?: boolean }) => {
          log.push(`pdf ${String(options.preferCSSPageSize)}`);
          return new Uint8Array([37]);
        },
      };
      return {
        newContext: async (options: { viewport: { width: number; height: number } }) => {
          log.push(`viewport ${String(options.viewport.width)}x${String(options.viewport.height)}`);
          return {
            route: async () => undefined,
            newPage: async () => tab,
            close: async () => undefined,
          };
        },
        close: async () => undefined,
      };
    }

    async function exportSlides(
      format: "png" | "pdf",
      log: string[],
      printsAsDrawn: ReadonlyArray<boolean> = [],
    ) {
      const assets = await mkdtemp(join(tmpdir(), "octant-canvas-export-"));
      try {
        await mkdir(join(assets, "canvas-preview"));
        await writeFile(
          join(assets, "canvas-preview", "canvas-preview.html"),
          "<html><head></head><body></body></html>",
        );
        const renderer = createPlaywrightCanvasPreviewRenderer({
          webAssetsPath: assets,
          executableCandidates: ["/nonexistent/chromium"],
          executable: async () => true,
          launch: async () => slidesBrowser(log, printsAsDrawn) as never,
        });
        return await renderer.renderPictures({
          format,
          theme: "light",
          subject: { kind: "slides", definition, deckBlockId: decodeCanvasBlockId("review") },
        });
      } finally {
        await rm(assets, { recursive: true, force: true });
      }
    }

    it("cuts a 1920 by 1080 picture of each slide once the frames have settled", async () => {
      const log: string[] = [];
      await expect(exportSlides("png", log)).resolves.toEqual({
        kind: "rendered",
        files: [new Uint8Array([0]), new Uint8Array([1])],
      });
      expect(log).toEqual([
        "viewport 1920x1080",
        "settle .canvas-deck-print__slide",
        "screenshot .canvas-deck-print__slide 0",
        "screenshot .canvas-deck-print__slide 1",
      ]);
    });

    it("prints the slides as one page each, a picture only where print would not keep the slide", async () => {
      const log: string[] = [];
      await expect(exportSlides("pdf", log, [true, false])).resolves.toEqual({
        kind: "rendered",
        files: [new Uint8Array([37])],
      });
      expect(log).toEqual([
        "viewport 1920x1080",
        "settle .canvas-deck-print__slide",
        "read print",
        "screenshot .canvas-deck-print__slide 1",
        "place drawn picture",
        "pdf true",
      ]);
    });
  });

  it("holds each frame's picture inline, with no frame and no way to load anything", () => {
    const page = canvasExportSheetsPage(frames, [new Uint8Array([1, 2]), new Uint8Array([3])]);
    expect(page).not.toContain("<iframe");
    expect(page).toContain("data:image/png;base64,AQI=");
    expect(page).toContain("img-src data:");
    expect(page).not.toContain("frame-src");
    expect(canvasExportSheetsPage(frames)).toContain("<iframe");
  });

  it("injects workspace theme tokens, semantic aliases, and the 8px html gutter ahead of author styles for standalone HTML previews", () => {
    const dark = standaloneHtmlPreviewDocument(
      "<!doctype html><html><head><style>body { color: var(--foreground); }</style></head><body><div class='card'>Audit</div></body></html>",
      "dark",
    );
    expect(dark).toContain("color-scheme: dark;");
    expect(dark).toContain("--background: var(--oct-bg);");
    expect(dark).toContain("--card: var(--oct-surface);");
    expect(dark).toContain("padding: 8px;");
    expect(dark.indexOf("--background: var(--oct-bg);")).toBeLessThan(
      dark.indexOf("body { color: var(--foreground); }"),
    );

    const light = standaloneHtmlPreviewDocument("<div>Compact</div>", "light");
    expect(light).toContain("color-scheme: light;");
    expect(light).toContain("--foreground: var(--oct-fg);");
    expect(light).toContain("<div>Compact</div>");
  });
});
