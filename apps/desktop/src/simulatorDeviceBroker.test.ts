import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SimulatorDeviceInput } from "@octant/contracts/simulator-device";
import {
  startSimulatorDeviceBroker,
  createSimulatorInputDelivery,
  createSimulatorScreenStream,
  simulatorDeviceBrokerHandler,
} from "./simulatorDeviceBroker";
import type {
  DeviceHelperReply,
  DeviceHelperRequest,
  DeviceViewer,
  DeviceWatch,
  SimulatorDeviceHelpers,
} from "./simulatorDeviceHelper";

const token = "a".repeat(43);
const udid = "7E29846E-F920-438E-8AB2-930C1A0F7FB7";

function helpers(answer: (request: DeviceHelperRequest) => DeviceHelperReply) {
  const send = vi.fn(
    async (
      _simulatorId: string,
      request: DeviceHelperRequest,
      _timeoutMs: number,
      _signal?: AbortSignal,
    ) => answer(request),
  );
  const fake: SimulatorDeviceHelpers = {
    send,
    watch: vi.fn(async (): Promise<DeviceWatch> => ({
      status: "unavailable",
      message: "not under test",
    })),
    busy: () => false,
    dispose: vi.fn(async () => ({ status: "stopped" }) as const),
  };
  return { fake, send };
}

function request(body: unknown, headers: HeadersInit = {}) {
  return new Request("http://127.0.0.1/v1/simulator-device", {
    method: "POST",
    headers: { "x-octant-simulator-device-token": token, ...headers },
    body: JSON.stringify(body),
  });
}

