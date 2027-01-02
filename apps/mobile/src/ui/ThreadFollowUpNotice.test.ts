// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ThreadFollowUp } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadFollowUpNotice } from "./ThreadFollowUpNotice";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const show = (props: Parameters<typeof ThreadFollowUpNotice>[0]) =>
  act(() =>
    root.render(createElement(ThemeProvider, null, createElement(ThreadFollowUpNotice, props))),
  );
const seen = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

it("shows a follow-up in full, and nothing once it is completed", () => {
  const reason = `The bearer token check is ${"still ".repeat(30)}missing`;
  const followUp = { state: "open", reason, triggerSequence: 3 } as unknown as ThreadFollowUp;
  show({ followUp });
  expect(seen("mobile-thread-follow-up")?.textContent).toContain(reason);
  // A thread that may not be changed is read without the action.
  expect(seen("mobile-thread-follow-up-complete")).toBeNull();
  show({ followUp: { ...followUp, state: "completed" } });
  expect(host.textContent).toBe("");
  show({});
  expect(host.textContent).toBe("");
});

it("completes the follow-up the person read", async () => {
  const followUp = {
    state: "open",
    reason: "Check the build",
    triggerSequence: 3,
  } as unknown as ThreadFollowUp;
  const onComplete = vi.fn();
  show({ followUp, onComplete });
  expect(seen("mobile-thread-follow-up")?.textContent).toContain("Check the build");
  await act(async () => seen("mobile-thread-follow-up-complete")?.click());
  expect(onComplete).toHaveBeenCalledWith(followUp);
});
