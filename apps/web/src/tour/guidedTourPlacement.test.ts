import { describe, expect, it } from "vitest";
import { GUIDED_TOUR_STEPS, placeTourCard } from "./guidedTourSteps";

const viewport = { width: 1440, height: 900 };
const card = { width: 336, height: 270 };

describe("placeTourCard", () => {
  it("slides a card beside a control at the foot of the sidebar up above the account row", () => {
    const gear = { left: 6, top: 856, width: 32, height: 32 };
    const account = { left: 44, top: 836, width: 328, height: 44 };
    const spot = placeTourCard(gear, card, viewport, ["right", "above"], "center", [account]);
    expect(spot.left).toBeGreaterThan(gear.left + gear.width);
    expect(spot.top + card.height).toBeLessThanOrEqual(account.top);
  });

  it("leaves the card level with its control when nothing is in the way", () => {
    const button = { left: 6, top: 300, width: 32, height: 32 };
    const spot = placeTourCard(button, card, viewport, ["right", "below"]);
    expect(spot.top).toBe(button.top + button.height / 2 - card.height / 2);
  });

  it("leaves 16px between the card and the ring round its control", () => {
    const composer = { left: 482, top: 758, width: 800, height: 82 };
    const spot = placeTourCard(composer, card, viewport, ["above", "left"]);
    expect(composer.top - 4 - (spot.top + card.height)).toBeGreaterThanOrEqual(16);
  });

  it("never covers the control it points at", () => {
    const control = { left: 600, top: 800, width: 200, height: 60 };
    const spot = placeTourCard(control, card, viewport, ["above", "right"]);
    const covers =
      spot.left < control.left + control.width &&
      spot.left + card.width > control.left &&
      spot.top < control.top + control.height &&
      spot.top + card.height > control.top;
    expect(covers).toBe(false);
  });

  it("puts the composer's card under the start screen's composer, clear of its notice", () => {
    const sides = GUIDED_TOUR_STEPS.find((step) => step.id === "compose")?.sides ?? [];
    const startScreen = { width: 1440, height: 860 };
    const composer = { left: 482, top: 368, width: 800, height: 144 };
    const spot = placeTourCard(composer, { width: 336, height: 278 }, startScreen, sides);
    expect(spot.top).toBeGreaterThanOrEqual(composer.top + composer.height + 4 + 16);
    expect(spot.top + 278).toBeLessThanOrEqual(startScreen.height - 12);
  });

  it("steps the composer's card past the start screen's suggestions under the composer", () => {
    const sides = GUIDED_TOUR_STEPS.find((step) => step.id === "compose")?.sides ?? [];
    const startScreen = { width: 1440, height: 860 };
    const composer = { left: 481, top: 312, width: 800, height: 141 };
    const suggestions = { left: 481, top: 469, width: 800, height: 28 };
    const tall = { width: 336, height: 280 };
    const spot = placeTourCard(composer, tall, startScreen, sides, "center", [suggestions]);
    expect(spot.top).toBeGreaterThanOrEqual(suggestions.top + suggestions.height + 16);
    expect(spot.top + tall.height).toBeLessThanOrEqual(startScreen.height - 12);
  });

  it("never carries a card meant for below a control to above it", () => {
    // Below is blocked by a band across the window with no room under it, and
    // a far strip at the window's head is the only other thing to step past.
    const window = { width: 1440, height: 860 };
    const control = { left: 481, top: 400, width: 800, height: 141 };
    const band = { left: 0, top: 560, width: 1440, height: 200 };
    const strip = { left: 0, top: 0, width: 1440, height: 8 };
    const tall = { width: 336, height: 280 };
    const spot = placeTourCard(control, tall, window, ["below", "above"], "center", [band, strip]);
    // Above takes it, 16px clear of the ring: stepped past the strip as a
    // "below" spot it stood at the window's head, 92px from the control.
    expect(spot.top).toBe(control.top - 4 - 16 - tall.height);
  });

  describe("with a request waiting above the composer", () => {
    const sides = GUIDED_TOUR_STEPS.find((step) => step.id === "compose")?.sides ?? [];
    const tall = { width: 336, height: 298 };
    // A thread at each window size: the composer at its foot, the request over it.
    const windows = [
      { width: 1440, height: 900, left: 546, column: 680, ask: 178 },
      { width: 1280, height: 800, left: 466, column: 680, ask: 260 },
      { width: 900, height: 700, left: 356, column: 520, ask: 330 },
      { width: 760, height: 660, left: 24, column: 712, ask: 178 },
    ];
    it.each(windows)("never covers it at $width by $height", (at) => {
      const composer = { left: at.left, top: at.height - 100, width: at.column, height: 90 };
      const request = {
        left: at.left + 50,
        top: composer.top - 22 - at.ask,
        width: at.column - 100,
        height: at.ask,
      };
      const rail = { left: 0, top: 50, width: 52, height: at.height - 50 };
      const spot = placeTourCard(composer, tall, at, sides, "center", [rail], [request]);
      const covers =
        spot.left < request.left + request.width &&
        spot.left + tall.width > request.left &&
        spot.top < request.top + request.height &&
        spot.top + tall.height > request.top;
      expect(covers).toBe(false);
      expect(spot.left).toBeGreaterThanOrEqual(12);
      expect(spot.top).toBeGreaterThanOrEqual(12);
      expect(spot.left + tall.width).toBeLessThanOrEqual(at.width - 12);
      expect(spot.top + tall.height).toBeLessThanOrEqual(at.height - 12);
    });
  });

  it("puts the composer's card above a thread's composer at the foot of the pane", () => {
    const sides = GUIDED_TOUR_STEPS.find((step) => step.id === "compose")?.sides ?? [];
    const composer = { left: 482, top: 758, width: 800, height: 82 };
    const spot = placeTourCard(composer, card, viewport, sides);
    expect(spot.top + card.height).toBeLessThanOrEqual(composer.top - 4 - 16);
  });
});
