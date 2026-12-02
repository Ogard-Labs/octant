// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { fonts } from "../../design-system/tokens";
import { NewDevicesPanel } from "./NewDevicesPanel";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const hostId = "11111111-1111-4111-8111-111111111111";
const deviceId = "00000000-0000-4000-8000-000000000b02";
const alertId = "00000000-0000-4000-8000-000000000b01";

function pairedAlert() {
  return {
    kind: "paired-device",
    alertId,
    deviceId,
    name: "Ada's laptop",
    deviceKeyFingerprint: "d".repeat(64),
    raisedAt: "2026-11-29T12:00:00.000Z",
    privateAddress: "192.168.1.20",
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("NewDevicesPanel", () => {
  it("shows Remove and Dismiss for paired-device alerts when removesHere is true and revokes the device on press", async () => {
    let removed = false;
    const requests: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(async (input) => {
        requests.push({ method: input.method, path: input.path, body: input.body });
        if (input.method === "GET" && input.path === "/api/new-device-alerts") {
          return Response.json({
            alerts: removed ? [] : [pairedAlert()],
            removesHere: true,
          });
        }
        if (input.method === "POST" && input.path === "/api/remote/devices/revoke") {
          removed = true;
          return Response.json({ receipt: { status: "ok" } });
        }
        return new Response("not found", { status: 404 });
      }),
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    act(() => {
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(NewDevicesPanel, {
            hostIds: [hostId],
            refreshKey: 0,
            transports: [transport],
            computerName: () => "Studio Mac",
          }),
        ),
      );
    });
    await flush();

    const removeButton = host.querySelector(`[data-testid="mobile-new-device-remove-${deviceId}"]`);
    expect(removeButton).not.toBeNull();
    expect(
      host.querySelector(`[data-testid="mobile-new-device-dismiss-${alertId}"]`),
    ).not.toBeNull();

    await act(async () => {
      removeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    expect(requests).toContainEqual({
      method: "POST",
      path: "/api/remote/devices/revoke",
      body: JSON.stringify({ deviceId }),
    });
  });

  it("hides Remove and Dismiss when removesHere is false", async () => {
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(async () =>
        Response.json({
          alerts: [pairedAlert()],
          removesHere: false,
        }),
      ),
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    act(() => {
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(NewDevicesPanel, {
            hostIds: [hostId],
            refreshKey: 0,
            transports: [transport],
            computerName: () => "Studio Mac",
          }),
        ),
      );
    });
    await flush();

    expect(host.textContent).toContain("Ada's laptop paired with Studio Mac");
    expect(host.querySelector(`[data-testid="mobile-new-device-remove-${deviceId}"]`)).toBeNull();
    expect(host.querySelector(`[data-testid="mobile-new-device-dismiss-${alertId}"]`)).toBeNull();
    const fingerprint = [...host.querySelectorAll("*")].find(
      (element) => element.textContent === "d".repeat(64),
    );
    expect(
      fingerprint instanceof HTMLElement ? window.getComputedStyle(fingerprint).fontFamily : "",
    ).toContain(fonts.mono);
  });
});
