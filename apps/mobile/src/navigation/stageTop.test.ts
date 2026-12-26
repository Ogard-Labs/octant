// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const theme = vi.hoisted(() => ({ backgroundActive: true, topTone: "#04301f" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await vi.importActual<object>("../../design-system/tokens")),
  ...(await vi.importActual<object>("../../design-system/tone")),
  useTheme: () => theme,
}));

import { StageTopProvider, StageTopTone, useCoversStageTop } from "./stageTop";

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  theme.backgroundActive = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Bar(props: { readonly covers: boolean }) {
  useCoversStageTop(props.covers);
  return null;
}

const tones = () => [
  ...host.querySelectorAll<HTMLElement>('[data-testid="mobile-stage-top-tone"]'),
];
const strengths = () => tones().map((tone) => Number(tone.style.opacity));

/** The stage and the controls each paint the tone, over two pages with a bar. */
function render(first: boolean, second: boolean) {
  act(() =>
    root.render(
      createElement(
        StageTopProvider,
        null,
        createElement(StageTopTone, { key: "stage" }),
        createElement(StageTopTone, { key: "controls" }),
        createElement(Bar, { key: "first", covers: first }),
        createElement(Bar, { key: "second", covers: second }),
      ),
    ),
  );
  act(() => void vi.advanceTimersByTime(400));
}

describe("the top of the stage", () => {
  it("settles in the stage and the controls together while any bar hides rows", () => {
    render(false, false);
    expect(strengths()).toEqual([0, 0]);
    render(true, true);
    expect(strengths()).toEqual([1, 1]);
    render(false, true);
    expect(strengths()).toEqual([1, 1]);
    render(false, false);
    expect(strengths()).toEqual([0, 0]);
  });

  it("paints nothing over a plain page, which has the bar's tone already", () => {
    theme.backgroundActive = false;
    render(true, false);
    expect(tones()).toEqual([]);
  });

  it("asks nothing of a bar outside the wide layout", () => {
    expect(() =>
      act(() => root.render(createElement(Bar, { key: "phone", covers: true }))),
    ).not.toThrow();
  });
});
