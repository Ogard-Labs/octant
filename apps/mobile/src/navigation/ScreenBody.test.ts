// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HeaderHeightContext } from "@react-navigation/elements";
import { View } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";

const state = vi.hoisted(() => ({ glass: true }));
vi.mock("../ui/systemVersion", () => ({ hasLiquidGlass: () => state.glass }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("../../design-system", async () => ({
  ...(await vi.importActual<object>("../../design-system/theme")),
  ...(await vi.importActual<object>("../../design-system/tokens")),
  ...(await vi.importActual<object>("../../design-system/tone")),
}));

import { canMinimizeTabs, PageScroll, useFadesBehindBar } from "./pageScroll";
import { ScreenBody } from "./ScreenBody";

it("keeps the phone tabs expanded for a short list, bounce and scroll-to-top", () => {
  const scroll = (height: number, y: number) =>
    canMinimizeTabs({
      layoutMeasurement: { width: 390, height: 720 },
      contentInset: { top: 100, bottom: 60, left: 0, right: 0 },
      contentOffset: { x: 0, y },
      contentSize: { width: 390, height },
    });
  expect(scroll(540, 24)).toBe(false);
  expect(scroll(1100, -120)).toBe(false);
  expect(scroll(1100, -100)).toBe(false);
  expect(scroll(1100, -50)).toBe(true);
});

const BAR = 100;
let host: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  state.glass = true;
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

const node = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const fade = () => node("mobile-bar-fade");
/** Stands for the screen's bar, which knows whether the page runs under it. */
function Bar(props: { readonly over: boolean }) {
  useFadesBehindBar(props.over);
  return null;
}
const settle = () => act(() => void vi.advanceTimersByTime(400));

function render(input: { readonly under: boolean; readonly list?: boolean }) {
  act(() =>
    root.render(
      createElement(ThemeProvider, {
        preference: "dark",
        children: createElement(HeaderHeightContext.Provider, {
          value: BAR,
          children: createElement(
            ScreenBody,
            { testID: "page" },
            createElement(Bar, { over: input.under }),
            input.list === false
              ? createElement(View)
              : createElement(PageScroll, { testID: "list" }, createElement(View)),
          ),
        }),
      }),
    ),
  );
  settle();
}

function scrollTo(offset: number) {
  const list = node("list");
  if (list === null) throw new Error("The page has no list.");
  // The list rests at minus the bar's height, which a browser cannot scroll to.
  Object.defineProperty(list, "scrollTop", { configurable: true, value: offset });
  act(() => void list.dispatchEvent(new Event("scroll", { bubbles: true })));
  settle();
}

describe("a page under a clear bar", () => {
  it("shows its background up to the top until a row has gone under the bar", () => {
    render({ under: true });
    scrollTo(-BAR);
    expect(fade()?.style.opacity).toBe("0");
    scrollTo(-BAR + 40);
    expect(fade()?.style.opacity).toBe("1");
    expect(Number.parseFloat(fade()?.style.height ?? "0")).toBeGreaterThan(BAR);
    scrollTo(-BAR);
    expect(fade()?.style.opacity).toBe("0");
  });

  it("softens only its top edge where the page is laid out below the bar", () => {
    render({ under: false });
    scrollTo(0);
    expect(fade()?.style.opacity).toBe("0");
    scrollTo(40);
    expect(fade()?.style.opacity).toBe("1");
    expect(Number.parseFloat(fade()?.style.height ?? "0")).toBeLessThan(BAR / 2);
  });

  it("draws after the page's list, which the system looks for first", () => {
    render({ under: true });
    expect(node("page")?.firstElementChild).toBe(node("list"));
  });

  it("leaves alone a page with no list, and a system whose bar is filled", () => {
    render({ under: true, list: false });
    expect(fade()).toBeNull();
    state.glass = false;
    render({ under: true });
    expect(fade()).toBeNull();
  });
});
