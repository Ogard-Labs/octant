import type { StatusPresentation } from "@octant/theme/status-presentation";
import { Fragment, useId, type ReactNode } from "react";
import { ChevronRight } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { StatusMark } from "../ui/StatusMark";
import type { SidebarFolds } from "./sidebarFolds";

/**
 * The one control that folds a group of threads: the group's own heading, or a
 * Project's own row, pressable across its full width, with its count and one
 * chevron at the end. The state headings, the shelves, the Project tree and
 * the groups of other computers all fold with it.
 */
export function SidebarFoldButton(props: {
  /** The region it folds; absent while it draws none, as an empty Project's does. */
  readonly controls: string | undefined;
  readonly folded: boolean;
  readonly onFold: (folded: boolean) => void;
  readonly count: number;
  /** What else the row says of the group, before its count. */
  readonly facts?: ReactNode;
  readonly className?: string;
  /** Its spoken name, where its own words do not say enough. */
  readonly label?: string;
  readonly title?: string;
  readonly children: ReactNode;
}) {
  const countId = useId();
  const factsId = useId();
  const hasFacts = props.facts !== undefined;
  const fold = (button: HTMLElement) => {
    // The rows about to leave must not take the focus with them.
    if (
      !props.folded &&
      props.controls !== undefined &&
      document.getElementById(props.controls)?.contains(document.activeElement) === true
    ) {
      button.focus();
    }
    props.onFold(!props.folded);
  };
  return (
    <OctantButton
      aria-controls={props.controls}
      // A spoken name of its own leaves out the count the row shows.
      aria-describedby={
        props.label === undefined || props.count === 0
          ? undefined
          : hasFacts
            ? `${factsId} ${countId}`
            : countId
      }
      aria-expanded={!props.folded}
      aria-label={props.label}
      className={`sidebar-fold ${props.className ?? ""}`}
      onClick={(event) => fold(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== (props.folded ? "ArrowRight" : "ArrowLeft")) return;
        event.preventDefault();
        fold(event.currentTarget);
      }}
      title={props.title}
      type="button"
      variant="bare"
    >
      {props.children}
      {hasFacts ? (
        <span className="sidebar-fold__facts" id={factsId}>
          {props.facts}
        </span>
      ) : null}
      {props.count === 0 ? null : (
        <span className="sidebar-fold__count" id={countId}>
          {props.count}
        </span>
      )}
      <ChevronRight aria-hidden="true" className="sidebar-fold__chevron" size={12} />
    </OctantButton>
  );
}

/**
 * One group of the sidebar's list under its heading. Folded, it keeps the
 * heading and whatever the caller still draws under it: the one thread the
 * window has open.
 */
export function SidebarGroup(props: {
  readonly folds: SidebarFolds;
  /** What its fold is kept under; never its name. */
  readonly id: string;
  readonly label: string;
  readonly count: number;
  /** False draws the rows with no heading, which leaves nothing to fold. */
  readonly headed?: boolean;
  /** The state every thread in the group is in, as the mark its rows would draw. */
  readonly state?: Pick<StatusPresentation, "glyph" | "tone"> | undefined;
  /** What a folded group without a state of its own says about the threads it hides. */
  readonly foldedMarks?: ReactNode;
  /** The dragged rows it takes. */
  readonly dropZone?: string | undefined;
  readonly shelf?: string;
  readonly rowsClassName?: string;
  readonly children: (folded: boolean) => ReactNode;
}) {
  const rowsId = useId();
  const headed = props.headed !== false;
  const folded = headed && props.folds.folded(props.id);
  return (
    <section
      aria-label={props.label}
      className="activity-nav__group"
      data-group={props.id}
      data-shelf={props.shelf}
      data-sidebar-row-drop={props.dropZone}
    >
      {headed ? (
        <h2 className="oct-nav-group sidebar-section">
          <SidebarFoldButton
            controls={rowsId}
            count={props.count}
            folded={folded}
            onFold={(next) => props.folds.setFolded([props.id], next)}
          >
            {props.state === undefined ? null : (
              <StatusMark className="sidebar-fold__mark" state={props.state} still />
            )}
            <span className="sidebar-fold__label">{props.label}</span>{" "}
            {!folded || props.foldedMarks == null ? null : <>{props.foldedMarks} </>}
          </SidebarFoldButton>
        </h2>
      ) : null}
      <div className={props.rowsClassName ?? "activity-nav__threads"} id={rowsId}>
        {props.children(folded)}
      </div>
    </section>
  );
}

/**
 * A Project's own row in the tree, and the rows that stand like one: No
 * Project, a Project on a server and another computer. The row folds its
 * threads, and what it says about them and its actions stand over it.
 */
export function SidebarFoldRow(props: {
  readonly controls: string | undefined;
  readonly folded: boolean;
  readonly onFold: (folded: boolean) => void;
  readonly count: number;
  readonly facts?: ReactNode;
  readonly name: string;
  readonly title?: string;
  readonly active?: boolean;
  /** The mark and the name. */
  readonly children: ReactNode;
  readonly trailing?: ReactNode;
}) {
  return (
    <div
      className="project-row"
      data-active={props.active === true ? "true" : "false"}
      data-folder-state={props.folded ? "closed" : "open"}
    >
      <SidebarFoldButton
        className="project-row__select window-no-drag"
        controls={props.controls}
        count={props.count}
        folded={props.folded}
        label={`${props.folded ? "Expand" : "Collapse"} ${props.name}`}
        onFold={props.onFold}
        {...(props.facts === undefined ? {} : { facts: props.facts })}
        {...(props.title === undefined ? {} : { title: props.title })}
      >
        <span className="project-row__name">{props.children}</span>
      </SidebarFoldButton>
      {props.trailing}
    </div>
  );
}

/**
 * What a folded row's hidden threads are doing: a mark for each state, in the
 * order given, and how many are in it when more than one is.
 */
export function SidebarFoldMarks(props: {
  readonly marks: ReadonlyArray<{
    readonly state: Pick<StatusPresentation, "glyph" | "tone">;
    readonly label: string;
    readonly count: number;
  }>;
}) {
  return props.marks.length === 0 ? null : (
    <span className="project-coordinator__counts project-row__marks">
      {props.marks.map(({ state, label, count }) => (
        <Fragment key={label}>
          <span aria-label={label} className="project-coordinator__count" role="img" title={label}>
            <StatusMark state={state} />
            {count > 1 ? <span aria-hidden="true">{count}</span> : null}
          </span>{" "}
        </Fragment>
      ))}
    </span>
  );
}
