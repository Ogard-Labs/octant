import { afterAll, expect, vi } from "vitest";

/**
 * The node tests share a worker without isolation, so fake timers one file
 * leaves on are still on in the next. That file then waits on a real
 * `setTimeout` that never fires and fails 15 seconds later, and which file
 * depends on the order the worker took them in: `threadImageOffers` and
 * `readIssuesAcrossRepositories` each timed out on some runs while
 * `readCursorStore` was the one leaving them on (seen 2026-11-30). This fails
 * the file that left them on, and gives the next file real timers either way.
 */
afterAll(() => {
  const leftOn = vi.isFakeTimers();
  vi.useRealTimers();
  expect(
    leftOn,
    "This file left fake timers on. Call vi.useRealTimers() in an afterEach that covers every test.",
  ).toBe(false);
});
