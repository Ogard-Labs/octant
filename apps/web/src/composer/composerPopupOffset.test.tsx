// A DOM test without JSX: the .tsx name puts it in the jsdom project.
import { afterEach, describe, expect, it } from "vitest";
import { composerBoxOffset, composerPopupOffset } from "./composerPopupOffset";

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

  it("opens a popup from the composer's strip 8px above the composer's top edge", () => {
    const { surface, button } = composerWithButton();
    place(surface, window.innerHeight - 90, 82);
    place(button, window.innerHeight - 40, 28);

    expect(composerPopupOffset(button, 300)).toBe(50 + 8);
  });

  it("opens over the cards joined to the box, and over the box alone where they leave no room", () => {
    const { surface, button } = composerWithButton();
    const asks = document.createElement("div");
    asks.className = "ask-stack";
    const composer = document.createElement("div");
    composer.className = "composer thread-composer";
    composer.append(surface);
    document.body.append(asks, composer);
    const top = window.innerHeight - 90;
    place(surface, top, 82);
    place(button, top + 50, 28);
    place(composer, top - 34, 116);
    place(asks, 0, 0);
    expect(composerBoxOffset(surface, 300)).toBe(34 + 8);

    place(asks, top - 234, 200);
    expect(composerBoxOffset(surface, 300)).toBe(234 + 8);
    expect(composerPopupOffset(button, 300)).toBe(50 + 234 + 8);
    expect(composerBoxOffset(surface, top - 234 - 15)).toBe(8);
  });

  it("opens under the row a new thread's box carries, and under the box alone where the window ends", () => {
    const { surface } = composerWithButton();
    const frame = document.createElement("div");
    frame.className = "composer-frame";
    frame.append(surface);
    document.body.append(frame);
    place(surface, 100, 110);
    place(frame, 100, 146);
    expect(composerBoxOffset(surface, 270, "bottom")).toBe(36 + 8);
    expect(composerBoxOffset(surface, window.innerHeight - 100 - 146 - 15, "bottom")).toBe(8);
  });

  it("keeps 4px from a button outside a thread's composer", () => {
    const button = document.createElement("button");
    document.body.append(button);
    place(button, window.innerHeight - 40, 28);

    expect(composerPopupOffset(button, 300)).toBe(4);
    expect(composerPopupOffset(null, 300)).toBe(4);
  });

  it("keeps 4px where the popup opens downward, as on a start screen", () => {
    const { surface, button } = composerWithButton();
    place(surface, 100, 82);
    place(button, 150, 28);

    expect(composerPopupOffset(button, 300)).toBe(4);
  });
});
