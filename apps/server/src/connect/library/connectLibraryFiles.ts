// Writes and reads the two kinds of files in an artifact library. A file that
// is not exactly what its place says, signed by the key that its row is named
// after, is not taken; which of the good ones count is decided apart from
// here. docs/design/connect-artifact-library.md, "A key file" and "A locked
// file", owns the rules.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  CONNECT_LIBRARY_KEY_FILE_FORMAT,
  CONNECT_LIBRARY_MAX_FILE_BYTES,
  CONNECT_LIBRARY_MAX_TEXT_BYTES,
  decodeConnectLibraryKeyFile,
  decodeConnectLibraryLockedText,
  decodeConnectLibraryStoredKeyFile,
  encodeConnectLibraryKeyFile,
  encodeConnectLibraryLockedText,
  type ConnectLibraryKeyFile,
  type ConnectLibraryListPoint,
  type ConnectLibraryLockedText,
  type ConnectLibraryNote,
  type ConnectLibraryStatement,
  type ConnectLibraryStoredKeyFile,
} from "@octant/contracts/connect-library";
import {
  LIBRARY_FIRST,
  LIBRARY_KEY_USES,
  libraryCodeHereText,
  libraryFileBytes,
  libraryFileText,
  libraryPlaceText,
  libraryStatementText,
} from "@octant/domain/connect-library-forms";
import type { LibraryFile, LibraryGone, LibraryPoint } from "@octant/domain/connect-library-rows";
import type { LibraryKeyFilePlan } from "@octant/domain/connect-library-writing";
import { verifySignature } from "../../hub/hubCrypto";
import {
  isCanonicalReplicaPublicKey,
  isReplicaSigningKey,
  replicaInstanceIdOf,
  verifyReplicaEntrySignature,
} from "../../replica/replicaDeviceKeyService";
import {
  isLibraryReceivingKey,
  LIBRARY_ZERO_NONCE,
  libraryDigestOf,
  libraryKeyFor,
  lockLibraryRing,
  type LibraryLockKey,
  type LibrarySigner,
} from "./connectLibraryKeys";

interface Place {
  readonly row: string;
  readonly number: number;
}

interface Placed extends Place {
  readonly previous: string;
}

/** The digest of a file of either kind, which covers its place and the file before it. */
const digestAt = (place: Placed, text: string | Uint8Array): string =>
  libraryDigestOf(libraryPlaceText(place, libraryDigestOf(text)));

/** What a note says of a locked file that is deleted for good. */
export function libraryNoteOf(file: ConnectLibraryLockedText): ConnectLibraryNote["files"][number] {
  const { number, previous, row } = file;
  return { row, number, previous, text: libraryDigestOf(encodeConnectLibraryLockedText(file)) };
}

/** The digest is worked out here, so a note that is not true speaks of no file there ever was. */
const goneIn = ({ files }: ConnectLibraryNote): ReadonlyArray<LibraryGone> =>
  files.map(({ text, ...place }) => ({
    ...place,
    digest: libraryDigestOf(libraryPlaceText(place, text)),
  }));

/** Whether a signature is written the one way there is and holds. */
function holds(publicKeyBase64: string, text: string, signatureBase64: string): boolean {
  return (
    Buffer.from(signatureBase64, "base64").toString("base64") === signatureBase64 &&
    verifyReplicaEntrySignature({
      publicKeyBase64,
      payload: Buffer.from(text, "utf8"),
      signatureBase64,
    })
  );
}

const isSigningKey = (publicKey: string): boolean =>
  isCanonicalReplicaPublicKey(publicKey) && isReplicaSigningKey(publicKey);

// Key files.

export interface WrittenLibraryKeyFile {
  readonly stored: ConnectLibraryStoredKeyFile;
  readonly digest: string;
  readonly keys: ConnectLibraryKeyFile;
  /** What it hands on, by what each key is shown by. */
  readonly ring: ReadonlySet<string>;
}

