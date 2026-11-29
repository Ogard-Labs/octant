// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";

vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
});

vi.mock("react-native", async () => vi.importActual<Record<string, unknown>>("react-native-web"));

vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

import { PlaceSplitHost } from "./PlaceSplitHost";

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
});

describe("PlaceSplitHost", () => {
  it("renders list and thread columns and shows the trailing inspector column only when open", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    roots.push(root);

    act(() => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PlaceSplitHost, {
            width: 1180,
            list: createElement("div", null, "list-pane"),
            thread: createElement("div", null, "thread-pane"),
            inspector: createElement("div", null, "inspector-pane"),
            showInspector: false,
          }),
        }),
      );
    });

    expect(host.textContent).toContain("list-pane");
    expect(host.textContent).toContain("thread-pane");
    expect(host.textContent).not.toContain("inspector-pane");

    act(() => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PlaceSplitHost, {
            width: 1180,
            list: createElement("div", null, "list-pane"),
            thread: createElement("div", null, "thread-pane"),
            inspector: createElement("div", null, "inspector-pane"),
            showInspector: true,
          }),
        }),
      );
    });

    expect(host.textContent).toContain("inspector-pane");
  });
});
