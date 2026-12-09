import type { StatusGlyph as StatusGlyphName, StatusTone } from "@octant/theme/status-presentation";
import type { ComponentProps } from "react";
import { StatusGlyph } from "../StatusGlyph";
import { cn } from "../shadcn/utils";

export type OctantStatusChipProps = Omit<ComponentProps<"span">, "children"> & {
  readonly tone: StatusTone;
  readonly glyph?: StatusGlyphName;
  /** The word that says the state; the chip never relies on its ink alone. */
  readonly children: string;
};

/**
 * The one status chip: a state's optional glyph and its word on a quiet fill.
 * Its look lives once in components.css (`.octant-status-chip`). Before it the
 * pull-request list, Home's tiles, a pane's header and the Agents table each
 * drew their own pill, one of them amber, so one state looked four ways.
 */
export function OctantStatusChip({
  tone,
  glyph,
  children,
  className,
  ...rest
}: OctantStatusChipProps) {
  return (
    <span
      className={cn("octant-status-chip", className)}
      data-slot="status-chip"
      data-tone={tone}
      {...rest}
    >
      {glyph === undefined ? null : <StatusGlyph glyph={glyph} size={16} />}
      {children}
    </span>
  );
}
