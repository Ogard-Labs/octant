import { Schema } from "effect";
import { CanvasPublicShareId, CanvasPublicShareServiceUrl } from "./canvasPublicShare";
import { UtcTimestamp } from "./events";
import { StableHostId } from "./remoteAccess";
import { GuidString, NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import {
  CompletedThreadArchiveAfterDays,
  ThreadSettleRules,
  BackgroundSessionIdleLimitMinutes,
  ProviderToolCallPauseLimitMinutes,
  StalledTurnLimitMinutes,
} from "./threadSettings";
import {
  AutoCompactIdleMinutes,
  AutoCompactLimitPercent,
  AutoCompactWindowPercent,
  ClaudeQuietCompaction,
} from "./compactionSettings";
import { UserDisplayName, UserEmailAddress, UserProfile } from "./userProfile";

// Octant Connect is a service a person runs on their own server. Their apps
// sign in once, see their computers by name, reach one when away and optionally
// sync a profile and thread settings. These shapes pass between the app and service,
// and between a window and its own host about it. Rules live in
// docs/design/octant-connect.md.

export const CONNECT_WIRE_VERSION = 1 as const;

const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
/** SHA-256 of the key a member of the circle signs with. */
export const ConnectMemberKey = digest;
const base64Url = (minimum: number, maximum: number) =>
  Schema.String.check(
    Schema.isMinLength(minimum),
    Schema.isMaxLength(maximum),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/),
  );

/**
 * Where a Connect service answers: an https origin, or http on a loopback
 * host so it can be tried on one computer. An origin alone, since the address
 * is part of what every request signs.
 */
export const ConnectAddress = Schema.String.check(
  Schema.isMaxLength(300),
  Schema.makeFilter(
    (value) => {
      try {
        const parsed = new URL(value);
        if (parsed.origin !== value) return false;
        if (parsed.protocol === "https:") return true;
        return (
          parsed.protocol === "http:" &&
          (parsed.hostname === "127.0.0.1" ||
            parsed.hostname === "localhost" ||
            parsed.hostname === "[::1]")
        );
      } catch {
        return false;
      }
    },
    { message: "An Octant Connect address is https, or http on this computer's loopback address." },
  ),
  // A signed text separates its parts with this character.
  Schema.makeFilter((value) => !value.includes("|")),
);
export type ConnectAddress = typeof ConnectAddress.Type;
export const isConnectAddress = Schema.is(ConnectAddress);

export const ConnectEntryId = GuidString.pipe(Schema.brand("ConnectEntryId"));
export type ConnectEntryId = typeof ConnectEntryId.Type;
export const ConnectSignInRequestId = GuidString.pipe(Schema.brand("ConnectSignInRequestId"));
export type ConnectSignInRequestId = typeof ConnectSignInRequestId.Type;
export const ConnectConnectionId = GuidString.pipe(Schema.brand("ConnectConnectionId"));
export type ConnectConnectionId = typeof ConnectConnectionId.Type;
export const ConnectJoinId = GuidString.pipe(Schema.brand("ConnectJoinId"));
export type ConnectJoinId = typeof ConnectJoinId.Type;

/** A P-256 public key as its DER SubjectPublicKeyInfo, base64url. */
export const ConnectPublicKey = base64Url(80, 512);
/** An ECDSA P-256 signature over SHA-256, IEEE-P1363, base64url. */
export const ConnectSignature = base64Url(86, 86);

export const CONNECT_NAME_MAX_CHARACTERS = 64;
/** A name a person reads in a list. No control or direction characters, which could disguise it. */
export const ConnectName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(CONNECT_NAME_MAX_CHARACTERS),
  Schema.isPattern(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
);
export type ConnectName = typeof ConnectName.Type;

export const ConnectPlatform = Schema.Literals([
  "macos",
  "windows",
  "linux",
  "ios",
  "android",
  "browser",
]);
export type ConnectPlatform = typeof ConnectPlatform.Type;

/**
 * What signed in. A `device` reads the list and opens connections. A
 * `computer` without a window can be listed and reached and sees no list. A
 * `desktop` is an app with its own computer, and is both.
 */
export const ConnectRole = Schema.Literals(["device", "computer", "desktop"]);
export type ConnectRole = typeof ConnectRole.Type;

/** Every refusal the service answers with. None names what would have been right. */
export const ConnectRefusalKind = Schema.Literals([
  /** The key is unknown, signed out, unused too long, or its address left the list. */
  "not-signed-in",
  /** The signature, its address or its nonce did not hold. */
  "bad-proof",
  /** The app's clock differs from the service's by more than a proof may. */
  "clock-differs",
  /** This kind of sign-in may not do that. */
  "not-allowed",
  /** The code did not work: wrong, late, used, ended, or for an address that may not sign in. */
  "code-refused",
  /** The provider's answer did not hold, or its address may not sign in here. */
  "provider-refused",
  /** The address already has an account that this provider is not linked to. */
  "provider-not-linked",
  "too-many",
  "profile-changed",
  "thread-settings-changed",
  /** Another computer added to the circle first. */
  "circle-changed",
  "not-found",
  "not-offered",
  "invalid",
  "unavailable",
]);
export type ConnectRefusalKind = typeof ConnectRefusalKind.Type;

export const ConnectRefusal = Schema.Struct({
  status: Schema.Literal("refused"),
  kind: ConnectRefusalKind,
  retryAfterSeconds: Schema.optional(PositiveInt),
});
export type ConnectRefusal = typeof ConnectRefusal.Type;
export const decodeConnectRefusal = Schema.decodeUnknownSync(ConnectRefusal, STRICT_DECODE_OPTIONS);

/** What anyone may ask a Connect address before signing in. */
export const ConnectAbout = Schema.Struct({
  service: Schema.Literal("octant-connect"),
  wireVersion: Schema.Literal(CONNECT_WIRE_VERSION),
  address: ConnectAddress,
  /** Whether codes can be mailed. A code printed on the server works either way. */
  email: Schema.Boolean,
  /** The OpenID Connect provider the service's owner set, by the name they gave it. */
  provider: Schema.optional(Schema.Struct({ name: ConnectName })),
  /** Its own Canvas share service, which Settings may offer. */
  shareAddress: Schema.optional(CanvasPublicShareServiceUrl),
});
export type ConnectAbout = typeof ConnectAbout.Type;
export const decodeConnectAbout = Schema.decodeUnknownSync(ConnectAbout, STRICT_DECODE_OPTIONS);

/** A page about the service, which the app opens in the person's browser. */
export const ConnectPageLink = Schema.String.check(
  Schema.isMaxLength(300),
  Schema.makeFilter(
    (value) => {
      try {
        const { href, password, protocol, username } = new URL(value);
        return href === value && protocol === "https:" && username === "" && password === "";
      } catch {
        return false;
      }
    },
    { message: "A page about an Octant Connect is an https address." },
  ),
);
export const ConnectDay = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

/**
 * What whoever runs the service for others has people accept, and where it says
 * what it keeps about them. The day the terms hold from names the version.
 * Rules live in docs/design/connect-terms-and-data.md.
 */
