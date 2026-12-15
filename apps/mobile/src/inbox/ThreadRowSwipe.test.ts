// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadRowSwipe } from "./ThreadRowSwipe.native";

// Drive the native gesture callbacks with the row's signed travel in points.
const drag = vi.hoisted(() => ({
  translation: { value: 0 },
  styles: new Array<() => { readonly opacity?: number }>(),
  listeners: new Set<() => void>(),
  release: (_direction: "left" | "right"): void => undefined,
}));
vi.mock("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  default: (props: {
    readonly renderLeftActions: (progress: object, translation: object) => ReactNode;
    readonly renderRightActions: (progress: object, translation: object) => ReactNode;
    readonly onSwipeableWillOpen: typeof drag.release;
  }) => {
    drag.release = props.onSwipeableWillOpen;
    return createElement(
      "div",
      null,
      props.renderLeftActions({}, drag.translation),
      props.renderRightActions({}, drag.translation),
    );
  },
}));
vi.mock("react-native-reanimated", async () => ({
  default: { View: (await import("react-native")).View },
  useAnimatedStyle: (read: () => { readonly opacity?: number }) => {
    drag.styles.push(read);
    return read();
  },
  useAnimatedReaction: (read: () => boolean, notify: (past: boolean, was: boolean) => void) => {
    let previous = read();
    drag.listeners.add(() => {
      const next = read();
      notify(next, previous);
      previous = next;
    });
  },
}));
vi.mock("react-native-worklets", () => ({
  scheduleOnRN: (fn: (past: boolean) => void, past: boolean) => fn(past),
}));
vi.mock("../appearance/AppearanceContext", () => ({ useOptionalAppearance: () => undefined }));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

it("reveals both buttons without firing and settles only after a full swipe on its own side", () => {
  const pin = vi.fn();
  const snooze = vi.fn();
  const settle = vi.fn();
  const root = createRoot(document.createElement("div"));
  const move = (distance: number) => {
    drag.translation.value = distance;
    for (const notify of drag.listeners) notify();
  };
  try {
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ThreadRowSwipe, {
            leading: [
              { id: "pin", label: "Pin", icon: "pin", fill: "orange", onPress: pin },
              {
                id: "snooze",
                label: "Snooze",
                icon: "time-outline",
                fill: "purple",
                onPress: snooze,
              },
            ],
            trailing: [
              {
                id: "put-away",
                label: "Settle",
                icon: "checkmark-done-outline",
                fill: "green",
                onPress: settle,
              },
            ],
            children: null,
          }),
        ),
      ),
    );
    move(152);
    // The trailing action stretches over the full row behind the two buttons.
    expect(drag.styles.map((style) => style().opacity)).toEqual([1, 0]);
    drag.release("right");
    expect(pin).not.toHaveBeenCalled();
    expect(snooze).not.toHaveBeenCalled();
    move(220);
    drag.release("left");
    expect(settle).not.toHaveBeenCalled();
    move(-150);
    expect(drag.styles.map((style) => style().opacity)).toEqual([0, 1]);
    move(-76);
    drag.release("left");
    expect(settle).not.toHaveBeenCalled();
    move(-150);
    drag.release("left");
    expect(settle).toHaveBeenCalledOnce();
    move(220);
    drag.release("right");
    expect(pin).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    drag.listeners.clear();
    drag.styles.length = 0;
  }
});
