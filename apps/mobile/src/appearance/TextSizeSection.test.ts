// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
});
vi.mock("../../design-system/themeAtmospheres", () => ({ themeAtmosphereSources: {} }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../hosts/expoSecureStorage", () => ({ createExpoSecureStringStorage: () => ({}) }));
vi.mock("./wallpaperFile", () => ({
  removeManagedWallpaperFile: vi.fn(),
  wallpaperFileExists: vi.fn(),
}));
vi.mock("../ui/NativeChrome", () => ({
  ListSection: (props: { readonly children: unknown }) => props.children,
}));

import { AppearanceProvider } from "./AppearanceContext";
import { createAppearanceStore } from "./AppearanceStore";
import { TextSizeSection } from "./TextSizeSection";

let container: HTMLElement;
let root: Root;
const kept = new Map<string, string>();
const store = createAppearanceStore({
  getItem: async (key) => kept.get(key) ?? null,
  setItem: async (key, value) => void kept.set(key, value),
  deleteItem: async (key) => void kept.delete(key),
});

beforeEach(async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(AppearanceProvider, { store, children: createElement(TextSizeSection) }),
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => at(id)?.click());

it("changes one kind of text at a time, keeps it, and gives the usual size back", async () => {
  const sample = () => at("mobile-text-size-terminal")?.lastElementChild?.firstElementChild;
  expect((sample() as HTMLElement).style.fontSize).toBe("12px");
  expect(at("mobile-text-size-terminal-reset")).toBeNull();
  for (let step = 0; step < 6; step += 1) await press("mobile-text-size-terminal-larger");
  expect(at("mobile-text-size-terminal-value")?.textContent).toBe("200%");
  expect(at("mobile-text-size-terminal-larger")?.getAttribute("aria-disabled")).toBe("true");
  expect((sample() as HTMLElement).style.fontSize).toBe("24px");
  expect(at("mobile-text-size-code-value")?.textContent).toBe("100%");
  expect((await store.load()).terminalTextSize).toBe(2);
  await press("mobile-text-size-terminal-reset");
  expect(at("mobile-text-size-terminal-value")?.textContent).toBe("100%");
  expect(await store.load()).not.toHaveProperty("terminalTextSize");
});
