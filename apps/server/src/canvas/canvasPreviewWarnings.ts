import {
  CANVAS_IMAGE_BLOCK_ASSET_ID,
  CANVAS_DESIGN_ASSET_SCHEME,
  canvasImageBlockDrawsPicture,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasDesignAssetResolution,
  type CanvasDesignAssetUnavailableReason,
} from "@octant/contracts/canvas";
import { canvasChartChecks, type CanvasChartCheck } from "@octant/domain/canvas-chart-checks";
import {
  canvasChartAxisShare,
  canvasChartAxisValues,
  canvasChartBarBase,
  canvasChartValueAxis,
  formatCanvasChartReading,
  layoutCanvasHorizontalBars,
} from "@octant/domain/canvas-chart-readings";
import { CHART_BAR_GAP } from "@octant/theme";
import {
  CANVAS_DECK_DIAGRAM_MAX_CROSSINGS,
  CANVAS_DECK_DIAGRAM_MAX_NODES,
  CANVAS_DECK_SLIDE_WORD_BUDGET,
  CANVAS_DIAGRAM_MAX_CROSSINGS,
  CANVAS_DIAGRAM_READABLE_NODES,
  canvasDeckSlideBlocks,
  canvasDeckSlideWords,
  canvasDiagramCrossings,
} from "@octant/domain/canvas-deck-kit";
import { layoutCanvasDiagram } from "@octant/domain/canvas-diagram-layout";
import {
  canvasDashboardCellWidth,
  canvasReadingOrder,
} from "@octant/domain/canvas-dashboard-layout";
import {
  layoutCanvasFlow,
  type CanvasFlowScreenSourceBlock,
} from "@octant/domain/canvas-flow-layout";
import { contrastRatio } from "@octant/theme";
import {
  canvasDocumentChecks,
  type CanvasDocumentCheck,
} from "@octant/domain/canvas-document-policy";
import {
  canvasSheetChecks,
  type CanvasSheetCheck,
} from "@octant/domain/canvas-spreadsheet-sheet-tools";
import type { CanvasPreviewDesignReading } from "./canvasPreviewFrames";

/**
 * What an agent should fix before it replies.
 *
 * A preview answers one question: does this document read well where the thread
 * will draw it? These are the ways it demonstrably can fail to — a label the
 * slot cannot hold, a legend that runs past the frame, a series with no reading
 * in it, and ink that does not clear its contrast target. Length counts only for
 * an inline Canvas: the thread shows one whole up to a cap and fades the rest,
 * so a summary drawn past the cap hides its own end. Each is a value, not a
 * sentence: the tool reports the kind and the measurement, and the agent
 * decides what to change.
 *
 * Most warnings are computed from the document and the target width alone, so
 * they are reported whether or not a browser rendered the picture. That is what
 * makes a warnings-only build honest rather than empty: the layout reading does
 * not depend on the raster. A design frame is the exception, because it is
 * markup: its overflow, its text contrast, and a running design's script errors
 * are read from the drawn frames (`canvasPreviewDesignWarnings`), so they are
 * reported only when a browser drew the page.
 */
