import { useEffect, useRef, useState, useSyncExternalStore } from "react";

// Spread a burst over a few frames. A pause from the provider must never
// slow down the text already here.
const REVEAL_MS = 80;
const STEP_MS = 16;
// Re-parsing a long answer on every frame crowds out input and scrolling.
const LONG_ANSWER_LENGTH = 16_000;
// A replay can deliver pages of text together. Avoid parsing intermediate
// copies of a backlog larger than the previous reveal's skip threshold.
const MAX_PACED_CHARS = 600;
const WORD_REACH = 12;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

// Share one matchMedia listener and one root MutationObserver across every
// mounted assistant message instead of attaching two observers per turn.
const reducedMotionListeners = new Set<() => void>();
let teardownReducedMotionObservers: (() => void) | undefined;

function subscribeToReducedMotion(onChange: () => void): () => void {
  reducedMotionListeners.add(onChange);
  if (teardownReducedMotionObservers === undefined) {
    const notify = () => {
      for (const listener of reducedMotionListeners) listener();
    };
    const cleanups: Array<() => void> = [];
    if (typeof window.matchMedia === "function") {
      const query = window.matchMedia(REDUCED_MOTION_QUERY);
      query.addEventListener("change", notify);
      cleanups.push(() => query.removeEventListener("change", notify));
    }
    if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
      const observer = new MutationObserver(notify);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-octant-reduced-motion"],
      });
      cleanups.push(() => observer.disconnect());
    }
    teardownReducedMotionObservers = () => {
      for (const cleanup of cleanups) cleanup();
    };
  }
  return () => {
    reducedMotionListeners.delete(onChange);
    if (reducedMotionListeners.size === 0 && teardownReducedMotionObservers !== undefined) {
      teardownReducedMotionObservers();
      teardownReducedMotionObservers = undefined;
    }
  };
}

function readReducedMotion(): boolean {
  if (
    typeof document !== "undefined" &&
    document.documentElement.dataset.octantReducedMotion === "true"
  ) {
    return true;
  }
  return typeof window.matchMedia === "function" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function isWhitespace(character: string | undefined): boolean {
  return character === undefined || /\s/u.test(character);
}

/**
 * Moves a reveal point to a place a reader would not notice: after a word that
 * ends a few characters on, and never between the halves of a surrogate pair.
 */
function settleOnWord(text: string, position: number, available: number): number {
  let end = Math.min(position, available);
  if (end <= 0 || end >= available) return end;
  if (!isWhitespace(text[end - 1]) && !isWhitespace(text[end])) {
    for (let reach = 1; reach <= WORD_REACH && end + reach < available; reach += 1) {
      // A word cut by the end of the text may still be growing, so only a word
      // followed by a boundary counts as ended.
      if (isWhitespace(text[end + reach])) {
        end += reach;
        break;
      }
    }
  }
  const unit = text.charCodeAt(end - 1);
  if (unit >= 0xd800 && unit <= 0xdbff && end < available) end += 1;
  return end;
}

/**
 * Only appends to a visible, running reply are paced. A snapshot, correction
 * or final answer is current in the render that receives it, even without
 * animation frames (for example in a background window).
 */
export function useEvenReveal(body: string, streaming: boolean): string {
  const reducedMotion = useSyncExternalStore(
    subscribeToReducedMotion,
    readReducedMotion,
    () => false,
  );
  const [shown, setShown] = useState(body);
  const pace = useRef({
    body,
    position: body.length,
    rate: 0,
    lastFrame: 0,
    lastStep: 0,
  });
  const frame = useRef<number | undefined>(undefined);
  const immediate =
    !streaming ||
    reducedMotion ||
    pace.current.body.length === 0 ||
    body.length - shown.length > MAX_PACED_CHARS ||
    !body.startsWith(pace.current.body);

  useEffect(() => {
    const state = pace.current;
    state.body = body;
    if (immediate || document.hidden) {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      state.position = body.length;
      state.lastStep = performance.now();
      setShown(body);
      return;
    }
    if (body.length <= state.position) return;

    // Set the speed on arrival, never from the shrinking remainder on each
    // frame. An overlapping burst can speed up the earlier one but cannot
    // push its finish further away.
    const rate = Math.max(1 / STEP_MS, (body.length - state.position) / REVEAL_MS);
    if (frame.current !== undefined) {
      state.rate = Math.max(state.rate, rate);
      return;
    }
    state.rate = rate;
    state.lastFrame = performance.now();
    const tick = () => {
      const now = performance.now();
      const text = state.body;
      const elapsed = now - state.lastFrame;
      state.lastFrame = now;
      state.position = Math.min(text.length, state.position + elapsed * state.rate);
      const long = text.length >= LONG_ANSWER_LENGTH;
      if (now - state.lastStep >= (long ? REVEAL_MS : STEP_MS)) {
        // Long answers show the whole burst on the less frequent step.
        if (long) state.position = text.length;
        const end = settleOnWord(text, Math.floor(state.position), text.length);
        state.lastStep = now;
        setShown(text.slice(0, end));
        if (end === text.length) {
          frame.current = undefined;
          return;
        }
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [body, immediate]);

  useEffect(() => {
    return () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
    };
  }, []);

  return immediate ? body : shown;
}
