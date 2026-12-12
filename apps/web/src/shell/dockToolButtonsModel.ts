import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

/**
 * The tools that get a button of their own, left to right: Environment's at the
 * end of the thread's header while it is a card, the rest at the sheet's corner.
 */
export const DOCK_TOOL_BUTTON_ORDER: ReadonlyArray<RightUtilityDockSurfaceId> = [
  "environment",
  "terminal",
  "review",
  "browser",
  "files",
];

/** What pressing a tool's button does; the panel's own actions carry it out. */
export type DockToolPress =
  /** The tool is already shown in a hidden (or reader-hidden) panel: bring the panel back. */
  | { readonly kind: "open-dock" }
  /** The tool is shown in the bottom panel while a reader hides it: leave the reader. */
  | { readonly kind: "reveal" }
  /** Environment, over the thread: the card opens and no tab changes. */
  | { readonly kind: "open-section" }
  /** The tool has no tab yet: it opens as a tab in front. */
  | { readonly kind: "open" }
  /** The tool's tab is open but not on screen: it comes to the front. */
  | { readonly kind: "select"; readonly tabId: string }
  | { readonly kind: "close"; readonly tabIds: ReadonlyArray<string> }
  | { readonly kind: "close-bottom" }
  /** The bottom panel holds the tool behind its active one: show it there. */
  | { readonly kind: "select-bottom" }
  | { readonly kind: "refused" };

