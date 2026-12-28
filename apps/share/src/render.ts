import {
  canvasBulletBandReading,
  canvasBulletRows,
  canvasChartStoryStateReading,
  canvasSlopeReadings,
  canvasWaterfallSteps,
  CANVAS_DESIGN_VIEWPORT,
  CANVAS_MOCKUP_DEVICE_NAME,
  canvasDocumentDateLabel,
  canvasDeckShapeRevealTargets,
  type CanvasDeckRevealShape,
  type CanvasShareDocumentSetup,
  type CanvasMatrixCellLayout,
  type CanvasMockupBranch,
  canvasMockupCallouts,
  canvasMockupFrames,
  canvasMockupNodeReading,
  type CanvasPlacedReadingItem,
  canvasReadingOrder,
  type CanvasStaticExportBlock,
  COMPARISON_MATRIX_GLYPH_LABEL,
  formatCanvasChartChange,
  formatCanvasChartPercent,
  formatCanvasNumber,
  formatComparisonMatrixTotal,
  formatMapCoordinate,
  heatmapRowTotals,
  layoutCanvasBarList,
  layoutCanvasComparisonMatrix,
  layoutCanvasMap,
  layoutCanvasWhiteboard,
  treemapChildren,
  treemapRootId,
  treemapTotals,
  whiteboardOutline,
  WHITEBOARD_PADDING,
  WHITEBOARD_SECTION_LABEL_BAND,
  WHITEBOARD_TYPE,
  wrapWhiteboardText,
} from "./shareKit.ts";
import { shareRunBlocker } from "./kit.ts";
import type { FrameMode } from "./tokens.ts";

type Block = CanvasStaticExportBlock;
type Scalar = string | number | boolean | null;
type NumberFormat = Parameters<typeof formatCanvasNumber>[1];

/** A design slide drawn at one of its builds: the slide that names them, and the step. */
export interface FrameStep {
  readonly slideId: string;
  readonly step: number;
}

/** Where a built element of a typed slide arrives: its build, counted from 1, and its entrance. */
interface RevealMark {
  readonly step: number;
  readonly entrance: string;
}

