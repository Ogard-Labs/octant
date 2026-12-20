import type { CanvasBlock, CanvasDeckBlock } from "@octant/contracts/canvas";
import { canvasDeckSlideSteps } from "@octant/domain";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Play, X } from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import type { DesignAssetRuntime } from "./designDocument";
import { FullscreenButton, useFullscreen, useSize } from "./DesignBlock";
import { DeckSlideView, useReducedMotion, type DeckSlideEntry } from "./DeckSlide";
import { openPresentAudience, type PresentAudience } from "./presentAudience";

/**
 * A deck presents the document's own blocks as one ordered set of slides,
 * each drawn at 1920 by 1080 in the Canvas's look: a design's frame, or a
 * typed block in its layout with a title and a takeaway. The document shows
 * them as thumbnails in order; Present walks them across blocks with their
 * builds and transitions, and a presenter view puts the audience's slide on
 * another display. A plain design block keeps its own Present unchanged.
 */

/** A thumbnail's width in the document's list of slides, in CSS pixels. */
const THUMBNAIL_WIDTH = 160;

/**
 * The stage's slide width before it is measured: nothing until the first
 * measure, which lands before the next frame; a page that cannot measure
 * draws the slide at half its size.
 */
const UNMEASURED_STAGE_WIDTH = typeof ResizeObserver === "undefined" ? 960 : 0;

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
        {slides.map((entry, index) => (
          <li className="canvas-deck__slide" key={String(entry.slide.slideId)}>
            {/* A picture of the slide: Present is where it is read, so the
                thumbnail holds no focus and names nothing twice. The preview
                measures a design slide's frame through its host. */}
            <span
              aria-hidden="true"
              className="canvas-deck__thumb"
              data-canvas-design={entry.block.kind === "design" ? entry.block.blockId : undefined}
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
            <span className="canvas-deck__index">{String(index + 1)}</span>
            <span className="canvas-deck__text">
              <span className="canvas-deck__label">{slideLabel(entry)}</span>
              {entry.slide.notes === undefined ? null : (
                <span className="canvas-deck__notes">{entry.slide.notes}</span>
              )}
            </span>
          </li>
        ))}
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

