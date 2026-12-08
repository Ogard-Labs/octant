import { afterEach, describe, expect, it, vi } from "vitest";
import { cssColorToHex } from "./cssColorHex";

/** A 2D context that reads only the colours it was told about, as a canvas does. */
function canvasReading(
  known: Readonly<Record<string, readonly [number, number, number, number?]>>,
) {
  let fill = "#000000";
  const context = {
    get fillStyle() {
      return fill;
    },
    set fillStyle(value: string) {
      if (value in known || value.startsWith("#")) fill = value;
    },
    fillRect: vi.fn(),
    getImageData: () => {
      const [red, green, blue, alpha = 255] = known[fill] ?? [0, 0, 0];
      return { data: Uint8ClampedArray.from([red, green, blue, alpha]) };
    },
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cssColorToHex", () => {
  it("reads a colour the canvas paints as hex", () => {
    canvasReading({ "rgb(10, 20, 30)": [10, 20, 30] });
    expect(cssColorToHex("rgb(10, 20, 30)")).toBe("#0a141e");
  });

  it("gives none for a colour the canvas cannot read, rather than its black", () => {
    canvasReading({});
    expect(cssColorToHex("not-a-colour")).toBeUndefined();
    expect(cssColorToHex("  ")).toBeUndefined();
  });

  it("gives none for a fully transparent colour, which paints nothing", () => {
    canvasReading({ transparent: [0, 0, 0, 0] });
    expect(cssColorToHex("transparent")).toBeUndefined();
  });
});
