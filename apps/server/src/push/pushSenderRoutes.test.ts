// The desktop-only routes that list receiving devices, stop one, and send a
// test notification. A paired device never reaches them: they need the desktop
// bridge secret and a window capability, and refuse any browser origin.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { Schema } from "effect";
import { DeviceId, decodeUtcTimestamp, decodeWindowId } from "@octant/contracts";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createPushSenderRouteHandler, PUSH_SENDER_ROUTES } from "./pushSenderRoutes";
import { PushSenderService, type PushSenderServiceOptions } from "./pushSenderService";

const windowId = decodeWindowId("33333333-3333-4333-8333-333333333333");
const capability = "A".repeat(43);
const secret = "desktop-secret";
const phone = "22222222-2222-4222-8222-222222222222";

function setup(options: Pick<PushSenderServiceOptions, "servicePlatforms"> = {}) {
  const calls: string[] = [];
  const authority = new WindowAuthorityStore();
  authority.register({ windowId, capability, now: Date.now() });
  const dataDirectory = mkdtempSync(join(tmpdir(), "octant-routes-"));
  onTestFinished(() => rmSync(dataDirectory, { recursive: true, force: true }));
  mkdirSync(join(dataDirectory, "remote"));
  writeFileSync(join(dataDirectory, "remote", "push-pilot-required"), "", { mode: 0o600 });
  writeFileSync(
    join(dataDirectory, "remote", "push-audience.json"),
    JSON.stringify({ mode: "pilot", deviceIds: [phone] }),
    { mode: 0o600 },
  );
  const handle = createPushSenderRouteHandler({
    desktopBridgeSecret: secret,
    windowAuthorityStore: authority,
    pushSender: new PushSenderService({ dataDirectory, credentials: undefined, ...options }),
    receivingDevices: () => ({
      list: () => ({
        devices: [
          {
            deviceId: Schema.decodeUnknownSync(DeviceId)(phone),
            label: "Ada's phone",
            platform: "ios",
            lastOutcome: "failed",
            lastFailureCategory: "apns-wrong-environment",
            lastAt: decodeUtcTimestamp("2026-12-13T08:00:00.000Z"),
          },
        ],
      }),
      stop: (deviceId) => {
        calls.push(`stop ${deviceId}`);
        return { result: "cleared" };
      },
      test: async (deviceId) => {
        calls.push(`test ${deviceId}`);
        return { outcome: "failed", failureCategory: "apns-wrong-topic" };
      },
    }),
  });
  return { handle, calls };
}

const headers = (extra: Record<string, string> = {}) => ({
  "x-octant-desktop-secret": secret,
  "x-octant-window-capability": capability,
  "content-type": "application/json",
  ...extra,
});
const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
  new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: headers(extra),
    body: JSON.stringify(body),
  });

describe("desktop routes for receiving devices", () => {
  it("reports only local readiness counts and denies tests outside the pilot", async () => {
    const { handle, calls } = setup();
    const request = new Request(`http://127.0.0.1${PUSH_SENDER_ROUTES.status}`, {
      headers: headers(),
    });
    const answer = await handle(request);
    expect(await answer?.json()).toEqual({
      pushSender: {
        enabled: false,
        route: "own-key",
        environment: "production",
        ios: "not-stored",
        android: "not-stored",
      },
      readiness: {
        audience: "pilot",
        pilotRequired: true,
        pilotSize: 1,
        registrations: { ios: 1, android: 0, lastFailed: 1 },
      },
    });
    expect((await handle(post(PUSH_SENDER_ROUTES.test, { deviceId: windowId })))?.status).toBe(403);
    expect(calls).toEqual([]);
  });
  it("lists each receiving device with its last result for a local window", async () => {
    const { handle } = setup();
    const answer = await handle(
      new Request(`http://127.0.0.1${PUSH_SENDER_ROUTES.deliveries}`, { headers: headers() }),
    );
    expect(answer?.status).toBe(200);
    expect(await answer?.json()).toMatchObject({
      devices: [{ deviceId: phone, lastFailureCategory: "apns-wrong-environment" }],
    });
  });

  it("chooses the way out for a local window, and refuses an address with no service behind it", async () => {
    const service = "https://connect.example";
    const { handle } = setup({
      servicePlatforms: async (address) =>
        address === service ? { ios: true, android: false } : undefined,
    });
    const choose = async (body: unknown) => {
      const answer = await handle(post(PUSH_SENDER_ROUTES.route, body));
      return { status: answer?.status, body: (await answer?.json()) as unknown };
    };
    expect(await choose({ route: "service", address: service })).toEqual({
      status: 200,
      body: { status: "changed" },
    });
    const read = await handle(
      new Request(`http://127.0.0.1${PUSH_SENDER_ROUTES.status}`, { headers: headers() }),
    );
    expect(await read?.json()).toMatchObject({ pushSender: { route: "service", service } });
    expect(await choose({ route: "service", address: "https://nobody.example" })).toEqual({
      status: 503,
      body: { status: "refused", reason: "service-unreachable" },
    });
    expect(await choose({ route: "service" })).toEqual({
      status: 409,
      body: { status: "refused", reason: "no-service" },
    });
    for (const address of ["http://connect.example", "https://connect.example/path", "connect"]) {
      expect((await choose({ route: "service", address })).status).toBe(400);
    }
    const unsigned = new Request(`http://127.0.0.1${PUSH_SENDER_ROUTES.route}`, {
      method: "POST",
      headers: { "x-octant-desktop-secret": secret },
      body: JSON.stringify({ route: "own-key" }),
    });
    expect((await handle(unsigned))?.status).toBe(401);
  });

  it("refuses a request without the window's capability or from a browser origin", async () => {
    const { handle, calls } = setup();
    const withoutCapability = new Request(`http://127.0.0.1${PUSH_SENDER_ROUTES.deliveries}`, {
      headers: { "x-octant-desktop-secret": secret },
    });
    expect((await handle(withoutCapability))?.status).toBe(401);
    const fromBrowser = new Request(`http://127.0.0.1${PUSH_SENDER_ROUTES.deliveries}`, {
      headers: headers({ origin: "https://octant.local:4443" }),
    });
    expect((await handle(fromBrowser))?.status).toBe(403);
    const wrongSecret = post(
      PUSH_SENDER_ROUTES.stopDevice,
      { deviceId: phone },
      {
        "x-octant-desktop-secret": "guess",
      },
    );
    expect((await handle(wrongSecret))?.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("stops one device's notifications and sends one device a test, naming why it failed", async () => {
    const { handle, calls } = setup();
    const stopped = await handle(post(PUSH_SENDER_ROUTES.stopDevice, { deviceId: phone }));
    expect(await stopped?.json()).toEqual({ result: "cleared" });
    const tested = await handle(post(PUSH_SENDER_ROUTES.test, { deviceId: phone }));
    expect(await tested?.json()).toEqual({
      outcome: "failed",
      failureCategory: "apns-wrong-topic",
    });
    expect(calls).toEqual([`stop ${phone}`, `test ${phone}`]);
    expect((await handle(post(PUSH_SENDER_ROUTES.test, { deviceId: "" })))?.status).toBe(400);
  });
});