function deckSlides(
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
  readonly slides: ReadonlyArray<DeckSlideEntry>;
  readonly designAssetRuntime?: DesignAssetRuntime;
  readonly hasNotes: boolean;
  readonly designSystemStyle?: CSSProperties;
  readonly onClose: () => void;
  readonly restoreFocus: RefObject<HTMLButtonElement | null>;
}) {
  const { slides } = props;
  const [at, setAt] = useState({ index: 0, step: 0 });
  const [notesShown, setNotesShown] = useState(false);
  const [audience, setAudience] = useState<PresentAudience | undefined>(undefined);
  const [audienceRefused, setAudienceRefused] = useState(false);
  const fullscreen = useFullscreen<HTMLDivElement>();
  // The slide is the largest 16:9 box the stage holds (drawn by the
  // stylesheet from the stage's own size); what it shows scales to fit it.
  const [slideRef, slideBox] = useSize();
  // Focus starts on the stage, not the bar's first button: the arrow keys
  // move the slides, and a ring on Notes after ArrowRight read as if the key
  // had moved focus along the bar.
  const stageRef = useRef<HTMLDivElement>(null);
  const last = slides.length - 1;
  const stepsOf = useCallback(
    (index: number) => {
      const slide = slides[index]?.slide;
      return slide === undefined ? 0 : canvasDeckSlideSteps(slide);
    },
    [slides],
  );
  // Next shows the slide's next build, then the next slide; Previous takes a
  // build back, then shows the slide before finished, as it was left.
  const step = useCallback(
    (by: number) => {
      setAt((current) => {
        if (by > 0) {
          if (current.step < stepsOf(current.index)) {
            return { index: current.index, step: current.step + 1 };
          }
          return current.index < last ? { index: current.index + 1, step: 0 } : current;
        }
        if (current.step > 0) return { index: current.index, step: current.step - 1 };
        return current.index > 0
          ? { index: current.index - 1, step: stepsOf(current.index - 1) }
          : current;
      });
    },
    [last, stepsOf],
  );
  // The page's keys move the slides while the player is open, so they still
  // work after the last Next button is disabled and focus falls to the page.
  // A control that reads arrows itself (a field, a slider, a tab strip) keeps
  // them. The player listens before the page does: the pane it opened from
  // also reads arrow keys, and ArrowRight left the count at "1 / 2".
  const onKey = useCallback(
    (event: KeyboardEvent) => {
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
        event.key === "ArrowRight" || event.key === "PageDown" || event.key === " "
          ? 1
          : event.key === "ArrowLeft" || event.key === "PageUp"
            ? -1
            : 0;
      if (by === 0) return;
      event.preventDefault();
      event.stopPropagation();
      step(by);
    },
    [step],
  );
  useEffect(() => {
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onKey]);
  // The audience display takes the same keys, for a clicker aimed at it.
  useEffect(() => {
    if (audience === undefined) return;
    return audience.listen(onKey, () => setAudience(undefined));
  }, [audience, onKey]);
  // Present ending closes the audience display with it.
  useEffect(() => () => audience?.close(), [audience]);
  const togglePresenterView = () => {
    if (audience !== undefined) {
      audience.close();
      setAudience(undefined);
      return;
    }
    const opened = openPresentAudience(props.title);
    setAudienceRefused(opened === undefined);
    setAudience(opened);
  };
  const index = at.index;
  const current = slides[index];
  const next = slides[index + 1];
  const notes = current?.slide.notes;
  const steps = stepsOf(index);
  const atEnd = index === last && at.step >= steps;
  const presenting = audience !== undefined;
  const slideView = (
    width: number,
    entry: DeckSlideEntry,
    position: number,
    shownStep?: number,
  ) => (
    <DeckSlideView
      count={slides.length}
      deck={props.block}
      entry={entry}
      position={position}
      width={width}
      {...(shownStep === undefined ? {} : { step: shownStep })}
      {...(props.designAssetRuntime === undefined
        ? {}
        : { designAssetRuntime: props.designAssetRuntime })}
    />
  );
  const stageWidth =
    slideBox === undefined
      ? UNMEASURED_STAGE_WIDTH
      : Math.min(slideBox.width, (slideBox.height * 16) / 9);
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
        data-presenter={presenting ? "true" : undefined}
        ref={fullscreen.ref}
        style={props.designSystemStyle}
      >
        <header className="canvas-deck-player__bar">
          <span className="canvas-deck-player__title">{props.title}</span>
          <span aria-live="polite" className="canvas-deck-player__position">
            {`${String(index + 1)} / ${String(last + 1)}`}
          </span>
          {steps > 0 ? (
            <span className="canvas-deck-player__builds">{`Build ${String(at.step)} of ${String(steps)}`}</span>
          ) : null}
          <div className="canvas-deck-player__actions">
            <OctantButton
              aria-pressed={presenting}
              onClick={togglePresenterView}
              title="Show the slides on another window or display, and the notes and next slide here"
              type="button"
              variant="ghost"
            >
              Presenter view
            </OctantButton>
            {props.hasNotes && !presenting ? (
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
              disabled={index === 0 && at.step === 0}
              onClick={() => step(-1)}
              size="icon"
              type="button"
              variant="ghost"
            >
              <ChevronLeft aria-hidden="true" size={16} />
            </OctantButton>
            <OctantButton
              aria-label="Next slide"
              disabled={atEnd}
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
        {audienceRefused ? (
          <p className="canvas-deck-player__note" role="status">
            The audience window could not open. Allow pop-ups for Octant and try again.
          </p>
        ) : null}
        <div
          aria-label={`Slide ${String(index + 1)} of ${String(last + 1)}`}
          className="canvas-deck-player__stage"
          ref={stageRef}
          role="group"
          tabIndex={-1}
        >
          <div className="canvas-deck-player__slide" ref={slideRef}>
            {current === undefined || stageWidth === 0 ? null : (
              <TransitionStage
                at={at}
                transition={props.block.transition ?? "none"}
                width={stageWidth}
                render={(shown) => {
                  const entry = slides[shown.index];
                  return entry === undefined
                    ? null
                    : slideView(stageWidth, entry, shown.index + 1, shown.step);
                }}
              />
            )}
          </div>
          {presenting ? (
            <aside aria-label="Presenter" className="canvas-deck-player__presenter">
              <PresenterClock />
              <section aria-label="Next slide" className="canvas-deck-player__next">
                <h3>{next === undefined ? "End of deck" : "Next"}</h3>
                {next === undefined ? null : slideView(320, next, index + 2)}
              </section>
              <section aria-label="Notes" className="canvas-deck-player__presenter-notes">
                <h3>Notes</h3>
                <p>{notes ?? "No notes for this slide."}</p>
              </section>
            </aside>
          ) : null}
        </div>
        {!presenting && notesShown && notes !== undefined ? (
          <p className="canvas-deck-player__notes">{notes}</p>
        ) : null}
      </div>
      {audience === undefined || current === undefined
        ? null
        : createPortal(
            <AudienceSlide
              audience={audience}
              designSystemStyle={props.designSystemStyle}
              render={(width) => (
                <TransitionStage
                  at={at}
                  transition={props.block.transition ?? "none"}
                  width={width}
                  render={(shown) => {
                    const entry = slides[shown.index];
                    return entry === undefined
                      ? null
                      : slideView(width, entry, shown.index + 1, shown.step);
                  }}
                />
              )}
            />,
            audience.root,
          )}
    </OctantDialog>
  );
}

/** How long a transition between slides takes; the build entrances share the panel's duration. */
const TRANSITION_MS = 300;

/**
 * The shown slide, and while a transition runs the slide it replaces, layered
 * so a fade crosses them and a push moves one out as the other comes in. A
 * build step changes no slide and never transitions. Reduce motion cuts.
 */
function TransitionStage(props: {
  readonly at: { readonly index: number; readonly step: number };
  readonly transition: "none" | "fade" | "push";
  readonly width: number;
  readonly render: (at: { readonly index: number; readonly step: number }) => ReactNode;
}) {
  const reduced = useReducedMotion();
  const [leaving, setLeaving] = useState<
    { readonly index: number; readonly step: number; readonly forward: boolean } | undefined
  >(undefined);
  // Kept from the last render, so the slide being left is known while the
  // new one is first drawn: set during render, the stage never flashes empty
  // between them.
  const [shown, setShown] = useState(props.at);
  if (shown.index !== props.at.index || shown.step !== props.at.step) {
    if (shown.index !== props.at.index && props.transition !== "none" && !reduced) {
      setLeaving({ ...shown, forward: props.at.index > shown.index });
    }
    setShown(props.at);
  }
  useEffect(() => {
    if (leaving === undefined) return;
    const timer = window.setTimeout(() => setLeaving(undefined), TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  const direction = leaving === undefined ? undefined : leaving.forward ? "forward" : "back";
  return (
    <div
      className="canvas-deck-player__layers"
      data-direction={direction}
      data-transition={leaving === undefined ? undefined : props.transition}
      style={{ width: props.width, height: (props.width * 9) / 16 }}
    >
      {leaving === undefined ? null : (
        <div aria-hidden="true" className="canvas-deck-player__layer" data-layer="leaving" inert>
          {props.render(leaving)}
        </div>
      )}
      <div className="canvas-deck-player__layer" data-layer="shown" key={props.at.index}>
        {props.render(props.at)}
      </div>
    </div>
  );
}

/** The time since the presenter view opened, as the presenter keeps to their slot. */
function PresenterClock() {
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  const minutes = Math.floor(seconds / 60);
  return (
    <p className="canvas-deck-player__clock">
      <span className="canvas-deck-player__clock-label">Elapsed</span>
      <span className="canvas-deck-player__clock-time">{`${String(minutes)}:${String(seconds % 60).padStart(2, "0")}`}</span>
    </p>
  );
}

/** The audience's slide, as large as its window holds, in the Canvas's look. */
function AudienceSlide(props: {
  readonly audience: PresentAudience;
  readonly designSystemStyle: CSSProperties | undefined;
  readonly render: (width: number) => ReactNode;
}) {
  // Read from the audience's own window: an observer of this page's realm
  // does not follow an element in another.
  const sizeKey = useSyncExternalStore(props.audience.onResize, () => {
    const size = props.audience.size();
    return `${String(size.width)}x${String(size.height)}`;
  });
  const [boxWidth, boxHeight] = sizeKey.split("x").map(Number);
  const width = Math.max(0, Math.min(boxWidth ?? 0, ((boxHeight ?? 0) * 16) / 9));
  return (
    <div
      className="canvas-deck-audience"
      data-look={props.designSystemStyle?.colorScheme}
      style={props.designSystemStyle}
    >
      {width === 0 ? null : props.render(width)}
    </div>
  );
}
