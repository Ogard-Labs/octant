import { afterEach, describe, expect, it, vi } from "vitest";
import { motionMilliseconds, prefersReducedMotion } from "./reducedMotion";

afterEach(() => {
  delete document.documentElement.dataset["octantReducedMotion"];
  vi.unstubAllGlobals();
});

describe("a motion token read by script", () => {
  // The stylesheet is minified, and "200ms" comes out as ".2s".
  it.each([
    ["200ms", 200],
    [".2s", 200],
    [" 1.2s ", 1200],
    ["1s", 1000],
    ["0s", 0],
    ["", 0],
  ])("reads %j as %d ms", (value, milliseconds) => {
    expect(motionMilliseconds(value)).toBeCloseTo(milliseconds);
  });
});

describe("whether motion is reduced", () => {
  it("follows Octant's own choice and the system's", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    expect(prefersReducedMotion()).toBe(false);
    document.documentElement.dataset["octantReducedMotion"] = "true";
    expect(prefersReducedMotion()).toBe(true);
    delete document.documentElement.dataset["octantReducedMotion"];
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    expect(prefersReducedMotion()).toBe(true);
  });
});
