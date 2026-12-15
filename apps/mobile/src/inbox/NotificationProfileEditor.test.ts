// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { NotificationProfileEditor } from "./NotificationProfileEditor";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const filterId = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const updatedAt = "2026-11-28T12:00:00.000Z";

describe("notification profiles", () => {
  it("saves only member views per computer and reports a partial save", async () => {
    const writes = new Map<string, unknown>();
    const sources = ["Mac", "Laptop"].map((hostId) => {
      const transport: MobileRemoteTransport = {
        hostId,
        authenticatedFetch: async ({ method, body }) => {
          if (method === "GET")
            return Response.json({
              status: "available",
              viewProfiles: {
                updatedAt,
                profiles: [{ filterId: other, profile: { completions: "off" } }],
              },
            });
          writes.set(hostId, JSON.parse(String(body)));
          return hostId === "Mac"
            ? Response.json({ result: "registered", occurredAt: updatedAt })
            : new Response(null, { status: 409 });
        },
      };
      return {
        transport,
        label: hostId,
        views: {
          filters: [filterId, other].map((id) => ({
            id,
            name: id,
            projectIds: [],
            mode: "all" as const,
          })),
          hidden: { activity: [], projects: [] },
        },
      };
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onClose = vi.fn();
    const press = async (id: string) =>
      act(async () => {
        const button = container.querySelector<HTMLElement>(`[data-testid="mobile-profile-${id}"]`);
        expect(button).toBeTruthy();
        button?.click();
      });
    try {
      await act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(NotificationProfileEditor, {
              shared: { demo: false, sources },
              members: [
                { hostId: "Mac", filterId },
                { hostId: "Laptop", filterId: other },
              ],
              onClose,
            }),
          }),
        ),
      );
      expect(container.textContent).toContain("different");
      await press("grouped");
      await press("quiet");
      await press("save");
      const profile = {
        completions: "grouped",
        quietHours: { start: "22:00", end: "07:00", immediateDecisions: true },
      };
      expect(writes.get("Mac")).toEqual({
        expectedUpdatedAt: updatedAt,
        viewProfiles: [
          { filterId: other, profile: { completions: "off" } },
          { filterId, profile },
        ],
      });
      expect(writes.get("Laptop")).toEqual({
        expectedUpdatedAt: updatedAt,
        viewProfiles: [{ filterId: other, profile }],
      });
      expect(container.textContent).toContain("Laptop");
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
