import { OctantFieldError } from "../ui/base/OctantField";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { ChevronRight, Info } from "../ui/icons";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import type { SettingsScope } from "./registry";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { StatusMark } from "../ui/StatusMark";
import "./setting-row-note.css";
import "./settings-skeleton.css";

const SCOPE_LABELS: Readonly<Record<SettingsScope, string>> = {
  app: "This app",
  host: "This computer",
  mode: "Threads",
  project: "Project",
  thread: "Thread",
};

export function scopeLabel(scope: SettingsScope): string {
  return SCOPE_LABELS[scope];
}

/**
 * The scope the whole page applies to, said once under its title. A row whose
 * scope matches it prints nothing: "This app" beside forty rows of one page
 * was the loudest text on it. A row that differs still says so. On a paired
 * computer the heading names the destination in place of local labels.
 */
export const SettingsPageScope = createContext<SettingsScope | "remote" | undefined>(undefined);

/**
 * The setting a link or a search result named. A row that is not told whether
 * it is focused reads it here, so a link reaches every row by its id and none
 * is missed because a page forgot to pass it on.
 */
export const SettingsLinkedSetting = createContext<string | undefined>(undefined);

/**
 * The setting the linked one is part of. Its row stands in for a part that is
 * not drawn now (a bucket's fields while no store is chosen), so the link
 * opens the place on the page where the part would be.
 */
export const SettingsLinkedWhole = createContext<string | undefined>(undefined);

export interface ScopeIndicatorProps {
  readonly scope: SettingsScope;
  readonly id?: string;
}

/**
 * Surfaces the authority scope of a setting (app, host, mode, Project, or
 * thread) without exposing unsafe host details. Rendered as an accessible
 * badge so screen readers announce the scope alongside the control.
 */
export function ScopeIndicator({ scope, id }: ScopeIndicatorProps) {
  const label = scopeLabel(scope);
  return (
    <span
      aria-label={`Scope: ${label}`}
      className="settings-scope-indicator"
      {...(id === undefined ? {} : { id })}
    >
      {label}
    </span>
  );
}

/**
 * Sent to a folded section so a deep link or an index link opens it. A part
 * that folds on its own (a Keybindings area, an integration's card) listens
 * for it too.
 */
export const SETTINGS_REVEAL_EVENT = "settings-reveal";

/**
 * Opens every closed disclosure and folded section that holds `element`, so a
 * deep link never lands on something hidden. A fold is React state, so it
 * opens on the next frame: the return value says whether the caller must wait
 * for it before it moves focus or scrolls.
 */
export function revealSettingsAncestors(element: HTMLElement): boolean {
  let waits = false;
  for (
    let ancestor: HTMLElement | null = element;
    ancestor !== null;
    ancestor = ancestor.parentElement
  ) {
    if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
    if (ancestor.dataset["settingsFold"] === "closed") {
      ancestor.dispatchEvent(new CustomEvent(SETTINGS_REVEAL_EVENT));
      waits = true;
    }
  }
  return waits;
}

/** Runs `land` once whatever holds `element` is open. Returns the clean-up. */
export function afterSettingsReveal(element: HTMLElement, land: () => void): () => void {
  if (!revealSettingsAncestors(element)) {
    land();
    return () => undefined;
  }
  const frame = requestAnimationFrame(land);
  return () => cancelAnimationFrame(frame);
}

/**
 * Opens the collapsed sections inside `root`, for a deep link that names a
 * whole panel rather than one row. Like {@link revealSettingsAncestors}, it
 * returns whether the caller must wait a frame.
 */
export function revealSettingsWithin(root: HTMLElement): boolean {
  const closed = root.querySelectorAll<HTMLElement>('[data-settings-fold="closed"]');
  for (const section of closed) section.dispatchEvent(new CustomEvent(SETTINGS_REVEAL_EVENT));
  return closed.length > 0;
}

/**
 * When a deep link landed on a row, reveal what holds it and focus its first
 * control (or the row), so keyboard and screen-reader users land on the exact
 * destination.
 */
export function useRevealedFocus(rowRef: RefObject<HTMLElement | null>, focused: boolean) {
  useEffect(() => {
    const row = rowRef.current;
    if (!focused || row === null) return;
    return landOn(row, firstControl(row) ?? row);
  }, [focused, rowRef]);
}

/** Puts the focus on the control of the row `part` is in, for a button that goes away as it is pressed. */
export function focusRowControl(part: HTMLElement): void {
  const row = part.closest<HTMLElement>("[data-setting-id]");
  if (row !== null) (firstControl(row) ?? row).focus();
}

function firstControl(row: HTMLElement): HTMLElement | null {
  return row.querySelector<HTMLElement>(
    ':is(button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])):not(:disabled):not([aria-disabled="true"])',
  );
}

