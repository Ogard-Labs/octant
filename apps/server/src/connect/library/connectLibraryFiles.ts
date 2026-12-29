// Writes and reads the two kinds of files in an artifact library. A file that
// is not exactly what its place says, signed by the key that its row is named
// after, is not taken; which of the good ones count is decided apart from
// here. docs/design/connect-artifact-library.md, "A key file" and "A locked
// file", owns the rules.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  CONNECT_LIBRARY_KEY_FILE_FORMAT,
  CONNECT_LIBRARY_MAX_FILE_BYTES,
  CONNECT_LIBRARY_MAX_TEXT_BYTES,
  connectLibraryPieceLength,
  decodeConnectLibraryKeyFile,
  decodeConnectLibraryLockedText,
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
} from "@octant/domain/connect-library-forms";
import {
  readLibraryKeyFile as readKeyFile,
  type LibraryKeyFileCrypto,
  type ReadLibraryKeyFile,
} from "@octant/domain/connect-library-key-file";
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

/** What was signed: the text of a file, and the bytes that follow it where it is a piece. */
export interface LibrarySignedText {
  readonly text: string;
  readonly data?: Uint8Array | undefined;
  /** Enough to lock it again, with the rest. */
  readonly signature: string;
}

/** The digest of a file's text, with what follows it. */
export function libraryTextDigest(text: string | Uint8Array, data?: Uint8Array): string {
  const hash = createHash("sha256").update(text);
  return (data === undefined ? hash : hash.update(data)).digest("hex");
}

/** The digest of a file of either kind, which covers its place and the file before it. */
const digestAt = (place: Placed, textDigest: string): string =>
  libraryDigestOf(libraryPlaceText(place, textDigest));

/** Whether a text is the one that a file of this digest has. */
export const isLibraryTextOf = (
  place: Placed & { readonly digest: string },
  textDigest: string,
): boolean => digestAt(place, textDigest) === place.digest;

/** What a note says of a locked file that is deleted for good. */
export function libraryNoteOf(
  file: ConnectLibraryLockedText,
  data?: Uint8Array,
): ConnectLibraryNote["files"][number] {
  const { number, previous, row } = file;
  const text = libraryTextDigest(encodeConnectLibraryLockedText(file), data);
  return { row, number, previous, text };
}

/** The digest is worked out here, so a note that is not true speaks of no file there ever was. */
const goneIn = ({ files }: ConnectLibraryNote): ReadonlyArray<LibraryGone> =>
  files.map(({ text, ...place }) => ({ ...place, digest: digestAt(place, text) }));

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
  const digest = digestAt(place, libraryDigestOf(text));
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

const KEY_FILE_CRYPTO: LibraryKeyFileCrypto = {
  digestOf: libraryDigestOf,
  rowOf: replicaInstanceIdOf,
  isSigningKey,
  isReceivingKey: isLibraryReceivingKey,
  holds,
  holdsByHost: (publicKey, payload, signature) =>
    Buffer.from(signature, "base64url").toString("base64url") === signature &&
    verifySignature({ payload, signature, publicKey }),
};

/** `identityOf` gives the host identity key that a list entry let in, for a computer. */
export const readLibraryKeyFile = (
  stored: unknown,
  place: Place,
  identityOf: (entry: string) => string | undefined,
): ReadLibraryKeyFile => readKeyFile(stored, place, KEY_FILE_CRYPTO, identityOf);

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

/** Only a piece is followed by something, and exactly by as much as it says. */
const isFollowedBy = (text: ConnectLibraryLockedText, length: number | undefined): boolean =>
  "piece" in text ? length === connectLibraryPieceLength(text.piece) : length === undefined;

const readText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** Where a text ends. Within one, no line but its last begins with that. */
const TEXT_END = "\n}\n";

/** Nothing when it would be larger than a locked file may be. */
export function lockLibraryFile(input: {
  readonly text: ConnectLibraryLockedText;
  /** What follows the text of a piece. */
  readonly data?: Uint8Array | undefined;
  readonly lockKey: LibraryLockKey;
  readonly writes: LibrarySigner;
}): (LibrarySignedText & { readonly bytes: Buffer; readonly digest: string }) | undefined {
  const { data, lockKey, writes } = input;
  const { number, previous, row } = input.text;
  if (!isOfItsRow(input.text, writes.publicKey) || !isFollowedBy(input.text, data?.byteLength)) {
    throw new Error("A library file may hold only what its own row's computer wrote there.");
  }
  const text = encodeConnectLibraryLockedText(input.text);
  const digest = digestAt({ row, number, previous }, libraryTextDigest(text, data));
  const signature = writes.sign(libraryFileText(digest));
  const signed = { text, signature, ...(data === undefined ? {} : { data }) };
  const bytes = lockSignedLibraryText({ place: { row, number }, ...signed, lockKey });
  return bytes === undefined ? undefined : { ...signed, bytes, digest };
}

