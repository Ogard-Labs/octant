// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import type { CodeTokenLines } from "./codeHighlight";
import { useCodeHighlight } from "./useCodeHighlight";

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
const { highlightCode } = vi.hoisted(() => ({
  highlightCode: vi.fn(async (code: string) => ({
    status: "highlighted" as const,
    lines: [[{ text: code, color: "#123456" }]],
  })),
}));
vi.mock("./codeHighlight", () => ({ highlightCode }));

beforeEach(() => {
  vi.useFakeTimers();
  highlightCode.mockClear();
});
afterEach(() => vi.useRealTimers());

/** A block on screen: what each of its draws was given, and a way to grow it. */
async function block(code: string) {
  const draws: Array<CodeTokenLines | undefined> = [];
  function Block(props: { readonly code: string }) {
    draws.push(useCodeHighlight(props.code, "typescript"));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = (next: string) =>
    act(async () =>
      root.render(
        createElement(
          ThemeProvider,
          { preference: "light" } as never,
          createElement(Block, { code: next }),
        ),
      ),
    );
  await show(code);
  return { draws, show, leave: () => act(() => root.unmount()) };
}

it("colours a finished block at once, and draws it coloured when it scrolls back in", async () => {
  const first = await block("const settled = 1");
  expect(first.draws.at(-1)).toEqual([[{ text: "const settled = 1", color: "#123456" }]]);
  first.leave();
  const again = await block("const settled = 1");
  expect(again.draws[0]).toEqual(first.draws.at(-1));
  expect(highlightCode).toHaveBeenCalledTimes(1);
  again.leave();
});

it("waits for a growing block to rest, and keeps none of its shorter copies", async () => {
  const growing = await block("const");
  await growing.show("const a");
  await growing.show("const a = 1");
  expect(highlightCode).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(highlightCode).toHaveBeenCalledTimes(2);
  expect(growing.draws.at(-1)).toEqual([[{ text: "const a = 1", color: "#123456" }]]);
  growing.leave();
  const earlier = await block("const");
  expect(earlier.draws[0]).toBeUndefined();
  earlier.leave();
});
