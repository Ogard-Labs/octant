import {
  Fragment,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { ChevronRight, Ellipsis, GripVertical, Plus, X } from "../ui/icons";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import {
  OctantContextMenuContent,
  OctantContextMenuItem,
  OctantContextMenuRoot,
  OctantContextMenuTrigger,
} from "../ui/base/OctantContextMenu";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantKbd } from "../ui/base/OctantKbd";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
  type OctantMenuItem as OctantMenuItemModel,
} from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { moveWithinTabList } from "../ui/base/radioGroupKeys";
import { DockToolIcon } from "./dockToolIcons";
import { groupDockTools } from "./dockToolGroups";
import type { DockToolButton } from "./dockToolButtonsModel";
import {
  ADD_KEYS,
  INITIAL_RELATED_REQUESTS,
  DockUtilityLauncher,
  DockPullRequestLabel,
  type DockUtilityLauncherReference,
} from "./DockUtilityLauncher";
import { IconButton } from "./IconButton";
import { useSelectedTabStrip } from "./PanelTabs";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";
import type { DockToolStates } from "./useDockToolStates";
import { fitSidePanelTabs, shownSidePanelTabs, type SidePanelTabFit } from "./sidePanelTabFit";
import { useMediaQueryMatches } from "../theme/useMediaQueryMatches";

/** One tab in the side panel's bar. */
export interface SidePanelTabEntry {
  readonly id: string;
  /**
   * Keeps the tab's element when its id changes under the keyboard: the
   * Browser's tab answers to whichever page is in front.
   */
  readonly stableKey?: string;
  readonly surface: RightUtilityDockSurfaceId;
  /** What the tab reads: a tool's name, a Browser page's title, a shell's name. */
  readonly label: string;
  /** Set while a program runs in a Terminal tab's shell: what its mark says. */
  readonly busy?: string;
  readonly icon: ReactNode;
}

/** The tools the + menu lists, and what choosing one does. */
export interface SidePanelAddMenuProps {
  readonly tools: ReadonlyArray<DockToolButton>;
  /**
   * Pull requests listed after the tools: the repository's open ones in the +
   * menu, the thread's own in the launcher.
   */
  readonly references?: ReadonlyArray<DockUtilityLauncherReference>;
  /** What is going on in a tool now ("4 files", "running"), said at its row's end. */
  readonly states?: DockToolStates;
  readonly onChoose: (surface: RightUtilityDockSurfaceId) => void;
  /** The tab bar's tools, first to last, which lead the + menu in that order. */
  readonly stripOrder?: ReadonlyArray<RightUtilityDockSurfaceId>;
}

export interface SidePanelTabBarProps {
  readonly tabs: ReadonlyArray<SidePanelTabEntry>;
  /** The tab in front. */
  readonly activeTabId: string | undefined;
  /** Every tool in view: in a split, the one beside the tab in front as well. */
  readonly shownTabIds?: ReadonlyArray<string>;
  readonly onSelect: (tabId: string) => void;
  readonly onClose: (tabId: string) => void;
  /**
   * Takes a dragged tab next to another tab of the bar, before or after it.
   * Without it no tab drags: the narrow window's sheet moves tabs only from
   * their menus.
   */
  readonly onMove?: (tabId: string, neighbourId: string, after: boolean) => void;
  /** What a tab's context menu offers, in order; empty means no menu. */
  readonly menuFor: (tabId: string) => ReadonlyArray<OctantMenuItemModel>;
  readonly onMenu: (tabId: string, value: string) => void;
  readonly add: SidePanelAddMenuProps;
  /** Drawn before the tabs: Back, where the sheet fills a phone's width. */
  readonly leading?: ReactNode;
  /** Drawn after the + (the narrow window's sheet puts its Close there). */
  readonly trailing?: ReactNode;
  /**
   * The bar heads the narrow window's sheet: a lone tab has no close of its own, since the sheet's Close is the one way
   * out (two × in one row closed the same thing).
   */
  readonly sheet?: boolean;
}

/**
 * The side panel's one bar: one Browser for all its pages, one tab per
 * Terminal, and the + at its end lists every tool. It is the
 * panel's top row, on the thread header's line. The tabs are a tablist whose
 * arrows, Home and End move between tabs; a tab is dragged to another place
 * (outside the narrow window's sheet), and its context menu (the menu key or
 * Shift+F10 from the keyboard) offers the same moves.
 */