/** More than the heads of all the blocks that something is packed in, so that it is made in one go. */
const BLOCK_HEADS_BYTES = 64 * 1024;
/** Pictures, videos and fonts are as small as they get already. */
const packedAsIs = (whole: Uint8Array): Buffer =>
  deflateRawSync(whole, { level: 0, chunkSize: whole.byteLength + BLOCK_HEADS_BYTES });

/** How large a file is once it is locked, from how much its text packs to. */
export const libraryLockedBytes = (packed: number): number =>
  libraryFileBytes(HEAD_BYTES + LENGTH_BYTES + packed + SIGNATURE_BYTES + TAG_BYTES);

/**
 * Locks what was signed before, as a file is locked anew where the key it went
 * with may no longer be used, or where the service lost it. Its digest stays.
 */
export function lockSignedLibraryText(
  input: LibrarySignedText & { readonly place: Place; readonly lockKey: LibraryLockKey },
): Buffer | undefined {
  const { data, lockKey, place, signature } = input;
  const { number, row } = place;
  const text = Buffer.from(input.text, "utf8");
  const whole = data === undefined ? text : Buffer.concat([text, data]);
  const packed = data === undefined ? deflateRawSync(whole) : packedAsIs(whole);
  const inside = LENGTH_BYTES + packed.byteLength + SIGNATURE_BYTES;
  const size = libraryLockedBytes(packed.byteLength);
  if (whole.byteLength > CONNECT_LIBRARY_MAX_TEXT_BYTES || size > CONNECT_LIBRARY_MAX_FILE_BYTES) {
    return undefined;
  }
  // Zeros from the start, so what is not written to stays zero.
  const plain = Buffer.alloc(size - HEAD_BYTES - TAG_BYTES);
  plain.writeUInt32BE(packed.byteLength, 0);
  packed.copy(plain, LENGTH_BYTES);
  Buffer.from(signature, "base64").copy(plain, inside - SIGNATURE_BYTES);
  const salt = randomBytes(SALT_BYTES);
  const use = LIBRARY_KEY_USES.lock({ row, number }, lockKey.id);
  const key = libraryKeyFor(lockKey.key, use, salt);
  const cipher = createCipheriv("aes-256-gcm", key, LIBRARY_ZERO_NONCE);
  cipher.setAAD(Buffer.from(use, "utf8"));
  const body = [cipher.update(plain), cipher.final()];
  return Buffer.concat([MARK, Buffer.from(lockKey.id, "hex"), salt, ...body, cipher.getAuthTag()]);
}

export type OpenedLibraryFile =
  | {
      readonly kind: "good";
      readonly file: LibraryFile;
      readonly text: ConnectLibraryLockedText;
      /** The very text that was signed, and its signature, to hand the file on. */
      readonly signed: LibrarySignedText;
    }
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
  const endsAt = unpacked.indexOf(TEXT_END) + TEXT_END.length;
  const data = endsAt < unpacked.byteLength ? unpacked.subarray(endsAt) : undefined;
  const signed = readText.decode(unpacked.subarray(0, endsAt));
  const text = decodeConnectLibraryLockedText(signed);
  if (!isFollowedBy(text, data?.byteLength)) return BROKEN;
  const { list, number, previous, row, seen } = text;
  const digest = digestAt(text, libraryDigestOf(unpacked));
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
    signed: { text: signed, signature, ...(data === undefined ? {} : { data }) },
    file: { number, digest, previous, list, holds: holdsOf(text, seen) },
  };
}

/** What a version shows and the pieces of it are a change like any other, as far as rows go. */
const holdsOf = (
  text: ConnectLibraryLockedText,
  seen: ConnectLibraryLockedText["seen"],
): LibraryFile["holds"] =>
  "gone" in text ? { kind: "note", seen, gone: goneIn(text.gone) } : { kind: "change", seen };

/** What a locked file counts as, from what was signed of one that was found good before. */
export function libraryLockedFileOf(signed: Pick<LibrarySignedText, "data" | "text">): {
  readonly file: LibraryFile;
  readonly text: ConnectLibraryLockedText;
} {
  const text = decodeConnectLibraryLockedText(signed.text);
  const { list, number, previous, seen } = text;
  const digest = digestAt(text, libraryTextDigest(signed.text, signed.data));
  return { text, file: { number, digest, previous, list, holds: holdsOf(text, seen) } };
}