export type CanvasPreviewWarning =
  | {
      readonly kind: "clipped-label";
      readonly blockId: string;
      readonly label: string;
      readonly availablePx: number;
    }
  | {
      /** Two of the author's callouts drawn over each other, in point order. */
      readonly kind: "overlapping-labels";
      readonly blockId: string;
      readonly labels: readonly [string, string];
    }
  | {
      readonly kind: "legend-overflow";
      readonly blockId: string;
      readonly seriesCount: number;
      readonly fits: number;
    }
  | {
      readonly kind: "empty-series";
      readonly blockId: string;
      readonly seriesLabel?: string;
    }
  | {
      readonly kind: "contrast-below-target";
      readonly blockId: string;
      readonly foreground: string;
      readonly background: string;
      readonly ratio: number;
      readonly target: number;
    }
  | {
      /**
       * A declared image the host could not draw, so the frames that name it
       * show a placeholder. Names the frames and the id, never the bytes. One
       * still on its way from another computer is left out: nothing is wrong
       * with it.
       * `frameIds` is every frame that names the asset; a reference in the
       * shared stylesheet reaches every frame.
       */
      readonly kind: "design-asset-unavailable";
      readonly blockId: string;
      readonly assetId: string;
      readonly reason: CanvasDesignAssetUnavailableReason;
      readonly frameIds: ReadonlyArray<string>;
    }
  | {
      /** A design frame whose content is wider than the page it is drawn in. */
      readonly kind: "design-frame-overflow";
      readonly blockId: string;
      readonly frameId: string;
      readonly overflowPx: number;
    }
  | {
      /** The text that reads worst in a design frame, below its target. */
      readonly kind: "design-contrast-below-target";
      readonly blockId: string;
      readonly frameId: string;
      readonly text: string;
      readonly foreground: string;
      readonly background: string;
      readonly ratio: number;
      readonly target: number;
    }
  | {
      /** An uncaught error a running design threw as it loaded, from its bridge. */
      readonly kind: "design-script-error";
      readonly blockId: string;
      readonly message: string;
    }
  | {
      /**
       * A running design that still moves with Reduce motion on, once its
       * page settled: animations still running, by name, or a picture that
       * kept changing, as motion drawn by script does.
       */
      readonly kind: "design-moves-under-reduced-motion";
      readonly blockId: string;
      readonly animations: ReadonlyArray<string>;
      readonly repaints: boolean;
    }
  | {
      /**
       * A design the look could not read in full: it ran out of time, or a
       * frame did not answer. An unread frame may overflow or read badly and
       * nothing says so; warnings from the frames that were read still follow.
       */
      readonly kind: "design-not-measured";
      readonly blockId: string;
    }
  | {
      /**
       * An inline Canvas drawn taller than the thread shows whole: past `cap`
       * the thread fades it behind Show the whole Canvas. Measured in the
       * drawn page, so it is reported only when a browser drew the picture.
       */
      readonly kind: "inline-past-cap";
      readonly height: number;
      readonly cap: number;
    }
  | {
      /**
       * A flow screen no transition reaches and that is not the flow's first
       * screen: the reader can walk to every other screen, and this one sits
       * alone. Computed from the document, so it is reported whether or not a
       * browser drew the picture.
       */
      readonly kind: "flow-unreachable-screen";
      readonly blockId: string;
      readonly screenId: string;
      readonly label: string;
    }
  | {
      /** A slide asking its reader to read more than a slide holds; notes never count. */
      readonly kind: "deck-slide-wordy";
      readonly blockId: string;
      readonly slideId: string;
      readonly words: number;
      readonly budget: number;
    }
  | {
      /** A diagram slide with more nodes or crossing lines than a slide carries. */
      readonly kind: "deck-diagram-dense";
      readonly blockId: string;
      readonly slideId: string;
      readonly nodes: number;
      readonly crossings: number;
    }
  | {
      /** A diagram with more nodes or crossing lines than its drawn size keeps readable. */
      readonly kind: "diagram-dense";
      readonly blockId: string;
      readonly nodes: number;
      readonly crossings: number;
    }
  | {
      /** The smallest text on a slide frame, below the slide's floor for it. */
      readonly kind: "slide-text-small";
      readonly blockId: string;
      readonly frameId: string;
      readonly text: string;
      readonly fontPx: number;
      readonly minimumPx: number;
    }
  | {
      /** Text on a slide frame that runs into the safe margins. */
      readonly kind: "slide-text-outside-margins";
      readonly blockId: string;
      readonly frameId: string;
      readonly text: string;
    }
  | {
      /** Text on a slide frame set over a picture with no scrim behind it. */
      readonly kind: "slide-text-over-picture";
      readonly blockId: string;
      readonly frameId: string;
      readonly text: string;
    }
  | {
      /**
       * A deck whose design slides do not share one header or footer: the
       * slides named draw it elsewhere, differently, or not at all. Title
       * and section slides are left out, as they set their own frame.
       */
      readonly kind: "deck-frame-inconsistent";
      readonly blockId: string;
      readonly part: "header" | "footer";
      readonly slideIds: ReadonlyArray<string>;
    }
  /**
   * What a reader of the finished document would trip over: a skipped
   * heading level, a paragraph past its budget, a table wider than the page,
   * an image without a description, a footnote call with no note.
   */
  | CanvasDocumentCheck
  /**
   * What a reader of a sheet would trip over: formula errors, by count and
   * cell, and a column named only by its letter or a placeholder.
   */
  | CanvasSheetCheck
  /**
   * What a reader of a chart would trip over: more than six series, a pie or
   * donut of more than six slices, and no title stating the finding.
   */
  | CanvasChartCheck;

