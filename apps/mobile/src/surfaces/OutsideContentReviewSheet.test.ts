// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Alert } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport, ThreadExternalContentState } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { OutsideContentReviewSheet } from "./OutsideContentReviewSheet";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children?: unknown }) =>
    props.visible ? props.children : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "10000000-0000-4000-8000-000000000001";
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const markedState: ThreadExternalContentState = {
  threadId: threadId as ThreadExternalContentState["threadId"],
  externalContentIngested: true,
  version: 5 as ThreadExternalContentState["version"],
  ingestionCount: 2,
  sources: [
    {
      sourceLabel: "github.com",
      ingestionCount: 2,
      firstIngestedAt: "2026-12-10T09:00:00.000Z" as NonNullable<
        ThreadExternalContentState["sources"][number]["firstIngestedAt"]
      >,
      lastIngestedAt: "2026-12-10T09:05:00.000Z" as NonNullable<
        ThreadExternalContentState["sources"][number]["lastIngestedAt"]
      >,
    },
  ],
};

async function mountSheet(props: {
  readonly transport: MobileRemoteTransport;
  readonly actsAsHostPerson: boolean;
  readonly atFullAccess?: boolean;
  readonly onUpdated?: (state: ThreadExternalContentState) => void;
  readonly onClose?: () => void;
}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(OutsideContentReviewSheet, {
          visible: true,
          onClose: props.onClose ?? vi.fn(),
          transport: props.transport,
          mode: "code",
          threadId,
          state: markedState,
          actsAsHostPerson: props.actsAsHostPerson,
          atFullAccess: props.atFullAccess ?? false,
          watchingOnly: false,
          onUpdated: props.onUpdated ?? vi.fn(),
        }),
      }),
    );
  });
  return container;
}

describe("OutsideContentReviewSheet", () => {
  it("lists recorded outside-content sources and clears against expectedVersion after confirmation", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const onUpdated = vi.fn();
    const onClose = vi.fn();
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path, body }) => {
        expect(path).toBe("/api/thread-external-content");
        sent.push(JSON.parse(String(body)) as Record<string, unknown>);
        return Response.json({
          kind: "cleared",
          state: {
            threadId,
            externalContentIngested: false,
            version: 6,
            ingestionCount: 0,
            sources: [],
          },
        });
      },
    };
    vi.spyOn(Alert, "alert").mockImplementation((_title, _msg, buttons) => {
      const clearAction = buttons?.find((button) => button.text === "Clear mark");
      clearAction?.onPress?.();
    });

    const container = await mountSheet({
      transport,
      actsAsHostPerson: true,
      onUpdated,
      onClose,
    });

    expect(container.textContent).toContain("github.com");
    expect(container.textContent).toContain("Read 2 times");

    const clearButton = container.querySelector('[data-testid="mobile-outside-content-clear"]');
    expect(clearButton).not.toBeNull();
    await act(async () => {
      clearButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(sent).toEqual([{ kind: "clear", mode: "code", threadId, expectedVersion: 5 }]);
    expect(onUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ externalContentIngested: false, version: 6 }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it.each([
    {
      atFullAccess: false,
      says: "Until the mark is cleared, some of Octant's own tools ask again before they act.",
    },
    {
      atFullAccess: true,
      says: "With Full access, Octant's own tools don't ask because of the mark, unless Strict is on.",
    },
  ])(
    "says what the mark does with Full access $atFullAccess, and promises no more",
    async ({ atFullAccess, says }) => {
      const asked = vi.spyOn(Alert, "alert").mockImplementation(() => undefined);
      const container = await mountSheet({
        transport: { hostId: "host-1", authenticatedFetch: async () => new Response("") },
        actsAsHostPerson: true,
        atFullAccess,
      });
      expect(container.textContent).toContain(
        "This thread has read content Octant didn't write, which can try to steer the agent.",
      );
      expect(container.textContent).toContain(says);
      await act(async () => {
        container
          .querySelector('[data-testid="mobile-outside-content-clear"]')
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      // The question before clearing names no rule that ends with the mark.
      expect(asked.mock.calls[0]?.[1]).toBe(
        "Only clear this if you have reviewed the thread and trust what it read. The agent keeps what it read, and new outside content marks the thread again.",
      );
    },
  );

  it("hides the clear action for non-host-person sessions", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async () => new Response("", { status: 403 }),
    };

    const container = await mountSheet({ transport, actsAsHostPerson: false });
    expect(container.querySelector('[data-testid="mobile-outside-content-clear"]')).toBeNull();
    expect(container.textContent).toContain("Only the computer's own person can clear this mark.");
  });

  it("shows host refusal guidance when clearing while a turn is active", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async () =>
        Response.json({
          kind: "refused",
          reason: "turn-active",
        }),
    };
    vi.spyOn(Alert, "alert").mockImplementation((_title, _msg, buttons) => {
      const clearAction = buttons?.find((button) => button.text === "Clear mark");
      clearAction?.onPress?.();
    });

    const container = await mountSheet({ transport, actsAsHostPerson: true });
    const clearButton = container.querySelector('[data-testid="mobile-outside-content-clear"]');
    await act(async () => {
      clearButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Wait for the running turn to finish before clearing.");
  });
});
