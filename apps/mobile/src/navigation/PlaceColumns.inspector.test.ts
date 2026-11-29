// @vitest-environment jsdom
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import type { ThreadInspectorHost } from "../inbox/ThreadScreen";

const state = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    openThread: undefined as undefined | ((row: MobileInboxRow) => void),
    latestHost: undefined as ThreadInspectorHost | undefined,
    seenHosts: [] as Array<ThreadInspectorHost | undefined>,
    setContentCalls: 0,
    renders: 0,
  };
});

vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...actual,
    useWindowDimensions: () => ({ width: 1180, height: 820, scale: 2, fontScale: 1 }),
  };
});

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: (props: { readonly children?: ReactNode }) =>
    createElement("div", null, props.children),
}));

vi.mock("@react-navigation/native", () => ({
  NavigationIndependentTree: (props: { readonly children?: ReactNode }) => props.children ?? null,
  NavigationContainer: (props: { readonly children?: ReactNode }) => props.children ?? null,
  useIsFocused: () => true,
  useTheme: () => ({ dark: false, colors: {} }),
}));

vi.mock("@react-navigation/native-stack", () => ({
  createNativeStackNavigator: () => ({
    Navigator: (props: { readonly children?: ReactNode }) =>
      createElement("div", null, props.children),
    Screen: (props: { readonly children: () => ReactNode }) =>
      createElement("div", null, props.children()),
  }),
}));

vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

vi.mock("../inbox/MobileThreadsContext", () => ({
  useMobileThreads: () => ({ reading: () => undefined }),
}));

vi.mock("../inbox/ThreadScreen", () => ({
  ThreadScreen: (props: { readonly inspectorHost?: ThreadInspectorHost }) => {
    const { inspectorHost } = props;
    state.renders += 1;
    state.latestHost = inspectorHost;
    state.seenHosts.push(inspectorHost);
    useEffect(() => {
      if (inspectorHost === undefined) return;
      state.setContentCalls += 1;
      inspectorHost.setContent(
        inspectorHost.open
          ? createElement("div", { "data-testid": "published-inspector" }, "Inspector body")
          : null,
      );
      return () => {
        inspectorHost.setContent(null);
      };
    }, [inspectorHost]);
    return createElement("div", { "data-testid": "mock-thread-screen" }, "Thread");
  },
}));

import { PlaceColumns } from "./PlaceColumns";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  state.openThread = undefined;
  state.latestHost = undefined;
  state.seenHosts = [];
  state.setContentCalls = 0;
  state.renders = 0;
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
});

describe("PlaceColumns inspector host memoization", () => {
  it("keeps inspectorHost referentially stable when opening the inspector at >= 980pt so ThreadScreen does not loop", () => {
    const navigation = {
      getState: () => ({ routes: [{ name: "threadsRoot" }] }),
      setOptions: () => undefined,
      push: () => undefined,
      popToTop: () => undefined,
    } as never;

    act(() => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(PlaceColumns, {
            navigation,
            list: (openThread) => {
              state.openThread = openThread;
              return createElement("div", null, "List");
            },
          }),
        }),
      );
    });

    const row: MobileInboxRow = {
      hostId: "h1",
      mode: "code",
      threadId: "t-code",
      title: "Code thread",
      status: "active",
      freshness: "",
    };
    act(() => {
      state.openThread?.(row);
    });

    const callsBeforeOpen = state.setContentCalls;
    act(() => {
      state.latestHost?.setOpen(true);
    });

    // Opening the inspector runs ThreadScreen's publish effect once and settles
    // cleanly without re-creating inspectorHost when setContent updates state.
    expect(state.setContentCalls).toBe(callsBeforeOpen + 1);
    expect(container.querySelector('[data-testid="published-inspector"]')).not.toBeNull();
    const openHosts = state.seenHosts.filter((host) => host?.open === true);
    expect(openHosts.length).toBeGreaterThanOrEqual(2);
    expect(new Set(openHosts).size).toBe(1);
  });
});
