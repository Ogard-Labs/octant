import { describe, expect, it, vi } from "vitest";
import type { AppleSimulatorRequest } from "@octant/contracts";
import type {
  SimulatorDeviceInput,
  SimulatorDeviceInputResult,
} from "@octant/contracts/simulator-device";
import type { AppleExecutionContext } from "./appleToolchainService";
import { createDesktopSimulatorDevicePort } from "./desktopSimulatorDevicePort";
import {
  simulatorFoldThroughDesktop,
  simulatorInputThroughDesktop,
} from "./simulatorInputThroughDesktop";

const udid = "7E29846E-F920-438E-8AB2-930C1A0F7FB7";
const context = {} as AppleExecutionContext;
const request = (overrides: Partial<AppleSimulatorRequest>) =>
  ({ simulatorId: udid, timeoutMs: 30_000, ...overrides }) as AppleSimulatorRequest;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

function desktop(result: SimulatorDeviceInputResult) {
  const deliver = vi.fn(async (_input: SimulatorDeviceInput, _signal?: AbortSignal) => result);
  return { deliver, inject: simulatorInputThroughDesktop({ deliver }) };
}

describe("Simulator input through the desktop's device helper", () => {
  it("sends a tap as the point on the captured screen, bound to the Simulator and the deadline", async () => {
    const { deliver, inject } = desktop({ kind: "delivered" });

    const result = await inject(
      request({ kind: "tap", point: { x: 603, y: 1311 } }),
      context,
      30_000,
    );

    expect(result).toMatchObject({ termination: "exited", exitCode: 0 });
    expect(deliver.mock.calls[0]?.[0]).toEqual({
      kind: "tap",
      udid,
      budgetMs: 30_000,
      point: { x: 603, y: 1311 },
    });
  });

  it("sends a swipe with both ends and a default pace when none was asked for", async () => {
    const { deliver, inject } = desktop({ kind: "delivered" });

    await inject(
      request({ kind: "swipe", point: { x: 600, y: 2_000 }, toPoint: { x: 600, y: 800 } }),
      context,
      30_000,
    );

    expect(deliver.mock.calls[0]?.[0]).toEqual({
      kind: "swipe",
      udid,
      budgetMs: 30_000,
      from: { x: 600, y: 2_000 },
      to: { x: 600, y: 800 },
      durationMs: 250,
    });
  });

  it("sends a hold, a pinch and a fold, each with a pace when none was asked for", async () => {
    const { deliver, inject } = desktop({ kind: "delivered" });
    const point = { x: 600, y: 900 };

    await inject(request({ kind: "long-press", point }), context, 30_000);
    await inject(request({ kind: "long-press", point, durationMs: 2_000 }), context, 30_000);
    await inject(request({ kind: "pinch", point, scale: 2 }), context, 30_000);
    await inject(request({ kind: "fold", degrees: 130 }), context, 30_000);

    const bound = { udid, budgetMs: 30_000 };
    expect(deliver.mock.calls.map(([input]) => input)).toEqual([
      { kind: "long-press", ...bound, point, holdMs: 800 },
      { kind: "long-press", ...bound, point, holdMs: 2_000 },
      { kind: "pinch", ...bound, center: point, scale: 2, durationMs: 400 },
      { kind: "fold", ...bound, degrees: 130 },
    ]);
  });

  // An agent reads its points off a capture, which is turned with the screen. A
  // person clicks the live picture, which is not.
  it("says a point is on the upright screen when an agent named it or an element gave it", async () => {
    const { deliver, inject } = desktop({ kind: "delivered" });
    const point = { x: 600, y: 900 };
    const agent = { requestedBy: { kind: "agent" } } as Partial<AppleSimulatorRequest>;
    const person = { requestedBy: { kind: "local-user" } } as Partial<AppleSimulatorRequest>;

    await inject(request({ kind: "tap", point, ...agent }), context, 30_000);
    await inject(request({ kind: "long-press", point, ...agent }), context, 30_000);
    await inject(request({ kind: "swipe", point, toPoint: point, ...agent }), context, 30_000);
    await inject(request({ kind: "pinch", point, scale: 2, ...agent }), context, 30_000);
    const element = { ...request({ kind: "tap", point, ...person }), upright: true as const };
    await inject(element, context, 30_000);
    await inject(request({ kind: "tap", point, ...person }), context, 30_000);

    const marks = deliver.mock.calls.map(([input]) => ("upright" in input ? input.upright : false));
    expect(marks).toEqual([true, true, true, true, true, false]);
  });

  it("never sends a hold shorter than a hold, which the app would read as a tap", async () => {
    const { deliver, inject } = desktop({ kind: "delivered" });
    await inject(
      request({ kind: "long-press", point: { x: 1, y: 1 }, durationMs: 50 }),
      context,
      30_000,
    );
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({ holdMs: 300 });
  });

  it("refuses a hold or a pinch off the captured screen without calling the helper", async () => {
    const { deliver, inject } = desktop({ kind: "delivered" });
    for (const kind of ["long-press", "pinch"] as const) {
      expect(
        await inject(request({ kind, point: { x: -1, y: 5 }, scale: 2 }), context, 30_000),
      ).toMatchObject({ termination: "unavailable" });
    }
    expect(deliver).not.toHaveBeenCalled();
  });

  it("says when the text went in through the pasteboard, without the text", async () => {
    const { inject } = desktop({ kind: "delivered", pasted: true });
    const result = await inject(request({ kind: "type-text", text: "Ærlig!" }), context, 30_000);
    expect(text(result.stdout)).toBe("pasted");
  });

  it("reads the hinge, and says nothing when the desktop cannot", async () => {
    const signal = new AbortController().signal;
    const { deliver } = desktop({ kind: "delivered", foldDegrees: 180 });
    const read = simulatorFoldThroughDesktop({ deliver });
    await expect(read(udid as never, 3_000, signal)).resolves.toBe(180);
    expect(deliver).toHaveBeenCalledWith({ kind: "read-fold", udid, budgetMs: 3_000 }, signal);

    const refused = desktop({ kind: "refused", reason: "not-booted", message: "off" });
    await expect(
      simulatorFoldThroughDesktop(refused)(udid as never, 3_000),
    ).resolves.toBeUndefined();
    const gone = simulatorFoldThroughDesktop({
      deliver: async () => {
        throw new Error("no desktop");
      },
    });
    await expect(gone(udid as never, 3_000)).resolves.toBeUndefined();
  });

  it("sends typed text and keys, and never echoes the text back", async () => {
    const { deliver, inject } = desktop({ kind: "delivered" });

    const typed = await inject(request({ kind: "type-text", text: "hunter2" }), context, 30_000);
    await inject(request({ kind: "key-press", key: "return" }), context, 30_000);

    expect(text(typed.stdout) + text(typed.stderr)).not.toContain("hunter2");
    expect(deliver.mock.calls.map(([input]) => input.kind)).toEqual(["type-text", "key-press"]);
  });

  it("reports the helper's refusal as a failed action that names the reason", async () => {
    const { inject } = desktop({
      kind: "refused",
      reason: "not-booted",
      message: "the Simulator is Shutdown",
    });

    const result = await inject(request({ kind: "key-press", key: "home" }), context, 30_000);

    expect(result).toMatchObject({ termination: "exited", exitCode: 1 });
    expect(text(result.stderr)).toBe("not-booted: the Simulator is Shutdown");
  });

  it("reports a helper that never answered, or a desktop that is gone, as unavailable", async () => {
    const silent = desktop({
      kind: "unavailable",
      reason: "helper-unavailable",
      message: "The device helper did not answer in time.",
    });
    expect(
      await silent.inject(request({ kind: "key-press", key: "home" }), context, 30_000),
    ).toMatchObject({ termination: "unavailable", exitCode: null });

    const gone = simulatorInputThroughDesktop({
      deliver: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
    const result = await gone(request({ kind: "key-press", key: "home" }), context, 30_000);
    expect(result.termination).toBe("unavailable");
    expect(text(result.stderr)).toContain("desktop app");
  });

  it("forwards describe-ui to the desktop helper and returns its JSON elements on stdout", async () => {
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
    const { deliver, inject } = desktop({ kind: "delivered", ui });

    const result = await inject(request({ kind: "describe-ui" }), context, 30_000);

    expect(result).toMatchObject({ termination: "exited", exitCode: 0 });
    expect(deliver.mock.calls[0]?.[0]).toEqual({ kind: "describe-ui", udid, budgetMs: 30_000 });
    await inject({ ...request({ kind: "describe-ui" }), feedback: true }, context, 4_000);
    expect(deliver.mock.calls[1]?.[0]).toEqual({
      kind: "describe-ui",
      udid,
      budgetMs: 4_000,
      feedback: true,
    });
    expect(JSON.parse(text(result.stdout))).toEqual(ui);
  });

  it("refuses an unresolved tap by element name without calling the helper", async () => {
    const { deliver, inject } = desktop({ kind: "delivered" });

    const result = await inject(request({ kind: "tap", target: "Sign in" }), context, 30_000);

    expect(result.termination).toBe("unavailable");
    expect(text(result.stderr)).toContain("resolve an element target");
    expect(deliver).not.toHaveBeenCalled();

    // Naming an element and a point is still a request for the element: tapping
    // the point would record evidence of a tap on something else.
    const both = await inject(
      request({ kind: "tap", target: "Sign in", point: { x: 40, y: 80 } }),
      context,
      30_000,
    );
    expect(both.termination).toBe("unavailable");
    expect(deliver).not.toHaveBeenCalled();
  });
});

describe("the server's port to the desktop device broker", () => {
  const token = "t".repeat(43);
  const environment = {
    OCTANT_SIMULATOR_DEVICE_BROKER_URL: "http://127.0.0.1:43000/v1/simulator-device",
    OCTANT_SIMULATOR_DEVICE_BROKER_TOKEN: token,
  };

  it("exists only for a loopback broker address and a well-formed token", () => {
    expect(createDesktopSimulatorDevicePort({})).toBeUndefined();
    expect(
      createDesktopSimulatorDevicePort({
        ...environment,
        OCTANT_SIMULATOR_DEVICE_BROKER_URL: "http://example.test/v1/simulator-device",
      }),
    ).toBeUndefined();
    expect(
      createDesktopSimulatorDevicePort({
        ...environment,
        OCTANT_SIMULATOR_DEVICE_BROKER_TOKEN: "short",
      }),
    ).toBeUndefined();
    expect(createDesktopSimulatorDevicePort(environment)).toBeDefined();
  });

  it("posts the input with the broker token and decodes the result", async () => {
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      Response.json({ kind: "delivered" }),
    );
    const port = createDesktopSimulatorDevicePort(
      environment,
      fetchImpl as unknown as typeof fetch,
    );

    await expect(
      port?.deliver({ kind: "key-press", udid, budgetMs: 30_000, key: "home" }),
    ).resolves.toEqual({ kind: "delivered" });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(environment.OCTANT_SIMULATOR_DEVICE_BROKER_URL);
    expect(new Headers(init?.headers).get("x-octant-simulator-device-token")).toBe(token);
    expect(JSON.parse(String(init?.body))).toEqual({
      input: { kind: "key-press", udid, budgetMs: 30_000, key: "home" },
    });
  });

  it("opens the screen stream, reading the screen's size from the broker's header", async () => {
    const fetchImpl = vi.fn(
      async (_url: unknown, _init?: RequestInit) =>
        new Response(Uint8Array.from([0, 0, 0, 1, 0xff]), {
          status: 200,
          headers: { "x-octant-simulator-screen": "1206x2622" },
        }),
    );
    const port = createDesktopSimulatorDevicePort(
      environment,
      fetchImpl as unknown as typeof fetch,
    );

    const watch = await port?.watch({ udid, maxHeight: 1_100, quality: 0.7, framesPerSecond: 30 });

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      `${environment.OCTANT_SIMULATOR_DEVICE_BROKER_URL}/stream`,
    );
    expect(watch?.kind).toBe("watching");
    if (watch?.kind !== "watching") return;
    expect(watch.screen).toEqual({ width: 1206, height: 2622 });
    expect([...new Uint8Array(await new Response(watch.frames).arrayBuffer())]).toEqual([
      0, 0, 0, 1, 0xff,
    ]);
  });

  it("returns the helper's reason when a Simulator cannot be watched", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json(
        { kind: "refused", reason: "not-booted", message: "the Simulator is Shutdown" },
        { status: 409 },
      ),
    );
    const port = createDesktopSimulatorDevicePort(
      environment,
      fetchImpl as unknown as typeof fetch,
    );

    await expect(
      port?.watch({ udid, maxHeight: 1_100, quality: 0.7, framesPerSecond: 30 }),
    ).resolves.toEqual({
      kind: "refused",
      reason: "not-booted",
      message: "the Simulator is Shutdown",
    });
  });
});
