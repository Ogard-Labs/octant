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
  ...(await import("../../design-system/tone")),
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

  it("keeps the stage clear of the left cutout while no docked sidebar stands over it", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const stagePadding = (sidebar: {
      readonly sidebarHidden: boolean;
      readonly sidebarOverlays: boolean;
    }) => {
      act(() => {
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(PlaceSplitHost, {
              width: 874,
              stageInsetLeft: 62,
              list: null,
              thread: createElement("div", { id: "thread" }),
              inspector: null,
              showInspector: false,
              ...sidebar,
            }),
          }),
        );
      });
      const stage = host.querySelector("#thread")?.parentElement;
      if (!stage) throw new Error("The stage is not shown.");
      return getComputedStyle(stage).paddingLeft;
    };
    expect(stagePadding({ sidebarHidden: false, sidebarOverlays: false })).toBe("0px");
    expect(stagePadding({ sidebarHidden: true, sidebarOverlays: false })).toBe("62px");
    // A sidebar sliding over the stage leaves what is under it in place.
    expect(stagePadding({ sidebarHidden: false, sidebarOverlays: true })).toBe("62px");
    expect(stagePadding({ sidebarHidden: true, sidebarOverlays: true })).toBe("62px");
    host.remove();
  });

  it("lets a docked sidebar show the full-screen background through a translucent veil while keeping overlays opaque", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);

    const renderWith = (options: {
      readonly backgroundVisible: boolean;
      readonly sidebarOverlays: boolean;
      readonly reduceTransparencyOverride?: boolean;
    }) => {
      act(() => {
        root.render(
          createElement(ThemeProvider, {
            preference: "dark",
            reduceTransparencyOverride: options.reduceTransparencyOverride,
            children: createElement(PlaceSplitHost, {
              width: 951,
              backgroundVisible: options.backgroundVisible,
              sidebarOverlays: options.sidebarOverlays,
              list: createElement("div", { id: "list" }),
              thread: createElement("div", { id: "thread" }),
              inspector: null,
              showInspector: false,
            }),
          }),
        );
      });
      const listInner = host.querySelector("#list")?.parentElement;
      const stage = host.querySelector("#thread")?.parentElement;
      if (!listInner || !stage) throw new Error("Columns did not render.");
      return {
        sidebarBg: getComputedStyle(listInner).backgroundColor,
        stageBg: getComputedStyle(stage).backgroundColor,
      };
    };

    const dockedOverBg = renderWith({ backgroundVisible: true, sidebarOverlays: false });
    expect(dockedOverBg.sidebarBg).toMatch(/^rgba\(/);
    expect(dockedOverBg.stageBg).toMatch(/^rgba\(/);

    const reducedOverBg = renderWith({
      backgroundVisible: true,
      sidebarOverlays: false,
      reduceTransparencyOverride: true,
    });
    expect(reducedOverBg.sidebarBg).toMatch(/^rgba\(/);
    expect(reducedOverBg.sidebarBg).not.toBe(dockedOverBg.sidebarBg);
    expect(reducedOverBg.stageBg).toMatch(/^rgba\(/);
    expect(reducedOverBg.stageBg).not.toBe(dockedOverBg.stageBg);

    // An overlaid drawer over a stage stays opaque so underlying text never bleeds through.
    const overlaidOverBg = renderWith({ backgroundVisible: true, sidebarOverlays: true });
    expect(overlaidOverBg.sidebarBg).toMatch(/^rgb\(/);
    host.remove();
  });
});
