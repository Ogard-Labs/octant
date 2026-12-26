import type { ReactNode } from "react";
import { OctantPopover } from "../ui/base/OctantPopover";

/** The room between a pill and its popover, from the button inside the pill. */
const POPOVER_OFFSET = 9;

/**
 * One kind of work the thread carries, as a pill above the composer: its mark,
 * how much of it there is, and a few quiet words. Pressing it opens the whole
 * of it above. A pill that offers one action keeps it as its last word.
 */
export function WorkPill(props: {
  readonly glyph: ReactNode;
  /** What stands first, in the reading ink ("3 agents"). */
  readonly title: string;
  /** The quiet words after it, cut at their end where the row runs out. */
  readonly detail?: ReactNode;
  readonly tone?: "info" | "warning" | "danger";
  /** What pressing the pill does, for a screen reader and its tooltip. */
  readonly openLabel: string;
  readonly popoverTitle: string;
  readonly popoverClassName?: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly action?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={
        props.className === undefined
          ? "thread-pill work-pill composer-notice"
          : `thread-pill work-pill composer-notice ${props.className}`
      }
      data-tone={props.tone ?? "info"}
    >
      <OctantPopover
        align="start"
        className={props.popoverClassName ?? "work-pill__popup"}
        initialFocus="popup"
        onOpenChange={props.onOpenChange}
        open={props.open}
        side="top"
        sideOffset={POPOVER_OFFSET}
        title={props.popoverTitle}
        trigger={
          <>
            {props.glyph}
            <span className="thread-pill__words">
              <strong className="thread-pill__title">{props.title}</strong>
              {props.detail === undefined ? null : <> {props.detail}</>}
            </span>
          </>
        }
        triggerClassName="work-pill__open"
        triggerLabel={props.openLabel}
      >
        {props.children}
      </OctantPopover>
      {props.action}
    </div>
  );
}
