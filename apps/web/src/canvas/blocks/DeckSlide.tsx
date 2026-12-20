import {
  CANVAS_DESIGN_VIEWPORT,
  type CanvasBlock,
  type CanvasDeckBlock,
  type CanvasDeckSlide,
} from "@octant/contracts/canvas";
import {
  CANVAS_DECK_SLIDE_SIZE,
  CANVAS_MOCKUP_DEVICE_NAME,
  canvasDeckBuildStyles,
  canvasDeckRevealState,
  canvasDeckRevealTargets,
  canvasDeckSlideLabel,
  canvasDeckSlideLabelStyle,
  canvasDeckSlideLayout,
  canvasMockupCallouts,
  canvasMockupFrames,
  formatCanvasNumber,
} from "@octant/domain";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { DesignAssetRuntime } from "./designDocument";
import { DesignFrameView, useSize } from "./DesignBlock";
import { MockupFrame } from "./MockupBlock";
import { CanvasBlockRenderer } from "./CanvasBlock";
import { CanvasStillContext } from "./canvasStill";

/**
 * One slide of a deck, drawn at 1920 by 1080 and scaled as one picture to the
 * width it is given: the same drawing in the document's thumbnails, in
 * Present, in the presenter's next-slide view, and on the audience display.
 *
 * A design slide is its frame, with the host's build rules and the slide's
 * position written into its page. A typed slide is its block in its layout,
 * with the deck's header and footer, the slide's title and takeaway, and the
 * block drawn at a reading size and scaled up to fill the slide.
 *
 * `step` is the build Present has reached; left out, the slide is drawn
 * finished, as an export, a share, and a thumbnail draw it.
 *
 * Wherever it is drawn, a typed slide's block is still: it shows what it
 * holds and none of its controls, so a table has no filter and a board no
 * zoom, in a thumbnail and in Present alike.
 *
 * `print` draws a design slide for the host's PDF: same-origin, with its
 * colours exact, because print drops an opaque frame's page ground. The
 * frame still runs nothing.
 */
export interface DeckSlideEntry {
  readonly slide: CanvasDeckSlide;
  readonly block: CanvasBlock;
}

const SLIDE = CANVAS_DECK_SLIDE_SIZE;

/**
 * A typed slide is laid out at half the slide's pixels in the app's own type
 * scale, then drawn at twice that: its title reads at the scale's 3xl step
 * doubled, about 72px of the 1920, as the frame kit's slide title does.
 */
const SHEET_WIDTH = SLIDE.width / 2;

/**
 * How much larger than its document size a typed slide's block is drawn on
 * the sheet, at most: a chart's 12px labels read about 36px of the 1920.
 */
const BODY_ZOOM = 1.5;

export function DeckSlideView(props: {
  readonly deck: CanvasDeckBlock;
  readonly entry: DeckSlideEntry;
  readonly position: number;
  readonly count: number;
  readonly step?: number;
  /** The drawn width in CSS pixels. */
  readonly width: number;
  readonly designAssetRuntime?: DesignAssetRuntime;
  readonly print?: boolean;
}) {
  const { slide, block } = props.entry;
  const height = (props.width * SLIDE.height) / SLIDE.width;
  return (
    <div
      className="canvas-deck-slide"
      data-kind={block.kind}
      style={{ width: props.width, height }}
    >
      {block.kind === "design" ? (
        <DesignSlide
          block={block}
          slide={slide}
          position={props.position}
          count={props.count}
          width={props.width}
          height={height}
          {...(props.step === undefined ? {} : { step: props.step })}
          {...(props.designAssetRuntime === undefined
            ? {}
            : { designAssetRuntime: props.designAssetRuntime })}
          {...(props.print === true ? { print: true } : {})}
        />
      ) : (
        <TypedSlide
          deck={props.deck}
          slide={slide}
          block={block}
          position={props.position}
          count={props.count}
          scale={props.width / SHEET_WIDTH}
          {...(props.step === undefined ? {} : { step: props.step })}
          {...(props.designAssetRuntime === undefined
            ? {}
            : { designAssetRuntime: props.designAssetRuntime })}
        />
      )}
    </div>
  );
}

