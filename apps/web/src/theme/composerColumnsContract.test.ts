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

  it("keeps the access level's word at every width", () => {
    const word = rule(".composer-row .checkout-composer-choice__trigger");
    expect(word).toContain("flex: none");
    expect(word).toContain("max-width: none");
    expect(rule(".checkout-composer-choice__word")).toContain("white-space: nowrap");
    expect(styles).not.toMatch(/checkout-composer-choice__word[^{}]*\{[^}]*display:\s*none/);
  });
});
