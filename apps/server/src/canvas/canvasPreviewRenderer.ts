import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright-core";
import type {
  CanvasBlockId,
  CanvasDefinition,
  CanvasDesignAssetResolution,
  CanvasDesignFontFaceResolution,
} from "@octant/contracts/canvas";
import {
  CANVAS_DECK_SLIDE_SIZE,
  defaultWorkspaceFrameTheme,
  renderWorkspaceThemeStyleTags,
} from "@octant/domain";
import { canvasPageContentWidthPx } from "@octant/domain/canvas-document-policy";
import {
  canvasPdfContentWidth,
  canvasPdfLayout,
  canvasPdfOnePageFit,
  type CanvasPdfLayout,
} from "@octant/domain/canvas-pdf-layout";
import { DEFAULT_BROWSER_EXECUTABLE_CANDIDATES } from "../browser/playwrightBrowserRuntime";
import {
  CANVAS_DECK_PRINT_SLIDE_SELECTOR,
  deckPrintFramesSettled,
  placeDeckPrintPictures,
  readSlidesPrintAsDrawn,
} from "./canvasDeckPrint";
import { CANVAS_DESIGN_PAGE_POLICY, canvasDesignPageHeaders } from "./canvasDesignPage";
import {
  boundedAnimationNames,
  readPreviewDesignFrames,
  readRunningAnimations,
  type CanvasPreviewDesignReading,
  type CanvasPreviewMotion,
} from "./canvasPreviewFrames";

/**
 * Screenshotting a Canvas the way a person sees it.
 *
 * The host's headless Chromium loads the web app's own Canvas preview page —
 * the same renderer and stylesheet the thread draws a Canvas with, built into
 * the web assets — and the screenshot is taken once that page says the drawing
 * has settled. The document reaches the page as inert JSON written into the
 * page by the host.
 *
 * The page reaches nothing. Every request is intercepted: a file under the
 * preview page's own built folder is answered from disk, a running design's
 * page the host built is answered from memory, and every other request is
 * aborted, so nothing leaves the process. The page has no address for the
 * host's server and holds no credential, and its own content security policy
 * forbids connections as well.
 *
 * A running design's script runs here, in a frame sandboxed to scripts alone
 * under the same page policy a reader's frame gets. Request interception does
 * not see WebRTC, so the browser is also started with no route out: every
 * connection is sent to a proxy that does not exist, names never resolve, and
 * WebRTC may not use UDP outside that proxy.
 *
 * The executable is found the same way the browser runtime and the Canvas
 * browser smoke find one: the same candidate list, the same X_OK check. No
 * second browser and no second renderer is introduced.
 */
export interface CanvasPreviewRenderRequest {
  readonly definition: CanvasDefinition;
  /** The drawn width in CSS pixels. */
  readonly width: number;
  readonly theme: "light" | "dark";
  /** `thread` draws the Canvas as it sits inline in a thread, without its title. */
  readonly placement: "document" | "thread";
  /**
   * Each design's images, already resolved by the host under the thread's
   * authority, so the picture shows what a reader sees. The page inlines
   * them; it still requests nothing.
   */
  readonly designAssets?: ReadonlyArray<CanvasPreviewDesignAssets>;
  /**
   * Each running design's page, built by the host as the page route builds
   * it. The preview page loads them in frames so a prototype runs, and its
   * bridge reports its errors, before the picture is taken.
   */
  readonly designPages?: ReadonlyArray<CanvasPreviewDesignPage>;
  /**
   * The faces the Canvas's look declares, resolved by the host, so typed
   * blocks draw in them. The page adds them from these bytes and requests
   * nothing.
   */
  readonly lookFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
}

export interface CanvasPreviewDesignPage {
  readonly blockId: string;
  /** The frame the page starts at, where a deck shows one frame of a running design. */
  readonly frameId?: string;
  readonly html: string;
}

export interface CanvasPreviewDesignAssets {
  readonly blockId: string;
  readonly assets: ReadonlyArray<CanvasDesignAssetResolution>;
  readonly resolvedFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
}

export type CanvasPreviewRenderOutcome =
  | {
      readonly kind: "rendered";
      readonly png: Uint8Array;
      readonly height: number;
      /** What the browser measured in each design it drew. */
      readonly designs: ReadonlyArray<CanvasPreviewDesignReading>;
    }
  | {
      readonly kind: "unavailable";
      /**
       * `no-browser`: no Chromium the host may drive. `no-renderer`: the web
       * assets carry no preview page, as in a development checkout that has not
       * built the web app. `failed`: the page did not settle or the screenshot
       * failed.
       */
      readonly reason: "no-browser" | "no-renderer" | "failed";
    };

