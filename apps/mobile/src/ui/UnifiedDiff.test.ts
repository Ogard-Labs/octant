// @vitest-environment jsdom
import { act, createElement, useMemo, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
// The real list keeps a row it has drawn until `data` or `extraData` changes, as here.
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

import { diffColors } from "../../design-system/diffColors";
import { ThemeProvider } from "../../design-system/theme";
import { darkColors, lightColors } from "../../design-system/tokens";
import { UnifiedDiff } from "./UnifiedDiff";

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

const file = {
  path: "notes",
  additions: 1,
  deletions: 1,
  binary: false,
  lines: [
    { kind: "hunk", text: "@@ -1,2 +1,2 @@" },
    { kind: "context", text: " kept" },
    { kind: "removed", text: "-before" },
    { kind: "added", text: "+after" },
  ],
} as never;

it("redraws the lines on screen when the theme turns, a pull request's in its host's colours", () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const draw = (preference: "light" | "dark", request: boolean) =>
    act(() =>
      root?.render(
        createElement(ThemeProvider, {
          preference,
          children: createElement(UnifiedDiff, { file, request }),
        } as never),
      ),
    );
  /** Each row's ground, and the ink of its sign. */
  const rows = () =>
    [...container.querySelectorAll("[data-row]")].map((row) => {
      const line = row.firstElementChild as HTMLElement;
      const sign = [...line.querySelectorAll<HTMLElement>("*")].find((part) =>
        ["+", "-"].includes(part.textContent ?? ""),
      );
      return [
        getComputedStyle(line).backgroundColor,
        sign === undefined ? "" : getComputedStyle(sign).color,
      ];
    });
  const shown = (hex: string) => {
    const probe = document.createElement("i");
    probe.style.color = hex;
    return probe.style.color;
  };
  for (const [scheme, colors, request] of [
    ["light", lightColors, false],
    ["dark", darkColors, false],
    ["dark", darkColors, true],
  ] as const) {
    draw(scheme, request);
    const { added, removed } = diffColors(colors, scheme, request);
    expect(rows().slice(1)).toEqual([
      ["rgba(0, 0, 0, 0)", ""],
      [shown(removed.fill), shown(removed.sign)],
      [shown(added.fill), shown(added.sign)],
    ]);
  }
});
