import {
  decodeNewMemberAlert,
  decodeWindowId,
  PairedDeviceAlert,
  type NewMemberAlert,
} from "@octant/contracts";
import { Schema } from "effect";
import type { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { describe, expect, it } from "vitest";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { createPairedDeviceRouteSlot } from "../remote/pairedDeviceRouteSlot";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createNewDeviceAlertRouteHandler, NEW_DEVICE_ALERTS_PATH } from "./newDeviceAlertRoutes";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000801");

const tabletAlert: NewMemberAlert = decodeNewMemberAlert({
  alertId: "00000000-0000-4000-8000-000000000a01",
  memberId: "00000000-0000-4000-8000-000000000a02",
  name: "Tablet",
  role: "spoke",
  identityKeyFingerprint: "c".repeat(64),
  raisedAt: "2026-11-19T22:00:00.000Z",
  privateAddress: "100.101.102.106",
});

const phoneAlert: PairedDeviceAlert = Schema.decodeUnknownSync(PairedDeviceAlert)({
  alertId: "00000000-0000-4000-8000-000000000b01",
  deviceId: "00000000-0000-4000-8000-000000000b02",
  name: "Ada's phone",
  deviceKeyFingerprint: "d".repeat(64),
  raisedAt: "2026-11-19T22:05:00.000Z",
  privateAddress: "192.168.1.20",
});

function route(options?: {
  readonly dismissed?: Array<{ readonly alertId: string; readonly actor?: unknown }>;
  readonly paired?: boolean;
}) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  return createNewDeviceAlertRouteHandler({
    memberAlerts: () => [tabletAlert],
    ...(options?.paired === true ? { pairedAlerts: () => [phoneAlert] } : {}),
    dismissPaired: (alertId, actor) => {
      options?.dismissed?.push({ alertId, actor });
      return { status: "dismissed" };
    },
    windowAuthorityStore: store,
    now: () => 0,
  });
}

function fromDevice(input: {
  readonly deviceId?: string;
  readonly admittedBy?: "host-person" | "hub-roster";
  readonly accessLevel?: "full" | "approve-and-steer" | "read-only";
  readonly origin?: string;
  readonly dismiss?: string;
}) {
  const request =
    input.dismiss === undefined
      ? new Request(`http://127.0.0.1${NEW_DEVICE_ALERTS_PATH}`)
      : new Request(`http://127.0.0.1${NEW_DEVICE_ALERTS_PATH}/dismiss`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ alertId: input.dismiss }),
        });
  bindPrincipalRouteContext(request, {
    principal: createRemoteDevicePrincipal({
      hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
      deviceId: (input.deviceId ?? "22222222-2222-4222-8222-222222222222") as DeviceId,
      credentialGeneration: 1,
      origin: input.origin ?? "https://octant.example",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
      ...(input.admittedBy === undefined ? {} : { admittedBy: input.admittedBy }),
      ...(input.accessLevel === undefined ? {} : { accessLevel: input.accessLevel }),
    }),
    scopeId: decodeWindowId("22222222-2222-4222-8222-222222222222"),
  });
  return request;
}