export const ConnectTerms = Schema.Struct({
  terms: ConnectPageLink,
  privacy: ConnectPageLink,
  from: ConnectDay,
});
export type ConnectTerms = typeof ConnectTerms.Type;

/**
 * What anyone may ask before signing in. None on most services. A later service
 * may say more here and below, so whoever reads it takes what it knows.
 */
export const ConnectTermsAnswer = Schema.Struct({
  status: Schema.Literal("ok"),
  terms: Schema.optional(ConnectTerms),
});
export type ConnectTermsAnswer = typeof ConnectTermsAnswer.Type;
export const decodeConnectTermsAnswer = Schema.decodeUnknownSync(ConnectTermsAnswer);

export const decodeConnectTermsAcceptance = Schema.decodeUnknownSync(
  Schema.Struct({ from: ConnectDay }),
  STRICT_DECODE_OPTIONS,
);

const ConnectAccountTerms = Schema.Struct({
  ...ConnectTerms.fields,
  /** When this account accepted these; absent until it did. */
  acceptedAt: Schema.optional(UtcTimestamp),
});

/** What the account's apps look at now and then. */
export const ConnectNotices = Schema.Struct({
  status: Schema.Literal("ok"),
  terms: Schema.optional(ConnectAccountTerms),
  /** When the account is deleted, once somebody asked for that. */
  goesAt: Schema.optional(UtcTimestamp),
});
export type ConnectNotices = typeof ConnectNotices.Type;
export const decodeConnectNotices = Schema.decodeUnknownSync(ConnectNotices);

/** A copy for the person themselves. It says in itself what it is, and no program reads more of it. */
export const ConnectCopyAnswer = Schema.Struct({
  status: Schema.Literal("ok"),
  copy: Schema.Record(Schema.String, Schema.Unknown),
});
export type ConnectCopyAnswer = typeof ConnectCopyAnswer.Type;
export const decodeConnectCopyAnswer = Schema.decodeUnknownSync(ConnectCopyAnswer);

/**
 * Whether the app that asks may delete the account: at once, in some days in
 * which any of the person's computers can stop it, or not at all.
 */
export const ConnectLeaving = Schema.Literals(["now", "later", "no"]);
export type ConnectLeaving = typeof ConnectLeaving.Type;
export const ConnectLeavingAnswer = Schema.Struct({
  status: Schema.Literal("ok"),
  may: ConnectLeaving,
});
export type ConnectLeavingAnswer = typeof ConnectLeavingAnswer.Type;
export const decodeConnectLeavingAnswer = Schema.decodeUnknownSync(ConnectLeavingAnswer);

/** Which of the two the person was told, and nothing sooner than that is done. */
export const ConnectLeaveWhen = Schema.Literals(["now", "later"]);
export type ConnectLeaveWhen = typeof ConnectLeaveWhen.Type;

/** The app or computer asking to sign in, with the key it made for this service. */
export const ConnectRegistration = Schema.Struct({
  publicKey: ConnectPublicKey,
  name: ConnectName,
  platform: ConnectPlatform,
  role: ConnectRole,
});
export type ConnectRegistration = typeof ConnectRegistration.Type;

export const ConnectEmailSignInRequest = Schema.Struct({
  registration: ConnectRegistration,
  email: UserEmailAddress,
});
export type ConnectEmailSignInRequest = typeof ConnectEmailSignInRequest.Type;
export const decodeConnectEmailSignInRequest = Schema.decodeUnknownSync(
  ConnectEmailSignInRequest,
  STRICT_DECODE_OPTIONS,
);

/**
 * How a code reaches the person. `mail` says only that one is sent if the
 * address may sign in, since the service never tells which addresses may.
 */
export const ConnectCodeDelivery = Schema.Literals(["mail", "too-many", "not-set-up"]);
export type ConnectCodeDelivery = typeof ConnectCodeDelivery.Type;

export const ConnectEmailSignInStarted = Schema.Struct({
  status: Schema.Literal("started"),
  requestId: ConnectSignInRequestId,
  expiresAt: UtcTimestamp,
  delivery: ConnectCodeDelivery,
});
export type ConnectEmailSignInStarted = typeof ConnectEmailSignInStarted.Type;
export const decodeConnectEmailSignInStarted = Schema.decodeUnknownSync(
  ConnectEmailSignInStarted,
  STRICT_DECODE_OPTIONS,
);

export const ConnectProviderSignInRequest = Schema.Struct({ registration: ConnectRegistration });
export type ConnectProviderSignInRequest = typeof ConnectProviderSignInRequest.Type;
export const decodeConnectProviderSignInRequest = Schema.decodeUnknownSync(
  ConnectProviderSignInRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectProviderStarted = Schema.Struct({
  status: Schema.Literal("started"),
  requestId: ConnectSignInRequestId,
  expiresAt: UtcTimestamp,
  /**
   * Opened in the system browser. It ends on a page of this service that shows a
   * code, or that hands one back to the app.
   */
  openUrl: Schema.String.check(Schema.isMaxLength(600)),
});
export type ConnectProviderStarted = typeof ConnectProviderStarted.Type;
export const decodeConnectProviderStarted = Schema.decodeUnknownSync(
  ConnectProviderStarted,
  STRICT_DECODE_OPTIONS,
);

/**
 * Where the browser hands its answer: a port on this computer's own loopback
 * address, or the phone app's link. The service sends it nowhere else.
 */
export const ConnectWayBack = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("loopback"),
    port: Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65_535 })),
  }),
  Schema.Struct({ kind: Schema.Literal("app") }),
]);
export type ConnectWayBack = typeof ConnectWayBack.Type;
/** Where a computer listens for it, on 127.0.0.1. */
export const CONNECT_RETURN_PATH = "/octant-connect/return";
/** What the phone app opens on. */
export const CONNECT_RETURN_LINK = "octant://connect/return";

const ConnectBrowserWay = Schema.Literals(["passkey", "provider"]);

/** Signs an app in through the browser, with nothing to type. Answered as a provider sign-in is. */
export const ConnectBrowserSignInRequest = Schema.Struct({
  registration: ConnectRegistration,
  with: ConnectBrowserWay,
  back: ConnectWayBack,
});
export type ConnectBrowserSignInRequest = typeof ConnectBrowserSignInRequest.Type;
export const decodeConnectBrowserSignInRequest = Schema.decodeUnknownSync(
  ConnectBrowserSignInRequest,
  STRICT_DECODE_OPTIONS,
);

/** Adds a way to sign in to the account that is signed in already. */
export const ConnectBrowserAddRequest = Schema.Struct({
  add: ConnectBrowserWay,
  back: ConnectWayBack,
});
export type ConnectBrowserAddRequest = typeof ConnectBrowserAddRequest.Type;
export const decodeConnectBrowserAddRequest = Schema.decodeUnknownSync(
  ConnectBrowserAddRequest,
  STRICT_DECODE_OPTIONS,
);

/**
 * What the person typed: digits from a mail or the provider page, or the longer
 * code a server prints. The code a browser hands back is sent in the same place.
 */
