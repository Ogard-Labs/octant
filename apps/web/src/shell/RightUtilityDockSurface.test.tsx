import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useContext, useEffect, useState } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
} from "./rightUtilityDockModel";
import { BrowserPageRow } from "./BrowserPageRow";
import { BrowserPagesContext } from "./browserPages";
import { RightUtilityDockSurface, type DockPanelControls } from "./RightUtilityDockSurface";
import { allDockToolButtons, buildDockToolButtons } from "./dockToolButtonsModel";
import { withEnvironmentOpen } from "./dockEnvironmentCard";
import {
  addUtilityTabState,
  closeUtilityTabState,
  moveBarEntry,
  openUtilityTabState,
  resizeUtilityTabSplit,
  selectUtilityTabState,
  showPageAlone,
  showPagesSideBySide,
  shownPagePair,
  showUtilityTabAlone,
  showUtilityTabBeside,
  type ThreadUtilityDockState,
} from "./rightUtilityDockSelection";
import { controlsTheWindowTakes, runsTheWindowMisses } from "./topRowDrag.test-support";

const sharedStylesheet = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");
const dockStylesheet = readFileSync(resolve(import.meta.dirname, "../styles/dock.css"), "utf8");
const componentsStylesheet = readFileSync(
  resolve(import.meta.dirname, "../styles/components.css"),
  "utf8",
);
const sheetStylesheet = readFileSync(
  resolve(import.meta.dirname, "../styles/side-panel-sheet.css"),
  "utf8",
);

const ICON =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function surface(id: RightUtilityDockSurfaceId) {
  const found = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`Missing ${id} dock surface.`);
  return found;
}

function ruleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? "";
}

function opened(...ids: ReadonlyArray<RightUtilityDockSurfaceId>): ThreadUtilityDockState {
  let state: ThreadUtilityDockState = { tabs: [] };
  for (const id of ids) state = openUtilityTabState(state, id);
  return state;
}

/** Every tool the + lists, as the app builds them: Environment has its own button. */
function addableTools() {
  const model = buildDockToolButtons({
    surfaces: RIGHT_UTILITY_DOCK_SURFACES.map((tool) => ({ id: tool.id, label: tool.label })),
    unavailable: { "ios-simulator": "Needs Xcode on this Mac" },
    tabs: [],
    shownTabIds: [],
    dockOpen: true,
    dockPresentedOpen: true,
    bottomHeld: [],
    bottomPresentedOpen: false,
    environmentSection: true,
  });
  return allDockToolButtons(model).filter((tool) => tool !== model.environment);
}

const mounts = new Map<string, number>();
afterEach(() => mounts.clear());

function Probe(props: { readonly id: string }) {
  useEffect(() => {
    mounts.set(props.id, (mounts.get(props.id) ?? 0) + 1);
  }, [props.id]);
  return <p>{`Live ${props.id}`}</p>;
}

/** What each Browser pane read as it mounted: whether New page asked for its address. */
const addressAsks: Array<readonly [page: string, asked: boolean]> = [];
afterEach(() => {
  addressAsks.length = 0;
});

function AddressAsk() {
  const pages = useContext(BrowserPagesContext);
  const front = pages?.front;
  const asked = pages?.keyboardInAddress;
  useEffect(() => {
    if (front !== undefined && asked !== undefined) addressAsks.push([front, asked.current]);
  }, [front, asked]);
  return null;
}