/** One row of a tool button's context menu. */
export interface DockToolMenuItem {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

export interface DockToolButton {
  readonly id: RightUtilityDockSurfaceId;
  readonly label: string;
  /** Shown, and the place that shows it is on screen. */
  readonly pressed: boolean;
  /** Open in the panel but not on screen in it. */
  readonly open: boolean;
  /** Why pressing does nothing; absent when it does something. */
  readonly disabledReason?: string;
  readonly press: DockToolPress;
  /**
   * The open tab the tool stands for: the one shown, else the one in front,
   * else its last tab. Absent while the tool has no tab in the panel.
   */
  readonly tabId?: string;
  /** Every open tab of the tool (a Browser's pages, a second shell). */
  readonly tabIds: ReadonlyArray<string>;
  /** What the button's context menu offers, in order; empty means no menu. */
  readonly menu: ReadonlyArray<DockToolMenuItem>;
}

export interface DockToolButtonsModel {
  /** The selected tool in the visible side panel. A split can show two pressed buttons. */
  readonly activeTool?: RightUtilityDockSurfaceId | undefined;
  /** The tools with a button of their own, in the row's order. */
  readonly buttons: ReadonlyArray<DockToolButton>;
  /** Every other tool the thread can use, in catalogue order, for the More menu. */
  readonly more: ReadonlyArray<DockToolButton>;
  /**
   * Environment while it is a card over the thread: the thread's own button at
   * the end of its header, apart from the row. In the row it stood at the
   * sheet's corner, over the dock once a tool was open, and its card floated
   * over the tool rather than over the thread it describes (maintainer
   * request, 2026-12-05). In a narrow window's drawer it is one of the row's.
   */
  readonly environment?: DockToolButton;
}

export const NO_DOCK_TOOL_BUTTONS: DockToolButtonsModel = { buttons: [], more: [] };

/** Every tool button the model describes, wherever it stands. */
export function allDockToolButtons(model: DockToolButtonsModel): ReadonlyArray<DockToolButton> {
  return [
    ...(model.environment === undefined ? [] : [model.environment]),
    ...model.buttons,
    ...model.more,
  ];
}

export interface DockToolButtonsInput {
  /** Tools this thread can use now, in catalogue order. */
  readonly surfaces: ReadonlyArray<{
    readonly id: RightUtilityDockSurfaceId;
    readonly label: string;
  }>;
  /** Listed tools that cannot be pressed now, by tool, with the reason a tooltip gives. */
  readonly unavailable?: Readonly<Partial<Record<RightUtilityDockSurfaceId, string>>>;
  /** The dock's open tabs as the person sees them. */
  readonly tabs: ReadonlyArray<{
    readonly id: string;
    readonly surface: RightUtilityDockSurfaceId;
  }>;
  readonly shownTabIds: ReadonlyArray<string>;
  readonly activeTabId?: string | undefined;
  /** The dock is open for this thread, even if a reader is hiding it. */
  readonly dockOpen: boolean;
  /** The panel is the narrow window's sheet, which holds Environment as a tab. */
  readonly narrow?: boolean;
  /** The dock is on screen. */
  readonly dockPresentedOpen: boolean;
  /**
   * The side panel is on screen with its tools. It is not while Environment's
   * card shows alone over a panel the person hid; absent, it follows the dock.
   */
  readonly panelShown?: boolean;
  /** Tools the bottom panel could take, so a shown tool's menu can offer to move there. */
  readonly bottomAccepts?: ReadonlyArray<RightUtilityDockSurfaceId>;
  /** Tools the open bottom panel holds. */
  readonly bottomHeld: ReadonlyArray<RightUtilityDockSurfaceId>;
  readonly bottomPresentedOpen: boolean;
  /** The tool the bottom panel shows; it holds others behind it as tabs. */
  readonly bottomActive?: RightUtilityDockSurfaceId | undefined;
  /**
   * Environment is a card of its own over the thread (every dock but the
   * drawer): its button, apart from the row, opens and closes the card and
   * arranges nothing, since it is never a tile.
   */
  readonly environmentSection?: boolean;
}

function describeButton(
  tool: { readonly id: RightUtilityDockSurfaceId; readonly label: string },
  input: DockToolButtonsInput,
): DockToolButton {
  const tabs = input.tabs.filter((tab) => tab.surface === tool.id);
  const tabIds = tabs.map((tab) => tab.id);
  const narrow = input.narrow === true;
  const shown = tabs.find((tab) => input.shownTabIds.includes(tab.id));
  const tabId =
    shown?.id ??
    (tabIds.includes(input.activeTabId ?? "") ? input.activeTabId : undefined) ??
    tabs.at(-1)?.id;
  const base = {
    id: tool.id,
    label: tool.label,
    tabIds,
    ...(tabId === undefined ? {} : { tabId }),
  };
  if (tool.id === "environment" && input.environmentSection === true && !narrow) {
    const [section] = tabs;
    if (section === undefined) {
      return { ...base, pressed: false, open: false, menu: [], press: { kind: "open-section" } };
    }
    return {
      ...base,
      pressed: input.dockPresentedOpen,
      open: false,
      menu: [{ value: "close", label: `Close ${tool.label}` }],
      press: input.dockPresentedOpen
        ? { kind: "close", tabIds: [section.id] }
        : { kind: "open-dock" },
    };
  }
  const menu = toolMenu(tool, input, tabId, shown !== undefined);
  if (shown !== undefined) {
    const onScreen = input.panelShown ?? input.dockPresentedOpen;
    return {
      ...base,
      pressed: onScreen,
      open: false,
      menu,
      press: onScreen ? { kind: "close", tabIds: [shown.id] } : { kind: "open-dock" },
    };
  }
  if (input.bottomHeld.includes(tool.id)) {
    // The panel shows one of its tools at a time. Only that one is on screen,
    // so only it reads pressed and closes; a tool behind it is open but not
    // shown, and a press brings it to the front.
    if (input.bottomActive !== undefined && input.bottomActive !== tool.id) {
      return { ...base, pressed: false, open: true, menu, press: { kind: "select-bottom" } };
    }
    return {
      ...base,
      pressed: input.bottomPresentedOpen,
      open: false,
      menu,
      press: input.bottomPresentedOpen ? { kind: "close-bottom" } : { kind: "reveal" },
    };
  }
  if (tabId === undefined) {
    return { ...base, pressed: false, open: false, menu, press: { kind: "open" } };
  }
  return { ...base, pressed: false, open: true, menu, press: { kind: "select", tabId } };
}

/**
 * What the tool's button offers on a right click: moving it to the bottom
 * panel and back, a new shell or page for the two repeatable tools, and
 * closing it. What does not apply is left out.
 */
function toolMenu(
  tool: { readonly id: RightUtilityDockSurfaceId; readonly label: string },
  input: DockToolButtonsInput,
  tabId: string | undefined,
  shown: boolean,
): ReadonlyArray<DockToolMenuItem> {
  const items: DockToolMenuItem[] = [];
  const narrow = input.narrow === true;
  // Only the tool's own first tab moves: the panel holds one of each tool, so
  // from a second Terminal the move would open another shell below and close
  // the first one beside, which is not the one the menu was opened on. The
  // Browser is left out: closing its tab beside ends the thread's session, and
  // a move must not end what it moves.
  if (
    tabId === tool.id &&
    tool.id !== "browser" &&
    shown &&
    !narrow &&
    input.bottomAccepts?.includes(tool.id) === true
  ) {
    items.push({ value: "to-bottom", label: "Move to bottom panel" });
  }
  if (!narrow && !shown && input.bottomHeld.includes(tool.id)) {
    items.push({ value: "to-side", label: "Move to the side" });
  }
  if (tool.id === "terminal") items.push({ value: "new", label: "New Terminal" });
  if (tool.id === "browser") items.push({ value: "new", label: "New Browser page" });
  if (tabId !== undefined) items.push({ value: "close", label: `Close ${tool.label}` });
  return items;
}

/**
 * The row of tool buttons at the sheet's corner: which tools have a button, and
 * for each whether it reads pressed, open, or disabled and what pressing does.
 * The same model drives the buttons and the dispatcher, so what a button
 * promises is what a press does.
 */
export function buildDockToolButtons(input: DockToolButtonsInput): DockToolButtonsModel {
  const described = input.surfaces
    // One pull request tab always opens for a named identity, never blank from
    // the launcher buttons or + menu.
    .filter((tool) => tool.id !== "pull-request")
    .map((tool): DockToolButton => {
      const unavailable = input.unavailable?.[tool.id];
      if (unavailable !== undefined) {
        return {
          id: tool.id,
          label: tool.label,
          pressed: false,
          open: false,
          tabIds: [],
          menu: [],
          disabledReason: unavailable,
          press: { kind: "refused" },
        };
      }
      return describeButton(tool, input);
    });
  const dedicated = DOCK_TOOL_BUTTON_ORDER.flatMap((id) => {
    const button = described.find((candidate) => candidate.id === id);
    return button === undefined ? [] : [button];
  });
  const more = described.filter((button) => !DOCK_TOOL_BUTTON_ORDER.includes(button.id));
  const activeTool = described.find(
    (button) => button.pressed && button.tabIds.some((id) => id === input.activeTabId),
  )?.id;
  const environment =
    input.environmentSection === true && input.narrow !== true
      ? dedicated.find((button) => button.id === "environment")
      : undefined;
  if (environment === undefined) return { buttons: dedicated, more, activeTool };
  return {
    activeTool,
    buttons: dedicated.filter((button) => button !== environment),
    more,
    environment,
  };
}
