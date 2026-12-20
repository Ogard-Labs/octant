import {
  CANVAS_DESIGN_VIEWPORT,
  type CanvasBlock,
  type CanvasDeckBlock,
} from "@octant/contracts/canvas";
import {
  CANVAS_MOCKUP_DEVICE_NAME,
  canvasMockupCallouts,
  canvasMockupFrames,
} from "@octant/domain";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronLeft, ChevronRight, Play, X } from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import type { DesignAssetRuntime } from "./designDocument";
import { DesignFrameView, FullscreenButton, useFullscreen, useSize } from "./DesignBlock";
import { MockupFrame } from "./MockupBlock";
import { CanvasBlockRenderer } from "./CanvasBlock";

/**
 * A deck presents the document's own blocks as one ordered set of slides: a
 * design's frame or a mockup's screen at its own size, a data block as the
 * surface it already is. Present walks the slides across blocks — the design
 * player's anatomy, with the presenter's notes — and a plain design block
 * keeps its own Present unchanged.
 */

export function DeckBlock(props: {
  readonly block: CanvasDeckBlock;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  /**
   * The name Present's header reads, when it is not the deck's own title: the
   * document's name, where the deck's title is that name cut short.
   */
  readonly presentTitle?: string;
  readonly designAssetRuntime?: DesignAssetRuntime;
  /** The document's design system colours; the player opens outside the document. */
  readonly designSystemStyle?: CSSProperties;
}) {
  const slides = deckSlides(props.block, props.blocks);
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
          block={props.block}
          blocks={props.blocks}
          {...(props.presentTitle === undefined ? {} : { presentTitle: props.presentTitle })}
          {...(props.designAssetRuntime === undefined
            ? {}
            : { designAssetRuntime: props.designAssetRuntime })}
          {...(props.designSystemStyle === undefined
            ? {}
            : { designSystemStyle: props.designSystemStyle })}
        />
      </header>
      <ol className="canvas-deck__list">
        {slides.map(({ slide, block }, index) => (
          <li className="canvas-deck__slide" key={String(slide.slideId)}>
            <DeckSlideThumbnail
              block={block}
              slide={slide}
              {...(props.designAssetRuntime === undefined
                ? {}
                : { designAssetRuntime: props.designAssetRuntime })}
            />
            <span className="canvas-deck__index">{String(index + 1)}</span>
            <span className="canvas-deck__text">
              <span className="canvas-deck__label">
                {block.kind === "design" && slide.frameId !== undefined
                  ? `${block.title} — ${
                      block.frames.find((frame) => String(frame.frameId) === String(slide.frameId))
                        ?.title ?? String(slide.frameId)
                    }`
                  : block.kind === "mockup" && slide.variantId !== undefined
                    ? `${block.title} — ${
                        block.variants?.find(
                          (variant) => String(variant.variantId) === String(slide.variantId),
                        )?.label ?? String(slide.variantId)
                      }`
                    : slideName(block)}
              </span>
              {slide.notes === undefined ? null : (
                <span className="canvas-deck__notes">{slide.notes}</span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function deckSlides(block: CanvasDeckBlock, blocks: ReadonlyArray<CanvasBlock>) {
  const byId = new Map(blocks.map((candidate) => [String(candidate.blockId), candidate]));
  return block.slides.flatMap((slide) => {
    const placed = byId.get(String(slide.blockId));
    return placed === undefined ? [] : [{ slide, block: placed }];
  });
}

/**
 * Present and the player it opens: in the deck's own header, and on the
 * deck's card in a thread, where the only Present was a picture of this
 * button inside the card's miniature. Both are the plain icon and label, as
 * a flow's Play is: a grey fill in one place and none in the other read as
 * two actions.
 */
export function DeckPresent(props: {
  readonly block: CanvasDeckBlock;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly presentTitle?: string;
  readonly designAssetRuntime?: DesignAssetRuntime;
  readonly designSystemStyle?: CSSProperties;
  readonly className?: string;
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
        variant="ghost"
      >
        <Play aria-hidden="true" size={16} />
        Present
      </OctantButton>
      <OctantDialogPresence>
        {presenting && slides.length > 0 ? (
          <DeckPlayer
            block={props.block}
            title={props.presentTitle ?? props.block.title}
            slides={slides}
            {...(props.designAssetRuntime === undefined
              ? {}
              : { designAssetRuntime: props.designAssetRuntime })}
            hasNotes={notes}
            {...(props.designSystemStyle === undefined
              ? {}
              : { designSystemStyle: props.designSystemStyle })}
            onClose={() => setPresenting(false)}
            restoreFocus={presentButton}
          />
        ) : null}
      </OctantDialogPresence>
    </>
  );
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

function DeckPlayer(props: {
  readonly block: CanvasDeckBlock;
  readonly title: string;
  readonly slides: ReadonlyArray<{
    readonly slide: CanvasDeckBlock["slides"][number];
    readonly block: CanvasBlock;
  }>;
  readonly designAssetRuntime?: DesignAssetRuntime;
  readonly hasNotes: boolean;
  readonly designSystemStyle?: CSSProperties;
  readonly onClose: () => void;
  readonly restoreFocus: RefObject<HTMLButtonElement | null>;
}) {
  const { slides } = props;
  const [index, setIndex] = useState(0);
  const [notesShown, setNotesShown] = useState(false);
  const fullscreen = useFullscreen<HTMLDivElement>();
  // The slide is the largest 16:9 box the stage holds (drawn by the
  // stylesheet from the stage's own size); what it shows scales to fit it.
  const [slideRef, slideBox] = useSize();
  // Focus starts on the stage, not the bar's first button: the arrow keys
  // move the slides, and a ring on Notes after ArrowRight read as if the key
  // had moved focus along the bar.
  const stageRef = useRef<HTMLDivElement>(null);
  const last = slides.length - 1;
  const step = useCallback(
    (by: number) => {
      setIndex((value) => Math.min(last, Math.max(0, value + by)));
    },
    [last],
  );
  // The page's keys move the slides while the player is open, so they still
  // work after the last Next button is disabled and focus falls to the page.
  // A control that reads arrows itself (a field, a slider, a tab strip) keeps
  // them. The player listens before the page does: the pane it opened from
  // also reads arrow keys, and ArrowRight left the count at "1 / 2".
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest(
            "input, textarea, select, [contenteditable='true'], [role='slider'], [role='tablist'], [role='tab'], [role='grid']",
          ) !== null)
      ) {
        return;
      }
      const by =
        event.key === "ArrowRight" || event.key === "PageDown"
          ? 1
          : event.key === "ArrowLeft" || event.key === "PageUp"
            ? -1
            : 0;
      if (by === 0) return;
      event.preventDefault();
      event.stopPropagation();
      step(by);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [step]);
  const current = slides[index];
  const slide = current?.slide;
  const block = current?.block;
  const notes = slide?.notes;
  // A design frame is drawn at its declared viewport (honoring per-frame
  // customSize), scaled to fit the stage as the design player scales a slide.
  const designViewport =
    block?.kind === "design"
      ? ((slide?.frameId === undefined
          ? block.frames[0]
          : block.frames.find((candidate) => String(candidate.frameId) === String(slide.frameId))
        )?.customSize ?? CANVAS_DESIGN_VIEWPORT[block.size === "document" ? "desktop" : block.size])
      : undefined;
  const designScale =
    designViewport === undefined || slideBox === undefined
      ? 1
      : Math.min(slideBox.width / designViewport.width, slideBox.height / designViewport.height);
  // A mockup slide shows the variant the deck names — the first frame only when
  // the block declares none.
  const mockupFrames = block?.kind === "mockup" ? canvasMockupFrames(block) : [];
  const namedFrame =
    slide?.variantId === undefined
      ? mockupFrames[0]
      : mockupFrames.find((frame) => frame.key === String(slide.variantId));
  return (
    <OctantDialog
      className="canvas-deck-player"
      initialFocus={stageRef}
      label={`Presenting ${props.title}`}
      onClose={props.onClose}
      open
      restoreFocus={props.restoreFocus}
    >
      <div
        className="canvas-deck-player__body"
        // A look's style names its scheme; the mark sets the look's faces.
        data-look={props.designSystemStyle?.colorScheme}
        ref={fullscreen.ref}
        style={props.designSystemStyle}
      >
        <header className="canvas-deck-player__bar">
          <span className="canvas-deck-player__title">{props.title}</span>
          <span aria-live="polite" className="canvas-deck-player__position">
            {`${String(index + 1)} / ${String(last + 1)}`}
          </span>
          <div className="canvas-deck-player__actions">
            {props.hasNotes ? (
              <OctantButton
                aria-pressed={notesShown}
                onClick={() => setNotesShown((shown) => !shown)}
                type="button"
                variant="ghost"
              >
                Notes
              </OctantButton>
            ) : null}
            <OctantButton
              aria-label="Previous slide"
              disabled={index === 0}
              onClick={() => step(-1)}
              size="icon"
              type="button"
              variant="ghost"
            >
              <ChevronLeft aria-hidden="true" size={16} />
            </OctantButton>
            <OctantButton
              aria-label="Next slide"
              disabled={index === last}
              onClick={() => step(1)}
              size="icon"
              type="button"
              variant="ghost"
            >
              <ChevronRight aria-hidden="true" size={16} />
            </OctantButton>
            <FullscreenButton fullscreen={fullscreen} size="icon" />
            <OctantButton
              aria-label="Stop presenting"
              onClick={props.onClose}
              size="icon"
              title="Stop presenting (Esc)"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" size={16} />
            </OctantButton>
          </div>
        </header>
        <div
          aria-label={`Slide ${String(index + 1)} of ${String(last + 1)}`}
          className="canvas-deck-player__stage"
          ref={stageRef}
          role="group"
          tabIndex={-1}
        >
          <div className="canvas-deck-player__slide" ref={slideRef}>
            {block === undefined ? null : block.kind === "design" &&
              slide?.frameId !== undefined ? (
              <DesignFrameView
                {...(props.designAssetRuntime === undefined
                  ? {}
                  : { assetRuntime: props.designAssetRuntime })}
                block={block}
                frameId={String(slide.frameId)}
                scale={designScale}
              />
            ) : block.kind === "mockup" && namedFrame !== undefined ? (
              <FitToSlide
                className="canvas-deck-player__mockup"
                device={block.size === undefined ? block.device : "custom"}
                slide={slideBox}
              >
                <MockupFrame
                  block={block}
                  callouts={canvasMockupCallouts(block)}
                  deviceDetail={
                    block.size === undefined
                      ? CANVAS_MOCKUP_DEVICE_NAME[block.device]
                      : `${String(block.size.width)} × ${String(block.size.height)}`
                  }
                  frame={namedFrame}
                />
              </FitToSlide>
            ) : (
              <FitToSlide className="canvas-deck-player__data" slide={slideBox}>
                <CanvasBlockRenderer block={block} />
              </FitToSlide>
            )}
          </div>
        </div>
        {notesShown && notes !== undefined ? (
          <p className="canvas-deck-player__notes">{notes}</p>
        ) : null}
      </div>
    </OctantDialog>
  );
}

/**
 * A slide's content at the size it lays out at, scaled as one picture to fill
 * the slide. A mockup or a data block drawn at its own size stood small in
 * the middle of a large slide.
 */
function FitToSlide(props: {
  readonly className: string;
  readonly device?: string;
  readonly slide: { readonly width: number; readonly height: number } | undefined;
  readonly children: ReactNode;
}) {
  const [contentRef, content] = useSize();
  // Read and fill a little short of the slide's edges, and never past twice
  // the content's own size, where text and hairlines grow soft.
  const scale =
    props.slide === undefined || content === undefined || content.height === 0
      ? 1
      : Math.min(
          2,
          (props.slide.width * 0.9) / content.width,
          (props.slide.height * 0.9) / content.height,
        );
  return (
    <div
      className={props.className}
      data-device={props.device}
      ref={contentRef}
      style={{ transform: `scale(${String(scale)})` }}
    >
      {props.children}
    </div>
  );
}

/**
 * A slide in the deck's list, drawn as Present draws it into a 160px 16:9
 * picture. It is a picture only: nothing in it takes focus or a pointer.
 */
function DeckSlideThumbnail(props: {
  readonly slide: CanvasDeckBlock["slides"][number];
  readonly block: CanvasBlock;
  readonly designAssetRuntime?: DesignAssetRuntime;
}) {
  const { slide, block } = props;
  const box = DECK_THUMBNAIL_BOX;
  let picture: ReactNode;
  if (block.kind === "design" && slide.frameId !== undefined) {
    const frame = block.frames.find(
      (candidate) => String(candidate.frameId) === String(slide.frameId),
    );
    const viewport =
      frame?.customSize ??
      CANVAS_DESIGN_VIEWPORT[block.size === "document" ? "desktop" : block.size];
    picture = (
      <DesignFrameView
        {...(props.designAssetRuntime === undefined
          ? {}
          : { assetRuntime: props.designAssetRuntime })}
        block={block}
        frameId={String(slide.frameId)}
        scale={Math.min(box.width / viewport.width, box.height / viewport.height)}
      />
    );
  } else if (block.kind === "mockup" && mockupFrame(block, slide) !== undefined) {
    const frame = mockupFrame(block, slide);
    picture =
      frame === undefined ? null : (
        <FitToSlide
          className="canvas-deck-player__mockup"
          device={block.size === undefined ? block.device : "custom"}
          slide={box}
        >
          <MockupFrame
            block={block}
            callouts={canvasMockupCallouts(block)}
            deviceDetail={
              block.size === undefined
                ? CANVAS_MOCKUP_DEVICE_NAME[block.device]
                : `${String(block.size.width)} × ${String(block.size.height)}`
            }
            frame={frame}
          />
        </FitToSlide>
      );
  } else {
    picture = (
      <FitToSlide className="canvas-deck-player__data" slide={box}>
        <CanvasBlockRenderer block={block} />
      </FitToSlide>
    );
  }
  return (
    <span aria-hidden="true" className="canvas-deck__thumb" inert>
      {picture}
    </span>
  );
}

const DECK_THUMBNAIL_BOX = { width: 160, height: 90 } as const;

function mockupFrame(
  block: Extract<CanvasBlock, { readonly kind: "mockup" }>,
  slide: CanvasDeckBlock["slides"][number],
) {
  const frames = canvasMockupFrames(block);
  return slide.variantId === undefined
    ? frames[0]
    : frames.find((candidate) => candidate.key === String(slide.variantId));
}
