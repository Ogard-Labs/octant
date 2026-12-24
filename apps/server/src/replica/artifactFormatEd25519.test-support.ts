/**
 * Ed25519 arithmetic for the conformance vectors that sit at the edges of the
 * signature scheme: keys and signatures no signer produces and that libraries
 * answer differently.
 *
 * A runtime's own `sign` only makes honest signatures, so these are built
 * here from RFC 8032's definitions. The code is plain and slow, checks
 * itself against the runtime where the two overlap, and guards nothing: it
 * runs on published test keys and is never loaded outside a test.
 */

import { createHash, type KeyObject } from "node:crypto";

/** The field prime, 2^255 - 19. */
const P = (1n << 255n) - 19n;
/** The order of the base point: a signature's second half is a number below it. */
export const ED25519_GROUP_ORDER = (1n << 252n) + 27742317777372353535851937790883648493n;

const mod = (value: bigint, modulus: bigint = P): bigint => ((value % modulus) + modulus) % modulus;

function power(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let factor = mod(base);
  for (let rest = exponent; rest > 0n; rest >>= 1n) {
    if ((rest & 1n) === 1n) result = (result * factor) % P;
    factor = (factor * factor) % P;
  }
  return result;
}

const inverse = (value: bigint): bigint => power(value, P - 2n);
/** The curve constant d of -x^2 + y^2 = 1 + d x^2 y^2. */
const D = mod(-121665n * inverse(121666n));
const SQUARE_ROOT_OF_MINUS_ONE = power(2n, (P - 1n) / 4n);

/** A point in extended coordinates: x = X/Z, y = Y/Z, and T = XY/Z. */
export interface Ed25519Point {
  readonly X: bigint;
  readonly Y: bigint;
  readonly Z: bigint;
  readonly T: bigint;
}

export const ED25519_NEUTRAL: Ed25519Point = { X: 0n, Y: 1n, Z: 1n, T: 0n };

/** A number from bytes, least significant first. */
export function ed25519Number(bytes: Uint8Array): bigint {
  let value = 0n;
  for (let index = bytes.byteLength - 1; index >= 0; index -= 1) {
    value = (value << 8n) | BigInt(bytes[index] ?? 0);
  }
  return value;
}

