import { Schema } from "effect";
import {
  CONNECT_SHARED_MOST,
  ConnectInvitationName,
  ConnectSharedId,
  ConnectSharedLockedNote,
  ConnectSharedSeal,
  ConnectSharedSigned,
  ConnectSharedStatement,
} from "./connectShared";
import { UtcTimestamp } from "./events";
import { ConnectPublicKey, ConnectRefusal } from "./octantConnect";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UserEmailAddress } from "./userProfile";

// What a computer asks Octant Connect about artifacts that people share with
// each other: which shares there are, their books and files, to add to one, to
// invite somebody and to answer an invitation. An address in an answer is the
// service's word for whose account it is. What stands in a book is in
// `connectShared.ts`. Every body goes with its digest in the header of
// `CONNECT_LIBRARY_BODY_HEADER`. Rules:
// docs/design/connect-shared-artifacts.md, "What the service does".

const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const CONNECT_SHARED_ROUTES = {
  /** GET: the shares, cards and invitations of this computer's person. */
  shares: "/v1/shares",
  /** PUT: the card that this computer goes by from now on. */
  card: "/v1/shares/card",
  /** GET `?share=&after=`: the entries past a place. POST: more of them. */
  book: "/v1/shares/book",
  /** GET `?share=`: the addresses of those in it whom this person may know by theirs. */
  people: "/v1/shares/people",
  /** GET and PUT `?share=&file=`: one locked file, by its digest. */
  file: "/v1/shares/file",
  /** POST: that no seal here opens for this computer. PUT: one more, for a card that said so. */
  seal: "/v1/shares/seal",
  /** GET `?name=`: an offer. PUT: a new one. DELETE `?name=`: not any more. */
  invitation: "/v1/shares/invitation",
  /** POST: asks to be let in. DELETE `?name=&answer=`: a no to somebody who asked. */
  answer: "/v1/shares/answer",
  /** POST: the service itself stops it, or takes note that this person wants to be out. */
  stop: "/v1/shares/stop",
} as const;

export const CONNECT_INVITATION_MOST = {
  /** How long one can be answered. */
  ms: 7 * 24 * 60 * 60 * 1000,
  /** Accounts that answer one. */
  answers: 20,
  /** New ones of an account in a day, and those that are open at once. */
  aDay: 20,
  open: 50,
} as const;

/** What one request adds to a book. A longer run goes in several. */
export const CONNECT_SHARED_SENT_MOST = { entries: 500, seals: 25_000 } as const;

/** One of the shares that a person owns or is in, or that was over for them lately. */
export const ConnectShareHead = Schema.Struct({
  share: ConnectSharedId,
  /** The person's number in it: 0 for whoever owns it. */
  person: NonNegativeInt,
  /** The last entry that this computer may read, with its digest: 0 and zeros when its card never was in. */
  place: NonNegativeInt,
  last: Digest,
  /** Cards of the same person that are in, where this computer's is not and one of them can let it in. */
  waitsFor: Schema.optional(
    Schema.Array(Digest).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(CONNECT_SHARED_MOST.cards),
    ),
  ),
  /** It came back with a backup, and takes nothing but its own end. */
  held: Schema.optional(Schema.Literal(true)),
  /** It is over without a signed end. The files are gone from here. */
  stopped: Schema.optional(Schema.Literal(true)),
  /** This person asked to be out, which a computer of the owner's signs when it hears of it. */
  leaving: Schema.optional(Schema.Literal(true)),
  /** Cards for which no seal here opens, and that got none from this computer yet. */
  asks: Schema.optional(Schema.Array(Digest).check(Schema.isMaxLength(1_000))),
  /** For the owner: people that are in, and whose account is gone or who asked to be out. */
  leaves: Schema.optional(Schema.Array(PositiveInt).check(Schema.isMaxLength(20_000))),
});
export type ConnectShareHead = typeof ConnectShareHead.Type;

/** Random bytes of an invitation, sealed to a card as a key is. */
const InvitationSeal = Schema.Struct({
  sealedBy: ConnectPublicKey,
  sealed: ConnectSharedSeal.fields.sealed,
});

/** An invitation that this computer's person made. */
export const ConnectInvitationHead = Schema.Struct({
  invitation: ConnectInvitationName,
  share: ConnectSharedId,
  /** The card of the computer that made it. */
  card: Digest,
  until: UtcTimestamp,
  offer: ConnectSharedLockedNote,
  /** What opens it, for this computer. The one that made it has that already. */
  seal: Schema.optional(InvitationSeal),
  answers: Schema.Array(
    Schema.Struct({
      answer: ConnectSharedLockedNote,
      address: UserEmailAddress,
      at: UtcTimestamp,
      /** The answer to them was no. */
      no: Schema.optional(Schema.Literal(true)),
    }),
  ).check(Schema.isMaxLength(CONNECT_INVITATION_MOST.answers)),
});
export type ConnectInvitationHead = typeof ConnectInvitationHead.Type;

