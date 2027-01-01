// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ScrollViewProps } from "react-native";
import { expect, it, vi } from "vitest";

const { drawn } = vi.hoisted(() => ({ drawn: [] as Array<ScrollViewProps> }));
vi.mock("react-native", () => ({
  ScrollView: (props: ScrollViewProps) => {
    drawn.push(props);
    return null;
  },
}));
// No landscape behind this page.
vi.mock("../navigation/pageScenery", () => ({ useListScenery: () => undefined }));

it("lets the keyboard leave a page at its top where it is, and holds a scrolled one to its end", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { KeyboardScroll } = await import("./KeyboardScroll");
  const root = createRoot(document.createElement("div"));
  const heard: Array<number> = [];
  await act(async () =>
    root.render(
      createElement(KeyboardScroll, {
        onScroll: (event) => heard.push(event.nativeEvent.contentOffset.y),
      }),
    ),
  );
  const scrolledTo = (y: number) =>
    act(async () => drawn.at(-1)?.onScroll?.({ nativeEvent: { contentOffset: { y } } } as never));
  // The page rests 116 points above its own start, which is the room under the bar.
  expect(drawn.at(-1)).toMatchObject({
    automaticallyAdjustKeyboardInsets: true,
    contentInsetAdjustmentBehavior: "automatic",
    scrollToOverflowEnabled: true,
  });
  await scrolledTo(-116);
  expect(drawn.at(-1)?.scrollToOverflowEnabled).toBe(true);
  await scrolledTo(240);
  expect(drawn.at(-1)?.scrollToOverflowEnabled).toBe(false);
  await scrolledTo(-116);
  expect(drawn.at(-1)?.scrollToOverflowEnabled).toBe(true);
  expect(heard).toEqual([-116, 240, -116]);
  act(() => root.unmount());
});