/** Thirty-two bytes from a number, least significant first. */
export function ed25519Bytes(value: bigint): Buffer {
  const bytes = Buffer.alloc(32);
  let rest = value;
  for (let index = 0; index < 32; index += 1) {
    bytes[index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  if (rest !== 0n) throw new Error("The number does not fit 32 bytes.");
  return bytes;
}

/** The sum of two points. The formula has no exceptions on this curve, a point of small order included. */
export function ed25519Add(left: Ed25519Point, right: Ed25519Point): Ed25519Point {
  const a = mod((left.Y - left.X) * (right.Y - right.X));
  const b = mod((left.Y + left.X) * (right.Y + right.X));
  const c = mod(2n * D * left.T * right.T);
  const d = mod(2n * left.Z * right.Z);
  const [e, f, g, h] = [b - a, d - c, d + c, b + a];
  return { X: mod(e * f), Y: mod(g * h), Z: mod(f * g), T: mod(e * h) };
}

export function ed25519Negate(point: Ed25519Point): Ed25519Point {
  return { X: mod(-point.X), Y: point.Y, Z: point.Z, T: mod(-point.T) };
}

/** A point added to itself `scalar` times. */
export function ed25519Times(scalar: bigint, point: Ed25519Point): Ed25519Point {
  let result = ED25519_NEUTRAL;
  let addend = point;
  for (let rest = scalar; rest > 0n; rest >>= 1n) {
    if ((rest & 1n) === 1n) result = ed25519Add(result, addend);
    addend = ed25519Add(addend, addend);
  }
  return result;
}

export function ed25519Same(left: Ed25519Point, right: Ed25519Point): boolean {
  return (
    mod(left.X * right.Z - right.X * left.Z) === 0n &&
    mod(left.Y * right.Z - right.Y * left.Z) === 0n
  );
}

/** The 32 bytes of a point: y, least significant byte first, with the sign of x in the top bit. */
export function ed25519Encode(point: Ed25519Point): Buffer {
  const z = inverse(point.Z);
  const bytes = ed25519Bytes(mod(point.Y * z));
  bytes[31] = (bytes[31] ?? 0) | (Number(mod(point.X * z) & 1n) << 7);
  return bytes;
}

/**
 * The point 32 bytes name, read the lenient way some libraries read a key: a
 * y at or above the field prime is reduced, and an x of zero is taken with
 * either sign. RFC 8032 refuses both. Nothing is returned for a y that is on
 * no point of the curve.
 */
export function ed25519DecodeLeniently(bytes: Uint8Array): Ed25519Point | undefined {
  const copy = Buffer.from(bytes);
  const sign = (copy[31] ?? 0) >> 7;
  copy[31] = (copy[31] ?? 0) & 0x7f;
  const y = mod(ed25519Number(copy));
  const u = mod(y * y - 1n);
  const v = mod(D * y * y + 1n);
  let x = mod(u * power(v, 3n) * power(u * power(v, 7n), (P - 5n) / 8n));
  if (mod(v * x * x) !== u) {
    if (mod(v * x * x) !== mod(-u)) return undefined;
    x = mod(x * SQUARE_ROOT_OF_MINUS_ONE);
  }
  if (Number(x & 1n) !== sign) x = mod(-x);
  return { X: x, Y: y, Z: 1n, T: mod(x * y) };
}

const BASE_POINT_BYTES = Buffer.from(`58${"66".repeat(31)}`, "hex");

/** The base point, y = 4/5 with an even x. */
export const ED25519_BASE: Ed25519Point = (() => {
  const point = ed25519DecodeLeniently(BASE_POINT_BYTES);
  if (point === undefined) throw new Error("The base point is on the curve.");
  return point;
})();

function sha512(...parts: ReadonlyArray<Uint8Array>): Buffer {
  const hash = createHash("sha512");
  for (const part of parts) hash.update(part);
  return hash.digest();
}

/** The number a signature binds its first half, its key, and its message with, below the group order. */
export function ed25519Challenge(
  firstHalf: Uint8Array,
  keyBytes: Uint8Array,
  message: Uint8Array,
): bigint {
  return mod(ed25519Number(sha512(firstHalf, keyBytes, message)), ED25519_GROUP_ORDER);
}

/** What RFC 8032 derives from a 32-byte seed: the secret number and the prefix a nonce is made from. */
export function ed25519Secret(seed: Uint8Array): {
  readonly scalar: bigint;
  readonly prefix: Buffer;
} {
  const digest = sha512(seed);
  const scalar = Buffer.from(digest.subarray(0, 32));
  scalar[0] = (scalar[0] ?? 0) & 248;
  scalar[31] = ((scalar[31] ?? 0) & 127) | 64;
  return { scalar: ed25519Number(scalar), prefix: Buffer.from(digest.subarray(32)) };
}

/** The nonce an honest signer uses for a message, below the group order. */
export function ed25519Nonce(prefix: Uint8Array, message: Uint8Array): bigint {
  return mod(ed25519Number(sha512(prefix, message)), ED25519_GROUP_ORDER);
}

/** A number below the group order, whatever it was. */
export function ed25519Scalar(value: bigint): bigint {
  return mod(value, ED25519_GROUP_ORDER);
}

/**
 * Whether a library takes a signature that reads the key leniently, works
 * out the first half the second one calls for, [S]B - [k]A, and compares its
 * 32 bytes with the ones the signature carries. Such a library never asks
 * what order the key or the first half has, so it takes a point of small
 * order as either. The runtime the server runs on verifies this way; the one
 * the tests run on refuses such points itself.
 */
export function ed25519VerifiesByBytes(input: {
  readonly keyBytes: Uint8Array;
  readonly message: Uint8Array;
  readonly signature: Uint8Array;
}): boolean {
  if (input.signature.byteLength !== 64) return false;
  const key = ed25519DecodeLeniently(input.keyBytes);
  const firstHalf = input.signature.subarray(0, 32);
  const second = ed25519Number(input.signature.subarray(32, 64));
  if (key === undefined || second >= ED25519_GROUP_ORDER) return false;
  const challenge = ed25519Challenge(firstHalf, input.keyBytes, input.message);
  const called = ed25519Add(
    ed25519Times(second, ED25519_BASE),
    ed25519Negate(ed25519Times(challenge, key)),
  );
  return ed25519Encode(called).equals(firstHalf);
}

/**
 * `ed25519VerifiesByBytes` in the shape of a runtime's own verify, for a test
 * that stands in for the server's runtime on the one the tests run on.
 */
export function ed25519VerifiesOnTheServerRuntime(
  message: Uint8Array,
  key: KeyObject,
  signature: Uint8Array,
): boolean {
  const keyBytes = Buffer.from(key.export({ format: "der", type: "spki" })).subarray(12);
  return ed25519VerifiesByBytes({ keyBytes, message, signature });
}

/**
 * Whether [S]B = R + [k]A holds between points, with the key and the first
 * half read leniently: what a library concludes that decodes both and does
 * not compare the bytes of R.
 */
export function ed25519EquationHolds(input: {
  readonly keyBytes: Uint8Array;
  readonly message: Uint8Array;
  readonly signature: Uint8Array;
  /** Multiply both sides by eight first, as a library that clears the cofactor does. */
  readonly cofactored?: boolean;
}): boolean {
  const key = ed25519DecodeLeniently(input.keyBytes);
  const firstHalf = input.signature.subarray(0, 32);
  const first = ed25519DecodeLeniently(firstHalf);
  const second = ed25519Number(input.signature.subarray(32, 64));
  if (key === undefined || first === undefined || second >= ED25519_GROUP_ORDER) return false;
  const challenge = ed25519Challenge(firstHalf, input.keyBytes, input.message);
  const left = ed25519Times(second, ED25519_BASE);
  const right = ed25519Add(first, ed25519Times(challenge, key));
  return input.cofactored === true
    ? ed25519Same(ed25519Times(8n, left), ed25519Times(8n, right))
    : ed25519Same(left, right);
}
