import type { CanvasBlock, CanvasStatusTone, CanvasWhiteboardTone } from "@octant/contracts/canvas";
import {
  layoutCanvasEr,
  layoutCanvasMindmap,
  layoutCanvasSequence,
  layoutCanvasState,
  layoutCanvasSwimlane,
  type CanvasDiagramPoint,
} from "@octant/domain";
import { formatCanvasNumber } from "@octant/domain/canvas-number-format";
import { barListValueDomain, layoutCanvasBarList } from "@octant/domain/canvas-bar-list-layout";
import {
  layoutCanvasHeatmapCalendar,
  layoutCanvasHeatmapMatrix,
} from "@octant/domain/canvas-heatmap-layout";
import {
  layoutCanvasTreemap,
  treemapLeafReading,
  treemapMeasureDomain,
} from "@octant/domain/canvas-treemap-layout";
import { layoutCanvasMap } from "@octant/domain/canvas-map-layout";
import {
  layoutCanvasWhiteboard,
  WHITEBOARD_PADDING,
  WHITEBOARD_SECTION_LABEL_BAND,
  WHITEBOARD_TYPE,
  wrapWhiteboardText,
  type WhiteboardPlacedItem,
} from "@octant/domain/canvas-whiteboard-layout";
import { escapeXml } from "./artifactRender";
import { chartScaleRoleId, chartScaleStep, DEFAULT_LIGHT_TOKENS } from "@octant/theme";
import {
  EXPORT_INK,
  EXPORT_MUTED,
  EXPORT_SECONDARY,
  fit,
  round,
  seriesColor,
  svgText,
  type CanvasExportDrawing,
  type ExportPalette,
} from "./canvasExportChart";

/**
 * The structured diagrams and grids as the HTML export draws them, from the
 * same deterministic layouts the board draws, as plain SVG elements with no
 * script, id, or reference out. Every label passes `label`, which decides
 * what text may leave the host; the reading the export writes beside each
 * picture carries everything the picture shows.
 */

type Label = (value: string) => string;
type Block<K extends CanvasBlock["kind"]> = Extract<CanvasBlock, { readonly kind: K }>;

const SURFACE = DEFAULT_LIGHT_TOKENS["floating"] ?? "#fdfdfc";
const FILL = DEFAULT_LIGHT_TOKENS["control"] ?? "#f0f0ef";
const EDGE = DEFAULT_LIGHT_TOKENS["border-strong"] ?? "#bdbdbb";
const RULE = DEFAULT_LIGHT_TOKENS["border"] ?? "#e0e0de";
const FONT = 12;
/** Room around a laid-out diagram, so a label at its edge is not cut off. */
const INSET = 8;

function polyline(points: ReadonlyArray<CanvasDiagramPoint>, dashed = false): string {
  return `<polyline points="${points.map((point) => `${round(point.x)},${round(point.y)}`).join(" ")}" fill="none" stroke="${EXPORT_MUTED}" stroke-width="1.2"${dashed ? ' stroke-dasharray="5 3"' : ""}/>`;
}

/** A small filled triangle on the last segment, so no marker id is needed. */
function arrowhead(points: ReadonlyArray<CanvasDiagramPoint>): string {
  const end = points.at(-1);
  const before = points.at(-2);
  if (end === undefined || before === undefined) return "";
  const angle = Math.atan2(end.y - before.y, end.x - before.x);
  const size = 7;
  const corner = (turn: number) =>
    `${round(end.x - size * Math.cos(angle + turn))} ${round(end.y - size * Math.sin(angle + turn))}`;
  return `<path d="M${round(end.x)} ${round(end.y)} L${corner(-Math.PI / 7)} L${corner(Math.PI / 7)} Z" fill="${EXPORT_MUTED}"/>`;
}

function box(
  x: number,
  y: number,
  width: number,
  height: number,
  options: { readonly radius?: number; readonly fill?: string; readonly dashed?: boolean } = {},
): string {
  return `<rect x="${round(x)}" y="${round(y)}" width="${round(width)}" height="${round(height)}" rx="${String(options.radius ?? 6)}" fill="${options.fill ?? SURFACE}" stroke="${EDGE}" stroke-width="1"${options.dashed === true ? ' stroke-dasharray="4 3"' : ""}/>`;
}