/**
 * What the browser measured in the drawn design frames, as warnings, in the
 * order the designs were drawn: each design's script errors, then its motion
 * under Reduce motion, then its frames that overflow, then its worst-reading
 * text per frame.
 */
export function canvasPreviewDesignWarnings(
  designs: ReadonlyArray<CanvasPreviewDesignReading>,
  blocks: ReadonlyArray<CanvasBlock> = [],
): ReadonlyArray<CanvasPreviewWarning> {
  const warnings: CanvasPreviewWarning[] = [];
  for (const design of designs) {
    for (const message of design.scriptErrors) {
      warnings.push({ kind: "design-script-error", blockId: design.blockId, message });
    }
    if (design.reducedMotion !== undefined) {
      warnings.push({
        kind: "design-moves-under-reduced-motion",
        blockId: design.blockId,
        ...design.reducedMotion,
      });
    }
    if (!design.measured) {
      warnings.push({ kind: "design-not-measured", blockId: design.blockId });
    }
    for (const frame of design.overflow) {
      warnings.push({ kind: "design-frame-overflow", blockId: design.blockId, ...frame });
    }
    for (const frame of design.contrast) {
      warnings.push({ kind: "design-contrast-below-target", blockId: design.blockId, ...frame });
    }
    for (const slide of design.slides ?? []) {
      const { blockId } = design;
      const { frameId } = slide;
      if (slide.small !== undefined) {
        warnings.push({ kind: "slide-text-small", blockId, frameId, ...slide.small });
      }
      if (slide.outside !== undefined) {
        warnings.push({
          kind: "slide-text-outside-margins",
          blockId,
          frameId,
          text: slide.outside,
        });
      }
      if (slide.unscrimmed !== undefined) {
        warnings.push({
          kind: "slide-text-over-picture",
          blockId,
          frameId,
          text: slide.unscrimmed,
        });
      }
    }
  }
  warnings.push(...deckFrameWarnings(designs, blocks));
  return warnings;
}

/** How far a header or footer may move between slides before it reads as a jump. */
const DECK_FRAME_TOLERANCE_PX = 4;

/**
 * A deck's design slides should share one header and one footer: the same
 * words in the same place. The first slide that is not a title or section
 * slide sets them, and every later one that differs is named.
 */
