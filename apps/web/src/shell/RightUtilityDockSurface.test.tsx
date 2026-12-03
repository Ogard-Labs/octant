import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
} from "./rightUtilityDockModel";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeProjectId } from "@octant/contracts/projects";
import { ServerCodeProjectsContext } from "../projects/serverProjectEntries";
import { RENDERER_OVERLAY_SELECTOR } from "../browser/rendererOverlaySelector";
import { RightUtilityDockSurface, type DockTileControls } from "./RightUtilityDockSurface";
import { DockToolButtons } from "./DockToolButtons";
import { buildDockToolButtons } from "./dockToolButtonsModel";
import {
  addUtilityTabState,
  closeUtilityTabState,
  hideUtilityCard,
  hideUtilityTile,
  minimiseUtilityTool,
  restoreUtilityTool,
  moveUtilityTile,
  withoutTileLayout,
  openUtilityTabBesideState,
  openUtilityTabState,
  placeUtilityTile,
  resizeUtilityTileColumn,
  resizeUtilityTileColumns,
  selectUtilityTabState,
  shownUtilityTabIds,
  showUtilityTabAlone,
  showUtilityTabBelow,
  showUtilityTabBeside,
  type ThreadUtilityDockState,
} from "./rightUtilityDockSelection";
import { DockMiniCard } from "./DockShelf";
import { setEnvironmentCardHost } from "./environmentCardHost";
import { controlsTheWindowTakes, runsTheWindowMisses } from "./topRowDrag.test-support";

const browser = surface("browser");
const terminal = surface("terminal");
const sharedStylesheet = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");
const dockStylesheet = readFileSync(resolve(import.meta.dirname, "../styles/dock.css"), "utf8");

function surface(id: RightUtilityDockSurfaceId) {
  const found = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`Missing ${id} dock surface.`);
  return found;
}

const ICON =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("the right sidebar surface", () => {
  it("makes every tool's toolbar a 36px row, as the tile's bar over it is", () => {
    const rail = dockStylesheet.match(/\.right-utility-dock__tool\s+:is\(([^)]*)\)\s*\{([^}]*)\}/);
    expect(rail).not.toBeNull();
    for (const toolbar of [
      ".code-file-explorer__head",
      ".code-delivery-pane__toolbar",
      ".browser-workspace__chrome",
      ".side-chat__header",
    ]) {
      expect(rail?.[1]).toContain(toolbar);
    }
    expect(rail?.[2]).toMatch(/min-height:\s*var\(--oct-pane-header-h\)/);
    expect(rail?.[2]).toMatch(/background:\s*transparent/);
  });

  it("keeps Add tool beside the visible tabs and draws the tab in front like a thread tab", () => {
    expect(ruleBody(dockStylesheet, ".dock-tool-strip")).toMatch(/flex:\s*0\s+1\s+auto/);
    // Both strips use the shared recipe, including distinct hover and selected
    // fills and a stable close target that does not shift the tab label.
    const selected = ruleBody(
      sharedStylesheet,
      '.content-tab:has([role="tab"][aria-selected="true"])',
    );
    // The open tab is clearly filled, with no ring; a tab at rest keeps a
    // quiet tab shape of its own, and the pointer's fill sits between the two.
    expect(selected).toMatch(/background:\s*var\(--oct-fill-1\)/);
    expect(selected).not.toMatch(/box-shadow/);
    expect(ruleBody(sharedStylesheet, ".content-tab")).toMatch(/background:\s*var\(--oct-fill-4\)/);
    expect(ruleBody(sharedStylesheet, ".content-tab:hover")).toMatch(
      /background:\s*var\(--oct-fill-2\)/,
    );
    expect(ruleBody(sharedStylesheet, ".content-tab")).toMatch(/height:\s*28px/);
    expect(ruleBody(sharedStylesheet, ".content-tab > .content-tab__close")).toMatch(
      /width:\s*16px/,
    );
    for (const selector of [
      ".content-tab > .content-tab__select",
      ".content-tab > .content-tab__close",
    ]) {
      expect(ruleBody(sharedStylesheet, selector)).toMatch(/transform:\s*none/);
    }
    expect(dockStylesheet).not.toContain("--oct-radius-xs");
    expect(ruleBody(dockStylesheet, ".dock-tool-strip__tab")).not.toMatch(/overflow:\s*hidden/);
  });
  it("shows several Browsers as one Browser tool with a row of pages and close buttons named for what they show", async () => {
    const user = userEvent.setup();
    const onOpenTab = vi.fn();
    const onSelectSurface = vi.fn();
    const page = (id: string, label: string) => ({ id, label, surface: browser });
    render(
      <RightUtilityDockSurface
        activeTabId="browser-2"
        onCloseTab={vi.fn()}
        onOpenTab={onOpenTab}
        onSelectSurface={onSelectSurface}
        pageTitle={(id) => (id === "browser-2" ? "Octant docs" : undefined)}
        renderTab={(tab) => <p>{`Live ${tab.label}`}</p>}
        resolution={{ kind: "surface", surface: browser }}
        tabs={[page("browser-1", "Browser 1"), terminal, page("browser-2", "Browser 2")]}
      />,
    );

    const pages = screen.getByRole("tablist", { name: "Browser pages" });
    // A page is named for its title; one that has loaded nothing is "New tab".
    expect(within(pages).getByRole("tab", { name: "Octant docs" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(pages).getByRole("button", { name: "Close Octant docs" })).toBeInTheDocument();
    expect(screen.getByText("Live Browser 2")).toBeVisible();
    await user.click(within(pages).getByRole("tab", { name: "New tab" }));
    expect(onSelectSurface).toHaveBeenCalledWith("browser-1");
    await user.click(within(pages).getByRole("button", { name: "New Browser page" }));
    expect(onOpenTab).toHaveBeenCalledWith("browser");
  });

  it("never renders the previous tool's content for an unavailable active thread", () => {
    render(
      <RightUtilityDockSurface
        browser={<p>Previous thread Browser</p>}
        onCloseTab={vi.fn()}
        onOpenTab={vi.fn()}
        onSelectSurface={vi.fn()}
        resolution={{ kind: "unavailable", reason: "thread-required", surface: browser }}
        tabs={[browser]}
      />,
    );

    expect(screen.queryByText("Previous thread Browser")).toBeNull();
    expect(screen.getByRole("heading", { name: "Browser is unavailable" })).toBeVisible();
    // The dock's own state is drawn as a pane's state, in a tool's box, so the
    // shared centred pattern applies to it.
    expect(
      screen
        .getByRole("heading", { name: "Browser is unavailable" })
        .closest('.right-utility-dock__tool[data-dock-state="true"]'),
    ).not.toBeNull();
  });
});

function ruleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "s"));
  return match?.[1] ?? "";
}

