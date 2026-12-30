import { Schema } from "effect";
import { UtcTimestamp } from "./events";
import { ConnectName, ConnectPublicKey, ConnectSignature } from "./octantConnect";
import { CONNECT_CIRCLE_MAX_ACCEPTED } from "./octantConnectCircle";
import { ReplicaDevicePublicKey } from "./replicaEntry";
import { PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

// An artifact that is shared with other people on the same Octant Connect. It
// has one book of signed entries, which say who is in, what each may do, which
// key locks what, and which versions there are. Beside it lie locked files and
// the keys, sealed to each computer. Connect can open none of them. What a
// version's file holds is in `connectSharedVersion.ts`, apart from here so that
// the service reads no artifact schema. Rules:
// docs/design/connect-shared-artifacts.md.

export const CONNECT_SHARED_ENTRY_FORMAT = "octant.share-entry/1" as const;
export const CONNECT_SHARED_OFFER_FORMAT = "octant.share-offer/1" as const;
export const CONNECT_SHARED_ANSWER_FORMAT = "octant.share-answer/1" as const;

/** The rules this Octant reads a book by. The first entry names them, and they hold for all of it. */
export const CONNECT_SHARED_RULES = 1 as const;

export const CONNECT_SHARED_MOST = {
  /** Versions that are kept, the newest ones. */
  versions: 50,
  /** Things that one version shows. */
  shown: 4_000,
  /** Things that one version brings along, and the files of all of them. */
  brought: 500,
  broughtFiles: 2_000,
  /** Cards that one person has in at a time. */
  cards: 20,
  /** Earlier keys that a new one holds. */
  ringKeys: 4_000,
  /** The entries of a book, the part of one person other than the owner, and room for ends after that. */
  entries: 50_000,
  entriesOfOne: 12_500,
  entriesWithEnds: 60_000,
  /** The text of one entry. */
  entryBytes: 512 * 1024,
} as const;

/** The whole of a version's file, and what it may unpack to: the largest a library file may be. */
export const CONNECT_SHARED_MAX_TEXT_FILE_BYTES = 7 * 1024 * 1024;
export const CONNECT_SHARED_MAX_TEXT_BYTES = 16 * 1024 * 1024;
/** A thing's bytes are cut in pieces of this size, and each is a file of its own. */
export const CONNECT_SHARED_PIECE_BYTES = 4 * 1024 * 1024 - 16 * 1024;
export const CONNECT_SHARED_MAX_FILE_BYTES = CONNECT_SHARED_MAX_TEXT_FILE_BYTES;
export const CONNECT_SHARED_MAX_THING_BYTES = 1024 * 1024 * 1024;

const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const base64Url = (length: number) =>
  Schema.String.check(
    Schema.isMinLength(length),
    Schema.isMaxLength(length),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/),
  );

/** 16 random bytes in hex. */
export const ConnectSharedId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/)).pipe(
  Schema.brand("ConnectSharedId"),
);
export type ConnectSharedId = typeof ConnectSharedId.Type;
export const isConnectSharedId = Schema.is(ConnectSharedId);

/** An invitation's name, worked out from its random bytes. */
export const ConnectInvitationName = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/)).pipe(
  Schema.brand("ConnectInvitationName"),
);
export type ConnectInvitationName = typeof ConnectInvitationName.Type;
export const isConnectInvitationName = Schema.is(ConnectInvitationName);

/** What somebody may do with an artifact that is shared with them. */
export const ConnectSharedRight = Schema.Literals(["view", "edit"]);
export type ConnectSharedRight = typeof ConnectSharedRight.Type;

/** The two keys by which others know a computer. */
export const ConnectSharedCard = Schema.Struct({
  signs: ReplicaDevicePublicKey,
  receives: ConnectPublicKey,
});
export type ConnectSharedCard = typeof ConnectSharedCard.Type;

/**
 * Whose card it is, signed with the host identity key. It names the list entry
 * that let the computer in. Of two for one acceptance the higher number counts.
 */
export const ConnectSharedStatement = Schema.Struct({
  entry: Digest,
  number: PositiveInt,
  card: ConnectSharedCard,
  /** Its person's other computers that it knows, by the entries that let them in. */
  knows: Schema.Array(Digest).check(Schema.isMaxLength(CONNECT_CIRCLE_MAX_ACCEPTED)),
  signature: ConnectSignature,
});
export type ConnectSharedStatement = typeof ConnectSharedStatement.Type;
export const decodeConnectSharedStatement = Schema.decodeUnknownSync(
  ConnectSharedStatement,
  STRICT_DECODE_OPTIONS,
);

