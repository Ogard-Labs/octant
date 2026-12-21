import type { Page } from "playwright-core";
import { describe, expect, it } from "vitest";
import {
  boundedAnimationNames,
  boundedFrameReading,
  boundedScriptErrors,
  boundedSlideReading,
  designFrameReadings,
  measureDesignFrame,
  readFramesWithinBudget,
  readPreviewDesignFrames,
} from "./canvasPreviewFrames";
import { canvasPreviewDesignWarnings } from "./canvasPreviewWarnings";

describe("a design frame's reading", () => {
  it("keeps an overflow and the worst text of a frame as the page reported them", () => {
    expect(
      boundedFrameReading({
        overflow: [{ frameId: "home", overflowPx: 119.6 }],
        contrast: [
          {
            frameId: "home",
            text: "Fine print",
            foreground: "#bbbbbb",
            background: "#ffffff",
            ratio: 1.92,
            target: 4.5,
          },
        ],
      }),
    ).toEqual({
      overflow: [{ frameId: "home", overflowPx: 120 }],
      contrast: [
        {
          frameId: "home",
          text: "Fine print",
          foreground: "#bbbbbb",
          background: "#ffffff",
          ratio: 1.92,
          target: 4.5,
        },
      ],
    });
  });

  it("drops whatever a running design's script could have forged out of shape or bounds", () => {
    const reading = boundedFrameReading({
      overflow: [
        { frameId: "home", overflowPx: Number.POSITIVE_INFINITY },
        { frameId: "<img src=x>", overflowPx: 10 },
        { frameId: "home", overflowPx: -4 },
        "not a record",
      ],
      contrast: [
        // Markup where a colour belongs, a ratio no page can have, and text
        // that already clears its target.
        {
          frameId: "a",
          text: "x",
          foreground: "<b>",
          background: "#ffffff",
          ratio: 2,
          target: 4.5,
        },
        {
          frameId: "a",
          text: "x",
          foreground: "#000000",
          background: "#ffffff",
          ratio: 40,
          target: 4.5,
        },
        {
          frameId: "a",
          text: "x",
          foreground: "#000000",
          background: "#ffffff",
          ratio: 21,
          target: 4.5,
        },
        {
          frameId: "a",
          text: "x",
          foreground: "#777777",
          background: "#ffffff",
          ratio: 2,
          target: 7,
        },
        {
          frameId: "a",
          text: "y".repeat(500),
          foreground: "#bbbbbb",
          background: "#ffffff",
          ratio: 2,
          target: 3,
        },
      ],
    });
    expect(reading.overflow).toEqual([]);
    expect(reading.contrast).toHaveLength(1);
    expect(reading.contrast[0]?.text).toHaveLength(60);
  });

  it("reads a frame that did not answer as nothing measured", () => {
    expect(boundedFrameReading(undefined)).toEqual({ overflow: [], contrast: [] });
    expect(boundedFrameReading("hung")).toEqual({ overflow: [], contrast: [] });
  });
});

describe("a preview's script errors", () => {
  it("keeps the first errors of each design, which is where the root cause is", () => {
    const recorded = JSON.stringify({
      cart: Array.from({ length: 12 }, (_unused, index) => `error ${String(index + 1)}`),
      form: ["x".repeat(1_000)],
    });
    const errors = boundedScriptErrors(recorded);
    expect(errors.get("cart")).toEqual([
      "error 1",
      "error 2",
      "error 3",
      "error 4",
      "error 5",
      "error 6",
      "error 7",
      "error 8",
    ]);
    expect(errors.get("form")?.[0]).toHaveLength(280);
  });

  it("reads a record that is missing, malformed, or the wrong shape as no errors", () => {
    expect(boundedScriptErrors(null).size).toBe(0);
    expect(boundedScriptErrors("{not json").size).toBe(0);
    expect(boundedScriptErrors('["cart"]').size).toBe(0);
    expect(boundedScriptErrors('{"cart": [1, null, {"message": "x"}]}').size).toBe(0);
  });
});

describe("a running design that still moves under Reduce motion", () => {
  it("is warned about by the animations it keeps and whether its picture kept changing", () => {
    expect(
      canvasPreviewDesignWarnings([
        {
          blockId: "orbit",
          measured: true,
          scriptErrors: ["boom"],
          overflow: [],
          contrast: [],
          reducedMotion: { animations: ["spin"], repaints: true },
        },
        { blockId: "calm", measured: true, scriptErrors: [], overflow: [], contrast: [] },
      ]),
    ).toEqual([
      { kind: "design-script-error", blockId: "orbit", message: "boom" },
      {
        kind: "design-moves-under-reduced-motion",
        blockId: "orbit",
        animations: ["spin"],
        repaints: true,
      },
    ]);
  });

  it("takes the page's animation names as a claim: strings only, few and short", () => {
    expect(boundedAnimationNames("spin")).toEqual([]);
    expect(boundedAnimationNames([1, null, "", "  ", " spin "])).toEqual(["spin"]);
    expect(boundedAnimationNames(Array.from({ length: 20 }, () => "x".repeat(200)))).toEqual(
      Array.from({ length: 8 }, () => "x".repeat(80)),
    );
  });
});

