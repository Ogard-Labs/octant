import type { WorkspaceLayoutNode, WorkspaceTab } from "@octant/contracts/shell";
import { act, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepLandscape } from "./landscapePrint";
import { AskScenery, HomeScenery, SceneryContext, StageScenery, type Scenery } from "./Scenery";
import { SomethingWaitsContext } from "./somethingWaits";

const stopped = vi.hoisted(() => vi.fn());
vi.mock("./landscapePrint", async (original) => ({
  ...(await original<typeof import("./landscapePrint")>()),
  keepLandscape: vi.fn((canvas: HTMLCanvasElement) => {
    canvas.dataset["ready"] = "true";
    return stopped;
  }),
}));

const FJORD: Scenery = {
  landscape: { kind: "fjord", strength: 0.6, grey: false },
  effect: { kind: "dither", cell: 3, levels: 8 },
  moves: false,
};

/** What was last asked for, in dots of the size the person chose. */
const asked = () => {
  const [, cell = 0, compose] = vi.mocked(keepLandscape).mock.lastCall ?? [];
  return compose?.(cell);
};
const moves = () => vi.mocked(keepLandscape).mock.lastCall?.[3];

/** The size every box in the page is laid out at. */
let box = { width: 900, height: 150 };
let resized: Array<() => void> = [];
const resize = (to: typeof box) => {
  box = to;
  act(() => {
    for (const callback of resized) callback();
  });
};

