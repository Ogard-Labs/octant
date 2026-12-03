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
      "color: var(--oct-warn-fg);",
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

  it("starts the first header after the window's controls while the sidebar is hidden, and no other header", () => {
    // How far the controls reach over the sheet: their end and the 8px after
    // it, less where the sheet starts. With the sidebar open the sheet starts
    // past them, so nothing is kept.
    expect(shellStyles.replace(/\s+/g, " ")).toContain(
      "--octant-window-controls-reach: max( 0px, calc( var(--octant-window-chrome-leading-width) + var(--oct-space-2) - var(--octant-sheet-left) ) );",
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
