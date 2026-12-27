import type { ChildProcess } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  createManagedSimulatorHelpers,
  readInputConnection,
  type ServeSimTouch,
} from "./managedSimulatorHelpers";
import type { DeviceHelperReply, SimulatorDeviceHelpers } from "./simulatorDeviceHelper";

const udid = "7E29846E-F920-438E-8AB2-930C1A0F7FB7";
const jpeg = Uint8Array.of(0xff, 0xd8, 0x01, 0xff, 0xd9);

const script = `
const args = process.argv.slice(1);
const udid = ${JSON.stringify(udid)};
if (args.includes("--no-preview")) {
  const host = process.env.OCTANT_TEST_STREAM_HOST ?? "127.0.0.1";
  console.log(JSON.stringify({
    device: udid,
    url: "http://" + host + ":9",
    streamUrl: "http://" + host + ":9/helper/" + udid + "/stream.mjpeg",
    port: 9,
    pid: process.pid,
  }));
  setInterval(() => {}, 1000);
} else {
  const fail = process.env.OCTANT_TEST_CONTROL_EXIT;
  if (fail === "1") process.exit(1);
  process.exit(0);
}
`;

function nativeHelpers(): SimulatorDeviceHelpers & {
  readonly send: ReturnType<typeof vi.fn>;
  readonly watch: ReturnType<typeof vi.fn>;
  readonly dispose: ReturnType<typeof vi.fn>;
} {
  return {
    send: vi.fn(async (): Promise<DeviceHelperReply> => ({ status: "delivered" })),
    watch: vi.fn(async () => ({ status: "unavailable" as const, message: "native watch" })),
    busy: () => false,
    dispose: vi.fn(async () => ({ status: "stopped" }) as const),
  };
}

function tools(
  options: {
    readonly failTap?: boolean;
    readonly badHost?: boolean;
  } = {},
) {
  const commands: Array<ReadonlyArray<string>> = [];
  return {
    commands,
    launchSpec: async (_tool: string, args: ReadonlyArray<string>) => {
      commands.push(args);
      return {
        command: process.execPath,
        args: ["-e", script, "--", ...args],
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
          ...(options.failTap === true && args[0] === "tap"
            ? { OCTANT_TEST_CONTROL_EXIT: "1" }
            : {}),
          ...(options.badHost === true ? { OCTANT_TEST_STREAM_HOST: "192.168.1.8" } : {}),
        },
      };
    },
    trackProcess: vi.fn(),
  };
}

const connected = async () => "connected" as const;

/** A serve-sim input socket that records each touch and when it was sent. */
function touchChannel(options: { readonly opens?: boolean } = {}) {
  const touches: Array<ServeSimTouch & { readonly sentAt: number }> = [];
  const urls: string[] = [];
  let closed = 0;
  return {
    touches,
    urls,
    closed: () => closed,
    open: async (url: string) => {
      urls.push(url);
      if (options.opens === false) return undefined;
      return {
        send: (touch: ServeSimTouch) => {
          touches.push({ ...touch, sentAt: performance.now() });
          return true;
        },
        close: () => {
          closed += 1;
        },
      };
    },
  };
}

const fetchStream: typeof fetch = async (input) => {
  const url = String(input);
  if (url.endsWith("/config")) {
    return new Response(JSON.stringify({ width: 1170, height: 2532 }));
  }
  if (url.endsWith("/stream.mjpeg")) return new Response(jpeg);
  return new Response("missing", { status: 404 });
};