export const ConnectTypedCode = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40));

export const ConnectCompleteRequest = Schema.Struct({
  requestId: ConnectSignInRequestId,
  code: ConnectTypedCode,
});
export type ConnectCompleteRequest = typeof ConnectCompleteRequest.Type;
export const decodeConnectCompleteRequest = Schema.decodeUnknownSync(
  ConnectCompleteRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSignedIn = Schema.Struct({
  status: Schema.Literal("signed-in"),
  entryId: ConnectEntryId,
  email: UserEmailAddress,
  /** A name the provider stated, for the person to accept into an empty name field. */
  suggestedName: Schema.optional(UserDisplayName),
});
export type ConnectSignedIn = typeof ConnectSignedIn.Type;
export const decodeConnectSignedIn = Schema.decodeUnknownSync(
  ConnectSignedIn,
  STRICT_DECODE_OPTIONS,
);

/** A computer as its own entry lists it. No address, pin, Project, thread or provider. */
export const ConnectListedComputer = Schema.Struct({
  hostId: StableHostId,
  /** SHA-256 of the host's identity key, which a device compares with its pairing record. */
  identityFingerprint: digest,
});
export type ConnectListedComputer = typeof ConnectListedComputer.Type;

export const ConnectSignInMethod = Schema.Literals(["email", "server", "provider"]);
export type ConnectSignInMethod = typeof ConnectSignInMethod.Type;

export const ConnectAccountEntry = Schema.Struct({
  entryId: ConnectEntryId,
  name: ConnectName,
  platform: ConnectPlatform,
  role: ConnectRole,
  /** The entry that asked. */
  current: Schema.Boolean,
  signedInAt: UtcTimestamp,
  signedInBy: ConnectSignInMethod,
  lastUsedAt: UtcTimestamp,
  computer: Schema.optional(
    Schema.Struct({
      ...ConnectListedComputer.fields,
      online: Schema.Boolean,
      /** The person turned on reaching it through Connect, on that computer. */
      reachable: Schema.Boolean,
    }),
  ),
});
export type ConnectAccountEntry = typeof ConnectAccountEntry.Type;

export const ConnectProviderLink = Schema.Struct({
  linkId: GuidString,
  name: ConnectName,
  linkedAt: UtcTimestamp,
});
export type ConnectProviderLink = typeof ConnectProviderLink.Type;

export const ConnectAccount = Schema.Struct({
  status: Schema.Literal("ok"),
  email: UserEmailAddress,
  entries: Schema.Array(ConnectAccountEntry).check(Schema.isMaxLength(200)),
  providerLinks: Schema.Array(ConnectProviderLink).check(Schema.isMaxLength(10)),
});
export type ConnectAccount = typeof ConnectAccount.Type;
export const decodeConnectAccount = Schema.decodeUnknownSync(ConnectAccount, STRICT_DECODE_OPTIONS);

export const CONNECT_PASSKEYS_MAX = 10;
export const ConnectPasskey = Schema.Struct({
  passkeyId: GuidString,
  /** The computer it was added on, as that one was called then, and the key it signs the list with. */
  addedOn: ConnectName,
  addedBy: ConnectMemberKey,
  addedAt: UtcTimestamp,
  lastUsedAt: Schema.optional(UtcTimestamp),
});
export type ConnectPasskey = typeof ConnectPasskey.Type;
const Passkeys = Schema.Array(ConnectPasskey).check(Schema.isMaxLength(CONNECT_PASSKEYS_MAX));
export const ConnectPasskeys = Schema.Struct({
  status: Schema.Literal("ok"),
  passkeys: Passkeys,
});
export type ConnectPasskeys = typeof ConnectPasskeys.Type;
export const decodeConnectPasskeys = Schema.decodeUnknownSync(
  ConnectPasskeys,
  STRICT_DECODE_OPTIONS,
);
export const ConnectPasskeyRemoveRequest = Schema.Struct({ passkeyId: GuidString });
export const decodeConnectPasskeyRemoveRequest = Schema.decodeUnknownSync(
  ConnectPasskeyRemoveRequest,
  STRICT_DECODE_OPTIONS,
);
/**
 * Anyone may ask whether signing in with a passkey can work here: never on a
 * numeric address, or before one was added.
 */
export const ConnectPasskeysOffered = Schema.Struct({
  status: Schema.Literal("ok"),
  signIn: Schema.Boolean,
});
export type ConnectPasskeysOffered = typeof ConnectPasskeysOffered.Type;
export const decodeConnectPasskeysOffered = Schema.decodeUnknownSync(
  ConnectPasskeysOffered,
  STRICT_DECODE_OPTIONS,
);

/** What a computer says about itself: its name here, and whether it is listed at all. */
export const ConnectOwnEntryUpdate = Schema.Struct({
  name: ConnectName,
  computer: Schema.NullOr(ConnectListedComputer),
});
export type ConnectOwnEntryUpdate = typeof ConnectOwnEntryUpdate.Type;
export const decodeConnectOwnEntryUpdate = Schema.decodeUnknownSync(
  ConnectOwnEntryUpdate,
  STRICT_DECODE_OPTIONS,
);

export const ConnectSignOutRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("one"), entryId: ConnectEntryId }),
  Schema.Struct({ kind: Schema.Literal("all") }),
]);
export type ConnectSignOutRequest = typeof ConnectSignOutRequest.Type;
export const decodeConnectSignOutRequest = Schema.decodeUnknownSync(
  ConnectSignOutRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectProviderUnlinkRequest = Schema.Struct({ linkId: GuidString });
export const decodeConnectProviderUnlinkRequest = Schema.decodeUnknownSync(
  ConnectProviderUnlinkRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectDone = Schema.Struct({ status: Schema.Literal("done") });
export const decodeConnectDone = Schema.decodeUnknownSync(ConnectDone, STRICT_DECODE_OPTIONS);

/** The one copy of the profile Connect holds; `revision` 0 means it holds none. */
export const ConnectProfileCopy = Schema.Struct({
  status: Schema.Literal("ok"),
  revision: NonNegativeInt,
  profile: Schema.optional(UserProfile),
  updatedAt: Schema.optional(UtcTimestamp),
});
export type ConnectProfileCopy = typeof ConnectProfileCopy.Type;
export const decodeConnectProfileCopy = Schema.decodeUnknownSync(
  ConnectProfileCopy,
  STRICT_DECODE_OPTIONS,
);

/** An edit names the copy it was made against, and is refused against an older one. */
export const ConnectProfileWrite = Schema.Struct({
  baseRevision: NonNegativeInt,
  profile: UserProfile,
});
export type ConnectProfileWrite = typeof ConnectProfileWrite.Type;
export const decodeConnectProfileWrite = Schema.decodeUnknownSync(
  ConnectProfileWrite,
  STRICT_DECODE_OPTIONS,
);

export const CONNECT_THREAD_GROUPS = ["settle", "archive", "limits", "compaction"] as const;
export const ConnectThreadGroup = Schema.Literals(CONNECT_THREAD_GROUPS);
export type ConnectThreadGroup = typeof ConnectThreadGroup.Type;
export const DEFAULT_CONNECT_THREAD_GROUPS = [
  "settle",
  "archive",
] as const satisfies readonly ConnectThreadGroup[];
export const ConnectThreadGroups = Schema.Array(ConnectThreadGroup).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(CONNECT_THREAD_GROUPS.length),
  Schema.makeFilter((groups) => new Set(groups).size === groups.length),
);
export const decodeConnectThreadGroups = Schema.decodeUnknownSync(
  ConnectThreadGroups,
  STRICT_DECODE_OPTIONS,
);

const settleFields = {
  putAwayThreadsWhenDone: Schema.Boolean,
  threadSettleRules: ThreadSettleRules,
};
const archiveFields = {
  completedThreadArchiveAfterDays: Schema.NullOr(CompletedThreadArchiveAfterDays),
};
const limitFields = {
  stalledTurnLimitMinutes: Schema.NullOr(StalledTurnLimitMinutes),
  fullAccessStalledTurnLimitMinutes: Schema.NullOr(StalledTurnLimitMinutes),
  providerToolCallPauseLimitMinutes: Schema.NullOr(ProviderToolCallPauseLimitMinutes),
  backgroundSessionIdleLimitMinutes: Schema.NullOr(BackgroundSessionIdleLimitMinutes),
};
const compactionFields = {
  autoCompactOctantWindowPercent: Schema.NullOr(AutoCompactWindowPercent),
  autoCompactRuntimeWindowPercent: Schema.NullOr(AutoCompactWindowPercent),
  autoCompactIdleMinutes: Schema.NullOr(AutoCompactIdleMinutes),
  autoCompactLimitPercent: Schema.NullOr(AutoCompactLimitPercent),
  claudeQuietCompaction: ClaudeQuietCompaction,
  backgroundCompaction: Schema.Boolean,
  claudeScheduleCompaction: Schema.Boolean,
};

/** The full local reading. Only individually selected parts go over the wire. */
export const ConnectThreadSettings = Schema.Struct({
  ...settleFields,
  ...archiveFields,
  ...limitFields,
  ...compactionFields,
});
export type ConnectThreadSettings = typeof ConnectThreadSettings.Type;

export const ConnectThreadSettingsPart = Schema.Union([
  Schema.Struct({ group: Schema.Literal("settle"), ...settleFields }),
  Schema.Struct({ group: Schema.Literal("archive"), ...archiveFields }),
  Schema.Struct({ group: Schema.Literal("limits"), ...limitFields }),
  Schema.Struct({ group: Schema.Literal("compaction"), ...compactionFields }),
]);
export type ConnectThreadSettingsPart = typeof ConnectThreadSettingsPart.Type;
const conflicts = Schema.Array(ConnectThreadSettingsPart).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(CONNECT_THREAD_GROUPS.length),
  Schema.makeFilter((parts) => new Set(parts.map((part) => part.group)).size === parts.length),
);

