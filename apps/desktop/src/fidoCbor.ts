/**
 * Minimal, strict CBOR encoder and decoder for FIDO2 / CTAP2 messages.
 *
 * Encodes maps in CTAP2 canonical order: keys sorted bytewise lexicographically
 * by their deterministic CBOR encoding (RFC 8949 / CTAP2 §6). Hardware
 * authenticators reject non-canonical maps in commands such as
 * `authenticatorMakeCredential` and `authenticatorClientPIN`.
 */

export type CborMapKey = number | string;
export type CborValue =
  | number
  | boolean
  | null
  | undefined
  | string
  | Uint8Array
  | ReadonlyArray<CborValue>
  | ReadonlyMap<CborMapKey, CborValue>;

const MAX_DECODE_DEPTH = 16;
const MAX_DECODE_BYTES = 256 * 1024;
const MAX_COLLECTION_ITEMS = 2048;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

export class CborError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CborError";
  }
}

function encodeHead(major: number, value: number | bigint): Uint8Array {
  const majorBits = major << 5;
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || !Number.isSafeInteger(value)) {
      throw new CborError(`CBOR unsigned argument out of range: ${String(value)}`);
    }
    if (value < 24) return Uint8Array.of(majorBits | value);
    if (value <= 0xff) return Uint8Array.of(majorBits | 24, value);
    if (value <= 0xffff) {
      return Uint8Array.of(majorBits | 25, (value >>> 8) & 0xff, value & 0xff);
    }
    if (value <= 0xffffffff) {
      return Uint8Array.of(
        majorBits | 26,
        (value >>> 24) & 0xff,
        (value >>> 16) & 0xff,
        (value >>> 8) & 0xff,
        value & 0xff,
      );
    }
    const out = new Uint8Array(9);
    out[0] = majorBits | 27;
    new DataView(out.buffer).setBigUint64(1, BigInt(value), false);
    return out;
  }
  if (value < 0n || value > 0xffffffffffffffffn) {
    throw new CborError("CBOR bigint argument out of range.");
  }
  if (value < 24n) return Uint8Array.of(majorBits | Number(value));
  if (value <= 0xffn) return Uint8Array.of(majorBits | 24, Number(value));
  if (value <= 0xffffn) {
    const num = Number(value);
    return Uint8Array.of(majorBits | 25, (num >>> 8) & 0xff, num & 0xff);
  }
  if (value <= 0xffffffffn) {
    const num = Number(value);
    return Uint8Array.of(
      majorBits | 26,
      (num >>> 24) & 0xff,
      (num >>> 16) & 0xff,
      (num >>> 8) & 0xff,
      num & 0xff,
    );
  }
  const out = new Uint8Array(9);
  out[0] = majorBits | 27;
  new DataView(out.buffer).setBigUint64(1, value, false);
  return out;
}

function concatBytes(chunks: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const min = Math.min(a.byteLength, b.byteLength);
  for (let index = 0; index < min; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.byteLength - b.byteLength;
}

/** Encode a CBOR value using deterministic CTAP2 canonical encoding. */
export function encodeCbor(value: CborValue): Uint8Array {
  if (value === false) return Uint8Array.of(0xf4);
  if (value === true) return Uint8Array.of(0xf5);
  if (value === null) return Uint8Array.of(0xf6);
  if (value === undefined) return Uint8Array.of(0xf7);
  if (typeof value === "number") {
    if (!Number.isInteger(value) || !Number.isSafeInteger(value)) {
      throw new CborError(`CBOR only encodes safe integers, got ${String(value)}`);
    }
    return value >= 0 ? encodeHead(0, value) : encodeHead(1, -1 - value);
  }
  if (typeof value === "string") {
    const encoded = textEncoder.encode(value);
    return concatBytes([encodeHead(3, encoded.byteLength), encoded]);
  }
  if (value instanceof Uint8Array) {
    return concatBytes([encodeHead(2, value.byteLength), value]);
  }
  if (Array.isArray(value)) {
    const chunks: Array<Uint8Array> = [encodeHead(4, value.length)];
    for (const item of value) chunks.push(encodeCbor(item));
    return concatBytes(chunks);
  }
  if (value instanceof Map) {
    const encodedEntries: Array<{ readonly key: Uint8Array; readonly val: Uint8Array }> = [];
    for (const [key, val] of value.entries()) {
      encodedEntries.push({ key: encodeCbor(key), val: encodeCbor(val) });
    }
    // CTAP2 canonical CBOR sorts map keys bytewise by their encoded bytes.
    encodedEntries.sort((a, b) => compareBytes(a.key, b.key));
    const chunks: Array<Uint8Array> = [encodeHead(5, encodedEntries.length)];
    for (const entry of encodedEntries) {
      chunks.push(entry.key, entry.val);
    }
    return concatBytes(chunks);
  }
  throw new CborError("Unsupported CBOR value.");
}

/** Convenience helper to build a CBOR map from `[key, value]` entries, skipping undefined values. */
export function cborMap(
  entries: ReadonlyArray<readonly [CborMapKey, CborValue | undefined]>,
): ReadonlyMap<CborMapKey, CborValue> {
  const map = new Map<CborMapKey, CborValue>();
  for (const [key, value] of entries) {
    if (value !== undefined) map.set(key, value);
  }
  return map;
}

interface DecodeCursor {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  offset: number;
}

function readUint(cursor: DecodeCursor, additional: number): number {
  if (additional < 24) return additional;
  if (additional === 24) {
    if (cursor.offset + 1 > cursor.bytes.byteLength) throw new CborError("Truncated uint8.");
    const value = cursor.bytes[cursor.offset] ?? 0;
    cursor.offset += 1;
    return value;
  }
  if (additional === 25) {
    if (cursor.offset + 2 > cursor.bytes.byteLength) throw new CborError("Truncated uint16.");
    const value = cursor.view.getUint16(cursor.offset, false);
    cursor.offset += 2;
    return value;
  }
  if (additional === 26) {
    if (cursor.offset + 4 > cursor.bytes.byteLength) throw new CborError("Truncated uint32.");
    const value = cursor.view.getUint32(cursor.offset, false);
    cursor.offset += 4;
    return value;
  }
  if (additional === 27) {
    if (cursor.offset + 8 > cursor.bytes.byteLength) throw new CborError("Truncated uint64.");
    const value = cursor.view.getBigUint64(cursor.offset, false);
    cursor.offset += 8;
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new CborError("CBOR integer exceeds MAX_SAFE_INTEGER.");
    }
    return Number(value);
  }
  throw new CborError(`Unsupported CBOR additional info: ${String(additional)}`);
}

