import { afterEach, describe, expect, it, vi } from "vitest";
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

const fades = (root: HTMLElement) =>
  root.hasAttribute("data-fades")
    ? [
        root.style.getPropertyValue("--composer-fade-above"),
        root.style.getPropertyValue("--composer-fade-below"),
      ]
    : undefined;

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
    document.body.replaceChildren();
  });

  it("fades only the edges a long draft goes on past", () => {
    const top = prompt(20, 0);
    fadeComposerEdges(top);
    expect(fades(top)).toEqual(["0px", "24px"]);

    const middle = prompt(20, 100);
    fadeComposerEdges(middle);
    expect(fades(middle)).toEqual(["24px", "24px"]);

    const end = prompt(20, 20 * LINE - BOX);
    fadeComposerEdges(end);
    expect(fades(end)).toEqual(["24px", "0px"]);
  });

  it("draws nothing over a draft that fits, and clears a fade once it does", () => {
    const short = prompt(3, 0);
    fadeComposerEdges(short);
    expect(fades(short)).toBeUndefined();

    short.setAttribute("data-fades", "");
    fadeComposerEdges(short);
    expect(fades(short)).toBeUndefined();
  });

  it("never fades the line being written", () => {
    const root = prompt(20, 100);
    writeAt(root, BOX - LINE);
    fadeComposerEdges(root);
    expect(fades(root)).toEqual(["24px", "0px"]);

    writeAt(root, 10);
    fadeComposerEdges(root);
    expect(fades(root)).toEqual(["6px", "24px"]);
  });

  it("fades as usual when the line being written is scrolled out of sight", () => {
    const root = prompt(20, 100);
    writeAt(root, BOX + 40);
    fadeComposerEdges(root);
    expect(fades(root)).toEqual(["24px", "24px"]);
  });
});
