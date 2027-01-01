// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
});
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../hosts/expoSecureStorage", () => ({ createExpoSecureStringStorage: () => ({}) }));
vi.mock("./wallpaperFile", () => ({
  removeManagedWallpaperFile: vi.fn(),
  wallpaperFileExists: vi.fn(),
}));

import { useTheme } from "../../design-system/theme";
import { AppearanceProvider } from "./AppearanceContext";
import { createAppearanceStore, DEFAULT_APPEARANCE } from "./AppearanceStore";

it("shows no landscape before the one the person chose", async () => {
  const store = createAppearanceStore({
    getItem: async () => null,
    setItem: async () => undefined,
    deleteItem: async () => undefined,
  });
  let read = (_: typeof DEFAULT_APPEARANCE) => undefined as void;
  vi.spyOn(store, "load").mockReturnValue(new Promise((resolve) => void (read = resolve)));
  const seen: Array<string | undefined> = [];
  const Look = () => {
    seen.push(useTheme().landscape?.kind);
    return null;
  };
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(createElement(AppearanceProvider, { store, children: createElement(Look) })),
  );
  expect(new Set(seen)).toEqual(new Set([undefined]));
  await act(async () => read({ ...DEFAULT_APPEARANCE, picture: "landscape-dunes" }));
  expect(new Set(seen)).toEqual(new Set([undefined, "dunes"]));
  act(() => root.unmount());
});
