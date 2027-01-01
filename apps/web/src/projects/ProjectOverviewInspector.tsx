import { createContext, useId, useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { ChevronDown } from "../ui/icons";

/**
 * A place among the Project page's setting rows, first under Settings,
 * where the Project's mode draws a row of its own: a checkout Project's planner
 * and workers. The page only offers the place; the mode's overview draws the
 * row, since it alone reads what the row says. Without a slot (the overview
 * stands alone) the overview draws the row after its list; `null` is a slot
 * that is about to exist.
 */
export const ProjectSettingRowSlotContext = createContext<HTMLElement | null | undefined>(
  undefined,
);

/**
 * Tells the page how many decisions wait in the mode's own row, which stands
 * on the Settings tab: the page says so on the tab it opens on.
 */
export const ProjectDecisionsWaitingContext = createContext<(waiting: number) => void>(
  () => undefined,
);

/**
 * A setting row that opens its panel under itself. The whole row is the
 * disclosure, a heading around one button, with a chevron at its end: a
 * "Manage" button on every row said one word fifteen times down the page
 * (December 2026).
 *
 * A row opens and shuts by itself. One that holds a decision waiting on the
 * person passes `open` and `onOpenChange`, so it can open without a press.
 */
export function ProjectOverviewInspector(props: {
  readonly children: ReactNode;
  readonly label: string;
  readonly summary?: string;
  readonly open?: boolean;
  /** Starts open, for a row people use most; it still shuts when pressed. */
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(props.defaultOpen === true);
  const open = props.open ?? ownOpen;
  const summaryId = useId();
  return (
    <section className="project-overview-inspector" data-open={open ? "true" : undefined}>
      <h3 className="project-overview-inspector__heading">
        <OctantButton
          {...(props.summary === undefined ? {} : { "aria-describedby": summaryId })}
          aria-expanded={open}
          aria-label={`Manage ${props.label}`}
          className="project-overview-inspector__row project-overview-inspector__toggle"
          onClick={() => {
            setOwnOpen(!open);
            props.onOpenChange?.(!open);
          }}
          type="button"
          variant="bare"
        >
          <span className="project-overview-inspector__copy">
            <span className="project-overview-inspector__label">{props.label}</span>
            {props.summary === undefined ? null : (
              <span className="project-overview-inspector__summary" id={summaryId}>
                {props.summary}
              </span>
            )}
          </span>
          <ChevronDown
            aria-hidden="true"
            className="project-overview-inspector__chevron"
            size={16}
          />
        </OctantButton>
      </h3>
      {open ? <div className="project-overview-inspector__content">{props.children}</div> : null}
    </section>
  );
}