/** A name, locked: a 12-byte nonce, 256 bytes and a 16-byte tag. */
export const ConnectSharedLockedName = base64Url(379);

const Cards = Schema.Array(ConnectSharedCard).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(CONNECT_SHARED_MOST.cards),
);

/** One file, by the digest of all of its bytes, and how many they are. */
export const ConnectSharedFile = Schema.Struct({
  digest: Digest,
  bytes: PositiveInt.check(Schema.isLessThanOrEqualTo(CONNECT_SHARED_MAX_FILE_BYTES)),
});
export type ConnectSharedFile = typeof ConnectSharedFile.Type;

/** A thing that a version brings along. Its number is the next one in the book. */
export const ConnectSharedThing = Schema.Struct({
  /** The digest of what it is, which every version that shows it repeats inside. */
  is: Digest,
  files: Schema.Array(ConnectSharedFile).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(Math.ceil(CONNECT_SHARED_MAX_THING_BYTES / CONNECT_SHARED_PIECE_BYTES)),
  ),
});
export type ConnectSharedThing = typeof ConnectSharedThing.Type;

/** The numbers from the first to the last, both among them. */
const Numbers = Schema.Tuple([PositiveInt, PositiveInt]);

export const ConnectSharedSays = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("open"),
    rules: Schema.Literal(CONNECT_SHARED_RULES),
    cards: Cards,
    /** By which the owner's computers find the artifact among their own. */
    mark: Digest,
    /** What only the first key has. */
    key: Digest,
    name: ConnectSharedLockedName,
    /** The share that it goes on from, and the last place there that it goes on from. */
    after: Schema.optional(
      Schema.Struct({ share: ConnectSharedId, place: PositiveInt, entry: Digest }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("give"),
    person: PositiveInt,
    may: ConnectSharedRight,
    cards: Cards,
    /**
     * The digest of the answer that it follows, locked as it was sent, so that
     * nobody learns from it what the answer says. Without one, the two share
     * something already.
     */
    answer: Schema.optional(Digest),
    name: ConnectSharedLockedName,
  }),
  Schema.Struct({ kind: Schema.Literal("right"), person: PositiveInt, may: ConnectSharedRight }),
  Schema.Struct({ kind: Schema.Literal("admit"), cards: Cards }),
  Schema.Struct({
    kind: Schema.Literal("drop"),
    /** By their names. */
    cards: Schema.Array(Digest).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CONNECT_SHARED_MOST.cards),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("end"), person: PositiveInt }),
  Schema.Struct({ kind: Schema.Literal("left") }),
  Schema.Struct({
    kind: Schema.Literal("key"),
    number: PositiveInt,
    key: Digest,
    /** Each earlier key that is still needed, 32 bytes, lowest number first, locked with this one. */
    ring: Schema.String.check(
      Schema.isMaxLength(Math.ceil(((CONNECT_SHARED_MOST.ringKeys * 32 + 28) * 4) / 3)),
      Schema.isPattern(/^[A-Za-z0-9_-]+$/),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("version"),
    file: ConnectSharedFile,
    brings: Schema.optional(
      Schema.Array(ConnectSharedThing).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(CONNECT_SHARED_MOST.brought),
      ),
    ),
    /** Which things it shows, by their numbers, lowest first and none twice. */
    shows: Schema.Array(Numbers).check(Schema.isMaxLength(CONNECT_SHARED_MOST.shown)),
  }),
  Schema.Struct({
    kind: Schema.Literal("close"),
    /** The share that goes on from it. */
    next: Schema.optional(ConnectSharedId),
  }),
]);
export type ConnectSharedSays = typeof ConnectSharedSays.Type;
export type ConnectSharedSaysKind = ConnectSharedSays["kind"];

export const ConnectSharedEntry = Schema.Struct({
  format: Schema.Literal(CONNECT_SHARED_ENTRY_FORMAT),
  share: ConnectSharedId,
  place: PositiveInt,
  /** The digest of the text of the entry before it; zeros on the first. */
  previous: Digest,
  at: UtcTimestamp,
  /** The name of the card that signs it. */
  card: Digest,
  says: ConnectSharedSays,
});
export type ConnectSharedEntry = typeof ConnectSharedEntry.Type;

