// Sealing an alert's words for one phone.
//
// A notification service, Apple, Google and the phone's operating system can
// all read what a push carries. When a service sends for this computer, the
// words are therefore encrypted to the key the phone registered for this
// computer, and only that phone holds the private half.
//
// The construction is HPKE (RFC 9180) base mode with DHKEM(X25519,
// HKDF-SHA256), HKDF-SHA256 and AES-256-GCM: one message, sequence 0, empty
// associated data, over content padded to one fixed size. The info string
// binds the computer and the device, so a text sealed for one phone and
// computer does not open as another's. It is built from `node:crypto` alone,
// and the tests check it against the published vector for this suite. Nothing
// here logs or keeps what it seals.

import {
  createCipheriv,
  createHmac,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  type KeyObject,
} from "node:crypto";
import {
  SEALED_PUSH_TEXT_BYTES,
  type PushAlertV2,
  type SealedPushTextV1,
} from "@octant/contracts";
import { sealedPushTextInfo } from "@octant/domain/phone-notification-service-policy";

const KEM_SUITE = Buffer.from([0x4b, 0x45, 0x4d, 0x00, 0x20]); // "KEM" || 0x0020
const HPKE_SUITE = Buffer.from([0x48, 0x50, 0x4b, 0x45, 0x00, 0x20, 0x00, 0x01, 0x00, 0x02]);
const VERSION_LABEL = Buffer.from("HPKE-v1");
const EMPTY = Buffer.alloc(0);

function hkdfExtract(salt: Buffer, ikm: Buffer): Buffer {
  return createHmac("sha256", salt).update(ikm).digest();
}

/** Every length asked for here is within one SHA-256 block, so one round is all of it. */
function hkdfExpand(prk: Buffer, info: Buffer, length: number): Buffer {
  return createHmac("sha256", prk)
    .update(Buffer.concat([info, Buffer.from([1])]))
    .digest()
    .subarray(0, length);
}

function labeledExtract(suite: Buffer, salt: Buffer, label: string, ikm: Buffer): Buffer {
  return hkdfExtract(salt, Buffer.concat([VERSION_LABEL, suite, Buffer.from(label), ikm]));
}

function labeledExpand(
  suite: Buffer,
  prk: Buffer,
  label: string,
  info: Buffer,
  length: number,
): Buffer {
  const prefix = Buffer.from([length >> 8, length & 0xff]);
  return hkdfExpand(
    prk,
    Buffer.concat([prefix, VERSION_LABEL, suite, Buffer.from(label), info]),
    length,
  );
}

function rawPublicKey(key: KeyObject): Buffer {
  const { x } = key.export({ format: "jwk" });
  return Buffer.from(x ?? "", "base64url");
}

/** The fields a phone reads from a direct alert, under the same names. */
export function pushTextContent(alert: PushAlertV2): Readonly<Record<string, string | number>> {
  return {
    v: alert.version,
    kind: alert.kind,
    hostId: String(alert.hostId),
    ...(alert.threadId === undefined ? {} : { threadId: alert.threadId }),
    ...(alert.mode === undefined ? {} : { mode: alert.mode }),
    title: alert.title,
    body: alert.body,
  };
}

/**
 * The content sealed to one phone; undefined for a key that is no usable
 * X25519 public key and for content over the bound. The caller then sends the
 * placeholder alone, never the words in another form.
 */
export function sealPushText(input: {
  readonly hostId: string;
  readonly deviceId: string;
  /** The phone's raw X25519 public key, unpadded base64url. */
  readonly textKey: string;
  readonly content: Readonly<Record<string, string | number>>;
}): SealedPushTextV1 | undefined {
  const content = Buffer.from(JSON.stringify(input.content), "utf8");
  if (content.length > SEALED_PUSH_TEXT_BYTES) return undefined;
  // Padded with JSON whitespace, which the phone's parser skips. Unpadded, the
  // length would tell the kind of alert and how long the thread's name is.
  const plaintext = Buffer.alloc(SEALED_PUSH_TEXT_BYTES, 0x20);
  content.copy(plaintext);

  // An ephemeral key for each alert, so no two seals share a key.
  const ephemeral = generateKeyPairSync("x25519");
  let sharedPoint: Buffer;
  try {
    sharedPoint = diffieHellman({
      privateKey: ephemeral.privateKey,
      publicKey: createPublicKey({
        key: { kty: "OKP", crv: "X25519", x: input.textKey },
        format: "jwk",
      }),
    });
  } catch {
    return undefined;
  }
  // RFC 9180 §7.1.4: an all-zero output means a low-order public key.
  if (sharedPoint.every((byte) => byte === 0)) return undefined;
  const encapsulatedKey = rawPublicKey(ephemeral.publicKey);
  const sharedSecret = labeledExpand(
    KEM_SUITE,
    labeledExtract(KEM_SUITE, EMPTY, "eae_prk", sharedPoint),
    "shared_secret",
    Buffer.concat([encapsulatedKey, Buffer.from(input.textKey, "base64url")]),
    32,
  );

  // Key schedule, base mode: no pre-shared key.
  const context = Buffer.concat([
    Buffer.from([0x00]),
    labeledExtract(HPKE_SUITE, EMPTY, "psk_id_hash", EMPTY),
    labeledExtract(
      HPKE_SUITE,
      EMPTY,
      "info_hash",
      Buffer.from(sealedPushTextInfo({ hostId: input.hostId, deviceId: input.deviceId }), "utf8"),
    ),
  ]);
  const secret = labeledExtract(HPKE_SUITE, sharedSecret, "secret", EMPTY);
  const cipher = createCipheriv(
    "aes-256-gcm",
    labeledExpand(HPKE_SUITE, secret, "key", context, 32),
    labeledExpand(HPKE_SUITE, secret, "base_nonce", context, 12),
  );
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return {
    encapsulatedKey: encapsulatedKey.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
  };
}
