import type {
  CanvasChartBlock,
  CanvasDiagramBlock,
  CanvasMapBlock,
  CanvasSwimlaneBlock,
} from "@octant/contracts/canvas";
import { CANVAS_DIAGRAM_ICON_PATHS } from "@octant/domain/canvas-diagram-icons";
import {
  layoutCanvasDiagram,
  canvasDiagramNodeContent,
} from "@octant/domain/canvas-diagram-layout";
import { layoutCanvasSwimlane } from "@octant/domain";
import { layoutCanvasMap } from "@octant/domain/canvas-map-layout";
import {
  drawCanvasExportChart,
  type CanvasExportDrawing,
  fit,
  round,
  svgText,
  EXPORT_AXIS,
  EXPORT_GRID,
  EXPORT_HALO,
  EXPORT_INK,
  EXPORT_MUTED,
  EXPORT_SECONDARY,
  exportSeriesPalette,
} from "@octant/domain/canvas-export-chart";
import { chartSeriesColors } from "@octant/theme";
import type { ThemeColors, ThemeScheme } from "../../design-system";

type Block = CanvasChartBlock | CanvasDiagramBlock | CanvasMapBlock | CanvasSwimlaneBlock;
export function canvasDrawingUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/[\uD800-\uDFFF]/gu, "\uFFFD"))}`;
}

export interface Picture extends Pick<CanvasExportDrawing, "legend"> {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}

// Only theme colours, numbers and the static renderer’s XML-escaped text enter the SVG.
// This refuses a paint server (e.g. a URL) even if it arrives as a workspace colour.
function paint(color: string) {
  return /^(?:#[\da-f]{3,8}|(?:rgba?|hsla?|oklch)\([\d., %/+-]+\))$/iu.test(color)
    ? color
    : "currentColor";
}

function markerColor(tone: string | undefined, colors: ThemeColors) {
  if (tone === "danger") return paint(colors.danger);
  if (tone === "warning") return paint(colors.warning);
  if (tone === "success") return paint(colors.success);
  if (tone === "neutral") return paint(colors.textSecondary);
  return paint(colors.accent);
}

/** Keep the author's stop numbers. Give unnumbered stops a free number in source order. */
export function numberedStops<T extends { readonly order?: number | undefined }>(
  markers: readonly T[],
) {
  const reserved = new Set(markers.map((marker) => marker.order));
  const used = new Set<number>();
  let next = 1;
  return markers
    .map((marker) => {
      while (reserved.has(next)) next++;
      const number = marker.order !== undefined && !used.has(marker.order) ? marker.order : next++;
      used.add(number);
      return { marker, number };
    })
    .sort((a, b) => a.number - b.number);
}

// Keep a crowded stop legible without moving its geographic endpoint.
function pinPosition(
  point: { x: number; y: number },
  pins: readonly { x: number; y: number }[],
  width: number,
  height: number,
) {
  const free = (x: number, y: number) =>
    !pins.some((pin) => (pin.x - x) ** 2 + (pin.y - y) ** 2 < 36 ** 2);
  let best = {
    x: Math.min(width - 18, Math.max(18, point.x)),
    y: Math.min(height - 18, Math.max(18, point.y)),
  };
  if (free(best.x, best.y)) return best;
  let distance = Infinity;
  for (let y = 18; y <= height - 18; y += 36) {
    for (let x = 18; x <= width - 18; x += 36) {
      const d = (x - point.x) ** 2 + (y - point.y) ** 2;
      if (d < distance && free(x, y)) {
        best = { x, y };
        distance = d;
      }
    }
  }
  return best;
}

function mapDrawing(block: CanvasMapBlock, colors: ThemeColors) {
  const width = 620;
  const height = Math.min(480, Math.max(220, block.height ?? 340));
  const layout = layoutCanvasMap(block, { width, height });
  const line = paint(colors.hairlineStrong);
  const text = paint(colors.textPrimary);
  const background = paint(colors.surfaceSolid);
  const parts: string[] = [];
  for (const lat of layout.graticule.latitudes) {
    const y = round(lat.position);
    parts.push(
      `<path d="M0 ${y}H${width}" stroke="${line}"/>`,
      svgText(6, Math.max(13, lat.position - 4), lat.label, { fill: text, size: 11 }),
    );
  }
  for (const lng of layout.graticule.longitudes) {
    const x = round(lng.position);
    parts.push(
      `<path d="M${x} 0V${height}" stroke="${line}"/>`,
      svgText(Math.min(width - 48, lng.position + 4), height - 6, lng.label, {
        fill: text,
        size: 11,
      }),
    );
  }
  for (const route of layout.routes) {
    const points = route.points.map((point) => `${round(point.x)},${round(point.y)}`).join(" ");
    parts.push(
      `<polyline points="${points}" fill="none" stroke="${markerColor(route.tone, colors)}" stroke-width="3" stroke-linejoin="round"${route.style === "dashed" ? ' stroke-dasharray="6 4"' : ""}/>`,
    );
  }
  const pins: { x: number; y: number; marker: (typeof layout.markers)[number]; number: number }[] =
    [];
  for (const { marker, number } of numberedStops(layout.markers)) {
    if (!marker.inBounds) continue;
    const { x, y } = pinPosition(marker, pins, width, height);
    pins.push({ x, y, marker, number });
    if (x !== marker.x || y !== marker.y) {
      parts.push(
        `<path d="M${round(marker.x)} ${round(marker.y)}L${round(x)} ${round(y)}" stroke="${text}" stroke-width="1.5"/>`,
      );
    }
  }
  for (const { marker, number, x, y } of pins) {
    parts.push(
      `<circle cx="${round(x)}" cy="${round(y)}" r="16" fill="${background}" stroke="${markerColor(marker.tone, colors)}" stroke-width="3"/>`,
      svgText(x, y + 6, String(number), { size: 18, anchor: "middle", fill: text, weight: 600 }),
    );
    // The numbered key holds every name. Label sparse maps directly as well.
    if (
      pins.length <= 2 &&
      pins.every((pin) => pin.marker === marker || Math.abs(pin.y - y) > 36)
    ) {
      const left = x > width / 2;
      parts.push(
        svgText(x + (left ? -23 : 23), y + 5, fit(marker.label, 22), {
          anchor: left ? "end" : "start",
          fill: text,
          halo: background,
          size: 16,
          weight: 600,
        }),
      );
    }
  }
  parts.push(
    `<path d="M12 ${height - 24}v4h${round(layout.scaleBar.widthPx)}v-4" fill="none" stroke="${text}" stroke-width="2"/>`,
    svgText(12, height - 30, layout.scaleBar.label, { fill: text, size: 11 }),
  );
  return { width, height, markup: parts.join("") };
}

function diagramDrawing(block: CanvasDiagramBlock, colors: ThemeColors) {
  if (block.nodes.length === 0) return undefined;
  const { nodes, edges, groups, width, height } = layoutCanvasDiagram(block);
  const text = paint(colors.textPrimary);
  const muted = paint(colors.textSecondary);
  const surface = paint(colors.surfaceElevatedSolid);
  const parts: string[] = [];
  for (const group of groups) {
    parts.push(
      `<rect x="${group.x}" y="${group.y}" width="${group.width}" height="${group.height}" fill="none" stroke="${markerColor(group.tone ?? "neutral", colors)}" stroke-dasharray="4 3" rx="8"/>`,
      svgText(group.x + 8, group.y + 14, group.label, { fill: muted }),
    );
  }
  for (const edge of edges) {
    const ink = markerColor(edge.tone ?? "neutral", colors);
    const path = edge.points.map((point) => `${round(point.x)},${round(point.y)}`).join(" ");
    parts.push(
      `<polyline points="${path}" fill="none" stroke="${ink}" stroke-width="1.5"${edge.style === "dashed" ? ' stroke-dasharray="5 3"' : ""}/>`,
    );
    const from = edge.points.at(-2);
    if (edge.style !== "line" && from !== undefined) {
      const degrees = (Math.atan2(edge.y2 - from.y, edge.x2 - from.x) * 180) / Math.PI;
      parts.push(
        `<path d="M0 0L-9 -4L-9 4Z" transform="translate(${edge.x2} ${edge.y2}) rotate(${degrees})" fill="${ink}"/>`,
      );
    }
    if (edge.label)
      parts.push(svgText(edge.labelX, edge.labelY, edge.label, { fill: muted, size: 11 }));
  }
  for (const node of nodes) {
    const { x, y, width: w, height: h } = node;
    const shape =
      node.shape === "decision"
        ? `polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}"`
        : `rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${node.shape === "terminator" ? h / 2 : node.shape === "process" ? 1 : 7}"`;
    parts.push(
      `<${shape} stroke="${node.shape === "plain" ? paint(colors.accent) : text}" fill="${surface}"/>`,
    );
    const content = canvasDiagramNodeContent(node);
    const icon = content.icon;
    if (icon !== undefined) {
      parts.push(
        `<g transform="translate(${icon.x} ${icon.y}) scale(${icon.size / 24})" stroke="${muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">${CANVAS_DIAGRAM_ICON_PATHS[icon.name].map((d) => `<path d="${d}"/>`).join("")}</g>`,
      );
    }
    parts.push(
      svgText(
        content.labelX,
        content.labelY,
        fit(node.label, node.shape === "decision" ? 14 : 21),
        { anchor: "middle", fill: text, weight: 600 },
      ),
    );
    if (content.detail !== undefined)
      parts.push(
        svgText(content.detail.x, content.detail.y, content.detail.text, {
          anchor: "middle",
          fill: muted,
          size: 10,
        }),
      );
  }
  return { width, height, markup: parts.join("") };
}

