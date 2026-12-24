import type { CanvasBlock, CanvasDeckBlock } from "@octant/contracts/canvas";
import { lazy, Suspense, useRef, useState, type CSSProperties } from "react";
import { Play } from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import type { DesignAssetRuntime } from "./designDocument";
import type { DesignRunRuntime } from "./designRunningFrame";
import type { DeckSlideEntry } from "./DeckSlide";

// The player, its slides, and the audience window load when Present is
// pressed: a deck's card in a thread offers Present without them.
const LazyDeckPlayer = lazy(() =>
  import("./DeckPlayer").then((module) => ({ default: module.DeckPlayer })),
);

/** The deck's slides with the blocks they show, leaving out a slide whose block is gone. */
export function deckSlides(
  block: CanvasDeckBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<DeckSlideEntry> {
  const byId = new Map(blocks.map((candidate) => [String(candidate.blockId), candidate]));
  return block.slides.flatMap((slide) => {
    const placed = byId.get(String(slide.blockId));
    return placed === undefined ? [] : [{ slide, block: placed }];
  });
}

/**
 * Present and the player it opens: in the deck's own header, and on the
 * deck's card in a thread, where the only Present was a picture of this
 * button inside the card's miniature. It is the deck's primary button in its
 * header, and the plain icon and label among the card's other actions.
 */
export function DeckPresent(props: {
  readonly block: CanvasDeckBlock;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly presentTitle?: string;
  readonly designAssetRuntime?: DesignAssetRuntime;
  /** Runs a slide that runs script, after the presenter chooses Run. */
  readonly designRunRuntime?: DesignRunRuntime;
  readonly designSystemStyle?: CSSProperties;
  readonly className?: string;
  /** The deck's own header, where presenting is the one thing to do first. */
  readonly primary?: boolean;
}) {
  const [presenting, setPresenting] = useState(false);
  const presentButton = useRef<HTMLButtonElement>(null);
  const slides = deckSlides(props.block, props.blocks);
  const notes = props.block.slides.some((slide) => slide.notes !== undefined);
  return (
    <>
      <OctantButton
        {...(props.className === undefined ? {} : { className: props.className })}
        disabled={slides.length === 0}
        onClick={() => setPresenting(true)}
        ref={presentButton}
        type="button"
        variant={props.primary === true ? "solid" : "ghost"}
      >
        <Play aria-hidden="true" size={16} />
        Present
      </OctantButton>
      <OctantDialogPresence>
        {presenting && slides.length > 0 ? (
          <Suspense fallback={null}>
            <LazyDeckPlayer
              block={props.block}
              title={props.presentTitle ?? props.block.title}
              slides={slides}
              {...(props.designAssetRuntime === undefined
                ? {}
                : { designAssetRuntime: props.designAssetRuntime })}
              {...(props.designRunRuntime === undefined
                ? {}
                : { designRunRuntime: props.designRunRuntime })}
              hasNotes={notes}
              {...(props.designSystemStyle === undefined
                ? {}
                : { designSystemStyle: props.designSystemStyle })}
              onClose={() => setPresenting(false)}
              restoreFocus={presentButton}
            />
          </Suspense>
        ) : null}
      </OctantDialogPresence>
    </>
  );
}
