// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileCodeConversationTurn } from "@octant/client-runtime";
import { ThemeProvider } from "../../../design-system/theme";
import { ThreadTranscript } from "./ThreadTranscript";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));
vi.mock("../../../design-system", async () => ({
  ...(await import("../../../design-system/theme")),
  ...(await import("../../../design-system/tokens")),
}));

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
});

const turn = (index: number): MobileCodeConversationTurn => ({
  operationId: `op${index}`,
  status: "completed",
  prompt: `Question ${index}`,
  assistant: [`Answer ${index}`],
  steps: [],
  stepsTruncated: false,
  routines: [],
  startedAt: "2026-11-25T08:00:00.000Z",
  updatedAt: "2026-11-25T08:01:00.000Z",
});

function render(turns: ReadonlyArray<MobileCodeConversationTurn>) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(ThreadTranscript, {
          allowProductMutations: true,
          chat: { view: undefined } as never,
          codeConversation: { turns, hasEarlier: false, hasLater: false } as never,
          replyDetail: "low",
          turnActionsFor: () => [
            {
              id: "fork",
              label: "Fork from here",
              icon: "git-branch-outline" as const,
              onPress: () => {},
            },
          ],
          workTurns: undefined,
        }),
      ),
    ),
  );
  return host;
}

describe("message actions in a long thread", () => {
  it("shows one action row, under the newest reply, for a thread of ten turns", () => {
    const host = render(Array.from({ length: 10 }, (_, index) => turn(index)));
    const rows = [...host.querySelectorAll('[data-testid$="-actions"]')].map((row) =>
      row.getAttribute("data-testid"),
    );
    expect(rows).toEqual(["mobile-code-reply-op9-0-actions"]);
    // Every message is still one element a screen reader can land on and act on.
    expect(host.querySelectorAll('[aria-label="Question 3"]').length).toBe(1);
    expect(host.querySelectorAll('[aria-label="Answer 3"]').length).toBe(1);
  });
});