describe("a design the look could not finish reading", () => {
  it("is reported as not measured instead of being left out as if it were clean", () => {
    expect(
      canvasPreviewDesignWarnings([
        { blockId: "late", measured: false, scriptErrors: ["boom"], overflow: [], contrast: [] },
      ]),
    ).toEqual([
      { kind: "design-script-error", blockId: "late", message: "boom" },
      { kind: "design-not-measured", blockId: "late" },
    ]);
  });

  it("is not measured when one of its frames did not answer, and keeps what the others found", () => {
    const reading = designFrameReadings([
      { overflow: [{ frameId: "home", overflowPx: 40 }], contrast: [] },
      undefined,
    ]);
    expect(reading).toEqual({
      measured: false,
      overflow: [{ frameId: "home", overflowPx: 40 }],
      contrast: [],
    });
    expect(
      canvasPreviewDesignWarnings([{ blockId: "half", scriptErrors: [], ...reading }]),
    ).toEqual([
      { kind: "design-not-measured", blockId: "half" },
      { kind: "design-frame-overflow", blockId: "half", frameId: "home", overflowPx: 40 },
    ]);
  });

  it("stops reading its frames when the time for the whole look is spent", async () => {
    // Each frame that hangs costs its full wait, so the clock moves two
    // seconds a read; the budget ends after the second frame.
    let clock = 0;
    const read: string[] = [];
    const answers = await readFramesWithinBudget(
      ["a", "b", "c", "d"],
      async (frame) => {
        read.push(frame);
        clock += 2_000;
        return undefined;
      },
      4_000,
      () => clock,
    );
    expect(read).toEqual(["a", "b"]);
    expect(answers).toEqual([undefined, undefined, undefined, undefined]);
    expect(designFrameReadings(answers).measured).toBe(false);
  });

  it("gives a frame no longer to answer than the look has left", async () => {
    // The first read takes most of the budget; the second may wait only for
    // what remains, not for a whole frame's wait past the deadline.
    let clock = 0;
    const waits: number[] = [];
    await readFramesWithinBudget(
      ["a", "b"],
      async (_frame, remainingMs) => {
        waits.push(remainingMs);
        clock += 9_900;
        return undefined;
      },
      10_000,
      () => clock,
    );
    expect(waits).toEqual([10_000, 100]);
  });

  it("is measured when every frame answered", () => {
    expect(designFrameReadings([{ overflow: [], contrast: [] }]).measured).toBe(true);
  });

  it("keeps bounded computed element geometry and drops malformed element readings", () => {
    const reading = boundedFrameReading({
      overflow: [],
      contrast: [],
      elements: [
        {
          id: "hero-title",
          tag: "h1",
          frameId: "home",
          x: 24.4,
          y: 48.6,
          width: 420.2,
          height: 56.1,
          fontFamily: '"Fraunces", serif',
          fontSize: "48px",
          color: "rgb(17, 17, 17)",
          backgroundColor: "rgba(0, 0, 0, 0)",
          display: "block",
        },
        { id: "", tag: "div", frameId: "home", x: 0, y: 0, width: 10, height: 10 },
        { id: "bad", tag: "div", frameId: "bad frame!", x: 0, y: 0, width: 10, height: 10 },
      ],
    });
    expect(reading.elements).toEqual([
      {
        id: "hero-title",
        tag: "h1",
        frameId: "home",
        x: 24,
        y: 49,
        width: 420,
        height: 56,
        fontFamily: '"Fraunces", serif',
        fontSize: "48px",
        color: "rgb(17, 17, 17)",
        backgroundColor: "rgba(0, 0, 0, 0)",
        display: "block",
      },
    ]);
  });

  it("assigns fallback element IDs when measured elements omit data-octant-id and id attributes", () => {
    const makeEl = (tagName: string, attrs: Readonly<Record<string, string>>, width: number) => ({
      tagName,
      id: attrs.id ?? "",
      getAttribute: (name: string) => attrs[name] ?? null,
      getBoundingClientRect: () => ({ left: 10, top: 20, width, height: 40 }),
    });
    const frameChildren = [
      makeEl("SECTION", {}, 400),
      makeEl("HEADER", { id: "hero-header" }, 300),
      makeEl("DIV", { "data-octant-id": "   ", id: "   " }, 200),
    ];
    const mockFrame = {
      id: "home",
      scrollWidth: 400,
      getClientRects: () => [{ width: 400, height: 300 }],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
      querySelectorAll: () => [],
      children: frameChildren,
    };
    const prevDocument = globalThis.document;
    const prevGetComputedStyle = globalThis.getComputedStyle;
    const prevNodeFilter = globalThis.NodeFilter;
    try {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: {
          documentElement: { clientWidth: 400, scrollWidth: 400 },
          body: {},
          querySelectorAll: () => [mockFrame],
          createTreeWalker: () => ({ nextNode: () => null }),
        },
      });
      Object.defineProperty(globalThis, "getComputedStyle", {
        configurable: true,
        value: () => ({
          fontFamily: '"Geist Variable", sans-serif',
          fontSize: "16px",
          color: "rgb(17, 17, 17)",
          backgroundColor: "rgba(0, 0, 0, 0)",
          display: "block",
        }),
      });
      Object.defineProperty(globalThis, "NodeFilter", {
        configurable: true,
        value: { SHOW_TEXT: 4 },
      });

      const raw = measureDesignFrame();
      const reading = boundedFrameReading(raw);
      expect(reading.elements?.map((entry) => entry.id)).toEqual([
        "section-1",
        "hero-header",
        "div-3",
      ]);
    } finally {
      Object.defineProperty(globalThis, "document", { configurable: true, value: prevDocument });
      Object.defineProperty(globalThis, "getComputedStyle", {
        configurable: true,
        value: prevGetComputedStyle,
      });
      Object.defineProperty(globalThis, "NodeFilter", {
        configurable: true,
        value: prevNodeFilter,
      });
    }
  });
});

