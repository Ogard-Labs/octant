// Seals what a computer tells a device it just added, so Octant Connect
// carries it without reading it. Each side makes a key for the one answer;
// who sealed it is proved by the signature beside it, not here.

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
  const own = makeConnectSealKey();
  const nonce = randomBytes(NONCE_BYTES);
  const key = sealingKey(own.privateKey, input.sealTo, input.context);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const body = [cipher.update(input.text, "utf8"), cipher.final()];
  return {
    sealedBy: own.publicKey,
    sealed: Buffer.concat([nonce, ...body, cipher.getAuthTag()]).toString("base64url"),
  };
}

/** Throws when it was sealed to another key, for another request, or changed on the way. */
export function openConnectText(input: {
  readonly key: ConnectSealKey;
  readonly sealedBy: string;
  readonly context: string;
  readonly sealed: string;
}): string {
  const bytes = Buffer.from(input.sealed, "base64url");
  const key = sealingKey(input.key.privateKey, input.sealedBy, input.context);
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, NONCE_BYTES));
  decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
  const body = decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES));
  return Buffer.concat([body, decipher.final()]).toString("utf8");
}
