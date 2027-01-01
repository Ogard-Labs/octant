// @vitest-environment jsdom
import { act, createElement, useMemo, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SEARCH_HIT } from "@octant/theme/editor-colors";
import { afterEach, expect, it, vi } from "vitest";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-clipboard", () => ({}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
// The real list draws only what a measured window holds, and jsdom measures
// nothing. It keeps a row it has drawn until `data` or `extraData` changes, as here.
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: ReadonlyArray<unknown>;
    extraData?: unknown;
    renderItem: (info: { item: unknown; index: number }) => ReactElement;
  }) =>
    useMemo(
      () =>
        props.data.map((item, index) =>
          createElement(
            "div",
            { key: index, "data-row": index },
            props.renderItem({ item, index }),
          ),
        ),
      [props.data, props.extraData],
    ),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

import { ThemeProvider } from "../../design-system/theme";
import { TerminalView } from "./TerminalView";
import { TerminalScreen } from "./terminalScreen";

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

it("marks what Find stands on as soon as the words are typed, and moves the mark on", () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const screen = new TerminalScreen(40, 6);
  screen.write("bun run build\r\nPacked 214 modules\r\nbun test\r\n$ ");
  const view = createElement(TerminalView, {
    accepting: true,
    onInput: vi.fn(),
    onSize: vi.fn(),
    snapshot: screen.snapshot(),
  });
  act(() =>
    root?.render(createElement(ThemeProvider, { preference: "light", children: view } as never)),
  );
  const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const fills = () =>
    [...container.querySelectorAll("[data-row]")].map(
      (row) => (row.firstElementChild as HTMLElement).style.backgroundColor,
    );
  const shown = (hex: string) => {
    const probe = document.createElement("i");
    probe.style.backgroundColor = hex;
    return probe.style.backgroundColor;
  };
  const [match, current] = [shown(SEARCH_HIT.match), shown(SEARCH_HIT.current)];
  expect(fills().filter(Boolean)).toEqual([]);

  act(() => at("mobile-terminal-key-find")?.click());
  const field = at("mobile-terminal-find-input") as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "bun");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(fills().slice(0, 4)).toEqual([current, "", match, ""]);
  act(() => at("mobile-terminal-find-next")?.click());
  expect(fills().slice(0, 4)).toEqual([match, "", current, ""]);
  act(() => at("mobile-terminal-find-close")?.click());
  expect(fills().filter(Boolean)).toEqual([]);
});
