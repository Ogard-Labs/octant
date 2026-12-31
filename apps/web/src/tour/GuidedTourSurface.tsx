import { X } from "../ui/icons";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { SIDEBAR_ACCOUNT_TRIGGER_SELECTOR } from "../shell/SidebarProfile";
import { IconButton } from "../shell/IconButton";
import { OctantButton } from "../ui/base/OctantButton";
import { closeGuidedTour, markGuidedTourSeen } from "./guidedTourState";
import {
  ANSWER_SURFACES,
  overlaps,
  placeTourCard,
  resolveSteps,
  surfaceShowing,
  TOUR_RING_PAD,
  type ResolvedStep,
  type TourPlacementRect,
} from "./guidedTourSteps";
import "./guided-tour.css";

const GuidedTourPicture = lazy(() =>
  import("./GuidedTourPicture").then((module) => ({ default: module.GuidedTourPicture })),
);

const MODAL_SURFACES = '[role="dialog"]:not([data-octant-guided-tour]), [role="alertdialog"]';

/** Arrow keys belong to these when focus is in one of them. */
const ARROW_KEY_CONTROLS =
  "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='slider'], [role='spinbutton'], [role='listbox'], [role='tablist'], [role='menu']";

function sameSteps(a: ReadonlyArray<ResolvedStep>, b: ReadonlyArray<ResolvedStep>): boolean {
  return (
    a.length === b.length &&
    a.every((entry, index) => {
      const other = b[index];
      return other !== undefined && other.order === entry.order && other.element === entry.element;
    })
  );
}

/**
 * Text and controls the card must not cover besides the one it points at: the
 * rail's buttons and the account row, which sit where a card beside the foot of
 * the sidebar would otherwise land, and the first words a fresh window shows
 * (the sidebar's "No threads yet" and the start screen's question), which the
 * first two cards covered, and the composer, whose top row the Projects card
 * covered at 900 wide. A notice stands over the card, so the card keeps clear
 * of one: a failure that arrived during the tour covered the card's Close
 * button. The side panel's tools are what the last card speaks of, so it
 * stands beside an open panel and not over their list.
 */
const NOTICE = ".toast-stack .toast";
const TEXT_TO_LEAVE_READABLE = [
  ".sidebar-rail",
  SIDEBAR_ACCOUNT_TRIGGER_SELECTOR,
  ".project-nav__empty",
  ".welcome__question",
  ".composer",
  ".right-utility-dock__content:has(> .side-panel-empty)",
  NOTICE,
];

/** Every card that waits for the person's answer; the tour's card never covers one. */
const ASK = "[data-ask-kind]";

function rectsOf(
  selectors: ReadonlyArray<string>,
  target: HTMLElement,
): ReadonlyArray<TourPlacementRect> {
  const rects: TourPlacementRect[] = [];
  for (const selector of selectors) {
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (element === target || element.contains(target)) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        rects.push({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
      }
    }
  }
  return rects;
}

/** Where the notices and asks stand now, so the card is placed again when one comes, grows or goes. */
function interruptionsShown(): string {
  return [...document.querySelectorAll<HTMLElement>(`${NOTICE}, ${ASK}`)]
    .map((element) => {
      const { top, width, height } = element.getBoundingClientRect();
      return `${String(top)},${String(width)},${String(height)}`;
    })
    .join(" ");
}

