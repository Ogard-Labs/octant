import "../../styles/canvas-deck-print.css";
import type { CanvasBlockId, CanvasDeckBlock, CanvasDefinition } from "@octant/contracts/canvas";
import { CANVAS_DECK_SLIDE_SIZE, canvasDeckSlideBlocks } from "@octant/domain";
import { canvasDesignSystemStyle, canvasLookScheme } from "../canvasDesignSystemStyle";
import { CanvasLookContext } from "../canvasLookContext";
import type { DesignAssetRuntime } from "./designDocument";
import type { DesignRunRuntime } from "./designRunningFrame";
import { DeckSlideView } from "./DeckSlide";

/** Each slide the host cuts a picture from, or prints as one page. */
export const DECK_PRINT_SLIDE_SELECTOR = ".canvas-deck-print__slide";

/**
 * A deck's slides one after another at 1920 by 1080, in the Canvas's look,
 * for the host's browser: it cuts a PNG from each, and prints each as one
 * 16:9 page of the deck's PDF. Every slide is drawn finished, without its
 * notes, and a design slide is drawn for print (see `DeckSlideView`). A
 * slide that runs script runs its page here, from the run runtime the host
 * gave this page, so its picture is the page's still.
 */
export function DeckPrintSlides(props: {
  readonly definition: CanvasDefinition;
  readonly deckBlockId: CanvasBlockId;
  readonly designAssetRuntime?: DesignAssetRuntime;
  readonly designRunRuntime?: DesignRunRuntime;
}) {
  const deck = props.definition.blocks.find(
    (block): block is CanvasDeckBlock =>
      block.kind === "deck" && block.blockId === props.deckBlockId,
  );
  if (deck === undefined) return null;
  const entries = canvasDeckSlideBlocks(deck, props.definition.blocks);
  const designSystem = props.definition.designSystem;
  const look = canvasLookScheme(designSystem);
  return (
    <CanvasLookContext.Provider value={look === undefined ? undefined : designSystem}>
      <div
        aria-label={deck.title}
        className="canvas-deck-print"
        data-look={look}
        style={canvasDesignSystemStyle(designSystem)}
      >
        {entries.map((entry, index) => (
          <section
            className="canvas-deck-print__slide"
            data-slide-id={String(entry.slide.slideId)}
            key={String(entry.slide.slideId)}
          >
            <DeckSlideView
              count={entries.length}
              deck={deck}
              entry={entry}
              position={index + 1}
              print
              width={CANVAS_DECK_SLIDE_SIZE.width}
              {...(props.designAssetRuntime === undefined
                ? {}
                : { designAssetRuntime: props.designAssetRuntime })}
              {...(props.designRunRuntime === undefined
                ? {}
                : { designRunRuntime: props.designRunRuntime })}
            />
          </section>
        ))}
      </div>
    </CanvasLookContext.Provider>
  );
}