function DesignSlide(props: {
  readonly block: Extract<CanvasBlock, { readonly kind: "design" }>;
  readonly slide: CanvasDeckSlide;
  readonly position: number;
  readonly count: number;
  readonly width: number;
  readonly height: number;
  readonly step?: number;
  readonly designAssetRuntime?: DesignAssetRuntime;
  readonly print?: boolean;
}) {
  const reduced = useReducedMotion();
  const frame =
    props.block.frames.find(
      (candidate) => String(candidate.frameId) === String(props.slide.frameId),
    ) ?? props.block.frames[0];
  const builds = props.slide.builds ?? [];
  const hostStyles = useMemo(
    () =>
      [
        canvasDeckBuildStyles(builds),
        canvasDeckSlideLabelStyle(props.position, props.count),
        props.print === true ? PRINT_EXACT_COLOUR : "",
      ]
        .filter((rule) => rule !== "")
        .join("\n"),
    [builds, props.count, props.position, props.print],
  );
  if (frame === undefined) return null;
  // A design at another size (a phone screen in a deck) is drawn whole and
  // centred on the slide.
  const viewport =
    frame.customSize ??
    CANVAS_DESIGN_VIEWPORT[props.block.size === "document" ? "desktop" : props.block.size];
  const scale = Math.min(props.width / viewport.width, props.height / viewport.height);
  // The host sets the step on the page's root as Present moves, so a slide
  // with builds is drawn same-origin: it runs no script, so it reads nothing.
  // A slide drawn for print is too, so print keeps its page ground.
  const managed = builds.length > 0 || props.print === true;
  return (
    <div className="canvas-deck-slide__design">
      <DesignFrameView
        block={props.block}
        frameId={String(frame.frameId)}
        hostStyles={hostStyles}
        scale={scale}
        {...(props.designAssetRuntime === undefined
          ? {}
          : { assetRuntime: props.designAssetRuntime })}
        {...(managed
          ? {
              sandboxOverride: "allow-same-origin" as const,
              rootAttributes: {
                "data-octant-step": props.step === undefined ? undefined : String(props.step),
                "data-octant-reduced-motion": reduced ? "true" : undefined,
              },
            }
          : {})}
      />
    </div>
  );
}

/** What a design slide's page is printed with, after the author's rules. */
const PRINT_EXACT_COLOUR =
  ":root { print-color-adjust: exact; -webkit-print-color-adjust: exact; }";

function TypedSlide(props: {
  readonly deck: CanvasDeckBlock;
  readonly slide: CanvasDeckSlide;
  readonly block: CanvasBlock;
  readonly position: number;
  readonly count: number;
  readonly scale: number;
  readonly step?: number;
  readonly designAssetRuntime?: DesignAssetRuntime;
}) {
  const { slide, block } = props;
  const layout = canvasDeckSlideLayout(slide, block.kind) ?? "headline";
  const sheet = useRef<HTMLDivElement>(null);
  const targets = useMemo(
    () => canvasDeckRevealTargets(block, slide.builds ?? []),
    [block, slide.builds],
  );
  // Each built element carries its state, and the stylesheet draws it: still
  // hidden, arriving with this step in its entrance, or already shown. Set
  // before paint, so a step never flashes the finished slide.
  useLayoutEffect(() => {
    const root = sheet.current;
    if (root === null) return;
    for (const element of root.querySelectorAll("[data-build-state]")) {
      element.removeAttribute("data-build-state");
      element.removeAttribute("data-build-entrance");
    }
    if (props.step === undefined) return;
    for (const target of targets) {
      const state = canvasDeckRevealState(target, props.step);
      for (const element of root.querySelectorAll(
        `[${target.attribute}="${cssEscape(target.id)}"]`,
      )) {
        element.setAttribute("data-build-state", state);
        if (state === "entering") element.setAttribute("data-build-entrance", target.entrance);
      }
    }
  });
  const focus =
    block.kind === "image" && block.focus !== undefined
      ? ({
          "--canvas-deck-focus": `${String(block.focus.x)}% ${String(block.focus.y)}%`,
        } as CSSProperties)
      : {};
  return (
    <CanvasStillContext.Provider value>
      <div
        className={`canvas-deck-slide__sheet canvas-deck-slide__sheet--${layout}`}
        data-layout={layout}
        ref={sheet}
        style={{ ...focus, transform: `scale(${String(props.scale)})` }}
      >
        {props.deck.header === undefined ? null : (
          <p className="canvas-deck-slide__header">{props.deck.header}</p>
        )}
        {slide.title === undefined ? null : (
          <h2 className="canvas-deck-slide__title">{slide.title}</h2>
        )}
        {layout === "big-number" && block.kind === "metric" ? (
          <div className="canvas-deck-slide__body canvas-deck-slide__body--number">
            <p className="canvas-deck-slide__number">
              {typeof block.value === "number"
                ? formatCanvasNumber(block.value, block.format)
                : String(block.value ?? "")}
              {block.unit === undefined ? null : (
                <span className="canvas-deck-slide__unit">{` ${block.unit}`}</span>
              )}
            </p>
            <p className="canvas-deck-slide__label">{block.label}</p>
          </div>
        ) : layout === "full-bleed" ? (
          <div className="canvas-deck-slide__body canvas-deck-slide__body--bleed">
            <SlideBlock
              block={block}
              slide={slide}
              {...(props.designAssetRuntime === undefined
                ? {}
                : { designAssetRuntime: props.designAssetRuntime })}
            />
          </div>
        ) : (
          <SlideBody>
            <SlideBlock
              block={block}
              slide={slide}
              {...(props.designAssetRuntime === undefined
                ? {}
                : { designAssetRuntime: props.designAssetRuntime })}
            />
          </SlideBody>
        )}
        {slide.takeaway === undefined ? null : (
          <p className="canvas-deck-slide__takeaway">{slide.takeaway}</p>
        )}
        {/* The count is drawn by the stylesheet from its label, as a design
          slide's is: the player's own position already says it in words. */}
        <p className="canvas-deck-slide__footer">
          <span>{props.deck.footer ?? ""}</span>
          <span
            className="canvas-deck-slide__count"
            data-label={canvasDeckSlideLabel(props.position, props.count)}
          />
        </p>
      </div>
    </CanvasStillContext.Provider>
  );
}

