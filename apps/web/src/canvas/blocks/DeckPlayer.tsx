import type { CanvasDeckBlock } from "@octant/contracts/canvas";
import { canvasDeckSlideSteps } from "@octant/domain";
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Play, Stop, X } from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { DialogPresenceContext } from "../../ui/base/OctantDialogPresence";
import { OctantStatusDot } from "../../ui/base/OctantStatusDot";
import type { DesignAssetRuntime } from "./designDocument";
import type { DesignRunRuntime, DesignStepAsk } from "./designRunningFrame";
import { FullscreenButton, useFullscreen, useSize } from "./DesignBlock";
import { DeckSlideView, useReducedMotion, type DeckSlideEntry } from "./DeckSlide";
import { openPresentAudience, type PresentAudience } from "./presentAudience";

/**
 * The stage's slide width before it is measured: nothing until the first
 * measure, which lands before the next frame; a page that cannot measure
 * draws the slide at half its size.
 */
const UNMEASURED_STAGE_WIDTH = typeof ResizeObserver === "undefined" ? 960 : 0;

/**
 * Present: the deck's slides one at a time with their builds and transitions,
 * and the presenter view that puts the audience's slide in its own window.
 *
 * A slide that runs script (an interactive slide) shows its still until the
 * presenter chooses Run, once each time Present opens. From then on the slide
 * on screen runs while it is shown and stops when Present leaves it, so at
 * most one page runs; its neighbours and the next-slide view stay stills.
 * The bar holds its Running label and Stop, outside the page and in full
 * screen too, and Stop returns it to its still until Run is chosen again.
 * With the presenter view open the page runs in the audience's window, and
 * the presenter's window holds the label and Stop.
 */
