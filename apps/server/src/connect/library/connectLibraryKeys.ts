// The keys of an artifact library: a row's own two, the lock keys that open
// what is in the rows, the ring that hands them on, and the two that a
// recovery code stands for. docs/design/connect-artifact-library.md, "The
// keys" and "Exact forms", owns the rules.

import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import type { ConnectLibraryKeyFile } from "@octant/contracts/connect-library";
import {
  LIBRARY_CODE_RANDOM_LETTERS,
  LIBRARY_KEY_USES,
  readLibraryCode,
  writeLibraryCode,
} from "@octant/domain/connect-library-forms";
import { replicaInstanceIdOf } from "../../replica/replicaDeviceKeyService";
import {
  makeConnectSealKey,
  openConnectBytes,
  sealConnectBytes,
  type ConnectSealKey,
} from "../connectSeal";

const KEY_BYTES = 32;
const TAG_BYTES = 16;
/** Stands only where a key is used for one text ever. */
export const LIBRARY_ZERO_NONCE = Buffer.alloc(12);

export const libraryDigestOf = (text: string | Uint8Array): string =>
  createHash("sha256").update(text).digest("hex");

export const libraryKeyFor = (key: Uint8Array, use: string, salt: Uint8Array | "" = ""): Buffer =>
  Buffer.from(hkdfSync("sha256", key, salt, use, KEY_BYTES));

// The two that sign files.

/** An Ed25519 key that signs a row's files, or a recovery code's beside them. */
export interface LibrarySigner {
  /** DER SubjectPublicKeyInfo, base64. */
  readonly publicKey: string;
  /** Base64, as beside an entry in any other store. */
  readonly sign: (text: string) => string;
}

function signerOf(privateKey: KeyObject): LibrarySigner {
  const der = createPublicKey(privateKey.export({ type: "pkcs8", format: "pem" })).export({
    type: "spki",
    format: "der",
  });
  return {
    publicKey: der.toString("base64"),
    sign: (text) => sign(null, Buffer.from(text, "utf8"), privateKey).toString("base64"),
  };
}

export interface LibraryRowKeys {
  /** The row's name, which only its writing key has. */
  readonly row: string;
  readonly writes: LibrarySigner;
  readonly receives: ConnectSealKey;
}

const secretOf = (key: KeyObject): string =>
  key.export({ type: "pkcs8", format: "der" }).toString("base64url");

const keyFromSecret = (secret: string | undefined): KeyObject =>
  createPrivateKey({ key: Buffer.from(secret ?? "", "base64url"), format: "der", type: "pkcs8" });

/** A new row's keys, and the text that their computer keeps them as. Whoever has it can write there. */
export function makeLibraryRow(): { readonly keys: LibraryRowKeys; readonly secret: string } {
  const { privateKey } = generateKeyPairSync("ed25519");
  const writes = signerOf(privateKey);
  const receives = makeConnectSealKey();
  return {
    keys: { row: replicaInstanceIdOf(writes.publicKey), writes, receives },
    secret: `${secretOf(privateKey)}.${secretOf(receives.privateKey)}`,
  };
}

/** Throws where the text is not one that a row's keys were kept as. */
export function readLibraryRow(secret: string): LibraryRowKeys {
  const [writing, receiving] = secret.split(".");
  const writes = signerOf(keyFromSecret(writing));
  const privateKey = keyFromSecret(receiving);
  const publicKey = createPublicKey(privateKey.export({ type: "pkcs8", format: "pem" }))
    .export({ type: "spki", format: "der" })
    .toString("base64url");
  if (!isLibraryReceivingKey(publicKey)) throw new Error("The kept library keys cannot be used.");
  return {
    row: replicaInstanceIdOf(writes.publicKey),
    writes,
    receives: { privateKey, publicKey },
  };
}

export const makeLibraryRowKeys = (): LibraryRowKeys => makeLibraryRow().keys;

/** The first bytes of every P-256 SubjectPublicKeyInfo with a whole point; its 64 bytes follow. */
const P256_SPKI_PREFIX = Buffer.from(
  "3059301306072a8648ce3d020106082a8648ce3d03010703420004",
  "hex",
);

/**
 * Whether something can be sealed to a key, and it is written the one way
 * there is. The runtimes this code runs on disagree about the other ways, and
 * a key that one of them cannot use would keep a computer from giving its keys
 * to anybody.
 */
export function isLibraryReceivingKey(publicKey: string): boolean {
  const der = Buffer.from(publicKey, "base64url");
  if (der.toString("base64url") !== publicKey || der.byteLength !== 91) return false;
  if (!der.subarray(0, P256_SPKI_PREFIX.byteLength).equals(P256_SPKI_PREFIX)) return false;
  try {
    // Refuses a point that is not on the curve.
    createPublicKey({ key: der, format: "der", type: "spki" });
    return true;
  } catch {
    return false;
  }
}

// Lock keys, and the ring that they are handed on in.

export interface LibraryLockKey {
  /** Shows which key it is, without giving it away. */
  readonly id: string;
  readonly key: Uint8Array;
}

export const libraryLockKeyOf = (key: Uint8Array): LibraryLockKey => ({
  id: libraryKeyFor(key, LIBRARY_KEY_USES.keyId).toString("hex"),
  key,
});