function centred(x: number, y: number, value: string, width: number, fill = EXPORT_INK): string {
  return svgText(x, y + 4, fit(value, Math.floor((width - 12) / 7)), {
    anchor: "middle",
    fill,
    size: FONT,
  });
}

function drawing(
  label: string,
  width: number,
  height: number,
  parts: ReadonlyArray<string>,
): CanvasExportDrawing {
  return {
    label,
    width: Math.ceil(width + INSET * 2),
    height: Math.ceil(height + INSET * 2),
    markup: `<g transform="translate(${String(INSET)} ${String(INSET)})">${parts.join("")}</g>`,
  };
}

export function drawCanvasExportSequence(
  block: Block<"sequence">,
  label: Label,
): CanvasExportDrawing {
  const layout = layoutCanvasSequence(block);
  const parts: string[] = [];
  for (const participant of layout.participants) {
    parts.push(
      `<line x1="${round(participant.lifelineX)}" y1="${round(participant.lifelineY1)}" x2="${round(participant.lifelineX)}" y2="${round(participant.lifelineY2)}" stroke="${EDGE}" stroke-dasharray="4 4"/>`,
      box(participant.x, participant.y, participant.width, participant.height),
      centred(
        participant.x + participant.width / 2,
        participant.y + participant.height / 2,
        label(participant.label),
        participant.width,
      ),
    );
  }
  for (const activation of layout.activations) {
    parts.push(
      box(activation.x, activation.y, activation.width, activation.height, {
        radius: 1,
        fill: FILL,
      }),
    );
  }
  for (const message of layout.messages) {
    parts.push(polyline(message.points), arrowhead(message.points));
    parts.push(
      svgText(message.labelX, message.labelY, fit(label(message.label), 28), {
        anchor: "middle",
        // A label can cross an activation's fill, where the meta ink reads 4.45:1.
        fill: EXPORT_SECONDARY,
        size: FONT,
      }),
    );
  }
  for (const note of layout.notes) {
    parts.push(
      box(note.x, note.y, note.width, note.height, { radius: 2, fill: FILL }),
      centred(note.x + note.width / 2, note.y + note.height / 2, label(note.text), note.width),
    );
  }
  return drawing("Sequence diagram", layout.width, layout.height, parts);
}

export function drawCanvasExportState(block: Block<"state">, label: Label): CanvasExportDrawing {
  const layout = layoutCanvasState(block);
  const parts: string[] = [];
  // Regions first, so a nested state draws on top of the state that holds it.
  const ordered = [...layout.states].sort((a, b) => b.width * b.height - a.width * a.height);
  for (const state of ordered) {
    const cx = state.x + state.width / 2;
    const cy = state.y + state.height / 2;
    // A start is named above its marker and an end beneath it, as on the
    // board, so neither name sits on the transition leaving or entering it.
    const marker = svgText(
      cx,
      state.role === "initial" ? state.y - 5 : state.y + state.height + 12,
      fit(label(state.label), 18),
      { anchor: "middle", size: 11 },
    );
    if (state.role === "initial") {
      parts.push(
        `<circle cx="${round(cx)}" cy="${round(cy)}" r="${round(state.width / 2)}" fill="${EXPORT_INK}"/>`,
        marker,
      );
      continue;
    }
    if (state.role === "final") {
      parts.push(
        `<circle cx="${round(cx)}" cy="${round(cy)}" r="${round(state.width / 2)}" fill="none" stroke="${EXPORT_INK}" stroke-width="1.5"/>`,
        `<circle cx="${round(cx)}" cy="${round(cy)}" r="${round(state.width / 2 - 4)}" fill="${EXPORT_INK}"/>`,
        marker,
      );
      continue;
    }
    const region = layout.states.some(
      (other) =>
        other !== state &&
        other.x > state.x &&
        other.y > state.y &&
        other.x + other.width < state.x + state.width &&
        other.y + other.height < state.y + state.height,
    );
    parts.push(box(state.x, state.y, state.width, state.height, { radius: 10, dashed: region }));
    parts.push(
      region
        ? svgText(state.x + 10, state.y + 16, fit(label(state.label), 24), {
            fill: EXPORT_INK,
            size: FONT,
          })
        : centred(cx, cy, label(state.label), state.width),
    );
  }
  for (const transition of layout.transitions) {
    parts.push(polyline(transition.points), arrowhead(transition.points));
    parts.push(
      svgText(transition.labelX, transition.labelY, fit(label(transition.label), 24), {
        anchor: "middle",
        size: FONT,
      }),
    );
  }
  return drawing("State diagram", layout.width, layout.height, parts);
}

