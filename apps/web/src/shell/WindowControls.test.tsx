import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NATIVE_TRAFFIC_LIGHT_LEADING_WIDTH } from "@octant/contracts/shell";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WindowControls, type WindowControlsProps } from "./WindowControls";

const withoutComments = (path: string) =>
  readFileSync(resolve(process.cwd(), path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const shellStyles = withoutComments("src/styles/shell.css");
const workspaceStyles = withoutComments("src/styles.css");
const octantStyles = withoutComments("src/styles/octant.css");

function cssRule(source: string, selector: string): string {
  const match = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].find((candidate) =>
    candidate[1]
      ?.split(",")
      .map((value) => value.trim().replace(/\s+/g, " "))
      .includes(selector),
  );
  expect(match, `missing CSS rule for ${selector}`).toBeDefined();
  return (match?.[2] ?? "").replace(/\s+/g, " ");
}

function controls(overrides: Partial<WindowControlsProps> = {}) {
  const props: WindowControlsProps = {
    history: { canGoBack: true, canGoForward: false, goBack: vi.fn(), goForward: vi.fn() },
    newThreadLabel: "New thread",
    onNewThread: vi.fn(),
    onOpenSearch: vi.fn(),
    onToggleSidebar: vi.fn(),
    sidebarHidden: false,
    ...overrides,
  };
  return { element: <WindowControls {...props} />, props };
}

const cluster = () => screen.getByRole("group", { name: "Window controls" });
const names = () =>
  within(cluster())
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label"));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("WindowControls", () => {
  it("keeps Hide sidebar, Back and Forward at one place in the window whether the sidebar is open or hidden", async () => {
    const user = userEvent.setup();
    const open = controls();
    const { rerender } = render(open.element);
    expect(names()).toEqual(["Hide sidebar", "Back", "Forward"]);
    const before = within(cluster()).getAllByRole("button");
    await user.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(open.props.onToggleSidebar).toHaveBeenCalledOnce();

    rerender(controls({ sidebarHidden: true }).element);
    expect(names().slice(0, 3)).toEqual(["Show sidebar", "Back", "Forward"]);
    // The same three elements, so the one that was pressed keeps the focus.
    expect(within(cluster()).getAllByRole("button").slice(0, 3)).toEqual(before);
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus();

    // And one place on screen: the cluster hangs from the window's own corner,
    // reads no width of the sidebar or the rail, and its controls touch.
    const rule = cssRule(shellStyles, ".shell-frame > .window-controls");
    expect(rule).toContain("position: absolute;");
    expect(rule).toContain("left: 0;");
    expect(rule).not.toMatch(/sidebar|rail-offset|gap: var|grid-column/);
    expect(shellStyles).not.toMatch(/shell--[a-z-]+[^{]*\.window-controls/);
    expect(cssRule(shellStyles, ".window-chrome__button")).toContain(
      "width: var(--oct-rail-button-h);",
    );
  });

  it("lets Back and Forward give way in a window 840px or narrower while the sidebar is hidden and the side panel is open, and keeps every other control", () => {
    const { rerender } = render(controls({ sidePanelOpen: true, sidebarHidden: true }).element);
    expect(cluster()).toHaveAttribute("data-history-gives-way", "true");
    // Only Back and Forward carry the mark the narrow window reads; Show
    // sidebar, Search and New thread stay.
    const marked = within(cluster())
      .getAllByRole("button")
      .filter((button) => button.classList.contains("window-controls__history"))
      .map((button) => button.getAttribute("aria-label"));
    expect(marked).toEqual(["Back", "Forward"]);
    expect(names()).toEqual(["Show sidebar", "Back", "Forward", "Search", "New thread"]);
    // With the sidebar open, or the side panel shut, they stay at every width.
    rerender(controls({ sidePanelOpen: true }).element);
    expect(cluster()).not.toHaveAttribute("data-history-gives-way");
    rerender(controls({ sidebarHidden: true }).element);
    expect(cluster()).not.toHaveAttribute("data-history-gives-way");
    // The window's width is the stylesheet's to read, at 840px and under.
    expect(shellStyles.replace(/\s+/g, " ")).toContain(
      '@media (max-width: 840px) { .window-controls[data-history-gives-way="true"] > .window-controls__history { display: none; } }',
    );
  });

  it("offers Back and Forward in both states, off at either end of where the window has been", async () => {
    const user = userEvent.setup();
    const { element, props } = controls();
    render(element);

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(props.history.goBack).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
  });

  it("adds Search and New thread after Forward while the sidebar that holds them is hidden", async () => {
    const user = userEvent.setup();
    const { element, props } = controls({ newThreadLabel: "New chat", sidebarHidden: true });
    render(element);

    expect(names()).toEqual(["Show sidebar", "Back", "Forward", "Search", "New chat"]);
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(props.onOpenSearch).toHaveBeenCalledOnce();
    await user.hover(screen.getByRole("button", { name: "New chat" }));
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.querySelector("kbd")).toHaveTextContent(/^(⌘N|Ctrl\+N)$/);
    await user.click(screen.getByRole("button", { name: "New chat" }));
    expect(props.onNewThread).toHaveBeenCalledOnce();
  });

  it("holds the mode switch after Forward only while the sidebar is hidden, and it still switches mode", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const modes = {
      active: "work" as const,
      enabled: ["chat", "work", "code"] as const,
      onSelect,
      presentation: "buttons" as const,
    };
    // Shown, the sidebar's own head holds the switch, so the cluster draws none.
    const { rerender } = render(controls({ modes }).element);
    expect(within(cluster()).queryByRole("group", { name: "Workspace mode" })).toBeNull();
    expect(names()).toEqual(["Hide sidebar", "Back", "Forward"]);

    rerender(controls({ modes, sidebarHidden: true }).element);
    const modeSwitch = within(cluster()).getByRole("group", { name: "Workspace mode" });
    expect(within(modeSwitch).getByRole("button", { name: "Work" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await user.click(within(modeSwitch).getByRole("button", { name: "Code" }));
    expect(onSelect).toHaveBeenCalledWith("code");
    expect(names()).toEqual([
      "Show sidebar",
      "Back",
      "Forward",
      "Work",
      "Code",
      "Search",
      "New thread",
    ]);
  });

  it("offers Orchestrator after Code while the sidebar is hidden, and draws New thread under the name it is given", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const selectOrchestrator = vi.fn();
    const modes = (active: boolean) => ({
      active: "code" as const,
      enabled: ["code"] as const,
      onSelect,
      orchestrator: { active, onSelect: selectOrchestrator },
      presentation: "buttons" as const,
    });
    const { rerender } = render(controls({ modes: modes(false), sidebarHidden: true }).element);
    const modeSwitch = () => within(cluster()).getByRole("group", { name: "Workspace mode" });
    // Code is the only mode on, and Orchestrator still makes it a choice of two.
    await user.click(within(modeSwitch()).getByRole("button", { name: "Orchestrator" }));
    expect(selectOrchestrator).toHaveBeenCalledOnce();

    rerender(
      controls({ modes: modes(true), newThreadLabel: "New coordinator", sidebarHidden: true })
        .element,
    );
    expect(names()).toEqual([
      "Show sidebar",
      "Back",
      "Forward",
      "Code",
      "Orchestrator",
      "Search",
      "New coordinator",
    ]);
    await user.click(within(modeSwitch()).getByRole("button", { name: "Code" }));
    expect(onSelect).toHaveBeenCalledWith("code");
  });

  it("ends the window's controls with Recover Zen, announced as a status, in both sidebar states", async () => {
    const user = userEvent.setup();
    const onRecoverZen = vi.fn();
    const { rerender } = render(controls({ onRecoverZen }).element);

    for (const sidebarHidden of [false, true]) {
      rerender(controls({ onRecoverZen, sidebarHidden }).element);
      const status = screen.getByRole("status");
      expect(status).toHaveTextContent("Zen needs recovery.");
      expect(status).toContainElement(screen.getByRole("button", { name: "Recover Zen" }));
      expect(cluster().lastElementChild).toBe(status);
    }
    await user.click(screen.getByRole("button", { name: "Recover Zen" }));
    expect(onRecoverZen).toHaveBeenCalledOnce();
    expect(cssRule(shellStyles, ".window-controls__zen > .window-chrome__button")).toContain(
      "color: var(--octant-warning-text);",
    );

    rerender(controls().element);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("takes a click on each control and leaves the rest of its row to the window", () => {
    render(controls({ onRecoverZen: vi.fn(), sidebarHidden: true }).element);

    expect(cluster()).not.toHaveClass("window-no-drag");
    for (const button of within(cluster()).getAllByRole("button")) {
      expect(button, button.getAttribute("aria-label") ?? "").toHaveClass("window-no-drag");
    }
    expect(cluster().querySelector(".window-drag-region")).toBeNull();
    expect(cssRule(shellStyles, ".shell-frame > .window-controls")).toContain(
      "pointer-events: none;",
    );
    expect(cssRule(shellStyles, ".window-controls button")).toContain("pointer-events: auto;");
  });

  it("starts the controls at the window's 8px inset, and after the window buttons where a Mac window draws them", () => {
    // One switch for both: the mark the app writes on the page while the
    // window has its buttons. It drops in full screen, so nothing is kept for
    // buttons that are gone.
    expect(cssRule(shellStyles, ".shell-frame > .window-controls")).toContain(
      "padding-left: var(--oct-space-2);",
    );
    expect(
      cssRule(shellStyles, 'html[data-octant-native-host="true"] .shell-frame > .window-controls'),
    ).toContain(
      `padding-left: var(--octant-native-traffic-light-leading-width, ${NATIVE_TRAFFIC_LIGHT_LEADING_WIDTH}px);`,
    );
    // The window buttons end at x 71, and Hide sidebar stands at x 80.
    expect(NATIVE_TRAFFIC_LIGHT_LEADING_WIDTH).toBe(80);
  });

  it("keeps the window's controls clear of the sheet's edge where there are no window buttons", () => {
    // From 681px, where the window has a rail and a sheet.
    const wide = shellStyles.slice(shellStyles.indexOf("--octant-panel-gap: var(--oct-space-1);"));
    const gap = cssRule(wide, ".window-controls > .window-chrome__button:first-child");
    // Touching, the controls stood at x 8 and 36, and Back's chevron lay on the
    // sheet's round corner at x 44. The sidebar control keeps the rail's column,
    // and the ones after it start as far past the rail as it stands from the
    // window's edge: the rail's width less the control's own.
    expect(gap).toContain("margin-right: calc(var(--oct-rail-w) - var(--oct-rail-button-h));");
    const token = (name: string) =>
      Number(new RegExp(`${name}: (\\d+)px;`).exec(octantStyles)?.[1]);
    const inset = 8;
    const button = token("--oct-rail-button-h");
    const back = inset + button + (token("--oct-rail-w") - button);
    expect([back, back + button]).toEqual([60, 88]);
    // The sheet's edge, after the rail or 4px from the window's, lies between
    // two controls and under none of them.
    expect(inset + button).toBeLessThan(token("--oct-rail-w"));
    expect(back).toBe(token("--oct-rail-w") + inset);
    // The room is inside the cluster's box, so the first header keeps it too.
    // After the window buttons the controls touch: the sheet steps aside there.
    expect(
      cssRule(
        wide,
        'html[data-octant-native-host="true"] .window-controls > .window-chrome__button:first-child',
      ),
    ).toContain("margin-right: 0;");
  });

  it("starts the first header after the notch on a Mac window, after the floating controls elsewhere, and no other header", () => {
    // How far the controls reach over the sheet: their end and the 8px after
    // it, less where the sheet starts. With the sidebar open the sheet starts
    // past them, so nothing is kept.
    expect(shellStyles.replace(/\s+/g, " ")).toContain(
      "--octant-window-controls-reach: max( 0px, calc( var(--octant-window-chrome-leading-width) + var(--oct-space-2) - var(--octant-sheet-left) ) );",
    );
    // The notch is cut exactly that far, so one number ends it and starts the
    // title, whether the sheet steps aside or the controls lie on it.
    expect(shellStyles).toContain(
      "--octant-sheet-notch-width: var(--octant-window-controls-reach);",
    );
    const header = cssRule(workspaceStyles, ".workspace-pane__header");
    expect(header).toMatch(
      /--pane-header-start: calc\( ?var\(--octant-window-controls-reach, 0px\) \+ var\(--pane-header-inset\) ?\);/,
    );
    expect(header).toContain("padding: 2px 0 2px var(--pane-header-start);");
    expect(cssRule(workspaceStyles, ".workspace-split > :last-child")).toContain(
      "--octant-window-controls-reach: 0px;",
    );
  });

  describe("the room it keeps", () => {
    const LEADING = "--octant-window-chrome-leading-width";

    /** Draws the cluster in a frame where its box is as wide as `width` says. */
    function measured(initialWidth: number) {
      let width = initialWidth;
      let changed: () => void = () => undefined;
      const observed: Array<ResizeObserverOptions | undefined> = [];
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            changed = callback;
          }
          observe(_node: Element, options?: ResizeObserverOptions) {
            observed.push(options);
          }
          disconnect() {}
        },
      );
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
        function (this: HTMLElement) {
          const own = this.classList.contains("window-controls") ? width : 0;
          return { width: own, right: own } as DOMRect;
        },
      );
      const frame = document.createElement("div");
      frame.className = "shell-frame";
      document.body.appendChild(frame);
      const view = render(controls({ sidebarHidden: true }).element, {
        container: frame.appendChild(document.createElement("div")),
      });
      return {
        frame,
        observed,
        resize: (next: number) =>
          act(() => {
            width = next;
            changed();
          }),
        leave: () => {
          view.unmount();
          frame.remove();
        },
      };
    }

    it("tells the first header where the window's controls end, and takes it back when they go", () => {
      const { frame, leave } = measured(148);
      expect(frame.style.getPropertyValue(LEADING)).toBe("148px");
      leave();
      expect(frame.style.getPropertyValue(LEADING)).toBe("");
    });

    it("follows the window into and out of full screen, where only the room before the controls changes", () => {
      const { frame, leave, observed, resize } = measured(220);
      expect(frame.style.getPropertyValue(LEADING)).toBe("220px");
      // The controls keep their size there, so watching the content alone saw
      // nothing change and the header kept the window buttons' room.
      expect(observed).toEqual([{ box: "border-box" }]);
      resize(148);
      expect(frame.style.getPropertyValue(LEADING)).toBe("148px");
      leave();
    });
  });
});
