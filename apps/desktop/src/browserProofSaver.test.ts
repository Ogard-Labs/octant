import { MAX_BROWSER_CAPTURES_PER_THREAD, MAX_BROWSER_RECORDING_BYTES } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { BrowserProofSaverError, createBrowserProofSaver } from "./browserProofSaver";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

function saver(overrides: Record<string, unknown> = {}) {
  const window = { isDestroyed: () => false, once: () => undefined };
  const write = vi.fn(async (_path: string, _bytes: Uint8Array) => undefined);
  const showOpenDialog = vi
    .fn()
    .mockResolvedValue({ canceled: false, filePaths: ["/Users/demo/Pictures/pr-12"] });
  const saver = createBrowserProofSaver({
    dialog: { showOpenDialog },
    defaultDirectory: "/Users/demo/Downloads",
    resolveOwnedWindow: () => window,
    exists: async () => false,
    write,
    ...overrides,
  });
  // Chooses the folder for the files' places and types, then writes each in a
  // call of its own, as the preload does.
  const save = async (event: { readonly sender: unknown }, pictures: unknown): Promise<unknown> => {
    const files = Array.isArray(pictures)
      ? pictures.map((picture: unknown) => {
          if (typeof picture !== "object" || picture === null) return picture;
          const { dataUrl, ...rest } = picture as Record<string, unknown>;
          return {
            ...rest,
            mime: typeof dataUrl === "string" ? (/^data:([^;,]*)/.exec(dataUrl)?.[1] ?? "") : "",
          };
        })
      : pictures;
    const chosen = await saver.choose(event, files);
    if (chosen.kind !== "chosen" || !Array.isArray(pictures)) return chosen;
    let answer: unknown;
    for (const picture of pictures as ReadonlyArray<Record<string, unknown>>)
      answer = await saver.write(event, { saveId: chosen.saveId, ...picture });
    return answer;
  };
  return { save, saver, write, showOpenDialog };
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

  it("writes only the files the person chose a folder for, of the type named, from the window that chose", async () => {
    const owner = { isDestroyed: () => false, once: () => undefined };
    const other = { isDestroyed: () => false, once: () => undefined };
    const { saver: proof, write } = saver({
      resolveOwnedWindow: (sender: unknown) => (sender === "owner" ? owner : other),
    });
    const chosen = await proof.choose({ sender: "owner" }, [{ fileNumber: 1, mime: "image/png" }]);
    if (chosen.kind !== "chosen") throw new Error(chosen.kind);
    for (const [sender, picture] of [
      ["owner", { saveId: chosen.saveId, fileNumber: 2, dataUrl: PNG }],
      ["owner", { saveId: chosen.saveId, fileNumber: 1, dataUrl: "data:image/gif;base64,R0lG" }],
      ["owner", { saveId: "another", fileNumber: 1, dataUrl: PNG }],
      ["other", { saveId: chosen.saveId, fileNumber: 1, dataUrl: PNG }],
    ] as const) {
      await expect(proof.write({ sender }, picture)).rejects.toBeInstanceOf(BrowserProofSaverError);
    }
    expect(write).not.toHaveBeenCalled();
    await expect(
      proof.write({ sender: "owner" }, { saveId: chosen.saveId, fileNumber: 1, dataUrl: PNG }),
    ).resolves.toEqual({ kind: "saved", count: 1, folderName: "pr-12" });
    // Written once: the same file again is refused.
    await expect(
      proof.write({ sender: "owner" }, { saveId: chosen.saveId, fileNumber: 1, dataUrl: PNG }),
    ).rejects.toBeInstanceOf(BrowserProofSaverError);
  });

  it("forgets an unfinished save when its window closes", async () => {
    const closed: Array<() => void> = [];
    const owner = {
      isDestroyed: () => false,
      once: (_event: "closed", listener: () => void) => closed.push(listener),
    };
    const { saver: proof, write } = saver({ resolveOwnedWindow: () => owner });
    const chosen = await proof.choose({ sender: "owner" }, [
      { fileNumber: 1, mime: "image/png" },
      { fileNumber: 2, mime: "image/png" },
    ]);
    if (chosen.kind !== "chosen") throw new Error(chosen.kind);
    await proof.write({ sender: "owner" }, { saveId: chosen.saveId, fileNumber: 1, dataUrl: PNG });
    expect(closed).toHaveLength(1);
    for (const listener of closed) listener();
    await expect(
      proof.write({ sender: "owner" }, { saveId: chosen.saveId, fileNumber: 2, dataUrl: PNG }),
    ).rejects.toBeInstanceOf(BrowserProofSaverError);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("keeps no save for a window that closed while its folder was being picked", async () => {
    let destroyed = false;
    const once = vi.fn();
    const owner = { isDestroyed: () => destroyed, once };
    const showOpenDialog = vi.fn(async () => {
      // The window closes while the picker is open.
      destroyed = true;
      return { canceled: false, filePaths: ["/Users/demo/Pictures/pr-12"] };
    });
    const { saver: proof } = saver({ resolveOwnedWindow: () => owner, dialog: { showOpenDialog } });
    expect(await proof.choose({ sender: "owner" }, [{ fileNumber: 1, mime: "image/png" }])).toEqual(
      { kind: "cancelled" },
    );
    expect(once).not.toHaveBeenCalled();
  });
});
