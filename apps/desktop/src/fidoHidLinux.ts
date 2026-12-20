/**
 * Linux FIDO USB HID transport over `/sys/class/hidraw` and `/dev/hidraw*`.
 *
 * Pure Node.js filesystem I/O with zero native addons. Filters devices strictly
 * by parsing each device's HID report descriptor for usage page `0xF1D0`,
 * usage `0x01`, and reports `permission-denied` honestly when udev rules do
 * not grant user access to `/dev/hidrawN`.
 */
import { constants as fsConstants } from "node:fs";
import { open as fsOpen, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { CTAPHID_PACKET_SIZE, CtapHidError, type CtapHidReportChannel } from "./fidoCtapHid";
import {
  isFidoHidReportDescriptor,
  type FidoHidDeviceInfo,
  type FidoHidOpenResult,
  type FidoHidTransportFactory,
  type FidoHidTransportSession,
} from "./fidoHidTransport";

const POLL_INTERVAL_MS = 400;
const READ_RETRY_MS = 10;

/** Parse `HID_NAME`, vendorId and productId from Linux `/sys/class/hidraw/hidrawN/device/uevent`. */
export function parseLinuxHidUevent(text: string): {
  readonly product: string;
  readonly vendorId: number;
  readonly productId: number;
} {
  let product = "Security key";
  let vendorId = 0;
  let productId = 0;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("HID_NAME=")) {
      const name = line.slice("HID_NAME=".length).trim();
      if (name !== "") product = name;
    } else if (line.startsWith("HID_ID=")) {
      // Format: BBBB:VVVVVVVV:PPPPPPPP (hex)
      const parts = line.slice("HID_ID=".length).split(":");
      if (parts.length === 3) {
        const parsedVendor = Number.parseInt(parts[1] ?? "", 16);
        const parsedProduct = Number.parseInt(parts[2] ?? "", 16);
        if (Number.isFinite(parsedVendor)) vendorId = parsedVendor;
        if (Number.isFinite(parsedProduct)) productId = parsedProduct;
      }
    }
  }
  return { product, vendorId, productId };
}

export function createLinuxFidoHidTransport(
  options: {
    readonly sysClassHidrawDir?: string;
    readonly devDir?: string;
  } = {},
): FidoHidTransportFactory {
  const sysDir = options.sysClassHidrawDir ?? "/sys/class/hidraw";
  const devDir = options.devDir ?? "/dev";

  const scanDevices = async (): Promise<ReadonlyMap<string, FidoHidDeviceInfo>> => {
    const found = new Map<string, FidoHidDeviceInfo>();
    let entries: ReadonlyArray<string>;
    try {
      entries = await readdir(sysDir);
    } catch {
      return found;
    }
    for (const entry of entries) {
      if (!/^hidraw\d+$/.test(entry)) continue;
      const deviceDir = join(sysDir, entry, "device");
      try {
        const descriptor = await readFile(join(deviceDir, "report_descriptor"));
        if (!isFidoHidReportDescriptor(new Uint8Array(descriptor))) continue;
        let meta = { product: "Security key", vendorId: 0, productId: 0 };
        try {
          meta = parseLinuxHidUevent(await readFile(join(deviceDir, "uevent"), "utf8"));
        } catch {
          // Optional metadata; keep defaults.
        }
        found.set(entry, {
          deviceId: entry,
          product: meta.product,
          vendorId: meta.vendorId,
          productId: meta.productId,
        });
      } catch {
        // Device disappeared or unreadable descriptor; skip.
      }
    }
    return found;
  };

  return async (): Promise<FidoHidTransportSession> => {
    const devices = new Map<string, FidoHidDeviceInfo>();
    const attachedListeners = new Set<(device: FidoHidDeviceInfo) => void>();
    const detachedListeners = new Set<(deviceId: string) => void>();
    let closed = false;

    const refresh = async (): Promise<void> => {
      if (closed) return;
      const current = await scanDevices();
      if (closed) return;
      for (const [id, info] of current) {
        if (!devices.has(id)) {
          devices.set(id, info);
          for (const listener of attachedListeners) listener(info);
        }
      }
      for (const id of Array.from(devices.keys())) {
        if (!current.has(id)) {
          devices.delete(id);
          for (const listener of detachedListeners) listener(id);
        }
      }
    };

    await refresh();
    const pollTimer = setInterval(() => {
      void refresh();
    }, POLL_INTERVAL_MS);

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
        if (!/^hidraw\d+$/.test(deviceId)) {
          return { status: "unavailable", reason: "invalid-device-id" };
        }
        const devPath = join(devDir, deviceId);
        let handle;
        try {
          handle = await fsOpen(devPath, fsConstants.O_RDWR | fsConstants.O_NONBLOCK);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "EACCES" || code === "EPERM") {
            return { status: "permission-denied" };
          }
          return { status: "unavailable", reason: code ?? "open-failed" };
        }

        let handleClosed = false;
        const channel: CtapHidReportChannel = {
          writeReport: async (packet) => {
            if (handleClosed || closed) throw new CtapHidError("HID device is closed.");
            if (packet.byteLength !== CTAPHID_PACKET_SIZE) {
              throw new CtapHidError("Invalid CTAPHID packet size.");
            }
            // Linux hidraw expects a leading 0x00 report-ID byte for unnumbered reports.
            const wire = new Uint8Array(1 + CTAPHID_PACKET_SIZE);
            wire[0] = 0x00;
            wire.set(packet, 1);
            await handle.write(wire, 0, wire.byteLength);
          },
          readReport: async (signal) => {
            const buffer = new Uint8Array(CTAPHID_PACKET_SIZE);
            while (true) {
              if (handleClosed || closed) throw new CtapHidError("HID device is closed.");
              if (signal?.aborted === true) throw new CtapHidError("Operation aborted.");
              try {
                const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, null);
                if (bytesRead > 0) return buffer.slice(0, bytesRead);
              } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (code !== "EAGAIN" && code !== "EWOULDBLOCK") {
                  throw new CtapHidError(`HID read failed (${code ?? "unknown"}).`);
                }
              }
              await new Promise<void>((resolve, reject) => {
                const onAbort = () => {
                  clearTimeout(timer);
                  reject(new CtapHidError("Operation aborted."));
                };
                const timer = setTimeout(() => {
                  signal?.removeEventListener("abort", onAbort);
                  resolve();
                }, READ_RETRY_MS);
                signal?.addEventListener("abort", onAbort, { once: true });
              });
            }
          },
          close: async () => {
            if (handleClosed) return;
            handleClosed = true;
            try {
              await handle.close();
            } catch {
              // Ignore close errors if device was unplugged.
            }
          },
        };
        return { status: "open", channel };
      },
      close: async () => {
        if (closed) return;
        closed = true;
        clearInterval(pollTimer);
        attachedListeners.clear();
        detachedListeners.clear();
      },
    };
  };
}