export function SidePanelTabBar(props: SidePanelTabBarProps) {
  const strip = useSelectedTabStrip(props.activeTabId);
  const [dragged, setDragged] = useState<string>();
  const [drop, setDrop] = useState<{ readonly tabId: string; readonly after: boolean }>();
  const { bar, fit } = useSidePanelTabFit(props.tabs, props.activeTabId);
  const { visible, folded } =
    fit.kind === "overflow"
      ? shownSidePanelTabs(props.tabs, props.activeTabId, fit.shown)
      : { visible: props.tabs, folded: [] };
  const roving = visible.some((tab) => tab.id === props.activeTabId)
    ? props.activeTabId
    : visible[0]?.id;

  function dragOver(event: DragEvent<HTMLElement>, tabId: string) {
    if (dragged === undefined) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const box = event.currentTarget.getBoundingClientRect();
    const after = event.clientX > box.left + box.width / 2;
    setDrop((current) =>
      current?.tabId === tabId && current.after === after ? current : { tabId, after },
    );
  }
  function dropOn(event: DragEvent<HTMLElement>, tabId: string) {
    if (dragged === undefined) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    const after = event.clientX > box.left + box.width / 2;
    if (tabId !== dragged) props.onMove?.(dragged, tabId, after);
    setDragged(undefined);
    setDrop(undefined);
  }

  return (
    <div className="side-panel-bar" data-tab-fit={fit.kind} ref={bar}>
      {props.leading}
      <div
        aria-label="Side panel"
        className="panel-tabs side-panel-bar__tabs"
        onKeyDown={moveWithinTabList}
        ref={strip}
        role="tablist"
      >
        {visible.map((tab) => (
          <SidePanelTab
            draggable={props.onMove !== undefined}
            dropSide={
              drop?.tabId === tab.id && dragged !== tab.id
                ? drop.after
                  ? "after"
                  : "before"
                : undefined
            }
            entry={tab}
            closable={props.sheet !== true || props.tabs.length > 1}
            face={tabFace(fit, tab.id === props.activeTabId)}
            key={tab.stableKey ?? tab.id}
            menu={props.menuFor(tab.id)}
            onClose={() => props.onClose(tab.id)}
            onDragEnd={() => {
              setDragged(undefined);
              setDrop(undefined);
            }}
            onDragOver={(event) => dragOver(event, tab.id)}
            onDragStart={(event) => {
              if (props.onMove === undefined) return;
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", tab.label);
              setDragged(tab.id);
            }}
            onDrop={(event) => dropOn(event, tab.id)}
            onMenu={(value) => props.onMenu(tab.id, value)}
            onSelect={() => props.onSelect(tab.id)}
            roving={tab.id === roving}
            selected={tab.id === props.activeTabId}
            shownBeside={
              tab.id !== props.activeTabId && props.shownTabIds?.includes(tab.id) === true
            }
          />
        ))}
      </div>
      {folded.length === 0 ? null : <SidePanelFoldedTabs onSelect={props.onSelect} tabs={folded} />}
      <SidePanelAddMenu {...props.add} stripOrder={props.tabs.map((tab) => tab.surface)} />
      {props.trailing}
    </div>
  );
}

function tabFace(fit: SidePanelTabFit, selected: boolean): "name" | "icon" {
  if (fit.kind === "names") return "name";
  return fit.named && selected ? "name" : "icon";
}

/**
 * Measures the room the tab strip has in the bar (the bar less its other
 * controls) and how wide each tab's whole name is, and picks the fit. Before
 * the bar has a width (and where nothing measures, as in tests) the names
 * show.
 */
