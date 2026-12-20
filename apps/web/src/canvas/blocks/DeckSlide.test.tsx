import { render } from "@testing-library/react";
import { decodeCanvasBlock, type CanvasDeckBlock } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import { canvasFixture } from "../test-fixtures";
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
