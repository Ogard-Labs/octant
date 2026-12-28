// @vitest-environment jsdom
import { act, createElement, type ComponentProps, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { StyleSheet, type ViewStyle } from "react-native";
import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { SafeAreaInsetsContext, type EdgeInsets } from "react-native-safe-area-context";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { TitleMenu } from "../ui/TitleMenu";
import type { ScreenHeader as ScreenHeaderComponent, ScreenHeaderAction } from "./ScreenHeader";

const native = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    platform: { OS: "ios", Version: "26.1", isPad: false },
    frameWidth: 402,
    options: {} as NativeStackNavigationOptions,
  };
});

vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  Platform: native.platform,
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    setOptions: (options: NativeStackNavigationOptions) => {
      native.options = options;
    },
  }),
}));
vi.mock("@react-navigation/elements", () => ({
  useFrameSize: <T>(select: (frame: { width: number; height: number }) => T) =>
    select({ width: native.frameWidth, height: 800 }),
}));
vi.mock("../ui/NativeChrome", () => ({
  ToolbarButton: (props: { readonly accessibilityLabel: string; readonly onPress: () => void }) =>
    createElement("button", { "aria-label": props.accessibilityLabel, onClick: props.onPress }),
}));
vi.mock("../ui/MoreMenuSheet", () => ({
  MoreMenuSheet: (props: {
    readonly open: boolean;
    readonly sections: ReadonlyArray<{
      readonly items: ReadonlyArray<{ readonly label: string; readonly onPress: () => void }>;
    }>;
  }) =>
    props.open
      ? createElement(
          "menu",
          null,
          props.sections.flatMap((section) =>
            section.items.map((item) =>
              createElement("button", { key: item.label, onClick: item.onPress }, item.label),
            ),
          ),
        )
      : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

const pressed: string[] = [];
const action = (label: string): ScreenHeaderAction => ({
  label,
  icon: "ellipsis-horizontal",
  onPress: () => pressed.push(label),
});
const THREAD_ACTIONS = [
  action("Terminal"),
  action("Pull request: #812 open"),
  action("Changes"),
  action("Thread details"),
];

let root: Root | undefined;
let bar: Root | undefined;
afterEach(() => {
  act(() => bar?.unmount());
  bar = undefined;
  native.platform.OS = "ios";
  act(() => root?.unmount());
  root = undefined;
  pressed.length = 0;
  native.platform.isPad = false;
  native.frameWidth = 402;
});

async function render(
  props: Parameters<typeof ScreenHeaderComponent>[0],
  insets: EdgeInsets | null = null,
): Promise<NativeStackNavigationOptions> {
  const { ScreenHeader } = await import("./ScreenHeader");
  root = createRoot(document.createElement("div"));
  await act(async () =>
    root?.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(
          SafeAreaInsetsContext.Provider,
          { value: insets },
          createElement(ScreenHeader, props),
        ),
      }),
    ),
  );
  return native.options;
}

const BAR = { canGoBack: true };

function barItems(options: NativeStackNavigationOptions): NativeStackHeaderItem[] {
  return options.unstable_headerRightItems?.(BAR) ?? [];
}

function titleWidth(options: NativeStackNavigationOptions): ViewStyle["maxWidth"] {
  const [item] = options.unstable_headerLeftItems?.(BAR) ?? [];
  if (item?.type !== "custom") return undefined;
  const element = item.element as ReactElement<{ readonly style: ViewStyle }>;
  return StyleSheet.flatten(element.props.style)?.maxWidth;
}

function titleOutset(options: NativeStackNavigationOptions): ViewStyle["marginLeft"] {
  const [item] = options.unstable_headerLeftItems?.(BAR) ?? [];
  if (item?.type !== "custom") return undefined;
  const element = item.element as ReactElement<{ readonly style: ViewStyle }>;
  return StyleSheet.flatten(element.props.style)?.marginLeft;
}

