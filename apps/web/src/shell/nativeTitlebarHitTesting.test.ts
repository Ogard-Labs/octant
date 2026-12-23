import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { WIDE_BOXES } from "./topRowDrag.test-support";

const shellStyles = readFileSync(resolve(process.cwd(), "src/styles/shell.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
const workspaceStyles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

function cssRule(source: string, selector: string): string {
  const match = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].find((candidate) =>
    candidate[1]
      ?.split(",")
      .map((value) => value.trim())
      .includes(selector),
  );
  expect(match, `missing CSS rule for ${selector}`).toBeDefined();
  return match?.[2] ?? "";
}

describe("native titlebar hit-test boundary", () => {
  it("keeps Electron drag on the blank strip and no-drag on title-row controls", () => {
    expect(cssRule(shellStyles, ".window-drag-region")).toContain("-webkit-app-region: drag;");
    expect(cssRule(shellStyles, ".window-no-drag")).toContain("-webkit-app-region: no-drag;");
    expect(cssRule(shellStyles, ".shell-frame > .window-chrome")).toContain(
      "pointer-events: none;",
    );
    expect(cssRule(shellStyles, ".shell-frame > .window-controls")).toContain(
      "pointer-events: none;",
    );
    expect(cssRule(shellStyles, ".window-controls button")).toContain("pointer-events: auto;");
    // The corner holds no control any more, so nothing in the chrome takes a press.
    expect(shellStyles).not.toContain("window-chrome__trailing");
    expect(shellStyles).not.toContain("window-chrome__environment-action");
    expect(shellStyles).not.toContain("window-chrome__open-in-action");
    expect(cssRule(shellStyles, ".window-chrome__drag-space")).toContain("pointer-events: none;");
  });

  it("keeps window chrome above the pane header so stacking cannot cover controls", () => {
    // One rank serves both hosts: the workspace column spans this row under
    // every host, so a native-only rank left the browser chrome losing the
    // row to whatever the column painted there.
    const chrome = cssRule(shellStyles, ".shell-frame > .window-chrome");
    const header = cssRule(
      workspaceStyles,
      'html[data-octant-native-host="true"] .workspace-pane__header',
    );
    const chromeLayer = Number(/z-index:\s*(\d+)/.exec(chrome)?.[1] ?? "0");
    const headerLayer = Number(/z-index:\s*(\d+)/.exec(header)?.[1] ?? "0");
    expect(chromeLayer).toBeGreaterThan(headerLayer);
    // The clusters stand on the stage's top row: the inset down, one header
    // tall, so their centre is the window buttons' line.
    expect(chrome).toContain("top: var(--octant-stage-top, 0px);");
    expect(chrome).toContain("height: var(--oct-pane-header-h);");
  });

  it("keeps the window buttons' room once, in front of the one cluster beside them", () => {
    // It was kept once by the open sidebar and once by the hidden one's
    // cluster, and Hide sidebar stood 2px from Show sidebar beside a rail and
    // 14px from it without one.
    const readers = [
      ...`${shellStyles}\n${workspaceStyles}`.matchAll(
        /([^{}]+)\{[^{}]*--octant-native-traffic-light-leading-width[^{}]*\}/gs,
      ),
    ].map((match) => match[1]?.trim().replace(/\s+/g, " "));
    // The collapsed frame shares one native inset across both rail layouts.
    expect(readers).toEqual([
      'html[data-octant-native-host="true"] .shell-frame > .window-controls',
      'html[data-octant-native-host="true"] .shell-frame.shell--sidebar-collapsed',
    ]);
  });

  it("keeps the first pane clear of both New thread faces with or without the rail", () => {
    const styles = shellStyles.replace(/\s+/g, " ");
    expect(cssRule(styles, ".shell-frame.shell--sidebar-collapsed")).toContain(
      "--window-actions: calc(4 * var(--oct-rail-button-h));",
    );
    // The chevron adds one button width less the shared seam.
    expect(cssRule(styles, ".shell-frame:has(> .window-controls .octant-split-button)")).toContain(
      "--window-actions: calc(5 * var(--oct-rail-button-h) - 1px);",
    );
    const header = cssRule(
      styles,
      '.shell-frame.shell--sidebar-collapsed .primary-workspace-layer .workspace-pane[data-top-left-pane="true"] > .workspace-pane__header:not([data-header-kind="tools"])',
    );
    expect(header).toContain(
      "var(--window-leading) + var(--window-actions) - var(--octant-sidebar-target-width)",
    );
  });

  it("drags the window by one layer over the whole window row, which ends where the pane bodies start", () => {
    const layer = cssRule(
      shellStyles,
      'html[data-octant-native-host="true"] .shell-frame__window-row-drag',
    );
    expect(layer).toContain("position: fixed;");
    expect(layer).toContain("top: 0;");
    expect(layer).toContain("right: 0;");
    expect(layer).toContain("left: 0;");
    // 34px, the top inset and one header: a taller layer would lie over the first
    // pixels of every pane body, and a shorter one would leave a dead strip.
    expect(layer).toContain("height: var(--oct-window-row-h);");
    expect(shellStyles).not.toContain("native-drag-strip");
    expect(workspaceStyles).not.toContain("native-drag-strip");
  });

  /** What the top row's headers are made of, and what stands in them. */
  const HEADER_FILES = [
    "src/shell/ShellSidebar.tsx",
    "src/shell/SidebarRail.tsx",
    "src/shell/WindowChrome.tsx",
    "src/shell/WindowControls.tsx",
    "src/shell/NewThreadButton.tsx",
    "src/shell/SplitWorkspace.tsx",
    "src/shell/PaneDockTools.tsx",
    "src/shell/DockToolButtons.tsx",
    "src/shell/RightUtilityDock.tsx",
    "src/shell/RightUtilityDockSurface.tsx",
    "src/shell/SidePanelTabBar.tsx",
    "src/shell/SidePanelPanes.tsx",
    "src/shell/DockBarRow.tsx",
    "src/shell/DockToolStrip.tsx",
    "src/shell/DockUtilityLauncher.tsx",
    "src/shell/PanelTabs.tsx",
    "src/shell/StartQuickTools.tsx",
    "src/projects/ProjectActionButtons.tsx",
    "src/code/CoordinatorWorkersPanel.tsx",
    "src/navigator/NavigatorPanel.tsx",
    "src/navigator/NavigatorSidePanel.tsx",
    "src/ui/base/OctantTabs.tsx",
  ];

  it("drags the window by the empty run of a top-row header and never by a control", () => {
    // What a header's markup holds is read here, for every component that draws
    // in the top row; the pane's and the side panel's are also rendered and held to
    // it control by control, in their own suites.
    for (const file of HEADER_FILES) {
      const source = readFileSync(resolve(process.cwd(), file), "utf8");
      // Nothing after the window's one drag layer may be a drag region over it.
      expect(source, `${file} adds a drag region`).not.toContain("window-drag-region");
      for (const [, classes = ""] of source.matchAll(/class(?:Name)?=\{?[`"]([^`"]*)[`"]/g)) {
        const names = classes.split(/\s+/);
        if (!names.includes("window-no-drag")) continue;
        for (const wide of WIDE_BOXES) {
          expect(names, `${wide} in ${file} is no-drag`).not.toContain(wide);
        }
      }
    }
    // The tab list is as wide as its strip, so the shared list leaves the class
    // to its tabs: with it on the list, the run after the last content tab was
    // a dead stretch of the window's top row.
    const list = /function OctantTabsList\([\s\S]*?\n\}/.exec(
      readFileSync(resolve(process.cwd(), "src/ui/base/OctantTabs.tsx"), "utf8"),
    )?.[0];
    expect(list).toBeDefined();
    expect(list).not.toContain("window-no-drag");
    expect(shellStyles).not.toMatch(/\.window-(?:chrome|controls)\s*\{[^}]*app-region/u);
  });

  it("takes a press on every edge that resizes a column, up to the top of the window", () => {
    // Each runs the stage's full height, through the top row. The dock's two
    // had no class of their own, so the top 36px of either moved the window.
    for (const [file, name] of [
      ["src/shell/ShellFrame.tsx", "shell-frame__sidebar-resize"],
      ["src/shell/SplitWorkspace.tsx", "workspace-split__resize"],
      ["src/shell/RightUtilityDock.tsx", "right-utility-dock__resize"],
      ["src/shell/SidePanelPanes.tsx", "dock-tiles__divider"],
    ] as const) {
      const source = readFileSync(resolve(process.cwd(), file), "utf8");
      expect(source, name).toContain(`className="${name} window-no-drag"`);
    }
  });

  it("presses every control a page's header puts in the top row, and moves the window from the rest of it", () => {
    // The controls are the pages' own, so they are named by what they are.
    expect(shellStyles).toMatch(
      /\.surface__head :is\(button, a, input, select, label\),\s*\.window-no-drag,\s*\.window-no-drag \* \{\s*-webkit-app-region: no-drag;/,
    );
    // The header, its title and the run after them stay the window's.
    expect(shellStyles).not.toMatch(/\.surface__head\s*[,{][^}]*no-drag/);
    expect(shellStyles).not.toMatch(/\.surface-header[^{]*\{[^}]*no-drag/);
  });
});