export function DeckPlayer(props: {
  readonly block: CanvasDeckBlock;
  readonly title: string;
  readonly slides: ReadonlyArray<DeckSlideEntry>;
  readonly designAssetRuntime?: DesignAssetRuntime;
  /** How a slide that runs script is run here; absent, every such slide is its still. */
  readonly designRunRuntime?: DesignRunRuntime;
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
  // Run is chosen once per Present, and only by the presenter.
  const [runChosen, setRunChosen] = useState(false);
  const [runStopped, setRunStopped] = useState<string | undefined>(undefined);
  const runButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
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
  // A running slide's page is offered Next and Previous first, and the deck
  // moves only when the page answers that it did not use the step, or does
  // not answer in time. Steps asked while one waits are asked in turn, so a
  // run of presses keeps its order. With no page to ask the deck moves at once.
  const stepper = useRef<DesignStepAsk | undefined>(undefined);
  const asking = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  const takeStepper = useCallback((ask: DesignStepAsk) => {
    stepper.current = ask;
    return () => {
      if (stepper.current === ask) stepper.current = undefined;
    };
  }, []);
  const advance = useCallback(
    (by: 1 | -1) => {
      if (stepper.current === undefined && waiting.current === 0) {
        step(by);
        return;
      }
      waiting.current += 1;
      asking.current = asking.current.then(async () => {
        const ask = stepper.current;
        const used =
          ask === undefined ? false : await ask(by > 0 ? "next" : "previous").catch(() => false);
        waiting.current -= 1;
        if (!used) step(by);
      });
    },
    [step],
  );
  // The page's keys move the slides while the player is open, so they still
  // work after the last Next button is disabled and focus falls to the page.
  // A control that reads arrows itself (a field, a slider, a tab strip, a
  // running slide the presenter clicked into) keeps them. The player listens
  // before the page does: the pane it opened from also reads arrow keys, and
  // ArrowRight left the count at "1 / 2".
  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.defaultPrevented || readsArrows(event.target)) return;
      const by =
        event.key === "ArrowRight" || event.key === "PageDown" || event.key === " "
          ? 1
          : event.key === "ArrowLeft" || event.key === "PageUp"
            ? -1
            : 0;
      if (by === 0) return;
      event.preventDefault();
      event.stopPropagation();
      advance(by);
    },
    [advance],
  );
  // Put away with the page it presents, it leaves the window's keys alone.
  const shown = useContext(DialogPresenceContext).open;
  useEffect(() => {
    if (!shown) return;
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onKey, shown]);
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
  const runtime = props.designRunRuntime;
  const runsScript = (entry: DeckSlideEntry | undefined) =>
    entry?.block.kind === "design" && entry.block.runsScript === true;
  const holdsRunning = runtime !== undefined && slides.some(runsScript);
  // The slide on screen runs once Run is chosen; every other slide is its still.
  const running = holdsRunning && runChosen && runsScript(current);
  const stopRunning = useCallback((message?: string) => {
    setRunChosen(false);
    setRunStopped(message);
  }, []);
  // A page that stopped on its own says why, and Present's Run starts the
  // next one again.
  const runStoppedHere = useCallback((message: string) => stopRunning(message), [stopRunning]);
  const leaveRunning = useCallback(() => stopButton.current?.focus(), []);
  // Stop hands the keyboard to Run, once Run is back in the bar.
  const focusRun = useRef(false);
  useEffect(() => {
    if (!focusRun.current || runChosen) return;
    focusRun.current = false;
    runButton.current?.focus();
  }, [runChosen]);
  const slideView = (
    width: number,
    entry: DeckSlideEntry,
    position: number,
    shownStep?: number,
    live = false,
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
      {...(live && runtime !== undefined
        ? {
            designRunRuntime: runtime,
            live: true,
            onRunStopped: runStoppedHere,
            onRunLeave: leaveRunning,
            onRunStepper: takeStepper,
          }
        : {})}
    />
  );
  // One line under the bar, the most pressing first.
  const note = audienceRefused
    ? "The audience window could not open. Allow pop-ups for Octant and try again."
    : runStopped !== undefined
      ? runStopped
      : running && runtime?.networkOn === true
        ? "Network on: this slide can fetch public addresses through this computer and send them what this artifact holds."
        : holdsRunning && !runChosen && runtime?.contained !== true
          ? "In a browser, a running slide is not network-contained: its script can connect to another computer and send what the slide holds."
          : undefined;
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
        data-presenter={presenting ? "true" : undefined}
        ref={fullscreen.ref}
      >
        <header className="canvas-deck-player__bar">
          <span className="canvas-deck-player__title">{props.title}</span>
          <span aria-live="polite" className="canvas-deck-player__position">
            {`${String(index + 1)} / ${String(last + 1)}`}
          </span>
          {steps > 0 ? (
            <span className="canvas-deck-player__builds">{`Build ${String(at.step)} of ${String(steps)}`}</span>
          ) : null}
          {running ? (
            <span className="canvas-design__running" role="status">
              <OctantStatusDot small tone="progress" />
              Running
            </span>
          ) : null}
          <div className="canvas-deck-player__actions">
            {!holdsRunning ? null : running ? (
              <OctantButton
                onClick={() => {
                  focusRun.current = true;
                  stopRunning();
                }}
                ref={stopButton}
                type="button"
                variant="ghost"
              >
                <Stop aria-hidden="true" size={16} weight="fill" />
                Stop
              </OctantButton>
            ) : runChosen ? null : (
              <OctantButton
                onClick={() => {
                  setRunStopped(undefined);
                  setRunChosen(true);
                }}
                ref={runButton}
                title="Run each slide that runs script while it is shown"
                type="button"
                variant="ghost"
              >
                <Play aria-hidden="true" size={16} />
                Run
              </OctantButton>
            )}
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
              disabled={index === 0 && at.step === 0 && !running}
              onClick={() => advance(-1)}
              size="icon"
              type="button"
              variant="ghost"
            >
              <ChevronLeft aria-hidden="true" size={16} />
            </OctantButton>
            <OctantButton
              aria-label="Next slide"
              disabled={atEnd && !running}
              onClick={() => advance(1)}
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
        {note === undefined ? null : (
          <p className="canvas-deck-player__note" role="status">
            {note}
          </p>
        )}
        <div
          aria-label={`Slide ${String(index + 1)} of ${String(last + 1)}`}
          className="canvas-deck-player__stage"
          ref={stageRef}
          role="group"
          tabIndex={-1}
        >
          {/* The slides wear the deck's look, its scheme and faces; the bar,
              the stage around them, the presenter's panel and the notes are
              the app's own and follow its theme, so neither mixes the other's
              ground with its inks. */}
          <div
            className="canvas-deck-player__slide"
            data-look={props.designSystemStyle?.colorScheme}
            ref={slideRef}
            style={props.designSystemStyle}
          >
            {current === undefined || stageWidth === 0 ? null : (
              <TransitionStage
                at={at}
                transition={props.block.transition ?? "none"}
                width={stageWidth}
                render={(shown, layer) => {
                  const entry = slides[shown.index];
                  // With the presenter view open the page runs for the audience.
                  return entry === undefined
                    ? null
                    : slideView(
                        stageWidth,
                        entry,
                        shown.index + 1,
                        shown.step,
                        running && !presenting && layer === "shown",
                      );
                }}
              />
            )}
          </div>
          {presenting ? (
            <aside aria-label="Presenter" className="canvas-deck-player__presenter">
              <PresenterClock />
              <section aria-label="Next slide" className="canvas-deck-player__next">
                <h3>{next === undefined ? "End of deck" : "Next"}</h3>
                {next === undefined ? null : (
                  <div
                    className="canvas-deck-player__next-slide"
                    data-look={props.designSystemStyle?.colorScheme}
                    style={props.designSystemStyle}
                  >
                    {slideView(320, next, index + 2)}
                  </div>
                )}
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
                  render={(shown, layer) => {
                    const entry = slides[shown.index];
                    return entry === undefined
                      ? null
                      : slideView(
                          width,
                          entry,
                          shown.index + 1,
                          shown.step,
                          running && layer === "shown",
                        );
                  }}
                />
              )}
            />,
            audience.root,
          )}
    </OctantDialog>
  );
}

/**
 * The controls that read arrow keys themselves, and keep them while Present
 * is open. A running slide on the desktop is an application in this document,
 * and keeps the keys it is given as a frame does in a browser.
 */
const ARROW_CONTROLS =
  "input, textarea, select, [contenteditable='true'], [role='slider'], [role='tablist'], [role='tab'], [role='grid'], [role='application']";

/**
 * Whether a key was pressed in a control that reads arrows itself. Read by
 * its shape rather than `instanceof Element`: a key pressed in the audience's
 * window comes from that window's realm, whose elements are not this one's.
 */
function readsArrows(target: EventTarget | null): boolean {
  if (target === null || !("closest" in target)) return false;
  const { closest } = target;
  return typeof closest === "function" && closest.call(target, ARROW_CONTROLS) !== null;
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
  /** Draws a slide; `leaving` is the slide a transition is taking away. */
  readonly render: (
    at: { readonly index: number; readonly step: number },
    layer: "shown" | "leaving",
  ) => ReactNode;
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
      {/* Each layer is keyed by its slide, so the slide being left is the
          node that was shown, kept mounted: a design slide's page is not
          written again as it goes. */}
      {leaving === undefined ? null : (
        <div
          aria-hidden="true"
          className="canvas-deck-player__layer"
          data-layer="leaving"
          inert
          key={leaving.index}
        >
          {props.render(leaving, "leaving")}
        </div>
      )}
      <div className="canvas-deck-player__layer" data-layer="shown" key={props.at.index}>
        {props.render(props.at, "shown")}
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
