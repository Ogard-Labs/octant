import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const styles = readFileSync(resolve(import.meta.dirname, "../styles/octant.css"), "utf8");

function rule(selector: string): string {
  const from = styles.indexOf(`\n${selector} {`);
  expect(from).toBeGreaterThanOrEqual(0);
  return styles.slice(from, styles.indexOf("}", from));
}

describe("the composer's columns", () => {
  it("derives every control's cell from the box's own tokens, so the strip cannot drift from the field", () => {
    expect(styles).toMatch(/--oct-composer-cell:\s*28px;/);
    expect(rule(".composer")).toMatch(/--oct-composer-send:\s*32px;/);
    // The row under the prompt is as high as Send, which stands on its end.
    expect(styles).not.toContain("--oct-composer-strip-h");
    for (const [selector, token] of [
      [
        // The plus is a menu's trigger with no size of its own to match on.
        '.composer-field__attach :is(button, [role="button"]),\n.composer-field__actions button[data-size="icon"]',
        "var(--oct-composer-cell)",
      ],
      [
        '.composer-row button,\n.composer-row [role="button"],\n.composer-row [role="combobox"]',
        "var(--oct-composer-cell)",
      ],
      [".composer-field__attach,\n.composer-field__actions", "var(--oct-composer-send)"],
      [".composer-input", "var(--oct-composer-send)"],
      [".composer-row", "var(--oct-composer-send)"],
    ] as const) {
      const body = rule(selector);
      expect(body).toContain(token);
      expect(body).not.toMatch(/\b(?:28|32|36)px/);
    }
  });

  it("stands the plus, the row's controls and Send on one line, under a prompt of the box's full width", () => {
    expect(rule(".composer-field")).toMatch(
      /padding: var\(--oct-composer-pad\) var\(--oct-composer-pad\) var\(--oct-composer-pad\)\s+var\(--oct-composer-inset\)/,
    );
    expect(rule(".composer-field")).toContain("gap: var(--oct-composer-gap)");
    const place = (selector: string) => rule(selector).match(/grid-column: ([^;]+);/)?.[1];
    expect(place(".composer-field:has(~ .composer-row) > .composer-field__prompt")).toBe("1 / -1");
    expect(place(".composer-field:has(~ .composer-row) > .composer-field__attach")).toBe("1");
    expect(place(".thread-composer__surface > .composer-row")).toBe("2");
    expect(place(".composer-field:has(~ .composer-row) > .composer-field__actions")).toBe("3");
  });

  it("keeps the plus pressed while the panel its menu opened is open", () => {
    // The plus stands in the prompt's line, not in the strip: a rule for the
    // strip's buttons never reached it.
    expect(rule(".composer-field__attach .composer-plus--showing")).toContain("background:");
  });

  it("grows every target to 44px where the pointer is a finger", () => {
    expect(styles).toMatch(
      /@media \(pointer: coarse\) \{\s*\.composer \{\s*--oct-composer-cell: 44px;\s*--oct-composer-send: 44px;/,
    );
  });

  it("places the info panel against the composer's frame, so it stays inside the composer", () => {
    expect(styles).toMatch(/\n\.composer-frame \{\s*position: relative;/);
    expect(rule(".composer-info,\n.thread-info")).toContain("display: contents");
    expect(rule(".thread-info__panel")).toMatch(/left: 0;/);
  });

  it("asks the composer how wide it is, never the window, before the strip drops a word", () => {
    expect(rule(".composer-frame:not(.composer-frame--held)")).toContain(
      "container: composer-under / inline-size",
    );
    const narrow = styles.slice(styles.indexOf("@container composer-under (max-width: 440px) {"));
    const one = narrow.slice(0, narrow.indexOf("\n}\n"));
    // A thread's strip stays one line and the level is in the model's menu.
    expect(one).toContain(".composer-row:not([data-start]) .composer-model-picker__level");
    // A start screen's line is two before anything on it is cut: where the
    // thread runs, and under it how.
    const start = styles.slice(styles.indexOf("@container composer-under (max-width: 600px) {"));
    const two = start.slice(0, start.indexOf("\n}\n"));
    expect(two).toMatch(
      /\.composer-row\[data-start\],\s*\.composer-row\[data-start\] > \.composer-row__how \{\s*flex-wrap: wrap;/,
    );
    expect(two).toMatch(/\.composer-row\[data-start\] > div \{\s*flex: 1 1 100%;/);
    for (const [, prelude] of styles.matchAll(
      /@media \(([^)]*width[^)]*)\) \{\s*\.composer-row/g,
    )) {
      expect(prelude).toBeUndefined();
    }
  });

  it("names a thread's place whole or by its glyph alone at a phone's width, before the model is cut", () => {
    const narrow = styles.slice(styles.indexOf("@container composer-under (max-width: 440px) {"));
    const one = narrow.slice(0, narrow.indexOf("\n}\n"));
    const at = (selector: string) =>
      one.split(`\n  .composer-row:not([data-start]) ${selector} {`)[1]?.split("}")[0] ?? "";
    // The place shares the strip's one line with the model, and gives way first.
    expect(at(".composer-row__where")).toContain("display: contents;");
    const place = at(".composer-row__where > [data-place]");
    expect(place).toContain("flex: 0 1000000000 auto;");
    // The marks beside it follow, and then the model: a smaller weight took a
    // twentieth of a pixel off the model, which cut its name.
    expect(at(".composer-row__where .composer-mark")).toContain("flex-shrink: 1000000;");
    // Its name wraps out of a box one line high; an ellipsis is never drawn.
    expect(place).toContain("flex-wrap: wrap;");
    // The gap keeps what falls outside off the cut, where it showed as a line.
    expect(place).toContain("row-gap: var(--oct-space-1);");
    // Its own leading, centred, so it stands on the model's baseline.
    expect(at("[data-place] > .composer-mark__name")).toContain(
      "padding-block: calc((var(--oct-composer-cell) - 1lh) / 2);",
    );
    expect(place).toContain("height: var(--oct-composer-cell);");
    expect(place).toContain("overflow: hidden;");
    // Alone, the glyph keeps its margins, and a finger its 44px.
    expect(place).toMatch(
      /--composer-place-cell: max\(\s*var\(--oct-composer-cell\),\s*var\(--oct-icon-md\) \+ 2 \* var\(--oct-space-2\)/,
    );
    expect(place).toContain("min-width: var(--composer-place-cell);");
    expect(at(".composer-model-picker__trigger")).toContain("max-width: none;");
    // "Tools off" is no place: it is read whole.
    expect(at(".composer-row__where > .composer-place")).toContain("flex: none;");
  });

  it("answers the pointer and the keyboard where the place is drawn, never on the room its name left", () => {
    const narrow = styles.slice(styles.indexOf("@container composer-under (max-width: 440px) {"));
    const one = narrow.slice(0, narrow.indexOf("\n}\n")).replace(/\s+/g, " ");
    const button = '> button[data-place][data-variant="bare"]';
    expect(one).toMatch(
      new RegExp(
        `${button.replace(/[[\].]/g, "\\$&")} \\{[^}]*outline: none;[^}]*pointer-events: none;`,
      ),
    );
    expect(one).toContain(`${button}:hover { --composer-place-fill: color-mix(`);
    expect(one).toContain(
      `${button}:focus-visible { --composer-place-edge: 2px solid var(--oct-focus-edge); }`,
    );
    const name = "button[data-place] > .composer-mark__name";
    expect(one).toMatch(
      /> \.composer-mark__name \{[^}]*overflow: visible;[^}]*pointer-events: auto;/,
    );
    // Round the glyph and its name where they share the line, and one line up
    // from the name, round the glyph alone, where they do not.
    expect(one).toContain(`${name}::before { inset-block: 0;`);
    expect(one).toContain(
      `${name}::after { inset-block: calc(-100% - var(--oct-space-1)) calc(100% + var(--oct-space-1));`,
    );
  });

  it("lets the folder's details take only what the Project's name leaves", () => {
    const details = rule(".composer-row__where .code-where__trigger");
    expect(details).toContain("flex: 1 1 0;");
    expect(details).toContain("max-width: max-content;");
    expect(rule(".composer-row__where .composer-folder-selector__trigger")).toContain(
      "flex: 0 1 auto;",
    );
  });

  it("keeps the access level's word at every width", () => {
    const word = rule(".composer-row .checkout-composer-choice__trigger");
    expect(word).toContain("flex: none");
    expect(word).toContain("max-width: none");
    expect(rule(".checkout-composer-choice__word")).toContain("white-space: nowrap");
    expect(styles).not.toMatch(/checkout-composer-choice__word[^{}]*\{[^}]*display:\s*none/);
  });

  it("makes the box's one line a whole number of pixels, so its cells centre on whole pixels", () => {
    // 32px Send + two 10px insets is the 52px field; the prompt's line is
    // rounded to an even pixel so the centring margin is whole at any
    // transcript size. The line is the meta leading of the transcript size.
    const line =
      /--oct-composer-line:\s*round\(\s*nearest,\s*calc\(var\(--oct-transcript-font-size\) \* var\(--oct-leading-meta\)\),\s*2px\s*\)/;
    expect(rule(".composer-input")).toMatch(line);
    expect(rule(".composer-field")).toMatch(line);
  });

  it("stands a thread's composer and its text column the same gutter from a phone's edges", () => {
    // The panel is padded 20px at 680px and below, so the composer and the
    // column each take the one gutter token, which is 0 there: 20px each side
    // at 390, 430 and 680 as on the start screen, not 40.
    expect(rule(".composer.thread-composer")).toContain("min(100% - var(--oct-thread-gutter)");
    expect(styles).toMatch(/--oct-thread-column:\s*min\(100% - var\(--oct-thread-gutter\)/);
    expect(rule(".thread-column")).toContain("var(--oct-thread-column)");
    expect(styles).toMatch(
      /@media \(max-width: 680px\) \{\s*:root \{\s*--oct-thread-gutter:\s*0px;/,
    );
    // Wider layouts keep the 20px each side the column always had.
    expect(styles).toMatch(/--oct-thread-gutter:\s*40px;/);
  });
});
