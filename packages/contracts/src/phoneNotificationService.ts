// The phone notification service: what a computer sends to the part of an
// Octant Connect that holds an app's Apple and Google push keys, and what it
// answers. A computer that holds no push key of its own sends here.
//
// The service is told nothing it does not need to deliver. An alert carries no
// text it can read: the words are sealed to the phone, and Apple, Google and
// the service see one fixed placeholder. A live card cannot be sealed, because
// a phone draws it without running the app, so it carries closed status words,
// counts and times, and names only where the person turned them on for the
// phone. No request names the computer that sent it or an account.

import { Schema } from "effect";
import {
  LiveStatusV1,
  RemotePushPlatform,
  RemotePushToken,
  RemotePushUrgency,
} from "./remotePushNotifications";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/** Under the address of the Connect that offers the service. */
export const PHONE_NOTIFICATION_SERVICE_PATHS = {
  about: "/notifications/v1/about",
  alerts: "/notifications/v1/alerts",
  liveStatus: "/notifications/v1/live-status",
  cards: "/notifications/v1/cards",
  cardUpdates: "/notifications/v1/card-updates",
} as const;

/** Every request here is far smaller: a token, a card of five rows, a sealed text. */
export const PHONE_NOTIFICATION_REQUEST_MAX_BYTES = 16_384;

/**
 * What a sealed text is padded to before it is sealed, so its length tells
 * neither the kind of alert nor how long a name in it is.
 */
export const SEALED_PUSH_TEXT_BYTES = 1_024;
const GCM_TAG_BYTES = 16;
const base64UrlLength = (bytes: number) => Math.ceil((bytes * 4) / 3);

const base64Url = (bytes: number) =>
  Schema.String.check(
    Schema.isPattern(/^[A-Za-z0-9_-]+$/),
    Schema.isMinLength(base64UrlLength(bytes)),
    Schema.isMaxLength(base64UrlLength(bytes)),
  );

/**
 * An alert's words, sealed to one phone with HPKE (RFC 9180): base mode,
 * DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-256-GCM, a single message.
 * Opened, it is the direct alert's own fields as JSON (`v`, `kind`, `hostId`,
 * `threadId`, `mode`, `title`, `body`), padded with spaces.
 */
export const SealedPushTextV1 = Schema.Struct({
  encapsulatedKey: base64Url(32),
  ciphertext: base64Url(SEALED_PUSH_TEXT_BYTES + GCM_TAG_BYTES),
});
export type SealedPushTextV1 = typeof SealedPushTextV1.Type;

const collapseId = base64Url(16);

export const PhoneNotificationAlertRequestV1 = Schema.Struct({
  version: Schema.Literal(1),
  platform: RemotePushPlatform,
  token: RemotePushToken,
  /** The alert this one replaces on the phone. Opaque: the computer makes it with a key of its own. */
  collapseId,
  urgency: RemotePushUrgency,
  /** Absent for a phone whose app is too old to open one: it shows the placeholder alone. */
  sealed: Schema.optional(SealedPushTextV1),
});
export type PhoneNotificationAlertRequestV1 = typeof PhoneNotificationAlertRequestV1.Type;

/** A card the phone started itself, or an Android status notification, addressed by its token. */
export const PhoneNotificationLiveStatusRequestV1 = Schema.Struct({
  version: Schema.Literal(1),
  platform: RemotePushPlatform,
  token: RemotePushToken,
  liveStatus: LiveStatusV1.check(Schema.makeFilter(({ event }) => event !== "start")),
});
export type PhoneNotificationLiveStatusRequestV1 = typeof PhoneNotificationLiveStatusRequestV1.Type;

/**
 * A card started by push. The computer makes `card`, 32 random bytes, and it
 * is the one right to update and end that card afterwards. The service makes
 * the Apple channel the card follows, keeps it only while the card can be on
 * the phone, and never answers its id.
 */
export const PhoneNotificationCardId = base64Url(32);
export type PhoneNotificationCardId = typeof PhoneNotificationCardId.Type;

export const PhoneNotificationCardRequestV1 = Schema.Struct({
  version: Schema.Literal(1),
  card: PhoneNotificationCardId,
  /** The phone's push-to-start token. */
  token: RemotePushToken,
  liveStatus: LiveStatusV1.check(Schema.makeFilter(({ event }) => event === "start")),
});
export type PhoneNotificationCardRequestV1 = typeof PhoneNotificationCardRequestV1.Type;

export const PhoneNotificationCardUpdateRequestV1 = Schema.Struct({
  version: Schema.Literal(1),
  card: PhoneNotificationCardId,
  liveStatus: LiveStatusV1.check(Schema.makeFilter(({ event }) => event !== "start")),
});
export type PhoneNotificationCardUpdateRequestV1 = typeof PhoneNotificationCardUpdateRequestV1.Type;

/** Which phones the service can send to. */
export const PhoneNotificationServiceAboutV1 = Schema.Struct({
  version: Schema.Literal(1),
  platforms: Schema.Struct({ ios: Schema.Boolean, android: Schema.Boolean }),
});
export type PhoneNotificationServiceAboutV1 = typeof PhoneNotificationServiceAboutV1.Type;

export const PhoneNotificationRefusalCode = Schema.Literals([
  "malformed",
  "too-many",
  /** The phone removed the app or its token was replaced. */
  "destination-gone",
  /** No card by this id is up: it ended, was never started here, or its channel went. */
  "card-gone",
  /** This card was started before. A new card has a new id. */
  "card-exists",
  /** The service holds no key for this kind of phone. */
  "not-offered",
  /** The phone's app is not the one the service's key belongs to. */
  "wrong-app",
  "platform-throttled",
  /** Apple or Google gave no answer, so it may have been delivered all the same. */
  "platform-unreachable",
  "failed",
]);
export type PhoneNotificationRefusalCode = typeof PhoneNotificationRefusalCode.Type;

export const PhoneNotificationAnswerV1 = Schema.Union([
  Schema.Struct({ status: Schema.Literal("accepted") }),
  Schema.Struct({ status: Schema.Literal("refused"), code: PhoneNotificationRefusalCode }),
]);
export type PhoneNotificationAnswerV1 = typeof PhoneNotificationAnswerV1.Type;

export const decodePhoneNotificationAlertRequestV1 = Schema.decodeUnknownSync(
  PhoneNotificationAlertRequestV1,
  STRICT_DECODE_OPTIONS,
);
export const decodePhoneNotificationLiveStatusRequestV1 = Schema.decodeUnknownSync(
  PhoneNotificationLiveStatusRequestV1,
  STRICT_DECODE_OPTIONS,
);
export const decodePhoneNotificationCardRequestV1 = Schema.decodeUnknownSync(
  PhoneNotificationCardRequestV1,
  STRICT_DECODE_OPTIONS,
);
export const decodePhoneNotificationCardUpdateRequestV1 = Schema.decodeUnknownSync(
  PhoneNotificationCardUpdateRequestV1,
  STRICT_DECODE_OPTIONS,
);

// A computer reads past what a newer service adds to an answer.
export const decodePhoneNotificationServiceAboutV1 = Schema.decodeUnknownSync(
  PhoneNotificationServiceAboutV1,
);
export const decodePhoneNotificationAnswerV1 = Schema.decodeUnknownSync(PhoneNotificationAnswerV1);