export function drawCanvasExportEr(block: Block<"er">, label: Label): CanvasExportDrawing {
  const layout = layoutCanvasEr(block);
  const parts: string[] = [];
  for (const relationship of layout.relationships) {
    parts.push(polyline(relationship.points));
    for (const [text, at] of [
      [relationship.sourceCardinality, relationship.sourceCardinalityAt],
      [relationship.targetCardinality, relationship.targetCardinalityAt],
    ] as const) {
      parts.push(svgText(at.x, at.y, text, { anchor: at.anchor, size: 11 }));
    }
    if (relationship.label !== undefined) {
      parts.push(
        svgText(relationship.labelX, relationship.labelY, fit(label(relationship.label), 24), {
          anchor: relationship.labelAnchor,
          size: 11,
        }),
      );
    }
  }
  for (const entity of layout.entities) {
    parts.push(
      box(entity.x, entity.y, entity.width, entity.height, { radius: 4 }),
      `<rect x="${round(entity.x)}" y="${round(entity.y)}" width="${round(entity.width)}" height="${round(entity.headerHeight)}" rx="4" fill="${FILL}" stroke="${EDGE}"/>`,
      svgText(entity.x + 8, entity.y + entity.headerHeight / 2 + 4, fit(label(entity.label), 28), {
        fill: EXPORT_INK,
        size: FONT,
        weight: 600,
      }),
    );
    for (const attribute of entity.attributes) {
      const text = `${label(attribute.name)}: ${label(attribute.type)}${attribute.key ? " (key)" : ""}`;
      parts.push(
        svgText(attribute.x + 8, attribute.y + attribute.height / 2 + 4, fit(text, 30), {
          fill: EXPORT_INK,
          size: 11,
        }),
      );
    }
  }
  return drawing("Entity relationship diagram", layout.width, layout.height, parts);
}

export function drawCanvasExportSwimlane(
  block: Block<"swimlane">,
  label: Label,
): CanvasExportDrawing {
  const layout = layoutCanvasSwimlane(block);
  const parts: string[] = [];
  for (const lane of layout.lanes) {
    parts.push(
      `<rect x="${round(lane.x)}" y="${round(lane.y)}" width="${round(lane.width)}" height="${round(lane.height)}" fill="none" stroke="${RULE}"/>`,
      svgText(lane.x + 10, lane.y + 20, fit(label(lane.label), 16), {
        fill: EXPORT_INK,
        size: FONT,
        weight: 600,
      }),
      svgText(lane.x + 10, lane.y + 34, fit(label(lane.kind), 18), { size: 10 }),
    );
  }
  for (const connection of layout.connections) {
    parts.push(polyline(connection.points), arrowhead(connection.points));
    if (connection.label !== undefined) {
      parts.push(
        svgText(connection.labelX, connection.labelY, fit(label(connection.label), 16), {
          anchor: "middle",
          size: 11,
        }),
      );
    }
  }
  for (const step of layout.steps) {
    const cx = step.x + step.width / 2;
    const cy = step.y + step.height / 2;
    parts.push(
      step.decision
        ? `<polygon points="${round(cx)},${round(step.y)} ${round(step.x + step.width)},${round(cy)} ${round(cx)},${round(step.y + step.height)} ${round(step.x)},${round(cy)}" fill="${SURFACE}" stroke="${EDGE}"/>`
        : box(step.x, step.y, step.width, step.height),
      centred(cx, cy, label(step.label), step.width),
    );
  }
  return drawing("Swimlane flow", layout.width, layout.height, parts);
}