export interface RenderContext {
  readonly shareId: string;
  /**
   * The user-content address a design block's frame is drawn from; `step`
   * draws a deck slide's frame with that many of the slide's builds shown.
   */
  readonly frameAddress: (
    blockId: string,
    mode: FrameMode,
    frameId?: string,
    step?: FrameStep,
  ) => string;
  /**
   * The builds of the slide being drawn, by the attribute and id each element
   * of its block is drawn with (`data-node-id:web`). Undefined everywhere else.
   */
  readonly reveal?: ReadonlyMap<string, RevealMark>;
  /** The one prototype the viewer asked to run, if any. */
  readonly runBlockId: string | undefined;
  /** The specific frame selected for the running prototype, if any. */
  readonly runFrameId?: string | undefined;
  /**
   * The deck slide the viewer asked to run, which shows `runBlockId`. Then
   * that slide runs, and nothing else does: the design's own block keeps its
   * Run link.
   */
  readonly runSlideId?: string | undefined;
  /**
   * The anchors of the deck slides that run on this page, from
   * `runningSlideAnchors`; `renderBlocks` fills it in.
   */
  readonly runningSlides?: ReadonlySet<string>;
  /**
   * The address of an image the share carries, by the share's own name for
   * it, or undefined for one it does not carry. Each carried image is served
   * once at its own address, so a page that shows it many times names it
   * many times and the browser fetches it once.
   */
  readonly imageAddress: (imageRef: string) => string | undefined;
  /** The document's numbered figures and tables, by block id, captioned under each. */
  readonly figures?: ReadonlyMap<string, { readonly label: string; readonly caption: string }>;
  /** The document's image blocks, by id, which a whiteboard's pictures name. */
  readonly images?: ReadonlyMap<string, Extract<Block, { readonly kind: "image" }>>;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const e = escapeHtml;

function scalar(value: Scalar, format?: NumberFormat): string {
  if (value === null) return "";
  if (typeof value === "number") return e(formatCanvasNumber(value, format));
  return e(String(value));
}

/** Plain text paragraphs: blank lines split them, single line breaks stay. Never Markdown. */
function paragraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => `<p>${e(part).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function table(
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
  caption?: string,
  marks?: ReadonlyArray<string>,
): string {
  // Cells arrive already escaped; headers are escaped here. A row's mark
  // names the build that shows it on a slide.
  const head = headers.map((header) => `<th scope="col">${e(header)}</th>`).join("");
  const body = rows.map(
    (row, index) =>
      `<tr${marks?.[index] ?? ""}>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`,
  );
  return `<div class="table-scroll"><table>${
    caption === undefined ? "" : `<caption>${e(caption)}</caption>`
  }<thead><tr>${head}</tr></thead><tbody>${body.join("")}</tbody></table></div>`;
}

/**
 * A waterfall, bullet, or slope chart as the readings table the window keeps
 * beside it, or undefined for any other chart type.
 */
function changeChartTable(
  block: Extract<Block, { readonly kind: "chart" }>,
  caption: string,
): string | undefined {
  const number = (value: number) => scalar(value, block.format);
  const change = (value: number) => e(formatCanvasChartChange(value, block));
  const points = block.series[0]?.points ?? [];
  switch (block.chartType) {
    case "waterfall":
      return table(
        ["Step", "Change", "Running total"],
        canvasWaterfallSteps(points).map((step) => [
          scalar(step.x),
          step.kind === "total" ? "Total" : change(step.change),
          number(step.after),
        ]),
        caption,
      );
    case "bullet":
      return table(
        ["Row", "Reading", "Goal", "Of goal", "Band"],
        canvasBulletRows(points).map((row) => [
          scalar(row.x),
          number(row.reading),
          number(row.target),
          row.ofTarget === undefined ? "—" : e(formatCanvasChartPercent(row.ofTarget)),
          e(canvasBulletBandReading(row)),
        ]),
        caption,
      );
    case "slope":
      return table(
        [
          "Series",
          String(points[0]?.x ?? "Start"),
          String(points[1]?.x ?? "End"),
          "Change",
          "Change %",
        ],
        canvasSlopeReadings(block.series).map((reading) => [
          e(reading.label),
          number(reading.start),
          number(reading.end),
          change(reading.change),
          reading.ratio === undefined ? "—" : e(formatCanvasChartPercent(reading.ratio, true)),
        ]),
        caption,
      );
    default:
      return undefined;
  }
}

/**
 * A chart's data story as the link writes it: every step in order, its label,
 * its text, and what it does to the chart in words, under the readings table
 * the steps refer to. The link draws no picture, so the words carry each
 * state, as a printed story carries them under each picture.
 */
function chartStory(block: Extract<Block, { readonly kind: "chart" }>): string {
  const story = block.story;
  if (story === undefined || story.length === 0) return "";
  const steps = story.map(
    (step) =>
      `<li><p><strong>${e(step.label)}</strong></p><p>${e(step.text)}</p><p class="note">${e(
        canvasChartStoryStateReading(block, step),
      )}</p></li>`,
  );
  return `<ol class="story">${steps.join("")}</ol>`;
}

function list(items: ReadonlyArray<string>, ordered = false): string {
  if (items.length === 0) return "";
  const tag = ordered ? "ol" : "ul";
  return `<${tag}>${items.map((item) => `<li>${item}</li>`).join("")}</${tag}>`;
}

/**
 * The attributes that mark an element a slide's build shows: the build that
 * shows it and its entrance, which the viewer's stylesheet reads from the
 * step the address names. Empty outside a slide with builds, or for an
 * element no build reaches, which is shown from the start.
 */
function revealMark(ctx: RenderContext, attribute: string, id: string): string {
  const mark = ctx.reveal?.get(`${attribute}:${id}`);
  return mark === undefined
    ? ""
    : ` data-build="${String(mark.step)}" data-entrance="${e(mark.entrance)}"`;
}

/** A list whose items a slide's builds may show one by one. */
function markedList(
  items: ReadonlyArray<{ readonly html: string; readonly mark: string }>,
  ordered = false,
): string {
  if (items.length === 0) return "";
  const tag = ordered ? "ol" : "ul";
  return `<${tag}>${items.map((item) => `<li${item.mark}>${item.html}</li>`).join("")}</${tag}>`;
}

function tree(
  items: ReadonlyArray<{ readonly depth: number; readonly text: string; readonly mark?: string }>,
): string {
  if (items.length === 0) return "";
  return `<ul class="tree">${items
    .map(
      (item) =>
        `<li class="depth-${String(Math.min(item.depth, 8))}"${item.mark ?? ""}>${e(item.text)}</li>`,
    )
    .join("")}</ul>`;
}

/**
 * A shared block as a slide's builds read it, with the same ids its own
 * block has, so the link reveals exactly what Present does. A table's rows
 * leave without their ids, so it reveals nothing; nor does any other kind.
 */
function revealShape(block: Block): CanvasDeckRevealShape | undefined {
  switch (block.kind) {
    case "diagram": {
      const groups = block.groups ?? [];
      const groupOf = new Map<string, string>();
      for (const group of groups) {
        for (const nodeId of group.nodeIds) groupOf.set(String(nodeId), String(group.groupId));
      }
      return {
        kind: "graph",
        nodes: block.nodes.map((node) => {
          const within = groupOf.get(String(node.nodeId));
          return within === undefined
            ? { id: String(node.nodeId) }
            : { id: String(node.nodeId), within };
        }),
        edges: block.edges.map((edge) => ({
          id: String(edge.edgeId),
          from: String(edge.source),
          to: String(edge.target),
        })),
        groups: groups.map((group) =>
          group.parentGroupId === undefined
            ? { id: String(group.groupId) }
            : { id: String(group.groupId), parent: String(group.parentGroupId) },
        ),
      };
    }
    case "sequence":
      return {
        kind: "graph",
        nodes: block.participants.map((participant) => ({
          id: String(participant.participantId),
        })),
        edges: block.messages.map((message) => ({
          id: String(message.messageId),
          from: String(message.from),
          to: String(message.to),
        })),
      };
    case "state":
      return {
        kind: "graph",
        nodes: block.states.map((state) => ({ id: String(state.stateId) })),
        edges: block.transitions.map((transition) => ({
          id: String(transition.transitionId),
          from: String(transition.source),
          to: String(transition.target),
        })),
      };
    case "er":
      return {
        kind: "graph",
        nodes: block.entities.map((entity) => ({ id: String(entity.entityId) })),
        edges: block.relationships.map((relationship) => ({
          id: String(relationship.relationshipId),
          from: String(relationship.source),
          to: String(relationship.target),
        })),
      };
    case "swimlane":
      return {
        kind: "graph",
        nodes: block.steps.map((step) => ({ id: String(step.stepId) })),
        edges: block.connections.map((connection) => ({
          id: String(connection.connectionId),
          from: String(connection.source),
          to: String(connection.target),
        })),
      };
    case "mindmap":
      return { kind: "branches", nodes: block.nodes.map((node) => String(node.nodeId)) };
    case "chart":
      return { kind: "series", series: block.series.map((series) => String(series.seriesId)) };
    default:
      return undefined;
  }
}

/** Each element a slide's builds show, keyed as `revealMark` reads it. */
function slideReveal(slide: DeckSlide, block: Block): ReadonlyMap<string, RevealMark> | undefined {
  const builds = slide.builds ?? [];
  const shape = builds.length === 0 ? undefined : revealShape(block);
  if (shape === undefined) return undefined;
  return new Map(
    canvasDeckShapeRevealTargets(shape, builds).map((target) => [
      `${target.attribute}:${target.id}`,
      { step: target.step, entrance: target.entrance },
    ]),
  );
}

function heading(level: number, text: string): string {
  const tag = `h${String(Math.min(6, Math.max(2, level)))}`;
  return `<${tag}>${e(text)}</${tag}>`;
}

function safeHref(value: string): string | undefined {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

function labelled(label: string, detail: string | undefined): string {
  return `<p class="reference"><strong>${e(label)}</strong>${
    detail === undefined ? "" : ` ${e(detail)}`
  }</p>`;
}

function section(block: Block, body: string): string {
  return `<section class="block block-${e(block.kind)}" id="${e(String(block.blockId))}">${body}</section>`;
}

function comparisonMatrix(block: Extract<Block, { readonly kind: "comparison-matrix" }>): string {
  const layout = layoutCanvasComparisonMatrix(block);
  const weighted = layout.rows.some((row) => row.weight !== undefined);
  const cellText = (cell: CanvasMatrixCellLayout | undefined): string => {
    const value = cell?.reading;
    let text: string;
    if (value === undefined) text = "Not assessed";
    else if (value.kind === "glyph") text = COMPARISON_MATRIX_GLYPH_LABEL[value.glyph];
    else if (value.kind === "text") text = e(value.text);
    else text = e(formatCanvasNumber(value.score));
    return cell?.noteNumber === undefined ? text : `${text} [${String(cell.noteNumber)}]`;
  };
  const rows: Array<ReadonlyArray<string>> = layout.rows.map((row) => [
    row.prefer === "lower" ? `${e(row.label)} (lower is better)` : e(row.label),
    ...(weighted ? [e(formatCanvasNumber(row.weight ?? 1))] : []),
    ...row.cells.map(cellText),
  ]);
  if (layout.scoredCriteria.length > 0) {
    rows.push([
      "Weighted score",
      ...(weighted ? [""] : []),
      ...layout.options.map((option) =>
        option.total === undefined
          ? ""
          : e(formatComparisonMatrixTotal(option.total, layout.scoreRange)),
      ),
    ]);
  }
  const labels = new Map<string, string>();
  for (const option of layout.options) labels.set(option.optionId, option.label);
  for (const row of layout.rows) labels.set(row.criterionId, row.label);
  const recommended = layout.options.find((option) => option.recommended);
  return [
    table(
      [
        "Criterion",
        ...(weighted ? ["Weight"] : []),
        ...layout.options.map((option) =>
          option.recommended ? `${option.label} (recommended)` : option.label,
        ),
      ],
      rows,
    ),
    list(
      layout.notes.map(
        (note) =>
          `${e(labels.get(note.criterionId) ?? "")} · ${e(labels.get(note.optionId) ?? "")}: ${e(note.text)}`,
      ),
      true,
    ),
    recommended === undefined
      ? ""
      : `<p>Recommended: ${e(recommended.label)}.${
          block.recommendation === undefined ? "" : ` ${e(block.recommendation)}`
        }</p>`,
  ].join("");
}

/**
 * A whiteboard drawn without script from the shared layout: sections behind,
 * connectors with their arrowheads drawn as paths (no marker ids), then notes,
 * text, shapes, and pictures with the same line breaks the app draws, and the
 * board as a list under it. A picture is the image block it names, drawn from
 * the share's own address for its image and fitted whole in its box; one the
 * share does not carry draws as its frame with its alt text.
 */
function whiteboard(
  block: Extract<Block, { readonly kind: "whiteboard" }>,
  ctx: RenderContext,
): string {
  const layout = layoutCanvasWhiteboard(block);
  const { bounds } = layout;
  const r = (n: number) => String(Math.round(n * 10) / 10);
  const tone = (value: string | undefined) => `wb-tone-${value ?? "neutral"}`;
  const parts: string[] = [];
  for (const { section, box } of layout.sections) {
    parts.push(
      `<rect class="wb-section ${tone(section.tone)}" x="${r(box.x)}" y="${r(box.y)}" width="${r(box.width)}" height="${r(box.height)}" rx="10"/>`,
      `<text class="wb-section-label ${tone(section.tone)}" x="${r(box.x + WHITEBOARD_PADDING)}" y="${r(box.y + WHITEBOARD_SECTION_LABEL_BAND - 9)}">${e(section.label)}</text>`,
    );
  }
  // Pictures draw first, below connectors, notes, and words, so a picture
  // never covers a note or a connector's label.
  const drawItem = ({ item, box, lines, role }: (typeof layout.items)[number]): void => {
    const type = WHITEBOARD_TYPE[role];
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    if (item.type === "image") {
      const image = ctx.images?.get(String(item.imageBlockId));
      const address =
        image?.imageRef === undefined ? undefined : ctx.imageAddress(String(image.imageRef));
      const alt = image?.alt ?? "Image";
      parts.push(
        `<rect class="wb-picture-frame" x="${r(box.x)}" y="${r(box.y)}" width="${r(box.width)}" height="${r(box.height)}" rx="4"/>`,
      );
      if (address !== undefined) {
        parts.push(
          `<image href="${e(address)}" x="${r(box.x)}" y="${r(box.y)}" width="${r(box.width)}" height="${r(box.height)}" preserveAspectRatio="xMidYMid meet"><title>${e(alt)}</title></image>`,
        );
        return;
      }
      const label = WHITEBOARD_TYPE.label;
      const words = wrapWhiteboardText(
        alt,
        box.width - WHITEBOARD_PADDING * 2,
        "label",
        Math.max(1, Math.floor((box.height - WHITEBOARD_PADDING * 2) / label.lineHeight)),
      );
      const first = cy - (words.length * label.lineHeight) / 2 - 2;
      parts.push(
        `<text class="wb-picture-alt" font-size="${String(label.fontSize)}" text-anchor="middle">${words
          .map(
            (line, index) =>
              `<tspan x="${r(cx)}" y="${r(first + label.lineHeight * index + label.fontSize)}">${e(line)}</tspan>`,
          )
          .join("")}</text>`,
      );
      return;
    }
    if (item.type === "note") {
      parts.push(
        `<rect class="wb-note ${tone(item.tone)}" x="${r(box.x)}" y="${r(box.y)}" width="${r(box.width)}" height="${r(box.height)}" rx="4"/>`,
      );
    } else if (item.type === "shape") {
      const shape =
        item.shape === "ellipse"
          ? `<ellipse cx="${r(cx)}" cy="${r(cy)}" rx="${r(box.width / 2)}" ry="${r(box.height / 2)}"`
          : item.shape === "diamond"
            ? `<path d="M${r(cx)} ${r(box.y)} L${r(box.x + box.width)} ${r(cy)} L${r(cx)} ${r(box.y + box.height)} L${r(box.x)} ${r(cy)} Z"`
            : `<rect x="${r(box.x)}" y="${r(box.y)}" width="${r(box.width)}" height="${r(box.height)}" rx="6"`;
      parts.push(`${shape} class="wb-shape ${tone(item.tone)}"/>`);
    }
    if (lines.length === 0) return;
    const centred = item.type === "shape";
    const left = item.type === "note" ? box.x + WHITEBOARD_PADDING : box.x;
    const top = centred
      ? cy - (lines.length * type.lineHeight) / 2 - 2
      : item.type === "note"
        ? box.y + WHITEBOARD_PADDING
        : box.y;
    parts.push(
      `<text class="wb-words${role === "title" ? " wb-title" : ""}" font-size="${String(type.fontSize)}"${centred ? ' text-anchor="middle"' : ""}>${lines
        .map(
          (line, index) =>
            `<tspan x="${r(centred ? cx : left)}" y="${r(top + type.lineHeight * index + type.fontSize)}">${e(line)}</tspan>`,
        )
        .join("")}</text>`,
    );
  };
  for (const placed of layout.items) if (placed.item.type === "image") drawItem(placed);
  for (const { connector, from, to, mid } of layout.connectors) {
    parts.push(
      `<line class="wb-connector${connector.style === "dashed" ? " wb-dashed" : ""}" x1="${r(from.x)}" y1="${r(from.y)}" x2="${r(to.x)}" y2="${r(to.y)}"/>`,
    );
    if (connector.style !== "line") {
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const corner = (turn: number) =>
        `${r(to.x - 8 * Math.cos(angle + turn))} ${r(to.y - 8 * Math.sin(angle + turn))}`;
      parts.push(
        `<path class="wb-arrow" d="M${r(to.x)} ${r(to.y)} L${corner(-Math.PI / 7)} L${corner(Math.PI / 7)} Z"/>`,
      );
    }
    if (connector.label !== undefined) {
      parts.push(
        `<text class="wb-connector-label" x="${r(mid.x)}" y="${r(mid.y + 4)}">${e(connector.label)}</text>`,
      );
    }
  }
  for (const placed of layout.items) if (placed.item.type !== "image") drawItem(placed);
  const outline = whiteboardOutline(block, (imageBlockId) => ctx.images?.get(imageBlockId)?.alt);
  const reading = [
    ...outline.groups.map(
      (group) =>
        `${heading(3, group.label ?? "Elsewhere on the board")}${list(group.entries.map((entry) => e(entry)))}`,
    ),
    ...(outline.links.length === 0
      ? []
      : [`${heading(3, "Connections")}${list(outline.links.map((link) => e(link)))}`]),
  ].join("");
  const title = block.title ?? "Whiteboard";
  return `${block.title === undefined ? "" : heading(2, block.title)}<figure class="wb-figure"><svg class="wb-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${r(bounds.x)} ${r(bounds.y)} ${r(bounds.width)} ${r(bounds.height)}" role="img" aria-label="${e(title)}">${parts.join("")}</svg></figure><details class="wb-outline"><summary>Board as a list</summary>${reading}</details>`;
}

function mockup(block: Extract<Block, { readonly kind: "mockup" }>): string {
  const callouts = canvasMockupCallouts(block);
  const labels = new Map(block.nodes.map((node) => [String(node.nodeId), node.label]));
  const size =
    block.size === undefined
      ? ""
      : ` at ${String(block.size.width)} × ${String(block.size.height)}`;
  const parts = [
    heading(2, block.title),
    `<p>${e(CANVAS_MOCKUP_DEVICE_NAME[block.device])} mockup${size}, ${e(block.fidelity ?? "wireframe")}.</p>`,
  ];
  for (const frame of canvasMockupFrames(block)) {
    if (frame.label !== undefined) parts.push(heading(3, frame.label));
    const items: Array<{ readonly depth: number; readonly text: string }> = [];
    const walk = (branch: CanvasMockupBranch, depth: number): void => {
      items.push({
        depth,
        text: canvasMockupNodeReading(branch.node, callouts.get(String(branch.node.nodeId))),
      });
      for (const child of branch.children) walk(child, depth + 1);
    };
    for (const root of frame.roots) walk(root, 0);
    parts.push(tree(items));
  }
  if (block.annotations !== undefined) {
    parts.push(
      list(
        block.annotations.map(
          (annotation) =>
            `${e(labels.get(String(annotation.nodeId)) ?? String(annotation.nodeId))} — ${e(annotation.note)}`,
        ),
        true,
      ),
    );
  }
  return parts.join("");
}

function designFrameViewport(
  block: Extract<Block, { readonly kind: "design" }>,
  entry: Extract<Block, { readonly kind: "design" }>["frames"][number] | undefined,
): { readonly width: number; readonly height: number } | undefined {
  if (block.size === "document") return undefined;
  return entry?.customSize ?? CANVAS_DESIGN_VIEWPORT[block.size];
}

function hasDistinctFrameSizes(block: Extract<Block, { readonly kind: "design" }>): boolean {
  if (block.size === "document" || block.frames.length <= 1) return false;
  const first = designFrameViewport(block, block.frames[0]);
  if (first === undefined) return false;
  return block.frames.some((entry) => {
    const dims = designFrameViewport(block, entry);
    return dims !== undefined && (dims.width !== first.width || dims.height !== first.height);
  });
}

function design(block: Extract<Block, { readonly kind: "design" }>, ctx: RenderContext): string {
  const id = String(block.blockId);
  const distinctSizes = hasDistinctFrameSizes(block);
  const frameTag = (
    mode: FrameMode,
    sandbox: string,
    title: string,
    viewport: { readonly width: number; readonly height: number } | undefined,
    frameId?: string,
  ): string => {
    const dimensions = `${viewport === undefined ? "" : ` width="${String(viewport.width)}"`} height="${String(
      viewport?.height ?? 900,
    )}"`;
    // Eager, not lazy: the frame address is signed for FRAME_TOKEN_TTL_MS, and a
    // deferred first load would find the token already expired and answer 403.
    return `<iframe class="design-frame" title="${e(title)}" src="${e(
      ctx.frameAddress(id, mode, frameId),
    )}" sandbox="${sandbox}" referrerpolicy="no-referrer"${dimensions}></iframe>`;
  };
  const titles = list(
    block.frames.map((entry) => e(entry.title)),
    true,
  );
  if (block.runsScript !== true) {
    if (distinctSizes) {
      // Static frames with different custom viewports render as individual
      // frames so each keeps its own width and height without client JS.
      const cards = block.frames
        .map((entry) => {
          const fid = String(entry.frameId);
          return `<figure class="design-frame-card"><figcaption>${e(entry.title)}</figcaption>${frameTag(
            "static",
            "",
            `${block.title} — ${entry.title}`,
            designFrameViewport(block, entry),
            fid,
          )}</figure>`;
        })
        .join("");
      return `${heading(2, block.title)}${cards}`;
    }
    return `${heading(2, block.title)}${frameTag(
      "static",
      "",
      block.title,
      designFrameViewport(block, block.frames[0]),
    )}`;
  }
  const refusal = runRefusal(block, "prototype");
  if (refusal !== undefined) {
    return `${heading(2, block.title)}${titles}<p class="note">${refusal}</p>`;
  }
  if (ctx.runBlockId === id && ctx.runSlideId === undefined) {
    const activeFrame =
      ctx.runFrameId === undefined
        ? block.frames[0]
        : (block.frames.find((entry) => String(entry.frameId) === ctx.runFrameId) ??
          block.frames[0]);
    const activeFrameId = activeFrame === undefined ? undefined : String(activeFrame.frameId);
    const switcher = distinctSizes
      ? `<nav aria-label="Frames" class="design-frame-switcher">${block.frames
          .map((entry) => {
            const fid = String(entry.frameId);
            const current = fid === activeFrameId ? ' aria-current="page"' : "";
            return `<a class="run-link"${current} href="/s/${e(ctx.shareId)}?run=${encodeURIComponent(
              id,
            )}&amp;frame=${encodeURIComponent(fid)}#${e(id)}">${e(entry.title)}</a>`;
          })
          .join("")}</nav>`
      : "";
    return `${heading(2, block.title)}<p class="note">This prototype runs script inside a sandboxed frame.</p>${switcher}${frameTag(
      "running",
      "allow-scripts",
      block.title,
      designFrameViewport(block, activeFrame),
      distinctSizes || ctx.runFrameId !== undefined ? activeFrameId : undefined,
    )}`;
  }
  return `${heading(2, block.title)}${titles}<p><a class="run-link" href="/s/${e(
    ctx.shareId,
  )}?run=${encodeURIComponent(id)}#${e(id)}">Run prototype</a></p><p class="note">Prototypes run script. Run it only if you trust the person who shared this link.</p>`;
}

