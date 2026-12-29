import { Schema } from "effect";
import { CanvasId, CanvasVersionId } from "./canvasIdentity";
import { ConnectPublicKey, ConnectSignature } from "./octantConnect";
import {
  encodeReplicaEntry,
  ReplicaArtifactEntry,
  ReplicaArtifactOrigin,
  ReplicaChoiceAnswerEntry,
  ReplicaCommentEntry,
  ReplicaDevicePublicKey,
  ReplicaInstanceId,
} from "./replicaEntry";
import { PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

// The artifact library that a person's computers keep on Octant Connect. Each
// has one row of numbered files that only it adds to: key files, which hand
// its keys to the others, and locked files, which hold what it wrote. Connect
// can open none of them. Rules: docs/design/connect-artifact-library.md.

export const CONNECT_LIBRARY_KEY_FILE_FORMAT = "octant.library-key-file/1" as const;
export const CONNECT_LIBRARY_FILE_FORMAT = "octant.library-file/1" as const;
/** What a version shows and its own text only names: pictures, videos and fonts. */
export const CONNECT_LIBRARY_ENCLOSURE_FORMAT = "octant.library-enclosure/1" as const;

/** The whole of a locked file as it is stored: room for the largest artifact a host publishes. */
export const CONNECT_LIBRARY_MAX_FILE_BYTES = 7 * 1024 * 1024;
/** What a locked file may unpack to; a reader stops there and refuses it. */
export const CONNECT_LIBRARY_MAX_TEXT_BYTES = 16 * 1024 * 1024;
export const CONNECT_LIBRARY_MAX_KEY_FILE_BYTES = 1024 * 1024;
/** How many files one note may name as gone. */
export const CONNECT_LIBRARY_MAX_GONE = 10_000;
/** How many things one list names. A version that shows more has further lists. */
export const CONNECT_LIBRARY_MAX_SHOWN = 4_000;
/** The largest thing that is sent along: the largest clip that Octant keeps. */
export const CONNECT_LIBRARY_MAX_ENCLOSED_BYTES = 1024 * 1024 * 1024;
/** As much of it as goes in one file, which is then 4 MB when it is locked. */
export const CONNECT_LIBRARY_PIECE_BYTES = 4 * 1024 * 1024 - 16 * 1024;
/**
 * The most that a key file says of each thing. A key file that has all of them
 * is still no larger than one may be, so whoever writes one leaves out what
 * matters least and is never kept from writing it.
 */
export const CONNECT_LIBRARY_MOST = {
  /** Computers it knows. */
  knows: 2_000,
  /** Rows that stopped, and in a locked file, rows that its writer had read. */
  rows: 1_000,
  codes: 20,
  codesGone: 500,
  /** Lock keys in the ring. */
  lockKeys: 4_000,
} as const;
const LOCK_KEY_BYTES = 32;
const TAG_BYTES = 16;
const MAX_RING_LETTERS = Math.ceil(
  ((CONNECT_LIBRARY_MOST.lockKeys * LOCK_KEY_BYTES + TAG_BYTES) * 4) / 3,
);

const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const WholeNumber = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const base64Url = (minimum: number, maximum: number) =>
  Schema.String.check(
    Schema.isMinLength(minimum),
    Schema.isMaxLength(maximum),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/),
  );
/** Ed25519, base64: 64 bytes. */
const FileSignature = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]{86}==$/));

/** Which signed list a computer went by, and how much of it it had. */
export const ConnectLibraryListPoint = Schema.Struct({
  id: Digest,
  entries: PositiveInt,
  last: Digest,
});
export type ConnectLibraryListPoint = typeof ConnectLibraryListPoint.Type;

/** One file of a row. Its digest covers its place, and fixes every file before it too. */
export const ConnectLibraryFilePoint = Schema.Struct({
  row: ReplicaInstanceId,
  number: PositiveInt,
  digest: Digest,
});
export type ConnectLibraryFilePoint = typeof ConnectLibraryFilePoint.Type;

/** A file by its number and digest. Number 0, with a digest of zeros, is none. */
const PointOrNone = Schema.Struct({ number: WholeNumber, digest: Digest });

/** A file that a row counts to, and its newest key file up to there. */
export const ConnectLibraryReach = Schema.Struct({
  row: ReplicaInstanceId,
  ...PointOrNone.fields,
  keys: PointOrNone,
});
export type ConnectLibraryReach = typeof ConnectLibraryReach.Type;

/**
 * A computer's writing and receiving key, signed with its host identity key.
 * It names the list entry that let the computer in, so one made for an earlier
 * acceptance is worth nothing later. Of two for one acceptance the higher
 * number counts.
 */
export const ConnectLibraryStatement = Schema.Struct({
  entry: Digest,
  number: PositiveInt,
  writingKey: ReplicaDevicePublicKey,
  receivingKey: ConnectPublicKey,
  signature: ConnectSignature,
});
export type ConnectLibraryStatement = typeof ConnectLibraryStatement.Type;

