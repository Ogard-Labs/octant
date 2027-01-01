import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SCROLLBAR_LANE_WIDTH, SCROLLBAR_THUMB_WIDTH } from "./scrollbarTreatment";

const styles = (name: string) =>
  readFileSync(resolve(import.meta.dirname, "../styles", name), "utf8");

/** An installed package's folder, wherever the workspace hoisted it. */
function installed(name: string): string {
  for (let folder = import.meta.dirname; ; folder = dirname(folder)) {
    const candidate = join(folder, "node_modules", name);
    if (existsSync(candidate)) return candidate;
    if (dirname(folder) === folder) throw new Error(`${name} is not installed.`);
  }
}

describe("the editor's and the terminal's scrollbar", () => {
  it("cuts the terminal's thumb to the editor's width and place, since its library has no option", () => {
    const tokens = styles("octant.css");
    const cut =
      /\n\.xterm \.xterm-scrollable-element > \.scrollbar > \.slider \{\s*clip-path: inset\(\s*0 calc\(var\((--oct-space-\d+)\) \/ 2\) 0 calc\(100% - var\((--oct-space-\d+)\)\)/.exec(
        styles("code.css"),
      );
    const px = (name: string | undefined) =>
      Number(new RegExp(`${name ?? "none"}: (\\d+)px;`).exec(tokens)?.[1]);
    const inset = px(cut?.[1]) / 2;
    expect(inset).toBe((SCROLLBAR_LANE_WIDTH - SCROLLBAR_THUMB_WIDTH) / 2);
    expect(px(cut?.[2]) - inset).toBe(SCROLLBAR_THUMB_WIDTH);
  });

  it("styles class names the installed libraries still draw their thumbs with", () => {
    // Both rules hold on names the libraries own. A release that renames one
    // would leave a square, full-width thumb with nothing failing.
    expect(
      readFileSync(
        join(installed("monaco-editor"), "esm/vs/base/browser/ui/scrollbar/media/scrollbars.css"),
        "utf8",
      ),
    ).toContain(".monaco-scrollable-element > .scrollbar > .slider {");
    expect(readFileSync(join(installed("@xterm/xterm"), "lib/xterm.mjs"), "utf8")).toContain(
      ".xterm .xterm-scrollable-element > .scrollbar > .slider {",
    );
  });

  it("overrides the editor's and terminal's scrollbar thumbs with system palette colours under forced colours", () => {
    const code = styles("code.css");
    const forced = code.match(/@media \(forced-colors: active\) \{([\s\S]*?)\n\}/)?.[1] ?? "";

    expect(forced).toContain(".monaco-scrollable-element > .scrollbar > .slider");
    expect(forced).toContain(".xterm .xterm-scrollable-element > .scrollbar > .slider");
    expect(forced).toContain(".monaco-scrollable-element > .scrollbar > .slider:hover");
    expect(forced).toContain(".monaco-scrollable-element > .scrollbar > .slider.active");
    expect(forced).toContain(".xterm .xterm-scrollable-element > .scrollbar > .slider:hover");
    expect(forced).toContain(".xterm .xterm-scrollable-element > .scrollbar > .slider.active");
    expect(forced).toContain("forced-color-adjust: none;");
    expect(forced).toContain("background: CanvasText !important;");
    expect(forced).toContain("background: Highlight !important;");
  });
});