export function GuidedTourSurface() {
  const titleId = useId();
  const bodyId = useId();
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [steps, setSteps] = useState(resolveSteps);
  const [from, setFrom] = useState(0);
  const [rect, setRect] = useState<DOMRect>();
  const [interruptions, setInterruptions] = useState("");
  const [placement, setPlacement] = useState<{ left: number; top: number }>();

  const active = steps.find((entry) => entry.order >= from) ?? steps[steps.length - 1];
  const position = active === undefined ? -1 : steps.indexOf(active);
  const previous = position > 0 ? steps[position - 1] : undefined;
  const following = position >= 0 ? steps[position + 1] : undefined;
  const isLast = following === undefined;
  const activeElement = active?.element;

  const back = () => {
    if (previous === undefined) return;
    // Stepping back onto Step 1 unmounts the Back button; move focus onto Next
    // so keyboard focus never drops out to document.body.
    if (position === 1) {
      next.current?.focus({ preventScroll: true });
    }
    setFrom(previous.order);
  };
  const forward = () => {
    if (following === undefined) closeGuidedTour();
    else setFrom(following.order);
  };

  // Keeps what is drawn true to the window: which controls are on screen
  // (a step whose control left drops out) and where the active one sits.
  useEffect(() => {
    let frame = 0;
    const sync = () => {
      frame = 0;
      const resolved = resolveSteps();
      setSteps((current) => (sameSteps(current, resolved) ? current : resolved));
      setInterruptions(interruptionsShown());
      const current =
        resolved.find((entry) => entry.order >= from) ?? resolved[resolved.length - 1];
      const measured = current?.element.getBoundingClientRect();
      setRect((before) =>
        before !== undefined &&
        measured !== undefined &&
        before.left === measured.left &&
        before.top === measured.top &&
        before.width === measured.width &&
        before.height === measured.height
          ? before
          : measured,
      );
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(sync);
    };
    sync();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, { childList: true, subtree: true });
    const sizes = new ResizeObserver(schedule);
    if (activeElement !== undefined) sizes.observe(activeElement);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      mutations.disconnect();
      sizes.disconnect();
    };
  }, [activeElement, from]);

  // Nothing left to point at: end the tour instead of showing an empty card.
  useEffect(() => {
    if (steps.length === 0) closeGuidedTour();
  }, [steps.length]);

  // Focus moves into the card and comes back to where it was.
  const focusedIn = useRef(false);
  const placed = placement !== undefined;
  useEffect(() => {
    if (placed) markGuidedTourSeen();
  }, [placed]);
  useEffect(() => {
    // The card is hidden until it is placed, and a hidden control cannot take focus.
    if (!placed || focusedIn.current) return;
    focusedIn.current = true;
    next.current?.focus({ preventScroll: true });
  }, [placed]);
  useEffect(() => {
    const before = document.activeElement;
    return () => {
      const target =
        before instanceof HTMLElement && before.isConnected && before !== document.body
          ? before
          : document.querySelector<HTMLElement>(SIDEBAR_ACCOUNT_TRIGGER_SELECTOR);
      target?.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    const element = card.current;
    if (element === null || active === undefined || rect === undefined) return;
    const asks = rectsOf([ASK], active.element);
    const place = () => {
      const size = { width: element.offsetWidth, height: element.offsetHeight };
      const at = placeTourCard(
        rect,
        size,
        { width: window.innerWidth, height: window.innerHeight },
        active.step.sides,
        active.step.align,
        rectsOf(TEXT_TO_LEAVE_READABLE, active.element),
        asks,
      );
      return { at, clear: asks.every((ask) => !overlaps({ ...at, ...size }, ask)) };
    };
    // A low window with a tall request has no room for both, so the card gives
    // up its picture there and keeps its words.
    element.removeAttribute("data-without-picture");
    const whole = place();
    if (!whole.clear) element.setAttribute("data-without-picture", "");
    const spot = whole.clear ? whole.at : place().at;
    setPlacement((before) =>
      before !== undefined && before.left === spot.left && before.top === spot.top ? before : spot,
    );
  }, [active, rect, interruptions]);

  // Escape closes and the arrows move, wherever focus is, unless a surface the
  // person opened beside the tour (a menu) or a field owns the key.
  const stateRef = useRef({ back, forward });
  stateRef.current = { back, forward };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target instanceof Element ? event.target : document.body;
      if (surfaceShowing(ANSWER_SURFACES)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeGuidedTour();
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (target.closest(ARROW_KEY_CONTROLS) !== null) return;
      if (card.current?.contains(target) !== true && target !== document.body) return;
      event.preventDefault();
      if (event.key === "ArrowLeft") stateRef.current.back();
      else stateRef.current.forward();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // A modal that opens over the tour (a permission prompt) takes the window.
  useEffect(() => {
    const check = () => {
      if (surfaceShowing(MODAL_SURFACES)) closeGuidedTour();
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  if (active === undefined) return null;
  const { step } = active;
  const ring = ringStyle(rect, active.element);

  const trapTab = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const controls = [
      ...(card.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []),
    ];
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (first === undefined || last === undefined) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="guided-tour" data-octant-guided-tour-root>
      {ring === undefined ? null : (
        <div aria-hidden="true" className="guided-tour__ring" style={ring} />
      )}
      {/* ui-boundary-exception: non-modal-panel */}
      <div
        aria-describedby={bodyId}
        aria-labelledby={titleId}
        aria-modal="false"
        className="guided-tour__card"
        data-octant-guided-tour
        onKeyDown={trapTab}
        ref={card}
        role="dialog"
        style={
          placement === undefined
            ? { visibility: "hidden" }
            : { left: placement.left, top: placement.top }
        }
      >
        <div className="guided-tour__picture" key={step.id}>
          <Suspense fallback={<svg className="guided-tour__picture-art" viewBox="0 0 312 136" />}>
            <GuidedTourPicture id={step.id} />
          </Suspense>
        </div>
        <IconButton
          className="guided-tour__close"
          icon={X}
          label="Close tour"
          onClick={closeGuidedTour}
        />
        <p aria-live="polite" className="sr-only" role="status">
          Step {position + 1} of {steps.length}: {step.title}
        </p>
        <div className="guided-tour__copy" key={`${step.id}-copy`}>
          <p className="guided-tour__label">
            {position + 1} of {steps.length} · {step.topic}
          </p>
          <h2 className="guided-tour__title" id={titleId}>
            {step.title}
          </h2>
          <p className="guided-tour__body" id={bodyId}>
            {step.body}
          </p>
        </div>
        {/* The label above the title already says where the tour is: a row
            of dots here said it a second time. */}
        <div className="guided-tour__actions">
          {previous === undefined ? null : (
            <OctantButton onClick={back} type="button" variant="secondary">
              Back
            </OctantButton>
          )}
          <OctantButton onClick={forward} ref={next} type="button">
            {isLast ? "Done" : "Next"}
          </OctantButton>
        </div>
      </div>
    </div>
  );
}

function ringStyle(
  rect: DOMRect | undefined,
  element: HTMLElement,
): { left: number; top: number; width: number; height: number; borderRadius: number } | undefined {
  if (rect === undefined) return undefined;
  const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius);
  const pad = TOUR_RING_PAD;
  return {
    left: rect.left - pad,
    top: rect.top - pad,
    width: rect.width + pad * 2,
    height: rect.height + pad * 2,
    borderRadius: Math.max(8, (Number.isFinite(radius) ? radius : 0) + pad),
  };
}
