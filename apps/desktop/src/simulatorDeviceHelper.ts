import { spawn as spawnProcess } from "node:child_process";
import {
  decodeSimulatorUiDescription,
  type SimulatorUiDescription,
} from "@octant/contracts/simulator-device";
import type { FingerPath } from "./pinchPath";
import {
  createNativeHelperShutdown,
  type NativeHelperChild,
  type NativeHelperStopOutcome,
} from "./nativeHelperShutdown";

export interface ScreenSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Which way a Simulator's screen is drawn. In `landscape-left` the top edge of
 * the device is on the left.
 */
export type ScreenFacing = "portrait" | "upside-down" | "landscape-left" | "landscape-right";

const SCREEN_FACINGS: ReadonlySet<unknown> = new Set<ScreenFacing>([
  "portrait",
  "upside-down",
  "landscape-left",
  "landscape-right",
]);

/** The screen a finger goes to, on a Simulator that folds. Absent, it is the main one. */
interface OnScreen {
  readonly screen?: ScreenSize;
}

/**
 * Input the device helper delivers to one booted Simulator. Coordinates are
 * fractions of the screen from its top-left corner, so a caller never needs
 * the device's pixel size or the chrome of any window.
 */
export type DeviceHelperRequest =
  /** Asks the helper what it is attached to; delivers nothing. */
  | { readonly op: "hello" }
  /** With `holdMs` the finger stays down that long, which the device reads as a long press. */
  | ({
      readonly op: "tap";
      readonly x: number;
      readonly y: number;
      readonly holdMs?: number;
    } & OnScreen)
  /** Two fingers that go down, move and lift together. */
  | ({
      readonly op: "pinch";
      readonly first: FingerPath;
      readonly second: FingerPath;
      readonly durationMs: number;
    } & OnScreen)
  | ({
      readonly op: "swipe";
      readonly fromX: number;
      readonly fromY: number;
      readonly toX: number;
      readonly toY: number;
      readonly durationMs?: number;
    } & OnScreen)
  | ({
      readonly op: "touch";
      readonly phase: "down" | "move" | "up";
      readonly x: number;
      readonly y: number;
    } & OnScreen)
  | {
      readonly op: "stream-start";
      readonly maxHeight: number;
      readonly quality: number;
      readonly framesPerSecond: number;
    }
  | { readonly op: "stream-stop" }
  | { readonly op: "text"; readonly text: string }
  | { readonly op: "key"; readonly key: string }
  /** A raw HID keyboard usage with modifier usages (224–231) held around it. */
  | { readonly op: "key"; readonly usage: number; readonly modifiers: ReadonlyArray<number> }
  | { readonly op: "button"; readonly button: "home" | "lock" | "volume-up" | "volume-down" }
  /**
   * Hands touch and buttons back to the Simulator's legacy input services
   * after Xcode's Device Hub took them. This restarts the guest's home screen
   * and closes running apps, so it runs only when a person asks for it.
   */
  | { readonly op: "repair-input" }
  /**
   * Sets the Simulator's orientation through the managed serve-sim stream.
   * Without an orientation the helper turns it away from the one serve-sim
   * reports, which the streamed picture's size cannot tell (it stays portrait).
   */
  | { readonly op: "rotate"; readonly orientation?: "portrait" | "landscape" }
  /** Reads which way the Simulator shows its screen now, from a screenshot's size; changes nothing. */
  | { readonly op: "orientation" }
  /** Reads which way the screen's content is drawn now, to turn a point with; changes nothing. */
  | ({ readonly op: "facing" } & OnScreen)
  /** Sets the hinge of a Simulator that folds: 0 is shut and 180 is flat. */
  | { readonly op: "fold"; readonly degrees: number }
  /** Reads the hinge angle of a Simulator that folds; changes nothing. */
  | { readonly op: "read-fold" }
  /** Reads the booted Simulator's live accessibility hierarchy in tap pixels; changes nothing. */
  | {
      readonly op: "describe-ui";
      /**
       * The screen that is lit, on a Simulator that folds. The helper itself
       * knows only the size of the one a device type calls its main screen.
       */
      readonly screen?: ScreenSize;
      readonly feedback?: true;
      readonly maxElements?: number;
      readonly timeoutMs?: number;
    };

