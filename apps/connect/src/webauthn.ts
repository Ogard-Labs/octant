// What a browser hands over for a passkey, checked with the platform's own
// crypto. Two things are left out on purpose. A new passkey comes without an
// attestation, so nothing signs it and its key is taken as the browser read it
// out; that it holds shows at the first sign-in. And the counter is not
// compared, since a passkey that follows the person between devices sends zero.

import { createHash, createPublicKey, type KeyObject, verify } from "node:crypto";
import { sameText } from "./keys.ts";

/** By their numbers in the COSE registry: ES256, EdDSA and RS256. */
export const PASSKEY_ALGORITHMS = [-7, -8, -257] as const;
export type PasskeyAlgorithm = (typeof PASSKEY_ALGORITHMS)[number];

/** Every field is base64url, as the page sends it. */
interface PasskeySaid {
  readonly id: string;
  readonly clientDataJSON: string;
  readonly authenticatorData: string;
}
export interface PasskeyAssertion extends PasskeySaid {
  readonly signature: string;
  readonly userHandle: string;
}
export interface PasskeyCreation extends PasskeySaid {
  readonly publicKey: string;
  readonly algorithm: number;
}

export interface NewPasskey {
  readonly credentialId: string;
  readonly publicKey: string;
  readonly algorithm: PasskeyAlgorithm;
  /** Whether it may follow the person to another device. It never changes for one passkey. */
  readonly backupEligible: boolean;
}

/** What this service asked for, which the browser has to have answered. */
interface Asked {
  readonly challenge: string;
  /** The Connect address itself. */
  readonly origin: string;
  readonly rpId: string;
}

const FLAGS = { present: 0x01, verified: 0x04, backupEligible: 0x08, backedUp: 0x10, made: 0x40 };
/** The site's digest, the flags and the counter. */
const FIXED_BYTES = 37;
/** Then the authenticator's model, and the length of the id that follows it. */
const ID_LENGTH_AT = 53;
const ID_AT = 55;
const MAX_ID_BYTES = 1023;
const MAX_KEY_BYTES = 1024;

const bytes = (text: string) => Buffer.from(text, "base64url");
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest();

function answers(clientDataJSON: string, type: string, asked: Asked): boolean {
  let said: unknown;
  try {
    said = JSON.parse(bytes(clientDataJSON).toString("utf8"));
  } catch {
    return false;
  }
  if (typeof said !== "object" || said === null) return false;
  const { challenge, crossOrigin, origin, type: kind } = said as Readonly<Record<string, unknown>>;
  return (
    kind === type &&
    typeof challenge === "string" &&
    sameText(challenge, asked.challenge) &&
    origin === asked.origin &&
    // Either says that the page was inside another one.
    crossOrigin !== true &&
    !("topOrigin" in said)
  );
}

/** The flags, once the answer is for this site and the person themselves unlocked it. */
function flagsOf(data: Buffer, rpId: string): number | undefined {
  if (data.length < FIXED_BYTES || !data.subarray(0, 32).equals(sha256(rpId))) return undefined;
  const flags = data.readUInt8(32);
  const has = (flag: number) => (flags & flag) !== 0;
  if (!has(FLAGS.present) || !has(FLAGS.verified)) return undefined;
  if (has(FLAGS.backedUp) && !has(FLAGS.backupEligible)) return undefined;
  return flags;
}

const isAlgorithm = (value: number): value is PasskeyAlgorithm =>
  PASSKEY_ALGORITHMS.some((algorithm) => algorithm === value);

function fits(key: KeyObject, algorithm: PasskeyAlgorithm): boolean {
  const { asymmetricKeyDetails: details, asymmetricKeyType: type } = key;
  switch (algorithm) {
    case -7:
      return type === "ec" && details?.namedCurve === "prime256v1";
    case -8:
      return type === "ed25519";
    case -257: {
      const length = details?.modulusLength ?? 0;
      return (
        type === "rsa" && length >= 2048 && length <= 4096 && details?.publicExponent === 65_537n
      );
    }
  }
}

const readKey = (publicKey: string): KeyObject =>
  createPublicKey({ key: bytes(publicKey), format: "der", type: "spki" });

/** Whether the passkey signed this; a malformed key or signature is a no. */
export function passkeySignatureHolds(
  held: Pick<NewPasskey, "algorithm" | "publicKey">,
  said: Omit<PasskeyAssertion, "id" | "userHandle">,
): boolean {
  const signed = Buffer.concat([bytes(said.authenticatorData), sha256(bytes(said.clientDataJSON))]);
  try {
    const key = readKey(held.publicKey);
    // Ed25519 hashes for itself. The defaults for the others are DER and PKCS#1 v1.5.
    const digest = held.algorithm === -8 ? null : "sha256";
    return fits(key, held.algorithm) && verify(digest, signed, key, bytes(said.signature));
  } catch {
    return false;
  }
}

/** The passkey that signed in, when everything about its answer holds. */
export function checkAssertion(
  input: Asked & {
    readonly credential: PasskeyAssertion;
    readonly held: NewPasskey;
    /** The account the passkey was made for. */
    readonly accountId: string;
  },
): { readonly credentialId: string } | undefined {
  const { accountId, credential, held } = input;
  if (credential.id !== held.credentialId) return undefined;
  if (!answers(credential.clientDataJSON, "webauthn.get", input)) return undefined;
  const flags = flagsOf(bytes(credential.authenticatorData), input.rpId);
  if (flags === undefined) return undefined;
  if (((flags & FLAGS.backupEligible) !== 0) !== held.backupEligible) return undefined;
  if (!passkeySignatureHolds(held, credential)) return undefined;
  if (!bytes(credential.userHandle).equals(Buffer.from(accountId, "utf8"))) return undefined;
  return { credentialId: held.credentialId };
}

/** A passkey the browser just made, as it is to be kept. */
export function readNewPasskey(
  input: Asked & { readonly credential: PasskeyCreation },
): NewPasskey | undefined {
  const { algorithm, authenticatorData, clientDataJSON, id, publicKey } = input.credential;
  if (!answers(clientDataJSON, "webauthn.create", input)) return undefined;
  const data = bytes(authenticatorData);
  const flags = flagsOf(data, input.rpId);
  if (flags === undefined || (flags & FLAGS.made) === 0 || data.length < ID_AT) return undefined;
  const length = data.readUInt16BE(ID_LENGTH_AT);
  if (length < 1 || length > MAX_ID_BYTES || data.length < ID_AT + length) return undefined;
  if (data.subarray(ID_AT, ID_AT + length).toString("base64url") !== id) return undefined;
  if (!isAlgorithm(algorithm) || bytes(publicKey).length > MAX_KEY_BYTES) return undefined;
  try {
    const key = readKey(publicKey);
    if (!fits(key, algorithm)) return undefined;
    return {
      credentialId: id,
      // Written out again, so only the key itself is kept of what was sent.
      publicKey: key.export({ format: "der", type: "spki" }).toString("base64url"),
      algorithm,
      backupEligible: (flags & FLAGS.backupEligible) !== 0,
    };
  } catch {
    return undefined;
  }
}
