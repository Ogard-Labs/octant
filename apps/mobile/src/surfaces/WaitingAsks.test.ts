// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Animated } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { AskCardHead } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { WaitingAsks } from "./WaitingAsks";

const motion = vi.hoisted(() => ({
  read: vi.fn(async () => true),
  change: (_reduced: boolean): void => undefined,
}));
vi.mock("react-native", async () => {
  const native = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...native,
    Platform: { ...native.Platform, OS: "ios" },
    AccessibilityInfo: {
      ...native.AccessibilityInfo,
      isReduceMotionEnabled: motion.read,
      addEventListener: (event: string, notify: typeof motion.change) => {
        if (event === "reduceMotionChanged") motion.change = notify;
        return { remove: vi.fn() };
      },
    },
  };
});
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/haptics", () => ({ hapticSelection: () => undefined }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

let mounted: { readonly root: ReturnType<typeof createRoot>; readonly host: HTMLElement } | null =
  null;
async function draw(children: ReactNode): Promise<HTMLElement> {
  if (mounted === null) {
    const host = document.createElement("div");
    document.body.append(host);
    mounted = { root: createRoot(host), host };
  }
  const { root, host } = mounted;
  await act(async () => root.render(createElement(ThemeProvider, null, children)));
  return host;
}
afterEach(async () => {
  motion.read.mockClear();
  vi.restoreAllMocks();
  const held = mounted;
  mounted = null;
  if (held === null) return;
  await act(async () => held.root.unmount());
  held.host.remove();
});

const ask = (name: string) =>
  createElement(AskSlot, {
    key: name,
    requestId: name,
    children: createElement(
      "div",
      { "data-ask": name },
      createElement(AskCardHead, { kind: "question", label: name }),
    ),
  });
const shown = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLElement>("[data-ask]")]
    .filter((node) => node.closest('[data-testid="mobile-thread-ask-aside"]') === null)
    .map((node) => node.dataset.ask);
const press = async (host: HTMLElement, id: string) => {
  const button = host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (button === null) throw new Error(`No ${id}.`);
  await act(async () => button.click());
};

it("only animates the incoming request and stops immediately for Reduce Motion", async () => {
  const stop = vi.fn();
  const entry = vi
    .spyOn(Animated, "timing")
    .mockReturnValue({ start: vi.fn(), stop, reset: vi.fn() });
  const cards = () => createElement(WaitingAsks, { children: [ask("approval"), ask("question")] });
  const host = await draw(cards());
  expect(motion.read).toHaveBeenCalledOnce();
  act(() => motion.change(false));
  expect(entry).not.toHaveBeenCalled();
  await press(host, "mobile-thread-asks-next");
  await draw(cards());
  expect(entry).toHaveBeenCalledOnce();
  expect(shown(host)).toEqual(["question"]);
  expect(
    host.querySelector('[data-testid="mobile-thread-ask-aside"]')?.getAttribute("aria-hidden"),
  ).toBe("true");
  await press(host, "mobile-thread-asks-previous");
  expect(stop).toHaveBeenCalledOnce();
  expect(entry).toHaveBeenCalledTimes(2);
  act(() => motion.change(true));
  expect(stop).toHaveBeenCalledTimes(2);
  await press(host, "mobile-thread-asks-next");
  expect(entry).toHaveBeenCalledTimes(2);
  expect(shown(host)).toEqual(["question"]);
});

it("leaves a listed decision without a matching card to the hint, even with another approval", async () => {
  const changed = vi.fn();
  const host = await draw(
    createElement(WaitingAsks, {
      children: [ask("approval")],
      review: "waiting",
      reviewId: "decision",
      onWaitingChange: changed,
    }),
  );
  expect(shown(host)).toEqual([]);
  expect(changed).toHaveBeenLastCalledWith(false);
});