describe("managed simulator streams", () => {
  it("uses the native helper when serve-sim cannot be launched", async () => {
    const native = nativeHelpers();
    const helpers = createManagedSimulatorHelpers(
      native,
      {
        launchSpec: async () => undefined,
        trackProcess: vi.fn(),
      },
      { inputConnection: connected },
    );
    await expect(helpers.send(udid, { op: "hello" }, 1_000)).resolves.toEqual({
      status: "delivered",
    });
    expect(native.send).toHaveBeenCalledOnce();
    helpers.dispose();
  });

  it("reports the stream screen and shows a JPEG without the native helper", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: connected,
      sitsWide: async () => undefined,
    });
    try {
      await expect(helpers.send(udid, { op: "hello" }, 2_000)).resolves.toEqual({
        status: "delivered",
        screen: { width: 1170, height: 2532 },
      });
      const frames: Uint8Array[] = [];
      const watch = await helpers.watch(
        udid,
        { maxHeight: 100, quality: 0.5, framesPerSecond: 1 },
        {
          onFrame: (frame) => frames.push(frame),
          onEnd: () => undefined,
        },
        1_000,
      );
      expect(watch.status).toBe("watching");
      expect(frames[0]).toEqual(jpeg);
      expect(native.watch).not.toHaveBeenCalled();
      if (watch.status === "watching") watch.stop();
    } finally {
      helpers.dispose();
    }
  });

  it("stops serve-sim once the last view has been closed for the idle period", async () => {
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: fetchStream,
      inputConnection: connected,
      sitsWide: async () => undefined,
      idleMs: 50,
    });
    try {
      const watch = await helpers.watch(
        udid,
        { maxHeight: 100, quality: 0.5, framesPerSecond: 1 },
        { onFrame: () => undefined, onEnd: () => undefined },
        1_000,
      );
      expect(watch.status).toBe("watching");
      const serveSim = managed.trackProcess.mock.calls.find(([tool]) => tool === "serve-sim");
      const child: ChildProcess | undefined = serveSim?.[1];
      expect(child).toBeDefined();
      const exited = new Promise<void>((resolve) => {
        if (child === undefined || child.exitCode !== null || child.signalCode !== null) resolve();
        else child.once("exit", () => resolve());
      });
      if (watch.status === "watching") watch.stop();
      expect(child?.exitCode ?? child?.signalCode ?? null).toBeNull();
      await exited;
      expect(child?.signalCode).toBe("SIGTERM");
    } finally {
      helpers.dispose();
    }
  });

  it("reads which way the Simulator sits once as a stream starts, never per frame", async () => {
    const sitsWide = vi.fn(async () => true);
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      sitsWide,
    });
    try {
      const frames: Uint8Array[] = [];
      const watch = await helpers.watch(
        udid,
        { maxHeight: 100, quality: 0.5, framesPerSecond: 1 },
        { onFrame: (frame) => frames.push(frame), onEnd: () => undefined },
        1_000,
      );
      expect(watch).toMatchObject({ status: "watching", orientation: "landscape" });
      expect(sitsWide).toHaveBeenCalledTimes(1);
      if (watch.status === "watching") watch.stop();
    } finally {
      helpers.dispose();
    }
  });

  it("taps through serve-sim and does not also tap through the native helper", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await expect(helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000)).resolves.toEqual({
        status: "delivered",
      });
      expect(managed.commands).toContainEqual(["tap", "0.5", "0.25", "-d", udid]);
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("sends describe-ui straight to the native helper without starting serve-sim", async () => {
    const native = nativeHelpers();
    const ui = { elements: [], total: 0, truncated: false };
    native.send.mockResolvedValue({ status: "delivered", ui });
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await expect(
        helpers.send(udid, { op: "describe-ui", timeoutMs: 8_000 }, 2_000),
      ).resolves.toEqual({ status: "delivered", ui });
      expect(native.send).toHaveBeenCalledWith(
        udid,
        { op: "describe-ui", timeoutMs: 8_000 },
        2_000,
        undefined,
      );
      expect(managed.commands).toEqual([]);
    } finally {
      helpers.dispose();
    }
  });

  it("sends input Device Hub took through the native helper instead of serve-sim", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: async () => "disconnected",
    });
    try {
      await expect(helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000)).resolves.toEqual({
        status: "delivered",
      });
      await helpers.send(udid, { op: "touch", phase: "down", x: 0.2, y: 0.3 }, 2_000);
      await helpers.send(udid, { op: "touch", phase: "move", x: 0.4, y: 0.5 }, 2_000);
      await helpers.send(udid, { op: "touch", phase: "up", x: 0.4, y: 0.5 }, 2_000);
      expect(native.send.mock.calls.map(([, request]) => request)).toEqual([
        { op: "tap", x: 0.5, y: 0.25 },
        { op: "touch", phase: "down", x: 0.2, y: 0.3 },
        { op: "touch", phase: "move", x: 0.4, y: 0.5 },
        { op: "touch", phase: "up", x: 0.4, y: 0.5 },
      ]);
      expect(managed.commands.some((args) => args[0] === "tap" || args[0] === "gesture")).toBe(
        false,
      );
    } finally {
      helpers.dispose();
    }
  });

  it("takes the time spent asking about the input out of what the native helper is given", async () => {
    const native = nativeHelpers();
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return "disconnected";
      },
    });
    try {
      await helpers.send(udid, { op: "hello" }, 2_000);
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 1_000);
      const given = native.send.mock.calls[0]?.[2];
      expect(given).toBeLessThanOrEqual(710);
      expect(given).toBeGreaterThan(0);
    } finally {
      helpers.dispose();
    }
  });

  it("refuses input as disconnected when neither serve-sim nor the native helper can deliver it", async () => {
    const native = nativeHelpers();
    native.send.mockResolvedValue({
      status: "refused",
      code: "daemon-unresponsive",
      message: "no reply within 4 seconds",
    });
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: async () => "disconnected",
    });
    try {
      await expect(helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000)).resolves.toEqual({
        status: "refused",
        code: "input-disconnected",
        message:
          "Simulator input is disconnected. Repair input restarts the Simulator's home screen.",
      });
      await expect(helpers.send(udid, { op: "button", button: "home" }, 2_000)).resolves.toEqual(
        expect.objectContaining({ status: "refused", code: "input-disconnected" }),
      );
      expect(managed.commands.some((args) => args[0] === "tap" || args[0] === "button")).toBe(
        false,
      );
    } finally {
      helpers.dispose();
    }
  });

  it("still taps when the guest cannot say whether its input is connected", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: async () => "unknown",
    });
    try {
      await expect(helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000)).resolves.toEqual({
        status: "delivered",
      });
      expect(managed.commands).toContainEqual(["tap", "0.5", "0.25", "-d", udid]);
    } finally {
      helpers.dispose();
    }
  });

  it("repairs input through serve-sim and starts a fresh stream for the next tap", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await helpers.send(udid, { op: "hello" }, 2_000);
      await expect(helpers.send(udid, { op: "repair-input" }, 2_000)).resolves.toEqual({
        status: "delivered",
      });
      expect(managed.commands).toContainEqual(["repair-input", "-d", udid]);
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000);
      expect(managed.commands.filter((args) => args.includes("--no-preview"))).toHaveLength(2);
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("rotates the Simulator through the serve-sim stream, never the native helper", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await expect(
        helpers.send(udid, { op: "rotate", orientation: "landscape" }, 2_000),
      ).resolves.toEqual({ status: "delivered", orientation: "landscape" });
      expect(managed.commands).toContainEqual(["rotate", "landscape_left", "-d", udid]);
      await expect(
        helpers.send(udid, { op: "rotate", orientation: "portrait" }, 2_000),
      ).resolves.toEqual({ status: "delivered", orientation: "portrait" });
      expect(managed.commands).toContainEqual(["rotate", "portrait", "-d", udid]);
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("reads the real orientation without turning anything or needing the stream", async () => {
    let wide = true;
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: fetchStream,
      inputConnection: connected,
      sitsWide: async () => wide,
    });
    try {
      await expect(helpers.send(udid, { op: "orientation" }, 2_000)).resolves.toEqual({
        status: "delivered",
        orientation: "landscape",
      });
      wide = false;
      await expect(helpers.send(udid, { op: "orientation" }, 2_000)).resolves.toMatchObject({
        orientation: "portrait",
      });
      expect(managed.commands.filter((command) => command[0] === "rotate")).toEqual([]);
    } finally {
      helpers.dispose();
    }
  });

  it("turns the Simulator away from the way it shows when no orientation is named", async () => {
    let wide = false;
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: fetchStream,
      inputConnection: connected,
      sitsWide: async () => wide,
    });
    try {
      await expect(helpers.send(udid, { op: "rotate" }, 2_000)).resolves.toMatchObject({
        orientation: "landscape",
      });
      wide = true;
      await expect(helpers.send(udid, { op: "rotate" }, 2_000)).resolves.toMatchObject({
        orientation: "portrait",
      });
      wide = false;
      await helpers.send(udid, { op: "rotate" }, 2_000);
      expect(managed.commands.filter((command) => command[0] === "rotate")).toEqual([
        ["rotate", "landscape_left", "-d", udid],
        ["rotate", "portrait", "-d", udid],
        ["rotate", "landscape_left", "-d", udid],
      ]);
    } finally {
      helpers.dispose();
    }
  });

  it("gives the orientation read the caller's cancellation", async () => {
    let seen: AbortSignal | undefined;
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      sitsWide: async (_udid, signal) => {
        seen = signal;
        return false;
      },
    });
    try {
      const cancel = new AbortController();
      await helpers.send(udid, { op: "rotate" }, 2_000, cancel.signal);
      expect(seen?.aborted).toBe(false);
      cancel.abort();
      expect(seen?.aborted).toBe(true);
    } finally {
      helpers.dispose();
    }
  });

  it("refuses Rotate and names the missing tool when serve-sim is not installed", async () => {
    const native = nativeHelpers();
    const helpers = createManagedSimulatorHelpers(
      native,
      { launchSpec: async () => undefined, trackProcess: vi.fn() },
      { inputConnection: connected },
    );
    try {
      await expect(
        helpers.send(udid, { op: "rotate", orientation: "landscape" }, 1_000),
      ).resolves.toEqual(
        expect.objectContaining({ status: "refused", code: "rotate-unavailable" }),
      );
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("refuses to repair input without the managed serve-sim tool", async () => {
    const native = nativeHelpers();
    const helpers = createManagedSimulatorHelpers(
      native,
      { launchSpec: async () => undefined, trackProcess: vi.fn() },
      { inputConnection: connected },
    );
    try {
      await expect(helpers.send(udid, { op: "repair-input" }, 1_000)).resolves.toEqual(
        expect.objectContaining({ status: "refused", code: "repair-unavailable" }),
      );
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("does not repeat a refused tap on the native helper", async () => {
    const native = nativeHelpers();
    const helpers = createManagedSimulatorHelpers(native, tools({ failTap: true }), {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await expect(helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000)).resolves.toEqual({
        status: "unavailable",
        message: "The simulator stream did not accept the input.",
      });
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("moves the finger along the swipe over its whole duration through one socket", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const channel = touchChannel();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: connected,
      openTouchChannel: channel.open,
    });
    try {
      const startedAt = performance.now();
      await expect(
        helpers.send(
          udid,
          { op: "swipe", fromX: 0.2, fromY: 0.3, toX: 0.8, toY: 0.7, durationMs: 160 },
          2_000,
        ),
      ).resolves.toEqual({ status: "delivered" });
      expect(performance.now() - startedAt).toBeGreaterThanOrEqual(150);
      expect(channel.urls).toEqual([`ws://127.0.0.1:9/helper/${udid}/ws`]);
      const types = channel.touches.map((touch) => touch.type);
      expect(types).toEqual(["begin", ...Array.from({ length: 10 }, () => "move"), "end"]);
      expect(channel.touches[0]).toMatchObject({ x: 0.2, y: 0.3 });
      expect(channel.touches.at(-1)).toMatchObject({ x: 0.8, y: 0.7 });
      // Every move goes further along the line; none waits and then jumps.
      const ys = channel.touches.map((touch) => touch.y);
      for (let index = 1; index < ys.length - 1; index += 1) {
        expect(ys[index]).toBeGreaterThan(ys[index - 1] ?? 1);
      }
      const last = channel.touches.at(-1)?.sentAt ?? 0;
      expect(last - (channel.touches[0]?.sentAt ?? 0)).toBeGreaterThanOrEqual(150);
      expect(channel.touches.every((touch) => touch.edge === undefined)).toBe(true);
      expect(channel.closed()).toBe(1);
      expect(managed.commands.some((args) => args[0] === "gesture")).toBe(false);
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("flags a swipe from the bottom edge as an edge touch so it can go Home", async () => {
    const native = nativeHelpers();
    const channel = touchChannel();
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      openTouchChannel: channel.open,
    });
    try {
      await expect(
        helpers.send(
          udid,
          { op: "swipe", fromX: 0.5, fromY: 0.995, toX: 0.5, toY: 0.3, durationMs: 50 },
          2_000,
        ),
      ).resolves.toEqual({ status: "delivered" });
      expect(channel.touches.length).toBeGreaterThan(2);
      expect(channel.touches.every((touch) => touch.edge === 3)).toBe(true);
    } finally {
      helpers.dispose();
    }
  });

  it("lifts the finger where it is when a swipe is cancelled part-way", async () => {
    const native = nativeHelpers();
    const channel = touchChannel();
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      openTouchChannel: channel.open,
    });
    try {
      await helpers.send(udid, { op: "hello" }, 2_000);
      const cancel = new AbortController();
      setTimeout(() => cancel.abort(), 100);
      await expect(
        helpers.send(
          udid,
          { op: "swipe", fromX: 0.2, fromY: 0.2, toX: 0.2, toY: 0.8, durationMs: 1_000 },
          5_000,
          cancel.signal,
        ),
      ).resolves.toEqual({ status: "unavailable", message: "The action was cancelled." });
      const end = channel.touches.at(-1);
      const before = channel.touches.at(-2);
      expect(end?.type).toBe("end");
      expect(end?.y).toBe(before?.y);
      expect(end?.y).toBeLessThan(0.8);
      expect(channel.closed()).toBe(1);
    } finally {
      helpers.dispose();
    }
  });

  it("does not repeat a swipe on the native helper when the stream's socket does not open", async () => {
    const native = nativeHelpers();
    const channel = touchChannel({ opens: false });
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      openTouchChannel: channel.open,
    });
    try {
      await expect(
        helpers.send(
          udid,
          { op: "swipe", fromX: 0.2, fromY: 0.3, toX: 0.8, toY: 0.7, durationMs: 50 },
          2_000,
        ),
      ).resolves.toEqual({
        status: "unavailable",
        message: "The simulator stream did not accept the input.",
      });
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("sends a key through the native helper while the stream is up", async () => {
    const native = nativeHelpers();
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await helpers.send(udid, { op: "hello" }, 2_000);
      native.send.mockClear();
      await helpers.send(udid, { op: "key", key: "a" }, 1_000);
      expect(native.send).toHaveBeenCalledWith(udid, { op: "key", key: "a" }, 1_000, undefined);
    } finally {
      helpers.dispose();
    }
  });

  it("uses the native helper after the managed stream produces no frame", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const fetchNoFrame: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/config")) return new Response(JSON.stringify({ width: 100, height: 200 }));
      if (url.endsWith("/stream.mjpeg")) return new Response(new Uint8Array());
      return new Response("missing", { status: 404 });
    };
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchNoFrame,
      inputConnection: connected,
      sitsWide: async () => undefined,
      firstFrameMs: 200,
    });
    try {
      await expect(
        helpers.watch(
          udid,
          { maxHeight: 100, quality: 0.5, framesPerSecond: 1 },
          { onFrame: () => undefined, onEnd: () => undefined },
          1_000,
        ),
      ).resolves.toEqual({ status: "unavailable", message: "native watch" });
      await helpers.send(udid, { op: "hello" }, 1_000);
      const launches = managed.commands.filter((args) => args.includes("--no-preview"));
      expect(launches).toHaveLength(2);
    } finally {
      helpers.dispose();
    }
  });

  it("keeps the native helper when the tool prints a non-loopback stream", async () => {
    const native = nativeHelpers();
    const helpers = createManagedSimulatorHelpers(native, tools({ badHost: true }), {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await helpers.send(udid, { op: "hello" }, 2_000);
      expect(native.send).toHaveBeenCalledOnce();
    } finally {
      helpers.dispose();
    }
  });

  it("sends the next input straight to the native helper after the stream did not start", async () => {
    const native = nativeHelpers();
    const managed = tools({ badHost: true });
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: connected,
    });
    const starts = () => managed.commands.filter((args) => args.includes("--no-preview")).length;
    try {
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000);
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.5 }, 2_000);
      expect(starts()).toBe(1);
      expect(native.send).toHaveBeenCalledTimes(2);
      // Rotate has no other way through, so it always asks again.
      await helpers.send(udid, { op: "rotate", orientation: "landscape" }, 2_000);
      expect(starts()).toBe(2);
      // Repaired input is a reason to try the stream again.
      await helpers.send(udid, { op: "repair-input" }, 2_000);
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.5 }, 2_000);
      expect(starts()).toBe(3);
    } finally {
      helpers.dispose();
    }
  });

  it("tries a stream that did not start again after the pause", async () => {
    const managed = tools({ badHost: true });
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: fetchStream,
      inputConnection: connected,
      retryMs: 0,
    });
    try {
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000);
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.5 }, 2_000);
      expect(managed.commands.filter((args) => args.includes("--no-preview"))).toHaveLength(2);
    } finally {
      helpers.dispose();
    }
  });

  it("waits for serve-sim to report a screen size before using the stream", async () => {
    const native = nativeHelpers();
    let asked = 0;
    const fetchLate: typeof fetch = async (input) => {
      if (String(input).endsWith("/config")) {
        asked += 1;
        return new Response(
          JSON.stringify(asked < 3 ? { width: 0, height: 0 } : { width: 1206, height: 2622 }),
        );
      }
      return fetchStream(input);
    };
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchLate,
      inputConnection: connected,
    });
    try {
      await expect(helpers.send(udid, { op: "hello" }, 4_000)).resolves.toEqual({
        status: "delivered",
        screen: { width: 1206, height: 2622 },
      });
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("keys plain text through the native helper, not serve-sim", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await expect(helpers.send(udid, { op: "text", text: "Hello 42" }, 2_000)).resolves.toEqual({
        status: "delivered",
      });
      expect(native.send).toHaveBeenCalledWith(
        udid,
        { op: "text", text: "Hello 42" },
        2_000,
        undefined,
      );
      expect(managed.commands.some((args) => args[0] === "type")).toBe(false);
    } finally {
      helpers.dispose();
    }
  });

  it("refuses punctuation and non-Latin text whole instead of reporting it typed", async () => {
    const native = nativeHelpers();
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      for (const text of ["a, b! æøå 日本", "a.b", "héllo"]) {
        await expect(helpers.send(udid, { op: "text", text }, 2_000)).resolves.toMatchObject({
          status: "refused",
          code: "unsupported-character",
        });
      }
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });
});

