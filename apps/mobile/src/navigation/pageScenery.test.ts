// @vitest-environment jsdom
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform, RefreshControl, Text, View } from "react-native";
import { HeaderHeightContext } from "@react-navigation/elements";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GroundPicture } from "../../design-system/groundPrint";
import { ThemeProvider } from "../../design-system/theme";

const state = vi.hoisted(() => ({ focused: true, tall: 874 }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => state.focused }));
vi.mock("@react-navigation/elements", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@react-navigation/elements")>()),
  useFrameSize: <T>(select: (frame: { width: number; height: number }) => T) =>
    select({ width: 402, height: state.tall }),
}));
vi.mock("../../design-system", async () => ({
  ...(await vi.importActual<object>("../../design-system/theme")),
  ...(await vi.importActual<object>("../../design-system/tokens")),
  ...(await vi.importActual<object>("../../design-system/tone")),
}));

import { EmptyStage, FootGround, PageSceneryProvider, StartScenery } from "./pageScenery";
import { PageScroll } from "./pageScroll";
import {
  ApartFromControls,
  PageScene,
  SceneryBeside,
  StageSceneryProvider,
  type Scene,
} from "./scene";

const COVERED = 34;
const system = Platform.OS;
let host: HTMLElement;
let root: Root;
/** The pictures the system has been handed and has yet to read. */
let unread: Array<() => void>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  unread = [];
  vi.stubGlobal(
    "Image",
    class {
      onload: ((event: object) => void) | undefined;
      set src(_: string) {
        unread.push(() => this.onload?.({}));
      }
    },
  );
  vi.useFakeTimers();
  state.focused = true;
  state.tall = 874;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Platform.OS = system;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(children: ReactNode, backgroundPicture: GroundPicture = "landscape-ridges") {
  act(() =>
    root.render(
      createElement(ThemeProvider, {
        preference: "dark",
        backgroundPicture,
        children: createElement(
          SafeAreaInsetsContext.Provider,
          { value: { top: 0, right: 0, bottom: COVERED, left: 0 } },
          children,
        ),
      }),
    ),
  );
}

const node = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

/** Stands for the system, which tells a view where it was laid out. */
function lay(
  view: Element | null | undefined,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const told = view as { __reactLayoutHandler?: (event: object) => void } | null | undefined;
  if (typeof told?.__reactLayoutHandler !== "function")
    throw new Error("Nothing asks where it is.");
  const layout = { x, y, width, height };
  act(() => told.__reactLayoutHandler?.({ nativeEvent: { layout } }));
}

/** Prints what is asked for, and tells each picture that the system has read it. */
function print() {
  act(() => void vi.advanceTimersByTime(600));
  for (const done of unread.splice(0)) done();
  act(() => void vi.advanceTimersByTime(600));
}

const size = (view: Element | null | undefined) => {
  const style = (view as HTMLElement | null | undefined)?.style;
  return { height: parseFloat(style?.height ?? ""), bottom: parseFloat(style?.bottom ?? "") };
};