/** The side panel on one thread's state, changed only by what the panel asks for. */
function SidePanel(props: {
  readonly initial: ThreadUtilityDockState;
  readonly narrow?: boolean;
  readonly splitFits?: boolean;
  readonly resolveSurface?: DockPanelControls["resolveSurface"];
  readonly pageTitle?: (tabId: string) => string | undefined;
  readonly pageIcon?: (tabId: string) => { readonly src?: string } | undefined;
  readonly bottom?: {
    readonly surfaces: ReadonlyArray<RightUtilityDockSurfaceId>;
    readonly onMove: (surface: RightUtilityDockSurfaceId) => void;
  };
  readonly onChoose?: (surface: RightUtilityDockSurfaceId) => void;
  readonly onClose?: () => void;
  readonly onCloseTabCalled?: (id: string) => void;
  readonly onMinimizeBrowser?: () => void;
  readonly onState?: (
    set: (change: (state: ThreadUtilityDockState) => ThreadUtilityDockState) => void,
  ) => void;
}) {
  const [state, setState] = useState(props.initial);
  props.onState?.(setState);
  const tabs = state.tabs.map((tab) => ({
    id: tab.id,
    label: surface(tab.surface).label,
    surface: surface(tab.surface),
  }));
  const active = state.tabs.find((tab) => tab.id === state.active);
  return (
    <>
      {/* The thread header's Environment button, which opens the card. */}
      <button
        data-dock-tool="environment"
        onClick={() => setState((current) => withEnvironmentOpen(current))}
        type="button"
      >
        Environment
      </button>
      <RightUtilityDockSurface
        {...(state.active === undefined ? {} : { activeTabId: state.active })}
        onCloseTab={(id) => {
          props.onCloseTabCalled?.(id);
          setState((current) => closeUtilityTabState(current, id));
        }}
        onSelectSurface={(id) => setState((current) => selectUtilityTabState(current, id))}
        renderTab={(tab) => (
          <>
            {tab.surface.id === "browser" ? <BrowserPageRow /> : null}
            {tab.surface.id === "browser" ? <AddressAsk /> : null}
            <Probe id={tab.id} />
          </>
        )}
        resolution={
          active === undefined
            ? { kind: "closed", reason: "no-surface" }
            : { kind: "surface", surface: surface(active.surface) }
        }
        tabs={tabs}
        panel={{
          ...(state.split === undefined ? {} : { split: state.split }),
          ...(shownPagePair(state) === undefined ? {} : { pagePair: shownPagePair(state)! }),
          ...(state.browserPage === undefined ? {} : { browserPage: state.browserPage }),
          narrow: props.narrow ?? false,
          resolveSurface:
            props.resolveSurface ?? ((id) => ({ kind: "surface", surface: surface(id) })),
          onMoveTab: (id, neighbourId, after) =>
            setState((current) => moveBarEntry(current, id, neighbourId, after)),
          onShowBeside: (id) => setState((current) => showUtilityTabBeside(current, id)),
          onShowAlone: (id) => setState((current) => showUtilityTabAlone(current, id)),
          onPagesSideBySide: (id) =>
            setState((current) =>
              id === undefined ? showPageAlone(current) : showPagesSideBySide(current, id),
            ),
          onResizeSplit: (share) => setState((current) => resizeUtilityTabSplit(current, share)),
          ...(props.bottom === undefined
            ? {}
            : { bottomSurfaces: props.bottom.surfaces, onMoveToBottom: props.bottom.onMove }),
          ...(props.onMinimizeBrowser === undefined
            ? {}
            : { onMinimizeBrowser: props.onMinimizeBrowser }),
          add: { tools: addableTools(), onChoose: props.onChoose ?? vi.fn() },
        }}
        pageTitle={props.pageTitle ?? ((id) => (id === "browser" ? "Octant docs" : undefined))}
        {...(props.pageIcon === undefined ? {} : { pageIcon: props.pageIcon })}
        {...(props.splitFits === undefined ? {} : { splitFits: props.splitFits })}
        {...(props.onClose === undefined ? {} : { onClose: props.onClose })}
      />
    </>
  );
}

const bar = () => screen.getByRole("tablist", { name: "Side panel" });
const tab = (name: string) => within(bar()).getByRole("tab", { name });
const tabNames = () =>
  within(bar())
    .getAllByRole("tab")
    .map((each) => each.textContent);

function chipOf(name: string): HTMLElement {
  const chip = tab(name).closest<HTMLElement>(".side-panel-tab");
  if (chip === null) throw new Error(`${name} has no tab chip`);
  return chip;
}

/** The items a tab's context menu offers, then closes it again. */
async function menuOf(user: ReturnType<typeof userEvent.setup>, name: string) {
  fireEvent.contextMenu(chipOf(name));
  const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryAllByRole("menuitem")).toEqual([]));
  return items;
}

