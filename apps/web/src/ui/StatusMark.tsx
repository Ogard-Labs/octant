import "./status-mark.css";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { STATUS_GLYPH_ICONS, StatusGlyph } from "./StatusGlyph";
import { cn } from "./shadcn/utils";

/**
 * One entry of the shared state table as a mark: its glyph in its tone. It is
 * decorative; the word beside it, or the control's name, says the state. A
 * list, a heading and a row that show the same state draw this mark, so none
 * of them picks a glyph or an ink of its own.
 */
export function StatusMark(props: {
  readonly state: Pick<StatusPresentation, "glyph" | "tone">;
  /** Holds the turning glyph still, for a heading over nothing that runs. */
  readonly still?: boolean;
  readonly className?: string;
}) {
  const { glyph, tone } = props.state;
  const Still = STATUS_GLYPH_ICONS[glyph];
  return (
    <span aria-hidden="true" className={cn("status-mark", props.className)} data-tone={tone}>
      {props.still === true ? <Still size={16} /> : <StatusGlyph glyph={glyph} size={16} />}
    </span>
  );
}