function swimlaneDrawing(block: CanvasSwimlaneBlock, colors: ThemeColors) {
  const { width, height, lanes, steps, connections } = layoutCanvasSwimlane(block);
  const ink = paint(colors.textPrimary);
  const muted = paint(colors.textSecondary);
  const divider = paint(colors.hairlineStrong);
  const accent = paint(colors.accent);
  const ground = paint(colors.surfaceSolid);
  const surface = paint(colors.surfaceElevatedSolid);
  const parts: string[] = [];
  for (const lane of lanes) {
    parts.push(
      `<rect x="${lane.x}" y="${lane.y}" width="${lane.width}" height="${lane.height}" fill="none" stroke="${divider}"/>`,
      `<path d="M${lane.x + lane.headerWidth} ${lane.y}v${lane.height}" stroke="${divider}"/>`,
      svgText(lane.x + 10, lane.y + lane.height / 2 + 5, fit(lane.label, 14), {
        fill: ink,
        weight: 600,
        size: 14,
      }),
    );
  }
  for (const connection of connections) {
    const [from, to] = connection.points;
    if (!from || !to) continue;
    const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
    parts.push(
      `<path d="M${from.x} ${from.y}L${to.x} ${to.y}" stroke="${muted}" stroke-width="1.5"/>`,
      `<path d="M0 0L-8 -4L-8 4Z" transform="translate(${to.x} ${to.y}) rotate(${angle})" fill="${muted}"/>`,
    );
    if (connection.label) {
      const vertical = from.x === to.x;
      parts.push(
        svgText(
          connection.labelX + (vertical ? 8 : 0),
          connection.labelY + (vertical ? 8 : -3),
          fit(connection.label, vertical ? 10 : 4),
          { anchor: vertical ? "start" : "middle", fill: ink, halo: ground, size: 12 },
        ),
      );
    }
  }
  for (const step of steps) {
    const { x, y, width: w, height: h } = step;
    const shape = step.decision
      ? `polygon points="${x} ${y + h / 2} ${x + 12} ${y} ${x + w - 12} ${y} ${x + w} ${y + h / 2} ${x + w - 12} ${y + h} ${x + 12} ${y + h}"`
      : `rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6"`;
    parts.push(
      `<${shape} stroke="${step.decision ? accent : divider}" stroke-width="1.5" fill="${surface}"/>`,
      svgText(x + w / 2, y + h / 2 + 5, fit(step.label, step.decision ? 16 : 20), {
        anchor: "middle",
        fill: ink,
        size: 14,
        weight: 500,
      }),
    );
  }
  return { width, height, markup: parts.join("") };
}

