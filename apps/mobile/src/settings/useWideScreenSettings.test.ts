import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { useWideScreenSettings } from "./useWideScreenSettings";

const device = vi.hoisted(() => ({
  os: "ios",
  pad: false,
  window: 393,
  screen: { width: 393, height: 852 },
}));
vi.mock("react-native", () => ({
  Dimensions: { get: () => device.screen },
  Platform: {
    get OS() {
      return device.os;
    },
    get isPad() {
      return device.pad;
    },
  },
  useWindowDimensions: () => ({ width: device.window }),
}));

function Layout() {
  return useWideScreenSettings() ? "wide" : "compact";
}

it.each([
  ["phone", "ios", false, 393, 393, 852, "compact"],
  ["foldable cover", "ios", false, 466, 466, 951, "compact"],
  ["open foldable", "ios", false, 669, 669, 951, "wide"],
  ["narrow iPad window", "ios", true, 400, 400, 800, "wide"],
  ["tablet in split view", "android", false, 416, 1170, 840, "wide"],
  ["open Android foldable", "android", false, 720, 720, 680, "wide"],
] as const)("picks settings for the %s", (_name, os, pad, window, width, height, expected) => {
  Object.assign(device, { os, pad, window, screen: { width, height } });
  expect(renderToStaticMarkup(createElement(Layout))).toBe(expected);
});
