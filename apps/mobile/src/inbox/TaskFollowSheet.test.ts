// @vitest-environment jsdom
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { TaskFollowSheet } from "./TaskFollowSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: ({
    children,
    visible,
    onGone,
  }: {
    children: ReactNode;
    visible: boolean;
    onGone: () => void;
  }) => {
    useEffect(() => {
      if (!visible) onGone();
    }, [visible, onGone]);
    return children;
  },
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../notifications/mobileNotificationPort", () => ({
  mobileNotificationPort: { available: true, platform: "ios", getStatus: async () => "granted" },
}));

const threadId = "11111111-1111-4111-8111-111111111111";
const updatedAt = "2026-11-28T12:00:00.000Z";

describe("following a task", () => {
  it("loads this phone’s choice, saves only on confirmation and can stop after the sender is disabled", async () => {
    const writes: unknown[] = [];
    let enabled = true;
    const transport: MobileRemoteTransport = {
      hostId: "computer",
      authenticatedFetch: async ({ method, body }) => {
        if (method === "GET")
          return Response.json({
            ...(enabled ? { status: "available" } : { status: "unavailable", reason: "off" }),
            taskFollows: { updatedAt, entries: [{ threadId, condition: { kind: "failure" } }] },
          });
        writes.push(JSON.parse(String(body)));
        return Response.json({ result: "registered", occurredAt: updatedAt });
      },
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onClose = vi.fn();
    const render = async (mode: "chat" | "code") =>
      act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(TaskFollowSheet, {
              key: mode,
              transport,
              mode,
              threadId,
              onClose,
            }),
          }),
        ),
      );
    const press = async (id: string) =>
      act(async () => {
        const button = container.querySelector<HTMLElement>(`[data-testid="mobile-follow-${id}"]`);
        expect(button).toBeTruthy();
        button?.click();
      });
    try {
      await render("code");
      expect(container.textContent).toContain("ready to merge");
      await press("elapsed");
      await press("30");
      expect(writes).toEqual([]);
      await press("save");
      expect(writes).toEqual([
        {
          expectedUpdatedAt: updatedAt,
          taskFollow: { threadId, condition: { kind: "elapsed", minutes: 30 } },
        },
      ]);
      expect(onClose).toHaveBeenCalledOnce();
      enabled = false;
      await render("chat");
      expect(container.textContent).not.toContain("ready to merge");
      await press("stop");
      expect(writes[1]).toEqual({
        expectedUpdatedAt: updatedAt,
        taskFollow: { threadId, condition: null },
      });
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
