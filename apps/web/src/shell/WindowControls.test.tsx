import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NATIVE_TRAFFIC_LIGHT_LEADING_WIDTH } from "@octant/contracts/shell";
import { render, screen, within } from "@testing-library/react";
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

/** The shell's rules from 681px, where the window has a rail, a sidebar and a stage. */
const wide = shellStyles.slice(shellStyles.indexOf("--octant-stage-edge-ink: 9%;"));

describe("WindowControls", () => {
  it("offers coordinator creation from the keyboard with the sidebar hidden", async () => {
    const user = userEvent.setup();
    const onNewCoordinator = vi.fn();
    const hidden = controls({ sidebarHidden: true, onNewCoordinator });
    render(hidden.element);
    screen.getByRole("button", { name: "New coordinator" }).focus();
    await user.keyboard("{Enter}");
    expect(onNewCoordinator).toHaveBeenCalledOnce();
    expect(hidden.props.onNewThread).not.toHaveBeenCalled();
  });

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

  it("marks Show sidebar while a thread needs the person and nothing else in view says so", () => {
    const { rerender } = render(controls({ sidebarHidden: true, needsYou: true }).element);
    const show = screen.getByRole("button", { name: /^Show sidebar/ });
    expect(show).toHaveAttribute("data-needs-you", "true");
    expect(show).toHaveAttribute("title", "Show sidebar. Threads need you");
    rerender(controls({ sidebarHidden: true }).element);
    expect(show).not.toHaveAttribute("data-needs-you");
    expect(show).not.toHaveAttribute("title", "Show sidebar. Threads need you");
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
    // The header beside them takes their room, so its title is not cut short of it.
    expect(shellStyles.replace(/\s+/g, " ")).toContain(
      '@media (max-width: 840px) { .shell-frame:has(> .window-controls[data-history-gives-way="true"]) { --window-history-gone: calc(2 * var(--oct-rail-button-h)); } }',
    );
    expect(shellStyles.replace(/\s+/g, " ")).toMatch(
      /--pane-header-inset: calc\( [^;]* - var\(--window-history-gone, 0px\) \);/,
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

  it("keeps the collapsed window controls free of the mode switcher", () => {
    render(controls({ sidebarHidden: true }).element);
    expect(within(cluster()).queryByRole("group", { name: "Workspace mode" })).toBeNull();
    expect(names()).toEqual(["Show sidebar", "Back", "Forward", "Search", "New thread"]);
  });

  it("draws New thread under the custom label it is given when collapsed", () => {
    render(controls({ newThreadLabel: "New coordinator", sidebarHidden: true }).element);
    expect(names()).toEqual(["Show sidebar", "Back", "Forward", "Search", "New coordinator"]);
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

  it("keeps the window's controls clear of the stage's edge where there are no window buttons", () => {
    // From 681px, where the window has a rail beside the stage.
    const gap = cssRule(wide, ".window-controls > .window-chrome__button:first-child");
    // Touching, the controls stood at x 8 and 36, and Back's chevron lay across
    // the stage's edge at x 44. The sidebar control keeps the rail's column,
    // and the ones after it start as far past the rail as it stands from the
    // window's edge: the rail's width less the control's own.
    expect(gap).toContain("margin-right: calc(var(--oct-rail-w) - var(--oct-rail-button-h));");
    const token = (name: string) =>
      Number(new RegExp(`${name}: (\\d+)px;`).exec(octantStyles)?.[1]);
    const inset = 8;
    const button = token("--oct-rail-button-h");
    const back = inset + button + (token("--oct-rail-w") - button);
    expect([back, back + button]).toEqual([60, 88]);
    // The stage's edge, right after the rail, lies between two controls and
    // under none of them.
    expect(inset + button).toBeLessThan(token("--oct-rail-w"));
    expect(back).toBe(token("--oct-rail-w") + inset);
    // The room is inside the cluster's box, so the first header keeps it too.
    // After the window buttons the controls touch: they stand past the rail.
    expect(
      cssRule(
        wide,
        'html[data-octant-native-host="true"] .window-controls > .window-chrome__button:first-child',
      ),
    ).toContain("margin-right: 0;");
  });

  it("runs the page from the window's top edge with no top bar while the sidebar is hidden, and leaves the controls where they stood", () => {
    // Hidden, the sidebar's ground is the page's, so nothing bands the top row.
    const hidden = cssRule(wide, ".shell.shell--sidebar-collapsed.shell-frame");
    expect(hidden.trim()).toBe("--octant-window-surface: var(--octant-stage-ground);");
    // The controls read the window's row, which the sidebar never moves.
    expect(cssRule(shellStyles, ".shell-frame > .window-controls")).toContain(
      "top: var(--octant-stage-top, 0px);",
    );
    expect([...shellStyles.matchAll(/--octant-stage-top: ([^;]+);/g)].map((set) => set[1])).toEqual(
      ["var(--oct-sheet-top)"],
    );
    expect(cssRule(wide, ".shell.shell-frame")).toContain(
      "--octant-stage-top: var(--oct-sheet-top);",
    );
    expect(cssRule(workspaceStyles, ".workspace-pane__header")).toContain(
      "padding: 2px 0 2px var(--pane-header-inset);",
    );
    expect(`${shellStyles}${workspaceStyles}`).not.toMatch(
      /window-controls-reach|sheet-notch|sheet-shape|notch-line|window-row-top|panel-gap/,
    );
  });
});
