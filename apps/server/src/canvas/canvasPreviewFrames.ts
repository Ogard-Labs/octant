import {
  CANVAS_DESIGN_BRIDGE_MAX_ERROR_LENGTH,
  CANVAS_MAX_BLOCKS,
  CANVAS_MAX_DESIGN_FRAMES,
} from "@octant/contracts/canvas";
import type { ElementHandle, Frame, Locator, Page } from "playwright-core";

/**
 * What the host's browser measured in the design frames it drew for a preview.
 *
 * A design is markup, so how it reads cannot be computed from the document the
 * way a chart's can: whether a frame is wider than its page, whether its text
 * clears its contrast target, and whether a running design threw are facts of
 * the drawn page. The host reads them from the same frames the screenshot
 * shows, after the page has settled.
 *
 * A running design's frame holds the author's script, so everything read from
 * inside a frame is a claim to bound, never a value to trust: each reading is
 * checked for shape and size here, and a frame that does not answer in time is
 * left unmeasured.
 */
export interface CanvasPreviewElementMeasurement {
  readonly id: string;
  readonly tag: string;
  readonly frameId: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly color: string;
  readonly backgroundColor: string;
  readonly display: string;
}

export interface CanvasPreviewDesignReading {
  readonly blockId: string;
  /**
   * False when the look ran out of time before this design's frames were
   * read, so the absence of a warning about it says nothing.
   */
  readonly measured: boolean;
  /** The first uncaught errors the running design's bridge reported, as text. */
  readonly scriptErrors: ReadonlyArray<string>;
  readonly overflow: ReadonlyArray<CanvasPreviewFrameOverflow>;
  readonly contrast: ReadonlyArray<CanvasPreviewFrameContrast>;
  /** Bounded computed geometry and style readings for addressed design layers. */
  readonly elements?: ReadonlyArray<CanvasPreviewElementMeasurement>;
}

export interface CanvasPreviewFrameOverflow {
  readonly frameId: string;
  /** How far the frame's content runs past its page, in CSS pixels. */
  readonly overflowPx: number;
}

export interface CanvasPreviewFrameContrast {
  readonly frameId: string;
  /** The start of the text that reads worst in this frame. */
  readonly text: string;
  readonly foreground: string;
  readonly background: string;
  readonly ratio: number;
  readonly target: number;
}

/** A design holds at most this many frames. */
const MAX_FRAMES_PER_DESIGN = CANVAS_MAX_DESIGN_FRAMES;
/** The first errors of a design are kept; the root cause is among them. */
export const CANVAS_PREVIEW_MAX_SCRIPT_ERRORS = 8;
/** A frame that has not answered by now, or by the end of the look's budget, is left unmeasured. */
const FRAME_READ_TIMEOUT_MS = 2_000;
/**
 * How long reading every design's frames may take. Every design the page drew
 * is read, however many; past this the rest are reported as not measured
 * rather than left out as if they were clean.
 */
const FRAME_READ_BUDGET_MS = 10_000;
const FRAME_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/;

/**
 * Runs inside one design frame's page. Self-contained: the browser receives
 * its source, so it can name nothing outside itself.
 *
 * Overflow is a frame whose content is wider than the page it is drawn in.
 * Contrast is read per text node against the nearest opaque background behind
 * it; text over an image or gradient, or in a colour the page does not report
 * as sRGB, is left unmeasured rather than guessed. Large text (24px, or 18.66px
 * bold) needs 3:1 and other text 4.5:1 (WCAG 1.4.3). Only the worst text of
 * each frame is returned.
 */
