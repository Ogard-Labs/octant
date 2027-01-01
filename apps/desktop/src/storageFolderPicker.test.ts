import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { pickStorageFolder } from "./storageFolderPicker";

function setup() {
  const windowId = randomUUID();
  const receiptId = randomUUID();
  const absolutePath = join(resolve("mounted"), "Sync");
  const receipt = { receiptId, expiresAt: Date.now() + 60_000 };
  const options = {
    windowId,
    serverUrl: "http://127.0.0.1:7777/",
    current: vi.fn(() => true),
    choose: vi.fn(async () => ({ canceled: false, filePaths: [absolutePath] })),
    brokerHeaders: vi.fn(() => ({ "x-octant-desktop-secret": "test-only" })),
    fetch: vi.fn(async () => Response.json(receipt, { status: 201 })),
  };
  return { options, receipt, absolutePath };
}
describe("native storage picker", () => {
  it("exchanges just the selected path for a one-use storage receipt", async () => {
    const { options, receipt, absolutePath } = setup();
    const result = await pickStorageFolder(options);
    expect(result).toEqual({ kind: "selected", receiptId: receipt.receiptId, displayName: "Sync" });
    expect(options.fetch).toHaveBeenCalledExactlyOnceWith(
      "http://127.0.0.1:7777/api/desktop/storage-folder-receipts",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        headers: { "x-octant-desktop-secret": "test-only", "content-type": "application/json" },
        body: JSON.stringify({ windowId: options.windowId, absolutePath }),
      }),
    );
  });

  it("withholds the native dialog and secret from untrusted contexts and hosts", async () => {
    for (const serverUrl of [
      "http://provider.invalid/",
      "https://127.0.0.1:2222/",
      "http://user:pass@127.0.0.1:3333/",
    ]) {
      const { options } = setup();
      await expect(pickStorageFolder({ ...options, serverUrl })).rejects.toThrow();
      expect(options.choose).not.toHaveBeenCalled();
      expect(options.brokerHeaders).not.toHaveBeenCalled();
    }
    const { options } = setup();
    options.current.mockReturnValue(false);
    await expect(pickStorageFolder(options)).rejects.toThrow();
    expect(options.choose).not.toHaveBeenCalled();
    expect(options.fetch).not.toHaveBeenCalled();
  });

  it("does nothing on cancellation or if the window or host changes while choosing", async () => {
    const { options, absolutePath } = setup();
    options.choose.mockResolvedValueOnce({ canceled: true, filePaths: [absolutePath] });
    expect(await pickStorageFolder(options)).toEqual({ kind: "cancelled" });
    options.choose.mockResolvedValueOnce({ canceled: false, filePaths: ["one", "two"] });
    await expect(pickStorageFolder(options)).rejects.toThrow();
    options.choose.mockImplementationOnce(async () => {
      options.current.mockReturnValue(false);
      return { canceled: false, filePaths: [absolutePath] };
    });
    await expect(pickStorageFolder(options)).rejects.toThrow();
    expect(options.fetch).not.toHaveBeenCalled();
  });

  it("accepts no path, expired token, extra fields or late reply from the broker", async () => {
    const { options, receipt, absolutePath } = setup();
    for (const reply of [
      { ...receipt, path: absolutePath },
      { ...receipt, expiresAt: 1 },
      { ...receipt, receiptId: absolutePath },
    ]) {
      options.fetch.mockResolvedValueOnce(Response.json(reply, { status: 201 }));
      await expect(pickStorageFolder(options)).rejects.toThrow(
        "Choose an accessible storage folder.",
      );
    }
    options.fetch.mockRejectedValueOnce(new Error(absolutePath));
    await expect(pickStorageFolder(options)).rejects.toThrow(
      "Choose an accessible storage folder.",
    );
    options.fetch.mockImplementationOnce(async () => {
      options.current.mockReturnValue(false);
      return Response.json(receipt, { status: 201 });
    });
    await expect(pickStorageFolder(options)).rejects.toThrow();
  });
});
