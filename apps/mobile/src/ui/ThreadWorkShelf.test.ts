// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ThreadFollowUp, ThreadWorkItem } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadWorkShelf } from "./ThreadWorkShelf";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

const item = (position: number, status: ThreadWorkItem["status"], title: string) =>
  ({ id: `item-${position}`, position, status, title }) as unknown as ThreadWorkItem;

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
const show = (props: Parameters<typeof ThreadWorkShelf>[0]) =>
  act(() => root.render(createElement(ThemeProvider, null, createElement(ThreadWorkShelf, props))));
const seen = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

it("counts the open work and names what is blocked only when something is", () => {
  const open = [item(1, "in-progress", "Write the notes"), item(2, "completed", "Read them")];
  show({ items: open });
  expect(seen("mobile-thread-work-toggle")?.textContent).toBe("Work list · 1 remaining");
  show({ items: [...open, item(3, "blocked", "Send them")] });
  expect(seen("mobile-thread-work-toggle")?.textContent).toBe(
    "Work list · 2 remaining · 1 blocked",
  );
  show({ items: [item(2, "completed", "Read them")] });
  expect(host.textContent).toBe("");
});

it("names each item's state in words, and the item each action is for", async () => {
  const items = [item(1, "in-progress", "Write the notes")];
  const onCompleteItem = vi.fn();
  show({ items, onCompleteItem, onCancelItem: vi.fn() });
  await act(async () => seen("mobile-thread-work-toggle")?.click());
  expect(host.textContent).toContain("In progress");
  expect(host.textContent).not.toContain("in-progress");
  const complete = seen("mobile-work-complete-item-1");
  expect(complete?.getAttribute("aria-label")).toBe("Complete Write the notes");
  await act(async () => complete?.click());
  expect(onCompleteItem).toHaveBeenCalledWith(items[0]);
  // A thread that may not be changed is read without them.
  show({ items });
  expect(host.textContent).toContain("Write the notes");
  expect(seen("mobile-work-complete-item-1")).toBeNull();
});

it("shows a to-do and a follow-up in full, so the person knows what they complete or cancel", async () => {
  const title = "Reset the password form in /Users/me/app";
  const detail = `Then ${"check every page again ".repeat(8)}and stop`;
  const reason = `The bearer token check is ${"still ".repeat(30)}missing`;
  show({
    items: [{ ...item(1, "pending", title), detail }],
    followUp: { state: "open", reason, triggerSequence: 3 } as unknown as ThreadFollowUp,
    onCancelItem: vi.fn(),
  });
  await act(async () => seen("mobile-thread-work-toggle")?.click());
  expect(seen("mobile-thread-follow-up")?.textContent).toContain(reason);
  expect(host.textContent).toContain(title);
  expect(host.textContent).toContain(detail);
  expect(seen("mobile-work-cancel-item-1")?.getAttribute("aria-label")).toBe(`Cancel ${title}`);
});

it("shows a follow-up the thread asked for without counting work it does not have", async () => {
  const followUp = {
    state: "open",
    reason: "Check the build",
    triggerSequence: 3,
  } as unknown as ThreadFollowUp;
  const onCompleteFollowUp = vi.fn();
  show({ items: [], followUp, onCompleteFollowUp });
  expect(seen("mobile-thread-follow-up")?.textContent).toContain("Check the build");
  expect(seen("mobile-thread-work-toggle")).toBeNull();
  await act(async () => seen("mobile-thread-follow-up-complete")?.click());
  expect(onCompleteFollowUp).toHaveBeenCalledWith(followUp);
});
