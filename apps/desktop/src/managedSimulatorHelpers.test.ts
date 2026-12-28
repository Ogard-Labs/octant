import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  createManagedSimulatorHelpers as createHelpers,
  readInputConnection,
  type ServeSimTouch,
  type ServeSimTouchPair,
  type SimulatorPasteboard,
} from "./managedSimulatorHelpers";
import type {
  DeviceHelperReply,
  ScreenFacing,
  SimulatorDeviceHelpers,
} from "./simulatorDeviceHelper";

const udid = "7E29846E-F920-438E-8AB2-930C1A0F7FB7";
const jpeg = Uint8Array.of(0xff, 0xd8, 0x01, 0xff, 0xd9);

const script = `
const args = process.argv.slice(1);
const workerPidFile = process.env.OCTANT_TEST_WORKER_PID_FILE;
const udid = ${JSON.stringify(udid)};
if (workerPidFile !== undefined && args.includes("--no-preview")) {
  const worker = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  require("node:fs").writeFileSync(workerPidFile, String(worker.pid));
  setInterval(() => {}, 1000);
} else if (args.includes("--no-preview")) {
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

/** These Simulators do not fold unless a test says so, and the native helper is not asked. */
function createManagedSimulatorHelpers(
  ...[native, tools, options]: Parameters<typeof createHelpers>
) {
  return createHelpers(native, tools, { outerScreen: async () => undefined, ...options });
}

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
    /** Starts a worker, writes its pid here, and never names an endpoint. */
    readonly stallsWithWorkerIn?: string;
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
          ...(options.stallsWithWorkerIn === undefined
            ? {}
            : { OCTANT_TEST_WORKER_PID_FILE: options.stallsWithWorkerIn }),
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
  const pairs: ServeSimTouchPair[] = [];
  const urls: string[] = [];
  let closed = 0;
  return {
    touches,
    pairs,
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
        sendPair: (pair: ServeSimTouchPair) => {
          pairs.push(pair);
          return true;
        },
        close: () => {
          closed += 1;
        },
      };
    },
  };
}

/** Command-V as the device helper is asked for it. */
const COMMAND_V = { op: "key", usage: 25, modifiers: [227] };

/** A device helper whose keyboard has no keys for some text. */
function refusingKeys(code: string, refuses: (text: string) => boolean = () => true) {
  const native = nativeHelpers();
  native.send.mockImplementation(
    async (_udid: string, request: { readonly op: string; readonly text?: string }) =>
      request.op === "text" && refuses(request.text ?? "")
        ? { status: "refused", code, message: "no key for this" }
        : { status: "delivered" },
  );
  return native;
}

/** A Simulator's pasteboard that keeps what it is given, unless told otherwise. */
function pasteboard(options: { readonly keeps?: (text: string) => string | undefined } = {}) {
  let held: string | undefined;
  const copied: string[] = [];
  const board: SimulatorPasteboard = {
    copy: async (_udid, text) => {
      copied.push(text);
      held = options.keeps === undefined ? text : options.keeps(text);
      return true;
    },
    read: async () => held,
  };
  return { board, copied };
}

/** serve-sim's `/config` for a Simulator that folds, which a test sets. */
function foldable(hinge: number | undefined) {
  const state = { hinge, asked: 0, answers: true };
  const fetchFolding: typeof fetch = async (input) => {
    if (!String(input).endsWith("/config")) return fetchStream(input);
    state.asked += 1;
    if (!state.answers) return new Response(null, { status: 503 });
    const opened = (state.hinge ?? 0) >= 90;
    return new Response(
      JSON.stringify({
        ...(opened ? { width: 2007, height: 2853 } : { width: 1398, height: 2034 }),
        ...(state.hinge === undefined ? {} : { hingeDegrees: state.hinge }),
      }),
    );
  };
  return { state, fetch: fetchFolding };
}

const fetchStream: typeof fetch = async (input) => {
  const url = String(input);
  if (url.endsWith("/config")) {
    return new Response(JSON.stringify({ width: 1170, height: 2532 }));
  }
  if (url.endsWith("/stream.mjpeg")) return new Response(jpeg);
  return new Response("missing", { status: 404 });
};

/** A stream that runs until its request is aborted, which fails its body as a real one does. */
const fetchEndless: typeof fetch = async (input, init) => {
  if (!String(input).endsWith("/stream.mjpeg")) return fetchStream(input);
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(jpeg);
        init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
      },
    }),
  );
};

describe("managed simulator streams", () => {
  it.each(["the view closes", "Octant quits", "input is repaired"] as const)(
    "leaves no failure behind when %s while the picture streams",
    async (ending) => {
      // The desktop ends itself on a rejection nothing handles.
      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);
      const helpers = createManagedSimulatorHelpers(nativeHelpers(), tools(), {
        fetch: fetchEndless,
        inputConnection: connected,
        sitsWide: async () => undefined,
      });
      try {
        const watch = await helpers.watch(
          udid,
          { maxHeight: 100, quality: 0.5, framesPerSecond: 1 },
          { onFrame: () => undefined, onEnd: () => undefined },
          2_000,
        );
        expect(watch.status).toBe("watching");
        if (ending === "the view closes" && watch.status === "watching") watch.stop();
        if (ending === "Octant quits") await helpers.dispose();
        if (ending === "input is repaired") {
          await helpers.send(udid, { op: "repair-input" }, 2_000);
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off("unhandledRejection", unhandled);
        helpers.dispose();
      }
    },
  );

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
      await expect(helpers.send(udid, { op: "hello" }, 2_000)).resolves.toMatchObject({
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

  it("gives each stream a free port of its own, whatever holds serve-sim's usual one", async () => {
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.5 }, 2_000);
      const [launch] = managed.commands.filter((args) => args.includes("--no-preview"));
      expect(launch).toEqual(["--no-preview", "-q", "--port", expect.any(String), udid]);
      const port = Number(launch?.[3]);
      const server = createServer();
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", resolve);
      });
      await new Promise((resolve) => server.close(resolve));
    } finally {
      helpers.dispose();
    }
  });

  it("takes the stream's own worker along when it gives up on a slow start", async () => {
    const folder = mkdtempSync(join(tmpdir(), "octant-serve-sim-worker-"));
    const pidFile = join(folder, "pid");
    const helpers = createManagedSimulatorHelpers(
      nativeHelpers(),
      tools({ stallsWithWorkerIn: pidFile }),
      { fetch: fetchStream, inputConnection: connected, readyMs: 1_500 },
    );
    let worker: number | undefined;
    const runs = () => {
      try {
        return worker !== undefined && process.kill(worker, 0);
      } catch {
        return false;
      }
    };
    try {
      const asked = helpers.send(udid, { op: "fold", degrees: 0 }, 4_000);
      await vi.waitFor(() => expect(readFileSync(pidFile, "utf8")).not.toBe(""), 1_400);
      worker = Number(readFileSync(pidFile, "utf8"));
      expect(runs()).toBe(true);
      await expect(asked).resolves.toMatchObject({ status: "unavailable" });
      await vi.waitFor(() => expect(runs()).toBe(false), 2_000);
    } finally {
      helpers.dispose();
      if (worker !== undefined && runs()) process.kill(worker);
      rmSync(folder, { recursive: true, force: true });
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
      expect(managed.commands).toContainEqual(["tap", "0.5", "0.25", "--raw", "-d", udid]);
      expect(native.send).not.toHaveBeenCalled();
    } finally {
      helpers.dispose();
    }
  });

  it("sends each touch of a live finger where it is on the device", async () => {
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: fetchStream,
      inputConnection: connected,
    });
    try {
      await expect(
        helpers.send(udid, { op: "touch", phase: "down", x: 0.5, y: 0.25 }, 2_000),
      ).resolves.toEqual({ status: "delivered" });
      const touch = JSON.stringify({ type: "begin", x: 0.5, y: 0.25 });
      expect(managed.commands).toContainEqual(["gesture", touch, "--raw", "-d", udid]);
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
      expect(managed.commands).toContainEqual(["tap", "0.5", "0.25", "--raw", "-d", udid]);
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
      expect(native.send.mock.calls.every(([, request]) => request.op === "facing")).toBe(true);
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

  it("leaves no picture of the screen behind when the read is given up on", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-orientation-"));
    const captures = join(directory, "captures");
    // A tool that finishes its picture although it was told to stop.
    writeFileSync(
      join(directory, "xcrun"),
      '#!/bin/sh\ntrap "" TERM\nfor file; do :; done\nsleep 1\necho screen > "$file"\necho done > "$0.done"\n',
      { mode: 0o755 },
    );
    vi.stubEnv("PATH", `${directory}:${process.env.PATH ?? ""}`);
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      captureDirectory: captures,
    });
    try {
      await expect(helpers.send(udid, { op: "orientation" }, 600)).resolves.toMatchObject({
        status: "unavailable",
      });
      await vi.waitFor(() => expect(existsSync(join(directory, "xcrun.done"))).toBe(true), 5_000);
      await vi.waitFor(() => expect(readdirSync(captures)).toEqual([]), 2_000);
    } finally {
      vi.unstubAllEnvs();
      helpers.dispose();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("turns the Simulator away from the way it shows when no orientation is named", async () => {
    let wide = false;
    const managed = tools();
    const launchSpec = managed.launchSpec;
    managed.launchSpec = async (tool, args) => {
      if (args[0] === "rotate") wide = args[1] !== "portrait";
      return launchSpec(tool, args);
    };
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: fetchStream,
      inputConnection: connected,
      sitsWide: async () => wide,
    });
    try {
      await expect(helpers.send(udid, { op: "rotate" }, 2_000)).resolves.toMatchObject({
        orientation: "landscape",
      });
      await expect(helpers.send(udid, { op: "rotate" }, 2_000)).resolves.toMatchObject({
        orientation: "portrait",
      });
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
      await expect(helpers.send(udid, { op: "hello" }, 4_000)).resolves.toMatchObject({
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

  it("pastes only text the keyboard refuses, and says that it did", async () => {
    const native = refusingKeys("unsupported-character", (text) => text.includes("日本"));
    const { board, copied } = pasteboard();
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      pasteboards: [board],
    });
    try {
      await expect(helpers.send(udid, { op: "text", text: "a, b! æøå" }, 2_000)).resolves.toEqual({
        status: "delivered",
      });
      expect(copied).toEqual([]);
      await expect(helpers.send(udid, { op: "text", text: "a 日本" }, 2_000)).resolves.toEqual({
        status: "delivered",
        pasted: true,
      });
      expect(copied).toEqual(["a 日本"]);
      expect(native.send.mock.calls.map(([, sent]) => sent)).toEqual([
        { op: "text", text: "a, b! æøå" },
        { op: "text", text: "a 日本" },
        COMMAND_V,
      ]);
    } finally {
      helpers.dispose();
    }
  });

  it("pastes plain text on a keyboard laid out some other way", async () => {
    const native = refusingKeys("keyboard-layout-unsupported");
    const { board, copied } = pasteboard();
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      pasteboards: [board],
    });
    try {
      await expect(helpers.send(udid, { op: "text", text: "Hello" }, 2_000)).resolves.toEqual({
        status: "delivered",
        pasted: true,
      });
      expect(copied).toEqual(["Hello"]);
    } finally {
      helpers.dispose();
    }
  });

  it("types nothing when the pasteboard does not hold exactly the text it was given", async () => {
    // A copy that exits cleanly and sets nothing was seen on Xcode 27.
    for (const keeps of [() => undefined, () => "something else", (text: string) => `${text} `]) {
      const native = refusingKeys("unsupported-character");
      const helpers = createManagedSimulatorHelpers(native, tools(), {
        fetch: fetchStream,
        inputConnection: connected,
        pasteboards: [pasteboard({ keeps }).board],
      });
      try {
        await expect(helpers.send(udid, { op: "text", text: "a.b" }, 2_000)).resolves.toMatchObject(
          { status: "refused", code: "paste-failed" },
        );
        expect(native.send).not.toHaveBeenCalledWith(udid, COMMAND_V, expect.anything(), undefined);
      } finally {
        helpers.dispose();
      }
    }
  });

  it("tries the next way to the pasteboard when the first does not hold the text", async () => {
    const native = refusingKeys("unsupported-character");
    const lost = pasteboard({ keeps: () => undefined });
    const kept = pasteboard();
    const unused = pasteboard();
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      pasteboards: [lost.board, kept.board, unused.board],
    });
    try {
      await expect(helpers.send(udid, { op: "text", text: "æøå" }, 2_000)).resolves.toEqual({
        status: "delivered",
        pasted: true,
      });
      expect([lost.copied, kept.copied, unused.copied]).toEqual([["æøå"], ["æøå"], []]);
      expect(native.send.mock.calls.filter(([, sent]) => sent.op === "key")).toHaveLength(1);
    } finally {
      helpers.dispose();
    }
  });

  it("does not paste for an action that was cancelled while the text was copied", async () => {
    const native = refusingKeys("unsupported-character");
    const cancel = new AbortController();
    const { board } = pasteboard();
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      pasteboards: [
        {
          copy: async (...args) => {
            cancel.abort();
            return board.copy(...args);
          },
          read: board.read,
        },
      ],
    });
    try {
      await expect(
        helpers.send(udid, { op: "text", text: "a.b" }, 2_000, cancel.signal),
      ).resolves.toEqual({ status: "unavailable", message: "The action was cancelled." });
      expect(native.send.mock.calls.filter(([, sent]) => sent.op === "key")).toEqual([]);
    } finally {
      helpers.dispose();
    }
  });

  it("keeps the finger down for a long press and lifts it where it went down", async () => {
    const native = nativeHelpers();
    const managed = tools();
    const channel = touchChannel();
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: fetchStream,
      inputConnection: connected,
      openTouchChannel: channel.open,
    });
    try {
      await expect(
        helpers.send(udid, { op: "tap", x: 0.4, y: 0.6, holdMs: 300 }, 2_000),
      ).resolves.toEqual({ status: "delivered" });
      expect(channel.touches.map(({ type, x, y }) => ({ type, x, y }))).toEqual([
        { type: "begin", x: 0.4, y: 0.6 },
        { type: "end", x: 0.4, y: 0.6 },
      ]);
      const [down, up] = channel.touches;
      expect((up?.sentAt ?? 0) - (down?.sentAt ?? 0)).toBeGreaterThanOrEqual(290);
      expect(managed.commands.some((args) => args[0] === "tap")).toBe(false);
    } finally {
      helpers.dispose();
    }
  });

  it("lifts the finger and reports the cancel when a long press is cancelled", async () => {
    const channel = touchChannel();
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      openTouchChannel: channel.open,
    });
    try {
      await helpers.send(udid, { op: "hello" }, 2_000);
      const cancel = new AbortController();
      setTimeout(() => cancel.abort(), 100);
      await expect(
        helpers.send(udid, { op: "tap", x: 0.4, y: 0.6, holdMs: 2_000 }, 5_000, cancel.signal),
      ).resolves.toEqual({ status: "unavailable", message: "The action was cancelled." });
      expect(channel.touches.map((touch) => touch.type)).toEqual(["begin", "end"]);
    } finally {
      helpers.dispose();
    }
  });

  it("moves both fingers of a pinch in the same message", async () => {
    const channel = touchChannel();
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      openTouchChannel: channel.open,
    });
    try {
      await expect(
        helpers.send(
          udid,
          {
            op: "pinch",
            first: { from: { x: 0.5, y: 0.45 }, to: { x: 0.5, y: 0.3 } },
            second: { from: { x: 0.5, y: 0.55 }, to: { x: 0.5, y: 0.7 } },
            durationMs: 80,
          },
          2_000,
        ),
      ).resolves.toEqual({ status: "delivered" });
      expect(channel.touches).toEqual([]);
      expect(channel.pairs[0]).toEqual({ type: "begin", x1: 0.5, y1: 0.45, x2: 0.5, y2: 0.55 });
      expect(channel.pairs.at(-1)).toEqual({ type: "end", x1: 0.5, y1: 0.3, x2: 0.5, y2: 0.7 });
      expect(channel.pairs.slice(1, -1).every((pair) => pair.type === "move")).toBe(true);
    } finally {
      helpers.dispose();
    }
  });

  it("reads which way a folding Simulator sits from the screen that is lit", async () => {
    const folding = foldable(180);
    const read: string[] = [];
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), tools(), {
      fetch: folding.fetch,
      inputConnection: connected,
      sitsWide: async (_udid, _signal, screen) => {
        read.push(screen);
        return false;
      },
    });
    try {
      // Nothing streams yet, so nothing has named the hinge.
      await helpers.send(udid, { op: "orientation" }, 2_000);
      await helpers.send(udid, { op: "read-fold" }, 2_000);
      await helpers.send(udid, { op: "orientation" }, 2_000);
      folding.state.hinge = 0;
      await helpers.send(udid, { op: "read-fold" }, 2_000);
      await helpers.send(udid, { op: "orientation" }, 2_000);
      expect(read).toEqual(["outer", "inner", "outer"]);
    } finally {
      helpers.dispose();
    }
  });

  it("folds through serve-sim and answers with the screen that is lit afterwards", async () => {
    const native = nativeHelpers();
    const folding = foldable(180);
    const managed = tools();
    const launchSpec = managed.launchSpec;
    managed.launchSpec = async (tool, args) => {
      if (args[0] === "fold") folding.state.hinge = Number(args[1]);
      return launchSpec(tool, args);
    };
    const helpers = createManagedSimulatorHelpers(native, managed, {
      fetch: folding.fetch,
      inputConnection: connected,
    });
    try {
      await expect(helpers.send(udid, { op: "hello" }, 2_000)).resolves.toEqual({
        status: "delivered",
        screen: { width: 2007, height: 2853 },
        screenMayChange: true,
      });
      await expect(helpers.send(udid, { op: "fold", degrees: 0 }, 4_000)).resolves.toEqual({
        status: "delivered",
        foldDegrees: 0,
      });
      expect(managed.commands).toContainEqual(["fold", "0", "-d", udid]);
      await expect(helpers.send(udid, { op: "hello" }, 2_000)).resolves.toMatchObject({
        screen: { width: 1398, height: 2034 },
      });
      // Folded by hand in another app: the next answer says so.
      folding.state.hinge = 130;
      await expect(helpers.send(udid, { op: "read-fold" }, 2_000)).resolves.toEqual({
        status: "delivered",
        foldDegrees: 130,
      });
      await helpers.send(udid, { op: "describe-ui" }, 2_000);
      expect(native.send).toHaveBeenLastCalledWith(
        udid,
        { op: "describe-ui", screen: { width: 2007, height: 2853 } },
        expect.any(Number),
        undefined,
      );
    } finally {
      helpers.dispose();
    }
  });

  // Read from a real folding Simulator that lay open as its stream started.
  const outer = { width: 1398, height: 2034 };
  const inner = { width: 2007, height: 2853 };
  it.each([
    { folds: true, screen: inner, reads: 4 },
    { folds: false, screen: outer, reads: 2 },
  ])(
    "waits as a stream starts for the lit screen of a Simulator that folds, and for no other: $folds",
    async ({ folds, screen, reads }) => {
      const native = nativeHelpers();
      native.send.mockResolvedValue({
        status: "delivered",
        screen: outer,
        ...(folds ? { folds: true } : {}),
      });
      const starting = [outer, { ...outer, hingeDegrees: 180 }, { ...inner, hingeDegrees: 180 }];
      let asked = 0;
      const helpers = createHelpers(native, tools(), {
        fetch: async (input) => {
          if (!String(input).endsWith("/config")) return fetchStream(input);
          asked += 1;
          return Response.json(starting[Math.min(asked, starting.length) - 1]);
        },
        inputConnection: connected,
      });
      try {
        await expect(helpers.send(udid, { op: "hello" }, 5_000)).resolves.toMatchObject({ screen });
        expect(asked).toBe(reads);
        expect(native.send).toHaveBeenCalledExactlyOnceWith(
          udid,
          { op: "hello" },
          expect.any(Number),
        );
      } finally {
        helpers.dispose();
      }
    },
  );

  it("sends a finger with the screen that is lit when the native helper delivers it", async () => {
    const native = nativeHelpers();
    const folding = foldable(180);
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: folding.fetch,
      inputConnection: async () => "disconnected",
    });
    const open = { width: 2007, height: 2853 };
    try {
      await helpers.send(udid, { op: "hello" }, 2_000);
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000);
      await helpers.send(udid, { op: "button", button: "home" }, 2_000);
      folding.state.hinge = 0;
      await helpers.send(udid, { op: "hello" }, 2_000);
      await helpers.send(udid, { op: "tap", x: 0.5, y: 0.25 }, 2_000);
      expect(native.send.mock.calls.map(([, request]) => request)).toEqual([
        { op: "tap", x: 0.5, y: 0.25, screen: open },
        { op: "button", button: "home" },
        { op: "tap", x: 0.5, y: 0.25, screen: { width: 1398, height: 2034 } },
      ]);
    } finally {
      helpers.dispose();
    }
  });

  it("asks the native helper which way the lit screen faces, and a screenshot when it cannot say", async () => {
    const native = nativeHelpers();
    const folding = foldable(180);
    const wide = vi.fn(async () => true);
    const helpers = createManagedSimulatorHelpers(native, tools(), {
      fetch: folding.fetch,
      inputConnection: connected,
      sitsWide: wide,
    });
    try {
      await helpers.send(udid, { op: "hello" }, 2_000);
      native.send.mockResolvedValueOnce({ status: "delivered", facing: "landscape-right" });
      await expect(helpers.send(udid, { op: "facing" }, 2_000)).resolves.toEqual({
        status: "delivered",
        facing: "landscape-right",
      });
      expect(native.send).toHaveBeenCalledExactlyOnceWith(
        udid,
        { op: "facing", screen: { width: 2007, height: 2853 } },
        expect.any(Number),
        undefined,
      );
      expect(wide).not.toHaveBeenCalled();

      native.send.mockResolvedValueOnce({
        status: "refused",
        code: "facing-unknown",
        message: "no answer",
      });
      await expect(helpers.send(udid, { op: "facing" }, 2_000)).resolves.toEqual({
        status: "delivered",
        facing: "landscape-left",
      });
    } finally {
      helpers.dispose();
    }
  });

  it("turns the lit screen of a folding Simulator the way it was asked for", async () => {
    const folding = foldable(180);
    const managed = tools();
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: folding.fetch,
      inputConnection: connected,
    });
    const turn = (orientation: "portrait" | "landscape") =>
      helpers.send(udid, { op: "rotate", orientation }, 2_000);
    try {
      await helpers.send(udid, { op: "hello" }, 2_000);
      await expect(turn("landscape")).resolves.toMatchObject({ orientation: "landscape" });
      await turn("portrait");
      // Shut by hand in another app: the outer screen turns as any other does.
      folding.state.hinge = 0;
      await turn("landscape");
      await turn("portrait");
      expect(managed.commands.filter(([name]) => name === "rotate").map((args) => args[1])).toEqual(
        ["portrait", "landscape_right", "landscape_left", "portrait"],
      );
    } finally {
      helpers.dispose();
    }
  });

  // The four ways a screen can be lit by a fold, as a real iPhone Duo lit them.
  it.each([
    {
      degrees: 180,
      faced: "landscape-left",
      lit: "upside-down",
      ends: "portrait",
      turns: ["landscape_right"],
    },
    {
      degrees: 0,
      faced: "portrait",
      lit: "landscape-right",
      ends: "landscape-left",
      turns: ["landscape_left"],
    },
    { degrees: 180, faced: "portrait", lit: "landscape-left", ends: "landscape-left", turns: [] },
    { degrees: 0, faced: "landscape-left", lit: "portrait", ends: "portrait", turns: [] },
  ] as const)(
    "answers a fold to $degrees once its screen has turned, and stands one lit $lit the right way up",
    async ({ degrees, faced, lit, ends, turns }) => {
      const folding = foldable(180 - degrees);
      const native = nativeHelpers();
      const managed = tools();
      const launchSpec = managed.launchSpec;
      let facing: ScreenFacing = faced;
      // The app follows a moment after the hinge or the turn is reported.
      const follow = (next: ScreenFacing) => setTimeout(() => (facing = next), 250);
      native.send.mockImplementation(async () => ({ status: "delivered", facing }));
      managed.launchSpec = async (tool, args) => {
        if (args[0] === "fold") {
          folding.state.hinge = Number(args[1]);
          follow(lit);
        }
        if (args[0] === "rotate") follow(ends);
        return launchSpec(tool, args);
      };
      const helpers = createManagedSimulatorHelpers(native, managed, {
        fetch: folding.fetch,
        inputConnection: connected,
      });
      try {
        await helpers.send(udid, { op: "hello" }, 2_000);
        await expect(helpers.send(udid, { op: "fold", degrees }, 6_000)).resolves.toEqual({
          status: "delivered",
          foldDegrees: degrees,
        });
        expect(
          managed.commands.filter(([name]) => name === "rotate").map((args) => args[1]),
        ).toEqual(turns);
        expect(facing).toBe(ends);
      } finally {
        helpers.dispose();
      }
    },
  );

  it("takes the hinge's own sensor reading for the angle it was asked for", async () => {
    const folding = foldable(180);
    const managed = tools();
    const launchSpec = managed.launchSpec;
    managed.launchSpec = async (tool, args) => {
      if (args[0] === "fold") folding.state.hinge = 129.6;
      return launchSpec(tool, args);
    };
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: folding.fetch,
      inputConnection: connected,
    });
    try {
      await expect(helpers.send(udid, { op: "fold", degrees: 130 }, 4_000)).resolves.toEqual({
        status: "delivered",
        foldDegrees: 130,
      });
    } finally {
      helpers.dispose();
    }
  });

  it("never reports a fold that no reading confirms", async () => {
    // The command exits 0 and the hinge stays where it was.
    const folding = foldable(180);
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), tools(), {
      fetch: folding.fetch,
      inputConnection: connected,
      foldSettleMs: 50,
    });
    try {
      await expect(helpers.send(udid, { op: "fold", degrees: 0 }, 2_000)).resolves.toEqual({
        status: "refused",
        code: "fold-unconfirmed",
        message: "The hinge stands at 180 degrees, not 0. Check the screen before the next action.",
      });
      // The angle known from before the fold is no reading of what it did, even
      // when it is the one asked for, and no answer to where the hinge is now.
      folding.state.answers = false;
      await expect(helpers.send(udid, { op: "fold", degrees: 180 }, 2_000)).resolves.toMatchObject({
        status: "refused",
        code: "fold-unconfirmed",
        message: expect.stringContaining("could not be read"),
      });
      await expect(helpers.send(udid, { op: "read-fold" }, 2_000)).resolves.toMatchObject({
        status: "unavailable",
      });
    } finally {
      helpers.dispose();
    }
  });

  it("calls a fold cancelled while it settles cancelled", async () => {
    const folding = foldable(180);
    const managed = tools();
    const cancel = new AbortController();
    const launchSpec = managed.launchSpec;
    managed.launchSpec = async (tool, args) => {
      if (args[0] === "fold") setTimeout(() => cancel.abort(), 20);
      return launchSpec(tool, args);
    };
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), managed, {
      fetch: folding.fetch,
      inputConnection: connected,
    });
    try {
      await expect(
        helpers.send(udid, { op: "fold", degrees: 0 }, 4_000, cancel.signal),
      ).resolves.toMatchObject({ status: "unavailable" });
    } finally {
      helpers.dispose();
    }
  });

  it("refuses to fold a Simulator that reports no hinge", async () => {
    const helpers = createManagedSimulatorHelpers(nativeHelpers(), tools(), {
      fetch: fetchStream,
      inputConnection: connected,
      foldSettleMs: 50,
    });
    try {
      await expect(helpers.send(udid, { op: "fold", degrees: 90 }, 2_000)).resolves.toMatchObject({
        status: "refused",
        code: "no-hinge",
      });
      await expect(helpers.send(udid, { op: "read-fold" }, 2_000)).resolves.toMatchObject({
        status: "unavailable",
      });
    } finally {
      helpers.dispose();
    }
  });

  it("names the missing tool when a fold has no serve-sim to go through", async () => {
    const helpers = createManagedSimulatorHelpers(
      nativeHelpers(),
      { launchSpec: async () => undefined, trackProcess: vi.fn() },
      { inputConnection: connected },
    );
    try {
      await expect(helpers.send(udid, { op: "fold", degrees: 0 }, 2_000)).resolves.toMatchObject({
        status: "refused",
        code: "fold-unavailable",
      });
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
