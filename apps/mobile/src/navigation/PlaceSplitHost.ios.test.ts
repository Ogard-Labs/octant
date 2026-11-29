// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";

const runtime = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    os: "ios",
    version: "18.4",
    splitHostMounts: 0,
  };
});

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...actual,
    Platform: {
      get OS() {
        return runtime.os;
      },
      get Version() {
        return runtime.version;
      },
    },
  };
});

vi.mock("react-native-screens/experimental", () => ({
  Split: {
    Host: (props: { readonly children?: ReactNode }) => {
      runtime.splitHostMounts += 1;
      return createElement("div", { "data-testid": "mock-native-split-host" }, props.children);
    },
    Column: (props: { readonly children?: ReactNode }) =>
      createElement("div", null, props.children),
    Inspector: (props: { readonly children?: ReactNode }) =>
      createElement("div", null, props.children),
  },
}));

vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

import { PlaceSplitHost } from "./PlaceSplitHost.ios";

const roots: Root[] = [];
afterEach(() => {
  runtime.splitHostMounts = 0;
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
});

describe("PlaceSplitHost.ios", () => {
  it("never imports ./PlaceSplitHost from itself so Metro cannot recurse on iOS", () => {
    const file = join(dirname(fileURLToPath(import.meta.url)), "PlaceSplitHost.ios.tsx");
    const source = readFileSync(file, "utf8");
    expect(source).not.toMatch(/from\s+["']\.\/PlaceSplitHost["']/);
    expect(source).toMatch(/from\s+["']\.\/PlaceSplitHostDrawn["']/);
  });

  it("renders the drawn multi-column fallback on iOS releases before 26 without invoking Split.Host", () => {
    runtime.os = "ios";
    runtime.version = "18.4";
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
            showInspector: true,
            hasOpenThread: true,
            onInspectorHide: () => undefined,
          }),
        }),
      );
    });

    expect(runtime.splitHostMounts).toBe(0);
    expect(host.textContent).toContain("list-pane");
    expect(host.textContent).toContain("thread-pane");
    expect(host.textContent).toContain("inspector-pane");
  });

  it("renders UIKit Split.Host on iOS 26 and newer", () => {
    runtime.os = "ios";
    runtime.version = "26.1";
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
            showInspector: true,
            hasOpenThread: true,
            onInspectorHide: () => undefined,
          }),
        }),
      );
    });

    expect(runtime.splitHostMounts).toBe(1);
    expect(host.querySelector('[data-testid="mock-native-split-host"]')).not.toBeNull();
  });
});
