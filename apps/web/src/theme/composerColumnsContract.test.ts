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
    expect(rule(".composer")).toMatch(/--oct-composer-strip-h:\s*36px;/);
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
      [".composer-row", "var(--oct-composer-strip-h)"],
    ] as const) {
      const body = rule(selector);
      expect(body).toContain(token);
      expect(body).not.toMatch(/\b(?:28|32|36)px/);
    }
  });

  it("stands the field's plus and the strip's first control on one column", () => {
    expect(rule(".composer-field")).toMatch(
      /padding: var\(--oct-composer-pad\) var\(--oct-composer-pad\) var\(--oct-composer-pad\)\s+var\(--oct-composer-inset\)/,
    );
    expect(rule(".composer-field")).toContain("gap: var(--oct-composer-gap)");
    expect(rule(".composer-row")).toContain("padding-inline: var(--oct-composer-inset)");
  });

  it("grows every target to 44px where the pointer is a finger", () => {
    expect(styles).toMatch(
      /@media \(pointer: coarse\) \{\s*\.composer \{\s*--oct-composer-cell: 44px;\s*--oct-composer-send: 44px;[^}]*--oct-composer-strip-h: 44px;/,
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
    // A thread's strip stays one line: the place keeps room for its first words
    // and the level is in the model's menu. A start screen's is two lines.
    expect(one).toMatch(
      /\.composer-row:not\(\[data-start\]\)\s+\.composer-row__where:has\([^)]*\]\) \{\s*min-width: 6\.5rem;/,
    );
    expect(one).toContain(".composer-row:not([data-start]) .composer-model-picker__level");
    expect(one).toMatch(/\.composer-row\[data-start\] \{\s*flex-wrap: wrap;/);
    for (const [, prelude] of styles.matchAll(
      /@media \(([^)]*width[^)]*)\) \{\s*\.composer-row/g,
    )) {
      expect(prelude).toBeUndefined();
    }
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
    const word = rule(".composer-row .code-composer-choice__trigger");
    expect(word).toContain("flex: none");
    expect(word).toContain("max-width: none");
    expect(rule(".code-composer-choice__word")).toContain("white-space: nowrap");
    expect(styles).not.toMatch(/code-composer-choice__word[^{}]*\{[^}]*display:\s*none/);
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