function decodeItem(cursor: DecodeCursor, depth: number): CborValue {
  if (depth > MAX_DECODE_DEPTH) throw new CborError("CBOR nesting limit exceeded.");
  if (cursor.offset >= cursor.bytes.byteLength) throw new CborError("Unexpected end of CBOR data.");
  const initial = cursor.bytes[cursor.offset] ?? 0;
  cursor.offset += 1;
  const major = initial >>> 5;
  const additional = initial & 0x1f;

  switch (major) {
    case 0:
      return readUint(cursor, additional);
    case 1: {
      const magnitude = readUint(cursor, additional);
      return -1 - magnitude;
    }
    case 2: {
      const length = readUint(cursor, additional);
      if (length > cursor.bytes.byteLength - cursor.offset) {
        throw new CborError("Truncated CBOR byte string.");
      }
      const slice = cursor.bytes.slice(cursor.offset, cursor.offset + length);
      cursor.offset += length;
      return slice;
    }
    case 3: {
      const length = readUint(cursor, additional);
      if (length > cursor.bytes.byteLength - cursor.offset) {
        throw new CborError("Truncated CBOR text string.");
      }
      const slice = cursor.bytes.subarray(cursor.offset, cursor.offset + length);
      cursor.offset += length;
      try {
        return textDecoder.decode(slice);
      } catch {
        throw new CborError("Invalid UTF-8 in CBOR text string.");
      }
    }
    case 4: {
      const count = readUint(cursor, additional);
      if (count > MAX_COLLECTION_ITEMS) throw new CborError("CBOR array too large.");
      const items: Array<CborValue> = [];
      for (let index = 0; index < count; index += 1) {
        items.push(decodeItem(cursor, depth + 1));
      }
      return items;
    }
    case 5: {
      const count = readUint(cursor, additional);
      if (count > MAX_COLLECTION_ITEMS) throw new CborError("CBOR map too large.");
      const map = new Map<CborMapKey, CborValue>();
      for (let index = 0; index < count; index += 1) {
        const key = decodeItem(cursor, depth + 1);
        if (typeof key !== "number" && typeof key !== "string") {
          throw new CborError("CBOR map key must be integer or text string.");
        }
        const val = decodeItem(cursor, depth + 1);
        map.set(key, val);
      }
      return map;
    }
    case 6: {
      // Skip semantic tag number and decode tagged item.
      readUint(cursor, additional);
      return decodeItem(cursor, depth + 1);
    }
    case 7: {
      if (additional === 20) return false;
      if (additional === 21) return true;
      if (additional === 22) return null;
      if (additional === 23) return undefined;
      throw new CborError(`Unsupported CBOR simple value: ${String(additional)}`);
    }
    default:
      throw new CborError(`Unsupported CBOR major type: ${String(major)}`);
  }
}

/** Decode a single CBOR item starting at `offset`, returning its value and next offset. */
export function decodeCborPrefix(
  bytes: Uint8Array,
  offset = 0,
): { readonly value: CborValue; readonly nextOffset: number } {
  if (bytes.byteLength > MAX_DECODE_BYTES) throw new CborError("CBOR payload exceeds size limit.");
  if (offset < 0 || offset > bytes.byteLength) throw new CborError("CBOR offset out of range.");
  const cursor: DecodeCursor = {
    bytes,
    view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    offset,
  };
  const value = decodeItem(cursor, 0);
  return { value, nextOffset: cursor.offset };
}

/** Decode a complete CBOR buffer, refusing trailing bytes. */
export function decodeCbor(bytes: Uint8Array): CborValue {
  const { value, nextOffset } = decodeCborPrefix(bytes, 0);
  if (nextOffset !== bytes.byteLength) {
    throw new CborError("Unexpected trailing bytes after CBOR item.");
  }
  return value;
}

export function asCborMap(
  value: CborValue | undefined,
): ReadonlyMap<CborMapKey, CborValue> | undefined {
  return value instanceof Map ? value : undefined;
}

export function asCborBytes(value: CborValue | undefined): Uint8Array | undefined {
  return value instanceof Uint8Array ? value : undefined;
}

export function asCborString(value: CborValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function asCborNumber(value: CborValue | undefined): number | undefined {
  return typeof value === "number" ? value : undefined;
}

export function asCborBoolean(value: CborValue | undefined): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

export function asCborArray(value: CborValue | undefined): ReadonlyArray<CborValue> | undefined {
  return Array.isArray(value) ? value : undefined;
}