describe("Device Hub input notification", () => {
  it("reads Device Hub's takeover as disconnected and anything unexpected as unknown", () => {
    expect(readInputConnection("com.apple.coredevice.dtuhidd.active 1\n")).toBe("disconnected");
    expect(readInputConnection("com.apple.coredevice.dtuhidd.active 0\n")).toBe("connected");
    expect(readInputConnection("")).toBe("unknown");
    expect(readInputConnection("com.apple.coredevice.dtuhidd.active 17")).toBe("unknown");
  });
});

it("keeps the native helper shutdown completion through the managed adapter", async () => {
  const native = nativeHelpers();
  let finish = () => {};
  native.dispose = vi.fn(
    () =>
      new Promise<{ readonly status: "stopped" }>((resolve) => {
        finish = () => resolve({ status: "stopped" });
      }),
  );
  const helpers = createManagedSimulatorHelpers(native, tools());
  const stopping = helpers.dispose();
  expect(helpers.dispose()).toBe(stopping);
  await Promise.resolve();
  let completed = false;
  void stopping.then(() => {
    completed = true;
  });
  await Promise.resolve();
  expect(completed).toBe(false);
  finish();
  await expect(stopping).resolves.toEqual({ status: "stopped" });
  expect(native.dispose).toHaveBeenCalledOnce();
});