export const SignedConnectThreadSettings = Schema.Struct({
  revision: PositiveInt,
  settings: ConnectThreadSettingsPart,
  by: digest,
  signature: ConnectSignature,
});
export type SignedConnectThreadSettings = typeof SignedConnectThreadSettings.Type;
const signedParts = Schema.Array(SignedConnectThreadSettings).check(
  Schema.isMaxLength(CONNECT_THREAD_GROUPS.length),
  Schema.makeFilter(
    (parts) => new Set(parts.map((part) => part.settings.group)).size === parts.length,
  ),
);
export const ConnectThreadSettingsCopy = Schema.Struct({
  status: Schema.Literal("ok"),
  revision: NonNegativeInt,
  /** Preserved across new writes so offline computers can notice an intervening deletion. */
  deletedAtRevision: Schema.optional(PositiveInt),
  /** Absent after deletion. Empty when none of the requested groups has a copy yet. */
  signed: Schema.optional(signedParts),
});
export type ConnectThreadSettingsCopy = typeof ConnectThreadSettingsCopy.Type;
export const decodeConnectThreadSettingsCopy = Schema.decodeUnknownSync(
  ConnectThreadSettingsCopy,
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectThreadSettingsWrite = Schema.decodeUnknownSync(
  Schema.Struct({ baseRevision: NonNegativeInt, signed: signedParts.check(Schema.isMinLength(1)) }),
  STRICT_DECODE_OPTIONS,
);

/** A computer asks for a pass to create the one link it names on Connect's share service. */
export const ConnectSharePassRequest = Schema.Struct({ shareId: CanvasPublicShareId });
export const decodeConnectSharePassRequest = Schema.decodeUnknownSync(
  ConnectSharePassRequest,
  STRICT_DECODE_OPTIONS,
);
export const ConnectSharePass = Schema.Struct({
  status: Schema.Literal("ok"),
  shareAddress: CanvasPublicShareServiceUrl,
  pass: Schema.String.check(Schema.isMaxLength(300)),
});
export type ConnectSharePass = typeof ConnectSharePass.Type;
export const decodeConnectSharePass = Schema.decodeUnknownSync(
  ConnectSharePass,
  STRICT_DECODE_OPTIONS,
);
/** The header a create carries its pass in, and an update that may get new days. */
export const CONNECT_SHARE_PASS_HEADER = "octant-connect-pass";
const passKeyed = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/));
/** What Connect asks the share service beside it: the end of every link with this mark. */
export const ConnectShareEndRequest = Schema.Struct({
  mark: passKeyed,
  expiresAt: PositiveInt,
  /** Over all of it and the share service's address, with the key that the two share. */
  signature: passKeyed,
});
export type ConnectShareEndRequest = typeof ConnectShareEndRequest.Type;
export const decodeConnectShareEndRequest = Schema.decodeUnknownSync(
  ConnectShareEndRequest,
  STRICT_DECODE_OPTIONS,
);

/**
 * What an account's public links may be; one without a number has no limit.
 * A later service may say more here, so whoever reads it takes what it knows.
 */
export const ConnectAllowance = Schema.Struct({
  status: Schema.Literal("ok"),
  mostLinks: Schema.optional(PositiveInt),
  mostLinkDays: Schema.optional(PositiveInt),
});
export type ConnectAllowance = typeof ConnectAllowance.Type;
export const decodeConnectAllowance = Schema.decodeUnknownSync(ConnectAllowance);

