import {
  DEFAULT_ARTIFACT_PALETTE,
  type ArtifactThumbnailPalette,
} from "@octant/domain/artifact-picture-palette";
import {
  CANVAS_DESIGN_VIEWPORT,
  type CanvasBlock,
  type CanvasDefinition,
} from "@octant/contracts/canvas";
import { MAX_ARTIFACT_PREVIEW_CHARACTERS } from "@octant/contracts/artifact-library";
import { CHART_BAR_RADIUS, CHART_LINE_WIDTH, DEFAULT_LIGHT_TOKENS } from "@octant/theme";
import type { CanvasDiagramTone } from "@octant/contracts/canvas";
import { CANVAS_DIAGRAM_ICON_PATHS } from "@octant/domain/canvas-diagram-icons";
import {
  canvasDiagramNodeContent,
  layoutCanvasDiagram,
  type CanvasDiagramLayout,
} from "@octant/domain/canvas-diagram-layout";
import { layoutCanvasBullet } from "@octant/domain/canvas-bullet-layout";
import { layoutCanvasSankey } from "@octant/domain/canvas-sankey-layout";
import { layoutCanvasSlope } from "@octant/domain/canvas-slope-layout";
import { layoutCanvasWaterfall } from "@octant/domain/canvas-waterfall-layout";
import { formatCanvasNumber } from "@octant/domain/canvas-number-format";
import {
  layoutCanvasFlow,
  type CanvasFlowScreenSourceBlock,
} from "@octant/domain/canvas-flow-layout";
import { layoutCanvasTreemap } from "@octant/domain/canvas-treemap-layout";
import {
  HEATMAP_COLUMN_LABEL_GUTTER,
  HEATMAP_DAY_GAP,
  HEATMAP_DAY_SIZE,
  HEATMAP_ROW_LABEL_GUTTER,
  layoutCanvasHeatmapCalendar,
  layoutCanvasHeatmapMatrix,
} from "@octant/domain/canvas-heatmap-layout";
import {
  BAR_LIST_DEFAULT_VISIBLE_ROWS,
  layoutCanvasBarList,
} from "@octant/domain/canvas-bar-list-layout";
import { layoutCanvasComparisonMatrix } from "@octant/domain/canvas-comparison-matrix";
import {
  canvasReadingOrder,
  packCanvasDashboardGrid,
  type CanvasPlacedReadingItem,
  type CanvasReadingItem,
} from "@octant/domain/canvas-dashboard-layout";
import {
  canvasMockupCallouts,
  canvasMockupFrames,
  type CanvasMockupBranch,
} from "@octant/domain/canvas-mockup-outline";
import { ensureDesignLayerIds, readDesignFrameLayers } from "@octant/domain";
import { layoutCanvasMap } from "@octant/domain/canvas-map-layout";
import { layoutCanvasWhiteboard } from "@octant/domain/canvas-whiteboard-layout";

/**
 * Drawing an artifact, once.
 *
 * The library's preview cards and the storage mirror's rendered sidecars are
 * the same picture at different sizes, so they are the same code. Anything that
 * knows how a block looks belongs here; nothing here reads state, touches the
 * filesystem, or decides authority.
 *
 * The output is a self-contained SVG fragment: no external references, no
 * script, no fonts beyond the generic families every platform has. That is what
 * lets a card draw it inline and a sidecar be opened outside Octant.
 */

export const ARTIFACT_THUMBNAIL_SIZE = { width: 320, height: 200 } as const;
/** A sidecar is read, not glanced at, so it gets room for more of the document. */
export const ARTIFACT_SIDECAR_SIZE = { width: 640, height: 900 } as const;
const PADDING = 12;
/** The margin every card's picture keeps on all four sides, whatever it draws. */
const CARD_MARGIN = 18;
const ROW_GAP = 8;
/** The room a label keeps between itself and the next thing on its line. */
const LABEL_GAP = 5;
/** The room a page's own title takes over the first block. */
const TITLE_BAND = 26;

/** Blocks a preview draws. The rest advance the layout without ink of their own. */
const DRAWN_KINDS = new Set<CanvasBlock["kind"]>([
  "heading",
  "rich-text",
  "callout",
  "summary",
  "table",
  "key-value",
  "chart",
  "timeline",
  "diagram",
  "sequence",
  "state",
  "er",
  "swimlane",
  "mindmap",
  "mockup",
  "treemap",
  "heatmap",
  "design",
  "bar-list",
  "comparison-matrix",
  "math",
  "code-excerpt",
  "pseudocode",
  "diff",
  "metric",
  "progress",
  "status",
  "image",
  "video",
  "spreadsheet",
  "map",
  "whiteboard",
]);

/**
 * The ground, inks and accent of the look a Canvas wears, so its picture is
 * recognised by its colours as it is in the window. A look names all four; a
 * design system that leaves one out, or writes it as anything but a plain hex
 * colour, keeps the neutral inks.
 */
function lookPalette(
  designSystem: CanvasDefinition["designSystem"],
): ArtifactThumbnailPalette | undefined {
  const hex = (token: string): string | undefined => {
    const value = designSystem?.brand[token];
    return value !== undefined && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
  };
  const background = hex("color-background");
  const ink = hex("color-text");
  const muted = hex("color-muted");
  const accent = hex("color-primary");
  return background === undefined ||
    ink === undefined ||
    muted === undefined ||
    accent === undefined
    ? undefined
    : { background, ink, muted, accent };
}

/**
 * How much larger than on a page a card may draw a block that would otherwise
 * leave most of the card empty. A figure's marks grow well; one that carries
 * words stops sooner, so its labels stay smaller than the card's own title.
 */
const FIGURE_ZOOM: Partial<Record<CanvasBlock["kind"], number>> = {
  chart: 2.4,
  treemap: 2.4,
  heatmap: 2.4,
  timeline: 2.4,
  design: 2.4,
  mockup: 2.4,
  map: 3,
  whiteboard: 3,
  image: 4.4,
  video: 4.4,
  table: 2.4,
  spreadsheet: 2.4,
  "key-value": 2.4,
  "code-excerpt": 2.4,
  pseudocode: 2.4,
  diff: 2.4,
  diagram: 2,
  sequence: 2,
  state: 2,
  er: 2,
  swimlane: 1.6,
  mindmap: 2,
  metric: 1.9,
  status: 2,
  math: 1.5,
  "bar-list": 1.8,
  "comparison-matrix": 1.6,
};
/** The most a dashboard grows, while its grid keeps the columns it has at a page's size. */
const DASHBOARD_ZOOM = 1.5;
/**
 * The one size every card draws words at, a report's as a note's, and the least
 * it draws a figure at while there is room.
 */
const CARD_ZOOM = 1.25;
/** A phone's screen is narrow, so it grows to the card's height where a page stops at its width. */
const PHONE_ZOOM = 3.4;
/** The least a figure whose labels share the width still grows, so they are read. */
const LABELS_ZOOM = CARD_ZOOM;
/** What a label may ask of that width before it is cut: about eighteen letters. */
const LABEL_ROOM = 72;

/** The largest a card draws a figure, and nothing for prose. */
function figureZoom(item: PreviewItem): number | undefined {
  const width = ARTIFACT_THUMBNAIL_SIZE.width - CARD_MARGIN * 2;
  if (item.kind === "block") {
    // The options of a wide comparison need the whole width for their names.
    if (item.block.kind === "comparison-matrix" && item.block.options.length > 3) return 1;
    if (
      (item.block.kind === "design" && item.block.size === "phone") ||
      (item.block.kind === "mockup" && item.block.device === "phone")
    ) {
      return PHONE_ZOOM;
    }
    // A calendar draws no words, so the days of a few weeks can stand large.
    if (item.block.kind === "heatmap" && item.block.layout === "calendar") return 4;
    const most = FIGURE_ZOOM[item.block.kind];
    const labels = labelsWidth(item.block);
    return most === undefined || labels === undefined
      ? most
      : Math.min(most, Math.max(LABELS_ZOOM, width / labels));
  }
  if (item.kind === "flow") return 1;
  const columns = Math.min(item.columns, dashboardColumns(width));
  return Math.min(
    DASHBOARD_ZOOM,
    width / (columns * (DASHBOARD_MIN_COLUMN + DASHBOARD_GAP) - DASHBOARD_GAP),
  );
}

/** The width a figure needs for the labels it sets side by side, long ones cut. */
function labelsWidth(block: CanvasBlock): number | undefined {
  const across = (columns: number, gap: number, widths: ReadonlyArray<number>) =>
    columns * (Math.min(LABEL_ROOM, Math.max(0, ...widths)) + gap);
  switch (block.kind) {
    case "sequence": {
      const { actors, messages } = drawnSequence(block);
      return across(actors.length, LABEL_GAP, [
        ...actors.map((actor) => wordsWidth(actor.label, 7, 600)),
        ...messages.map((message) => wordsWidth(message.label, 7)),
      ]);
    }
    case "state": {
      const states = drawnStates(block);
      return across(
        states.length,
        STATE_GAP,
        states.map((state) => wordsWidth(state.label, 7)),
      );
    }
    case "er": {
      const entities = drawnEntities(block);
      return across(
        entities.length,
        ENTITY_GAP,
        entities.map((entity) => wordsWidth(entity.label, 7)),
      );
    }
    case "mindmap":
      return (
        MINDMAP_BRANCH_X +
        across(
          1,
          8,
          drawnMindmap(block).branches.map((branch) => wordsWidth(branch.label, 7)),
        )
      );
    default:
      return undefined;
  }
}

/**
 * The gallery's card-sized preview, bounded by what the listing contract accepts.
 *
 * The card names the artifact, so the picture leaves its title out. Every
 * picture keeps one margin, sets its words at one size and draws its lines
 * equally thin, so a shelf of them reads as one set; a figure grows to fill
 * what the words leave, and a page that holds one stands in the middle of the
 * card. What does not fit is left out rather than cut at the edge. A Canvas
 * with nothing to draw gives no picture, and the card shows its kind instead.
 */
export function renderArtifactThumbnail(
  definition: Pick<CanvasDefinition, "title" | "blocks" | "designSystem">,
  palette: ArtifactThumbnailPalette = lookPalette(definition.designSystem) ??
    DEFAULT_ARTIFACT_PALETTE,
): string {
  const { width, height } = ARTIFACT_THUMBNAIL_SIZE;
  const across = width - CARD_MARGIN * 2;
  const items = previewItems(definition.blocks);
  /** The items from the top of the card to `bottom`, figures up to `most` times their size. */
  const layOut = (most: number, bottom: number) => {
    const parts: string[] = [];
    let y = CARD_MARGIN;
    let grows = 0;
    let figures = 0;
    for (const item of items) {
      if (y > bottom) break;
      const limit = figureZoom(item);
      const at = (zoom: number) =>
        drawItem(
          item,
          0,
          palette,
          Math.floor(across / zoom) + PADDING * 2,
          (bottom - y) / zoom,
          definition.blocks,
        );
      let zoom = Math.min(limit ?? CARD_ZOOM, Math.max(most, CARD_ZOOM));
      let drawn = at(zoom);
      if (drawn === undefined) continue;
      if (parts.length > 0 && y + drawn.height * zoom > bottom) {
        // The first figure is what a page is known by, so it is drawn smaller
        // before it is left out. Words that do not fit end the picture.
        if (limit === undefined || figures > 0) break;
        zoom = Math.max(1, Math.floor(((bottom - y) / drawn.height) * 100) / 100);
        drawn = at(zoom) ?? drawn;
      }
      parts.push(
        `<g transform="translate(${String(round(CARD_MARGIN - PADDING * zoom))} ${String(round(y))}) scale(${String(zoom)})">${evenStrokes(drawn.markup, zoom)}</g>`,
      );
      if (limit !== undefined) figures += 1;
      if (limit !== undefined && limit > CARD_ZOOM) grows += drawn.height * zoom;
      y += drawn.height * zoom + ROW_GAP;
    }
    return { parts, height: y - ROW_GAP - CARD_MARGIN, grows, figures };
  };
  /** The picture of what fits above `bottom`, with its figures grown to fill it. */
  const picture = (bottom: number): string => {
    const natural = layOut(CARD_ZOOM, bottom);
    if (natural.parts.length === 0) return "";
    // Gaps, and the words beside a figure, keep their size: what grows shares the rest.
    const rest = bottom - CARD_MARGIN - (natural.height - natural.grows);
    const zoom =
      natural.grows === 0 ? 1 : Math.floor((rest / natural.grows) * CARD_ZOOM * 100) / 100;
    const page = zoom <= CARD_ZOOM ? natural : layOut(zoom, bottom);
    const spare = height - CARD_MARGIN * 2 - page.height;
    const body = page.parts.join("");
    return svgPage(
      width,
      height,
      palette,
      page.figures > 0 && spare > 1
        ? `<g transform="translate(0 ${String(round(spare / 2))})">${body}</g>`
        : body,
    );
  };
  // A picture over the limit is not cut, since half an SVG is not a smaller
  // picture: one that stops a row or two earlier is drawn in its place.
  for (const rows of [0, 1, 3]) {
    const markup = picture(height - CARD_MARGIN - rows * TITLE_BAND);
    if (markup.length <= MAX_ARTIFACT_PREVIEW_CHARACTERS) return markup;
  }
  return "";
}

