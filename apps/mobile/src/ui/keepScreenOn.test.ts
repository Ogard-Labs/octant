// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const awake = vi.hoisted(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  return new Set<string>();
});
vi.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async (tag: string) => void awake.add(tag),
  deactivateKeepAwake: async (tag: string) => void awake.delete(tag),
}));

import { useKeepScreenOn } from "./keepScreenOn.native";

function Thread(props: { readonly working: boolean }) {
  useKeepScreenOn(props.working);
  return null;
}

it("lets the screen sleep once no open thread is working", async () => {
  const root = createRoot(document.createElement("div"));
  const show = (first: boolean, second: boolean) =>
    act(async () =>
      root.render([
        createElement(Thread, { key: "first", working: first }),
        createElement(Thread, { key: "second", working: second }),
      ]),
    );
  await show(false, false);
  expect(awake.size).toBe(0);
  await show(true, true);
  await show(false, true);
  expect(awake.size).toBe(1);
  await act(async () => root.unmount());
  expect(awake.size).toBe(0);
});