export function measureDesignFrame(): unknown {
  const MAX_TEXT_NODES = 1_500;
  const root = document.documentElement;
  const pageWidth = root.clientWidth;
  const parse = (color: string): { r: number; g: number; b: number; a: number } | undefined => {
    const match = /^rgba?\(([^)]+)\)$/.exec(color.trim());
    if (match === null || match[1] === undefined) return undefined;
    const parts = match[1]
      .split(/[\s,/]+/)
      .filter((part) => part.length > 0)
      .map(Number);
    const [r, g, b, a = 1] = parts;
    if (r === undefined || g === undefined || b === undefined) return undefined;
    if (![r, g, b, a].every((part) => Number.isFinite(part))) return undefined;
    return { r, g, b, a };
  };
  const luminance = (color: { r: number; g: number; b: number }): number => {
    const channel = (value: number): number => {
      const unit = value / 255;
      return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
  };
  const hex = (color: { r: number; g: number; b: number }): string =>
    `#${[color.r, color.g, color.b]
      .map((value) =>
        Math.max(0, Math.min(255, Math.round(value)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  const over = (
    top: { r: number; g: number; b: number; a: number },
    under: { r: number; g: number; b: number },
  ): { r: number; g: number; b: number } => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
  });
  // The colour behind an element: the nearest opaque fill, with any
  // translucent fills above it laid over. `undefined` when an image or a
  // gradient sits behind the text, or a fill is not reported as sRGB.
  const backgroundBehind = (element: Element): { r: number; g: number; b: number } | undefined => {
    const layers: Array<{ r: number; g: number; b: number; a: number }> = [];
    let base: { r: number; g: number; b: number } | undefined;
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== "none") return undefined;
      const fill = parse(style.backgroundColor);
      if (fill === undefined) return undefined;
      if (fill.a >= 1) {
        base = fill;
        break;
      }
      if (fill.a > 0) layers.push(fill);
    }
    // No opaque fill anywhere: the page's own canvas, white unless the page
    // asks for a dark scheme.
    let color =
      base ??
      (getComputedStyle(root).colorScheme.includes("dark") &&
      !getComputedStyle(root).colorScheme.includes("light")
        ? { r: 18, g: 18, b: 18 }
        : { r: 255, g: 255, b: 255 });
    for (let index = layers.length - 1; index >= 0; index -= 1) {
      const layer = layers[index];
      if (layer !== undefined) color = over(layer, color);
    }
    return color;
  };

  const overflow: Array<{ frameId: string; overflowPx: number }> = [];
  const frames = Array.from(document.querySelectorAll(".octant-frame")).filter(
    (frame) => frame.getClientRects().length > 0,
  );
  for (const frame of frames) {
    const past = frame.scrollWidth - pageWidth;
    if (past > 1) overflow.push({ frameId: frame.id, overflowPx: Math.round(past) });
  }
  const first = frames[0];
  if (overflow.length === 0 && first !== undefined && root.scrollWidth - pageWidth > 1) {
    overflow.push({ frameId: first.id, overflowPx: Math.round(root.scrollWidth - pageWidth) });
  }

  const worst = new Map<
    string,
    { text: string; foreground: string; background: string; ratio: number; target: number }
  >();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (
    let node = walker.nextNode();
    node !== null && seen < MAX_TEXT_NODES;
    node = walker.nextNode()
  ) {
    const text = (node.textContent ?? "").trim();
    const element = node.parentElement;
    if (text.length === 0 || element === null) continue;
    if (element.closest("script, style, noscript, template") !== null) continue;
    seen += 1;
    const frame = element.closest(".octant-frame");
    if (frame === null || frame.getClientRects().length === 0) continue;
    if (element.getClientRects().length === 0) continue;
    const style = getComputedStyle(element);
    if (style.visibility !== "visible") continue;
    const ink = parse(style.color);
    if (ink === undefined || ink.a === 0) continue;
    const background = backgroundBehind(element);
    if (background === undefined) continue;
    const foreground = over(ink, background);
    const light = Math.max(luminance(foreground), luminance(background));
    const dark = Math.min(luminance(foreground), luminance(background));
    const ratio = (light + 0.05) / (dark + 0.05);
    const size = Number.parseFloat(style.fontSize);
    const bold = Number.parseInt(style.fontWeight, 10) >= 700;
    const target = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    if (ratio >= target) continue;
    const known = worst.get(frame.id);
    // Worst is the one furthest below its own target.
    if (known !== undefined && known.ratio / known.target <= ratio / target) continue;
    worst.set(frame.id, {
      text: text.slice(0, 60),
      foreground: hex(foreground),
      background: hex(background),
      ratio: Math.round(ratio * 100) / 100,
      target,
    });
  }
  const elements: Array<{
    id: string;
    tag: string;
    frameId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    fontFamily: string;
    fontSize: string;
    color: string;
    backgroundColor: string;
    display: string;
  }> = [];
  const MAX_MEASURED_ELEMENTS = 64;
  for (const frame of frames) {
    if (elements.length >= MAX_MEASURED_ELEMENTS) break;
    const frameRect = frame.getBoundingClientRect();
    const addressed = Array.from(frame.querySelectorAll("[data-octant-id]"));
    const targets = addressed.length > 0 ? addressed : Array.from(frame.children);
    for (const el of targets) {
      if (elements.length >= MAX_MEASURED_ELEMENTS) break;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const style = getComputedStyle(el);
      const octantId = (el.getAttribute("data-octant-id") ?? "").trim();
      const domId = (el.getAttribute("id") ?? "").trim();
      const id =
        octantId.length > 0
          ? octantId
          : domId.length > 0
            ? domId
            : `${el.tagName.toLowerCase()}-${String(elements.length + 1)}`;
      elements.push({
        id: id.slice(0, 128),
        tag: el.tagName.toLowerCase().slice(0, 32),
        frameId: frame.id,
        x: Math.round(rect.left - frameRect.left),
        y: Math.round(rect.top - frameRect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        fontFamily: style.fontFamily.slice(0, 120),
        fontSize: style.fontSize.slice(0, 32),
        color: style.color.slice(0, 48),
        backgroundColor: style.backgroundColor.slice(0, 48),
        display: style.display.slice(0, 32),
      });
    }
  }
  return {
    overflow,
    contrast: Array.from(worst, ([frameId, reading]) => ({ frameId, ...reading })),
    elements,
  };
}

/**
 * One frame's answer, kept only where it has the shape and bounds asked for.
 * A running design's script shares the page the reading came from, so a
 * missing field, a wrong type, or an oversized string drops that entry.
 */
export function boundedFrameReading(value: unknown): {
  readonly overflow: ReadonlyArray<CanvasPreviewFrameOverflow>;
  readonly contrast: ReadonlyArray<CanvasPreviewFrameContrast>;
  readonly elements?: ReadonlyArray<CanvasPreviewElementMeasurement>;
} {
  const record = isRecord(value) ? value : {};
  const overflow: CanvasPreviewFrameOverflow[] = [];
  for (const entry of asArray(record.overflow).slice(0, MAX_FRAMES_PER_DESIGN)) {
    if (!isRecord(entry)) continue;
    const { frameId, overflowPx } = entry;
    if (typeof frameId !== "string" || !FRAME_ID.test(frameId)) continue;
    if (typeof overflowPx !== "number" || !Number.isFinite(overflowPx) || overflowPx <= 0) continue;
    overflow.push({ frameId, overflowPx: Math.min(100_000, Math.round(overflowPx)) });
  }
  const contrast: CanvasPreviewFrameContrast[] = [];
  for (const entry of asArray(record.contrast).slice(0, MAX_FRAMES_PER_DESIGN)) {
    if (!isRecord(entry)) continue;
    const { frameId, text, foreground, background, ratio, target } = entry;
    if (typeof frameId !== "string" || !FRAME_ID.test(frameId)) continue;
    if (typeof text !== "string" || text.length === 0) continue;
    if (typeof foreground !== "string" || !HEX_COLOR.test(foreground)) continue;
    if (typeof background !== "string" || !HEX_COLOR.test(background)) continue;
    if (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio < 1 || ratio > 21) continue;
    if (target !== 3 && target !== 4.5) continue;
    if (ratio >= target) continue;
    contrast.push({ frameId, text: text.slice(0, 60), foreground, background, ratio, target });
  }
  const elements: CanvasPreviewElementMeasurement[] = [];
  for (const entry of asArray(record.elements).slice(0, 64)) {
    if (!isRecord(entry)) continue;
    const {
      id,
      tag,
      frameId,
      x,
      y,
      width,
      height,
      fontFamily,
      fontSize,
      color,
      backgroundColor,
      display,
    } = entry;
    if (typeof id !== "string" || id.length === 0) continue;
    if (typeof tag !== "string" || tag.length === 0) continue;
    if (typeof frameId !== "string" || !FRAME_ID.test(frameId)) continue;
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      ![x, y, width, height].every(Number.isFinite)
    ) {
      continue;
    }
    elements.push({
      id: id.slice(0, 128),
      tag: tag.slice(0, 32),
      frameId,
      x: Math.round(x),
      y: Math.round(y),
      width: Math.max(0, Math.min(100_000, Math.round(width))),
      height: Math.max(0, Math.min(100_000, Math.round(height))),
      fontFamily: typeof fontFamily === "string" ? fontFamily.slice(0, 120) : "",
      fontSize: typeof fontSize === "string" ? fontSize.slice(0, 32) : "",
      color: typeof color === "string" ? color.slice(0, 48) : "",
      backgroundColor: typeof backgroundColor === "string" ? backgroundColor.slice(0, 48) : "",
      display: typeof display === "string" ? display.slice(0, 32) : "",
    });
  }
  return {
    overflow,
    contrast,
    ...(elements.length === 0 ? {} : { elements }),
  };
}

/**
 * Where a drawn design's frames live: the design's own section, and each
 * screen of a flow that places one of its frames. A design placed in a flow is
 * not drawn again at its own position, so its frames are only on the board.
 */
const DESIGN_FRAME_HOSTS =
  "section.canvas-design[data-canvas-design], .canvas-flow-board__design-frame[data-canvas-design]";

/**
 * Every design the preview page drew, measured. A design in a tab that is not
 * open is not drawn and so is not measured. A design shown as several flow
 * screens is one reading over all of its drawn frames.
 */
export async function readPreviewDesignFrames(
  page: Page,
  now: () => number = Date.now,
): Promise<ReadonlyArray<CanvasPreviewDesignReading>> {
  const readings: CanvasPreviewDesignReading[] = [];
  const errors = boundedScriptErrors(
    await page.getAttribute("html", CANVAS_PREVIEW_SCRIPT_ERRORS_ATTRIBUTE),
  );
  const deadline = now() + FRAME_READ_BUDGET_MS;
  const hosts = new Map<string, Locator[]>();
  for (const host of await page.locator(DESIGN_FRAME_HOSTS).all()) {
    const blockId = await host.getAttribute("data-canvas-design");
    if (blockId === null) continue;
    const known = hosts.get(blockId);
    if (known !== undefined) known.push(host);
    else if (hosts.size < CANVAS_MAX_BLOCKS) hosts.set(blockId, [host]);
  }
  for (const [blockId, designHosts] of hosts) {
    const scriptErrors = errors.get(blockId) ?? [];
    if (now() >= deadline) {
      readings.push({ blockId, measured: false, scriptErrors, overflow: [], contrast: [] });
      continue;
    }
    const frames: ElementHandle[] = [];
    for (const host of designHosts) frames.push(...(await host.locator("iframe").elementHandles()));
    const answers = await readFramesWithinBudget(
      frames.slice(0, MAX_FRAMES_PER_DESIGN),
      async (element, remainingMs) => {
        const frame = await element.contentFrame();
        return frame === null
          ? undefined
          : await readFrame(frame, Math.min(FRAME_READ_TIMEOUT_MS, remainingMs));
      },
      deadline,
      now,
    );
    readings.push({ blockId, scriptErrors, ...designFrameReadings(answers) });
  }
  return readings;
}

/**
 * What each frame answered, read in turn until the deadline. A frame not
 * reached answers `undefined`, as one that hung does. A hung frame costs its
 * whole wait, and in a browser that runs a frame in its page's process one
 * hung prototype makes every later frame hang too, so the time for the whole
 * look is checked before each frame and not only before each design. Each
 * read is told how long the look has left, so the last one cannot wait a
 * whole frame's time past the deadline.
 */
export async function readFramesWithinBudget<Frame>(
  frames: ReadonlyArray<Frame>,
  read: (frame: Frame, remainingMs: number) => Promise<unknown>,
  deadline: number,
  now: () => number,
): Promise<ReadonlyArray<unknown>> {
  const answers: unknown[] = [];
  for (const frame of frames) {
    const remainingMs = deadline - now();
    answers.push(remainingMs <= 0 ? undefined : await read(frame, remainingMs));
  }
  return answers;
}

/**
 * One design from what each of its frames answered. A frame that threw, hung,
 * or held no page answers `undefined`, and the design is then not measured:
 * that frame may overflow or read badly and nothing says so. The frames that
 * did answer keep what they found.
 */
export function designFrameReadings(
  answers: ReadonlyArray<unknown>,
): Pick<CanvasPreviewDesignReading, "measured" | "overflow" | "contrast" | "elements"> {
  const overflow: CanvasPreviewFrameOverflow[] = [];
  const contrast: CanvasPreviewFrameContrast[] = [];
  const elements: CanvasPreviewElementMeasurement[] = [];
  for (const answer of answers) {
    const reading = boundedFrameReading(answer);
    overflow.push(...reading.overflow);
    contrast.push(...reading.contrast);
    if (reading.elements !== undefined) elements.push(...reading.elements);
  }
  return {
    measured: !answers.includes(undefined),
    overflow,
    contrast,
    ...(elements.length === 0 ? {} : { elements: elements.slice(0, 64) }),
  };
}

/**
 * Where the preview page records the script errors each running design's
 * bridge reported, as JSON keyed by block id. The page keeps the first of
 * them itself: the app's own list under a prototype shows only the latest
 * few, which is the wrong end for finding what broke first.
 */
export const CANVAS_PREVIEW_SCRIPT_ERRORS_ATTRIBUTE = "data-canvas-preview-script-errors";

/** The recorded errors, kept only in the shape and bounds asked for. */
export function boundedScriptErrors(recorded: string | null): ReadonlyMap<string, string[]> {
  const errors = new Map<string, string[]>();
  if (recorded === null) return errors;
  let parsed: unknown;
  try {
    parsed = JSON.parse(recorded);
  } catch {
    return errors;
  }
  if (!isRecord(parsed)) return errors;
  for (const [blockId, messages] of Object.entries(parsed).slice(0, CANVAS_MAX_BLOCKS)) {
    const kept = asArray(messages)
      .filter((message): message is string => typeof message === "string" && message.length > 0)
      .slice(0, CANVAS_PREVIEW_MAX_SCRIPT_ERRORS)
      .map((message) => message.slice(0, CANVAS_DESIGN_BRIDGE_MAX_ERROR_LENGTH));
    if (kept.length > 0) errors.set(blockId, kept);
  }
  return errors;
}

async function readFrame(frame: Frame, waitMs: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      frame.evaluate(measureDesignFrame),
      new Promise<undefined>((resolvePromise) => {
        timer = setTimeout(() => resolvePromise(undefined), waitMs);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): ReadonlyArray<unknown> {
  return Array.isArray(value) ? value : [];
}
