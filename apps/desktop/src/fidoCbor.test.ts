import { describe, expect, it } from "vitest";
import { CborError, cborMap, decodeCbor, decodeCborPrefix, encodeCbor } from "./fidoCbor";

describe("fidoCbor", () => {
  it("encodes and decodes integers, strings, bytes, booleans, arrays and maps", () => {
    const sample = cborMap([
      [1, 0],
      [2, 24],
      [3, 70000],
      [4, -7],
      [5, -257],
      [6, true],
      [7, false],
      [8, null],
      [9, "npmjs.com"],
      [10, Uint8Array.of(0xde, 0xad, 0xbe, 0xef)],
      [11, [1, "a", Uint8Array.of(7)]],
    ]);
    const encoded = encodeCbor(sample);
    const decoded = decodeCbor(encoded);
    expect(decoded).toEqual(sample);
  });

  it("sorts map keys in CTAP2 canonical bytewise order (positive ints, negative ints, short then long text)", () => {
    // COSE key: keys 1, 3, -1, -2, -3 must serialize in order: 1 (0x01), 3 (0x03), -1 (0x20), -2 (0x21), -3 (0x22).
    const cose = cborMap([
      [-3, Uint8Array.of(3)],
      [3, -25],
      [-1, 1],
      [1, 2],
      [-2, Uint8Array.of(2)],
    ]);
    const bytes = encodeCbor(cose);
    // Map(5) = 0xa5, then key 1 (0x01)=2 (0x02), key 3 (0x03)=-25 (0x38 0x18), key -1 (0x20)=1 (0x01)...
    expect(Array.from(bytes.subarray(0, 9))).toEqual([
      0xa5, 0x01, 0x02, 0x03, 0x38, 0x18, 0x20, 0x01, 0x21,
    ]);

    // Text keys sort by encoded length first ("id" before "name", "alg" before "type").
    const textMap = cborMap([
      ["type", "public-key"],
      ["alg", -7],
      ["name", "Example"],
      ["id", "example.com"],
    ]);
    const decoded = decodeCbor(encodeCbor(textMap));
    expect(decoded instanceof Map ? Array.from(decoded.keys()) : []).toEqual([
      "id",
      "alg",
      "name",
      "type",
    ]);
  });

  it("decodes a prefix followed by trailing bytes and rejects trailing bytes in decodeCbor", () => {
    const first = encodeCbor(cborMap([[1, "ok"]]));
    const combined = new Uint8Array(first.byteLength + 3);
    combined.set(first, 0);
    combined.set([0xaa, 0xbb, 0xcc], first.byteLength);

    const prefix = decodeCborPrefix(combined, 0);
    expect(prefix.nextOffset).toBe(first.byteLength);
    expect(prefix.value).toEqual(cborMap([[1, "ok"]]));
    expect(() => decodeCbor(combined)).toThrow(CborError);
  });

  it("rejects truncated inputs and excessive nesting", () => {
    expect(() => decodeCbor(Uint8Array.of(0x45, 0x01, 0x02))).toThrow(CborError);
    const deep = new Uint8Array(25).fill(0x81);
    deep[24] = 0x00;
    expect(() => decodeCbor(deep)).toThrow(CborError);
  });
});
