// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadRowSwipe } from "./ThreadRowSwipe.native";

interface Feedback {
  readonly opacity?: number;
  readonly transform?: ReadonlyArray<{ readonly scale?: number }>;
}

// Drive the native gesture callbacks with the row's signed travel in points.
const drag = vi.hoisted(() => ({
  translation: { value: 0 },
  styles: new Array<() => Feedback>(),
  listeners: new Set<() => void>(),
  release: (_direction: "left" | "right"): void => undefined,
  reduced: false,
  tick: vi.fn(),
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
  useAnimatedStyle: (read: () => Feedback) => {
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
vi.mock("../ui/haptics", () => ({ hapticSelect: drag.tick }));
vi.mock("../ui/useReduceMotion", () => ({ useReduceMotion: () => drag.reduced }));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

it.each([false, true])("previews only its own swipe (Reduce Motion %s)", (reduced) => {
  drag.reduced = reduced;
  drag.translation.value = 0;
  drag.tick.mockClear();
  const pin = vi.fn();
  const snooze = vi.fn();
  const settle = vi.fn();
  const root = createRoot(document.createElement("div"));
  const move = (distance: number) => {
    drag.translation.value = distance;
    for (const notify of drag.listeners) notify();
  };
  const trays = () => drag.styles.map((style) => style().opacity).filter((v) => v !== undefined);
  const emphasized = () =>
    drag.styles.filter((style) => style().transform?.some(({ scale }) => (scale ?? 1) > 1)).length;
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
    expect(trays()).toEqual([1, 0]);
    expect(emphasized()).toBe(0);
    drag.release("right");
    expect(pin).not.toHaveBeenCalled();
    expect(snooze).not.toHaveBeenCalled();
    move(220);
    expect(emphasized()).toBe(reduced ? 0 : 1);
    drag.release("left");
    expect(settle).not.toHaveBeenCalled();
    move(-150);
    expect(trays()).toEqual([0, 1]);
    expect(emphasized()).toBe(reduced ? 0 : 1);
    move(-76);
    expect(emphasized()).toBe(0);
    drag.release("left");
    expect(settle).not.toHaveBeenCalled();
    move(-150);
    drag.release("left");
    expect(settle).toHaveBeenCalledOnce();
    drag.tick.mockClear();
    move(0);
    expect(drag.tick).not.toHaveBeenCalled();
    move(220);
    drag.release("right");
    expect(pin).toHaveBeenCalledOnce();
    expect(drag.tick).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    drag.listeners.clear();
    drag.styles.length = 0;
  }
});