/** A ring key for one reader: a 12-byte nonce, the 32 bytes locked, and a 16-byte tag. */
const SealedRingKey = { sealedBy: ConnectPublicKey, sealed: base64Url(80, 80) } as const;

/** Why nothing more is sealed to a recovery code. */
export const ConnectLibraryCodeGone = Schema.Literals([
  /** Another one was made in its place. */
  "replaced",
  /** Somebody opened the library with it. */
  "used",
  /** A computer that had it at hand went off the list. */
  "taken-off",
]);
export type ConnectLibraryCodeGone = typeof ConnectLibraryCodeGone.Type;

/** What the service can read of a key file, which is all but the keys in it. */
export const ConnectLibraryKeyFile = Schema.Struct({
  format: Schema.Literal(CONNECT_LIBRARY_KEY_FILE_FORMAT),
  row: ReplicaInstanceId,
  number: PositiveInt,
  /** The digest of the file before this one; zeros on the first. */
  previous: Digest,
  /**
   * The key file before this one. So key files can be checked by themselves,
   * also by a computer that has no key to the locked files between them.
   */
  previousKeys: PointOrNone,
  list: ConnectLibraryListPoint,
  statement: ConnectLibraryStatement,
  /** Which lock key the row is locked with from here on. */
  lockKey: Digest,
  /**
   * Every lock key this computer has that some row is locked with, 32 bytes
   * each, locked with a key made for this file.
   */
  ring: base64Url(64, MAX_RING_LETTERS),
  /** Each computer it gives that key to, by the list entry that let that one in and its statement. */
  receivers: Schema.Array(
    Schema.Struct({ entry: Digest, statement: PositiveInt, ...SealedRingKey }),
  ).check(Schema.isMaxLength(300)),
  /** Every computer it knows, by its list entry, also one that has no row. */
  knows: Schema.Array(Digest).check(Schema.isMaxLength(CONNECT_LIBRARY_MOST.knows)),
  /**
   * Each row that no longer goes on, and how far it counts. A row where files
   * are lost stands here more than once: the highest number is how far it goes,
   * and each other one is the last file before a place that nothing leads back
   * past. For an end the key files there are certain as well.
   */
  stopped: Schema.Array(
    Schema.Struct({ ...ConnectLibraryReach.fields, kind: Schema.Literals(["end", "reading"]) }),
  ).check(Schema.isMaxLength(CONNECT_LIBRARY_MOST.rows)),
  /**
   * Whom this computer took off the list, by the entry that did it. An end that
   * it set before that stands among the rows, so where none does, none was set.
   */
  tookOff: Schema.Array(Digest).check(Schema.isMaxLength(300)),
  /** It is taking itself off, so nothing after this file counts. */
  leaving: Schema.optional(Schema.Literal(true)),
  /** Each recovery code that stands: its public halves, the file it was made in, and the key. */
  codes: Schema.Array(
    Schema.Struct({
      signs: ReplicaDevicePublicKey,
      receives: ConnectPublicKey,
      made: Schema.Struct({ row: ReplicaInstanceId, number: PositiveInt }),
      ...SealedRingKey,
    }),
  ).check(Schema.isMaxLength(CONNECT_LIBRARY_MOST.codes)),
  /** Each code that no longer stands, by its signing half. */
  codesGone: Schema.Array(
    Schema.Struct({ signs: ReplicaDevicePublicKey, why: ConnectLibraryCodeGone }),
  ).check(Schema.isMaxLength(CONNECT_LIBRARY_MOST.codesGone)),
});
export type ConnectLibraryKeyFile = typeof ConnectLibraryKeyFile.Type;

/**
 * Files that were dropped because an artifact was deleted for good. It never
 * names a key file or another note. Each is given by what its digest is made
 * of, so a note cannot say of a file that another one came before it.
 */
