import type { ReactNode } from "react";

/**
 * The one stroke every interface icon is drawn at, applied inside each icon.
 * Call sites pass no `strokeWidth`, and `iconScaleContract` refuses one that
 * is not this. It is a step under Lucide's own 2: a 16px glyph then draws a
 * 1px line, the weight of the text beside it, where 2 drew 1.33px and the
 * icons read heavier than their labels (maintainer request, 2026-11-30).
 */
export const ICON_STROKE_WIDTH = 1.5;

/**
 * The stroke a selected or pressed glyph takes (`weight="fill"`): one step over
 * the regular stroke, so the chosen tool reads as chosen without a filled
 * drawing.
 */
export const SELECTED_GLYPH_STROKE_WIDTH = 2;

/**
 * A tick or dot drawn inside a filled or bordered mark (a step marker, a done
 * mark, a checkbox in a mock-up). A heavier line keeps the tick above the 3:1
 * bar for graphics against an accent fill at 12px.
 */
export const MARK_TICK_STROKE_WIDTH = 2.5;

/**
 * Mount once above every rendered surface, portals included. Icons carry their
 * own stroke, so this renders its children unchanged; it stays so the surfaces
 * that mount it need no edit.
 */
export function IconDefaults(props: { readonly children: ReactNode }) {
  return props.children;
}
