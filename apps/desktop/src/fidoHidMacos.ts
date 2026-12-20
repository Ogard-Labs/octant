/**
 * macOS FIDO USB HID transport backed by `octant-fido-helper` (`IOHIDManager`
 * scoped strictly to usage page `0xF1D0`, usage `0x01`).
 *
 * Spawned on demand when a ceremony begins and terminated when it finishes.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { CTAPHID_PACKET_SIZE, CtapHidError, type CtapHidReportChannel } from "./fidoCtapHid";
import type {
  FidoHidDeviceInfo,
  FidoHidOpenResult,
  FidoHidTransportFactory,
  FidoHidTransportSession,
} from "./fidoHidTransport";

interface HelperEvent {
  readonly type?: string;
  readonly id?: number;
  readonly ok?: boolean;
  readonly error?: string;
  readonly deviceId?: string;
  readonly product?: string;
  readonly vendorId?: number;
  readonly productId?: number;
  readonly data?: string;
}

const HELPER_START_TIMEOUT_MS = 5_000;
const HELPER_COMMAND_TIMEOUT_MS = 5_000;

export function createMacosFidoHidTransport(options: {
  readonly helperPath: string;
  readonly spawnProcess?: (path: string) => ChildProcess;
}): FidoHidTransportFactory {
  const spawnHelper =
    options.spawnProcess ??
    ((path: string) =>
      spawn(path, [], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      }));

  return async (): Promise<FidoHidTransportSession> => {
    const child = spawnHelper(options.helperPath);
    const devices = new Map<string, FidoHidDeviceInfo>();
    const attachedListeners = new Set<(device: FidoHidDeviceInfo) => void>();
    const detachedListeners = new Set<(deviceId: string) => void>();
    const pendingRequests = new Map<
      number,
      {
        readonly resolve: (result: { readonly ok: boolean; readonly error?: string }) => void;
        readonly timer: ReturnType<typeof setTimeout>;
      }
    >();
    const reportQueues = new Map<string, Array<Uint8Array>>();
    const reportWaiters = new Map<
      string,
      Array<{ readonly resolve: (data: Uint8Array) => void; readonly reject: (err: Error) => void }>
    >();

    let nextRequestId = 1;
    let closed = false;
    let lineBuffer = "";

    const failDeviceWaiters = (deviceId: string, error: Error) => {
      const waiters = reportWaiters.get(deviceId);
      if (waiters === undefined) return;
      reportWaiters.delete(deviceId);
      for (const waiter of waiters) waiter.reject(error);
    };

    const failAllPending = (reason: string) => {
      for (const [id, pending] of pendingRequests) {
        clearTimeout(pending.timer);
        pendingRequests.delete(id);
        pending.resolve({ ok: false, error: reason });
      }
      for (const deviceId of Array.from(reportWaiters.keys())) {
        failDeviceWaiters(deviceId, new CtapHidError(reason));
      }
    };

    let markReady: (() => void) | undefined;
    let failReady: ((error: Error) => void) | undefined;
    const readyPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new CtapHidError("FIDO HID helper did not become ready."));
      }, HELPER_START_TIMEOUT_MS);
      markReady = () => {
        clearTimeout(timer);
        resolve();
      };
      failReady = (error) => {
        clearTimeout(timer);
        reject(error);
      };
    });

    const handleEvent = (event: HelperEvent) => {
      if (event.type === "ready") {
        markReady?.();
        return;
      }
      if (event.type === "error") {
        failReady?.(new CtapHidError(event.error ?? "FIDO HID helper error."));
        return;
      }
      if (event.type === "attached" && typeof event.deviceId === "string") {
        const info: FidoHidDeviceInfo = {
          deviceId: event.deviceId,
          product:
            typeof event.product === "string" && event.product.trim() !== ""
              ? event.product
              : "Security key",
          vendorId: typeof event.vendorId === "number" ? event.vendorId : 0,
          productId: typeof event.productId === "number" ? event.productId : 0,
        };
        devices.set(info.deviceId, info);
        for (const listener of attachedListeners) listener(info);
        return;
      }
      if (event.type === "detached" && typeof event.deviceId === "string") {
        devices.delete(event.deviceId);
        reportQueues.delete(event.deviceId);
        failDeviceWaiters(event.deviceId, new CtapHidError("Security key disconnected."));
        for (const listener of detachedListeners) listener(event.deviceId);
        return;
      }
      if (
        event.type === "report" &&
        typeof event.deviceId === "string" &&
        typeof event.data === "string"
      ) {
        const bytes = new Uint8Array(Buffer.from(event.data, "base64"));
        const waiters = reportWaiters.get(event.deviceId);
        const waiter = waiters?.shift();
        if (waiter !== undefined) {
          waiter.resolve(bytes);
        } else {
          let queue = reportQueues.get(event.deviceId);
          if (queue === undefined) {
            queue = [];
            reportQueues.set(event.deviceId, queue);
          }
          if (queue.length < 128) queue.push(bytes);
        }
        return;
      }
      if (event.type === "result" && typeof event.id === "number") {
        const pending = pendingRequests.get(event.id);
        if (pending === undefined) return;
        clearTimeout(pending.timer);
        pendingRequests.delete(event.id);
        pending.resolve({
          ok: event.ok === true,
          ...(typeof event.error === "string" ? { error: event.error } : {}),
        });
      }
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      lineBuffer += chunk;
      let newlineIndex = lineBuffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = lineBuffer.slice(0, newlineIndex).trim();
        lineBuffer = lineBuffer.slice(newlineIndex + 1);
        if (line !== "") {
          try {
            handleEvent(JSON.parse(line) as HelperEvent);
          } catch {
            // Ignore malformed helper output line.
          }
        }
        newlineIndex = lineBuffer.indexOf("\n");
      }
    });

    child.once("error", (error) => {
      failReady?.(error instanceof Error ? error : new CtapHidError(String(error)));
      failAllPending("FIDO HID helper failed.");
    });

    child.once("exit", () => {
      failReady?.(new CtapHidError("FIDO HID helper exited unexpectedly."));
      failAllPending("FIDO HID helper exited.");
    });

    const sendCommand = (
      payload: Record<string, unknown>,
    ): Promise<{ readonly ok: boolean; readonly error?: string }> => {
      if (closed || child.stdin === null || child.stdin.destroyed) {
        return Promise.resolve({ ok: false, error: "helper-closed" });
      }
      const id = nextRequestId;
      nextRequestId += 1;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingRequests.delete(id);
          resolve({ ok: false, error: "helper-timeout" });
        }, HELPER_COMMAND_TIMEOUT_MS);
        pendingRequests.set(id, { resolve, timer });
        try {
          child.stdin?.write(`${JSON.stringify({ ...payload, id })}\n`);
        } catch {
          clearTimeout(timer);
          pendingRequests.delete(id);
          resolve({ ok: false, error: "helper-write-failed" });
        }
      });
    };

    try {
      await readyPromise;
    } catch (error) {
      closed = true;
      child.kill();
      throw error;
    }

    return {
      devices: () => Array.from(devices.values()),
      onDeviceAttached: (listener) => {
        attachedListeners.add(listener);
        return () => attachedListeners.delete(listener);
      },
      onDeviceDetached: (listener) => {
        detachedListeners.add(listener);
        return () => detachedListeners.delete(listener);
      },
      open: async (deviceId): Promise<FidoHidOpenResult> => {
        const res = await sendCommand({ type: "open", deviceId });
        if (!res.ok) {
          if (res.error?.includes("-536870174") === true) {
            return { status: "permission-denied" };
          }
          return { status: "unavailable", reason: res.error ?? "open-failed" };
        }
        let deviceClosed = false;
        const channel: CtapHidReportChannel = {
          writeReport: async (packet) => {
            if (deviceClosed || closed) throw new CtapHidError("HID device is closed.");
            if (packet.byteLength !== CTAPHID_PACKET_SIZE) {
              throw new CtapHidError("Invalid CTAPHID packet size.");
            }
            const writeRes = await sendCommand({
              type: "write",
              deviceId,
              data: Buffer.from(packet.buffer, packet.byteOffset, packet.byteLength).toString(
                "base64",
              ),
            });
            if (!writeRes.ok) {
              throw new CtapHidError(writeRes.error ?? "HID write failed.");
            }
          },
          readReport: async (signal) => {
            if (deviceClosed || closed) throw new CtapHidError("HID device is closed.");
            if (signal?.aborted === true) throw new CtapHidError("Operation aborted.");
            const queued = reportQueues.get(deviceId)?.shift();
            if (queued !== undefined) return queued;
            return await new Promise<Uint8Array>((resolve, reject) => {
              let waiters = reportWaiters.get(deviceId);
              if (waiters === undefined) {
                waiters = [];
                reportWaiters.set(deviceId, waiters);
              }
              const entry = {
                resolve: (data: Uint8Array) => {
                  signal?.removeEventListener("abort", onAbort);
                  resolve(data);
                },
                reject: (err: Error) => {
                  signal?.removeEventListener("abort", onAbort);
                  reject(err);
                },
              };
              const onAbort = () => {
                const list = reportWaiters.get(deviceId);
                if (list !== undefined) {
                  const idx = list.indexOf(entry);
                  if (idx !== -1) list.splice(idx, 1);
                }
                reject(new CtapHidError("Operation aborted."));
              };
              waiters.push(entry);
              signal?.addEventListener("abort", onAbort, { once: true });
            });
          },
          close: async () => {
            if (deviceClosed) return;
            deviceClosed = true;
            reportQueues.delete(deviceId);
            failDeviceWaiters(deviceId, new CtapHidError("HID device closed."));
            if (!closed) {
              await sendCommand({ type: "close", deviceId });
            }
          },
        };
        return { status: "open", channel };
      },
      close: async () => {
        if (closed) return;
        closed = true;
        attachedListeners.clear();
        detachedListeners.clear();
        failAllPending("FIDO HID session closed.");
        try {
          child.stdin?.end('{"type":"quit"}\n');
        } catch {
          // Ignore pipe errors during teardown.
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              // Already exited.
            }
            resolve();
          }, 500);
          child.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
          if (child.exitCode !== null || child.killed) {
            clearTimeout(timer);
            resolve();
          }
        });
      },
    };
  };
}
