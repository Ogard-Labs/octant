// Seals what a computer tells a device it just added, and the keys of the
// artifact library, so Octant Connect carries them without reading them. Each
// seal has a key made for it alone; who sealed it is proved by the signature
// beside it, not here.

import {
  createCipheriv,
  createDecipheriv,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface ConnectSealKey {
  readonly privateKey: KeyObject;
  /** DER SubjectPublicKeyInfo, base64url. */
  readonly publicKey: string;
}

export function makeConnectSealKey(): ConnectSealKey {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    privateKey,
    publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64url"),
  };
}

function sealingKey(mine: KeyObject, theirs: string, context: string): Buffer {
  const publicKey = createPublicKey({
    key: Buffer.from(theirs, "base64url"),
    format: "der",
    type: "spki",
  });
  const secret = diffieHellman({ privateKey: mine, publicKey });
  return Buffer.from(hkdfSync("sha256", secret, "", context, 32));
}

export function sealConnectText(input: {
  readonly sealTo: string;
  readonly context: string;
  readonly text: string;
}): { readonly sealedBy: string; readonly sealed: string } {
  const { context, sealTo, text } = input;
  return sealConnectBytes({ sealTo, contextOf: () => context, bytes: Buffer.from(text, "utf8") });
}

export function sealConnectBytes(input: {
  readonly sealTo: string;
  /** What it is sealed for, which may name the key that it is sealed by. */
  readonly contextOf: (sealedBy: string) => string;
  readonly bytes: Uint8Array;
}): { readonly sealedBy: string; readonly sealed: string } {
  const own = makeConnectSealKey();
  const nonce = randomBytes(NONCE_BYTES);
  const key = sealingKey(own.privateKey, input.sealTo, input.contextOf(own.publicKey));
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const body = [cipher.update(input.bytes), cipher.final()];
  return {
    sealedBy: own.publicKey,
    sealed: Buffer.concat([nonce, ...body, cipher.getAuthTag()]).toString("base64url"),
  };
}

/** Throws when it was sealed to another key, for another request, or changed on the way. */
export function openConnectText(input: Sealed): string {
  return openConnectBytes(input).toString("utf8");
}

interface Sealed {
  readonly key: ConnectSealKey;
  readonly sealedBy: string;
  readonly context: string;
  readonly sealed: string;
}

/** Throws as `openConnectText` does. */
export function openConnectBytes(input: Sealed): Buffer {
  const bytes = Buffer.from(input.sealed, "base64url");
  const key = sealingKey(input.key.privateKey, input.sealedBy, input.context);
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, NONCE_BYTES));
  decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
  const body = decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES));
  return Buffer.concat([body, decipher.final()]);
}
