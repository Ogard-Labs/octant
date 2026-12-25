import { describe, expect, it } from "vitest";
import { openWorkZipRevision, writeWorkZip, readWorkZip } from "./workZipPort";

const textEncoder = new TextEncoder();

describe("workZipPort", () => {
  it("round-trips a single stored entry", () => {
    const bytes = writeWorkZip([{ name: "hello.txt", data: textEncoder.encode("hi") }]);
    const entries = readWorkZip(bytes);
    expect(new TextDecoder().decode(entries.get("hello.txt")!)).toBe("hi");
  });

  it("round-trips multiple deflated entries with binary content", () => {
    const payload = new Uint8Array(2048);
    for (let i = 0; i < payload.byteLength; i += 1) payload[i] = i % 251;
    const bytes = writeWorkZip([
      { name: "a.bin", data: payload },
      { name: "b.bin", data: payload.subarray(0, 100) },
    ]);
    const entries = readWorkZip(bytes);
    expect(entries.get("a.bin")!.byteLength).toBe(2048);
    expect(entries.get("b.bin")!.byteLength).toBe(100);
    expect(Array.from(entries.get("a.bin")!)).toEqual(Array.from(payload));
  });

  it("throws on a truncated container", () => {
    expect(() => readWorkZip(new Uint8Array(4))).toThrow();
  });

  it("throws when the end-of-central-directory record is missing", () => {
    expect(() => readWorkZip(new Uint8Array(64))).toThrow();
  });

  it("rejects an entry whose declared uncompressed size exceeds the budget", () => {
    const bytes = writeWorkZip([{ name: "big.bin", data: textEncoder.encode("small") }]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = bytes.byteLength - 22; i >= 0; i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) {
        const centralOffset = view.getUint32(i + 16, true);
        view.setUint32(centralOffset + 24, 32 * 1024 * 1024, true);
        break;
      }
    }
    expect(() => readWorkZip(bytes)).toThrow(/exceeds budget/);
  });

  it("rejects a container whose entry count exceeds the limit", () => {
    const bytes = writeWorkZip([{ name: "a.txt", data: textEncoder.encode("x") }]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = bytes.byteLength - 22; i >= 0; i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) {
        // Set the entry count to 2000 (exceeds MAX_WORK_ZIP_ENTRY_COUNT of 1000)
        view.setUint16(i + 10, 2000, true);
        break;
      }
    }
    expect(() => readWorkZip(bytes)).toThrow(/entry count/);
  });

  it.each(["../outside.xml", "/absolute.xml", "xl/../outside.xml", "xl\\outside.xml"])(
    "rejects an unsafe ZIP entry name: %s",
    (name) => {
      const bytes = writeWorkZip([{ name, data: textEncoder.encode("content") }]);
      expect(() => readWorkZip(bytes)).toThrow(/unsafe entry name/);
    },
  );

  it("rejects duplicate ZIP entry names instead of silently overwriting one", () => {
    const bytes = writeWorkZip([
      { name: "xl/workbook.xml", data: textEncoder.encode("first") },
      { name: "xl/workbook.xml", data: textEncoder.encode("second") },
    ]);
    expect(() => readWorkZip(bytes)).toThrow(/duplicate entry name/);
  });
});

describe("Work ZIP revisions", () => {
  const source = () =>
    writeWorkZip([
      { name: "part.xml", data: textEncoder.encode("Text") },
      { name: "media/photo.png", data: textEncoder.encode("Original compressed image data") },
    ]);

  it("keeps untouched local records and metadata even when an earlier entry grows", () => {
    const bytes = source();
    const next = 30 + "part.xml".length + 4;
    const view = new DataView(bytes.buffer);
    const directory = view.getUint32(bytes.length - 6, true);
    // A writer outside Work supplied DOS timestamps on the second record.
    view.setUint32(next + 10, 0x5cd61360, true);
    view.setUint32(directory + 46 + "part.xml".length + 12, 0x5cd61360, true);
    const change = textEncoder.encode("New and longer text");
    const patched = openWorkZipRevision(bytes).replace(new Map([["part.xml", change]]));
    const shifted = next + change.length - 4;
    expect(
      Buffer.from(patched.subarray(shifted, shifted + directory - next)).equals(
        bytes.subarray(next, directory),
      ),
    ).toBe(true);
    expect(readWorkZip(patched).get("part.xml")).toEqual(Buffer.from(change));
    expect(readWorkZip(bytes).get("part.xml")).toEqual(textEncoder.encode("Text"));
  });

  it("appends verified parts without touching existing records or accepting duplicates", () => {
    const bytes = source();
    const archive = openWorkZipRevision(bytes);
    const part = { name: "notes.xml", data: textEncoder.encode("New notes") };
    const result = archive.replace(new Map(), [part]);
    const directory = new DataView(bytes.buffer).getUint32(bytes.length - 6, true);
    expect(Buffer.compare(bytes.subarray(0, directory), result.subarray(0, directory))).toBe(0);
    expect(readWorkZip(result).get(part.name)).toEqual(Buffer.from(part.data));
    expect(() => archive.replace(new Map(), [{ ...part, name: "part.xml" }])).toThrow();
    expect(() => archive.replace(new Map(), [{ ...part, name: "../notes.xml" }])).toThrow();
    expect(() => archive.replace(new Map(), Array(1000).fill(part))).toThrow(/Too many/);
  });

  it.each(["encrypted", "checksum", "name", "offset"])(
    "refuses a package with an invalid %s record",
    (problem) => {
      const bytes = source();
      const view = new DataView(bytes.buffer);
      const central = view.getUint32(bytes.length - 6, true);
      if (problem === "encrypted") {
        view.setUint16(6, 1, true);
        view.setUint16(central + 8, 1, true);
      } else if (problem === "checksum") {
        view.setUint32(14, 0, true);
        view.setUint32(central + 16, 0, true);
      } else if (problem === "name") {
        bytes[30] = 65;
      } else view.setUint32(central + 42, 1, true);
      expect(() => openWorkZipRevision(bytes)).toThrow();
    },
  );
});
