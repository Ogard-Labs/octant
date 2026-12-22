import { Schema } from "effect";
import { UtcTimestamp } from "./events";
import {
  ConnectContactMessage,
  ConnectEntryId,
  ConnectHostRefusalKind,
  ConnectJoinId,
  ConnectName,
  ConnectPlatform,
  ConnectPublicKey,
  ConnectRole,
  ConnectSignature,
} from "./octantConnect";
import { DeviceId, StableHostId } from "./remoteAccess";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

// The person's own computers and devices, as those computers signed them.
// Octant Connect keeps and passes on this list, called the circle, and can
// change nothing in it: every entry is signed by a computer that is already
// in. Rules: docs/design/octant-connect.md, "Accept once".

const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const base64Url = (minimum: number, maximum: number) =>
  Schema.String.check(
    Schema.isMinLength(minimum),
    Schema.isMaxLength(maximum),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/),
  );

/** Thirty-two random bytes, base64url. */
const ConnectNonce = base64Url(43, 43);

export const ConnectCircleMember = Schema.Union([
  /** A computer signs with its host identity key, the one a paired device already checks. */
  Schema.Struct({
    role: Schema.Literal("computer"),
    publicKey: ConnectPublicKey,
    hostId: StableHostId,
  }),
  /** A phone or tablet signs with its Connect key. */
  Schema.Struct({ role: Schema.Literal("device"), publicKey: ConnectPublicKey }),
]);
export type ConnectCircleMember = typeof ConnectCircleMember.Type;

const entryBase = {
  /** The entry before this one, as the SHA-256 of what it signed; zeros on the first. */
  previous: digest,
  /** The computer that signed, by its key's fingerprint. */
  by: digest,
  at: UtcTimestamp,
  signature: ConnectSignature,
};

export const ConnectCircleEntry = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["start", "accept"]),
    ...entryBase,
    member: ConnectCircleMember,
  }),
  Schema.Struct({ kind: Schema.Literal("remove"), ...entryBase, member: digest }),
]);
export type ConnectCircleEntry = typeof ConnectCircleEntry.Type;

/** Years of new phones; a person who fills it starts over. */
export const CONNECT_CIRCLE_MAX_ENTRIES = 300;
const Entries = Schema.Array(ConnectCircleEntry).check(
  Schema.isMaxLength(CONNECT_CIRCLE_MAX_ENTRIES),
);

/** How long one request to be accepted is good for; an app that still waits asks again. */
export const CONNECT_JOIN_LIFETIME_MS = 30 * 60 * 1000;

/** A computer's random half of the code, signed for one request before the newcomer shows its own. */
export const ConnectJoinAnswer = Schema.Struct({
  by: digest,
  random: ConnectNonce,
  at: UtcTimestamp,
  signature: ConnectSignature,
});
export type ConnectJoinAnswer = typeof ConnectJoinAnswer.Type;

/** An app or computer that signed in and asks to be accepted. Its name is what it calls itself. */
export const ConnectJoin = Schema.Struct({
  joinId: ConnectJoinId,
  entryId: ConnectEntryId,
  name: ConnectName,
  platform: ConnectPlatform,
  role: ConnectRole,
  member: ConnectCircleMember,
  askedAt: UtcTimestamp,
  /** Its own random half, hidden in a digest until a computer has answered. */
  commitment: digest,
  answer: Schema.optional(ConnectJoinAnswer),
  nonce: Schema.optional(ConnectNonce),
});
export type ConnectJoin = typeof ConnectJoin.Type;

/** Everything Connect holds about one account's circle. Each reader checks all of it. */
export const ConnectCircleState = Schema.Struct({
  status: Schema.Literal("ok"),
  entries: Entries,
  joins: Schema.Array(ConnectJoin).check(Schema.isMaxLength(20)),
  /** Which entry on the account each device's key belongs to. */
  devices: Schema.Array(Schema.Struct({ entryId: ConnectEntryId, key: digest })).check(
    Schema.isMaxLength(200),
  ),
});
export type ConnectCircleState = typeof ConnectCircleState.Type;
export const decodeConnectCircleState = Schema.decodeUnknownSync(
  ConnectCircleState,
  STRICT_DECODE_OPTIONS,
);

