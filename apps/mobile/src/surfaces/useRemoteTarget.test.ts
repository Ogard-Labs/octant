// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useRemoteTarget } from "./useRemoteTarget";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("retires delayed input permanently after a resize, dropped stream or closed view", async () => {
  const root = createRoot(document.createElement("div"));
  const report = vi.fn();
  let accepts = () => false;
  function Surface({ scope, connected }: { scope: string; connected: boolean }) {
    accepts = useRemoteTarget({
      surface: "simulator",
      name: "Travel phone",
      scope,
      connected,
      control: true,
      report,
    });
    return null;
  }
  const show = (scope: string, connected: boolean) =>
    act(async () => root.render(createElement(Surface, { scope, connected })));
  await show("portrait", true);
  const portrait = accepts;
  expect(report).toHaveBeenLastCalledWith({
    surface: "simulator",
    label: "Travel phone",
    control: true,
  });
  expect(portrait()).toBe(true);
  await show("landscape", true);
  const oldStream = accepts;
  expect(portrait()).toBe(false);
  expect(oldStream()).toBe(true);
  await show("landscape", false);
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ control: false }));
  expect(oldStream()).toBe(false);
  expect(accepts()).toBe(false);
  await show("landscape", true);
  expect(oldStream()).toBe(false);
  expect(accepts()).toBe(true);
  await act(async () => root.unmount());
  expect(report).toHaveBeenLastCalledWith(undefined);
  expect(accepts()).toBe(false);
});
