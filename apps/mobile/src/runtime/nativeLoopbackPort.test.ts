import { describe, expect, it, vi } from "vitest";
import { nativeLoopbackPort } from "./nativeLoopbackPort";
import {
  nativePinnedTlsExchangePort,
  type OctantPinnedTlsNativeModule,
} from "./pinnedTlsExchangePort";

const base: OctantPinnedTlsNativeModule = {
  resolve: async () => [],
  open: async () => ({ status: "opened", servedPin: "pin" }),
  read: async () => ({ status: "end" }),
  cancel: () => undefined,
};

function withLoopback(answers: { readonly port?: unknown; readonly read?: unknown }) {
  const calls = {
    loopbackOpen: vi.fn(async () => answers.port ?? 50_123),
    loopbackAccept: vi.fn(async (): Promise<unknown> => 7),
    loopbackRead: vi.fn(async () => answers.read),
    loopbackWrite: vi.fn(async (): Promise<unknown> => true),
    loopbackEnd: vi.fn(),
    loopbackClose: vi.fn(),
    loopbackStop: vi.fn(),
  };
  return { calls, listen: nativeLoopbackPort({ ...base, ...calls }) };
}

describe("the phone's loopback port over the native module", () => {
  it("is absent in a build whose module has none", () => {
    expect(nativeLoopbackPort(base)).toBeUndefined();
  });

  it("carries bytes as base64 and keeps each connection apart", async () => {
    const { calls, listen } = withLoopback({ read: Buffer.from("GET").toString("base64") });
    const listener = await listen?.();
    expect(listener?.port).toBe(50_123);
    const socket = await listener?.accept();
    await expect(socket?.read()).resolves.toEqual(new Uint8Array(Buffer.from("GET")));
    await expect(socket?.write(new Uint8Array([1, 2]))).resolves.toBe(true);
    socket?.end();
    socket?.close();
    listener?.stop();
    const id = expect.stringMatching(/^loopback-\d+$/);
    expect(calls.loopbackRead).toHaveBeenCalledWith(id, 7);
    expect(calls.loopbackWrite).toHaveBeenCalledWith(id, 7, "AQI=");
    expect(calls.loopbackEnd).toHaveBeenCalledWith(id, 7);
    expect(calls.loopbackClose).toHaveBeenCalledWith(id, 7);
    expect(calls.loopbackStop).toHaveBeenCalledWith(id);
  });

  it("reads an answer the module should never give as nothing", async () => {
    for (const port of [null, "50123", 0, 70_000, 1.5]) {
      const { calls, listen } = withLoopback({ port: port ?? "none" });
      await expect(listen?.()).resolves.toBeUndefined();
      expect(calls.loopbackStop).toHaveBeenCalledTimes(1);
    }
    const { calls, listen } = withLoopback({ read: { bytes: 1 } });
    calls.loopbackWrite.mockResolvedValue("yes");
    const listener = await listen?.();
    const socket = await listener?.accept();
    await expect(socket?.read()).resolves.toBeUndefined();
    await expect(socket?.write(new Uint8Array(1))).resolves.toBe(false);
    calls.loopbackAccept.mockResolvedValue(null);
    await expect(listener?.accept()).resolves.toBeUndefined();
  });
});

describe("more bytes on an open exchange", () => {
  const request = {
    address: "100.101.102.103",
    port: 8443,
    serverName: undefined,
    pins: ["pin"],
    request: new Uint8Array(0),
    signal: undefined,
  };

  it("sends them where the module can, and offers nothing where it cannot", async () => {
    const write = vi.fn(async () => true);
    const opening = await nativePinnedTlsExchangePort({ ...base, write }).open(request);
    if (opening.status !== "opened") throw new Error(opening.status);
    await expect(opening.send?.(new Uint8Array([3]))).resolves.toBe(true);
    expect(write).toHaveBeenCalledWith(expect.any(String), "Aw==");

    const older = await nativePinnedTlsExchangePort(base).open(request);
    if (older.status !== "opened") throw new Error(older.status);
    expect(older.send).toBeUndefined();
  });
});