export const CONNECT_ROUTES = {
  about: "/v1/about",
  /** Anyone may read them, and a signed-in app accepts them. */
  terms: "/v1/terms",
  signInEmail: "/v1/sign-in/email",
  signInProvider: "/v1/sign-in/provider",
  signInBrowser: "/v1/sign-in/browser",
  signInComplete: "/v1/sign-in/complete",
  account: "/v1/account",
  notices: "/v1/account/notices",
  /** All that the service keeps about the account, for the person themselves. */
  copy: "/v1/account/copy",
  /** Whether this app may delete the account, doing it, and stopping it while it waits. */
  leave: "/v1/account/leave",
  ownEntry: "/v1/account/this",
  signOut: "/v1/account/sign-out",
  addBrowser: "/v1/account/browser",
  addBrowserComplete: "/v1/account/browser/complete",
  /** Only refused now: older apps still ask it. */
  providerLink: "/v1/account/provider",
  providerUnlink: "/v1/account/provider/remove",
  passkeys: "/v1/passkeys",
  passkeyRemove: "/v1/passkeys/remove",
  passkeysOffered: "/v1/passkeys/offered",
  profile: "/v1/profile",
  threadSettings: "/v1/thread-settings",
  sharePass: "/v1/share-pass",
  allowance: "/v1/allowance",
  /** A listed computer's waiting WebSocket. */
  contact: "/v1/computer/contact",
  /** A device's WebSocket to one computer. */
  open: "/v1/relay/open",
  /** The computer's own WebSocket for one device's connection. */
  serve: "/v1/relay/serve",
} as const;

/** The header a signed request carries its proof in. */
export const CONNECT_PROOF_HEADER = "octant-connect-proof";
/** How far a proof's time may stray from the service's clock. */
export const CONNECT_PROOF_WINDOW_MS = 60_000;
/** A key unused this long signs in again. */
export const CONNECT_ENTRY_IDLE_MS = 90 * 24 * 60 * 60 * 1000;
export const CONNECT_CODE_LIFETIME_MS = 10 * 60 * 1000;
export const CONNECT_CODE_TRIES = 5;
export const CONNECT_CODE_DIGITS = 8;
/** How many codes a new device shows in the time one request lasts. */
export const CONNECT_CODES_SHOWN = 3;

/**
 * The first message on every WebSocket to Connect. A browser's WebSocket sets
 * no headers, so the same proof a request carries signs `body` instead, as a
 * request to the socket's own path.
 */
export const ConnectSocketHello = Schema.Struct({
  proof: Schema.String.check(Schema.isMaxLength(400)),
  body: Schema.String.check(Schema.isMaxLength(32 * 1024)),
});
export type ConnectSocketHello = typeof ConnectSocketHello.Type;

/** The pairing keys of the devices the computer lets in, by fingerprint; empty while it cannot be reached. */
export const CONNECT_REACH_MAX_DEVICES = 256;
export const ConnectReach = Schema.Struct({
  fingerprints: Schema.Array(digest).check(Schema.isMaxLength(CONNECT_REACH_MAX_DEVICES)),
  reachable: Schema.Boolean,
  /** This computer reads the messages of "Accept once"; an older one is sent none. */
  circle: Schema.optional(Schema.Literal(true)),
  /** It keeps an artifact library here. Only a service that answered about one may be told this. */
  library: Schema.optional(Schema.Literal(true)),
  /** It knows about artifacts that people share. The same holds for this. */
  shares: Schema.optional(Schema.Literal(true)),
});
export type ConnectReach = typeof ConnectReach.Type;

export const ConnectOpenRequest = Schema.Struct({
  hostId: StableHostId,
  identityFingerprint: digest,
  /** The key the device paired with that computer, which it must hold to answer the computer. */
  pairingKeyFingerprint: digest,
});
export type ConnectOpenRequest = typeof ConnectOpenRequest.Type;

export const ConnectServeRequest = Schema.Struct({ connectionId: ConnectConnectionId });
export type ConnectServeRequest = typeof ConnectServeRequest.Type;

/** What Connect tells a waiting computer. */
export const ConnectContactMessage = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("ready") }),
  Schema.Struct({ kind: Schema.Literal("beat") }),
  Schema.Struct({
    kind: Schema.Literal("connection"),
    connectionId: ConnectConnectionId,
    pairingKeyFingerprint: digest,
  }),
]);
export type ConnectContactMessage = typeof ConnectContactMessage.Type;

/** What Connect sends both ends once it joined them. Everything after passes through unread. */
export const ConnectJoined = Schema.Struct({
  kind: Schema.Literal("joined"),
  connectionId: ConnectConnectionId,
});
export type ConnectJoined = typeof ConnectJoined.Type;

/** The computer's own one-use question to the device, sent before it serves a byte. */
export const ConnectDeviceChallenge = Schema.Struct({
  kind: Schema.Literal("challenge"),
  challenge: base64Url(43, 43),
  hostId: StableHostId,
  connectAddress: ConnectAddress,
  connectionId: ConnectConnectionId,
});
export type ConnectDeviceChallenge = typeof ConnectDeviceChallenge.Type;

/** The device's answer, signed with the key it paired with that computer. */
export const ConnectDeviceAnswer = Schema.Struct({
  kind: Schema.Literal("answer"),
  deviceSpki: ConnectPublicKey,
  signature: ConnectSignature,
});
export type ConnectDeviceAnswer = typeof ConnectDeviceAnswer.Type;

/**
 * Text messages once the computer accepted the device; binary ones carry the
 * device's TLS. `took` returns room to the other end, so neither side sends
 * more than one window ahead of a slow reader.
 */
export const ConnectCarryMessage = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("open") }),
  Schema.Struct({ kind: Schema.Literal("took"), bytes: PositiveInt }),
]);
export type ConnectCarryMessage = typeof ConnectCarryMessage.Type;

/** How many bytes either end may have on the way before the other says it took them. */
export const CONNECT_CARRY_WINDOW_BYTES = 1024 * 1024;
/** The largest binary message either end sends. */
export const CONNECT_CARRY_MESSAGE_BYTES = 64 * 1024;
/** Connections open to one computer at a time. */
export const CONNECT_CONNECTIONS_PER_COMPUTER = 32;
/** How often Connect speaks on a waiting connection; a computer that hears nothing for longer than twice this dials again. */
export const CONNECT_BEAT_MS = 25_000;

/** Why Connect or the computer closed a WebSocket, as its close code. */
export const CONNECT_CLOSE = {
  refused: 4401,
  notAllowed: 4403,
  offline: 4404,
  clockDiffers: 4408,
  replaced: 4409,
  tooMany: 4429,
  unavailable: 4503,
} as const;

