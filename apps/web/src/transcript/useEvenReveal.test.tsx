import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEvenReveal } from "./useEvenReveal";

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "performance",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const words = (count: number) =>
  Array.from({ length: count }, (_, i) => `word${i}`).join(" ") + " ";

it("shows what is already there when mounted mid-stream and paces only new text", () => {
  const start = words(40);
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body: start },
  });
  expect(view.result.current).toBe(start);
  const grown = start + words(40);
  view.rerender({ body: grown });
  expect(view.result.current).toBe(start);
  advance(48);
  expect(view.result.current.length).toBeGreaterThan(start.length);
  expect(view.result.current.length).toBeLessThan(grown.length);
});

it("shows the first content immediately", () => {
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body: "" },
  });
  view.rerender({ body: "Hello there, a first burst." });
  expect(view.result.current).toBe("Hello there, a first burst.");
});

it("reveals bursts at an even rate", () => {
  let body = words(5);
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body },
  });
  const lengths: number[] = [];
  // About 140 characters in a burst every 192 ms.
  for (let burst = 0; burst < 10; burst += 1) {
    body += words(20);
    view.rerender({ body });
    for (let frame = 0; frame < 12; frame += 1) {
      advance(16);
      lengths.push(view.result.current.length);
    }
  }
  const steps = lengths.slice(1).map((length, i) => length - (lengths[i] ?? 0));
  expect(steps.every((step) => step >= 0)).toBe(true);
  expect(steps.filter((step) => step > 0).length).toBeGreaterThan(20);
  // No step dumps a whole burst.
  expect(Math.max(...steps)).toBeLessThan(60);
  // Text keeps coming between bursts, not only when one lands.
  expect(new Set(lengths.slice(100, 112)).size).toBeGreaterThan(3);
});

it("reveals whole words where it can", () => {
  const body = "start " + words(30);
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body: "start " },
  });
  view.rerender({ body });
  for (let frame = 0; frame < 20; frame += 1) {
    advance(16);
    const shown = view.result.current;
    expect(shown.endsWith(" ") || /\bword\d+$/u.test(shown) || shown === "start").toBe(true);
    expect(shown).not.toMatch(/\bwor?d?$/u);
  }
});

it("shows the complete answer as soon as the stream ends and cancels pending steps", () => {
  const body = "x " + words(60);
  const view = renderHook((props) => useEvenReveal(props.body, props.streaming), {
    initialProps: { body: "x ", streaming: true },
  });
  view.rerender({ body, streaming: true });
  advance(32);
  expect(view.result.current.length).toBeLessThan(body.length);
  view.rerender({ body, streaming: false });
  expect(view.result.current).toBe(body);
  expect(vi.getTimerCount()).toBe(0);
});

it("skips ahead when it falls far behind", () => {
  const body = "x " + words(2000);
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body: "x " },
  });
  view.rerender({ body });
  expect(view.result.current).toBe(body);
});

it("shows a replacement or shrunk text immediately", () => {
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body: words(10) },
  });
  view.rerender({ body: words(20) });
  view.rerender({ body: "Rewritten." });
  expect(view.result.current).toBe("Rewritten.");
  advance(100);
  expect(view.result.current).toBe("Rewritten.");
});

it("shows text as it arrives under reduced motion", () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body: "a " },
  });
  view.rerender({ body: "a " + words(50) });
  expect(view.result.current).toBe("a " + words(50));
});

it("reveals a steady stream of short words at the arrival rate without pausing", () => {
  let body = "go ";
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body },
  });
  const lengths: number[] = [];
  // Two characters of text every 20 ms is 0.1 characters a millisecond.
  for (let tick = 0; tick < 150; tick += 1) {
    body += "a ";
    view.rerender({ body });
    advance(20);
    lengths.push(view.result.current.length);
  }
  // Each 100 ms window shows new text, so there is no stall once the buffer drains.
  const windows = [];
  for (let at = 50; at + 5 < lengths.length; at += 5) {
    windows.push((lengths[at + 5] ?? 0) - (lengths[at] ?? 0));
  }
  expect(windows.every((grown) => grown > 0)).toBe(true);
  expect(body.length - (lengths[lengths.length - 1] ?? 0)).toBeLessThan(60);
});

it("holds a long answer to its update interval while streaming", () => {
  const start = "x ".repeat(8_100);
  const view = renderHook((props) => useEvenReveal(props.body, props.streaming), {
    initialProps: { body: start, streaming: true },
  });
  const seen: number[] = [];
  let body = start;
  for (let step = 0; step < 20; step += 1) {
    body += "y ";
    view.rerender({ body, streaming: true });
    advance(16);
    seen.push(view.result.current.length);
  }
  // At most one publish per 80 ms across the 320 ms advanced.
  expect(new Set(seen).size).toBeLessThanOrEqual(5);
});

it("paces a burst after a long pause and shows it all within a tenth of a second", () => {
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body: "start of the answer " },
  });
  advance(2_000);
  const body = "start of the answer " + "abcd efgh ijkl mnop";
  view.rerender({ body });
  advance(32);
  expect(view.result.current.length).toBeGreaterThan("start of the answer ".length);
  expect(view.result.current.length).toBeLessThan(body.length);
  advance(68);
  expect(view.result.current).toBe(body);
});

it("keeps up when the provider sends a new burst before the old one is fully visible", () => {
  let body = "start ";
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body },
  });
  advance(2_000);
  for (let burst = 0; burst < 20; burst += 1) {
    const previous = body;
    body += "abcdefghijklmno";
    view.rerender({ body });
    advance(50);
    expect(view.result.current.startsWith(previous)).toBe(true);
  }
  advance(50);
  expect(view.result.current).toBe(body);
});

it("shows the finished answer even when frames do not run", () => {
  const body = "x " + words(60);
  const view = renderHook((props) => useEvenReveal(props.body, props.streaming), {
    initialProps: { body: "x ", streaming: true },
  });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  view.rerender({ body, streaming: true });
  view.rerender({ body, streaming: false });
  expect(view.result.current).toBe(body);
});

it("shows text as it arrives while the tab is hidden", () => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const view = renderHook((props) => useEvenReveal(props.body, true), {
    initialProps: { body: "a " },
  });
  view.rerender({ body: "a " + words(50) });
  expect(view.result.current).toBe("a " + words(50));
  vi.restoreAllMocks();
});
