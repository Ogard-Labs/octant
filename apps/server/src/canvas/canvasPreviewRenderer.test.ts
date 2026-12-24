import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlockId,
  decodeCanvasDefinition,
} from "@octant/contracts/canvas";
import {
  CANVAS_PICTURE_DRAWING_DEADLINE_MS,
  CANVAS_PICTURE_DRAWINGS_WAITING,
  CANVAS_PREVIEW_BROWSER_ARGS,
  CANVAS_PREVIEW_ORIGIN,
  canvasExportPrintSheetsPage,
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

describe("a preview's watch on running designs under Reduce motion", () => {
  /**
   * A preview page that says it is ready and drew three running designs,
   * and a page of each design's own that moves as its name says: `orbit`
   * keeps a CSS animation, `clock` repaints by script, `calm` holds still.
   * The page at `silent`, if named, never answers what still runs.
   */
  function watchedBrowser(log: string[], silent?: number) {
    const hosts = ["orbit", "clock", "calm"].map((blockId) => ({
      getAttribute: async () => blockId,
      locator: () => ({ elementHandles: async () => [] }),
    }));
    const preview = {
      goto: async () => undefined,
      waitForSelector: async () => undefined,
      getAttribute: async (_selector: string, name: string) =>
        name === "data-canvas-preview" ? "ready" : null,
      waitForTimeout: async () => undefined,
      // The designs' frames are drawn and loaded already.
      frames: () => [],
      locator: (selector: string) =>
        selector === ".canvas-preview-page"
          ? { boundingBox: async () => ({ x: 0, y: 0, width: 400, height: 300 }) }
          : { all: async () => hosts, count: async () => 0 },
      screenshot: async () => new Uint8Array([9]),
    };
    let opened = 0;
    const probe = () => {
      let position = -1;
      let pictures = 0;
      return {
        emulateMedia: async (options: { readonly reducedMotion?: string }) => {
          log.push(`emulate ${String(options.reducedMotion)}`);
        },
        goto: async (url: string) => {
          position = canvasPreviewDesignPageIndex(url) ?? -1;
          log.push(`open page ${String(position)}`);
        },
        waitForTimeout: async () => undefined,
        screenshot: async () => {
          pictures += 1;
          return Buffer.from([position === 2 ? pictures : 1]);
        },
        evaluate: () => {
          log.push(`ask page ${String(position)}`);
          return position === silent
            ? new Promise<never>(() => undefined)
            : Promise.resolve(position === 0 ? ["spin", 42, "", "  "] : []);
        },
        close: async () => {
          log.push(`close page ${String(position)}`);
        },
      };
    };
    return {
      newContext: async () => ({
        route: async () => undefined,
        newPage: async () => {
          opened += 1;
          return opened === 1 ? preview : probe();
        },
        close: async () => {
          log.push("close context");
        },
      }),
      close: async () => {
        log.push("close browser");
      },
    };
  }

  it("names what still moves in each design, watching each design's first page once", async () => {
    const assets = await mkdtemp(join(tmpdir(), "octant-canvas-preview-"));
    const log: string[] = [];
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
        launch: async () => watchedBrowser(log) as never,
      });
      const outcome = await renderer.render({
        definition,
        width: 400,
        theme: "light",
        placement: "document",
        designPages: [
          { blockId: "orbit", html: "<p>orbit</p>" },
          { blockId: "orbit", frameId: "second", html: "<p>orbit again</p>" },
          { blockId: "clock", html: "<p>clock</p>" },
          { blockId: "calm", html: "<p>calm</p>" },
        ],
      });
      if (outcome.kind !== "rendered") throw new Error("expected a picture");
      const motion = Object.fromEntries(
        outcome.designs.map((design) => [design.blockId, design.reducedMotion]),
      );
      expect(motion).toEqual({
        orbit: { animations: ["spin"], repaints: false },
        clock: { animations: [], repaints: true },
        calm: undefined,
      });
      // Each design's first page is opened once, with Reduce motion on.
      expect(log.filter((line) => line.startsWith("open page")).toSorted()).toEqual([
        "open page 0",
        "open page 2",
        "open page 3",
      ]);
      expect(log.filter((line) => line.startsWith("emulate"))).toEqual([
        "emulate reduce",
        "emulate reduce",
        "emulate reduce",
      ]);
    } finally {
      await rm(assets, { recursive: true, force: true });
    }
  });

  it("leaves out a design whose page never answers, and still closes the browser", async () => {
    const assets = await mkdtemp(join(tmpdir(), "octant-canvas-preview-"));
    const log: string[] = [];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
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
        // `orbit`'s page is busy in its own script and never answers.
        launch: async () => watchedBrowser(log, 0) as never,
      });
      const rendering = renderer.render({
        definition,
        width: 400,
        theme: "light",
        placement: "document",
        designPages: [
          { blockId: "orbit", html: "<p>orbit</p>" },
          { blockId: "orbit", frameId: "second", html: "<p>orbit again</p>" },
          { blockId: "clock", html: "<p>clock</p>" },
          { blockId: "calm", html: "<p>calm</p>" },
        ],
      });
      await vi.waitFor(() => expect(log).toContain("ask page 0"));
      await vi.advanceTimersByTimeAsync(2_000);
      const outcome = await rendering;
      if (outcome.kind !== "rendered") throw new Error("expected a picture");
      const motion = Object.fromEntries(
        outcome.designs.map((design) => [design.blockId, design.reducedMotion]),
      );
      expect(motion).toEqual({
        orbit: undefined,
        clock: { animations: [], repaints: true },
        calm: undefined,
      });
      expect(log).toContain("close page 0");
      expect(log.slice(-2)).toEqual(["close context", "close browser"]);
    } finally {
      vi.useRealTimers();
      await rm(assets, { recursive: true, force: true });
    }
  });
});

