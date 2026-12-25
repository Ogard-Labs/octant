import { afterEach, describe, expect, it, vi } from "vitest";
import { composerPopupArea, sideWithRoom } from "./popupSide";

function buttonAt(top: number, height = 24): Element {
  const button = document.createElement("button");
  vi.spyOn(button, "getBoundingClientRect").mockReturnValue({
    top,
    bottom: top + height,
    left: 0,
    right: 80,
    width: 80,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  });
  return button;
}

const realHeight = window.innerHeight;
function windowHeight(height: number): void {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

describe("the side a popup opens on", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    windowHeight(realHeight);
  });

  it("opens a popup that prefers the top downward when its button stands in the upper half of the window", () => {
    windowHeight(800);
    expect(sideWithRoom("top", buttonAt(120))).toBe("bottom");
    expect(sideWithRoom("top", buttonAt(700))).toBe("top");
  });

  it("leaves a popup that prefers the bottom where it is, and one whose button has no layout", () => {
    windowHeight(800);
    expect(sideWithRoom("bottom", buttonAt(700))).toBe("bottom");
    expect(sideWithRoom("top", document.createElement("button"))).toBe("top");
    expect(sideWithRoom("top", null)).toBe("top");
  });
});

/** A composer's button in a pane that stands from `left` to `right` in the window. */
function buttonInPane(left: number, right: number, surface = "thread-composer__surface"): Element {
  const pane = document.createElement("section");
  pane.dataset.workspacePaneId = "pane-1";
  vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect?.({ x: left, width: right - left, height: 700 }) ?? {
      ...buttonAt(0).getBoundingClientRect(),
      left,
      right,
      width: right - left,
    },
  );
  pane.innerHTML = `<div class="${surface}"><button type="button"></button></div>`;
  return pane.querySelector("button")!;
}

describe("the part of the window a composer's popup stays in", () => {
  const realWidth = window.innerWidth;
  const windowWidth = (width: number) =>
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });

  afterEach(() => {
    vi.restoreAllMocks();
    windowWidth(realWidth);
  });

  it("is the pane its thread stands in, so it covers neither the sidebar nor the thread beside it", () => {
    windowWidth(1440);
    expect(composerPopupArea(buttonInPane(326, 880))).toMatchObject({ x: 326, width: 554 });
    expect(composerPopupArea(buttonInPane(887, 1440))).toMatchObject({ x: 887, width: 553 });
  });

  it("takes what a narrow pane lacks at its end first, and at its start only at the window's edge", () => {
    windowWidth(1440);
    expect(composerPopupArea(buttonInPane(326, 626))).toMatchObject({ x: 326, width: 480 });
    expect(composerPopupArea(buttonInPane(1140, 1440))).toMatchObject({ x: 960, width: 480 });
    windowWidth(390);
    expect(composerPopupArea(buttonInPane(0, 390))).toMatchObject({ x: 0, width: 390 });
  });

  it("is the window for a popup no composer opens", () => {
    expect(composerPopupArea(buttonInPane(326, 880, "settings-page"))).toBeUndefined();
    expect(composerPopupArea(null)).toBeUndefined();
  });
});
