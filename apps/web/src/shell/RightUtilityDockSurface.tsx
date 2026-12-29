import { ToolUnavailable, toolCannotOpen } from "./ToolUnavailable";
import { dockTerminalTabKey } from "../dockModules/workspaceDockTab";
import {
  runningProgramMarkLabel,
  terminalTabLabel,
  DockTerminalProgramKeyContext,
  useRunningPrograms,
} from "../checkout/terminalRunningPrograms";
import type { OctantMenuItem } from "../ui/base/OctantMenu";
import { ChevronLeft, X } from "../ui/icons";
import { useSidebarDrawerViewport } from "./useShellPresentation";
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { BrowserPagesContext } from "./browserPages";
import { DockToolIcon } from "./dockToolIcons";
import { environmentApart } from "./dockEnvironmentCard";
import { FloatingEnvironment, type EnvironmentStand } from "./FloatingEnvironment";
import { IconButton } from "./IconButton";
import type { PageIconState } from "./PageFavicon";
import {
  browserPageOf,
  showUtilityTabBeside,
  shownPagePair,
  shownUtilityTabIds,
  type DockSplit,
  type ThreadUtilityDockState,
} from "./rightUtilityDockSelection";
import {
  type RightUtilityDockResolution,
  type RightUtilityDockSurfaceDescriptor,
  type RightUtilityDockSurfaceId,
  type RightUtilityDockTabDescriptor,
} from "./rightUtilityDockModel";
import { SidePanelWindowToggles } from "./PaneDockTools";
import { SidePanelPanes, type SidePanelPaneContent } from "./SidePanelPanes";
import { useDockToolStates, type DockLiveThread } from "./useDockToolStates";
import {
  SidePanelEmptyPicker,
  SidePanelTabBar,
  type SidePanelAddMenuProps,
} from "./SidePanelTabBar";

/**
 * How long New page's request for the keyboard stands. The page it opens
 * mounts within the press, so this only has to outlast a slow commit.
 */
const NEW_PAGE_KEYBOARD_MS = 500;
/** A tool's field a person types into; a box or a choice is not one. */
const FIRST_TOOL_FIELD =
  "input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([disabled]), textarea:not([disabled])";
/** A tool's field may arrive after the tool: a Terminal attaches first. */
const TOOL_FIELD_WAITS_MS = [0, 100, 400, 1200] as const;

/** What the side panel does with its tabs beyond choosing and closing one. */
export interface DockPanelControls {
  /** Two tabs side by side; absent, the tab in front is shown alone. */
  readonly split?: DockSplit;
  /** Two of the Browser's pages side by side while the Browser has the panel to itself. */
  readonly pagePair?: DockSplit;
  /** The Browser page that comes back when the Browser's tab is chosen again. */
  readonly browserPage?: string;
  /** A narrow window presents tools one at a time in a sheet. */
  readonly narrow: boolean;
  /** The panel's toggle asked for it, so it draws its bar beside Environment's card alone. */
  readonly asked?: boolean;
  /**
   * The person hid the panel and then opened Environment: the card shows
   * alone and the panel draws nothing, though it holds tools.
   */
  readonly held?: boolean;
  /** Each pane answers for its own tool: one unavailable tool never takes the others away. */
  readonly resolveSurface: (surface: RightUtilityDockSurfaceId) => RightUtilityDockResolution;
  /** Takes a bar entry next to another one; the Browser's pages move as one entry. */
  readonly onMoveTab: (tabId: string, neighbourId: string, after: boolean) => void;
  /** Splits the panel and shows the tab on the side not in front. */
  readonly onShowBeside: (tabId: string) => void;
  readonly onShowAlone: (tabId: string) => void;
  /** Shows a page beside the Browser's page in front; with none, that page alone again. */
  readonly onPagesSideBySide: (besideId: string | undefined) => void;
  readonly onResizeSplit: (share: number) => void;
  /** The tools the bottom panel can hold; a tab of one of them offers to move there. */
  readonly bottomSurfaces?: ReadonlyArray<RightUtilityDockSurfaceId>;
  /** Moves a tool to the bottom panel, as choosing it there does. */
  readonly onMoveToBottom?: (surface: RightUtilityDockSurfaceId) => void;
  /** Minimizes the Browser from the side panel into the thread's live picture-in-picture card. */
  readonly onMinimizeBrowser?: () => void;
  /** The + at the end of the tab bar. */
  readonly add: SidePanelAddMenuProps;
  /** The panel's thread, for the live word beside a tool in the lists that open one. */
  readonly thread?: DockLiveThread;
}