describe("Simulator input delivery", () => {
  it("turns a point on a capture into a fraction of the screen the helper reports", async () => {
    const { fake, send } = helpers((sent) =>
      sent.op === "hello"
        ? { status: "delivered", screen: { width: 1206, height: 2622 } }
        : { status: "delivered" },
    );
    const deliver = createSimulatorInputDelivery(fake);

    await expect(
      deliver({ kind: "tap", udid, budgetMs: 30_000, point: { x: 603, y: 1311 } }),
    ).resolves.toEqual({ kind: "delivered" });
    await deliver({ kind: "tap", udid, budgetMs: 30_000, point: { x: 0, y: 2622 } });

    // The screen is asked for once per Simulator, not once per tap.
    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([
      { op: "hello" },
      { op: "tap", x: 0.5, y: 0.5 },
      { op: "tap", x: 0, y: 1 },
    ]);
  });

  it("gives a first tap one deadline, not a fresh one for each step", async () => {
    let clock = 0;
    const { fake, send } = helpers((sent) => {
      // Asking a cold Simulator service for the screen takes most of the budget.
      if (sent.op === "hello") {
        clock += 20_000;
        return { status: "delivered", screen: { width: 1206, height: 2622 } };
      }
      return { status: "delivered" };
    });
    const deliver = createSimulatorInputDelivery(fake, { now: () => clock });

    await deliver({ kind: "tap", udid, budgetMs: 30_000, point: { x: 10, y: 10 } });

    expect(send.mock.calls.map(([, sent, timeoutMs]) => [sent.op, timeoutMs])).toEqual([
      ["hello", 28_000],
      ["tap", 8_000],
    ]);
  });

  it("does not tap at all once the deadline has passed while it was getting ready", async () => {
    let clock = 0;
    const { fake, send } = helpers((sent) => {
      if (sent.op === "hello") clock += 29_000;
      return { status: "delivered", screen: { width: 1206, height: 2622 } };
    });
    const deliver = createSimulatorInputDelivery(fake, { now: () => clock });

    await expect(
      deliver({ kind: "tap", udid, budgetMs: 30_000, point: { x: 10, y: 10 } }),
    ).resolves.toMatchObject({ kind: "unavailable", reason: "deadline-passed" });
    expect(send.mock.calls.map(([, sent]) => sent.op)).toEqual(["hello"]);
  });

  it("refuses a point that is not on the screen instead of tapping its edge", async () => {
    const { fake, send } = helpers(() => ({
      status: "delivered",
      screen: { width: 1206, height: 2622 },
    }));
    const deliver = createSimulatorInputDelivery(fake);

    await expect(
      deliver({ kind: "tap", udid, budgetMs: 30_000, point: { x: 1300, y: 10 } }),
    ).resolves.toMatchObject({ kind: "refused", reason: "point-off-screen" });
    expect(send.mock.calls.map(([, sent]) => sent.op)).toEqual(["hello"]);
  });

  it("sends a swipe as two fractions of the screen and refuses one that leaves it", async () => {
    const { fake, send } = helpers((sent) =>
      sent.op === "hello"
        ? { status: "delivered", screen: { width: 1206, height: 2622 } }
        : { status: "delivered" },
    );
    const deliver = createSimulatorInputDelivery(fake);

    await expect(
      deliver({
        kind: "swipe",
        udid,
        budgetMs: 30_000,
        from: { x: 603, y: 2_622 },
        to: { x: 603, y: 1_311 },
        durationMs: 250,
      }),
    ).resolves.toEqual({ kind: "delivered" });
    await expect(
      deliver({
        kind: "swipe",
        udid,
        budgetMs: 30_000,
        from: { x: 603, y: 100 },
        to: { x: 3_000, y: 100 },
        durationMs: 250,
      }),
    ).resolves.toMatchObject({ kind: "refused", reason: "point-off-screen" });

    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([
      { op: "hello" },
      { op: "swipe", fromX: 0.5, fromY: 1, toX: 0.5, toY: 0.5, durationMs: 250 },
    ]);
  });

  it("holds a long press for its whole time and pinches around the point it is given", async () => {
    const { fake, send } = helpers((sent) =>
      sent.op === "hello"
        ? { status: "delivered", screen: { width: 1200, height: 2600 } }
        : { status: "delivered" },
    );
    const deliver = createSimulatorInputDelivery(fake);

    await expect(
      deliver({
        kind: "long-press",
        udid,
        budgetMs: 30_000,
        point: { x: 600, y: 650 },
        holdMs: 800,
      }),
    ).resolves.toEqual({ kind: "delivered" });
    await expect(
      deliver({
        kind: "pinch",
        udid,
        budgetMs: 30_000,
        center: { x: 600, y: 1300 },
        scale: 2,
        durationMs: 400,
      }),
    ).resolves.toEqual({ kind: "delivered" });

    const [, hold, pinch] = send.mock.calls.map(([, sent]) => sent);
    expect(hold).toEqual({ op: "tap", x: 0.5, y: 0.25, holdMs: 800 });
    expect(pinch).toMatchObject({ op: "pinch", durationMs: 400 });
    if (pinch?.op !== "pinch") throw new Error("The second input is the pinch.");
    expect((pinch.first.to.y + pinch.second.to.y) / 2).toBeCloseTo(0.5);
    expect(pinch.first.to.x).toBeCloseTo(0.5);
  });

  // One spot on the glass, 120 px from the capture's nearest side and 520 px
  // from the other, as it is found from each way of holding the device.
  it.each([
    ["portrait", { x: 120, y: 520 }, { x: 0.1, y: 0.2 }],
    ["upside-down", { x: 120, y: 520 }, { x: 0.9, y: 0.8 }],
    ["landscape-left", { x: 520, y: 120 }, { x: 0.1, y: 0.8 }],
    ["landscape-right", { x: 520, y: 120 }, { x: 0.9, y: 0.2 }],
  ] as const)(
    "turns a point on a capture the way the device sits: %s",
    async (facing, point, pressed) => {
      const { fake, send } = helpers((sent) => {
        if (sent.op === "hello") {
          return { status: "delivered", screen: { width: 1200, height: 2600 } };
        }
        return sent.op === "facing" ? { status: "delivered", facing } : { status: "delivered" };
      });
      const deliver = createSimulatorInputDelivery(fake);
      const upright = { udid, budgetMs: 30_000, upright: true } as const;

      await expect(deliver({ kind: "tap", ...upright, point })).resolves.toEqual({
        kind: "delivered",
      });
      await deliver({ kind: "swipe", ...upright, from: point, to: point, durationMs: 250 });
      await deliver({ kind: "pinch", ...upright, center: point, scale: 2, durationMs: 400 });

      const sent = send.mock.calls.map(([, request]) => request);
      const tap = sent.find((request) => request.op === "tap");
      const swipe = sent.find((request) => request.op === "swipe");
      const pinch = sent.find((request) => request.op === "pinch");
      if (tap?.op !== "tap" || swipe?.op !== "swipe" || pinch?.op !== "pinch") {
        throw new Error("All three gestures reach the helper.");
      }
      expect(tap.x).toBeCloseTo(pressed.x);
      expect(tap.y).toBeCloseTo(pressed.y);
      expect(swipe.fromX).toBeCloseTo(pressed.x);
      expect(swipe.toY).toBeCloseTo(pressed.y);
      expect((pinch.first.to.x + pinch.second.to.x) / 2).toBeCloseTo(pressed.x);
      expect((pinch.first.to.y + pinch.second.to.y) / 2).toBeCloseTo(pressed.y);
    },
  );

  it("measures a point on a turned capture against the turned screen, and asks which way each time", async () => {
    let facing: "portrait" | "landscape-left" = "landscape-left";
    const { fake, send } = helpers((sent) => {
      if (sent.op === "hello") {
        return { status: "delivered", screen: { width: 1200, height: 2600 } };
      }
      return sent.op === "facing" ? { status: "delivered", facing } : { status: "delivered" };
    });
    const deliver = createSimulatorInputDelivery(fake);
    const tap = (x: number, y: number) =>
      deliver({ kind: "tap", udid, budgetMs: 30_000, upright: true, point: { x, y } });

    await expect(tap(2_500, 100)).resolves.toEqual({ kind: "delivered" });
    await expect(tap(100, 2_500)).resolves.toMatchObject({
      reason: "point-off-screen",
      message: "The point is outside the 2600×1200 screen.",
    });
    facing = "portrait";
    await expect(tap(100, 2_500)).resolves.toEqual({ kind: "delivered" });
    expect(send.mock.calls.filter(([, sent]) => sent.op === "tap")).toHaveLength(2);
  });

  it("sends nothing when no one can say which way the screen faces", async () => {
    const { fake, send } = helpers((sent) => {
      if (sent.op === "hello") {
        return { status: "delivered", screen: { width: 1200, height: 2600 } };
      }
      return sent.op === "facing"
        ? { status: "unavailable", message: "The Simulator's orientation could not be read." }
        : { status: "delivered" };
    });
    await expect(
      createSimulatorInputDelivery(fake)({
        kind: "tap",
        udid,
        budgetMs: 30_000,
        upright: true,
        point: { x: 10, y: 10 },
      }),
    ).resolves.toMatchObject({ kind: "unavailable" });
    expect(send.mock.calls.map(([, sent]) => sent.op)).toEqual(["hello", "facing"]);
  });

  it("refuses a pinch with no room for two fingers instead of zooming by some other amount", async () => {
    const { fake, send } = helpers(() => ({
      status: "delivered",
      screen: { width: 1200, height: 2600 },
    }));
    const deliver = createSimulatorInputDelivery(fake);
    const pinch = { kind: "pinch", udid, budgetMs: 30_000, scale: 2, durationMs: 400 } as const;

    await expect(deliver({ ...pinch, center: { x: 5, y: 5 } })).resolves.toMatchObject({
      kind: "refused",
      reason: "no-room-to-pinch",
    });
    await expect(deliver({ ...pinch, center: { x: 1300, y: 5 } })).resolves.toMatchObject({
      kind: "refused",
      reason: "point-off-screen",
    });
    expect(send.mock.calls.map(([, sent]) => sent.op)).toEqual(["hello"]);
  });

  it("does not start a long press or a pinch that the deadline would cut off part-way", async () => {
    let clock = 0;
    const { fake, send } = helpers((sent) => {
      if (sent.op === "hello") clock += 25_000;
      return { status: "delivered", screen: { width: 1200, height: 2600 } };
    });
    const deliver = createSimulatorInputDelivery(fake, { now: () => clock });

    await expect(
      deliver({
        kind: "long-press",
        udid,
        budgetMs: 30_000,
        point: { x: 600, y: 650 },
        holdMs: 3_000,
      }),
    ).resolves.toMatchObject({ kind: "unavailable", reason: "deadline-passed" });
    expect(send.mock.calls.map(([, sent]) => sent.op)).toEqual(["hello"]);
  });

  it("measures a tap by the screen that is lit after a fold", async () => {
    let screen = { width: 1000, height: 2000 };
    const { fake, send } = helpers((sent) => {
      if (sent.op !== "fold") return { status: "delivered", screen };
      screen = { width: 2000, height: 4000 };
      return { status: "delivered", foldDegrees: 180 };
    });
    const deliver = createSimulatorInputDelivery(fake);
    const tap = { kind: "tap", udid, budgetMs: 30_000, point: { x: 500, y: 1000 } } as const;

    await deliver(tap);
    await expect(deliver({ kind: "fold", udid, budgetMs: 30_000, degrees: 180 })).resolves.toEqual({
      kind: "delivered",
      foldDegrees: 180,
    });
    await deliver(tap);

    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([
      { op: "hello" },
      { op: "tap", x: 0.5, y: 0.5 },
      { op: "fold", degrees: 180 },
      { op: "hello" },
      { op: "tap", x: 0.25, y: 0.25 },
    ]);
  });

  it("asks for the screen each time while a device may light another one on its own", async () => {
    const { fake, send } = helpers((sent) =>
      sent.op === "hello"
        ? { status: "delivered", screen: { width: 1000, height: 2000 }, screenMayChange: true }
        : { status: "delivered" },
    );
    const deliver = createSimulatorInputDelivery(fake);
    const tap = { kind: "tap", udid, budgetMs: 30_000, point: { x: 500, y: 1000 } } as const;

    await deliver(tap);
    await deliver(tap);

    expect(send.mock.calls.map(([, sent]) => sent.op)).toEqual(["hello", "tap", "hello", "tap"]);
  });

  it("reads the hinge without the screen, and says when text went in as a paste", async () => {
    const { fake, send } = helpers((sent) =>
      sent.op === "read-fold"
        ? { status: "delivered", foldDegrees: 130 }
        : { status: "delivered", pasted: true },
    );
    const deliver = createSimulatorInputDelivery(fake);

    await expect(deliver({ kind: "read-fold", udid, budgetMs: 30_000 })).resolves.toEqual({
      kind: "delivered",
      foldDegrees: 130,
    });
    await expect(
      deliver({ kind: "type-text", udid, budgetMs: 30_000, text: "a.b" }),
    ).resolves.toEqual({ kind: "delivered", pasted: true });
    expect(send.mock.calls.map(([, sent]) => sent.op)).toEqual(["read-fold", "text"]);
  });

  it("does not start a swipe that the deadline would cut off part-way", async () => {
    let clock = 0;
    const { fake, send } = helpers((sent) => {
      // Finding the screen leaves three seconds; the swipe itself takes five.
      if (sent.op === "hello") clock += 25_000;
      return { status: "delivered", screen: { width: 1206, height: 2622 } };
    });
    const deliver = createSimulatorInputDelivery(fake, { now: () => clock });

    await expect(
      deliver({
        kind: "swipe",
        udid,
        budgetMs: 30_000,
        from: { x: 603, y: 2_000 },
        to: { x: 603, y: 500 },
        durationMs: 5_000,
      }),
    ).resolves.toMatchObject({ kind: "unavailable", reason: "deadline-passed" });
    expect(send.mock.calls.map(([, sent]) => sent.op)).toEqual(["hello"]);
  });

  it("presses Home and Lock as hardware buttons and every other name as a key", async () => {
    const { fake, send } = helpers(() => ({ status: "delivered" }));
    const deliver = createSimulatorInputDelivery(fake);

    await deliver({ kind: "key-press", udid, budgetMs: 30_000, key: "Home" });
    await deliver({ kind: "key-press", udid, budgetMs: 30_000, key: "return" });
    await deliver({ kind: "type-text", udid, budgetMs: 30_000, text: "Octant 42" });

    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([
      { op: "button", button: "home" },
      { op: "key", key: "return" },
      { op: "text", text: "Octant 42" },
    ]);
  });

  it("presses Volume up and down as hardware buttons", async () => {
    const { fake, send } = helpers(() => ({ status: "delivered" }));
    const deliver = createSimulatorInputDelivery(fake);

    await deliver({ kind: "key-press", udid, budgetMs: 30_000, key: "volume-up" });
    await deliver({ kind: "key-press", udid, budgetMs: 30_000, key: "Volume-Down" });

    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([
      { op: "button", button: "volume-up" },
      { op: "button", button: "volume-down" },
    ]);
  });

  it("asks the helpers to repair input without first looking up the screen", async () => {
    const { fake, send } = helpers(() => ({ status: "delivered" }));

    await expect(
      createSimulatorInputDelivery(fake)({ kind: "repair-input", udid, budgetMs: 30_000 }),
    ).resolves.toEqual({ kind: "delivered" });

    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([{ op: "repair-input" }]);
  });

  it("asks the helpers to rotate to the named orientation without first looking up the screen", async () => {
    const { fake, send } = helpers(() => ({ status: "delivered" }));

    await expect(
      createSimulatorInputDelivery(fake)({
        kind: "rotate",
        udid,
        budgetMs: 30_000,
        orientation: "landscape",
      }),
    ).resolves.toEqual({ kind: "delivered" });

    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([
      { op: "rotate", orientation: "landscape" },
    ]);
  });

  it("asks the helpers only for the real orientation when it is read", async () => {
    const { fake, send } = helpers(() => ({ status: "delivered", orientation: "portrait" }));

    await expect(
      createSimulatorInputDelivery(fake)({ kind: "read-orientation", udid, budgetMs: 30_000 }),
    ).resolves.toEqual({ kind: "delivered", orientation: "portrait" });

    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([{ op: "orientation" }]);
  });

  it("asks the helpers for describe-ui directly without looking up the screen and returns the elements", async () => {
    const ui = {
      elements: [
        {
          role: "Button",
          identifier: "sign-in",
          label: "Sign in",
          title: "",
          value: "",
          enabled: true,
          frame: { x: 48, y: 880, width: 1110, height: 156 },
          center: { x: 603, y: 958 },
        },
      ],
      total: 1,
      truncated: false,
    };
    const { fake, send } = helpers(() => ({ status: "delivered", ui }));

    await expect(
      createSimulatorInputDelivery(fake)({ kind: "describe-ui", udid, budgetMs: 30_000 }),
    ).resolves.toEqual({ kind: "delivered", ui });

    await createSimulatorInputDelivery(fake)({
      kind: "describe-ui",
      udid,
      budgetMs: 4_000,
      feedback: true,
    });
    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([
      { op: "describe-ui", timeoutMs: 15_000 },
      { op: "describe-ui", timeoutMs: 2_000, feedback: true },
    ]);
  });

  it("passes on which way the Simulator sits after a rotation", async () => {
    const { fake } = helpers(() => ({ status: "delivered", orientation: "landscape" }));

    await expect(
      createSimulatorInputDelivery(fake)({ kind: "rotate", udid, budgetMs: 30_000 }),
    ).resolves.toEqual({ kind: "delivered", orientation: "landscape" });
  });

  it("asks the helper for the screen again after a rotation, since its size turned", async () => {
    const screens = [
      { width: 1206, height: 2622 },
      { width: 2622, height: 1206 },
    ];
    const { fake, send } = helpers((sent) =>
      sent.op === "hello"
        ? { status: "delivered", screen: screens.shift()! }
        : { status: "delivered" },
    );
    const deliver = createSimulatorInputDelivery(fake);
    await deliver({ kind: "tap", udid, budgetMs: 30_000, point: { x: 100, y: 100 } });
    await deliver({ kind: "rotate", udid, budgetMs: 30_000, orientation: "landscape" });
    await deliver({ kind: "tap", udid, budgetMs: 30_000, point: { x: 2_000, y: 100 } });

    const taps = send.mock.calls.map(([, sent]) => sent).filter((sent) => sent.op === "tap");
    expect(taps).toHaveLength(2);
    expect(taps[1]).toMatchObject({ x: 2_000 / 2_622 });
  });

  it("answers inside the action's deadline so the server hears the helper's own reason", async () => {
    const { fake, send } = helpers(() => ({ status: "delivered" }));
    await createSimulatorInputDelivery(fake)({
      kind: "key-press",
      udid,
      budgetMs: 30_000,
      key: "return",
    });
    expect(send.mock.calls[0]?.[2]).toBe(28_000);
  });

  it("refuses a deadline too short to answer inside, rather than taking longer than it was given", async () => {
    const { fake, send } = helpers(() => ({ status: "delivered" }));

    await expect(
      createSimulatorInputDelivery(fake)({ kind: "key-press", udid, budgetMs: 1_500, key: "home" }),
    ).resolves.toMatchObject({ kind: "unavailable", reason: "deadline-too-short" });
    expect(send).not.toHaveBeenCalled();
  });

  it("hands the caller's cancel to every step it asks of the helper", async () => {
    const { fake, send } = helpers((sent) =>
      sent.op === "hello"
        ? { status: "delivered", screen: { width: 1206, height: 2622 } }
        : { status: "delivered" },
    );
    const cancelled = new AbortController();

    await createSimulatorInputDelivery(fake)(
      { kind: "tap", udid, budgetMs: 30_000, point: { x: 10, y: 10 } },
      cancelled.signal,
    );

    expect(send.mock.calls.map((call) => call[3])).toEqual([cancelled.signal, cancelled.signal]);
  });

  it("tells a helper's refusal from a helper that never answered", async () => {
    const refusing = helpers(() => ({
      status: "refused",
      code: "not-booted",
      message: "the Simulator is Shutdown",
    }));
    await expect(
      createSimulatorInputDelivery(refusing.fake)({
        kind: "type-text",
        udid,
        budgetMs: 30_000,
        text: "a",
      }),
    ).resolves.toEqual({
      kind: "refused",
      reason: "not-booted",
      message: "the Simulator is Shutdown",
    });
    const silent = helpers(() => ({
      status: "unavailable",
      message: "The device helper did not answer in time.",
    }));
    await expect(
      createSimulatorInputDelivery(silent.fake)({
        kind: "type-text",
        udid,
        budgetMs: 30_000,
        text: "a",
      }),
    ).resolves.toMatchObject({ kind: "unavailable", reason: "helper-unavailable" });
  });
});