export function writeLibraryKeyFile(input: {
  readonly place: Place & { readonly previous: string; readonly previousKeys: LibraryPoint };
  readonly list: ConnectLibraryListPoint;
  readonly statement: ConnectLibraryStatement;
  readonly says: Omit<LibraryKeyFilePlan, "lockKey" | "when">;
  readonly leaving?: true;
  /** What the row is locked with from here on. */
  readonly lockKey: LibraryLockKey;
  /** Every lock key this computer has. Those that the plan names go into the ring. */
  readonly lockKeys: ReadonlyArray<LibraryLockKey>;
  readonly writes: LibrarySigner;
  /** A recovery code that is at hand: one that is made in this file, or that was typed. */
  readonly code?: LibrarySigner;
}): WrittenLibraryKeyFile {
  const { code, leaving, list, lockKey, lockKeys, place, says, statement, writes } = input;
  const { codes, codesGone, knows, receivers, stopped, tookOff } = says;
  const named = new Set(says.ring);
  const ring = new Map([[lockKey.id, lockKey]]);
  for (const each of lockKeys) if (named.has(each.id)) ring.set(each.id, each);
  const locked = lockLibraryRing(place, [...ring.values()]);
  const text = encodeConnectLibraryKeyFile({
    format: CONNECT_LIBRARY_KEY_FILE_FORMAT,
    ...place,
    list,
    statement,
    lockKey: lockKey.id,
    ring: locked.ring,
    receivers: receivers.map(({ entry, receivingKey, statement: number }) => ({
      entry,
      statement: number,
      ...locked.sealTo(receivingKey),
    })),
    knows,
    stopped,
    tookOff,
    ...(leaving === undefined ? {} : { leaving }),
    codes: codes.map((each) => ({ ...each, ...locked.sealTo(each.receives) })),
    codesGone,
  });
  const digest = digestAt(place, text);
  return {
    stored: {
      text,
      signature: writes.sign(libraryFileText(digest)),
      ...(code === undefined
        ? {}
        : { code: { signs: code.publicKey, signature: code.sign(libraryCodeHereText(digest)) } }),
    },
    digest,
    keys: decodeConnectLibraryKeyFile(text),
    ring: new Set(ring.keys()),
  };
}

export type ReadLibraryKeyFile =
  | {
      readonly kind: "good";
      readonly file: LibraryFile & { readonly holds: { readonly kind: "keys" } };
      readonly keys: ConnectLibraryKeyFile;
    }
  | { readonly kind: "broken" }
  /** It names an acceptance that is on none of the lists held here, so nobody can say yet. */
  | { readonly kind: "unknown-computer" };

/** A row begins with a key file, and each file names the one before it and the key file before it. */
function isInItsPlace({ number, previous, previousKeys }: ConnectLibraryKeyFile): boolean {
  const isFirst = number === 1;
  return (
    (previous === LIBRARY_FIRST) === isFirst &&
    (previousKeys.digest === LIBRARY_FIRST) === isFirst &&
    (previousKeys.number === 0) === isFirst &&
    previousKeys.number < number &&
    (previousKeys.number !== number - 1 || previousKeys.digest === previous)
  );
}

/**
 * A code that is made in a file signs that file, so the service cannot take
 * its signature away without the file being missed.
 */
function hasItsCode(
  { codes, number, row }: ConnectLibraryKeyFile,
  code: ConnectLibraryStoredKeyFile["code"],
): boolean {
  const made = codes.filter((each) => each.made.row === row && each.made.number === number);
  return made.every(({ signs }) => signs === code?.signs);
}

/** `identityOf` gives the host identity key that a list entry let in, for a computer. */
export function readLibraryKeyFile(
  stored: unknown,
  place: Place,
  identityOf: (entry: string) => string | undefined,
): ReadLibraryKeyFile {
  let read: { readonly stored: ConnectLibraryStoredKeyFile; readonly keys: ConnectLibraryKeyFile };
  try {
    const decoded = decodeConnectLibraryStoredKeyFile(stored);
    read = { stored: decoded, keys: decodeConnectLibraryKeyFile(decoded.text) };
  } catch {
    return { kind: "broken" };
  }
  const { code, signature, text } = read.stored;
  const { keys } = read;
  const { statement } = keys;
  const { writingKey } = statement;
  const digest = digestAt(keys, text);
  const isRight =
    keys.row === place.row &&
    keys.number === place.number &&
    isInItsPlace(keys) &&
    hasItsCode(keys, code) &&
    isSigningKey(writingKey) &&
    replicaInstanceIdOf(writingKey) === place.row &&
    holds(writingKey, libraryFileText(digest), signature) &&
    isLibraryReceivingKey(statement.receivingKey) &&
    keys.codes.every(
      ({ receives, signs }) => isSigningKey(signs) && isLibraryReceivingKey(receives),
    ) &&
    [...keys.receivers, ...keys.codes].every(({ sealedBy }) => isLibraryReceivingKey(sealedBy)) &&
    (code === undefined ||
      (isSigningKey(code.signs) && holds(code.signs, libraryCodeHereText(digest), code.signature)));
  if (!isRight) return { kind: "broken" };
  const publicKey = identityOf(statement.entry);
  if (publicKey === undefined) return { kind: "unknown-computer" };
  const payload = libraryStatementText(statement);
  const { signature: byHost } = statement;
  const isOneForm = Buffer.from(byHost, "base64url").toString("base64url") === byHost;
  if (!isOneForm || !verifySignature({ payload, signature: byHost, publicKey })) {
    return { kind: "broken" };
  }
  const { list, number, previous } = keys;
  return {
    kind: "good",
    keys,
    file: { number, digest, previous, list, holds: { kind: "keys", keys, code: code?.signs } },
  };
}

