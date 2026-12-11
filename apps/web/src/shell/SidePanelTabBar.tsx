import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { GitPullRequest, GripVertical, Plus, X } from "../ui/icons";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import {
  OctantContextMenuContent,
  OctantContextMenuItem,
  OctantContextMenuRoot,
  OctantContextMenuTrigger,
} from "../ui/base/OctantContextMenu";
import { OctantKbd } from "../ui/base/OctantKbd";
import {
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuTrigger,
  type OctantMenuItem as OctantMenuItemModel,
} from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { moveWithinTabList } from "../ui/base/radioGroupKeys";
import { DockToolIcon } from "./dockToolIcons";
import { groupDockTools } from "./dockToolGroups";
import type { DockToolButton } from "./dockToolButtonsModel";
import type { DockUtilityLauncherReference } from "./DockUtilityLauncher";
import { IconButton } from "./IconButton";
import { revealInStrip } from "./PanelTabs";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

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
  /** The pull requests the thread is about, listed after the tools. */
  readonly references?: ReadonlyArray<DockUtilityLauncherReference>;
  readonly onChoose: (surface: RightUtilityDockSurfaceId) => void;
}

export interface SidePanelTabBarProps {
  readonly tabs: ReadonlyArray<SidePanelTabEntry>;
  /** The tab in front. */
  readonly activeTabId: string | undefined;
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
  /** Drawn after the + (the narrow window's sheet puts its Close there). */
  readonly trailing?: ReactNode;
}

/**
 * The single-letter keys the + menu answers to while it is open, for the tools
 * reached for most. The rest have none: a letter for every tool would collide.
 */
const ADD_KEYS: Readonly<Partial<Record<RightUtilityDockSurfaceId, string>>> = {
  browser: "B",
  terminal: "T",
  files: "F",
  review: "R",
  "pull-requests": "P",
  "side-chat": "S",
};

/**
 * The side panel's one bar: every open tool is a tab (each Browser page and
 * each Terminal its own), and the + at its end lists every tool. It is the
 * panel's top row, on the thread header's line. The tabs are a tablist whose
 * arrows, Home and End move between tabs; a tab is dragged to another place
 * (outside the narrow window's sheet), and its context menu (the menu key or
 * Shift+F10 from the keyboard) offers the same moves.
 */
export function SidePanelTabBar(props: SidePanelTabBarProps) {
  const strip = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<string>();
  const [drop, setDrop] = useState<{ readonly tabId: string; readonly after: boolean }>();
  useEffect(() => {
    const node = strip.current;
    const tab = node?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (node === null || node === undefined || tab === null || tab === undefined) return;
    revealInStrip(node, tab.closest<HTMLElement>(".content-tab") ?? tab);
  }, [props.activeTabId]);
  const roving = props.tabs.some((tab) => tab.id === props.activeTabId)
    ? props.activeTabId
    : props.tabs[0]?.id;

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
    <div className="side-panel-bar">
      <div
        aria-label="Side panel"
        className="panel-tabs side-panel-bar__tabs"
        onKeyDown={moveWithinTabList}
        ref={strip}
        role="tablist"
      >
        {props.tabs.map((tab) => (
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
          />
        ))}
      </div>
      <SidePanelAddMenu {...props.add} />
      {props.trailing}
    </div>
  );
}

const PRIMARY_EMPTY_TOOLS: ReadonlyArray<RightUtilityDockSurfaceId> = [
  "browser",
  "terminal",
  "files",
  "review",
  "pull-requests",
  "side-chat",
];

/**
 * Shown inside the side panel when it is open with no tool tabs yet: a quiet,
 * centred launcher offering the thread's available tools directly (and
 * answering their single-letter shortcut keys) instead of duplicating the
 * floating Environment card inside the side panel.
 */