describe("private Simulator device broker", () => {
  it("refuses browser, remote, unauthenticated and malformed calls before any input", async () => {
    const deliver = vi.fn(async (_input: SimulatorDeviceInput) => ({ kind: "delivered" as const }));
    const handle = simulatorDeviceBrokerHandler(deliver, token);
    const input = { kind: "key-press", udid, budgetMs: 30_000, key: "home" };

    expect((await handle(request({ input }), "10.0.0.8")).status).toBe(401);
    expect((await handle(request({ input }, { origin: "https://example.test" }))).status).toBe(401);
    expect(
      (await handle(request({ input }, { "x-octant-simulator-device-token": "b".repeat(43) })))
        .status,
    ).toBe(401);
    expect((await handle(request({ input: { ...input, udid: "--set /tmp" } }))).status).toBe(400);
    expect((await handle(request({ nothing: true }))).status).toBe(400);
    expect(
      (
        await handle(
          new Request("http://127.0.0.1/v1/simulator-device?x=1", {
            method: "POST",
            headers: { "x-octant-simulator-device-token": token },
            body: JSON.stringify({ input }),
          }),
        )
      ).status,
    ).toBe(400);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("delivers a well-formed input from the desktop's own server and returns the result", async () => {
    const deliver = vi.fn(async (_input: SimulatorDeviceInput) => ({ kind: "delivered" as const }));
    const handle = simulatorDeviceBrokerHandler(deliver, token);

    const response = await handle(
      request({ input: { kind: "key-press", udid, budgetMs: 30_000, key: "home" } }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ kind: "delivered" });
    expect(deliver).toHaveBeenCalledWith(
      { kind: "key-press", udid, budgetMs: 30_000, key: "home" },
      expect.any(AbortSignal),
    );
  });
});

describe("the Simulator screen stream", () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      ),
    );
  });

  async function serve(fake: SimulatorDeviceHelpers) {
    const stream = createSimulatorScreenStream(fake);
    const server = createServer((incoming, outgoing) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        void stream(JSON.parse(Buffer.concat(chunks).toString("utf8")), outgoing);
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  }

  function watchable() {
    let viewer: DeviceViewer | undefined;
    const stop = vi.fn();
    const { fake } = helpers(() => ({
      status: "delivered",
      screen: { width: 1206, height: 2622 },
    }));
    const watching: SimulatorDeviceHelpers = {
      ...fake,
      watch: vi.fn(async (_udid, _options, next): Promise<DeviceWatch> => {
        viewer = next;
        // The helper's first frame arrives before the answer's headers exist.
        next.onFrame(Uint8Array.from([0xff, 0xd8, 0x01, 0xff, 0xd9]));
        return { status: "watching", stop };
      }),
    };
    return { watching, stop, frame: (bytes: number[]) => viewer?.onFrame(Uint8Array.from(bytes)) };
  }

  const watch = { udid, maxHeight: 1_100, quality: 0.7, framesPerSecond: 30 };

  async function readBytes(reader: ReadableStreamDefaultReader<Uint8Array>, count: number) {
    let bytes = Buffer.alloc(0);
    while (bytes.length < count) {
      const next = await reader.read();
      if (next.done) break;
      bytes = Buffer.concat([bytes, next.value]);
    }
    return [...bytes];
  }

  it("names the screen's size, sends the first screen at once, then each frame behind its length", async () => {
    const { watching, frame } = watchable();
    const url = await serve(watching);
    const abort = new AbortController();

    const response = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ watch }),
      signal: abort.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-octant-simulator-screen")).toBe("1206x2622");
    const reader = response.body!.getReader();
    expect(await readBytes(reader, 9)).toEqual([0, 0, 0, 5, 0xff, 0xd8, 0x01, 0xff, 0xd9]);

    frame([0xff, 0xd8, 0x02, 0x03, 0xff, 0xd9]);
    expect(await readBytes(reader, 10)).toEqual([0, 0, 0, 6, 0xff, 0xd8, 0x02, 0x03, 0xff, 0xd9]);
    abort.abort();
  });

  it("names which way the Simulator sat when the watch began", async () => {
    const { watching } = watchable();
    const turned: SimulatorDeviceHelpers = {
      ...watching,
      watch: async (...args) => {
        const started = await watching.watch(...args);
        return started.status === "watching" ? { ...started, orientation: "landscape" } : started;
      },
    };
    const url = await serve(turned);
    const abort = new AbortController();
    const response = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ watch }),
      signal: abort.signal,
    });
    expect(response.headers.get("x-octant-simulator-orientation")).toBe("landscape");
    abort.abort();
  });

  it("catches a slow viewer up to the newest screen once it can take more", async () => {
    const { watching, frame } = watchable();
    const written: number[][] = [];
    const listeners = new Map<string, () => void>();
    let accepting = true;
    const outgoing = {
      writeHead: vi.fn(),
      flushHeaders: vi.fn(),
      end: vi.fn(),
      once: (event: string, listener: () => void) => {
        listeners.set(event, listener);
      },
      write: (chunk: Uint8Array) => {
        written.push([...chunk]);
        return accepting;
      },
    };
    await createSimulatorScreenStream(watching)({ watch }, outgoing as never);
    written.length = 0;

    // The viewer stops keeping up: this frame fills its buffer...
    accepting = false;
    frame([0xff, 0x01]);
    // ...and these two arrive while it is still draining. The last is the
    // screen the device then stays on.
    frame([0xff, 0x02]);
    frame([0xff, 0x03]);
    accepting = true;
    listeners.get("drain")?.();

    expect(written.filter((chunk) => chunk[0] === 0xff)).toEqual([
      [0xff, 0x01],
      [0xff, 0x03],
    ]);
  });

  it("stops watching when the viewer hangs up", async () => {
    const { watching, stop } = watchable();
    const url = await serve(watching);
    const abort = new AbortController();
    const response = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ watch }),
      signal: abort.signal,
    });
    await response.body!.getReader().read();

    abort.abort();

    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
  });

  it("starts no watch for a viewer who hung up while the screen was still being looked up", async () => {
    let answerHello!: (reply: DeviceHelperReply) => void;
    const watch = vi.fn(async (): Promise<DeviceWatch> => ({ status: "watching", stop: vi.fn() }));
    const slow: SimulatorDeviceHelpers = {
      send: vi.fn(
        () =>
          new Promise<DeviceHelperReply>((resolve) => {
            answerHello = resolve;
          }),
      ),
      watch,
      busy: () => false,
      dispose: vi.fn(async () => ({ status: "stopped" }) as const),
    };
    const url = await serve(slow);
    const abort = new AbortController();
    const pending = fetch(url, {
      method: "POST",
      body: JSON.stringify({
        watch: { udid, maxHeight: 1_100, quality: 0.7, framesPerSecond: 30 },
      }),
      signal: abort.signal,
    }).catch(() => undefined);
    await vi.waitFor(() => expect(slow.send).toHaveBeenCalled());

    abort.abort();
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 50));
    answerHello({ status: "delivered", screen: { width: 1206, height: 2622 } });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(watch).not.toHaveBeenCalled();
  });

  it("starts nothing for a viewer who was already gone when the stream was set up", async () => {
    const { watching } = watchable();
    const stream = createSimulatorScreenStream(watching);
    let arrived!: () => void;
    const requestArrived = new Promise<void>((resolve) => (arrived = resolve));
    let settled!: () => void;
    const streamSettled = new Promise<void>((resolve) => (settled = resolve));
    // The request body is still being read when the viewer hangs up, so the
    // stream is only set up after the response has closed.
    const server = createServer((incoming, outgoing) => {
      incoming.resume();
      outgoing.once("close", () => void stream({ watch }, outgoing).then(settled));
      arrived();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const abort = new AbortController();
    const pending = fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, {
      method: "POST",
      body: JSON.stringify({ watch }),
      signal: abort.signal,
    }).catch(() => undefined);
    await requestArrived;

    abort.abort();
    await pending;
    await streamSettled;

    expect(watching.send).not.toHaveBeenCalled();
    expect(watching.watch).not.toHaveBeenCalled();
  });

  it("answers a Simulator that cannot be watched with the helper's reason, not an empty stream", async () => {
    const { fake } = helpers((sent) =>
      sent.op === "hello"
        ? { status: "refused", code: "not-booted", message: "the Simulator is Shutdown" }
        : { status: "delivered" },
    );
    const url = await serve(fake);

    const response = await fetch(url, { method: "POST", body: JSON.stringify({ watch }) });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      kind: "refused",
      reason: "not-booted",
      message: "the Simulator is Shutdown",
    });
    expect(fake.watch).not.toHaveBeenCalled();
  });

  it("refuses a malformed watch request", async () => {
    const { watching } = watchable();
    const url = await serve(watching);

    const response = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ watch: { ...watch, framesPerSecond: 1_000 } }),
    });

    expect(response.status).toBe(400);
    expect(watching.watch).not.toHaveBeenCalled();
  });
});