export type DeviceHelperReply =
  | {
      readonly status: "delivered";
      /** The device's screen in pixels, when the helper reported one. */
      readonly screen?: ScreenSize;
      /** After a `hello`: the device has a hinge, and `screen` is its outer one. */
      readonly folds?: true;
      /** The screen's size can change without this helper being asked to change it. */
      readonly screenMayChange?: true;
      /** After a rotate: which way the Simulator sits now. */
      readonly orientation?: "portrait" | "landscape";
      /** After a `facing`: which way the screen's content is drawn. */
      readonly facing?: ScreenFacing;
      /** After a fold or a fold read: the hinge angle. */
      readonly foldDegrees?: number;
      /** After typed text: it went in through the Simulator's pasteboard, not as keys. */
      readonly pasted?: true;
      /** After a `describe-ui`: the Simulator's on-screen accessibility elements in tap pixels. */
      readonly ui?: SimulatorUiDescription;
    }
  /** The helper answered and refused: a bad request, or a Simulator it cannot reach. */
  | { readonly status: "refused"; readonly code: string; readonly message: string }
  /** No answer came: the helper is missing, died, or outlived its budget. */
  | { readonly status: "unavailable"; readonly message: string };

export interface DeviceWatchOptions {
  readonly maxHeight: number;
  readonly quality: number;
  readonly framesPerSecond: number;
}

export interface DeviceViewer {
  /** One whole JPEG of the Simulator's screen. */
  readonly onFrame: (jpeg: Uint8Array) => void;
  /** The stream ended; no more frames will come. Not called after `stop()`. */
  readonly onEnd: () => void;
}

export type DeviceWatch =
  | {
      readonly status: "watching";
      readonly stop: () => void;
      /** Which way the Simulator sat when the watch began, when the helper read it. */
      readonly orientation?: "portrait" | "landscape";
    }
  | { readonly status: "refused"; readonly code: string; readonly message: string }
  | { readonly status: "unavailable"; readonly message: string };

/** The part of a child process this module uses, so a test can stand one in. */
export interface DeviceHelperChild extends NativeHelperChild {
  readonly stdin: {
    write(chunk: Uint8Array): unknown;
    end(): unknown;
    on(event: "error", listener: () => void): unknown;
    off(event: "error", listener: () => void): unknown;
  };
  readonly stdout: {
    on(event: "data", listener: (chunk: Uint8Array) => void): unknown;
    off(event: "data", listener: (chunk: Uint8Array) => void): unknown;
    on(event: "error", listener: () => void): unknown;
    off(event: "error", listener: () => void): unknown;
  };
  /** File descriptor 3: length-prefixed JPEG frames while a stream is running. */
  readonly frames: {
    on(event: "data", listener: (chunk: Uint8Array) => void): unknown;
    off(event: "data", listener: (chunk: Uint8Array) => void): unknown;
    on(event: "error", listener: () => void): unknown;
    off(event: "error", listener: () => void): unknown;
  };
}

export interface SimulatorDeviceHelpersOptions {
  readonly helperPath: string;
  readonly spawn?: (helperPath: string, simulatorId: string) => DeviceHelperChild;
  /** A helper with no request for this long is stopped; the next request starts a new one. */
  readonly idleMs?: number;
  readonly stopGraceMs?: number;
}

interface PendingReply {
  readonly settle: (reply: DeviceHelperReply) => void;
  /** Unset while the deadline has not begun: a request that waits behind an input. */
  timer: ReturnType<typeof setTimeout> | undefined;
  readonly timeoutMs: number;
  /**
   * Sends something to the device. A screen lookup and starting or stopping
   * the stream do not.
   */
  readonly delivers: boolean;
}

interface RunningHelper {
  readonly child: DeviceHelperChild;
  readonly shutdown: ReturnType<typeof createNativeHelperShutdown>;
  stopping: boolean;
  readonly pending: Map<number, PendingReply>;
  readonly viewers: Set<DeviceViewer>;
  buffered: Buffer;
  bufferedFrames: Buffer;
  /** The newest frame of the running stream, for a viewer who joins a still screen. */
  latestFrame: Uint8Array | undefined;
  nextId: number;
  idle: ReturnType<typeof setTimeout> | undefined;
  /** Settles once the helper has answered the viewers' shared `stream-start`. */
  streaming: Promise<DeviceHelperReply> | undefined;
}

