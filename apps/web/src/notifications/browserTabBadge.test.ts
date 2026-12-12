import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setBrowserTabBadge, tabBadgeLabel } from "./browserTabBadge";

describe("the count on a browser tab's icon", () => {
  beforeEach(() => {
    document.head.innerHTML = [
      '<link rel="icon" href="./favicon.ico" sizes="any">',
      '<link rel="icon" href="./favicon-light-32x32.png" media="(prefers-color-scheme: light)">',
      '<link rel="apple-touch-icon" href="./apple-touch-icon.png">',
    ].join("");
    const fillText = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      arc: vi.fn(),
      beginPath: vi.fn(),
      fill: vi.fn(),
      fillText,
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AA");
  });
  afterEach(() => {
    setBrowserTabBadge(0);
    vi.restoreAllMocks();
  });

  it("draws the waiting count on the tab's icon and restores the page's icons at zero", () => {
    const icons = () =>
      Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')).map((link) =>
        link.getAttribute("href"),
      );
    const original = icons();

    setBrowserTabBadge(3);
    expect(icons()).toEqual(["data:image/png;base64,AA"]);
    expect(document.head.querySelector('link[rel="apple-touch-icon"]')).not.toBeNull();
    setBrowserTabBadge(12);
    expect(icons()).toEqual(["data:image/png;base64,AA"]);
    expect(tabBadgeLabel(12)).toBe("9+");
    expect(tabBadgeLabel(9)).toBe("9");

    setBrowserTabBadge(0);
    expect(icons()).toEqual(original);
  });
});
