import { Schema } from "effect";
import { ConnectCircleEntry } from "./octantConnectCircle";
import { ConnectRefusal, ConnectSignature } from "./octantConnect";
import { UtcTimestamp } from "./events";
import { ReplicaInstanceId } from "./replicaEntry";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

// What a computer asks Octant Connect about an artifact library it keeps
// there: which rows there are, their files, to add one, to drop some, and to
// say that rows are over. Connect opens none of it. What is in the files is in
// `connectLibrary.ts`. Rules: docs/design/connect-artifact-library.md, "What
// the service does".

const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const CONNECT_LIBRARY_ROUTES = {
  /** GET: which rows there are, and how much room. */
  library: "/v1/library",
  /** GET `?id=`: one signed list that a row was begun on, from its first entry to its last. */
  list: "/v1/library/list",
  /** GET `?row=&after=`: the files of a row past a place. PUT `?row=&number=&kind=`: one more. */
  files: "/v1/library/files",
  /** POST: files that a note says are gone. */
  drop: "/v1/library/drop",
  /** POST: rows that are over. */
  over: "/v1/library/over",
  /** POST: every row, after seven days. DELETE: not after all. */
  order: "/v1/library/order",
} as const;

/** The digest of what is sent, so that who sends it is known before a byte of it is read. */
export const CONNECT_LIBRARY_BODY_HEADER = "octant-connect-body";

/**
 * What a sent file is called. `keys` is a key file, as its stored form in
 * JSON. The other two are locked, and only the word of whoever sends them
 * tells a note from a change: notes still fit when the storage is full.
 */
export const ConnectLibrarySentKind = Schema.Literals(["keys", "change", "note"]);
export type ConnectLibrarySentKind = typeof ConnectLibrarySentKind.Type;
export const isConnectLibrarySentKind = Schema.is(ConnectLibrarySentKind);
export const isConnectLibraryRowId = Schema.is(ReplicaInstanceId);

/** A key file's text stands inside JSON, where each quote and line break takes one letter more. */
export const CONNECT_LIBRARY_MAX_SENT_BYTES = 8 * 1024 * 1024;

/** Files that were dropped keep their places, so an account has a most of these too. */
export const CONNECT_LIBRARY_MOST_PLACES = 1_000_000;

export const ConnectLibraryRowHead = Schema.Struct({
  row: ReplicaInstanceId,
  /** The signed list it was begun on, the entry that let its computer in, and its statement's number. */
  list: Digest,
  entry: Digest,
  statement: PositiveInt,
  /** The furthest place that ever had a file. */
  newest: NonNegativeInt,
  /** How many places before that are empty, which only a restore of the service leaves. */
  empty: NonNegativeInt,
  /** When its own computer last sent something. */
  sentAt: UtcTimestamp,
});
export type ConnectLibraryRowHead = typeof ConnectLibraryRowHead.Type;

/** That rows are over, by a computer with a right to all of them. */
export const ConnectLibraryOverText = Schema.Struct({
  format: Schema.Literal("octant.library-over/1"),
  /** The signed list that the computer was in on, and the entry that let it in. */
  list: Digest,
  by: Digest,
  /** Each with the number of the last file that it had. */
  rows: Schema.Array(Schema.Struct({ row: ReplicaInstanceId, number: NonNegativeInt })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(1_000),
  ),
  at: UtcTimestamp,
});
export type ConnectLibraryOverText = typeof ConnectLibraryOverText.Type;
const decodeOverText = Schema.decodeUnknownSync(ConnectLibraryOverText, STRICT_DECODE_OPTIONS);

/** The one text of it, whose digest its computer's host identity key signs. */
export const encodeConnectLibraryOverText = (over: ConnectLibraryOverText): string =>
  `${JSON.stringify(decodeOverText(JSON.parse(JSON.stringify(over))), null, 2)}\n`;

export const ConnectLibraryOver = Schema.Struct({
  over: ConnectLibraryOverText,
  signature: ConnectSignature,
});
export type ConnectLibraryOver = typeof ConnectLibraryOver.Type;
export const decodeConnectLibraryOver = Schema.decodeUnknownSync(
  ConnectLibraryOver,
  STRICT_DECODE_OPTIONS,
);

export const ConnectLibraryState = Schema.Struct({
  status: Schema.Literal("ok"),
  /** Whether the operator lets new versions in. Key files, notes and reading go on without. */
  takes: Schema.Boolean,
  space: Schema.Struct({
    bytes: NonNegativeInt,
    mostBytes: NonNegativeInt,
    files: NonNegativeInt,
    mostFiles: NonNegativeInt,
  }),
  rows: Schema.Array(ConnectLibraryRowHead).check(Schema.isMaxLength(20_000)),
  over: Schema.Array(ConnectLibraryOver).check(Schema.isMaxLength(20_000)),
  /** Somebody without a computer that is in asked for every row to go, at this time. */
  goesAt: Schema.optional(UtcTimestamp),
});
export type ConnectLibraryState = typeof ConnectLibraryState.Type;
export const decodeConnectLibraryState = Schema.decodeUnknownSync(
  ConnectLibraryState,
  STRICT_DECODE_OPTIONS,
);