/**
 * Entries to add after `after`, which is how many the sender knows to be
 * there. `start-over` replaces the whole circle, for a person whose computers
 * are all gone.
 */
export const ConnectCircleWrite = Schema.Struct({
  after: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  entries: Entries,
  startOver: Schema.optional(Schema.Literal(true)),
});
export type ConnectCircleWrite = typeof ConnectCircleWrite.Type;
export const decodeConnectCircleWrite = Schema.decodeUnknownSync(
  ConnectCircleWrite,
  STRICT_DECODE_OPTIONS,
);

export const ConnectJoinStep = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("ask"), member: ConnectCircleMember, commitment: digest }),
  Schema.Struct({
    kind: Schema.Literal("answer"),
    joinId: ConnectJoinId,
    answer: ConnectJoinAnswer,
  }),
  Schema.Struct({ kind: Schema.Literal("reveal"), joinId: ConnectJoinId, nonce: ConnectNonce }),
  /** The person said it is not theirs: the request ends and its sign-in with it. */
  Schema.Struct({ kind: Schema.Literal("decline"), joinId: ConnectJoinId }),
]);
export type ConnectJoinStep = typeof ConnectJoinStep.Type;
export const decodeConnectJoinStep = Schema.decodeUnknownSync(
  ConnectJoinStep,
  STRICT_DECODE_OPTIONS,
);

/** How far an introduction's time may stray from the computer's clock. */
export const CONNECT_INTRODUCTION_WINDOW_MS = 5 * 60 * 1000;

/** An accepted device asks one of the person's computers to add it, instead of a pairing code. */
export const ConnectIntroduction = Schema.Struct({
  hostId: StableHostId,
  circleId: digest,
  by: digest,
  /** The key it will connect to this one computer with. */
  devicePublicKey: ConnectPublicKey,
  platform: ConnectPlatform,
  name: ConnectName,
  /** A key made for this request alone, which the answer is sealed to. */
  sealTo: ConnectPublicKey,
  at: Schema.Int.check(Schema.isGreaterThan(0)),
  signature: ConnectSignature,
});
export type ConnectIntroduction = typeof ConnectIntroduction.Type;

export const ConnectIntroductionRequest = Schema.Struct({
  identityFingerprint: digest,
  introduction: ConnectIntroduction,
});
export type ConnectIntroductionRequest = typeof ConnectIntroductionRequest.Type;
export const decodeConnectIntroductionRequest = Schema.decodeUnknownSync(
  ConnectIntroductionRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectIntroductionRefusal = Schema.Literals([
  /** The computer is not in contact with Connect. */
  "offline",
  /** The computer does not have the asking device in its circle. */
  "not-accepted",
  /** The person removed this device on that computer. */
  "removed-there",
  "clock-differs",
  /** Remote access is off or paused there. */
  "not-reachable",
  /** Its listener serves a certificate of the person's own, which a device can only learn by pairing with it. */
  "own-certificate",
  "invalid",
]);
export type ConnectIntroductionRefusal = typeof ConnectIntroductionRefusal.Type;

export const ConnectIntroductionAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("added"),
    /** The computer's own key for this one answer. */
    sealedBy: ConnectPublicKey,
    /** AES-256-GCM: a 12-byte nonce, then the sealed text and its tag. */
    sealed: base64Url(40, 8_000),
    /** The computer's identity key over the request and what it sealed. */
    signature: ConnectSignature,
  }),
  Schema.Struct({ status: Schema.Literal("refused"), kind: ConnectIntroductionRefusal }),
]);
export type ConnectIntroductionAnswer = typeof ConnectIntroductionAnswer.Type;
export const decodeConnectIntroductionAnswer = Schema.decodeUnknownSync(
  ConnectIntroductionAnswer,
  STRICT_DECODE_OPTIONS,
);

