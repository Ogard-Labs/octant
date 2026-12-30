// The locked files of a share: the text of a version, and the pieces of what
// it shows. The book names each by the digest of its bytes, so what comes back
// from the service is that very file or none. docs/design/
// connect-shared-artifacts.md, "The files" and "Exact forms", owns the rules.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  CONNECT_SHARED_MAX_TEXT_BYTES,
  CONNECT_SHARED_MAX_TEXT_FILE_BYTES,
  CONNECT_SHARED_PIECE_BYTES,
  type ConnectSharedFile,
} from "@octant/contracts/connect-shared";
import {
  decodeConnectSharedVersionText,
  encodeConnectSharedVersionText,
  isLaterConnectSharedVersion,
  type ConnectSharedVersionText,
} from "@octant/contracts/connect-shared-version";
import {
  SHARED_FILE_START,
  SHARED_KEY_USES,
  sharedFilledBytes,
  sharedThingText,
} from "@octant/domain/connect-shared-forms";
import { LIBRARY_ZERO_NONCE, libraryKeyFor } from "../library/connectLibraryKeys";
import { sharedDigestOf, type SharedKeyAt } from "./connectSharedKeys";

const START = Buffer.from(SHARED_FILE_START, "ascii");
const SALT_BYTES = 32;
const LENGTH_BYTES = 4;
const TAG_BYTES = 16;
const TEXT_HEAD_BYTES = START.byteLength + SALT_BYTES;

/** A file as it is sent, with what the book calls it. */
export interface SharedLockedFile extends ConnectSharedFile {
  readonly data: Buffer;
}

const named = (data: Buffer): SharedLockedFile => ({
  data,
  digest: sharedDigestOf(data),
  bytes: data.byteLength as ConnectSharedFile["bytes"],
});

const viewOf = (bytes: Uint8Array): Buffer =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Its key locks one text ever, since it is made with a salt of its own or for one piece. */
function lock(head: Buffer, key: Uint8Array, use: string, plain: Uint8Array): Buffer {
  const cipher = createCipheriv("aes-256-gcm", key, LIBRARY_ZERO_NONCE);
  cipher.setAAD(Buffer.from(use, "utf8"));
  const body = [cipher.update(plain), cipher.final()];
  return Buffer.concat([head, ...body, cipher.getAuthTag()]);
}

/** Throws where the key is another, or something in it was changed. */
function open(file: Buffer, headBytes: number, key: Uint8Array, use: string): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key, LIBRARY_ZERO_NONCE, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(use, "utf8"));
  decipher.setAuthTag(file.subarray(-TAG_BYTES));
  return Buffer.concat([decipher.update(file.subarray(headBytes, -TAG_BYTES)), decipher.final()]);
}

// The text of a version.

/** Nothing when it would be larger than the file of a version may be. */
export function lockSharedText(
  { key, number, share }: SharedKeyAt,
  version: ConnectSharedVersionText,
): SharedLockedFile | undefined {
  const text = Buffer.from(encodeConnectSharedVersionText(version), "utf8");
  const packed = deflateRawSync(text);
  const around = TEXT_HEAD_BYTES + LENGTH_BYTES + TAG_BYTES;
  const size = sharedFilledBytes(around + packed.byteLength);
  if (
    text.byteLength > CONNECT_SHARED_MAX_TEXT_BYTES ||
    size > CONNECT_SHARED_MAX_TEXT_FILE_BYTES
  ) {
    return undefined;
  }
  const plain = Buffer.alloc(size - TEXT_HEAD_BYTES - TAG_BYTES);
  plain.writeUInt32BE(packed.byteLength, 0);
  packed.copy(plain, LENGTH_BYTES);
  const salt = randomBytes(SALT_BYTES);
  const use = SHARED_KEY_USES.text({ share, number });
  return named(lock(Buffer.concat([START, salt]), libraryKeyFor(key, use, salt), use, plain));
}

export type SharedTextRead =
  | { readonly kind: "good"; readonly version: ConnectSharedVersionText }
  /** It does not open, or is not in its one form. */
  | { readonly kind: "broken" }
  /** It is of a newer artifact format than this Octant knows. */
  | { readonly kind: "later" };

