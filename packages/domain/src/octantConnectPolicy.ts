// Pure rules of Octant Connect, shared by the service a person runs, the
// computers and apps that sign in to it, and its own web page: the exact texts
// each key signs, how an address and a code are read, which sign-in may do
// what, and how one profile copy meets another. Hashing and signing happen
// where the keys are; docs/design/octant-connect.md owns the rules.

import {
  CONNECT_CARRY_WINDOW_BYTES,
  CONNECT_CODE_DIGITS,
  CONNECT_CODE_TRIES,
  CONNECT_ENTRY_IDLE_MS,
  CONNECT_NAME_MAX_CHARACTERS,
  CONNECT_PROOF_WINDOW_MS,
  CONNECT_RETURN_LINK,
  decodeConnectRefusal,
  type ConnectHostRefusalKind,
  type ConnectLeaving,
  type ConnectPlatform,
  type ConnectRole,
  type ConnectThreadSettings,
  type ConnectThreadGroup,
  type ConnectThreadSettingsPart,
} from "@octant/contracts/octant-connect";
import type { ShellSettings } from "@octant/contracts/shell";
import { resolveAccountCompactionRules } from "./contextCompaction";
import { effectiveThreadSettleRules } from "./threadCompletionPolicy";
import type { UserProfile } from "@octant/contracts/user-profile";
import type { ConnectListStanding } from "./octantConnectCircle";

// A signed request.

export interface ConnectProofFacts {
  readonly address: string;
  readonly method: string;
  /** Path and query exactly as sent. */
  readonly path: string;
  /** SHA-256 of the body's bytes, base64url; the digest of nothing for an empty body. */
  readonly bodyDigest: string;
  readonly at: number;
  readonly nonce: string;
}

/**
 * The text a Connect key signs for one request. The address is in it, so a
 * request signed for one service is worth nothing at another, and the version
 * tag keeps it from being read as any other text Octant signs.
 */
export function connectProofPayload(facts: ConnectProofFacts): string {
  return [
    "octant/connect/v1",
    facts.address,
    facts.method,
    facts.path,
    facts.bodyDigest,
    String(facts.at),
    facts.nonce,
  ].join("|");
}

export interface ConnectProof {
  /** SHA-256 of the key's SubjectPublicKeyInfo, hex. */
  readonly keyFingerprint: string;
  readonly at: number;
  readonly nonce: string;
  readonly signature: string;
}

export function formatConnectProof(proof: ConnectProof): string {
  return `v1.${proof.keyFingerprint}.${String(proof.at)}.${proof.nonce}.${proof.signature}`;
}

const PROOF = /^v1\.([0-9a-f]{64})\.([1-9][0-9]{0,15})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{86})$/;

export function parseConnectProof(text: string | null | undefined): ConnectProof | undefined {
  const parts = PROOF.exec(text ?? "");
  if (parts === null) return undefined;
  const [, keyFingerprint, at, nonce, signature] = parts;
  if (keyFingerprint === undefined || at === undefined) return undefined;
  if (nonce === undefined || signature === undefined) return undefined;
  return { keyFingerprint, at: Number(at), nonce, signature };
}

/** Whether a proof's time is near enough to the service's own to be judged at all. */
export function connectProofIsTimely(at: number, now: number): boolean {
  return Math.abs(now - at) <= CONNECT_PROOF_WINDOW_MS;
}

/** What came of one request to a Connect service. */
export type ConnectReply<A> =
  | { readonly status: "ok"; readonly value: A }
  | { readonly status: "refused"; readonly kind: ConnectHostRefusalKind };

/** Larger than any answer: a full account list, or a profile with its picture. */
export const CONNECT_MAX_ANSWER_BYTES = 512 * 1024;

