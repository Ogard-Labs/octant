import type { CodeWorktreeRef } from "@octant/contracts/checkout-threads";
import { Check, ChevronDown, ChevronRight, GitBranch, Search } from "../../ui/icons";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { CodeWhereStartFromRequest } from "./CodeWhereControl";
import { OctantSwitch } from "../../ui/base/OctantSwitch";
import { OctantBadge } from "../../ui/base/OctantBadge";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantListbox, OctantListboxOption, useOctantListbox } from "../../ui/base/OctantListbox";
import { OctantPopover } from "../../ui/base/OctantPopover";
import { PopupSkeletonRows } from "../../ui/base/PopupSkeletonRows";

export interface CodeBranchSelectorProps {
  /** The currently selected base branch (short name, no remote prefix). */
  readonly branch: string;
  readonly startFromOrigin: boolean;
  readonly remoteName?: string;
  readonly refs?: ReadonlyArray<CodeWorktreeRef>;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  /** Called when the popup opens so the caller can lazily fetch refs. */
  readonly onOpen?: () => void;
  readonly onSelectRef: (ref: CodeWorktreeRef) => void;
  readonly onStartFromOriginChange?: (value: boolean) => void;
  readonly startFromOriginAvailable?: boolean;
  /**
   * "row" draws the trigger as a row of the Where menu ("Start from  main ›")
   * and opens the list beside it; the origin switch then lives in Worktree
   * options, not at the foot of the list. Defaults to the composer chip.
   */
  readonly presentation?: "chip" | "row";
  /** The row's name, when drawn as a row. */
  readonly rowLabel?: string;
  /**
   * Opens the list on first draw — the Environment's "New task on another
   * branch" lands the person in the picker itself, not just beside it.
   */
  readonly startOpen?: boolean;
}

/**
 * Branch / worktree source selector for new checkout threads. Presentational and
 * controlled: the ref catalog is server-authoritative
 * (`list-code-worktree-refs`) and selection only updates composer state; the
 * authoritative fetch and worktree creation stay on the server.
 */