describe("a page that scrolls", () => {
  const page = (
    props: object = {},
    row: ReactNode = createElement(Text, null, "The last line"),
    place: { readonly behindBar?: boolean; readonly tabs?: boolean } = {},
  ) =>
    createElement(PageSceneryProvider, {
      behindBar: place.behindBar ?? false,
      tabs: place.tabs ?? false,
      children: createElement(
        View,
        { testID: "page" },
        createElement(PageScroll, { testID: "list", ...props }, row),
      ),
    });
  /** The end of what the list holds. */
  const mark = () => node("list")?.firstElementChild?.lastElementChild;
  const scene = () => node("mobile-page-scenery")?.firstElementChild;

  it("has the landscape from its last line to the foot of the screen", () => {
    render(page());
    lay(node("mobile-page-scenery"), 0, 0, 402, 800);
    lay(node("list"), 0, 0, 402, 800);
    lay(mark(), 0, 300, 402, 500);
    expect(size(node("mobile-page-scenery")?.firstElementChild)).toEqual({
      height: 500,
      bottom: 0,
    });
    lay(mark(), 0, 420, 402, 380);
    expect(size(node("mobile-page-scenery")?.firstElementChild).height).toBe(380);
    lay(mark(), 0, 1400, 402, 0);
    expect(node("mobile-page-scenery")?.childElementCount).toBe(0);
  });

  it("finds the end of a list that stands lower on its page, also inside a refresh control", () => {
    render(page());
    lay(node("mobile-page-scenery"), 0, 0, 402, 800);
    lay(node("list"), 0, 64, 402, 736);
    lay(mark(), 0, 300, 402, 436);
    expect(size(node("mobile-page-scenery")?.firstElementChild).height).toBe(800 - 364);
    const refreshControl = createElement(RefreshControl, {
      refreshing: false,
      onRefresh: () => undefined,
      testID: "refresh",
    });
    render(page({ refreshControl }));
    lay(node("mobile-page-scenery"), 0, 0, 402, 800);
    lay(node("refresh"), 0, 64, 402, 736);
    lay(mark(), 0, 300, 402, 436);
    expect(size(node("mobile-page-scenery")?.firstElementChild).height).toBe(800 - 364);
  });

  /** A page that holds 300 points of words under a bar this tall. */
  const opened = (bar: number, behindBar = true) => {
    render(
      createElement(HeaderHeightContext.Provider, {
        value: bar,
        children: page({}, undefined, { behindBar }),
      }),
    );
    lay(node("mobile-page-scenery"), 0, 0, 402, state.tall);
    lay(node("list"), 0, 0, 402, state.tall);
    lay(mark(), 0, 300, 402, 0);
    return size(scene()).height;
  };

  /** The bar stands still, here for long enough to say how tall it is. */
  const rests = (ms = 700) => act(() => void vi.advanceTimersByTime(ms));

  it("leaves the last line alone where the page begins behind the screen's bar", () => {
    // Where the title is a small one the bar says it is lower than was thought.
    expect(opened(116)).toBe(874 - 116 - 300);
    rests(300);
    expect(opened(64)).toBe(874 - 64 - 300);
    // A large title, which the system keeps the rows below.
    expect(opened(168)).toBe(874 - 168 - 300);
    // Any other page begins where its bar ends.
    expect(opened(168, false)).toBe(874 - 300);
  });

  it("leaves the last line alone while the page scrolls and while it is pulled down", () => {
    opened(116);
    opened(168);
    rests();
    // It folds as the page scrolls. The rows are back under all of it when the person lets go.
    expect(opened(116)).toBe(874 - 168 - 300);
    rests();
    expect(opened(116)).toBe(874 - 168 - 300);
    // It grows while the page is pulled down or refreshed. The rows go with it, and come back.
    expect(opened(228)).toBe(874 - 228 - 300);
    expect(opened(168)).toBe(874 - 168 - 300);
  });

  it("asks the bar again when the page gets another height", () => {
    opened(168);
    rests();
    // A phone that is turned has a lower bar, which it says a moment later.
    state.tall = 760;
    expect(opened(168)).toBe(760 - 168 - 300);
    expect(opened(54)).toBe(760 - 54 - 300);
    // A window that is made lower may keep its bar, which still folds.
    rests();
    state.tall = 700;
    opened(54);
    rests();
    expect(opened(32)).toBe(700 - 54 - 300);
  });

  it("does not bring another page's picture before the bar has said how tall it is", () => {
    const shows = () => (scene() as HTMLElement).style.opacity;
    // Two pages, whose pictures are printed.
    for (const bar of [140, 200]) {
      opened(0);
      opened(bar);
      print();
      expect(shows()).toBe("1");
      render(null);
    }
    // A third one is thought to be like the first, and is like the second.
    opened(140);
    act(() => void vi.advanceTimersByTime(100));
    expect(shows()).toBe("0");
    opened(200);
    print();
    expect(shows()).toBe("1");
  });

  it("covers none of the page until its picture comes, since the page may still be moving", () => {
    render(page());
    lay(node("mobile-page-scenery"), 0, 0, 398, 800);
    lay(node("list"), 0, 0, 398, 800);
    lay(mark(), 0, 300, 398, 500);
    expect((scene() as HTMLElement).style.opacity).toBe("0");
    print();
    expect((scene() as HTMLElement).style.opacity).toBe("1");
    lay(mark(), 0, 380, 398, 420);
    expect((scene() as HTMLElement).style.opacity).toBe("1");
  });

  it("stands over Android's own tab bar, which lies over the page, with room for the last line", () => {
    Platform.OS = "android";
    render(page({}, undefined, { tabs: true }));
    lay(node("mobile-page-scenery"), 0, 0, 402, 800);
    lay(node("list"), 0, 0, 402, 800);
    lay(mark(), 0, 1400, 402, 0);
    const reaches = size(scene()).height;
    expect(reaches).toBeGreaterThan(COVERED + 80);
    expect(parseFloat((mark() as HTMLElement).style.minHeight)).toBe(reaches);
  });

  it("draws after the list, which the system looks for first, and is nothing to touch or read", () => {
    render(page());
    const scenery = node("mobile-page-scenery");
    expect(node("page")?.firstElementChild).toBe(node("list"));
    expect(scenery?.getAttribute("aria-hidden")).toBe("true");
    expect(scenery === null ? "" : getComputedStyle(scenery).pointerEvents).toBe("none");
  });

  it("goes with its landscape, and the page under it stays as it was", () => {
    let started = 0;
    function Row() {
      useEffect(() => void (started += 1), []);
      return null;
    }
    const row = createElement(Row);
    render(page({}, row));
    expect(node("mobile-page-scenery")).not.toBeNull();
    for (const other of ["plain", "pattern-mesh", "landscape-fjord"] as const) {
      render(page({}, row), other);
      expect(node("mobile-page-scenery") !== null).toBe(other === "landscape-fjord");
    }
    expect(started).toBe(1);
  });
});

