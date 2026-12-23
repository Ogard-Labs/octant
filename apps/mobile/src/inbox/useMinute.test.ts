// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMinute } from "./useMinute";

const app = vi.hoisted(() => ({ listeners: new Set<(state: string) => void>() }));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: "change", listener: (state: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => void app.listeners.delete(listener) };
    },
  },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-11-25T08:00:20.000Z");
});
afterEach(() => vi.useRealTimers());

function Clock() {
  return createElement("i", null, useMinute().toISOString().slice(11, 19));
}

it("reads the time once for everyone as each minute starts, not in the background, and at once on return", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const shown = () => [...container.children].map((clock) => clock.textContent);
  const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const goes = (state: string) => act(() => app.listeners.forEach((listener) => listener(state)));

  act(() => root.render([createElement(Clock, { key: 1 }), createElement(Clock, { key: 2 })]));
  expect(shown()).toEqual(["08:00:20", "08:00:20"]);
  expect(vi.getTimerCount()).toBe(1);
  pass(39_000);
  expect(shown()).toEqual(["08:00:20", "08:00:20"]);
  pass(1_000);
  expect(shown()).toEqual(["08:01:00", "08:01:00"]);

  goes("background");
  expect(vi.getTimerCount()).toBe(0);
  pass(10 * 60_000);
  expect(shown()).toEqual(["08:01:00", "08:01:00"]);
  goes("active");
  expect(shown()).toEqual(["08:11:00", "08:11:00"]);

  act(() => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
  expect(app.listeners.size).toBe(0);
});
