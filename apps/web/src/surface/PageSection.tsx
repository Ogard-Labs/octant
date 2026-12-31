import type { StatusPresentation } from "@octant/theme/status-presentation";
import type { ReactNode } from "react";
import { StatusMark } from "../ui/StatusMark";
import { OctantButton } from "../ui/base/OctantButton";
import { ChevronDown, ChevronRight } from "../ui/icons";
import "../styles/page-list.css";

/**
 * One named part of a list page: a bar with its name and how many it holds, and
 * its rows under it. Every list page draws its parts this way, as Home does, so
 * a person learns one list.
 */
export function PageSection(props: {
  readonly label: string;
  /** Names the part where its heading alone says too little: "Finished (3)". */
  readonly ariaLabel?: string;
  /** Why its rows are here, once for all of them, after the name. */
  readonly note?: string | undefined;
  /**
   * The state every row in the part shares, drawn before its name as on a Board
   * lane. Every part of a page has one or none has, so their names start together.
   */
  readonly mark?: { readonly state: StatusPresentation; readonly still: boolean } | undefined;
  readonly count?: number;
  /** What acts on the whole part, at the bar's end. */
  readonly actions?: ReactNode;
  /** A part that starts folded: its heading is then the button that opens it. */
  readonly fold?: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void };
  /** 3 where the part stands under a subject's own heading, as in a reader. */
  readonly level?: 2 | 3;
  readonly children?: ReactNode;
}) {
  const { fold } = props;
  const Heading = props.level === 3 ? "h3" : "h2";
  const Chevron = fold?.open === true ? ChevronDown : ChevronRight;
  const count =
    props.count === undefined ? null : (
      <span className="oct-meta page-section__count">{props.count}</span>
    );
  return (
    <section
      aria-label={props.ariaLabel ?? props.label}
      className="page-section"
      data-folded={fold?.open === false ? "true" : undefined}
    >
      <div className="page-section__head">
        {props.mark === undefined ? null : (
          <StatusMark state={props.mark.state} still={props.mark.still} />
        )}
        <Heading className="page-section__name">
          {fold === undefined ? (
            props.label
          ) : (
            <OctantButton
              aria-expanded={fold.open}
              className="page-section__fold"
              onClick={() => fold.onOpenChange(!fold.open)}
              type="button"
              variant="bare"
            >
              {props.label}
            </OctantButton>
          )}
        </Heading>
        {count}
        {props.note === undefined ? null : (
          <span className="oct-meta page-section__note">{props.note}</span>
        )}
        {props.actions === undefined ? null : (
          <div className="page-section__actions">{props.actions}</div>
        )}
        {fold === undefined ? null : (
          <Chevron aria-hidden="true" className="page-section__chevron" size={16} />
        )}
      </div>
      {fold?.open === false ? null : props.children}
    </section>
  );
}