const json = <S extends Schema.Top>(schema: S) => Schema.fromJsonString(schema);
export const decodeConnectSocketHello = Schema.decodeUnknownSync(
  json(ConnectSocketHello),
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectReach = Schema.decodeUnknownSync(
  json(ConnectReach),
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectOpenRequest = Schema.decodeUnknownSync(
  json(ConnectOpenRequest),
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectServeRequest = Schema.decodeUnknownSync(
  json(ConnectServeRequest),
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectContactMessage = Schema.decodeUnknownSync(
  json(ConnectContactMessage),
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectJoined = Schema.decodeUnknownSync(
  json(ConnectJoined),
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectDeviceChallenge = Schema.decodeUnknownSync(
  json(ConnectDeviceChallenge),
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectDeviceAnswer = Schema.decodeUnknownSync(
  json(ConnectDeviceAnswer),
  STRICT_DECODE_OPTIONS,
);
export const decodeConnectCarryMessage = Schema.decodeUnknownSync(
  json(ConnectCarryMessage),
  STRICT_DECODE_OPTIONS,
);

// Between a window on a computer and that computer's own host.

export const ConnectHostSignIn = Schema.Struct({
  address: ConnectAddress,
  requestId: ConnectSignInRequestId,
  expiresAt: UtcTimestamp,
  triesLeft: NonNegativeInt,
  via: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("email"),
      email: UserEmailAddress,
      delivery: ConnectCodeDelivery,
    }),
    Schema.Struct({ kind: Schema.Literal("provider"), name: ConnectName, openUrl: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("passkey"), openUrl: Schema.String }),
  ]),
  /** The browser hands its answer back by itself, so there is no code to type. */
  returns: Schema.optional(Schema.Literal(true)),
  /** Adds a way to sign in to the account already signed in, instead of signing in. */
  linking: Schema.optional(Schema.Literal(true)),
});
export type ConnectHostSignIn = typeof ConnectHostSignIn.Type;

/**
 * What a phone keeps of its own sign-in, in its protected storage. The sign-in
 * that waits for a code is kept too, since the app locks while the person
 * reads their mail.
 */
const ConnectDeviceKey = Schema.Struct({
  /** PKCS #8, base64url. */
  privateKey: base64Url(100, 512),
  publicKey: ConnectPublicKey,
});
export type ConnectDeviceKey = typeof ConnectDeviceKey.Type;
export const ConnectDeviceRecord = Schema.Struct({
  signIn: Schema.optional(Schema.Struct({ asked: ConnectHostSignIn, key: ConnectDeviceKey })),
  signedIn: Schema.optional(
    Schema.Struct({
      address: ConnectAddress,
      email: UserEmailAddress,
      entryId: ConnectEntryId,
      key: ConnectDeviceKey,
      /** Connect said this key is no longer signed in. */
      ended: Schema.optional(Schema.Literal(true)),
      /** The circle this phone was accepted into, as far as it has seen it. */
      circle: Schema.optional(Schema.Struct({ id: digest, length: PositiveInt, head: digest })),
      /** Its request to be accepted, and what its code was made from once answered. */
      joining: Schema.optional(
        Schema.Struct({
          joinId: ConnectJoinId,
          nonce: base64Url(43, 43),
          answered: Schema.optional(Schema.Struct({ circleId: digest, random: base64Url(43, 43) })),
          /** It was in another circle before, so its person confirms the code of this one. */
          again: Schema.optional(Schema.Literal(true)),
        }),
      ),
      /** When it last showed a code, newest last. */
      shown: Schema.optional(
        Schema.Array(PositiveInt).check(Schema.isMaxLength(CONNECT_CODES_SHOWN)),
      ),
    }),
  ),
});
export type ConnectDeviceRecord = typeof ConnectDeviceRecord.Type;
export const decodeConnectDeviceRecord = Schema.decodeUnknownSync(
  Schema.fromJsonString(ConnectDeviceRecord),
  STRICT_DECODE_OPTIONS,
);

/** Every refusal the service answers with, and what only the computer asking it can tell. */
export const ConnectHostRefusalKind = Schema.Union([
  ConnectRefusalKind,
  Schema.Literals([
    /** Nothing answered at the address. */
    "unreachable",
    /** Something answered that is not an Octant Connect service. */
    "not-connect",
    /** A Connect service answered that was set up with another address. */
    "other-address",
    /** This computer has nowhere protected to keep the key. */
    "no-key-storage",
    /** Nothing is signed in, or no code is waited for. */
    "no-sign-in",
    "thread-settings-unverified",
    "thread-settings-unsupported",
    /** The circle has no room for one more. */
    "list-full",
    /** No open request has that code. */
    "wrong-code",
    /** The person shows who they are first, with a passkey or a code from the server. */
    "needs-proof",
    /** They did, as someone else than this computer is signed in as, so nothing changed here. */
    "another-account",
    /** This computer was signed out of that list, or everyone was, so it cannot be put back. */
    "list-ended",
    /** Signed out of Connect, but the person's other computers may still accept it. */
    "still-accepted",
    /** The service does not know this yet. */
    "service-older",
    /** Other terms stand there by now than those the person had before them. */
    "terms-changed",
    /** The artifact library cannot be told where that computer's part of it ends. */
    "library-no-end",
    /** It can, but without what this computer was not given the keys to yet. */
    "library-short-end",
    /** No other computer on the list has the library, so nobody could open it after that. */
    "library-last",
    /** No other computer on the list is in some of this person's shared artifacts. */
    "shares-last",
    /** Could not check whether a computer is the only one in any shared artifacts. */
    "shares-unchecked",
    /** Could not finish closing or leaving every affected shared artifact. */
    "shares-incomplete",
  ]),
]);
export type ConnectHostRefusalKind = typeof ConnectHostRefusalKind.Type;

export const ConnectJoinCode = Schema.String.check(Schema.isPattern(/^\d{4} \d{4}$/));

export const ConnectHostStanding = Schema.Union([
  /** Not signed in, or Connect has not been asked yet. */
  Schema.Struct({ kind: Schema.Literal("unknown") }),
  /**
   * Waits for a computer already in; the code shows once one has answered.
   * `nobody` when no computer is on the list, so a fresh sign-in begins one.
   * `ownList` while it still holds a list of its own that can be put back.
   */
  Schema.Struct({
    kind: Schema.Literal("waiting"),
    code: Schema.optional(ConnectJoinCode),
    nobody: Schema.optional(Schema.Literal(true)),
    ownList: Schema.optional(Schema.Literal(true)),
  }),
  /** It showed as many codes as it may for now, so a service that keeps changing them gets no further. */
  Schema.Struct({ kind: Schema.Literal("stopped") }),
  /** A computer accepted it. The person says whether they typed this code there. */
  Schema.Struct({ kind: Schema.Literal("confirm"), code: ConnectJoinCode }),
  /**
   * Another list stands where this computer's own did. It keeps its own until
   * its person says the other is theirs. `kept` once they said it is not. `at`
   * is when the other began, and absent when that was no later than its own:
   * then an earlier list was put back. `ownEnded` once the service said that
   * this computer's own cannot be put back any more.
   */
  Schema.Struct({
    kind: Schema.Literal("replaced"),
    at: Schema.optional(UtcTimestamp),
    kept: Schema.Boolean,
    ownEnded: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({ kind: Schema.Literal("in") }),
  /** The service is older than this app and keeps no such list. */
  Schema.Struct({ kind: Schema.Literal("service-older") }),
]);
export type ConnectHostStanding = typeof ConnectHostStanding.Type;

export const ConnectHostAsking = Schema.Struct({
  joinId: ConnectJoinId,
  entryId: ConnectEntryId,
  /** What it is, such as Mac. The name it gave itself could hold a code, so it waits until then. */
  name: ConnectName,
  platform: ConnectPlatform,
  /** A computer that is accepted lets the person's other computers in, and is let in by them. */
  computer: Schema.Boolean,
  askedAt: UtcTimestamp,
});
export type ConnectHostAsking = typeof ConnectHostAsking.Type;

export const ConnectHostStatus = Schema.Struct({
  signIn: Schema.optional(ConnectHostSignIn),
  signedIn: Schema.optional(
    Schema.Struct({
      address: ConnectAddress,
      email: UserEmailAddress,
      entryId: ConnectEntryId,
      name: ConnectName,
      /** A `computer` was signed in without a window, and reads no list. */
      role: ConnectRole,
      /** `ended` once Connect said its key is no longer signed in. */
      contact: Schema.Literals(["connected", "connecting", "ended"]),
      /** Why the last try at Connect failed, until one works. */
      problem: Schema.optional(ConnectHostRefusalKind),
      shareAddress: Schema.optional(CanvasPublicShareServiceUrl),
      /** What the account's links there may be. A number that is absent has no limit. */
      links: Schema.optional(
        Schema.Struct({
          most: Schema.optional(PositiveInt),
          mostDays: Schema.optional(PositiveInt),
        }),
      ),
      /** The service's terms and privacy notice, where it has any. */
      terms: Schema.optional(ConnectAccountTerms),
      /** When the account is deleted, once somebody asked for that. */
      goesAt: Schema.optional(UtcTimestamp),
      provider: Schema.optional(Schema.Struct({ name: ConnectName })),
      suggestedName: Schema.optional(UserDisplayName),
    }),
  ),
  /** Whether this computer is one of the person's own yet. */
  standing: ConnectHostStanding,
  /**
   * The person signed in again to have this done, and it was not. Until the
   * next command, or until this computer is in.
   */
  notDone: Schema.optional(ConnectHostRefusalKind),
  /** Who asks to be accepted. The code is on their own screen alone; the person types it here. */
  asking: Schema.Array(ConnectHostAsking).check(Schema.isMaxLength(20)),
  /** Signing in turns it on; the person can turn it off here. */
  reachable: Schema.Boolean,
  /** A device comes through Connect to the same listener as at home, so it must be on. */
  remoteAccess: Schema.Literals(["on", "paused", "off"]),
  /** Absent on a host from before thread settings could follow the person. */
  threadSettings: Schema.optional(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("off") }),
      Schema.Struct({
        kind: Schema.Literal("in-step"),
        groups: ConnectThreadGroups,
        at: Schema.optional(UtcTimestamp),
      }),
      Schema.Struct({
        kind: Schema.Literal("paused"),
        groups: ConnectThreadGroups,
        at: Schema.optional(UtcTimestamp),
        problem: ConnectHostRefusalKind,
      }),
      Schema.Struct({
        kind: Schema.Literal("choose"),
        groups: ConnectThreadGroups,
        at: Schema.optional(UtcTimestamp),
        mine: conflicts,
        theirs: conflicts,
        revision: NonNegativeInt,
      }),
    ]),
  ),
  profile: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("off") }),
    Schema.Struct({ kind: Schema.Literal("in-step"), at: Schema.optional(UtcTimestamp) }),
    /** Both have one, or both changed: the person picks. */
    Schema.Struct({ kind: Schema.Literal("choose"), theirs: UserProfile }),
  ]),
});
export type ConnectHostStatus = typeof ConnectHostStatus.Type;
export const decodeConnectHostStatus = Schema.decodeUnknownSync(
  ConnectHostStatus,
  STRICT_DECODE_OPTIONS,
);

