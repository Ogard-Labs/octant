import { ChevronDown, type IconComponent } from "../ui/icons";
import { use, useId, useState, type ReactNode, type Ref } from "react";
import { PaneDockToolsContext } from "../shell/PaneDockTools";
import type { RightUtilityDockSurfaceId } from "../shell/rightUtilityDockModel";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * The glyph tile every Environment row leads with. The glyph is decoration:
 * the row's title names it.
 */
export function EnvironmentTile(props: { readonly icon: IconComponent }) {
  return (
    <span aria-hidden="true" className="environment-tile">
      <props.icon size={16} />
    </span>
  );
}

/**
 * The 12px chevron that ends a row which opens a menu, on the content edge in
 * the meta ink. A row that opens a tool stays bare: the fill says it opens, and
 * the chevron says that what opens is a list of choices.
 */
export function EnvironmentMenuMark() {
  return <ChevronDown aria-hidden="true" className="environment-row__menu-mark" size={12} />;
}

/**
 * One Environment row: a 16px glyph, the name, and a plain muted detail at the
 * trailing edge. With `onClick` it is a button that fills on hover, and a row
 * that opens a tool draws no chevron; without `onClick` it states a fact. A row
 * that opens a menu is its own trigger and ends in {@link EnvironmentMenuMark}. The name gives way first when the
 * line is short, the detail never. `title` carries what the line cannot hold.
 */
export function EnvironmentRow(props: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly tool?: RightUtilityDockSurfaceId;
  readonly detail?: ReactNode;
  /** Muted text after the name on the same line, cut first when the line is short. */
  readonly path?: string | undefined;
  readonly title?: string;
  readonly ariaLabel?: string;
  readonly muted?: boolean;
  readonly onClick?: () => void;
}) {
  const content = (
    <>
      <EnvironmentTile icon={props.icon} />
      <span className="environment-row__title">{props.label}</span>
      {props.path === undefined ? null : (
        <span className="environment-row__path">{props.path}</span>
      )}
      {props.detail === undefined ? null : (
        <span className="environment-row__detail">{props.detail}</span>
      )}
    </>
  );
  if (props.onClick === undefined) {
    return (
      <p
        aria-label={props.ariaLabel}
        className="environment-row"
        data-muted={props.muted === true ? "true" : undefined}
        title={props.title}
      >
        {content}
      </p>
    );
  }
  const current =
    props.tool !== undefined && use(PaneDockToolsContext)?.model.activeTool === props.tool;
  return (
    <OctantButton
      aria-current={current || undefined}
      aria-label={props.ariaLabel}
      className="environment-row environment-link window-no-drag"
      onClick={props.onClick}
      title={props.title}
      type="button"
      variant="bare"
    >
      {content}
    </OctantButton>
  );
}

/** Where the Environment card stands its Pin and Close (the caption row's end). */
export const ENVIRONMENT_CARD_CONTROLS_SELECTOR = "[data-environment-card-controls]";

/**
 * One plain section of Environment rows: a quiet label row (optional count,
 * trailing meta such as refresh age or context totals, and optional header
 * actions such as Refresh or a "…" menu) over rows, with a hairline between
 * sections and no card outline or outer fold.
 */