const SIMULATOR_ID = /^[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$/;
const MAXIMUM_REPLY_BYTES = 262_144;
const MAXIMUM_FRAME_BYTES = 8 * 1024 * 1024;
/** A stream stop the helper has not answered by now never will be. */
const STREAM_STOP_MS = 20_000;
const DEFAULT_IDLE_MS = 120_000;

function frame(value: Record<string, unknown>): Buffer {
  const payload = Buffer.from(JSON.stringify(value));
  const header = Buffer.alloc(4);
  header.writeUInt32BE(payload.length);
  return Buffer.concat([header, payload]);
}

function isScreenFacing(value: unknown): value is ScreenFacing {
  return SCREEN_FACINGS.has(value);
}

function replyFrom(value: unknown): DeviceHelperReply {
  if (typeof value !== "object" || value === null) {
    return {
      status: "unavailable",
      message: "The device helper answered with something unreadable.",
    };
  }
  const reply = value as {
    readonly ok?: unknown;
    readonly code?: unknown;
    readonly message?: unknown;
    readonly device?: {
      readonly screen?: { readonly width?: unknown; readonly height?: unknown };
      readonly folds?: unknown;
    };
    readonly facing?: unknown;
    readonly elements?: unknown;
    readonly total?: unknown;
    readonly truncated?: unknown;
  };
  if (reply.ok === true) {
    if (reply.elements !== undefined) {
      try {
        return {
          status: "delivered",
          ui: decodeSimulatorUiDescription({
            elements: reply.elements,
            total: reply.total,
            truncated: reply.truncated,
          }),
        };
      } catch {
        return {
          status: "unavailable",
          message: "The device helper answered with an unreadable UI hierarchy.",
        };
      }
    }
    if (isScreenFacing(reply.facing)) return { status: "delivered", facing: reply.facing };
    const width = reply.device?.screen?.width;
    const height = reply.device?.screen?.height;
    return typeof width === "number" && typeof height === "number" && width > 0 && height > 0
      ? {
          status: "delivered",
          screen: { width, height },
          ...(reply.device?.folds === true ? { folds: true } : {}),
        }
      : { status: "delivered" };
  }
  return {
    status: "refused",
    code: typeof reply.code === "string" ? reply.code : "failed",
    message: typeof reply.message === "string" ? reply.message : "The device helper refused.",
  };
}

/**
 * Owns one device helper process per Simulator, started on first use and
 * stopped when idle or when the desktop quits. The helper exits on its own
 * when its stdin closes, so a desktop that dies takes its helpers with it.
 */
export function createSimulatorDeviceHelpers(options: SimulatorDeviceHelpersOptions) {
  const spawn =
    options.spawn ??
    ((helperPath: string, simulatorId: string): DeviceHelperChild => {
      const child = spawnProcess(helperPath, [simulatorId], {
        stdio: ["pipe", "pipe", "ignore", "pipe"],
      });
      const frames = child.stdio[3];
      if (
        child.stdin === null ||
        child.stdout === null ||
        frames === null ||
        frames === undefined
      ) {
        child.kill();
        throw new Error("The device helper started without its pipes.");
      }
      return {
        get pid() {
          return child.pid;
        },
        get exitCode() {
          return child.exitCode;
        },
        get signalCode() {
          return child.signalCode;
        },
        stdin: child.stdin,
        stdout: child.stdout,
        frames,
        on: (event, listener) => child.on(event, listener),
        off: (event, listener) => child.off(event, listener),
        kill: (signal) => child.kill(signal),
      };
    });
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const running = new Map<string, RunningHelper>();
  let disposed = false;
  let disposing: Promise<NativeHelperStopOutcome> | undefined;

  function stop(
    simulatorId: string,
    helper: RunningHelper,
    message: string,
  ): Promise<NativeHelperStopOutcome> {
    if (helper.stopping) return helper.shutdown.stop();
    helper.stopping = true;
    if (helper.idle !== undefined) clearTimeout(helper.idle);
    for (const [, waiting] of helper.pending) {
      clearTimeout(waiting.timer);
      waiting.settle({ status: "unavailable", message });
    }
    helper.pending.clear();
    const viewers = [...helper.viewers];
    helper.viewers.clear();
    for (const viewer of viewers) viewer.onEnd();
    return helper.shutdown.stop();
  }

  /**
   * The helper answers in order and cannot be asked to drop a request, and a
   * deadline that passes stops it, except for optional feedback. A live
   * view's screen lookup, stream start
   * or stream stop waiting behind an input would therefore stop the helper
   * under that input, which may already have typed part of its text. So a
   * request that sends nothing to the device begins its deadline only once
   * nothing being delivered is ahead of it; the input's own deadline is what
   * catches a helper that truly hangs.
   */
  function beginDeadlines(simulatorId: string, helper: RunningHelper): void {
    for (const waiting of helper.pending.values()) {
      if (waiting.delivers) return;
      waiting.timer ??= setTimeout(
        () => stop(simulatorId, helper, "The device helper did not answer in time."),
        waiting.timeoutMs,
      );
    }
  }

  /** Starts the idle clock: nothing is waiting on this helper any more. */
  function restIdle(simulatorId: string, helper: RunningHelper): void {
    if (helper.idle !== undefined) clearTimeout(helper.idle);
    helper.idle = undefined;
    // A helper someone is watching is in use even when no input arrives.
    if (helper.viewers.size > 0) return;
    helper.idle = setTimeout(
      () => stop(simulatorId, helper, "The device helper was stopped while idle."),
      idleMs,
    );
  }

  function start(simulatorId: string): RunningHelper {
    const child = spawn(options.helperPath, simulatorId);
    const shutdown = createNativeHelperShutdown({
      child,
      closeGracefully: () => {
        child.stdin.end();
      },
      gracefulMs: 0,
      terminateMs: options.stopGraceMs ?? 2_000,
      killMs: options.stopGraceMs ?? 2_000,
    });
    const helper: RunningHelper = {
      child,
      shutdown,
      stopping: false,
      pending: new Map(),
      viewers: new Set(),
      buffered: Buffer.alloc(0),
      bufferedFrames: Buffer.alloc(0),
      latestFrame: undefined,
      nextId: 1,
      idle: undefined,
      streaming: undefined,
    };
    const receiveFrames = (chunk: Uint8Array) => {
      if (helper.stopping || shutdown.state() === "exited") return;
      helper.bufferedFrames = Buffer.concat([helper.bufferedFrames, chunk]);
      while (helper.bufferedFrames.length >= 4) {
        const length = helper.bufferedFrames.readUInt32BE(0);
        if (length > MAXIMUM_FRAME_BYTES) {
          stop(simulatorId, helper, "The device helper sent an oversized frame.");
          return;
        }
        if (helper.bufferedFrames.length < length + 4) return;
        // Copied: the viewers keep the frame after this buffer moves on.
        const jpeg = Uint8Array.from(helper.bufferedFrames.subarray(4, length + 4));
        helper.bufferedFrames = helper.bufferedFrames.subarray(length + 4);
        // Kept only for a stream somebody is watching or waiting for. A stop is
        // queued, not instant, so the ending stream can present once more after
        // the last viewer left; kept, that frame was the first thing the next
        // viewer saw, however long ago it was taken.
        if (helper.viewers.size > 0 || helper.streaming !== undefined) helper.latestFrame = jpeg;
        for (const viewer of helper.viewers) viewer.onFrame(jpeg);
      }
    };
    helper.child.frames.on("data", receiveFrames);
    const receiveReplies = (chunk: Uint8Array) => {
      if (helper.stopping || shutdown.state() === "exited") return;
      helper.buffered = Buffer.concat([helper.buffered, chunk]);
      while (helper.buffered.length >= 4) {
        const length = helper.buffered.readUInt32BE(0);
        if (length > MAXIMUM_REPLY_BYTES) {
          stop(simulatorId, helper, "The device helper sent an oversized reply.");
          return;
        }
        if (helper.buffered.length < length + 4) return;
        const payload = helper.buffered.subarray(4, length + 4);
        helper.buffered = helper.buffered.subarray(length + 4);
        let value: unknown;
        try {
          value = JSON.parse(payload.toString("utf8"));
        } catch {
          stop(simulatorId, helper, "The device helper sent a reply that is not JSON.");
          return;
        }
        const id = (value as { readonly id?: unknown } | null)?.id;
        const waiting = typeof id === "number" ? helper.pending.get(id) : undefined;
        if (waiting === undefined || typeof id !== "number") continue;
        helper.pending.delete(id);
        clearTimeout(waiting.timer);
        if (helper.pending.size === 0) restIdle(simulatorId, helper);
        else beginDeadlines(simulatorId, helper);
        waiting.settle(replyFrom(value));
      }
    };
    helper.child.stdout.on("data", receiveReplies);
    const gone = () => stop(simulatorId, helper, "The device helper stopped before it answered.");
    helper.child.on("exit", gone);
    helper.child.on("error", gone);
    void shutdown.exited.then(() => {
      stop(simulatorId, helper, "The device helper stopped before it answered.");
      helper.child.stdout.off("data", receiveReplies);
      helper.child.frames.off("data", receiveFrames);
      helper.child.off("exit", gone);
      if (running.get(simulatorId) === helper) running.delete(simulatorId);
    });
    // A helper that dies under a write reports EPIPE on the stream, later, and
    // not from `write`. With no listener that is an unhandled error event,
    // which would take the desktop's main process down with the helper.
    helper.child.stdin.on("error", gone);
    helper.child.stdout.on("error", gone);
    helper.child.frames.on("error", gone);
    void shutdown.closed.then(() => {
      helper.child.off("error", gone);
      helper.child.stdin.off("error", gone);
      helper.child.stdout.off("error", gone);
      helper.child.frames.off("error", gone);
    });
    running.set(simulatorId, helper);
    return helper;
  }

  function ask(
    simulatorId: string,
    helper: RunningHelper,
    request: DeviceHelperRequest,
    timeoutMs: number,
    cancelled?: AbortSignal,
  ): Promise<DeviceHelperReply> {
    if (helper.stopping || helper.shutdown.state() !== "running") {
      return Promise.resolve({
        status: "unavailable",
        message: "The device helper is still stopping.",
      });
    }
    const optional = request.op === "describe-ui" && request.feedback;
    if (optional && helper.pending.size > 0) {
      return Promise.resolve({ status: "unavailable", message: "The device helper is busy." });
    }
    // A helper with a request in hand is not idle, however long the request
    // takes; the clock starts again when the last answer arrives.
    if (helper.idle !== undefined) clearTimeout(helper.idle);
    helper.idle = undefined;
    const id = helper.nextId;
    helper.nextId += 1;
    const delivers =
      request.op !== "hello" &&
      request.op !== "stream-start" &&
      request.op !== "stream-stop" &&
      request.op !== "describe-ui" &&
      request.op !== "facing";
    return new Promise<DeviceHelperReply>((resolve) => {
      const expire = (message: string) => {
        const waiting = helper.pending.get(id);
        if (waiting === undefined) return;
        // Cancelling an effect must stop the helper before any more of it lands.
        // Feedback delivers nothing. Forget its reply by ID so it cannot stop
        // the next input or end an existing viewer's stream.
        if (!optional) {
          void stop(simulatorId, helper, message);
          return;
        }
        helper.pending.delete(id);
        clearTimeout(waiting.timer);
        if (helper.pending.size === 0) restIdle(simulatorId, helper);
        waiting.settle({ status: "unavailable", message });
      };
      const onCancel = () => expire("The action was cancelled.");
      cancelled?.addEventListener("abort", onCancel, { once: true });
      const settle = (reply: DeviceHelperReply) => {
        cancelled?.removeEventListener("abort", onCancel);
        resolve(reply);
      };
      helper.pending.set(id, {
        settle,
        // Feedback never queues behind input. Other reads wait for beginDeadlines.
        timer:
          delivers || optional
            ? setTimeout(() => expire("The device helper did not answer in time."), timeoutMs)
            : undefined,
        timeoutMs,
        delivers,
      });
      beginDeadlines(simulatorId, helper);
      try {
        const command = optional ? { ...request, feedback: undefined } : request;
        helper.child.stdin.write(frame({ ...command, id }));
      } catch {
        stop(simulatorId, helper, "The device helper stopped before it answered.");
      }
    });
  }

  return {
    /**
     * Delivers one input and resolves when the helper says it landed, refused,
     * or `timeoutMs` passed. Only a disposable feedback read can time out
     * without stopping the helper.
     */
    send(
      simulatorId: string,
      request: DeviceHelperRequest,
      timeoutMs: number,
      cancelled?: AbortSignal,
    ): Promise<DeviceHelperReply> {
      if (cancelled?.aborted === true) {
        return Promise.resolve({ status: "unavailable", message: "The action was cancelled." });
      }
      if (disposed) {
        return Promise.resolve({ status: "unavailable", message: "The desktop is shutting down." });
      }
      if (!SIMULATOR_ID.test(simulatorId)) {
        return Promise.resolve({
          status: "refused",
          code: "no-such-device",
          message: "That is not a Simulator identifier.",
        });
      }
      let helper: RunningHelper;
      try {
        const existing = running.get(simulatorId);
        if (existing?.shutdown.state() === "stopping") {
          return Promise.resolve({
            status: "unavailable",
            message: "The device helper is still stopping.",
          });
        }
        helper = existing?.shutdown.state() === "running" ? existing : start(simulatorId);
      } catch {
        return Promise.resolve({
          status: "unavailable",
          message: "The device helper could not be started.",
        });
      }
      return ask(simulatorId, helper, request, timeoutMs, cancelled);
    },

    /**
     * Shows a viewer the Simulator's screen as it changes. Viewers of one
     * Simulator share a single stream, started with the first viewer's options
     * and stopped with the last viewer; a watched helper is never idle.
     */
    async watch(
      simulatorId: string,
      watchOptions: DeviceWatchOptions,
      viewer: DeviceViewer,
      timeoutMs: number,
    ): Promise<DeviceWatch> {
      if (disposed) return { status: "unavailable", message: "The desktop is shutting down." };
      if (!SIMULATOR_ID.test(simulatorId)) {
        return {
          status: "refused",
          code: "no-such-device",
          message: "That is not a Simulator identifier.",
        };
      }
      let helper: RunningHelper;
      try {
        const existing = running.get(simulatorId);
        if (existing?.shutdown.state() === "stopping") {
          return { status: "unavailable", message: "The device helper is still stopping." };
        }
        helper = existing?.shutdown.state() === "running" ? existing : start(simulatorId);
      } catch {
        return { status: "unavailable", message: "The device helper could not be started." };
      }
      helper.streaming ??= ask(
        simulatorId,
        helper,
        { op: "stream-start", ...watchOptions },
        timeoutMs,
      );
      const started = await helper.streaming;
      if (started.status !== "delivered") {
        if (running.get(simulatorId) === helper) helper.streaming = undefined;
        return started;
      }
      if (
        running.get(simulatorId) !== helper ||
        helper.stopping ||
        helper.shutdown.state() === "exited"
      ) {
        return { status: "unavailable", message: "The device helper stopped before it answered." };
      }
      helper.viewers.add(viewer);
      if (helper.idle !== undefined) clearTimeout(helper.idle);
      // Frames come only when the screen changes, and the helper's first one
      // arrives before its answer does. A viewer is shown the newest frame at
      // once, or a still device would leave it with nothing to draw.
      if (helper.latestFrame !== undefined) viewer.onFrame(helper.latestFrame);
      return {
        status: "watching",
        stop: () => {
          if (!helper.viewers.delete(viewer) || helper.viewers.size > 0) return;
          helper.streaming = undefined;
          helper.latestFrame = undefined;
          if (running.get(simulatorId) === helper) {
            // Its deadline begins once no input is ahead of it (`beginDeadlines`).
            void ask(simulatorId, helper, { op: "stream-stop" }, STREAM_STOP_MS);
          }
        },
      };
    },

    /** True while any input is still waiting for its answer. */
    busy(): boolean {
      for (const helper of running.values()) if (helper.pending.size > 0) return true;
      return false;
    },

    dispose(): Promise<NativeHelperStopOutcome> {
      if (disposing !== undefined) return disposing;
      let settle: (outcome: NativeHelperStopOutcome) => void = () => {};
      disposing = new Promise((resolve) => {
        settle = resolve;
      });
      disposed = true;
      void Promise.all(
        Array.from(running, ([simulatorId, helper]) =>
          stop(simulatorId, helper, "The desktop is shutting down."),
        ),
      ).then((outcomes) => {
        settle(outcomes.find((outcome) => outcome.status === "failed") ?? { status: "stopped" });
      });
      return disposing;
    },
  };
}

export type SimulatorDeviceHelpers = ReturnType<typeof createSimulatorDeviceHelpers>;