/**
 * The same drawing with its lines as thin as at its own size. Grown with a
 * figure, a phone's outline was three times as heavy as a table's. An icon's
 * strokes are on its group, in the icon's own units, and stay.
 */
function evenStrokes(markup: string, zoom: number): string {
  return markup.replace(
    /(<(?!g )[^<>]* stroke-width=")([\d.]+)"/g,
    (_whole, before: string, thick: string) =>
      `${before}${String(hundredths(Number(thick) / zoom))}"`,
  );
}

/**
 * The page-sized render a mirrored sidecar carries, under the artifact's title.
 *
 * Like the card's picture it is a reading of the artifact's shape rather than a
 * faithful render: real text for the things a person recognises an artifact by
 * and the true geometry of the things whose shape is the recognisable part,
 * like a chart's bars or a diagram's nodes. It stops when it runs out of room.
 */
export function renderArtifactSidecarSvg(
  definition: Pick<CanvasDefinition, "title" | "blocks">,
  palette: ArtifactThumbnailPalette = DEFAULT_ARTIFACT_PALETTE,
): string {
  const { width, height } = ARTIFACT_SIDECAR_SIZE;
  const parts: string[] = [
    text(PADDING, PADDING + 11, clamp(definition.title, titleLength(width)), 13, palette.ink, 600),
  ];

  let y = PADDING + TITLE_BAND;
  for (const item of previewItems(definition.blocks)) {
    if (y > height - PADDING) break;
    const drawn = drawItem(item, y, palette, width, height - PADDING, definition.blocks);
    if (drawn === undefined) continue;
    parts.push(drawn.markup);
    y += drawn.height + ROW_GAP;
  }
  return svgPage(width, height, palette, parts.join(""));
}

/** One picture: its ground, and what is drawn on it. */
function svgPage(
  width: number,
  height: number,
  palette: ArtifactThumbnailPalette,
  body: string,
): string {
  const size = `width="${String(width)}" height="${String(height)}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(width)} ${String(height)}" ${size} role="img" font-family="system-ui, sans-serif"><rect ${size} fill="${palette.background}"/>${body}</svg>`;
}

type PreviewItem = Exclude<CanvasReadingItem<CanvasBlock>, { kind: "group" | "deck" }>;

/**
 * What a picture draws, in reading order. A tab's or column's children, a
 * dashboard among them, draw in the group's order as they would at the top
 * level, and a deck's slides draw as the blocks they show, so a Canvas whose
 * numbers sit in a deck still has a picture.
 */
function previewItems(blocks: ReadonlyArray<CanvasBlock>): ReadonlyArray<PreviewItem> {
  return canvasReadingOrder(blocks)
    .flatMap((item) => (item.kind === "group" ? item.sections.flat() : [item]))
    .flatMap((item) =>
      item.kind === "deck"
        ? item.slides.map((block) => ({ kind: "block" as const, block }))
        : [item],
    );
}

function drawItem(
  item: PreviewItem,
  y: number,
  palette: ArtifactThumbnailPalette,
  width: number,
  bottom: number,
  blocks: ReadonlyArray<CanvasBlock>,
): DrawnBlock | undefined {
  if (item.kind === "dashboard") return dashboardGrid(item, y, palette, width, bottom);
  if (item.kind === "flow") return flowBoard(item, y, palette, width, blocks);
  return DRAWN_KINDS.has(item.block.kind) ? drawBlock(item.block, y, palette, width) : undefined;
}

/** Roughly how many characters of title fit across a picture this wide. */
function titleLength(width: number): number {
  return Math.max(20, Math.floor((width - PADDING * 2) / 8));
}

interface DrawnBlock {
  readonly markup: string;
  readonly height: number;
}

function drawBlock(
  block: CanvasBlock,
  y: number,
  palette: ArtifactThumbnailPalette,
  canvasWidth: number,
): DrawnBlock | undefined {
  const width = canvasWidth - PADDING * 2;
  switch (block.kind) {
    case "heading":
      return {
        markup: text(PADDING, y + 9, fitted(block.text, width, 11, 600), 11, palette.ink, 600),
        height: 12,
      };
    case "rich-text":
    case "summary":
      return { markup: lines(y, block.kind === "summary" ? 2 : 3, width, palette), height: 20 };
    case "callout":
      return {
        markup:
          `<rect x="${String(PADDING)}" y="${String(y)}" width="${String(width)}" height="20" rx="3" fill="none" stroke="${palette.muted}" stroke-width="1"/>` +
          text(PADDING + 6, y + 13, fitted(block.text, width - 12, 8), 8, palette.ink),
        height: 20,
      };
    case "metric":
      return { markup: metric(block, y, width, palette), height: 30 };
    case "status":
      return {
        markup:
          text(PADDING, y + 8, fitted(block.label, width, 8), 8, palette.muted) +
          reading(String(block.value), y + 20, width, palette).markup,
        height: 22,
      };
    case "progress":
      return {
        markup:
          `<rect x="${String(PADDING)}" y="${String(y + 4)}" width="${String(width)}" height="6" rx="3" fill="${palette.muted}" opacity="0.4"/>` +
          `<rect x="${String(PADDING)}" y="${String(y + 4)}" width="${String(Math.round(width * clampUnit(block.value)))}" height="6" rx="3" fill="${palette.accent}"/>`,
        height: 12,
      };
    case "table":
    case "key-value":
    case "spreadsheet":
      return { markup: grid(y, width, palette), height: 34 };
    case "chart":
      return { markup: bars(block, y, width, palette), height: 44 };
    case "timeline":
      return { markup: timeline(y, width, palette), height: 18 };
    case "diagram":
      return diagram(block, y, width, palette);
    case "sequence":
      return sequence(block, y, width, palette);
    case "state":
      return { markup: stateMachine(block, y, width, palette), height: 34 };
    case "er":
      return erThumbnail(block, y, width, palette);
    case "swimlane":
      return swimlaneThumbnail(block, y, width, palette);
    case "mindmap":
      return mindmapThumbnail(block, y, width, palette);
    case "mockup":
      return { markup: mockupFrame(block, y, width, palette), height: 48 };
    case "treemap":
      return { markup: treemap(block, y, width, palette), height: CHART_HEIGHT };
    case "heatmap":
      return heatmap(block, y, width, palette);
    case "design":
      return { markup: designFrames(block, y, width, palette), height: 48 };
    case "bar-list":
      return { markup: barList(block, y, width, palette), height: barListHeight(block) };
    case "comparison-matrix":
      return {
        markup: comparisonMatrix(block, y, width, palette),
        height: comparisonMatrixHeight(block),
      };
    case "math":
      return { markup: math(block, y, width, palette, canvasWidth), height: 20 };
    case "map":
      return { markup: mapThumbnail(block, y, width, palette), height: 56 };
    case "whiteboard":
      return { markup: whiteboardThumbnail(block, y, width, palette), height: 56 };
    case "code-excerpt":
    case "pseudocode":
    case "diff":
      return { markup: codeLines(y, width, palette), height: 30 };
    case "image":
      return {
        markup: `<rect x="${String(PADDING)}" y="${String(y)}" width="${String(width)}" height="34" rx="3" fill="${palette.muted}" opacity="0.35"/>`,
        height: 34,
      };
    case "video": {
      const cx = Math.round(PADDING + width / 2);
      const cy = Math.round(y + 17);
      return {
        markup:
          `<rect x="${String(PADDING)}" y="${String(y)}" width="${String(width)}" height="34" rx="3" fill="${palette.muted}" opacity="0.35"/>` +
          `<polygon points="${String(cx - 5)},${String(cy - 6)} ${String(cx - 5)},${String(cy + 6)} ${String(cx + 6)},${String(cy)}" fill="${palette.ink}" opacity="0.75"/>`,
        height: 34,
      };
    }
    default:
      return undefined;
  }
}

const DASHBOARD_GAP = 6;
const DASHBOARD_INSET = 4;
/** The narrowest column a picture keeps before it draws fewer columns. */
const DASHBOARD_MIN_COLUMN = 64;

/** The columns a dashboard's grid has room for. */
function dashboardColumns(width: number): number {
  return Math.max(1, Math.floor((width + DASHBOARD_GAP) / (DASHBOARD_MIN_COLUMN + DASHBOARD_GAP)));
}

/**
 * A dashboard as its title over a grid of framed cells, packed in reading
 * order the way the screen's grid flows. Each cell draws its block exactly as
 * the block draws alone, at the cell's width, inside a nested viewport (which
 * clips by default), so a long label never spills into its neighbour. A narrow picture
 * draws fewer columns, as the screen does.
 */
function dashboardGrid(
  item: Extract<CanvasReadingItem<CanvasBlock>, { readonly kind: "dashboard" }>,
  y: number,
  palette: ArtifactThumbnailPalette,
  canvasWidth: number,
  bottom: number,
): DrawnBlock {
  const width = canvasWidth - PADDING * 2;
  const columns = Math.min(item.columns, dashboardColumns(width));
  const columnWidth = (width - DASHBOARD_GAP * (columns - 1)) / columns;
  const parts = [
    text(
      PADDING,
      y + 9,
      clamp(item.dashboard.title, titleLength(canvasWidth)),
      10,
      palette.ink,
      600,
    ),
  ];
  const packed = packCanvasDashboardGrid(item.cells, columns).map((cell) => {
    const cellWidth = columnWidth * cell.span + DASHBOARD_GAP * (cell.span - 1);
    const innerWidth = Math.max(1, cellWidth - DASHBOARD_INSET * 2);
    const drawn = DRAWN_KINDS.has(cell.block.kind)
      ? drawBlock(cell.block, DASHBOARD_INSET, palette, innerWidth + PADDING * 2)
      : undefined;
    return { cell, cellWidth, drawn };
  });
  let rowY = y + 16;
  const rows = new Set(packed.map(({ cell }) => cell.row));
  for (const row of [...rows].sort((a, b) => a - b)) {
    const inRow = packed.filter(({ cell }) => cell.row === row);
    const rowHeight =
      Math.max(...inRow.map(({ drawn }) => drawn?.height ?? 12)) + DASHBOARD_INSET * 2;
    // The grid stops at the first row the picture cannot hold whole: a row
    // cut through its cells reads as broken tiles, and the card's markup
    // budget is better left to the rows a person can read.
    if (row > 0 && rowY + rowHeight > bottom) break;
    for (const { cell, cellWidth, drawn } of inRow) {
      const x = PADDING + cell.column * (columnWidth + DASHBOARD_GAP);
      parts.push(
        `<svg x="${String(round(x))}" y="${String(round(rowY))}" width="${String(round(cellWidth))}" height="${String(rowHeight)}">` +
          `<rect x="0.5" y="0.5" width="${String(round(cellWidth - 1))}" height="${String(rowHeight - 1)}" rx="3" fill="none" stroke="${palette.muted}"/>` +
          (drawn === undefined
            ? ""
            : `<g transform="translate(${String(DASHBOARD_INSET - PADDING)} 0)">${drawn.markup}</g>`) +
          "</svg>",
      );
    }
    rowY += rowHeight + DASHBOARD_GAP;
  }
  return { markup: parts.join(""), height: rowY - DASHBOARD_GAP - y };
}

function lines(y: number, count: number, width: number, palette: ArtifactThumbnailPalette): string {
  return Array.from({ length: count }, (_unused, index) => {
    // The last line of a paragraph is short, which is what makes a stack of
    // bars read as prose rather than as a table.
    const lineWidth = index === count - 1 ? Math.round(width * 0.62) : width;
    return `<rect x="${String(PADDING)}" y="${String(y + index * 7)}" width="${String(lineWidth)}" height="3" rx="1.5" fill="${palette.muted}" opacity="0.55"/>`;
  }).join("");
}

function codeLines(y: number, width: number, palette: ArtifactThumbnailPalette): string {
  const widths = [0.72, 0.44, 0.86, 0.3];
  return (
    `<rect x="${String(PADDING)}" y="${String(y)}" width="${String(width)}" height="30" rx="3" fill="${palette.muted}" opacity="0.18"/>` +
    widths
      .map(
        (fraction, index) =>
          `<rect x="${String(PADDING + 6)}" y="${String(y + 5 + index * 6)}" width="${String(Math.round((width - 12) * fraction))}" height="2.5" rx="1.25" fill="${palette.accent}" opacity="0.7"/>`,
      )
      .join("")
  );
}

function grid(y: number, width: number, palette: ArtifactThumbnailPalette): string {
  const rows = 4;
  const columns = 3;
  const columnWidth = width / columns;
  const cells: string[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      cells.push(
        `<rect x="${String(Math.round(PADDING + column * columnWidth + 1))}" y="${String(y + row * 8)}" width="${String(Math.round(columnWidth - 3))}" height="5" rx="1" fill="${row === 0 ? palette.accent : palette.muted}" opacity="${row === 0 ? "0.75" : "0.4"}"/>`,
      );
    }
  }
  return cells.join("");
}