/** What the host goes on with once the person signed in again to show who they are. */
export const ConnectAfterSignIn = Schema.Literals(["start-over", "put-list-back"]);
export type ConnectAfterSignIn = typeof ConnectAfterSignIn.Type;

export const ConnectHostCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ask-email-code"),
    address: ConnectAddress,
    email: UserEmailAddress,
    /** Asked from a command line: the computer is signed in alone, and reads no list. */
    windowless: Schema.optional(Schema.Literal(true)),
    then: Schema.optional(ConnectAfterSignIn),
  }),
  Schema.Struct({
    kind: Schema.Literal("ask-passkey"),
    address: ConnectAddress,
    then: Schema.optional(ConnectAfterSignIn),
  }),
  Schema.Struct({
    kind: Schema.Literal("ask-provider"),
    address: ConnectAddress,
    windowless: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({ kind: Schema.Literal("link-provider") }),
  Schema.Struct({ kind: Schema.Literal("add-passkey") }),
  Schema.Struct({ kind: Schema.Literal("remove-passkey"), passkeyId: GuidString }),
  Schema.Struct({ kind: Schema.Literal("enter-code"), code: ConnectTypedCode }),
  Schema.Struct({ kind: Schema.Literal("stop-sign-in") }),
  Schema.Struct({
    kind: Schema.Literal("sign-out"),
    /** When false, refuse before closing any last-computer shares so the person can confirm first. */
    confirmShares: Schema.optional(Schema.Boolean),
    /** Sign out locally even if closing or leaving shared artifacts could not be finished. */
    sharesAnyway: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({ kind: Schema.Literal("rename"), name: ConnectName }),
  Schema.Struct({ kind: Schema.Literal("reach"), reachable: Schema.Boolean }),
  /** Typed off the new device's screen; it names the request by itself. */
  Schema.Struct({ kind: Schema.Literal("accept"), code: ConnectJoinCode }),
  Schema.Struct({ kind: Schema.Literal("decline"), joinId: ConnectJoinId }),
  /** Shows codes again after it stopped. */
  Schema.Struct({ kind: Schema.Literal("ask-again") }),
  /** On the computer that was accepted: whether the person typed its code on the other one. */
  Schema.Struct({
    kind: Schema.Literal("confirm"),
    code: ConnectJoinCode,
    matches: Schema.Boolean,
  }),
  /** None of the computers already in is left to accept this one. */
  Schema.Struct({ kind: Schema.Literal("start-over") }),
  /** Whether the person started the other list themselves. */
  Schema.Struct({ kind: Schema.Literal("answer-replaced"), mine: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal("put-list-back") }),
  /** Lets a device back in that the person removed on this computer. */
  Schema.Struct({ kind: Schema.Literal("let-back-in"), entryId: ConnectEntryId }),
  Schema.Struct({
    kind: Schema.Literal("sync-thread-settings"),
    enabled: Schema.Boolean,
    groups: Schema.optional(ConnectThreadGroups),
  }),
  Schema.Struct({
    kind: Schema.Literal("choose-thread-settings"),
    mine: conflicts,
    keep: Schema.Literals(["this-computer", "connect"]),
    revision: NonNegativeInt,
  }),
  Schema.Struct({ kind: Schema.Literal("delete-thread-settings-copy") }),
  Schema.Struct({ kind: Schema.Literal("sync-profile"), enabled: Schema.Boolean }),
  Schema.Struct({
    kind: Schema.Literal("choose-profile"),
    keep: Schema.Literals(["this-computer", "connect"]),
  }),
  Schema.Struct({ kind: Schema.Literal("delete-profile-copy") }),
  Schema.Struct({
    kind: Schema.Literal("sign-out-entry"),
    entryId: ConnectEntryId,
    /** Also where the artifact library is not told exactly where its part ends. */
    anyway: Schema.optional(Schema.Literal(true)),
    /** Also where shared artifacts could not be checked or this is the last computer in them. */
    sharesAnyway: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    kind: Schema.Literal("sign-out-everywhere"),
    /** When false, refuse before closing any shares so the person can confirm first. */
    confirmShares: Schema.optional(Schema.Boolean),
    /** Proceed even if closing or leaving every shared artifact could not be finished. */
    sharesAnyway: Schema.optional(Schema.Literal(true)),
  }),
  /** Takes out one that is in the circle and signed in no more, by its key's fingerprint. */
  Schema.Struct({
    kind: Schema.Literal("take-off"),
    member: ConnectMemberKey,
    anyway: Schema.optional(Schema.Literal(true)),
    sharesAnyway: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({ kind: Schema.Literal("unlink-provider"), linkId: GuidString }),
  Schema.Struct({ kind: Schema.Literal("accept-terms"), from: ConnectDay }),
  /** Answers with all that the service keeps about the account. */
  Schema.Struct({ kind: Schema.Literal("take-copy") }),
  /** Answers whether this computer may delete the account, and changes nothing. */
  Schema.Struct({ kind: Schema.Literal("look-at-leaving") }),
  Schema.Struct({
    kind: Schema.Literal("delete-account"),
    when: ConnectLeaveWhen,
    /** Continue with immediate deletion even if closing or leaving shared artifacts did not finish. */
    sharesAnyway: Schema.optional(Schema.Literal(true)),
  }),
  /** Stops a deletion that waits. */
  Schema.Struct({ kind: Schema.Literal("keep-account") }),
]);
export type ConnectHostCommand = typeof ConnectHostCommand.Type;
export const isConnectHostCommand = Schema.is(ConnectHostCommand);
export const decodeConnectHostCommand = Schema.decodeUnknownSync(
  ConnectHostCommand,
  STRICT_DECODE_OPTIONS,
);

/**
 * Every command answers with the state it left, or with why it did not run. A
 * sign-out that could not reach Connect answers `unreachable` with nothing
 * signed in: this computer forgot its key, and its entry stays on the list.
 */
export const ConnectHostAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ok"),
    connect: ConnectHostStatus,
    /** Whom `accept` let in. */
    accepted: Schema.optional(Schema.Struct({ name: ConnectName, computer: Schema.Boolean })),
    /** What `take-copy` got, as the text of a file. */
    copy: Schema.optional(Schema.String),
    /** What `look-at-leaving` found. */
    leaving: Schema.optional(ConnectLeaving),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    kind: ConnectHostRefusalKind,
    connect: ConnectHostStatus,
  }),
]);
export type ConnectHostAnswer = typeof ConnectHostAnswer.Type;
export const decodeConnectHostAnswer = Schema.decodeUnknownSync(
  ConnectHostAnswer,
  STRICT_DECODE_OPTIONS,
);