/** Ed25519, base64: 64 bytes. */
const EntrySignature = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]{86}==$/));

/** An entry as it is sent and kept. */
export const ConnectSharedSigned = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(CONNECT_SHARED_MOST.entryBytes)),
  signature: EntrySignature,
});
export type ConnectSharedSigned = typeof ConnectSharedSigned.Type;

/** The present key for one card: a 12-byte nonce, the 32 bytes locked, and a 16-byte tag. */
export const ConnectSharedSeal = Schema.Struct({
  key: PositiveInt,
  /** Whom it is for. */
  card: Digest,
  sealedBy: ConnectPublicKey,
  sealed: base64Url(80),
});
export type ConnectSharedSeal = typeof ConnectSharedSeal.Type;

/** What whoever invites says: which share, and who they are. */
export const ConnectSharedOffer = Schema.Struct({
  format: Schema.Literal(CONNECT_SHARED_OFFER_FORMAT),
  invitation: ConnectInvitationName,
  share: ConnectSharedId,
  /** The digest of the first entry of its book. */
  first: Digest,
  may: ConnectSharedRight,
  card: ConnectSharedCard,
  name: ConnectName,
  until: UtcTimestamp,
});
export type ConnectSharedOffer = typeof ConnectSharedOffer.Type;

/** What somebody who asks to be let in says. */
export const ConnectSharedAnswer = Schema.Struct({
  format: Schema.Literal(CONNECT_SHARED_ANSWER_FORMAT),
  invitation: ConnectInvitationName,
  /** The digest of the offer's text. */
  offer: Digest,
  card: ConnectSharedCard,
  name: ConnectName,
});
export type ConnectSharedAnswer = typeof ConnectSharedAnswer.Type;

/** An offer or an answer, locked: a 12-byte nonce, 2 KB and a 16-byte tag. */
export const ConnectSharedLockedNote = base64Url(2_768);

const decodeEntry = Schema.decodeUnknownSync(ConnectSharedEntry, STRICT_DECODE_OPTIONS);
const decodeOffer = Schema.decodeUnknownSync(ConnectSharedOffer, STRICT_DECODE_OPTIONS);
const decodeAnswer = Schema.decodeUnknownSync(ConnectSharedAnswer, STRICT_DECODE_OPTIONS);

const canonical = (value: object): string => `${JSON.stringify(value, null, 2)}\n`;

/** Writes with the keys in the order the contract declares, so everybody writes the same text. */
const written =
  <A extends object>(decode: (value: unknown) => A) =>
  (value: object): string =>
    canonical(decode(JSON.parse(JSON.stringify(value))));

/** Throws unless the text is one, and is written the one way there is. */
const read =
  <A extends object>(decode: (value: unknown) => A, what: string) =>
  (text: string): A => {
    const value = decode(JSON.parse(text));
    if (canonical(value) !== text) throw new Error(`${what} is not in its one form.`);
    return value;
  };

export const encodeConnectSharedEntry: (entry: typeof ConnectSharedEntry.Encoded) => string =
  written(decodeEntry);
export const decodeConnectSharedEntry = read(decodeEntry, "An entry of a share");
export const encodeConnectSharedOffer: (offer: typeof ConnectSharedOffer.Encoded) => string =
  written(decodeOffer);
export const decodeConnectSharedOffer = read(decodeOffer, "An offer to share");
export const encodeConnectSharedAnswer: (answer: typeof ConnectSharedAnswer.Encoded) => string =
  written(decodeAnswer);
export const decodeConnectSharedAnswer = read(decodeAnswer, "An answer to an offer");

/**
 * Which rules the first entry of a book names, before it is read by them. A
 * number that this Octant does not know takes a newer one.
 */
export function connectSharedRulesOf(text: string): number | undefined {
  try {
    const entry = JSON.parse(text) as { readonly says?: { readonly rules?: unknown } } | null;
    const rules = entry?.says?.rules;
    return typeof rules === "number" && Number.isSafeInteger(rules) && rules > 0
      ? rules
      : undefined;
  } catch {
    return undefined;
  }
}