async function chooseFromMenu(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  item: string,
) {
  fireEvent.contextMenu(chipOf(name));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

/** A Browser page, a Terminal, Review and a second page, with the Terminal in front. */
function fourTabs(): ThreadUtilityDockState {
  return selectUtilityTabState(
    addUtilityTabState(opened("browser", "terminal", "review"), "browser", "browser-2"),
    "terminal",
  );
}

describe("the side panel", () => {
  it("opens each tool as a tab and shows the one in front", async () => {
    const user = userEvent.setup();
    render(
      <SidePanel
        initial={fourTabs()}
        pageIcon={(id) => (id === "browser" ? { src: ICON } : undefined)}
      />,
    );
    // The Browser is one tab of the bar, whatever its pages.
    expect(tabNames()).toEqual(["Browser", "Terminal", "Review"]);
    expect(tab("Terminal")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "Terminal" })).toBeVisible();
    expect(screen.getByText("Live terminal")).toBeVisible();
    for (const hidden of ["Live browser", "Live review", "Live browser-2"]) {
      expect(screen.queryByText(hidden)).toBeNull();
    }
    // The bar's Browser tab wears the Browser's mark; the pages' icons are the row's.
    expect(chipOf("Browser").querySelector("img")).toBeNull();

    await user.click(tab("Review"));
    expect(tab("Review")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Live review")).toBeVisible();
    expect(screen.queryByText("Live terminal")).toBeNull();
    expect(screen.getAllByRole("region")).toHaveLength(1);
  });

  it("draws the Browser's pages as a row under its address bar, with each page's own icon", async () => {
    const user = userEvent.setup();
    render(
      <SidePanel
        initial={fourTabs()}
        pageIcon={(id) => (id === "browser" ? { src: ICON } : undefined)}
      />,
    );
    // The Browser is behind the Terminal: no row until it is in front.
    expect(screen.queryByRole("tablist", { name: "Browser pages" })).toBeNull();
    await user.click(tab("Browser"));
    expect(tab("Browser")).toHaveAttribute("aria-selected", "true");
    const row = within(screen.getByRole("tablist", { name: "Browser pages" }));
    expect(row.getAllByRole("tab").map((each) => each.textContent)).toEqual([
      "Octant docs",
      "New tab",
    ]);
    // The page that stood last comes back in front; a page draws its own icon, else the globe.
    expect(row.getByRole("tab", { name: "New tab" })).toHaveAttribute("aria-selected", "true");
    const docs = row.getByRole("tab", { name: "Octant docs" });
    expect(docs.querySelector("img")).toHaveAttribute("src", ICON);
    expect(row.getByRole("tab", { name: "New tab" }).querySelector("img")).toBeNull();

    await user.click(docs);
    expect(screen.getByText("Live browser")).toBeVisible();
    expect(screen.queryByText("Live browser-2")).toBeNull();
    // Leaving the Browser and coming back finds the page that was in front.
    await user.click(tab("Review"));
    await user.click(tab("Browser"));
    expect(
      within(screen.getByRole("tablist", { name: "Browser pages" })).getByRole("tab", {
        name: "Octant docs",
      }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("keeps the keyboard on the Browser's bar tab when another page is brought forward", async () => {
    let change: (next: (state: ThreadUtilityDockState) => ThreadUtilityDockState) => void = () =>
      undefined;
    render(
      <SidePanel
        initial={selectUtilityTabState(fourTabs(), "browser-2")}
        onState={(set) => (change = set)}
      />,
    );
    tab("Browser").focus();
    expect(tab("Browser")).toHaveFocus();
    act(() => change((state) => selectUtilityTabState(state, "browser")));
    expect(screen.getByText("Live browser")).toBeVisible();
    expect(tab("Browser")).toHaveFocus();
  });

  it("draws no page row for a Browser with one page", () => {
    render(<SidePanel initial={opened("browser", "terminal")} />);
    expect(screen.queryByRole("tablist", { name: "Browser pages" })).toBeNull();
    expect(tabNames()).toEqual(["Browser", "Terminal"]);
  });

  it("keeps the keyboard in the page row when an arrow key chooses another page", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={selectUtilityTabState(fourTabs(), "browser")} />);
    const row = () => within(screen.getByRole("tablist", { name: "Browser pages" }));
    row().getByRole("tab", { name: "Octant docs" }).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(row().getByRole("tab", { name: "New tab" })).toHaveFocus());
    expect(row().getByRole("tab", { name: "New tab" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Live browser-2")).toBeVisible();
  });

  it("presents the tool launcher under the bar while no tool is open, and opens a chosen tool", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<SidePanel initial={{ tabs: [] }} onChoose={onChoose} />);
    expect(within(bar()).queryAllByRole("tab")).toEqual([]);
    const launcher = screen.getByRole("region", { name: "Open a tool" });
    expect(within(launcher).getByRole("heading", { name: "Open a tool" })).toBeVisible();
    // Environment stays floating and is not duplicated inside the empty side panel.
    expect(within(launcher).queryByRole("button", { name: /^Environment/ })).toBeNull();
    await user.click(within(launcher).getByRole("button", { name: /^Terminal/ }));
    expect(onChoose).toHaveBeenCalledWith("terminal");
    expect(screen.getByRole("button", { name: "Add tool" })).toBeVisible();
  });

  it("moves the keyboard into a tool chosen from the list by its letter", async () => {
    const user = userEvent.setup();
    let set: (change: (state: ThreadUtilityDockState) => ThreadUtilityDockState) => void;
    render(
      <SidePanel
        initial={{ tabs: [] }}
        onChoose={(id) => set((current) => openUtilityTabState(current, id))}
        onState={(next) => {
          set = next;
        }}
      />,
    );
    const launcher = screen.getByRole("region", { name: "Open a tool" });
    within(launcher)
      .getByRole("button", { name: /^Terminal/ })
      .focus();
    await user.keyboard("t");

    // The list left with the focus it held; the tool it opened takes it.
    await waitFor(() => expect(screen.getByRole("region", { name: "Terminal" })).toHaveFocus());
  });

  it("moves the keyboard into a tool chosen from the + menu", async () => {
    const user = userEvent.setup();
    let set: (change: (state: ThreadUtilityDockState) => ThreadUtilityDockState) => void;
    render(
      <SidePanel
        initial={opened("files")}
        onChoose={(id) => set((current) => openUtilityTabState(current, id))}
        onState={(next) => {
          set = next;
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    const menu = await screen.findByRole("menu", { name: "Add tool" });
    await user.click(within(menu).getByRole("menuitem", { name: /^Terminal/ }));

    await waitFor(() => expect(screen.getByRole("region", { name: "Terminal" })).toHaveFocus());
  });

  it("opens Add tool to the right with the strip's tools first, then the common tools and the rest grouped", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<SidePanel initial={opened("terminal")} onChoose={onChoose} />);
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    const menu = await screen.findByRole("menu", { name: "Add tool" });
    expect(menu).toHaveAttribute("data-align", "start");
    const items = within(menu).getAllByRole("menuitem");
    // Terminal is the strip's one tab, so it leads the menu as it leads the strip.
    const names = [
      "Terminal",
      "Browser",
      "Files",
      "Review",
      "Decisions",
      "Pull requests",
      "Side Chat",
      "Navigator",
      "More tools",
      "Devices",
    ];
    expect(items).toHaveLength(names.length);
    names.forEach((name, index) => expect(items[index]).toHaveAccessibleName(name));
    // Environment has its own button in the thread's header, not a row here.
    expect(within(menu).queryByRole("menuitem", { name: /^Environment/ })).toBeNull();
    const letters = Object.fromEntries(
      within(menu)
        .getAllByRole("menuitem")
        .filter((item) => item.hasAttribute("aria-keyshortcuts"))
        .map((item) => [item.getAttribute("aria-keyshortcuts"), item.textContent]),
    );
    expect(letters).toMatchObject({
      B: expect.stringContaining("Browser"),
      T: expect.stringContaining("Terminal"),
      F: expect.stringContaining("Files"),
      R: expect.stringContaining("Review"),
      P: expect.stringContaining("Pull requests"),
      S: expect.stringContaining("Side Chat"),
    });
    // A tool that cannot open says why and does nothing.
    await user.click(within(menu).getByRole("menuitem", { name: "Devices" }));
    const simulator = within(menu).getByRole("menuitem", { name: /iOS Simulator/ });
    expect(simulator).toHaveAttribute("aria-disabled", "true");
    expect(simulator).toHaveAttribute("aria-description", "Needs Xcode on this Mac");

    await user.keyboard("b");
    expect(onChoose).toHaveBeenCalledWith("browser");
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Add tool" })).toBeNull());
  });

  it("opens a tab to the side of the one in front, one on each side, and shows it alone again", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={fourTabs()} />);
    await chooseFromMenu(user, "Review", "Open to the side");
    const terminal = screen.getByRole("region", { name: "Terminal" });
    const review = screen.getByRole("region", { name: "Review" });
    // The bar above names both halves; neither repeats its name.
    expect(within(terminal).queryByText("Terminal")).toBeNull();
    expect(within(review).queryByText("Review")).toBeNull();
    const shown = (name: string) =>
      tab(name).closest("[data-side-panel-tab]")?.getAttribute("data-shown");
    expect(shown("Terminal")).toBe("true");
    expect(tab("Terminal")).toHaveAccessibleDescription(/Also in view, in the other half/);
    expect(shown("Review")).toBeNull();
    expect(review).toHaveAttribute("data-focused", "true");
    expect(terminal).not.toHaveAttribute("data-focused");
    expect(within(terminal).getByText("Live terminal")).toBeVisible();
    expect(within(review).getByText("Live review")).toBeVisible();
    // The tab in front keeps its side; the other side is the tab chosen.
    expect(terminal.style.left).toBe("0%");
    expect(review.style.left).toBe("50%");
    expect(screen.getByRole("separator", { name: "Resize Terminal and Review" })).toBeVisible();
    // Choosing a tab that is not on screen puts it on the side in front.
    await user.click(tab("Browser"));
    expect(screen.getByRole("region", { name: "New tab" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Review" })).toBeNull();

    await chooseFromMenu(user, "Browser", "Show alone");
    expect(screen.getAllByRole("region")).toHaveLength(1);
    expect(screen.queryByRole("separator")).toBeNull();
    // Nothing closed: every tab is still in the bar.
    expect(tabNames()).toHaveLength(3);
  });

  it("keeps a tool mounted while the panel splits, its sides change and it is shown alone", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={fourTabs()} />);
    await chooseFromMenu(user, "Review", "Open to the side");
    await user.click(tab("Review"));
    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowRight" });
    await chooseFromMenu(user, "Terminal", "Show alone");
    expect(mounts.get("terminal")).toBe(1);
  });

  it("offers no place to the side where the window cannot hold two tools", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={fourTabs()} splitFits={false} />);
    expect(await menuOf(user, "Review")).not.toContain("Open to the side");
  });

  it("offers no place to the side with one tool open", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={opened("review")} />);
    expect(await menuOf(user, "Review")).toEqual(["Close Review"]);
  });

  it("moves a tool to the bottom panel from its tab's menu, for the tools the bottom panel holds", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn();
    render(<SidePanel bottom={{ surfaces: ["terminal", "files"], onMove }} initial={fourTabs()} />);
    expect(await menuOf(user, "Review")).not.toContain("Move to bottom panel");
    // The Browser stays: closing its tab here would end the thread's session.
    expect(await menuOf(user, "Browser")).not.toContain("Move to bottom panel");
    await chooseFromMenu(user, "Terminal", "Move to bottom panel");
    expect(onMove).toHaveBeenCalledWith("terminal");
  });

  it("takes a tab to another place by dragging it onto another tab, and from its menu", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={fourTabs()} />);
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(chipOf("Review"), { dataTransfer });
    // In the first half of a tab it lands before it, and a line marks where.
    fireEvent.dragOver(chipOf("Browser"), { dataTransfer, clientX: 0 });
    expect(chipOf("Browser")).toHaveAttribute("data-drop", "before");
    fireEvent.drop(chipOf("Browser"), { dataTransfer, clientX: 0 });
    expect(tabNames()).toEqual(["Review", "Browser", "Terminal"]);
    expect(chipOf("Browser")).not.toHaveAttribute("data-drop");

    await chooseFromMenu(user, "Review", "Move tab right");
    expect(tabNames()).toEqual(["Browser", "Review", "Terminal"]);
    // The tab in front stays in front wherever the tabs go.
    expect(tab("Terminal")).toHaveAttribute("aria-selected", "true");
  });

  it("closes a tab from its close button, from Delete and from a middle press", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={fourTabs()} />);
    await user.click(within(chipOf("Review")).getByRole("button", { name: "Close Review" }));
    expect(tabNames()).not.toContain("Review");
    fireEvent(
      chipOf("Terminal"),
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    );
    expect(tabNames()).not.toContain("Terminal");
    tab("Browser").focus();
    await user.keyboard("{Delete}");
    // Closing the Browser closes every page, and the keyboard goes to the +.
    expect(within(bar()).queryAllByRole("tab")).toEqual([]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Add tool" })).toHaveFocus());
  });

  it("closes every page at once when the Browser's tab closes from its menu", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    render(<SidePanel initial={fourTabs()} onCloseTabCalled={(id) => closed.push(id)} />);
    expect(await menuOf(user, "Browser")).toContain("Close Browser");
    await chooseFromMenu(user, "Browser", "Close Browser");
    expect(closed).toEqual(["browser", "browser-2"]);
    expect(tabNames()).toEqual(["Terminal", "Review"]);
  });

  it("offers Minimize to picture-in-picture only on the Browser tab and invokes it without closing Browser pages", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    const onMinimizeBrowser = vi.fn();
    render(
      <SidePanel
        initial={selectUtilityTabState(fourTabs(), "browser")}
        onCloseTabCalled={(id) => closed.push(id)}
        onMinimizeBrowser={onMinimizeBrowser}
      />,
    );
    expect(await menuOf(user, "Terminal")).not.toContain("Minimize to picture-in-picture");
    expect(await menuOf(user, "Browser")).toContain("Minimize to picture-in-picture");

    await chooseFromMenu(user, "Browser", "Minimize to picture-in-picture");
    expect(onMinimizeBrowser).toHaveBeenCalledOnce();
    expect(closed).toEqual([]);
    expect(tabNames()).toEqual(["Browser", "Terminal", "Review"]);
  });

  it("closes a page from the page row without closing the Browser", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={selectUtilityTabState(fourTabs(), "browser")} />);
    const row = () => within(screen.getByRole("tablist", { name: "Browser pages" }));
    await user.click(row().getByRole("button", { name: "Close New tab" }));
    expect(tabNames()).toEqual(["Browser", "Terminal", "Review"]);
    expect(screen.queryByRole("tablist", { name: "Browser pages" })).toBeNull();
    expect(screen.getByText("Live browser")).toBeVisible();
  });

  it("returns to the one unstarted page from New page or Add tool", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    const initial = addUtilityTabState(fourTabs(), "browser", "browser-3");
    render(<SidePanel initial={initial} onChoose={onChoose} />);
    const pages = () => within(screen.getByRole("tablist", { name: "Browser pages" }));
    expect(pages().getAllByRole("tab")).toHaveLength(2);
    expect(pages().getByRole("tab", { name: "New tab" })).toHaveAttribute("aria-selected", "true");
    await user.click(pages().getByRole("tab", { name: "Octant docs" }));
    await user.click(screen.getByRole("button", { name: "New page" }));
    expect(pages().getByRole("tab", { name: "New tab" })).toHaveAttribute("aria-selected", "true");
    await user.click(tab("Terminal"));
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Browser/ }));
    expect(tab("Browser")).toHaveAttribute("aria-selected", "true");
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("asks the page New page brings forward to take the keyboard, and no page after it", async () => {
    const user = userEvent.setup();
    const initial = selectUtilityTabState(
      addUtilityTabState(fourTabs(), "browser", "browser-3"),
      "browser",
    );
    render(<SidePanel initial={initial} />);
    const pages = () => within(screen.getByRole("tablist", { name: "Browser pages" }));
    await user.click(screen.getByRole("button", { name: "New page" }));
    const start = pages().getByRole("tab", { name: "New tab" });
    expect(start).toHaveAttribute("aria-selected", "true");
    expect(addressAsks.at(-1)?.[1]).toBe(true);
    // The request stood for that press alone.
    await new Promise((resolve) => setTimeout(resolve, 600));
    await user.click(pages().getByRole("tab", { name: "Octant docs" }));
    await user.click(pages().getByRole("tab", { name: "New tab" }));
    expect(addressAsks.at(-1)?.[1]).toBe(false);
  });

  it("keeps two live pages titled New tab distinct and offers another page", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(
      <SidePanel
        initial={selectUtilityTabState(fourTabs(), "browser")}
        pageTitle={() => "New tab"}
        onChoose={onChoose}
      />,
    );
    const row = within(screen.getByRole("tablist", { name: "Browser pages" }));
    expect(row.getAllByRole("tab", { name: "New tab" })).toHaveLength(2);
    const add = screen.getByRole("button", { name: "New page" });
    expect(row.queryByRole("button", { name: "New page" })).toBeNull();
    expect(add).toHaveTextContent(/^$/);
    expect(add).toHaveAttribute("title", "New page");
    await user.click(add);
    expect(onChoose).toHaveBeenCalledWith("browser");
  });

  it("opens a tab's menu from the keyboard with Shift+F10", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={fourTabs()} />);
    tab("Terminal").focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect(await screen.findByRole("menuitem", { name: "Close Terminal" })).toBeVisible();
  });

  it("resizes the two sides from the keyboard through a separator named for the two tools", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={showUtilityTabBeside(fourTabs(), "review")} />);
    const separator = screen.getByRole("separator", { name: "Resize Terminal and Review" });
    expect(separator).toHaveAttribute("aria-valuenow", "50");
    separator.focus();
    await user.keyboard("{ArrowRight}");
    expect(separator).toHaveAttribute("aria-valuenow", "52");
    await user.keyboard("{End}");
    expect(separator).toHaveAttribute("aria-valuenow", "85");
    await user.dblClick(separator);
    expect(separator).toHaveAttribute("aria-valuenow", "50");
  });

  it("says a tool is unavailable inside its own pane and shows the other side's tool", () => {
    render(
      <SidePanel
        initial={showUtilityTabBeside(fourTabs(), "review")}
        resolveSurface={(id) =>
          id === "terminal"
            ? { kind: "unavailable", reason: "thread-required", surface: surface(id) }
            : { kind: "surface", surface: surface(id) }
        }
      />,
    );
    const terminal = screen.getByRole("region", { name: "Terminal" });
    expect(
      within(terminal).getByRole("heading", { name: "Terminal can't open here" }),
    ).toBeVisible();
    expect(within(terminal).queryByText("Live terminal")).toBeNull();
    expect(
      within(terminal)
        .getByRole("heading", { name: "Terminal can't open here" })
        .closest('.right-utility-dock__tool[data-dock-state="true"]'),
    ).not.toBeNull();
    expect(screen.getByText("Live review")).toBeVisible();
  });

  it("moves the window by the bar's empty run and takes a press on every tab, close and the +", () => {
    render(<SidePanel initial={fourTabs()} />);
    const header = document.querySelector(".side-panel-bar");
    if (header === null) throw new Error("No side panel bar");
    expect(controlsTheWindowTakes(header)).toEqual([]);
    expect(runsTheWindowMisses(header)).toEqual([]);
  });

  describe("in a narrow window's sheet", () => {
    it("shows one tool at a time with a Close for the sheet", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      render(
        <SidePanel
          initial={selectUtilityTabState(opened("files", "review"), "files")}
          narrow
          onClose={onClose}
        />,
      );
      expect(tabNames()).toEqual(["Files", "Review"]);
      expect(screen.getAllByRole("region")).toHaveLength(1);
      await user.click(tab("Review"));
      expect(screen.getByText("Live review")).toBeVisible();
      expect(screen.queryByText("Live files")).toBeNull();
      expect(await menuOf(user, "Files")).not.toContain("Open to the side");
      await user.click(screen.getByRole("button", { name: "Close side panel" }));
      expect(onClose).toHaveBeenCalled();
    });

    it("offers the sheet's Close as the one close while it holds a single tool", () => {
      render(<SidePanel initial={opened("files")} narrow onClose={vi.fn()} />);
      expect(screen.getByRole("button", { name: "Close side panel" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Close Files" })).toBeNull();
    });

    it("leads with Back to thread on a phone, where it is as wide as the window", async () => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query === "(max-width: 680px)",
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
      try {
        const onClose = vi.fn();
        render(<SidePanel initial={opened("files")} narrow onClose={onClose} />);
        const back = screen.getByRole("button", { name: "Back to thread" });
        expect(screen.queryByRole("button", { name: "Close side panel" })).toBeNull();
        expect(
          back.compareDocumentPosition(tab("Files")) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        await userEvent.click(back);
        expect(onClose).toHaveBeenCalledOnce();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("drags no tab, and moves one only from its menu", async () => {
      const user = userEvent.setup();
      render(<SidePanel initial={opened("files", "review")} narrow />);
      expect(chipOf("Files")).not.toHaveAttribute("draggable", "true");
      const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
      fireEvent.dragStart(chipOf("Review"), { dataTransfer });
      fireEvent.dragOver(chipOf("Files"), { dataTransfer, clientX: 0 });
      fireEvent.drop(chipOf("Files"), { dataTransfer, clientX: 0 });
      expect(tabNames()).toEqual(["Files", "Review"]);
      await chooseFromMenu(user, "Review", "Move tab left");
      expect(tabNames()).toEqual(["Review", "Files"]);
    });
  });
});

describe("the Environment card", () => {
  const card = () => screen.getByRole("region", { name: "Environment" });
  const environmentButton = () => screen.getByRole("button", { name: "Environment" });

  it("names the inspector visibly and keeps Close in reach", () => {
    render(<SidePanel initial={opened("environment")} />);
    expect(within(card()).getByText("Environment")).toBeVisible();
    expect(within(card()).getByRole("button", { name: "Close Environment" })).toBeVisible();
    expect(within(card()).getByText("Live environment")).toBeVisible();
  });

  it("draws no tab bar, pane or handle while only Environment is open", () => {
    render(<SidePanel initial={opened("environment")} />);
    expect(card()).toBeVisible();
    expect(screen.queryByRole("tablist", { name: "Side panel" })).toBeNull();
    expect(document.querySelector(".right-utility-dock__content")).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("is never a tab, and the tools open in the panel beside it, never inside the card", () => {
    render(<SidePanel initial={opened("environment", "browser")} />);
    expect(tabNames()).toEqual(["Browser"]);
    const body = document.querySelector<HTMLElement>(".dock-body");
    if (body === null) throw new Error("The panel has no body");
    expect(within(body).getByText("Live browser")).toBeVisible();
    expect(within(card()).queryByText("Live browser")).toBeNull();
    expect(body.contains(card())).toBe(false);
  });

  it("keeps the tool in view when Environment is brought to the front", () => {
    render(
      <SidePanel
        initial={selectUtilityTabState(opened("browser", "environment"), "environment")}
      />,
    );
    expect(screen.getByText("Live browser")).toBeVisible();
    expect(card()).toBeVisible();
  });

  it("opens from the thread header's button and leaves the keyboard on that button", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={opened("files")} />);
    expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
    await user.click(environmentButton());
    expect(card()).toBeVisible();
    expect(environmentButton()).toHaveFocus();
    // Opening the card changes nothing in the panel.
    expect(tabNames()).toEqual(["Files"]);
    expect(screen.getByText("Live files")).toBeVisible();
  });

  it("is one of the app's floats as a card, and a plain page of what it stands in otherwise", () => {
    // In the lists of the shared material, so it never drifts from a menu or a
    // popover, also where the glass is off.
    const lists = [...componentsStylesheet.matchAll(/([^{}]*)\{([^{}]*)\}/g)]
      .filter(([, selector]) => /\.floating-environment--card\b/.test(selector ?? ""))
      .map(([, selector, body]) => ({ selector: selector ?? "", body: body ?? "" }));
    expect(lists.length).toBeGreaterThanOrEqual(3);
    for (const { selector } of lists) expect(selector).toMatch(/\[data-slot="popover-content"\]/);
    expect(lists[0]?.body).toMatch(/background:\s*var\(--octant-float-glass\)/);
    expect(lists[0]?.body).toMatch(/backdrop-filter:\s*var\(--octant-float-blur\)/);
    expect(
      ruleBody(dockStylesheet, ".floating-environment:not(.floating-environment--card)").trim(),
    ).toBe("background: var(--workspace-tool-surface);");
  });

  it("stands in the tools' column at a width its rows still read in", () => {
    // Label and value stay within reach of each other however wide the column
    // is, and a phone's whole width is filled.
    expect(ruleBody(dockStylesheet, ".floating-environment__body > *")).toMatch(
      /max-width:\s*40rem/,
    );
    // A phone is hardly wider, so there they end where the header does.
    expect(sheetStylesheet).toMatch(
      /@media \(max-width: 480px\) \{\s*\.floating-environment \.floating-environment__body > \* \{\s*max-width: none;/,
    );
  });

  it("stands unpinned as a card under the thread's header, and pinned as a column of the pane on a line", () => {
    const card = ruleBody(
      dockStylesheet,
      `.floating-environment:is(
  [data-placement="column"]:not([data-pinned="true"]),
  [data-placement="margin"]
)`,
    );
    expect(card).toMatch(/align-self:\s*start/);
    expect(card).toMatch(
      /max-height:\s*calc\(100% - var\(--oct-space-1\) - var\(--oct-space-3\)\)/,
    );
    expect(card).toMatch(
      /margin:\s*var\(--oct-space-1\) var\(--oct-space-3\) var\(--oct-space-3\) 0/,
    );
    // The header keeps the pane's whole width over a card, so its buttons stay
    // under the pointer that opened it.
    const shared = sharedStylesheet.replace(/\s+/g, " ");
    expect(shared).toMatch(
      /\.floating-environment--card\) > :is\(\.workspace-pane__header, [^{]*\{ grid-column: 1 \/ -1; \}/,
    );
    expect(shared).toMatch(
      /\.floating-environment--card\) > \.workspace-pane__header \{ grid-row: 1; \}/,
    );
    const flat = dockStylesheet.replace(/\s+/g, " ");
    expect(flat).toMatch(
      /> \.floating-environment\[data-pinned="true"\]\[data-placement="column"\] \{ border-inline-start: 1px solid var\(--octant-pane-line, var\(--oct-hairline\)\); \}/,
    );
    // No row of it stands on the landscape at the thread's foot.
    expect(flat).toMatch(
      /\.workspace\[data-octant-scenery\] [^{]*> \.floating-environment__body \{ margin-bottom: var\(--oct-scenery-foot-h\); \}/,
    );
  });

  it("closes from its Close button and hands the keyboard to the header's Environment button", async () => {
    const user = userEvent.setup();
    render(<SidePanel initial={opened("environment", "files")} />);
    await user.click(within(card()).getByRole("button", { name: "Close Environment" }));
    expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
    await waitFor(() => expect(environmentButton()).toHaveFocus());
    expect(screen.getByText("Live files")).toBeVisible();
  });

  it("closes from Escape inside it, and not from Escape in the thread", async () => {
    const user = userEvent.setup();
    render(
      <>
        <main>
          <button type="button">Thread</button>
        </main>
        <SidePanel initial={opened("environment")} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Thread" }));
    await user.keyboard("{Escape}");
    expect(card()).toBeVisible();
    within(card()).getByRole("button", { name: "Close Environment" }).focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
    await waitFor(() => expect(environmentButton()).toHaveFocus());
  });

  it("stays open when the person clicks in the thread or the panel", async () => {
    const user = userEvent.setup();
    render(
      <>
        <main>
          <button type="button">Thread</button>
        </main>
        <SidePanel initial={opened("environment", "browser")} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Thread" }));
    await user.click(screen.getByText("Live browser"));
    expect(card()).toBeVisible();
  });
});

describe("the side panel's stylesheet", () => {
  it("separates tool selection from the page strip and keeps the rule inside the bar", () => {
    const body = ruleBody(dockStylesheet, ".side-panel-bar");
    expect(body).toContain("height: var(--oct-pane-header-h);");
    expect(body).toContain("background: var(--workspace-tool-chrome);");
    const tabs = ruleBody(dockStylesheet, ".side-panel-bar__tabs");
    expect(tabs).toMatch(/background:\s*transparent/);
    expect(tabs).toMatch(/box-shadow:\s*none/);
  });

  it("runs the docked bar to the sheet's edge, with nothing at the corner to end before", () => {
    expect(dockStylesheet).not.toContain("--octant-window-chrome-reserved-width");
  });

  it("hides an empty bar only for a single tool", () => {
    expect(
      ruleBody(
        dockStylesheet,
        '.dock-tile__bar:not([data-has-controls]):has(.dock-tile__lead-slot[data-holds="nothing"])',
      ),
    ).toMatch(/display:\s*none/);
  });

  it("leaves Browser navigation independent of compact tool headers", () => {
    const rail = dockStylesheet.match(/\.right-utility-dock__tool\s+:is\(([^)]*)\)\s*\{([^}]*)\}/);
    expect(rail).not.toBeNull();
    for (const toolbar of [
      ".code-file-explorer__head",
      ".code-delivery-pane__toolbar",

      ".side-chat__header",
    ]) {
      expect(rail?.[1]).toContain(toolbar);
    }
    expect(rail?.[2]).toMatch(/min-height:\s*var\(--oct-pane-header-h\)/);
    expect(rail?.[2]).toMatch(/background:\s*transparent/);
  });

  it("aligns tool and thread tabs while reserving room for the close button", () => {
    const selected = ruleBody(
      sharedStylesheet,
      '.content-tab:has([role="tab"][aria-selected="true"])',
    );
    expect(selected).toMatch(/background:\s*var\(--oct-fill-1\)/);
    expect(selected).not.toMatch(/box-shadow/);
    expect(ruleBody(sharedStylesheet, ".content-tab")).toMatch(/background:\s*var\(--oct-fill-4\)/);
    expect(ruleBody(sharedStylesheet, ".content-tab")).toMatch(/height:\s*28px/);
    // Browser pages keep the smaller tab. Only the two top strips align.
    const paneTab = ":is(.workspace-content-tabs, .side-panel-bar__tabs) .content-tab";
    expect(ruleBody(sharedStylesheet, paneTab)).toMatch(/flex:\s*0\s+1\s+216px/);
    expect(ruleBody(sharedStylesheet, paneTab)).toContain("max-width: 216px;");
    expect(ruleBody(sharedStylesheet, paneTab)).toMatch(/min-width:\s*88px/);
    expect(ruleBody(sharedStylesheet, paneTab)).toContain("height: var(--oct-workspace-tab-h);");
    const sidePanelTab = ruleBody(sharedStylesheet, ".side-panel-bar__tabs .content-tab");
    // A tool tab is as wide as its whole name, up to the shared 216px.
    expect(sidePanelTab).toContain("width: auto;");
    expect(
      ruleBody(
        sharedStylesheet,
        '.workspace-content-tabs .content-tab:has([aria-selected="true"])',
      ),
    ).toContain("flex-shrink: 0.25;");
    expect(
      ruleBody(sharedStylesheet, ".side-panel-bar__tabs .content-tab > .content-tab__close"),
    ).toContain("width: 24px;");
    // The close sits above the tab button. Its width and inset must fit
    // inside the label's reserved end padding even when a tool is narrow.
    expect(ruleBody(sharedStylesheet, `${paneTab} > .content-tab__select`)).toContain(
      "padding: 0 var(--oct-space-8) 0 var(--oct-space-2);",
    );
    const close = ruleBody(sharedStylesheet, `${paneTab} > .content-tab__close`);
    expect(close).toContain("width: 22px;");
    expect(close).toContain("right: var(--oct-space-1);");
    // The long selector wraps onto two lines in the formatted sheet.
    expect(
      sharedStylesheet.match(
        /:is\(\.workspace-content-tabs, \.side-panel-bar__tabs\)\s+\.content-tab:has\(\[role="tab"\]\[aria-selected="true"\]\)\s*\{([^}]*)\}/,
      )?.[1],
    ).toMatch(/box-shadow:\s*inset 0 0 0 1px/);
    expect(ruleBody(dockStylesheet, ".side-panel-tab")).toBe("");
    expect(dockStylesheet).not.toMatch(/\.side-panel-tab\s*>\s*\.content-tab__select/);
    // Bottom hairlines retract 1px from vertical pane seams so intersections never double-brighten.
    expect(
      dockStylesheet.match(
        /\.side-panel-bar:has\(\+ \.right-utility-dock__content > \.dock-tiles\)::after\s*\{([^}]*)\}/,
      )?.[1],
    ).toMatch(/right:\s*1px;[\s\S]*left:\s*1px;/);
    expect(ruleBody(dockStylesheet, ".dock-tile__bar::after")).toMatch(
      /right:\s*1px;[\s\S]*left:\s*1px;/,
    );
    expect(ruleBody(sharedStylesheet, ".content-tab__glyph")).toMatch(/inline-grid/);
  });
});
