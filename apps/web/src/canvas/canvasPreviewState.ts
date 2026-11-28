import type { CanvasMockupNode } from "@octant/contracts/canvas";

/**
 * Non-destructive preview and stress-testing controls for UI mockups, static
 * designs, and interactive flows. Never mutates stored Canvas definitions.
 */
export interface CanvasPreviewStressState {
  /** Override viewport width in CSS px; undefined keeps the block's default width. */
  readonly viewportWidth: number | undefined;
  /** Accessible typography scale multiplier. */
  readonly textScale: 1 | 1.25 | 1.5;
  /** Simulate verbose / translated copy (e.g. German-length labels) without editing data. */
  readonly longLabels: boolean;
  /** Simulate empty-state lists, tables, and form values without editing data. */
  readonly emptyData: boolean;
}

export const DEFAULT_CANVAS_PREVIEW_STRESS: CanvasPreviewStressState = {
  viewportWidth: undefined,
  textScale: 1,
  longLabels: false,
  emptyData: false,
};

export const CANVAS_PREVIEW_VIEWPORT_PRESETS: ReadonlyArray<{
  readonly label: string;
  readonly width: number | undefined;
}> = [
  { label: "Auto", width: undefined },
  { label: "320", width: 320 },
  { label: "390", width: 390 },
  { label: "820", width: 820 },
  { label: "1280", width: 1280 },
];

export function applyPreviewStressToMockupNode(
  node: CanvasMockupNode,
  stress: CanvasPreviewStressState | undefined,
): CanvasMockupNode {
  if (stress === undefined || (!stress.longLabels && !stress.emptyData)) return node;
  let next = node;
  if (stress.longLabels && next.label.length > 0 && next.label.length < 48) {
    next = { ...next, label: `${next.label} — extended localization preview` };
  }
  if (stress.emptyData) {
    if (next.rows !== undefined) {
      next = { ...next, rows: [] };
    }
    if (
      next.value !== undefined &&
      (next.component === "form-field" || next.component === "select")
    ) {
      next = { ...next, value: "" };
    }
  }
  return next;
}
