import { ChevronDown, type IconComponent } from "../ui/icons";
import { use, useState, type ReactNode, type Ref } from "react";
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
 * The 12px chevron of a row which opens a menu, in the meta ink: right after
 * the name that opens it, or on the edge the values end on where the value
 * does. A row that opens a tool stays bare: the fill says it opens, and the
 * chevron says that what opens is a list of choices.
 */
export function EnvironmentMenuMark() {
  return <ChevronDown aria-hidden="true" className="environment-row__menu-mark" size={12} />;
}

/** A value that is a number, with or without its unit: "1", "57.3K tokens". */
const isFigure = (value: ReactNode): boolean => typeof value === "string" && /^\d/.test(value);

/**
 * Words that stand whole or not at all. They take what their line has left,
 * and with too little of it they are gone rather than cut: "4 to com…" beside
 * a branch said less than the branch alone.
 */
export function WholeWords(props: { readonly aside?: boolean; readonly children: ReactNode }) {
  return (
    <span className="environment-row__whole" data-aside={props.aside === true ? "true" : undefined}>
      <span>{props.children}</span>
    </span>
  );
}

/**
 * One Environment row: a 16px glyph, the name, and a plain muted detail at the
 * trailing edge. With `onClick` it is a button that fills on hover, and a row
 * that opens a tool draws no chevron; without `onClick` it states a fact. A row
 * that opens a menu is its own trigger and has {@link EnvironmentMenuMark}.
 * The name gives way first when the line is short, the detail never. `title`
 * carries what the line cannot hold.
 */
export function EnvironmentRow(props: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly tool?: RightUtilityDockSurfaceId;
  readonly detail?: ReactNode;
  /** Muted text after the name on the same line, cut first when the line is short. */
  readonly path?: string | undefined;
  /** Muted words after the name that belong to it, gone when the line is short. */
  readonly aside?: string | undefined;
  /** What only assistive technology needs told after the name. */
  readonly spoken?: string | undefined;
  readonly title?: string;
  readonly ariaLabel?: string;
  readonly muted?: boolean;
  readonly onClick?: () => void;
}) {
  const content = (
    <>
      <EnvironmentTile icon={props.icon} />
      <span className="environment-row__title">{props.label}</span>
      {props.spoken === undefined ? null : <span className="sr-only">{props.spoken}</span>}
      {props.aside === undefined ? null : <WholeWords aside>{props.aside}</WholeWords>}
      {props.path === undefined ? null : (
        <span className="environment-row__path">{props.path}</span>
      )}
      {props.detail === undefined ? null : (
        <span
          className="environment-row__detail"
          data-figure={isFigure(props.detail) ? "true" : undefined}
        >
          {props.detail}
        </span>
      )}
    </>
  );
  if (props.onClick === undefined) {
    return (
      <p
        className="environment-row"
        data-muted={props.muted === true ? "true" : undefined}
        title={props.title}
      >
        {props.ariaLabel === undefined ? (
          content
        ) : (
          // A paragraph takes no name of its own, so the whole sentence stands
          // in for the drawn words.
          <>
            <span className="sr-only">{props.ariaLabel}</span>
            <span aria-hidden="true" className="environment-row__drawn">
              {content}
            </span>
          </>
        )}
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

/**
 * One of Environment's parts: the computer, the folder and its Git, what
 * runs, and usage. An inset hairline parts it from the one above. Its name
 * goes to assistive technology only, because the rows name themselves. A part
 * whose rows all declined to render is gone, line and all.
 */
export function EnvironmentPart(props: {
  readonly label: string;
  /** What a press from outside the panel (the composer's strip) looks for. */
  readonly group: "place" | "folder" | "running" | "usage";
  readonly children: ReactNode;
}) {
  return (
    <div
      aria-label={props.label}
      className="environment-part"
      data-environment-group={props.group}
      role="group"
    >
      {props.children}
    </div>
  );
}

/** A row with its own icon buttons at its end: the computer, the branch, a server, the context. */
export function EnvironmentItem(props: {
  /** Set where a press from outside the panel looks for this row. */
  readonly group?: "branch";
  readonly children: ReactNode;
}) {
  return (
    <div className="environment-item" data-environment-group={props.group}>
      {props.children}
    </div>
  );
}

export interface EnvironmentGroupProps {
  readonly title: string;
  /** The row's glyph; every Environment row leads with one so titles align. */
  readonly icon?: IconComponent;
  /** Short trailing summary shown on the header row (e.g. "+102 −0"). */
  readonly summary?: ReactNode;
  /** A quiet second line under the title, such as the subfolder commands run in. */
  readonly note?: string | undefined;
  /** The header's whole name for assistive technology, where title and summary do not say it. */
  readonly ariaLabel?: string;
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
   * What stands in the body: words and fields under the title ("text"), or
   * more rows of the same grammar, one step in ("rows").
   */
  readonly body?: "text" | "rows";
  /** The disclosure button, for a parent that returns keyboard focus to this row. */
  readonly headerRef?: Ref<HTMLButtonElement>;
  readonly children: ReactNode;
}

/**
 * Collapsible section of the thread Environment. Children mount only
 * while the group is open, so a collapsed list does not fetch or poll in the
 * background.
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
  const head = (
    <>
      {props.icon === undefined ? null : <EnvironmentTile icon={props.icon} />}
      <span className="environment-group__title">
        {props.title}
        {props.note === undefined ? null : (
          <span className="environment-group__note">{props.note}</span>
        )}
      </span>
      {props.summary === undefined ? null : (
        <span
          className="environment-group__summary"
          data-figure={isFigure(props.summary) ? "true" : undefined}
        >
          {" "}
          {props.summary}
        </span>
      )}
    </>
  );
  if (props.expandable === false) {
    return (
      <section className="environment-group">
        <p
          className="environment-group__header environment-group__header--static"
          title={props.hint}
        >
          {head}
        </p>
      </section>
    );
  }
  return (
    <section className={`environment-group${open ? " environment-group--open" : ""}`}>
      <OctantButton
        aria-expanded={open}
        aria-label={
          props.ariaLabel ??
          (typeof props.summary === "string" ? `${props.title} ${props.summary}` : undefined)
        }
        className="environment-group__header window-no-drag"
        onClick={toggle}
        ref={props.headerRef}
        title={props.hint}
        type="button"
        variant="bare"
      >
        {head}
      </OctantButton>
      {open ? (
        <div className="environment-group__body" data-body={props.body ?? "text"}>
          {props.children}
        </div>
      ) : null}
    </section>
  );
}