/** The picture area a chart block gets: `width` across, 44 down from `y`. */
const CHART_HEIGHT = 44;

function bars(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  // Each chart type draws its own shape, so a pie reads as a pie and a
  // bar-and-line chart keeps both of its marks. The real values, so a chart's
  // silhouette is its own rather than a stock one.
  switch (block.chartType) {
    case "pie":
    case "donut":
      return pie(block, y, width, palette, block.chartType === "donut");
    case "stacked-bar":
      return stackedColumns(block, y, width, palette);
    case "grouped-bar":
      return groupedColumns(block, y, width, palette, block.series.length);
    case "bar-line":
      return barAndLine(block, y, width, palette);
    case "funnel":
      return funnel(block, y, width, palette);
    case "radar":
      return radar(block, y, width, palette);
    case "sankey":
      return sankey(block, y, width, palette);
    case "waterfall":
      return waterfall(block, y, width, palette);
    case "bullet":
      return bullet(block, y, width, palette);
    case "slope":
      return slope(block, y, width, palette);
    default:
      return simpleBars(block, y, width, palette);
  }
}

/** The same steps the screen draws, from the shared layout; a total in the muted ink. */
function waterfall(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const points = (block.series[0]?.points ?? []).slice(0, 16);
  if (points.length === 0) return grid(y, width, palette);
  const layout = layoutCanvasWaterfall({
    points,
    width,
    height: CHART_HEIGHT,
    gutter: 0,
    top: 1,
    right: 0,
    bottom: 1,
  });
  return layout.bars
    .map((bar) =>
      bar.kind === "total"
        ? `<rect x="${String(round(PADDING + bar.left))}" y="${String(round(y + bar.top))}" width="${String(Math.max(2, round(bar.width)))}" height="${String(Math.max(1, round(bar.height)))}" rx="${String(CHART_BAR_RADIUS)}" fill="${palette.muted}" opacity="0.6"/>`
        : column(
            PADDING + bar.left,
            bar.width,
            y + bar.top,
            Math.max(1, bar.height),
            palette,
            bar.kind === "fall" ? 0.45 : 0.85,
          ),
    )
    .join("");
}

/** The same rows the screen draws: bands behind, a narrow reading, and a target tick. */
function bullet(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const points = (block.series[0]?.points ?? []).slice(0, 4);
  if (points.length === 0) return grid(y, width, palette);
  const rowHeight = Math.max(4, (CHART_HEIGHT - (points.length - 1) * 12) / points.length);
  const layout = layoutCanvasBullet({ points, width, gutter: 0, rowHeight, bottom: 0 });
  return layout.rows
    .map((row) =>
      [
        ...row.bandRects.map(
          (band) =>
            `<rect x="${String(round(PADDING + band.x))}" y="${String(round(y + row.top))}" width="${String(round(band.width))}" height="${String(round(row.height))}" fill="${palette.muted}" opacity="${opacityFor(0.4 - band.level * 0.1)}"/>`,
        ),
        column(PADDING + row.bar.x, row.bar.width, y + row.bar.y, row.bar.height, palette, 0.9),
        `<rect x="${String(round(PADDING + row.targetX - 1))}" y="${String(round(y + row.top))}" width="2" height="${String(round(row.height))}" fill="${palette.ink}"/>`,
      ].join(""),
    )
    .join("");
}

/** A line per series between the two category axes. */
function slope(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  if (block.series.length === 0) return grid(y, width, palette);
  const layout = layoutCanvasSlope({
    series: block.series.slice(0, 8),
    width,
    height: CHART_HEIGHT,
    gutter: width * 0.2,
    top: 2,
    bottom: 2,
  });
  const axes = [layout.x1, layout.x2]
    .map(
      (x) =>
        `<rect x="${String(round(PADDING + x))}" y="${String(y)}" width="1" height="${String(CHART_HEIGHT)}" fill="${palette.muted}" opacity="0.5"/>`,
    )
    .join("");
  const lines = layout.lines
    .map(
      (line, index) =>
        `<line x1="${String(round(PADDING + layout.x1))}" y1="${String(round(y + line.y1))}" x2="${String(round(PADDING + layout.x2))}" y2="${String(round(y + line.y2))}" stroke="${palette.accent}" stroke-width="${String(CHART_LINE_WIDTH)}" stroke-linecap="round" opacity="${opacityFor(0.9 - index * 0.12)}"/>`,
    )
    .join("");
  return `${axes}${lines}`;
}

/** Centred stages, each as wide as its share of the first, top to bottom. */
function funnel(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const stages = (block.series[0]?.points ?? []).slice(0, 8);
  const first = stages[0]?.y ?? 0;
  if (stages.length === 0 || first <= 0) return grid(y, width, palette);
  const row = CHART_HEIGHT / stages.length;
  return stages
    .map((stage, index) => {
      const share = Math.min(1, Math.max(0, stage.y / first));
      const barWidth = Math.max(2, width * share);
      return column(
        PADDING + (width - barWidth) / 2,
        barWidth,
        y + index * row + 0.5,
        Math.max(1.5, row - 1.5),
        palette,
        0.9 - index * 0.08,
      );
    })
    .join("");
}

/** Rings and spokes, with each series' outline on them. */
function radar(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const axes = block.series[0]?.points.length ?? 0;
  if (axes < 3) return grid(y, width, palette);
  const peak = Math.max(...block.series.flatMap((series) => series.points.map((p) => p.y)), 1);
  const cx = PADDING + width / 2;
  const cy = y + CHART_HEIGHT / 2;
  const radius = Math.min(CHART_HEIGHT / 2 - 1, width / 2);
  const point = (index: number, share: number) => {
    const angle = -Math.PI / 2 + (index / axes) * Math.PI * 2;
    return `${String(round(cx + Math.cos(angle) * radius * share))},${String(round(cy + Math.sin(angle) * radius * share))}`;
  };
  const rim = Array.from({ length: axes }, (_value, index) => point(index, 1)).join(" ");
  const shapes = block.series
    .slice(0, 4)
    .map((series, seriesIndex) => {
      const outline = series.points
        .map((reading, index) => point(index, Math.max(0, reading.y) / peak))
        .join(" ");
      return `<polygon points="${outline}" fill="${palette.accent}" fill-opacity="0.18" stroke="${palette.accent}" stroke-width="${String(CHART_LINE_WIDTH)}" opacity="${opacityFor(0.9 - seriesIndex * 0.2)}"/>`;
    })
    .join("");
  return `<polygon points="${rim}" fill="none" stroke="${palette.muted}" stroke-width="1" opacity="0.5"/>${shapes}`;
}

/** The same columns and bands the screen draws, from the shared layout. */
function sankey(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const links = block.links ?? [];
  if (links.length === 0) return grid(y, width, palette);
  const layout = layoutCanvasSankey(links, {
    width,
    height: CHART_HEIGHT,
    nodeWidth: 4,
    nodeGap: 2,
  });
  const bands = layout.links
    .map(
      (link) =>
        `<path d="${link.path}" transform="translate(${String(PADDING)} ${String(y)})" fill="${palette.accent}" opacity="0.3"/>`,
    )
    .join("");
  const nodes = layout.nodes
    .map(
      (node) =>
        `<rect x="${String(round(PADDING + node.x))}" y="${String(round(y + node.y))}" width="${String(node.width)}" height="${String(Math.max(1, round(node.height)))}" rx="1" fill="${palette.ink}" opacity="0.8"/>`,
    )
    .join("");
  return bands + nodes;
}

function pie(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
  ring: boolean,
): string {
  const slices = (block.series[0]?.points ?? []).slice(0, 12);
  if (slices.length === 0) return grid(y, width, palette);
  const values = slices.map((point) => Math.max(0, point.y));
  const total = values.reduce((sum, value) => sum + value, 0);
  const cx = Math.round(PADDING + width / 2);
  const cy = y + CHART_HEIGHT / 2;
  const radius = Math.min(19, Math.max(6, Math.round((width - 4) / 2)));
  if (total <= 0) {
    return `<circle cx="${String(cx)}" cy="${String(cy)}" r="${String(radius)}" fill="none" stroke="${palette.accent}" stroke-width="${String(CHART_LINE_WIDTH)}" opacity="0.75"/>`;
  }
  let angle = -Math.PI / 2;
  const wedges = values.map((value) => {
    const sweep = (value / total) * Math.PI * 2;
    const start = angle;
    angle += sweep;
    if (values.length === 1 || sweep >= Math.PI * 2 - 1e-9) {
      return `<circle cx="${String(cx)}" cy="${String(cy)}" r="${String(radius)}" fill="${palette.accent}" opacity="0.75"/>`;
    }
    const x1 = round(cx + radius * Math.cos(start));
    const y1 = round(cy + radius * Math.sin(start));
    const x2 = round(cx + radius * Math.cos(angle));
    const y2 = round(cy + radius * Math.sin(angle));
    const largeArc = sweep > Math.PI ? 1 : 0;
    return (
      `<path d="M ${String(cx)} ${String(cy)} L ${String(x1)} ${String(y1)} ` +
      `A ${String(radius)} ${String(radius)} 0 ${String(largeArc)} 1 ${String(x2)} ${String(y2)} Z" ` +
      `fill="${palette.accent}" opacity="${opacityFor(0.4 + 0.5 * (value / Math.max(...values)))}"/>`
    );
  });
  const hole = ring
    ? `<circle cx="${String(cx)}" cy="${String(cy)}" r="${String(Math.round(radius * 0.55))}" fill="${palette.background}"/>`
    : "";
  return wedges.join("") + hole;
}

function stackedColumns(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const categories = (block.series[0]?.points ?? []).slice(0, 12);
  if (categories.length === 0) return grid(y, width, palette);
  const totals = categories.map((_point, index) =>
    block.series.reduce((sum, series) => sum + Math.abs(series.points[index]?.y ?? 0), 0),
  );
  const peak = Math.max(...totals, 1);
  const slot = width / categories.length;
  return categories
    .map((_point, categoryIndex) => {
      let top = y + CHART_HEIGHT;
      const segments: string[] = [];
      for (const [seriesIndex, series] of block.series.entries()) {
        const value = Math.abs(series.points[categoryIndex]?.y ?? 0);
        if (value === 0) continue;
        const height = Math.max(1.5, Math.round((value / peak) * (CHART_HEIGHT - 4)));
        top -= height;
        segments.push(
          column(
            PADDING + (categoryIndex + (1 - BAR_SHARE) / 2) * slot,
            slot * BAR_SHARE,
            top,
            height,
            palette,
            0.9 - seriesIndex * 0.18,
          ),
        );
      }
      return segments.join("");
    })
    .join("");
}