describe("Simulator broker shutdown", () => {
  it("waits for helper exit before reporting that it closed", async () => {
    const { fake } = helpers(() => ({ status: "delivered" }));
    let finish = () => {};
    const dispose = vi.fn(
      () =>
        new Promise<{ readonly status: "stopped" }>((resolve) => {
          finish = () => resolve({ status: "stopped" });
        }),
    );
    const broker = await startSimulatorDeviceBroker({ ...fake, dispose });
    const closing = broker.close();
    let completed = false;
    void closing.then(() => {
      completed = true;
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(completed).toBe(false);
      expect(broker.close()).toBe(closing);
    } finally {
      finish();
      await closing;
    }
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("closes its HTTP listener even when starting helper cleanup throws", async () => {
    const { fake } = helpers(() => ({ status: "delivered" }));
    const broker = await startSimulatorDeviceBroker({
      ...fake,
      dispose: () => {
        throw new Error("cleanup failed");
      },
    });
    await expect(broker.close()).rejects.toThrow("cleanup failed");
    await expect(fetch(broker.url)).rejects.toThrow();
  });

  it("closes its HTTP listener even when helper exit cannot be confirmed", async () => {
    const { fake } = helpers(() => ({ status: "delivered" }));
    const broker = await startSimulatorDeviceBroker({
      ...fake,
      dispose: vi.fn(async () => ({ status: "failed", reason: "exit-not-confirmed" }) as const),
    });
    await expect(broker.close()).rejects.toThrow("exit-not-confirmed");
    await expect(fetch(broker.url)).rejects.toThrow();
  });
});
