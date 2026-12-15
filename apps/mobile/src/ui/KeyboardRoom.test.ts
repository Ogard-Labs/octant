// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { KeyboardPage, KeyboardRoom } from "./KeyboardRoom.native";

const frame = vi.hoisted(() => ({ height: { value: 0 }, progress: { value: 0 } }));
vi.mock("react-native-keyboard-controller", () => ({
  useReanimatedKeyboardAnimation: () => frame,
}));
vi.mock("react-native-reanimated", async () => ({
  default: { View: (await import("react-native")).View },
  useAnimatedStyle: (read: () => object) => read(),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("keeps the page and floating controls together through a reversed keyboard drag and a short inset", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    for (const [height, progress, lift, enabled = true] of [
      [300, 1, 266],
      [120, 0.4, 106.4],
      [240, 0.8, 212.8],
      [20, 1, 0],
      [0, 0, 0],
      [300, 1, 0, false],
    ] as const) {
      frame.height.value = -height;
      frame.progress.value = progress;
      act(() =>
        root.render(
          createElement(KeyboardPage, {
            enabled,
            leaves: 34,
            children: createElement(KeyboardRoom, { enabled, leaves: 34, children: null }),
          }),
        ),
      );
      const page = host.querySelector("div");
      expect(page?.style.paddingBottom).toBe(`${lift}px`);
      expect(page?.querySelector("div")?.style.transform).toBe(`translateY(${-lift}px)`);
    }
  } finally {
    act(() => root.unmount());
  }
});
