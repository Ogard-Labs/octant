import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ComposerInput } from "./ComposerInput";
import { fadeComposerEdges } from "./composerEdgeFade";

const LINE = 22;
const BOX = 180;

/** A prompt of numbered lines in a box 180px tall, scrolled to `top`. */
function prompt(lines: number, top: number): HTMLElement {
  const root = document.createElement("div");
  root.tabIndex = 0;
  root.textContent = Array.from({ length: lines }, (_, index) => `Line ${index}`).join("\n");
  document.body.append(root);
  Object.defineProperties(root, {
    clientHeight: { value: BOX },
    scrollHeight: { value: Math.max(BOX, lines * LINE) },
  });
  root.scrollTop = top;
  root.getBoundingClientRect = () => new DOMRect(0, 100, 600, BOX);
  return root;
}

/** Puts the caret on the line whose top stands `offset` into the box. */
function writeAt(root: HTMLElement, offset: number): void {
  root.focus();
  getSelection()?.collapse(root.firstChild, 0);
  vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([
    new DOMRect(0, 100 + offset, 0, LINE),
  ] as unknown as DOMRectList);
}

/** The edges the draft goes on past, and how deep it fades at each. */
const fades = (root: HTMLElement) =>
  root.dataset.more === undefined
    ? undefined
    : [
        root.dataset.more,
        root.style.getPropertyValue("--scroll-fade-start"),
        root.style.getPropertyValue("--scroll-fade-end"),
      ];

const styles = (file: string) => readFileSync(resolve("src", file), "utf8").replace(/\s+/g, " ");

describe("the prompt's edges", () => {
  if (!("getClientRects" in Range.prototype)) {
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => [],
      writable: true,
    });
  }
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    document.body.replaceChildren();
  });

  it("fades only the edges a long draft goes on past", () => {
    const top = prompt(20, 0);
    fadeComposerEdges(top);
    expect(fades(top)).toEqual(["end", "0px", "24px"]);

    const middle = prompt(20, 100);
    fadeComposerEdges(middle);
    expect(fades(middle)).toEqual(["both", "24px", "24px"]);

    const end = prompt(20, 20 * LINE - BOX);
    fadeComposerEdges(end);
    expect(fades(end)).toEqual(["start", "24px", "0px"]);
  });

  it("draws nothing over a draft that fits, and clears a fade once it does", () => {
    const short = prompt(3, 0);
    fadeComposerEdges(short);
    expect(fades(short)).toBeUndefined();

    short.dataset.more = "both";
    fadeComposerEdges(short);
    expect(fades(short)).toBeUndefined();
  });

  it("counts only words as more, never the prompt's padding or a line's own air", () => {
    const over = 20 * LINE - BOX;
    const at = (top: number) => {
      const root = prompt(20, top);
      Object.assign(root.style, { fontSize: "16px", lineHeight: "22px", padding: "5px 0" });
      fadeComposerEdges(root);
      return fades(root);
    };
    // Writing the last line leaves the padding under it out of sight, and 2px of its air.
    expect(at(over - 7)).toEqual(["start", "24px", "0px"]);
    // Going back up to the first line leaves the same over it.
    expect(at(7)).toEqual(["end", "0px", "24px"]);
    // Half a line of words is more.
    expect(at(over - 19)).toEqual(["both", "24px", "11px"]);
  });

  it("never fades the line being written", () => {
    const root = prompt(20, 100);
    writeAt(root, BOX - LINE);
    fadeComposerEdges(root);
    expect(fades(root)).toEqual(["both", "24px", "0px"]);

    writeAt(root, 10);
    fadeComposerEdges(root);
    expect(fades(root)).toEqual(["both", "6px", "24px"]);
  });

  it("fades as usual when the line being written is scrolled out of sight", () => {
    const root = prompt(20, 100);
    writeAt(root, BOX + 40);
    fadeComposerEdges(root);
    expect(fades(root)).toEqual(["both", "24px", "24px"]);
  });

  it("leave a scrollbar that takes a strip of the box out of the fade", () => {
    const bar = (root: HTMLElement) => {
      fadeComposerEdges(root);
      return root.style.getPropertyValue("--scroll-fade-bar-x");
    };
    const beside = prompt(20, 0);
    Object.defineProperties(beside, { offsetWidth: { value: 600 }, clientWidth: { value: 589 } });
    expect(bar(beside)).toBe("11px");
    // Where the system floats its scrollbars, the words keep the whole box.
    expect(bar(prompt(20, 0))).toBe("0px");
    // A draft that fits is left alone.
    expect(bar(prompt(3, 0))).toBe("");
  });

  it("wear the shared fade, which increased contrast and forced colours turn off", () => {
    render(<ComposerInput aria-label="Message" className="composer-input" value="" />);
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveClass(
      "composer-input scroll-fade",
      { exact: true },
    );
    expect(styles("styles/octant.css")).not.toMatch(/octant-composer-input[^{}]*\{[^}]*mask/);
    const shared = styles("styles/scroll-fade.css");
    for (const place of [
      'html[data-octant-increased-contrast="true"] .scroll-fade[data-more]',
      "@media (forced-colors: active) { .scroll-fade.scroll-fade[data-more]",
    ])
      expect(shared).toContain(`${place} { mask: none; }`);
  });

  it("have a line too where the draft goes on, for a cut that falls on empty room", () => {
    const lines = styles("composer/composerEdgeFade.css");
    // Above the prompt while more is above, and under it while more is below.
    expect(lines).toContain('[data-more="start"], [data-more="both"]) )::before,');
    expect(lines).toContain('[data-more="end"], [data-more="both"]) )::after {');
    expect(lines).toContain("::before { bottom: 100%; }");
    expect(lines).toContain("::after { top: 100%; }");
    // In no layout room, and in the strong ink where contrast is increased.
    expect(lines).toContain("position: absolute;");
    expect(lines).toContain("border-top: 1px solid var(--oct-hairline);");
    expect(lines).toMatch(
      /html\[data-octant-increased-contrast="true"\] \.composer-field__prompt::after \{ border-color: var\(--octant-border-strong\); \}/,
    );
  });
});