export const ConnectLibraryListCopy = Schema.Struct({
  status: Schema.Literal("ok"),
  entries: Schema.Array(ConnectCircleEntry).check(Schema.isMaxLength(300)),
});
export type ConnectLibraryListCopy = typeof ConnectLibraryListCopy.Type;
export const decodeConnectLibraryListCopy = Schema.decodeUnknownSync(
  ConnectLibraryListCopy,
  STRICT_DECODE_OPTIONS,
);

/** Files to drop, and the note that says so: a file this computer sent after all of them. */
export const ConnectLibraryDropRequest = Schema.Struct({
  note: Schema.Struct({ row: ReplicaInstanceId, number: PositiveInt }),
  files: Schema.Array(Schema.Struct({ row: ReplicaInstanceId, number: PositiveInt })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(10_000),
  ),
});
export type ConnectLibraryDropRequest = typeof ConnectLibraryDropRequest.Type;
export const decodeConnectLibraryDropRequest = Schema.decodeUnknownSync(
  ConnectLibraryDropRequest,
  STRICT_DECODE_OPTIONS,
);

/** Why a file was not taken, by one who may add it. */
export const ConnectLibraryNotTakenWhy = Schema.Literals([
  /** The operator lets no new versions in. */
  "off",
  /** The account's storage, or the service's, is full. */
  "full",
  /** There is a file at that place. It may be this very one, whose answer was lost. */
  "taken",
  /** Its number does not follow the newest, or it names a list or an entry that is not held here. */
  "not-next",
  /** The row was deleted. */
  "over",
  /** It is not in the form that such a file has, or not signed as one. */
  "broken",
]);
export type ConnectLibraryNotTakenWhy = typeof ConnectLibraryNotTakenWhy.Type;

export const ConnectLibraryAnswer = Schema.Union([
  Schema.Struct({ status: Schema.Literal("done") }),
  Schema.Struct({ status: Schema.Literal("not-taken"), why: ConnectLibraryNotTakenWhy }),
  ConnectRefusal,
]);
export type ConnectLibraryAnswer = typeof ConnectLibraryAnswer.Type;
export const decodeConnectLibraryAnswer = Schema.decodeUnknownSync(
  ConnectLibraryAnswer,
  STRICT_DECODE_OPTIONS,
);

// How the files of a row come: one after another in one answer, each behind a
// head of 13 bytes. An answer that ends without its last head was cut off.

export type ConnectLibraryPart =
  | { readonly kind: "keys" | "locked"; readonly number: number; readonly bytes: Uint8Array }
  /** A file was here, and somebody with a right to it had it dropped. */
  | { readonly kind: "dropped"; readonly number: number }
  /** The last there is for now, or where to ask on from. */
  | { readonly kind: "end" | "more"; readonly number: number };

const PART_KINDS = ["end", "more", "keys", "locked", "dropped"] as const;
export const CONNECT_LIBRARY_PART_HEAD_BYTES = 13;

export function encodeConnectLibraryPartHead(
  kind: ConnectLibraryPart["kind"],
  number: number,
  length = 0,
): Uint8Array {
  const head = new Uint8Array(CONNECT_LIBRARY_PART_HEAD_BYTES);
  const view = new DataView(head.buffer);
  view.setUint8(0, PART_KINDS.indexOf(kind));
  view.setBigUint64(1, BigInt(number));
  view.setUint32(9, length);
  return head;
}

/** Throws unless the bytes are whole parts, in order, that end with where they end. */
export function decodeConnectLibraryParts(bytes: Uint8Array): ReadonlyArray<ConnectLibraryPart> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: ConnectLibraryPart[] = [];
  let last = 0;
  for (let at = 0; at < bytes.byteLength;) {
    if (parts.at(-1)?.kind === "end" || parts.at(-1)?.kind === "more") break;
    if (at + CONNECT_LIBRARY_PART_HEAD_BYTES > bytes.byteLength) break;
    const kind = PART_KINDS[view.getUint8(at)];
    const number = Number(view.getBigUint64(at + 1));
    const length = view.getUint32(at + 9);
    at += CONNECT_LIBRARY_PART_HEAD_BYTES;
    const isFile = kind === "keys" || kind === "locked";
    const isAfter = isFile || kind === "dropped" ? number > last : number >= last;
    if (kind === undefined || !Number.isSafeInteger(number) || !isAfter) break;
    if (at + length > bytes.byteLength || length > 0 !== isFile) break;
    last = number;
    parts.push(
      isFile ? { kind, number, bytes: bytes.subarray(at, at + length) } : { kind, number },
    );
    at += length;
    const isLast = kind === "end" || kind === "more";
    if (isLast && at === bytes.byteLength) return parts;
  }
  throw new Error("The files of a library row came in part.");
}
