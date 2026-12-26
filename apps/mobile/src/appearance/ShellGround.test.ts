// @vitest-environment jsdom
import { act, createElement, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return { width: 400, started: 0, ended: 0 };
});

vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  useWindowDimensions: () => ({ width: state.width, height: 900, scale: 1, fontScale: 1 }),
}));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("../../design-system/PrintedGround", () => ({
  PrintedGround: (props: { readonly testID?: string }) =>
    createElement("div", { "data-testid": props.testID }),
}));
vi.mock("../../design-system/groundPictures", () => ({ pictureSource: () => undefined }));
vi.mock("../../design-system/themeAtmospheres", () => ({
  themeAtmosphereOpacity: { light: 0.58, dark: 0.36 },
}));
vi.mock("../../design-system", async () => vi.importActual("../../design-system/ScreenCanvas"));
vi.mock("./AppearanceContext", () => ({
  useAppearance: () => ({
    preferences: { picture: "pattern-mesh", effect: { kind: "none", cell: 4, levels: 4 } },
  }),
}));

import { ThemeProvider } from "../../design-system/theme";
import { ShellGround } from "./ShellGround";

/** Stands for the navigator: what it holds is lost if it is ever started again. */
function App() {
  const [thread, setThread] = useState("none");
  useEffect(() => {
    state.started += 1;
    return () => {
      state.ended += 1;
    };
  }, []);
  return createElement("button", { onClick: () => setThread("open") }, thread);
}

it("keeps the app where it was when the window crosses between one column and two", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (width: number) => {
    state.width = width;
    act(() =>
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          children: createElement(ShellGround, { children: createElement(App) }),
        }),
      ),
    );
  };
  const ground = () => host.querySelector('[data-testid="mobile-canvas-picture-pattern-mesh"]');

  render(400);
  act(() => host.querySelector("button")?.click());
  expect(ground()).toBeNull();

  for (const width of [900, 400, 640, 639]) {
    render(width);
    expect(host.querySelector("button")?.textContent).toBe("open");
    expect(ground() !== null).toBe(width >= 640);
  }
  expect(state.started).toBe(1);
  expect(state.ended).toBe(0);
  act(() => root.unmount());
  host.remove();
});