/** Reads what answered. It is untrusted text until it is a refusal or the answer asked for. */
export function readConnectAnswer<A>(
  answer: { readonly status: number; readonly text: string },
  decode: (value: unknown) => A,
): ConnectReply<A> {
  let value: unknown;
  try {
    value = JSON.parse(answer.text);
  } catch {
    // The proxy in front answers for a service that is down, in its own words.
    return { status: "refused", kind: answer.status >= 500 ? "unavailable" : "not-connect" };
  }
  try {
    return { status: "refused", kind: decodeConnectRefusal(value).kind };
  } catch {
    // Not a refusal, so it has to be the answer asked for.
  }
  try {
    return { status: "ok", value: decode(value) };
  } catch {
    return { status: "refused", kind: "not-connect" };
  }
}

// A device answering the computer behind Connect.

/**
 * The text a device signs, with the key it paired with a computer, when that
 * computer asks through Connect. It names the computer, the service and the
 * one connection, so it is worth nothing anywhere else.
 */
export function connectDevicePayload(facts: {
  readonly challenge: string;
  readonly hostId: string;
  readonly connectAddress: string;
  readonly connectionId: string;
}): string {
  return [
    "octant/connect-device/v1",
    facts.challenge,
    facts.hostId,
    facts.connectAddress,
    facts.connectionId,
  ].join("|");
}

const UUID = "[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}";
const DEVICE_PAYLOAD = new RegExp(
  `^octant/connect-device/v1\\|([A-Za-z0-9_-]{43})\\|(${UUID})\\|(https?://[^|\\s]{1,300})\\|(${UUID})$`,
);

/**
 * Reads text a process asks the pairing key to sign, and gives its parts back
 * only when it is exactly the text above, so a signer never signs a request
 * proof, a pairing claim or anything else through this door.
 */
export function parseConnectDevicePayload(text: unknown):
  | {
      readonly challenge: string;
      readonly hostId: string;
      readonly connectAddress: string;
      readonly connectionId: string;
    }
  | undefined {
  if (typeof text !== "string" || text.length > 600) return undefined;
  const parts = DEVICE_PAYLOAD.exec(text);
  if (parts === null) return undefined;
  const [, challenge, hostId, connectAddress, connectionId] = parts;
  if (challenge === undefined || hostId === undefined) return undefined;
  if (connectAddress === undefined || connectionId === undefined) return undefined;
  const read = { challenge, hostId, connectAddress, connectionId };
  return connectDevicePayload(read) === text ? read : undefined;
}

// Addresses and codes.

/**
 * The address a person typed, as the service's origin: `octant.example.com`
 * becomes `https://octant.example.com`. A path or anything else that is not
 * an origin is not guessed at.
 */
export function connectAddressFromTyped(typed: string): string | undefined {
  const text = typed.trim();
  if (text === "" || /\s/.test(text)) return undefined;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
      return undefined;
    }
    if (url.pathname !== "/") return undefined;
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url.protocol === "https:" || (url.protocol === "http:" && loopback)) return url.origin;
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * A computer's or phone's own name as one a list may show: without the
 * `.local` macOS adds, or the characters a name could hide behind.
 */
export function connectNameFrom(name: string, fallback: string): string {
  const plain = name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\.local\s*$/i, "");
  const shown = [...plain.trim()].reduce(
    (kept, character) =>
      kept.length + character.length > CONNECT_NAME_MAX_CHARACTERS ? kept : kept + character,
    "",
  );
  return shown.trim() === "" ? fallback : shown.trim();
}

const KINDS: Readonly<Record<ConnectPlatform, string>> = {
  macos: "Mac",
  windows: "Windows computer",
  linux: "Linux computer",
  ios: "iPhone or iPad",
  android: "Android device",
  browser: "Web browser",
};

/**
 * What to call someone who signed in and was not accepted yet: what it is. The
 * name is their own choice, and could hold the very code the person is asked to
 * read off a screen, spelled in more ways than a rule could catch.
 */
export function connectNameBeforeAccepted(entry: { readonly platform: ConnectPlatform }): string {
  return KINDS[entry.platform];
}

/**
 * One spelling of an email address for the list, the limits and the account.
 * Only the case of plain letters is dropped: other characters have foldings
 * that turn one address into somebody else's.
 */
