import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { cloneElement, useState } from "react";
import {
  NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT,
  NATIVE_TRAFFIC_LIGHT_LEADING_WIDTH,
} from "@octant/contracts/shell";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MIN_CONTEXT_SIDEBAR_WIDTH } from "@octant/contracts/shell";
import { clearPaintedWindow, paintWindow } from "../theme/paintedWindow.test-support";
import { threadBoxMinimum, WIDE_PRIMARY_MIN, WORKBENCH_DOCK_WIDTH } from "./rightUtilityDockModel";
import { ShellFrame } from "./ShellFrame";

// Comments are stripped before matching: `cssRule` reads a rule's prelude as
// "everything since the last brace", so a comment above a rule would become
// part of the selector it documents and the rule would stop being found.
const shellStyles = readFileSync(resolve(process.cwd(), "src/styles/shell.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

function cssRule(selector: string): string {
  const match = [...shellStyles.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].find((candidate) =>
    candidate[1]
      ?.split(",")
      .map((value) => value.trim())
      .includes(selector),
  );
  expect(match, `missing CSS rule for ${selector}`).toBeDefined();
  return match?.[2] ?? "";
}

const rootStyles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

function rootRule(selector: string): string {
  // Every rule with this selector: a selector may be declared more than once.
  const bodies = [...rootStyles.matchAll(/([^{}]+)\{([^{}]*)\}/gs)]
    .filter((candidate) => candidate[1]?.trim() === selector)
    .map((candidate) => candidate[2] ?? "");
  expect(bodies.length, `missing CSS rule for ${selector}`).toBeGreaterThan(0);
  return squash(bodies.join(" "));
}

/** CSS with its whitespace taken out, so a formatter's line breaks do not matter. */
function squash(css: string): string {
  return css.replace(/\s+/g, "");
}

describe("the line the thread header's tool row stands on", () => {
  it("is the thread box's minimum, worked out in the stylesheet as the dock model works it out", () => {
    const layer = rootRule(".workspace-layer");
    // threadBoxMinimum: the thread's minimum at most, what a tool region at
    // its asked width leaves, and the thread's own minimum.
    expect(layer).toContain(
      squash(
        "--octant-thread-box-min: min( var(--octant-wide-primary-min), max( " +
          `calc(var(--octant-workspace-width, 100%) - ${WORKBENCH_DOCK_WIDTH}px), max( ` +
          "var(--octant-narrow-primary-min), min( var(--octant-wide-primary-min), " +
          `calc(var(--octant-workspace-width, 100%) - ${MIN_CONTEXT_SIDEBAR_WIDTH}px) ) ) ) );`,
      ),
    );
    expect(threadBoxMinimum(1464, 1800)).toBe(WIDE_PRIMARY_MIN);
    expect(1464 - WORKBENCH_DOCK_WIDTH).toBeGreaterThan(WIDE_PRIMARY_MIN);
  });

  it("ends the header with the thread's own controls 8px in, keeping their width", () => {
    const controls = rootRule(".workspace-pane__header-tools");
    expect(controls).toContain(squash("flex: 0 0 auto;"));
    expect(controls).toContain(squash("margin-right: var(--oct-space-2);"));
  });

  it("gives the title its header's whole room up to the thread's own controls", () => {
    // The line is worked out for the row alone. With the sidebar hidden the
    // window's controls took their reach out of it as well, and a 900px window
    // cut a 140px title to 55px with 524px empty after it.
    const lead = rootRule(".workspace-pane__lead");
    expect(lead).toContain("flex:110;");
    expect(lead).not.toContain("--octant-thread-box-min");
    // A fifth of it stays free to move the window by, and never more than 64px:
    // with the Project shown in that wider room, a long title at 900px was cut
    // shorter than before beside 120px of empty header.
    expect(rootRule(".workspace-pane__grip")).toContain(
      squash("max-width: max(80%, 100% - var(--pane-free-run));"),
    );
    expect(lead).toContain("--pane-free-run:64px;");
    // Each pane of a split leaves a run of its own.
    expect(rootRule(".workspace-split .workspace-pane__lead")).toContain("--pane-free-run:24px;");
  });

  it("keeps the tool region out of the thread's minimum, with Environment open or closed", () => {
    expect(rootRule(".workspace-layer")).toContain(
      squash(
        "--octant-dock-thread-keep: max( var(--octant-wide-primary-min), var(--octant-split-primary-min, 0px), var(--octant-inspection-min, 0px) );",
      ),
    );
    const one = rootRule(".workspace-layer--wide-context-open");
    const two = rootRule('.workspace-layer--wide-context-open[data-dock-tile-columns="2"]');
    expect(one).toContain(squash("calc(100% - var(--octant-dock-thread-keep))"));
    expect(two).toContain(squash("calc(100% - var(--octant-dock-thread-keep))"));
    expect(two).toContain(
      squash("--octant-dock-tool-room: calc( 100% - var(--octant-dock-thread-keep) );"),
    );
    // Only the primary minimum changes. No fourth track opens.
    expect(one + two).not.toContain("--octant-dock-env-width");
  });

  it("lets the thread give before the sidebar, so opening Environment beside a tool does not move the thread", () => {
    const open = cssRule(".shell.shell-frame.shell--wide-context-open").replace(/\s+/g, " ");
    expect(open).toContain(
      "100vw - var(--octant-rail-offset, 0px) - var(--octant-narrow-primary-min) - var(--octant-context-sidebar-min)",
    );
    // The thread's 560px holds whether or not the dock is open: the line is
    // worked out from it before anything opens.
    expect(shellStyles.replace(/\s+/g, " ")).toContain(
      "@media (min-width: 1100px) { .shell.shell-frame { --octant-wide-primary-min: 560px; } }",
    );
  });

  it("counts Navigator's panel before it keeps the sidebar's width, so the dock ends inside the stage", () => {
    // At 1280px with the sidebar and Navigator open the stage was 594px and its
    // two columns need 640px, so Environment ran 46px under the stage's edge.
    for (const selector of [
      ".shell.shell-frame.shell--wide-context-open",
      ".shell.shell-frame.shell--wide-context-open.shell--projects-sidebar-open",
    ]) {
      expect(squash(cssRule(selector)), selector).toContain(
        squash("- var(--octant-context-sidebar-min) - var(--octant-stage-right, 0px)"),
      );
    }
    // What it takes is its own width, which stands at the window's right edge.
    expect(squash(cssRule(".shell--navigator-open.shell-frame"))).toBe(
      squash("--octant-stage-right: var(--octant-navigator-width);"),
    );
    expect(squash(cssRule(".shell.shell-frame.shell--navigator-open"))).toContain(
      squash("minmax(0, 1fr) var(--octant-navigator-width);"),
    );
  });

  it("tells the stylesheet what the panes of a split keep, and nothing for one pane", () => {
    const frame = (splitPrimaryMinimum: number | undefined) =>
      render(
        <ShellFrame
          chrome={<header>Chrome</header>}
          contextSidebarWidth={420}
          material="opaque"
          onCommitSidebarWidth={vi.fn()}
          onPreviewSidebarWidth={vi.fn()}
          sidebar={<aside>Sidebar</aside>}
          sidebarResizable={false}
          sidebarWidth={232}
          splitPrimaryMinimum={splitPrimaryMinimum}
          wideContextOpen
          workspace={<main>Workspace</main>}
        />,
      ).container.firstElementChild?.getAttribute("style");
    expect(frame(887)).toContain("--octant-split-primary-min: 887px");
    expect(frame(undefined)).not.toContain("--octant-split-primary-min");
  });

  it("never signals a preview frame retired in the same commit cycle", async () => {
    const ready = vi.fn();
    const { unmount } = render(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={420}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        onReady={ready}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ready).not.toHaveBeenCalled();
  });

  it("leaves the inspector width to the active pane", () => {
    const { container } = render(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={420}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );
    const frame = container.firstElementChild;
    expect(frame?.getAttribute("style")).not.toMatch(/env/);
    expect(frame?.getAttribute("style")).not.toContain("--octant-context-sidebar-min");
    expect(frame).not.toHaveAttribute("data-thread-environment");
  });

  it("keeps the widget gallery at the top-right of the stage without changing the thread width", () => {
    const { container } = render(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={420}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );
    // Home still uses the shell slot outside the inspector grid.
    const host = container.querySelector(".shell-frame__environment");
    expect(host).not.toBeNull();
    expect(host?.parentElement).toBe(container.firstElementChild);
    expect(host?.closest(".workspace-layer")).toBeNull();
    const place = squash(cssRule(".shell-frame > .shell-frame__environment"));
    expect(place).toContain("position:absolute;");
    // 10px inside the stage's right edge and 8px under its top row, which
    // stands at one height whether the sidebar shows or not.
    expect(place).toContain("right:calc(var(--octant-stage-right,0px)+10px);");
    expect(place).toContain(
      "top:calc(var(--octant-stage-top,0px)+var(--oct-pane-header-h)+var(--oct-space-2));",
    );
    // As tall as its content, down to 12px above the window's foot.
    expect(place).toContain(
      "max-height:calc(100%-var(--octant-stage-top,0px)-var(--oct-pane-header-h)-var(--oct-space-2)-12px);",
    );
    expect(place).toContain("z-index:var(--oct-z-sticky);");
    expect(place).toContain("pointer-events:none;");
  });
});

describe("the window's frame", () => {
  afterEach(clearPaintedWindow);

  /** The frame, the stage and every pane that stands in it. */
  const FRAME = [
    "shell-frame",
    "workspace-layer",
    "primary-workspace-layer",
    "workspace",
    "workspace-pane",
    "right-utility-dock",
    "right-utility-dock__surface",
    "dock-tile",
    "bottom-utility-panel",
    "navigator-side-panel",
    "sidebar-rail",
    "sidebar",
  ] as const;

  it.each(["off", "subtle", "strong"] as const)(
    "lays the stage flat beside the sidebar, with no corner, shadow or outline, with glass %s",
    (glass) => {
      for (const sidebar of ["open", "hidden, with its rail"] as const) {
        paintWindow({ mode: "dark", glass, sidebar });
        for (const name of FRAME) {
          const box = document.querySelector(`.shell-frame .${name}, .${name}.shell-frame`);
          if (name === "sidebar" && sidebar !== "open") continue;
          expect(box, name).not.toBeNull();
          if (box === null) continue;
          const style = getComputedStyle(box);
          const read = (property: string) => style.getPropertyValue(property);
          expect(read("border-radius"), `${name} has a corner`).toMatch(/^(?:0(?:px)?)?$/);
          expect(read("box-shadow"), `${name} casts a shadow`).toMatch(/^(?:none)?$/);
          // The shorthand is not split into its parts here, so both are read.
          expect(read("outline"), `${name} is outlined`).toMatch(/^(?:none|0)?$/);
          expect(read("outline-style"), `${name} is outlined`).toMatch(/^(?:none)?$/);
          expect(read("clip-path"), `${name} is cut to a shape`).toMatch(/^(?:none)?$/);
        }
      }
    },
  );

  it("gives the frame's own layers no corner, shadow or outline either", () => {
    const layers = [...shellStyles.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].filter(([, selector = ""]) =>
      /\.(?:shell-frame|workspace-layer|right-utility-dock|navigator-side-panel)(?::not\([^{}]*\))?::(?:before|after)\s*$/.test(
        selector,
      ),
    );
    expect(layers.length).toBeGreaterThanOrEqual(4);
    for (const [rule = ""] of layers) {
      expect(rule).not.toMatch(/border-radius|box-shadow|outline|clip-path/);
    }
  });

  it("tells the sidebar from the stage by its tone, and by one line from the window's top to its foot where more contrast is asked for", () => {
    // One colour for every edge between panes: clear, and strong when asked for.
    const flat = shellStyles.replace(/\s+/g, " ");
    expect(flat).toContain(".shell.shell-frame { --octant-pane-line: transparent; }");
    expect(flat).toContain(
      'html[data-octant-increased-contrast="true"] .shell.shell-frame { --octant-pane-line: var(--octant-border-strong); }',
    );
    // A narrow window has no line: the same layer is the drawer's scrim there.
    const wide = shellStyles.slice(
      shellStyles.indexOf("--octant-pane-line: transparent;"),
      shellStyles.indexOf("@media (max-width: 960px)"),
    );
    const lines = [...wide.matchAll(/([^{}]+)\{([^{}]*)\}/gs)]
      .filter(([, selector = ""]) => /\.shell-frame[^\s]*::after\s*$/.test(selector.trim()))
      .map(([, selector = "", body = ""]) => [selector.trim(), body.replace(/\s+/g, " ").trim()]);
    expect(lines).toEqual([
      // Hidden, the sidebar has no edge to draw.
      [".shell-frame.shell--sidebar-collapsed::after", "content: none;"],
      [
        ".shell-frame::after",
        "position: absolute; z-index: 3; top: 0; bottom: 0; left: var(--octant-stage-left); " +
          'border-left: 1px solid var(--octant-pane-line); content: ""; pointer-events: none;',
      ],
    ]);
    // One: nothing beside it draws the same edge again.
    paintWindow({ mode: "dark", glass: "off" });
    for (const name of ["sidebar", "sidebar-rail", "workspace-layer", "shell-frame"]) {
      const box = document.querySelector(`.${name}`);
      expect(box, name).not.toBeNull();
      if (box === null) continue;
      const style = getComputedStyle(box);
      for (const edge of ["left", "right"]) {
        expect(style.getPropertyValue(`border-${edge}-width`), `${name} ${edge}`).toMatch(
          /^(?:0(?:px)?|medium)?$/,
        );
      }
    }
  });

  it("runs the dock's line and Navigator's to the window's top as well", () => {
    // The stage starts 2px down, so the dock's line reaches back over them.
    const dock = cssRule(".shell-frame .right-utility-dock::after").replace(/\s+/g, " ");
    expect(dock).toContain("inset: calc(-1 * var(--octant-stage-top)) 0 0;");
    expect(dock).toContain("border-left: 1px solid var(--octant-pane-line);");
    const stage = [...shellStyles.matchAll(/\n\s*\.shell-frame > \.workspace-layer \{([^}]*)\}/g)]
      .map((match) => (match[1] ?? "").replace(/\s+/g, " "))
      .find((body) => body.includes("margin-top: var(--octant-stage-top);"));
    expect(stage).toContain("overflow: clip; overflow-clip-margin: var(--octant-stage-top);");
    // Navigator's pane takes the window's whole height and keeps the row inside.
    const navigator = cssRule(".shell-frame > .navigator-side-panel");
    expect(navigator).toContain("grid-row: 1 / -1;");
    expect(navigator).toContain("padding-top: var(--octant-stage-top, 0px);");
    expect(navigator).toContain(
      "border-left: 1px solid var(--octant-pane-line, var(--oct-border));",
    );
    expect(navigator).not.toContain("margin");
  });
});

describe("ShellFrame", () => {
  function frameFor(
    collapsed: boolean,
    width: number,
    onSidebarCollapsedChange?: (collapsed: boolean) => void,
  ) {
    return (
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={
          <aside className="sidebar" data-octant-sidebar>
            Sidebar
          </aside>
        }
        sidebarCollapsed={collapsed}
        sidebarResizable
        sidebarWidth={width}
        {...(onSidebarCollapsedChange === undefined ? {} : { onSidebarCollapsedChange })}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />
    );
  }

  function stubWindowMedia(reducedMotion: boolean) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduce") ? reducedMotion : query.includes("min-width"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  }

  it("slides the sidebar when it is shut and keeps a still copy through the closing slide", () => {
    stubWindowMedia(false);
    try {
      const { container, rerender } = render(frameFor(false, 232));
      const shell = container.querySelector(".shell-frame");
      expect(shell?.hasAttribute("data-octant-sidebar-sliding")).toBe(false);
      rerender(frameFor(true, 232));
      expect(shell?.getAttribute("data-octant-sidebar-sliding")).toBe("true");
      expect(shell?.querySelector("[data-octant-sidebar-ghost]")).not.toBeNull();
      fireEvent.transitionEnd(shell as Element, {
        propertyName: "--octant-rendered-sidebar-width",
      });
      expect(shell?.hasAttribute("data-octant-sidebar-sliding")).toBe(false);
      expect(shell?.querySelector("[data-octant-sidebar-ghost]")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stands still while Settings is beside it, whose list stays where it is", () => {
    stubWindowMedia(false);
    try {
      const inSettings = (collapsed: boolean) =>
        cloneElement(frameFor(collapsed, 232), { settingsBeside: true });
      const { container, rerender } = render(inSettings(false));
      const shell = container.querySelector(".shell-frame");
      for (const collapsed of [true, false]) {
        rerender(inSettings(collapsed));
        expect(shell?.hasAttribute("data-octant-sidebar-sliding")).toBe(false);
        expect(shell?.querySelector("[data-octant-sidebar-ghost]")).toBeNull();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe("the seamless surface a hidden sidebar leaves", () => {
    /** Every rule from 681px, as the selector a page is held to and its body. */
    const wideRules = [
      ...shellStyles
        .slice(shellStyles.indexOf("--octant-pane-line: transparent;"))
        .matchAll(/([^{}]+)\{([^{}]*)\}/gs),
    ].map((match) => ({
      selector: (match[1] ?? "").trim().replace(/\s+/g, " "),
      body: (match[2] ?? "").trim().replace(/\s+/g, " "),
    }));
    /** Whether a rule with this body is in force on the shell, or on a pseudo-element of it. */
    const wears = (shell: Element | null, body: string, pseudo = "") =>
      wideRules.some(
        (rule) =>
          rule.body === body &&
          rule.selector.endsWith(pseudo) &&
          shell?.matches(rule.selector.slice(0, rule.selector.length - pseudo.length)) === true,
      );
    const onePage = (shell: Element | null) =>
      wears(shell, "--octant-window-surface: var(--octant-stage-ground);");
    const noLine = (shell: Element | null) => wears(shell, "content: none;", "::after");

    afterEach(() => {
      delete document.documentElement.dataset.octantNativeHost;
      vi.unstubAllGlobals();
    });

    it("draws the page's ground from the window's left edge to its right, with no line and no top bar, on every host", () => {
      stubWindowMedia(true);
      const { container, rerender } = render(frameFor(true, 232));
      const shell = container.querySelector(".shell-frame");
      expect([onePage(shell), noLine(shell)]).toEqual([true, true]);
      document.documentElement.dataset.octantNativeHost = "true";
      expect([onePage(shell), noLine(shell)]).toEqual([true, true]);
      expect(container.querySelector(".shell-frame__notch-line")).toBeNull();

      rerender(frameFor(false, 232));
      expect([onePage(shell), noLine(shell)]).toEqual([false, false]);
    });

    it("starts the window's row at one height whether the sidebar shows or not", () => {
      // The headers and the controls beside them never move when it is shut.
      expect(
        wideRules
          .filter(({ body }) => body.includes("--octant-stage-top:"))
          .map(({ selector }) => selector),
        "a state moves the row",
      ).toEqual([".shell.shell-frame"]);
      expect(shellStyles.match(/--octant-stage-top:/g)).toHaveLength(1);
    });
  });

  it("does not slide when the sidebar's edge is dragged to a new width", () => {
    stubWindowMedia(false);
    try {
      const { container, rerender } = render(frameFor(false, 232));
      rerender(frameFor(false, 300));
      rerender(frameFor(false, 340));
      const shell = container.querySelector(".shell-frame");
      expect(shell?.hasAttribute("data-octant-sidebar-sliding")).toBe(false);
      expect(shell?.getAttribute("style")).toContain("--octant-sidebar-width: 340px");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("changes at once, without sliding, when the window has asked for reduced motion", () => {
    stubWindowMedia(true);
    try {
      const { container, rerender } = render(frameFor(false, 232));
      rerender(frameFor(true, 232));
      expect(
        container.querySelector(".shell-frame")?.hasAttribute("data-octant-sidebar-sliding"),
      ).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("changes at once, without sliding, when Octant's own Reduce motion setting is on", () => {
    stubWindowMedia(false);
    document.documentElement.dataset.octantReducedMotion = "true";
    try {
      const { container, rerender } = render(frameFor(false, 232));
      rerender(frameFor(true, 232));
      expect(
        container.querySelector(".shell-frame")?.hasAttribute("data-octant-sidebar-sliding"),
      ).toBe(false);
    } finally {
      delete document.documentElement.dataset.octantReducedMotion;
      vi.unstubAllGlobals();
    }
  });

  it("lays the ground in the frame before the sidebar, the chrome and the workspace", () => {
    const { container } = render(
      <ShellFrame
        backdrop={<div data-testid="shell-ground" />}
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        wideContextOpen={false}
        welcomeGround={<div data-testid="welcome-ground" />}
        workspace={<main>Workspace</main>}
      />,
    );
    const order = [...(container.querySelector(".shell-frame")?.children ?? [])].map(
      (child) => child.getAttribute("data-testid") ?? child.tagName,
    );
    const ground = Math.max(order.indexOf("shell-ground"), order.indexOf("welcome-ground"));
    expect(order.indexOf("shell-ground")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("welcome-ground")).toBeGreaterThanOrEqual(0);
    for (const later of ["ASIDE", "HEADER", "MAIN"]) {
      const at = order.indexOf(later);
      if (at >= 0) expect(at, later).toBeGreaterThan(ground);
    }
  });

  it("reserves a real native drag target at the top edge without covering the traffic lights", () => {
    const { container } = render(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );

    const dragTarget = container.querySelector("[data-window-row-drag]");
    expect(dragTarget).toHaveClass("shell-frame__window-row-drag", "window-drag-region");
    expect(container.firstElementChild?.firstElementChild).toBe(dragTarget);
    expect(cssRule(".shell-frame__window-row-drag")).toContain("display: none;");
    const layer = cssRule('html[data-octant-native-host="true"] .shell-frame__window-row-drag');
    expect(layer).toContain("position: fixed;");
    expect(layer).toContain("top: 0;");
    expect(layer).toContain("left: 0;");
    expect(layer).toContain("right: 0;");
    expect(layer).toContain("height: var(--oct-window-row-h);");
  });

  it("moves focus through the window in reading order: its controls, the sidebar, the workspace's actions, the stage", () => {
    render(
      <ShellFrame
        chrome={
          <header>
            <button type="button">Open bottom panel</button>
          </header>
        }
        contextSidebarWidth={360}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={
          <aside>
            <button type="button">New task</button>
          </aside>
        }
        sidebarResizable={false}
        sidebarWidth={232}
        windowControls={<button type="button">Hide sidebar</button>}
        wideContextOpen={false}
        workspace={
          <main>
            <button type="button">Send</button>
          </main>
        }
      />,
    );

    const order = screen.getAllByRole("button").map((button) => button.textContent);
    expect(order).toEqual(["Hide sidebar", "New task", "Open bottom panel", "Send"]);
  });

  it("owns one edge-to-edge landmark composition without an outer client frame", () => {
    const { container } = render(
      <ShellFrame
        chrome={<header aria-label="Workspace actions">Chrome</header>}
        contextSidebarWidth={360}
        material="translucent"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside aria-label="Octant sidebar">Sidebar</aside>}
        sidebarResizable
        sidebarVibrancyMode="strong"
        sidebarWidth={244}
        windowControls={<div aria-label="Window controls" role="group" />}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );

    const shell = container.firstElementChild;
    expect(shell).toHaveClass("shell", "shell-frame", "shell--material-translucent");
    expect(shell).toHaveAttribute("data-octant-sidebar-vibrancy", "strong");
    expect(shell).toHaveStyle({
      "--octant-context-sidebar-width": "360px",
      "--octant-native-hidden-inset-titlebar-height": `${NATIVE_HIDDEN_INSET_TITLEBAR_HEIGHT}px`,
      "--octant-native-traffic-light-leading-width": `${NATIVE_TRAFFIC_LIGHT_LEADING_WIDTH}px`,
      "--octant-sidebar-width": "244px",
    });
    expect(shell).not.toHaveAttribute("data-client-frame");
    expect(shell?.children).toHaveLength(7);
    expect(shell?.children[0]).toHaveClass("shell-frame__window-row-drag");
    // After the drag layer, so each control subtracts itself from it.
    expect(shell?.children[1]).toBe(screen.getByRole("group", { name: "Window controls" }));
    expect(shell?.children[2]).toBe(screen.getByRole("complementary", { name: "Octant sidebar" }));
    expect(shell?.children[3]).toHaveClass("shell-frame__sidebar-resize");
    expect(shell?.children[4]).toBe(screen.getByRole("banner", { name: "Workspace actions" }));
    expect(shell?.children[5]).toHaveClass("workspace-layer");
    // The card's place stands after the stage, so the card follows it in the keyboard's order.
    expect(shell?.children[6]).toHaveClass("shell-frame__environment");
    expect(screen.getAllByRole("banner")).toHaveLength(1);
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  it("preserves the resolved material around a standalone surface without workspace geometry", () => {
    const { container } = render(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="translucent"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        standaloneSurface={<main aria-label="Settings">Settings</main>}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );

    const shell = container.firstElementChild;
    expect(shell).toHaveClass("shell", "shell-frame--standalone", "shell--material-translucent");
    expect(shell).toHaveStyle({ "--octant-sidebar-width": "232px" });
    expect(shell).not.toHaveClass("shell-frame");
    expect(shell?.children).toHaveLength(1);
    expect(shell?.children[0]).toBe(screen.getByRole("main", { name: "Settings" }));
    expect(screen.queryByText("Chrome")).not.toBeInTheDocument();
    expect(screen.queryByText("Sidebar")).not.toBeInTheDocument();
    expect(screen.queryByText("Workspace")).not.toBeInTheDocument();
  });

  it("limits translucency to the sidebar class when workspaceMaterial is opaque", () => {
    const { container } = render(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="translucent"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
        workspaceMaterial="opaque"
      />,
    );

    const shell = container.firstElementChild;
    expect(shell).toHaveClass("shell", "shell-frame", "shell--sidebar-translucent");
    expect(shell).not.toHaveClass("shell--material-translucent");
  });

  it("is no window of glass while a picture lies behind the whole of it, in the desktop's place", () => {
    const { container } = render(
      <ShellFrame
        backdrop={<div data-testid="shell-ground" />}
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="translucent"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );

    const shell = container.firstElementChild;
    expect(shell).toHaveClass("shell--app-backdrop", "shell--material-opaque");
    expect(shell).not.toHaveClass("shell--material-translucent");
    expect(shell).not.toHaveClass("shell--sidebar-translucent");
  });

  it("returns to the same first-run draft after Settings closes", () => {
    function FirstRunDraft({ concealed }: { readonly concealed: boolean }) {
      const [step, setStep] = useState(1);
      return concealed ? null : (
        <button onClick={() => setStep(4)} type="button">
          Step {step}
        </button>
      );
    }
    function frame(settingsOpen: boolean) {
      return (
        <ShellFrame
          chrome={<header>Chrome</header>}
          contextSidebarWidth={360}
          material="opaque"
          onCommitSidebarWidth={vi.fn()}
          onPreviewSidebarWidth={vi.fn()}
          sidebar={<aside>Sidebar</aside>}
          sidebarResizable={false}
          sidebarWidth={232}
          {...(settingsOpen ? { standaloneSurface: <main>Settings</main> } : {})}
          wideContextOpen={false}
          workspace={<main>Workspace</main>}
        >
          <FirstRunDraft concealed={settingsOpen} />
        </ShellFrame>
      );
    }

    const { rerender } = render(frame(false));
    fireEvent.click(screen.getByRole("button", { name: "Step 1" }));
    rerender(frame(true));
    expect(screen.queryByRole("button", { name: "Step 4" })).not.toBeInTheDocument();
    rerender(frame(false));
    expect(screen.getByRole("button", { name: "Step 4" })).toBeInTheDocument();
  });

  it("keeps selected typography applied when entering a standalone surface", () => {
    const typography = {
      ...DEFAULT_THEME_SETTINGS.typography,
      ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, family: "Inter", size: 19 },
    };

    render(
      <ShellFrame
        availableFonts={["Inter"]}
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        standaloneSurface={
          <div className="settings-view">
            <nav className="settings-navigation">Settings navigation</nav>
            <main>Settings content</main>
          </div>
        }
        typography={typography}
        theme={DEFAULT_THEME_SETTINGS}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );

    expect(document.documentElement.style.getPropertyValue("--octant-ui-font-family")).toBe(
      "Inter",
    );
    expect(document.documentElement.style.getPropertyValue("--octant-ui-font-size")).toBe("19px");
    expect(screen.getByText("Settings navigation")).toBeInTheDocument();
    expect(screen.getByText("Settings content")).toBeInTheDocument();
  });

  it("applies the shared wide-context geometry without inline grid ownership", () => {
    const { container } = render(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={420}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={232}
        wideContextOpen
        workspace={<main>Workspace</main>}
      />,
    );

    const shell = container.firstElementChild;
    expect(shell).toHaveClass("shell--wide-context-open", "shell--material-opaque");
    expect(shell?.getAttribute("style")).not.toMatch(/grid-template/i);
    expect(container.querySelector(".workspace-layer")).toHaveClass(
      "workspace-layer--wide-context-open",
    );
  });

  it("renders a workspace-facing resize separator only for stable wide sidebars", () => {
    const { rerender } = render(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="translucent"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable
        sidebarWidth={260}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );

    const separator = screen.getByRole("separator", { name: "Resize navigation sidebar" });
    expect(separator).toHaveClass("shell-frame__sidebar-resize", "window-no-drag");
    expect(separator).toHaveAttribute("aria-valuenow", "260");

    rerender(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarResizable={false}
        sidebarWidth={260}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );
    expect(screen.queryByRole("separator", { name: "Resize navigation sidebar" })).toBeNull();
  });

  it("keeps one separator through a drag that hides the sidebar and offers it while hidden", () => {
    const commit = vi.fn();
    function Frame() {
      const [collapsed, setCollapsed] = useState(false);
      return (
        <ShellFrame
          chrome={<header>Chrome</header>}
          contextSidebarWidth={360}
          material="opaque"
          onCommitSidebarWidth={commit}
          onPreviewSidebarWidth={vi.fn()}
          onSidebarCollapsedChange={setCollapsed}
          sidebar={<aside aria-label="Octant sidebar">Sidebar</aside>}
          sidebarCollapsed={collapsed}
          sidebarResizable
          sidebarWidth={300}
          wideContextOpen={false}
          workspace={<main>Workspace</main>}
        />
      );
    }
    render(<Frame />);
    const separator = screen.getByRole("separator", { name: "Resize navigation sidebar" });
    Object.assign(separator, {
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
      setPointerCapture: vi.fn(),
    });

    fireEvent.pointerDown(separator, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(separator, { clientX: 10, pointerId: 1 });
    expect(screen.queryByRole("complementary", { name: "Octant sidebar" })).toBeNull();
    expect(screen.getByRole("separator", { name: "Resize navigation sidebar" })).toBe(separator);
    fireEvent.pointerUp(separator, { clientX: 10, pointerId: 1 });
    expect(commit).not.toHaveBeenCalled();
    expect(separator).toHaveAttribute("aria-valuetext", "Hidden");

    fireEvent.pointerDown(separator, { clientX: 0, pointerId: 2 });
    fireEvent.pointerMove(separator, { clientX: 340, pointerId: 2 });
    fireEvent.pointerUp(separator, { clientX: 340, pointerId: 2 });
    expect(screen.getByRole("complementary", { name: "Octant sidebar" })).toBeInTheDocument();
    expect(commit).toHaveBeenCalledExactlyOnceWith(340);
  });

  it("offers no grab edge for a hidden sidebar in a narrow window", () => {
    render(
      <ShellFrame
        chrome={<header>Chrome</header>}
        contextSidebarWidth={360}
        material="opaque"
        onCommitSidebarWidth={vi.fn()}
        onPreviewSidebarWidth={vi.fn()}
        onSidebarCollapsedChange={vi.fn()}
        sidebar={<aside>Sidebar</aside>}
        sidebarCollapsed
        sidebarResizable={false}
        sidebarWidth={300}
        wideContextOpen={false}
        workspace={<main>Workspace</main>}
      />,
    );

    expect(screen.queryByRole("separator", { name: "Resize navigation sidebar" })).toBeNull();
  });

  it("centres the sidebar's grab edge on the line beside the stage, whole inside the window when the sidebar is hidden", () => {
    const handle = cssRule(".shell-frame__sidebar-resize").replace(/\s+/g, " ");
    // 7px on a 1px line: 3px stand before it, and none of them past the window.
    expect(handle).toContain(
      "left: max(0px, calc(var(--octant-rail-offset, 0px) + var(--octant-rendered-sidebar-width) - 3px));",
    );
    expect(handle).toContain("width: 7px;");
    // The line a grab lights lies on the frame's own pixels, from the window's
    // top to its foot, and over it rather than under it.
    expect(handle).toMatch(/top: 0; bottom: 0;/);
    const [line = "", wide = ""] = [
      ...shellStyles.matchAll(/\n\s*\.shell-frame__sidebar-resize::before \{([^}]*)\}/g),
    ].map((match) => (match[1] ?? "").replace(/\s+/g, " ").trim());
    expect(line).toMatch(/top: 0; bottom: 0; left: 3px; width: 1px;/);
    // At rest the frame draws the line alone; a second one lay over it.
    expect(wide).toBe("background: transparent;");
    const layer = (source: string) => Number(/z-index:\s*(\d+)/.exec(source)?.[1]);
    expect(layer(handle)).toBeGreaterThan(layer(cssRule(".shell-frame::after")));
  });

  it("keeps the primary workspace full-height while the narrow sidebar becomes an overlay", () => {
    const shell = cssRule(".shell.shell-frame");
    const sidebarContent = cssRule(
      ".shell-frame > .sidebar > .sidebar__primary > .sidebar__content",
    );

    expect(shell).toContain("height: 100vh;");
    expect(shell).toContain("max-width: 100vw;");
    expect(shell).toContain("overflow: hidden;");
    expect(sidebarContent).toContain("overflow-y: auto;");
    // The list scrolls in the room beside its rows, which are as wide as the
    // search over them whatever scrollbar the system draws. Only the drawer,
    // which scrolls as one column, keeps a scrollbar's room.
    expect(sidebarContent).toContain("container: sidebar-list / inline-size;");
    expect(sidebarContent).not.toContain("scrollbar-gutter");
    expect(shellStyles).toMatch(
      /\.sidebar__content :is\(\.project-nav__list, \.sidebar-live-dock\) > \*,[^{]*\{\s*inline-size: 100cqi;/,
    );
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.sidebar__content\s*\{\s*scrollbar-gutter: stable;/,
    );
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.shell\.shell-frame\s*\{[\s\S]*grid-template-columns:\s*minmax\(0, 1fr\);/,
    );
    // A phone-width page is one flat stage under its 44px toolbar row, so the
    // drawer starts where that row ends instead of under it.
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.shell\.shell-frame\s*\{[\s\S]*grid-template-rows:\s*var\(--oct-toolbar-h\) minmax\(0, 1fr\);/,
    );
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.shell-frame > \.sidebar\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*var\(--oct-toolbar-h\) auto 0 0;[^}]*box-shadow:\s*var\(--octant-shadow-overlay\);/,
    );
    // Its inset counts from the window's top, so it is not placed in a grid row:
    // in the second one the inset was added to the row and the drawer started
    // 44px low, with the page's title left over it (seen at 600px, 2026-12-03).
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.shell-frame > \.sidebar\s*\{[^}]*grid-row:\s*auto;/,
    );
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.shell-frame > \.window-chrome\s*\{[^}]*height:\s*var\(--oct-toolbar-h\);/,
    );
    // The window's controls keep their place in that row too, over the drawer's head.
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.shell-frame > \.window-controls\s*\{[^}]*height:\s*var\(--oct-toolbar-h\);/,
    );
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.shell-frame > \.workspace-layer\s*\{[\s\S]*grid-column:\s*1;/,
    );
    expect(shellStyles).toMatch(
      /@media \(max-width: 960px\)[\s\S]*\.shell-frame__sidebar-resize\s*\{[\s\S]*display:\s*none;/,
    );
  });

  it("sets the Projects collection on the window surface with only a dividing hairline", () => {
    const primarySidebar = cssRule(".sidebar--projects > .sidebar__primary");
    const projectsPane = cssRule(".sidebar__projects-pane");

    expect(primarySidebar).toContain("border-right: 1px solid var(--oct-border);");
    expect(projectsPane).toContain("background: transparent;");
    expect(projectsPane).not.toContain("box-shadow:");
  });

  it("floats the window's chrome over the stage's top row without a separator", () => {
    const chrome = cssRule(".shell-frame > .window-chrome");
    const workspace = cssRule(".shell-frame > .workspace-layer");

    expect(chrome).toContain("background: transparent;");
    expect(chrome).toContain("border-bottom: 0;");
    expect(chrome).toContain("pointer-events: none;");
    expect(chrome).not.toContain("top: calc(var(--oct-space-2) + 4px);");
    // One rank for both hosts: the workspace column spans this row, so the
    // chrome has to outrank whatever it paints there rather than only the
    // native pane header.
    expect(chrome).toContain("z-index: 7;");
    expect(shellStyles).not.toContain(
      'html[data-octant-native-host="true"] .shell-frame > .window-chrome',
    );
    expect(workspace).toContain("grid-row: 1 / -1;");
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.shell-frame > \.workspace-layer\s*\{[\s\S]*grid-row:\s*2;/,
    );
  });

  it("keeps narrow sidebar controls in scroll flow at the effective 450 by 300 viewport", () => {
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.sidebar-navigation\s*\{[^}]*flex:\s*0 0 auto;/,
    );
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.sidebar-navigation__projects\s*\{[^}]*flex:\s*0 0 auto;/,
    );
    expect(shellStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*\.project-nav__list\s*\{[^}]*overflow-y:\s*visible;/,
    );
  });

  it("gives Chat's start screen no phone-width layout of its own, so it matches Code's", () => {
    expect(shellStyles).not.toMatch(/\.draft-thread\.folderless-welcome/);
    expect(shellStyles).not.toMatch(/\.draft-thread__canvas/);
  });
});
