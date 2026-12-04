import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RefreshCw } from "../ui/icons";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { StrictMode, useState, type ReactNode } from "react";
import { DockBarTestHost } from "./dockBarHost.test-support";
import { buildOctantCommands, type OctantCommandSources } from "../palette/buildOctantCommands";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DockTiles, type DockTileContent } from "./DockTiles";
import { BottomUtilityPanel } from "./BottomUtilityPanel";
import { RIGHT_UTILITY_DOCK_SURFACES } from "./rightUtilityDockModel";
import {
  createFocusedDockTool,
  FocusedDockToolContext,
  useDockBarControls,
  useDockBarPlacement,
  type DockBarItem,
} from "./dockBarControls";
import type { DockTileLayout } from "./rightUtilityDockSelection";

const dockStylesheet = readFileSync(resolve(import.meta.dirname, "../styles/dock.css"), "utf8");
const rule = (selector: string) =>
  dockStylesheet.match(
    new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`),
  )?.[1] ?? "";

function Tool(props: { readonly onRefresh: () => void }) {
  const [view, setView] = useState("a");
  const items: DockBarItem[] = [
    {
      kind: "choice",
      id: "view",
      label: "Things view",
      options: [
        { id: "a", label: "View A" },
        { id: "b", label: "View B" },
      ],
      value: view,
      onChange: setView,
    },
    { kind: "text", id: "count", text: "3 things" },
    {
      kind: "button",
      id: "refresh",
      label: "Refresh things",
      icon: RefreshCw,
      onSelect: props.onRefresh,
    },
    {
      kind: "menu",
      id: "more",
      label: "Thing actions",
      icon: RefreshCw,
      items: [{ id: "x", label: "Export things" }],
      onSelect: () => {},
    },
  ];
  const placement = useDockBarControls(items);
  return <p>{`${placement ?? "none"}, view ${view}`}</p>;
}

function Plain() {
  const placement = useDockBarPlacement();
  return <p>{`plain ${placement ?? "none"}`}</p>;
}

function content(tabId: string, child: ReactNode): DockTileContent {
  return {
    key: tabId,
    label: tabId,
    surface: "files",
    barLeading: (
      <>
        <svg aria-hidden="true" />
        <span className="dock-tile__name">{tabId}</span>
      </>
    ),
    moves: { left: false, right: false, up: false, down: false },
    bodyClassName: "right-utility-dock__tool",
    inset: false,
    children: child,
  };
}

function Dock(props: { readonly layout: DockTileLayout; readonly onRefresh?: () => void }) {
  return (
    <DockTiles
      focusedTabId="one"
      layout={props.layout}
      onCloseTile={() => {}}
      onFocusTile={() => {}}
      onHideTile={() => {}}
      onMoveTile={() => {}}
      onPlaceTile={() => {}}
      onResizeColumn={() => {}}
      onResizeColumns={() => {}}
      onShowTileAlone={() => {}}
      renderTile={(tabId) =>
        content(
          tabId,
          tabId === "one" ? <Tool onRefresh={props.onRefresh ?? (() => {})} /> : <Plain />,
        )
      }
    />
  );
}

const two: DockTileLayout = {
  columns: [
    { share: 0.5, tiles: [{ tabId: "one", share: 1 }] },
    { share: 0.5, tiles: [{ tabId: "two", share: 1 }] },
  ],
};
const alone: DockTileLayout = { columns: [{ share: 1, tiles: [{ tabId: "one", share: 1 }] }] };
const aloneWithoutControls: DockTileLayout = {
  columns: [{ share: 1, tiles: [{ tabId: "two", share: 1 }] }],
};

let textWidth = 0;
let barWidth = 0;
let nodeWidth = 0;

/** A bar `width` wide whose switch needs 150px in words and 90px named, beside a 40px name. */
function barOfWidth(width: number) {
  barWidth = width;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("dock-tile__bar") ||
        this.classList.contains("dock-tile__row") ||
        this.classList.contains("bottom-utility-panel__controls")
        ? barWidth
        : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      const ruler = this.dataset.ruler ?? "";
      return ruler.startsWith("full:")
        ? 150
        : ruler.startsWith("named:")
          ? 90
          : ruler.startsWith("text:")
            ? textWidth
            : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("dock-tile__name") ? 40 : 0;
    },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  textWidth = 0;
  barWidth = 0;
  nodeWidth = 0;
});

describe("a tool's controls in its tile's bar", () => {
  it("stands the tool's words and status, then its actions, between its name and Close, in that order", () => {
    render(<Dock layout={two} />);
    const region = screen.getByRole("region", { name: "one" });
    const names = within(region)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual(["View A", "View B", "Refresh things", "Thing actions", "Close one"]);
    expect(within(region).getAllByText("3 things").length).toBeGreaterThan(0);
    expect(region.querySelectorAll(".dock-tile__bar")).toHaveLength(1);
    expect(screen.getByText("tiled, view a")).toBeInTheDocument();
  });

  it("draws the views as words in a group, marks the pressed one and switches on a press", async () => {
    render(<Dock layout={two} />);
    const group = screen.getByRole("group", { name: "Things view" });
    expect(within(group).getByRole("button", { name: "View A" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(within(group).getByRole("button", { name: "View B" }));
    expect(screen.getByText("tiled, view b")).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: "View B" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("gives every icon-only action an accessible name and a tooltip, and does what the control did", async () => {
    const onRefresh = vi.fn();
    render(<Dock layout={two} onRefresh={onRefresh} />);
    const refresh = screen.getByRole("button", { name: "Refresh things" });
    expect(refresh).toHaveAttribute("title", "Refresh things");
    await userEvent.click(refresh);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("opens a menu action from its icon button", async () => {
    render(<Dock layout={two} />);
    await userEvent.click(screen.getByRole("button", { name: "Thing actions" }));
    expect(await screen.findByRole("menuitem", { name: "Export things" })).toBeInTheDocument();
  });

  it("keeps everything in the bar when the bar is wide enough", () => {
    barOfWidth(600);
    render(<Dock layout={two} />);
    expect(screen.getByRole("group", { name: "Things view" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh things" })).toBeInTheDocument();
  });

  it("folds the words into one control naming the current view first, keeping the actions", async () => {
    barOfWidth(300);
    render(<Dock layout={two} />);
    expect(screen.queryByRole("group", { name: "Things view" })).toBeNull();
    const named = screen.getByRole("button", { name: "View A, Things view" });
    expect(named).toHaveTextContent("View A");
    expect(screen.getByRole("button", { name: "Refresh things" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More one actions" })).toBeNull();
    await userEvent.click(named);
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "View B" }));
    expect(screen.getByText("tiled, view b")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View B, Things view" })).toHaveTextContent("View B");
  });

  it("folds every named control into the one More menu before the state, and returns focus to the trigger", async () => {
    barOfWidth(230);
    const onRefresh = vi.fn();
    render(<Dock layout={two} onRefresh={onRefresh} />);
    // Choice, button and menu action fold together; the state text still stands.
    expect(screen.queryByRole("button", { name: "View A, Things view" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh things" })).toBeNull();
    expect(
      screen.getAllByText("3 things").find((element) => element.closest("[inert]") === null),
    ).toBeVisible();
    const more = screen.getByRole("button", { name: "More one actions" });
    await act(async () => {
      await userEvent.click(more);
    });
    expect(await screen.findByRole("menuitemradio", { name: "View A" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Export things" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: "Refresh things" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "More one actions" })).toHaveFocus(),
    );
  });

  it("cuts nothing of the name while the controls can still fold", () => {
    barOfWidth(256);
    render(<Dock layout={two} />);
    expect(screen.getByRole("button", { name: "More one actions" })).toBeInTheDocument();
    expect(screen.getByText("one", { selector: ".dock-tile__name" })).toBeInTheDocument();
  });
});

describe("a tool shown alone", () => {
  it("draws the same one bar a tiled tool has: its name, its controls and Close", () => {
    render(<Dock layout={alone} />);
    const bars = document.querySelectorAll(".dock-tile__bar");
    expect(bars).toHaveLength(1);
    expect(document.querySelector(".dock-tile__row")).toBeNull();
    expect(screen.getByText("tiled, view a")).toBeInTheDocument();
    expect(within(bars[0] as HTMLElement).getByText("one")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh things" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close one" })).toBeInTheDocument();
  });

  it("ends a bar with Close alone: arranging is a drag or the bar's menu, never a button", () => {
    render(<Dock layout={aloneWithoutControls} />);
    expect(document.querySelectorAll(".dock-tile__bar")).toHaveLength(1);
    expect(screen.getByText("plain tiled")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Arrange / })).toBeNull();
  });

  it("folds its controls by the same steps as a tiled bar's", () => {
    barOfWidth(200);
    render(<Dock layout={alone} />);
    expect(screen.queryByRole("button", { name: "View A, Things view" })).toBeNull();
    expect(screen.getByRole("button", { name: "More one actions" })).toBeInTheDocument();
    expect(
      screen.getAllByText("3 things").find((element) => element.closest("[inert]") === null),
    ).toBeVisible();
  });
});

describe("a tool in the bottom panel", () => {
  it("shows its controls in the panel's bar between the tabs and Hide", () => {
    const review = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === "review");
    if (review === undefined) throw new Error("Missing review surface.");
    render(
      <BottomUtilityPanel
        activeSurface={review}
        content={<Tool onRefresh={() => {}} />}
        height={260}
        launchableSurfaces={[]}
        onClose={() => {}}
        onCommitHeight={() => {}}
        onOpenTool={() => {}}
        onPreviewHeight={() => {}}
        tabs={[review]}
      />,
    );
    const toolbar = document.querySelector(".bottom-utility-panel__toolbar") as HTMLElement;
    expect(within(toolbar).getByRole("group", { name: "Things view" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "Refresh things" })).toBeInTheDocument();
    expect(screen.getByText("bottom, view a")).toBeInTheDocument();
    const labels = within(toolbar)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(labels.at(-1)).toBe("Hide bottom panel");
  });
});

describe("the bar's sizes", () => {
  it("holds every pane's bar to the sheet's 36px header on the 12px and 8px insets, with 4px between controls", () => {
    expect(rule(".dock-tile__bar")).toMatch(/height:\s*var\(--oct-pane-header-h\)/);
    expect(rule(".dock-tile__bar")).toMatch(
      /padding:\s*0 var\(--oct-space-2\) 0 var\(--oct-space-3\)/,
    );
    expect(rule(".dock-tile__tool-actions")).toMatch(/gap:\s*var\(--oct-space-1\)/);
  });

  it("draws every bar control at 24px with a 16px glyph and the word switch as a 28px tray of 24px segments", () => {
    expect(rule(".dock-tile__control")).toMatch(/width:\s*24px/);
    expect(rule(".dock-tile__control")).toMatch(/height:\s*24px/);
    expect(rule(".dock-tile__control > svg")).toMatch(/width:\s*var\(--oct-icon-md\)/);
    expect(rule(".dock-bar-switch")).toMatch(/height:\s*28px/);
    // The ruler that decides the fold is plain spans with these classes, so the
    // sizes must be here as well as on the shared toggle group.
    expect(rule(".dock-bar-switch")).toMatch(/padding:\s*2px/);
    expect(rule(".dock-bar-switch__option")).toMatch(/height:\s*24px/);
  });
});

function Registrant(props: {
  readonly id: string;
  readonly label: string;
  readonly onSelect?: () => void;
}) {
  useDockBarControls([
    {
      kind: "button",
      id: props.id,
      label: props.label,
      icon: RefreshCw,
      onSelect: props.onSelect ?? (() => {}),
    },
  ]);
  return null;
}

describe("the slot a host keeps", () => {
  it("draws each registrant's controls in the order they registered and clears only an unmounted one's own", () => {
    function Two(props: { readonly second: boolean }) {
      return (
        <DockBarTestHost placement="tiled">
          <Registrant id="a" label="Refresh a" />
          {props.second ? <Registrant id="b" label="Refresh b" /> : null}
        </DockBarTestHost>
      );
    }
    const { rerender } = render(<Two second />);
    const labels = () =>
      within(screen.getByTestId("bar"))
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"));
    expect(labels()).toEqual(["Refresh a", "Refresh b"]);
    rerender(<Two second={false} />);
    expect(labels()).toEqual(["Refresh a"]);
  });

  it("redraws a control when its tool registers it again with a new name, and clears it on unmount", () => {
    const { rerender } = render(
      <DockBarTestHost placement="tiled">
        <Registrant id="a" label="Refresh a" />
      </DockBarTestHost>,
    );
    rerender(
      <DockBarTestHost placement="tiled">
        <Registrant id="a" label="Refresh again" />
      </DockBarTestHost>,
    );
    expect(screen.getByRole("button", { name: "Refresh again" })).toBeInTheDocument();
    rerender(<DockBarTestHost placement="tiled">{null}</DockBarTestHost>);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("refuses a second registrant's control with an id already taken and says so", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = vi.fn();
    const second = vi.fn();
    render(
      <DockBarTestHost placement="tiled">
        <Registrant id="clash" label="Refresh first" onSelect={first} />
        <Registrant id="clash" label="Refresh second" onSelect={second} />
      </DockBarTestHost>,
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Refresh first" }));
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('"clash"'));
  });
});

describe("a bar that holds status text and a tool's name", () => {
  const textTool = (
    <DockTiles
      focusedTabId="one"
      layout={two}
      onCloseTile={() => {}}
      onFocusTile={() => {}}
      onHideTile={() => {}}
      onMoveTile={() => {}}
      onPlaceTile={() => {}}
      onResizeColumn={() => {}}
      onResizeColumns={() => {}}
      onShowTileAlone={() => {}}
      renderTile={(tabId) => content(tabId, tabId === "one" ? <StatusTool /> : <Plain />)}
    />
  );

  function StatusTool() {
    useDockBarControls([
      { kind: "text", id: "state", text: "iOS 27 · Running", live: true, dot: "running" },
      { kind: "button", id: "back", label: "Back", icon: RefreshCw, onSelect: () => {} },
      { kind: "button", id: "home", label: "Home", icon: RefreshCw, onSelect: () => {} },
      { kind: "button", id: "shot", label: "Screenshot", icon: RefreshCw, onSelect: () => {} },
    ]);
    return null;
  }

  it("folds the actions into More before the status text is cut, and keeps the name whole", () => {
    textWidth = 120;
    barOfWidth(300);
    render(textTool);
    expect(screen.getByRole("button", { name: "More one actions" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Home" })).toBeNull();
    const text = screen
      .getAllByText("iOS 27 · Running")
      .find((element) => element.closest("[inert]") === null);
    if (text === undefined) throw new Error("The status text is not drawn.");
    expect(text).toBeVisible();
    // Counted at its measured width: the bar's room (300 less insets, the name
    // and Close) holds it and the one More button.
    expect(120 + 4 + 28).toBeLessThanOrEqual(300 - 20 - (14 + 4 + 40) - 28);
    expect(screen.getByText("one", { selector: ".dock-tile__name" })).toBeInTheDocument();
  });

  it("keeps the actions as icons while the bar holds them all beside the status text", () => {
    textWidth = 120;
    barOfWidth(420);
    render(textTool);
    expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More one actions" })).toBeNull();
  });
});

describe("a bar's measurement", () => {
  it("measures again when the words' widths change and the bar's does not", () => {
    const callbacks: ResizeObserverCallback[] = [];
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          callbacks.push(callback);
        }
        observe(element: Element) {
          observed.push(element);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    barOfWidth(400);
    render(<Dock layout={two} />);
    expect(screen.getByRole("group", { name: "Things view" })).toBeInTheDocument();
    expect(observed.some((element) => (element as HTMLElement).dataset.ruler !== undefined)).toBe(
      true,
    );
    // The interface size grew: the same words now need 300px, the bar the same.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        const ruler = this.dataset.ruler ?? "";
        return ruler.startsWith("full:") ? 300 : ruler.startsWith("named:") ? 90 : 0;
      },
    );
    act(() => {
      for (const callback of callbacks) callback([], {} as ResizeObserver);
    });
    expect(screen.queryByRole("group", { name: "Things view" })).toBeNull();
    expect(screen.getByRole("button", { name: "View A, Things view" })).toBeInTheDocument();
  });
});

describe("a bar's toolbar", () => {
  it("names the tool's controls as one toolbar and moves along them with the arrow keys", async () => {
    render(<Dock layout={two} />);
    const toolbar = screen.getByRole("toolbar", { name: "one controls" });
    const buttons = within(toolbar).getAllByRole("button");
    buttons[0]?.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(buttons[1]).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(buttons.at(-1)).toHaveFocus();
  });

  it("labels the alone row's controls the same way", () => {
    render(<Dock layout={alone} />);
    expect(screen.getByRole("toolbar", { name: "one controls" })).toBeInTheDocument();
  });
});

describe("a tile that changes between tiled and alone", () => {
  it("keeps the tool mounted, with what was typed in it and its focus", async () => {
    function Draft() {
      useDockBarControls([
        { kind: "button", id: "r", label: "Refresh draft", icon: RefreshCw, onSelect: () => {} },
      ]);
      return <input aria-label="Draft" />;
    }
    const layoutOf = (layout: DockTileLayout) => (
      <DockTiles
        focusedTabId="one"
        layout={layout}
        onCloseTile={() => {}}
        onFocusTile={() => {}}
        onHideTile={() => {}}
        onMoveTile={() => {}}
        onPlaceTile={() => {}}
        onResizeColumn={() => {}}
        onResizeColumns={() => {}}
        onShowTileAlone={() => {}}
        renderTile={(tabId) => content(tabId, tabId === "one" ? <Draft /> : <Plain />)}
      />
    );
    const { rerender } = render(layoutOf(two));
    const input = screen.getByLabelText("Draft");
    await userEvent.type(input, "keep me");
    rerender(layoutOf(alone));
    expect(screen.getByLabelText("Draft")).toBe(input);
    expect(input).toHaveValue("keep me");
    expect(input).toHaveFocus();
    expect(document.querySelectorAll(".dock-tile__bar")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Refresh draft" })).toBeInTheDocument();
    rerender(layoutOf(two));
    expect(screen.getByLabelText("Draft")).toBe(input);
    expect(input).toHaveValue("keep me");
  });
});

function observers() {
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        callbacks.push(callback);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  return () =>
    act(() => {
      for (const callback of callbacks) callback([], {} as ResizeObserver);
    });
}

function measuredNodes() {
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return this instanceof HTMLElement && this.dataset.nodeRuler !== undefined
      ? ({ width: nodeWidth, height: 24, top: 0, left: 0 } as DOMRect)
      : original.call(this);
  });
}

function Drawn() {
  useDockBarControls([
    { kind: "node", id: "own", width: 232, node: <button type="button">Versions</button> },
  ]);
  return null;
}

function DrawnWithAction() {
  useDockBarControls([
    { kind: "node", id: "own", width: 232, node: <button type="button">Versions</button> },
    { kind: "button", id: "r", label: "Refresh", icon: RefreshCw, onSelect: () => {} },
  ]);
  return null;
}

function dockOf(tool: ReactNode, layout: DockTileLayout = two) {
  return (
    <DockTiles
      focusedTabId="one"
      layout={layout}
      onCloseTile={() => {}}
      onFocusTile={() => {}}
      onHideTile={() => {}}
      onMoveTile={() => {}}
      onPlaceTile={() => {}}
      onResizeColumn={() => {}}
      onResizeColumns={() => {}}
      onShowTileAlone={() => {}}
      renderTile={(tabId) => content(tabId, tabId === "one" ? tool : <Plain />)}
    />
  );
}

describe("controls a tool draws itself", () => {
  it("stays mounted, in the same toolbar, when the bar can no longer hold it and it moves to the secondary row", () => {
    const fire = observers();
    barOfWidth(500);
    render(dockOf(<Drawn />));
    const toolbar = screen.getByRole("toolbar", { name: "one controls" });
    const versions = within(toolbar).getByRole("button", { name: "Versions" });
    expect(document.querySelector(".dock-tile__bar")).toHaveAttribute("data-fold", "full");
    barWidth = 280;
    fire();
    expect(document.querySelector(".dock-tile__bar")).toHaveAttribute("data-fold", "row");
    // The control is the same element in the same toolbar: it was not drawn again.
    expect(
      within(screen.getByRole("toolbar", { name: "one controls" })).getByRole("button", {
        name: "Versions",
      }),
    ).toBe(versions);
    expect(screen.getByRole("button", { name: "Close one" })).toBeInTheDocument();
  });

  it("tabs through the bar's actions before the control that moved to the row under it, as the arrow keys and the eye do", () => {
    const fire = observers();
    barOfWidth(500);
    render(dockOf(<DrawnWithAction />));
    const names = () =>
      within(screen.getByRole("toolbar", { name: "one controls" }))
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    // Beside the name the control comes first and the action after it.
    expect(document.querySelector(".dock-tile__bar")).toHaveAttribute("data-fold", "full");
    expect(names()).toEqual(["Versions", "Refresh"]);
    barWidth = 280;
    fire();
    // In the row it stands under the bar, after the action (now in More).
    expect(document.querySelector(".dock-tile__bar")).toHaveAttribute("data-fold", "row");
    expect(names()).toEqual(["More one actions", "Versions"]);
  });

  it("measures the control as drawn, not the width it declared", () => {
    measuredNodes();
    nodeWidth = 400;
    barOfWidth(500);
    render(dockOf(<Drawn />));
    // 232px was declared and would fit; the control is 400px as drawn.
    expect(document.querySelector(".dock-tile__bar")).toHaveAttribute("data-fold", "row");
  });
});

describe("a bar whose own state no longer fits", () => {
  function Cues() {
    useDockBarControls([
      { kind: "text", id: "state", text: "iOS 27 · Running", live: true },
      {
        kind: "button",
        id: "view-only",
        label: "View only",
        words: true,
        icon: RefreshCw,
        onSelect: () => {},
      },
      { kind: "button", id: "home", label: "Home", icon: RefreshCw, onSelect: () => {} },
    ]);
    return null;
  }

  it("folds the state itself into the More menu's first row, badged on its button, last of all", async () => {
    textWidth = 300;
    barOfWidth(280);
    render(dockOf(<Cues />));
    // No tool-drawn control, so there is never a second row: the state folds
    // into the menu after every named control.
    expect(document.querySelector(".dock-tile__bar")).toHaveAttribute("data-fold", "cues");
    expect(document.querySelector(".dock-tile__tool-cues")).toBeNull();
    const more = screen.getByRole("button", { name: "More one actions" });
    expect(more).toHaveAttribute("data-cue");
    expect(more).toHaveAttribute("aria-description", expect.stringContaining("iOS 27"));
    await act(async () => {
      await userEvent.click(more);
    });
    const popup = await screen.findByRole("menu", { name: "More one actions" });
    // The folded cue is the menu's first row: read, never pressed.
    const cueRows = popup.querySelectorAll(".dock-bar-cue-row");
    expect(cueRows).toHaveLength(1);
    expect(cueRows[0]).toHaveTextContent("iOS 27 · Running");
    expect(popup.firstElementChild?.contains(cueRows[0] ?? null)).toBe(true);
    await userEvent.click(within(popup).getByRole("menuitem", { name: "View only" }));
    await act(async () => {
      await userEvent.click(more);
    });
    await userEvent.click(
      within(await screen.findByRole("menu", { name: "More one actions" })).getByRole("menuitem", {
        name: "Home",
      }),
    );
  });

  it("still folds the state into More when the tool reports only status and actions", async () => {
    const home = vi.fn();
    function Plainly() {
      useDockBarControls([
        { kind: "text", id: "state", text: "iOS 27 · Running", live: true },
        { kind: "button", id: "home", label: "Home", icon: RefreshCw, onSelect: home },
      ]);
      return null;
    }
    textWidth = 400;
    barOfWidth(280);
    render(dockOf(<Plainly />));
    expect(document.querySelector(".dock-tile__bar")).toHaveAttribute("data-fold", "cues");
    expect(document.querySelector(".dock-tile__tool-cues")).toBeNull();
    await act(async () => {
      await userEvent.click(screen.getByRole("button", { name: "More one actions" }));
    });
    const popup = await screen.findByRole("menu", { name: "More one actions" });
    const cueRows = popup.querySelectorAll(".dock-bar-cue-row");
    expect(cueRows).toHaveLength(1);
    expect(cueRows[0]).toHaveTextContent("iOS 27 · Running");
    await userEvent.click(within(popup).getByRole("menuitem", { name: "Home" }));
    expect(home).toHaveBeenCalledTimes(1);
  });
});

describe("a billed desktop's cue at the dock's minimum", () => {
  it("reads whole as the More menu's first rows, badged on the button, before the name is cut", async () => {
    function Billed() {
      useDockBarControls([
        {
          kind: "text",
          id: "where",
          text: "A cloud provider with a long name · A far away place",
          cue: true,
          dot: "running",
        },
        { kind: "text", id: "state", text: "Live · 3 min", live: true },
        {
          kind: "button",
          id: "release",
          label: "Release desktop",
          icon: RefreshCw,
          onSelect: () => {},
        },
      ]);
      return null;
    }
    textWidth = 200;
    barOfWidth(280);
    render(dockOf(<Billed />));
    const bar = document.querySelector(".dock-tile__bar");
    expect(bar).toHaveAttribute("data-fold", "cues");
    const more = screen.getByRole("button", { name: "More one actions" });
    expect(more).toHaveAttribute("data-cue", "neutral");
    await act(async () => {
      await userEvent.click(more);
    });
    const popup = await screen.findByRole("menu", { name: "More one actions" });
    const rows = popup.querySelectorAll(".dock-bar-cue-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("A cloud provider with a long name · A far away place");
    expect(rows[0]?.querySelector('[data-dot="running"]')).not.toBeNull();
    expect(rows[1]).toHaveTextContent("Live · 3 min");
    expect(popup.firstElementChild?.contains(rows[0] ?? null)).toBe(true);
    expect(within(popup).getByRole("menuitem", { name: "Release desktop" })).toBeInTheDocument();
    expect(screen.getByText("one", { selector: ".dock-tile__name" })).toBeInTheDocument();
  });
});

describe("cues that are never cut", () => {
  const longPlace = "A cloud provider with a very long name · A place far away from here";
  function Cues() {
    useDockBarControls([
      { kind: "text", id: "where", text: longPlace, cue: true },
      {
        kind: "button",
        id: "view-only",
        label: "View only",
        words: true,
        icon: RefreshCw,
        onSelect: () => {},
      },
      { kind: "button", id: "home", label: "Home", icon: RefreshCw, onSelect: () => {} },
    ]);
    return null;
  }

  it("draws a cue longer than 16em in a class with no cap, no ellipsis and no shrinking, and folds it whole into the menu", async () => {
    textWidth = 420;
    barOfWidth(700);
    const wide = render(dockOf(<Cues />));
    expect(document.querySelector(".dock-tile__bar")).toHaveAttribute("data-fold", "menu");
    const place = screen
      .getAllByText(longPlace)
      .find((element) => element.closest("[inert]") === null);
    if (place === undefined) throw new Error("The cue is not drawn.");
    expect(place).toHaveClass("dock-tile__tool-cue");
    expect(place).not.toHaveClass("dock-tile__tool-text");
    expect(place).toHaveAttribute("title", longPlace);
    const cue = rule(".dock-tile__tool-cue");
    expect(cue).toMatch(/flex:\s*none/);
    expect(cue).not.toMatch(/max-width|text-overflow|overflow:\s*hidden/);
    wide.unmount();
    // Even folded, the cue is whole: the More menu's first row, not shortened.
    barWidth = 280;
    render(dockOf(<Cues />));
    expect(document.querySelector(".dock-tile__bar")).toHaveAttribute("data-fold", "cues");
    await act(async () => {
      await userEvent.click(screen.getByRole("button", { name: "More one actions" }));
    });
    const popup = await screen.findByRole("menu", { name: "More one actions" });
    const cueRows = popup.querySelectorAll(".dock-bar-cue-row");
    expect(cueRows).toHaveLength(1);
    expect(cueRows[0]).toHaveTextContent(longPlace);
  });

  it("reserves the real height of a row that wraps, so tool-drawn controls wider than the bar are whole", () => {
    function Drawn() {
      useDockBarControls([
        { kind: "node", id: "one_", width: 420, node: <button type="button">First</button> },
        { kind: "node", id: "two_", width: 420, node: <button type="button">Second</button> },
      ]);
      return null;
    }
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.classList.contains("dock-tile__tool-cues") ? 96 : 0;
      },
    );
    barOfWidth(280);
    render(dockOf(<Drawn />));
    const bar = document.querySelector(".dock-tile__bar") as HTMLElement;
    expect(bar).toHaveAttribute("data-fold", "row");
    expect(bar.style.getPropertyValue("--dock-cues-height")).toBe("96px");
    const cues = document.querySelector(".dock-tile__tool-cues") as HTMLElement;
    expect(within(cues).getByRole("button", { name: "First" })).toBeInTheDocument();
    expect(within(cues).getByRole("button", { name: "Second" })).toBeInTheDocument();
    // The row wraps and nothing in it shrinks or is cut.
    expect(dockStylesheet).toMatch(
      /\[data-fold="row"\] \.dock-tile__tool-cues \{[^}]*flex-wrap:\s*wrap/,
    );
    expect(dockStylesheet).toMatch(
      /\[data-fold="row"\] \.dock-tile__tool-cues > \* \{[^}]*flex:\s*none[^}]*white-space:\s*normal/,
    );
    expect(dockStylesheet).toMatch(/margin-bottom:\s*var\(--dock-cues-height, 32px\)/);
  });

  it("folds the cue into More in the bottom panel and lets a tool-drawn box scroll beside Hide", async () => {
    const review = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === "review");
    if (review === undefined) throw new Error("Missing review surface.");
    function Panelled() {
      useDockBarControls([
        { kind: "text", id: "where", text: longPlace, cue: true },
        { kind: "node", id: "own", width: 420, node: <button type="button">Versions</button> },
      ]);
      return null;
    }
    textWidth = 420;
    barOfWidth(280);
    render(
      <BottomUtilityPanel
        activeSurface={review}
        content={<Panelled />}
        height={260}
        launchableSurfaces={[]}
        onClose={() => {}}
        onCommitHeight={() => {}}
        onOpenTool={() => {}}
        onPreviewHeight={() => {}}
        tabs={[review]}
      />,
    );
    const toolbar = document.querySelector(".bottom-utility-panel__toolbar") as HTMLElement;
    const cues = within(toolbar).getByRole("group", { name: /status$/ });
    expect(cues).toHaveAttribute("tabindex", "0");
    expect(within(cues).getByRole("button", { name: "Versions" })).toBeInTheDocument();
    expect(dockStylesheet).toMatch(
      /\.bottom-utility-panel__controls \.dock-tile__tool-cues \{[^}]*overflow-x:\s*auto/,
    );
    await act(async () => {
      await userEvent.click(within(toolbar).getByRole("button", { name: /More .* actions/ }));
    });
    const popup = await screen.findByRole("menu", { name: /More .* actions/ });
    const cueRows = popup.querySelectorAll(".dock-bar-cue-row");
    expect(cueRows).toHaveLength(1);
    expect(cueRows[0]).toHaveTextContent(longPlace);
    const labels = within(toolbar)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(labels.at(-1)).toBe("Hide bottom panel");
  });
});

describe("the focused pane's bar controls for the command palette", () => {
  it("publishes the focused tile's controls once, and clears only its own publication", () => {
    const store = createFocusedDockTool();
    const view = render(
      <FocusedDockToolContext.Provider value={store}>
        {dockOf(<Tool onRefresh={() => {}} />)}
      </FocusedDockToolContext.Provider>,
    );
    const published = store.get();
    expect(published?.toolLabel).toBe("one");
    expect(published?.items.map((item) => item.id)).toEqual(
      expect.arrayContaining(["view", "count", "refresh", "more"]),
    );
    // An unfocused tile publishes nothing.
    expect(store.get()?.toolLabel).not.toBe("two");
    view.unmount();
    expect(store.get()).toBeUndefined();
    // A publication another owner left is not the unmounted tile's to clear.
    store.set("other", { toolLabel: "other", items: [] });
    store.set("gone", undefined);
    expect(store.get()?.toolLabel).toBe("other");
  });

  it("keeps the palette on the owner the person addressed while other owners' controls change", () => {
    const store = createFocusedDockTool();
    const seen: string[] = [];
    store.set("tile", {
      toolLabel: "tile",
      items: [
        {
          kind: "button",
          id: "stop",
          label: "Stop",
          icon: RefreshCw,
          onSelect: () => seen.push("first"),
        },
      ],
    });
    store.set("terminal", { toolLabel: "terminal", items: [] });
    store.focus("tile");
    // An inactive owner's controls change — Stop becomes Restart — without
    // taking the palette from the tile the person is in.
    store.set("terminal", {
      toolLabel: "terminal",
      items: [
        {
          kind: "button",
          id: "restart",
          label: "Restart",
          icon: RefreshCw,
          onSelect: () => seen.push("restart"),
        },
      ],
    });
    expect(store.get()?.toolLabel).toBe("tile");
    // A first registration from a third owner does not steal it either.
    store.set("browser", { toolLabel: "browser", items: [] });
    expect(store.get()?.toolLabel).toBe("tile");
    // The person addresses the terminal; the tile's own changes cannot take
    // the palette back.
    store.focus("terminal");
    store.set("tile", {
      toolLabel: "tile",
      items: [
        {
          kind: "button",
          id: "stop",
          label: "Stop",
          icon: RefreshCw,
          onSelect: () => seen.push("second"),
        },
      ],
    });
    expect(store.get()?.toolLabel).toBe("terminal");
    // The addressed owner still sees its freshest callbacks.
    const restart = store.get()?.items.find((item) => item.id === "restart");
    if (restart?.kind !== "button") throw new Error("Missing restart button.");
    restart.onSelect();
    expect(seen).toEqual(["restart"]);
    // When the addressed owner unmounts, the last published one stands up.
    store.set("terminal", undefined);
    expect(store.get()?.toolLabel).toBe("browser");
  });

  it("keeps the palette on the focused tile while the inactive bottom panel's controls change", () => {
    const store = createFocusedDockTool();
    const review = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === "review");
    if (review === undefined) throw new Error("Missing review surface.");
    const view = render(
      <FocusedDockToolContext.Provider value={store}>
        {dockOf(<Tool onRefresh={() => {}} />)}
        <BottomUtilityPanel
          activeSurface={review}
          content={<Tool onRefresh={() => {}} />}
          height={260}
          launchableSurfaces={[]}
          onClose={() => {}}
          onCommitHeight={() => {}}
          onOpenTool={() => {}}
          onPreviewHeight={() => {}}
          tabs={[review]}
        />
      </FocusedDockToolContext.Provider>,
    );
    // The focused tile holds the palette even though the panel registered.
    expect(store.get()?.toolLabel).toBe("one");
    // The panel's controls change while it is inactive: no steal.
    view.rerender(
      <FocusedDockToolContext.Provider value={store}>
        {dockOf(<Tool onRefresh={() => {}} />)}
        <BottomUtilityPanel
          activeSurface={review}
          content={<Plain />}
          height={260}
          launchableSurfaces={[]}
          onClose={() => {}}
          onCommitHeight={() => {}}
          onOpenTool={() => {}}
          onPreviewHeight={() => {}}
          tabs={[review]}
        />
      </FocusedDockToolContext.Provider>,
    );
    expect(store.get()?.toolLabel).toBe("one");
    view.unmount();
  });

  it("promotes the panel only when the person addresses it, then keeps it through the tile's changes", () => {
    const store = createFocusedDockTool();
    const review = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === "review");
    if (review === undefined) throw new Error("Missing review surface.");
    const view = render(
      <FocusedDockToolContext.Provider value={store}>
        {dockOf(<Tool onRefresh={() => {}} />)}
        <BottomUtilityPanel
          activeSurface={review}
          content={<Tool onRefresh={() => {}} />}
          height={260}
          launchableSurfaces={[]}
          onClose={() => {}}
          onCommitHeight={() => {}}
          onOpenTool={() => {}}
          onPreviewHeight={() => {}}
          tabs={[review]}
        />
      </FocusedDockToolContext.Provider>,
    );
    const panel = document.getElementById("bottom-utility-panel");
    if (panel === null) throw new Error("Missing bottom panel.");
    fireEvent.pointerDown(panel);
    expect(store.get()?.toolLabel).toBe(review.label);
    // The tile's controls change while the panel is the addressed owner —
    // a plain click fires the choice without the pointer's promotion.
    const tile = document.querySelector(".dock-tile");
    if (tile === null) throw new Error("Missing tile.");
    const option = within(tile as HTMLElement).getByRole("button", { name: "View B" });
    fireEvent.click(option);
    expect(store.get()?.toolLabel).toBe(review.label);
    view.unmount();
    expect(store.get()).toBeUndefined();
  });

  it("does not wake the palette when only the tool-drawn parts or a callback change", () => {
    const store = createFocusedDockTool();
    const wakes: number[] = [];
    store.subscribe(() => wakes.push(wakes.length + 1));
    const button = (label: string, onSelect: () => void): DockBarItem => ({
      kind: "button",
      id: "go",
      label,
      icon: RefreshCw,
      onSelect,
    });
    const node = (id: string): DockBarItem => ({
      kind: "node",
      id,
      width: 40,
      node: <div data-testid={id} />,
    });
    const cue = (text: string): DockBarItem => ({ kind: "text", id: "cue", text });
    store.set("tool", { toolLabel: "tool", items: [button("Go", () => {}), node("a")] });
    expect(wakes).toHaveLength(1);
    // The tool repaints its node and its cue, and swaps the button's callback:
    // the commands the palette lists are the same, so nothing wakes it.
    store.set("tool", {
      toolLabel: "tool",
      items: [button("Go", () => {}), node("b"), cue("busy")],
    });
    expect(wakes).toHaveLength(1);
    // A real command change — a label, a disabled flag, a menu entry — still
    // wakes the palette to read the fresh items.
    store.set("tool", { toolLabel: "tool", items: [button("Go again", () => {})] });
    expect(wakes).toHaveLength(2);
    expect(store.get()?.items.find((item) => item.id === "go")).toMatchObject({
      label: "Go again",
    });
  });

  it("clears the palette's former commands when the addressed owner drops its controls", () => {
    const store = createFocusedDockTool();
    const seen: string[] = [];
    store.set("terminal", {
      toolLabel: "Terminal",
      items: [
        {
          kind: "button",
          id: "stop",
          label: "Stop",
          icon: RefreshCw,
          onSelect: () => seen.push("stop"),
        },
      ],
    });
    store.focus("terminal");
    expect(store.get()?.items).toHaveLength(1);
    // The terminal's controls go away. Rather than silence — which would leave
    // Stop in the palette — it publishes an empty source and stays the owner.
    store.set("terminal", { toolLabel: "Terminal", items: [] });
    const published = store.get();
    expect(published?.toolLabel).toBe("Terminal");
    expect(published?.items).toHaveLength(0);
  });

  const paletteSources = (
    focusedToolCommands: ReturnType<ReturnType<typeof createFocusedDockTool>["get"]>,
  ): OctantCommandSources => ({
    activeMode: "code",
    modes: ["chat", "work", "code"],
    onSelectMode: vi.fn(),
    onNewThread: vi.fn(),
    onOpenSearch: vi.fn(),
    onOpenSettings: vi.fn(),
    threads: [],
    onOpenThread: vi.fn(),
    projects: [],
    onOpenProject: vi.fn(),
    skills: [],
    pluginServers: [],
    appleProjects: [],
    onOpenAppleProject: vi.fn(),
    ...(focusedToolCommands === undefined ? {} : { focusedToolCommands }),
  });

  const runCommand = (commandId: string, commands: ReturnType<typeof buildOctantCommands>) => {
    const command = commands.find((candidate) => candidate.id === commandId);
    if (command === undefined) throw new Error(`Missing palette command ${commandId}.`);
    if (command.action.kind !== "run") throw new Error("Expected a runnable command.");
    command.action.run();
  };

  it("runs the newest callback through a command the palette captured before a callback-only update", () => {
    const store = createFocusedDockTool();
    const seen: string[] = [];
    const stop = (mark: string): DockBarItem => ({
      kind: "button",
      id: "stop",
      label: "Stop",
      icon: RefreshCw,
      onSelect: () => seen.push(mark),
    });
    store.set("tile", { toolLabel: "Terminal", items: [stop("first")] });
    store.focus("tile");
    const captured = buildOctantCommands(paletteSources(store.get()));
    // Only the callback changed: the palette keeps its captured command, and
    // the command resolves the owner's latest publication when it runs.
    store.set("tile", { toolLabel: "Terminal", items: [stop("second")] });
    runCommand("tool-command:stop", captured);
    expect(seen).toEqual(["second"]);
  });

  it("never runs an owner the palette moved past, and nothing once it relinquishes", () => {
    const store = createFocusedDockTool();
    const seen: string[] = [];
    store.set("tile", {
      toolLabel: "Terminal",
      items: [
        {
          kind: "button",
          id: "stop",
          label: "Stop",
          icon: RefreshCw,
          onSelect: () => seen.push("tile"),
        },
      ],
    });
    store.focus("tile");
    const captured = buildOctantCommands(paletteSources(store.get()));
    // The person addresses the panel: the old owner's captured command is
    // dead even though its publication still stands.
    store.set("panel", {
      toolLabel: "Panel",
      items: [
        {
          kind: "button",
          id: "stop",
          label: "Stop",
          icon: RefreshCw,
          onSelect: () => seen.push("panel"),
        },
      ],
    });
    store.focus("panel");
    runCommand("tool-command:stop", captured);
    expect(seen).toEqual([]);
    // Relinquished entirely, the captured command stays harmless.
    store.set("tile", undefined);
    runCommand("tool-command:stop", captured);
    expect(seen).toEqual([]);
  });

  it("does not re-render subscribers when a source with no commands repaints its nodes", () => {
    const store = createFocusedDockTool();
    const wakes = vi.fn();
    store.subscribe(wakes);
    store.set("tool", {
      toolLabel: "tool",
      items: [
        { kind: "node", id: "pop", width: 40, node: <div /> },
        { kind: "text", id: "cue", text: "one" },
      ],
    });
    wakes.mockClear();
    const first = store.get();
    store.set("tool", {
      toolLabel: "tool",
      items: [
        { kind: "node", id: "pop", width: 80, node: <div /> },
        { kind: "text", id: "cue", text: "two" },
      ],
    });
    // Nothing a person can run changed: no wake, and readers keep the same
    // projected snapshot.
    expect(wakes).not.toHaveBeenCalled();
    expect(store.get()).toBe(first);
  });

  it("settles on the last addressed owner through rapid control and focus changes", () => {
    const store = createFocusedDockTool();
    const seen: string[] = [];
    const stop = (mark: string): DockBarItem => ({
      kind: "button",
      id: "stop",
      label: "Stop",
      icon: RefreshCw,
      onSelect: () => seen.push(mark),
    });
    // A burst of publications and promotions the way fast pane switches and
    // control refreshes interleave.
    for (let round = 0; round < 12; round += 1) {
      store.set("tile", { toolLabel: "Terminal", items: [stop(`tile-${round}`)] });
      store.focus("tile");
      store.set("panel", { toolLabel: "Panel", items: [stop(`panel-${round}`)] });
      store.focus("panel");
    }
    expect(store.get()?.toolLabel).toBe("Panel");
    const published = store.get();
    const item = published?.items.find((candidate) => candidate.id === "stop");
    if (item?.kind !== "button") throw new Error("Missing Stop button.");
    item.onSelect();
    expect(seen).toEqual(["panel-11"]);
  });
});

describe("a toolbar's keys", () => {
  function Switched() {
    const [view, setView] = useState("a");
    useDockBarControls([
      {
        kind: "choice",
        id: "view",
        label: "View",
        options: [
          { id: "a", label: "One" },
          { id: "b", label: "Two" },
          { id: "c", label: "Three" },
        ],
        value: view,
        onChange: setView,
      },
      { kind: "button", id: "r", label: "Refresh", icon: RefreshCw, onSelect: () => {} },
      { kind: "button", id: "s", label: "Share", icon: RefreshCw, onSelect: () => {} },
    ]);
    return <p>{`view ${view}`}</p>;
  }

  it("leaves a word switch at its ends in both directions, goes Home and End across the whole toolbar and presses nothing", async () => {
    render(dockOf(<Switched />));
    const toolbar = screen.getByRole("toolbar", { name: "one controls" });
    const [one, two_, three, refresh, share] = within(toolbar).getAllByRole("button");
    three?.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(refresh).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(three).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(one).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(share).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(one).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(two_).toHaveFocus();
    expect(screen.getByText("view a")).toBeInTheDocument();
  });
});

describe("the slot at a folded width", () => {
  it("keeps each registrant's action reachable in the one More menu a folded host draws", async () => {
    const first = vi.fn();
    const second = vi.fn();
    render(
      <DockBarTestHost fold="menu" placement="tiled" toolLabel="Tool">
        <Registrant id="a" label="Refresh a" onSelect={first} />
        <Registrant id="b" label="Refresh b" onSelect={second} />
      </DockBarTestHost>,
    );
    expect(screen.queryByRole("button", { name: "Refresh a" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More Tool actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Refresh b" }));
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});

describe("a modified arrow key", () => {
  it("is left to the browser: the toolbar neither moves focus nor prevents the default", () => {
    render(<Dock layout={two} />);
    const toolbar = screen.getByRole("toolbar", { name: "one controls" });
    const [first] = within(toolbar).getAllByRole("button");
    first?.focus();
    for (const modifier of ["altKey", "metaKey", "ctrlKey", "shiftKey"] as const) {
      const notPrevented = fireEvent.keyDown(first as HTMLElement, {
        key: "ArrowRight",
        [modifier]: true,
      });
      expect(notPrevented).toBe(true);
      expect(first).toHaveFocus();
    }
  });
});

describe("a registrant mounted twice", () => {
  it("draws one control for a strict-mode double mount", () => {
    render(
      <StrictMode>
        <DockBarTestHost placement="tiled">
          <Registrant id="a" label="Refresh a" />
        </DockBarTestHost>
      </StrictMode>,
    );
    expect(screen.getAllByRole("button", { name: "Refresh a" })).toHaveLength(1);
  });

  it("settles on one control after a fast unmount and remount", () => {
    function Flip(props: { readonly on: boolean }) {
      return (
        <DockBarTestHost placement="tiled">
          {props.on ? <Registrant id="a" label="Refresh a" /> : null}
        </DockBarTestHost>
      );
    }
    const { rerender } = render(<Flip on />);
    for (let index = 0; index < 5; index += 1) {
      rerender(<Flip on={false} />);
      rerender(<Flip on />);
    }
    expect(screen.getAllByRole("button", { name: "Refresh a" })).toHaveLength(1);
    rerender(<Flip on={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
