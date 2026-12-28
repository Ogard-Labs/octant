import { afterEach, describe, expect, it, vi } from "vitest";
import { mount } from "./xtermRuntime";

// The engine itself runs here, not a stand-in: what failed lived in how it
// tracks the pointer between a link's clicks. jsdom lays nothing out, so the
// cell size it measures and the media query it reads are given.
const CELL_WIDTH = 8;
const CELL_HEIGHT = 16;

describe("a link printed in the terminal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it("opens every time it is clicked, also when the pointer left and came back to the same spot", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(CELL_WIDTH * 32);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(CELL_HEIGHT);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const element = document.createElement("div");
    document.body.append(element);
    const onLink = vi.fn();
    const session = mount(element, {
      interactive: true,
      onData: vi.fn(),
      onLink,
      onResize: vi.fn(),
      output: "https://example.com/docs\r\n",
    });
    await vi.waitFor(() => expect(element.textContent).toContain("https://example.com/docs"));
    const screen = element.querySelector<HTMLElement>(".xterm-screen");
    if (screen === null) throw new Error("the terminal drew no screen");
    const onTheLink = { clientX: CELL_WIDTH * 4 + 2, clientY: CELL_HEIGHT / 2 };
    const clickThenLeave = () => {
      screen.dispatchEvent(new MouseEvent("mousemove", onTheLink));
      screen.dispatchEvent(new MouseEvent("mousedown", onTheLink));
      screen.dispatchEvent(new MouseEvent("mouseup", onTheLink));
      screen.dispatchEvent(new MouseEvent("mouseleave"));
    };

    clickThenLeave();
    clickThenLeave();

    expect(onLink).toHaveBeenCalledTimes(2);
    expect(onLink).toHaveBeenLastCalledWith(
      { kind: "url", url: "https://example.com/docs" },
      false,
    );
    session.dispose();
  });
});