function groupedColumns(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
  seriesCount: number,
): string {
  const categories = (block.series[0]?.points ?? []).slice(0, 12);
  if (categories.length === 0 || seriesCount === 0) return grid(y, width, palette);
  const peak = Math.max(
    ...block.series.flatMap((series) => series.points.map((point) => Math.abs(point.y))),
    1,
  );
  const slot = width / categories.length;
  const barWidth = Math.max(2, Math.floor((slot * BAR_SHARE) / seriesCount));
  const inset = (slot - barWidth * seriesCount) / 2;
  return categories
    .map((_point, categoryIndex) =>
      block.series
        .map((series, seriesIndex) => {
          const value = Math.abs(series.points[categoryIndex]?.y ?? 0);
          const height = Math.max(2, Math.round((value / peak) * (CHART_HEIGHT - 4)));
          const x = PADDING + categoryIndex * slot + inset + seriesIndex * barWidth;
          return column(
            x,
            barWidth,
            y + CHART_HEIGHT - height,
            height,
            palette,
            0.9 - seriesIndex * 0.18,
          );
        })
        .join(""),
    )
    .join("");
}

function barAndLine(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const barSeries = block.series.filter((series) => series.mark === "bar");
  const lineSeries = block.series.filter((series) => series.mark === "line");
  const categories = (block.series[0]?.points ?? []).slice(0, 12);
  if (categories.length === 0) return grid(y, width, palette);
  const columns = groupedColumns(
    { ...block, series: barSeries },
    y,
    width,
    palette,
    Math.max(barSeries.length, 1),
  );
  const peak = Math.max(
    ...block.series.flatMap((series) => series.points.map((point) => Math.abs(point.y))),
    1,
  );
  const slot = width / categories.length;
  const lines = lineSeries
    .map((series, seriesIndex) => {
      const points = categories
        .map((_point, index) => {
          const value = Math.abs(series.points[index]?.y ?? 0);
          const x = round(PADDING + index * slot + slot / 2);
          const lineY = round(y + CHART_HEIGHT - (value / peak) * (CHART_HEIGHT - 4) - 2);
          return `${String(x)},${String(lineY)}`;
        })
        .join(" ");
      if (points.length === 0) return "";
      return `<polyline points="${points}" fill="none" stroke="${palette.ink}" stroke-width="${String(CHART_LINE_WIDTH)}" opacity="${opacityFor(0.9 - seriesIndex * 0.2)}"/>`;
    })
    .join("");
  return columns + lines;
}

/** What of its place on the axis a category's bars take; the rest is air on both sides. */
const BAR_SHARE = 0.64;

