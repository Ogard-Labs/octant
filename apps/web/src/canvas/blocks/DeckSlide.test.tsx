import { act, render } from "@testing-library/react";
import { createPortal } from "react-dom";
import {
  decodeCanvasBlock,
  decodeCanvasBlockId,
  decodeCanvasDefinition,
  type CanvasDeckBlock,
} from "@octant/contracts/canvas";
import {
  loginSequenceBlock,
  orderSchemaBlock,
  orderStateBlock,
  releaseMindmapBlock,
  supportFlowBlock,
} from "@octant/domain";
import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import { MarkdownFileActionsContext } from "../../markdown/markdownLinkActions";
import { canvasFixture } from "../test-fixtures";
import { DeckPrintSlides } from "./DeckPrintSlides";
import { useSize } from "./DesignBlock";
import { DeckSlideView, type DeckSlideEntry } from "./DeckSlide";

const base = { schemaVersion: canvasFixture.schemaVersion };

const design = decodeCanvasBlock({
  ...base,
  blockId: "pitch",
  kind: "design",
  title: "Pitch",
  size: "desktop",
  frames: [
    {
      frameId: "intro",
      title: "Intro",
      html: '<section class="oct-slide"><h1 data-octant-id="claim">Faster</h1><p data-octant-id="proof">Twice</p></section>',
    },
    {
      frameId: "close",
      title: "Close",
      html: '<section class="oct-slide"><h1>Thanks</h1></section>',
    },
  ],
});

function deckOf(builds: ReadonlyArray<{ readonly anchor: string }> | undefined): {
  readonly deck: CanvasDeckBlock;
  readonly entry: DeckSlideEntry;
} {
  const decoded = decodeCanvasBlock({
    ...base,
    blockId: "deck",
    kind: "deck",
    title: "Pitch deck",
    slides: [
      {
        slideId: "one",
        blockId: "pitch",
        frameId: "intro",
        ...(builds === undefined ? {} : { builds }),
      },
      { slideId: "two", blockId: "pitch", frameId: "close" },
    ],
  });
  if (decoded.kind !== "deck") throw new Error("expected a deck");
  const slide = decoded.slides[0];
  if (slide === undefined) throw new Error("expected a slide");
  return { deck: decoded, entry: { slide, block: design } };
}

describe("a design slide", () => {
  it("writes the host's build rules and count after the author's styles, and sets the step on the page's root", () => {
    const { deck, entry } = deckOf([{ anchor: "claim" }, { anchor: "proof" }]);
    const { container, rerender } = render(
      <DeckSlideView count={3} deck={deck} entry={entry} position={2} step={1} width={480} />,
    );
    const frame = container.querySelector("iframe");
    if (frame === null) throw new Error("expected the slide's frame");
    const page = frame.getAttribute("srcdoc") ?? "";
    expect(page).toContain('[data-octant-id="proof"]');
    expect(page).toContain('--oct-slide-label: "2 / 3"');
    // The rules come after the author's stylesheet, so a page cannot undo them.
    expect(page.lastIndexOf('[data-octant-id="claim"]')).toBeGreaterThan(page.indexOf("</style>"));
    // Reading the page's root needs it same-origin; it still runs no script.
    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
    expect(frame.contentDocument?.documentElement).toHaveAttribute("data-octant-step", "1");
    rerender(
      <DeckSlideView count={3} deck={deck} entry={entry} position={2} step={2} width={480} />,
    );
    expect(frame.contentDocument?.documentElement).toHaveAttribute("data-octant-step", "2");
    // Drawn finished, the slide carries no step.
    rerender(<DeckSlideView count={3} deck={deck} entry={entry} position={2} width={480} />);
    expect(frame.contentDocument?.documentElement).not.toHaveAttribute("data-octant-step");
  });

  it("writes the starting step into the page itself, so its first paint is never the finished slide", () => {
    const { deck, entry } = deckOf([{ anchor: "claim" }, { anchor: "proof" }]);
    const { container, rerender } = render(
      <DeckSlideView count={2} deck={deck} entry={entry} position={1} step={0} width={480} />,
    );
    const frame = container.querySelector("iframe");
    if (frame === null) throw new Error("expected the slide's frame");
    const page = frame.getAttribute("srcdoc") ?? "";
    expect(page).toMatch(/^<!doctype html><html data-octant-step="0"[ >]/);
    // A later step is set on the live page; the page is not written again.
    rerender(
      <DeckSlideView count={2} deck={deck} entry={entry} position={1} step={1} width={480} />,
    );
    expect(frame.getAttribute("srcdoc")).toBe(page);
    expect(frame.contentDocument?.documentElement).toHaveAttribute("data-octant-step", "1");
  });

  it("keeps a slide without builds in the frame's own sandbox", () => {
    const { deck, entry } = deckOf(undefined);
    const { container } = render(
      <DeckSlideView count={1} deck={deck} entry={entry} position={1} width={480} />,
    );
    const frame = container.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("");
    expect(frame?.getAttribute("sandbox")).not.toContain("allow-scripts");
    expect(frame?.getAttribute("srcdoc")).toContain('--oct-slide-label: "1 / 1"');
  });
});