function deckFrameWarnings(
  designs: ReadonlyArray<CanvasPreviewDesignReading>,
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasPreviewWarning> {
  const readings = new Map<string, NonNullable<CanvasPreviewDesignReading["slides"]>[number]>();
  for (const design of designs) {
    for (const slide of design.slides ?? [])
      readings.set(`${design.blockId}\n${slide.frameId}`, slide);
  }
  if (readings.size === 0) return [];
  const warnings: CanvasPreviewWarning[] = [];
  for (const deck of blocks) {
    if (deck.kind !== "deck") continue;
    const shown = canvasDeckSlideBlocks(deck, blocks).flatMap(({ slide, block }) => {
      if (block.kind !== "design" || slide.frameId === undefined) return [];
      const reading = readings.get(`${String(block.blockId)}\n${String(slide.frameId)}`);
      return reading === undefined || reading.opening
        ? []
        : [{ slideId: String(slide.slideId), reading }];
    });
    for (const part of ["header", "footer"] as const) {
      const reference = shown[0]?.reading[part];
      const differing = shown.slice(1).flatMap(({ slideId, reading }) => {
        const own = reading[part];
        if (reference === undefined) return own === undefined ? [] : [slideId];
        const same =
          own !== undefined &&
          own.text === reference.text &&
          Math.abs(own.x - reference.x) <= DECK_FRAME_TOLERANCE_PX &&
          Math.abs(own.y - reference.y) <= DECK_FRAME_TOLERANCE_PX &&
          Math.abs(own.width - reference.width) <= DECK_FRAME_TOLERANCE_PX &&
          Math.abs(own.height - reference.height) <= DECK_FRAME_TOLERANCE_PX;
        return same ? [] : [slideId];
      });
      if (differing.length > 0) {
        warnings.push({
          kind: "deck-frame-inconsistent",
          blockId: String(deck.blockId),
          part,
          slideIds: differing,
        });
      }
    }
  }
  return warnings;
}

/**
 * What a deck's slides ask of their reader, from the document alone: a slide
 * past the word budget, and a diagram with more nodes or crossings than a
 * slide carries.
 */
function deckWarnings(
  deck: Extract<CanvasBlock, { readonly kind: "deck" }>,
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasPreviewWarning> {
  const warnings: CanvasPreviewWarning[] = [];
  const blockId = String(deck.blockId);
  for (const { slide, block } of canvasDeckSlideBlocks(deck, blocks)) {
    const slideId = String(slide.slideId);
    const words = canvasDeckSlideWords(slide, block);
    if (words > CANVAS_DECK_SLIDE_WORD_BUDGET) {
      warnings.push({
        kind: "deck-slide-wordy",
        blockId,
        slideId,
        words,
        budget: CANVAS_DECK_SLIDE_WORD_BUDGET,
      });
    }
    if (block.kind === "diagram") {
      const { nodes, crossings } = diagramDensity(block);
      if (nodes > CANVAS_DECK_DIAGRAM_MAX_NODES || crossings > CANVAS_DECK_DIAGRAM_MAX_CROSSINGS) {
        warnings.push({ kind: "deck-diagram-dense", blockId, slideId, nodes, crossings });
      }
    }
  }
  return warnings;
}

/** A diagram's node count, and how many of its laid-out edges cross. */
function diagramDensity(block: Extract<CanvasBlock, { readonly kind: "diagram" }>): {
  readonly nodes: number;
  readonly crossings: number;
} {
  const layout = layoutCanvasDiagram(block);
  const ends = new Map(block.edges.map((edge) => [String(edge.edgeId), edge]));
  const crossings = canvasDiagramCrossings(
    layout.edges.flatMap((route) => {
      const edge = ends.get(route.edgeId);
      return edge === undefined
        ? []
        : [{ source: String(edge.source), target: String(edge.target), points: route.points }];
    }),
  );
  return { nodes: block.nodes.length, crossings };
}

/** A diagram in the document with more than its drawn size keeps readable. */
function diagramWarnings(
  block: Extract<CanvasBlock, { readonly kind: "diagram" }>,
): ReadonlyArray<CanvasPreviewWarning> {
  const { nodes, crossings } = diagramDensity(block);
  return nodes > CANVAS_DIAGRAM_READABLE_NODES || crossings > CANVAS_DIAGRAM_MAX_CROSSINGS
    ? [{ kind: "diagram-dense", blockId: String(block.blockId), nodes, crossings }]
    : [];
}

/**
 * The colours a preview is drawn against, resolved from the chosen theme.
 *
 * Passed in rather than read from the document: a Canvas carries no theme, and
 * a preview is a look at how this document reads under one. Resolving the
 * palette at the boundary is what lets the contrast reading be a real
 * measurement instead of an assumption about the built-in theme.
 */
export interface CanvasPreviewPalette {
  /** The reading surface a block sits on. */
  readonly workspace: string;
  /** Primary ink: headings and values. */
  readonly ink: string;
  /** Secondary ink: axis labels and legend text. */
  readonly muted: string;
  /** The scarce accent, used for single-hue marks. */
  readonly accent: string;
  /** The categorical series hues in their fixed order. */
  readonly series: ReadonlyArray<string>;
}

export interface CanvasPreviewWarningInput {
  readonly definition: Pick<CanvasDefinition, "blocks"> &
    Partial<Pick<CanvasDefinition, "document">>;
  /** The drawn width in CSS pixels; the same number the renderer is given. */
  readonly width: number;
  readonly palette: CanvasPreviewPalette;
  /**
   * Each design's images as the host resolved them for this preview, by block
   * id. A design missing here was not resolved, and its declared images read
   * as refused, which is what a reader would see.
   */
  readonly designAssets?: ReadonlyMap<string, ReadonlyArray<CanvasDesignAssetResolution>>;
}

/** A categorical mark must clear the 3:1 a graphical object needs (WCAG 1.4.11). */
const MARK_CONTRAST_TARGET = 3;
/** A series label is small text and must clear the normal-text target. */
const TEXT_CONTRAST_TARGET = 4.5;
/** One legend entry is a hue swatch and a short label; this is its band. */
const LEGEND_ENTRY_PX = 96;
/** Pie and donut legends toggle every slice up to the catalog's own bound. */
const PART_TO_WHOLE_LEGEND_LIMIT = 24;
/** The plot's padding and axis gutter, removed before a slot is measured. */
const PLOT_CHROME_PX = 48;
/** A character of the 11px axis label, in CSS pixels. */
const AXIS_CHARACTER_PX = 6.4;

/**
 * Everything this document would read badly as, at this width and theme.
 *
 * Ordered by block, so the report follows the document; a caller that shows
 * the first warning shows the one highest in the Canvas.
 */
export function canvasPreviewWarnings(
  input: CanvasPreviewWarningInput,
): ReadonlyArray<CanvasPreviewWarning> {
  const warnings: CanvasPreviewWarning[] = [];
  // A block placed in a dashboard is drawn at its cell's width, not the
  // document's, so it is measured there; otherwise a chart in a quarter of a
  // wide grid would clip labels that the full width would hold.
  const cellWidths = new Map<string, number>();
  // A dashboard inside a tab or column is measured the same way.
  const items = canvasReadingOrder(input.definition.blocks).flatMap((item) =>
    item.kind === "group" ? item.sections.flat() : [item],
  );
  for (const item of items) {
    if (item.kind !== "dashboard") continue;
    for (const cell of item.cells) {
      cellWidths.set(
        String(cell.block.blockId),
        canvasDashboardCellWidth({
          gridWidth: input.width,
          columns: item.columns,
          span: cell.span,
          kind: cell.block.kind,
        }),
      );
    }
  }
  for (const block of input.definition.blocks) {
    const width = cellWidths.get(String(block.blockId));
    warnings.push(...blockWarnings(block, width === undefined ? input : { ...input, width }));
  }
  warnings.push(...canvasDocumentChecks(input.definition));
  warnings.push(...canvasSheetChecks(input.definition.blocks));
  warnings.push(...canvasChartChecks(input.definition.blocks));
  return warnings;
}

function blockWarnings(
  block: CanvasBlock,
  input: CanvasPreviewWarningInput,
): ReadonlyArray<CanvasPreviewWarning> {
  switch (block.kind) {
    case "chart":
      return chartWarnings(block, input);
    case "bar-list":
      return barListWarnings(block, input);
    case "design":
      return designAssetWarnings(block, input);
    case "image":
      return generatedImageWarnings(block, input);
    case "flow":
      return flowWarnings(block, input.definition.blocks);
    case "deck":
      return deckWarnings(block, input.definition.blocks);
    case "diagram":
      return diagramWarnings(block);
    default:
      return [];
  }
}

/**
 * A flow's screens should all be reachable: a screen no transition reaches,
 * that is not the flow's first screen, sits on the board where no walk
 * through the app can arrive, so the author hears about it. The label is the
 * one the board draws, from the same layout.
 */
function flowWarnings(
  block: Extract<CanvasBlock, { readonly kind: "flow" }>,
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasPreviewWarning> {
  const sources = blocks.filter(
    (candidate) => candidate.kind === "mockup" || candidate.kind === "design",
  ) as ReadonlyArray<CanvasFlowScreenSourceBlock>;
  const layout = layoutCanvasFlow(block, sources);
  const first = String(block.screens[0]?.screenId ?? "");
  const reached = new Set(block.edges.map((edge) => String(edge.toScreenId)));
  const warnings: CanvasPreviewWarning[] = [];
  for (const screen of layout.screens) {
    if (reached.has(screen.screenId) || screen.screenId === first) continue;
    warnings.push({
      kind: "flow-unreachable-screen",
      blockId: block.blockId,
      screenId: screen.screenId,
      label: screen.label,
    });
  }
  return warnings;
}

function chartWarnings(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  input: CanvasPreviewWarningInput,
): ReadonlyArray<CanvasPreviewWarning> {
  const warnings: CanvasPreviewWarning[] = [];
  // A sankey draws flows rather than series, and its node labels sit beside
  // their columns rather than in category slots; its legend toggles at most the
  // catalog's bound, like a pie's. What it can still get wrong is contrast.
  if (block.chartType === "sankey") {
    return contrastWarnings(block.blockId, input.palette);
  }
  if (block.series.length === 0) {
    warnings.push({ kind: "empty-series", blockId: block.blockId });
    return warnings;
  }
  for (const series of block.series) {
    if (series.points.every((point) => point.y === 0)) {
      warnings.push({ kind: "empty-series", blockId: block.blockId, seriesLabel: series.label });
    }
  }
  const legendLimit = legendCapacity(block, input.width);
  if (block.series.length > legendLimit) {
    warnings.push({
      kind: "legend-overflow",
      blockId: block.blockId,
      seriesCount: block.series.length,
      fits: legendLimit,
    });
  }
  // A funnel's stages, a radar's axes, a bullet's rows, and a slope's ends are
  // labelled beside their marks, not in a slot per category, so the slot
  // measure does not apply to them.
  if (
    block.chartType !== "funnel" &&
    block.chartType !== "radar" &&
    block.chartType !== "bullet" &&
    block.chartType !== "slope"
  ) {
    warnings.push(...clippedChartLabels(block, input.width));
  }
  warnings.push(...overlappingChartNotes(block, input.width));
  warnings.push(...contrastWarnings(block.blockId, input.palette));
  return warnings;
}

/** The window's upright plot, as `ChartBlock` draws it. */
const CHART_PLOT_HEIGHT_PX = 200;
const CHART_PLOT_PAD = { top: 12, right: 12, bottom: 28 } as const;
/** A line's first and last points sit this far in from the plot's edges. */
const CHART_LINE_INSET_PX = 12;
/** A callout's baseline sits this far above its point, past the dot's ring. */
const CHART_NOTE_RISE_PX = 10;
/** Within this of an edge a callout reads inward rather than centred. */
const CHART_NOTE_EDGE_PX = 48;
/** A callout's line of extra-small text, top to baseline and below it. */
const CHART_NOTE_ASCENT_PX = 10;
const CHART_NOTE_DESCENT_PX = 3;
/** A bar's written value takes this much above it, which its callout clears. */
const CHART_VALUE_LABEL_PX = 14;
/** A chart reports at most this many pairs, so one crowded chart cannot fill the list. */
const CHART_NOTE_OVERLAPS_REPORTED = 4;

/**
 * Callouts that would be drawn over each other on an upright chart, which
 * sets each just above its point and never moves one aside: two notes on
 * neighbouring points of a narrow chart, or on one category of two series
 * whose readings are close. The geometry is the window's own (`ChartBlock`),
 * measured at the preview's width, so the warning is what the person sees.
 */
function overlappingChartNotes(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  width: number,
): ReadonlyArray<CanvasPreviewWarning> {
  const type = block.chartType;
  const cartesian =
    type === "line" ||
    type === "area" ||
    type === "scatter" ||
    type === "bar" ||
    type === "distribution" ||
    type === "grouped-bar";
  if (!cartesian || block.orientation === "horizontal" || block.smallMultiples === true) return [];
  const series = block.series;
  const count = Math.max(0, ...series.map((each) => each.points.length));
  if (!series.some((each) => each.points.some((point) => point.note !== undefined))) return [];
  const barLike = type === "bar" || type === "distribution" || type === "grouped-bar";
  const axis = canvasChartValueAxis({
    values: canvasChartAxisValues(block),
    scale: block.scale,
    includeZero: barLike || type === "area",
  });
  const left = PLOT_CHROME_PX - CHART_PLOT_PAD.right;
  const right = Math.max(left + 40, width - CHART_PLOT_PAD.right);
  const top = CHART_PLOT_PAD.top + ((block.referenceLines?.length ?? 0) > 0 ? 8 : 0);
  const bottom = CHART_PLOT_HEIGHT_PX - CHART_PLOT_PAD.bottom;
  const span = right - left;
  const slot = count > 0 ? span / count : 0;
  const yAt = (value: number) => bottom - canvasChartAxisShare(axis, value) * (bottom - top);
  const xAt = (index: number) =>
    barLike
      ? left + slot * (index + 0.5)
      : count <= 1
        ? left + span / 2
        : left + CHART_LINE_INSET_PX + (index / (count - 1)) * (span - CHART_LINE_INSET_PX * 2);
  const gap = series.length > 1 && type !== "distribution" ? CHART_BAR_GAP : 0;
  const groupWidth =
    type === "grouped-bar"
      ? Math.min(slot * 0.78, 24 * series.length + gap * (series.length - 1))
      : Math.min(slot * 0.64, 48);
  const barWidth = Math.max(
    2,
    (groupWidth - gap * Math.max(0, series.length - 1)) / Math.max(1, series.length),
  );
  const base = yAt(canvasChartBarBase(axis));
  const valueRoom = slot / Math.max(1, series.length);
  const boxes = series.flatMap((each, order) =>
    each.points.flatMap((point, index) => {
      if (point.note === undefined) return [];
      const x = barLike
        ? xAt(index) - groupWidth / 2 + order * (barWidth + gap) + barWidth / 2
        : xAt(index);
      const written =
        block.valueLabels === true &&
        formatCanvasChartReading(point.y, block).length * 6 <= valueRoom;
      const anchor = barLike
        ? Math.min(base, yAt(point.y)) - (written ? CHART_VALUE_LABEL_PX : 0)
        : yAt(point.y);
      const baseline = Math.max(top + 8, anchor - CHART_NOTE_RISE_PX);
      const textWidth = estimatedLabelPx(point.note);
      const from =
        x > right - CHART_NOTE_EDGE_PX
          ? x - textWidth
          : x < left + CHART_NOTE_EDGE_PX
            ? x
            : x - textWidth / 2;
      return [
        {
          note: point.note,
          left: from,
          right: from + textWidth,
          top: baseline - CHART_NOTE_ASCENT_PX,
          bottom: baseline + CHART_NOTE_DESCENT_PX,
          index,
        },
      ];
    }),
  );
  boxes.sort((a, b) => a.index - b.index || a.left - b.left);
  const warnings: CanvasPreviewWarning[] = [];
  for (const [at, box] of boxes.entries()) {
    for (const other of boxes.slice(at + 1)) {
      if (warnings.length >= CHART_NOTE_OVERLAPS_REPORTED) return warnings;
      const overlaps =
        box.left < other.right &&
        other.left < box.right &&
        box.top < other.bottom &&
        other.top < box.bottom;
      if (overlaps) {
        warnings.push({
          kind: "overlapping-labels",
          blockId: block.blockId,
          labels: [box.note, other.note],
        });
      }
    }
  }
  return warnings;
}

/**
 * The legend entries that fit one row before wrapping counts as overflow.
 *
 * A pie or donut legend toggles up to the catalog's own bound; a categorical
 * legend lists every series, so its fit shrinks with the frame.
 */
function legendCapacity(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  width: number,
): number {
  if (block.chartType === "pie" || block.chartType === "donut") {
    return PART_TO_WHOLE_LEGEND_LIMIT;
  }
  // A funnel is one series and draws no legend; a waterfall and a bullet chart
  // are one series and key their marks in a fixed few entries.
  if (
    block.chartType === "funnel" ||
    block.chartType === "waterfall" ||
    block.chartType === "bullet"
  ) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(1, Math.floor((width - PLOT_CHROME_PX) / LEGEND_ENTRY_PX));
}

/**
 * Category labels whose slot cannot hold them.
 *
 * The renderer truncates a label with an ellipsis rather than wrapping or
 * shrinking it, so a label past its slot is drawn as a fragment. Measuring it
 * here is the difference between the agent seeing that and the person seeing it.
 */
function clippedChartLabels(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  width: number,
): ReadonlyArray<CanvasPreviewWarning> {
  const first = block.series[0];
  if (first === undefined) return [];
  // A chart on its side names its categories in a gutter the shared layout
  // sizes, and cuts a longer name there exactly as the screen does.
  if (block.orientation === "horizontal") {
    const layout = layoutCanvasHorizontalBars({ block, width: width - PLOT_CHROME_PX });
    return layout.categories
      .filter((category) => category.text !== category.label)
      .map((category) => ({
        kind: "clipped-label" as const,
        blockId: block.blockId,
        label: category.label,
        availablePx: Math.round(layout.plot.left),
      }));
  }
  const slots = first.points.length;
  const availablePx = (width - PLOT_CHROME_PX) / slots;
  return first.points
    .filter((point) => typeof point.x === "string")
    .filter((point) => estimatedLabelPx(String(point.x)) > availablePx)
    .map((point) => ({
      kind: "clipped-label" as const,
      blockId: block.blockId,
      label: String(point.x),
      availablePx: Math.round(availablePx),
    }));
}

function designAssetWarnings(
  block: Extract<CanvasBlock, { readonly kind: "design" }>,
  input: CanvasPreviewWarningInput,
): ReadonlyArray<CanvasPreviewWarning> {
  const resolved = input.designAssets?.get(String(block.blockId));
  const warnings: CanvasPreviewWarning[] = [];
  for (const asset of block.assets ?? []) {
    const id = String(asset.assetId);
    const outcome = resolved?.find((entry) => String(entry.assetId) === id);
    if (outcome?.status === "resolved" || outcome?.onItsWay === true) continue;
    const reference = `${CANVAS_DESIGN_ASSET_SCHEME}${id}`;
    const named = (markup: string | undefined) =>
      markup !== undefined && namesAsset(markup, reference);
    warnings.push({
      kind: "design-asset-unavailable",
      blockId: String(block.blockId),
      assetId: id,
      reason: outcome?.reason ?? "refused",
      frameIds: block.frames
        .filter((frame) => named(block.styles) || named(frame.html))
        .map((frame) => String(frame.frameId)),
    });
  }
  return warnings;
}

/**
 * An image block's picture the host could not draw, so the block says the
 * image is unavailable: a deleted job, an image from another Project's
 * thread, a Project file that is missing, changed, or not a raster image, a
 * capture that is gone, or one past the image cap. It has no frames to name.
 */
function generatedImageWarnings(
  block: Extract<CanvasBlock, { readonly kind: "image" }>,
  input: CanvasPreviewWarningInput,
): ReadonlyArray<CanvasPreviewWarning> {
  if (!canvasImageBlockDrawsPicture(block)) return [];
  const id = String(CANVAS_IMAGE_BLOCK_ASSET_ID);
  const outcome = input.designAssets
    ?.get(String(block.blockId))
    ?.find((entry) => String(entry.assetId) === id);
  if (outcome?.status === "resolved" || outcome?.onItsWay === true) return [];
  return [
    {
      kind: "design-asset-unavailable",
      blockId: String(block.blockId),
      assetId: id,
      reason: outcome?.reason ?? "refused",
      frameIds: [],
    },
  ];
}

/** Whether markup names this reference, not one whose id merely starts with it. */
function namesAsset(markup: string, reference: string): boolean {
  let at = markup.indexOf(reference);
  while (at !== -1) {
    if (!/[A-Za-z0-9._-]/.test(markup.charAt(at + reference.length))) return true;
    at = markup.indexOf(reference, at + reference.length);
  }
  return false;
}

function barListWarnings(
  block: Extract<CanvasBlock, { readonly kind: "bar-list" }>,
  input: CanvasPreviewWarningInput,
): ReadonlyArray<CanvasPreviewWarning> {
  const warnings: CanvasPreviewWarning[] = [];
  if (block.rows.every((row) => row.value === 0)) {
    warnings.push({ kind: "empty-series", blockId: block.blockId });
  }
  // A bar list reserves about half its width for the label column; a label past
  // that is drawn as a fragment, like a chart's category label.
  const labelPx = (input.width - PLOT_CHROME_PX) * 0.46;
  for (const row of block.rows) {
    if (estimatedLabelPx(row.label) > labelPx) {
      warnings.push({
        kind: "clipped-label",
        blockId: block.blockId,
        label: row.label,
        availablePx: Math.round(labelPx),
      });
    }
  }
  return warnings;
}

/**
 * Ink that does not clear its target on the surface it is drawn on.
 *
 * The marks carry the series hues and are judged as graphical objects; the
 * series labels are drawn in the muted ink and are judged as text. A built-in
 * theme clears both, so this fires for a theme whose palette does not — the
 * reading is a measurement, not a promise.
 */
function contrastWarnings(
  blockId: string,
  palette: CanvasPreviewPalette,
): ReadonlyArray<CanvasPreviewWarning> {
  const warnings: CanvasPreviewWarning[] = [];
  for (const hue of palette.series) {
    const ratio = contrastRatio(hue, palette.workspace);
    if (ratio < MARK_CONTRAST_TARGET) {
      warnings.push({
        kind: "contrast-below-target",
        blockId,
        foreground: hue,
        background: palette.workspace,
        ratio: Math.round(ratio * 100) / 100,
        target: MARK_CONTRAST_TARGET,
      });
      break;
    }
  }
  const labelRatio = contrastRatio(palette.muted, palette.workspace);
  if (labelRatio < TEXT_CONTRAST_TARGET) {
    warnings.push({
      kind: "contrast-below-target",
      blockId,
      foreground: palette.muted,
      background: palette.workspace,
      ratio: Math.round(labelRatio * 100) / 100,
      target: TEXT_CONTRAST_TARGET,
    });
  }
  return warnings;
}

function estimatedLabelPx(label: string): number {
  return label.length * AXIS_CHARACTER_PX;
}