/** An answer that this computer's person gave to somebody else's invitation. */
export const ConnectAnswerHead = Schema.Struct({
  invitation: ConnectInvitationName,
  /** The digest of the answer, locked as it was sent. */
  answer: Digest,
  /** Whose invitation it is. */
  address: UserEmailAddress,
  at: UtcTimestamp,
  until: UtcTimestamp,
  no: Schema.optional(Schema.Literal(true)),
});
export type ConnectAnswerHead = typeof ConnectAnswerHead.Type;

export const ConnectShares = Schema.Struct({
  status: Schema.Literal("ok"),
  /** The newest rules that this service reads a book by. No share can begin with newer ones. */
  rules: PositiveInt,
  /** Whether the operator lets shares, people and versions in. Reading and ending go on without. */
  takes: Schema.Boolean,
  /** Whom to write to about misuse, where the operator set it. */
  reportTo: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500))),
  /** What the person keeps here in all, with what others wrote in their shares. */
  space: Schema.Struct({ bytes: NonNegativeInt, mostBytes: NonNegativeInt }),
  /** With how many others the person shares, and the most where there is one. */
  people: Schema.Struct({ count: NonNegativeInt, most: Schema.optional(PositiveInt) }),
  /** The cards of the person's own computers, one for each time that one was let in. */
  cards: Schema.Array(ConnectSharedStatement).check(Schema.isMaxLength(1_000)),
  shares: Schema.Array(ConnectShareHead).check(Schema.isMaxLength(20_000)),
  invitations: Schema.Array(ConnectInvitationHead).check(Schema.isMaxLength(1_000)),
  answers: Schema.Array(ConnectAnswerHead).check(Schema.isMaxLength(1_000)),
});
export type ConnectShares = typeof ConnectShares.Type;
export const decodeConnectShares = Schema.decodeUnknownSync(ConnectShares, STRICT_DECODE_OPTIONS);

/** Part of a book, and what this computer needs to read on in it. */
export const ConnectSharedBookPart = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ok"),
    /** Those that come next. There are more when they do not reach the place below. */
    entries: Schema.Array(ConnectSharedSigned).check(Schema.isMaxLength(10_000)),
    /** The last entry that this computer may read, with its digest. */
    place: PositiveInt,
    last: Digest,
    /** The present key for this computer's card, from each card that sealed it. */
    seals: Schema.Array(Schema.Struct({ by: Digest, seal: ConnectSharedSeal })).check(
      Schema.isMaxLength(1_000),
    ),
  }),
  /** The share is over, and nothing but its name is kept. */
  Schema.Struct({ status: Schema.Literal("over") }),
  ConnectRefusal,
]);
export type ConnectSharedBookPart = typeof ConnectSharedBookPart.Type;
export const decodeConnectSharedBookPart = Schema.decodeUnknownSync(
  ConnectSharedBookPart,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedPeople = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ok"),
    people: Schema.Array(
      Schema.Struct({ person: NonNegativeInt, address: UserEmailAddress }),
    ).check(Schema.isMaxLength(CONNECT_SHARED_MOST.entriesWithEnds)),
  }),
  ConnectRefusal,
]);
export type ConnectSharedPeople = typeof ConnectSharedPeople.Type;
export const decodeConnectSharedPeople = Schema.decodeUnknownSync(
  ConnectSharedPeople,
  STRICT_DECODE_OPTIONS,
);