describe("a deck drawn for its pictures and PDF", () => {
  const definition = decodeCanvasDefinition({
    ...canvasFixture,
    blocks: [
      design,
      {
        ...base,
        blockId: "signups",
        kind: "metric",
        label: "Weekly signups",
        value: 1284,
      },
      {
        ...base,
        blockId: "deck",
        kind: "deck",
        title: "Pitch deck",
        slides: [
          { slideId: "one", blockId: "pitch", frameId: "intro", builds: [{ anchor: "claim" }] },
          { slideId: "two", blockId: "signups", title: "Signups doubled", notes: "Pause." },
        ],
      },
    ],
  });

  it("draws every slide finished at 1920 by 1080, without its notes", () => {
    const { container } = render(
      <DeckPrintSlides deckBlockId={decodeCanvasBlockId("deck")} definition={definition} />,
    );
    const slides = container.querySelectorAll(".canvas-deck-print__slide");
    expect([...slides].map((slide) => slide.getAttribute("data-slide-id"))).toEqual(["one", "two"]);
    for (const slide of slides) {
      expect(slide.querySelector(".canvas-deck-slide")).toHaveStyle({
        width: "1920px",
        height: "1080px",
      });
    }
    expect(slides[1]).toHaveTextContent("Signups doubled");
    expect(container).not.toHaveTextContent("Pause.");
    expect(slides[1]?.querySelector(".canvas-deck-slide__count")).toHaveAttribute(
      "data-label",
      "2 / 2",
    );
    // A slide with builds is drawn with everything shown.
    expect(
      slides[0]?.querySelector("iframe")?.contentDocument?.documentElement,
    ).not.toHaveAttribute("data-octant-step");
  });

  it("draws a design slide same-origin with exact colour, so print keeps its ground", () => {
    const { container } = render(
      <DeckPrintSlides deckBlockId={decodeCanvasBlockId("deck")} definition={definition} />,
    );
    const frame = container.querySelector(".canvas-deck-print__slide iframe");
    if (frame === null) throw new Error("expected the slide's frame");
    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
    const page = frame.getAttribute("srcdoc") ?? "";
    expect(page).toContain("print-color-adjust: exact");
    expect(page.lastIndexOf("print-color-adjust: exact")).toBeGreaterThan(page.indexOf("</style>"));
  });

  it("draws nothing for a deck the Canvas does not hold", () => {
    const { container } = render(
      <DeckPrintSlides deckBlockId={decodeCanvasBlockId("gone")} definition={definition} />,
    );
    expect(container.querySelector(".canvas-deck-print")).toBeNull();
  });
});