export const ConnectLibraryNote = Schema.Struct({
  artifact: ReplicaArtifactOrigin,
  files: Schema.Array(
    Schema.Struct({
      row: ReplicaInstanceId,
      number: PositiveInt,
      previous: Digest,
      /** The digest of its text alone. */
      text: Digest,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(CONNECT_LIBRARY_MAX_GONE)),
});
export type ConnectLibraryNote = typeof ConnectLibraryNote.Type;

const lockedFileHead = {
  format: Schema.Literal(CONNECT_LIBRARY_FILE_FORMAT),
  row: ReplicaInstanceId,
  number: PositiveInt,
  /** The digest of the file before this one, of either kind. */
  previous: Digest,
  list: ConnectLibraryListPoint,
  /** The newest file this computer had read of each other row that counts. */
  seen: Schema.Array(ConnectLibraryFilePoint).check(Schema.isMaxLength(CONNECT_LIBRARY_MOST.rows)),
} as const;

const EnclosedBytes = PositiveInt.check(
  Schema.isLessThanOrEqualTo(CONNECT_LIBRARY_MAX_ENCLOSED_BYTES),
);

/**
 * What one version of an artifact shows, by the name that its text gives each
 * thing, and which bytes that is. It is the word of the computer that sent the
 * version.
 */
export const ConnectLibraryShows = Schema.Struct({
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  things: Schema.Array(
    Schema.Struct({
      name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(1_200)),
      sha256: Digest,
      bytes: EnclosedBytes,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(CONNECT_LIBRARY_MAX_SHOWN)),
});
export type ConnectLibraryShows = typeof ConnectLibraryShows.Type;

/** Some of the bytes of one thing that an artifact shows. They follow the text as they are. */
export const ConnectLibraryPiece = Schema.Struct({
  canvasId: CanvasId,
  /** Of all of it, and how long all of it is. */
  sha256: Digest,
  bytes: EnclosedBytes,
  /** Where in it this one begins. Each is as long as one may be, but for the last. */
  from: WholeNumber,
}).check(
  Schema.makeFilter(({ bytes, from }) => from < bytes && from % CONNECT_LIBRARY_PIECE_BYTES === 0, {
    message: "A piece begins at a whole number of pieces, before the end.",
  }),
);
export type ConnectLibraryPiece = typeof ConnectLibraryPiece.Type;

/** How many bytes follow a piece's text. */
export const connectLibraryPieceLength = ({
  bytes,
  from,
}: Pick<ConnectLibraryPiece, "bytes" | "from">): number =>
  Math.min(CONNECT_LIBRARY_PIECE_BYTES, bytes - from);

const enclosureHead = {
  ...lockedFileHead,
  format: Schema.Literal(CONNECT_LIBRARY_ENCLOSURE_FORMAT),
} as const;

/**
 * What a locked file says once it is open: one change to an artifact, a note,
 * what a version shows, or a piece of one of those things. It holds no
 * membership record: the signed list and the key files say who is in.
 */
export const ConnectLibraryLockedText = Schema.Union([
  Schema.Struct({
    ...lockedFileHead,
    entry: Schema.Union([ReplicaArtifactEntry, ReplicaCommentEntry, ReplicaChoiceAnswerEntry]),
  }),
  Schema.Struct({ ...lockedFileHead, gone: ConnectLibraryNote }),
  Schema.Struct({ ...enclosureHead, shows: ConnectLibraryShows }),
  Schema.Struct({ ...enclosureHead, piece: ConnectLibraryPiece }),
]);
export type ConnectLibraryLockedText = typeof ConnectLibraryLockedText.Type;

/** A key file as it is stored. The recovery code signs beside the row's key where it was at hand. */
export const ConnectLibraryStoredKeyFile = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(CONNECT_LIBRARY_MAX_KEY_FILE_BYTES)),
  signature: FileSignature,
  code: Schema.optional(Schema.Struct({ signs: ReplicaDevicePublicKey, signature: FileSignature })),
});
export type ConnectLibraryStoredKeyFile = typeof ConnectLibraryStoredKeyFile.Type;
export const decodeConnectLibraryStoredKeyFile = Schema.decodeUnknownSync(
  ConnectLibraryStoredKeyFile,
  STRICT_DECODE_OPTIONS,
);

const decodeKeyFile = Schema.decodeUnknownSync(ConnectLibraryKeyFile, STRICT_DECODE_OPTIONS);
const decodeLockedText = Schema.decodeUnknownSync(ConnectLibraryLockedText, STRICT_DECODE_OPTIONS);

const canonical = (value: object): string => `${JSON.stringify(value, null, 2)}\n`;

/** The one text of a key file: its keys in the order the contract declares. */
export function encodeConnectLibraryKeyFile(file: typeof ConnectLibraryKeyFile.Encoded): string {
  // Decoding puts the keys in schema order, so every writer writes the same text.
  return canonical(decodeKeyFile(JSON.parse(JSON.stringify(file))));
}

/** Throws unless the text is a key file and is written the one way there is. */
export function decodeConnectLibraryKeyFile(text: string): ConnectLibraryKeyFile {
  const file = decodeKeyFile(JSON.parse(text));
  if (canonical(file) !== text) throw new Error("A library key file is not in its one form.");
  return file;
}

export function encodeConnectLibraryLockedText(file: ConnectLibraryLockedText): string {
  // The entry keeps the order its own format gives it.
  const entry: unknown = "entry" in file ? JSON.parse(encodeReplicaEntry(file.entry)) : undefined;
  const placed = decodeLockedText(
    JSON.parse(JSON.stringify(entry === undefined ? file : { ...file, entry })),
  );
  return canonical(entry === undefined ? placed : { ...placed, entry });
}

/** Throws unless the text says one of those things, and is written the one way there is. */
export function decodeConnectLibraryLockedText(text: string): ConnectLibraryLockedText {
  const file = decodeLockedText(JSON.parse(text));
  if (encodeConnectLibraryLockedText(file) !== text) {
    throw new Error("A library file is not in its one form.");
  }
  return file;
}
