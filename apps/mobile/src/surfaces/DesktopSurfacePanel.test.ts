// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Alert } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { desktopPointFromStageTap, DesktopSurfacePanel } from "./DesktopSurfacePanel";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "10000000-0000-4000-8000-000000000010";
const leaseId = "10000000-0000-4000-8000-000000000020";
const viewId = "10000000-0000-4000-8000-000000000030";
const now = "2026-12-10T10:00:00.000Z";
const later = "2026-12-10T11:00:00.000Z";
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const readyOverview = {
  status: "overview",
  leases: [
    {
      leaseId,
      owner: { mode: "code", threadId },
      providerId: "lume",
      locality: "host-local",
      billed: false,
      state: "ready",
      requestedAt: now,
      expiresAt: later,
      maximumExpiresAt: later,
      idleMinutes: 30,
      updatedAt: now,
    },
  ],
  providers: [
    {
      providerId: "lume",
      displayName: "Lume macOS",
      locality: "host-local",
      billed: false,
    },
  ],
  start: {
    status: "available",
    provider: {
      providerId: "lume",
      displayName: "Lume macOS",
      locality: "host-local",
      billed: false,
    },
  },
};

describe("DesktopSurfacePanel", () => {
  it("loads a ready desktop lease, opens a view, extends, and releases after confirmation", async () => {
    const requests: Array<{ readonly path: string; readonly body: Record<string, unknown> }> = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path, body }) => {
        const parsed = JSON.parse(String(body)) as Record<string, unknown>;
        requests.push({ path, body: parsed });
        if (path === "/api/code/desktops/frame") {
          return new Response(new Uint8Array([137, 80, 78, 71]), {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }
        if (parsed.kind === "overview") return Response.json(readyOverview);
        if (parsed.kind === "open-view") return Response.json({ status: "viewing", viewId });
        if (parsed.kind === "extend") {
          return Response.json({ status: "extended", lease: readyOverview.leases[0] });
        }
        if (parsed.kind === "release") {
          return Response.json({
            status: "released",
            lease: { ...readyOverview.leases[0], state: "released" },
          });
        }
        return Response.json({ status: "view-closed" });
      },
    };
    vi.spyOn(Alert, "alert").mockImplementation((_title, _msg, buttons) => {
      buttons?.find((button) => button.text === "Release")?.onPress?.();
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          surfaceStyle: "flat",
          children: createElement(DesktopSurfacePanel, {
            transport,
            threadId,
            mode: "code",
            reach: "interactive",
          }),
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Lume macOS");
    expect(requests.some((entry) => entry.body.kind === "open-view")).toBe(true);

    const extend = container.querySelector('[data-testid="mobile-desktop-extend"]');
    expect(extend).not.toBeNull();
    await act(async () => {
      extend?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    expect(
      requests.some((entry) => entry.body.kind === "extend" && entry.body.byMinutes === 30),
    ).toBe(true);

    const release = container.querySelector('[data-testid="mobile-desktop-release"]');
    expect(release).not.toBeNull();
    await act(async () => {
      release?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    expect(
      requests.some((entry) => entry.body.kind === "release" && entry.body.leaseId === leaseId),
    ).toBe(true);
  });

  it("hides mutating controls when watching read-only", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path, body }) => {
        if (path === "/api/code/desktops/frame") {
          return Response.json({ status: "no-frame" });
        }
        const parsed = JSON.parse(String(body)) as Record<string, unknown>;
        if (parsed.kind === "overview") return Response.json(readyOverview);
        if (parsed.kind === "open-view") return Response.json({ status: "viewing", viewId });
        return Response.json({ status: "view-closed" });
      },
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(DesktopSurfacePanel, {
            transport,
            threadId,
            mode: "work",
            reach: "read-only",
          }),
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Watching only");
    expect(container.querySelector('[data-testid="mobile-desktop-start"]')).toBeNull();
    expect(container.querySelector('[data-testid="mobile-desktop-release"]')).toBeNull();
    expect(container.querySelector('[data-testid="mobile-desktop-text-input"]')).toBeNull();
  });

  it("maps taps through the contained image rectangle and ignores letterbox bars", () => {
    // 1280x800 frame (1.6 aspect) inside a wide 800x300 stage -> drawn image is 480x300 centered (left=160..640).
    const stage = { width: 800, height: 300 };
    const frame = { width: 1280, height: 800 };

    // Left and right letterbox bars produce no pointer event.
    expect(desktopPointFromStageTap({ x: 80, y: 150 }, stage, frame)).toBeUndefined();
    expect(desktopPointFromStageTap({ x: 720, y: 150 }, stage, frame)).toBeUndefined();

    // Top-left corner, center, and bottom-right corner of the displayed image map accurately.
    expect(desktopPointFromStageTap({ x: 160, y: 0 }, stage, frame)).toEqual({ x: 0, y: 0 });
    expect(desktopPointFromStageTap({ x: 400, y: 150 }, stage, frame)).toEqual({ x: 640, y: 400 });
    expect(desktopPointFromStageTap({ x: 640, y: 300 }, stage, frame)).toEqual({ x: 1280, y: 800 });

    // Tall 400x500 stage -> drawn image is 400x250 centered vertically (top=125..375).
    const tallStage = { width: 400, height: 500 };
    expect(desktopPointFromStageTap({ x: 200, y: 40 }, tallStage, frame)).toBeUndefined();
    expect(desktopPointFromStageTap({ x: 200, y: 460 }, tallStage, frame)).toBeUndefined();
    expect(desktopPointFromStageTap({ x: 200, y: 250 }, tallStage, frame)).toEqual({
      x: 640,
      y: 400,
    });
  });
});
