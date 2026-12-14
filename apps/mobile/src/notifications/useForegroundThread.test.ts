// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useForegroundThread } from "./useForegroundThread";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

it("stops naming a thread as on screen while a page covers it, and names it again on return", async () => {
  const setForegroundThread = vi.fn(async () => undefined);
  const port = { setForegroundThread };
  function Thread(props: { readonly onScreen: boolean }) {
    useForegroundThread(port, "host", "thread", props.onScreen);
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(Thread, { onScreen: true })));
  expect(setForegroundThread).toHaveBeenLastCalledWith("host", "thread");
  await act(async () => root?.render(createElement(Thread, { onScreen: false })));
  expect(setForegroundThread).toHaveBeenLastCalledWith(null, null);
  await act(async () => root?.render(createElement(Thread, { onScreen: true })));
  expect(setForegroundThread).toHaveBeenLastCalledWith("host", "thread");
  expect(setForegroundThread).toHaveBeenCalledTimes(3);
});
