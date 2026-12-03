import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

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
    expect(cssRule(shellStyles, ".window-chrome__trailing")).toContain("pointer-events: auto;");
    expect(shellStyles).not.toContain("window-chrome__environment-action");
    expect(cssRule(shellStyles, ".window-chrome__open-in-action")).toContain(
      "pointer-events: auto;",
    );
    expect(cssRule(shellStyles, ".window-chrome__drag-space")).toContain("pointer-events: none;");
  });

  it("keeps window chrome above the pane header so stacking cannot cover controls", () => {
    // One rank serves both hosts: the workspace column spans this row under
    // every host, so a native-only rank left the browser chrome losing the
    // band to whatever the column painted there.
    const chrome = cssRule(shellStyles, ".shell-frame > .window-chrome");
    const header = cssRule(
      workspaceStyles,
      'html[data-octant-native-host="true"] .workspace-pane__header',
    );
    const chromeLayer = Number(/z-index:\s*(\d+)/.exec(chrome)?.[1] ?? "0");
    const headerLayer = Number(/z-index:\s*(\d+)/.exec(header)?.[1] ?? "0");
    expect(chromeLayer).toBeGreaterThan(headerLayer);
    // The clusters stand on the sheet's top row: the inset down, one header
    // tall, so their centre is the window buttons' line.
    expect(chrome).toContain("top: var(--octant-panel-gap, 0px);");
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
    expect(readers).toEqual([
      'html[data-octant-native-host="true"] .shell-frame > .window-controls',
    ]);
  });

  it("drags the window by one layer over the whole window row, which ends where the pane bodies start", () => {
    const layer = cssRule(
      shellStyles,
      'html[data-octant-native-host="true"] .shell-frame__title-band-drag',
    );
    expect(layer).toContain("position: fixed;");
    expect(layer).toContain("top: 0;");
    expect(layer).toContain("right: 0;");
    expect(layer).toContain("left: 0;");
    // 40px, the inset and one header: a taller layer would lie over the first
    // pixels of every pane body, and a shorter one would leave a dead strip.
    expect(layer).toContain("height: var(--oct-window-row-h);");
    expect(shellStyles).not.toContain("native-drag-strip");
    expect(workspaceStyles).not.toContain("native-drag-strip");
  });

  it("leaves no wide container over the band marked no-drag, so every empty pixel drags", () => {
    const files = [
      "src/shell/ShellSidebar.tsx",
      "src/shell/SidebarRail.tsx",
      "src/shell/RightUtilityDock.tsx",
      "src/shell/RightUtilityDockSurface.tsx",
      "src/shell/WindowChrome.tsx",
      "src/shell/WindowControls.tsx",
    ];
    const wide = [
      "sidebar__content",
      "sidebar__projects-pane",
      "sidebar-rail__column",
      "sidebar__primary",
      "window-controls",
      "right-utility-dock",
    ];
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), "utf8");
      // Nothing after the band's drag layer may be a drag region over the band.
      expect(source, `${file} adds a drag region`).not.toContain("window-drag-region");
      for (const line of source.split("\n").filter((row) => row.includes("window-no-drag"))) {
        for (const name of wide) {
          expect(line, `${name} in ${file} is no-drag`).not.toContain(name);
        }
      }
    }
    // The chrome root is not no-drag either; only its clusters and controls are.
    expect(shellStyles).not.toMatch(/\.window-(?:chrome|controls)\s*\{[^}]*app-region/u);
  });
});