function simpleBars(
  block: Extract<CanvasBlock, { readonly kind: "chart" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const values = block.series
    .flatMap((series) => series.points.map((point) => point.y))
    .slice(0, 12);
  if (values.length === 0) return grid(y, width, palette);
  const peak = Math.max(...values.map((value) => Math.abs(value)), 1);
  const slot = width / values.length;
  return values
    .map((value, index) => {
      const height = Math.max(2, Math.round((Math.abs(value) / peak) * (CHART_HEIGHT - 4)));
      return column(
        PADDING + (index + (1 - BAR_SHARE) / 2) * slot,
        slot * BAR_SHARE,
        y + CHART_HEIGHT - height,
        height,
        palette,
        0.75,
      );
    })
    .join("");
}

function column(
  x: number,
  width: number,
  top: number,
  height: number,
  palette: ArtifactThumbnailPalette,
  opacity: number,
): string {
  return `<rect x="${String(Math.round(x))}" y="${String(Math.round(top))}" width="${String(Math.max(2, Math.round(width)))}" height="${String(Math.round(height))}" rx="${String(CHART_BAR_RADIUS)}" fill="${palette.accent}" opacity="${opacityFor(opacity)}"/>`;
}

function round(value: number): number {
  return Math.round(value);
}

/** A width finer than a whole number, for what a zoom then draws. */
function hundredths(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Keep a series' opacity readable, however many series share the picture. */
function opacityFor(value: number): string {
  return String(Math.min(0.9, Math.max(0.25, Math.round(value * 100) / 100)));
}

function timeline(y: number, width: number, palette: ArtifactThumbnailPalette): string {
  const marks = 5;
  return (
    `<rect x="${String(PADDING)}" y="${String(y + 7)}" width="${String(width)}" height="2" rx="1" fill="${palette.muted}" opacity="0.5"/>` +
    Array.from(
      { length: marks },
      (_unused, index) =>
        `<circle cx="${String(Math.round(PADDING + (index * width) / (marks - 1)))}" cy="${String(y + 8)}" r="3" fill="${palette.accent}" opacity="0.8"/>`,
    ).join("")
  );
}

/**
 * A board drawn from the same domain layout the renderer uses, scaled into
 * the band: the same nodes in the same places, with their shapes, edge
 * styles, and group tones. Labels are drawn once the scale leaves them
 * legible, each cut to its box.
 */
function diagram(
  block: Extract<CanvasBlock, { readonly kind: "diagram" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): DrawnBlock {
  if (block.nodes.length === 0) return { markup: lines(y, 2, width, palette), height: 20 };
  const layout = layoutCanvasDiagram(block);
  const maxHeight = Math.round(width * 0.45);
  const scale = Math.min(1, width / layout.width, maxHeight / layout.height);
  return {
    markup: drawCanvasDiagramLayout(layout, palette, {
      x: PADDING + (width - layout.width * scale) / 2,
      y,
      scale,
      label: fitted,
    }),
    height: Math.ceil(layout.height * scale),
  };
}

/** A tone's ink on the export's light card, read from the default theme. */
function diagramToneInk(
  tone: CanvasDiagramTone | undefined,
  palette: ArtifactThumbnailPalette,
): string {
  switch (tone) {
    case "accent":
      return DEFAULT_LIGHT_TOKENS["accent-text"] ?? palette.accent;
    case "success":
      return DEFAULT_LIGHT_TOKENS["success-text"] ?? palette.accent;
    case "warning":
      return DEFAULT_LIGHT_TOKENS["warning-text"] ?? palette.accent;
    case "danger":
      return DEFAULT_LIGHT_TOKENS["danger-text"] ?? palette.accent;
    case "neutral":
    case undefined:
      return palette.muted;
    default: {
      const unhandled: never = tone;
      return unhandled;
    }
  }
}

/**
 * Draw a laid-out diagram as plain SVG elements: no ids, no markers, no
 * script, so several can sit in one document. Arrowheads are drawn as small
 * triangles on the last segment. `label` decides what text may leave the host,
 * and is told the width the words have and their size, so a picture can cut them.
 */
export function drawCanvasDiagramLayout(
  layout: CanvasDiagramLayout,
  palette: ArtifactThumbnailPalette,
  placement: {
    readonly x: number;
    readonly y: number;
    readonly scale: number;
    readonly label: (value: string, room: number, size: number) => string;
  },
): string {
  const { scale } = placement;
  const at = (value: number, origin: number) => round(origin + value * scale);
  const px = (value: number) => at(value, placement.x);
  const py = (value: number) => at(value, placement.y);
  const showLabels = scale >= 0.45;
  const fontSize = round(Math.max(6, 12 * scale));
  const parts: string[] = [];
  for (const group of layout.groups) {
    const ink = diagramToneInk(group.tone, palette);
    const fill = group.tone === undefined ? "none" : ink;
    parts.push(
      `<rect x="${String(px(group.x))}" y="${String(py(group.y))}" width="${String(round(group.width * scale))}" height="${String(round(group.height * scale))}" rx="${String(round(8 * scale))}" fill="${fill}" fill-opacity="${group.tone === undefined ? "0" : "0.08"}" stroke="${ink}" stroke-width="1"${group.tone === undefined ? ' stroke-dasharray="4 3"' : ""}/>`,
    );
    if (showLabels) {
      parts.push(
        text(
          px(group.x + 10),
          py(group.y + 15),
          placement.label(group.label, (group.width - 20) * scale, fontSize),
          fontSize,
          palette.ink,
        ),
      );
    }
  }
  for (const edge of layout.edges) {
    const ink = edge.tone === undefined ? palette.muted : diagramToneInk(edge.tone, palette);
    const points = edge.points.map((point) => `${String(px(point.x))},${String(py(point.y))}`);
    parts.push(
      `<polyline points="${points.join(" ")}" fill="none" stroke="${ink}" stroke-width="1.2"${edge.style === "dashed" ? ' stroke-dasharray="5 3"' : ""}/>`,
    );
    const end = edge.points.at(-1);
    const before = edge.points.at(-2);
    if (edge.style !== "line" && end !== undefined && before !== undefined) {
      const angle = Math.atan2(end.y - before.y, end.x - before.x);
      const size = Math.max(3, 8 * scale);
      const tip = { x: px(end.x), y: py(end.y) };
      const left = {
        x: round(tip.x - size * Math.cos(angle - Math.PI / 7)),
        y: round(tip.y - size * Math.sin(angle - Math.PI / 7)),
      };
      const right = {
        x: round(tip.x - size * Math.cos(angle + Math.PI / 7)),
        y: round(tip.y - size * Math.sin(angle + Math.PI / 7)),
      };
      parts.push(
        `<path d="M${String(tip.x)} ${String(tip.y)} L${String(left.x)} ${String(left.y)} L${String(right.x)} ${String(right.y)} Z" fill="${ink}"/>`,
      );
    }
    if (showLabels && edge.label !== undefined) {
      parts.push(
        text(
          px(edge.labelX),
          py(edge.labelY),
          // An edge's words stand in no box, and the layout keeps room for them.
          placement.label(edge.label, Infinity, fontSize),
          fontSize,
          palette.muted,
        ),
      );
    }
  }
  for (const node of layout.nodes) {
    const x = px(node.x);
    const y = py(node.y);
    const w = round(node.width * scale);
    const h = round(node.height * scale);
    const stroke = `fill="${palette.background}" stroke="${node.shape === "plain" ? palette.accent : palette.ink}" stroke-width="${node.shape === "plain" ? "1" : "1.3"}"`;
    parts.push(
      node.shape === "decision"
        ? `<polygon data-node-id="${escapeXml(node.nodeId)}" points="${String(round(x + w / 2))},${String(y)} ${String(x + w)},${String(round(y + h / 2))} ${String(round(x + w / 2))},${String(y + h)} ${String(x)},${String(round(y + h / 2))}" ${stroke}/>`
        : `<rect data-node-id="${escapeXml(node.nodeId)}" x="${String(x)}" y="${String(y)}" width="${String(w)}" height="${String(h)}" rx="${String(node.shape === "terminator" ? round(h / 2) : node.shape === "process" ? 1 : round(6 * scale))}" ${stroke}/>`,
    );
    if (showLabels) {
      // Icon, label, and subtitle sit where the board puts them, scaled with
      // the picture. An icon is a stroked 24-unit glyph, so it needs no image.
      const content = canvasDiagramNodeContent(node);
      // The words stand in the middle of what an icon leaves of the box. A
      // diamond is narrower at the top and the foot of its letters.
      const width =
        node.shape === "decision" ? node.width * 0.82 : (node.x + node.width - content.labelX) * 2;
      const room = (width - 8) * scale;
      if (content.icon !== undefined) {
        // Not rounded: the glyph's scale is a fraction of its 24-unit grid
        // (16px is 2/3 at full size), and a whole number would draw it at 24px
        // or collapse it to nothing in a thumbnail.
        const glyphScale = Math.round(((content.icon.size * scale) / 24) * 1000) / 1000;
        parts.push(
          `<g data-icon="${content.icon.name}" transform="translate(${String(px(content.icon.x))} ${String(py(content.icon.y))}) scale(${String(glyphScale)})" fill="none" stroke="${palette.muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${CANVAS_DIAGRAM_ICON_PATHS[content.icon.name].map((d) => `<path d="${d}"/>`).join("")}</g>`,
        );
      }
      parts.push(
        `<text x="${String(px(content.labelX))}" y="${String(py(content.labelY))}" font-size="${String(fontSize)}" fill="${palette.ink}" text-anchor="middle" dominant-baseline="middle">${escapeXml(placement.label(node.label, room, fontSize))}</text>`,
      );
      if (content.detail !== undefined) {
        const size = round(fontSize * 0.85);
        parts.push(
          `<text x="${String(px(content.detail.x))}" y="${String(py(content.detail.y))}" font-size="${String(size)}" fill="${palette.muted}" text-anchor="middle" dominant-baseline="middle">${escapeXml(placement.label(content.detail.text, room, size))}</text>`,
        );
      }
    }
  }
  return parts.join("");
}

type SequenceBlock = Extract<CanvasBlock, { readonly kind: "sequence" }>;

/**
 * What a picture draws of a sequence: its first actors, and the first messages
 * between them. One to an actor it does not draw is left out, as the board
 * leaves out one with an end missing.
 */
function drawnSequence(block: SequenceBlock) {
  const actors = block.participants.slice(0, 4);
  const place = new Map(actors.map((actor, index) => [String(actor.participantId), index]));
  const messages = block.messages
    .flatMap(({ label, ...message }) => {
      const from = place.get(String(message.from));
      const to = place.get(String(message.to));
      return from === undefined || to === undefined ? [] : [{ label, from, to }];
    })
    .slice(0, 5);
  return { actors, messages };
}

/**
 * A sequence as the board draws it: each name stands over its own lifeline,
 * and each message between the two lifelines it joins. Words are cut to the
 * room they have there.
 */
function sequence(
  block: SequenceBlock,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): DrawnBlock {
  const { actors, messages } = drawnSequence(block);
  if (actors.length === 0) return { markup: lines(y, 2, width, palette), height: 20 };
  const slot = width / actors.length;
  const height = 17 + Math.max(1, messages.length) * 18;
  const lifeline = (index: number) => round(PADDING + slot * (index + 0.5));
  const names = actors.map((actor, index) => {
    const x = lifeline(index);
    return (
      `<line x1="${String(x)}" y1="${String(y + 12)}" x2="${String(x)}" y2="${String(y + height)}" stroke="${palette.muted}" stroke-width="1" stroke-dasharray="2 2"/>` +
      text(x, y + 7, fitted(actor.label, slot - LABEL_GAP, 7, 600), 7, palette.ink, 600, "middle")
    );
  });
  const arrows = messages.map(({ label, from, to }, index) => {
    const lineY = y + 29 + index * 18;
    const start = lifeline(from);
    if (from === to) {
      // A message to oneself bends back. The last actor's has its room before it.
      const side = from > 0 && from === actors.length - 1 ? -1 : 1;
      const room = (actors.length === 1 ? slot / 2 : slot) - LABEL_GAP * 2;
      return (
        `<path d="M${String(start)} ${String(lineY - 5)}h${String(side * 6)}v5h${String(side * -6)}" fill="none" stroke="${palette.accent}" stroke-width="1.2"/>` +
        text(
          start + side * 9,
          lineY,
          fitted(label, room, 7),
          7,
          palette.ink,
          400,
          side < 0 ? "end" : "start",
        )
      );
    }
    const end = lifeline(to);
    const middle = round((start + end) / 2);
    const words = fitted(label, Math.abs(end - start) - LABEL_GAP, 7);
    // The lifeline a message passes stops behind its words.
    const ground = round(wordsWidth(words, 7) + 2);
    return (
      `<line x1="${String(start)}" y1="${String(lineY)}" x2="${String(end)}" y2="${String(lineY)}" stroke="${palette.accent}" stroke-width="1.2"/>` +
      (Math.abs(to - from) < 2
        ? ""
        : `<rect x="${String(round(middle - ground / 2))}" y="${String(lineY - 9)}" width="${String(ground)}" height="8" fill="${palette.background}"/>`) +
      text(middle, lineY - 3, words, 7, palette.ink, 400, "middle")
    );
  });
  return { markup: [...names, ...arrows].join(""), height };
}

type StateBlock = Extract<CanvasBlock, { readonly kind: "state" }>;

const STATE_GAP = 10;

/** The states a picture draws: the first that stand in no other state. */
function drawnStates(block: StateBlock) {
  return block.states.filter((state) => state.parentId === undefined).slice(0, 4);
}

function stateMachine(
  block: StateBlock,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const states = drawnStates(block);
  if (states.length === 0) return lines(y, 2, width, palette);
  const slot = (width + STATE_GAP) / states.length;
  const boxWidth = Math.max(24, Math.round(slot - STATE_GAP));
  const isMark = (index: number) => states[index]?.role !== undefined;
  const boxes = states
    .map((state, index) => {
      const x = Math.round(PADDING + index * slot);
      const mark =
        state.role === "initial" || state.role === "final"
          ? `<circle cx="${String(x + 8)}" cy="${String(y + 10)}" r="5" fill="${state.role === "initial" ? palette.accent : "none"}" stroke="${palette.accent}" stroke-width="1.2"/>`
          : `<rect x="${String(x)}" y="${String(y)}" width="${String(boxWidth)}" height="18" rx="3" fill="none" stroke="${palette.accent}" stroke-width="0.8"/>`;
      return mark + text(x, y + 32, fitted(state.label, boxWidth, 7), 7, palette.ink);
    })
    .join("");
  const arrows = block.transitions.slice(0, 3).map((transition, index) => {
    const from = states.findIndex((state) => String(state.stateId) === String(transition.source));
    const to = states.findIndex((state) => String(state.stateId) === String(transition.target));
    if (from < 0 || to < 0) return "";
    // A round mark is narrower than a box: its line starts and ends at its edge.
    const fromX = Math.round(PADDING + from * slot + (isMark(from) ? 13 : boxWidth));
    const toX = Math.round(PADDING + to * slot + (isMark(to) ? 3 : 0));
    return `<line x1="${String(fromX)}" y1="${String(y + 9)}" x2="${String(toX)}" y2="${String(y + 9 + index)}" stroke="${palette.muted}" stroke-width="1"/>`;
  });
  return arrows.join("") + boxes;
}

type ErBlock = Extract<CanvasBlock, { readonly kind: "er" }>;

const ENTITY_GAP = 12;

/** The entities a picture draws. */
function drawnEntities(block: ErBlock) {
  return block.entities.slice(0, 3);
}

/**
 * A schema thumbnail: entity boxes with a header bar and attribute lines, and
 * one connector between the first two, so the picture reads as a data model.
 */
function erThumbnail(
  block: ErBlock,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): DrawnBlock {
  const entities = drawnEntities(block);
  if (entities.length === 0) return { markup: lines(y, 2, width, palette), height: 20 };
  const slot = (width + ENTITY_GAP) / entities.length;
  const boxWidth = Math.max(40, Math.round(slot - ENTITY_GAP));
  const drawnRows = (entity: (typeof entities)[number]) => Math.min(entity.attributes.length, 3);
  const boxes = entities
    .map((entity, index) => {
      const x = Math.round(PADDING + index * slot);
      const rows = drawnRows(entity);
      const height = 14 + rows * 8;
      const header = `<rect x="${String(x)}" y="${String(y)}" width="${String(boxWidth)}" height="12" rx="2" fill="${palette.accent}" opacity="0.35"/>`;
      const frame = `<rect x="${String(x)}" y="${String(y)}" width="${String(boxWidth)}" height="${String(height)}" rx="3" fill="none" stroke="${palette.accent}" stroke-width="0.8"/>`;
      const attrLines = Array.from(
        { length: rows },
        (_unused, row) =>
          `<rect x="${String(x + 4)}" y="${String(y + 16 + row * 8)}" width="${String(Math.round(boxWidth * 0.62))}" height="3" rx="1.5" fill="${palette.muted}" opacity="0.6"/>`,
      ).join("");
      return (
        header +
        frame +
        attrLines +
        text(x, y + height + 9, fitted(entity.label, boxWidth, 7), 7, palette.ink)
      );
    })
    .join("");
  const connector =
    entities.length > 1
      ? `<line x1="${String(PADDING + boxWidth)}" y1="${String(y + 12)}" x2="${String(round(PADDING + slot))}" y2="${String(y + 12)}" stroke="${palette.muted}" stroke-width="1"/>`
      : "";
  return {
    markup: connector + boxes,
    height: 14 + Math.max(...entities.map(drawnRows)) * 8 + 11,
  };
}

/**
 * A lane thumbnail: stacked bands with a header column and the lane's first
 * step, so the picture reads as a process handed between owners. The lane and
 * its step are named, cut to their room, because the bundle's Markdown points
 * readers at this picture.
 */
function swimlaneThumbnail(
  block: Extract<CanvasBlock, { readonly kind: "swimlane" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): DrawnBlock {
  const lanes = block.lanes.slice(0, 3).map((lane) => ({
    name: lane.label,
    step: block.steps.find((entry) => String(entry.laneId) === String(lane.laneId))?.label ?? "",
  }));
  const laneHeight = 16;
  // The names and the steps set the width of their columns, each to a limit.
  const names = Math.max(...lanes.map((lane) => wordsWidth(lane.name, 7, 600)));
  const steps = Math.max(...lanes.map((lane) => wordsWidth(lane.step, 6)));
  const headerWidth = round(Math.min(width * 0.4, Math.max(width * 0.22, names + 4 + LABEL_GAP)));
  const stepWidth = round(
    Math.min(width - headerWidth - 16, Math.max(width * 0.3, steps + 3 + LABEL_GAP)),
  );
  const markup = lanes
    .map((lane, index) => {
      const top = y + index * laneHeight;
      const band = `<rect x="${String(PADDING)}" y="${String(top)}" width="${String(width)}" height="${String(laneHeight - 3)}" rx="2" fill="none" stroke="${palette.muted}" opacity="0.7"/>`;
      const divider = `<line x1="${String(PADDING + headerWidth)}" y1="${String(top)}" x2="${String(PADDING + headerWidth)}" y2="${String(top + laneHeight - 3)}" stroke="${palette.muted}" opacity="0.7"/>`;
      const name = text(
        PADDING + 4,
        top + 10,
        fitted(lane.name, headerWidth - 4 - LABEL_GAP, 7, 600),
        7,
        palette.ink,
        600,
      );
      const step = `<rect x="${String(PADDING + headerWidth + 8)}" y="${String(top + 2)}" width="${String(stepWidth)}" height="9" rx="2" fill="${palette.accent}" opacity="0.5"/>`;
      const stepName = text(
        PADDING + headerWidth + 11,
        top + 9,
        fitted(lane.step, stepWidth - 3 - LABEL_GAP, 6),
        6,
        palette.ink,
      );
      return band + divider + name + step + stepName;
    })
    .join("");
  return { markup, height: lanes.length * laneHeight - 3 };
}

type MindmapBlock = Extract<CanvasBlock, { readonly kind: "mindmap" }>;

const MINDMAP_ROOT_WIDTH = 70;
const MINDMAP_BRANCH_X = 90;

/** The root topic a picture draws, and its first branches. */
function drawnMindmap(block: MindmapBlock) {
  const root = block.nodes.find((node) => node.parentId === undefined);
  const branches = block.nodes
    .filter((node) => root !== undefined && String(node.parentId) === String(root.nodeId))
    .slice(0, 3);
  return { root, branches };
}

/**
 * A mind map thumbnail: a root box with up to three branches to the right, so
 * the picture reads as one topic and its children. Each box carries its topic,
 * cut to its room, because the bundle's Markdown points readers at this picture.
 */
function mindmapThumbnail(
  block: MindmapBlock,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): DrawnBlock {
  const { root, branches } = drawnMindmap(block);
  if (root === undefined) return { markup: lines(y, 2, width, palette), height: 20 };
  const height = Math.max(16, branches.length * 16 - 4);
  const rootY = y + height / 2 - 8;
  const rootBox = `<rect x="${String(PADDING)}" y="${String(rootY)}" width="${String(MINDMAP_ROOT_WIDTH)}" height="16" rx="3" fill="${palette.accent}" opacity="0.45"/>`;
  const branchX = PADDING + MINDMAP_BRANCH_X;
  const links = branches
    .map(
      (_branch, index) =>
        `<line x1="${String(PADDING + MINDMAP_ROOT_WIDTH)}" y1="${String(rootY + 8)}" x2="${String(branchX)}" y2="${String(y + 6 + index * 16)}" stroke="${palette.muted}" stroke-width="1"/>`,
    )
    .join("");
  const branchWidth = round(Math.max(8, Math.min(120, width - MINDMAP_BRANCH_X)));
  const branchBoxes = branches
    .map(
      (branch, index) =>
        `<rect x="${String(branchX)}" y="${String(y + index * 16)}" width="${String(branchWidth)}" height="12" rx="2" fill="none" stroke="${palette.accent}" stroke-width="1"/>` +
        text(
          branchX + 4,
          y + index * 16 + 9,
          fitted(branch.label, branchWidth - 8, 7),
          7,
          palette.ink,
        ),
    )
    .join("");
  const rootLabel = text(
    PADDING + 4,
    rootY + 11,
    fitted(root.label, MINDMAP_ROOT_WIDTH - 8, 7, 600),
    7,
    palette.ink,
    600,
  );
  return { markup: links + rootBox + rootLabel + branchBoxes, height };
}

/**
 * A flow as a small board: its screens as mini frames laid out by the shared
 * pure layout, scaled into the row, with elbow edges between them. The sidecar
 * and the screen draw the same picture at different scales.
 */
function flowBoard(
  item: CanvasPlacedReadingItem<CanvasBlock> & { readonly kind: "flow" },
  y: number,
  palette: ArtifactThumbnailPalette,
  width: number,
  blocks: ReadonlyArray<CanvasBlock>,
): DrawnBlock {
  const sources = blocks.filter(
    (block) => block.kind === "mockup" || block.kind === "design",
  ) as ReadonlyArray<CanvasFlowScreenSourceBlock>;
  const layout = layoutCanvasFlow(item.flow, sources);
  const available = width - PADDING * 2;
  const scale = layout.width === 0 ? 0 : Math.min(1, available / layout.width);
  const height = Math.round(layout.height * scale);
  const left = PADDING + (available - layout.width * scale) / 2;
  const screens = layout.screens
    .map((screen) => {
      const x = left + screen.x * scale;
      const drawn = y + screen.y * scale;
      return `<rect data-flow-screen="${screen.screenId}" x="${String(x)}" y="${String(drawn)}" width="${String(Math.max(1, screen.width * scale))}" height="${String(Math.max(1, screen.height * scale))}" rx="3" fill="none" stroke="${palette.muted}" stroke-width="1"/>`;
    })
    .join("");
  const edges = layout.edges
    .map((edge) => {
      const points = edge.points
        .map((point) => `${String(left + point.x * scale)},${String(y + point.y * scale)}`)
        .join(" ");
      return points.length === 0
        ? ""
        : `<polyline data-flow-edge="${edge.edgeId}" points="${points}" fill="none" stroke="${palette.muted}" stroke-width="1"/>`;
    })
    .join("");
  return {
    markup: `<g class="canvas-flow-thumb">${screens}${edges}</g>`,
    height: Math.max(height + 6, 24),
  };
}

function mockupFrame(
  block: Extract<CanvasBlock, { readonly kind: "mockup" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  // One frame per variant, side by side in the middle, each at the device's
  // narrowness: a phone or panel stays a slim frame, a desktop or browser
  // takes its share.
  const frames = canvasMockupFrames(block);
  const gap = 4;
  const share = Math.floor((width - gap * (frames.length - 1)) / frames.length);
  const most: Partial<Record<typeof block.device, number>> = {
    phone: 26,
    "dock-panel": 40,
    tablet: 88,
  };
  const frameWidth = Math.max(12, Math.min(share, most[block.device] ?? share));
  const left = PADDING + Math.max(0, (width - frames.length * (frameWidth + gap) + gap) / 2);
  const styled = block.fidelity === "styled";
  const callouts = canvasMockupCallouts(block);
  return frames
    .map((frame, index) => {
      const x = round(left + index * (frameWidth + gap));
      const outline = `<rect data-mockup-frame="${String(index)}" x="${String(x)}" y="${String(y)}" width="${String(frameWidth)}" height="48" rx="${styled ? "6" : "4"}" fill="none" stroke="${styled ? palette.accent : palette.muted}" stroke-width="0.8"/>`;
      const nodes: Array<CanvasMockupBranch["node"]> = [];
      const walk = (branch: CanvasMockupBranch) => {
        nodes.push(branch.node);
        branch.children.forEach(walk);
      };
      frame.roots.forEach(walk);
      const rows = nodes
        .filter(
          (node) => !["window", "stack", "row", "grid", "list", "nav"].includes(node.component),
        )
        .slice(0, 4)
        .map((node, row) => {
          const primary = node.component === "button" && node.tone === "accent";
          const rowWidth = Math.round(
            (frameWidth - 8) * (node.component === "button" ? 0.42 : 0.78),
          );
          const bar = `<rect x="${String(x + 4)}" y="${String(y + 6 + row * 10)}" width="${String(rowWidth)}" height="6" rx="1.5" fill="${primary && styled ? palette.accent : primary ? palette.ink : palette.muted}" opacity="${primary ? "0.9" : "0.5"}"/>`;
          const mark = callouts.has(String(node.nodeId))
            ? `<circle cx="${String(x + frameWidth - 5)}" cy="${String(y + 9 + row * 10)}" r="2.5" fill="${palette.ink}"/>`
            : "";
          return bar + mark;
        });
      return outline + rows.join("");
    })
    .join("");
}

/**
 * A treemap drawn from the shared layout: group frames plus one cell per leaf.
 * The same squarified rectangles the on-screen renderer draws, so a preview is
 * the picture at a smaller size rather than a second silhouette. The export
 * starts from the node the author chose, or the root when they chose none.
 */
function treemap(
  block: Extract<CanvasBlock, { readonly kind: "treemap" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const layout = layoutCanvasTreemap(block, {
    width,
    height: CHART_HEIGHT,
    ...(block.startNodeId === undefined ? {} : { rootId: String(block.startNodeId) }),
  });
  const leaves = layout.nodes.filter((rect) => !rect.isGroup);
  const peak = leaves.reduce((highest, rect) => Math.max(highest, rect.value), 0) || 1;
  const frames = layout.nodes
    .filter((rect) => rect.isGroup && rect.depth > 0)
    .map(
      (rect) =>
        `<rect x="${String(round(PADDING + rect.x))}" y="${String(round(y + rect.y))}" width="${String(Math.max(1, round(rect.width)))}" height="${String(Math.max(1, round(rect.height)))}" fill="none" stroke="${palette.muted}" opacity="0.7"/>`,
    );
  const cells = leaves.map(
    (rect) =>
      `<rect x="${String(round(PADDING + rect.x))}" y="${String(round(y + rect.y))}" width="${String(Math.max(1, round(rect.width)))}" height="${String(Math.max(1, round(rect.height)))}" fill="${palette.accent}" opacity="${opacityFor(0.25 + 0.6 * (rect.value / peak))}"/>`,
  );
  return frames.join("") + cells.join("");
}

/**
 * A heatmap drawn from the shared layout: one cell per coordinate, scaled to
 * the picture area. A missing coordinate keeps its place as an empty cell, so
 * a gap in the data reads as a gap rather than as a zero. The export starts a
 * calendar on Monday and lays a matrix over the whole block, so the picture is
 * deterministic and does not depend on the reader's locale.
 */
function heatmap(
  block: Extract<CanvasBlock, { readonly kind: "heatmap" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): DrawnBlock {
  if (block.layout === "matrix") {
    // The cells take the whole band: a picture draws no row or column names, so
    // the room the layout keeps for them is laid out past its edge.
    const layout = layoutCanvasHeatmapMatrix(block, {
      width: width + HEATMAP_ROW_LABEL_GUTTER,
      height: CHART_HEIGHT + HEATMAP_COLUMN_LABEL_GUTTER,
    });
    const markup = layout.cells
      .map((cell) =>
        heatCell(
          PADDING + cell.x - HEATMAP_ROW_LABEL_GUTTER,
          y + cell.y - HEATMAP_COLUMN_LABEL_GUTTER,
          cell.width,
          cell.height,
          cell.value,
          layout.domain.min,
          layout.domain.max,
          palette,
        ),
      )
      .join("");
    return { markup, height: CHART_HEIGHT };
  }
  // A calendar's days stay square and evenly spaced, so they stand in the middle:
  // as few or as many weeks as there are, with no room kept for the names of
  // days. A page has room for them at the size the screen gives them.
  const layout = layoutCanvasHeatmapCalendar(block, { weekStartsOn: 1 });
  const room = width / layout.weeks;
  const across = Math.min(
    width > ARTIFACT_THUMBNAIL_SIZE.width ? HEATMAP_DAY_SIZE + HEATMAP_DAY_GAP : 6,
    room < 1 ? room : Math.floor(room),
  );
  const down = Math.max(6, across);
  const left = PADDING + (width - layout.weeks * across) / 2;
  // Of each step, about four parts are the day and one is the gap after it.
  const box = (step: number) => Math.min(step, step * 0.8 + 1);
  const markup = layout.days
    .map((day) =>
      heatCell(
        left + day.week * across,
        y + day.weekday * down,
        box(across),
        box(down),
        day.value,
        layout.domain.min,
        layout.domain.max,
        palette,
      ),
    )
    .join("");
  return { markup, height: 7 * down - 1 };
}

function heatCell(
  x: number,
  y: number,
  width: number,
  height: number,
  value: number | undefined,
  min: number,
  max: number,
  palette: ArtifactThumbnailPalette,
): string {
  const left = String(round(x));
  const top = String(round(y));
  const boxWidth = Math.max(1, round(width - 1));
  const boxHeight = Math.max(1, round(height - 1));
  const box = `<rect x="${left}" y="${top}" width="${String(boxWidth)}" height="${String(boxHeight)}"`;
  if (value === undefined) {
    // A small cell is drawn larger on the card, and its dashes with it.
    const dashes =
      Math.min(boxWidth, boxHeight) < 8
        ? `stroke-width="0.5" stroke-dasharray="1 1"`
        : `stroke-dasharray="2 2"`;
    return `${box} fill="none" stroke="${palette.muted}" ${dashes}/>`;
  }
  const span = max - min;
  const ratio = span > 0 ? (value - min) / span : 0.5;
  return `${box} fill="${palette.accent}" opacity="${opacityFor(0.2 + 0.65 * clampUnit(ratio))}"/>`;
}

/** What a metric or a status says, set smaller where its room is short before it is cut. */
function reading(value: string, y: number, width: number, palette: ArtifactThumbnailPalette) {
  const size = wordsWidth(value, 13, 600) <= width ? 13 : 10;
  const words = fitted(value, width, size, 600);
  return {
    markup: text(PADDING, y, words, size, palette.ink, 600),
    width: wordsWidth(words, size, 600),
  };
}

/**
 * A metric thumbnail: its label and value, an optional caption, and the same
 * sparkline the screen draws, scaled into a strip on the right. The numbers
 * read through the shared formatter so the preview matches the document.
 */
function metric(
  block: Extract<CanvasBlock, { readonly kind: "metric" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const value = reading(String(block.value), y + 20, width, palette);
  const parts = [
    text(PADDING, y + 8, fitted(block.label, width, 8), 8, palette.muted),
    value.markup,
  ];
  if (block.caption !== undefined) {
    parts.push(text(PADDING, y + 28, fitted(block.caption, width, 7), 7, palette.muted));
  }
  const spark = block.sparkline;
  const sparkWidth = Math.min(80, Math.max(24, Math.round(width / 3)));
  // The number comes first: a line that would run into it is left out.
  const beside = value.width + LABEL_GAP + sparkWidth <= width;
  if (spark !== undefined && spark.length >= 2 && beside) {
    parts.push(sparkline(spark, PADDING + width - sparkWidth, y + 9, sparkWidth, 11, palette));
  }
  return parts.join("");
}

function sparkline(
  values: ReadonlyArray<number>,
  x: number,
  y: number,
  width: number,
  height: number,
  palette: ArtifactThumbnailPalette,
): string {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const span = max - min;
  const points = values
    .map((value, index) => {
      const px = values.length <= 1 ? x + width / 2 : x + (index / (values.length - 1)) * width;
      const share = span > 0 ? (value - min) / span : 0.5;
      return `${String(round(px))},${String(round(y + height - share * height))}`;
    })
    .join(" ");
  return `<polyline points="${points}" fill="none" stroke="${palette.accent}" stroke-width="${String(CHART_LINE_WIDTH)}" opacity="0.85"/>`;
}

/** One row of a bar list in a thumbnail, and the band each row gets. */
const BAR_LIST_ROW_HEIGHT = 9;
const BAR_LIST_BAR_HEIGHT = 4;

function barListHeight(block: Extract<CanvasBlock, { readonly kind: "bar-list" }>): number {
  const visible = Math.min(block.rows.length, BAR_LIST_DEFAULT_VISIBLE_ROWS);
  return Math.max(BAR_LIST_ROW_HEIGHT, visible * BAR_LIST_ROW_HEIGHT) + 2;
}

/**
 * A bar list drawn from the shared layout: a label, a bar whose length is the
 * row's share of the largest value, and its formatted value. The top rows are
 * drawn, matching what the screen shows before Show all.
 */
function barList(
  block: Extract<CanvasBlock, { readonly kind: "bar-list" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const layout = layoutCanvasBarList(block, { limit: BAR_LIST_DEFAULT_VISIBLE_ROWS });
  const labelWidth = Math.round(width * 0.46);
  const values = layout.rows.map((row) =>
    wordsWidth(formatCanvasNumber(row.value, block.format), 7),
  );
  const valueWidth = Math.round(Math.min(width * 0.36, Math.max(width * 0.18, ...values)));
  const barX = PADDING + labelWidth + 4;
  const barWidth = Math.max(8, width - labelWidth - valueWidth - 12);
  return layout.rows
    .map((row, index) => {
      const top = y + index * BAR_LIST_ROW_HEIGHT;
      const filled = Math.max(1, Math.round(barWidth * row.fraction));
      const bar = `<rect x="${String(round(barX))}" y="${String(round(top + (BAR_LIST_ROW_HEIGHT - BAR_LIST_BAR_HEIGHT) / 2))}" width="${String(filled)}" height="${String(BAR_LIST_BAR_HEIGHT)}" rx="${String(CHART_BAR_RADIUS)}" fill="${palette.accent}" opacity="${opacityFor(0.3 + 0.6 * row.fraction)}"/>`;
      const label = text(PADDING, top + 7, fitted(row.label, labelWidth, 7), 7, palette.ink);
      const value = text(
        round(PADDING + width - valueWidth),
        top + 7,
        fitted(formatCanvasNumber(row.value, block.format), valueWidth, 7),
        7,
        palette.muted,
      );
      return label + bar + value;
    })
    .join("");
}

/** One row of a comparison matrix in a thumbnail, and how many rows it draws. */
const MATRIX_ROW_HEIGHT = 9;
const MATRIX_VISIBLE_CRITERIA = 6;
const MATRIX_VISIBLE_OPTIONS = 5;

function comparisonMatrixHeight(
  block: Extract<CanvasBlock, { readonly kind: "comparison-matrix" }>,
): number {
  const rows = Math.min(block.criteria.length, MATRIX_VISIBLE_CRITERIA);
  // A header row, the criteria drawn, and the weighted score row.
  return (rows + 2) * MATRIX_ROW_HEIGHT + 2;
}

/**
 * A comparison matrix drawn from the shared layout: option names across the
 * top, a criterion label and one mark per option down the side, and the
 * weighted score as a bar along the bottom. A score or a glyph is drawn as its
 * share of the criterion; text is a short rule and an empty cell a dash, so a
 * glance tells a reading from a gap. The recommended column is framed.
 */
function comparisonMatrix(
  block: Extract<CanvasBlock, { readonly kind: "comparison-matrix" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const layout = layoutCanvasComparisonMatrix(block);
  // The recommendation is the point of the picture, so a recommended option
  // past the visible columns takes the last column rather than vanishing.
  const shown = layout.options.slice(0, MATRIX_VISIBLE_OPTIONS);
  const recommendedIndex = layout.options.findIndex((option) => option.recommended);
  const columnIndexes =
    recommendedIndex >= MATRIX_VISIBLE_OPTIONS
      ? [...shown.slice(0, -1).map((option) => option.index), recommendedIndex]
      : shown.map((option) => option.index);
  const options = columnIndexes.flatMap((index) => layout.options[index] ?? []);
  const rows = layout.rows.slice(0, MATRIX_VISIBLE_CRITERIA);
  const labelWidth = Math.round(width * 0.34);
  const column = (width - labelWidth) / Math.max(1, options.length);
  const columnX = (index: number) => PADDING + labelWidth + index * column;
  const hasTotals = layout.scoredCriteria.length > 0;
  const bodyRows = rows.length + (hasTotals ? 1 : 0);
  const parts: string[] = [];
  options.forEach((option, index) => {
    if (option.recommended) {
      parts.push(
        `<rect data-recommended="true" x="${String(round(columnX(index) + 1))}" y="${String(y)}" width="${String(Math.max(4, round(column - 2)))}" height="${String((bodyRows + 1) * MATRIX_ROW_HEIGHT)}" rx="2" fill="none" stroke="${palette.ink}" stroke-width="1"/>`,
      );
    }
    parts.push(
      text(
        round(columnX(index) + 3),
        y + 7,
        fitted(option.label, column - LABEL_GAP, 7, 600),
        7,
        palette.ink,
        600,
      ),
    );
  });
  rows.forEach((row, rowIndex) => {
    const top = y + (rowIndex + 1) * MATRIX_ROW_HEIGHT;
    parts.push(
      text(PADDING, top + 7, fitted(row.label, labelWidth - LABEL_GAP, 7), 7, palette.ink),
    );
    columnIndexes
      .flatMap((optionIndex) => row.cells[optionIndex] ?? [])
      .forEach((cell, index) => {
        const x = round(columnX(index) + 3);
        const mid = top + MATRIX_ROW_HEIGHT / 2;
        const reading = cell.reading;
        if (reading === undefined) {
          parts.push(
            `<rect x="${String(x)}" y="${String(round(mid))}" width="5" height="1" fill="${palette.muted}"/>`,
          );
        } else if (reading.kind === "text") {
          parts.push(
            `<rect x="${String(x)}" y="${String(round(mid - 1))}" width="${String(Math.max(4, round(column * 0.5)))}" height="2" rx="1" fill="${palette.muted}" opacity="0.7"/>`,
          );
        } else if (reading.kind === "glyph") {
          const fill = reading.glyph === "no" ? "none" : palette.accent;
          const opacity = reading.glyph === "partial" ? "0.5" : "0.9";
          parts.push(
            `<circle cx="${String(x + 3)}" cy="${String(round(mid))}" r="3" fill="${fill}" fill-opacity="${opacity}" stroke="${palette.accent}" stroke-width="1"/>`,
          );
        } else {
          const track = Math.max(6, round(column - 8));
          parts.push(
            `<rect x="${String(x)}" y="${String(round(mid - 1.5))}" width="${String(Math.max(1, round(track * (cell.fraction ?? 0))))}" height="3" rx="${String(CHART_BAR_RADIUS)}" fill="${palette.accent}" opacity="${opacityFor(0.35 + 0.55 * (cell.fraction ?? 0))}"/>`,
          );
        }
      });
  });
  if (hasTotals) {
    const top = y + (rows.length + 1) * MATRIX_ROW_HEIGHT;
    parts.push(
      `<rect x="${String(PADDING)}" y="${String(top)}" width="${String(width)}" height="0.75" fill="${palette.muted}"/>`,
      text(PADDING, top + 7, "Weighted score", 7, palette.muted),
    );
    options.forEach((option, index) => {
      const share = option.total?.share ?? 0;
      const track = Math.max(6, round(column - 8));
      parts.push(
        `<rect x="${String(round(columnX(index) + 3))}" y="${String(top + 3)}" width="${String(Math.max(1, round(track * share)))}" height="4" rx="${String(CHART_BAR_RADIUS)}" fill="${palette.ink}" opacity="${opacityFor(0.4 + 0.5 * share)}"/>`,
      );
    });
  }
  return parts.join("");
}

/**
 * A display formula as its source on a faint band, which is how a reader
 * recognises a formula at a glance without a typesetter on the host; a math
 * paragraph is prose with a formula's band inside the line.
 */
function math(
  block: Extract<CanvasBlock, { readonly kind: "math" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
  canvasWidth: number,
): string {
  if (block.layout === "display") {
    return (
      `<g data-math="display">` +
      `<rect x="${String(PADDING)}" y="${String(y)}" width="${String(width)}" height="20" rx="3" fill="${palette.muted}" opacity="0.18"/>` +
      `<text x="${String(PADDING + width / 2)}" y="${String(y + 13)}" font-size="9" font-family="ui-serif, Georgia, serif" font-style="italic" text-anchor="middle" fill="${palette.ink}">${escapeXml(clamp(block.source, titleLength(canvasWidth)))}</text>` +
      `</g>`
    );
  }
  return (
    `<g data-math="inline">` +
    lines(y, 3, width, palette) +
    `<rect x="${String(PADDING + Math.round(width * 0.38))}" y="${String(y + 6)}" width="${String(Math.round(width * 0.18))}" height="5" rx="1.5" fill="${palette.accent}" opacity="0.7"/>` +
    `</g>`
  );
}

function mapThumbnail(
  block: Extract<CanvasBlock, { readonly kind: "map" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const height = 56;
  const layout = layoutCanvasMap(block, { width: Math.max(width, 240), height: 180 });
  const sx = (px: number) => Math.round(PADDING + (px / layout.width) * width);
  const sy = (py: number) => Math.round(y + (py / layout.height) * height);
  const parts: string[] = [
    `<rect x="${String(PADDING)}" y="${String(y)}" width="${String(width)}" height="${String(height)}" rx="4" fill="${palette.muted}" opacity="0.16" stroke="${palette.muted}" stroke-width="1"/>`,
  ];
  for (const lat of layout.graticule.latitudes.slice(0, 3)) {
    const py = sy(lat.position);
    parts.push(
      `<line x1="${String(PADDING)}" y1="${String(py)}" x2="${String(PADDING + width)}" y2="${String(py)}" stroke="${palette.muted}" stroke-width="0.6" opacity="0.45"/>`,
    );
  }
  for (const lng of layout.graticule.longitudes.slice(0, 4)) {
    const px = sx(lng.position);
    parts.push(
      `<line x1="${String(px)}" y1="${String(y)}" x2="${String(px)}" y2="${String(y + height)}" stroke="${palette.muted}" stroke-width="0.6" opacity="0.45"/>`,
    );
  }
  for (const route of layout.routes.slice(0, 4)) {
    if (route.points.length < 2) continue;
    const pts = route.points
      .slice(0, 24)
      .map((pt) => `${String(sx(pt.x))},${String(sy(pt.y))}`)
      .join(" ");
    parts.push(
      `<polyline points="${pts}" fill="none" stroke="${palette.accent}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"${route.style === "dashed" ? ' stroke-dasharray="3 2"' : ""}/>`,
    );
  }
  for (const marker of layout.markers.slice(0, 12)) {
    if (!marker.inBounds) continue;
    const cx = sx(marker.x);
    const cy = sy(marker.y);
    parts.push(
      `<circle cx="${String(cx)}" cy="${String(cy)}" r="3.5" fill="${palette.accent}" stroke="${palette.background}" stroke-width="1"/>`,
    );
  }
  return parts.join("");
}

/**
 * A whiteboard thumbnail: its sections as faint areas, its connectors as
 * hairlines, and its notes and shapes as small tiles where the board places
 * them, scaled to fit, so the picture reads as clusters rather than words.
 */
function whiteboardThumbnail(
  block: Extract<CanvasBlock, { readonly kind: "whiteboard" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const height = 56;
  const layout = layoutCanvasWhiteboard(block);
  const { bounds } = layout;
  const scale = Math.min(width / Math.max(1, bounds.width), height / Math.max(1, bounds.height));
  const left = PADDING + (width - bounds.width * scale) / 2;
  const top = y + (height - bounds.height * scale) / 2;
  const sx = (px: number) => Math.round((left + (px - bounds.x) * scale) * 10) / 10;
  const sy = (py: number) => Math.round((top + (py - bounds.y) * scale) * 10) / 10;
  const sw = (edge: number) => Math.max(1, Math.round(edge * scale * 10) / 10);
  const parts: string[] = [];
  for (const { box } of layout.sections.slice(0, 12)) {
    parts.push(
      `<rect x="${String(sx(box.x))}" y="${String(sy(box.y))}" width="${String(sw(box.width))}" height="${String(sw(box.height))}" rx="2" fill="${palette.muted}" opacity="0.14"/>`,
    );
  }
  for (const { from, to } of layout.connectors.slice(0, 40)) {
    parts.push(
      `<line x1="${String(sx(from.x))}" y1="${String(sy(from.y))}" x2="${String(sx(to.x))}" y2="${String(sy(to.y))}" stroke="${palette.muted}" stroke-width="0.8"/>`,
    );
  }
  for (const { item, box } of layout.items.slice(0, 80)) {
    if (item.type === "text") {
      parts.push(
        `<rect x="${String(sx(box.x))}" y="${String(sy(box.y))}" width="${String(sw(box.width))}" height="2" rx="1" fill="${palette.ink}" opacity="0.55"/>`,
      );
      continue;
    }
    const note = item.type === "note";
    parts.push(
      `<rect x="${String(sx(box.x))}" y="${String(sy(box.y))}" width="${String(sw(box.width))}" height="${String(sw(box.height))}" rx="${note ? "1" : "3"}" fill="${note ? palette.accent : "none"}"${note ? ' opacity="0.4"' : ` stroke="${palette.accent}" stroke-width="0.8"`}/>`,
    );
  }
  return parts.join("");
}

/** One thing a design shows, in reading order. */
interface DesignSketchPart {
  readonly kind: "heading" | "line" | "button" | "field" | "picture";
  readonly words: string;
}

/**
 * How much of a frame's markup is read for its picture. The picture shows a
 * frame's top, and a page of cards draws a hundred of them before the host
 * answers anything else.
 */
const MAX_SKETCHED_MARKUP = 40_000;
const MAX_SKETCH_PARTS = 12;
const SKETCH_HEADINGS: ReadonlySet<string> = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const SKETCH_PICTURES: ReadonlySet<string> = new Set(["img", "picture", "svg", "video", "canvas"]);
const SKETCH_FIELDS: ReadonlySet<string> = new Set(["input", "select", "textarea"]);
type DesignFrame = Extract<CanvasBlock, { readonly kind: "design" }>["frames"][number];
/** A frame never changes once stored, so its parts are read once. */
const sketchedFrames = new WeakMap<DesignFrame, ReadonlyArray<DesignSketchPart>>();

/** What a frame shows first, read from its markup without drawing the page. */
function designSketch(frame: DesignFrame): ReadonlyArray<DesignSketchPart> {
  const known = sketchedFrames.get(frame);
  if (known !== undefined) return known;
  const parts: DesignSketchPart[] = [];
  const top = frame.html.slice(0, MAX_SKETCHED_MARKUP);
  const layers = readDesignFrameLayers(ensureDesignLayerIds(top).html);
  const unseen = new Set<string>();
  for (const layer of layers) {
    if (parts.length === MAX_SKETCH_PARTS) break;
    if (layer.hidden || (layer.parentId !== undefined && unseen.has(layer.parentId))) {
      unseen.add(layer.id);
      continue;
    }
    const words = layer.showsText ? (layer.textPreview ?? "") : "";
    const kind = SKETCH_HEADINGS.has(layer.tag)
      ? "heading"
      : layer.tag === "button"
        ? "button"
        : SKETCH_PICTURES.has(layer.tag)
          ? "picture"
          : SKETCH_FIELDS.has(layer.tag)
            ? "field"
            : words.length > 0
              ? "line"
              : undefined;
    if (kind === undefined) continue;
    parts.push({ kind, words: words || (layer.readingText ?? "") });
    // What stands inside is this part's own.
    unseen.add(layer.id);
  }
  sketchedFrames.set(frame, parts);
  return parts;
}

/** The parts of a design's page one under another, from its top to where it ends. */
function drawDesignSketch(
  frame: DesignFrame,
  title: string,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  palette: ArtifactThumbnailPalette,
): string {
  // The card names the artifact, so its picture leaves the title out.
  const named = title.trim().toLocaleLowerCase();
  const parts = designSketch(frame).filter(
    (part) => part.kind !== "heading" || part.words.trim().toLocaleLowerCase() !== named,
  );
  const bar = (y: number, share: number, thick: number) =>
    `<rect x="${String(box.x)}" y="${String(round(y))}" width="${String(round(Math.max(3, box.width * share)))}" height="${String(thick)}" rx="1.5" fill="${palette.muted}" opacity="0.5"/>`;
  if (parts.length === 0) {
    return [0.7, 1, 0.55]
      .map((share, row) => bar(box.y + row * 8, share, row === 0 ? 5 : 3))
      .join("");
  }
  const drawn: string[] = [];
  let y = box.y;
  for (const part of parts) {
    const room = box.y + box.height - y;
    const tall = { heading: 6, line: 3, button: 6, field: 6, picture: Math.min(14, room) }[
      part.kind
    ];
    if (room < Math.max(3, tall)) break;
    // A line is as long as what it says, up to the page's width.
    const share = Math.min(1, Math.max(0.15, (part.words.length * 2) / box.width));
    if (part.kind === "heading") {
      const letters = Math.floor(box.width / 3.4);
      drawn.push(
        letters < 12
          ? `<rect x="${String(box.x)}" y="${String(round(y))}" width="${String(round(box.width * Math.max(0.4, share)))}" height="4" rx="1.5" fill="${palette.ink}" opacity="0.8"/>`
          : text(box.x, round(y + 5), clamp(part.words, letters), 6, palette.ink, 600),
      );
    } else if (part.kind === "line") {
      drawn.push(bar(y, share, 2.5));
    } else if (part.kind === "picture") {
      drawn.push(
        `<rect x="${String(box.x)}" y="${String(round(y))}" width="${String(round(box.width))}" height="${String(round(tall))}" rx="2" fill="${palette.accent}" opacity="0.28"/>`,
      );
    } else {
      const width = round(Math.min(box.width, part.kind === "button" ? 18 : box.width * 0.7));
      drawn.push(
        part.kind === "button"
          ? `<rect x="${String(box.x)}" y="${String(round(y))}" width="${String(width)}" height="6" rx="2" fill="${palette.accent}"/>`
          : `<rect x="${String(box.x)}" y="${String(round(y))}" width="${String(width)}" height="6" rx="2" fill="none" stroke="${palette.muted}" stroke-width="0.8"/>`,
      );
    }
    y += tall + 3;
  }
  return drawn.join("");
}

/** A design's frames in their own proportions, as many as fit, each with what it shows first. */
function designFrames(
  block: Extract<CanvasBlock, { readonly kind: "design" }>,
  y: number,
  width: number,
  palette: ArtifactThumbnailPalette,
): string {
  const height = 48;
  if (block.size === "document") {
    // A document is one page as wide as the Canvas.
    const page = block.frames[0];
    return (
      `<rect x="${String(PADDING)}" y="${String(y)}" width="${String(width)}" height="${String(height)}" rx="3" fill="none" stroke="${palette.accent}" stroke-width="0.8"/>` +
      (page === undefined
        ? ""
        : drawDesignSketch(
            page,
            block.title,
            { x: PADDING + 8, y: y + 6, width: width - 16, height: height - 10 },
            palette,
          ))
    );
  }
  const viewport = CANVAS_DESIGN_VIEWPORT[block.size];
  const frameWidth = Math.round((height * viewport.width) / viewport.height);
  const gap = 6;
  const fits = Math.max(1, Math.floor((width + gap) / (frameWidth + gap)));
  const shown = block.frames.slice(0, fits);
  const left = PADDING + (width - shown.length * (frameWidth + gap) + gap) / 2;
  return shown
    .map((frame, index) => {
      const x = round(left + index * (frameWidth + gap));
      return (
        `<rect x="${String(x)}" y="${String(y)}" width="${String(frameWidth)}" height="${String(height)}" rx="3" fill="none" stroke="${palette.accent}" stroke-width="0.8"/>` +
        drawDesignSketch(
          frame,
          block.title,
          { x: round(x + 4), y: y + 5, width: frameWidth - 8, height: height - 8 },
          palette,
        )
      );
    })
    .join("");
}

function text(
  x: number,
  y: number,
  value: string,
  size: number,
  fill: string,
  weight = 400,
  anchor: "start" | "middle" | "end" = "start",
): string {
  if (value.length === 0) return "";
  const from = anchor === "start" ? "" : ` text-anchor="${anchor}"`;
  return `<text x="${String(x)}" y="${String(y)}" font-size="${String(size)}" font-weight="${String(weight)}" fill="${fill}"${from}>${escapeXml(value)}</text>`;
}

/** How wide letters are in the interface face, as a share of their size. */
const LETTER_WIDTHS: ReadonlyMap<string, number> = new Map(
  (
    [
      // The mark that keeps the dots of cut words at the cut.
      ["\u200f", 0],
      [" ijlI|", 0.3],
      [".,:;'’!/", 0.34],
      ["frt()[]", 0.42],
      ["1-", 0.5],
      ["acksvxyzJTY7?", 0.58],
      ["ehnouEFLV", 0.62],
      ["bdgpq02345689PS", 0.67],
      ["ABKRXZ", 0.71],
      ["CDU&", 0.76],
      ["wGHNOQ", 0.8],
      ["mMW@%…—→", 0.95],
    ] as const
  ).flatMap(([letters, width]) => [...letters].map((letter) => [letter, width] as const)),
);

/**
 * About how wide words are drawn, and rather a little over than under. The host
 * cannot measure them, and letters differ enough to matter: five capitals can
 * need the room of eight small letters, and a letter of a wide script stands on
 * a whole square.
 */
function wordsWidth(value: string, size: number, weight = 400): number {
  let ems = 0;
  for (const letter of value) {
    ems +=
      LETTER_WIDTHS.get(letter) ??
      (letter >= "\u2e80" ? 0.99 : /\p{Lu}/u.test(letter) ? 0.76 : 0.66);
  }
  // Small bold letters are set wider; large ones are not.
  return ems * size * (weight > 400 && size < 10 ? 1.05 : 1);
}

/** Words whose last letter is of a script written right to left, such as Arabic or Hebrew. */
const ENDS_RIGHT_TO_LEFT =
  /(?=\p{L})[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]\P{L}*$/u;

/**
 * The words that were kept, with dots where the rest was cut. A picture's lines
 * run from left to right, so after Arabic or Hebrew the dots would stand at the
 * right, where such words begin. The mark after them keeps them at the left.
 */
function withDots(kept: string): string {
  return ENDS_RIGHT_TO_LEFT.test(kept) ? `${kept}…\u200f` : `${kept}…`;
}

/** Words on one line, cut to the room they have, so none runs into what stands beside it. */
function fitted(value: string, room: number, size: number, weight = 400): string {
  const words = value.replace(/\s+/g, " ").trim();
  // Places are rounded, so half a unit over still fits.
  const fits = (line: string) => wordsWidth(line, size, weight) <= room + 0.5;
  // A diagram's subtitle can come cut already, with dots of its own.
  if (fits(words)) return words.endsWith("…") ? withDots(words.slice(0, -1)) : words;
  let kept = "";
  for (const letter of words) {
    if (!fits(`${kept}${letter}…`)) break;
    kept += letter;
  }
  return withDots(kept.trimEnd());
}

function clamp(value: string, maximum: number): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed.length <= maximum ? collapsed : withDots(collapsed.slice(0, maximum - 1));
}

function clampUnit(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/**
 * Escape every character that could end an attribute or open a tag.
 *
 * Artifact text is written by providers and by people, so it is not trusted to
 * be markup-safe. Escaping here rather than at the call sites is what keeps a
 * title from becoming an element.
 */
export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
