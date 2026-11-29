import type { MobileRemoteTransport } from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";
import {
  dismissMobileNewDeviceAlert,
  readNewDevicesAcross,
  revokeMobilePairedDevice,
} from "./newDevices";

const studio = "11111111-1111-4111-8111-111111111111";
const laptop = "22222222-2222-4222-8222-222222222222";

function computer(hostId: string, answer: () => Response): MobileRemoteTransport {
  return { hostId, authenticatedFetch: vi.fn(async () => answer()) };
}

describe("the phone's list of new devices", () => {
  it("lists every computer's new devices, newest first, with each one's address", async () => {
    const reading = await readNewDevicesAcross({
      hostIds: [studio, laptop],
      transports: [
        computer(studio, () =>
          Response.json({
            alerts: [
              {
                kind: "paired-device",
                alertId: "00000000-0000-4000-8000-000000000b01",
                deviceId: "00000000-0000-4000-8000-000000000b02",
                name: "Ada's laptop",
                deviceKeyFingerprint: "d".repeat(64),
                raisedAt: "2026-11-20T08:05:00.000Z",
                privateAddress: "192.168.1.20",
              },
            ],
            removesHere: false,
          }),
        ),
        computer(laptop, () =>
          Response.json({
            alerts: [
              {
                kind: "hub-member",
                alertId: "00000000-0000-4000-8000-000000000a01",
                name: "Tablet",
                role: "spoke",
                identityKeyFingerprint: "c".repeat(64),
                raisedAt: "2026-11-20T08:00:00.000Z",
              },
            ],
            removesHere: false,
          }),
        ),
      ],
      computerName: (hostId) => (hostId === studio ? "Studio Mac" : "Laptop"),
    });
    expect(reading.rows.map((row) => [row.title, row.detail])).toEqual([
      ["Ada's laptop paired with Studio Mac", "192.168.1.20 · paired device"],
      ["Tablet joined the hub, seen by Laptop", "spoke"],
    ]);
    expect(reading.unanswered).toEqual([]);
  });

  it("names a computer that did not answer instead of reading it as having none", async () => {
    const reading = await readNewDevicesAcross({
      hostIds: [studio],
      transports: [computer(studio, () => new Response("no", { status: 503 }))],
      computerName: () => "Studio Mac",
    });
    expect(reading).toEqual({ rows: [], unanswered: ["Studio Mac"] });
  });

  it("names a paired computer with no connection instead of leaving it out", async () => {
    const reading = await readNewDevicesAcross({
      hostIds: [studio, laptop],
      transports: [computer(studio, () => Response.json({ alerts: [], removesHere: false }))],
      computerName: (hostId) => (hostId === studio ? "Studio Mac" : "Laptop"),
    });
    expect(reading).toEqual({ rows: [], unanswered: ["Laptop"] });
  });

  it("marks paired-device alerts removable only when the host sets removesHere true, and revokes or dismisses over the host transport", async () => {
    const deviceId = "00000000-0000-4000-8000-000000000b02";
    const alertId = "00000000-0000-4000-8000-000000000b01";
    const reading = await readNewDevicesAcross({
      hostIds: [studio],
      transports: [
        computer(studio, () =>
          Response.json({
            alerts: [
              {
                kind: "paired-device",
                alertId,
                deviceId,
                name: "Ada's laptop",
                deviceKeyFingerprint: "d".repeat(64),
                raisedAt: "2026-11-20T08:05:00.000Z",
              },
              {
                kind: "hub-member",
                alertId: "00000000-0000-4000-8000-000000000a01",
                name: "Tablet",
                role: "spoke",
                identityKeyFingerprint: "c".repeat(64),
                raisedAt: "2026-11-20T08:00:00.000Z",
              },
            ],
            removesHere: true,
          }),
        ),
      ],
      computerName: () => "Studio Mac",
    });
    expect(reading.rows.map((row) => [row.kind, row.removesHere, row.deviceId])).toEqual([
      ["paired-device", true, deviceId],
      ["hub-member", false, undefined],
    ]);

    const calls: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [];
    const transport: MobileRemoteTransport = {
      hostId: studio,
      authenticatedFetch: vi.fn(async (input) => {
        calls.push({ method: input.method, path: input.path, body: input.body });
        return Response.json({ ok: true }, { status: 200 });
      }),
    };
    expect(await revokeMobilePairedDevice({ transport, deviceId })).toEqual({ status: "ok" });
    expect(await dismissMobileNewDeviceAlert({ transport, alertId })).toEqual({ status: "ok" });
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/remote/devices/revoke",
        body: JSON.stringify({ deviceId }),
      },
      {
        method: "POST",
        path: "/api/new-device-alerts/dismiss",
        body: JSON.stringify({ alertId }),
      },
    ]);

    const refusedTransport = computer(studio, () => new Response("denied", { status: 403 }));
    expect(await revokeMobilePairedDevice({ transport: refusedTransport, deviceId })).toMatchObject(
      { status: "refused" },
    );
  });
});