function useSidePanelTabFit(
  tabs: ReadonlyArray<SidePanelTabEntry>,
  activeTabId: string | undefined,
) {
  const bar = useRef<HTMLDivElement>(null);
  const touch = useMediaQueryMatches("(hover: none)");
  const [room, setRoom] = useState(0);
  const [font, setFont] = useState("");
  useLayoutEffect(() => {
    const node = bar.current;
    if (node === null || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const style = getComputedStyle(node);
      const gap = Number.parseFloat(style.columnGap) || 0;
      let other = 0;
      for (const child of Array.from(node.children)) {
        if (child.getAttribute("role") === "tablist" || child.hasAttribute("data-side-panel-fold"))
          continue;
        other += child.getBoundingClientRect().width + gap;
      }
      const padding =
        (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      setRoom(Math.floor(node.clientWidth - padding - other));
      // The open tab's name is medium; measuring every name at that weight
      // keeps a name from being cut when its tab is chosen.
      setFont(`500 ${style.fontSize} ${style.fontFamily}`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const child of Array.from(node.children)) observer.observe(child);
    return () => observer.disconnect();
  }, []);
  const labels = tabs.map((tab) => tab.label).join("\n");
  const labelWidths = useMemo(() => {
    if (room <= 0 || font === "") return [];
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) return [];
    context.font = font;
    return labels.split("\n").map((label) => context.measureText(label).width);
  }, [font, labels, room]);
  const fit = fitSidePanelTabs({
    available: labelWidths.length === tabs.length ? room : 0,
    labelWidths,
    selectedIndex: tabs.findIndex((tab) => tab.id === activeTabId),
    touch,
  });
  return { bar, fit };
}

/** The open tools that do not fit the strip, one menu at its end. */
function SidePanelFoldedTabs(props: {
  readonly tabs: ReadonlyArray<SidePanelTabEntry>;
  readonly onSelect: (tabId: string) => void;
}) {
  const label = `${String(props.tabs.length)} more open ${props.tabs.length === 1 ? "tool" : "tools"}`;
  return (
    <span className="side-panel-bar__fold" data-side-panel-fold="">
      <OctantMenuRoot>
        <OctantTooltip label={label}>
          <OctantMenuTrigger
            render={
              <IconButton
                className="side-panel-bar__more window-no-drag"
                icon={Ellipsis}
                label={label}
                title=""
                type="button"
              />
            }
          />
        </OctantTooltip>
        <OctantMenuPortal>
          <OctantMenuPositioner align="end">
            <OctantMenuPopup aria-label="More open tools" className="window-no-drag">
              {props.tabs.map((tab) => (
                <OctantMenuItem
                  key={tab.stableKey ?? tab.id}
                  label={tab.label}
                  onClick={() => props.onSelect(tab.id)}
                >
                  {tab.icon}
                  <span className="side-panel-add__label">{tab.label}</span>
                </OctantMenuItem>
              ))}
            </OctantMenuPopup>
          </OctantMenuPositioner>
        </OctantMenuPortal>
      </OctantMenuRoot>
    </span>
  );
}

/** A handful of other tools stands with the first ones: a fold would only hide them. */
const FOLDED_TOOLS_FROM = 3;

/**
 * Shown inside the side panel when it is open with no tool tabs yet. The tools
 * that fit the thread stand first as tiles: the common ones, then any other
 * tool with something going on in it. The pull requests the thread is linked to
 * follow, and the remaining tools wait behind one **More tools** row. A tile
 * never moves while the list is in view, so a count that arrives late cannot
 * put another tool under the pointer. A letter opens its tool, folded or not.
 */
export function SidePanelEmptyPicker(props: SidePanelAddMenuProps) {
  const groups = groupDockTools(props.tools);
  const allTools = groups.flatMap((group) => group.surfaces);
  const [showAll, setShowAll] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreId = useId();
  const references = props.references ?? [];
  const shown = showAll ? references : references.slice(0, INITIAL_RELATED_REQUESTS);
  if (allTools.length === 0 && references.length === 0) {
    return <OctantEmpty message="This thread has no tools to open here." title="No tools" />;
  }

  const common = groups.find((group) => group.label === "Core tools")?.surfaces ?? [];
  const others = groups.filter((group) => group.label !== "Core tools");
  const quiet = others
    .map((group) => ({
      label: group.label,
      surfaces: group.surfaces.filter((tool) => props.states?.[tool.id] === undefined),
    }))
    .filter((group) => group.surfaces.length > 0);
  const quietCount = quiet.reduce((count, group) => count + group.surfaces.length, 0);
  const folds = common.length > 0 && quietCount >= FOLDED_TOOLS_FROM;
  const leading = folds
    ? [
        ...common,
        ...others.flatMap((group) =>
          group.surfaces.filter((tool) => props.states?.[tool.id] !== undefined),
        ),
      ]
    : allTools;

  function choose(tool: DockToolButton) {
    if (tool.disabledReason !== undefined) return;
    props.onChoose(tool.id);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
    const key = event.key.toUpperCase();
    const tool = allTools.find((candidate) => ADD_KEYS[candidate.id] === key);
    if (tool === undefined || tool.disabledReason !== undefined) return;
    event.preventDefault();
    props.onChoose(tool.id);
  }

  function renderTool(tool: DockToolButton, className: string) {
    const key = ADD_KEYS[tool.id];
    const disabled = tool.disabledReason !== undefined;
    const state = props.states?.[tool.id];
    return (
      <OctantButton
        {...(disabled
          ? {
              "aria-description": tool.disabledReason,
              disabled: true,
              title: tool.disabledReason,
            }
          : {})}
        {...(key === undefined ? {} : { "aria-keyshortcuts": key })}
        className={className}
        key={tool.id}
        onClick={() => choose(tool)}
        type="button"
        variant="ghost"
      >
        <span aria-hidden="true" className="side-panel-empty__icon">
          <DockToolIcon surface={tool.id} />
        </span>
        <span className="side-panel-empty__words" data-reason={disabled ? "" : undefined}>
          <span className="side-panel-empty__label">{tool.label}</span>
          {/* A dimmed tool says why in view; the button's description says it aloud. */}
          {disabled ? (
            <span aria-hidden="true" className="side-panel-empty__reason">
              {tool.disabledReason}
            </span>
          ) : null}
          {/* The space keeps the two apart in the tool's spoken name. */}
          {state === undefined ? null : (
            <>
              {" "}
              <span className="side-panel-empty__state">{state}</span>
            </>
          )}
        </span>
        {key === undefined ? null : (
          <OctantKbd decorative form="bare">
            {key}
          </OctantKbd>
        )}
      </OctantButton>
    );
  }

  return (
    <div aria-label="Open a tool" className="side-panel-empty" onKeyDown={onKeyDown} role="region">
      <div className="side-panel-empty__menu">
        <h2 className="side-panel-empty__title">Open a tool</h2>
        {leading.length === 0 ? null : (
          <div className="side-panel-empty__tiles">
            {leading.map((tool) => renderTool(tool, "side-panel-empty__tile"))}
          </div>
        )}
        {references.length === 0 ? null : (
          <div className="side-panel-empty__group">
            <p className="side-panel-empty__section-label">
              {references.length === 1 ? "Pull request" : "Pull requests"}
            </p>
            {shown.map((reference, index) => (
              <OctantButton
                className="side-panel-empty__item"
                key={reference.id}
                autoFocus={showAll && index === INITIAL_RELATED_REQUESTS}
                onClick={reference.onOpen}
                type="button"
                variant="ghost"
              >
                <DockPullRequestLabel reference={reference} />
              </OctantButton>
            ))}
            {shown.length < references.length ? (
              <OctantButton
                className="side-panel-empty__item"
                onClick={() => setShowAll(true)}
                type="button"
                variant="ghost"
              >
                Show {references.length - shown.length} more
              </OctantButton>
            ) : null}
          </div>
        )}
        {folds ? (
          <div className="side-panel-empty__group">
            <OctantButton
              aria-controls={moreId}
              aria-expanded={moreOpen}
              className="side-panel-empty__item side-panel-empty__more"
              onClick={() => setMoreOpen((open) => !open)}
              type="button"
              variant="ghost"
            >
              <ChevronRight aria-hidden="true" size={16} />
              <span className="side-panel-empty__label">More tools</span>{" "}
              <span className="side-panel-empty__state">{quietCount}</span>
            </OctantButton>
            <div className="side-panel-empty__rest" hidden={!moreOpen} id={moreId}>
              {quiet.map((group) => (
                <Fragment key={group.label}>
                  {group.label === "More tools" ? null : (
                    <p className="side-panel-empty__section-label">{group.label}</p>
                  )}
                  <div className="side-panel-empty__rows">
                    {group.surfaces.map((tool) => renderTool(tool, "side-panel-empty__item"))}
                  </div>
                </Fragment>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SidePanelTab(props: {
  readonly entry: SidePanelTabEntry;
  /** Whether the tab draws its own ×; Delete and the context menu still close it. */
  readonly closable: boolean;
  /** Its whole name, or its icon alone with the name as its tooltip and accessible name. */
  readonly face: "name" | "icon";
  readonly selected: boolean;
  /** The other side of a split: in view, but not the side that takes commands. */
  readonly shownBeside: boolean;
  readonly roving: boolean;
  readonly menu: ReadonlyArray<OctantMenuItemModel>;
  readonly draggable: boolean;
  readonly dropSide: "before" | "after" | undefined;
  readonly onSelect: () => void;
  readonly onClose: () => void;
  readonly onMenu: (value: string) => void;
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
}) {
  const { entry } = props;
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const cmdW = event.key.toLowerCase() === "w" && event.metaKey && !event.shiftKey;
    if (event.key === "Delete" || event.key === "Backspace" || cmdW) {
      event.preventDefault();
      props.onClose();
      return;
    }
    // The menu key is the only keyboard route the browser turns into a
    // context menu, and a Mac has none: Shift+F10 asks for it too.
    if (event.key === "F10" && event.shiftKey) {
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      event.currentTarget.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: bounds.left,
          clientY: bounds.bottom,
        }),
      );
    }
  }
  const select = (
    <OctantButton
      {...(props.shownBeside ? { "aria-description": "Also in view, in the other half" } : {})}
      aria-selected={props.selected}
      className="content-tab__select border-0 bg-transparent text-inherit hover:bg-transparent active:bg-transparent focus-visible:bg-transparent aria-expanded:bg-transparent data-active:bg-transparent data-active:text-inherit window-no-drag"
      data-panel-tab={entry.id}
      onClick={props.onSelect}
      onKeyDown={onKeyDown}
      role="tab"
      size="sm"
      tabIndex={props.roving ? 0 : -1}
      {...(props.face === "icon" ? {} : { title: entry.label })}
      type="button"
      variant="ghost"
    >
      {props.draggable && props.face !== "icon" ? (
        <i aria-hidden="true" className="content-tab__glyph">
          <span className="content-tab__icon">{entry.icon}</span>
          <GripVertical aria-hidden="true" className="content-tab__grip" size={16} />
        </i>
      ) : (
        entry.icon
      )}
      <span className={props.face === "icon" ? "content-tab__label sr-only" : "content-tab__label"}>
        {entry.label}
      </span>
      {entry.busy === undefined ? null : (
        <span aria-label={entry.busy} className="content-tab__busy" role="img" />
      )}
    </OctantButton>
  );
  return (
    <OctantContextMenuRoot>
      <OctantContextMenuTrigger
        className="content-tab content-tab--tool panel-tab side-panel-tab window-no-drag"
        data-drop={props.dropSide}
        data-face={props.face}
        data-shown={props.shownBeside ? "true" : undefined}
        data-side-panel-tab={entry.surface}
        draggable={props.draggable}
        onAuxClick={(event: MouseEvent<HTMLElement>) => {
          if (event.button !== 1) return;
          event.preventDefault();
          props.onClose();
        }}
        onDragEnd={props.onDragEnd}
        onDragOver={props.onDragOver}
        onDragStart={props.onDragStart}
        onDrop={props.onDrop}
        // A middle press would otherwise start the platform's autoscroll.
        onMouseDown={(event: MouseEvent<HTMLElement>) => {
          if (event.button === 1) event.preventDefault();
        }}
        render={<span />}
        role="presentation"
      >
        {/* An icon tab keeps its icon under the pointer and names its tool in
            the shared tooltip: a grip in the icon's place left the tab saying
            nothing about which tool it was. It still drags from anywhere. The
            wrapper stays on a named tab too, switched off, so an arrow key that
            turns a tab from icon to name keeps the same button and its focus. */}
        <OctantTooltip disabled={props.face !== "icon"} label={entry.label}>
          {select}
        </OctantTooltip>
        {props.closable ? (
          <OctantIconButton
            className="content-tab__close text-muted-foreground window-no-drag"
            label={`Close ${entry.label}`}
            onClick={props.onClose}
          >
            <X aria-hidden="true" size={12} />
          </OctantIconButton>
        ) : null}
      </OctantContextMenuTrigger>
      {props.menu.length === 0 ? null : (
        <OctantContextMenuContent aria-label={`${entry.label} tab`}>
          {props.menu.map((item) => (
            <OctantContextMenuItem
              closeOnClick
              {...(item.disabled === true ? { disabled: true } : {})}
              key={item.value}
              label={item.label}
              onClick={() => {
                if (item.disabled !== true) props.onMenu(item.value);
              }}
            >
              {item.label}
            </OctantContextMenuItem>
          ))}
        </OctantContextMenuContent>
      )}
    </OctantContextMenuRoot>
  );
}

export function SidePanelAddMenu(props: SidePanelAddMenuProps) {
  return (
    <DockUtilityLauncher
      onOpen={props.onChoose}
      references={props.references}
      {...(props.states === undefined ? {} : { states: props.states })}
      {...(props.stripOrder === undefined ? {} : { stripOrder: props.stripOrder })}
      surfaces={props.tools}
      trigger={
        <OctantTooltip label="Add tool">
          <OctantMenuTrigger
            render={
              <IconButton
                className="side-panel-bar__add window-no-drag"
                icon={Plus}
                label="Add tool"
                title=""
                type="button"
              />
            }
          />
        </OctantTooltip>
      }
    />
  );
}