/** Opens what holds `row`, then focuses `target` and scrolls to it. Returns the clean-up. */
function landOn(row: HTMLElement, target: HTMLElement): () => void {
  let letGo: (() => void) | undefined;
  const land = () => {
    target.focus();
    // A control hidden while its value is read takes no focus; its row does.
    if (document.activeElement !== target) row.focus();
    target.scrollIntoView?.({ block: "center" });
    letGo = holdInView(target);
  };
  if (!revealSettingsAncestors(row)) {
    land();
    return () => letGo?.();
  }
  const frame = requestAnimationFrame(land);
  return () => {
    cancelAnimationFrame(frame);
    letGo?.();
  };
}

/** How long a page's sections may take to fill in after a link has landed on it. */
const PAGE_FILLS_IN_MS = 4_000;
const OWN_MOVES = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/**
 * Keeps a landed row in view while the sections above it are still being read:
 * each one that fills in pushed the row further down, and it ended off the
 * screen. The person's first own move ends it. Returns the clean-up.
 */
function holdInView(target: HTMLElement): (() => void) | undefined {
  const page = target.closest(".settings-view__content-inner");
  if (page === null || typeof ResizeObserver === "undefined") return undefined;
  const observer = new ResizeObserver(() => target.scrollIntoView?.({ block: "center" }));
  const letGo = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    for (const move of OWN_MOVES) window.removeEventListener(move, letGo, true);
  };
  const timer = window.setTimeout(letGo, PAGE_FILLS_IN_MS);
  for (const move of OWN_MOVES) {
    window.addEventListener(move, letGo, { capture: true, passive: true });
  }
  observer.observe(page);
  return letGo;
}

/**
 * Lands on the row of a whole setting when the link named a part of it that is
 * not drawn. A part that is drawn later takes the focus itself.
 */
function useStandInFocus(rowRef: RefObject<HTMLElement | null>, settingId: string) {
  const linked = useContext(SettingsLinkedSetting);
  const whole = useContext(SettingsLinkedWhole);
  useEffect(() => {
    const row = rowRef.current;
    if (linked === undefined || whole !== settingId || row === null) return;
    if (document.querySelector(`[data-setting-id="${linked}"]`) !== null) return;
    return landOn(row, firstControl(row) ?? row);
  }, [linked, rowRef, settingId, whole]);
}

/**
 * Where a link lands on a whole section or list rather than on one row. A list
 * of what happened is landed on as itself (`landsOn="section"`): its first
 * control undoes something, which a link must not leave under Enter.
 */
