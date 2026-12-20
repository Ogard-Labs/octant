// A DOM test without JSX: the .tsx name puts it in the jsdom project.
import { afterEach, describe, expect, it } from "vitest";
import { composerPopupOffset } from "./composerPopupOffset";

function place(element: Element, top: number, height: number): void {
  element.getBoundingClientRect = () =>
    ({
      top,
      height,
      bottom: top + height,
      left: 0,
      right: 120,
      width: 120,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function composerWithButton(): { readonly surface: HTMLElement; readonly button: HTMLElement } {
  const surface = document.createElement("div");
  surface.className = "thread-composer__surface";
  const button = document.createElement("button");
  surface.append(button);
  document.body.append(surface);
  return { surface, button };
}

describe("composerPopupOffset", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("opens a popup from the composer's bottom row 8px above the composer's top edge", () => {
    const { surface, button } = composerWithButton();
    place(surface, window.innerHeight - 90, 82);
    place(button, window.innerHeight - 40, 28);

    expect(composerPopupOffset(button)).toBe(50 + 8);
  });

  it("keeps 4px from a button outside a thread's composer", () => {
    const button = document.createElement("button");
    document.body.append(button);
    place(button, window.innerHeight - 40, 28);

    expect(composerPopupOffset(button)).toBe(4);
    expect(composerPopupOffset(null)).toBe(4);
  });

  it("keeps 4px where the popup opens downward, as on a start screen", () => {
    const { surface, button } = composerWithButton();
    place(surface, 100, 82);
    place(button, 150, 28);

    expect(composerPopupOffset(button)).toBe(4);
  });
});