export function drawCanvasExportMindmap(
  block: Block<"mindmap">,
  label: Label,
): CanvasExportDrawing {
  const layout = layoutCanvasMindmap(block);
  const parts: string[] = [];
  for (const edge of layout.edges) {
    const [from, ...rest] = edge.points;
    const to = rest.at(-1);
    if (from === undefined || to === undefined) continue;
    const middle = (from.x + to.x) / 2;
    parts.push(
      `<path d="M${round(from.x)} ${round(from.y)} C${round(middle)} ${round(from.y)} ${round(middle)} ${round(to.y)} ${round(to.x)} ${round(to.y)}" fill="none" stroke="${EDGE}" stroke-width="1.2"/>`,
    );
  }
  for (const node of layout.nodes) {
    parts.push(
      box(node.x, node.y, node.width, node.height, {
        radius: node.height / 2 > 17 ? 8 : node.height / 2,
        fill: node.root ? FILL : SURFACE,
      }),
    );
    if (node.note === undefined) {
      parts.push(
        centred(node.x + node.width / 2, node.y + node.height / 2, label(node.label), node.width),
      );
    } else {
      parts.push(
        centred(node.x + node.width / 2, node.y + 15, label(node.label), node.width),
        // The note sits on the node's fill, where the meta ink read 4.45:1.
        centred(
          node.x + node.width / 2,
          node.y + 31,
          label(node.note),
          node.width,
          EXPORT_SECONDARY,
        ),
      );
    }
  }
  return drawing("Mind map", layout.width, layout.height, parts);
}

const SCALE_STEPS = 5;

function scaleColor(
  kind: "sequential" | "diverging",
  value: number,
  domain: { readonly min: number; readonly max: number },
): string {
  const role = chartScaleRoleId(kind, chartScaleStep(value, domain, SCALE_STEPS));
  return DEFAULT_LIGHT_TOKENS[role] ?? EXPORT_MUTED;
}

export function drawCanvasExportTreemap(
  block: Block<"treemap">,
  label: Label,
  palette?: ExportPalette,
): CanvasExportDrawing {
  const width = 560;
  const height = 320;
  const layout = layoutCanvasTreemap(block, {
    width,
    height,
    ...(block.startNodeId === undefined ? {} : { rootId: String(block.startNodeId) }),
  });
  const colorBy = String(block.colorBy);
  const domain = treemapMeasureDomain(block, colorBy);
  const scale = block.colorScale ?? "sequential";
  // A categorical treemap takes the hue of each node's top-level group.
  const topGroup = new Map<string, number>();
  let groupIndex = 0;
  for (const rect of layout.nodes) {
    if (rect.depth === 1) topGroup.set(rect.nodeId, groupIndex++);
  }
  const parents = new Map(layout.nodes.map((node) => [node.nodeId, node.parentId]));
  const groupOf = (rect: (typeof layout.nodes)[number]): number => {
    let current: string | undefined = rect.nodeId;
    while (current !== undefined) {
      const found = topGroup.get(current);
      if (found !== undefined) return found;
      current = parents.get(current);
    }
    return 0;
  };
  const parts: string[] = [];
  for (const rect of layout.nodes) {
    if (rect.width < 1 || rect.height < 1) continue;
    if (rect.isGroup) {
      if (rect.depth === 0) continue;
      parts.push(
        `<rect x="${round(rect.x)}" y="${round(rect.y)}" width="${round(rect.width)}" height="${round(rect.height)}" fill="none" stroke="${EDGE}"/>`,
      );
      if (rect.showsHeader) {
        parts.push(
          svgText(rect.x + 4, rect.y + 12, fit(label(rect.label), Math.floor(rect.width / 7)), {
            fill: EXPORT_INK,
            size: 11,
          }),
        );
      }
      continue;
    }
    const value = treemapLeafReading(block, rect.nodeId, colorBy);
    const fill =
      scale === "categorical"
        ? seriesColor(groupOf(rect), palette)
        : scaleColor(scale, value, domain);
    parts.push(
      `<rect x="${round(rect.x + 0.5)}" y="${round(rect.y + 0.5)}" width="${round(Math.max(0, rect.width - 1))}" height="${round(Math.max(0, rect.height - 1))}" fill="${fill}"/>`,
    );
    if (rect.width > 40 && rect.height > 18) {
      parts.push(
        svgText(rect.x + 5, rect.y + 14, fit(label(rect.label), Math.floor((rect.width - 8) / 7)), {
          fill: "#ffffff",
          size: 11,
        }),
      );
    }
  }
  return { label: "Treemap", width, height, markup: parts.join("") };
}

