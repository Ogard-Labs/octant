import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  randomInt,
  timingSafeEqual,
  verify,
} from "node:crypto";
import { connectDigitCode, connectServerCode } from "@octant/domain/octant-connect-policy";

export function sha256Hex(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sha256Base64Url(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("base64url");
}

export function hmacBase64Url(key: string | Uint8Array, text: string): string {
  return createHmac("sha256", key).update(text).digest("base64url");
}

export function sameText(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** SHA-256 of a public key's SubjectPublicKeyInfo, hex. */
export function keyFingerprint(spki: string): string {
  return sha256Hex(Buffer.from(spki, "base64url"));
}

/** Whether the text is a P-256 public key; every other curve and kind is refused. */
export function isP256PublicKey(spki: string): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(spki, "base64url"),
      format: "der",
      type: "spki",
    });
    return key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1";
  } catch {
    return false;
  }
}

/** Whether `signature` is this key's over `payload`; a malformed key or signature is a no. */
export function signatureHolds(input: {
  readonly payload: string;
  readonly signature: string;
  readonly publicKey: string;
}): boolean {
  try {
    return verify(
      "sha256",
      Buffer.from(input.payload, "utf8"),
      {
        key: createPublicKey({
          key: Buffer.from(input.publicKey, "base64url"),
          format: "der",
          type: "spki",
        }),
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(input.signature, "base64url"),
    );
  } catch {
    return false;
  }
}

export function mintDigits(): string {
  return connectDigitCode(randomInt(10 ** 8));
}

export function mintServerCode(): string {
  return connectServerCode(randomBytes(16));
}

/** What a browser carries back to the app that asked; `CONNECT_RETURN_CODE` reads it. */
export function mintReturnCode(): string {
  return randomBytes(24).toString("base64url");
}

export function mintToken(): string {
  return randomBytes(32).toString("base64url");
}
