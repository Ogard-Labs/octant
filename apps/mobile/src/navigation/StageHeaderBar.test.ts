// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileInboxRow } from "@octant/client-runtime";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { NextThreadBar, NextThreadButton } from "../inbox/NextThreadBar";
import { ThreadCatchUp } from "../inbox/thread/ThreadCatchUp";
import { BAR_TEXT_SCALE } from "./stageBar";
import { StageHeaderBar, type StageBarControls } from "./StageHeaderBar";

vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
});

vi.mock("react-native", async () => vi.importActual<Record<string, unknown>>("react-native-web"));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  GlassSurface: (props: { readonly children?: ReactNode }) => props.children ?? null,
}));
// The browser drops the largest scale a text may take, so the test reads it here.
vi.mock("../ui/Text", () => ({
  Text: (props: {
    readonly accessibilityRole?: string;
    readonly children?: ReactNode;
    readonly maxFontSizeMultiplier?: number;
  }) =>
    createElement(
      "span",
      { "data-text": props.maxFontSizeMultiplier ?? "unlimited", role: props.accessibilityRole },
      props.children,
    ),
}));

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
});

const controls: StageBarControls = {
  sidebarOpen: false,
  onToggleSidebar: () => undefined,
  showPageActions: () => undefined,
};
const waiting: MobileInboxRow = {
  hostId: "h1",
  mode: "work",
  threadId: "t-work",
  title: "Release notes",
  status: "active",
  freshness: "",
};

async function render(element: ReactNode): Promise<HTMLElement> {
  const container = document.createElement("div");
  root = createRoot(container);
  await act(async () =>
    root?.render(createElement(ThemeProvider, { preference: "light", children: element })),
  );
  return container;
}

it("stops the text over the stage from growing past the height the list keeps clear", async () => {
  const container = await render(
    createElement(StageHeaderBar, {
      controls,
      title: "Speed up the sync worker",
      subtitle: "Octant · Mac",
      next: createElement(NextThreadButton, {
        next: waiting,
        answered: false,
        onOpen: () => undefined,
      }),
      catchUp: createElement(ThreadCatchUp, {
        changes: [{ key: "r1", mark: { status: "completed" } }],
        question: false,
        failingPull: undefined,
        onJump: () => undefined,
        onQuestion: () => undefined,
        onChecks: () => undefined,
        onDismiss: () => undefined,
        onStage: true,
      }),
    }),
  );
  const texts = [...container.querySelectorAll("[data-text]")];
  expect(texts.map((text) => text.textContent)).toEqual([
    "Speed up the sync worker",
    "Octant · Mac",
    "Next request",
    "Since last visit",
    "First unread",
    "1 completed",
  ]);
  for (const text of texts)
    expect(text.getAttribute("data-text"), text.textContent ?? "").toBe(String(BAR_TEXT_SCALE));
});

it("names the next thread only once this one has been answered", async () => {
  const next = (answered: boolean) =>
    render(createElement(NextThreadButton, { next: waiting, answered, onOpen: () => undefined }));
  const button = (container: HTMLElement) =>
    container.querySelector('[data-testid="mobile-thread-next"]');
  const quiet = button(await next(false));
  expect(quiet?.textContent).toBe("Next request");
  expect(quiet?.getAttribute("aria-label")).toBe("Open next request · Release notes");
  act(() => root?.unmount());
  const answered = button(await next(true));
  expect(answered?.textContent).toBe("Next: Release notes");
  expect(answered?.getAttribute("aria-label")).toBe("Answered. Next: Release notes");
});

it("lets Next grow with the person's text size in a phone's column, where it moves the list", async () => {
  const container = await render(
    createElement(NextThreadBar, { next: waiting, onOpen: () => undefined }),
  );
  expect(container.querySelector("[data-text]")?.getAttribute("data-text")).toBe("unlimited");
});