export function drawCanvasExportHeatmap(
  block: Block<"heatmap">,
  label: Label,
): CanvasExportDrawing {
  const kind = block.scale ?? "sequential";
  const empty = (x: number, y: number, w: number, h: number) =>
    `<rect x="${round(x)}" y="${round(y)}" width="${round(Math.max(1, w - 2))}" height="${round(Math.max(1, h - 2))}" fill="none" stroke="${EDGE}" stroke-dasharray="2 2"/>`;
  const cell = (x: number, y: number, w: number, h: number, fill: string) =>
    `<rect x="${round(x)}" y="${round(y)}" width="${round(Math.max(1, w - 2))}" height="${round(Math.max(1, h - 2))}" rx="2" fill="${fill}"/>`;
  if (block.layout === "matrix") {
    const width = 560;
    const height = Math.min(480, 24 + block.rows.length * 28);
    const layout = layoutCanvasHeatmapMatrix(block, { width, height });
    const parts: string[] = [];
    for (const row of layout.rows) {
      parts.push(
        svgText(layout.grid.x - 6, row.y + row.height / 2 + 4, fit(label(row.label), 13), {
          anchor: "end",
          size: 11,
        }),
      );
    }
    for (const column of layout.columns) {
      parts.push(
        svgText(
          column.x + column.width / 2,
          layout.grid.y - 6,
          fit(label(column.label), Math.max(2, Math.floor(column.width / 7))),
          {
            anchor: "middle",
            size: 11,
          },
        ),
      );
    }
    for (const box of layout.cells) {
      parts.push(
        box.value === undefined
          ? empty(box.x, box.y, box.width, box.height)
          : cell(box.x, box.y, box.width, box.height, scaleColor(kind, box.value, layout.domain)),
      );
    }
    return { label: "Heatmap", width: layout.width, height: layout.height, markup: parts.join("") };
  }
  // A calendar starts its weeks on Monday so the picture does not depend on
  // the reader's locale, as in the artifact preview.
  const layout = layoutCanvasHeatmapCalendar(block, { weekStartsOn: 1 });
  const parts: string[] = [];
  for (const row of layout.weekdayRows) {
    parts.push(svgText(0, row.y + 10, row.label, { size: 10 }));
  }
  for (const month of layout.monthLabels) {
    parts.push(svgText(month.x, 10, month.label, { size: 10 }));
  }
  for (const day of layout.days) {
    parts.push(
      day.value === undefined
        ? empty(day.x, day.y, day.width + 2, day.height + 2)
        : cell(
            day.x,
            day.y,
            day.width + 2,
            day.height + 2,
            scaleColor(kind, day.value, layout.domain),
          ),
    );
  }
  return {
    label: `Calendar heatmap, ${formatCanvasNumber(layout.days.length)} days`,
    width: layout.width,
    height: layout.height,
    markup: parts.join(""),
  };
}

/**
 * A ranking as the screen draws it, largest first through the shared layout:
 * each row's label and reading over a bar whose length is its share of the
 * largest value. Every row is drawn, since a file has no Show all.
 */
export function drawCanvasExportBarList(
  block: Block<"bar-list">,
  label: Label,
): CanvasExportDrawing {
  const layout = layoutCanvasBarList(block);
  const width = 560;
  const row = 34;
  const domain = barListValueDomain(block);
  const parts: string[] = [];
  layout.rows.forEach((entry, index) => {
    const y = index * row;
    const value = formatCanvasNumber(entry.value, block.format);
    const reading =
      entry.secondaryValue === undefined
        ? value
        : `${value} · ${formatCanvasNumber(entry.secondaryValue, block.secondaryFormat ?? block.format)}`;
    const fill =
      block.scale === "sequential" ? scaleColor("sequential", entry.value, domain) : EXPORT_INK;
    parts.push(
      svgText(0, y + 13, fit(label(entry.label), 62), { fill: EXPORT_INK, size: FONT }),
      svgText(width, y + 13, reading, { anchor: "end", size: 11 }),
      `<rect x="0" y="${round(y + 19)}" width="${round(width)}" height="6" rx="3" fill="${FILL}"/>`,
      `<rect x="0" y="${round(y + 19)}" width="${round(Math.max(2, entry.fraction * width))}" height="6" rx="3" fill="${fill}"/>`,
    );
  });
  return {
    label: "Bar list",
    width,
    height: Math.max(row, layout.rows.length * row),
    markup: parts.join(""),
  };
}

function mapToneColor(tone: CanvasStatusTone | undefined): string {
  switch (tone) {
    case "success":
      return DEFAULT_LIGHT_TOKENS["success-text"] ?? EXPORT_INK;
    case "warning":
      return DEFAULT_LIGHT_TOKENS["warning-text"] ?? EXPORT_INK;
    case "danger":
      return DEFAULT_LIGHT_TOKENS["danger-text"] ?? EXPORT_INK;
    case "neutral":
      return EXPORT_MUTED;
    case "info":
    default:
      return DEFAULT_LIGHT_TOKENS["accent-text"] ?? EXPORT_INK;
  }
}

