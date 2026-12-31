// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";

const status = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return { tell: undefined as ((height: number) => void) | undefined };
});
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
vi.mock("../ui/LiquidGlassSurface", () => ({
  LiquidGlassGroup: (props: { readonly children?: ReactNode }) => props.children ?? null,
  LiquidGlassSurface: (props: { readonly children?: ReactNode }) => props.children ?? null,
}));
vi.mock("../ui/StatusArea", () => ({
  StatusArea: (props: { readonly onHeight: (height: number) => void }) => {
    status.tell = props.onHeight;
    return null;
  },
}));

import { STAGE_BAR_HEIGHT } from "./columns";
import { PadControls } from "./PadControls";

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  status.tell = undefined;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render(insets: { top: number; right: number; bottom: number; left: number }) {
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "dark",
        children: createElement(PadControls, {
          topInset: Math.max(insets.top, 16),
          insets,
          activePlace: "threads",
          rail: undefined,
          inboxCount: 0,
          onSelectPlace: () => undefined,
          onNewThread: () => undefined,
          newDisabled: false,
          moreSections: [],
        }),
      }),
    ),
  );
}

/** The empty room above New, from its own view out to the column. */
function roomAbove(): number {
  let room = 0;
  const column = container.querySelector('[data-testid="mobile-pad-controls"]');
  let node = container.querySelector('[data-testid="mobile-new-thread"]')?.parentElement;
  for (; node && node !== column; node = node.parentElement)
    room += parseFloat(getComputedStyle(node).paddingTop) || 0;
  return room;
}

/** New's own height. */
function newHeight(): number {
  const button = container.querySelector('[data-testid="mobile-new-thread"]');
  if (!button) throw new Error("New is not drawn");
  return parseFloat(getComputedStyle(button).height);
}

describe("the trailing controls", () => {
  it("start right under the status items in iPhone Duo's side strip, and follow them", async () => {
    await render({ top: 0, right: 84, bottom: 34, left: 0 });
    // Until the system answers there is room for a Live Activity over the clock.
    expect(roomAbove()).toBe(216);
    await act(async () => status.tell?.(124));
    expect(roomAbove()).toBe(124);
    await act(async () => status.tell?.(206));
    expect(roomAbove()).toBe(206);
  });

  it("start on the columns' head line elsewhere, with nothing asked of the system", async () => {
    await render({ top: 24, right: 0, bottom: 20, left: 0 });
    expect(roomAbove() + newHeight() / 2).toBe(24 + STAGE_BAR_HEIGHT / 2);
    expect(status.tell).toBeUndefined();
  });
});