beforeEach(() => {
  box = { width: 900, height: 150 };
  resized = [];
  // The test setup gives every element a size of its own.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => box.width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => box.height);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.mocked(keepLandscape).mockClear();
  stopped.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pane = (kind: WorkspaceTab["kind"]) =>
  ({ kind: "pane", surface: { kind } }) as unknown as WorkspaceLayoutNode;
const split = (
  orientation: "horizontal" | "vertical",
  ratio: number,
  first: WorkspaceLayoutNode,
  second: WorkspaceLayoutNode,
) => ({ kind: "split", orientation, ratio, first, second }) as unknown as WorkspaceLayoutNode;

const over = (children: ReactNode, scenery: Scenery | undefined = FJORD) => (
  <SceneryContext.Provider value={scenery}>{children}</SceneryContext.Provider>
);
const stage = (layout: WorkspaceLayoutNode, scenery?: Scenery) =>
  over(<StageScenery layout={layout} />, scenery);
const drawnScenery = () => document.querySelector<HTMLElement>(".scenery");
/** Where the light stands along the stage, as the picture is placed. */
const lightAt = () =>
  /round\(down, ([\d.]+)%/.exec(document.querySelector("canvas")?.getAttribute("style") ?? "")?.[1];

describe("StageScenery", () => {
  it("draws nothing until a landscape is chosen, and nothing under a tool alone", () => {
    const { rerender } = render(
      <SceneryContext.Provider value={undefined}>
        <StageScenery layout={pane("thread")} />
      </SceneryContext.Provider>,
    );
    expect(drawnScenery()).toBeNull();
    rerender(stage(pane("code-terminal")));
    expect(drawnScenery()).toBeNull();
  });

  it("stands along a thread's foot, and fills a start screen from edge to edge", async () => {
    const { rerender } = render(stage(pane("thread")));
    expect(drawnScenery()).toHaveClass("scenery--foot");
    await waitFor(() => expect(keepLandscape).toHaveBeenCalled());
    expect(asked()).toMatchObject({
      kind: "fjord",
      pose: "low",
      dark: true,
      height: 150,
    });
    const canvas = document.querySelector("canvas");
    expect(canvas).toHaveAttribute("data-ready", "true");
    expect(canvas?.style.getPropertyValue("--oct-scenery-strength")).toBe("0.6");

    rerender(stage(split("horizontal", 0.5, pane("welcome"), pane("draft-thread"))));
    expect(drawnScenery()).toHaveClass("scenery--start");
    await waitFor(() =>
      expect(asked()).toMatchObject({
        pose: "whole",
        height: 180,
        composed: 99,
        sky: 81,
      }),
    );
  });

  it("is quiet where a start screen's words stand", async () => {
    box = { width: 1200, height: 900 };
    const place = { offsetLeft: 260, offsetWidth: 680, offsetTop: 150, offsetHeight: 290 };
    for (const [name, value] of Object.entries(place))
      vi.spyOn(HTMLElement.prototype, name as "offsetTop", "get").mockReturnValue(value);
    render(stage(pane("welcome")));
    await waitFor(() => expect(keepLandscape).toHaveBeenCalled());
    // From the light, in the middle of a picture that may be wider than the stage.
    expect(asked()).toMatchObject({
      width: 1200,
      height: 900,
      quiet: { x: 600, y: 300, across: 360, down: 140 },
    });
  });

  it("lights a start screen's lamp while something waits, and never a resting thread's", async () => {
    const seen = async (layout: WorkspaceLayoutNode) => {
      const { unmount } = render(
        <SomethingWaitsContext value={true}>{stage(layout)}</SomethingWaitsContext>,
      );
      vi.mocked(keepLandscape).mockClear();
      await waitFor(() => expect(keepLandscape).toHaveBeenCalled());
      unmount();
      return asked()?.waits;
    };
    expect(await seen(pane("welcome"))).toBe(true);
    expect(await seen(pane("thread"))).toBeUndefined();
  });

  it("moves on a start screen alone, and stops when that is left or covered", async () => {
    const moving = { ...FJORD, moves: true };
    const { rerender } = render(stage(pane("welcome"), moving));
    await waitFor(() => expect(keepLandscape).toHaveBeenCalledOnce());
    expect(moves()).toBe(true);
    expect(stopped).not.toHaveBeenCalled();
    // A page over it takes its box away.
    resize({ width: 0, height: 0 });
    expect(stopped).toHaveBeenCalledOnce();
    resize({ width: 900, height: 150 });
    await waitFor(() => expect(keepLandscape).toHaveBeenCalledTimes(2));

    rerender(stage(pane("thread"), moving));
    expect(stopped).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(moves()).toBe(false));
  });

  it("shares one light between threads side by side, over the first of them", () => {
    render(stage(split("horizontal", 0.6, pane("thread"), pane("side-chat"))));
    expect(drawnScenery()?.style.clipPath).toBe("");
    expect(lightAt()).toBe("30");
  });

  it("leaves a tool beside a thread on the plain stage", () => {
    render(stage(split("horizontal", 0.4, pane("browser"), pane("thread"))));
    expect(drawnScenery()?.style.clipPath).toBe("polygon(40% 0, 40% 100%, 100% 100%, 100% 0)");
    expect(lightAt()).toBe("70");
  });

  it("stands only under what is on the stage's foot", () => {
    const { rerender } = render(
      stage(split("vertical", 0.5, pane("thread"), pane("code-terminal"))),
    );
    expect(drawnScenery()).toBeNull();
    rerender(stage(split("vertical", 0.5, pane("code-terminal"), pane("thread"))));
    expect(drawnScenery()).toHaveClass("scenery--foot");
  });

  it("is printed again when its box outgrows the print, not for every step of a drag", async () => {
    render(stage(pane("thread")));
    await waitFor(() => expect(keepLandscape).toHaveBeenCalledTimes(1));
    expect(asked()?.width).toBe(960);
    for (const width of [930, 958, 700]) resize({ width, height: 150 });
    await Promise.resolve();
    expect(keepLandscape).toHaveBeenCalledTimes(1);
    resize({ width: 1000, height: 150 });
    await waitFor(() => expect(keepLandscape).toHaveBeenCalledTimes(2));
    expect(asked()?.width).toBe(1200);
  });
});

describe("HomeScenery", () => {
  it("waits until a quiet Home shows it", () => {
    render(over(<HomeScenery />));
    expect(drawnScenery()).toHaveClass("scenery--home");
    expect(drawnScenery()).toHaveAttribute("hidden");
  });
});

describe("AskScenery", () => {
  const thread = (asks: boolean) =>
    over(
      <section className="workspace-pane">
        <div className="pane">
          <div className="ask-stack">
            {asks ? <AskScenery /> : null}
            <p>Run the tests?</p>
          </div>
        </div>
      </section>,
    );

  beforeEach(() => {
    // The layout engine's part: what an element is placed in, and where it stands.
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.closest(".pane");
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.matches(".workspace-pane")) return new DOMRect(300, 40, 900, 760);
      if (this.matches(".pane")) return new DOMRect(312, 40, 876, 748);
      return new DOMRect(360, 600, 780, 150);
    });
  });

  it("reaches from the card to the pane's foot, and out to the pane's edges", () => {
    render(thread(true));
    const sky = drawnScenery();
    expect(sky).toHaveClass("scenery--ask");
    expect(sky?.style.getPropertyValue("--oct-ask-h")).toBe("200px");
    // Right, foot and left, as far as the pane stands outside what holds the card.
    expect(sky?.style.getPropertyValue("--oct-ask-out")).toBe("-12px -12px -12px");
  });

  it("sets in the thread when its card is answered, and is gone once it has set", async () => {
    let set: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
      set = resolve;
    });
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      value: () => [{ finished }],
    });
    try {
      const { container, rerender } = render(thread(true));
      const picture = document.querySelector("canvas");
      rerender(thread(false));
      const setting = await waitFor(() => {
        const found = container.querySelector(".pane > .scenery--ask[data-sets='true']");
        expect(found).not.toBeNull();
        return found;
      });
      // The same picture, so nothing flickers between the two.
      expect(setting?.firstElementChild).toBe(picture);
      set();
      await waitFor(() => expect(drawnScenery()).toBeNull());
    } finally {
      Reflect.deleteProperty(Element.prototype, "getAnimations");
    }
  });

  it("leaves with a thread that is closed while it asks", async () => {
    const { container, rerender } = render(thread(true));
    const held = container.querySelector(".pane");
    rerender(over(null));
    await Promise.resolve();
    expect(held?.querySelector("[data-sets]")).toBeNull();
    expect(drawnScenery()).toBeNull();
  });
});