/**
 * A geographic map as a self-contained offline vector projection: graticule
 * lines and degree labels, routes, numbered pins, and a scale bar, using zero
 * network tiles or external references.
 */
export function drawCanvasExportMap(block: Block<"map">, label: Label): CanvasExportDrawing {
  const width = 600;
  const height = Math.min(480, Math.max(200, block.height ?? 320));
  const layout = layoutCanvasMap(block, { width, height });
  const parts: string[] = [
    `<rect x="0" y="0" width="${round(width)}" height="${round(height)}" rx="8" fill="${FILL}" stroke="${EDGE}" stroke-width="1"/>`,
  ];

  for (const lat of layout.graticule.latitudes) {
    parts.push(
      `<line x1="0" y1="${round(lat.position)}" x2="${round(width)}" y2="${round(lat.position)}" stroke="${RULE}" stroke-width="1"/>`,
      svgText(6, Math.max(12, lat.position - 3), lat.label, { fill: EXPORT_SECONDARY, size: 10 }),
    );
  }
  for (const lng of layout.graticule.longitudes) {
    parts.push(
      `<line x1="${round(lng.position)}" y1="0" x2="${round(lng.position)}" y2="${round(height)}" stroke="${RULE}" stroke-width="1"/>`,
      svgText(Math.min(width - 6, lng.position + 4), height - 6, lng.label, {
        fill: EXPORT_SECONDARY,
        size: 10,
      }),
    );
  }

  for (const route of layout.routes) {
    if (route.points.length < 2) continue;
    const stroke = mapToneColor(route.tone);
    const pts = route.points.map((pt) => `${round(pt.x)},${round(pt.y)}`).join(" ");
    parts.push(
      `<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"${route.style === "dashed" ? ' stroke-dasharray="6 4"' : ""}/>`,
    );
  }

  for (const marker of layout.markers) {
    if (!marker.inBounds) continue;
    const fill = mapToneColor(marker.tone);
    const badge = marker.order === undefined ? "•" : String(marker.order);
    parts.push(
      `<circle cx="${round(marker.x)}" cy="${round(marker.y)}" r="10" fill="${fill}" stroke="${SURFACE}" stroke-width="2"/>`,
      svgText(marker.x, marker.y + 3.5, badge, {
        anchor: "middle",
        fill: SURFACE,
        size: 10,
        weight: 600,
      }),
    );
    const labelText = fit(label(marker.label), 24);
    const anchor = marker.x > width - 120 ? "end" : "start";
    const labelX = anchor === "end" ? marker.x - 14 : marker.x + 14;
    parts.push(
      svgText(labelX, marker.y + 4, labelText, {
        anchor,
        fill: EXPORT_INK,
        size: 11,
        weight: 500,
      }),
    );
  }

  const scaleX = 12;
  const scaleY = height - 22;
  const scaleW = Math.max(24, layout.scaleBar.widthPx);
  parts.push(
    `<rect x="${round(scaleX - 4)}" y="${round(scaleY - 12)}" width="${round(scaleW + 12)}" height="18" rx="4" fill="${SURFACE}" opacity="0.9"/>`,
    `<line x1="${round(scaleX)}" y1="${round(scaleY)}" x2="${round(scaleX + scaleW)}" y2="${round(scaleY)}" stroke="${EXPORT_INK}" stroke-width="1.5"/>`,
    `<line x1="${round(scaleX)}" y1="${round(scaleY - 3)}" x2="${round(scaleX)}" y2="${round(scaleY + 1)}" stroke="${EXPORT_INK}" stroke-width="1.5"/>`,
    `<line x1="${round(scaleX + scaleW)}" y1="${round(scaleY - 3)}" x2="${round(scaleX + scaleW)}" y2="${round(scaleY + 1)}" stroke="${EXPORT_INK}" stroke-width="1.5"/>`,
    svgText(scaleX + 2, scaleY - 3, layout.scaleBar.label, { fill: EXPORT_INK, size: 10 }),
  );

  const title = block.title === undefined ? "Map" : label(block.title);
  return {
    label: `${title} (${String(block.markers.length)} stops)`,
    width,
    height,
    markup: parts.join(""),
  };
}

