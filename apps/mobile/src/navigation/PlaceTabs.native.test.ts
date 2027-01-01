// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import type { PlaceTabsProps } from "./PlaceTabs.types";

const native = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    host: undefined as undefined | Record<string, (event: object) => void>,
    screens: [] as Array<Readonly<Record<string, unknown>>>,
    pad: false,
  };
});

vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  Platform: {
    OS: "ios",
    Version: "26.1",
    get isPad() {
      return native.pad;
    },
    select: (choice: { ios?: unknown }) => choice.ios,
  },
}));
vi.mock("react-native-screens", () => ({
  Tabs: {
    Host: (props: { readonly children: ReactNode } & Record<string, never>) => {
      native.host = props;
      return props.children;
    },
    Screen: (props: { readonly children?: ReactNode } & Readonly<Record<string, unknown>>) => {
      native.screens.push(props);
      return props.children ?? null;
    },
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: (props: { readonly children?: ReactNode }) => props.children ?? null,
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("./NewButton", () => ({ NewButton: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

let root: Root;
afterEach(() => {
  act(() => root.unmount());
  native.screens = [];
  native.pad = false;
});

async function render(
  onSelect: PlaceTabsProps["onSelect"],
  options: Partial<PlaceTabsProps> = {},
  preference: "light" | "dark" = "light",
): Promise<void> {
  const { PlaceTabs } = await import("./PlaceTabs.native");
  root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference,
        children: createElement(PlaceTabs, {
          active: "threads",
          inboxCount: 0,
          tabsHidden: false,
          newHidden: false,
          newDisabled: false,
          onNew: () => undefined,
          onSelect,
          screens: {},
          ...options,
        }),
      }),
    ),
  );
}
/** Each tab as the bar last drew it. */
const drawnTabs = () => [
  ...new Map(native.screens.map((screen) => [screen["screenKey"], screen])).values(),
];
const selected = (fields: object) =>
  act(async () =>
    native.host?.["onTabSelected"]?.({
      nativeEvent: {
        selectedScreenKey: "inbox",
        provenance: 1,
        isRepeated: false,
        hasTriggeredSpecialEffect: false,
        actionOrigin: "user",
        ...fields,
      },
    }),
  );

it("takes a tap on the bar as the person's choice", async () => {
  const onSelect = vi.fn();
  await render(onSelect);
  await selected({});
  expect(onSelect).toHaveBeenCalledWith("inbox");
});

it("keeps the native bar within five items and opens More for a hidden place", async () => {
  const onMore = vi.fn();
  const onSelect = vi.fn();
  await render(onSelect, {
    active: "inbox",
    phone: ["activity", "todos", "threads", "prs"],
    onMore,
  });
  expect(drawnTabs().map((tab) => tab["screenKey"])).toEqual([
    "activity",
    "todos",
    "threads",
    "prs",
    "more",
  ]);
  expect(native.host).toMatchObject({ navStateRequest: { selectedScreenKey: "more" } });
  await selected({ selectedScreenKey: "more", isRepeated: true });
  expect(onMore).toHaveBeenCalledOnce();
  expect(onSelect).not.toHaveBeenCalled();
});

it("does not take the bar's echo of a link it was told to open as a second tap, which would close what the link opened", async () => {
  const onSelect = vi.fn();
  await render(onSelect);
  await selected({ actionOrigin: "programmatic-js" });
  for (const actionOrigin of ["programmatic-js", "programmatic-native", "implicit"])
    await selected({ actionOrigin, selectedScreenKey: "threads" });
  expect(onSelect).not.toHaveBeenCalled();
});

it("follows the bar when the system itself moved to another place", async () => {
  const onSelect = vi.fn();
  await render(onSelect);
  await selected({ actionOrigin: "programmatic-native" });
  expect(onSelect).toHaveBeenCalledWith("inbox");
});

it("leaves a repeated tap to the bar when the bar already returned the place to its root", async () => {
  const onSelect = vi.fn();
  await render(onSelect);
  await selected({ isRepeated: true, hasTriggeredSpecialEffect: true });
  expect(onSelect).not.toHaveBeenCalled();
});

it("keeps the phone compose glyph level with its neighbours and names it for VoiceOver", async () => {
  await render(vi.fn());
  const newTab = native.screens.find((screen) => screen["screenKey"] === "new");
  expect(newTab?.["title"]).toBe("");
  expect(newTab?.["tabBarItemAccessibilityLabel"]).toBe("New thread");
});

it("names every place on an iPad's floating bar, which speaks a tab's title and not its item label", async () => {
  native.pad = true;
  await render(vi.fn());
  const named = drawnTabs().map((screen) => [screen["screenKey"], screen["title"]]);
  expect(named).toEqual([
    ["threads", "Threads"],
    ["inbox", "Inbox"],
    ["prs", "Pull requests"],
    ["settings", "Settings"],
    ["new", "New"],
  ]);
});

it("expands the bar on return to a short root list", async () => {
  await render(vi.fn(), { active: "inbox", atRoot: true });
  expect(native.host).toMatchObject({ ios: { tabBarMinimizeBehavior: "never" } });
});

it("lets a long list minimize while scrolling away from the top", async () => {
  await render(vi.fn(), { active: "threads", atRoot: true, rootScrolled: true });
  expect(native.host).toMatchObject({ ios: { tabBarMinimizeBehavior: "onScrollDown" } });
});

it("keeps a phone's bar to icons, each place named only to VoiceOver", async () => {
  await render(vi.fn());
  const { lightColors } = await import("../../design-system/tokens");
  expect(native.host).toMatchObject({ ios: { tabBarTintColor: lightColors.accent } });
  const places = drawnTabs().filter((screen) => screen["screenKey"] !== "new");
  expect(places.map((screen) => screen["title"])).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(places.map((screen) => screen["tabBarItemAccessibilityLabel"])).toEqual([
    "Threads",
    "Inbox",
    "Pull requests",
    "Settings",
  ]);
});

it("wears the threads that wait for the person on Inbox alone, and nothing when none do", async () => {
  await render(vi.fn(), { inboxCount: 3 });
  const badges = () => drawnTabs().flatMap((tab) => ("badgeValue" in tab ? [tab] : []));
  expect(badges().map((tab) => [tab["screenKey"], tab["badgeValue"]])).toEqual([["inbox", "3"]]);
  act(() => root.unmount());
  native.screens = [];
  await render(vi.fn(), { inboxCount: 120 });
  expect(badges()[0]?.["badgeValue"]).toBe("99+");
  act(() => root.unmount());
  native.screens = [];
  await render(vi.fn());
  expect(badges()).toEqual([]);
});

it("gives the count a fill that reads under white, the one ink iOS writes it in", async () => {
  const { contrastRatio } = await import("@octant/theme/color");
  for (const scheme of ["light", "dark"] as const) {
    await render(vi.fn(), { inboxCount: 1 }, scheme);
    const inbox = drawnTabs().find((tab) => tab["screenKey"] === "inbox");
    const { standardAppearance } = inbox?.["ios"] as {
      readonly standardAppearance: Readonly<
        Record<
          string,
          Readonly<Record<string, { readonly tabBarItemBadgeBackgroundColor: string }>>
        >
      >;
    };
    const fills = Object.values(standardAppearance).flatMap((layout) => Object.values(layout));
    expect(fills).toHaveLength(6);
    for (const fill of fills)
      expect(contrastRatio("#ffffff", fill.tabBarItemBadgeBackgroundColor)).toBeGreaterThan(4.5);
    act(() => root.unmount());
    native.screens = [];
  }
  await render(vi.fn());
});

it("puts the bar away on a page that ends in a reply field", async () => {
  await render(vi.fn(), { tabsHidden: true });
  expect(native.host).toMatchObject({ tabBarHidden: true });
  act(() => root.unmount());
  await render(vi.fn());
  expect(native.host).toMatchObject({ tabBarHidden: false });
});

it("sets explicit Android Material tab bar glyph tints in both light and dark schemes", async () => {
  const { androidTabBarAppearance } = await import("./PlaceTabs.native");
  const { colorsForScheme } = await import("../../design-system/tokens");
  for (const scheme of ["light", "dark"] as const) {
    const colors = colorsForScheme(scheme);
    const appearance = androidTabBarAppearance(colors, scheme);
    expect(appearance.tabBarBackgroundColor).toBe(colors.surfaceElevatedSolid);
    expect(appearance.tabBarItemLabelVisibilityMode).toBe("unlabeled");
    expect(appearance.normal?.tabBarItemIconColor).toBe(colors.textSecondary);
    expect(appearance.selected?.tabBarItemIconColor).toBe(colors.accent);
    expect(appearance.tabBarItemActiveIndicatorColor).toBe(colors.selection);
  }
});