it("selects the requested card regardless of arrival order and leaves a resolved review empty", async () => {
  const review = (children: ReactNode, state: "waiting" | "completed" = "waiting") =>
    draw(createElement(WaitingAsks, { children, requestId: "b", review: state }));
  expect(shown(await review([ask("a")]))).toEqual([]);
  expect(shown(await review([ask("a"), ask("b")]))).toEqual(["b"]);
  expect(shown(await review([ask("a"), ask("c")]))).toEqual([]);
  expect(shown(await review([ask("a"), ask("b")], "completed"))).toEqual([]);
});

it("shows the oldest of several asks with its place in the count, and steps to the others", async () => {
  const host = await draw(
    createElement(WaitingAsks, { children: [ask("approval"), ask("question"), ask("secret")] }),
  );
  expect(shown(host)).toEqual(["approval"]);
  expect(host.querySelectorAll('[data-testid="mobile-thread-asks-pager"]')).toHaveLength(1);
  expect(
    host.querySelector('[data-ask="approval"] [aria-label="1 of 3 waiting on you"]'),
  ).not.toBeNull();
  // The others keep what was typed into them: they are put aside, not removed.
  expect(host.querySelectorAll("[data-ask]")).toHaveLength(3);

  await press(host, "mobile-thread-asks-next");
  expect(shown(host)).toEqual(["question"]);
  expect(
    host.querySelector('[data-ask="question"] [aria-label="2 of 3 waiting on you"]'),
  ).not.toBeNull();
});

it("shows the next ask once the one in view is answered, and no count for the last one", async () => {
  const host = await draw(
    createElement(WaitingAsks, { children: [ask("approval"), ask("question")] }),
  );
  expect(shown(host)).toEqual(["approval"]);

  await draw(createElement(WaitingAsks, { children: [ask("question")] }));
  expect(shown(host)).toEqual(["question"]);
  expect(host.querySelector('[data-testid="mobile-thread-asks-pager"]')).toBeNull();
});

it("keeps the ask in view when a newer one arrives", async () => {
  const host = await draw(createElement(WaitingAsks, { children: [ask("approval")] }));
  await draw(createElement(WaitingAsks, { children: [ask("approval"), ask("question")] }));
  expect(shown(host)).toEqual(["approval"]);
  expect(host.querySelector('[aria-label="1 of 2 waiting on you"]')).not.toBeNull();
});

it("keeps the ask in view when a later one is answered and a new one arrives", async () => {
  const host = await draw(
    createElement(WaitingAsks, { children: [ask("approval"), ask("question")] }),
  );
  await press(host, "mobile-thread-asks-next");
  expect(shown(host)).toEqual(["question"]);

  await draw(createElement(WaitingAsks, { children: [ask("approval")] }));
  expect(shown(host)).toEqual(["approval"]);
  await draw(createElement(WaitingAsks, { children: [ask("approval"), ask("secret")] }));
  expect(shown(host)).toEqual(["approval"]);
});

it("keeps what was typed into an ask while another is looked at", async () => {
  const typed = (name: string) =>
    createElement(AskSlot, {
      key: name,
      children: createElement(
        "div",
        null,
        createElement(AskCardHead, { kind: "input" }),
        createElement("input", { "data-ask": name, defaultValue: "" }),
      ),
    });
  const host = await draw(
    createElement(WaitingAsks, { children: [typed("secret"), typed("question")] }),
  );
  const field = host.querySelector<HTMLInputElement>('[data-ask="secret"]');
  if (field === null) throw new Error("No secret field.");
  field.value = "half a token";

  await press(host, "mobile-thread-asks-next");
  await press(host, "mobile-thread-asks-previous");
  expect(host.querySelector<HTMLInputElement>('[data-ask="secret"]')).toBe(field);
  expect(field.value).toBe("half a token");
});

it("draws an ask used outside a thread's stack as it is", async () => {
  const host = await draw([ask("approval"), ask("question")]);
  expect(shown(host)).toEqual(["approval", "question"]);
});