/**
 * Why a running design cannot run on this link, as escaped markup, or
 * undefined when it can. The service writes the library kit into a running
 * frame as the app does, pinned and checked, so a page that names a library
 * runs; one it cannot write says why rather than running without it. Only
 * the host turns JSX into script, which a share from version 36 carries
 * beside it, and writes a table's or a sheet's values into a running page.
 */
function runRefusal(
  block: Extract<Block, { readonly kind: "design" }>,
  noun: "prototype" | "slide",
): string | undefined {
  const blocker = shareRunBlocker(block);
  if (blocker === undefined) return undefined;
  switch (blocker.kind) {
    case "data":
      return `This ${noun} reads this artifact's own tables and sheets, which this link cannot run. Open it in Octant to run it.`;
    case "jsx":
      return `This ${noun} writes its script as JSX, which only Octant turns into script. Open it in Octant to run it.`;
    case "kit":
      return `This ${noun} uses ${e(blocker.library)} from Octant's library kit, which this link cannot run: ${e(
        blocker.reason,
      )} Open it in Octant to run it.`;
  }
}

/**
 * An image's framing as classes the viewer's own stylesheet draws: the share's
 * `style-src 'self'` admits no style attribute, so a focus point is rounded to
 * the nearest 5% and an aspect names its class.
 */
