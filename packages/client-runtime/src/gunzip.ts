// Unpacks what a computer packed for the way through a relay. The phone's
// JavaScript engine has no `DecompressionStream`, so this is RFC 1951 and the
// little of RFC 1952 that the computer's own packing uses, in plain code. It
// runs on the answer of a computer whose key was checked, and still trusts
// none of the lengths in it.

const FIRST_LENGTH = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LENGTH_BITS = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const FIRST_DISTANCE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DISTANCE_BITS = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
/** The order in which a block gives the lengths of the codes that its other lengths are written in. */
const LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const LONGEST_CODE = 15;
const END_OF_BLOCK = 256;

/** What each value of a byte adds to the check of what was unpacked. */
const CHECKS = Uint32Array.from({ length: 256 }, (_, byte) => {
  let check = byte;
  for (let bit = 0; bit < 8; bit += 1) check = (check >>> 1) ^ (check & 1 ? 0xedb88320 : 0);
  return check;
});

function checkOf(bytes: Uint8Array): number {
  let check = 0xffffffff;
  for (const byte of bytes) check = (check >>> 8) ^ (CHECKS[(check ^ byte) & 255] ?? 0);
  return (check ^ 0xffffffff) >>> 0;
}

const HEAD_BYTES = 10;
const TAIL_BYTES = 8;

export class UnreadablePacking extends TypeError {}

function unreadable(): UnreadablePacking {
  return new UnreadablePacking("The packed answer cannot be read.");
}

/**
 * Every value the next bits can have, with the symbol they stand for in the
 * upper bits and the length of its code in the lower four; 0 stands for none.
 */
interface Codes {
  readonly table: Uint16Array;
  readonly mask: number;
}

function codesOf(lengths: Uint8Array): Codes {
  const counts = new Uint16Array(LONGEST_CODE + 1);
  let longest = 0;
  for (const length of lengths) {
    if (length === 0) continue;
    counts[length] = (counts[length] ?? 0) + 1;
    if (length > longest) longest = length;
  }
  const next = new Uint16Array(LONGEST_CODE + 1);
  let code = 0;
  for (let length = 1; length <= longest; length += 1) {
    code = (code + (counts[length - 1] ?? 0)) << 1;
    // More codes than there are values of that many bits.
    if (code + (counts[length] ?? 0) > 1 << length) throw unreadable();
    next[length] = code;
  }
  const size = 1 << longest;
  const table = new Uint16Array(size);
  for (let symbol = 0; symbol < lengths.length; symbol += 1) {
    const length = lengths[symbol] ?? 0;
    if (length === 0) continue;
    let left = next[length] ?? 0;
    next[length] = left + 1;
    // Codes are written from their first bit on, and bits are read from the last.
    let reversed = 0;
    for (let bit = 0; bit < length; bit += 1) {
      reversed = (reversed << 1) | (left & 1);
      left >>= 1;
    }
    for (let at = reversed; at < size; at += 1 << length) table[at] = (symbol << 4) | length;
  }
  return { table, mask: size - 1 };
}

let fixed: { readonly symbols: Codes; readonly distances: Codes } | undefined;
function fixedCodes() {
  if (fixed !== undefined) return fixed;
  const lengths = new Uint8Array(288).fill(8);
  lengths.fill(9, 144, 256);
  lengths.fill(7, 256, 280);
  fixed = { symbols: codesOf(lengths), distances: codesOf(new Uint8Array(30).fill(5)) };
  return fixed;
}

/**
 * Reads one gzip member that is the whole of `packed`. Throws
 * `UnreadablePacking` for anything else, for more than `mostBytes`, and when
 * it comes to another length than it says.
 */
