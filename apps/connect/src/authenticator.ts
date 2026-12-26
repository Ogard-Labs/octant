import { createHmac, randomBytes } from "node:crypto";
import { generate } from "lean-qr";
import { sameText } from "./keys.ts";

// Codes from an authenticator app (RFC 6238), with what every such app takes
// for granted: SHA-1, six digits and thirty seconds.

const STEP_MS = 30_000;
const DIGITS = 6;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** A clock may be one step off, either way. */
const NEAR = [0, -1, 1] as const;
/** What a camera needs to see around the code. */
const QUIET = 4;

/** Twenty random bytes, written as an authenticator app reads them. */
export function mintAuthenticatorSecret(): string {
  const bits = [...randomBytes(20)].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{5}/g) ?? []).map((five) => BASE32[Number.parseInt(five, 2)]).join("");
}

function keyOf(secret: string): Buffer {
  const bits = [...secret].map((each) => BASE32.indexOf(each).toString(2).padStart(5, "0"));
  const bytes = bits.join("").match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map((byte) => Number.parseInt(byte, 2)));
}

export function authenticatorCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", keyOf(secret)).update(counter).digest();
  const at = digest.readUInt8(digest.length - 1) & 0x0f;
  const number = (digest.readUInt32BE(at) & 0x7fff_ffff) % 10 ** DIGITS;
  return String(number).padStart(DIGITS, "0");
}

/**
 * Which thirty seconds the code is for, when it is for these or the ones next
 * to them. Whoever asks keeps it, so that no code works twice.
 */
export function authenticatorStep(secret: string, typed: string, now: number): number | undefined {
  const code = typed.replace(/[\s-]/g, "");
  const current = Math.floor(now / STEP_MS);
  return NEAR.map((away) => current + away).find((step) =>
    sameText(authenticatorCode(secret, step), code),
  );
}

/** What an authenticator app opens, and the same as a picture for its camera. */
export function authenticatorSetup(
  secret: string,
  host: string,
): { readonly link: string; readonly qr: { readonly size: number; readonly path: string } } {
  const issuer = encodeURIComponent("Octant Connect panel");
  const link = `otpauth://totp/${issuer}:${encodeURIComponent(host)}?secret=${secret}&issuer=${issuer}`;
  const code = generate(link);
  let path = "";
  for (let y = 0; y < code.size; y += 1) {
    for (let x = 0; x < code.size; x += 1) {
      if (code.get(x, y)) path += `M${String(x + QUIET)} ${String(y + QUIET)}h1v1h-1z`;
    }
  }
  return { link, qr: { size: code.size + 2 * QUIET, path } };
}