export function CodeBranchSelector(props: CodeBranchSelectorProps) {
  const listId = useId();
  const [open, setOpen] = useState(props.startOpen === true);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchRef = useRef<HTMLInputElement>(null);
  const { onOpen } = props;
  // The branch chord opened the Where menu around this row: open the list too.
  const startFromRequest = useContext(CodeWhereStartFromRequest);
  const seenStartFromRequest = useRef(startFromRequest);
  useEffect(() => {
    if (startFromRequest === seenStartFromRequest.current) return;
    seenStartFromRequest.current = startFromRequest;
    if (props.disabled !== true) setOpen(true);
  }, [startFromRequest, props.disabled]);

  // An open list always loads its refs, whether the person opened it or the
  // branch intent did — a picker drawn open with nothing in it lies by
  // emptiness.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(-1);
    onOpen?.();
  }, [open, onOpen]);

  const filtered = useMemo(() => {
    const refs = props.refs ?? [];
    const trimmed = query.trim().toLowerCase();
    if (trimmed === "") return refs;
    return refs.filter((ref) => ref.name.toLowerCase().includes(trimmed));
  }, [props.refs, query]);

  const listbox = useOctantListbox({
    activeIndex,
    allowHomeEnd: false,
    count: filtered.length,
    onActivate: (index) => {
      const ref = filtered[index];
      if (ref === undefined) return;
      props.onSelectRef(ref);
      setOpen(false);
    },
    onActiveIndexChange: setActiveIndex,
  });
  const activeOptionId =
    listbox.activeIndex >= 0 ? `${listId}-option-${String(listbox.activeIndex)}` : undefined;

  const triggerLabel = props.branch;
  const asRow = props.presentation === "row";

  return (
    <OctantPopover
      align="start"
      className="code-branch-selector__menu"
      onOpenChange={setOpen}
      open={open}
      side={asRow ? "inline-end" : "top"}
      title="Choose base branch"
      trigger={
        asRow ? (
          <>
            <span className="code-where__row-name">
              <GitBranch aria-hidden="true" className="code-where__icon" size={16} />
              {props.rowLabel ?? "Start from"}
            </span>
            <span className="code-where__row-value">
              <span className="code-where__row-value-text">{triggerLabel}</span>
              <ChevronRight aria-hidden="true" size={12} />
            </span>
          </>
        ) : (
          <>
            <GitBranch aria-hidden="true" size={16} />
            <span className="code-branch-selector__trigger-label">{triggerLabel}</span>
            <ChevronDown aria-hidden="true" className="code-branch-selector__chevron" size={12} />
          </>
        )
      }
      triggerClassName={
        asRow ? "code-where__row code-where__row--action" : "code-branch-selector__trigger"
      }
      triggerLabel={asRow ? `${props.rowLabel ?? "Start from"}: ${triggerLabel}` : "Base branch"}
      {...(props.disabled === undefined ? {} : { triggerDisabled: props.disabled })}
    >
      <label className="octant-popover-search code-branch-selector__search">
        <Search aria-hidden="true" size={16} />
        <OctantInput
          aria-activedescendant={activeOptionId}
          aria-controls={listId}
          aria-label="Search refs"
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            listbox.setActiveIndex(-1);
          }}
          onKeyDown={(event) => {
            listbox.handleKeyDown(event);
          }}
          placeholder="Search refs…"
          ref={searchRef}
          type="search"
          unstyled
          value={query}
        />
      </label>
      <OctantListbox
        activeDescendantId={activeOptionId}
        aria-label="Refs"
        className="code-branch-selector__list"
        id={listId}
        navigation="roving"
      >
        {props.loading === true && (props.refs === undefined || props.refs.length === 0) ? (
          <PopupSkeletonRows label="Loading refs…" rows={6} />
        ) : filtered.length === 0 ? (
          <p className="octant-popover-empty code-branch-selector__empty" role="status">
            {props.refs === undefined || props.refs.length === 0
              ? "No refs reported for this repository."
              : "No refs match the search."}
          </p>
        ) : (
          filtered.map((ref, index) => {
            const selected =
              ref.kind === "remote"
                ? props.startFromOrigin &&
                  ref.name === `${props.remoteName ?? "origin"}/${props.branch}`
                : !props.startFromOrigin && ref.name === props.branch;
            return (
              <OctantListboxOption
                active={index === listbox.activeIndex}
                className="octant-popover-option code-branch-selector__option"
                id={`${listId}-option-${String(index)}`}
                key={`${ref.kind}:${ref.name}`}
                onClick={() => {
                  props.onSelectRef(ref);
                  setOpen(false);
                }}
                selected={selected}
              >
                <span className="code-branch-selector__option-name">{ref.name}</span>
                <span className="code-branch-selector__option-meta">
                  {selected ? <Check aria-hidden="true" size={12} /> : null}
                  {ref.isCurrent === true ? (
                    <OctantBadge variant="secondary">current</OctantBadge>
                  ) : ref.hasWorktree === true ? (
                    <OctantBadge variant="secondary">worktree</OctantBadge>
                  ) : ref.kind === "remote" ? (
                    <OctantBadge variant="secondary">{ref.remoteName ?? "remote"}</OctantBadge>
                  ) : null}
                </span>
              </OctantListboxOption>
            );
          })
        )}
      </OctantListbox>
      {props.onStartFromOriginChange !== undefined && !asRow ? (
        <div className="code-branch-selector__footer">
          <span className="oct-menu-option">Start from origin</span>
          <OctantSwitch
            checked={props.startFromOrigin && props.startFromOriginAvailable === true}
            disabled={props.startFromOriginAvailable !== true}
            label="Start from origin in selector"
            onCheckedChange={props.onStartFromOriginChange}
          />
        </div>
      ) : null}
    </OctantPopover>
  );
}