function imageFraming(block: Extract<Block, { readonly kind: "image" }>): string {
  const classes: string[] = [];
  if (block.focus !== undefined) {
    const step = (value: number) => String(Math.round(value / 5) * 5);
    classes.push(`focus-x-${step(block.focus.x)}`, `focus-y-${step(block.focus.y)}`);
  }
  if (block.aspect !== undefined) classes.push(`aspect-${block.aspect.replace(":", "-")}`);
  return classes.length === 0 ? "" : ` class="${classes.join(" ")}"`;
}

type DeckBlock = Extract<Block, { readonly kind: "deck" }>;
type DeckSlide = DeckBlock["slides"][number];

/** The layout a typed slide is drawn in: its own, else the one its kind suits. */
function slideLayout(slide: DeckSlide, kind: Block["kind"]): string {
  if (slide.layout !== undefined) return slide.layout;
  if (kind === "metric") return "big-number";
  if (kind === "image") return "full-bleed";
  return "headline";
}

function slideAnchor(deckBlock: DeckBlock, slide: DeckSlide): string {
  return `${String(deckBlock.blockId)}--${String(slide.slideId)}`;
}

/**
 * The anchors of the deck slides that run on this page: each slide the
 * address names that shows the prototype it names, where that prototype can
 * run on a slide here. Empty when no slide runs.
 */
export function runningSlideAnchors(
  blocks: ReadonlyArray<Block>,
  ctx: Pick<RenderContext, "runBlockId" | "runSlideId">,
): ReadonlySet<string> {
  const anchors = new Set<string>();
  if (ctx.runSlideId === undefined || ctx.runBlockId === undefined) return anchors;
  const design = blocks.find((block) => String(block.blockId) === ctx.runBlockId);
  if (
    design?.kind !== "design" ||
    design.runsScript !== true ||
    runRefusal(design, "slide") !== undefined
  ) {
    return anchors;
  }
  for (const block of blocks) {
    if (block.kind !== "deck") continue;
    for (const slide of block.slides) {
      if (String(slide.slideId) === ctx.runSlideId && String(slide.blockId) === ctx.runBlockId) {
        anchors.add(slideAnchor(block, slide));
      }
    }
  }
  return anchors;
}

/**
 * A link to a place on this page. While a slide runs, a link to anywhere
 * but that slide loads the page again without the run, so the slide being
 * left stops: a link to a fragment alone keeps the address's run and only
 * hides the slide, whose page would go on running out of sight with its
 * Running label and Stop.
 */
export function inPageHref(
  shareId: string,
  runningSlides: ReadonlySet<string>,
  anchor: string,
): string {
  return runningSlides.size === 0 || runningSlides.has(anchor)
    ? `#${e(anchor)}`
    : `/s/${e(shareId)}#${e(anchor)}`;
}

type DesignBlock = Extract<Block, { readonly kind: "design" }>;

/**
 * The size a design slide's frame is laid out at: its own, as Present draws
 * it, with a document design at the desktop size.
 */
function slideViewport(
  block: DesignBlock,
  frame: DesignBlock["frames"][number],
): { readonly width: number; readonly height: number } {
  return designFrameViewport(block, frame) ?? CANVAS_DESIGN_VIEWPORT.desktop;
}

const SLIDE = CANVAS_DESIGN_VIEWPORT.slide;

/** The class that fits a frame of another size into the slide; none at the slide's own. */
function slideFitClass(viewport: { readonly width: number; readonly height: number }) {
  return viewport.width === SLIDE.width && viewport.height === SLIDE.height
    ? undefined
    : `deck-fit-${String(viewport.width)}x${String(viewport.height)}`;
}

/**
 * The rules that draw each design slide laid out at its own size, scaled
 * whole into the slide and centred on it, as Present draws it. The viewer
 * admits no style attribute, so the share serves these from its own address;
 * undefined when every slide is at the slide's own size. A browser without
 * the scaling the viewer's slides use draws each frame across the slide.
 */
export function shareSlideFitStylesheet(blocks: ReadonlyArray<Block>): string | undefined {
  const byId = new Map(blocks.map((block) => [String(block.blockId), block]));
  const rules = new Map<string, string>();
  for (const block of blocks) {
    if (block.kind !== "deck") continue;
    for (const slide of block.slides) {
      const placed = byId.get(String(slide.blockId));
      if (placed?.kind !== "design") continue;
      const frame =
        placed.frames.find((entry) => String(entry.frameId) === String(slide.frameId)) ??
        placed.frames[0];
      if (frame === undefined) continue;
      const viewport = slideViewport(placed, frame);
      const fit = slideFitClass(viewport);
      if (fit === undefined || rules.has(fit)) continue;
      const scale = Math.min(SLIDE.width / viewport.width, SLIDE.height / viewport.height);
      const left = ((SLIDE.width - viewport.width * scale) / 2 / SLIDE.width) * 100;
      const top = ((SLIDE.height - viewport.height * scale) / 2 / SLIDE.height) * 100;
      rules.set(
        fit,
        `.deck-slide__picture.${fit} { width: ${String(viewport.width)}px; height: ${String(
          viewport.height,
        )}px; left: ${cssNumber(left)}%; top: ${cssNumber(top)}%; scale: calc(tan(atan2(100cqw, ${String(
          SLIDE.width,
        )}px)) * ${cssNumber(scale)}); }`,
      );
    }
  }
  if (rules.size === 0) return undefined;
  return `@supports (scale: tan(atan2(1px, 1px))) {\n${[...rules.values()].join("\n")}\n}\n`;
}

function cssNumber(value: number): string {
  return String(Number(value.toFixed(6)));
}

/**
 * One slide: a design frame laid out at its own size and drawn as one
 * picture fitted to the slide, or a typed block in its layout with the deck's
 * header, the slide's title, the block, its takeaway, and the deck's footer
 * with the slide's position. The slide is laid out at 1920 by 1080 and scaled
 * as one picture by the stylesheet.
 */
function deckSlide(
  deckBlock: DeckBlock,
  slide: DeckSlide,
  block: Block,
  position: number,
  count: number,
  ctx: RenderContext,
): string {
  const label = `${String(position)} / ${String(count)}`;
  if (block.kind === "design") {
    const frame =
      block.frames.find((entry) => String(entry.frameId) === String(slide.frameId)) ??
      block.frames[0];
    const title = frame === undefined ? block.title : `${block.title} — ${frame.title}`;
    if (frame === undefined) {
      return `<div class="deck-slide__canvas"><div class="deck-slide__sheet deck-layout-headline"><h3 class="deck-slide__title">${e(
        title,
      )}</h3></div></div>`;
    }
    const viewport = slideViewport(block, frame);
    const fit = slideFitClass(viewport);
    if (block.runsScript === true) {
      // An interactive slide is its still until the viewer runs it, and only
      // the slide the address names runs, in a frame of its own sandboxed to
      // scripts, served from the share's user-content origin.
      if (
        ctx.runSlideId === String(slide.slideId) &&
        ctx.runBlockId === String(block.blockId) &&
        runRefusal(block, "slide") === undefined
      ) {
        return `<div class="deck-slide__canvas"><iframe class="deck-slide__picture${
          fit === undefined ? "" : ` ${fit}`
        }" title="${e(`${title}, running`)}" src="${e(
          ctx.frameAddress(String(block.blockId), "running", String(frame.frameId)),
        )}" sandbox="allow-scripts" referrerpolicy="no-referrer" width="${String(
          viewport.width,
        )}" height="${String(viewport.height)}"></iframe></div>`;
      }
      const still = slide.still === undefined ? undefined : ctx.imageAddress(String(slide.still));
      return still === undefined
        ? `<div class="deck-slide__canvas"><div class="deck-slide__sheet deck-layout-headline"><h3 class="deck-slide__title">${e(
            title,
          )}</h3><p class="note">This slide runs script.</p></div></div>`
        : `<div class="deck-slide__canvas"><img class="deck-slide__still" src="${e(still)}" alt="${e(
            title,
          )}"></div>`;
    }
    const picture = (step: FrameStep | undefined, classes: string, name: string) =>
      `<iframe class="deck-slide__picture${fit === undefined ? "" : ` ${fit}`}${classes}" title="${e(
        name,
      )}" src="${e(
        ctx.frameAddress(String(block.blockId), "static", String(frame.frameId), step),
      )}" sandbox="" referrerpolicy="no-referrer" width="${String(viewport.width)}" height="${String(
        viewport.height,
      )}"${step === undefined ? "" : ` data-frame-step="${String(step.step)}"`}></iframe>`;
    const builds = slide.builds?.length ?? 0;
    if (builds === 0) {
      return `<div class="deck-slide__canvas">${picture(undefined, "", title)}</div>`;
    }
    // A frame runs nothing here, so each build is its own static page, drawn
    // with that many builds shown; the stylesheet shows the one the address
    // names, and the finished slide everywhere else. Every build's page loads
    // with the page, eagerly, as every frame here does: its address is signed
    // for FRAME_TOKEN_TTL_MS, and stepping changes only the page's fragment,
    // so a page deferred until the reader stepped to it could meet a token
    // that had already expired and draw a refusal in the slide.
    const steps = Array.from({ length: builds + 1 }, (_, step) =>
      picture(
        { slideId: String(slide.slideId), step },
        ` deck-frame-step${step === builds ? " deck-frame-final" : ""}`,
        step === builds ? title : `${title}, build ${String(step)} of ${String(builds)}`,
      ),
    );
    return `<div class="deck-slide__canvas">${steps.join("")}</div>`;
  }
  const layout = slideLayout(slide, block.kind);
  const header =
    deckBlock.header === undefined
      ? ""
      : `<p class="deck-slide__header">${e(deckBlock.header)}</p>`;
  const title =
    slide.title === undefined ? "" : `<h3 class="deck-slide__title">${e(slide.title)}</h3>`;
  const takeaway =
    slide.takeaway === undefined ? "" : `<p class="deck-slide__takeaway">${e(slide.takeaway)}</p>`;
  const footer = `<p class="deck-slide__footer"><span>${
    deckBlock.footer === undefined ? "" : e(deckBlock.footer)
  }</span><span>${label}</span></p>`;
  const reveal = slideReveal(slide, block);
  const body = captioned(block, reveal === undefined ? ctx : { ...ctx, reveal });
  return `<div class="deck-slide__canvas"><div class="deck-slide__sheet deck-layout-${e(
    layout,
  )}">${header}${title}<div class="deck-slide__body">${body}</div>${takeaway}${footer}</div></div>`;
}