// Locked files.

/** In the open: what it is, which lock key it takes and the salt of its own key. */
const MARK = Buffer.from("octlib/1", "ascii");
const KEY_ID_BYTES = 32;
const SALT_BYTES = 32;
const HEAD_BYTES = MARK.byteLength + KEY_ID_BYTES + SALT_BYTES;
const LENGTH_BYTES = 4;
const SIGNATURE_BYTES = 64;
const TAG_BYTES = 16;

/** A change or a note has to be of the row and the place that it is in, by that row's own key. */
function isOfItsRow(text: ConnectLibraryLockedText, writingKey: string): boolean {
  if (!("entry" in text)) return true;
  const { instanceId, publicKey, sequence } = text.entry.origin;
  return instanceId === text.row && sequence === text.number && publicKey === writingKey;
}

const readText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Nothing when it would be larger than a locked file may be. */
export function lockLibraryFile(input: {
  readonly text: ConnectLibraryLockedText;
  readonly lockKey: LibraryLockKey;
  readonly writes: LibrarySigner;
}): { readonly bytes: Buffer; readonly digest: string } | undefined {
  const { lockKey, writes } = input;
  const { number, previous, row } = input.text;
  if (!isOfItsRow(input.text, writes.publicKey)) {
    throw new Error("A library file may hold only what its own row's computer wrote there.");
  }
  const text = Buffer.from(encodeConnectLibraryLockedText(input.text), "utf8");
  const digest = digestAt({ row, number, previous }, text);
  const packed = deflateRawSync(text);
  const inside = LENGTH_BYTES + packed.byteLength + SIGNATURE_BYTES;
  const size = libraryFileBytes(HEAD_BYTES + inside + TAG_BYTES);
  if (text.byteLength > CONNECT_LIBRARY_MAX_TEXT_BYTES || size > CONNECT_LIBRARY_MAX_FILE_BYTES) {
    return undefined;
  }
  // Zeros from the start, so what is not written to stays zero.
  const plain = Buffer.alloc(size - HEAD_BYTES - TAG_BYTES);
  plain.writeUInt32BE(packed.byteLength, 0);
  packed.copy(plain, LENGTH_BYTES);
  Buffer.from(writes.sign(libraryFileText(digest)), "base64").copy(plain, inside - SIGNATURE_BYTES);
  const salt = randomBytes(SALT_BYTES);
  const use = LIBRARY_KEY_USES.lock({ row, number }, lockKey.id);
  const key = libraryKeyFor(lockKey.key, use, salt);
  const cipher = createCipheriv("aes-256-gcm", key, LIBRARY_ZERO_NONCE);
  cipher.setAAD(Buffer.from(use, "utf8"));
  const body = [cipher.update(plain), cipher.final()];
  const bytes = Buffer.concat([
    MARK,
    Buffer.from(lockKey.id, "hex"),
    salt,
    ...body,
    cipher.getAuthTag(),
  ]);
  return { bytes, digest };
}

export type OpenedLibraryFile =
  | { readonly kind: "good"; readonly file: LibraryFile; readonly text: ConnectLibraryLockedText }
  | { readonly kind: "shut"; readonly why: "no-key" | "broken" };

const BROKEN = { kind: "shut", why: "broken" } as const;

