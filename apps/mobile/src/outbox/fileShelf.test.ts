import { describe, expect, it } from "vitest";
import { createMemoryShelf } from "../dev/mobileMockWaitingFiles";
import { readUriBytes } from "../inbox/thread/imageBytes";
import { fileShelf } from "./fileShelf";
import { SealedFiles } from "./sealedFiles";

describe.each([
  ["the browser's shelf", fileShelf],
  ["the demo's shelf", createMemoryShelf(fileShelf)],
])("an opened copy from %s", (_name, shelf) => {
  it("can be read by the composer, waits again, and goes when discarded", async () => {
    const sealed = new SealedFiles({ shelf, crypto: globalThis.crypto });
    const bytes = new Uint8Array(3000).map((_, index) => index % 251);
    const kept = await sealed.keep("one", { bytes }, 10_000);
    if (kept.status !== "kept") throw new Error(kept.status);

    const uri = await sealed.copyOut({ id: "one", displayName: "Plan.png", ...kept });
    if (uri === undefined) throw new Error("no copy");

    expect(await readUriBytes(uri)).toEqual({ status: "ok", bytes });
    expect(sealed.size({ uri })).toBe(3000);
    expect(shelf.names()).toEqual(["one.sealed"]);

    sealed.discardCopy(uri);
    expect(sealed.size({ uri })).toBeUndefined();
    await expect(readUriBytes(uri)).rejects.toThrow();
    sealed.remove("one");
  });
});