describe("new-device alerts for every connected device", () => {
  it("shows a new device's name and private address to a window, which may remove it there", async () => {
    const response = await route()(
      new Request(`http://127.0.0.1${NEW_DEVICE_ALERTS_PATH}`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({
      alerts: [
        {
          kind: "hub-member",
          alertId: tabletAlert.alertId,
          name: "Tablet",
          role: "spoke",
          identityKeyFingerprint: "c".repeat(64),
          raisedAt: "2026-11-19T22:00:00.000Z",
          privateAddress: "100.101.102.106",
        },
      ],
      removesHere: true,
    });
  });

  it("marks removesHere true for a Full host-person paired device and false for restricted or hub-introduced devices", async () => {
    const full = await route()(fromDevice({ admittedBy: "host-person" }));
    expect(full?.status).toBe(200);
    const fullBody = await full?.json();
    expect(
      fullBody.alerts.map((alert: { name: string; privateAddress: string }) => [
        alert.name,
        alert.privateAddress,
      ]),
    ).toEqual([["Tablet", "100.101.102.106"]]);
    expect(fullBody.removesHere).toBe(true);

    for (const restricted of [
      { admittedBy: "hub-roster" as const },
      { admittedBy: "host-person" as const, accessLevel: "approve-and-steer" as const },
      { admittedBy: "host-person" as const, accessLevel: "read-only" as const },
      {},
    ]) {
      const response = await route()(fromDevice(restricted));
      expect(response?.status).toBe(200);
      const body = await response?.json();
      expect(body.removesHere).toBe(false);
    }
  });

  it("refuses an agent grant, which is no device", async () => {
    const response = await route()(fromDevice({ origin: AGENT_ACCESS_ORIGIN }));
    expect(response?.status).toBe(403);
    const dismiss = await route()(
      fromDevice({ origin: AGENT_ACCESS_ORIGIN, dismiss: String(phoneAlert.alertId) }),
    );
    expect(dismiss?.status).toBe(403);
  });

  it("tells every device about a phone that paired directly with this host, by name and private address", async () => {
    const response = await route({ paired: true })(fromDevice({ admittedBy: "hub-roster" }));
    const body = await response?.json();
    expect(body.alerts).toContainEqual({
      kind: "paired-device",
      ...JSON.parse(JSON.stringify(phoneAlert)),
    });
  });

  it("does not tell a phone that it is itself new, while every other device hears of it", async () => {
    const handler = route({ paired: true });
    const named = async (request: Request) => {
      const body = await (await handler(request))?.json();
      return body.alerts.map((alert: { readonly name: string }) => alert.name);
    };
    const itself = String(phoneAlert.deviceId);
    expect(await named(fromDevice({ admittedBy: "host-person", deviceId: itself }))).toEqual([
      "Tablet",
    ]);
    expect(await named(fromDevice({ admittedBy: "host-person" }))).toEqual([
      "Tablet",
      "Ada's phone",
    ]);
    const window = new Request(`http://127.0.0.1${NEW_DEVICE_ALERTS_PATH}`, {
      headers: { "x-octant-window-capability": capability },
    });
    expect(await named(window)).toEqual(["Tablet", "Ada's phone"]);
  });

  it("lets a local window or Full host-person paired device dismiss a paired-device alert, while refusing restricted, hub-introduced, and agent-grant devices", async () => {
    const dismissed: Array<{ readonly alertId: string; readonly actor?: unknown }> = [];
    const handler = route({ dismissed, paired: true });
    const fromWindow = await handler(
      new Request(`http://127.0.0.1${NEW_DEVICE_ALERTS_PATH}/dismiss`, {
        method: "POST",
        headers: { "x-octant-window-capability": capability, "content-type": "application/json" },
        body: JSON.stringify({ alertId: String(phoneAlert.alertId) }),
      }),
    );
    expect(fromWindow?.status).toBe(200);
    const fromFullPhone = await handler(
      fromDevice({ admittedBy: "host-person", dismiss: String(phoneAlert.alertId) }),
    );
    expect(fromFullPhone?.status).toBe(200);

    for (const restricted of [
      { admittedBy: "hub-roster" as const },
      { admittedBy: "host-person" as const, accessLevel: "approve-and-steer" as const },
      { admittedBy: "host-person" as const, accessLevel: "read-only" as const },
      { origin: AGENT_ACCESS_ORIGIN },
      {},
    ]) {
      const denied = await handler(
        fromDevice({ ...restricted, dismiss: String(phoneAlert.alertId) }),
      );
      expect(denied?.status).toBe(403);
    }

    expect(dismissed).toEqual([
      {
        alertId: String(phoneAlert.alertId),
        actor: expect.objectContaining({ kind: "local-user" }),
      },
      {
        alertId: String(phoneAlert.alertId),
        actor: {
          kind: "remote-device",
          actorId: "22222222-2222-4222-8222-222222222222",
          deviceId: "22222222-2222-4222-8222-222222222222",
        },
      },
    ]);
  });

  it("answers a hub guest through the paired-device chain the private listener dispatches to", async () => {
    const slot = createPairedDeviceRouteSlot();
    slot.bind([route()]);
    const response = await slot.routes(fromDevice({ admittedBy: "hub-roster" }));
    expect(response?.status).toBe(200);
    expect((await response?.json()).alerts).toHaveLength(1);
  });

  it("lets a renderer on another origin dismiss an alert by answering the browser's preflight", async () => {
    const origin = "http://localhost:5173";
    const preflight = await route()(
      new Request(`http://127.0.0.1${NEW_DEVICE_ALERTS_PATH}/dismiss`, {
        method: "OPTIONS",
        headers: { origin },
      }),
    );
    expect(preflight?.status).toBe(204);
    expect(preflight?.headers.get("access-control-allow-origin")).toBe(origin);
    expect(preflight?.headers.get("access-control-allow-methods")).toContain("POST");
    expect(preflight?.headers.get("access-control-allow-headers")).toContain("content-type");
  });
});