export const makeLibraryLockKey = (): LibraryLockKey => libraryLockKeyOf(randomBytes(KEY_BYTES));

interface Place {
  readonly row: string;
  readonly number: number;
}

/** Locks every key in one ring, with a key for this one file that is sealed to each reader. */
export function lockLibraryRing(place: Place, keys: ReadonlyArray<LibraryLockKey>) {
  const ringKey = randomBytes(KEY_BYTES);
  const key = libraryKeyFor(ringKey, LIBRARY_KEY_USES.ring(place));
  const cipher = createCipheriv("aes-256-gcm", key, LIBRARY_ZERO_NONCE);
  const body = [...keys.map((each) => cipher.update(each.key)), cipher.final()];
  return {
    ring: Buffer.concat([...body, cipher.getAuthTag()]).toString("base64url"),
    sealTo: (sealTo: string) =>
      sealConnectBytes({
        sealTo,
        contextOf: (sealedBy) => LIBRARY_KEY_USES.seal(place, { sealedBy, sealTo }),
        bytes: ringKey,
      }),
  };
}

export type LibraryReader =
  | { readonly entry: string; readonly statement: number; readonly receives: ConnectSealKey }
  | { readonly code: LibraryCodeKeys };

/**
 * The lock keys that a key file gives to one computer or to a recovery code.
 * None when it gives that one nothing, or what is there does not open.
 */
export function openLibraryRing(
  file: ConnectLibraryKeyFile,
  reader: LibraryReader,
): ReadonlyArray<LibraryLockKey> {
  const [given, key] =
    "code" in reader
      ? [
          file.codes.find(({ signs }) => signs === reader.code.signs.publicKey),
          reader.code.receives,
        ]
      : [
          file.receivers.find(
            ({ entry, statement }) => entry === reader.entry && statement === reader.statement,
          ),
          reader.receives,
        ];
  if (given === undefined) return [];
  const { sealed, sealedBy } = given;
  try {
    const context = LIBRARY_KEY_USES.seal(file, { sealedBy, sealTo: key.publicKey });
    const ringKey = openConnectBytes({ key, sealedBy, context, sealed });
    const ring = Buffer.from(file.ring, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      libraryKeyFor(ringKey, LIBRARY_KEY_USES.ring(file)),
      LIBRARY_ZERO_NONCE,
      { authTagLength: TAG_BYTES },
    );
    decipher.setAuthTag(ring.subarray(-TAG_BYTES));
    const keys = Buffer.concat([decipher.update(ring.subarray(0, -TAG_BYTES)), decipher.final()]);
    if (keys.byteLength % KEY_BYTES !== 0) return [];
    return Array.from({ length: keys.byteLength / KEY_BYTES }, (_, at) =>
      libraryLockKeyOf(keys.subarray(at * KEY_BYTES, (at + 1) * KEY_BYTES)),
    );
  } catch {
    return [];
  }
}

// The recovery code.

export interface LibraryCodeKeys {
  readonly signs: LibrarySigner;
  readonly receives: ConnectSealKey;
}

/** A new code as the person writes it down. 256 is a multiple of 32, so each letter is as likely. */
export const makeLibraryCode = (): string =>
  writeLibraryCode(
    [...randomBytes(LIBRARY_CODE_RANDOM_LETTERS)].map((byte) => byte % 32),
    libraryDigestOf,
  );

/** The first bytes of every Ed25519 PKCS #8 private key (RFC 8410); the 32 bytes of the seed follow. */
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** The two keys that a code stands for, or nothing when what was typed cannot be one. */
export function libraryCodeKeys(typed: string): LibraryCodeKeys | undefined {
  const letters = readLibraryCode(typed, libraryDigestOf);
  if (letters === undefined) return undefined;
  const seed = libraryKeyFor(Buffer.from(letters, "ascii"), LIBRARY_KEY_USES.codeSigns);
  const signs = signerOf(
    createPrivateKey({
      key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
      format: "der",
      type: "pkcs8",
    }),
  );
  // Sixteen bytes more than the order has, so that no number is likelier than another.
  const wide = hkdfSync(
    "sha256",
    Buffer.from(letters, "ascii"),
    "",
    LIBRARY_KEY_USES.codeReceives,
    48,
  );
  const scalar = (BigInt(`0x${Buffer.from(wide).toString("hex")}`) % (P256_ORDER - 1n)) + 1n;
  return {
    signs,
    receives: receivingKeyOf(Buffer.from(scalar.toString(16).padStart(64, "0"), "hex")),
  };
}

function receivingKeyOf(scalar: Buffer): ConnectSealKey {
  const curve = createECDH("prime256v1");
  curve.setPrivateKey(scalar);
  const point = curve.getPublicKey().subarray(1);
  const privateKey = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: scalar.toString("base64url"),
      x: point.subarray(0, 32).toString("base64url"),
      y: point.subarray(32).toString("base64url"),
    },
    format: "jwk",
  });
  return {
    privateKey,
    publicKey: Buffer.concat([P256_SPKI_PREFIX, point]).toString("base64url"),
  };
}
