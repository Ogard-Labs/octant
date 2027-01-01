// @vitest-environment jsdom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { Platform } from "react-native";
import { NavigationContainer, useNavigation } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Its native views have no browser build the test can load.
vi.mock("react-native-screens", () => ({}));

import { beginsBehindBar } from "./pageEdges";

const LARGE = { headerLargeTitleEnabled: true } as const;
const SEARCH = { headerSearchBarOptions: { placeholder: "Search" } } as const;
const system = Platform.OS;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Platform.OS = "ios";
});

afterEach(() => {
  Platform.OS = system;
  vi.unstubAllGlobals();
});

describe("where a page begins", () => {
  it("is behind a bar with a large title or a search field on an iPhone, and below any other", () => {
    expect(beginsBehindBar(LARGE)).toBe(true);
    expect(beginsBehindBar(SEARCH)).toBe(true);
    expect(beginsBehindBar({ ...LARGE, ...SEARCH })).toBe(true);
    expect(beginsBehindBar({})).toBe(false);
    expect(beginsBehindBar({ headerLargeTitleEnabled: false })).toBe(false);
    for (const os of ["android", "web"] as const) {
      Platform.OS = os;
      expect(beginsBehindBar({ ...LARGE, ...SEARCH })).toBe(false);
    }
  });

  it("follows what the page itself puts in its bar, and takes out again", () => {
    const Stack = createNativeStackNavigator();
    let begins: boolean | undefined;
    let change = (_: object) => {};
    function Page() {
      const navigation = useNavigation();
      change = (options) => navigation.setOptions(options);
      useLayoutEffect(() => navigation.setOptions(SEARCH), [navigation]);
      return null;
    }
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    act(() =>
      root.render(
        createElement(
          NavigationContainer,
          null,
          createElement(Stack.Navigator, {
            screenLayout: ({ children, options }) => {
              begins = beginsBehindBar(options);
              return children;
            },
            children: createElement(Stack.Screen, { name: "page", component: Page }),
          }),
        ),
      ),
    );
    expect(begins).toBe(true);
    act(() => change({ headerSearchBarOptions: undefined }));
    expect(begins).toBe(false);
    act(() => change(LARGE));
    expect(begins).toBe(true);
    act(() => root.unmount());
    host.remove();
  });
});