export function connectEmailKey(address: string): string {
  return address.trim().replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/**
 * Whether a page a service asks to have opened is its own. It is opened in the
 * person's browser and printed in a terminal, so nothing but plain address
 * characters may be in it.
 */
export function connectPageIsOwn(address: string, openUrl: string): boolean {
  return openUrl.startsWith(`${address}/`) && /^[\x21-\x7e]{1,2048}$/.test(openUrl);
}

/** The code the browser carries: 24 random bytes, base64url. */
export const CONNECT_RETURN_CODE = /^[A-Za-z0-9_-]{32}$/;

/** The link that brings the browser's answer back to the phone app. */
export function connectReturnLink(input: {
  readonly requestId: string;
  readonly code: string;
}): string {
  return `${CONNECT_RETURN_LINK}?request=${input.requestId}&code=${input.code}`;
}

// One expression and no `URL`, which reads an app's own scheme differently from phone to phone.
const RETURN_LINK = new RegExp(
  `^${CONNECT_RETURN_LINK}\\?request=(${UUID})&code=([A-Za-z0-9_-]{32})$`,
);

/** What the browser brought back to the phone app; nothing for any other link. */
export function readConnectReturnLink(
  url: string,
): { readonly requestId: string; readonly code: string } | undefined {
  const [, requestId, code] = RETURN_LINK.exec(url) ?? [];
  return requestId === undefined || code === undefined ? undefined : { requestId, code };
}

/** Digits from a number below 10^8, with its leading zeros. */
export function connectDigitCode(value: number): string {
  return String(value).padStart(CONNECT_CODE_DIGITS, "0");
}

/** Letters and digits that are not mistaken for each other: 32 of them, five bits each. */
export const CONNECT_SERVER_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const SERVER_CODE_CHARACTERS = 16;

/** The longer code a server prints: 80 bits, so it needs no limit on tries. */
export function connectServerCode(bytes: Uint8Array): string {
  let code = "";
  for (let index = 0; index < SERVER_CODE_CHARACTERS; index += 1) {
    code += CONNECT_SERVER_CODE_ALPHABET[(bytes[index] ?? 0) % 32];
  }
  return code.replace(/(.{4})(?=.)/g, "$1-");
}

export type ConnectTypedCodeReading =
  | { readonly kind: "digits"; readonly code: string }
  | { readonly kind: "server"; readonly code: string }
  | { readonly kind: "neither" };

/** What a person typed, without the spaces and dashes they may have kept or lost. */
export function readConnectTypedCode(typed: string): ConnectTypedCodeReading {
  const bare = typed.replace(/[\s-]/g, "").toUpperCase();
  if (new RegExp(`^[0-9]{${String(CONNECT_CODE_DIGITS)}}$`).test(bare)) {
    return { kind: "digits", code: bare };
  }
  if (
    new RegExp(`^[${CONNECT_SERVER_CODE_ALPHABET}]{${String(SERVER_CODE_CHARACTERS)}}$`).test(bare)
  ) {
    return { kind: "server", code: bare };
  }
  return { kind: "neither" };
}

export interface ConnectPendingCode {
  readonly expiresAt: number;
  readonly triesUsed: number;
  readonly used: boolean;
}

/**
 * One try at a code. Late, used and ended codes are refused before the digits
 * count, and a wrong try is spent whatever was typed. The answer never says
 * which it was.
 */
export function tryConnectCode<P extends ConnectPendingCode>(
  pending: P,
  matches: boolean,
  now: number,
): { readonly accepted: boolean; readonly next: P } {
  if (pending.used || now >= pending.expiresAt || pending.triesUsed >= CONNECT_CODE_TRIES) {
    return { accepted: false, next: pending };
  }
  if (matches) return { accepted: true, next: { ...pending, used: true } };
  return { accepted: false, next: { ...pending, triesUsed: pending.triesUsed + 1 } };
}

// What each kind of sign-in may do.

export type ConnectAct =
  | "read-account"
  | "open-connection"
  | "sign-others-out"
  | "change-ways-in"
  | "be-listed"
  | "accept-others"
  | "sync-profile"
  | "sync-thread-settings"
  | "ask-share-pass"
  | "take-copy";

const DEVICE_ACTS: ReadonlySet<ConnectAct> = new Set([
  "read-account",
  "open-connection",
  "sign-others-out",
  "sync-profile",
  "take-copy",
]);
const COMPUTER_ACTS: ReadonlySet<ConnectAct> = new Set([
  "be-listed",
  "accept-others",
  "sync-profile",
  "sync-thread-settings",
  "ask-share-pass",
]);

/**
 * A computer without a window sees no list and reaches nothing; a device is
 * never listed as a computer. Ways to sign in change in a window on a computer
 * alone, so a phone in the wrong hands adds none.
 */
export function connectRoleMay(role: ConnectRole, act: ConnectAct): boolean {
  if (act === "change-ways-in") return role === "desktop";
  if (role !== "computer" && DEVICE_ACTS.has(act)) return true;
  return role !== "device" && COMPUTER_ACTS.has(act);
}

/** How long signing in with a passkey or the server's code counts as the person themselves. */
export const CONNECT_PROOF_OF_PERSON_MS = 30 * 60 * 1000;

/** What takes a computer that is on the list, so nobody does it before there is one. */
const MEMBER_ACTS: ReadonlySet<ConnectAct> = new Set(["change-ways-in", "sync-thread-settings"]);
/** What one that waits may do: be there to be accepted, and reach a computer that checks it itself. */
const WAITING_ACTS: ReadonlySet<ConnectAct> = new Set(["be-listed", "open-connection"]);
/** What it may do besides while it counts as the person themselves. */
const PROVEN_ACTS: ReadonlySet<ConnectAct> = new Set([
  "read-account",
  "sign-others-out",
  "take-copy",
]);

/**
 * What a sign-in may do, by its role and by whether the person's computers
 * accepted it. Whether it may write the list is not asked here: the signatures
 * on the list decide that.
 */
export function connectSignInMay(input: {
  readonly role: ConnectRole;
  readonly standing: ConnectListStanding;
  /** It signed in with a passkey or the server's code within `CONNECT_PROOF_OF_PERSON_MS`. */
  readonly proven: boolean;
  readonly act: ConnectAct;
}): boolean {
  const { act, proven, role, standing } = input;
  if (!connectRoleMay(role, act)) return false;
  if (MEMBER_ACTS.has(act)) return standing === "in";
  if (standing !== "waiting") return true;
  return WAITING_ACTS.has(act) || (proven && PROVEN_ACTS.has(act));
}

/** How long an account is still there after somebody ordered it to go who may not do it at once. */
export const CONNECT_LEAVING_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Whether a sign-in may delete its account. Somebody in the person's mail can
 * sign in, and can start a list over once no computer on it has a sign-in left.
 * So being in is not enough where the person's own computers left something.
 */
export function connectMayLeave(input: {
  readonly role: ConnectRole;
  readonly standing: ConnectListStanding;
  /** Rows of the artifact library, or links that may be live. */
  readonly isAnythingLeft: boolean;
  /** It was on every list that something was left under, and nobody else took it off. */
  readonly wasOnEveryList: boolean;
  /** It is a computer that could delete each of those by itself. */
  readonly mayDeleteEach: boolean;
  /** By the server's code, or by a passkey that was added on such a computer. */
  readonly proven: boolean;
}): ConnectLeaving {
  const { isAnythingLeft, mayDeleteEach, proven, role, standing, wasOnEveryList } = input;
  if (role === "computer") return "no";
  if (standing === "in" && role === "desktop" && mayDeleteEach) return "now";
  if (standing === "no-list" && !isAnythingLeft) return "now";
  return proven || (standing !== "waiting" && wasOnEveryList) ? "later" : "no";
}

export function connectEntryIsIdle(lastUsedAt: number, now: number): boolean {
  return now - lastUsedAt > CONNECT_ENTRY_IDLE_MS;
}

/** What a provider said about a person, once its answer's signature held. */
export interface ConnectProviderIdentity {
  readonly issuer: string;
  readonly subject: string;
  readonly email?: string;
  readonly emailVerified: boolean;
}

export type ConnectProviderDecision =
  | { readonly status: "sign-in"; readonly accountId: string }
  | { readonly status: "new-account"; readonly email: string }
  | { readonly status: "refused"; readonly kind: "provider-refused" | "provider-not-linked" };

/**
 * Whom a provider's answer signs in. A linked issuer and subject name the
 * account, whatever address the provider states now. Without a link only a
 * verified address on the list may start an account; an address that already
 * has one is never matched to it by email alone.
 */
export function decideConnectProviderSignIn(input: {
  readonly identity: ConnectProviderIdentity;
  readonly linked: { readonly accountId: string; readonly addressListed: boolean } | undefined;
  readonly emailListed: boolean;
  readonly emailHasAccount: boolean;
}): ConnectProviderDecision {
  if (input.linked !== undefined) {
    return input.linked.addressListed
      ? { status: "sign-in", accountId: input.linked.accountId }
      : { status: "refused", kind: "provider-refused" };
  }
  const email = input.identity.email;
  if (email === undefined || !input.identity.emailVerified || !input.emailListed) {
    return { status: "refused", kind: "provider-refused" };
  }
  if (input.emailHasAccount) return { status: "refused", kind: "provider-not-linked" };
  return { status: "new-account", email };
}

// A pass to create one public link on Connect's share service.

export const CONNECT_SHARE_PASS_LIFETIME_MS = 5 * 60 * 1000;

/** What an account's links may be. The share service is told nothing else about whose one is. */
export interface ConnectShareLimits {
  /** The same for each link of one account. */
  readonly mark: string;
  /** How many of them may be live at once, and how long each may last. Infinity is no limit. */
  readonly mostLinks: number;
  readonly mostDays: number;
}

export interface ConnectSharePassFacts {
  readonly shareId: string;
  readonly expiresAt: number;
  /** Absent in a pass from a service that set none. */
  readonly limits?: ConnectShareLimits;
}

/** The text that makes an account's mark, signed with the pass's key. */
export const connectShareMarkPayload = (accountId: string): string =>
  `octant/connect-share-mark/v1|${accountId}`;

const limitText = (most: number): string => (Number.isFinite(most) ? String(most) : "none");
const readLimit = (text: string): number => (text === "none" ? Infinity : Number(text));

function sharePassParts({ expiresAt, limits, shareId }: ConnectSharePassFacts) {
  const link = [shareId, String(expiresAt)];
  if (limits === undefined) return { version: "v1", facts: link };
  const { mark, mostDays, mostLinks } = limits;
  return { version: "v2", facts: [...link, mark, limitText(mostLinks), limitText(mostDays)] };
}

/** The text the pass's key signs: one link, one service, one end time, and what the link may be. */
export function connectSharePassPayload(
  input: ConnectSharePassFacts & { readonly shareOrigin: string },
): string {
  const { facts, version } = sharePassParts(input);
  return [`octant/connect-share-pass/${version}`, input.shareOrigin, ...facts].join("|");
}

export function formatConnectSharePass(pass: ConnectSharePassFacts, signature: string): string {
  const { facts, version } = sharePassParts(pass);
  return [version, ...facts, signature].join(".");
}

const PASS_LINK = "([A-Za-z0-9_-]{22})\\.([1-9][0-9]{0,15})";
const PASS_KEYED = "([A-Za-z0-9_-]{43})";
const PASS_LIMIT = "([1-9][0-9]{0,5}|none)";
const SHARE_PASS_V1 = new RegExp(`^v1\\.${PASS_LINK}\\.${PASS_KEYED}$`);
const SHARE_PASS_V2 = new RegExp(
  `^v2\\.${PASS_LINK}\\.${PASS_KEYED}\\.${PASS_LIMIT}\\.${PASS_LIMIT}\\.${PASS_KEYED}$`,
);

/** Names its link itself, so the share service can check it before it reads a page in. */
export function parseConnectSharePass(
  text: string | null | undefined,
): (ConnectSharePassFacts & { readonly signature: string }) | undefined {
  const read = SHARE_PASS_V2.exec(text ?? "") ?? SHARE_PASS_V1.exec(text ?? "") ?? [];
  const [, shareId, expiresAt, ...rest] = read;
  const signature = rest.at(-1);
  if (shareId === undefined || expiresAt === undefined || signature === undefined) return undefined;
  const link = { shareId, expiresAt: Number(expiresAt), signature };
  const [mark, links, days] = rest;
  if (mark === undefined || links === undefined || days === undefined) return link;
  return { ...link, limits: { mark, mostLinks: readLimit(links), mostDays: readLimit(days) } };
}

/** The text that has the share service end every link with a mark, signed with the pass's key. */
export const connectShareEndPayload = (input: {
  readonly shareOrigin: string;
  readonly mark: string;
  readonly expiresAt: number;
}): string =>
  ["octant/connect-share-end/v1", input.shareOrigin, input.mark, String(input.expiresAt)].join("|");
/** Where Connect asks that. */
export const CONNECT_SHARE_END_PATH = "/api/v1/accounts/end";

/** A pass that ended, or that claims to last longer than one does, opens nothing. */
export function connectSharePassIsTimely(expiresAt: number, now: number): boolean {
  return expiresAt > now && expiresAt - now <= CONNECT_SHARE_PASS_LIFETIME_MS;
}

// The profile.

export function sameConnectProfile(left: UserProfile, right: UserProfile): boolean {
  if (left.displayName !== right.displayName || left.email !== right.email) return false;
  if (left.accent !== right.accent || left.avatar.kind !== right.avatar.kind) return false;
  if (left.avatar.kind !== "image" || right.avatar.kind !== "image") return true;
  return left.avatar.dataUrl === right.avatar.dataUrl && left.avatar.source === right.avatar.source;
}

/** A profile nobody has filled in; it never overwrites one, and is filled without asking. */
export function connectProfileIsEmpty(profile: UserProfile): boolean {
  return (
    profile.displayName === undefined &&
    profile.email === undefined &&
    profile.avatar.kind === "initials"
  );
}

export type ConnectProfileStep =
  | { readonly kind: "nothing" }
  /** The copy the two agreed on was deleted from Connect, so this side stops rather than bring it back. */
  | { readonly kind: "stop" }
  | { readonly kind: "take"; readonly profile: UserProfile; readonly revision: number }
  | { readonly kind: "send"; readonly baseRevision: number }
  /** Both sides hold something the other does not; the person picks. */
  | { readonly kind: "ask"; readonly theirs: UserProfile; readonly revision: number };

/**
 * What a computer does when its profile and Connect's copy meet. `synced` is
 * the last copy the two agreed on; absent, they never have, and then neither
 * side is overwritten unless it is empty.
 */
export function decideConnectProfileStep(input: {
  readonly mine: UserProfile;
  readonly synced: { readonly revision: number; readonly profile: UserProfile } | undefined;
  readonly theirs: { readonly revision: number; readonly profile: UserProfile | undefined };
}): ConnectProfileStep {
  const { mine, synced, theirs } = input;
  if (theirs.profile === undefined) {
    if (synced !== undefined) return { kind: "stop" };
    return connectProfileIsEmpty(mine)
      ? { kind: "nothing" }
      : { kind: "send", baseRevision: theirs.revision };
  }
  if (sameConnectProfile(mine, theirs.profile)) {
    return synced?.revision === theirs.revision
      ? { kind: "nothing" }
      : { kind: "take", profile: theirs.profile, revision: theirs.revision };
  }
  // An older copy than the one agreed on comes from a restored backup. It is not
  // news, so it takes nothing back here without asking.
  const restored = synced !== undefined && theirs.revision < synced.revision;
  const iChanged =
    synced === undefined || restored
      ? !connectProfileIsEmpty(mine)
      : !sameConnectProfile(mine, synced.profile);
  const theyChanged = synced?.revision !== theirs.revision;
  if (!iChanged) return { kind: "take", profile: theirs.profile, revision: theirs.revision };
  if (!theyChanged) return { kind: "send", baseRevision: theirs.revision };
  return { kind: "ask", theirs: theirs.profile, revision: theirs.revision };
}

type LocalRules = Pick<ShellSettings, keyof ConnectThreadSettings>;

function settleOf(settings: Pick<LocalRules, "putAwayThreadsWhenDone" | "threadSettleRules">) {
  // Compare the saved triggers even while the master switch is off. An older
  // store with no inactivity interval retains its choice of Off.
  const rules = effectiveThreadSettleRules({
    putAwayThreadsWhenDone: true,
    threadSettleRules: settings.threadSettleRules,
  });
  const afterInactiveDays = settings.threadSettleRules?.afterInactiveDays;
  return {
    putAwayThreadsWhenDone: settings.putAwayThreadsWhenDone,
    threadSettleRules: {
      whenMarkedDone: rules.markedDone,
      // Retain the v2 signed value and its historical default for older peers.
      // It no longer participates in automatic settling.
      whenFinishedReport: settings.threadSettleRules?.whenFinishedReport ?? true,
      whenPullRequestMerges: rules.merge,
      whenPullRequestClosesUnmerged: rules.closed,
      keepWithOpenPullRequest: rules.keepOpen,
      ...(afterInactiveDays === undefined ? {} : { afterInactiveDays }),
    },
  };
}

function archiveOf(settings: Pick<LocalRules, "completedThreadArchiveAfterDays">) {
  return { completedThreadArchiveAfterDays: settings.completedThreadArchiveAfterDays };
}

function limitsOf(
  settings: Pick<
    LocalRules,
    | "stalledTurnLimitMinutes"
    | "fullAccessStalledTurnLimitMinutes"
    | "providerToolCallPauseLimitMinutes"
    | "backgroundSessionIdleLimitMinutes"
  >,
) {
  return {
    stalledTurnLimitMinutes: settings.stalledTurnLimitMinutes,
    fullAccessStalledTurnLimitMinutes: settings.fullAccessStalledTurnLimitMinutes,
    providerToolCallPauseLimitMinutes: settings.providerToolCallPauseLimitMinutes,
    backgroundSessionIdleLimitMinutes: settings.backgroundSessionIdleLimitMinutes,
  };
}

export function connectThreadSettingsOf(settings: LocalRules): ConnectThreadSettings {
  return {
    ...settleOf(settings),
    ...archiveOf(settings),
    ...limitsOf(settings),
    ...resolveAccountCompactionRules(settings, undefined),
  };
}

/** Group boundaries are an allowlist in both directions, including when
 * a paired computer has options the current computer never opted into. */
export function connectThreadSettingsPart(
  settings: LocalRules,
  group: ConnectThreadGroup,
): ConnectThreadSettingsPart {
  switch (group) {
    case "settle":
      return { group, ...settleOf(settings) };
    case "archive":
      return { group, ...archiveOf(settings) };
    case "limits":
      return { group, ...limitsOf(settings) };
    case "compaction":
      return { group, ...resolveAccountCompactionRules(settings, undefined) };
  }
}

function fieldsOf(part: ConnectThreadSettingsPart) {
  switch (part.group) {
    case "settle":
      return settleOf(part);
    case "archive":
      return archiveOf(part);
    case "limits":
      return limitsOf(part);
    case "compaction":
      return resolveAccountCompactionRules(part, undefined);
  }
}

export function connectThreadSettingsPatch(
  parts: readonly ConnectThreadSettingsPart[],
): Partial<ConnectThreadSettings> {
  return parts.reduce<Partial<ConnectThreadSettings>>(
    (patch, part) => ({ ...patch, ...fieldsOf(part) }),
    {},
  );
}

/** A signature binds the accepted list, revision, group and its normalized
 * values. Updating one group never requires re-signing a different one. */
export function connectThreadSettingsText(
  circleId: string,
  revision: number,
  settings: ConnectThreadSettingsPart,
): string {
  return [
    "octant/connect-thread-settings/v2",
    circleId,
    revision,
    settings.group,
    JSON.stringify(fieldsOf(settings)),
  ].join("|");
}

/** Keep older peers' signed payloads intact, but only ask the person to
 * reconcile switches they can see and change on this computer. */
function comparableSettings(settings: ConnectThreadSettings | ReturnType<typeof fieldsOf>) {
  if (!("threadSettleRules" in settings)) return settings;
  const {
    whenMarkedDone: _done,
    whenFinishedReport: _report,
    ...active
  } = settings.threadSettleRules;
  return { ...settings, threadSettleRules: active };
}

export function sameConnectThreadSettings(left: LocalRules, right: LocalRules): boolean {
  return (
    JSON.stringify(comparableSettings(connectThreadSettingsOf(left))) ===
    JSON.stringify(comparableSettings(connectThreadSettingsOf(right)))
  );
}

export function sameThreadSettingsPart(
  a: ConnectThreadSettingsPart,
  b: ConnectThreadSettingsPart,
): boolean {
  return (
    a.group === b.group &&
    JSON.stringify(comparableSettings(fieldsOf(a))) ===
      JSON.stringify(comparableSettings(fieldsOf(b)))
  );
}

export type ConnectThreadSettingsStep = "stop" | "nothing" | "send" | "ask" | "take";

export interface ThreadSettingsVersion {
  readonly revision: number;
  readonly settings: ConnectThreadSettingsPart;
}

/** A group is independent of both unselected values and edits to other
 * groups. A change to archive timing cannot settle a conflict about limits. */
export function decideConnectThreadSettingsStep(input: {
  readonly mine: ConnectThreadSettingsPart;
  readonly synced: ThreadSettingsVersion | undefined;
  readonly theirs: ThreadSettingsVersion | undefined;
}): ConnectThreadSettingsStep {
  const { mine, synced, theirs } = input;
  if (theirs === undefined) return synced === undefined ? "send" : "stop";
  const { settings, revision } = theirs;
  if (sameThreadSettingsPart(mine, settings)) {
    return synced?.revision === revision && sameThreadSettingsPart(mine, synced.settings)
      ? "nothing"
      : "take";
  }
  if (synced === undefined || revision < synced.revision) return "ask";
  if (revision === synced.revision) {
    // Restoring a backup can give different values the same revision.
    return sameThreadSettingsPart(settings, synced.settings) ? "send" : "ask";
  }
  return sameThreadSettingsPart(mine, synced.settings) ? "take" : "ask";
}

// Room on a carried connection.

/**
 * One direction's sending side: how much may still go before the other end
 * says it took some. Neither a WebSocket in an app nor the one in Connect can
 * hold a sender back, so the ends do it themselves and a slow phone never
 * makes a computer or Connect hold more than one window.
 */
export class ConnectSendWindow {
  #room = CONNECT_CARRY_WINDOW_BYTES;

  get room(): number {
    return this.#room;
  }

  spend(bytes: number): void {
    this.#room -= bytes;
  }

  /** False when the other end claims more than was on the way: it does not keep to the rule. */
  returned(bytes: number): boolean {
    if (bytes > CONNECT_CARRY_WINDOW_BYTES - this.#room) return false;
    this.#room += bytes;
    return true;
  }
}

/** The receiving side: what has arrived and not been answered for, and when to answer. */
export class ConnectReceiveWindow {
  #held = 0;
  #owed = 0;

  /** False when more arrived than the window allows. */
  arrived(bytes: number): boolean {
    this.#held += bytes;
    return this.#held + this.#owed <= CONNECT_CARRY_WINDOW_BYTES;
  }

  /** Bytes the reader consumed; answers how many to return now, or 0 to wait for more. */
  consumed(bytes: number): number {
    this.#held -= bytes;
    this.#owed += bytes;
    if (this.#owed < CONNECT_CARRY_WINDOW_BYTES / 4) return 0;
    const owed = this.#owed;
    this.#owed = 0;
    return owed;
  }
}
