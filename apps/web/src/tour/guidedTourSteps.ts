export type GuidedTourPictureId = "compose" | "threads" | "tools" | "settings";

export interface GuidedTourStep {
  readonly id: GuidedTourPictureId;
  /** Said after "n of m" in the card's label. */
  readonly topic: string;
  readonly title: string;
  readonly body: string;
  /**
   * Where the real control is, tried in order. The first match that is drawn
   * on screen wins; a step with no match is skipped rather than pointing at
   * nothing.
   */
  readonly targets: ReadonlyArray<string>;
  /** Where the card prefers to sit beside the control, tried in order. */
  readonly sides: ReadonlyArray<"right" | "below" | "above" | "left">;
  /**
   * Beside a control, where the card's edge lines up with it: "start" puts the
   * card's top level with the ring, for a control at the top of a tall column;
   * the default centres the card on the control.
   */
  readonly align?: "start" | "center";
}

/** How far the ring stands off the control it surrounds. */
export const TOUR_RING_PAD = 4;

/** How many cards a tour is: the first steps below whose control is on screen. */
export const TOUR_LENGTH = 3;

export const GUIDED_TOUR_STEPS: ReadonlyArray<GuidedTourStep> = [
  {
    id: "compose",
    topic: "Start",
    title: "Say what you want done",
    body: "Write it in your own words, then choose the Project, the agent and what it may do.",
    // The surface the person types in: the whole composer also holds the
    // queued messages over it, which the ring took in though the words
    // speak only of the box.
    targets: [".composer .thread-composer__surface", ".composer"],
    // Under the start screen's composer the window is empty; above it the card
    // covered the composer's notice or, slid aside, the sidebar's rows. In a
    // thread the composer ends the pane, so the card goes above it there.
    sides: ["below", "above", "left"],
  },
  {
    id: "threads",
    topic: "Threads",
    title: "Every thread stays in the list",
    body: "Each one names its Project. Threads at work gather at the foot, so you can leave and come back.",
    // The row that heads the list, not the whole panel, which is as tall as
    // the window and leaves nothing to point at.
    targets: [
      ".project-nav__toolbar",
      'nav[aria-label="Projects"] .project-nav__list h2',
      'button[aria-label="Projects"]',
    ],
    // Beside the sidebar: under its head the card lay over the list it explains.
    sides: ["right", "below"],
    align: "start",
  },
  {
    id: "tools",
    topic: "Tools",
    title: "Tools open beside the thread",
    body: "Files, Review, Browser and Terminal open in the side panel, next to the thread you are in.",
    targets: ['[data-panel-toggle="side"]'],
    sides: ["below", "left"],
  },
  // Said where no thread is open yet, so the window has no side panel to show.
  {
    id: "settings",
    topic: "Settings",
    title: "Make Octant yours",
    body: "Settings holds providers, look and feel, and permissions.",
    targets: ['button[aria-label="Settings"]', '[aria-label^="Account menu"]'],
    sides: ["right", "above"],
  },
];

function isDrawn(element: Element): boolean {
  if (!element.isConnected) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  return (
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < globalThis.innerHeight &&
    rect.left < globalThis.innerWidth
  );
}

/** The control a step points at, or nothing when it is not on screen. */
export function findTourTarget(step: GuidedTourStep): HTMLElement | undefined {
  for (const selector of step.targets) {
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (isDrawn(element)) return element;
    }
  }
  return undefined;
}

/** Anything a person has to answer or has just opened, which the tour never covers. */
export const ANSWER_SURFACES =
  '[role="dialog"]:not([data-octant-guided-tour]), [role="alertdialog"], [role="menu"], [role="listbox"]';

/**
 * Whether one of these surfaces is on screen. Popovers that stay mounted while
 * closed (the start screen keeps two, hidden and sized to nothing) are not, or
 * Take the tour closed its own card there the moment it opened.
 */
export function surfaceShowing(selector: string): boolean {
  for (const element of document.querySelectorAll(selector)) {
    if (isDrawn(element)) return true;
  }
  return false;
}

export interface ResolvedStep {
  readonly step: GuidedTourStep;
  /** Its place in the full list, so "from here on" survives a step dropping out. */
  readonly order: number;
  readonly element: HTMLElement;
}

export function resolveSteps(): ReadonlyArray<ResolvedStep> {
  const resolved: ResolvedStep[] = [];
  GUIDED_TOUR_STEPS.forEach((step, order) => {
    const element = findTourTarget(step);
    if (element !== undefined) resolved.push({ step, order, element });
  });
  return resolved.slice(0, TOUR_LENGTH);
}

export interface TourPlacementRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface TourCardPlacement {
  readonly left: number;
  readonly top: number;
}

/**
 * How far the card stands off the control: 16px clear of the ring around it.
 * At 14px from the control the composer's card sat 10px above its ring.
 */
const GAP = 16 + TOUR_RING_PAD;
const MARGIN = 12;

export function overlaps(
  card: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
  other: TourPlacementRect,
): boolean {
  return (
    card.left < other.left + other.width &&
    card.left + card.width > other.left &&
    card.top < other.top + other.height &&
    card.top + card.height > other.top
  );
}

/**
 * Puts the card beside the control on the first preferred side where it fits
 * whole, centred on the control along the other axis and kept inside the
 * window. The card never covers the control (with its ring) or any rectangle
 * in `avoid`, text the tour must leave readable: a card that would is slid
 * along its side until it clears, and a side where nothing clears is passed
 * over. When no side fits it takes the one with the most room.
 *
 * `asks` are the cards that wait for the person's answer. They are kept clear
 * first of all: where no preferred side clears them, any side will do, then
 * any place in the window that clears them and the control, then any that
 * clears them alone.
 */
