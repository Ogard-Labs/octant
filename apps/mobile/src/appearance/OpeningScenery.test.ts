// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await vi.importActual<object>("../../design-system/theme")),
  ...(await vi.importActual<object>("../../design-system/tokens")),
  ...(await vi.importActual<object>("../../design-system/tone")),
}));

import type { GroundPicture } from "../../design-system/groundPrint";
import { ThemeProvider } from "../../design-system/theme";
import { SceneryAbove, SceneryBehind } from "./OpeningScenery";

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(
  children: ReactNode,
  input: { readonly picture?: GroundPicture; readonly contrast?: boolean } = {},
) {
  act(() =>
    root.render(
      createElement(ThemeProvider, {
        preference: "dark",
        backgroundPicture: input.picture ?? "landscape-ridges",
        increasedContrastOverride: input.contrast ?? false,
        children,
      }),
    ),
  );
  act(() => void vi.advanceTimersByTime(600));
}
const node = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

it("stands over the first screen's words, and only where they leave it room", () => {
  render(createElement(SceneryAbove, { width: 402, height: 437 }));
  expect(node("mobile-scenery-above")?.style.height).toBe("437px");
  expect(parseFloat(node("mobile-landscape")?.style.height ?? "")).toBeLessThanOrEqual(437);
  render(createElement(SceneryAbove, { width: 402, height: 160 }));
  expect(node("mobile-scenery-above")).toBeNull();
});

it("stands behind a whole screen, and is nothing to touch or read", () => {
  const words = { middle: 400, width: 300, height: 120 };
  render(createElement(SceneryBehind, { width: 820, height: 1180, words }));
  const scenery = node("mobile-scenery-behind");
  expect(scenery?.getAttribute("aria-hidden")).toBe("true");
  expect(scenery === null ? "" : getComputedStyle(scenery).pointerEvents).toBe("none");
  expect(node("mobile-landscape")?.style.width).toBe("820px");
});

it("is not there with another background or with increased contrast", () => {
  const words = { middle: 400, width: 300, height: 120 };
  for (const input of [{ picture: "plain" as const }, { contrast: true }]) {
    render(createElement(SceneryAbove, { width: 402, height: 437 }), input);
    expect(host.childElementCount).toBe(0);
    render(createElement(SceneryBehind, { width: 820, height: 1180, words }), input);
    expect(host.childElementCount).toBe(0);
  }
});