export const ConnectHostLookRequest = Schema.Struct({ address: ConnectAddress });
export const decodeConnectHostLookRequest = Schema.decodeUnknownSync(
  ConnectHostLookRequest,
  STRICT_DECODE_OPTIONS,
);
export const ConnectHostLookAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ok"),
    about: ConnectAbout,
    /** Signing in with a passkey can work there. */
    passkeys: Schema.optional(Schema.Literal(true)),
    /** What signing in there accepts. */
    terms: Schema.optional(ConnectTerms),
  }),
  Schema.Struct({ status: Schema.Literal("refused"), kind: ConnectHostRefusalKind }),
]);
export type ConnectHostLookAnswer = typeof ConnectHostLookAnswer.Type;
export const decodeConnectHostLookAnswer = Schema.decodeUnknownSync(
  ConnectHostLookAnswer,
  STRICT_DECODE_OPTIONS,
);

/**
 * One that is in the circle though its sign-in is gone: unused for long, or
 * ended where Connect runs. It still reaches the person's computers directly.
 */
export const ConnectLeftBehind = Schema.Struct({
  member: ConnectMemberKey,
  computer: Schema.Boolean,
  acceptedAt: UtcTimestamp,
  /** What this computer calls it, when it was added here. */
  name: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
});
export type ConnectLeftBehind = typeof ConnectLeftBehind.Type;

export const ConnectHostAccount = Schema.Struct({
  ...ConnectAccount.fields,
  /**
   * The entries on the list, by this computer's own copy: when, and on which
   * entry, by the word of the one that signed. The first computer names itself.
   */
  accepted: Schema.Array(
    Schema.Struct({
      entryId: ConnectEntryId,
      at: UtcTimestamp,
      by: Schema.optional(ConnectEntryId),
    }),
  ).check(Schema.isMaxLength(200)),
  /** Of those, the ones the person removed on this computer. */
  removedHere: Schema.Array(ConnectEntryId).check(Schema.isMaxLength(200)),
  leftBehind: Schema.Array(ConnectLeftBehind).check(Schema.isMaxLength(200)),
  /** Absent where there can be none: an older service, or an address that is a number. */
  passkeys: Schema.optional(
    Schema.Array(
      Schema.Struct({
        ...ConnectPasskey.fields,
        /** The computer it was added on is not on the list, by this computer's own copy. */
        notOnList: Schema.optional(Schema.Literal(true)),
      }),
    ).check(Schema.isMaxLength(CONNECT_PASSKEYS_MAX)),
  ),
});
export type ConnectHostAccount = typeof ConnectHostAccount.Type;

export const ConnectHostAccountAnswer = Schema.Union([
  ConnectHostAccount,
  Schema.Struct({ status: Schema.Literal("refused"), kind: ConnectHostRefusalKind }),
]);
export type ConnectHostAccountAnswer = typeof ConnectHostAccountAnswer.Type;
export const decodeConnectHostAccountAnswer = Schema.decodeUnknownSync(
  ConnectHostAccountAnswer,
  STRICT_DECODE_OPTIONS,
);

/** A window asks its host to sign the first message of a connection to another computer. */
export const decodeConnectHostOpenRequest = Schema.decodeUnknownSync(
  ConnectOpenRequest,
  STRICT_DECODE_OPTIONS,
);
export const ConnectHostOpenAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ok"),
    connectAddress: ConnectAddress,
    /** The first message, already signed; good for one connection within a minute. */
    hello: Schema.String.check(Schema.isMaxLength(2_000)),
  }),
  Schema.Struct({ status: Schema.Literal("refused"), kind: ConnectHostRefusalKind }),
]);
export type ConnectHostOpenAnswer = typeof ConnectHostOpenAnswer.Type;
export const decodeConnectHostOpenAnswer = Schema.decodeUnknownSync(
  ConnectHostOpenAnswer,
  STRICT_DECODE_OPTIONS,
);

/** A window on this computer only: the private listener refuses this whole prefix. */
export const CONNECT_HOST_ROUTES = {
  status: "/api/desktop/connect/status",
  look: "/api/desktop/connect/look",
  command: "/api/desktop/connect/command",
  account: "/api/desktop/connect/account",
  open: "/api/desktop/connect/open",
  addComputer: "/api/desktop/connect/add-computer",
} as const;