it("starts a title that leads the bar on the list's own edge, whatever the phone's width", async () => {
  const place = { title: "Threads", place: true };
  const page = { title: "Speed up the sync worker", subtitle: "Octant" };
  const phone = { top: 59, right: 0, bottom: 34, left: 0 };
  // iPhone Duo folded: the clock, and Back under it, stand down the right edge.
  const duo = { top: 0, right: 84, bottom: 21, left: 0 };
  expect(titleOutset(await render(place, phone))).toBe(0);
  act(() => root?.unmount());
  native.frameWidth = 440;
  expect(titleOutset(await render(place, phone))).toBe(-4);
  act(() => root?.unmount());
  // Beside Back a title keeps the system's place.
  expect(titleOutset(await render(page, phone))).toBe(0);
  act(() => root?.unmount());
  native.frameWidth = 466;
  expect(titleOutset(await render(place, duo))).toBe(-4);
  act(() => root?.unmount());
  expect(titleOutset(await render(page, duo))).toBe(-4);
});

it("opens a place's other list from its name, and redraws the name as the choice moves", async () => {
  const chosen = vi.fn();
  const menu = (list: string) => ({
    spoken: "Pull requests or issues",
    testID: "place-list",
    sections: [
      {
        id: "show",
        items: ["Pull requests", "Issues"].map((label) => ({
          id: label,
          label,
          checked: label === list,
          onPress: () => chosen(label),
        })),
      },
    ],
  });
  const name = (options: NativeStackNavigationOptions) => {
    const [item] = options.unstable_headerLeftItems?.(BAR) ?? [];
    if (item?.type !== "custom") throw new Error("The name is not in the bar.");
    return item.element as ReactElement<ComponentProps<typeof TitleMenu>>;
  };
  const pulls = name(
    await render({ title: "Pull requests", place: true, titleMenu: menu("Pull requests") }),
  );
  expect(pulls.type).toBe(TitleMenu);
  expect(pulls.props.title).toBe("Pull requests");
  pulls.props.sections[0]?.items[1]?.onPress();
  expect(chosen).toHaveBeenCalledExactlyOnceWith("Issues");
  act(() => root?.unmount());
  const issues = name(await render({ title: "Issues", place: true, titleMenu: menu("Issues") }));
  expect(issues.props.sections[0]?.items.map((item) => item.checked)).toEqual([false, true]);
  act(() => root?.unmount());
  // The old large title is text of the system's own, so there the bar holds the name.
  native.platform.Version = "18.5";
  const older = await render({ title: "Issues", place: true, titleMenu: menu("Issues") });
  native.platform.Version = "26.1";
  expect(older.headerLargeTitleEnabled).toBe(false);
  expect(typeof older.headerTitle).toBe("function");
});

it("offers Select even on a list with no other actions, then puts the count between Select All and Done", async () => {
  const selection = { active: false, count: 0, start: vi.fn(), all: vi.fn(), end: vi.fn() };
  const [menu] = barItems(await render({ title: "Working", selection }));
  if (menu?.type !== "menu") throw new Error("The list has no menu.");
  const [select] = menu.menu.items;
  if (select?.type !== "action") throw new Error("The menu has no action.");
  expect(select.label).toBe("Select");
  select.onPress();
  expect(selection.start).toHaveBeenCalledOnce();
  act(() => root?.unmount());
  const options = await render({
    title: "Working",
    selection: { ...selection, active: true, count: 3 },
  });
  expect(options.headerTitle).toBe("3 selected");
  expect(options.headerBackVisible).toBe(false);
  const [all] = options.unstable_headerLeftItems?.(BAR) ?? [];
  const [done] = barItems(options);
  if (all?.type !== "button" || done?.type !== "button") throw new Error("Missing controls.");
  expect([all.label, done.label]).toEqual(["Select All", "Done"]);
  all.onPress();
  done.onPress();
  expect(selection.all).toHaveBeenCalledOnce();
  expect(selection.end).toHaveBeenCalledOnce();
});

it("folds a thread's actions after the first into one system menu that reaches each of them", async () => {
  const options = await render({
    title: "Polish the mobile review loop",
    subtitle: "Octant",
    actions: THREAD_ACTIONS,
  });
  const items = barItems(options);

  expect(items.map((item) => item.type)).toEqual(["button", "menu"]);
  const [first, menu] = items;
  expect(first?.type === "button" ? first.label : undefined).toBe("Terminal");
  if (menu?.type !== "menu") throw new Error("The bar has no menu.");
  expect(menu.accessibilityLabel).toBe("More");
  expect(menu.menu.items.map((entry) => entry.label)).toEqual([
    "Pull request: #812 open",
    "Changes",
    "Thread details",
  ]);
  for (const entry of menu.menu.items) if (entry.type === "action") entry.onPress();
  if (first?.type === "button") first.onPress();
  expect(pressed).toEqual(["Pull request: #812 open", "Changes", "Thread details", "Terminal"]);
});