export interface RightUtilityDockSurfaceProps {
  readonly activeTabId?: string;
  readonly agents?: ReactNode;
  readonly browser?: ReactNode;
  readonly review?: ReactNode;
  readonly closeButtonRef?: Ref<HTMLButtonElement>;
  readonly delivery?: ReactNode;
  readonly document?: ReactNode;
  readonly environment?: ReactNode;
  readonly files?: ReactNode;
  readonly iosSimulator?: ReactNode;
  readonly androidEmulator?: ReactNode;
  readonly desktop?: ReactNode;
  readonly debug?: ReactNode;
  readonly vitals?: ReactNode;
  readonly artifacts?: ReactNode;
  readonly tasks?: ReactNode;
  readonly decisions?: ReactNode;
  readonly onClose?: () => void;
  readonly onCloseTab: (tabId: string) => void;
  /** A Browser page's icon, and whether it is the dimmed icon a sleeping tab kept. */
  readonly pageIcon?: (tabId: string) => PageIconState | undefined;
  /** What a Browser page shows: its title, else its host; absent before a page loads. */
  readonly pageTitle?: (tabId: string) => string | undefined;
  /** Whether an agent is using a Browser page now. */
  readonly pageUsedByAgent?: (tabId: string) => boolean;
  readonly onSelectSurface: (tabId: string) => void;
  readonly plan?: ReactNode;
  readonly resolution: RightUtilityDockResolution;
  readonly navigator?: ReactNode;
  readonly sideChat?: ReactNode;
  readonly renderTab?: (tab: RightUtilityDockTabDescriptor) => ReactNode;
  readonly tabs: ReadonlyArray<RightUtilityDockSurfaceDescriptor | RightUtilityDockTabDescriptor>;
  readonly terminal?: ReactNode;
  readonly tests?: ReactNode;
  readonly panel: DockPanelControls;
  /**
   * Whether the window holds the two sides of a split. Where it does not, no
   * tab is offered a place beside another.
   */
  readonly splitFits?: boolean;
}