/**
 * The block, drawn narrower than the slide's body and scaled up to fill it,
 * never past `BODY_ZOOM`, so a chart's labels and a table's cells read from
 * the back of a room.
 */
function SlideBody(props: { readonly children: ReactNode }) {
  const [bodyRef, body] = useSize();
  const [contentRef, content] = useSize();
  const scale =
    body === undefined || content === undefined || content.width === 0 || content.height === 0
      ? 1
      : Math.min(BODY_ZOOM, body.width / content.width, body.height / content.height);
  return (
    <div className="canvas-deck-slide__body" ref={bodyRef}>
      <div
        className="canvas-deck-slide__content"
        ref={contentRef}
        style={{
          ...(body === undefined ? {} : { width: body.width / BODY_ZOOM }),
          transform: `scale(${String(scale)})`,
        }}
      >
        {props.children}
      </div>
    </div>
  );
}

function SlideBlock(props: {
  readonly block: CanvasBlock;
  readonly slide: CanvasDeckSlide;
  readonly designAssetRuntime?: DesignAssetRuntime;
}) {
  const { block, slide } = props;
  if (block.kind === "mockup") {
    const frames = canvasMockupFrames(block);
    const frame =
      slide.variantId === undefined
        ? frames[0]
        : frames.find((candidate) => candidate.key === String(slide.variantId));
    if (frame === undefined) return null;
    return (
      <div
        className="canvas-deck-slide__mockup"
        data-device={block.size === undefined ? block.device : "custom"}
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
      </div>
    );
  }
  return (
    <CanvasBlockRenderer
      block={block}
      {...(props.designAssetRuntime === undefined
        ? {}
        : { designAssetRuntime: props.designAssetRuntime })}
    />
  );
}

/** A value inside a quoted attribute selector; an id is a token, so this is a guard. */
function cssEscape(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&");
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  const cleanups: Array<() => void> = [];
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    query.addEventListener("change", onChange);
    cleanups.push(() => query.removeEventListener("change", onChange));
  }
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-octant-reduced-motion"],
    });
    cleanups.push(() => observer.disconnect());
  }
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

function readReducedMotion(): boolean {
  if (
    typeof document !== "undefined" &&
    document.documentElement.dataset.octantReducedMotion === "true"
  ) {
    return true;
  }
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

/** Whether the person asked for reduced motion, in Octant's settings or the system's. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}
