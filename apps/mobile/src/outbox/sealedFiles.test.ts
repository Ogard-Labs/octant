import { describe, expect, it, vi } from "vitest";
import { createMemoryShelf } from "../dev/mobileMockWaitingFiles";
import { SealedFiles, type FileShelf } from "./sealedFiles";

const MIB = 1024 * 1024;
const bytes = (length: number, seed = 1) =>
  Uint8Array.from({ length }, (_, index) => (index * 31 + seed) % 251);

function phone(change: Partial<FileShelf> = {}) {
  const shelf = { ...createMemoryShelf(), ...change };
  return { shelf, sealed: new SealedFiles({ shelf, crypto: globalThis.crypto }) };
}
const kept = async (sealed: SealedFiles, id: string, from: Uint8Array) => {
  const result = await sealed.keep(id, { bytes: from }, 10 * MIB);
  if (result.status !== "kept") throw new Error(result.status);
  return { id, key: result.key, byteLength: result.byteLength, displayName: `${id}.png` };
};
const raw = async (shelf: FileShelf, name: string) =>
  (await shelf.open(name)?.read(20 * MIB)) ?? new Uint8Array();

describe("files that wait on the phone", () => {
  it("opens to the same bytes across pieces, and shows none of them where it lies", async () => {
    const { sealed, shelf } = phone();
    const from = bytes(2 * MIB + 17);
    const file = await kept(sealed, "a", from);
    expect(Buffer.compare((await sealed.open(file)) ?? new Uint8Array(), from)).toBe(0);
    const lies = await raw(shelf, "a.sealed");
    expect(lies.byteLength).toBe(from.byteLength + 3 * 28);
    expect(Buffer.from(lies).includes(Buffer.from(from.subarray(0, 32)))).toBe(false);
    const uri = await sealed.copyOut(file);
    expect(Buffer.compare(await raw(shelf, uri ?? ""), from)).toBe(0);
  });

  it("opens under its own key and name only, and not once a piece is changed or cut off", async () => {
    const { sealed, shelf } = phone();
    const one = await kept(sealed, "one", bytes(MIB + 5));
    const two = await kept(sealed, "two", bytes(MIB + 5, 9));
    expect(await sealed.open({ ...one, key: two.key })).toBeUndefined();
    const lies = await raw(shelf, "one.sealed");
    const put = async (name: string, content: Uint8Array) => shelf.create(name).write(content);
    await put("three.sealed", lies);
    expect(await sealed.open({ ...one, id: "three" })).toBeUndefined();
    // The first piece alone is whole, but it does not say it is the end.
    await put("one.sealed", lies.slice(0, MIB + 28));
    expect(await sealed.open({ ...one, byteLength: MIB })).toBeUndefined();
    expect(await sealed.open(one)).toBeUndefined();
    const bent = lies.slice();
    bent[40] = (bent[40] ?? 0) ^ 1;
    await put("one.sealed", bent);
    expect(await sealed.open(one)).toBeUndefined();
    expect(await sealed.copyOut(one)).toBeUndefined();
  });

  it("never holds more than a piece while it seals", async () => {
    const asked: number[] = [];
    const from = bytes(3 * MIB);
    const { sealed } = phone({
      source: () => {
        let at = 0;
        return {
          size: from.byteLength,
          read: async (length) => {
            asked.push(length);
            const piece = from.subarray(at, at + length);
            at += piece.byteLength;
            return piece;
          },
          close: () => undefined,
        };
      },
    });
    expect((await sealed.keep("a", { uri: "file:///a" }, 10 * MIB)).status).toBe("kept");
    expect(Math.max(...asked)).toBe(MIB);
  });

  it("says why a file cannot wait and leaves nothing behind", async () => {
    const full = phone({ room: () => 10 * MIB });
    expect(await full.sealed.keep("a", { bytes: bytes(10) }, MIB)).toEqual({ status: "no-room" });
    const { sealed, shelf } = phone();
    expect(await sealed.keep("a", { bytes: new Uint8Array() }, MIB)).toEqual({ status: "empty" });
    expect(await sealed.keep("a", { bytes: bytes(11) }, 10)).toEqual({ status: "too-large" });
    expect(await sealed.keep("a", { uri: "file:///gone" }, MIB)).toEqual({ status: "unreadable" });
    expect(shelf.names()).toEqual([]);

    // The phone fills up half way through.
    const memory = createMemoryShelf();
    let writes = 0;
    const filling = phone({
      ...memory,
      create: (name) => {
        const file = memory.create(name);
        return {
          ...file,
          write: async (piece) => {
            writes += 1;
            if (writes > 3) throw new Error("ENOSPC");
            await file.write(piece);
          },
        };
      },
    });
    expect(await filling.sealed.keep("a", { bytes: bytes(2 * MIB) }, 10 * MIB)).toEqual({
      status: "no-room",
    });
    expect(memory.names()).toEqual([]);
  });

  it("sweeps what no message names", async () => {
    const { sealed, shelf } = phone();
    await kept(sealed, "named", bytes(4));
    await kept(sealed, "orphan", bytes(4));
    const oldCopies = vi.spyOn(shelf, "discardOldCopies");
    sealed.sweep(new Set(["named"]));
    expect(shelf.names()).toEqual(["named.sealed"]);
    // The opened copies a stopped app left behind go with them.
    expect(oldCopies).toHaveBeenCalledOnce();
  });
});