it("folds a thread's actions after the first behind a More button on Android, where the bar has no menu of its own", async () => {
  native.platform.OS = "android";
  const { ScreenHeader } = await import("./ScreenHeader");
  const screen = document.createElement("div");
  root = createRoot(screen);
  await act(async () =>
    root?.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(ScreenHeader, {
          title: "Polish the mobile review loop",
          subtitle: "Octant",
          actions: THREAD_ACTIONS,
        }),
      }),
    ),
  );
  const trailing = document.createElement("div");
  bar = createRoot(trailing);
  await act(async () =>
    bar?.render(native.options.headerRight?.({ canGoBack: true }) as ReactElement),
  );
  const buttons = [...trailing.querySelectorAll("button")];
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Terminal", "More"]);
  // The title keeps the room of two items, as it does on iOS.
  const titles = native.options.headerTitle;
  if (typeof titles !== "function") throw new Error("The bar has no title.");
  const element = titles({ children: "" }) as ReactElement<{ readonly style: ViewStyle }>;
  expect(StyleSheet.flatten(element.props.style)?.maxWidth).toBe(402 - 112 - 2 * 50);

  expect(screen.querySelector("menu")).toBeNull();
  await act(async () => buttons[1]?.click());
  const listed = [...screen.querySelectorAll<HTMLButtonElement>("menu button")];
  expect(listed.map((entry) => entry.textContent)).toEqual([
    "Pull request: #812 open",
    "Changes",
    "Thread details",
  ]);
  await act(async () => {
    for (const entry of listed) entry.click();
    buttons[0]?.click();
  });
  expect(pressed).toEqual(["Pull request: #812 open", "Changes", "Thread details", "Terminal"]);
});

it("keeps a place's actions and a pair of actions as buttons, since a menu would save no room", async () => {
  const home = await render({ title: "Octant", place: true, actions: THREAD_ACTIONS.slice(0, 3) });
  expect(barItems(home).map((item) => item.type)).toEqual(["button", "button", "button"]);
  act(() => root?.unmount());

  const pair = await render({
    title: "Speed up the sync worker",
    actions: THREAD_ACTIONS.slice(2),
  });
  expect(barItems(pair).map((item) => item.type)).toEqual(["button", "button"]);
});

it("keeps the actions a thread marks for the bar as buttons beside More, in the order it names them", async () => {
  native.frameWidth = 844;
  const actions = [
    { ...action("Changes"), bar: true },
    { ...action("Files"), bar: true },
    action("Terminal"),
    action("Thread details"),
  ];
  const thread = { title: "Polish the mobile review loop", subtitle: "Octant", actions };
  const options = await render(thread);
  const items = barItems(options);

  expect(items.map((item) => (item.type === "button" ? item.label : item.type))).toEqual([
    "Changes",
    "Files",
    "menu",
  ]);
  const menu = items[2];
  if (menu?.type !== "menu") throw new Error("The bar has no menu.");
  expect(menu.menu.items.map((entry) => entry.label)).toEqual(["Terminal", "Thread details"]);
  // The title gives up one more item's room, and no more.
  expect(titleWidth(options)).toBe(844 - 112 - 3 * 50);
  act(() => root?.unmount());

  // An upright phone has room for one of them and a title that can be read.
  native.frameWidth = 402;
  const upright = await render(thread);
  const [first, more] = barItems(upright);
  expect(first?.type === "button" ? first.label : undefined).toBe("Changes");
  if (more?.type !== "menu") throw new Error("The bar has no menu.");
  expect(more.menu.items.map((entry) => entry.label)).toEqual([
    "Files",
    "Terminal",
    "Thread details",
  ]);
  expect(titleWidth(upright)).toBe(402 - 112 - 2 * 50);
});

