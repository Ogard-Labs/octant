import { afterEach, describe, expect, it, vi } from "vitest";
import {
  documentIsVisible,
  scheduleVisibleInterval,
  scheduleVisibleTimeout,
} from "./documentVisibility";

function setVisibility(value: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value,
  });
}

describe("document visibility polling", () => {
  const originalVisibility = document.visibilityState;

  afterEach(() => {
    setVisibility(originalVisibility);
    vi.useRealTimers();
  });

  it("treats a visible document as visible", () => {
    setVisibility("visible");
    expect(documentIsVisible()).toBe(true);
  });

  it("does not tick while the document is hidden, then ticks once on becoming visible", () => {
    vi.useFakeTimers();
    setVisibility("hidden");
    const tick = vi.fn();
    const stop = scheduleVisibleInterval(tick, 1_000, { runImmediately: true });

    expect(tick).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(tick).not.toHaveBeenCalled();

    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(tick).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(1_000);
    expect(tick).toHaveBeenCalledTimes(2);
    stop();
  });

  it("clears the timer when the interval is stopped", () => {
    vi.useFakeTimers();
    setVisibility("visible");
    const tick = vi.fn();
    const stop = scheduleVisibleInterval(tick, 1_000);
    stop();
    vi.advanceTimersByTime(2_000);
    expect(tick).not.toHaveBeenCalled();
  });

  it("suspends a visible timeout while hidden and catches up once when visible again", () => {
    vi.useFakeTimers();
    setVisibility("visible");
    const callback = vi.fn();
    const stop = scheduleVisibleTimeout(callback, 5_000);
    expect(vi.getTimerCount()).toBe(1);

    setVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(30_000);
    expect(callback).not.toHaveBeenCalled();

    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(callback).toHaveBeenCalledOnce();

    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(10_000);
    expect(callback).toHaveBeenCalledOnce();
    stop();
  });

  it("schedules no timer when a visible timeout starts hidden and cancels cleanly", () => {
    vi.useFakeTimers();
    setVisibility("hidden");
    const callback = vi.fn();
    const stop = scheduleVisibleTimeout(callback, 5_000);
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(15_000);
    expect(callback).not.toHaveBeenCalled();

    stop();
    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(callback).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