describe("a stage with nothing open", () => {
  const stage = () =>
    createElement(EmptyStage, {
      testID: "stage",
      children: createElement(Text, null, "Pick one"),
    });

  it("says so over the landscape", () => {
    render(stage());
    lay(node("stage"), 96, 0, 700, 800);
    lay(node("stage")?.lastElementChild, 200, 370, 300, 60);
    const [scenery, words] = [...(node("stage")?.children ?? [])];
    expect(scenery).toBe(node("mobile-start-scenery"));
    expect(words?.textContent).toBe("Pick one");
    print();
    expect(node("mobile-landscape")?.style.width).toBe("700px");
  });

  it("is only its words with another background", () => {
    render(stage(), "plain");
    lay(node("stage"), 0, 0, 700, 800);
    lay(node("stage")?.lastElementChild, 200, 370, 300, 60);
    expect(node("stage")?.childElementCount).toBe(1);
  });
});

describe("a thread's foot", () => {
  const ground = (height: number, box: number) =>
    createElement(FootGround, { box, foot: { width: 402, height } });
  const reaches = () => size(node("mobile-landscape")?.parentElement?.parentElement).height;

  it("has the low picture behind the message box, and none while an answer is written", () => {
    render(ground(110, 110));
    print();
    expect(reaches()).toBe(COVERED + 110);
    render(ground(20, 110));
    expect(node("mobile-thread-foot-ground")).not.toBeNull();
    expect(node("mobile-landscape")).toBeNull();
  });

  it("keeps the picture off the lines and queued messages that stand over the box", () => {
    render(ground(340, 74));
    print();
    expect(reaches()).toBe(COVERED + 74);
    render(ground(420, 300));
    print();
    expect(reaches()).toBe(COVERED + 120);
  });

  it("lets a pattern or a photo show through", () => {
    render(ground(110, 110), "pattern-mesh");
    expect(node("mobile-thread-foot-ground")).toBeNull();
  });
});

describe("the controls beside the stage", () => {
  const scene = (height: number): Scene => ({
    height,
    picture: { pose: "low", height, composed: height },
    tone: "#131417",
    clears: false,
  });
  const screen = (...pages: ReadonlyArray<ReactNode>) =>
    createElement(StageSceneryProvider, {
      beside: 96,
      children: [
        ...pages.map((page, at) => createElement(View, { key: at }, page)),
        createElement(SceneryBeside, { key: "beside" }),
      ],
    });

  it("have the rest of the page's own picture", () => {
    render(screen(createElement(PageScene, { scene: scene(120), width: 700 })));
    print();
    const beside = node("mobile-scenery-beside");
    const part = beside?.querySelector<HTMLElement>('[data-testid="mobile-landscape"]');
    const whole = host.querySelector<HTMLElement>('[data-testid="mobile-landscape"]');
    expect(part).not.toBe(whole);
    expect(whole?.style.width).toBe("796px");
    expect(part?.style.width).toBe("796px");
    expect(part?.style.left).toBe("-700px");
  });

  it("have none beside a page that does not reach them, whose picture is its own", () => {
    const page = createElement(PageScene, { scene: scene(120), width: 500 });
    render(screen(createElement(ApartFromControls, { apart: true, children: page })));
    print();
    expect(node("mobile-landscape")?.style.width).toBe("500px");
    expect(node("mobile-scenery-beside")).toBeNull();
  });

  it("have it for as long as the page is the one in front", () => {
    const page = (height: number) =>
      createElement(PageScene, { key: height, scene: scene(height), width: 700 });
    render(screen(page(120)));
    expect(size(node("mobile-scenery-beside")?.firstElementChild).height).toBe(120);
    // The next page tells of its own before the one under it has gone.
    render(screen(page(120), page(160)));
    expect(size(node("mobile-scenery-beside")?.firstElementChild).height).toBe(160);
    render(screen(null, page(160)));
    expect(size(node("mobile-scenery-beside")?.firstElementChild).height).toBe(160);
    state.focused = false;
    render(screen(null, page(160)));
    expect(node("mobile-scenery-beside")).toBeNull();
  });
});

it("rides up with a start page that the keyboard holds, and fills what it leaves", () => {
  const words = { middle: 200, width: 300, height: 90 };
  render(
    createElement(StartScenery, {
      page: { width: 402, height: 460, covered: 0, lift: 320, words },
    }),
  );
  print();
  const picture = node("mobile-landscape");
  expect(parseFloat(picture?.style.height ?? "")).toBeLessThanOrEqual(460);
  expect(parseFloat(picture?.style.height ?? "")).toBeGreaterThan(460 - 44);
});