describe("tool tiles in the right sidebar", () => {
  const mounts = new Map<string, number>();

  function Probe(props: { readonly id: string }) {
    useEffect(() => {
      mounts.set(props.id, (mounts.get(props.id) ?? 0) + 1);
    }, [props.id]);
    return <p>{`Live ${props.id}`}</p>;
  }

  /** Opens a pane's Arrange menu: the context menu of its bar. */
  function openArrange(tool: string) {
    const bar = screen.getByRole("region", { name: tool }).querySelector(".dock-tile__bar");
    if (bar === null) throw new Error(`${tool} has no bar`);
    fireEvent.contextMenu(bar);
  }

  /** A tile's menu: Arrange <tool>, then the item. */
  async function arrange(user: ReturnType<typeof userEvent.setup>, tool: string, item: string) {
    openArrange(tool);
    await user.click(await screen.findByRole("menuitem", { name: item }));
  }

  function opened(...ids: ReadonlyArray<RightUtilityDockSurfaceId>): ThreadUtilityDockState {
    let state: ThreadUtilityDockState = { tabs: [] };
    for (const id of ids) state = openUtilityTabState(state, id);
    return state;
  }

  /** Files left, iOS Simulator right and focused; Canvas open but hidden. */
  function tiledState() {
    return showUtilityTabBeside(opened("ios-simulator", "artifacts", "files"), "ios-simulator");
  }

  /** Files left, Review right and focused; Environment open but hidden. */
  function rowState() {
    return showUtilityTabBeside(opened("review", "environment", "files"), "review");
  }

  const toolbar = () => screen.getByRole("toolbar", { name: "Tools" });
  const toolButton = (name: string) => within(toolbar()).getByRole("button", { name });

  /** The items a tool button's context menu offers. */
  async function menuOf(tool: string) {
    const user = userEvent.setup();
    await user.pointer({ target: toolButton(tool), keys: "[MouseRight]" });
    const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    await user.keyboard("{Escape}");
    return items;
  }

  function TiledDock(props: {
    readonly initial: ThreadUtilityDockState;
    readonly launchable?: ReadonlyArray<(typeof RIGHT_UTILITY_DOCK_SURFACES)[number]>;
    readonly narrow?: boolean;
    readonly resolveSurface?: DockTileControls["resolveSurface"];
    readonly pageIcon?: (
      tabId: string,
    ) => { readonly src?: string; readonly muted?: boolean } | undefined;
    /** The window holds two columns of tools side by side; true unless a test says no. */
    readonly columnsFit?: boolean;
    /** Tools the bottom panel can hold, and what takes one there. */
    readonly bottom?: {
      readonly surfaces: ReadonlyArray<RightUtilityDockSurfaceId>;
      readonly onMove: (surface: RightUtilityDockSurfaceId) => void;
    };
  }) {
    const [state, setState] = useState(props.initial);
    const tabs = state.tabs.map((tab) => ({
      id: tab.id,
      label: surface(tab.surface).label,
      surface: surface(tab.surface),
    }));
    const active = state.tabs.find((tab) => tab.id === state.active);
    const shelfDrawn = props.narrow !== true;
    // One card for each minimised tool, standing for the page it last
    // showed — the same pick DockShelf makes with `lastBrowser`.
    const cards = ["browser", "terminal"].flatMap((id) => {
      const candidates = state.tabs.filter((candidate) => candidate.surface === id);
      const tab =
        candidates.find((candidate) => candidate.id === state.lastBrowser) ?? candidates[0];
      return shelfDrawn && tab !== undefined && state.minimised?.includes(tab.id) === true
        ? [{ tabId: tab.id, surface: id as "browser" | "terminal" }]
        : [];
    });
    const model = buildDockToolButtons({
      surfaces: RIGHT_UTILITY_DOCK_SURFACES.map((tool) => ({ id: tool.id, label: tool.label })),
      tabs: state.tabs,
      shownTabIds: shownUtilityTabIds(props.narrow === true ? withoutTileLayout(state) : state),
      minimised: shelfDrawn ? (state.minimised ?? []) : [],
      shelfDrawn,
      ...(state.active === undefined ? {} : { activeTabId: state.active }),
      ...(state.lastBrowser === undefined ? {} : { lastBrowserTabId: state.lastBrowser }),
      dockOpen: true,
      dockPresentedOpen: true,
      narrow: props.narrow === true,
      layout: state.layout,
      bottomHeld: [],
      bottomPresentedOpen: false,
      capsFull: false,
    });
    // What the app's dispatcher does with a press or a menu choice, on this
    // state alone.
    const press = (id: RightUtilityDockSurfaceId) => {
      const button = [...model.buttons, ...model.more].find((candidate) => candidate.id === id);
      const action = button?.press;
      if (action === undefined) return;
      if (action.kind === "open-beside") {
        setState((current) => openUtilityTabBesideState(current, id, `new-${id}`));
      } else if (action.kind === "open") {
        setState((current) => openUtilityTabState(current, id));
      } else if (action.kind === "select") {
        setState((current) => selectUtilityTabState(current, action.tabId));
      } else if (action.kind === "show-beside") {
        setState((current) => showUtilityTabBeside(current, action.tabId));
      } else if (action.kind === "close") {
        for (const tabId of action.tabIds) {
          setState((current) => closeUtilityTabState(current, tabId));
        }
      } else if (action.kind === "minimise") {
        setState((current) => minimiseUtilityTool(current, action.tabId));
      } else if (action.kind === "restore") {
        setState((current) => restoreUtilityTool(current, action.tabId));
      }
    };
    const choose = (id: RightUtilityDockSurfaceId, value: string) => {
      const button = [...model.buttons, ...model.more].find((candidate) => candidate.id === id);
      const tabId = button?.tabId;
      if (value === "new") {
        setState((current) => addUtilityTabState(current, id, `new-${id}`));
      } else if (tabId === undefined) {
        return;
      } else if (value === "close") {
        for (const closing of id === "browser" ? (button?.tabIds ?? []) : [tabId]) {
          setState((current) => closeUtilityTabState(current, closing));
        }
      } else if (value === "minimise") {
        setState((current) => minimiseUtilityTool(current, tabId));
      } else if (value === "below") setState((current) => showUtilityTabBelow(current, tabId));
      else if (value === "alone") setState((current) => showUtilityTabAlone(current, tabId));
      else if (value === "hide") setState((current) => hideUtilityTile(current, tabId));
      else if (value.startsWith("move-")) {
        const direction = value.slice(5) as "left" | "right" | "up" | "down";
        setState((current) => moveUtilityTile(current, tabId, direction));
      }
    };
    const row = { model, onMenuAction: choose, onPress: press };
    return (
      <>
        {props.narrow === true ? null : <DockToolButtons {...row} />}
        <RightUtilityDockSurface
          {...(state.active === undefined ? {} : { activeTabId: state.active })}
          onCloseTab={(id) => setState((current) => closeUtilityTabState(current, id))}
          onOpenTab={vi.fn()}
          {...(props.pageIcon === undefined ? {} : { pageIcon: props.pageIcon })}
          onSelectSurface={(id) => setState((current) => selectUtilityTabState(current, id))}
          renderTab={(tab) => <Probe id={tab.id} />}
          overview={<p>Thread overview</p>}
          resolution={
            active === undefined
              ? { kind: "closed", reason: "no-surface" }
              : { kind: "surface", surface: surface(active.surface) }
          }
          shelf={{
            entries: cards,
            onHide: (id) => setState((current) => hideUtilityCard(current, id)),
            onShow: (id) => setState((current) => restoreUtilityTool(current, id)),
            renderCard: (entry, controls) => (
              <DockMiniCard
                onHide={controls.onHide}
                onExpand={controls.onShow}
                previewLabel={`Show ${surface(entry.surface).label}, live preview`}
                surface={entry.surface}
                title={surface(entry.surface).label}
                toolLabel={surface(entry.surface).label}
              >
                <p>{`Preview of ${entry.surface}`}</p>
              </DockMiniCard>
            ),
          }}
          tabs={tabs}
          tiles={{
            ...(state.layout === undefined ? {} : { layout: state.layout }),
            ...(state.minimised === undefined ? {} : { minimised: state.minimised }),
            narrow: props.narrow ?? false,
            resolveSurface:
              props.resolveSurface ?? ((id) => ({ kind: "surface", surface: surface(id) })),
            onHideTile: (id) => setState((current) => hideUtilityTile(current, id)),
            onMinimise: (id) => setState((current) => minimiseUtilityTool(current, id)),
            onMove: (id, direction) =>
              setState((current) => moveUtilityTile(current, id, direction)),
            onPlace: (id, target, edge) =>
              setState((current) => placeUtilityTile(current, id, target, edge)),
            onResizeColumn: (index, shares) =>
              setState((current) => resizeUtilityTileColumn(current, index, shares)),
            onResizeColumns: (shares) =>
              setState((current) => resizeUtilityTileColumns(current, shares)),
            onShowAlone: (id) => setState((current) => showUtilityTabAlone(current, id)),
            onShowBelow: (id) => setState((current) => showUtilityTabBelow(current, id)),
            onShowBeside: (id) => setState((current) => showUtilityTabBeside(current, id)),
            ...(props.bottom === undefined
              ? {}
              : { bottomSurfaces: props.bottom.surfaces, onMoveToBottom: props.bottom.onMove }),
          }}
          {...(props.columnsFit === undefined ? {} : { columnsFit: props.columnsFit })}
          {...(props.narrow === true ? { toolRow: { ...row, dragSource: false } } : {})}
        />
      </>
    );
  }

  it("shows two open tools together, each live, with the focused one marked", () => {
    render(<TiledDock initial={tiledState()} />);
    const files = screen.getByRole("region", { name: "Files" });
    const simulator = screen.getByRole("region", { name: "iOS Simulator" });
    expect(within(files).getByText("Live files")).toBeVisible();
    expect(within(simulator).getByText("Live ios-simulator")).toBeVisible();
    expect(simulator).toHaveAttribute("data-focused", "true");
    expect(files).not.toHaveAttribute("data-focused");
    expect(screen.queryByText("Live canvas")).not.toBeInTheDocument();
  });

  it("pulls a shared tile edge in by the tile inset, which is 0 because panes share their edges, and leaves the dock's own edges alone", () => {
    render(<TiledDock initial={tiledState()} />);
    const [first, second] = ["Files", "iOS Simulator"].map(
      (name) => screen.getByRole("region", { name }).style,
    );
    // The inset is a stylesheet variable, 0px at every width: two tiles touch.
    const inset = "var(--octant-tile-inset, 0px)";
    expect(first?.left).toBe("calc(0% + 0px)");
    expect(first?.width).toBe(`calc(50% - ${inset})`);
    expect(second?.left).toBe(`calc(50% + ${inset})`);
    expect(second?.width).toBe(`calc(50% - ${inset})`);
    expect(first?.top).toBe("calc(0% + 0px)");
    expect(first?.height).toBe("calc(100% - 0px)");
  });

  it("keeps an 8px divider hit area centred on the edge between two tiles", () => {
    render(<TiledDock initial={tiledState()} />);
    const divider = screen.getByRole("separator", { name: "Resize Files and iOS Simulator" }).style;
    expect(divider.width).toBe("8px");
    expect(divider.left).toBe("calc(50% - 4px)");
  });

  describe("the Environment card", () => {
    const card = () => screen.getByRole("region", { name: "Environment" });

    it("heads Environment with its own header and names it once", () => {
      render(<TiledDock initial={opened("environment")} />);
      const head = card().querySelector("header");
      expect(head).not.toBeNull();
      expect(within(card()).getAllByRole("heading")).toHaveLength(1);
      expect(
        within(head as HTMLElement).getByRole("heading", { level: 2, name: "Environment" }),
      ).toBeVisible();
      expect(
        within(head as HTMLElement).getByRole("button", { name: "Close Environment" }),
      ).toBeVisible();
      // Its content is what the section held, under that head.
      expect(within(card()).getByText("Live environment")).toBeVisible();
    });

    it("draws no tool column, handle or bar while only Environment is open", () => {
      const { container } = render(<TiledDock initial={opened("environment")} />);
      expect(card()).toBeVisible();
      expect(document.querySelector(".dock-tool-column")).toBeNull();
      expect(document.querySelector(".right-utility-dock__content")).toBeNull();
      expect(screen.queryByRole("separator")).toBeNull();
      expect(container.querySelector(".right-utility-dock__toolbar")).toBeNull();
    });

    it("keeps its width and place when a Browser opens beside it", () => {
      const { unmount } = render(<TiledDock initial={opened("environment")} />);
      const before = card().style.width;
      unmount();
      render(<TiledDock initial={opened("environment", "browser")} />);
      expect(card().style.width).toBe(before);
      expect(before).toBe("308px");
    });

    it("opens a Browser in the tool columns, never inside the card", () => {
      render(<TiledDock initial={opened("environment", "browser")} />);
      const column = document.querySelector(".dock-body") as HTMLElement;
      expect(column).not.toBeNull();
      expect(within(column).getByText(/Live browser/)).toBeVisible();
      expect(within(card()).queryByText(/Live browser/)).toBeNull();
      expect(column.contains(card())).toBe(false);
    });

    it("keeps the tool in view when Environment is brought to the front", () => {
      render(
        <TiledDock
          initial={selectUtilityTabState(opened("browser", "environment"), "environment")}
        />,
      );
      expect(screen.getByText(/Live browser/)).toBeVisible();
      expect(card()).toBeVisible();
    });

    it("flows minimised cards after the card's content, not pinned to its foot", () => {
      const state = opened("environment", "browser");
      const browserTab = state.tabs.find((tab) => tab.surface === "browser");
      render(<TiledDock initial={minimiseUtilityTool(state, browserTab?.id ?? "")} />);
      const minimised = card().querySelector('[data-dock-card="browser"]');
      expect(minimised).not.toBeNull();
      const body = minimised?.closest(".floating-environment__body");
      expect(body).not.toBeNull();
      // Environment's own content comes first, the shelf after it.
      const own = within(card()).getByText("Live environment");
      expect(
        own.compareDocumentPosition(minimised as Element) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(document.querySelector(".dock-tool-column")).toBeNull();
    });

    it("keeps the shelf where it was when Environment is not open", () => {
      const state = opened("files", "browser");
      const browserTab = state.tabs.find((tab) => tab.surface === "browser");
      render(<TiledDock initial={minimiseUtilityTool(state, browserTab?.id ?? "")} />);
      expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
      expect(
        document.querySelector(
          '.right-utility-dock__content > .dock-shelf [data-dock-card="browser"]',
        ) ?? document.querySelector('.right-utility-dock__content [data-dock-card="browser"]'),
      ).not.toBeNull();
    });

    it("opens the Environment card from the tray's button and leaves the keyboard on that button", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={opened("files")} />);
      expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
      await user.click(toolButton("Environment"));
      expect(card()).toBeVisible();
      expect(toolButton("Environment")).toHaveFocus();
    });

    it("draws the Environment card with the sheet's corners, not the float recipe's larger ones", () => {
      expect(ruleBody(dockStylesheet, ".shell-frame__environment > .floating-environment")).toMatch(
        /border-radius:\s*var\(--oct-radius-md\)/,
      );
    });

    it("closes Environment from its Close button and hands the keyboard to the tray's Environment button", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={opened("environment", "files")} />);
      // The card is open, and the keyboard is still on the tray's button.
      toolButton("Environment").focus();
      expect(card()).toBeVisible();
      expect(toolButton("Environment")).toHaveFocus();
      await user.click(within(card()).getByRole("button", { name: "Close Environment" }));
      expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
      await waitFor(() => expect(toolButton("Environment")).toHaveFocus());
      expect(screen.getByText(/Live files/)).toBeVisible();
    });

    it("closes Environment from Escape inside it, and not from Escape in the thread", async () => {
      const user = userEvent.setup();
      render(
        <>
          <main>
            <button type="button">Thread</button>
          </main>
          <TiledDock initial={opened("environment")} />
        </>,
      );
      await user.click(screen.getByRole("button", { name: "Thread" }));
      await user.keyboard("{Escape}");
      expect(card()).toBeVisible();
      within(card()).getByRole("button", { name: "Close Environment" }).focus();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
      await waitFor(() => expect(toolButton("Environment")).toHaveFocus());
    });

    it("keeps Environment open when the person clicks in the thread", async () => {
      const user = userEvent.setup();
      render(
        <>
          <main>
            <button type="button">Thread</button>
          </main>
          <TiledDock initial={opened("environment", "browser")} />
        </>,
      );
      await user.click(screen.getByRole("button", { name: "Thread" }));
      await user.click(screen.getByText(/Live browser/));
      expect(card()).toBeVisible();
    });
  });

  it("shows a hidden open tool beside the focused tile when its button is pressed", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={rowState()} />);
    expect(toolButton("Environment")).toHaveAttribute("aria-description", "Open");
    expect(toolButton("Environment")).toHaveAttribute("aria-pressed", "false");
    await user.click(toolButton("Environment"));
    expect(screen.getByRole("region", { name: "Environment" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Review" })).toBeVisible();
    expect(toolButton("Environment")).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps a shown tool mounted while focus moves, a divider moves and another tile joins", async () => {
    const user = userEvent.setup();
    mounts.clear();
    render(<TiledDock initial={rowState()} />);
    expect(mounts.get("files")).toBe(1);
    expect(mounts.get("review")).toBe(1);

    await user.click(within(screen.getByRole("region", { name: "Files" })).getByText("Live files"));
    expect(screen.getByRole("region", { name: "Files" })).toHaveAttribute("data-focused", "true");

    screen.getByRole("separator", { name: "Resize Files and Review" }).focus();
    await user.keyboard("{ArrowRight}");

    await user.pointer({ target: toolButton("Environment"), keys: "[MouseRight]" });
    await user.click(await screen.findByRole("menuitem", { name: "Show below" }));
    expect(screen.getByRole("region", { name: "Environment" })).toBeVisible();

    expect(mounts.get("files")).toBe(1);
    expect(mounts.get("review")).toBe(1);
  });

  it("hides a tile without closing its tool", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={rowState()} />);
    await arrange(user, "Review", "Hide from view");
    expect(screen.queryByText("Live review")).not.toBeInTheDocument();
    expect(screen.getByText("Live files")).toBeVisible();
    expect(toolButton("Review")).toHaveAttribute("aria-description", "Open");
    expect(toolButton("Review")).toHaveAttribute("aria-pressed", "false");
  });

  it("says a tile is unavailable inside that tile and shows no other pane's content", () => {
    render(
      <TiledDock
        initial={tiledState()}
        resolveSurface={(id) =>
          id === "files"
            ? { kind: "unavailable", reason: "thread-required", surface: surface(id) }
            : { kind: "surface", surface: surface(id) }
        }
      />,
    );
    const files = screen.getByRole("region", { name: "Files" });
    expect(within(files).getByText("Files is unavailable")).toBeVisible();
    expect(within(files).queryByText("Live files")).not.toBeInTheDocument();
    expect(screen.getByText("Live ios-simulator")).toBeVisible();
  });

  it("draws no head over its panes when the row lives in the thread's header", () => {
    render(<TiledDock initial={rowState()} />);
    // A pane's bar is the top row, on the thread header's line.
    expect(document.querySelector(".right-utility-dock__toolbar")).toBeNull();
    expect(document.querySelector('[data-dock-lead="tiles"] .dock-tile__bar')).not.toBeNull();
    expect(screen.queryByRole("tablist", { name: "Open tools" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add tool" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show another tool" })).toBeNull();
  });

  it("leaves the dock header's empty space to the window's one drag layer", () => {
    render(<TiledDock initial={rowState()} />);
    expect(document.querySelector(".right-utility-dock__toolbar .window-drag-region")).toBeNull();
  });

  it("moves the window by the empty run of a tile's bar in the top row, and takes a press on its name, its tabs and its controls", () => {
    const held = () => {
      const bars = [...document.querySelectorAll('[data-dock-tile-edge="top"] > .dock-tile__bar')];
      for (const bar of bars) {
        expect(bar.querySelector("button")).not.toBeNull();
        expect(controlsTheWindowTakes(bar)).toEqual([]);
        expect(runsTheWindowMisses(bar)).toEqual([]);
      }
      return bars.length;
    };
    const { unmount } = render(<TiledDock initial={rowState()} />);
    expect(held()).toBe(2);
    // A tile with no tabs is picked up by its name: the mark and the word, as
    // tall as a control, and not the run beside them.
    const name = screen.getByText("Files", { selector: ".dock-tile__name" });
    const handle = name.closest(".window-no-drag");
    expect(handle).toHaveClass("dock-tile__handle");
    expect(handle?.querySelector("svg")).not.toBeNull();
    expect(ruleBody(dockStylesheet, ".dock-tile__handle")).not.toMatch(/flex:\s*1|flex-grow/);
    unmount();

    // A tile that leads with its tabs is picked up by one of them, the whole
    // chip, and the run after the last tab is the window's.
    render(<TiledDock initial={opened("files", "browser")} />);
    expect(held()).toBe(1);
    const chips = [...document.querySelectorAll(".dock-tile__bar .content-tab")];
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) expect(chip).toHaveClass("window-no-drag");
  });

  it("keeps the drawer's tool buttons and close button out of the drag region", () => {
    render(<TiledDock initial={opened("files", "environment")} narrow />);
    const header = document.querySelector(".right-utility-dock__toolbar") as HTMLElement;
    for (const button of within(header).getAllByRole("button")) {
      expect(button).toHaveClass("window-no-drag");
    }
  });

  it("puts the row in the drawer's header and replaces the shown tool when another is pressed", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={opened("files", "environment")} narrow />);
    const header = document.querySelector(".right-utility-dock__toolbar") as HTMLElement;
    const row = within(header).getByRole("toolbar", { name: "Tools" });
    expect(screen.getAllByRole("toolbar", { name: "Tools" })).toHaveLength(1);
    expect(within(row).getByRole("button", { name: "Environment" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(row).getByRole("button", { name: "Files" })).not.toHaveAttribute(
      "data-pane-drag",
    );
    await user.click(within(row).getByRole("button", { name: "Files" }));
    expect(screen.getByText("Live files")).toBeVisible();
    expect(screen.queryByText("Live environment")).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Files" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(row).getByRole("button", { name: "Review" }));
    expect(screen.getByText("Live review")).toBeVisible();
    expect(screen.queryByText("Live files")).not.toBeInTheDocument();
  });

  it("shows only the focused tool in the narrow presentation", () => {
    render(<TiledDock initial={tiledState()} narrow />);
    expect(screen.getByText("Live ios-simulator")).toBeVisible();
    expect(screen.queryByText("Live files")).not.toBeInTheDocument();
  });

  it("has no strip tablist when every open tool is shown, and keeps one bar per tile", () => {
    render(<TiledDock initial={showUtilityTabBeside(opened("files", "artifacts"), "files")} />);
    expect(screen.queryByRole("tablist", { name: "Open tools" })).not.toBeInTheDocument();
    for (const name of ["Files", "Artifacts"]) {
      const region = screen.getByRole("region", { name });
      expect(region.querySelectorAll(".dock-tile__bar")).toHaveLength(1);
      expect(within(region).getAllByText(name)).toHaveLength(1);
    }
  });

  it("gives a single tool the one pane bar and marks the other open tool on its button", () => {
    render(<TiledDock initial={opened("files", "environment")} />);
    expect(document.querySelectorAll(".dock-tile__bar")).toHaveLength(1);
    expect(toolButton("Environment")).toHaveAttribute("aria-pressed", "true");
    expect(toolButton("Files")).toHaveAttribute("aria-description", "Open");
  });

  it("resizes a column pair from the keyboard through a separator named for the tools it divides", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={tiledState()} />);
    const divider = screen.getByRole("separator", { name: "Resize Files and iOS Simulator" });
    expect(divider).toHaveAttribute("aria-orientation", "vertical");
    const before = Number(divider.getAttribute("aria-valuenow"));
    divider.focus();
    await user.keyboard("{ArrowRight}");
    expect(
      Number(
        screen
          .getByRole("separator", { name: "Resize Files and iOS Simulator" })
          .getAttribute("aria-valuenow"),
      ),
    ).toBeGreaterThan(before);
  });

  it("resets a divider to an even split of its pair on a double click", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={tiledState()} />);
    const name = "Resize Files and iOS Simulator";
    const value = () =>
      Number(screen.getByRole("separator", { name }).getAttribute("aria-valuenow"));
    screen.getByRole("separator", { name }).focus();
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(value()).not.toBe(50);
    await user.dblClick(screen.getByRole("separator", { name }));
    expect(value()).toBe(50);
  });

  /** A pointer event with a position, which jsdom's own events do not carry. */
  function pointerAt(
    kind: "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel",
    target: Element,
    clientX: number,
    clientY: number,
  ) {
    const event = createEvent[kind](target, { button: 0 });
    Object.defineProperties(event, {
      clientX: { value: clientX },
      clientY: { value: clientY },
      pointerId: { value: 1 },
    });
    fireEvent(target, event);
  }

  /** Presses on a source and travels far enough to be a drag, ending at the point. */
  function dragTo(source: Element, clientX: number, clientY: number) {
    pointerAt("pointerDown", source, 10, 10);
    // The first move past the threshold lifts the pane and draws the zones; the
    // next one finds the zone under the pointer.
    pointerAt("pointerMove", document.body, clientX, clientY);
    pointerAt("pointerMove", document.body, clientX, clientY);
  }

  it("moves a tile when its bar is dragged onto another tile's edge, and shows the edge while over it", async () => {
    render(<TiledDock initial={tiledState()} />);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 100 }),
    );
    const files = screen.getByRole("region", { name: "Files" });
    const mounted = new Map(mounts);
    dragTo(files.querySelector(".dock-tile__lead") as Element, 95, 50);
    const zone = document.querySelector('[data-dock-place-zone="ios-simulator"]') as HTMLElement;
    expect(document.querySelector('[data-dock-place-zone="files"]')).toBeNull();
    expect(zone.querySelector("[data-drop-edge='right']")).not.toBeNull();
    // A label with the tool's name follows the pointer.
    expect(document.querySelector(".workspace-drag-preview")).toHaveTextContent("Files");
    pointerAt("pointerUp", document.body, 95, 50);
    // Files is now the right-hand column; the divider is named for its new order.
    expect(
      await screen.findByRole("separator", { name: "Resize iOS Simulator and Files" }),
    ).toBeInTheDocument();
    expect(document.querySelector(".dock-tiles__drag-shield")).toBeNull();
    expect(document.querySelector(".workspace-drag-preview")).toBeNull();
    // A move never remounts a tool, so it can never open, close or reload a
    // page or a shell: both tools are the ones that were mounted before it.
    expect(new Map(mounts)).toEqual(mounted);
  });

  it("picks a pane up by its bar but never by one of the bar's controls", () => {
    render(<TiledDock initial={tiledState()} />);
    const files = screen.getByRole("region", { name: "Files" });
    const bar = files.querySelector(".dock-tile__bar") as HTMLElement;
    expect(bar).toHaveAttribute("data-pane-drag", "true");
    // The platform's own drag-and-drop is not used: it never began in the
    // desktop window.
    expect(bar).not.toHaveAttribute("draggable");
    // A press that began on Close is Close's: no drag starts from it.
    const close = within(files).getByRole("button", { name: "Close Files" });
    pointerAt("pointerDown", close, 10, 10);
    pointerAt("pointerMove", document.body, 60, 60);
    expect(document.querySelector(".dock-tiles__drag-shield")).toBeNull();
    expect(files).not.toHaveAttribute("data-moving");
    pointerAt("pointerUp", document.body, 60, 60);
    // The bar's own run lifts the pane, and Escape puts everything back.
    pointerAt("pointerDown", bar, 10, 10);
    pointerAt("pointerMove", document.body, 60, 60);
    expect(files).toHaveAttribute("data-moving", "true");
    expect(document.querySelector('[data-dock-place-zone="ios-simulator"]')).not.toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(files).not.toHaveAttribute("data-moving");
    expect(document.querySelector(".dock-tiles__drag-shield")).toBeNull();
    expect(
      screen.getByRole("separator", { name: "Resize Files and iOS Simulator" }),
    ).toBeInTheDocument();
  });

  it("leaves a pane where it is when its bar is only pressed, or released outside every place", () => {
    render(<TiledDock initial={tiledState()} />);
    const files = screen.getByRole("region", { name: "Files" });
    const bar = files.querySelector(".dock-tile__bar") as HTMLElement;
    // A press that travels less than the threshold is a click: nothing lifts.
    pointerAt("pointerDown", bar, 10, 10);
    pointerAt("pointerMove", document.body, 12, 11);
    expect(files).not.toHaveAttribute("data-moving");
    expect(document.querySelector(".dock-tiles__drag-shield")).toBeNull();
    pointerAt("pointerUp", document.body, 12, 11);
    // A drag released where no zone is (every rectangle is empty here) moves nothing.
    pointerAt("pointerDown", bar, 10, 10);
    pointerAt("pointerMove", document.body, 300, 300);
    expect(files).toHaveAttribute("data-moving", "true");
    pointerAt("pointerUp", document.body, 300, 300);
    expect(files).not.toHaveAttribute("data-moving");
    expect(
      screen.getByRole("separator", { name: "Resize Files and iOS Simulator" }),
    ).toBeInTheDocument();
  });

  it("offers no place beside another pane where the window cannot hold two columns", () => {
    let state = openUtilityTabState({ tabs: [] }, "files");
    state = openUtilityTabBesideState(state, "artifacts", "artifacts", "stacked");
    render(<TiledDock columnsFit={false} initial={state} />);
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 100 }));
    const canvas = screen.getByRole("region", { name: "Artifacts" });
    // The pointer is at the far right edge: with columns it would be "right of".
    dragTo(canvas.querySelector(".dock-tile__bar") as Element, 98, 20);
    const zone = document.querySelector('[data-dock-place-zone="files"]') as HTMLElement;
    expect(zone.querySelector("[data-drop-edge='right']")).toBeNull();
    expect(zone.querySelector("[data-drop-edge='top']")).not.toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    bounds.mockRestore();
  });

  it("leaves the moves beside another pane out of the Arrange menu there too", async () => {
    const user = userEvent.setup();
    let state = openUtilityTabState({ tabs: [] }, "files");
    state = openUtilityTabBesideState(state, "artifacts", "artifacts", "stacked");
    render(<TiledDock columnsFit={false} initial={state} />);
    openArrange("Artifacts");
    expect(await screen.findByRole("menuitem", { name: /above Files/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Move right" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /right of Files/ })).toBeNull();
  });

  it("takes a dragged pane to the bottom panel from a zone over the thread's foot", () => {
    const onMove = vi.fn();
    const stage = document.createElement("div");
    stage.className = "primary-workspace-layer";
    document.body.append(stage);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 600 }),
    );
    try {
      render(<TiledDock bottom={{ surfaces: ["files"], onMove }} initial={tiledState()} />);
      // The simulator cannot stand in the panel, so it is offered no zone.
      const simulator = screen.getByRole("region", { name: "iOS Simulator" });
      dragTo(simulator.querySelector(".dock-tile__bar") as Element, 200, 500);
      expect(document.querySelector("[data-dock-bottom-zone]")).toBeNull();
      fireEvent.keyDown(document.body, { key: "Escape" });
      const files = screen.getByRole("region", { name: "Files" });
      pointerAt("pointerDown", files.querySelector(".dock-tile__bar") as Element, 10, 10);
      pointerAt("pointerMove", document.body, 200, 500);
      // The zone is marked for the whole drag and lit while the pointer is in it.
      const zone = document.querySelector("[data-dock-bottom-zone]") as HTMLElement;
      expect(within(zone).getByText("Bottom panel")).toBeInTheDocument();
      expect(zone.querySelector("[data-over='true']")).toBeNull();
      pointerAt("pointerMove", document.body, 200, 500);
      expect(zone.querySelector("[data-over='true']")).not.toBeNull();
      pointerAt("pointerUp", document.body, 200, 500);
      expect(onMove).toHaveBeenCalledWith("files");
      expect(document.querySelector("[data-dock-bottom-zone]")).toBeNull();
    } finally {
      stage.remove();
    }
  });

  it("offers the same placement from the menu of a tile's bar", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={tiledState()} />);
    openArrange("Files");
    await user.click(await screen.findByRole("menuitem", { name: "Move right of iOS Simulator" }));
    expect(
      await screen.findByRole("separator", { name: "Resize iOS Simulator and Files" }),
    ).toBeInTheDocument();
  });

  it("offers Show below and Close in a hidden tool's context menu", async () => {
    render(<TiledDock initial={opened("files", "environment")} />);
    expect(await menuOf("Files")).toEqual(["Show below", "Close Files"]);
  });

  it("offers the moves that are possible, then Show alone and Hide from view, in a tile's Arrange menu", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={tiledState()} />);
    const items = async (tool: string) => {
      openArrange(tool);
      const found = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
      await user.keyboard("{Escape}");
      return found;
    };
    expect(await items("Files")).toEqual([
      "Move right",
      "Move right of iOS Simulator",
      "Move above iOS Simulator",
      "Move below iOS Simulator",
      "Show alone",
      "Hide from view",
    ]);
    expect(await items("iOS Simulator")).toEqual([
      "Move left",
      "Move left of Files",
      "Move above Files",
      "Move below Files",
      "Show alone",
      "Hide from view",
    ]);
  });

  it("offers the same arranging, and Close, from a shown tool's button", async () => {
    render(<TiledDock initial={rowState()} />);
    expect(await menuOf("Files")).toEqual([
      "Show alone",
      "Hide from view",
      "Move right",
      "Close Files",
    ]);
    expect(await menuOf("Review")).toEqual([
      "Show alone",
      "Hide from view",
      "Move left",
      "Close Review",
    ]);
    expect(await menuOf("Environment")).toEqual(["Show below", "Close Environment"]);
  });

  it("offers a new shell on the Terminal button and a new page on the Browser button", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={opened("files")} />);
    expect(await menuOf("Terminal")).toEqual(["New Terminal"]);
    expect(await menuOf("Browser")).toEqual(["New Browser page"]);
    await user.pointer({ target: toolButton("Browser"), keys: "[MouseRight]" });
    await user.click(await screen.findByRole("menuitem", { name: "New Browser page" }));
    expect(screen.getByRole("region", { name: "Browser" })).toBeVisible();
    expect(await menuOf("Browser")).toEqual([
      "Minimise to card",
      "New Browser page",
      "Close Browser",
    ]);
  });

  it("opens a tool button's menu from the keyboard with Shift+F10", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={opened("files", "environment")} />);
    toolButton("Files").focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect(await screen.findByRole("menuitem", { name: "Close Files" })).toBeVisible();
  });

  it("closes a tool from its tile, as its strip tab's close does", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={tiledState()} />);
    await user.click(screen.getByRole("button", { name: "Close Files" }));
    expect(screen.queryByText("Live files")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Files" })).not.toBeInTheDocument();
  });

  it("offers only Close for the only tool on screen", async () => {
    render(<TiledDock initial={opened("files")} />);
    expect(await menuOf("Files")).toEqual(["Close Files"]);
  });

  it("closes a tool from its button's menu", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={opened("files", "environment")} />);
    await user.pointer({ target: toolButton("Environment"), keys: "[MouseRight]" });
    await user.click(await screen.findByRole("menuitem", { name: "Close Environment" }));
    expect(screen.queryByRole("region", { name: "Environment" })).not.toBeInTheDocument();
    expect(toolButton("Environment")).toHaveAttribute("aria-pressed", "false");
  });

  it("tiles a tool dragged from its button and dropped on the right third of the dock body", async () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: 300, height: 300 }));
    try {
      render(<TiledDock initial={opened("files", "environment")} />);
      expect(toolButton("Files")).toHaveAttribute("data-pane-drag", "true");
      dragTo(toolButton("Files"), 280, 100);
      const shield = document.querySelector(".dock-tiles__drag-shield");
      if (shield === null) throw new Error("Expected the drop target over the dock body.");
      expect(shield.querySelector(".dock-tiles__drop")).toHaveAttribute("data-drop-edge", "right");
      pointerAt("pointerUp", document.body, 280, 100);
      await waitFor(() => expect(screen.getByRole("region", { name: "Files" })).toBeVisible());
      expect(screen.getByRole("region", { name: "Environment" })).toBeVisible();
      expect(document.querySelector(".dock-tiles__drag-shield")).toBeNull();
    } finally {
      rect.mockRestore();
    }
  });

  /** jsdom's pointer events carry no position, so each one is built and given its own. */
  function pointer(
    kind: "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel",
    target: Element,
    clientX = 0,
  ) {
    const event = createEvent[kind](target, { button: 0 });
    Object.defineProperties(event, { clientX: { value: clientX }, pointerId: { value: 1 } });
    fireEvent(target, event);
  }

  it("keeps the first tool mounted when a second one is shown and when it is hidden again", async () => {
    const user = userEvent.setup();
    mounts.clear();
    render(<TiledDock initial={opened("files", "artifacts")} />);
    expect(mounts.get("artifacts")).toBe(1);
    await user.click(toolButton("Files"));
    expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
    await arrange(user, "Files", "Hide from view");
    expect(screen.queryByRole("region", { name: "Files" })).not.toBeInTheDocument();
    expect(mounts.get("artifacts")).toBe(1);
    expect(mounts.get("files")).toBe(1);
  });

  it("keeps the second column's tool mounted when the only tile of the first column is hidden", async () => {
    const user = userEvent.setup();
    mounts.clear();
    render(<TiledDock initial={tiledState()} />);
    await arrange(user, "Files", "Hide from view");
    expect(screen.getByText("Live ios-simulator")).toBeVisible();
    expect(mounts.get("ios-simulator")).toBe(1);
  });

  it("keeps a tool mounted when its tile is moved", async () => {
    const user = userEvent.setup();
    mounts.clear();
    render(<TiledDock initial={tiledState()} />);
    await arrange(user, "iOS Simulator", "Move left");
    expect(screen.getByRole("region", { name: "iOS Simulator" })).toBeVisible();
    await arrange(user, "iOS Simulator", "Move down");
    expect(mounts.get("files")).toBe(1);
    expect(mounts.get("ios-simulator")).toBe(1);
  });

  it("keeps the other tiles on screen when the focused tile's tool is unavailable", () => {
    render(
      <TiledDock
        initial={tiledState()}
        resolveSurface={(id) =>
          id === "ios-simulator"
            ? { kind: "unavailable", reason: "thread-required", surface: surface(id) }
            : { kind: "surface", surface: surface(id) }
        }
      />,
    );
    expect(
      within(screen.getByRole("region", { name: "iOS Simulator" })).getByText(
        "iOS Simulator is unavailable",
      ),
    ).toBeVisible();
    expect(screen.getByText("Live files")).toBeVisible();
  });

  it("keeps a single Browser page's tab and the new-page button in the tile's bar when stacked", () => {
    const page = "10000000-0000-4000-8000-000000000001";
    let state = openUtilityTabState({ tabs: [] }, "files");
    state = addUtilityTabState(state, "browser", page);
    state = showUtilityTabBelow(state, "files");
    render(<TiledDock initial={state} />);
    const region = screen.getByRole("region", { name: "Browser" });
    const bar = region.querySelector(".dock-tile__bar") as HTMLElement;
    const pages = within(bar).getByRole("tablist", { name: "Browser pages" });
    expect(within(pages).getAllByRole("tab")).toHaveLength(1);
    expect(within(pages).getByRole("button", { name: "New Browser page" })).toBeVisible();
  });

  it("keeps a lone Browser's page tab and new-page button in its pane bar", () => {
    const page = "10000000-0000-4000-8000-000000000001";
    const state = addUtilityTabState(openUtilityTabState({ tabs: [] }, "files"), "browser", page);
    render(<TiledDock initial={state} />);
    const region = screen.getByRole("region", { name: "Browser" });
    const bar = region.querySelector(".dock-tile__bar") as HTMLElement;
    const pages = within(bar).getByRole("tablist", { name: "Browser pages" });
    expect(within(pages).getAllByRole("tab")).toHaveLength(1);
    expect(within(pages).getByRole("button", { name: "New Browser page" })).toBeVisible();
  });

  it("draws a Browser page's own icon in its tab and the globe when it has none", () => {
    const withIcon = "10000000-0000-4000-8000-000000000001";
    const without = "10000000-0000-4000-8000-000000000002";
    let state = openUtilityTabState({ tabs: [] }, "files");
    state = addUtilityTabState(state, "browser", withIcon);
    state = addUtilityTabState(state, "browser", without);
    state = showUtilityTabBeside(state, "files");
    render(
      <TiledDock
        initial={state}
        pageIcon={(id) => (id === withIcon ? { src: ICON } : undefined)}
      />,
    );
    const tabs = within(screen.getByRole("tablist", { name: "Browser pages" })).getAllByRole("tab");
    const image = tabs[0]?.querySelector("img");
    expect(image).toHaveAttribute("src", ICON);
    expect(image).toHaveAttribute("alt", "");
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(image).toHaveAttribute("draggable", "false");
    expect(tabs[1]?.querySelector("img")).toBeNull();
    fireEvent.error(image as HTMLImageElement);
    expect(tabs[0]?.querySelector("img")).toBeNull();
  });

  it("makes the Browser tile's bar its row of pages, naming the Browser once", () => {
    const pageOne = "10000000-0000-4000-8000-000000000001";
    const pageTwo = "10000000-0000-4000-8000-000000000002";
    let state = openUtilityTabState({ tabs: [] }, "files");
    state = addUtilityTabState(state, "browser", pageOne);
    state = addUtilityTabState(state, "browser", pageTwo);
    state = showUtilityTabBeside(state, "files");
    render(<TiledDock initial={state} />);
    const region = screen.getByRole("region", { name: "Browser" });
    const bar = region.querySelector(".dock-tile__bar");
    expect(bar).not.toBeNull();
    expect(
      within(bar as HTMLElement).getByRole("tablist", { name: "Browser pages" }),
    ).toBeVisible();
    expect(region.querySelectorAll(".dock-browser-pages")).toHaveLength(1);
    expect(
      within(screen.getByRole("tablist", { name: "Browser pages" })).getAllByRole("tab")[1],
    ).toHaveAttribute("aria-selected", "true");
  });

  it("moves keyboard focus to the tool's button when its tile is hidden from its menu", async () => {
    const user = userEvent.setup();
    render(<TiledDock initial={tiledState()} />);
    await arrange(user, "Files", "Hide from view");
    await waitFor(() => expect(toolButton("Files")).toHaveFocus());
  });

  it("moves keyboard focus to the dock toggle when the hidden tool has no button of its own", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button data-dock-opener="true" type="button">
          Toggle
        </button>
        <TiledDock initial={showUtilityTabBeside(opened("files", "vitals"), "files")} />
      </>,
    );
    await arrange(user, "Vitals", "Hide from view");
    await waitFor(() => expect(screen.getByRole("button", { name: "Toggle" })).toHaveFocus());
  });

  it("focuses a tile when a pointer lands in content portalled into it from elsewhere", async () => {
    const user = userEvent.setup();
    function Portalled() {
      const [host, setHost] = useState<Element | null>(null);
      useEffect(() => {
        setHost(document.querySelector('[data-dock-tile="files"] .right-utility-dock__tool'));
      }, []);
      return host === null
        ? null
        : createPortal(<button type="button">Inside the portal</button>, host);
    }
    render(
      <>
        <TiledDock initial={tiledState()} />
        <Portalled />
      </>,
    );
    expect(screen.getByRole("region", { name: "iOS Simulator" })).toHaveAttribute(
      "data-focused",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Inside the portal" }));
    expect(screen.getByRole("region", { name: "Files" })).toHaveAttribute("data-focused", "true");
  });

  it("drops a divider's preview and its shield when the drag is cancelled", () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: 1000, height: 600 }));
    try {
      render(<TiledDock initial={tiledState()} />);
      const divider = screen.getByRole("separator", { name: "Resize Files and iOS Simulator" });
      pointer("pointerDown", divider, 500);
      expect(document.querySelector(".dock-tiles__resize-shield")).not.toBeNull();
      // A held divider keeps the native Browser page in the window.
      expect(document.querySelector(RENDERER_OVERLAY_SELECTOR)).toBeNull();
      pointer("pointerMove", divider, 700);
      expect(Number(divider.getAttribute("aria-valuenow"))).toBeGreaterThan(50);
      pointer("pointerCancel", divider, 700);
      expect(document.querySelector(".dock-tiles__resize-shield")).toBeNull();
      expect(
        screen
          .getByRole("separator", { name: "Resize Files and iOS Simulator" })
          .getAttribute("aria-valuenow"),
      ).toBe("50");
    } finally {
      rect.mockRestore();
    }
  });

  it("clears the drag shield when the divider under the pointer goes away", () => {
    const { rerender } = render(<TiledDock initial={tiledState()} />);
    pointer(
      "pointerDown",
      screen.getByRole("separator", { name: "Resize Files and iOS Simulator" }),
      500,
    );
    expect(document.querySelector(".dock-tiles__resize-shield")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close Files" }));
    rerender(<TiledDock initial={tiledState()} />);
    expect(document.querySelector(".dock-tiles__resize-shield")).toBeNull();
  });

  it("reports the range a separator can really reach and goes to its ends with Home and End", async () => {
    const user = userEvent.setup();
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: 600, height: 600 }));
    try {
      render(<TiledDock initial={tiledState()} />);
      const divider = () =>
        screen.getByRole("separator", { name: "Resize Files and iOS Simulator" });
      // Two 280px columns in 600px: the pair may trade only 280/600 to 320/600.
      expect(divider()).toHaveAttribute("aria-valuemin", "47");
      expect(divider()).toHaveAttribute("aria-valuemax", "53");
      divider().focus();
      await user.keyboard("{End}");
      expect(divider()).toHaveAttribute("aria-valuenow", "53");
      await user.keyboard("{Home}");
      expect(divider()).toHaveAttribute("aria-valuenow", "47");
    } finally {
      rect.mockRestore();
    }
  });

  it("stacks the columns when the area cannot give two columns 280px each", () => {
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("dock-tiles") ? 500 : 0;
      });
    try {
      render(<TiledDock initial={tiledState()} />);
      expect(document.querySelector(".dock-tiles")).toHaveAttribute("data-stacked", "true");
      // The columns stay resizable, along the vertical axis.
      expect(
        screen.getByRole("separator", { name: "Resize Files and iOS Simulator" }),
      ).toHaveAttribute("aria-orientation", "horizontal");
      expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
    } finally {
      width.mockRestore();
    }
  });

  // A tile's box is its share of the surface; the frame's gap is then taken off
  // each edge it shares with a neighbour, so the height is a calc of both.
  const pixelsOf = (name: string, total: number) => {
    const height = screen.getByRole("region", { name }).style.height;
    const share = Number.parseFloat(/calc\(([\d.]+)%/.exec(height)?.[1] ?? "NaN");
    return (share / 100) * total;
  };

  function tileState(
    columns: ReadonlyArray<ReadonlyArray<readonly [RightUtilityDockSurfaceId, number]>>,
    shares: ReadonlyArray<number>,
    active: RightUtilityDockSurfaceId,
  ): ThreadUtilityDockState {
    return {
      tabs: columns.flat().map(([id]) => ({ id, surface: id })),
      active,
      layout: {
        columns: columns.map((tiles, index) => ({
          share: shares[index] ?? 1,
          tiles: tiles.map(([tabId, share]) => ({ tabId, share })),
        })),
      },
    };
  }

  it("keeps every tile at its floor height when one is added to a column already near it", () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: 848, height: 848 }));
    try {
      // The shares an added third tile leaves a tile that was at its floor.
      render(
        <TiledDock
          initial={tileState(
            [
              [
                ["files", 0.11],
                ["artifacts", 0.557],
                ["plan", 0.333],
              ],
              [["ios-simulator", 1]],
            ],
            [0.5, 0.5],
            "plan",
          )}
        />,
      );
      for (const name of ["Files", "Artifacts", "Plan"]) {
        expect(pixelsOf(name, 848)).toBeGreaterThanOrEqual(139.5);
      }
    } finally {
      rect.mockRestore();
    }
  });

  it("keeps every tile at its floor height when the columns stack", () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: 500, height: 700 }));
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("dock-tiles") ? 500 : 0;
      });
    try {
      render(
        <TiledDock
          initial={tileState(
            [
              [
                ["files", 0.9],
                ["artifacts", 0.1],
              ],
              [["ios-simulator", 1]],
            ],
            [0.6, 0.4],
            "files",
          )}
        />,
      );
      expect(document.querySelector(".dock-tiles")).toHaveAttribute("data-stacked", "true");
      for (const name of ["Files", "Artifacts", "iOS Simulator"]) {
        expect(pixelsOf(name, 700)).toBeGreaterThanOrEqual(139.5);
      }
    } finally {
      width.mockRestore();
      rect.mockRestore();
    }
  });

  it("scrolls with every tile at its floor when stacked tiles cannot fit the dock", () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: 500, height: 200 }));
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("dock-tiles") ? 500 : 0;
      });
    try {
      render(<TiledDock initial={tiledState()} />);
      const surfaceEl = document.querySelector<HTMLElement>(".dock-tiles__surface");
      expect(surfaceEl?.style.height).toBe("280px");
      expect(pixelsOf("Files", 280)).toBeCloseTo(140);
      expect(pixelsOf("iOS Simulator", 280)).toBeCloseTo(140);
    } finally {
      width.mockRestore();
      rect.mockRestore();
    }
  });

  it("abandons a divider drag on Escape and commits nothing when the pointer is released", () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: 1000, height: 600 }));
    try {
      render(<TiledDock initial={tiledState()} />);
      const name = "Resize Files and iOS Simulator";
      const divider = screen.getByRole("separator", { name });
      pointer("pointerDown", divider, 500);
      pointer("pointerMove", divider, 700);
      expect(Number(divider.getAttribute("aria-valuenow"))).toBeGreaterThan(50);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(document.querySelector(".dock-tiles__resize-shield")).toBeNull();
      pointer("pointerUp", divider, 700);
      expect(screen.getByRole("separator", { name })).toHaveAttribute("aria-valuenow", "50");
    } finally {
      rect.mockRestore();
    }
  });

  it("moves a divider in a column of three as far as the pointer moved", () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: 1000, height: 900 }));
    try {
      const third = 1 / 3;
      render(
        <TiledDock
          initial={tileState(
            [
              [
                ["files", third],
                ["artifacts", third],
                ["plan", third],
              ],
              [["ios-simulator", 1]],
            ],
            [0.5, 0.5],
            "plan",
          )}
        />,
      );
      const name = "Resize Files and Artifacts";
      const divider = screen.getByRole("separator", { name });
      expect(divider).toHaveAttribute("aria-valuenow", "33");
      const at = (kind: "pointerDown" | "pointerMove" | "pointerUp", clientY: number) => {
        const event = createEvent[kind](divider, { button: 0 });
        Object.defineProperties(event, { clientY: { value: clientY }, pointerId: { value: 1 } });
        fireEvent(divider, event);
      };
      at("pointerDown", 300);
      // 90px of a 900px column is a tenth of the column.
      at("pointerMove", 390);
      at("pointerUp", 390);
      expect(screen.getByRole("separator", { name })).toHaveAttribute("aria-valuenow", "43");
    } finally {
      rect.mockRestore();
    }
  });

  it("leaves focus where the person put it when it moves out of the dock before the retries fire", async () => {
    const user = userEvent.setup();
    render(
      <>
        <TiledDock initial={tiledState()} />
        <input aria-label="Composer" />
      </>,
    );
    await arrange(user, "Files", "Hide from view");
    const composer = screen.getByRole("textbox", { name: "Composer" });
    composer.focus();
    await new Promise((done) => setTimeout(done, 400));
    expect(composer).toHaveFocus();
  });

  it("returns to the Browser page that was showing when the Browser is hidden and shown again", async () => {
    const user = userEvent.setup();
    const pageOne = "10000000-0000-4000-8000-000000000001";
    const pageTwo = "10000000-0000-4000-8000-000000000002";
    let state = openUtilityTabState({ tabs: [] }, "files");
    state = addUtilityTabState(state, "browser", pageOne);
    state = addUtilityTabState(state, "browser", pageTwo);
    state = showUtilityTabBeside(state, "files");
    render(<TiledDock initial={state} />);
    await arrange(user, "Browser", "Hide from view");
    expect(screen.queryByRole("tablist", { name: "Browser pages" })).not.toBeInTheDocument();
    await user.click(toolButton("Browser"));
    const pages = within(screen.getByRole("tablist", { name: "Browser pages" })).getAllByRole(
      "tab",
    );
    expect(pages[1]).toHaveAttribute("aria-selected", "true");
  });

  describe("minimised tools", () => {
    const shelf = () => screen.queryByRole("group", { name: "Minimised tools" });

    it("brings the overview back, with the card under it, when the only shown tool is minimised from its button's menu", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={opened("files", "terminal")} />);
      expect(shelf()).not.toBeInTheDocument();
      fireEvent.contextMenu(toolButton("Terminal"));
      await user.click(await screen.findByRole("menuitem", { name: "Minimise to card" }));

      expect(screen.getByText("Thread overview")).toBeVisible();
      expect(screen.queryByText("Live terminal")).not.toBeInTheDocument();
      const card = within(shelf()!).getByRole("region", { name: "Minimised Terminal" });
      expect(within(card).getByText("Preview of terminal")).toBeInTheDocument();
      // The card stands for the tool, and the button says so.
      expect(toolButton("Terminal")).toHaveAttribute("aria-pressed", "false");
      expect(toolButton("Terminal")).toHaveAttribute("aria-description", "Minimised to a card");
      expect(toolButton("Files")).toHaveAttribute("aria-description", "Open");
    });

    it("leaves the other tile mounted when one of two tiles is minimised from its Arrange menu, and adds a card", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={showUtilityTabBeside(opened("terminal", "files"), "terminal")} />);
      const before = mounts.get("files");
      expect(before).toBeGreaterThan(0);
      await arrange(user, "Terminal", "Minimise to card");

      expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
      expect(mounts.get("files")).toBe(before);
      expect(within(shelf()!).getByRole("region", { name: "Minimised Terminal" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "Terminal" })).not.toBeInTheDocument();
    });

    it("turns a Browser into its card with one press of the bar's Minimise, and offers none on other panes", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={showUtilityTabBeside(opened("browser", "files"), "browser")} />);
      const browser = screen.getByRole("region", { name: "Browser" });
      const files = screen.getByRole("region", { name: "Files" });
      expect(within(files).queryByRole("button", { name: /^Minimise/ })).toBeNull();
      // Minimise stands before Close, which every pane ends with; no pane
      // carries an Arrange button.
      const trailing = within(browser)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
        .filter((name) => /^(Minimise|Arrange|Close) Browser$/.test(name ?? ""));
      expect(trailing.slice(-2)).toEqual(["Minimise Browser", "Close Browser"]);
      expect(trailing).not.toContain("Arrange Browser");
      await user.click(within(browser).getByRole("button", { name: "Minimise Browser" }));
      expect(screen.queryByRole("region", { name: "Browser" })).not.toBeInTheDocument();
      expect(within(shelf()!).getByRole("region", { name: "Minimised Browser" })).toBeVisible();
      expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
    });

    it("offers Minimise to card only for the Browser and the Terminal, in the tile's Arrange menu and the button's context menu", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={showUtilityTabBeside(opened("browser", "files"), "browser")} />);
      openArrange("Browser");
      expect(await screen.findByRole("menuitem", { name: "Minimise to card" })).toBeVisible();
      await user.keyboard("{Escape}");
      openArrange("Files");
      const menu = await screen.findByRole("menu", { name: "Arrange Files" });
      expect(
        within(menu).queryByRole("menuitem", { name: "Minimise to card" }),
      ).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(await menuOf("Browser")).toContain("Minimise to card");
      expect(await menuOf("Files")).not.toContain("Minimise to card");
    });

    it("opens a pane's Arrange menu from the keyboard with Shift+F10 on a control of its bar", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={showUtilityTabBeside(opened("browser", "files"), "browser")} />);
      within(screen.getByRole("region", { name: "Files" }))
        .getByRole("button", { name: "Close Files" })
        .focus();
      await user.keyboard("{Shift>}{F10}{/Shift}");
      const menu = await screen.findByRole("menu", { name: "Arrange Files" });
      expect(within(menu).getByRole("menuitem", { name: "Show alone" })).toBeVisible();
    });

    it("makes a pane's bar a Tab stop that opens Arrange with Enter or Space, for a tool with no button of its own", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={showUtilityTabBeside(opened("browser", "files"), "browser")} />);
      const bar = within(screen.getByRole("region", { name: "Files" })).getByRole("group", {
        name: "Files bar",
      });
      expect(bar).toHaveAttribute("tabindex", "0");
      expect(bar).toHaveAttribute("aria-haspopup", "menu");
      bar.focus();
      await user.keyboard("{Enter}");
      const menu = await screen.findByRole("menu", { name: "Arrange Files" });
      expect(within(menu).getByRole("menuitem", { name: "Show alone" })).toBeVisible();
      await user.keyboard("{Escape}");
      bar.focus();
      await user.keyboard(" ");
      expect(await screen.findByRole("menu", { name: "Arrange Files" })).toBeVisible();
    });

    it("leaves Enter on a control of the bar to that control", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={showUtilityTabBeside(opened("browser", "files"), "browser")} />);
      within(screen.getByRole("region", { name: "Files" }))
        .getByRole("button", { name: "Close Files" })
        .focus();
      await user.keyboard("{Enter}");
      expect(screen.queryByRole("menu", { name: "Arrange Files" })).not.toBeInTheDocument();
    });

    it("opens the button's context menu with Minimise to card from the keyboard with Shift+F10", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={opened("files", "terminal")} />);
      toolButton("Terminal").focus();
      await user.keyboard("{Shift>}{F10}{/Shift}");
      expect(await screen.findByRole("menuitem", { name: "Minimise to card" })).toBeVisible();
    });

    it("minimises a pressed Terminal button to a card instead of closing it, and closes it from its menu", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={opened("files", "terminal")} />);
      expect(toolButton("Terminal")).toHaveAttribute("aria-pressed", "true");
      await user.click(toolButton("Terminal"));
      expect(within(shelf()!).getByRole("region", { name: "Minimised Terminal" })).toBeVisible();
      expect(toolButton("Terminal")).toHaveAttribute("aria-pressed", "false");

      await user.click(toolButton("Terminal"));
      expect(shelf()).not.toBeInTheDocument();
      expect(screen.getByText("Live terminal")).toBeVisible();

      fireEvent.contextMenu(toolButton("Terminal"));
      await user.click(await screen.findByRole("menuitem", { name: "Close Terminal" }));
      expect(shelf()).not.toBeInTheDocument();
      expect(screen.queryByText("Live terminal")).not.toBeInTheDocument();
      expect(toolButton("Terminal")).not.toHaveAttribute("aria-description");
    });

    it("closes a pressed tool other than the Browser and the Terminal on a press, as before", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={opened("files", "terminal")} />);
      await user.click(toolButton("Terminal"));
      await user.click(toolButton("Files"));
      await user.click(toolButton("Files"));
      expect(toolButton("Files")).not.toHaveAttribute("aria-description");
    });

    it("restores the tool into the focused tile from the card's expand control", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={minimiseUtilityTool(opened("files", "terminal"), "terminal")} />);
      await user.click(screen.getByRole("button", { name: "Show Terminal" }));
      expect(screen.getByText("Live terminal")).toBeVisible();
      expect(shelf()).not.toBeInTheDocument();
      expect(toolButton("Terminal")).toHaveAttribute("aria-pressed", "true");
    });

    it("restores the tool from the whole preview, which is one button with no content of its own to reach", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={minimiseUtilityTool(opened("files", "terminal"), "terminal")} />);
      const preview = screen.getByRole("button", { name: "Show Terminal, live preview" });
      expect(preview.querySelector("a, button, input, [tabindex]")).toBeNull();
      expect(preview.parentElement?.querySelector("[inert]")).not.toBeNull();
      await user.click(preview);
      expect(screen.getByText("Live terminal")).toBeVisible();
    });

    it("takes only the card away from its hide control: the tool stays open, not shown, and nothing is closed", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={minimiseUtilityTool(opened("files", "terminal"), "terminal")} />);
      expect(toolButton("Terminal")).toHaveAttribute("aria-description", "Minimised to a card");
      await user.click(screen.getByRole("button", { name: "Hide Terminal card" }));
      expect(shelf()).not.toBeInTheDocument();
      expect(toolButton("Terminal")).toHaveAttribute("aria-pressed", "false");
      expect(toolButton("Terminal")).toHaveAttribute("aria-description", "Open");
      expect(screen.getByText("Thread overview")).toBeVisible();
      expect(screen.queryByText("Live terminal")).not.toBeInTheDocument();
    });

    it("moves the keyboard to the tool's button when Show is pressed on a card", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={minimiseUtilityTool(opened("files", "terminal"), "terminal")} />);
      screen.getByRole("button", { name: "Show Terminal" }).focus();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(document.activeElement).toBe(toolButton("Terminal")));
    });

    it("hands the keyboard to the tool's button when a card is hidden and nothing is shown", async () => {
      render(<TiledDock initial={minimiseUtilityTool(opened("files", "terminal"), "terminal")} />);
      fireEvent.click(screen.getByRole("button", { name: "Hide Terminal card" }));
      // The overview is showing, so no tile holds focus: it must not fall to
      // the page body.
      await waitFor(() => expect(document.activeElement).toBe(toolButton("Terminal")));
    });

    it("hands the keyboard to the tool's button when a card is hidden beside a shown tool", async () => {
      const user = userEvent.setup();
      let state = opened("terminal", "files");
      state = minimiseUtilityTool(state, "terminal");
      render(<TiledDock initial={state} />);
      screen.getByRole("button", { name: "Hide Terminal card" }).focus();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(document.activeElement).toBe(toolButton("Terminal")));
    });

    it("reads a minimised tool's button as open, not pressed, and minimised to a card", () => {
      render(<TiledDock initial={minimiseUtilityTool(opened("files", "terminal"), "terminal")} />);
      expect(toolButton("Terminal")).toHaveAttribute("aria-pressed", "false");
      expect(toolButton("Terminal")).toHaveAttribute("aria-description", "Minimised to a card");
      expect(toolButton("Terminal")).toHaveAttribute("data-dock-open", "true");
    });

    it("restores a minimised tool beside the shown one when its button is pressed", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={minimiseUtilityTool(opened("terminal", "files"), "terminal")} />);
      await user.click(toolButton("Terminal"));
      expect(screen.getByRole("region", { name: "Terminal" })).toBeVisible();
      expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
      expect(shelf()).not.toBeInTheDocument();
    });

    it("draws no shelf in the narrow presentation and shows a tool from the drawer's row as any other", async () => {
      const user = userEvent.setup();
      render(
        <TiledDock initial={minimiseUtilityTool(opened("files", "terminal"), "terminal")} narrow />,
      );
      expect(shelf()).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Show Terminal" })).not.toBeInTheDocument();
      expect(toolButton("Terminal")).toHaveAttribute("aria-description", "Open");
      await user.click(toolButton("Terminal"));
      expect(screen.getByText("Live terminal")).toBeVisible();
    });

    it("caps the shelf at two fifths of the dock and lets it scroll inside", () => {
      expect(dockStylesheet).toMatch(
        /\.dock-shelf\s*\{[^}]*max-height:\s*40%[^}]*overflow-y:\s*auto/,
      );
    });

    it("keeps a card compact: a 28px bar over a 104px preview, with 24px buttons, side by side from 160px each", () => {
      expect(dockStylesheet).toMatch(
        /\.dock-shelf\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(160px,\s*1fr\)\)/,
      );
      expect(dockStylesheet).toMatch(/\.dock-mini-card__head\s*\{[^}]*height:\s*28px/);
      expect(dockStylesheet).toMatch(/\.dock-mini-card__preview\s*\{[^}]*height:\s*104px/);
      expect(dockStylesheet).toMatch(
        /\.dock-mini-card__action\s*\{[^}]*width:\s*24px[^}]*height:\s*24px/,
      );
      expect(dockStylesheet).toMatch(
        /\.dock-mini-card__picture\s*\{[^}]*object-fit:\s*cover[^}]*object-position:\s*top left/,
      );
    });

    it("names the shelf's group Minimised tools", () => {
      render(<TiledDock initial={minimiseUtilityTool(opened("files", "terminal"), "terminal")} />);
      expect(screen.getByRole("group", { name: "Minimised tools" })).toBeVisible();
    });

    it("names the card's controls and gives them roles", () => {
      render(<TiledDock initial={minimiseUtilityTool(opened("files", "browser"), "browser")} />);
      const card = within(shelf()!).getByRole("region", { name: "Minimised Browser" });
      expect(within(card).getByRole("button", { name: "Show Browser" })).toBeVisible();
      expect(within(card).getByRole("button", { name: "Hide Browser card" })).toBeVisible();
      expect(
        within(card).getByRole("button", { name: "Show Browser, live preview" }),
      ).toBeVisible();
    });

    it("moves keyboard focus to the card when the focused tile is minimised from its menu", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={showUtilityTabBeside(opened("terminal", "files"), "terminal")} />);
      await arrange(user, "Terminal", "Minimise to card");
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show Terminal" })),
      );
    });

    it("moves keyboard focus to a minimised tool's card in the floating Environment card the shell hosts", async () => {
      const user = userEvent.setup();
      render(
        <>
          <div data-testid="card-host" ref={setEnvironmentCardHost} />
          <TiledDock
            initial={showUtilityTabBeside(opened("environment", "terminal", "files"), "terminal")}
          />
        </>,
      );
      await arrange(user, "Terminal", "Minimise to card");
      const host = screen.getByTestId("card-host");
      // The card stands in the shell's host, outside the dock's own root.
      await waitFor(() =>
        expect(within(host).getByRole("button", { name: "Show Terminal" })).toBeVisible(),
      );
      await waitFor(() =>
        expect(document.activeElement).toBe(
          within(host).getByRole("button", { name: "Show Terminal" }),
        ),
      );
    });

    it("leaves keyboard focus where the person put it after a tile is minimised", async () => {
      const user = userEvent.setup();
      render(
        <>
          <TiledDock initial={showUtilityTabBeside(opened("terminal", "files"), "terminal")} />
          <input aria-label="Elsewhere" />
        </>,
      );
      await arrange(user, "Terminal", "Minimise to card");
      const elsewhere = screen.getByRole("textbox", { name: "Elsewhere" });
      elsewhere.focus();
      await new Promise((done) => setTimeout(done, 400));
      expect(elsewhere).toHaveFocus();
    });

    it("puts a tool back in its own tile beside the other, which stays mounted, and returns the keyboard to its button", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={showUtilityTabBeside(opened("terminal", "files"), "terminal")} />);
      await arrange(user, "Terminal", "Minimise to card");
      const before = mounts.get("files");
      await user.click(screen.getByRole("button", { name: "Show Terminal" }));
      const files = screen.getByRole("region", { name: "Files" });
      const terminal = screen.getByRole("region", { name: "Terminal" });
      expect(
        files.compareDocumentPosition(terminal) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(mounts.get("files")).toBe(before);
      expect(terminal).toHaveAttribute("data-focused", "true");
      expect(shelf()).not.toBeInTheDocument();
      await waitFor(() => expect(toolButton("Terminal")).toHaveFocus());
    });

    it("keeps a tool shown in the tile it already has when another tool is restored from a card", async () => {
      const user = userEvent.setup();
      render(<TiledDock initial={minimiseUtilityTool(opened("files", "terminal"), "terminal")} />);
      const before = mounts.get("files");
      await user.click(screen.getByRole("button", { name: "Show Terminal" }));
      expect(screen.getByRole("region", { name: "Terminal" })).toBeVisible();
      expect(shelf()).not.toBeInTheDocument();
      expect(mounts.get("files") ?? 0).toBeLessThanOrEqual(before ?? 1);
    });

    it("restores the Browser to its tile and its page from the card's Show button", async () => {
      const user = userEvent.setup();
      const pageOne = "10000000-0000-4000-8000-000000000001";
      const pageTwo = "10000000-0000-4000-8000-000000000002";
      let state = openUtilityTabState({ tabs: [] }, "files");
      state = addUtilityTabState(state, "browser", pageOne);
      state = addUtilityTabState(state, "browser", pageTwo);
      state = showUtilityTabBeside(state, "files");
      render(<TiledDock initial={state} />);
      await arrange(user, "Browser", "Minimise to card");
      const card = within(shelf()!).getByRole("region", { name: "Minimised Browser" });
      await user.click(within(card).getByRole("button", { name: "Show Browser" }));
      expect(shelf()).not.toBeInTheDocument();
      // The tile is back beside Files, on the page that was showing (the
      // second of the two), not on the first page or a new one.
      expect(screen.getByRole("region", { name: "Files" })).toBeVisible();
      const pages = within(screen.getByRole("tablist", { name: "Browser pages" })).getAllByRole(
        "tab",
      );
      expect(pages).toHaveLength(2);
      expect(pages[1]).toHaveAttribute("aria-selected", "true");
      expect(pages[0]).toHaveAttribute("aria-selected", "false");
    });
  });
});
