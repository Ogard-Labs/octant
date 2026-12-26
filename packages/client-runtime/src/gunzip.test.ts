import { randomBytes } from "node:crypto";
import { constants, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { gunzip, UnreadablePacking } from "./gunzip";

const MOST = 8 * 1024 * 1024;

/** The same numbers each run, so a failure can be run again. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

/** Text with repeats near and far, runs, and bytes that repeat nothing. */
function sample(size: number, seed: number): Buffer {
  const next = numbers(seed);
  const out = Buffer.alloc(size);
  let at = 0;
  while (at < size) {
    const length = Math.min(size - at, 1 + Math.floor(next() * 400));
    const kind = next();
    if (kind < 0.4 && at > 0) {
      const from = Math.floor(next() * at);
      for (let index = 0; index < length; index += 1) out[at + index] = out[from + index] ?? 0;
    } else if (kind < 0.6) out.fill(Math.floor(next() * 256), at, at + length);
    else
      for (let index = 0; index < length; index += 1)
        out[at + index] = 32 + Math.floor(next() * 90);
    at += length;
  }
  return out;
}

describe("unpacking an answer", () => {
  it("gives back what was packed, whatever kind of block it was packed in", () => {
    const { Z_DEFAULT_STRATEGY, Z_FIXED, Z_HUFFMAN_ONLY, Z_RLE } = constants;
    const sizes = [0, 1, 2, 63, 1_000, 32_768, 32_769, 70_000, 300_000];
    for (const [seed, size] of sizes.entries()) {
      for (const raw of [sample(size, seed + 1), randomBytes(size), Buffer.alloc(size, 97)]) {
        for (const level of [0, 1, 6, 9]) {
          for (const strategy of [Z_DEFAULT_STRATEGY, Z_FIXED, Z_HUFFMAN_ONLY, Z_RLE]) {
            const unpacked = gunzip(gzipSync(raw, { level, strategy }), MOST);
            expect(Buffer.compare(Buffer.from(unpacked), raw)).toBe(0);
          }
        }
      }
    }
  });

  it("reads a packing that lies inside other bytes", () => {
    const raw = Buffer.from("one two one two one two");
    const packed = gzipSync(raw);
    const inside = Buffer.concat([Buffer.alloc(7, 1), packed, Buffer.alloc(5, 2)]);
    const unpacked = gunzip(inside.subarray(7, 7 + packed.length), MOST);
    expect(Buffer.from(unpacked).toString()).toBe(raw.toString());
  });

  it("refuses more than it may unpack before it unpacks any", () => {
    expect(() => gunzip(gzipSync(Buffer.alloc(1_001)), 1_000)).toThrow(UnreadablePacking);
    expect(gunzip(gzipSync(Buffer.alloc(1_000)), 1_000)).toHaveLength(1_000);
  });

  it("refuses a cut packing, and comes to an end with whatever else it is given", () => {
    const raw = sample(4_000, 7);
    for (const level of [0, 6]) {
      const packed = gzipSync(raw, { level });
      for (let length = 0; length < packed.length; length += 1) {
        expect(() => gunzip(packed.subarray(0, length), MOST)).toThrow(UnreadablePacking);
      }
      const next = numbers(level + 11);
      for (let round = 0; round < 3_000; round += 1) {
        const changed = Buffer.from(packed);
        const at = Math.floor(next() * changed.length);
        changed[at] = (changed[at] ?? 0) ^ (1 << Math.floor(next() * 8));
        try {
          // A changed bit in what says how it was packed may matter to nobody.
          expect(Buffer.compare(Buffer.from(gunzip(changed, MOST)), raw)).toBe(0);
        } catch (error) {
          expect(error).toBeInstanceOf(UnreadablePacking);
        }
      }
      expect(() => gunzip(Buffer.concat([packed, packed]), MOST)).toThrow(UnreadablePacking);
    }
    for (let round = 0; round < 3_000; round += 1) {
      const noise = Buffer.concat([packedHead, randomBytes(40)]);
      noise.writeUInt32LE(500, noise.length - 4);
      expect(() => gunzip(noise, MOST)).toThrow(UnreadablePacking);
    }
  });
});

const packedHead = gzipSync(Buffer.alloc(0)).subarray(0, 10);