/**
 * The page's own controls for an interactive slide, outside the slide: Run,
 * which opens the link again with the slide named, or, while it runs, the
 * Running label and Stop, which opens it again without. Nothing runs before
 * the viewer chooses Run, and leaving the slide's address stops it.
 */
function slideRun(
  deckBlock: DeckBlock,
  slide: DeckSlide,
  block: Block,
  ctx: RenderContext,
): string {
  if (block.kind !== "design" || block.runsScript !== true) return "";
  const refusal = runRefusal(block, "slide");
  if (refusal !== undefined) return `<p class="note deck-run">${refusal}</p>`;
  const anchor = slideAnchor(deckBlock, slide);
  if (ctx.runSlideId === String(slide.slideId) && ctx.runBlockId === String(block.blockId)) {
    return `<p class="deck-run"><span class="deck-run__running">Running</span> <a class="run-link" href="/s/${e(
      ctx.shareId,
    )}#${e(anchor)}">Stop</a></p>`;
  }
  return `<p class="deck-run"><a class="run-link" href="/s/${e(ctx.shareId)}?run=${encodeURIComponent(
    String(block.blockId),
  )}&amp;slide=${encodeURIComponent(String(slide.slideId))}#${e(
    anchor,
  )}">Run slide</a> <span class="note">This slide runs script. Run it only if you trust the person who shared this link.</span></p>`;
}

/**
 * How many builds a slide steps through on the link: its own, where the
 * link can draw them. A design slide that runs script draws no builds.
 */
function slideBuilds(slide: DeckSlide, block: Block): number {
  const builds = slide.builds?.length ?? 0;
  if (builds === 0) return 0;
  if (block.kind === "design") return block.runsScript === true ? 0 : builds;
  return revealShape(block) === undefined ? 0 : builds;
}

/** The address of a slide at a build: the slide's own at the start, then one per build. */
function stepAnchor(deckBlock: DeckBlock, slide: DeckSlide, step: number): string {
  return step === 0
    ? slideAnchor(deckBlock, slide)
    : `${slideAnchor(deckBlock, slide)}~${String(step)}`;
}

/**
 * A deck without script. Every slide is listed in order, each drawn at 16:9,
 * so the page reads as the deck and prints as it. A slide's link opens it
 * alone: the fragment targets it, and the stylesheet then shows only that
 * slide, with links to the one before and after it and back to the list.
 */
function deck(
  deckBlock: DeckBlock,
  placedSlides: ReadonlyArray<Block>,
  ctx: RenderContext,
): string {
  const byId = new Map(placedSlides.map((block) => [String(block.blockId), block]));
  const slides = deckBlock.slides.flatMap((slide) => {
    const block = byId.get(String(slide.blockId));
    return block === undefined ? [] : [{ slide, block }];
  });
  const count = slides.length;
  const deckId = String(deckBlock.blockId);
  const to = (anchor: string) => inPageHref(ctx.shareId, ctx.runningSlides ?? new Set(), anchor);
  const nameOf = (slide: DeckSlide, block: Block, position: number) =>
    slide.title ??
    (block.kind === "design"
      ? (block.frames.find((entry) => String(entry.frameId) === String(slide.frameId))?.title ??
        block.title)
      : `Slide ${String(position)}`);
  const contents = `<nav class="deck-contents" aria-label="Slides"><ol>${slides
    .map(
      ({ slide, block }, index) =>
        `<li><a href="${to(slideAnchor(deckBlock, slide))}">${e(nameOf(slide, block, index + 1))}</a></li>`,
    )
    .join("")}</ol></nav>`;
  const drawn = slides
    .map(({ slide, block }, index) => {
      const position = index + 1;
      const previous = slides[index - 1];
      const next = slides[index + 1];
      const builds = slideBuilds(slide, block);
      const link = (href: string | undefined, text: string, rel: string) =>
        href === undefined
          ? `<span class="deck-nav__spacer"></span>`
          : `<a rel="${rel}" href="${to(href)}">${text}</a>`;
      // Next shows the slide's next build, then the next slide at its start;
      // Previous takes a build back, then shows the slide before finished,
      // as Present does.
      const nav = (step: number) => {
        const back =
          step > 0
            ? stepAnchor(deckBlock, slide, step - 1)
            : previous === undefined
              ? undefined
              : stepAnchor(deckBlock, previous.slide, slideBuilds(previous.slide, previous.block));
        const forward =
          step < builds
            ? stepAnchor(deckBlock, slide, step + 1)
            : next === undefined
              ? undefined
              : slideAnchor(deckBlock, next.slide);
        const reached =
          builds === 0
            ? ""
            : `<span class="deck-nav__build">Build ${String(step)} of ${String(builds)}</span>`;
        return `<nav class="deck-nav"${builds === 0 ? "" : ` data-step="${String(step)}"`} aria-label="Slide ${String(
          position,
        )}">${link(back, "Previous", "prev")}<a href="${to(deckId)}">All slides</a>${reached}${link(
          forward,
          "Next",
          "next",
        )}</nav>`;
      };
      // Each build after the first is a mark of its own the address can name,
      // ahead of the slide, so the stylesheet reads the step from it.
      const marks = Array.from(
        { length: builds },
        (_, at) =>
          `<i class="deck-step" id="${e(stepAnchor(deckBlock, slide, at + 1))}" data-step="${String(
            at + 1,
          )}"></i>`,
      ).join("");
      const navs = Array.from({ length: builds + 1 }, (_, step) => nav(step)).join("");
      return `<section class="deck-slide${builds === 0 ? "" : " deck-slide--builds"}" id="${e(
        slideAnchor(deckBlock, slide),
      )}" aria-label="${e(
        `Slide ${String(position)} of ${String(count)}: ${nameOf(slide, block, position)}`,
      )}">${marks}${deckSlide(deckBlock, slide, block, position, count, ctx)}${slideRun(
        deckBlock,
        slide,
        block,
        ctx,
      )}${navs}</section>`;
    })
    .join("");
  const first = slides[0];
  const present =
    first === undefined
      ? ""
      : `<p><a class="run-link" href="${to(slideAnchor(deckBlock, first.slide))}">Present</a></p>`;
  return `${heading(2, deckBlock.title)}${present}${contents}<div class="deck-stage">${drawn}</div>`;
}

