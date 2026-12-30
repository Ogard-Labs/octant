import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const styles = readFileSync(resolve(import.meta.dirname, "../styles/octant.css"), "utf8");

function rule(selector: string): string {
  const from = styles.indexOf(`\n${selector} {`);
  expect(from).toBeGreaterThanOrEqual(0);
  return styles.slice(from, styles.indexOf("}", from));
}

describe("the composer's controls", () => {
  it("gives every control a target of 24px at the least, and 44px under a finger", () => {
    const px = (css: string, token: string) =>
      Number(new RegExp(`${token}:\\s*(\\d+)px;`).exec(css)?.[1]);
    const send = rule(".composer");
    expect(px(styles, "--oct-composer-cell")).toBeGreaterThanOrEqual(24);
    expect(px(send, "--oct-composer-send")).toBeGreaterThanOrEqual(24);
    const finger = /@media \(pointer: coarse\) \{\s*\.composer \{([^}]*)\}/.exec(styles)?.[1] ?? "";
    expect(px(finger, "--oct-composer-cell")).toBeGreaterThanOrEqual(44);
    expect(px(finger, "--oct-composer-send")).toBeGreaterThanOrEqual(44);
    // A control with a height of its own would not grow with them.
    for (const selector of [
      // The plus is a menu's trigger with no size of its own to match on.
      '.composer-field__attach :is(button, [role="button"]),\n.composer-field__actions button[data-size="icon"]',
      '.composer-row button,\n.composer-row [role="button"],\n.composer-row [role="combobox"]',
    ]) {
      expect(rule(selector)).toMatch(/min-(?:width|height): var\(--oct-composer-cell\);/);
    }
  });

  it("asks the composer how wide it is, never the window, before a word is dropped or a line is cut", () => {
    // Beside the side panel the composer is narrow in a wide window.
    expect(rule(".composer-frame:not(.composer-frame--held)")).toContain(
      "container: composer-under / inline-size",
    );
    for (const [, prelude] of styles.matchAll(
      /@media \(([^)]*width[^)]*)\) \{\s*\.composer-row/g,
    )) {
      expect(prelude).toBeUndefined();
    }
  });

  it("keeps the thread's place a whole target where only its glyph has room", () => {
    const narrow = styles.slice(styles.indexOf("@container composer-under (max-width: 440px) {"));
    const place =
      narrow
        .slice(0, narrow.indexOf("\n}\n"))
        .split("\n  .composer-row:not([data-start]) .composer-row__where > [data-place] {")[1]
        ?.split("}")[0] ?? "";
    // Never under the row's cell, which grows to 44px under a finger.
    expect(place).toMatch(/--composer-place-cell: max\(\s*var\(--oct-composer-cell\),/);
    expect(place).toContain("min-width: var(--composer-place-cell);");
    expect(place).toContain("height: var(--oct-composer-cell);");
  });

  it("shows the place's focus edge and takes its press where the place is drawn, though its button does neither", () => {
    const narrow = styles.slice(styles.indexOf("@container composer-under (max-width: 440px) {"));
    const one = narrow.slice(0, narrow.indexOf("\n}\n")).replace(/\s+/g, " ");
    const button = '> button[data-place][data-variant="bare"]';
    // The button keeps the room its name did not fit in, and hands both to the name.
    expect(one).toMatch(
      new RegExp(
        `${button.replace(/[[\].]/g, "\\$&")} \\{[^}]*outline: none;[^}]*pointer-events: none;`,
      ),
    );
    expect(one).toMatch(/> \.composer-mark__name \{[^}]*pointer-events: auto;/);
    expect(one).toContain(
      `${button}:focus-visible { --composer-place-edge: 2px solid var(--oct-focus-edge); }`,
    );
    const name = "button[data-place] > .composer-mark__name";
    expect(one).toMatch(
      new RegExp(
        `${name.replace(/[[\].]/g, "\\$&")}::after \\{[^}]*border: var\\(--composer-place-edge\\);`,
      ),
    );
  });

  it("keeps the access level's word at every width", () => {
    const word = rule(".composer-row .checkout-composer-choice__trigger");
    expect(word).toContain("flex: none");
    expect(word).toContain("max-width: none");
    expect(rule(".checkout-composer-choice__word")).toContain("white-space: nowrap");
    expect(styles).not.toMatch(/checkout-composer-choice__word[^{}]*\{[^}]*display:\s*none/);
  });
});