export function SettingAnchor(props: {
  readonly settingId: string;
  readonly focused?: boolean;
  readonly className?: string;
  readonly landsOn?: "control" | "section";
  readonly children: ReactNode;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const linkedSetting = useContext(SettingsLinkedSetting);
  const focused = props.focused ?? linkedSetting === props.settingId;
  const whole = props.landsOn === "section";
  useRevealedFocus(anchor, focused && !whole);
  useStandInFocus(anchor, props.settingId);
  useEffect(() => {
    if (!focused || !whole || anchor.current === null) return;
    return landOn(anchor.current, anchor.current);
  }, [focused, whole]);
  return (
    <div className={props.className} data-setting-id={props.settingId} ref={anchor} tabIndex={-1}>
      {props.children}
    </div>
  );
}

export interface SettingRowProps {
  readonly settingId: string;
  readonly label: ReactNode;
  /**
   * Spoken name of the row when `label` is not plain text, so an identity
   * drawn as a control does not become "[object Object] setting".
   */
  readonly accessibleLabel?: string;
  readonly badge?: ReactNode;
  /** The face or picture of whom or what the row is about, before its words. */
  readonly lead?: ReactNode;
  readonly htmlFor?: string;
  readonly description?: ReactNode;
  readonly scope: SettingsScope;
  readonly focused?: boolean;
  /**
   * The section label above this row already names it, so the row does not
   * print its own label a second time.
   */
  readonly labelledBySection?: boolean;
  /**
   * What the row has to say beyond its label or one sentence: the mechanism,
   * the exceptions, a safety condition's detail. It waits behind the details
   * mark at the end of the sentence, or beside the label when the row needs
   * no description, so the row takes no extra line for it until it opens.
   */
  readonly more?: ReactNode;
  /**
   * The value the setting has until someone changes it, named beside the
   * control instead of in the sentence. Pass `atDefault` with it.
   */
  readonly defaultValue?: string;
  /**
   * Whether the control shows the default now. The note is then hidden and
   * takes no room, so an unseen note never narrows the row's sentence.
   */
  readonly atDefault?: boolean;
  /**
   * The row only matters while another row's switch or choice above it is on
   * (In Chat under Suggest my next message). It stands one step in, under
   * that row's label, and reads in the secondary ink while it is `inactive`.
   */
  readonly dependent?: "active" | "inactive";
  /**
   * What is wrong with the value in this row, or why the change made here did
   * not save: said under the control, never at the foot of the section. Give
   * the field `aria-invalid` and `aria-describedby={settingRowProblemId(id)}`.
   */
  readonly problem?: ReactNode;
  /**
   * What the action in this row did, said under its button rather than at the
   * foot of the section, where it would sit beside another row's control.
   */
  readonly result?: ReactNode;
  readonly children: ReactNode;
}

/** The id of the line that says what is wrong under a row's control. */
export function settingRowProblemId(settingId: string): string {
  return `${settingId}-problem`;
}

/**
 * One setting row: label, optional description, scope indicator, and the
 * authoritative control in the `children` slot.
 *
 * The row is anchored by `data-setting-id` so deep links can target it. When
 * `focused` is true (a deep link landed here), the first focusable control is
 * focused and scrolled into view so keyboard and screen-reader users land on
 * the exact destination.
 */
function settingRowSpokenLabel(label: ReactNode, accessibleLabel: string | undefined): string {
  if (accessibleLabel !== undefined) return accessibleLabel;
  if (typeof label === "string" || typeof label === "number") return String(label);
  return "Setting";
}

export function SettingRow({
  settingId,
  label,
  accessibleLabel,
  badge,
  lead,
  htmlFor,
  description,
  scope,
  focused: focusedHere,
  labelledBySection = false,
  more,
  defaultValue,
  atDefault = false,
  dependent,
  problem,
  result,
  children,
}: SettingRowProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const pageScope = useContext(SettingsPageScope);
  const linkedSetting = useContext(SettingsLinkedSetting);
  const focused = focusedHere ?? linkedSetting === settingId;
  const spokenLabel = settingRowSpokenLabel(label, accessibleLabel);

  useRevealedFocus(rowRef, focused);
  useStandInFocus(rowRef, settingId);

  // A no-break space ties the details mark to the sentence's or label's last
  // word, so a full line carries the word down with it instead of leaving the
  // mark alone. The scope label after a description is out of the flow, so it
  // neither breaks the tie nor needs one of its own.
  const moreOnLabel = more !== undefined && description === undefined && !labelledBySection;
  const tie = more === undefined || moreOnLabel ? " " : "\u00a0";
  const scopeKnown =
    pageScope === scope || (pageScope === "remote" && (scope === "host" || scope === "app"));
  const hint = (
    <p
      className="setrow-hint"
      data-holds={description !== undefined ? "something" : scopeKnown ? "nothing" : "scope"}
      id={`${settingId}-description`}
    >
      {description === undefined ? null : (
        <span>
          {description}
          {tie}
        </span>
      )}
      {scopeKnown ? null : <ScopeIndicator scope={scope} />}
    </p>
  );
  const labelNode =
    htmlFor === undefined ? (
      <span
        className="setrow-label"
        data-labelled-by-section={labelledBySection ? "true" : "false"}
      >
        {label}
        {badge === undefined ? null : <> {badge}</>}
        {moreOnLabel ? "\u00a0" : null}
      </span>
    ) : (
      <label
        className="setrow-label"
        data-labelled-by-section={labelledBySection ? "true" : "false"}
        htmlFor={htmlFor}
      >
        {label}
        {badge === undefined ? null : <> {badge}</>}
        {moreOnLabel ? "\u00a0" : null}
      </label>
    );
  const moreDisclosure =
    more === undefined ? null : (
      <OctantCollapsible
        chevron="none"
        className="setrow-more"
        summary={<Info aria-hidden="true" size={16} />}
        summaryClassName="setrow-more__summary"
        summaryProps={{ "aria-label": `More about ${spokenLabel}` }}
      >
        <div className="setrow-more__body">{more}</div>
      </OctantCollapsible>
    );

  return (
    <div
      aria-label={`${spokenLabel} setting`}
      aria-describedby={
        // A hidden note named by id would still be read, so the default is
        // described only while it shows, once the value differs from it.
        defaultValue === undefined || atDefault
          ? `${settingId}-description`
          : `${settingId}-description ${settingId}-default`
      }
      className="setrow"
      data-dependent={dependent}
      data-focused={focused ? "true" : "false"}
      data-lead={lead === undefined ? undefined : "true"}
      data-setting-id={settingId}
      data-testid="setting-row"
      ref={rowRef}
      role="group"
      tabIndex={-1}
    >
      {lead === undefined ? null : <div className="setrow-lead">{lead}</div>}
      {/* The label always exists — Settings search and deep links resolve
          against it, and a screen reader still needs it to say which setting
          the control belongs to. When the section heading is the same phrase,
          only the printing of it is dropped. */}
      {moreOnLabel ? (
        <div className="setrow-head">
          {labelNode}
          {moreDisclosure}
        </div>
      ) : (
        labelNode
      )}
      {/* The scope rides inside the hint line because .setrow declares exactly
          two rows; a third child in column 1 would land in an implicit track
          the control's `grid-row: 1 / -1` span does not cover. */}
      {more === undefined || moreOnLabel ? (
        hint
      ) : (
        // The mark is one quiet glyph at the end of the sentence's last line:
        // as a chevron and the word More it stood on every other row and read
        // before the settings did. The row grows only when it opens. It stays a native
        // disclosure, so the browser's find-in-page opens it on a match, and
        // it comes before the control in the document, so Tab reaches it in
        // reading order also where the control stacks under it.
        <div className="setrow-note">
          {hint}
          {moreDisclosure}
        </div>
      )}
      <div className="setrow-control">
        {defaultValue === undefined ? null : (
          <span
            className="setrow-default"
            data-at-default={atDefault ? "true" : "false"}
            id={`${settingId}-default`}
          >
            Default {defaultValue}
          </span>
        )}
        {children}
        {problem === undefined || problem === null ? null : (
          <OctantFieldError className="setrow-problem" id={settingRowProblemId(settingId)}>
            {problem}
          </OctantFieldError>
        )}
        {result === undefined || result === null ? null : (
          <p className="setrow-result" role="status">
            {result}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * One field of a form that stands on a page, drawn as the setting rows it stands
 * among: its name, what to write in it, and the field where a row's control is.
 * The fields of one form are the rows of a `<form className="setgroup">`, which
 * a {@link SettingsFormFoot} ends. A form of one field is a
 * {@link SettingsAddField}, and one that opens in a dialog a `SettingsFormDialog`.
 */
export function SettingField(props: {
  readonly label: ReactNode;
  /** The field the label names. */
  readonly htmlFor?: string;
  /** The label's own id, for a choice of several buttons that is named by it. */
  readonly labelId?: string;
  readonly hint?: ReactNode;
  readonly hintId?: string;
  /** Says the hint aloud when it changes: a refused value, an answer. */
  readonly hintRole?: "alert" | "status";
  readonly children: ReactNode;
}) {
  const said = props.hint !== undefined && props.hint !== null;
  return (
    <div className="setrow" data-field="true">
      {props.htmlFor === undefined ? (
        <span className="setrow-label" id={props.labelId}>
          {props.label}
        </span>
      ) : (
        <label className="setrow-label" htmlFor={props.htmlFor} id={props.labelId}>
          {props.label}
        </label>
      )}
      {/* ui-boundary-exception: inline-field-error */}
      <p
        className="setrow-hint"
        data-holds={said ? "something" : "nothing"}
        id={props.hintId}
        role={said ? props.hintRole : undefined}
      >
        {props.hint}
      </p>
      <div className="setrow-control">{props.children}</div>
    </div>
  );
}

/** The last row of a form on a page: what is wrong with what was written, and the button that goes on. */
export function SettingsFormFoot(props: {
  readonly problem?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="setform-foot">
      {props.problem === undefined ? null : (
        <OctantAlert tone="warning">{props.problem}</OctantAlert>
      )}
      {props.children}
    </div>
  );
}

export interface SettingGroupProps {
  readonly label: string;
  /** Drawn before the label, for a group that is one provider's. */
  readonly mark?: ReactNode;
  readonly description?: ReactNode;
  readonly children: ReactNode;
}

/**
 * A labelled group of {@link SettingRow}s within a section.
 */
export function SettingGroup({ label, mark, description, children }: SettingGroupProps) {
  return (
    <div className="setgroup" role="group" aria-label={label}>
      <div className="setgroup-head">
        {mark}
        {label}
      </div>
      {description === undefined ? null : <p className="setgroup-note">{description}</p>}
      {children}
    </div>
  );
}

export interface SettingsCompactRowProps {
  /** The item's name; also what a screen reader announces the row as. */
  readonly label: string;
  /** What the name stands for, such as a model's id, in the name's tooltip. */
  readonly tooltip?: string;
  /** Its short state, in the meta ink: enabled, protected, needs review, from where. */
  readonly meta?: ReactNode;
  /** Paths, permissions and secondary actions, opened by the name. */
  readonly detail?: ReactNode;
  /** Lets the meta run onto a second line, for a list whose meta names a source that must not be cut. */
  readonly metaWraps?: boolean;
  /**
   * Lets the name run onto further lines. For a row whose name is the fact
   * itself (a path a person added) and that has no detail to open: cut with
   * an ellipsis, two long paths under one folder could not be told apart.
   */
  readonly labelWraps?: boolean;
  /** The row needs a decision; it is drawn above the rest by its caller and marked here. */
  readonly attention?: boolean;
  /** Deep links and search land on the row's first control by this id. */
  readonly settingId?: string;
  readonly focused?: boolean;
  /** The row's one main control, at the trailing edge. */
  readonly children?: ReactNode;
}

/**
 * One line per item in a long list: the name, a short state, and the one main
 * control. Every row in a list has the same height, so what is wrapped or long
 * lives in the detail the name opens. The state stays on the line, because a
 * closed row must still say what is on, trusted or protected.
 */
export function SettingsCompactRow(props: SettingsCompactRowProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const detailId = useId();
  const [open, setOpen] = useState(false);
  useRevealedFocus(rowRef, props.focused === true);
  return (
    <div
      aria-label={`${props.label} setting`}
      className="crow"
      data-attention={props.attention === true ? "true" : undefined}
      data-label={props.labelWraps === true ? "wrap" : undefined}
      data-meta={props.metaWraps === true ? "wrap" : undefined}
      data-open={open ? "true" : "false"}
      {...(props.settingId === undefined ? {} : { "data-setting-id": props.settingId })}
      ref={rowRef}
      role="group"
      tabIndex={-1}
    >
      <div className="crow__line">
        {props.detail === undefined ? (
          <span className="crow__name" title={props.tooltip}>
            {props.label}
          </span>
        ) : (
          <OctantButton
            aria-controls={open ? detailId : undefined}
            aria-expanded={open}
            className="crow__toggle"
            onClick={() => setOpen(!open)}
            size="sm"
            type="button"
            variant="ghost"
          >
            <ChevronRight aria-hidden="true" className="crow__chevron" size={12} />
            <span className="crow__name" title={props.tooltip}>
              {props.label}
            </span>
          </OctantButton>
        )}
        {props.meta === undefined ? null : <span className="crow__meta">{props.meta}</span>}
        {props.children === undefined ? null : (
          <div className="crow__control">{props.children}</div>
        )}
      </div>
      {props.detail === undefined || !open ? null : (
        <div className="crow__detail" id={detailId}>
          {props.detail}
        </div>
      )}
    </div>
  );
}

/** One section as the "On this page" row names it. */
export interface SettingsOutlineEntry {
  readonly id: string;
  readonly title: string;
  readonly element: HTMLElement;
}

/**
 * Where a section reports itself so the page header can link to it. Sections
 * are rendered by dozens of components far below the shell, so each one
 * registers instead of the shell scanning the DOM: a section that mounts late
 * (the provider list after its first answer) joins the row without a
 * MutationObserver, and the row never names a section that is not drawn.
 */
export const SettingsOutlineRegistration = createContext<
  ((entry: SettingsOutlineEntry) => () => void) | undefined
>(undefined);

export interface SettingsSectionProps {
  readonly title: string;
  /**
   * Reads the title out and lists it under "On this page" without drawing it,
   * where what the section holds says it by itself: three pictures of a window,
   * each with its theme's name.
   */
  readonly titleHidden?: boolean;
  readonly description?: ReactNode;
  /** A section may be only its label and description, as when a feature is unavailable. */
  readonly children?: ReactNode;
  /** The anchor the "On this page" link scrolls to; one is generated when absent. */
  readonly id?: string;
  readonly className?: string;
  /**
   * A destructive section. It sits last on its page and its rows look like any
   * others: the danger is in the confirm control, whose ink stays red at rest
   * here, and not in a coloured label or a frame round the row.
   */
  readonly tone?: "danger";
  /**
   * Draws the section's group as a box. A section is a heading, a hairline and
   * its rows on the page's ground; a box is for what is an object of its own, a
   * set-up card.
   */
  readonly boxed?: boolean;
  /** Ghost actions that act on the whole section, on the label's own line. */
  readonly actions?: ReactNode;
  /**
   * A badge for the whole section ("Experimental"), right after its label, as
   * a row's `badge` follows the row's label: one at the heading's far end and
   * one after a row's label read as two kinds of mark.
   */
  readonly badge?: ReactNode;
  /** The service's own mark, at 16px, before its name. */
  readonly mark?: ReactNode;
  /**
   * The region's accessible name when it differs from the visible label: the
   * provider list is labelled "Configured providers" and named "Providers".
   */
  readonly ariaLabel?: string;
  /**
   * Makes the section collapsible: its label becomes a button, and everything
   * under it stays out of the way until opened. Only reference material
   * collapses. What is switched on, trusted or allowed stays readable in the
   * closed state, so the `summary` states it on the label's own line.
   */
  readonly collapse?: SettingsCollapse;
}

export interface SettingsCollapse {
  /** What the closed section says: its count, its state, what needs a look. */
  readonly summary?: ReactNode;
  /** Whether it starts open; once the person opens or closes it, that choice holds. */
  readonly open?: boolean;
}

/**
 * The shared section of every Settings page: a label, an optional one-line
 * description in muted ink, a hairline, then the rows on the page's ground,
 * their text on the label's left edge. The caller provides the rows, facts, or
 * a specialist editor as children.
 */
export function SettingsSection({
  title,
  titleHidden = false,
  description,
  children,
  id,
  className,
  tone,
  boxed = false,
  actions,
  badge,
  mark,
  ariaLabel,
  collapse,
}: SettingsSectionProps) {
  const titleId = useId();
  const generatedId = useId();
  const anchorId = id ?? generatedId;
  const register = useContext(SettingsOutlineRegistration);
  const element = useRef<HTMLElement>(null);
  const [chosen, setChosen] = useState<boolean>();
  const collapsible = collapse !== undefined;
  const open = collapse === undefined ? true : (chosen ?? collapse.open ?? false);
  // A layout effect: a row inside this section announces itself from a passive
  // effect in the same commit, so the listener has to be there first.
  useLayoutEffect(() => {
    const section = element.current;
    if (!collapsible || section === null) return;
    const reveal = () => setChosen(true);
    section.addEventListener(SETTINGS_REVEAL_EVENT, reveal);
    return () => section.removeEventListener(SETTINGS_REVEAL_EVENT, reveal);
  }, [collapsible]);
  useLayoutEffect(() => {
    if (register === undefined || element.current === null) return;
    return register({ id: anchorId, title, element: element.current });
  }, [register, anchorId, title]);
  return (
    <section
      {...(ariaLabel === undefined ? { "aria-labelledby": titleId } : { "aria-label": ariaLabel })}
      className={`settings-card-section settings-card-section--open${
        collapsible && !open ? " settings-card-section--collapsed" : ""
      }${className === undefined ? "" : ` ${className}`}`}
      data-boxed={boxed ? "true" : undefined}
      data-settings-fold={collapsible ? (open ? "open" : "closed") : undefined}
      data-tone={tone}
      id={anchorId}
      ref={element}
    >
      {collapse !== undefined ? (
        <div className="settings-section-head settings-section-head--collapsible">
          <h2 id={titleId}>
            <OctantButton
              aria-expanded={open}
              className="settings-collapse__toggle"
              onClick={() => setChosen(!open)}
              size="sm"
              type="button"
              variant="ghost"
            >
              <ChevronRight aria-hidden="true" className="settings-collapse__chevron" size={12} />
              {title}
            </OctantButton>
          </h2>
          {collapse.summary === undefined ? null : (
            <span className="settings-collapse__state">{collapse.summary}</span>
          )}
          {actions === undefined || !open ? null : (
            <div className="settings-section-head__actions">{actions}</div>
          )}
        </div>
      ) : actions === undefined && badge === undefined ? (
        <h2 className={titleHidden ? "sr-only" : undefined} id={titleId}>
          {mark === undefined ? null : (
            <span aria-hidden="true" className="settings-section-mark">
              {mark}
            </span>
          )}
          {title}
        </h2>
      ) : (
        <div className="settings-section-head">
          <h2 id={titleId}>{title}</h2>
          {badge === undefined ? null : (
            <span className="settings-section-head__badge">{badge}</span>
          )}
          {actions === undefined ? null : (
            <div className="settings-section-head__actions">{actions}</div>
          )}
        </div>
      )}
      {description === undefined ? null : <p className="settings-section-note">{description}</p>}
      {children}
    </section>
  );
}

/**
 * A section that holds free-form content (a form, a list of devices, a map)
 * rather than a list of {@link SettingRow}s. It is the same section as
 * {@link SettingsSection}, so it takes the same label, description, anchor, and
 * danger tone; only its body pads itself.
 */
export function SettingsPanel(props: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  readonly id?: string;
  readonly tone?: "default" | "danger";
  readonly boxed?: boolean;
  readonly collapse?: SettingsCollapse;
}) {
  return (
    <SettingsSection
      className="settings-panel"
      {...(props.collapse === undefined ? {} : { collapse: props.collapse })}
      {...(props.description === undefined ? {} : { description: props.description })}
      {...(props.id === undefined ? {} : { id: props.id })}
      {...(props.tone === "danger" ? { tone: "danger" as const } : {})}
      {...(props.boxed === undefined ? {} : { boxed: props.boxed })}
      title={props.title}
    >
      <div className="settings-panel__body">{props.children}</div>
    </SettingsSection>
  );
}

export function SettingsFactList(props: {
  readonly facts: ReadonlyArray<{ readonly label: string; readonly value: ReactNode }>;
}) {
  return (
    <dl className="settings-fact-list">
      {props.facts.map((fact) => (
        <div className="settings-fact-list__row" key={fact.label}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * What a list says while it has nothing, or why a section's rows are not
 * there: one grey line where its rows would be, at the row's inset, in the row
 * label's size, with the one thing to do about it at the line's end. Put it as
 * the group's first row, inside the section it speaks for; on its own in a
 * section it draws as a one-row group. Every empty list in Settings says it
 * this way, never in a box or centred.
 */
export function SettingsEmptyRow(props: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  if (props.action === undefined) {
    return (
      <p className="settings-state settings-state--empty setempty" role="status">
        {props.children}
      </p>
    );
  }
  return (
    <div className="settings-state settings-state--empty setempty setempty--action">
      <p role="status">{props.children}</p>
      {props.action}
    </div>
  );
}

/**
 * The way to add to a list that already holds something, when adding opens a
 * form or a dialog: the list's last row, with its secondary button at the row's
 * end. An empty list has the same button in its {@link SettingsEmptyRow}, and a
 * list that adds by typing ends in a {@link SettingsAddField}.
 */
export function SettingsAddRow(props: { readonly children: ReactNode }) {
  return <div className="setaddrow">{props.children}</div>;
}

/**
 * A whole page with nothing on it yet: one group with the page's own mark, what
 * the page gives the person and the one button that starts it. A list that is
 * empty beside others keeps {@link SettingsEmptyRow}.
 */
export function SettingsEmptyPage(props: {
  /**
   * The page's mark in the list of pages, at 20px, or the brand marks of what
   * the page can connect, in one row.
   */
  readonly icon: ReactNode;
  /** `brands` draws `icon` as a row of marks in their own inks, on no tile. */
  readonly iconKind?: "page" | "brands";
  readonly title: string;
  /** One sentence on what it gives the person. */
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <section aria-label={props.title} className="setpage-empty">
      <span
        aria-hidden="true"
        className={props.iconKind === "brands" ? "setpage-empty__brands" : "setpage-empty__mark"}
      >
        {props.icon}
      </span>
      <div className="setpage-empty__text">
        <h2>{props.title}</h2>
        <p>{props.children}</p>
      </div>
      {props.action}
    </section>
  );
}

/**
 * How something is doing, in the mark and the word every list uses: `ok`
 * works, `attention` needs the person, `failed` did not work, and `running` is
 * being looked at now. What is off, or
 * not known yet, is a word alone: a mark on every row that does nothing would
 * outweigh the rows that do. It is never a chip, which beside a row's button
 * read as a second, dimmed button.
 */
export function SettingsStateWord(props: {
  readonly tone: SettingsStateTone;
  readonly children: ReactNode;
}) {
  const mark = STATE_WORD_MARK[props.tone];
  return (
    <span
      className="prov-state state-word"
      {...(mark === undefined ? {} : { "data-tone": mark.tone })}
    >
      {mark === undefined ? null : <StatusMark state={mark} />}
      <span>{props.children}</span>
    </span>
  );
}

export type SettingsStateTone = "ok" | "attention" | "failed" | "running" | "off";

const STATE_WORD_MARK = {
  ok: { glyph: "check-circle", tone: "positive" },
  attention: { glyph: "alert", tone: "held" },
  failed: { glyph: "x-circle", tone: "negative" },
  running: { glyph: "spinner", tone: "progress" },
  off: undefined,
} as const satisfies Readonly<
  Record<SettingsStateTone, Pick<StatusPresentation, "glyph" | "tone"> | undefined>
>;

export function SettingsState(props: {
  readonly kind: "empty" | "loading" | "error" | "success";
  readonly children: ReactNode;
  /** The one thing to do about an empty list, at the line's end. */
  readonly action?: ReactNode;
  /** Asks again for what could not be read, at the error's end. */
  readonly onRetry?: () => void;
}) {
  if (props.kind === "empty") {
    return (
      <SettingsEmptyRow {...(props.action === undefined ? {} : { action: props.action })}>
        {props.children}
      </SettingsEmptyRow>
    );
  }
  if (props.kind === "error") {
    return (
      <OctantAlert
        className="settings-state settings-state--error"
        onRetry={props.onRetry}
        tone="danger"
      >
        {props.children}
      </OctantAlert>
    );
  }
  return (
    <p className={`settings-state settings-state--${props.kind}`} role="status">
      {props.children}
    </p>
  );
}

/**
 * The rows of a list before its data arrives, at the height a Settings row
 * has, so the list is the size it will be and nothing below it moves when the
 * answer lands.
 */
export function SettingsSkeletonRows(props: {
  /** Spoken in place of the shapes. */
  readonly label: string;
  readonly rows?: number;
}) {
  const rows = Array.from({ length: props.rows ?? 3 }, (_unused, index) => index);
  return (
    <div className="settings-skeleton" role="status">
      <span className="sr-only">{props.label}</span>
      <div aria-hidden="true" className="settings-skeleton__rows">
        {rows.map((row) => (
          <span className="skeleton settings-skeleton__row" key={row} />
        ))}
      </div>
    </div>
  );
}

/** A command's own words: collapsed, fixed in height and scrollable, so a long answer never grows the page. */
export function SettingsOutputWell(props: {
  readonly summary: string;
  readonly children: ReactNode;
}) {
  return (
    <details className="settings-output-well">
      <summary>{props.summary}</summary>
      <pre tabIndex={0}>{props.children}</pre>
    </details>
  );
}

/**
 * A row's small add form, placed in a {@link SettingRow}'s control slot as the
 * list's last row: the field, a select when the entry needs one, and the button
 * on one line at the row's end, ending on the content edge, while the row's
 * title and description keep the start. Its button is the secondary one on
 * every list, so a page never lights a white Add beside a grey one. A refused
 * entry says why under them. A form with more than two fields opens in
 * `SettingsFormDialog` instead, so the page keeps its rows.
 */
export function SettingsAddField(props: {
  /** The field, then the select if there is one, then a second button if it has one. */
  readonly children: ReactNode;
  /** Adds the entry; the form then draws its own button after the fields. */
  readonly onAdd?: () => void;
  /** What the button says; "Add" unless the list has a truer word (Block). */
  readonly addLabel?: string;
  /** The button's spoken name where the page has more than one Add. */
  readonly addName?: string;
  /** Holds the button back until there is something to add. */
  readonly addDisabled?: boolean;
  /** Why the last entry was refused, under the line. */
  readonly error?: ReactNode;
}) {
  const { onAdd } = props;
  return (
    <div className="setadd">
      <div className="setadd__line">
        {props.children}
        {onAdd === undefined ? null : (
          <OctantButton
            {...(props.addName === undefined ? {} : { "aria-label": props.addName })}
            disabled={props.addDisabled === true}
            onClick={() => onAdd()}
            size="sm"
            type="button"
            variant="secondary"
          >
            {props.addLabel ?? "Add"}
          </OctantButton>
        )}
      </div>
      {props.error}
    </div>
  );
}

/**
 * The one fold of Settings. Closed it is an ordinary row of its group: the
 * chevron at the row's start and the title in the row's ink and weight, one
 * line at 44px. Open, what it holds follows in the same group under a
 * hairline, with no fill of its own. Rows inside keep the group's inset, so
 * their controls end on the content edge; anything else is padded to it. A
 * fold that stands alone is a one-row group: put it in its own `.setgroup`.
 * It stays a native disclosure, so find-in-page and a deep link open it, and
 * it keeps its contents mounted, so closing it keeps an unfinished field.
 */
export function SettingsFold(props: {
  readonly title: string;
  /**
   * The title's element. A fold that heads a list a screen reader steps
   * through by heading (a library's categories) passes `h3`; it keeps the
   * fold's type either way.
   */
  readonly titleAs?: "span" | "h3";
  /** What the closed fold holds or says, in the meta ink at the row's end. */
  readonly state?: ReactNode;
  readonly children: ReactNode;
  /** Opens on mount, for a deep link that lands on a control inside. */
  readonly defaultOpen?: boolean;
  /**
   * Holds the fold open or closed from outside, for a page that decides it
   * (a search opens every group). Pass `onOpenChange` with it, or a person's
   * click is undone at the next render. Leave it out and the fold keeps its
   * own state.
   */
  readonly open?: boolean;
  /** Called when a person, find-in-page or a deep link opens or closes it. */
  readonly onOpenChange?: (open: boolean) => void;
  readonly settingId?: string;
  readonly focused?: boolean;
  readonly className?: string;
}) {
  const linkedSetting = useContext(SettingsLinkedSetting);
  const focused =
    props.focused ?? (props.settingId !== undefined && linkedSetting === props.settingId);
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const initialized = useRef(false);
  const controlled = props.open !== undefined;
  // Before the first paint, so a fold that starts open never shows closed for
  // a frame and its rows are there as soon as the page is.
  useLayoutEffect(() => {
    const element = details.current;
    if (element === null) return;
    if (!initialized.current) {
      initialized.current = true;
      if (props.defaultOpen === true && !controlled) element.open = true;
    }
    if (focused) element.open = true;
  }, [controlled, focused, props.defaultOpen]);
  useRevealedFocus(summary, focused);
  const onOpenChange = props.onOpenChange;
  const Title = props.titleAs ?? "span";
  return (
    <OctantCollapsible
      ref={details}
      data-setting-id={props.settingId}
      chevron="start"
      chevronSize={16}
      className={["setfold", props.className].filter(Boolean).join(" ")}
      summaryClassName="setfold__head"
      summaryProps={{ ref: summary }}
      {...(props.open === undefined ? {} : { open: props.open })}
      {...(onOpenChange === undefined
        ? {}
        : {
            onToggle: (event: { readonly currentTarget: HTMLDetailsElement }) =>
              onOpenChange(event.currentTarget.open),
          })}
      summary={
        <>
          <Title className="setfold__title">{props.title}</Title>
          {props.state === undefined ? null : <span className="setfold__state">{props.state}</span>}
        </>
      }
    >
      <div className="setfold__body">{props.children}</div>
    </OctantCollapsible>
  );
}

/** Optional details keep their controls mounted so closing them preserves drafts. */
export function SettingsDisclosure(props: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  readonly variant?: "section" | "inline";
  readonly className?: string;
  /** Opens on mount, for a deep link that lands on a control inside. */
  readonly defaultOpen?: boolean;
  readonly settingId?: string;
  readonly focused?: boolean;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const initialized = useRef(false);
  useEffect(() => {
    const element = details.current;
    if (element === null) return;
    if (!initialized.current) {
      initialized.current = true;
      if (props.defaultOpen === true) element.open = true;
    }
    if (props.focused === true) element.open = true;
  }, [props.defaultOpen, props.focused]);
  useRevealedFocus(summary, props.focused === true);
  const variant = props.variant ?? "section";
  return (
    <OctantCollapsible
      ref={details}
      data-setting-id={props.settingId}
      summaryProps={{ ref: summary }}
      chevron={variant === "inline" ? "start" : "end"}
      chevronSize={variant === "inline" ? 12 : 16}
      className={[
        "settings-disclosure",
        variant === "section" ? "settings-disclosure--section" : "settings-disclosure--inline",
        props.className,
      ]
        .filter(Boolean)
        .join(" ")}
      summary={
        <span className="settings-disclosure__label">
          <span>{props.title}</span>
          {props.description === undefined ? null : (
            <span className="settings-disclosure__description">{props.description}</span>
          )}
        </span>
      }
    >
      <div className="settings-disclosure__body">{props.children}</div>
    </OctantCollapsible>
  );
}
