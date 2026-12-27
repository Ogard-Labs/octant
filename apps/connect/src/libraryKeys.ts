import { createPublicKey, verify } from "node:crypto";
import type { LibraryKeyFileCrypto } from "@octant/domain/connect-library-key-file";
import { isP256PublicKey, sha256Hex, signatureHolds } from "./keys.ts";

/** The first bytes of every Ed25519 SubjectPublicKeyInfo (RFC 8410); the 32 key bytes follow. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const isBase64 = (text: string): boolean => Buffer.from(text, "base64").toString("base64") === text;
const isBase64Url = (text: string): boolean =>
  Buffer.from(text, "base64url").toString("base64url") === text;

function isSigningKey(publicKey: string): boolean {
  const der = Buffer.from(publicKey, "base64");
  return (
    isBase64(publicKey) && der.byteLength === 44 && der.subarray(0, 12).equals(ED25519_SPKI_PREFIX)
  );
}

function holds(publicKey: string, text: string, signature: string): boolean {
  if (!isSigningKey(publicKey) || !isBase64(signature)) return false;
  try {
    return verify(
      null,
      Buffer.from(text, "utf8"),
      createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" }),
      Buffer.from(signature, "base64"),
    );
  } catch {
    return false;
  }
}

/** The row that a writing key names: the start of its digest, written as a UUIDv8. */
function rowOf(writingKey: string): string {
  const hex = [...sha256Hex(Buffer.from(writingKey, "base64")).slice(0, 32)];
  hex[12] = "8";
  hex[16] = ((Number.parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  const text = hex.join("");
  return [
    text.slice(0, 8),
    text.slice(8, 12),
    text.slice(12, 16),
    text.slice(16, 20),
    text.slice(20),
  ].join("-");
}

/**
 * What this service asks of a key file, so that nobody without a computer on
 * the list gets one taken. The computers ask the same and more of each file
 * they read, and none of them goes by what is found here.
 */
export const LIBRARY_KEY_FILE_CRYPTO: LibraryKeyFileCrypto = {
  digestOf: sha256Hex,
  rowOf,
  isSigningKey,
  isReceivingKey: (publicKey) => isBase64Url(publicKey) && isP256PublicKey(publicKey),
  holds,
  holdsByHost: (publicKey, payload, signature) =>
    isBase64Url(signature) && signatureHolds({ payload, publicKey, signature }),
};
