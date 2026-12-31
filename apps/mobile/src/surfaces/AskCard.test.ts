// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Clipboard from "expo-clipboard";
import { ThemeProvider } from "../../design-system/theme";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { MOBILE_COPY } from "../copy";
import { AskCard, AskCardHead, AskWell } from "./AskCard";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("@expo/vector-icons", () => ({
  Ionicons: (props: { readonly name: string }) => createElement("i", { "data-icon": props.name }),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe("AskCard and AskWell", () => {
  it("clamps long commands to three lines, toggles Show all, and copies the full text even while clamped", async () => {
    const fullCommand = ["line-1", "line-2", "line-3", "line-4", "line-5"].join("\n");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          surfaceStyle: "flat",
          children: createElement(AskCard, {
            testID: "card",
            children: [
              createElement(AskCardHead, { key: "h", kind: "permission" }),
              createElement(AskWell, { key: "w", copyable: true, value: fullCommand }),
              createElement(ApprovalDecisionButtons, {
                key: "b",
                busy: false,
                onAllow: () => undefined,
                onDeny: () => undefined,
              }),
            ],
          }),
        }),
      );
    });

    expect(container.textContent).toContain("Permission");
    const toggle = container.querySelector('[data-testid="mobile-ask-well-show-all"]');
    expect(toggle?.textContent).toBe("Show all");

    const copyButton = container.querySelector('[data-testid="mobile-ask-well-copy"]');
    expect(copyButton).not.toBeNull();
    await act(async () => {
      copyButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(fullCommand);

    await act(async () => {
      toggle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(toggle?.textContent).toBe("Show less");
  });

  it("is as wide as what holds it, so a card in a thread meets the composer's sides", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          surfaceStyle: "flat",
          children: createElement(AskCard, { testID: "card", children: null }),
        }),
      );
    });
    const card = container.querySelector<HTMLElement>('[data-testid="card"]');
    if (card === null) throw new Error("No card.");
    const { marginLeft, marginRight, marginTop } = getComputedStyle(card);
    expect(parseFloat(marginTop)).toBeGreaterThan(0);
    expect([marginLeft, marginRight].map((side) => parseFloat(side) || 0)).toEqual([0, 0]);
  });

  it.each([
    ["permission", MOBILE_COPY.askKindPermission],
    ["question", MOBILE_COPY.askKindQuestion],
    ["input", MOBILE_COPY.askKindInput],
    ["sign-in", MOBILE_COPY.askKindSignIn],
    ["proposal", MOBILE_COPY.askKindProposal],
  ] as const)(
    "heads a %s card with what it asks for, after the mark of what waits",
    async (kind, words) => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference: "dark",
            surfaceStyle: "flat",
            children: createElement(AskCardHead, { kind }),
          }),
        );
      });
      expect(container.textContent).toBe(words);
      expect(container.querySelector("[data-icon]")).toBeNull();
      // The nine dots are decoration: the words beside them say the same.
      const marks = [...container.querySelectorAll("div")].filter(
        (box) => box.childElementCount === 9,
      );
      expect(marks).toHaveLength(1);
      expect(marks[0]?.textContent).toBe("");
    },
  );

  it("puts the way out first and the answer that lets the work go on last", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          surfaceStyle: "flat",
          children: createElement(ApprovalDecisionButtons, {
            busy: false,
            onAllow: () => undefined,
            onDeny: () => undefined,
          }),
        }),
      );
    });
    const answers = [...container.querySelectorAll('[role="button"]')].map(
      (button) => button.textContent,
    );
    expect(answers.at(0)).toBe(MOBILE_COPY.approvalDeny);
    expect(answers.at(-1)).toContain(MOBILE_COPY.approvalAllow);
  });
});
