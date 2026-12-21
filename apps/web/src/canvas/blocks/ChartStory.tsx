import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { CanvasChartBlock } from "@octant/contracts/canvas";
import {
  canvasChartStoryStateReading,
  canvasChartStoryStates,
} from "@octant/domain/canvas-chart-story";
import { OctantButton } from "../../ui/base/OctantButton";
import { useCanvasStill } from "./canvasStill";

/** Draws the chart in one state: its readings, the series kept in hue, and whether it heads the story. */
export type ChartStoryFigure = (
  chart: CanvasChartBlock,
  highlight: ReadonlySet<string> | undefined,
  heading: boolean,
) => ReactNode;

/**
 * A chart that tells a data story. The chart is pinned beside the story's
 * steps and takes each step's state as the reader scrolls the step to the
 * middle of the view, or moves to its label with the keyboard or the
 * pointer. A line under the chart says which step it shows and what that
 * step does to it, so the state never rests on colour alone. On paper every
 * step is drawn in order, each with the chart in its state. A still chart (a
 * slide or a thumbnail) draws as written, since it has no reader scrolling.
 */
export function ChartStory({
  block,
  figure,
  data,
}: {
  readonly block: CanvasChartBlock;
  readonly figure: ChartStoryFigure;
  /** The whole chart's readings, under the story once. */
  readonly data: (still: boolean) => ReactNode;
}) {
  const still = useCanvasStill();
  const printing = usePrinting();
  const states = useMemo(() => canvasChartStoryStates(block), [block]);
  const [active, setActive] = useState(0);
  const steps = useRef<Array<HTMLLIElement | null>>([]);
  const pinned = !still && !printing;

  useEffect(() => {
    if (!pinned || typeof IntersectionObserver === "undefined") return;
    // A thin band across the middle of the view: the step crossing it is the
    // one being read.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const index = Number(entry.target.getAttribute("data-step-index"));
          if (Number.isInteger(index)) setActive(index);
        }
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    for (const element of steps.current) {
      if (element !== null) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [pinned, states.length]);

  if (still) {
    return (
      <div className="canvas-story" data-still="true">
        {figure(block, undefined, true)}
        {data(true)}
      </div>
    );
  }

  if (printing) {
    return (
      <figure className="canvas-story" data-sequence="true">
        {states.map((state, index) => (
          <section className="canvas-story__frame" key={state.step.stepId}>
            <p className="canvas-story__label">{`${String(index + 1)}. ${state.step.label}`}</p>
            <p className="canvas-story__text">{state.step.text}</p>
            {figure(state.block, state.highlight, index === 0)}
            <p className="canvas-story__state">{canvasChartStoryStateReading(block, state.step)}</p>
          </section>
        ))}
        {data(false)}
      </figure>
    );
  }

  const shown = Math.min(active, states.length - 1);
  const current = states[shown];
  return (
    // One figure holds the pinned chart and its readings, so copying the
    // picture from the readings copies the step's state on screen.
    <figure className="canvas-story" data-steps={String(states.length)}>
      <div className="canvas-story__grid">
        <div className="canvas-story__pin">
          {current === undefined
            ? figure(block, undefined, true)
            : figure(current.block, current.highlight, true)}
          {current === undefined ? null : (
            <p aria-live="polite" className="canvas-story__state">
              <span className="canvas-story__count">
                {`Step ${String(shown + 1)} of ${String(states.length)}`}
              </span>
              {` ${canvasChartStoryStateReading(block, current.step)}`}
            </p>
          )}
        </div>
        <ol aria-label="Story steps" className="canvas-story__steps">
          {states.map((state, index) => (
            <li
              className="canvas-story__step"
              data-active={index === shown ? "true" : undefined}
              data-step-index={String(index)}
              key={state.step.stepId}
              ref={(element) => {
                steps.current[index] = element;
              }}
            >
              <OctantButton
                aria-current={index === shown ? "step" : undefined}
                className="canvas-story__label"
                onClick={() => setActive(index)}
                onFocus={() => setActive(index)}
                type="button"
                variant="bare"
              >
                {state.step.label}
              </OctantButton>
              <p className="canvas-story__text">{state.step.text}</p>
            </li>
          ))}
        </ol>
      </div>
      {data(false)}
    </figure>
  );
}

/**
 * Whether the window is printing. The story draws every step in order for
 * the page, so the switch lands before the print is laid out.
 */
function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const before = () => {
      flushSync(() => setPrinting(true));
    };
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  return printing;
}
