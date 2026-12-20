import { act, render } from "@testing-library/react";
import { createPortal } from "react-dom";
import {
  decodeCanvasBlock,
  decodeCanvasBlockId,
  decodeCanvasDefinition,
  type CanvasDeckBlock,
} from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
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
