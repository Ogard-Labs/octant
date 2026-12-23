// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Alert, Dimensions } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { MessageBubble } from "./MessageBubble";
import { ReplyCode } from "./PlainBlocks";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({
  Ionicons: (props: { readonly name: string }) => createElement("i", { "data-icon": props.name }),
}));
const copyText = vi.hoisted(() => vi.fn(async (_value: string) => true));
vi.mock("expo-clipboard", () => ({ setStringAsync: copyText }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
  copyText.mockClear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function show(element: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(createElement(ThemeProvider, { preference: "light" } as never, element)));
  return host;
}

describe("a person's message", () => {
  const bubble = (body: string) =>
    show(createElement(MessageBubble, { body, role: "user", actionRow: true }));

  it.each(["Error on line 3:\n  at foo\n  at bar", "3. third\n4. fourth", "# text\n\n- [ ] a"])(
    "reads %j as it was typed",
    (typed) => {
      expect(
        bubble(typed).querySelector('[data-testid="mobile-message-blocks"]')?.textContent,
      ).toBe(typed);
    },
  );

  it("names a pull request it mentions, asks before opening it and copies what was typed", async () => {
    const alert = vi.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const url = "https://github.com/acme/app/pull/12";
    const typed = `Compare\n[#12 Keep line breaks](${url}) with /review`;
    const host = bubble(typed);
    const words = host.querySelector('[data-testid="mobile-message-blocks"]');
    expect(words?.textContent).toBe("Compare\n#12 Keep line breaks with /review");
    act(() => host.querySelector<HTMLElement>('[role="link"]')?.click());
    expect(alert.mock.calls[0]?.[1]).toBe(url);
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Copy"]')?.click());
    expect(copyText).toHaveBeenCalledWith(typed);
  });
});

describe("what a reply is copied and spoken as", () => {
  const reply = (body: string) =>
    show(createElement(MessageBubble, { body, role: "assistant", actionRow: true, testID: "r" }));

  it("is what it shows, without its thinking or the blocks meant for the computer", async () => {
    const body =
      '<think>Plan it</think>\nDone *now*.\n\n```octant-follow-ups\n{"suggestions":[]}\n```\nBye.';
    const host = reply(body);
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Copy"]')?.click());
    expect(copyText).toHaveBeenCalledWith("Done *now*.\n\nBye.");
  });

  it("offers no Copy where nothing is shown", () => {
    const host = reply('```octant-follow-ups\n{"suggestions":[]}\n```');
    expect(host.querySelector('[aria-label="Copy"]')).toBeNull();
  });
});

describe("a reply's row of actions", () => {
  it("starts its first glyph where the prose starts, inside a full target", () => {
    const host = show(
      createElement(MessageBubble, { body: "Answer", role: "assistant", actionRow: true }),
    );
    const copy = host.querySelector<HTMLElement>('[aria-label="Copy"]');
    if (!copy?.parentElement) throw new Error("Missing Copy");
    const target = getComputedStyle(copy);
    const row = getComputedStyle(copy.parentElement);
    expect(Number.parseFloat(row.marginLeft)).toBeLessThan(0);
    expect(Number.parseFloat(row.marginLeft) + Number.parseFloat(target.paddingLeft)).toBe(0);
    expect(Number.parseFloat(target.minWidth)).toBeGreaterThanOrEqual(44);
  });
});

describe("a reply's thinking", () => {
  it("reads as a reply does once opened, its code in a block, and draws none of it while shut", () => {
    const text = "Plan:\n\n```sh\nbun test\n```";
    const host = show(
      createElement(MessageBubble, {
        body: "",
        parts: [{ kind: "reasoning", text }],
        role: "assistant",
      }),
    );
    const body = () => host.querySelector('[data-testid="mobile-reasoning-body"]');
    expect(body()).toBeNull();
    act(() => host.querySelector<HTMLElement>('[aria-label="Thinking"]')?.click());
    expect(body()?.textContent).toContain("Plan:");
    expect(body()?.textContent).not.toContain("```");
    expect(body()?.querySelector('[aria-label="Copy code"]')).not.toBeNull();
  });
});

describe("a reply's code block", () => {
  it("says how a copy went, in the button's name as well as its face", async () => {
    vi.useFakeTimers();
    const host = show(createElement(ReplyCode, { code: "bun test", language: "sh" }));
    const button = () =>
      host.querySelector<HTMLElement>('[data-testid="mobile-message-code-copy"]');
    const press = () => act(async () => button()?.click());
    expect(button()?.getAttribute("aria-label")).toBe("Copy code");
    const style = getComputedStyle(button() ?? host);
    expect(Number.parseFloat(style.minHeight)).toBeGreaterThanOrEqual(44);
    expect(Number.parseFloat(style.minWidth)).toBeGreaterThanOrEqual(44);
    await press();
    expect(copyText).toHaveBeenCalledWith("bun test");
    expect(button()?.getAttribute("aria-label")).toBe("Copied");
    expect(button()?.querySelector('[data-icon="checkmark"]')).not.toBeNull();
    act(() => vi.advanceTimersByTime(1_500));
    expect(button()?.getAttribute("aria-label")).toBe("Copy code");
    copyText.mockRejectedValueOnce(new Error("refused"));
    await press();
    expect(button()?.getAttribute("aria-label")).toBe("Not copied");
    expect(button()?.textContent).toBe("Not copied");
  });

  it("names the language a fence was given, and nothing where it was given none", () => {
    expect(show(createElement(ReplyCode, { code: "a", language: "sh" })).textContent).toBe("sha");
    expect(show(createElement(ReplyCode, { code: "a" })).textContent).toBe("a");
  });

  it("wraps long lines in a phone's column and scrolls them in a wide one", () => {
    const code = "x".repeat(400);
    const scrolls = (width: number) => {
      vi.spyOn(Dimensions, "get").mockReturnValue({ width, height: 900, scale: 2, fontScale: 1 });
      const host = show(createElement(ReplyCode, { code }));
      const drawn = [...host.querySelectorAll("*")].map((node) => getComputedStyle(node).overflowX);
      return drawn.includes("auto");
    };
    expect(scrolls(390)).toBe(false);
    expect(scrolls(834)).toBe(true);
  });
});
