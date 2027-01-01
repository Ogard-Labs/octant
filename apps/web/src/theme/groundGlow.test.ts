import { describe, expect, it, vi } from "vitest";
import { groundGlow } from "./groundGlow";

// The colour is read off a canvas, which this environment has none of.
vi.mock("./cssColorHex", () => ({
  cssColorToHex: (css: string) => (css === "" ? undefined : css),
}));

const style = (roles: Readonly<Record<string, string>>) =>
  ({ getPropertyValue: (role: string) => roles[role] ?? "" }) as CSSStyleDeclaration;

describe("groundGlow", () => {
  it.each([
    ["the accent a person chose", "#2dd4bf", "#f6b58a", "#2dd4bf"],
    ["what waits, where the accent is ink on a dark page", "#f1f0ec", "#f6b58a", "#f6b58a"],
    ["what waits, where the accent is ink on a light page", "#1f1e1b", "#a34a18", "#a34a18"],
    ["grey, in Mono, which makes both grey", "#e6e6e6", "#c8c8c8", "#c8c8c8"],
  ])("lights a drawn ground with %s", (_, accent, waiting, glow) => {
    expect(groundGlow(style({ "--octant-accent": accent, "--octant-warning-text": waiting }))).toBe(
      glow,
    );
  });

  it("falls back on the accent where the theme says no more", () => {
    expect(groundGlow(style({ "--octant-accent": "#f1f0ec" }))).toBe("#f1f0ec");
    expect(groundGlow(style({}))).toBeUndefined();
  });
});