export function SidePanelEmptyPicker(props: SidePanelAddMenuProps) {
  const groups = groupDockTools(props.tools);
  const allTools = groups.flatMap((group) => group.surfaces);
  const primarySet = new Set<RightUtilityDockSurfaceId>(PRIMARY_EMPTY_TOOLS);
  const primary = PRIMARY_EMPTY_TOOLS.flatMap((id) => allTools.filter((tool) => tool.id === id));
  const secondary = allTools.filter((tool) => !primarySet.has(tool.id));
  const references = props.references ?? [];
  if (primary.length === 0 && secondary.length === 0 && references.length === 0) return null;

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

  function renderToolRow(tool: DockToolButton) {
    const key = ADD_KEYS[tool.id];
    const disabled = tool.disabledReason !== undefined;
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
        className="side-panel-empty__item"
        key={tool.id}
        onClick={() => choose(tool)}
        type="button"
        variant="ghost"
      >
        <DockToolIcon surface={tool.id} />
        <span className="side-panel-empty__label">{tool.label}</span>
        {key === undefined ? null : <OctantKbd decorative>{key}</OctantKbd>}
      </OctantButton>
    );
  }

  return (
    <div aria-label="Open a tool" className="side-panel-empty" onKeyDown={onKeyDown} role="region">
      <div className="side-panel-empty__menu">
        <h2 className="side-panel-empty__title">Open a tool</h2>
        {primary.length === 0 ? null : (
          <div className="side-panel-empty__list">{primary.map(renderToolRow)}</div>
        )}
        {secondary.length === 0 ? null : (
          <>
            {primary.length === 0 ? null : (
              <div aria-hidden="true" className="side-panel-empty__divider" />
            )}
            <div className="side-panel-empty__list">{secondary.map(renderToolRow)}</div>
          </>
        )}
        {references.length === 0 ? null : (
          <>
            <div aria-hidden="true" className="side-panel-empty__divider" />
            <p className="side-panel-empty__section-label">Relevant to this thread</p>
            <div className="side-panel-empty__list">
              {references.map((reference) => (
                <OctantButton
                  className="side-panel-empty__item"
                  key={reference.id}
                  onClick={reference.onOpen}
                  type="button"
                  variant="ghost"
                >
                  <GitPullRequest aria-hidden="true" size={16} />
                  <span className="side-panel-empty__label">{reference.label}</span>
                </OctantButton>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SidePanelTab(props: {
  readonly entry: SidePanelTabEntry;
  readonly selected: boolean;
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
  return (
    <OctantContextMenuRoot>
      <OctantContextMenuTrigger
        className="content-tab panel-tab side-panel-tab window-no-drag"
        data-drop={props.dropSide}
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
        <OctantButton
          aria-selected={props.selected}
          className="content-tab__select border-0 bg-transparent text-inherit hover:bg-transparent active:bg-transparent focus-visible:bg-transparent aria-expanded:bg-transparent data-active:bg-transparent data-active:text-inherit window-no-drag"
          data-panel-tab={entry.id}
          onClick={props.onSelect}
          onKeyDown={onKeyDown}
          role="tab"
          size="sm"
          tabIndex={props.roving ? 0 : -1}
          title={entry.label}
          type="button"
          variant="ghost"
        >
          {props.draggable ? (
            <i aria-hidden="true" className="content-tab__glyph">
              <span className="content-tab__icon">{entry.icon}</span>
              <GripVertical aria-hidden="true" className="content-tab__grip" size={16} />
            </i>
          ) : (
            entry.icon
          )}
          <span className="content-tab__label">{entry.label}</span>
          {entry.busy === undefined ? null : (
            <span aria-label={entry.busy} className="content-tab__busy" role="img" />
          )}
        </OctantButton>
        <OctantIconButton
          className="content-tab__close text-muted-foreground window-no-drag"
          label={`Close ${entry.label}`}
          onClick={props.onClose}
        >
          <X aria-hidden="true" size={12} />
        </OctantIconButton>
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

/**
 * The + at the bar's end: every tool, grouped as the overview groups them,
 * then the pull requests the thread is about. While it is open a single
 * letter chooses one of the tools reached for most.
 */
export function SidePanelAddMenu(props: SidePanelAddMenuProps) {
  const [open, setOpen] = useState(false);
  const groups = groupDockTools(props.tools);
  const references = props.references ?? [];
  if (groups.length === 0 && references.length === 0) return null;
  const label = "Open a tool";
  function choose(tool: DockToolButton) {
    if (tool.disabledReason !== undefined) return;
    setOpen(false);
    props.onChoose(tool.id);
  }
  return (
    <OctantMenuRoot onOpenChange={setOpen} open={open}>
      <OctantTooltip label={label}>
        <OctantMenuTrigger
          render={
            <IconButton
              className="side-panel-bar__add window-no-drag"
              icon={Plus}
              label={label}
              title=""
              type="button"
            />
          }
        />
      </OctantTooltip>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end">
          <OctantMenuPopup
            aria-label={label}
            onKeyDown={(event) => {
              if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
              const key = event.key.toUpperCase();
              const tool = props.tools.find((candidate) => ADD_KEYS[candidate.id] === key);
              if (tool === undefined) return;
              // The letter is the tool's, not the menu's type-to-find. The
              // menu's own handler runs after this one on the same element, so
              // stopping the event did not stop it: T moved to the first item
              // starting with T even where Terminal could not open.
              event.preventDefault();
              event.preventBaseUIHandler();
              choose(tool);
            }}
          >
            {groups.map((group, index) => (
              <Fragment key={group.label}>
                {index === 0 ? null : <OctantMenuSeparator />}
                <OctantMenuGroup aria-label={group.label} className="dock-utility-launcher__group">
                  {groups.length > 1 && !(index === 0 && group.label === "Core tools") ? (
                    <OctantMenuGroupLabel>{group.label}</OctantMenuGroupLabel>
                  ) : null}
                  {group.surfaces.map((tool) => {
                    const key = ADD_KEYS[tool.id];
                    return (
                      <OctantMenuItem
                        {...(tool.disabledReason === undefined
                          ? tool.open || tool.pressed
                            ? { "aria-description": "Open" }
                            : {}
                          : {
                              "aria-description": tool.disabledReason,
                              disabled: true,
                              title: tool.disabledReason,
                            })}
                        {...(key === undefined ? {} : { "aria-keyshortcuts": key })}
                        className="workspace-disclosure__action window-no-drag"
                        key={tool.id}
                        label={tool.label}
                        onClick={() => choose(tool)}
                      >
                        <DockToolIcon surface={tool.id} />
                        <span className="side-panel-add__label">{tool.label}</span>
                        {key === undefined ? null : (
                          <OctantKbd decorative form="bare">
                            {key}
                          </OctantKbd>
                        )}
                      </OctantMenuItem>
                    );
                  })}
                </OctantMenuGroup>
              </Fragment>
            ))}
            {references.length === 0 ? null : (
              <>
                {groups.length === 0 ? null : <OctantMenuSeparator />}
                <OctantMenuGroup aria-label="Relevant to this thread">
                  <OctantMenuGroupLabel>Relevant to this thread</OctantMenuGroupLabel>
                  {references.map((reference) => (
                    <OctantMenuItem
                      className="workspace-disclosure__action window-no-drag"
                      key={reference.id}
                      onClick={() => {
                        setOpen(false);
                        reference.onOpen();
                      }}
                    >
                      <GitPullRequest aria-hidden="true" size={16} />
                      <span className="dock-utility-launcher__reference">
                        <span>{reference.label}</span>
                        {reference.detail === undefined ? null : (
                          <span className="dock-utility-launcher__reference-detail">
                            {reference.detail}
                          </span>
                        )}
                      </span>
                    </OctantMenuItem>
                  ))}
                </OctantMenuGroup>
              </>
            )}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}