describe("a design drawn as flow screens", () => {
  it("is measured through the frames the flow board drew, as one design", async () => {
    // A page stands in for the preview browser: a standalone design section,
    // and one design whose two frames are drawn only as screens of a flow.
    const frame = (frameId: string) => ({
      contentFrame: () =>
        Promise.resolve({
          evaluate: () =>
            Promise.resolve({ overflow: [{ frameId, overflowPx: 30 }], contrast: [] }),
        }),
    });
    const host = (blockId: string, frameIds: ReadonlyArray<string>) => ({
      getAttribute: () => Promise.resolve(blockId),
      locator: () => ({ elementHandles: () => Promise.resolve(frameIds.map(frame)) }),
    });
    const selectors: string[] = [];
    const page = {
      getAttribute: () => Promise.resolve(null),
      locator: (selector: string) => {
        selectors.push(selector);
        return {
          all: () =>
            Promise.resolve([
              host("site", ["home"]),
              host("app", ["sign-in"]),
              host("app", ["done"]),
            ]),
        };
      },
    };
    const readings = await readPreviewDesignFrames(page as unknown as Page);
    expect(selectors[0]).toContain(".canvas-flow-board__design-frame[data-canvas-design]");
    expect(readings).toEqual([
      {
        blockId: "site",
        measured: true,
        scriptErrors: [],
        overflow: [{ frameId: "home", overflowPx: 30 }],
        contrast: [],
      },
      {
        blockId: "app",
        measured: true,
        scriptErrors: [],
        overflow: [
          { frameId: "sign-in", overflowPx: 30 },
          { frameId: "done", overflowPx: 30 },
        ],
        contrast: [],
      },
    ]);
  });
});

describe("slide readings", () => {
  const header = { text: "Platform review", x: 96, y: 72, width: 1728, height: 34 };
  it("keeps a slide's reading in the shape and bounds asked for", () => {
    expect(
      boundedSlideReading({
        frameId: "intro",
        opening: true,
        small: { text: "Source: internal", fontPx: 18, minimumPx: 24 },
        outside: "Edge",
        unscrimmed: "Over the photo",
        header,
        footer: { ...header, y: 1000 },
      }),
    ).toEqual({
      frameId: "intro",
      opening: true,
      small: { text: "Source: internal", fontPx: 18, minimumPx: 24 },
      outside: "Edge",
      unscrimmed: "Over the photo",
      header,
      footer: { ...header, y: 1000 },
    });
  });

  it("drops what a frame's script could have forged out of shape", () => {
    expect(boundedSlideReading({ frameId: "bad id!" })).toBeUndefined();
    expect(boundedSlideReading("slide")).toBeUndefined();
    const reading = boundedSlideReading({
      frameId: "intro",
      opening: "yes",
      // Text at the floor is not small, and a floor the kit never sets is refused.
      small: { text: "Fine", fontPx: 32, minimumPx: 32 },
      outside: 7,
      header: { text: "Platform review", x: "96", y: 72, width: 1, height: 1 },
      footer: { ...header, width: Number.POSITIVE_INFINITY },
    });
    expect(reading).toEqual({ frameId: "intro", opening: false });
    expect(
      boundedSlideReading({ frameId: "a", small: { text: "x", fontPx: 10, minimumPx: 12 } }),
    ).toEqual({ frameId: "a", opening: false });
  });

  it("reads a frame drawn twice, in its design and in a deck's thumbnail, as one slide", () => {
    const slide = { frameId: "intro", opening: false, outside: "Edge" };
    const reading = designFrameReadings([
      { overflow: [], contrast: [], slides: [slide] },
      { overflow: [], contrast: [], slides: [slide] },
    ]);
    expect(reading.slides).toEqual([slide]);
  });
});