describe("a slide drawn in the audience's window", () => {
  it("is measured by that window's own observer", () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const audience = frame.contentWindow;
    const page = frame.contentDocument;
    if (audience === null || page === null) throw new Error("expected the frame's window");
    const observed: Element[] = [];
    let report: ResizeObserverCallback = () => undefined;
    class AudienceObserver {
      constructor(callback: ResizeObserverCallback) {
        report = callback;
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {}
    }
    (audience as unknown as { ResizeObserver: unknown }).ResizeObserver = AudienceObserver;
    function Measured() {
      const [ref, size] = useSize();
      return (
        <div data-testid="measured" ref={ref}>
          {size === undefined ? "unmeasured" : `${String(size.width)}x${String(size.height)}`}
        </div>
      );
    }
    const { unmount } = render(createPortal(<Measured />, page.body));
    const measured = page.querySelector('[data-testid="measured"]');
    expect(observed).toEqual([measured]);
    act(() => {
      report(
        [{ contentRect: { width: 1280, height: 720 } } as unknown as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    });
    expect(measured?.textContent).toBe("1280x720");
    // Unmount while the frame's document still holds the slide.
    unmount();
    frame.remove();
  });
});

/** Anything a person could operate or tab to; a link in text is content. */
const CONTROLS =
  "button, input, select, textarea, summary, details, [tabindex], [role='toolbar'], [role='region']";

const typedBlocks = [
  decodeCanvasBlock({
    ...base,
    blockId: "regions",
    kind: "table",
    columns: [
      { id: "region", label: "Region", type: "text" },
      { id: "volume", label: "Volume", type: "number" },
    ],
    rows: [
      ["North", 182],
      ["South", 239],
    ],
  }),
  decodeCanvasBlock({
    ...base,
    blockId: "trend",
    kind: "chart",
    chartType: "line",
    series: ["North", "South"].map((label, index) => ({
      seriesId: label.toLowerCase(),
      label,
      points: [1, 2, 3].map((x) => ({ x, y: x + index })),
    })),
  }),
  decodeCanvasBlock({
    ...base,
    blockId: "share",
    kind: "chart",
    chartType: "pie",
    series: [
      {
        seriesId: "share",
        label: "Share",
        points: [
          { x: "Direct", y: 60 },
          { x: "Referral", y: 40 },
        ],
      },
    ],
  }),
  decodeCanvasBlock({
    ...base,
    blockId: "funnel",
    kind: "chart",
    chartType: "funnel",
    series: [
      {
        seriesId: "visitors",
        label: "Visitors",
        points: [
          { x: "Visited", y: 1200 },
          { x: "Paid", y: 96 },
        ],
      },
    ],
  }),
  decodeCanvasBlock({
    ...base,
    blockId: "flow",
    kind: "diagram",
    nodes: [
      { nodeId: "app", label: "App" },
      { nodeId: "api", label: "API" },
    ],
    edges: [{ edgeId: "app-api", source: "app", target: "api", style: "arrow" }],
  }),
  loginSequenceBlock(),
  orderStateBlock(),
  orderSchemaBlock(),
  supportFlowBlock(),
  releaseMindmapBlock(),
  decodeCanvasBlock({
    ...base,
    blockId: "bayes",
    kind: "math",
    layout: "display",
    source: "P(A \\mid B) = \\frac{P(B \\mid A)\\,P(A)}{P(B)}",
    caption: "Bayes' theorem",
  }),
  decodeCanvasBlock({
    ...base,
    blockId: "kyoto",
    kind: "map",
    title: "Two days in Kyoto",
    markers: [
      { markerId: "fushimi", label: "Fushimi Inari Taisha", lat: 34.9671, lng: 135.7727, order: 1 },
      { markerId: "kiyomizu", label: "Kiyomizu-dera", lat: 34.9949, lng: 135.785, order: 2 },
    ],
  }),
  decodeCanvasBlock({
    ...base,
    blockId: "plan",
    kind: "plan",
    title: "Launch plan",
    phases: [{ phaseId: "build", title: "Build" }],
    tasks: [{ taskId: "api", phaseId: "build", title: "Ship the API", status: "doing" }],
  }),
  decodeCanvasBlock({
    ...base,
    blockId: "words",
    kind: "rich-text",
    text: [
      "Why now: see `src/app/routes.ts:7`.",
      "| Region | Volume |\n| --- | --- |\n| North | 182 |",
      "```ts\nconst launch = 182;\n```",
    ].join("\n\n"),
  }),
  decodeCanvasBlock({ ...base, blockId: "arr", kind: "metric", label: "Revenue", value: 12 }),
];

/** A surface that opens a file a text names, as the dock does. */
function OpensFiles(props: { readonly children: ReactNode }) {
  return (
    <MarkdownFileActionsContext value={{ openCitedFile: () => undefined }}>
      {props.children}
    </MarkdownFileActionsContext>
  );
}

function typedDeck(layout?: "headline" | "split" | "full-bleed"): CanvasDeckBlock {
  const decoded = decodeCanvasBlock({
    ...base,
    blockId: "typed",
    kind: "deck",
    title: "Typed deck",
    slides: typedBlocks.map((block) => ({
      slideId: String(block.blockId),
      blockId: String(block.blockId),
      title: "What it shows",
      ...(layout === undefined || block.kind === "metric" ? {} : { layout }),
    })),
  });
  if (decoded.kind !== "deck") throw new Error("expected a deck");
  return decoded;
}

describe("a typed slide's block", () => {
  it.each([
    ["a thumbnail", 160],
    ["Present's stage", 1280],
  ])("is still in %s: it draws what it holds and no control or focus stop", (_where, width) => {
    const deck = typedDeck();
    for (const [index, slide] of deck.slides.entries()) {
      const block = typedBlocks[index];
      if (block === undefined) throw new Error("expected the slide's block");
      const { container, unmount } = render(
        <OpensFiles>
          <DeckSlideView
            count={deck.slides.length}
            deck={deck}
            entry={{ slide, block }}
            position={index + 1}
            width={width}
          />
        </OpensFiles>,
      );
      const sheet = container.querySelector(`[data-kind="${block.kind}"]`);
      expect(sheet, block.kind).not.toBeNull();
      expect(
        Array.from(container.querySelectorAll(CONTROLS), (element) =>
          element.outerHTML.slice(0, 80),
        ),
        String(block.blockId),
      ).toEqual([]);
      unmount();
    }
  });

  it("keeps a full-bleed board free of its zoom controls", () => {
    const deck = typedDeck("full-bleed");
    const index = typedBlocks.findIndex((block) => block.kind === "diagram");
    const slide = deck.slides[index];
    const block = typedBlocks[index];
    if (slide === undefined || block === undefined) throw new Error("expected the board's slide");
    expect(slide.layout).toBe("full-bleed");
    const { container } = render(
      <DeckSlideView count={1} deck={deck} entry={{ slide, block }} position={1} width={1280} />,
    );
    expect(container.querySelector(".canvas-deck-slide__body--bleed svg")).not.toBeNull();
    expect(container.querySelector(".canvas-board__controls")).toBeNull();
    expect(container.querySelectorAll(CONTROLS)).toHaveLength(0);
  });

  it("keeps the table's rows, the chart's keys, and the map's stops as text", () => {
    const deck = typedDeck();
    const drawn = (kind: string) => {
      const index = typedBlocks.findIndex((block) => String(block.blockId) === kind);
      const slide = deck.slides[index];
      const block = typedBlocks[index];
      if (slide === undefined || block === undefined) throw new Error("expected a slide");
      return render(
        <OpensFiles>
          <DeckSlideView count={1} deck={deck} entry={{ slide, block }} position={1} width={1280} />
        </OpensFiles>,
      ).container;
    };
    expect(drawn("regions").textContent).toContain("South");
    const trend = drawn("trend");
    expect(trend.querySelector(".chart-legend")?.textContent).toContain("North");
    // A screen reader still reads the chart's values, with nothing to open.
    const readings = trend.querySelector(".sr-only table");
    expect(readings?.textContent).toContain("South");
    expect(readings?.textContent).toContain("4");
    expect(trend.querySelector("[role='img']")).toHaveAttribute(
      "aria-label",
      "line chart with 2 series. Its values follow.",
    );
    expect(drawn("kyoto").querySelector(".canvas-map__stops")?.textContent).toContain(
      "Kiyomizu-dera",
    );
    // The code is drawn with its language and no copy control, and the path is plain code.
    const words = drawn("words");
    expect(words.querySelector(".code-block__language")).toHaveTextContent("ts");
    expect(words.querySelector(".code-block__pre")).toHaveTextContent("const launch = 182;");
    expect(words.querySelector("code")).toHaveTextContent("src/app/routes.ts:7");
    // A formula keeps its name on a group.
    expect(drawn("bayes").querySelector(".canvas-block__math-display")).toHaveAttribute(
      "role",
      "group",
    );
  });
});