function blockBody(block: Block, ctx: RenderContext): string {
  switch (block.kind) {
    case "heading":
      return heading(block.level + 1, block.text);
    case "rich-text":
      return paragraphs(block.text);
    case "callout":
      return `<aside class="callout tone-${e(block.tone)}">${
        block.title === undefined ? "" : `<p class="callout-title">${e(block.title)}</p>`
      }${paragraphs(block.text)}</aside>`;
    case "link": {
      const href = safeHref(block.href);
      return href === undefined
        ? `<p>${e(block.label)}</p>`
        : `<p><a href="${e(href)}" rel="noopener noreferrer nofollow ugc">${e(block.label)}</a></p>`;
    }
    case "divider":
      return "<hr>";
    case "citation":
      return `<blockquote>${block.quote === undefined ? "" : paragraphs(block.quote)}<footer>${e(
        block.label,
      )}</footer></blockquote>`;
    case "metric": {
      const delta =
        block.delta === undefined
          ? ""
          : ` <span class="delta">${block.delta > 0 ? "+" : ""}${e(formatCanvasNumber(block.delta))}</span>`;
      return `<dl class="metric"><dt>${e(block.label)}</dt><dd><span class="metric-value">${scalar(
        block.value,
        block.format,
      )}${block.unit === undefined ? "" : ` ${e(block.unit)}`}</span>${delta}</dd></dl>${
        block.caption === undefined ? "" : `<p class="note">${e(block.caption)}</p>`
      }`;
    }
    case "progress":
      return `<p><label>${e(block.label)} <progress max="1" value="${String(block.value)}">${String(
        Math.round(block.value * 100),
      )}%</progress> ${String(Math.round(block.value * 100))}%</label></p>${
        block.detail === undefined ? "" : `<p class="note">${e(block.detail)}</p>`
      }`;
    case "status":
      return `<p>${e(block.label)}: <span class="status tone-${e(block.tone)}">${e(block.value)}</span></p>`;
    case "key-value":
      return table(
        ["Field", "Value"],
        block.entries.map((entry) => [e(entry.key), scalar(entry.value)]),
      );
    case "table":
      return table(
        block.columns.map((column) => column.label),
        block.rows.map((row) =>
          block.columns.map((column, index) => scalar(row[index] ?? null, column.format)),
        ),
      );
    case "chart": {
      const caption = `${block.chartType} chart, shown as data`;
      if (block.chartType === "sankey") {
        return table(
          ["From", "To", "Value"],
          (block.links ?? []).map((link) => [
            e(link.source),
            e(link.target),
            scalar(link.value, block.format),
          ]),
          caption,
        );
      }
      const change = changeChartTable(block, caption);
      if (change !== undefined) return change;
      // On a slide, each series' rows arrive with the build that shows it.
      return `${table(
        ["Series", "X", "Y"],
        block.series.flatMap((series) =>
          series.points.map((point) => [
            e(series.label),
            scalar(point.x),
            scalar(point.y, block.format),
          ]),
        ),
        caption,
        block.series.flatMap((series) =>
          series.points.map(() => revealMark(ctx, "data-series-id", String(series.seriesId))),
        ),
      )}${chartStory(block)}`;
    }
    case "timeline":
      return list(
        block.items.map(
          (item) =>
            `<time datetime="${e(item.startAt)}">${e(item.startAt.slice(0, 10))}</time> ${e(item.title)}${
              item.detail === undefined ? "" : ` — ${e(item.detail)}`
            }`,
        ),
      );
    case "plan": {
      const phases = block.phases
        .map((phase) => {
          const tasks = block.tasks.filter(
            (task) => String(task.phaseId) === String(phase.phaseId),
          );
          return `${heading(3, phase.title)}${list(
            tasks.map((task) => {
              const when = [task.startAt, task.dueAt]
                .filter((value) => value !== undefined)
                .map((value) => value.slice(0, 10))
                .join(" → ");
              return `${e(task.title)} <span class="status">${e(task.status)}</span>${
                task.owner?.label === undefined ? "" : `, ${e(task.owner.label)}`
              }${task.estimate === undefined ? "" : `, ${e(task.estimate)}`}${
                when === "" ? "" : `, ${e(when)}`
              }${task.notes === undefined ? "" : ` — ${e(task.notes)}`}`;
            }),
          )}`;
        })
        .join("");
      return `${heading(2, block.title)}${phases}`;
    }
    case "diagram": {
      const names = new Map(block.nodes.map((node) => [String(node.nodeId), node.label]));
      return [
        heading(3, "Nodes"),
        markedList(
          block.nodes.map((node) => ({
            html: e(node.label),
            mark: revealMark(ctx, "data-node-id", String(node.nodeId)),
          })),
        ),
        heading(3, "Connections"),
        markedList(
          block.edges.map((edge) => {
            const from = names.get(String(edge.source)) ?? "node";
            const to = names.get(String(edge.target)) ?? "node";
            return {
              html: `${e(from)} ${edge.style === "dashed" ? "⇢" : "→"} ${e(to)}${
                edge.label === undefined ? "" : `: ${e(edge.label)}`
              }`,
              mark: revealMark(ctx, "data-edge-id", String(edge.edgeId)),
            };
          }),
        ),
        ...(block.groups === undefined || block.groups.length === 0
          ? []
          : [
              heading(3, "Groups"),
              markedList(
                block.groups.map((group) => ({
                  html: `${e(group.label)}: ${group.nodeIds
                    .map((nodeId) => e(names.get(String(nodeId)) ?? "node"))
                    .join(", ")}`,
                  mark: revealMark(ctx, "data-group-id", String(group.groupId)),
                })),
              ),
            ]),
      ].join("");
    }
    case "sequence": {
      const names = new Map(
        block.participants.map((participant) => [
          String(participant.participantId),
          participant.label,
        ]),
      );
      return [
        heading(3, "Participants"),
        markedList(
          block.participants.map((participant) => ({
            html: e(participant.label),
            mark: revealMark(ctx, "data-node-id", String(participant.participantId)),
          })),
        ),
        heading(3, "Messages"),
        markedList(
          [
            ...block.messages.map((message) => ({
              html: `${e(names.get(String(message.from)) ?? "participant")} → ${e(
                names.get(String(message.to)) ?? "participant",
              )}: ${e(message.label)}`,
              mark: revealMark(ctx, "data-edge-id", String(message.messageId)),
            })),
            ...(block.notes ?? []).map((note) => ({ html: `Note: ${e(note.text)}`, mark: "" })),
          ],
          true,
        ),
      ].join("");
    }
    case "state": {
      const names = new Map(block.states.map((state) => [String(state.stateId), state.label]));
      return [
        heading(3, "States"),
        markedList(
          block.states.map((state) => ({
            html: state.role === undefined ? e(state.label) : `${e(state.label)} (${state.role})`,
            mark: revealMark(ctx, "data-node-id", String(state.stateId)),
          })),
        ),
        heading(3, "Transitions"),
        markedList(
          block.transitions.map((transition) => ({
            html: `${e(names.get(String(transition.source)) ?? "state")} → ${e(
              names.get(String(transition.target)) ?? "state",
            )}: ${e(transition.label)}`,
            mark: revealMark(ctx, "data-edge-id", String(transition.transitionId)),
          })),
        ),
      ].join("");
    }
    case "er": {
      const names = new Map(
        block.entities.map((entity) => [String(entity.entityId), entity.label]),
      );
      const rows = block.entities.flatMap((entity) =>
        entity.attributes.length === 0
          ? [[e(entity.label), "", "", ""]]
          : entity.attributes.map((attribute) => [
              e(entity.label),
              e(attribute.name),
              e(attribute.type),
              attribute.key === true ? "key" : "",
            ]),
      );
      // An entity's rows arrive together, with the build that shows it.
      const marks = block.entities.flatMap((entity) =>
        Array.from({ length: Math.max(1, entity.attributes.length) }, () =>
          revealMark(ctx, "data-node-id", String(entity.entityId)),
        ),
      );
      return `${table(["Entity", "Attribute", "Type", "Key"], rows, undefined, marks)}${markedList(
        block.relationships.map((relationship) => ({
          html: `${e(names.get(String(relationship.source)) ?? "entity")} ${relationship.sourceCardinality} — ${
            relationship.targetCardinality
          } ${e(names.get(String(relationship.target)) ?? "entity")}${
            relationship.label === undefined ? "" : ` (${e(relationship.label)})`
          }`,
          mark: revealMark(ctx, "data-edge-id", String(relationship.relationshipId)),
        })),
      )}`;
    }
    case "swimlane": {
      const names = new Map(block.steps.map((step) => [String(step.stepId), step.label]));
      return `${block.lanes
        .map(
          (lane) =>
            `${heading(3, lane.label)}${markedList(
              block.steps
                .filter((step) => String(step.laneId) === String(lane.laneId))
                .map((step) => ({
                  html: e(step.label),
                  mark: revealMark(ctx, "data-node-id", String(step.stepId)),
                })),
              true,
            )}`,
        )
        .join("")}${markedList(
        block.connections.map((connection) => ({
          html: `${e(names.get(String(connection.source)) ?? "step")} → ${e(
            names.get(String(connection.target)) ?? "step",
          )}${connection.label === undefined ? "" : `: ${e(connection.label)}`}`,
          mark: revealMark(ctx, "data-edge-id", String(connection.connectionId)),
        })),
      )}`;
    }
    case "mindmap": {
      const nodes = new Map(block.nodes.map((node) => [String(node.nodeId), node]));
      const children = new Map<string, string[]>();
      let root: string | undefined;
      for (const node of block.nodes) {
        const id = String(node.nodeId);
        if (node.parentId === undefined) {
          root ??= id;
          continue;
        }
        children.set(String(node.parentId), [...(children.get(String(node.parentId)) ?? []), id]);
      }
      const items: Array<{ readonly depth: number; readonly text: string; readonly mark: string }> =
        [];
      const walk = (id: string, depth: number, seen: ReadonlySet<string>): void => {
        const node = nodes.get(id);
        if (node === undefined || seen.has(id)) return;
        // A topic arrives with its branch, as Present draws it.
        items.push({
          depth,
          text: node.note === undefined ? node.label : `${node.label} — ${node.note}`,
          mark: revealMark(ctx, "data-node-id", id),
        });
        for (const child of children.get(id) ?? []) walk(child, depth + 1, new Set([...seen, id]));
      };
      if (root !== undefined) walk(root, 0, new Set());
      return tree(items);
    }
    case "mockup":
      return mockup(block);
    case "treemap": {
      const kids = treemapChildren(block);
      const totals = block.measures.map((measure) =>
        treemapTotals(block, String(measure.measureId)),
      );
      const nodes = new Map(block.nodes.map((node) => [String(node.nodeId), node]));
      const rows: Array<ReadonlyArray<string>> = [];
      const walk = (id: string, depth: number, seen: ReadonlySet<string>): void => {
        const node = nodes.get(id);
        if (node === undefined || seen.has(id)) return;
        rows.push([
          `<span class="depth-${String(Math.min(depth, 8))}">${e(node.label)}</span>`,
          ...block.measures.map((measure, index) =>
            scalar(totals[index]?.get(id) ?? 0, measure.format),
          ),
        ]);
        for (const child of kids.get(id) ?? []) walk(child, depth + 1, new Set([...seen, id]));
      };
      walk(treemapRootId(block), 0, new Set());
      return table(["Item", ...block.measures.map((measure) => measure.label)], rows);
    }
    case "heatmap": {
      if (block.layout === "matrix") {
        const totals = heatmapRowTotals(block);
        const byCoordinate = new Map(
          block.cells.map((cell) => [
            `${String(cell.rowId)}\u0000${String(cell.columnId)}`,
            cell.value,
          ]),
        );
        return table(
          ["Row", ...block.columns.map((column) => column.label), "Total"],
          block.rows.map((row) => [
            e(row.label),
            ...block.columns.map((column) => {
              const value = byCoordinate.get(
                `${String(row.rowId)}\u0000${String(column.columnId)}`,
              );
              return value === undefined ? "" : scalar(value, block.format);
            }),
            scalar(totals.get(String(row.rowId)) ?? 0, block.format),
          ]),
        );
      }
      return table(
        ["Date", block.valueLabel ?? "Value", "Note"],
        block.days.map((day) => [
          e(day.date),
          scalar(day.value, block.format),
          day.note === undefined ? "" : e(day.note),
        ]),
      );
    }
    case "bar-list": {
      const secondary = block.rows.some((row) => row.secondaryValue !== undefined);
      return table(
        [
          "Item",
          block.valueLabel ?? "Value",
          ...(secondary ? [block.secondaryLabel ?? "Second"] : []),
        ],
        layoutCanvasBarList(block).rows.map((row) => [
          e(row.label),
          scalar(row.value, block.format),
          ...(secondary
            ? [
                row.secondaryValue === undefined
                  ? ""
                  : scalar(row.secondaryValue, block.secondaryFormat ?? block.format),
              ]
            : []),
        ]),
      );
    }
    case "comparison-matrix":
      return comparisonMatrix(block);
    case "math":
      if (block.layout === "display") {
        return `<p class="math"><code>${e(block.source)}</code></p>${
          block.caption === undefined ? "" : `<p class="note">${e(block.caption)}</p>`
        }`;
      }
      return `<p>${block.runs
        .map((run) => ("math" in run ? `<code>${e(run.math)}</code>` : e(run.text)))
        .join("")}</p>`;
    case "map": {
      const width = 640;
      const height = Math.min(480, Math.max(200, block.height ?? 320));
      const layout = layoutCanvasMap(block, { width, height });
      const r = (n: number) => String(Math.round(n * 10) / 10);
      const toneClass = (prefix: string, tone: string | undefined): string =>
        tone === "success" || tone === "danger" || tone === "neutral"
          ? `${prefix} ${prefix}-${tone}`
          : prefix;
      const svgParts: string[] = [];
      for (const lat of layout.graticule.latitudes) {
        svgParts.push(
          `<line class="map-grid-line" x1="0" y1="${r(lat.position)}" x2="${r(width)}" y2="${r(lat.position)}"/>`,
          `<text class="map-grid-label" x="6" y="${r(Math.max(12, lat.position - 3))}">${e(lat.label)}</text>`,
        );
      }
      for (const lng of layout.graticule.longitudes) {
        svgParts.push(
          `<line class="map-grid-line" x1="${r(lng.position)}" y1="0" x2="${r(lng.position)}" y2="${r(height)}"/>`,
          `<text class="map-grid-label" x="${r(Math.min(width - 6, lng.position + 4))}" y="${r(height - 6)}">${e(lng.label)}</text>`,
        );
      }
      for (const route of layout.routes) {
        if (route.points.length < 2) continue;
        const pts = route.points.map((pt) => `${r(pt.x)},${r(pt.y)}`).join(" ");
        svgParts.push(
          `<polyline class="${toneClass("map-route", route.tone)}" points="${pts}"${route.style === "dashed" ? ' stroke-dasharray="6 4"' : ""}/>`,
        );
      }
      for (const marker of layout.markers) {
        if (!marker.inBounds) continue;
        const badge = marker.order === undefined ? "•" : String(marker.order);
        const anchor = marker.x > width - 120 ? "end" : "start";
        const lx = anchor === "end" ? marker.x - 14 : marker.x + 14;
        svgParts.push(
          `<circle class="${toneClass("map-pin", marker.tone)}" cx="${r(marker.x)}" cy="${r(marker.y)}" r="10"/>`,
          `<text class="map-pin-badge" x="${r(marker.x)}" y="${r(marker.y + 3.5)}">${e(badge)}</text>`,
          `<text class="map-pin-label" x="${r(lx)}" y="${r(marker.y + 4)}" text-anchor="${anchor}">${e(marker.label)}</text>`,
        );
      }
      const scaleX = 12;
      const scaleY = height - 22;
      const scaleW = Math.max(24, layout.scaleBar.widthPx);
      svgParts.push(
        `<rect class="map-scale-bg" x="${r(scaleX - 4)}" y="${r(scaleY - 12)}" width="${r(scaleW + 12)}" height="18" rx="4"/>`,
        `<line class="map-scale-line" x1="${r(scaleX)}" y1="${r(scaleY)}" x2="${r(scaleX + scaleW)}" y2="${r(scaleY)}"/>`,
        `<text class="map-scale-label" x="${r(scaleX + 2)}" y="${r(scaleY - 3)}">${e(layout.scaleBar.label)}</text>`,
      );
      const mapTitle = block.title ?? "Map";
      const stopsTable = table(
        ["#", "Stop", "Category", "Coordinates", "Note"],
        layout.orderedStops.map((marker) => [
          marker.order === undefined ? "" : e(String(marker.order)),
          e(marker.label),
          marker.category === undefined ? "" : e(marker.category),
          e(formatMapCoordinate(marker.lat, marker.lng)),
          marker.note === undefined ? "" : e(marker.note),
        ]),
        "Stops",
      );
      const routesTable =
        layout.routes.length === 0
          ? ""
          : table(
              ["Route", "Distance", "Duration", "Points"],
              layout.routes.map((route) => [
                e(route.label ?? route.routeId),
                e(route.distanceLabel ?? `${route.computedDistanceKm.toFixed(1)} km`),
                route.durationLabel === undefined ? "" : e(route.durationLabel),
                e(String(route.coordinates.length)),
              ]),
              "Routes",
            );
      return `${block.title === undefined ? "" : heading(2, block.title)}${
        block.subtitle === undefined ? "" : `<p class="note">${e(block.subtitle)}</p>`
      }<figure class="map-figure"><svg class="map-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(width)} ${String(height)}" role="img" aria-label="${e(`${mapTitle} (${String(block.markers.length)} stops)`)}">${svgParts.join("")}</svg></figure>${stopsTable}${routesTable}`;
    }
    case "whiteboard":
      return whiteboard(block, ctx);
    case "code-excerpt":
      return `<pre><code class="language-${e(block.language)}">${e(block.code)}</code></pre>`;
    case "pseudocode":
      return `<pre><code>${e(block.code)}</code></pre>`;
    case "diff":
      return `<pre class="diff"><code>${block.hunks
        .map(
          (hunk) =>
            `<span class="diff-header">${e(hunk.header)}</span>\n${hunk.lines
              .map((line) => {
                const prefix = line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " ";
                return `<span class="diff-${line.kind}">${prefix} ${e(line.text)}</span>`;
              })
              .join("\n")}`,
        )
        .join("\n")}</code></pre>`;
    case "summary":
      return `${heading(2, block.title)}${list(
        block.items.map((item) =>
          item.value === undefined ? e(item.label) : `${e(item.label)}: ${scalar(item.value)}`,
        ),
      )}`;
    case "source-reference":
    case "artifact-reference":
    case "file-reference":
    case "preview-reference":
    case "browser-reference":
    case "evidence-reference":
      return labelled(block.label, block.detail);
    case "image": {
      // An image the share carries is drawn; any other image block
      // names a source that stayed on the host, so its alt text stands there.
      const address =
        block.imageRef === undefined ? undefined : ctx.imageAddress(String(block.imageRef));
      if (address === undefined) {
        return `<figure class="image-placeholder"><figcaption>${e(block.alt)}${
          block.caption === undefined ? "" : ` — ${e(block.caption)}`
        }</figcaption></figure>`;
      }
      return `<figure class="image"><img src="${e(address)}" alt="${e(
        block.alt,
      )}"${imageFraming(block)}>${block.caption === undefined ? "" : `<figcaption>${e(block.caption)}</figcaption>`}</figure>`;
    }
    case "video":
      // Video bytes stay on the host; a shared copy renders its description.
      return `<figure class="image-placeholder"><figcaption>${e(block.alt)}${
        block.caption === undefined ? "" : ` — ${e(block.caption)}`
      }</figcaption></figure>`;
    case "spreadsheet": {
      const sheets = block.sheets
        .map((sheet) => {
          const head = `<thead><tr>${sheet.columns.map((column) => `<th scope="col">${e(column.label)}</th>`).join("")}</tr></thead>`;
          const rows = sheet.rows
            .map(
              (row) =>
                `<tr>${row.cells
                  .map((cell) => {
                    if (cell === null) return "<td></td>";
                    if (typeof cell === "object" && "formula" in cell) {
                      const shown =
                        cell.error !== undefined
                          ? cell.error
                          : cell.cached !== undefined && cell.cached !== null
                            ? scalar(cell.cached)
                            : e(cell.formula);
                      return `<td>${shown}</td>`;
                    }
                    return `<td>${scalar(cell)}</td>`;
                  })
                  .join("")}</tr>`,
            )
            .join("");
          // A summary is the table the host computed when the link was made:
          // its groups, then the row over every group.
          const summaries = (sheet.summaries ?? [])
            .map(
              (summary) =>
                `${heading(4, summary.title)}<div class="table-scroll"><table class="summary"><thead><tr>${summary.columns
                  .map((column) => `<th scope="col">${e(column)}</th>`)
                  .join("")}</tr></thead><tbody>${summary.rows
                  .map(
                    (row) => `<tr>${row.map((cell) => `<td>${scalar(cell)}</td>`).join("")}</tr>`,
                  )
                  .join("")}</tbody><tfoot><tr>${summary.total
                  .map((cell) => `<td>${scalar(cell)}</td>`)
                  .join("")}</tr></tfoot></table></div>`,
            )
            .join("");
          return `${heading(3, sheet.name)}<div class="table-scroll"><table>${head}<tbody>${rows}</tbody></table></div>${summaries}`;
        })
        .join("");
      return `${block.title === undefined ? "" : heading(2, block.title)}${sheets}`;
    }
    case "design":
      return design(block, ctx);
    case "choice": {
      // A public page has no thread to answer to, so it offers no control: the
      // question reads as its options, with a note saying where answers go.
      // Sections, when the form has them, head the questions they place.
      const question = (item: (typeof block.questions)[number]) =>
        `${heading(3, item.prompt)}${list(
          item.options.map((option) =>
            option.description === undefined
              ? e(option.label)
              : `<strong>${e(option.label)}</strong> ${e(option.description)}`,
          ),
        )}`;
      const groups = block.sections ?? [
        {
          id: "all",
          title: undefined,
          intro: undefined,
          questionIds: block.questions.map((q) => q.id),
        },
      ];
      const body = groups
        .map(
          (group) =>
            `${group.title === undefined ? "" : heading(2, group.title)}${
              group.intro === undefined ? "" : paragraphs(group.intro)
            }${group.questionIds
              .flatMap((questionId) => {
                const found = block.questions.find((candidate) => candidate.id === questionId);
                return found === undefined ? [] : [question(found)];
              })
              .join("")}`,
        )
        .join("");
      return `${paragraphs(block.prompt)}${body}<p class="choice-note">This is a shared copy. Answers are sent from the artifact in Octant, not from this page.</p>`;
    }
    case "dashboard":
    case "tabs":
    case "columns":
    case "flow":
    case "deck":
      // Drawn by the reading order together with the blocks they place.
      return "";
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}

/** A block's body, and under it the caption of a numbered figure or table. */
function captioned(block: Block, ctx: RenderContext): string {
  const body = blockBody(block, ctx);
  const figure = ctx.figures?.get(String(block.blockId));
  return figure === undefined
    ? body
    : `${body}<p class="caption"><strong>${e(figure.label)}.</strong> ${e(figure.caption)}</p>`;
}

function placed(item: CanvasPlacedReadingItem<Block>, ctx: RenderContext): string {
  if (item.kind === "block") return section(item.block, captioned(item.block, ctx));
  if (item.kind === "dashboard") {
    return section(
      item.dashboard,
      `${heading(2, item.dashboard.title)}<div class="dashboard">${item.cells
        .map(
          (cell) =>
            `<div class="dashboard-cell">${section(cell.block, captioned(cell.block, ctx))}</div>`,
        )
        .join("")}</div>`,
    );
  }
  if (item.kind === "deck") return section(item.deck, deck(item.deck, item.slides, ctx));
  return section(
    item.flow,
    `${heading(2, item.flow.title)}${item.screens
      .map((screen) => section(screen, captioned(screen, ctx)))
      .join("")}`,
  );
}

/** The document's blocks as escaped HTML, in the order the Canvas reads. */
export function renderBlocks(blocks: ReadonlyArray<Block>, given: RenderContext): string {
  // A whiteboard draws the image blocks it places, which read nowhere else.
  const ctx: RenderContext = {
    ...given,
    runningSlides: runningSlideAnchors(blocks, given),
    images: new Map(
      blocks
        .filter((block) => block.kind === "image")
        .map((block) => [String(block.blockId), block] as const),
    ),
  };
  return canvasReadingOrder(blocks)
    .map((item) => {
      if (item.kind !== "group") return placed(item, ctx);
      const group = item.group;
      const sections = item.sections.map((children, index) => {
        const label = group.kind === "tabs" ? group.panes[index]?.label : undefined;
        const body = children.map((child) => placed(child, ctx)).join("");
        return group.kind === "tabs"
          ? `<section class="pane">${label === undefined ? "" : heading(3, label)}${body}</section>`
          : `<div class="column">${body}</div>`;
      });
      return section(
        group,
        group.kind === "tabs"
          ? sections.join("")
          : `<div class="columns">${sections.join("")}</div>`,
      );
    })
    .join("\n");
}

/**
 * The lines a shared document's header draws under its title: the subtitle,
 * then the byline and date on one line with the status after them.
 */
export function renderDocumentHead(setup: CanvasShareDocumentSetup | undefined): string {
  if (setup === undefined) return "";
  const subtitle =
    setup.subtitle === undefined ? "" : `<p class="subtitle">${e(setup.subtitle)}</p>`;
  const meta = [
    setup.byline,
    setup.date === undefined ? undefined : canvasDocumentDateLabel(setup.date),
  ]
    .filter((part): part is string => part !== undefined)
    .join(" · ");
  const status =
    setup.status === undefined
      ? ""
      : `<span class="status tone-${e(setup.status.tone)}">${e(setup.status.label)}</span>`;
  const byline =
    meta === "" && status === ""
      ? ""
      : `<p class="byline">${meta === "" ? "" : `<span>${e(meta)}</span>`}${status}</p>`;
  return `${subtitle}${byline}`;
}

/** The headings a document holds, in reading order, for its contents list. */
function outline(blocks: ReadonlyArray<Block>): ReadonlyArray<Extract<Block, { kind: "heading" }>> {
  const headings: Array<Extract<Block, { kind: "heading" }>> = [];
  const visit = (item: CanvasPlacedReadingItem<Block>) => {
    const inner =
      item.kind === "block"
        ? [item.block]
        : item.kind === "dashboard"
          ? item.cells.map((cell) => cell.block)
          : item.kind === "deck"
            ? item.slides
            : item.screens;
    for (const block of inner) if (block.kind === "heading") headings.push(block);
  };
  for (const item of canvasReadingOrder(blocks)) {
    if (item.kind === "group") for (const section of item.sections) section.forEach(visit);
    else visit(item);
  }
  return headings;
}

/**
 * A contents list of the document's headings, each linked to its section,
 * by `href` from the section's anchor (`inPageHref` on a page where a slide
 * may run).
 */
export function renderContents(
  setup: CanvasShareDocumentSetup | undefined,
  blocks: ReadonlyArray<Block>,
  href: (anchor: string) => string = (anchor) => `#${e(anchor)}`,
): string {
  if (setup?.contents !== true) return "";
  const headings = outline(blocks);
  if (headings.length < 2) return "";
  const top = Math.min(...headings.map((entry) => entry.level));
  return `<nav class="contents" aria-label="Contents"><h2>Contents</h2><ol>${headings
    .map(
      (entry) =>
        `<li class="depth-${String(Math.min(8, entry.level - top))}"><a href="${href(String(entry.blockId))}">${e(entry.text)}</a></li>`,
    )
    .join("")}</ol></nav>`;
}

/** The document's notes, numbered as its text calls them, after its last block. */
export function renderNotes(setup: CanvasShareDocumentSetup | undefined): string {
  const notes = setup?.notes ?? [];
  if (notes.length === 0) return "";
  return `<section class="notes" aria-label="Notes"><h2>Notes</h2><ol>${notes
    .map((note) => `<li value="${String(note.number)}">${e(note.text)}</li>`)
    .join("")}</ol></section>`;
}