/** The ink each whiteboard tint draws its lines and labels in. */
function whiteboardInk(tone: CanvasWhiteboardTone | undefined): string {
  switch (tone) {
    case "accent":
      return DEFAULT_LIGHT_TOKENS["accent-text"] ?? EXPORT_INK;
    case "success":
      return DEFAULT_LIGHT_TOKENS["success-text"] ?? EXPORT_INK;
    case "danger":
      return DEFAULT_LIGHT_TOKENS["danger-text"] ?? EXPORT_INK;
    case "neutral":
    case undefined:
      return EXPORT_SECONDARY;
  }
}

/** `ink` mixed into the surface, as a share of `amount`; a non-hex ink falls back to the fill. */
function tint(ink: string, amount: number): string {
  const parse = (hex: string) =>
    /^#[0-9a-f]{6}$/i.test(hex)
      ? [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16))
      : undefined;
  const from = parse(ink);
  const to = parse(SURFACE);
  if (from === undefined || to === undefined) return FILL;
  return `#${from
    .map((channel, index) =>
      Math.round(channel * amount + (to[index] ?? 255) * (1 - amount))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** The widest an exported board is drawn; a wider board is scaled down whole. */
const WHITEBOARD_EXPORT_WIDTH = 760;

/**
 * The pictures a board places, as the export can draw them, by the image
 * block each names: its alt text, which every reading of the board uses, and
 * its picture's address, which only the drawing asks for, once a picture, so
 * a picture is charged to the export's image budget once.
 */
export interface CanvasExportBoardPictures {
  readonly alt: (imageBlockId: string) => string | undefined;
  /** A `data:` address for the picture, or undefined to draw the alt text. */
  readonly address: (imageBlockId: string) => string | undefined;
}

function whiteboardItemMarkup(
  placed: WhiteboardPlacedItem,
  label: Label,
  pictures: CanvasExportBoardPictures | undefined,
): string {
  const { item, box: area, lines, role } = placed;
  const type = WHITEBOARD_TYPE[role];
  const parts: string[] = [];
  if (item.type === "image") {
    const imageBlockId = String(item.imageBlockId);
    const address = pictures?.address(imageBlockId);
    parts.push(box(area.x, area.y, area.width, area.height, { radius: 4, fill: FILL }));
    // Only an inline picture is drawn: the export names nothing outside itself.
    if (address?.startsWith("data:") === true) {
      parts.push(
        `<image href="${escapeXml(address)}" x="${round(area.x)}" y="${round(area.y)}" width="${round(area.width)}" height="${round(area.height)}" preserveAspectRatio="xMidYMid meet"/>`,
      );
      return parts.join("");
    }
    const labelType = WHITEBOARD_TYPE.label;
    const words = wrapWhiteboardText(
      label(pictures?.alt(imageBlockId) ?? "Image"),
      area.width - WHITEBOARD_PADDING * 2,
      "label",
      Math.max(1, Math.floor((area.height - WHITEBOARD_PADDING * 2) / labelType.lineHeight)),
    );
    const top = area.y + area.height / 2 - (words.length * labelType.lineHeight) / 2;
    words.forEach((line, index) => {
      parts.push(
        svgText(
          area.x + area.width / 2,
          top + labelType.lineHeight * index + labelType.fontSize - 2,
          line,
          { anchor: "middle", fill: EXPORT_SECONDARY, size: labelType.fontSize },
        ),
      );
    });
    return parts.join("");
  }
  if (item.type === "note") {
    const fill =
      item.tone === undefined || item.tone === "neutral"
        ? FILL
        : tint(whiteboardInk(item.tone), 0.16);
    parts.push(box(area.x, area.y, area.width, area.height, { radius: 4, fill }));
    lines.forEach((line, index) => {
      parts.push(
        svgText(
          area.x + WHITEBOARD_PADDING,
          area.y + WHITEBOARD_PADDING + type.lineHeight * index + type.fontSize,
          label(line),
          { fill: EXPORT_INK, size: type.fontSize },
        ),
      );
    });
    return parts.join("");
  }
  if (item.type === "text") {
    lines.forEach((line, index) => {
      parts.push(
        svgText(area.x, area.y + type.lineHeight * index + type.fontSize, label(line), {
          fill: EXPORT_INK,
          size: type.fontSize,
          ...(role === "title" ? { weight: 600 } : {}),
        }),
      );
    });
    return parts.join("");
  }
  const ink = whiteboardInk(item.tone);
  const stroke = `fill="${SURFACE}" stroke="${ink}" stroke-width="1.5"`;
  const cx = area.x + area.width / 2;
  const cy = area.y + area.height / 2;
  if (item.shape === "ellipse") {
    parts.push(
      `<ellipse cx="${round(cx)}" cy="${round(cy)}" rx="${round(area.width / 2)}" ry="${round(area.height / 2)}" ${stroke}/>`,
    );
  } else if (item.shape === "diamond") {
    parts.push(
      `<path d="M${round(cx)} ${round(area.y)} L${round(area.x + area.width)} ${round(cy)} L${round(cx)} ${round(area.y + area.height)} L${round(area.x)} ${round(cy)} Z" ${stroke}/>`,
    );
  } else {
    parts.push(
      `<rect x="${round(area.x)}" y="${round(area.y)}" width="${round(area.width)}" height="${round(area.height)}" rx="6" ${stroke}/>`,
    );
  }
  const top = cy - (lines.length * type.lineHeight) / 2;
  lines.forEach((line, index) => {
    parts.push(
      svgText(cx, top + type.lineHeight * index + type.fontSize - 2, label(line), {
        anchor: "middle",
        fill: EXPORT_INK,
        size: type.fontSize,
      }),
    );
  });
  return parts.join("");
}

/**
 * A whiteboard as the board draws it: sections behind, then connectors, then
 * notes, text, shapes, and pictures, from the same layout and wrapping. A board wider
 * than the export is scaled down whole; the outline written beside the
 * picture carries every word.
 */
export function drawCanvasExportWhiteboard(
  block: Block<"whiteboard">,
  label: Label,
  pictures?: CanvasExportBoardPictures,
): CanvasExportDrawing {
  const layout = layoutCanvasWhiteboard(block);
  const { bounds } = layout;
  const scale = Math.min(1, WHITEBOARD_EXPORT_WIDTH / Math.max(1, bounds.width));
  const parts: string[] = [];
  for (const { section, box: area } of layout.sections) {
    const ink = whiteboardInk(section.tone);
    parts.push(
      `<rect x="${round(area.x)}" y="${round(area.y)}" width="${round(area.width)}" height="${round(area.height)}" rx="10" fill="${tint(ink, 0.06)}" stroke="${tint(ink, 0.45)}" stroke-width="1"/>`,
      svgText(
        area.x + WHITEBOARD_PADDING,
        area.y + WHITEBOARD_SECTION_LABEL_BAND - 9,
        fit(label(section.label), Math.floor((area.width - WHITEBOARD_PADDING * 2) / 7)),
        { fill: ink, size: 13, weight: 600 },
      ),
    );
  }
  // Pictures draw first, below connectors, notes, and words, so a picture
  // never covers a note or a connector's label.
  for (const placed of layout.items) {
    if (placed.item.type === "image") parts.push(whiteboardItemMarkup(placed, label, pictures));
  }
  for (const { connector, from, to, mid } of layout.connectors) {
    const points = [from, to];
    parts.push(polyline(points, connector.style === "dashed"));
    if (connector.style !== "line") parts.push(arrowhead(points));
    if (connector.label !== undefined) {
      const words = fit(label(connector.label), 28);
      const halfWidth = (words.length * 6.4) / 2 + 4;
      parts.push(
        `<rect x="${round(mid.x - halfWidth)}" y="${round(mid.y - 9)}" width="${round(halfWidth * 2)}" height="16" rx="3" fill="${SURFACE}"/>`,
        svgText(mid.x, mid.y + 3, words, { anchor: "middle", fill: EXPORT_SECONDARY, size: 11 }),
      );
    }
  }
  for (const placed of layout.items) {
    if (placed.item.type !== "image") parts.push(whiteboardItemMarkup(placed, label, pictures));
  }
  const notes = block.items.filter((item) => item.type === "note").length;
  const title = block.title === undefined ? "Whiteboard" : label(block.title);
  return {
    label: `${title} (${String(notes)} ${notes === 1 ? "note" : "notes"})`,
    width: Math.ceil(bounds.width * scale),
    height: Math.ceil(bounds.height * scale),
    markup: `<g transform="scale(${String(Math.round(scale * 10_000) / 10_000)}) translate(${round(-bounds.x)} ${round(-bounds.y)})">${parts.join("")}</g>`,
  };
}