describe("picture drawings", () => {
  it("draws one request at a time, lets a few wait in turn, and refuses one past them as busy", async () => {
    const waiting: Array<() => void> = [];
    let drawing = 0;
    let mostAtOnce = 0;
    const ready = Promise.withResolvers<boolean>();
    const renderer = createPlaywrightCanvasPreviewRenderer({
      webAssetsPath: "/nonexistent/web/dist",
      executableCandidates: ["/nonexistent/chromium"],
      executable: () => ready.promise,
      // Each drawing holds its browser until the test lets it go, then fails.
      launch: async () => {
        drawing += 1;
        mostAtOnce = Math.max(mostAtOnce, drawing);
        await new Promise<void>((resolve) => waiting.push(resolve));
        drawing -= 1;
        throw new Error("Let go by the test.");
      },
    });
    const ask = () =>
      renderer.renderPictures({
        format: "png",
        theme: "light",
        subject: {
          kind: "frames",
          frames: [{ page: "<p>a</p>", sandbox: "", width: 10, height: 10 }],
        },
      });
    const asked = Array.from({ length: CANVAS_PICTURE_DRAWINGS_WAITING + 1 }, ask);
    // The queue is bounded even before the browser has finished installing.
    await expect(ask()).resolves.toEqual({ kind: "unavailable", reason: "busy" });
    ready.resolve(true);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    // One drawing runs and the rest wait for it, so one more is refused at once.
    await expect(ask()).resolves.toEqual({ kind: "unavailable", reason: "busy" });
    for (let turn = 1; turn <= asked.length; turn += 1) {
      await vi.waitFor(() => expect(waiting).toHaveLength(turn));
      waiting[turn - 1]?.();
    }
    for (const outcome of await Promise.all(asked)) {
      expect(outcome).toEqual({ kind: "unavailable", reason: "failed" });
    }
    expect(mostAtOnce).toBe(1);
    // With none waiting, the next is drawn rather than refused.
    const next = ask();
    await vi.waitFor(() => expect(waiting).toHaveLength(asked.length + 1));
    waiting.at(-1)?.();
    await expect(next).resolves.toEqual({ kind: "unavailable", reason: "failed" });
  });

  it("closes a drawing's browser at its deadline, answers timed out, and gives the next its turn", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let launches = 0;
      let contextsAsked = 0;
      const closed: number[] = [];
      const renderer = createPlaywrightCanvasPreviewRenderer({
        webAssetsPath: "/nonexistent/web/dist",
        executableCandidates: ["/nonexistent/chromium"],
        executable: async () => true,
        // The first browser never gets its page open; the next fails at once.
        launch: async () => {
          launches += 1;
          const id = launches;
          if (id > 1) throw new Error("Refused by the test.");
          return {
            newContext: () => {
              contextsAsked += 1;
              return new Promise<never>(() => undefined);
            },
            close: async () => {
              closed.push(id);
            },
          } as never;
        },
      });
      const ask = () =>
        renderer.renderPictures({
          format: "png",
          theme: "light",
          subject: {
            kind: "frames",
            frames: [{ page: "<p>a</p>", sandbox: "", width: 10, height: 10 }],
          },
        });
      const stuck = ask();
      const next = ask();
      await vi.waitFor(() => expect(contextsAsked).toBe(1));
      await vi.advanceTimersByTimeAsync(CANVAS_PICTURE_DRAWING_DEADLINE_MS);
      await expect(stuck).resolves.toEqual({ kind: "unavailable", reason: "timed-out" });
      // Its browser was closed before the turn passed on.
      expect(closed).toEqual([1]);
      await expect(next).resolves.toEqual({ kind: "unavailable", reason: "failed" });
      expect(launches).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("picture export of a design", () => {
  const frames = [
    { page: "<p>a</p>", sandbox: "" as const, width: 390, height: 844 },
    { page: "<p>b</p>", sandbox: "" as const, width: 390, height: 844 },
  ];

  /** A browser whose pages record what they are asked to do. */
  function recordingBrowser(log: string[], printsAsDrawn: ReadonlyArray<boolean> = []) {
    let tabs = 0;
    const newPage = async () => {
      const id = `tab${String(tabs)}`;
      tabs += 1;
      log.push(`open ${id}`);
      return {
        goto: async () => undefined,
        waitForFunction: async (_check: unknown, selector: unknown) => {
          log.push(`${id} settle ${String(selector)}`);
        },
        evaluate: async (fn: { readonly name: string }, arg: unknown) => {
          if (fn.name === "readSlidesPrintAsDrawn") {
            log.push(`${id} read print`);
            return printsAsDrawn;
          }
          if (fn.name === "placeDeckPrintPictures") {
            const placed = arg as { readonly slides: ReadonlyArray<string | null> };
            log.push(
              `${id} place ${placed.slides.map((slide) => (slide === null ? "drawn" : "picture")).join(" ")}`,
            );
          }
          return undefined;
        },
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

  async function exportAs(
    format: "png" | "pdf",
    log: string[],
    printsAsDrawn: ReadonlyArray<boolean> = [],
  ) {
    const assets = await mkdtemp(join(tmpdir(), "octant-canvas-export-"));
    try {
      const renderer = createPlaywrightCanvasPreviewRenderer({
        webAssetsPath: assets,
        executableCandidates: ["/nonexistent/chromium"],
        executable: async () => true,
        // The fake carries only the calls an export makes.
        launch: async () => recordingBrowser(log, printsAsDrawn) as never,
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

  it("prints a frame print keeps as drawn from the page itself, and only the others as pictures", async () => {
    const log: string[] = [];
    await expect(exportAs("pdf", log, [true, false])).resolves.toEqual({
      kind: "rendered",
      files: [new Uint8Array([37])],
    });
    expect(log).toEqual([
      "scale 2",
      "open tab0",
      "tab0 settle .octant-sheet",
      "tab0 read print",
      "tab0 screenshot 1",
      "tab0 place drawn picture",
      "tab0 pdf",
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

    it("counts a running slide's settle from when its page has loaded, not from when the deck is ready", async () => {
      const log: string[] = [];
      let load: () => void = () => undefined;
      const runningPage = {
        url: () => `${CANVAS_PREVIEW_ORIGIN}/design-page/0`,
        // The page loads late, after the deck around it said it was ready.
        waitForLoadState: async () => {
          log.push("wait for the running page");
          await new Promise<void>((resolve) => {
            load = resolve;
          });
          log.push("running page loaded");
        },
      };
      const tab = {
        goto: async () => undefined,
        waitForSelector: async () => undefined,
        getAttribute: async () => "ready",
        frames: () => [{ url: () => `${CANVAS_PREVIEW_ORIGIN}/canvas-preview.html` }, runningPage],
        waitForTimeout: async (ms: number) => {
          log.push(`settle ${String(ms)}`);
        },
        waitForFunction: async () => {
          log.push("frames settled");
        },
        locator: (selector: string) => ({
          count: async () => 1,
          nth: () => ({
            screenshot: async () => {
              log.push(`screenshot ${selector}`);
              return new Uint8Array([1]);
            },
          }),
        }),
      };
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
          launch: async () =>
            ({
              newContext: async () => ({
                route: async () => undefined,
                newPage: async () => tab,
                close: async () => undefined,
              }),
              close: async () => undefined,
            }) as never,
        });
        const drawing = renderer.renderPictures({
          format: "png",
          theme: "light",
          subject: {
            kind: "slides",
            definition,
            deckBlockId: decodeCanvasBlockId("review"),
            designPages: [{ blockId: "orbit", html: "<p>orbit</p>" }],
          },
        });
        await vi.waitFor(() => expect(log).toContain("wait for the running page"));
        // Until the page has loaded its settle has not begun, and nothing is cut.
        expect(log).toEqual(["wait for the running page"]);
        load();
        await expect(drawing).resolves.toMatchObject({ kind: "rendered" });
        expect(log).toEqual([
          "wait for the running page",
          "running page loaded",
          "settle 800",
          "frames settled",
          "screenshot .canvas-deck-print__slide",
        ]);
      } finally {
        await rm(assets, { recursive: true, force: true });
      }
    });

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

  it("writes a frame that runs nothing into its sheet for print, same-origin and still scriptless", () => {
    const exported =
      '<!doctype html><html><head><meta charset="utf-8"><title>"a" & b</title></head><body><p>a</p></body></html>';
    const page = canvasExportPrintSheetsPage([
      { page: exported, sandbox: "", width: 390, height: 844 },
      { page: "<p>b</p>", sandbox: "allow-scripts", width: 390, height: 844 },
    ]);
    expect(page).toContain('<iframe sandbox="allow-same-origin" srcdoc="');
    // The frame's colours are exact ahead of its own rules, and its quotes
    // cannot end the attribute.
    expect(page).toContain(
      "<meta charset=&quot;utf-8&quot;><style>:root { print-color-adjust: exact; -webkit-print-color-adjust: exact; }</style><title>&quot;a&quot; &amp; b</title>",
    );
    expect(page).not.toContain('<title>"a"');
    // A running frame stays the served page, sandboxed to its scripts.
    expect(page).toContain('<iframe sandbox="allow-scripts" src="/design-page/1"');
    expect(page).not.toContain("allow-scripts allow-same-origin");
    expect(page).toContain("img-src data:; font-src data:; frame-src 'self'");
    expect(page).not.toContain("script-src");
    expect(page).toContain("print-color-adjust: exact");
  });

  it("serves each frame on the picture sheets page, which loads nothing else", () => {
    const page = canvasExportSheetsPage(frames);
    expect(page).toContain('<iframe sandbox="" src="/design-page/1"');
    expect(page).toContain("default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'");
    expect(page).not.toContain("img-src");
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

describe("PDF export of a Canvas without a page setup", () => {
  const provenance = {
    hostId: "host-1",
    projectId: "22222222-2222-4222-8222-222222222222",
    mode: "chat",
    threadId: "33333333-3333-4333-8333-333333333333",
    actor: { kind: "agent", actorId: "44444444-4444-4444-8444-444444444444" },
    providerInstanceId: "55555555-5555-4555-8555-555555555555",
    modelId: "model",
    createdAt: "2026-10-07T00:00:00.000Z",
  };

  function canvas(blocks: ReadonlyArray<Record<string, unknown>>) {
    return decodeCanvasDefinition({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Orders",
      provenance,
      sourceManifest: [],
      blocks: blocks.map((block) => ({ schemaVersion: CANVAS_SCHEMA_VERSION, ...block })),
    });
  }

  /** A browser that draws the preview page this tall and records how it prints. */
  function printingBrowser(log: string[], drawnHeight: number) {
    const page = {
      goto: async () => undefined,
      waitForSelector: async () => undefined,
      waitForTimeout: async () => undefined,
      getAttribute: async () => "ready",
      locator: () => ({
        boundingBox: async () => ({ x: 0, y: 0, width: 1031, height: drawnHeight }),
      }),
      evaluate: async (_draw: unknown, argument: unknown) => {
        log.push(`fit ${JSON.stringify(argument)}`);
      },
      pdf: async (options: Record<string, unknown>) => {
        log.push(`pdf ${JSON.stringify(options)}`);
        return new Uint8Array([37]);
      },
    };
    return {
      newContext: async (options: { readonly viewport: { readonly width: number } }) => {
        log.push(`viewport ${String(options.viewport.width)}`);
        return {
          route: async () => undefined,
          newPage: async () => page,
          close: async () => undefined,
        };
      },
      close: async () => undefined,
    };
  }

  async function printPdf(blocks: ReadonlyArray<Record<string, unknown>>, drawnHeight = 300) {
    const assets = await mkdtemp(join(tmpdir(), "octant-canvas-pdf-"));
    const log: string[] = [];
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
        // The fake carries only the calls a PDF export makes.
        launch: async () => printingBrowser(log, drawnHeight) as never,
      });
      const outcome = await renderer.renderPictures({
        format: "pdf",
        theme: "light",
        subject: { kind: "document", definition: canvas(blocks) },
      });
      expect(outcome).toEqual({ kind: "rendered", files: [new Uint8Array([37])] });
      return log;
    } finally {
      await rm(assets, { recursive: true, force: true });
    }
  }

  it("flows a document over upright pages at the width inside their margins", async () => {
    const log = await printPdf([{ blockId: "words", kind: "rich-text", text: "A paragraph." }]);
    expect(log[0]).toBe("viewport 700");
    expect(log.some((entry) => entry.startsWith("fit"))).toBe(false);
    const printed = log.find((entry) => entry.startsWith("pdf ")) ?? "";
    expect(JSON.parse(printed.slice(4))).toMatchObject({ format: "A4", landscape: false });
  });

  it("prints a dashboard on one landscape page, shrunk to fit when it is taller", async () => {
    const log = await printPdf(
      [
        { blockId: "board", kind: "dashboard", title: "Orders", cells: [{ blockId: "tile" }] },
        { blockId: "tile", kind: "metric", label: "Orders", value: 4 },
      ],
      1404,
    );
    expect(log[0]).toBe("viewport 1031");
    expect(log).toContain('fit {"width":1031,"zoom":0.5}');
    const printed = log.find((entry) => entry.startsWith("pdf ")) ?? "";
    expect(JSON.parse(printed.slice(4))).toMatchObject({
      format: "A4",
      landscape: true,
      pageRanges: "1",
    });
  });

  it("asks the page to draw a sheet for paper only when it prints", () => {
    const sheet = canvas([]);
    const paper = canvasPreviewPageWithInput("<html><head></head><body></body></html>", {
      definition: sheet,
      theme: "light",
      placement: "document",
      paper: true,
    });
    expect(paper).toContain('"paper":true');
    const screen = canvasPreviewPageWithInput("<html><head></head><body></body></html>", {
      definition: sheet,
      theme: "light",
      placement: "document",
    });
    expect(screen).not.toContain('"paper"');
  });
});