/**
 * What Connect tells a waiting computer that said it knows the circle: what
 * every computer hears, that the circle or a request in it changed, and a
 * device that asks this computer to add it.
 */
export const ConnectCircleContactMessage = Schema.Union([
  ConnectContactMessage,
  Schema.Struct({ kind: Schema.Literal("circle") }),
  Schema.Struct({
    kind: Schema.Literal("introduction"),
    introductionId: GuidString,
    introduction: ConnectIntroduction,
  }),
]);
export type ConnectCircleContactMessage = typeof ConnectCircleContactMessage.Type;
export const decodeConnectCircleContactMessage = Schema.decodeUnknownSync(
  Schema.fromJsonString(ConnectCircleContactMessage),
  STRICT_DECODE_OPTIONS,
);

/** The computer's answer on the same connection. */
export const ConnectIntroduced = Schema.Struct({
  kind: Schema.Literal("introduced"),
  introductionId: GuidString,
  answer: ConnectIntroductionAnswer,
});
export type ConnectIntroduced = typeof ConnectIntroduced.Type;
export const decodeConnectIntroduced = Schema.decodeUnknownSync(
  Schema.fromJsonString(ConnectIntroduced),
  STRICT_DECODE_OPTIONS,
);

const PrivateOrigin = Schema.String.check(
  Schema.isMaxLength(300),
  Schema.isPattern(/^https:\/\/[^/|\s]+$/),
);

/** What a device needs to reach a computer from then on, readable by that device alone. */
export const ConnectAddedComputer = Schema.Struct({
  hostId: StableHostId,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  origin: PrivateOrigin,
  routes: Schema.Array(PrivateOrigin).check(Schema.isMaxLength(20)),
  /** The listener's certificate pin, `sha256-` and base64url. */
  pin: Schema.String.check(Schema.isPattern(/^sha256-[A-Za-z0-9_-]{43}$/)),
  identityFingerprint: digest,
  deviceId: DeviceId,
});
export type ConnectAddedComputer = typeof ConnectAddedComputer.Type;
export const decodeConnectAddedComputer = Schema.decodeUnknownSync(
  Schema.fromJsonString(ConnectAddedComputer),
  STRICT_DECODE_OPTIONS,
);

/** A window asks its host to have another of the person's computers add it. */
export const ConnectHostAddRequest = Schema.Struct({
  hostId: StableHostId,
  devicePublicKey: ConnectPublicKey,
});
export type ConnectHostAddRequest = typeof ConnectHostAddRequest.Type;
export const decodeConnectHostAddRequest = Schema.decodeUnknownSync(
  ConnectHostAddRequest,
  STRICT_DECODE_OPTIONS,
);
export const ConnectAddRefusal = Schema.Union([ConnectIntroductionRefusal, ConnectHostRefusalKind]);
export type ConnectAddRefusal = typeof ConnectAddRefusal.Type;
export const ConnectHostAddAnswer = Schema.Union([
  Schema.Struct({ status: Schema.Literal("added"), computer: ConnectAddedComputer }),
  Schema.Struct({ status: Schema.Literal("refused"), kind: ConnectAddRefusal }),
]);
export type ConnectHostAddAnswer = typeof ConnectHostAddAnswer.Type;
export const decodeConnectHostAddAnswer = Schema.decodeUnknownSync(
  ConnectHostAddAnswer,
  STRICT_DECODE_OPTIONS,
);

export const CONNECT_CIRCLE_ROUTES = {
  /** GET reads it, POST adds to it. */
  circle: "/v1/circle",
  join: "/v1/circle/join",
  introduction: "/v1/introduction",
} as const;