it("keeps a place's everyday actions in its bar and the ones it marks in the menu, after Select", async () => {
  const selection = { active: false, count: 0, start: vi.fn(), all: vi.fn(), end: vi.fn() };
  const items = barItems(
    await render({
      title: "Threads",
      place: true,
      selection,
      actions: [action("Refresh"), { ...action("Activity"), folds: true }],
    }),
  );
  expect(items.map((item) => (item.type === "button" ? item.label : item.type))).toEqual([
    "Refresh",
    "menu",
  ]);
  const menu = items[1];
  if (menu?.type !== "menu") throw new Error("The bar has no menu.");
  expect(menu.menu.items.map((entry) => entry.label)).toEqual(["Select", "Activity"]);
  const [, activity] = menu.menu.items;
  if (activity?.type === "action") activity.onPress();
  expect(pressed).toEqual(["Activity"]);
});

it("keeps an iOS search button on pushed lists and divides More into inline groups", async () => {
  const options = await render({
    title: "Artifacts",
    search: { placeholder: "Search artifacts", onChangeText: vi.fn() },
  });
  expect(options.headerSearchBarOptions?.placement).toBe("integratedButton");
  const [menu] = barItems(
    await render({
      title: "Threads",
      place: true,
      actions: [
        { ...action("Select"), folds: true },
        { ...action("Overview"), folds: true, startsSection: true },
        { ...action("Archived"), folds: true, startsSection: true },
      ],
    }),
  );
  if (menu?.type !== "menu") throw new Error("Expected More");
  expect(
    menu.menu.items.map((entry) =>
      entry.type === "submenu" && entry.inline ? entry.items.map((item) => item.label) : [],
    ),
  ).toEqual([["Select"], ["Overview"], ["Archived"]]);
});
it("sizes a title to the bar of the column it heads, not the window", async () => {
  native.frameWidth = 340;
  const column = await render({
    title: "Polish the mobile review loop",
    subtitle: "Octant",
    actions: THREAD_ACTIONS,
  });
  // Back, then the title, then Terminal and More.
  expect(titleWidth(column)).toBe(340 - 112 - 2 * 50);
  act(() => root?.unmount());

  native.frameWidth = 402;
  const phone = await render({
    title: "Polish the mobile review loop",
    subtitle: "Octant",
    actions: THREAD_ACTIONS,
  });
  expect(titleWidth(phone)).toBe(402 - 112 - 2 * 50);
});

it("puts a pushed screen's title beside Back on an iPad, where the tab bar takes the bar's centre", async () => {
  native.platform.isPad = true;
  native.frameWidth = 744;
  const options = await render({ title: "Speed up the sync worker" });
  expect(options.headerTitle).toBe("");
  // Left of the named tab bar in the middle of an iPad mini's bar, beside Back.
  expect(titleWidth(options)).toBe((744 - 468) / 2 - 82);

  act(() => root?.unmount());
  native.platform.isPad = false;
  const phone = await render({ title: "Speed up the sync worker" });
  expect(phone.unstable_headerLeftItems).toBeUndefined();
});

it("gives a page on the workbench's stage its whole bar on an iPad, where no tab bar stands above it", async () => {
  native.platform.isPad = true;
  native.frameWidth = 744;
  const { ScreenHeader } = await import("./ScreenHeader");
  const { OnWorkbenchStage } = await import("./stageBar");
  root = createRoot(document.createElement("div"));
  await act(async () =>
    root?.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(OnWorkbenchStage.Provider, {
          value: true,
          children: createElement(ScreenHeader, { title: "Settings" }),
        }),
      }),
    ),
  );
  // Back and the bar's margins, and nothing else.
  expect(titleWidth(native.options)).toBe(744 - 112);
});

it.each(["ios", "android"])(
  "clears the destination when the keyboard closes on %s",
  async (platform) => {
    native.platform.OS = platform;
    const typing = await render({ title: "New thread", subtitle: "Atlas · Studio" });
    act(() => root?.unmount());
    // The native stack merges the next options into those already on this screen.
    const finished = { ...typing, ...(await render({ title: "New thread" })) };
    expect(finished.headerTitle ?? finished.title).toBe("New thread");
    expect(finished.unstable_headerLeftItems?.(BAR) ?? []).toEqual([]);
  },
);

it("clears the search button of the page it takes over from, since options merge", async () => {
  const options = await render({ title: "Octant", place: true });
  expect(Object.keys(options)).toContain("headerSearchBarOptions");
  expect(options.headerSearchBarOptions).toBeUndefined();
});