/** Which lock key a locked file says it takes, or nothing where it is no such file. */
export function libraryLockKeyOf(bytes: Uint8Array): string | undefined {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).subarray(
    0,
    HEAD_BYTES,
  );
  if (head.byteLength < HEAD_BYTES || !head.subarray(0, MARK.byteLength).equals(MARK)) {
    return undefined;
  }
  return head.subarray(MARK.byteLength, MARK.byteLength + KEY_ID_BYTES).toString("hex");
}

export function openLibraryFile(
  bytes: Uint8Array,
  place: Place,
  given: {
    /** By what each is shown by. */
    readonly lockKeys: ReadonlyMap<string, LibraryLockKey>;
    readonly writingKey: string;
  },
): OpenedLibraryFile {
  const { lockKeys, writingKey } = given;
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isSized =
    file.byteLength >= HEAD_BYTES + LENGTH_BYTES + SIGNATURE_BYTES + TAG_BYTES &&
    file.byteLength <= CONNECT_LIBRARY_MAX_FILE_BYTES;
  const id = libraryLockKeyOf(file);
  if (!isSized || id === undefined) return BROKEN;
  const lockKey = lockKeys.get(id);
  if (lockKey === undefined) return { kind: "shut", why: "no-key" };
  try {
    const use = LIBRARY_KEY_USES.lock(place, id);
    const key = libraryKeyFor(lockKey.key, use, file.subarray(HEAD_BYTES - SALT_BYTES, HEAD_BYTES));
    const decipher = createDecipheriv("aes-256-gcm", key, LIBRARY_ZERO_NONCE, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(use, "utf8"));
    decipher.setAuthTag(file.subarray(-TAG_BYTES));
    const body = decipher.update(file.subarray(HEAD_BYTES, -TAG_BYTES));
    return readPlain(Buffer.concat([body, decipher.final()]), place, writingKey);
  } catch {
    return BROKEN;
  }
}

/** What `info` makes of the answer, which the runtime's own types leave out. */
const isUnpacked = (
  value: unknown,
): value is { readonly buffer: Buffer; readonly engine: { readonly bytesWritten: number } } =>
  typeof value === "object" && value !== null && "buffer" in value && "engine" in value;

/** Nothing when something is left over after the text, which nobody would ever see. */
function unpack(packed: Buffer): Buffer | undefined {
  // Stops there, however much more a small file would unpack to.
  const limits = { maxOutputLength: CONNECT_LIBRARY_MAX_TEXT_BYTES, info: true };
  const unpacked: unknown = inflateRawSync(packed, limits);
  const isWhole = isUnpacked(unpacked) && unpacked.engine.bytesWritten === packed.byteLength;
  return isWhole ? unpacked.buffer : undefined;
}

/** Throws or says that it is broken when anything in it is not as it has to be. */
function readPlain(plain: Buffer, place: Place, writingKey: string): OpenedLibraryFile {
  const signatureAt = LENGTH_BYTES + plain.readUInt32BE(0);
  const end = signatureAt + SIGNATURE_BYTES;
  // Exactly as large as it has to be, so what it says of its length is true as well.
  const around = HEAD_BYTES + TAG_BYTES;
  if (plain.byteLength + around !== libraryFileBytes(end + around)) return BROKEN;
  if (plain.subarray(end).some((byte) => byte !== 0)) return BROKEN;
  const unpacked = unpack(plain.subarray(LENGTH_BYTES, signatureAt));
  if (unpacked === undefined) return BROKEN;
  const text = decodeConnectLibraryLockedText(readText.decode(unpacked));
  const { list, number, previous, row, seen } = text;
  const digest = digestAt(text, unpacked);
  const signature = plain.subarray(signatureAt, end).toString("base64");
  if (!isSigningKey(writingKey) || !holds(writingKey, libraryFileText(digest), signature)) {
    return BROKEN;
  }
  // The first file of a row is a key file, so there is always one before this.
  const isHere = row === place.row && number === place.number && previous !== LIBRARY_FIRST;
  if (!isHere || !isOfItsRow(text, writingKey)) return BROKEN;
  return {
    kind: "good",
    text,
    file: {
      number,
      digest,
      previous,
      list,
      holds:
        "gone" in text ? { kind: "note", seen, gone: goneIn(text.gone) } : { kind: "change", seen },
    },
  };
}