export function placeTourCard(
  target: TourPlacementRect,
  card: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
  sides: GuidedTourStep["sides"],
  align: NonNullable<GuidedTourStep["align"]> = "center",
  avoid: ReadonlyArray<TourPlacementRect> = [],
  asks: ReadonlyArray<TourPlacementRect> = [],
): TourCardPlacement {
  const sideTop =
    align === "start"
      ? target.top - TOUR_RING_PAD
      : target.top + target.height / 2 - card.height / 2;
  const clampX = (value: number) =>
    Math.max(MARGIN, Math.min(value, viewport.width - card.width - MARGIN));
  const clampY = (value: number) =>
    Math.max(MARGIN, Math.min(value, viewport.height - card.height - MARGIN));
  const options = {
    right: {
      room: viewport.width - (target.left + target.width) - GAP - MARGIN - card.width,
      at: () => ({
        left: target.left + target.width + GAP,
        top: clampY(sideTop),
      }),
    },
    left: {
      room: target.left - GAP - MARGIN - card.width,
      at: () => ({
        left: target.left - GAP - card.width,
        top: clampY(sideTop),
      }),
    },
    below: {
      room: viewport.height - (target.top + target.height) - GAP - MARGIN - card.height,
      at: () => ({
        left: clampX(target.left + target.width / 2 - card.width / 2),
        top: target.top + target.height + GAP,
      }),
    },
    above: {
      room: target.top - GAP - MARGIN - card.height,
      at: () => ({
        left: clampX(target.left + target.width / 2 - card.width / 2),
        top: target.top - GAP - card.height,
      }),
    },
  } as const;
  const ring: TourPlacementRect = {
    left: target.left - TOUR_RING_PAD,
    top: target.top - TOUR_RING_PAD,
    width: target.width + 2 * TOUR_RING_PAD,
    height: target.height + 2 * TOUR_RING_PAD,
  };
  const keepClear: ReadonlyArray<TourPlacementRect> = [ring, ...avoid, ...asks];
  const cleared = (spot: TourCardPlacement) =>
    keepClear.every((other) => !overlaps({ ...spot, ...card }, other));
  // Slides a spot along its side's free axis to the nearest place that clears
  // everything: tucked just above or just below each rectangle in the way.
  // Above or below the control it may also step further out, past a row that
  // spans its side (the start screen's suggestions under the composer).
  const inside = (spot: TourCardPlacement) =>
    spot.top >= MARGIN && spot.top + card.height <= viewport.height - MARGIN;
  // A stepped spot stays on its own side of the control: past a rectangle on
  // the far side, a card meant for below would land above the control.
  const onOwnSide = (side: keyof typeof options) => (spot: TourCardPlacement) =>
    side === "below"
      ? spot.top >= target.top + target.height
      : spot.top + card.height <= target.top;
  const slide = (side: keyof typeof options, spot: TourCardPlacement) => {
    if (cleared(spot)) return spot;
    const vertical = side === "right" || side === "left";
    const candidates = keepClear.flatMap((other) =>
      vertical
        ? [
            { left: spot.left, top: clampY(other.top - GAP - card.height) },
            { left: spot.left, top: clampY(other.top + other.height + GAP) },
          ]
        : [
            { left: clampX(other.left - GAP - card.width), top: spot.top },
            { left: clampX(other.left + other.width + GAP), top: spot.top },
            ...[
              {
                left: spot.left,
                top:
                  side === "below" ? other.top + other.height + GAP : other.top - GAP - card.height,
              },
            ].filter(onOwnSide(side)),
          ].filter(inside),
    );
    const distance = (candidate: TourCardPlacement) =>
      Math.abs(candidate.left - spot.left) + Math.abs(candidate.top - spot.top);
    return candidates
      .filter(cleared)
      .sort((first, second) => distance(first) - distance(second))[0];
  };
  const place = (side: keyof typeof options) => {
    const spot = options[side].at();
    return slide(side, { left: clampX(spot.left), top: clampY(spot.top) });
  };
  const allowed: ReadonlyArray<keyof typeof options> =
    asks.length === 0 ? sides : [...sides, "above", "below", "left", "right"];
  const fitting = allowed.find((side) => options[side].room >= 0 && place(side) !== undefined);
  if (fitting !== undefined) {
    const spot = place(fitting);
    if (spot !== undefined) return spot;
  }
  const roomiest = sides.reduce((best, side) =>
    options[side].room > options[best].room ? side : best,
  );
  const covering = {
    left: clampX(options[roomiest].at().left),
    top: clampY(options[roomiest].at().top),
  };
  return (
    place(roomiest) ??
    (asks.length === 0
      ? covering
      : (nearestClear(covering, [ring, ...asks]) ?? nearestClear(covering, asks) ?? covering))
  );

  /** The nearest place in the whole window that clears these, against an edge of one of them. */
  function nearestClear(
    from: TourCardPlacement,
    others: ReadonlyArray<TourPlacementRect>,
  ): TourCardPlacement | undefined {
    const lefts = [from.left, MARGIN, viewport.width - card.width - MARGIN];
    const tops = [from.top, MARGIN, viewport.height - card.height - MARGIN];
    for (const other of others) {
      lefts.push(other.left - GAP - card.width, other.left + other.width + GAP);
      tops.push(other.top - GAP - card.height, other.top + other.height + GAP);
    }
    const distance = (spot: TourCardPlacement) =>
      Math.abs(spot.left - from.left) + Math.abs(spot.top - from.top);
    return lefts
      .flatMap((left) => tops.map((top) => ({ left: clampX(left), top: clampY(top) })))
      .filter((spot) => others.every((other) => !overlaps({ ...spot, ...card }, other)))
      .sort((first, second) => distance(first) - distance(second))[0];
  }
}