const BROKEN = { kind: "broken" } as const;
const readText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function openSharedText(
  { key, number, share }: SharedKeyAt,
  bytes: Uint8Array,
): SharedTextRead {
  const file = viewOf(bytes);
  const isSized =
    file.byteLength > TEXT_HEAD_BYTES + LENGTH_BYTES + TAG_BYTES &&
    file.byteLength <= CONNECT_SHARED_MAX_TEXT_FILE_BYTES;
  if (!isSized || !file.subarray(0, START.byteLength).equals(START)) return BROKEN;
  let text: string;
  try {
    const use = SHARED_KEY_USES.text({ share, number });
    const salt = file.subarray(START.byteLength, TEXT_HEAD_BYTES);
    const plain = open(file, TEXT_HEAD_BYTES, libraryKeyFor(key, use, salt), use);
    const end = LENGTH_BYTES + plain.readUInt32BE(0);
    // Exactly as large as it has to be, so what it says of its length is true as well.
    const isFilled =
      file.byteLength === sharedFilledBytes(TEXT_HEAD_BYTES + end + TAG_BYTES) &&
      !plain.subarray(end).some((byte) => byte !== 0);
    const unpacked = isFilled ? unpack(plain.subarray(LENGTH_BYTES, end)) : undefined;
    if (unpacked === undefined) return BROKEN;
    text = readText.decode(unpacked);
  } catch {
    return BROKEN;
  }
  if (isLaterConnectSharedVersion(text)) return { kind: "later" };
  try {
    const version = decodeConnectSharedVersionText(text);
    return version.share === share ? { kind: "good", version } : BROKEN;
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
  const limits = { maxOutputLength: CONNECT_SHARED_MAX_TEXT_BYTES, info: true };
  const unpacked: unknown = inflateRawSync(packed, limits);
  const isWhole = isUnpacked(unpacked) && unpacked.engine.bytesWritten === packed.byteLength;
  return isWhole ? unpacked.buffer : undefined;
}

// What a version shows.

/** Something that a version shows, by its content and its own random bytes. */
export interface SharedThingContent {
  readonly sha256: string;
  readonly bytes: number;
  /** 32 random bytes, base64url. */
  readonly secret: string;
}

export const newSharedSecret = (): string => randomBytes(32).toString("base64url");

/** What the book says that a thing is. */
export const sharedThingIs = (share: string, thing: SharedThingContent): string =>
  sharedDigestOf(sharedThingText(share, thing));

/** Into how many files it is cut. */
export const sharedPiecesOf = ({ bytes }: Pick<SharedThingContent, "bytes">): number =>
  Math.ceil(bytes / CONNECT_SHARED_PIECE_BYTES);

/** How many bytes of a thing one of its pieces has. */
export const sharedPieceBytes = (thing: Pick<SharedThingContent, "bytes">, piece: number): number =>
  Math.min(CONNECT_SHARED_PIECE_BYTES, thing.bytes - piece * CONNECT_SHARED_PIECE_BYTES);

const pieceKey = (share: string, { secret }: SharedThingContent, piece: number) => {
  const use = SHARED_KEY_USES.piece(share, piece);
  return { use, key: libraryKeyFor(Buffer.from(secret, "base64url"), use) };
};

/** How large the file of a piece is. The last one is filled up, so that it does not tell the size. */
function pieceFileBytes(thing: SharedThingContent, piece: number): number {
  const needed = START.byteLength + sharedPieceBytes(thing, piece) + TAG_BYTES;
  return piece === sharedPiecesOf(thing) - 1 ? sharedFilledBytes(needed) : needed;
}

/** The very same file each time, so one that did not get there can be sent again. */
export function lockSharedPiece(
  share: string,
  thing: SharedThingContent,
  piece: number,
  data: Uint8Array,
): SharedLockedFile {
  if (data.byteLength !== sharedPieceBytes(thing, piece)) {
    throw new Error("A piece has as many bytes as its thing says.");
  }
  const { key, use } = pieceKey(share, thing, piece);
  const plain = Buffer.alloc(pieceFileBytes(thing, piece) - START.byteLength - TAG_BYTES);
  plain.set(data);
  return named(lock(START, key, use, plain));
}

/** Nothing when it is not that piece of that thing. */
export function openSharedPiece(
  share: string,
  thing: SharedThingContent,
  piece: number,
  bytes: Uint8Array,
): Buffer | undefined {
  const file = viewOf(bytes);
  if (
    file.byteLength !== pieceFileBytes(thing, piece) ||
    !file.subarray(0, START.byteLength).equals(START)
  ) {
    return undefined;
  }
  try {
    const { key, use } = pieceKey(share, thing, piece);
    const plain = open(file, START.byteLength, key, use);
    const length = sharedPieceBytes(thing, piece);
    return plain.subarray(length).some((byte) => byte !== 0)
      ? undefined
      : plain.subarray(0, length);
  } catch {
    return undefined;
  }
}