export function gunzip(packed: Uint8Array, mostBytes: number): Uint8Array<ArrayBuffer> {
  const end = packed.byteLength - TAIL_BYTES;
  if (
    end < HEAD_BYTES ||
    packed[0] !== 0x1f ||
    packed[1] !== 0x8b ||
    packed[2] !== 8 ||
    // No name, comment or extra field: the computer writes none.
    packed[3] !== 0
  ) {
    throw unreadable();
  }
  const tail = new DataView(packed.buffer, packed.byteOffset + end, TAIL_BYTES);
  const size = tail.getUint32(4, true);
  if (size > mostBytes) throw unreadable();
  const out = new Uint8Array(size);
  let written = 0;
  let at = HEAD_BYTES;
  /** Bits read from `packed` and not used yet, the next one lowest. */
  let held = 0;
  let count = 0;

  const take = (bits: number): number => {
    while (count < bits) {
      if (at >= end) throw unreadable();
      held |= (packed[at] ?? 0) << count;
      at += 1;
      count += 8;
    }
    const value = held & ((1 << bits) - 1);
    held >>>= bits;
    count -= bits;
    return value;
  };
  const symbolOf = ({ mask, table }: Codes): number => {
    // The last code may be shorter than what is looked at, so the end is no fault yet.
    while (count < LONGEST_CODE && at < end) {
      held |= (packed[at] ?? 0) << count;
      at += 1;
      count += 8;
    }
    const found = table[held & mask] ?? 0;
    const length = found & 15;
    if (length === 0 || length > count) throw unreadable();
    held >>>= length;
    count -= length;
    return found >> 4;
  };
  const stored = (): void => {
    // Whole bytes that were read ahead belong to the block.
    at -= count >> 3;
    held = 0;
    count = 0;
    const length = (packed[at] ?? 0) | ((packed[at + 1] ?? 0) << 8);
    const check = (packed[at + 2] ?? 0) | ((packed[at + 3] ?? 0) << 8);
    at += 4;
    if ((length ^ check) !== 0xffff || at + length > end || written + length > size) {
      throw unreadable();
    }
    out.set(packed.subarray(at, at + length), written);
    at += length;
    written += length;
  };
  const ownCodes = () => {
    const symbols = take(5) + 257;
    const distances = take(5) + 1;
    const lengthLengths = new Uint8Array(LENGTH_ORDER.length);
    const given = take(4) + 4;
    for (let index = 0; index < given; index += 1) {
      lengthLengths[LENGTH_ORDER[index] ?? 0] = take(3);
    }
    const lengthCodes = codesOf(lengthLengths);
    const lengths = new Uint8Array(symbols + distances);
    for (let index = 0; index < lengths.length;) {
      const symbol = symbolOf(lengthCodes);
      if (symbol < 16) {
        lengths[index] = symbol;
        index += 1;
        continue;
      }
      if (symbol === 16 && index === 0) throw unreadable();
      const value = symbol === 16 ? (lengths[index - 1] ?? 0) : 0;
      const times = symbol === 16 ? 3 + take(2) : symbol === 17 ? 3 + take(3) : 11 + take(7);
      if (index + times > lengths.length) throw unreadable();
      lengths.fill(value, index, index + times);
      index += times;
    }
    return {
      symbols: codesOf(lengths.subarray(0, symbols)),
      distances: codesOf(lengths.subarray(symbols)),
    };
  };

  for (let last = false; !last;) {
    last = take(1) === 1;
    const kind = take(2);
    if (kind === 0) {
      stored();
      continue;
    }
    if (kind === 3) throw unreadable();
    const { distances, symbols } = kind === 1 ? fixedCodes() : ownCodes();
    for (;;) {
      const symbol = symbolOf(symbols);
      if (symbol < END_OF_BLOCK) {
        if (written >= size) throw unreadable();
        out[written] = symbol;
        written += 1;
        continue;
      }
      if (symbol === END_OF_BLOCK) break;
      const lengthAt = symbol - END_OF_BLOCK - 1;
      const firstLength = FIRST_LENGTH[lengthAt];
      if (firstLength === undefined) throw unreadable();
      const length = firstLength + take(LENGTH_BITS[lengthAt] ?? 0);
      const distanceAt = symbolOf(distances);
      const firstDistance = FIRST_DISTANCE[distanceAt];
      if (firstDistance === undefined) throw unreadable();
      const distance = firstDistance + take(DISTANCE_BITS[distanceAt] ?? 0);
      if (distance > written || written + length > size) throw unreadable();
      const from = written - distance;
      if (distance >= length) out.copyWithin(written, from, from + length);
      // It repeats what it is writing.
      else
        for (let index = 0; index < length; index += 1)
          out[written + index] = out[from + index] ?? 0;
      written += length;
    }
  }
  if (written !== size || at - (count >> 3) !== end) throw unreadable();
  if (checkOf(out) !== tail.getUint32(0, true)) throw unreadable();
  return out;
}
