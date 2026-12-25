import type { CanvasBlock, CanvasDeckBlock } from "@octant/contracts/canvas";
import { Fragment, useContext, useState, type CSSProperties } from "react";
import { OctantIconButton } from "../../ui/base/OctantButton";
import { MessageSquare } from "../../ui/icons";
import { CanvasSelectionAskContext } from "../selectionAsk/canvasSelectionAsk";
import { SelectionAskBar } from "../selectionAsk/SelectionAskBar";
import { CopyDrawnPictureButton } from "./CanvasCopyButtons";
import type { DesignAssetRuntime } from "./designDocument";
import type { DesignRunRuntime } from "./designRunningFrame";
import { DeckPresent, deckSlides } from "./DeckPresent";
import { DeckSlideView, type DeckSlideEntry } from "./DeckSlide";

/**
 * A deck presents the document's own blocks as one ordered set of slides,
 * each drawn at 1920 by 1080 in the Canvas's look: a design's frame, or a
 * typed block in its layout with a title and a takeaway. The document shows
 * them as a grid of pictures in order; Present walks them across blocks with their
 * builds and transitions, and a presenter view puts the audience's slide on
 * another display. A plain design block keeps its own Present unchanged.
 */

/** A slide's width in the document's grid, in CSS pixels: large enough to judge its headings. */
const THUMBNAIL_WIDTH = 280;

export function DeckBlock(props: {
  readonly block: CanvasDeckBlock;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  /**
   * The name Present's header reads, when it is not the deck's own title: the
   * document's name, where the deck's title is that name cut short.
   */
  readonly presentTitle?: string;
  readonly designAssetRuntime?: DesignAssetRuntime;
  /**
   * Runs a slide that runs script in Present, after the presenter chooses
   * Run. The list's thumbnails are always stills.
   */
  readonly designRunRuntime?: DesignRunRuntime;
  /** The document's design system colours; the player opens outside the document. */
  readonly designSystemStyle?: CSSProperties;
}) {
  const slides = deckSlides(props.block, props.blocks);
  // Where the host draws slides, each copies as the picture it draws.
  const slidePicture = props.designAssetRuntime?.slidePicture;
  // A slide offers to ask the agent about it where the Canvas tab can send.
  const asks = useContext(CanvasSelectionAskContext) !== undefined;
  const [asking, setAsking] = useState<string | undefined>(undefined);
  return (
    <section
      aria-label={`${props.block.title}, deck`}
      aria-roledescription="deck"
      className="canvas-deck"
      data-block-kind="deck"
    >
      <header className="canvas-deck__header">
        <h3 className="canvas-deck__title">{props.block.title}</h3>
        <span className="canvas-deck__meta">{`${String(slides.length)} slides`}</span>
        <DeckPresent
          primary
          block={props.block}
          blocks={props.blocks}
          {...(props.presentTitle === undefined ? {} : { presentTitle: props.presentTitle })}
          {...(props.designAssetRuntime === undefined
            ? {}
            : { designAssetRuntime: props.designAssetRuntime })}
          {...(props.designRunRuntime === undefined
            ? {}
            : { designRunRuntime: props.designRunRuntime })}
          {...(props.designSystemStyle === undefined
            ? {}
            : { designSystemStyle: props.designSystemStyle })}
        />
      </header>
      <ol className="canvas-deck__list">
        {slides.map((entry, index) => {
          const slideId = String(entry.slide.slideId);
          return (
            <Fragment key={slideId}>
              <li className="canvas-deck__slide">
                {/* A picture of the slide: Present is where it is read, so the
                    thumbnail holds no focus and names nothing twice. The preview
                    measures a design slide's frame through its host. */}
                <span
                  aria-hidden="true"
                  className="canvas-deck__thumb"
                  data-canvas-design={
                    entry.block.kind === "design" ? entry.block.blockId : undefined
                  }
                  inert
                >
                  <DeckSlideView
                    count={slides.length}
                    deck={props.block}
                    entry={entry}
                    position={index + 1}
                    width={THUMBNAIL_WIDTH}
                    {...(props.designAssetRuntime === undefined
                      ? {}
                      : { designAssetRuntime: props.designAssetRuntime })}
                  />
                </span>
                <span className="canvas-deck__text">
                  <span className="canvas-deck__index">{String(index + 1)}</span>
                  <span className="canvas-deck__label" title={slideLabel(entry)}>
                    {slideLabel(entry)}
                  </span>
                  {entry.slide.notes === undefined ? null : (
                    <span className="canvas-deck__notes">{entry.slide.notes}</span>
                  )}
                </span>
                {slidePicture === undefined && !asks ? null : (
                  <span className="canvas-deck__tools">
                    {slidePicture === undefined ? null : (
                      <CopyDrawnPictureButton
                        context={`slide ${String(index + 1)}, ${slideLabel(entry)}`}
                        picture={() => slidePicture(props.block.blockId, entry.slide.slideId)}
                      />
                    )}
                    {asks ? (
                      <OctantIconButton
                        aria-expanded={asking === slideId}
                        label={`Ask the agent about slide ${String(index + 1)}`}
                        onClick={() =>
                          setAsking((current) => (current === slideId ? undefined : slideId))
                        }
                        size="icon-sm"
                        type="button"
                      >
                        <MessageSquare aria-hidden="true" size={16} />
                      </OctantIconButton>
                    ) : null}
                  </span>
                )}
              </li>
              {/* The question stands on a row of its own under the row its slide
                  is in; the slides after it keep their places. */}
              {asks && asking === slideId ? (
                <li className="canvas-deck__asking">
                  <SelectionAskBar
                    part={{
                      kind: "slide",
                      blockId: props.block.blockId,
                      slideBlockId: entry.block.blockId,
                      position: index + 1,
                      title: slideLabel(entry),
                    }}
                  />
                </li>
              ) : null}
            </Fragment>
          );
        })}
      </ol>
    </section>
  );
}

/** What a slide is called: its own title, else the frame, variant, or block it shows. */
function slideLabel({ slide, block }: DeckSlideEntry): string {
  if (slide.title !== undefined) return slide.title;
  if (block.kind === "design" && slide.frameId !== undefined) {
    return `${block.title} — ${
      block.frames.find((frame) => String(frame.frameId) === String(slide.frameId))?.title ??
      String(slide.frameId)
    }`;
  }
  if (block.kind === "mockup" && slide.variantId !== undefined) {
    return `${block.title} — ${
      block.variants?.find((variant) => String(variant.variantId) === String(slide.variantId))
        ?.label ?? String(slide.variantId)
    }`;
  }
  return slideName(block);
}

/**
 * What a slide is called in the list: the block's own title or label, else
 * its kind in words. The raw kind ("metric") read as an internal name.
 */
function slideName(block: CanvasBlock): string {
  if ("title" in block && typeof block.title === "string" && block.title !== "") return block.title;
  if ("label" in block && typeof block.label === "string" && block.label !== "") return block.label;
  const words = block.kind.replaceAll("-", " ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}
