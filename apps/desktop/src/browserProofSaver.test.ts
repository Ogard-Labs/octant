import { MAX_BROWSER_CAPTURES_PER_THREAD, MAX_BROWSER_RECORDING_BYTES } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { BrowserProofSaverError, createBrowserProofSaver } from "./browserProofSaver";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

function saver(overrides: Record<string, unknown> = {}) {
  const write = vi.fn(async (_path: string, _bytes: Uint8Array) => undefined);
  const showOpenDialog = vi
    .fn()
    .mockResolvedValue({ canceled: false, filePaths: ["/Users/demo/Pictures/pr-12"] });
  const save = createBrowserProofSaver({
    dialog: { showOpenDialog },
    defaultDirectory: "/Users/demo/Downloads",
    resolveOwnedWindow: () => ({ isDestroyed: () => false }),
    exists: async () => false,
    write,
    ...overrides,
  });
  return { save, write, showOpenDialog };
}

describe("createBrowserProofSaver", () => {
  it("writes numbered files into the folder the person picked and answers no path", async () => {
    const { save, write, showOpenDialog } = saver();
    const result = await save({ sender: {} }, [
      { fileNumber: 1, dataUrl: PNG },
      { fileNumber: 2, dataUrl: "data:image/jpeg;base64,/9j/4AAQ" },
    ]);
    expect(showOpenDialog).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        defaultPath: "/Users/demo/Downloads",
        properties: ["openDirectory", "createDirectory", "dontAddToRecent"],
      }),
    );
    expect(write.mock.calls.map(([path]) => path)).toEqual([
      "/Users/demo/Pictures/pr-12/browser-check-01.png",
      "/Users/demo/Pictures/pr-12/browser-check-02.jpg",
    ]);
    expect(result).toEqual({ kind: "saved", count: 2, folderName: "pr-12" });
    expect(JSON.stringify(result)).not.toContain("/Users/demo");
  });

  it("names and saves a video recording as .webm, as large as a recording may be, and refuses one larger", async () => {
    const { save, write } = saver();
    const fits = `data:video/webm;base64,${"A".repeat(Math.ceil(MAX_BROWSER_RECORDING_BYTES / 3) * 4)}`;
    await save({ sender: {} }, [{ fileNumber: 1, dataUrl: fits }]);
    expect(write.mock.calls[0]?.[0]).toBe("/Users/demo/Pictures/pr-12/browser-check-01.webm");
    const larger = `data:video/webm;base64,${"A".repeat(Math.ceil(MAX_BROWSER_RECORDING_BYTES / 3) * 4 + 4)}`;
    await expect(save({ sender: {} }, [{ fileNumber: 1, dataUrl: larger }])).rejects.toBeInstanceOf(
      BrowserProofSaverError,
    );
  });

  it("still saves an older animated PNG recording as .png", async () => {
    const { save, write } = saver();
    await save({ sender: {} }, [{ fileNumber: 3, dataUrl: PNG }]);
    expect(write.mock.calls[0]?.[0]).toBe("/Users/demo/Pictures/pr-12/browser-check-03.png");
  });

  it("writes nothing when the person cancels the picker", async () => {
    const { save, write } = saver({
      dialog: { showOpenDialog: vi.fn().mockResolvedValue({ canceled: true, filePaths: [] }) },
    });
    await expect(save({ sender: {} }, [{ fileNumber: 1, dataUrl: PNG }])).resolves.toEqual({
      kind: "cancelled",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("never overwrites: a name already in the folder stops the whole save", async () => {
    const { save, write } = saver({
      exists: async (path: string) => path.endsWith("browser-check-02.png"),
    });
    await expect(
      save({ sender: {} }, [
        { fileNumber: 1, dataUrl: PNG },
        { fileNumber: 2, dataUrl: PNG },
      ]),
    ).rejects.toThrow(/browser-check-02\.png is already in that folder/);
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses a window it does not own before it opens a dialog", async () => {
    const { save, showOpenDialog } = saver({ resolveOwnedWindow: () => undefined });
    await expect(save({ sender: {} }, [{ fileNumber: 1, dataUrl: PNG }])).rejects.toBeInstanceOf(
      BrowserProofSaverError,
    );
    expect(showOpenDialog).not.toHaveBeenCalled();
  });

  it("refuses a request that names a path, a non-image, or a number out of range", async () => {
    const { save, showOpenDialog } = saver();
    for (const bad of [
      [],
      "not a list",
      [{ fileNumber: 1, dataUrl: PNG, path: "/etc/passwd" }],
      [{ fileNumber: 1, dataUrl: "data:text/html;base64,AAAA" }],
      [{ fileNumber: 0, dataUrl: PNG }],
      [{ fileNumber: MAX_BROWSER_CAPTURES_PER_THREAD + 1, dataUrl: PNG }],
      [
        { fileNumber: 1, dataUrl: PNG },
        { fileNumber: 1, dataUrl: PNG },
      ],
      Array.from({ length: MAX_BROWSER_CAPTURES_PER_THREAD + 1 }, (_, index) => ({
        fileNumber: index + 1,
        dataUrl: PNG,
      })),
    ]) {
      await expect(save({ sender: {} }, bad)).rejects.toBeInstanceOf(BrowserProofSaverError);
    }
    expect(showOpenDialog).not.toHaveBeenCalled();
  });
});
