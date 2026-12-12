import type { ProjectAction } from "@octant/contracts/projects";
import { ChevronDown, Ellipsis, Play } from "../ui/icons";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenuIconSlot } from "../ui/base/OctantMenuIconSlot";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { usePaneActionsHost } from "../shell/paneActionsHost";
import {
  RETURN_MARGIN,
  headerIsSqueezed,
  headerRoomWatchers,
  headerSpareRoom,
  titleIsUnderItsFloor,
} from "../shell/paneHeaderRoom";
import {
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";

/** How many actions sit in the header before the rest move into a menu. */
const INLINE_ACTIONS = 3;
/** The gap between buttons (`--oct-space-1`), which a returning button needs besides its own width. */
const ACTION_GAP = 4;
export interface ProjectActionButtonsProps {
  readonly onSetup?: () => void;
  readonly actions: ReadonlyArray<ProjectAction>;
  /** The Project's main folder and its extra folders; a choice is offered only with an extra one. */
  readonly mainFolder?: string;
  readonly defaultFolderLabel?: string;
  readonly extraFolders?: ReadonlyArray<string>;
  /** `folder` is the extra folder the person chose; absent runs in the main folder. */
  readonly onRun: (action: ProjectAction, folder?: string) => void;
}

function folderName(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

/**
 * The Code Project's saved actions in the active pane's header: up to three as
 * one-press buttons (fewer where the header is narrow), the rest in one menu with where they run. Each one
 * opens the host-resolved preview before a dedicated run; the host decides
 * which checkout and authority may run the saved line. Drawn into the header's
 * own place, and nowhere when the pane has none.
 */
export function ProjectActionButtons(props: ProjectActionButtonsProps) {
  const host = usePaneActionsHost("project-actions");
  // How many actions stand inline. A header that runs out of room folds them
  // into the menu from the last, one at a time, and brings them back one at a
  // time when the next one fits. The Project's name drops to its mark only after
  // every action has gone, and the title truncates after that.
  const [inlineCount, setInlineCount] = useState(INLINE_ACTIONS);
  // The last step, once every action is in the menu and the Project's name has
  // dropped: the menu drops its word and chevron and stands as the header's
  // other 28px icon controls do. At 760 wide with the sidebar hidden the
  // window's controls took most of a thread's header, and the worded menu
  // pushed the thread's Environment button past the pane's edge, where it was
  // clipped yet still in the tab order. Leaving the header instead left "Run
  // in" and "Worktrees…" with no route at all. It is the first to come back.
  const [compact, setCompact] = useState(false);
  const compactNow = useRef(false);
  compactNow.current = compact;
  // The menu's width with its word and without: the word returns only with
  // room for the difference it makes.
  const menuWidth = useRef(0);
  const compactWidth = useRef(0);
  const group = useRef<HTMLDivElement>(null);
  const widths = useRef(new Map<string, number>());
  const standing = useRef(0);
  const hasActions = props.actions.length > 0;
  const actionIds = props.actions.map((action) => String(action.id));
  standing.current = Math.min(inlineCount, INLINE_ACTIONS, props.actions.length);
  const actionIdsKey = actionIds.join("\n");
  useLayoutEffect(() => {
    const row = group.current;
    const lead = host?.closest(".workspace-pane__lead");
    if (!(lead instanceof HTMLElement)) return;
    const measure = () => {
      // A button's width is known only while it is inline, so it is kept for
      // the time it stands in the menu; the menu's, while it stands.
      const shown = group.current;
      for (const button of shown?.querySelectorAll<HTMLElement>("[data-action-id]") ?? []) {
        const id = button.dataset["actionId"];
        if (id !== undefined) widths.current.set(id, button.getBoundingClientRect().width);
      }
      const menu = shown?.querySelector<HTMLElement>("[data-project-actions-menu]");
      if (menu !== null && menu !== undefined) {
        if (compactNow.current) compactWidth.current = menu.getBoundingClientRect().width;
        else menuWidth.current = menu.getBoundingClientRect().width;
      }
      if (headerIsSqueezed(lead)) {
        if (standing.current > 0) setInlineCount(standing.current - 1);
        // The title truncating is the handle giving way, which comes before
        // this: the menu drops its word only while the lead's content still
        // overflows it, so the controls after it would cross the pane's edge,
        // or once the title is cut under its six characters. At 900 wide with
        // the sidebar hidden nothing overflowed, and the title drew 4px of
        // itself beside a menu that still had its word.
        else if (
          !compactNow.current &&
          (lead.scrollWidth > lead.clientWidth || titleIsUnderItsFloor(lead)) &&
          (lead.querySelector(".workspace-pane__context-name") === null ||
            lead.closest(".workspace-pane__header")?.getAttribute("data-name-folded") === "true")
        )
          setCompact(true);
        return;
      }
      if (compactNow.current) {
        if (
          headerSpareRoom(lead) >=
          Math.max(0, menuWidth.current - compactWidth.current) + RETURN_MARGIN
        )
          setCompact(false);
        return;
      }
      // The Project's name comes back before any action does: an action
      // returns only while the name is shown.
      if (lead.closest(".workspace-pane__header")?.getAttribute("data-name-folded") === "true")
        return;
      const next = actionIds[standing.current];
      if (next === undefined) return;
      const width = widths.current.get(next);
      if (width === undefined || headerSpareRoom(lead) >= width + ACTION_GAP + RETURN_MARGIN)
        setInlineCount(standing.current + 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    // The drag space too: a status chip that goes frees room for nothing else.
    for (const watched of headerRoomWatchers(lead)) observer.observe(watched);
    if (row !== null) observer.observe(row);
    return () => {
      observer.disconnect();
    };
    // The ids, not the array: a parent that rebuilds the list each render
    // would otherwise reconnect the observer every time.
  }, [host, hasActions, actionIdsKey]);
  // The Project's name waits for the menu: it comes back only once the menu
  // has its word again (usePaneNameFold reads this mark).
  useLayoutEffect(() => {
    if (host === null) return;
    host.toggleAttribute("data-actions-compact", compact && hasActions);
    return () => host.removeAttribute("data-actions-compact");
  }, [host, compact, hasActions]);
  // With no action left there is no menu to wait for. The mark stayed on a
  // header whose actions were removed while it was narrow, and the Project's
  // name stayed folded with nothing left that would bring it back.
  useLayoutEffect(() => {
    if (!hasActions) setCompact(false);
  }, [hasActions]);
  const extras = props.extraFolders ?? [];
  const [chosen, setChosen] = useState<string>("");
  // A removed folder falls back to the main one rather than staying chosen.
  const folder =
    extras.includes(chosen) ||
    (props.defaultFolderLabel !== undefined && chosen === props.mainFolder)
      ? chosen
      : "";
  const run = (action: ProjectAction) =>
    folder === "" ? props.onRun(action) : props.onRun(action, folder);
  // With nothing to run no control stands here in the header: worktree
  // setup alone was a text button there, and it is a row of Environment now.
  if (host === null || props.actions.length === 0) return null;
  const inline = props.actions.slice(0, standing.current);
  const rest = props.actions.slice(standing.current);
  const folderChoices: ReadonlyArray<{ readonly label: string; readonly value: string }> =
    // Where to run is a choice about the buttons beside it, so it is offered
    // only when there is something to run. With no saved action the header
    // used to read "Run in: Active checkout" next to nothing.
    props.actions.length === 0 || (extras.length === 0 && props.defaultFolderLabel === undefined)
      ? []
      : [
          ...(props.defaultFolderLabel === undefined
            ? [{ label: `${folderName(props.mainFolder ?? "")} (main)`, value: "" }]
            : [
                { label: props.defaultFolderLabel, value: "" },
                ...(props.mainFolder === undefined
                  ? []
                  : [
                      {
                        label: `${folderName(props.mainFolder)} (Project folder)`,
                        value: props.mainFolder,
                      },
                    ]),
              ]),
          ...extras.map((path) => ({ label: folderName(path), value: path })),
        ];
  const onSetup = props.onSetup;
  // One menu holds everything that is not a one-press run: the actions past
  // the third, where they run, and the task's worktree setup. Each used to be
  // its own text control in the window's title bar.
  const inMenu = rest.length > 0 || folderChoices.length > 0;
  return createPortal(
    <div
      aria-label="Project actions"
      className="project-action-buttons window-no-drag"
      ref={group}
      role="group"
    >
      {inline.map((action) => (
        <OctantButton
          data-action-id={String(action.id)}
          key={String(action.id)}
          onClick={() => run(action)}
          size="sm"
          title={action.command}
          type="button"
          variant="ghost"
        >
          <Play aria-hidden="true" size={12} />
          {action.name}
        </OctantButton>
      ))}
      {inMenu ? (
        <OctantMenuRoot>
          {/* Compact, its word gone, the tooltip names it; one tree either
              way, so the trigger is not remounted as the header resizes. */}
          <OctantTooltip disabled={!compact} label="More Project actions">
            <OctantMenuTrigger
              aria-label="More Project actions"
              {...(compact ? { className: "window-chrome__button", "data-compact": "" } : {})}
              data-project-actions-menu=""
              render={<OctantButton size={compact ? "icon" : "sm"} variant="ghost" />}
            >
              {compact ? (
                <Ellipsis aria-hidden="true" size={16} />
              ) : (
                <>
                  <span>More</span>
                  <ChevronDown aria-hidden="true" size={12} />
                </>
              )}
            </OctantMenuTrigger>
          </OctantTooltip>
          <OctantMenuPortal>
            <OctantMenuPositioner align="end">
              <OctantMenuPopup>
                {rest.map((action) => (
                  <OctantMenuItem
                    key={String(action.id)}
                    onClick={() => run(action)}
                    title={action.command}
                  >
                    <Play aria-hidden="true" size={12} />
                    {action.name}
                  </OctantMenuItem>
                ))}
                {folderChoices.length === 0 ? null : (
                  <>
                    {rest.length === 0 ? null : <OctantMenuSeparator />}
                    <OctantMenuGroup>
                      <OctantMenuGroupLabel>Run in</OctantMenuGroupLabel>
                      <OctantMenuRadioGroup onValueChange={setChosen} value={folder}>
                        {folderChoices.map((choice) => (
                          <OctantMenuRadioItem key={choice.value} value={choice.value}>
                            {rest.length === 0 ? null : <OctantMenuIconSlot />}
                            {choice.label}
                          </OctantMenuRadioItem>
                        ))}
                      </OctantMenuRadioGroup>
                    </OctantMenuGroup>
                  </>
                )}
                {onSetup === undefined ? null : (
                  <>
                    <OctantMenuSeparator />
                    <OctantMenuItem onClick={onSetup}>
                      {rest.length === 0 ? null : <OctantMenuIconSlot />}
                      Worktrees…
                    </OctantMenuItem>
                  </>
                )}
              </OctantMenuPopup>
            </OctantMenuPositioner>
          </OctantMenuPortal>
        </OctantMenuRoot>
      ) : null}
    </div>,
    host,
  );
}