/** A local, static picture. No document HTML, scripting, remote images or tile requests. */
export function canvasDrawing(
  block: Block,
  colors: ThemeColors,
  scheme: ThemeScheme,
  brand?: Readonly<Record<string, string>>,
): Picture | undefined {
  let drawing: Pick<CanvasExportDrawing, "width" | "height" | "markup" | "legend"> | undefined;
  if (block.kind === "diagram") drawing = diagramDrawing(block, colors);
  else if (block.kind === "swimlane") drawing = swimlaneDrawing(block, colors);
  else if (block.kind === "map") drawing = mapDrawing(block, colors);
  else {
    const palette = (
      brand === undefined ? chartSeriesColors(scheme) : exportSeriesPalette({ brand })
    ).map(paint);
    const chart = drawCanvasExportChart(block, (text) => text, palette);
    if (chart === undefined) return undefined;
    const inks = new Map([
      [EXPORT_INK, colors.textPrimary],
      [EXPORT_SECONDARY, colors.textSecondary],
      [EXPORT_MUTED, colors.textSecondary],
      [EXPORT_GRID, colors.hairline],
      [EXPORT_AXIS, colors.hairlineStrong],
      [EXPORT_HALO, colors.surfaceSolid],
    ]);
    drawing = {
      ...chart,
      markup: chart.markup.replace(
        /(fill|stroke)="([^"]+)"/gu,
        (match: string, key: string, value: string) => {
          const ink = inks.get(value);
          return ink === undefined ? match : `${key}="${paint(ink)}"`;
        },
      ),
    };
  }
  if (
    drawing === undefined ||
    !Number.isFinite(drawing.width) ||
    !Number.isFinite(drawing.height) ||
    drawing.width <= 0 ||
    drawing.height <= 0
  )
    return undefined;
  // The printed chart lets the end tick labels extend into page margins. A
  // phone image clips to the drawing itself, so include that margin here.
  const margin = block.kind === "chart" ? 20 : 0;
  const width = drawing.width + margin * 2;
  const { height, markup, legend } = drawing;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="system-ui,sans-serif"><rect width="100%" height="100%" fill="${paint(colors.surfaceSolid)}"/><g transform="translate(${margin} 0)">${markup}</g></svg>`;
  return {
    width,
    height,
    uri: canvasDrawingUri(svg),
    ...(legend === undefined ? {} : { legend }),
  };
}
