// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Animated } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("../ui/useReduceMotion", () => ({ useReduceMotion: () => false }));
vi.mock("../../design-system", async () => ({
  ...(await vi.importActual<object>("../../design-system/theme")),
  ...(await vi.importActual<object>("../../design-system/tokens")),
  ...(await vi.importActual<object>("../../design-system/tone")),
}));
vi.mock("../../design-system/landscape", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../design-system/landscape")>();
  return { ...actual, landscapeImage: vi.fn(actual.landscapeImage) };
});

import { landscapeImage } from "../../design-system/landscape";
import { ThemeProvider } from "../../design-system/theme";
import { LandscapePicture } from "./LandscapePicture";

let host: HTMLElement;
let root: Root;
/** The pictures the system has been handed and has yet to read. */
let unread: Array<() => void>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  // In a test an animation ends as it starts, and a picture on its way out would never be there.
  vi.spyOn(Animated, "timing").mockImplementation((value, { duration, toValue }) => {
    let ends: ReturnType<typeof setTimeout> | undefined;
    return {
      start: (ended) => {
        ends = setTimeout(() => {
          (value as Animated.Value).setValue(Number(toValue));
          ended?.({ finished: true });
        }, duration);
      },
      stop: () => clearTimeout(ends),
      reset: () => undefined,
    };
  });
  unread = [];
  vi.mocked(landscapeImage).mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

/** A frame this wide: a whole number of dots, which no other test has a picture of. */
function want(width: number, waits = false) {
  act(() =>
    root.render(
      createElement(ThemeProvider, {
        preference: "dark",
        backgroundPicture: "landscape-ridges",
        children: createElement(LandscapePicture, {
          frame: { width, height: 120, composed: 60, sky: 60, pose: "whole" },
          waits,
        }),
      }),
    ),
  );
}

const read = async () => {
  for (const done of unread.splice(0)) done();
  await wait(1);
};

/** How wide each picture on the page is, and how much of it shows. */
const pictures = () =>
  [...host.querySelectorAll<HTMLElement>('[data-testid="mobile-landscape"]')].map(({ style }) => [
    parseFloat(style.width),
    Number(style.opacity),
  ]);

/** Long enough to print a frame that stands still, and to fade it in. */
const PRINTS = 200;
const FADES = 400;

it("comes back at once when its frame does, also while it is on its way out", async () => {
  want(200);
  await wait(PRINTS);
  await read();
  await wait(FADES);
  expect(pictures()).toEqual([[200, 1]]);

  want(204);
  await wait(PRINTS);
  await read();
  await wait(100);
  expect(pictures().map(([width]) => width)).toEqual([200, 204]);

  // A keyboard that closes and opens again asks for the first one while it fades.
  want(200);
  await wait(FADES);
  expect(pictures()).toEqual([[200, 1]]);
});

it("is never gone while the next one is on its way, however many were asked for", async () => {
  want(220);
  await wait(PRINTS);
  await read();
  await wait(FADES);

  want(224);
  await wait(PRINTS);
  want(228);
  await wait(PRINTS);
  expect(pictures()).toEqual([
    [220, 1],
    [228, 0],
  ]);

  await read();
  await wait(FADES);
  expect(pictures()).toEqual([[228, 1]]);
});

it("waits for a frame that is a guess, also where that one was printed before", async () => {
  want(240);
  await wait(PRINTS);
  await read();
  await wait(FADES);
  act(() => root.unmount());
  root = createRoot(host);

  // Another page's picture is this tall, and this page is about to say that it is not.
  want(240, true);
  await wait(PRINTS / 2);
  expect(pictures()).toEqual([]);
  want(244);
  await wait(PRINTS);
  await read();
  await wait(FADES);
  expect(pictures()).toEqual([[244, 1]]);

  // One that says so at last, or never, has the picture all the same.
  act(() => root.unmount());
  for (const says of [true, false]) {
    root = createRoot(host);
    want(240, true);
    if (says) want(240);
    else await wait(PRINTS);
    await read();
    await wait(FADES);
    expect(pictures()).toEqual([[240, 1]]);
    act(() => root.unmount());
  }
  root = createRoot(host);
});

it("is printed once for a frame that moves, when it stands still", async () => {
  want(300);
  await wait(PRINTS);
  await read();
  await wait(FADES);
  expect(landscapeImage).toHaveBeenCalledTimes(1);

  // A sidebar that slides out of a wide screen.
  for (let width = 310; width <= 460; width += 10) {
    want(width);
    await wait(16);
  }
  expect(landscapeImage).toHaveBeenCalledTimes(1);
  expect(pictures()).toEqual([[300, 1]]);

  await wait(PRINTS);
  expect(landscapeImage).toHaveBeenCalledTimes(2);
  await read();
  await wait(FADES);
  expect(pictures()).toEqual([[460, 1]]);
});
