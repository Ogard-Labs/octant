// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Clipboard from "expo-clipboard";
import { ThemeProvider } from "../../design-system/theme";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { AskCard, AskCardHead, AskWell } from "./AskCard";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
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
});