/** More for a book, in their order: all of them are taken or none. */
export const ConnectSharedAddRequest = Schema.Struct({
  share: ConnectSharedId,
  entries: Schema.Array(ConnectSharedSigned).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CONNECT_SHARED_SENT_MOST.entries),
  ),
  /** One for each card that one of the entries gives the present key to. */
  seals: Schema.Array(ConnectSharedSeal).check(Schema.isMaxLength(CONNECT_SHARED_SENT_MOST.seals)),
  /** For an idle-empty close: refuse atomically if any guest or open invitation is present. */
  onlyIfEmpty: Schema.optional(Schema.Literal(true)),
  /**
   * For a replacement transfer or reconciliation into a successor book: refuse atomically unless
   * this book replaces the named predecessor and that predecessor has not ended.
   */
  replacing: Schema.optional(ConnectSharedId),
  /**
   * For closing a predecessor with `{ kind: "close", next }`: refuse atomically unless the
   * named successor is still open at this exact head.
   */
  nextHead: Schema.optional(
    Schema.Struct({
      place: PositiveInt,
      entry: Digest,
    }),
  ),
});
export type ConnectSharedAddRequest = typeof ConnectSharedAddRequest.Type;
export const decodeConnectSharedAddRequest = Schema.decodeUnknownSync(
  ConnectSharedAddRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedAskSealRequest = Schema.Struct({
  share: ConnectSharedId,
  /** The number of the present key. */
  key: PositiveInt,
});
export type ConnectSharedAskSealRequest = typeof ConnectSharedAskSealRequest.Type;
export const decodeConnectSharedAskSealRequest = Schema.decodeUnknownSync(
  ConnectSharedAskSealRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedSealRequest = Schema.Struct({
  share: ConnectSharedId,
  seal: ConnectSharedSeal,
});
export type ConnectSharedSealRequest = typeof ConnectSharedSealRequest.Type;
export const decodeConnectSharedSealRequest = Schema.decodeUnknownSync(
  ConnectSharedSealRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectInvitationRequest = Schema.Struct({
  invitation: ConnectInvitationName,
  share: ConnectSharedId,
  until: UtcTimestamp,
  offer: ConnectSharedLockedNote,
  /** Its random bytes, for others of the person's computers that are in the share. */
  seals: Schema.Array(Schema.Struct({ card: Digest, ...InvitationSeal.fields })).check(
    Schema.isMaxLength(CONNECT_SHARED_MOST.cards),
  ),
});
export type ConnectInvitationRequest = typeof ConnectInvitationRequest.Type;
export const decodeConnectInvitationRequest = Schema.decodeUnknownSync(
  ConnectInvitationRequest,
  STRICT_DECODE_OPTIONS,
);

/** An invitation as whoever has its code sees it. */
export const ConnectInvitationFound = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ok"),
    offer: ConnectSharedLockedNote,
    /** Whose it is. */
    address: UserEmailAddress,
    until: UtcTimestamp,
    /** The digest of the answer that this person gave already. */
    answered: Schema.optional(Digest),
  }),
  ConnectRefusal,
]);
export type ConnectInvitationFound = typeof ConnectInvitationFound.Type;
export const decodeConnectInvitationFound = Schema.decodeUnknownSync(
  ConnectInvitationFound,
  STRICT_DECODE_OPTIONS,
);

export const ConnectInvitationAnswerRequest = Schema.Struct({
  invitation: ConnectInvitationName,
  answer: ConnectSharedLockedNote,
});
export type ConnectInvitationAnswerRequest = typeof ConnectInvitationAnswerRequest.Type;
export const decodeConnectInvitationAnswerRequest = Schema.decodeUnknownSync(
  ConnectInvitationAnswerRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSharedStopRequest = Schema.Struct({ share: ConnectSharedId });
export type ConnectSharedStopRequest = typeof ConnectSharedStopRequest.Type;
export const decodeConnectSharedStopRequest = Schema.decodeUnknownSync(
  ConnectSharedStopRequest,
  STRICT_DECODE_OPTIONS,
);

/** Why something was not taken, by one who may add it. */
export const ConnectSharedNotTakenWhy = Schema.Literals([
  /** The operator lets no new share, person or version in. */
  "off",
  /** There is no room: the owner's, the service's, or the part of it that one person or all others may take. */
  "full",
  /** The owner shares with as many people as their allowance says. */
  "people",
  /** One of the other limits: a full book, or new computers, keys or files in a day. */
  "too-many",
  /** Another entry came first, or the book ends before that. */
  "not-next",
  /** Somebody or some computer went, and a new key comes first. */
  "key-due",
  /** It came back with a backup, and its owner begins it anew. */
  "held",
  "over",
  /** It names a file that is not here. */
  "no-file",
  /** A card that needs the key gets no seal of it. */
  "no-seal",
  /** A card is not that of the account that it has to be of, or may not be given this. */
  "no-card",
  /** The invitation or the answer is not here any more. */
  "no-answer",
  /** The account answered this invitation, or is in the share, already. */
  "is-in",
  /** It is not in the one form that it has, or says something that cannot be. */
  "broken",
]);
export type ConnectSharedNotTakenWhy = typeof ConnectSharedNotTakenWhy.Type;

export const ConnectSharedOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literal("done") }),
  Schema.Struct({ status: Schema.Literal("not-taken"), why: ConnectSharedNotTakenWhy }),
  ConnectRefusal,
]);
export type ConnectSharedOutcome = typeof ConnectSharedOutcome.Type;
export const decodeConnectSharedOutcome = Schema.decodeUnknownSync(
  ConnectSharedOutcome,
  STRICT_DECODE_OPTIONS,
);
