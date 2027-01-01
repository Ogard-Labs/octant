import { describe, expect, it, vi } from "vitest";
import { keepLetterWeight } from "./terminalClearGround";

function canvasWith(context: unknown): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.getContext = vi.fn(() => context) as unknown as HTMLCanvasElement["getContext"];
  return canvas;
}

describe("keepLetterWeight", () => {
  it("adds a letter's alpha up over a clear ground, now and when the engine asks again", () => {
    const blendFuncSeparate = vi.fn();
    const gl = {
      ONE: 1,
      SRC_ALPHA: 770,
      ONE_MINUS_SRC_ALPHA: 771,
      blendFunc: vi.fn(),
      blendFuncSeparate,
    };
    const terminal = document.createElement("div");
    terminal.append(canvasWith(null), canvasWith(gl));

    keepLetterWeight(terminal);
    expect(blendFuncSeparate).toHaveBeenLastCalledWith(770, 771, 1, 771);

    gl.blendFunc(770, 771);
    expect(blendFuncSeparate).toHaveBeenCalledTimes(2);
    expect(blendFuncSeparate).toHaveBeenLastCalledWith(770, 771, 1, 771);
  });

  it("does nothing where no GPU draws the terminal", () => {
    const terminal = document.createElement("div");
    terminal.append(canvasWith(null));
    expect(() => keepLetterWeight(terminal)).not.toThrow();
    expect(() => keepLetterWeight(undefined)).not.toThrow();
  });
});
