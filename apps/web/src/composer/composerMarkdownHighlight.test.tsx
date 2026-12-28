import { DEFAULT_EDITOR_COLORS } from "@octant/theme/editor-colors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { markdownLayout, markdownPlan } from "./composerMarkdownDom";
import { fenceColors, MAX_COLORED_FENCE } from "./composerMarkdownHighlight";

const colorizeCode = vi.hoisted(() =>
  vi.fn((code: string, _language: string) =>
    Promise.resolve<string | undefined>(
      code
        .split("\n")
        .map((line) => `<span class="mtk5">${line}</span>`)
        .join("<br/>"),
    ),
  ),
);
// The editor's engine does not run in jsdom; the composer reads its HTML.
vi.mock("../checkout/monacoRuntime", () => ({ colorizeCode }));

afterEach(() => colorizeCode.mockClear());

describe("composer fence colours", () => {
  it("a fence in a known language is coloured, and one past 20,000 characters is not", async () => {
    const code = "const a = 1;\nconst b = 2;";
    const ready = vi.fn();
    expect(fenceColors(code, "ts", DEFAULT_EDITOR_COLORS, ready)).toBeUndefined();
    await vi.waitFor(() => expect(ready).toHaveBeenCalledTimes(1));
    const colored = fenceColors(code, "ts", DEFAULT_EDITOR_COLORS, ready);
    expect(colored).toEqual([
      [{ className: "mtk5", text: "const a = 1;" }],
      [{ className: "mtk5", text: "const b = 2;" }],
    ]);

    // The prompt draws each coloured stretch in the editor's colour class.
    const value = `\`\`\`ts\n${code}\n\`\`\``;
    const plan = markdownPlan({
      value,
      layout: markdownLayout(value, []),
      chips: [],
      selection: undefined,
      colors: (fence, language) => fenceColors(fence, language, DEFAULT_EDITOR_COLORS, ready),
    });
    expect(JSON.stringify(plan)).toContain('["class","mtk5"]');

    const long = "x".repeat(MAX_COLORED_FENCE + 1);
    expect(fenceColors(long, "ts", DEFAULT_EDITOR_COLORS, ready)).toBeUndefined();
    expect(colorizeCode).not.toHaveBeenCalledWith(long, "ts", DEFAULT_EDITOR_COLORS);
  });

  it("a fence indented with tabs is coloured on its own text", async () => {
    // The engine draws a tab as spaces; the composer colours each tab as one
    // space and lays the runs back onto the tabbed text.
    colorizeCode.mockImplementationOnce((code: string) =>
      Promise.resolve(
        code
          .split("\n")
          .map((line) => `<span class="mtk7">${line}</span>`)
          .join("<br/>"),
      ),
    );
    const code = "func main() {\n\treturn\n}";
    const ready = vi.fn();
    fenceColors(code, "go", DEFAULT_EDITOR_COLORS, ready);
    await vi.waitFor(() => expect(ready).toHaveBeenCalled());
    expect(colorizeCode).toHaveBeenCalledWith(
      "func main() {\n return\n}",
      "go",
      DEFAULT_EDITOR_COLORS,
    );
    expect(fenceColors(code, "go", DEFAULT_EDITOR_COLORS, ready)?.[1]).toEqual([
      { className: "mtk7", text: "\treturn" },
    ]);
  });

  it("while a line is typed, the fence's other lines keep their colours", async () => {
    const ready = vi.fn();
    fenceColors("let x = 1;\nlet y = 2;", "rust", DEFAULT_EDITOR_COLORS, ready);
    await vi.waitFor(() => expect(ready).toHaveBeenCalled());
    const typing = fenceColors("let x = 1;\nlet y = 23;", "rust", DEFAULT_EDITOR_COLORS, ready);
    expect(typing?.[0]).toEqual([{ className: "mtk5", text: "let x = 1;" }]);
    expect(typing?.[1]).toBeUndefined();
  });

  it("a fence with no language is never coloured", () => {
    expect(fenceColors("plain", "", DEFAULT_EDITOR_COLORS, vi.fn())).toBeUndefined();
    expect(colorizeCode).not.toHaveBeenCalledWith("plain", "", expect.anything());
  });

  it("a long fence is coloured once typing pauses, not on every keystroke", async () => {
    vi.useFakeTimers();
    try {
      const ready = vi.fn();
      const base = "y".repeat(3_000);
      fenceColors(`${base}1`, "ts", DEFAULT_EDITOR_COLORS, ready);
      vi.advanceTimersByTime(100);
      fenceColors(`${base}12`, "ts", DEFAULT_EDITOR_COLORS, ready);
      vi.advanceTimersByTime(299);
      expect(colorizeCode).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(colorizeCode).toHaveBeenCalledTimes(1));
      expect(colorizeCode).toHaveBeenCalledWith(`${base}12`, "ts", DEFAULT_EDITOR_COLORS);
    } finally {
      vi.useRealTimers();
    }
  });
});
