import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groundClock, REST_AFTER_MS, type GroundClock } from "./appBackdropClock";

describe("groundClock", () => {
  let focused = true;
  let clock: GroundClock;
  const wake = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    focused = true;
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    wake.mockClear();
    clock = groundClock(wake);
  });
  afterEach(() => {
    clock.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("runs while the window is in use and stands a minute after the last sign of it", () => {
    vi.advanceTimersByTime(REST_AFTER_MS - 1);
    window.dispatchEvent(new Event("pointermove"));
    vi.advanceTimersByTime(REST_AFTER_MS);
    expect(clock.resting()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(clock.resting()).toBe(true);
    expect(wake).not.toHaveBeenCalled();
  });

  it("goes on from where it stood when the window is used again", () => {
    vi.advanceTimersByTime(REST_AFTER_MS + 1);
    expect(clock.resting()).toBe(true);
    const stood = clock.moved();
    vi.advanceTimersByTime(500_000);
    expect(clock.moved()).toBe(stood);
    window.dispatchEvent(new Event("keydown"));
    expect(clock.resting()).toBe(false);
    expect(wake).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(40);
    expect(clock.moved()).toBe(stood + 40);
  });

  it("stands while another window has the focus, whatever the pointer passes over", () => {
    focused = false;
    window.dispatchEvent(new Event("blur"));
    expect(clock.resting()).toBe(true);
    window.dispatchEvent(new Event("pointermove"));
    expect(clock.resting()).toBe(true);
    focused = true;
    window.dispatchEvent(new Event("focus"));
    expect(clock.resting()).toBe(false);
    expect(wake).toHaveBeenCalledOnce();
  });

  it("runs on when a page inside the window takes the focus", () => {
    window.dispatchEvent(new Event("blur"));
    expect(clock.resting()).toBe(false);
  });

  it("leaves nothing listening once it is stopped", () => {
    vi.advanceTimersByTime(REST_AFTER_MS + 1);
    expect(clock.resting()).toBe(true);
    clock.stop();
    window.dispatchEvent(new Event("keydown"));
    expect(wake).not.toHaveBeenCalled();
  });
});