/** The panel owns Environment's content even when it stands in the thread pane. */
export function RightUtilityDockSurface(props: RightUtilityDockSurfaceProps) {
  const runningPrograms = useRunningPrograms();
  const programKey =
    useContext(DockTerminalProgramKeyContext) ??
    ((tabId: string) => dockTerminalTabKey(tabId, undefined));
  const panel = props.panel;
  const narrow = panel.narrow;
  const root = useRef<HTMLDivElement>(null);
  const toolPanel = useRef<HTMLElement>(null);
  const surfaceOf = (tab: RightUtilityDockSurfaceDescriptor | RightUtilityDockTabDescriptor) =>
    dockTabSurface(tab).id;
  const state: ThreadUtilityDockState = {
    tabs: props.tabs.map((tab) => ({ id: tab.id, surface: surfaceOf(tab) })),
    ...(props.activeTabId === undefined ? {} : { active: props.activeTabId }),
    ...(panel.split === undefined ? {} : { split: panel.split }),
    ...(panel.pagePair === undefined ? {} : { pagePair: panel.pagePair }),
    ...(panel.browserPage === undefined ? {} : { browserPage: panel.browserPage }),
  };
  const environmentTab = props.tabs.find((tab) => surfaceOf(tab) === "environment");
  // Environment can stand in this panel's column, under its bar. Then no tool
  // is in view, so no tab reads as the open one.
  const [environmentStand, setEnvironmentStand] = useState<EnvironmentStand>("apart");
  const onStand = useCallback((stand: EnvironmentStand) => setEnvironmentStand(stand), []);
  const inspecting = environmentTab !== undefined && environmentStand !== "apart";
  /** Asking for a tool Environment stands over closes Environment, so the tool can be seen. */
  function takeColumnBack() {
    if (environmentTab !== undefined && environmentStand === "covering") {
      props.onCloseTab(environmentTab.id);
    }
  }
  function selectTab(tabId: string) {
    takeColumnBack();
    props.onSelectSurface(tabId);
  }
  const toolTabs = props.tabs.filter((tab) => tab !== environmentTab);
  // The Browser is one tab of the bar however many pages it holds: it stands at
  // its first page's place and answers to the page that comes back with it.
  const browserPageId = browserPageOf(state);
  const pageTabs = toolTabs.filter((tab) => surfaceOf(tab) === "browser");
  // A restored panel can contain several unstarted pages. Keep their stored
  // identities intact and present one start page, preferring the one in front.
  // A real page can call itself "New tab", so only an absent report is blank.
  const pages = pageTabs.map((page) => ({ id: page.id, title: props.pageTitle?.(page.id) }));
  const blanks = pages.filter((page) => page.title === undefined);
  const blank = blanks.find((page) => page.id === browserPageId) ?? blanks[0];
  function chooseTool(surface: RightUtilityDockSurfaceId) {
    takeColumnBack();
    if (surface === "browser" && blank !== undefined) {
      const tool = panel.add.tools.find((entry) => entry.id === surface);
      if (
        tool === undefined ||
        tool.press.kind === "refused" ||
        tool.disabledReason !== undefined ||
        refused(surface)
      )
        return;
      props.onSelectSurface(blank.id);
      return;
    }
    panel.add.onChoose(surface);
  }
  const barTabs = toolTabs.filter((tab) => surfaceOf(tab) !== "browser" || tab === pageTabs[0]);
  /** The bar entry's id: the Browser's is the page that stands for it. */
  const entryId = (tab: (typeof barTabs)[number]) =>
    surfaceOf(tab) === "browser" ? (browserPageId ?? tab.id) : tab.id;
  const keyboardInPageRow = useRef(false);
  // New page hands the keyboard to the address of the page it opens, whose
  // pane reads the request as it mounts. A press that opened nothing lets the
  // request lapse, so a start page shown later takes no keyboard unasked.
  const keyboardInPageAddress = useRef(false);
  const addressRequest = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(addressRequest.current), []);
  function askForAddressKeyboard() {
    keyboardInPageAddress.current = true;
    clearTimeout(addressRequest.current);
    addressRequest.current = setTimeout(() => {
      keyboardInPageAddress.current = false;
    }, NEW_PAGE_KEYBOARD_MS);
  }
  function newPage() {
    askForAddressKeyboard();
    chooseTool("browser");
  }
  const displayed = environmentApart(state);
  const front = displayed.active;
  const shown =
    narrow && environmentTab === undefined
      ? front === undefined
        ? []
        : [front]
      : shownUtilityTabIds(displayed).filter((id) => id !== environmentTab?.id);
  const pagePair = shown.length === 2 ? shownPagePair(displayed) : undefined;
  const [pageHead, setPageHead] = useState<HTMLElement | null>(null);
  const keyboardInSideBySide = useRef(false);
  // The page after the one in front in the row, else the one before it.
  const listedPages = pages.filter((page) => page.title !== undefined || page === blank);
  const frontPage = listedPages.findIndex((page) => page.id === front);
  const nextPage = listedPages[frontPage + 1] ?? listedPages[frontPage - 1];
  const pagesSideBySide =
    pagePair !== undefined
      ? () => panel.onPagesSideBySide(undefined)
      : narrow ||
          props.splitFits === false ||
          panel.split !== undefined ||
          frontPage < 0 ||
          nextPage === undefined
        ? undefined
        : () => panel.onPagesSideBySide(nextPage.id);
  const live = useDockToolStates(panel.thread, shown.length === 0 && !inspecting);
  const phone = useSidebarDrawerViewport();
  // Closing the tab that held the keyboard hands it to the tab now in front,
  // else to the + so the keyboard keeps its place in the bar.
  const [refocus, setRefocus] = useState(0);
  useEffect(() => {
    if (refocus === 0) return;
    const take = () => {
      const current = document.activeElement;
      if (current !== null && current !== document.body) return;
      (
        root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
        root.current?.querySelector<HTMLElement>(".side-panel-bar__add") ??
        document.querySelector<HTMLElement>('[data-dock-opener="true"]')
      )?.focus();
    };
    const timers = [0, 60].map((delay) => setTimeout(take, delay));
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [refocus]);

  // A tool chosen from the list or the + menu takes the keyboard: the Browser
  // in its address, any other in its first field, else the tool itself. The
  // list leaves with the keyboard, and the menu hands it back to the +.
  const [entered, setEntered] = useState(0);
  useEffect(() => {
    if (entered === 0) return;
    const take = () => {
      const current = document.activeElement;
      const tool = toolPanel.current;
      // Anywhere else, the person has moved on.
      const add = root.current?.querySelector(".side-panel-bar__add");
      if (current !== null && current !== document.body && current !== tool && current !== add)
        return;
      (tool?.querySelector<HTMLElement>(FIRST_TOOL_FIELD) ?? tool)?.focus();
    };
    const timers = TOOL_FIELD_WAITS_MS.map((delay) => setTimeout(take, delay));
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [entered]);
  function chooseAndEnter(surface: RightUtilityDockSurfaceId) {
    if (surface === "browser") askForAddressKeyboard();
    else setEntered((n) => n + 1);
    chooseTool(surface);
  }

  function closeTab(tabId: string) {
    if (root.current?.contains(document.activeElement) === true) setRefocus((n) => n + 1);
    props.onCloseTab(tabId);
  }
  /** Closing the Browser's tab closes every page at once, with no question. */
  function closeEntry(entry: string) {
    const browser = pageTabs.some((tab) => tab.id === entry);
    if (!browser) {
      closeTab(entry);
      return;
    }
    if (root.current?.contains(document.activeElement) === true) setRefocus((n) => n + 1);
    for (const page of pageTabs) props.onCloseTab(page.id);
  }
  /** Takes a tab next to another tab of the bar, before or after it. */
  function moveNextTo(tabId: string, neighbourId: string, after: boolean) {
    panel.onMoveTab(tabId, neighbourId, after);
  }
  /** A bar entry's name: the Browser is "Browser", not the page it shows. */
  function labelOf(tab: RightUtilityDockSurfaceDescriptor | RightUtilityDockTabDescriptor) {
    if (surfaceOf(tab) === "terminal") return terminalTabLabel(tab.label, programOf(tab.id));
    // However many pages it holds, the Browser's one tab is named for the tool.
    return surfaceOf(tab) === "browser" ? dockTabSurface(tab).label : tab.label;
  }
  /** What a Browser page shows: its title, else its host. */
  function pageLabelOf(tabId: string): string {
    return pages.find((page) => page.id === tabId)?.title ?? "New tab";
  }
  function programOf(tabId: string): string | undefined {
    return runningPrograms.get(programKey(tabId));
  }
  function menuFor(tabId: string): ReadonlyArray<OctantMenuItem> {
    const index = barTabs.findIndex((tab) => entryId(tab) === tabId);
    const tab = barTabs[index];
    if (tab === undefined) return [];
    const surface = surfaceOf(tab);
    const items: OctantMenuItem[] = [];
    if (!narrow && props.splitFits !== false && showUtilityTabBeside(state, tabId) !== state) {
      items.push({ value: "beside", label: "Open to the side" });
    }
    if (!narrow && panel.split !== undefined && shown.includes(tabId)) {
      items.push({ value: "alone", label: "Show alone" });
    }
    // Only the tool's own first tab moves: the bottom panel holds one of each
    // tool, so from a second Terminal the move would open another shell below
    // and close the first one here. The Browser stays: closing its tab here
    // ends the thread's session, and a move must not end what it moves.
    if (
      !narrow &&
      tab.id === surface &&
      surface !== "browser" &&
      panel.onMoveToBottom !== undefined &&
      (panel.bottomSurfaces ?? []).includes(surface)
    ) {
      items.push({ value: "to-bottom", label: "Move to bottom panel" });
    }
    if (surface === "browser" && panel.onMinimizeBrowser !== undefined) {
      items.push({ value: "minimize", label: "Minimize to picture-in-picture" });
    }
    if (index > 0) items.push({ value: "left", label: "Move tab left" });
    if (index < barTabs.length - 1) items.push({ value: "right", label: "Move tab right" });
    items.push({ value: "close", label: `Close ${labelOf(tab)}` });
    return items;
  }
  function runMenu(tabId: string, value: string) {
    const index = barTabs.findIndex((tab) => entryId(tab) === tabId);
    const tab = barTabs[index];
    if (tab === undefined) return;
    if (value === "beside" || value === "alone") takeColumnBack();
    if (value === "beside") panel.onShowBeside(tabId);
    else if (value === "alone") panel.onShowAlone(tabId);
    else if (value === "to-bottom") panel.onMoveToBottom?.(surfaceOf(tab));
    else if (value === "minimize") panel.onMinimizeBrowser?.();
    else if (value === "close") closeEntry(tabId);
    else if (value === "left") {
      const neighbour = barTabs[index - 1];
      if (neighbour !== undefined) moveNextTo(tabId, entryId(neighbour), false);
    } else if (value === "right") {
      const neighbour = barTabs[index + 1];
      if (neighbour !== undefined) moveNextTo(tabId, entryId(neighbour), true);
    }
  }

  const contents: Readonly<Partial<Record<RightUtilityDockSurfaceId, ReactNode>>> = {
    agents: props.agents,
    browser: props.browser,
    review: props.review,
    delivery: props.delivery,
    document: props.document,
    environment: props.environment,
    files: props.files,
    "ios-simulator": props.iosSimulator,
    "android-emulator": props.androidEmulator,
    desktop: props.desktop,
    debug: props.debug,
    vitals: props.vitals,
    artifacts: props.artifacts,
    tasks: props.tasks,
    decisions: props.decisions,
    plan: props.plan,
    navigator: props.navigator,
    "side-chat": props.sideChat,
    terminal: props.terminal,
    tests: props.tests,
  };
  /**
   * A pane answers for its own tool, and the panel's answer for the tool in
   * front stands too: a pane that holds no thread never shows the tool the
   * previous thread had open.
   */
  function refused(tool: RightUtilityDockSurfaceId): boolean {
    if (panel.resolveSurface(tool).kind !== "surface") return true;
    return props.resolution.kind === "unavailable" && props.resolution.surface.id === tool;
  }
  function toolBody(tab: RightUtilityDockSurfaceDescriptor | RightUtilityDockTabDescriptor) {
    const tool = dockTabSurface(tab);
    if (refused(tool.id)) {
      return (
        <ToolUnavailable
          reason="Select a thread to use this tool."
          title={toolCannotOpen(tool.id)}
          tool={tool.id}
        />
      );
    }
    return props.renderTab?.(dockTabDescriptor(tab)) ?? contents[tool.id];
  }
  function renderPane(tabId: string): SidePanelPaneContent | undefined {
    const tab = props.tabs.find((candidate) => candidate.id === tabId);
    if (tab === undefined) return undefined;
    const tool = dockTabSurface(tab);
    const body = toolBody(tab);
    return {
      // Each Browser page and each Terminal has a pane of its own, keyed by its
      // tab: choosing another page shows that page's own pane.
      key: tab.id,
      label: tool.id === "browser" ? pageLabelOf(tab.id) : labelOf(tab),
      surface: tool.id,
      bodyClassName: "right-utility-dock__tool",
      inset: tool.id === "plan" || tool.id === "delivery" || tool.id === "agents",
      state: refused(tool.id),
      children:
        tool.id === "browser" ? (
          <BrowserPagesContext.Provider
            value={{
              pages: listedPages.map((page) => ({
                id: page.id,
                title: page.title ?? "New tab",
                icon: props.pageIcon?.(page.id),
                agent: props.pageUsedByAgent?.(page.id),
              })),
              startPage: blank?.id,
              front: tab.id,
              onSelect: props.onSelectSurface,
              onClose: closeTab,
              onNew: newPage,
              ...(pagePair === undefined
                ? {}
                : {
                    pair: {
                      beside: tab.id === pagePair.start ? pagePair.end : pagePair.start,
                      inFront: tab.id === front,
                      head: pageHead,
                    },
                  }),
              onSideBySide: pagesSideBySide,
              keyboardInSideBySide,
              keyboardInRow: keyboardInPageRow,
              keyboardInAddress: keyboardInPageAddress,
            }}
          >
            {body}
          </BrowserPagesContext.Provider>
        ) : (
          body
        ),
    };
  }

  const card =
    environmentTab === undefined ? null : (
      // Keyed: it stands first or last of its siblings by where it is drawn.
      <FloatingEnvironment
        key="environment"
        onStand={onStand}
        tools={
          narrow || panel.held || (barTabs.length === 0 && !panel.asked)
            ? undefined
            : barTabs.length === 0
              ? "empty"
              : "busy"
        }
        onClose={() => {
          props.onCloseTab(environmentTab.id);
          handKeyboardToEnvironmentButton();
        }}
      >
        {toolBody(environmentTab)}
      </FloatingEnvironment>
    );
  // Only the card is open, or the panel is held back behind it: the panel has
  // no bar and no width, and draws nothing of its own, until its toggle asks
  // for it.
  if (
    environmentTab !== undefined &&
    (panel.held === true || (barTabs.length === 0 && panel.asked !== true))
  ) {
    return (
      <div className="right-utility-dock__surface" data-dock-surface="environment" ref={root}>
        {card}
      </div>
    );
  }
  const frontSurface = toolTabs.find((tab) => tab.id === front);
  const toggles = <SidePanelWindowToggles />;
  // Over the whole width of a phone the sheet is a page to go back from.
  const close =
    props.onClose === undefined ? null : (
      <IconButton
        className="side-panel-bar__close window-no-drag"
        icon={phone ? ChevronLeft : X}
        label={phone ? "Back to thread" : "Close side panel"}
        onClick={props.onClose}
        ref={props.closeButtonRef}
      />
    );
  return (
    <div
      className="right-utility-dock__surface"
      data-dock-surface={frontSurface === undefined ? "empty" : surfaceOf(frontSurface)}
      ref={root}
    >
      <SidePanelTabBar
        activeTabId={inspecting ? undefined : front}
        shownTabIds={inspecting ? [] : shown}
        add={{ ...panel.add, states: live.states, onChoose: chooseAndEnter }}
        menuFor={menuFor}
        onClose={closeEntry}
        onMenu={runMenu}
        {...(narrow
          ? {}
          : {
              onMove: (tabId: string, neighbourId: string, after: boolean) =>
                moveNextTo(tabId, neighbourId, after),
            })}
        onSelect={selectTab}
        sheet={narrow}
        tabs={barTabs.map((tab) => {
          const surface = surfaceOf(tab);
          return {
            id: entryId(tab),
            ...(surface === "browser" ? { stableKey: "browser-entry" } : {}),
            surface,
            label: labelOf(tab),
            ...(surface === "terminal" && programOf(tab.id) !== undefined
              ? { busy: runningProgramMarkLabel(labelOf(tab)) }
              : {}),
            icon: <DockToolIcon surface={surface} />,
          };
        })}
        {...(phone && close !== null ? { leading: close } : { trailing: close ?? toggles })}
      />
      <div className="dock-body right-utility-dock__content">
        {shown.length === 0 ? (
          <SidePanelEmptyPicker
            {...panel.add}
            onChoose={chooseAndEnter}
            references={live.pullRequests}
            states={live.states}
          />
        ) : (
          <SidePanelPanes
            focusedTabId={front}
            onFocusPane={props.onSelectSurface}
            onResizeSplit={panel.onResizeSplit}
            panelRef={toolPanel}
            renderPane={renderPane}
            headRef={pagePair === undefined ? undefined : setPageHead}
            share={(panel.split ?? pagePair)?.share ?? 0.5}
            shownTabIds={shown}
          />
        )}
      </div>
      {card}
    </div>
  );
}

/**
 * Closing the card leaves the keyboard on the Environment button in the
 * thread's header, the one the person pressed to open it, in the focused pane.
 * The card unmounts with the control that held the focus, and the panel itself
 * may go with it, so this does not wait on the panel's own refocus.
 */
function handKeyboardToEnvironmentButton(): void {
  // The timers must outlive the panel, which may unmount with the card, so
  // they cannot be cleared on unmount. Where the page itself is gone first,
  // as when a test file ends inside the 60ms, there is nothing to focus: the
  // later timer once threw "document is not defined" and failed a CI run.
  const take = () => {
    if (typeof document === "undefined") return;
    const button =
      document.querySelector<HTMLElement>(
        '.workspace-pane[data-active="true"] [data-dock-tool="environment"]',
      ) ?? document.querySelector<HTMLElement>('[data-dock-tool="environment"]');
    const current = document.activeElement;
    if (button?.isConnected === true && (current === null || current === document.body)) {
      button.focus();
    }
  };
  setTimeout(take, 0);
  setTimeout(take, 60);
}

function dockTabSurface(
  tab: RightUtilityDockSurfaceDescriptor | RightUtilityDockTabDescriptor,
): RightUtilityDockSurfaceDescriptor {
  return "surface" in tab ? tab.surface : tab;
}

function dockTabDescriptor(
  tab: RightUtilityDockSurfaceDescriptor | RightUtilityDockTabDescriptor,
): RightUtilityDockTabDescriptor {
  if ("surface" in tab) return tab;
  return { id: tab.id, label: tab.label, surface: tab };
}