export interface PreviewAsset {
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

export type StandaloneHtmlPreviewOutcome =
  | { readonly kind: "measured"; readonly renderedText: string }
  | {
      readonly kind: "rendered";
      readonly png: Uint8Array;
      readonly height: number;
      readonly consoleOutput: ReadonlyArray<string>;
      /** Reported when the rendered page overflows the requested viewport width. */
      readonly overflowWidth?: number;
    }
  | { readonly kind: "unavailable"; readonly reason: "no-browser" | "failed" };

export interface CanvasPreviewRenderer {
  /** Whether a Chromium executable the host may drive was found. */
  available(): Promise<boolean>;
  render(request: CanvasPreviewRenderRequest): Promise<CanvasPreviewRenderOutcome>;
  previewStandaloneHtml?(input: {
    readonly html: string;
    /** For publication the host supplies the actual imported, themed document. */
    readonly publishedPage?: boolean;
    readonly signal?: AbortSignal | undefined;
    readonly publicAssets?: ReadonlyMap<string, PreviewAsset>;
    readonly width: number;
    readonly appearance: "dark" | "light";
  }): Promise<StandaloneHtmlPreviewOutcome>;
}

/**
 * One frame of a design drawn as a picture: the standalone page the HTML
 * export writes for it, the sandbox that page is drawn in, and its size.
 */
export interface CanvasExportPictureFrame {
  readonly page: string;
  readonly sandbox: "" | "allow-scripts";
  readonly width: number;
  readonly height: number;
}

/**
 * What a picture export draws. A design's frames are drawn one to a sheet at
 * their own size — a PNG each, or a PDF page each. A deck's slides are drawn
 * at 1920 by 1080 — a PNG each, or a PDF page each. A Canvas with neither is
 * drawn as the preview page draws it: one tall PNG, or a PDF the browser
 * paginates.
 */
export interface CanvasExportPictureRequest {
  readonly format: "png" | "pdf";
  readonly theme: "light" | "dark";
  readonly subject:
    | { readonly kind: "frames"; readonly frames: ReadonlyArray<CanvasExportPictureFrame> }
    | {
        readonly kind: "document";
        readonly definition: CanvasDefinition;
        readonly designPages?: ReadonlyArray<CanvasPreviewDesignPage>;
        /** The images its blocks show, resolved for the version being drawn. */
        readonly designAssets?: ReadonlyArray<CanvasPreviewDesignAssets>;
        /** The faces its look declares, resolved for the version being drawn. */
        readonly lookFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
      }
    | {
        /**
         * A deck's slides, each 1920 by 1080, drawn finished by the preview
         * page from the whole Canvas, as Present draws them: a PNG each, or a
         * PDF of one 16:9 page each.
         */
        readonly kind: "slides";
        readonly definition: CanvasDefinition;
        readonly deckBlockId: CanvasBlockId;
        /**
         * The running page of each slide that shows a design that runs
         * script, so its picture is the running page's still.
         */
        readonly designPages?: ReadonlyArray<CanvasPreviewDesignPage>;
        /** The images and faces its slides show, resolved for the version being drawn. */
        readonly designAssets?: ReadonlyArray<CanvasPreviewDesignAssets>;
        /**
         * Device-size design frames the deck does not place, drawn as the
         * frames subject draws them: full sheets after the deck's slides, so
         * presenting one Canvas drops no screens it holds beside it.
         */
        readonly frames?: ReadonlyArray<CanvasExportPictureFrame>;
        /** The faces the deck's look declares, for every slide. */
        readonly lookFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
      };
}

export type CanvasExportPictureOutcome =
  | {
      readonly kind: "rendered";
      /** One PNG per frame (or one of the document), or exactly one PDF. */
      readonly files: ReadonlyArray<Uint8Array>;
    }
  | {
      readonly kind: "unavailable";
      /**
       * As a preview's, and `busy`: as many drawings as may wait for the one
       * running already wait (`CANVAS_PICTURE_DRAWINGS_WAITING`); and
       * `timed-out`: the drawing passed its deadline
       * (`CANVAS_PICTURE_DRAWING_DEADLINE_MS`) and its browser was closed.
       */
      readonly reason: "no-browser" | "no-renderer" | "failed" | "busy" | "timed-out";
    };

/** The seam a picture export reaches the browser through; a test fakes it here. */
export interface CanvasExportRenderer {
  available(): Promise<boolean>;
  renderPictures(request: CanvasExportPictureRequest): Promise<CanvasExportPictureOutcome>;
}

/** The image is never wider than this, whatever the requested width. */
export const CANVAS_PREVIEW_MAX_IMAGE_WIDTH = 1_600;
/** A taller Canvas is cut off here; the warnings still read the whole document. */
export const CANVAS_PREVIEW_MAX_IMAGE_HEIGHT = 4_096;
/** A document exported as one PNG is drawn this wide, and cut off this tall. */
export const CANVAS_EXPORT_DOCUMENT_PICTURE_WIDTH = 1_200;
export const CANVAS_EXPORT_DOCUMENT_PICTURE_MAX_HEIGHT = 16_384;
/**
 * A document exported as a PDF is laid out at the width of an A4 page inside
 * its margins, so the browser paginates the same column a reader would print.
 */
export const CANVAS_EXPORT_DOCUMENT_PDF_WIDTH = 700;
const CANVAS_EXPORT_DOCUMENT_PDF_MARGIN = "12mm";
/**
 * A design frame print would not keep as drawn is a picture in its PDF; drawn
 * at twice its size it stays crisp.
 */
const CANVAS_EXPORT_PDF_FRAME_SCALE = 2;

/**
 * The origin the preview page is loaded under. `.invalid` never resolves, so
 * even a request that escaped interception could not reach a real host.
 */
export const CANVAS_PREVIEW_ORIGIN = "http://canvas-preview.octant.invalid";
/** The preview page's folder inside the built web assets. */
export const CANVAS_PREVIEW_ASSET_FOLDER = "canvas-preview";
export const CANVAS_PREVIEW_PAGE = "canvas-preview.html";
/** The page that lays a design's frames out one to a sheet, built in memory. */
const CANVAS_EXPORT_SHEETS_PAGE = "canvas-export-sheets.html";
/** Each sheet of that page. */
const CANVAS_EXPORT_SHEET_SELECTOR = ".octant-sheet";
/** Where the preview page finds a running design's page, by its position. */
const CANVAS_PREVIEW_DESIGN_PAGE_PREFIX = "/design-page/";
/** How long the page may take to load and settle before the look is abandoned. */
const SETTLE_TIMEOUT_MS = 15_000;
/**
 * How long a running design gets to load, run its first script, and report
 * through its bridge before it is measured. An error thrown later, on a click,
 * is not seen by a preview.
 */
const RUNNING_DESIGN_SETTLE_MS = 800;
/** How often a tab is asked whether its running pages' frames have begun to load. */
const RUNNING_PAGE_POLL_MS = 50;
/**
 * How long a running design's page is watched under Reduce motion, after its
 * settle, for a picture that keeps changing.
 */
const REDUCED_MOTION_WATCH_MS = 600;
/** The running designs a preview watches under Reduce motion, at most, side by side. */
const REDUCED_MOTION_MAX_DESIGNS = 4;
/**
 * How long a watched page has to say which animations still run. A page
 * busy in its own script never answers, and is left out of the warning.
 */
const REDUCED_MOTION_ANSWER_MS = 2_000;
/**
 * Picture drawings (exports, a deck's slide pictures, a share's stills) run
 * one at a time, since each starts a browser of its own; this many more may
 * wait for it, in the order they came, and one past them is refused as busy.
 */
export const CANVAS_PICTURE_DRAWINGS_WAITING = 4;
/**
 * How long one picture drawing may hold its turn. A drawing still running
 * then has what it opened closed, gives its turn to the next, and answers
 * `timed-out`; a page that never lets its browser finish cannot hold every
 * picture on this computer behind it.
 */
export const CANVAS_PICTURE_DRAWING_DEADLINE_MS = 120_000;
/** How long a drawing past its deadline waits for what it opened to close. */
const CANVAS_PICTURE_CLOSE_WAIT_MS = 5_000;
/**
 * No route out of the preview browser. Interception already aborts every
 * request it sees; these close what it does not see. Port 1 is never a proxy,
 * so a connection sent there fails on this machine. Measured against Chrome
 * with a prototype that opened a peer connection to listeners on this
 * machine: without the WebRTC policy its STUN datagrams arrived, without the
 * loopback rule its TURN connection over TCP arrived, and with all of these
 * nothing did. The `--force-` spelling of the WebRTC switch changed nothing.
 */
export const CANVAS_PREVIEW_BROWSER_ARGS: ReadonlyArray<string> = [
  "--proxy-server=socks5://127.0.0.1:1",
  // A browser reaches this machine's own addresses without its proxy unless
  // told otherwise, and a prototype must not reach a local service either.
  "--proxy-bypass-list=<-loopback>",
  "--host-resolver-rules=MAP * ~NOTFOUND",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
];

export interface PlaywrightCanvasPreviewRendererOptions {
  /** The built web assets folder (`apps/web/dist`). */
  readonly webAssetsPath: string;
  readonly executableCandidates?: ReadonlyArray<string>;
  readonly executable?: (path: string) => Promise<boolean>;
  /** Starts the headless browser; injectable so a test can make it fail. */
  readonly launch?: (executablePath: string) => Promise<Browser>;
}

/**
 * Wraps standalone HTML for headless preview with the exact workspace theme
 * tokens, semantic visual-surface aliases, overridable 8px html gutter, and
 * thread surface backdrop that the live inline frame renders against.
 *
 * The injected base stylesheet sits ahead of the author's styles so the author
 * can override any rule while transparent root elements read against the
 * requested dark or light thread ground instead of a blank white canvas.
 */
export function standaloneHtmlPreviewDocument(html: string, appearance: "dark" | "light"): string {
  const themeStyles = [
    `<style>html, body { margin: 0; } body { display: flow-root; }</style>`,
    renderWorkspaceThemeStyleTags(defaultWorkspaceFrameTheme(appearance), {
      transparentRoot: false,
      inlineVisualGutter: true,
    }),
  ].join("");
  const headOpen = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headOpen !== null) {
    const insertAt = headOpen.index + headOpen[0].length;
    return `${html.slice(0, insertAt)}${themeStyles}${html.slice(insertAt)}`;
  }
  const htmlOpen = /<html(?:\s[^>]*)?>/i.exec(html);
  if (htmlOpen !== null) {
    const insertAt = htmlOpen.index + htmlOpen[0].length;
    return `${html.slice(0, insertAt)}<head>${themeStyles}</head>${html.slice(insertAt)}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8">${themeStyles}</head><body>${html}</body></html>`;
}

export function createPlaywrightCanvasPreviewRenderer(
  options: PlaywrightCanvasPreviewRendererOptions,
): CanvasPreviewRenderer & CanvasExportRenderer {
  const candidates =
    options.executableCandidates ??
    (process.env.OCTANT_BROWSER_EXECUTABLE === undefined
      ? DEFAULT_BROWSER_EXECUTABLE_CANDIDATES
      : [process.env.OCTANT_BROWSER_EXECUTABLE, ...DEFAULT_BROWSER_EXECUTABLE_CANDIDATES]);
  const isExecutable =
    options.executable ??
    (async (path: string) => {
      try {
        await access(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  const previewRoot = resolve(options.webAssetsPath, CANVAS_PREVIEW_ASSET_FOLDER);
  const launch =
    options.launch ??
    (async (executablePath: string) => {
      // Loaded at first render so host boot does not evaluate the browser driver.
      const { chromium } = await import("playwright-core");
      return chromium.launch({
        executablePath,
        headless: true,
        args: [...CANVAS_PREVIEW_BROWSER_ARGS],
      });
    });

  // Every picture this renderer draws passes through here, whoever asked,
  // and each holds its turn until it ends or its deadline passes.
  let drawingPicture = false;
  const waitingPictures: Array<() => void> = [];
  async function oneDrawingAtATime(
    draw: (drawing: PictureDrawing) => Promise<CanvasExportPictureOutcome>,
  ): Promise<CanvasExportPictureOutcome> {
    if (drawingPicture) {
      if (waitingPictures.length >= CANVAS_PICTURE_DRAWINGS_WAITING) {
        return { kind: "unavailable", reason: "busy" };
      }
      // The drawing that ends hands its turn straight to this one.
      await new Promise<void>((resolve) => waitingPictures.push(resolve));
    }
    drawingPicture = true;
    const held: Closable[] = [];
    let overdue = false;
    const closeQuietly = (open: Closable) => open.close().catch(() => undefined);
    const drawing: PictureDrawing = {
      holds: (open) => {
        held.push(open);
        // Opened after the deadline, by a step that was already under way.
        if (overdue) void closeQuietly(open);
      },
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        draw(drawing),
        new Promise<CanvasExportPictureOutcome>((resolvePromise) => {
          timer = setTimeout(() => {
            overdue = true;
            // What it opened is closed before the next drawing starts, so
            // two drawings' browsers do not run at once.
            void answerWithin(
              Promise.all(held.map(closeQuietly)),
              CANVAS_PICTURE_CLOSE_WAIT_MS,
            ).then(() => resolvePromise({ kind: "unavailable", reason: "timed-out" }));
          }, CANVAS_PICTURE_DRAWING_DEADLINE_MS);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      const next = waitingPictures.shift();
      if (next === undefined) drawingPicture = false;
      else next();
    }
  }

  async function resolveExecutable(): Promise<string | undefined> {
    for (const candidate of candidates) {
      if (await isExecutable(candidate)) return candidate;
    }
    return undefined;
  }

  /**
   * The preview page with this document written into it, or why there is
   * none: a build without the page, or a page that is not the preview page.
   */
  async function previewPage(input: {
    readonly definition: CanvasDefinition;
    readonly theme: "light" | "dark";
    readonly placement: "document" | "thread";
    readonly designAssets: ReadonlyArray<CanvasPreviewDesignAssets>;
    readonly designPages: ReadonlyArray<CanvasPreviewDesignPage>;
    readonly lookFonts?: ReadonlyArray<CanvasDesignFontFaceResolution> | undefined;
    /** Draws the page for paper, as a PDF prints it. */
    readonly paper?: boolean;
    /** Draws this deck's slides instead of the document. */
    readonly deckBlockId?: CanvasBlockId;
  }): Promise<string | undefined> {
    let pageMarkup: string;
    try {
      pageMarkup = await readFile(resolve(previewRoot, CANVAS_PREVIEW_PAGE), "utf8");
    } catch {
      return undefined;
    }
    return canvasPreviewPageWithInput(pageMarkup, {
      definition: input.definition,
      theme: input.theme,
      placement: input.placement,
      designAssets: input.designAssets,
      designPages: input.designPages.map((entry, index) => ({
        blockId: entry.blockId,
        ...(entry.frameId === undefined ? {} : { frameId: entry.frameId }),
        path: `${CANVAS_PREVIEW_DESIGN_PAGE_PREFIX}${String(index)}`,
      })),
      ...(input.lookFonts === undefined || input.lookFonts.length === 0
        ? {}
        : { lookFonts: input.lookFonts }),
      ...(input.paper === true ? { paper: true } : {}),
      ...(input.deckBlockId === undefined ? {} : { deckBlockId: input.deckBlockId }),
    });
  }

  /**
   * Each design frame drawn as a picture on a sheet of its own size, as the
   * frames subject draws them; a running design gets a preview's settle.
   */
  async function drawSheets(
    browser: Browser,
    frames: ReadonlyArray<CanvasExportPictureFrame>,
    theme: "light" | "dark",
  ): Promise<Uint8Array[]> {
    const context = await openContext(browser, {
      viewport: {
        width: Math.max(...frames.map((frame) => frame.width)),
        height: Math.max(...frames.map((frame) => frame.height)),
      },
      theme,
      page: { name: CANVAS_EXPORT_SHEETS_PAGE, html: canvasExportSheetsPage(frames) },
      designPages: frames.map((frame) => ({ html: frame.page })),
    });
    const tab = await context.newPage();
    await tab.goto(`${CANVAS_PREVIEW_ORIGIN}/${CANVAS_EXPORT_SHEETS_PAGE}`, {
      waitUntil: "load",
      timeout: SETTLE_TIMEOUT_MS,
    });
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    if (frames.some((frame) => frame.sandbox === "allow-scripts")) {
      await tab.waitForTimeout(RUNNING_DESIGN_SETTLE_MS);
    }
    const pictures: Uint8Array[] = [];
    for (let index = 0; index < frames.length; index += 1) {
      pictures.push(
        await tab
          .locator(CANVAS_EXPORT_SHEET_SELECTOR)
          .nth(index)
          .screenshot({ type: "png", timeout: SETTLE_TIMEOUT_MS }),
      );
    }
    await context.close();
    return pictures;
  }

  /**
   * One PDF of design frames, a page each at the frame's own size. A frame
   * that runs no script is printed as the page draws it, its text
   * selectable, where print keeps it as drawn (`readSlidesPrintAsDrawn`);
   * every other sheet is printed as its picture, drawn at twice its size.
   */
  async function printSheets(
    browser: Browser,
    frames: ReadonlyArray<CanvasExportPictureFrame>,
    theme: "light" | "dark",
  ): Promise<CanvasExportPictureOutcome> {
    const context = await openContext(browser, {
      viewport: {
        width: Math.max(...frames.map((frame) => frame.width)),
        height: Math.max(...frames.map((frame) => frame.height)),
      },
      theme,
      deviceScaleFactor: CANVAS_EXPORT_PDF_FRAME_SCALE,
      page: { name: CANVAS_EXPORT_SHEETS_PAGE, html: canvasExportPrintSheetsPage(frames) },
      designPages: frames.map((frame) => ({ html: frame.page })),
    });
    const tab = await context.newPage();
    await tab.goto(`${CANVAS_PREVIEW_ORIGIN}/${CANVAS_EXPORT_SHEETS_PAGE}`, {
      waitUntil: "load",
      timeout: SETTLE_TIMEOUT_MS,
    });
    await tab.waitForFunction(deckPrintFramesSettled, CANVAS_EXPORT_SHEET_SELECTOR, {
      timeout: SETTLE_TIMEOUT_MS,
    });
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    if (frames.some((frame) => frame.sandbox === "allow-scripts")) {
      await tab.waitForTimeout(RUNNING_DESIGN_SETTLE_MS);
    }
    const asDrawn = await tab.evaluate(readSlidesPrintAsDrawn, CANVAS_EXPORT_SHEET_SELECTOR);
    const pictures: Array<string | null> = [];
    for (let index = 0; index < frames.length; index += 1) {
      pictures.push(
        asDrawn[index] === true
          ? null
          : `data:image/png;base64,${Buffer.from(
              await tab
                .locator(CANVAS_EXPORT_SHEET_SELECTOR)
                .nth(index)
                .screenshot({ type: "png", timeout: SETTLE_TIMEOUT_MS }),
            ).toString("base64")}`,
      );
    }
    await tab.evaluate(placeDeckPrintPictures, {
      selector: CANVAS_EXPORT_SHEET_SELECTOR,
      slides: pictures,
      sheets: [],
    });
    // Each sheet declares its own page size, so the PDF has one page per
    // frame at the frame's size and no margin.
    const pdf = await tab.pdf({
      printBackground: true,
      preferCSSPageSize: true,
      margin: NO_MARGIN,
    });
    await context.close();
    return { kind: "rendered", files: [pdf] };
  }

  /**
   * A deck's slides: the preview page draws them at 1920 by 1080, a PNG is
   * cut from each, and a PDF prints the page itself, one 16:9 page per slide.
   * A slide that print would not keep as drawn is printed as its picture
   * (`readSlidesPrintAsDrawn`); every other keeps its text selectable. The
   * designs the deck does not place follow as pictures on sheets of their
   * own size, so presenting one Canvas drops no screens it holds beside it.
   */
  async function drawSlides(
    browser: Browser,
    request: CanvasExportPictureRequest,
    subject: Extract<CanvasExportPictureRequest["subject"], { readonly kind: "slides" }>,
  ): Promise<CanvasExportPictureOutcome> {
    // A slide that runs script is drawn from its running page, which runs
    // here under the same interception as a running design's picture, so
    // its picture is the page's still.
    const designPages = subject.designPages ?? [];
    const html = await previewPage({
      definition: subject.definition,
      theme: request.theme,
      placement: "document",
      designAssets: subject.designAssets ?? [],
      designPages,
      lookFonts: subject.lookFonts,
      deckBlockId: subject.deckBlockId,
    });
    if (html === undefined) return { kind: "unavailable", reason: "no-renderer" };
    const context = await openContext(browser, {
      viewport: CANVAS_DECK_SLIDE_SIZE,
      theme: request.theme,
      page: { name: CANVAS_PREVIEW_PAGE, html },
      designPages,
    });
    const tab = await openPreviewPage(context, designPages.length > 0);
    if (tab === undefined) return { kind: "unavailable", reason: "failed" };
    await tab.waitForFunction(deckPrintFramesSettled, CANVAS_DECK_PRINT_SLIDE_SELECTOR, {
      timeout: SETTLE_TIMEOUT_MS,
    });
    const slides = tab.locator(CANVAS_DECK_PRINT_SLIDE_SELECTOR);
    const count = await slides.count();
    if (count === 0) return { kind: "unavailable", reason: "failed" };
    const asDrawn =
      request.format === "pdf"
        ? await tab.evaluate(readSlidesPrintAsDrawn, CANVAS_DECK_PRINT_SLIDE_SELECTOR)
        : [];
    const pictures: Array<Uint8Array | undefined> = [];
    for (let index = 0; index < count; index += 1) {
      pictures.push(
        asDrawn[index] === true
          ? undefined
          : await slides.nth(index).screenshot({ type: "png", timeout: SETTLE_TIMEOUT_MS }),
      );
    }
    const looseFrames = subject.frames ?? [];
    const sheets =
      looseFrames.length === 0 ? [] : await drawSheets(browser, looseFrames, request.theme);
    if (request.format === "png") {
      return {
        kind: "rendered",
        files: [...pictures.filter((picture) => picture !== undefined), ...sheets],
      };
    }
    const dataUrl = (bytes: Uint8Array) =>
      `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
    await tab.evaluate(placeDeckPrintPictures, {
      selector: CANVAS_DECK_PRINT_SLIDE_SELECTOR,
      slides: pictures.map((picture) => (picture === undefined ? null : dataUrl(picture))),
      sheets: looseFrames.map((frame, index) => ({
        src: dataUrl(sheets[index] ?? new Uint8Array()),
        width: frame.width,
        height: frame.height,
      })),
    });
    const pdf = await tab.pdf({
      printBackground: true,
      preferCSSPageSize: true,
      margin: NO_MARGIN,
    });
    await context.close();
    return { kind: "rendered", files: [pdf] };
  }

  /**
   * A browser context that answers only what the host built — the page named
   * here, a design page by its position, and the preview page's own built
   * files from disk — and aborts every other request, so the network stays
   * off. Every request, not only navigations.
   */
  async function openContext(
    browser: Browser,
    input: {
      readonly viewport: { readonly width: number; readonly height: number };
      readonly theme: "light" | "dark";
      readonly page: { readonly name: string; readonly html: string };
      readonly designPages: ReadonlyArray<{ readonly html: string }>;
      readonly deviceScaleFactor?: number;
    },
  ): Promise<BrowserContext> {
    const context = await browser.newContext({
      viewport: { width: input.viewport.width, height: input.viewport.height },
      deviceScaleFactor: input.deviceScaleFactor ?? 1,
      colorScheme: input.theme,
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    await context.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === `${CANVAS_PREVIEW_ORIGIN}/${input.page.name}`) {
        await route.fulfill({ status: 200, contentType: "text/html", body: input.page.html });
        return;
      }
      const designPage = input.designPages[canvasPreviewDesignPageIndex(url) ?? -1];
      if (designPage !== undefined) {
        await route.fulfill({
          status: 200,
          headers: canvasDesignPageHeaders("text/html; charset=utf-8"),
          body: designPage.html,
        });
        return;
      }
      const asset = canvasPreviewAssetPath(url, previewRoot);
      if (asset === undefined) {
        await route.abort();
        return;
      }
      try {
        const body = await readFile(asset);
        await route.fulfill({ status: 200, contentType: contentTypeFor(asset), body });
      } catch {
        await route.abort();
      }
    });
    return context;
  }

  /**
   * What still moves in each running design's page with Reduce motion on,
   * by design. Each design's first page is opened alone in the preview's own
   * context, so it is served and contained as the preview's frames are, with
   * the preference emulated; after the same settle it is pictured twice, a
   * short wait apart, and asked which animations still run. A design that
   * keeps neither is left out, and so is one that did not load or answer in time.
   */
  async function watchReducedMotion(
    context: BrowserContext,
    designPages: ReadonlyArray<CanvasPreviewDesignPage>,
  ): Promise<ReadonlyMap<string, CanvasPreviewMotion>> {
    const watched = new Map<string, number>();
    designPages.forEach((page, index) => {
      if (!watched.has(page.blockId) && watched.size < REDUCED_MOTION_MAX_DESIGNS) {
        watched.set(page.blockId, index);
      }
    });
    const readings = await Promise.all(
      [...watched].map(async ([blockId, index]) => {
        const probe = await context.newPage();
        try {
          await probe.emulateMedia({ reducedMotion: "reduce" });
          await probe.goto(
            `${CANVAS_PREVIEW_ORIGIN}${CANVAS_PREVIEW_DESIGN_PAGE_PREFIX}${String(index)}`,
            { waitUntil: "load", timeout: SETTLE_TIMEOUT_MS },
          );
          await probe.waitForTimeout(RUNNING_DESIGN_SETTLE_MS);
          const before = await probe.screenshot({ type: "png", timeout: SETTLE_TIMEOUT_MS });
          await probe.waitForTimeout(REDUCED_MOTION_WATCH_MS);
          const after = await probe.screenshot({ type: "png", timeout: SETTLE_TIMEOUT_MS });
          const running = await answerWithin(
            probe.evaluate(readRunningAnimations),
            REDUCED_MOTION_ANSWER_MS,
          );
          if (running === NO_ANSWER) return undefined;
          const animations = boundedAnimationNames(running);
          const repaints = !Buffer.from(before).equals(Buffer.from(after));
          return animations.length > 0 || repaints
            ? ([blockId, { animations, repaints }] as const)
            : undefined;
        } catch {
          return undefined;
        } finally {
          await probe.close().catch(() => undefined);
        }
      }),
    );
    return new Map(
      readings.filter(
        (reading): reading is readonly [string, CanvasPreviewMotion] => reading !== undefined,
      ),
    );
  }

  /** The preview page opened and settled, or `undefined` when it never said ready. */
  async function openPreviewPage(
    context: BrowserContext,
    runningDesigns: boolean,
  ): Promise<Page | undefined> {
    const tab = await context.newPage();
    await tab.goto(`${CANVAS_PREVIEW_ORIGIN}/${CANVAS_PREVIEW_PAGE}`, {
      waitUntil: "load",
      timeout: SETTLE_TIMEOUT_MS,
    });
    await tab.waitForSelector("html[data-canvas-preview]", {
      state: "attached",
      timeout: SETTLE_TIMEOUT_MS,
    });
    if ((await tab.getAttribute("html", "data-canvas-preview")) !== "ready") return undefined;
    if (runningDesigns) await settleRunningPages(tab);
    return tab;
  }

  /**
   * Gives the running pages a tab drew their settle from when they start,
   * not from when the page around them said it was ready, which comes before
   * its frames load: each running page's frame is waited for until it has
   * loaded and run its first script, within the page's own settle time, and
   * only then is the settle counted, so a page that loads late is not cut
   * before it drew.
   */
  async function settleRunningPages(tab: Page): Promise<void> {
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    const drawn = await tab.locator(`iframe[src*="${CANVAS_PREVIEW_DESIGN_PAGE_PREFIX}"]`).count();
    const pages = () =>
      tab.frames().filter((frame) => canvasPreviewDesignPageIndex(frame.url()) !== undefined);
    // A frame is named by its page's address once its navigation begins.
    while (pages().length < drawn && Date.now() < deadline) {
      await tab.waitForTimeout(RUNNING_PAGE_POLL_MS);
    }
    await Promise.all(
      pages().map((frame) =>
        frame
          .waitForLoadState("load", { timeout: Math.max(1, deadline - Date.now()) })
          .catch(() => undefined),
      ),
    );
    await tab.waitForTimeout(RUNNING_DESIGN_SETTLE_MS);
  }

  /**
   * Every picture of one request, drawn in a browser of its own, which the
   * drawing's deadline closes if it is still open then.
   */
  async function drawPictures(
    request: CanvasExportPictureRequest,
    drawing: PictureDrawing,
  ): Promise<CanvasExportPictureOutcome> {
    const executable = await resolveExecutable();
    if (executable === undefined) return { kind: "unavailable", reason: "no-browser" };
    const subject = request.subject;
    // What is opened: a design's frames on sheets of their own size, or the
    // preview page at the width the picture is drawn at.
    let opened:
      | { readonly kind: "sheets"; readonly frames: ReadonlyArray<CanvasExportPictureFrame> }
      | { readonly kind: "preview"; readonly html: string };
    let viewport: { readonly width: number; readonly height: number };
    let designPages: ReadonlyArray<{ readonly html: string }>;
    // How a Canvas without a page setup lies on paper; undefined for
    // anything but such a Canvas's PDF.
    let pdfLayout: CanvasPdfLayout | undefined = undefined;
    if (subject.kind === "frames") {
      if (subject.frames.length === 0) return { kind: "unavailable", reason: "failed" };
      // A PDF of frames is printed from its own page (`printSheets`); the
      // sheets page is built only for pictures.
      opened = { kind: "sheets", frames: subject.frames };
      viewport = {
        width: Math.max(...subject.frames.map((frame) => frame.width)),
        height: Math.max(...subject.frames.map((frame) => frame.height)),
      };
      designPages = subject.frames.map((frame) => ({ html: frame.page }));
    } else if (subject.kind === "document") {
      const pages = subject.designPages ?? [];
      const html = await previewPage({
        definition: subject.definition,
        theme: request.theme,
        placement: "document",
        designAssets: subject.designAssets ?? [],
        designPages: pages,
        lookFonts: subject.lookFonts,
        // On paper a sheet prints every row of every sheet, not the rows
        // its grid would show in view.
        paper: request.format === "pdf",
      });
      if (html === undefined) return { kind: "unavailable", reason: "no-renderer" };
      opened = { kind: "preview", html };
      const pageSetup = subject.definition.document?.page;
      pdfLayout =
        request.format === "pdf" && pageSetup === undefined
          ? canvasPdfLayout(subject.definition.blocks)
          : undefined;
      viewport = {
        width:
          request.format !== "pdf"
            ? CANVAS_EXPORT_DOCUMENT_PICTURE_WIDTH
            : pageSetup !== undefined
              ? canvasPageContentWidthPx(pageSetup)
              : pdfLayout?.kind === "flow" && !pdfLayout.landscape
                ? CANVAS_EXPORT_DOCUMENT_PDF_WIDTH
                : canvasPdfContentWidth(true),
        height: 600,
      };
      designPages = pages;
    } else {
      // A deck's slides open their own page inside the try, below; the
      // shared single-page opening never runs for them.
      opened = { kind: "preview", html: "" };
      viewport = CANVAS_DECK_SLIDE_SIZE;
      designPages = [];
    }
    let browser: Browser | undefined;
    try {
      browser = await launch(executable);
      drawing.holds(browser);
      if (subject.kind === "slides") return await drawSlides(browser, request, subject);
      if (subject.kind === "frames" && request.format === "pdf") {
        return await printSheets(browser, subject.frames, request.theme);
      }
      const context = await openContext(browser, {
        viewport,
        theme: request.theme,
        page:
          opened.kind === "sheets"
            ? { name: CANVAS_EXPORT_SHEETS_PAGE, html: canvasExportSheetsPage(opened.frames) }
            : { name: CANVAS_PREVIEW_PAGE, html: opened.html },
        designPages,
      });
      let tab: Page | undefined;
      if (opened.kind === "sheets") {
        tab = await context.newPage();
        // The page's own load waits for every sheet's frame; a frame that
        // runs script gets the same settle a preview gives it.
        await tab.goto(`${CANVAS_PREVIEW_ORIGIN}/${CANVAS_EXPORT_SHEETS_PAGE}`, {
          waitUntil: "load",
          timeout: SETTLE_TIMEOUT_MS,
        });
        await tab.evaluate(() => document.fonts.ready.then(() => undefined));
        if (opened.frames.some((frame) => frame.sandbox === "allow-scripts")) {
          await tab.waitForTimeout(RUNNING_DESIGN_SETTLE_MS);
        }
      } else {
        tab = await openPreviewPage(context, designPages.length > 0);
        if (tab === undefined) return { kind: "unavailable", reason: "failed" };
      }
      let files: Uint8Array[];
      if (
        request.format === "pdf" &&
        subject.kind === "document" &&
        subject.definition.document?.page !== undefined
      ) {
        // A document with a page setup prints on the paper its page rules
        // name, with their margins, running header and footer, and page
        // numbers drawn in the page's own margin boxes.
        files = [await tab.pdf({ printBackground: true, preferCSSPageSize: true })];
      } else if (request.format === "pdf") {
        // A dashboard or a diagram prints on one page: laid out at the
        // width inside a landscape page's margins, as the viewport already
        // is, then shrunk to fit if it is taller than the page.
        const layout: CanvasPdfLayout = pdfLayout ?? { kind: "flow", landscape: false };
        let landscape = layout.kind === "flow" && layout.landscape;
        if (layout.kind === "one-page") {
          const box = await tab.locator(".canvas-preview-page").boundingBox();
          const fit = canvasPdfOnePageFit(layout.shape, {
            width: viewport.width,
            height: Math.ceil((box?.y ?? 0) + (box?.height ?? 1)),
          });
          landscape = fit.landscape;
          await tab.evaluate(
            ({ width, zoom }) => {
              const page = document.querySelector<HTMLElement>(".canvas-preview-page");
              if (page === null) return;
              page.style.width = `${String(width)}px`;
              page.style.zoom = String(zoom);
            },
            { width: viewport.width, zoom: fit.zoom },
          );
        }
        files = [
          await tab.pdf({
            printBackground: true,
            format: "A4",
            landscape,
            ...(layout.kind === "one-page" ? { pageRanges: "1" } : {}),
            margin: {
              top: CANVAS_EXPORT_DOCUMENT_PDF_MARGIN,
              right: CANVAS_EXPORT_DOCUMENT_PDF_MARGIN,
              bottom: CANVAS_EXPORT_DOCUMENT_PDF_MARGIN,
              left: CANVAS_EXPORT_DOCUMENT_PDF_MARGIN,
            },
          }),
        ];
      } else if (opened.kind === "sheets") {
        files = [];
        for (let index = 0; index < opened.frames.length; index += 1) {
          files.push(
            await tab
              .locator(CANVAS_EXPORT_SHEET_SELECTOR)
              .nth(index)
              .screenshot({ type: "png", timeout: SETTLE_TIMEOUT_MS }),
          );
        }
      } else {
        const box = await tab.locator(".canvas-preview-page").boundingBox();
        const height = Math.min(
          CANVAS_EXPORT_DOCUMENT_PICTURE_MAX_HEIGHT,
          Math.max(1, Math.ceil(box?.height ?? 1)),
        );
        files = [
          await tab.screenshot({
            type: "png",
            fullPage: true,
            clip: { x: 0, y: 0, width: viewport.width, height },
            timeout: SETTLE_TIMEOUT_MS,
          }),
        ];
      }
      await context.close();
      return { kind: "rendered", files };
    } catch {
      return { kind: "unavailable", reason: "failed" };
    } finally {
      await browser?.close().catch(() => undefined);
    }
  }

  return {
    available: async () => (await resolveExecutable()) !== undefined,
    render: async (request) => {
      const executable = await resolveExecutable();
      if (executable === undefined) return { kind: "unavailable", reason: "no-browser" };
      const designPages = request.designPages ?? [];
      const page = await previewPage({
        definition: request.definition,
        theme: request.theme,
        placement: request.placement,
        designAssets: request.designAssets ?? [],
        designPages,
        lookFonts: request.lookFonts,
      });
      if (page === undefined) return { kind: "unavailable", reason: "no-renderer" };

      const width = Math.min(
        CANVAS_PREVIEW_MAX_IMAGE_WIDTH,
        Math.max(1, Math.round(request.width)),
      );
      // A browser that will not start is a failed look, reported as a value
      // like any other, not an exception thrown at the tool caller.
      let browser: Browser | undefined;
      try {
        browser = await launch(executable);
        const context = await openContext(browser, {
          viewport: { width, height: 600 },
          theme: request.theme,
          page: { name: CANVAS_PREVIEW_PAGE, html: page },
          designPages,
        });
        const tab = await openPreviewPage(context, designPages.length > 0);
        if (tab === undefined) return { kind: "unavailable", reason: "failed" };
        const designs = await readPreviewDesignFrames(tab);
        const box = await tab.locator(".canvas-preview-page").boundingBox();
        const height = Math.min(
          CANVAS_PREVIEW_MAX_IMAGE_HEIGHT,
          Math.max(1, Math.ceil(box?.height ?? 1)),
        );
        const png = await tab.screenshot({
          type: "png",
          fullPage: true,
          clip: { x: 0, y: 0, width, height },
          timeout: SETTLE_TIMEOUT_MS,
        });
        const moving = await watchReducedMotion(context, designPages);
        await context.close();
        return {
          kind: "rendered",
          png,
          height,
          designs: designs.map((design) => {
            const reducedMotion = moving.get(design.blockId);
            return reducedMotion === undefined ? design : { ...design, reducedMotion };
          }),
        };
      } catch {
        return { kind: "unavailable", reason: "failed" };
      } finally {
        await browser?.close().catch(() => undefined);
      }
    },
    previewStandaloneHtml: async (input) => {
      if (input.signal?.aborted) return { kind: "unavailable", reason: "failed" };
      const executable = await resolveExecutable();
      if (executable === undefined && (options.executableCandidates || options.launch)) {
        return { kind: "unavailable", reason: "no-browser" };
      }
      const width = Math.min(
        CANVAS_PREVIEW_MAX_IMAGE_WIDTH,
        Math.max(240, Math.round(input.width)),
      );
      const documentHtml = input.publishedPage
        ? input.html
        : standaloneHtmlPreviewDocument(input.html, input.appearance);
      // Chromium has no network. Only exact, already fetched resources can
      // be fulfilled from memory. Never continue a request to the browser.
      const policy = input.publicAssets?.size
        ? CANVAS_DESIGN_PAGE_POLICY.replace(
            "script-src 'unsafe-inline'",
            "script-src 'unsafe-inline' https:",
          )
            .replace("style-src 'unsafe-inline'", "style-src 'unsafe-inline' https:")
            .replace("img-src data: blob:", "img-src data: blob: https:")
            .replace("font-src data:", "font-src data: https:")
        : CANVAS_DESIGN_PAGE_POLICY;
      const hasScript = /<script[\s>]/i.test(input.html);
      const consoleOutput: string[] = [];
      let browser: Browser | undefined;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        void browser?.close().catch(() => undefined);
      };
      try {
        if (executable !== undefined) {
          browser = await launch(executable);
        } else {
          // Playwright can also use a locally installed headless shell.
          // Launch only looks for existing binaries, never downloads one.
          const { chromium } = await import("playwright-core");
          browser = await chromium
            .launch({ headless: true, args: [...CANVAS_PREVIEW_BROWSER_ARGS] })
            .catch(() => undefined);
          if (browser === undefined) return { kind: "unavailable", reason: "no-browser" };
        }
        if (input.signal?.aborted) return { kind: "unavailable", reason: "failed" };
        input.signal?.addEventListener("abort", stop, { once: true });
        deadline = setTimeout(stop, SETTLE_TIMEOUT_MS);
        // Start with a minimal height so `scrollHeight` cannot inflate compact
        // visuals to an arbitrary initial viewport height.
        const context = await browser.newContext({
          viewport: { width, height: 80 },
          deviceScaleFactor: 1,
          colorScheme: input.appearance,
          serviceWorkers: "block",
          acceptDownloads: false,
        });
        await context.route("**/*", async (route) => {
          const url = route.request().url();
          if (url === `${CANVAS_PREVIEW_ORIGIN}/inline-visual.html`) {
            await route.fulfill({
              status: 200,
              headers: canvasDesignPageHeaders("text/html; charset=utf-8", undefined, policy),
              body: documentHtml,
            });
            return;
          }
          const asset = input.publicAssets?.get(url);
          if (
            asset !== undefined &&
            route.request().method() === "GET" &&
            ["script", "stylesheet", "image", "font"].includes(route.request().resourceType())
          ) {
            await route.fulfill({
              status: 200,
              headers: {
                "content-type": asset.contentType,
                "access-control-allow-origin": "*",
                "x-content-type-options": "nosniff",
              },
              body: Buffer.from(asset.bytes),
            });
            return;
          }
          await route.abort();
        });
        const tab = await context.newPage();
        tab.on("console", (msg) => {
          if (consoleOutput.length < 50) {
            consoleOutput.push(`${msg.type()}: ${msg.text().slice(0, 500)}`);
          }
        });
        tab.on("pageerror", (error) => {
          if (consoleOutput.length < 50) {
            consoleOutput.push(`pageerror: ${String(error).slice(0, 500)}`);
          }
        });
        await tab.goto(`${CANVAS_PREVIEW_ORIGIN}/inline-visual.html`, {
          waitUntil: "load",
          timeout: SETTLE_TIMEOUT_MS,
        });
        await tab.evaluate(async () => {
          if (document.fonts !== undefined) {
            await document.fonts.ready.catch(() => undefined);
          }
          await new Promise<void>((resolveFrame) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame())),
          );
        });
        await tab.waitForTimeout(hasScript ? RUNNING_DESIGN_SETTLE_MS : 100);
        const measured = await tab.evaluate(() => {
          const body = document.body;
          const doc = document.documentElement;
          const cs = doc !== null ? window.getComputedStyle(doc) : null;
          const padY =
            cs !== null
              ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
              : 0;
          const bodyHeight = body !== null ? body.getBoundingClientRect().height + padY : 0;
          const height = Math.max(bodyHeight, body?.scrollHeight ?? 0, doc?.scrollHeight ?? 0, 80);
          const scrollWidth = Math.max(body?.scrollWidth ?? 0, doc?.scrollWidth ?? 0);
          return { height, scrollWidth, renderedText: body?.innerText.slice(0, 16_384) ?? "" };
        });
        const contentHeight = Math.min(
          20_000,
          Math.max(80, Math.ceil(Number.isFinite(measured.height) ? measured.height : 400)),
        );
        if (input.publishedPage) {
          return { kind: "measured", renderedText: measured.renderedText };
        }
        const screenshotHeight = Math.min(CANVAS_PREVIEW_MAX_IMAGE_HEIGHT, contentHeight);
        const overflowWidth =
          Number.isFinite(measured.scrollWidth) && Math.ceil(measured.scrollWidth) > width + 1
            ? Math.ceil(measured.scrollWidth)
            : undefined;
        await tab.setViewportSize({ width, height: screenshotHeight });
        // Let Chromium commit a fresh frame at the resized viewport before
        // capturing so headless tile buffers never smear across the old height.
        await tab.evaluate(
          () =>
            new Promise<void>((resolveFrame) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame())),
            ),
        );
        const png = await tab.screenshot({
          type: "png",
          fullPage: true,
          clip: { x: 0, y: 0, width, height: screenshotHeight },
          timeout: SETTLE_TIMEOUT_MS,
        });
        await context.close();
        return {
          kind: "rendered",
          png,
          height: contentHeight,
          consoleOutput,
          ...(overflowWidth === undefined ? {} : { overflowWidth }),
        };
      } catch {
        return { kind: "unavailable", reason: "failed" };
      } finally {
        if (deadline !== undefined) clearTimeout(deadline);
        input.signal?.removeEventListener("abort", stop);
        await browser?.close().catch(() => undefined);
      }
    },
    renderPictures: (request) => oneDrawingAtATime((drawing) => drawPictures(request, drawing)),
  };
}

const NO_MARGIN = { top: "0", right: "0", bottom: "0", left: "0" } as const;

/** A browser or a page a drawing opened. */
interface Closable {
  close(): Promise<unknown>;
}

/**
 * One picture drawing's hold on what it opens, so its deadline can close
 * that from outside: the browser it started, or the page it opened in a
 * browser it shares.
 */
interface PictureDrawing {
  /** Hands over what the drawing opened; closed at once if its deadline passed. */
  holds(open: Closable): void;
}

/** What a page gave no answer to in time, or threw on. */
const NO_ANSWER: unique symbol = Symbol("no answer");

/** What `asking` settles to within `waitMs`, or `NO_ANSWER`. */
async function answerWithin<T>(asking: Promise<T>, waitMs: number): Promise<T | typeof NO_ANSWER> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      asking,
      new Promise<typeof NO_ANSWER>((resolvePromise) => {
        timer = setTimeout(() => resolvePromise(NO_ANSWER), waitMs);
      }),
    ]);
  } catch {
    return NO_ANSWER;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * The page that holds a design's frames one to a sheet, each a frame of the
 * served design page at its position, at the frame's own size. A sheet is a
 * page of its own size when printed — a named `@page` per distinct size,
 * because frames of two designs can differ — and the box a PNG is cut from
 * on screen. The page loads nothing but those frames; its policy says so.
 */
export function canvasExportSheetsPage(frames: ReadonlyArray<CanvasExportPictureFrame>): string {
  return sheetsPage(frames, {
    policy: "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'",
    styles: [],
    content: (frame, index, size) => servedFrame(frame, index, size),
  });
}

/**
 * The page a PDF of design frames is printed from. A frame that runs no
 * script is written into its sheet same-origin, its colours exact ahead of
 * the author's rules, so print keeps its ground and its text stays
 * selectable; it still runs nothing, since its sandbox grants no script and
 * both its own policy and this page's admit none. A frame written so
 * inherits this page's policy, so the page admits the inline images and
 * faces a frame's own policy admits, and nothing it does not. A running
 * frame stays the served page it is on screen, and prints as its picture.
 * Measured in the host's browser: a same-origin frame printed with exact
 * colour keeps its ground, gradients, and filter blur; shadows and backdrop
 * blur do not survive, which `readSlidesPrintAsDrawn` checks for.
 */
export function canvasExportPrintSheetsPage(
  frames: ReadonlyArray<CanvasExportPictureFrame>,
): string {
  return sheetsPage(frames, {
    policy:
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'self'",
    styles: [
      "html { print-color-adjust: exact; -webkit-print-color-adjust: exact; }",
      // A sheet print would not keep is given its picture, at the sheet's size.
      ".octant-sheet img { width: 100%; height: 100%; }",
    ],
    content: (frame, index, size) =>
      frame.sandbox === ""
        ? `<iframe sandbox="allow-same-origin" srcdoc="${srcdocAttribute(printedFramePage(frame.page))}" style="${size}"></iframe>`
        : servedFrame(frame, index, size),
  });
}

function servedFrame(frame: CanvasExportPictureFrame, index: number, size: string): string {
  return `<iframe sandbox="${frame.sandbox}" src="${CANVAS_PREVIEW_DESIGN_PAGE_PREFIX}${String(index)}" style="${size}"></iframe>`;
}

/** How every exported frame's page begins (`renderCanvasDesignExportFrames`). */
const EXPORTED_FRAME_PAGE_START = '<!doctype html><html><head><meta charset="utf-8">';

/**
 * A frame's page with its colours exact, written first so an author who sets
 * otherwise wins and the frame prints as its picture. A page that does not
 * begin as an exported frame does is left as it is, and prints as a picture.
 */
function printedFramePage(page: string): string {
  return page.startsWith(EXPORTED_FRAME_PAGE_START)
    ? `${EXPORTED_FRAME_PAGE_START}<style>:root { print-color-adjust: exact; -webkit-print-color-adjust: exact; }</style>${page.slice(EXPORTED_FRAME_PAGE_START.length)}`
    : page;
}

/** A page as a double-quoted `srcdoc` value: nothing in it can end the attribute. */
function srcdocAttribute(page: string): string {
  return page.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

function sheetsPage(
  frames: ReadonlyArray<CanvasExportPictureFrame>,
  input: {
    readonly policy: string;
    readonly styles: ReadonlyArray<string>;
    readonly content: (frame: CanvasExportPictureFrame, index: number, size: string) => string;
  },
): string {
  const sizes = new Map<string, { readonly width: number; readonly height: number }>();
  const pageNames: string[] = [];
  for (const frame of frames) {
    const key = `${String(frame.width)}x${String(frame.height)}`;
    if (!sizes.has(key)) sizes.set(key, { width: frame.width, height: frame.height });
    pageNames.push(`sheet-${key}`);
  }
  const pageRules = [...sizes.entries()]
    .map(
      ([key, size]) =>
        `@page sheet-${key} { size: ${String(size.width)}px ${String(size.height)}px; margin: 0; }`,
    )
    .join("\n");
  const sheets = frames
    .map((frame, index) => {
      const style = `width:${String(frame.width)}px;height:${String(frame.height)}px;page:${pageNames[index] ?? "auto"}`;
      const size = `width:${String(frame.width)}px;height:${String(frame.height)}px`;
      return `<div class="octant-sheet" style="${style}">${input.content(frame, index, size)}</div>`;
    })
    .join("");
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${input.policy}">`,
    "<style>",
    "html, body { margin: 0; background: white; }",
    ".octant-sheet { overflow: hidden; break-after: page; page-break-after: always; }",
    ".octant-sheet:last-child { break-after: auto; page-break-after: auto; }",
    ".octant-sheet iframe, .octant-sheet img { display: block; border: 0; }",
    ...input.styles,
    pageRules,
    "</style></head>",
    `<body>${sheets}</body></html>`,
  ].join("");
}

/**
 * The preview page with the document written into it as inert JSON.
 *
 * The JSON is escaped so no character of the document can end the data block
 * or open markup; the page reads it with `JSON.parse`, never as script. A page
 * without a head is not the preview page, and `undefined` says so.
 */
export function canvasPreviewPageWithInput(
  pageMarkup: string,
  input: {
    readonly definition: CanvasDefinition;
    readonly theme: "light" | "dark";
    readonly placement: "document" | "thread";
    readonly designAssets?: ReadonlyArray<CanvasPreviewDesignAssets>;
    readonly designPages?: ReadonlyArray<{
      readonly blockId: string;
      readonly frameId?: string;
      readonly path: string;
    }>;
    readonly lookFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
    readonly paper?: boolean;
    /** The page draws this deck's slides instead of the document. */
    readonly deckBlockId?: CanvasBlockId;
  },
): string | undefined {
  const headEnd = pageMarkup.indexOf("</head>");
  if (headEnd < 0) return undefined;
  const json = JSON.stringify(input)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll(" ", "\\u2028")
    .replaceAll(" ", "\\u2029");
  const data = `<script type="application/json" id="canvas-preview-data">${json}</script>`;
  return `${pageMarkup.slice(0, headEnd)}${data}${pageMarkup.slice(headEnd)}`;
}

/**
 * The file a preview request may be answered with, or `undefined` to abort it.
 *
 * Only a request to the preview origin for a file inside the preview page's
 * own built folder is answered. A different origin, a path that climbs out of
 * the folder, or one that cannot be read as a path is refused.
 */
export function canvasPreviewAssetPath(url: string, previewRoot: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.origin !== CANVAS_PREVIEW_ORIGIN) return undefined;
  let pathname: string;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return undefined;
  }
  if (pathname.includes("\0")) return undefined;
  const root = resolve(previewRoot);
  const candidate = resolve(root, `.${pathname}`);
  return candidate.startsWith(`${root}${sep}`) ? candidate : undefined;
}

/**
 * Which running design's page a request asks for, or `undefined` when it asks
 * for none: the preview origin, the design-page folder, and a position.
 */
export function canvasPreviewDesignPageIndex(url: string): number | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.origin !== CANVAS_PREVIEW_ORIGIN || parsed.search !== "") return undefined;
  if (!parsed.pathname.startsWith(CANVAS_PREVIEW_DESIGN_PAGE_PREFIX)) return undefined;
  const position = parsed.pathname.slice(CANVAS_PREVIEW_DESIGN_PAGE_PREFIX.length);
  return /^\d{1,3}$/.test(position) ? Number(position) : undefined;
}

function contentTypeFor(path: string): string {
  switch (extname(path).toLowerCase()) {
    case ".js":
      return "text/javascript";
    case ".css":
      return "text/css";
    case ".woff2":
      return "font/woff2";
    case ".woff":
      return "font/woff";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    default:
      return "application/octet-stream";
  }
}