export function EnvironmentCard(props: {
  /** Names the group when the computer row takes the place of its caption. */
  readonly ariaLabel?: string;
  /** The section's name on its caption row; absent, the section has no caption row. */
  readonly caption?: string;
  /** Optional count shown directly after the label (e.g. "Pull requests 2"). */
  readonly count?: number | undefined;
  /** Quiet metadata at the right end of the label row (e.g. "3m", "54.2K / 258K"). */
  readonly headerMeta?: ReactNode;
  /** Small controls at the right end of the label row (Refresh, "…" menu). */
  readonly titleAction?: ReactNode;
  /**
   * The card's first section: its caption row ends with the place where the
   * Environment card stands its Pin and Close (FloatingEnvironment), so the
   * card needs no title row of its own.
   */
  readonly controls?: boolean;
  /** Identifies one of Environment's five groups in work order. */
  readonly groupId?: "where" | "changes" | "pull-requests" | "running" | "context";
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const captionId = useId();
  const hasHeader =
    props.caption !== undefined ||
    props.headerMeta !== undefined ||
    props.titleAction !== undefined ||
    props.controls === true;
  return (
    <div
      aria-label={props.ariaLabel}
      aria-labelledby={props.caption === undefined ? undefined : captionId}
      className={
        props.className === undefined ? "environment-card" : `environment-card ${props.className}`
      }
      data-environment-group={props.groupId}
      data-has-header-meta={props.headerMeta === undefined ? undefined : "true"}
      role={props.caption === undefined && props.ariaLabel === undefined ? undefined : "group"}
    >
      {hasHeader ? (
        <div className="environment-card__head">
          {props.caption === undefined ? null : (
            <p className="environment-card__caption" id={captionId}>
              <span className="environment-card__title">{props.caption}</span>
              {props.count === undefined ? null : (
                <>
                  {" "}
                  <span className="environment-card__count">{props.count}</span>
                </>
              )}
            </p>
          )}
          {props.headerMeta === undefined ? null : (
            <span className="environment-card__header-meta">{props.headerMeta}</span>
          )}
          {props.titleAction === undefined ? null : (
            <span className="environment-card__title-action">{props.titleAction}</span>
          )}
          {props.controls === true ? (
            <span className="environment-card__controls" data-environment-card-controls="" />
          ) : null}
        </div>
      ) : null}
      <div className="environment-card__rows">{props.children}</div>
    </div>
  );
}

export interface EnvironmentGroupProps {
  readonly title: string;
  /** The row's glyph; every Environment row leads with one so titles align. */
  readonly icon?: IconComponent;
  /** Short trailing summary shown on the header row (e.g. "+102 −0"). */
  readonly summary?: ReactNode;
  /**
   * False for a group with nothing to open: it draws its title and value as a
   * plain row, with no chevron and no button, so a reader is never sent to an
   * opened body that only repeats the value.
   */
  readonly expandable?: boolean;
  /** A tooltip on the header row for what the row cannot hold (a caveat the body leaves out). */
  readonly hint?: string;
  readonly defaultOpen?: boolean;
  readonly open?: boolean;
  /** Lets a parent react to open/close, e.g. to pause polling while collapsed. */
  readonly onOpenChange?: (open: boolean) => void;
  /**
   * The one thing this section's facts let a reader do next, rendered beside
   * the title. Rendered outside the disclosure control because a control
   * nested inside a button is not reachable as its own control.
   */
  readonly action?: ReactNode;
  /** The disclosure button, for a parent that returns keyboard focus to this row. */
  readonly headerRef?: Ref<HTMLButtonElement>;
  readonly children: ReactNode;
}

/**
 * Collapsible section of the thread Environment rail. Children mount only
 * while the group is open, so a collapsed Files or Local servers group does
 * not fetch or poll in the background.
 */
export function EnvironmentGroup(props: EnvironmentGroupProps) {
  const [storedOpen, setOpen] = useState(props.defaultOpen === true);
  const open = props.open ?? storedOpen;
  const onOpenChange = props.onOpenChange;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    onOpenChange?.(next);
  };
  if (props.expandable === false) {
    return (
      <section className="environment-group">
        <p className="environment-group__header environment-group__header--static">
          {props.icon === undefined ? null : <EnvironmentTile icon={props.icon} />}
          <span className="environment-group__title">{props.title}</span>
          {props.summary === undefined ? null : (
            <span className="environment-group__summary"> {props.summary}</span>
          )}
        </p>
      </section>
    );
  }
  return (
    <section className={`environment-group${open ? " environment-group--open" : ""}`}>
      <div className="environment-group__head">
        <OctantButton
          aria-expanded={open}
          aria-label={
            typeof props.summary === "string" ? `${props.title} ${props.summary}` : undefined
          }
          className="environment-group__header window-no-drag"
          onClick={toggle}
          ref={props.headerRef}
          title={props.hint}
          type="button"
          variant="bare"
        >
          {props.icon === undefined ? null : <EnvironmentTile icon={props.icon} />}
          <span className="environment-group__title">{props.title}</span>
          {props.summary === undefined ? null : (
            <span className="environment-group__summary"> {props.summary}</span>
          )}
        </OctantButton>
        {props.action === undefined ? null : (
          <span className="environment-group__head-action">{props.action}</span>
        )}
      </div>
      {open ? <div className="environment-group__body">{props.children}</div> : null}
    </section>
  );
}
