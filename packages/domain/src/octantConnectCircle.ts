// Pure rules of the circle: the list of a person's own computers and devices
// that their computers sign and Octant Connect only keeps. The texts each key
// signs, how a list is checked and one list meets another, who may put another
// in its place, and how the short code a new device shows is made. Hashing and
// signing happen where the keys are; docs/design/octant-connect.md, "Accept
// once", owns the rules.

import type { UtcTimestamp } from "@octant/contracts/events";
import { CONNECT_CODES_SHOWN } from "@octant/contracts/octant-connect";
import {
  CONNECT_CIRCLE_MAX_ACCEPTED,
  CONNECT_INTRODUCTION_WINDOW_MS,
  CONNECT_JOIN_LIFETIME_MS,
  type ConnectCircleEntry,
  type ConnectCircleMember,
  type ConnectIntroduction,
  type ConnectJoin,
  type ConnectJoinAnswer,
} from "@octant/contracts/octant-connect-circle";

type Awaitable<A> = A | Promise<A>;

/** The two things only a platform can do. A malformed key or signature is a no, never a throw. */
export interface ConnectCircleCrypto {
  /** SHA-256 of the text's UTF-8 bytes, or of a public key's DER bytes, as lowercase hex. */
  readonly digest: (
    input: { readonly text: string } | { readonly key: string },
  ) => Awaitable<string>;
  readonly holds: (input: {
    readonly payload: string;
    readonly signature: string;
    readonly publicKey: string;
  }) => Awaitable<boolean>;
}

type Unsigned<E> = E extends unknown ? Omit<E, "signature"> : never;
export type UnsignedConnectCircleEntry = Unsigned<ConnectCircleEntry>;

export interface ConnectCircle {
  /** What names it: the first entry's own digest. */
  readonly id: string;
  readonly entries: ReadonlyArray<ConnectCircleEntry>;
  /** Each entry's digest, in order. */
  readonly digests: ReadonlyArray<string>;
  /** Who is in now, by key fingerprint. */
  readonly members: ReadonlyMap<string, ConnectCircleMember>;
}

const FIRST = "0".repeat(64);

const memberText = (member: ConnectCircleMember): string =>
  [member.role, member.role === "computer" ? member.hostId : "-", member.publicKey].join("|");

/** The text its signer signs for one entry. */
export function connectCircleEntryText(entry: UnsignedConnectCircleEntry): string {
  return [
    "octant/connect-circle/v1",
    entry.previous,
    entry.kind,
    entry.by,
    entry.at,
    entry.kind === "remove" ? entry.member : memberText(entry.member),
  ].join("|");
}

/** The next entry on a circle, or the first of a new one, to be signed. */
export function nextConnectCircleEntry(input: {
  readonly circle: Pick<ConnectCircle, "digests"> | undefined;
  readonly by: string;
  readonly change:
    | { readonly kind: "start" | "accept"; readonly member: ConnectCircleMember }
    | { readonly kind: "remove"; readonly member: string };
  readonly at: UtcTimestamp;
}): UnsignedConnectCircleEntry {
  const { at, by, change, circle } = input;
  return { ...change, previous: circle?.digests.at(-1) ?? FIRST, by, at };
}

/**
 * Checks a whole list and answers who is in it, or nothing when any entry
 * does not hold. Each entry names the one before it, and is signed by a
 * computer that was in at that point, so nobody can add to, reorder or leave
 * out a part of a list; a service can only hold back its end. A device signs
 * one thing: that it is out itself.
 */
export async function readConnectCircle(
  entries: ReadonlyArray<ConnectCircleEntry>,
  crypto: ConnectCircleCrypto,
): Promise<ConnectCircle | undefined> {
  if (entries.length === 0 || acceptedIn(entries) > CONNECT_CIRCLE_MAX_ACCEPTED) return undefined;
  const members = new Map<string, ConnectCircleMember>();
  const digests: string[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry.previous !== (digests.at(-1) ?? FIRST)) return undefined;
    if ((entry.kind === "start") !== (index === 0)) return undefined;
    let signer = members.get(entry.by);
    if (entry.kind === "remove") {
      if (!members.has(entry.member)) return undefined;
    } else {
      const fingerprint = await crypto.digest({ key: entry.member.publicKey });
      if (members.has(fingerprint)) return undefined;
      if (entry.kind === "start") {
        if (fingerprint !== entry.by) return undefined;
        signer = entry.member;
      }
      members.set(fingerprint, entry.member);
    }
    if (signer === undefined) return undefined;
    const leaves = entry.kind === "remove" && entry.member === entry.by;
    if (signer.role !== "computer" && !leaves) return undefined;
    const payload = connectCircleEntryText(entry);
    const { signature } = entry;
    if (!(await crypto.holds({ payload, signature, publicKey: signer.publicKey }))) {
      return undefined;
    }
    if (entry.kind === "remove") members.delete(entry.member);
    digests.push(await crypto.digest({ text: payload }));
  }
  return { id: digests[0] ?? FIRST, entries, digests, members };
}

/** Who is on a list that was checked when it was stored: the same reading, without the signatures. */
export function connectStoredMembers(
  entries: ReadonlyArray<ConnectCircleEntry>,
  digestKey: (publicKey: string) => string,
): ReadonlyMap<string, ConnectCircleMember> {
  const members = new Map<string, ConnectCircleMember>();
  for (const entry of entries) {
    if (entry.kind === "remove") members.delete(entry.member);
    else members.set(digestKey(entry.member.publicKey), entry.member);
  }
  return members;
}

const acceptedIn = (entries: ReadonlyArray<ConnectCircleEntry>): number =>
  entries.filter(({ kind }) => kind !== "remove").length;

/** Nobody more can be let in. Taking someone out always fits. */
export function connectCircleIsFull({ entries }: Pick<ConnectCircle, "entries">): boolean {
  return acceptedIn(entries) >= CONNECT_CIRCLE_MAX_ACCEPTED;
}

/** Whether the last one to take this member out was itself, as it signed out. */
export function connectMemberLeft(circle: Pick<ConnectCircle, "entries">, member: string): boolean {
  const last = circle.entries.findLast(
    (entry) => entry.kind === "remove" && entry.member === member,
  );
  return last?.by === member;
}

/** Where a member was last let in: one that was taken out and accepted again counts from the second time. */
const lastAccepted = ({ entries }: Pick<ConnectCircle, "entries">, publicKey: string): number =>
  entries.findLastIndex((entry) => entry.kind !== "remove" && entry.member.publicKey === publicKey);

/** When a member was let in, and whose key signed it; the first computer signed itself. */
export function connectAcceptance(
  circle: Pick<ConnectCircle, "entries">,
  publicKey: string,
): { readonly at: UtcTimestamp; readonly by: string } | undefined {
  const entry = circle.entries[lastAccepted(circle, publicKey)];
  return entry === undefined ? undefined : { at: entry.at, by: entry.by };
}

/**
 * Whether `later` was let in after `earlier` was, by the last time each was.
 * The order on the list says it, since the times are what each signer's clock
 * said. Never so for a key that was not let in at all.
 */
export function connectCameAfter(
  circle: Pick<ConnectCircle, "entries">,
  later: string,
  earlier: string,
): boolean {
  const before = lastAccepted(circle, earlier);
  return before >= 0 && lastAccepted(circle, later) > before;
}

/**
 * What a computer may still read of a circle it was in: all of it while it is
 * in, and up to its own removal after that. Undefined when it never was.
 */
export function connectCircleUntil(
  entries: ReadonlyArray<ConnectCircleEntry>,
  computer: { readonly publicKey: string; readonly fingerprint: string },
): ReadonlyArray<ConnectCircleEntry> | undefined {
  const added = entries.findLastIndex(
    (entry) =>
      entry.kind !== "remove" &&
      entry.member.role === "computer" &&
      entry.member.publicKey === computer.publicKey,
  );
  if (added < 0) return undefined;
  const removed = entries.findIndex(
    (entry, index) =>
      index > added && entry.kind === "remove" && entry.member === computer.fingerprint,
  );
  return removed < 0 ? entries : entries.slice(0, removed + 1);
}

/** The text a computer's identity key signs, for one sign-in, to show the identity is its own. */
export function connectComputerClaimText(input: {
  /** Of the Connect key the sign-in was made with. */
  readonly connectKeyFingerprint: string;
  readonly member: ConnectCircleMember;
}): string {
  return ["octant/connect-computer/v1", input.connectKeyFingerprint, memberText(input.member)].join(
    "|",
  );
}

/** The text its identity key signs to read, once its sign-in ended, the circle it was in. */
export function connectCircleLastText(input: {
  readonly address: string;
  readonly circleId: string;
  readonly at: number;
}): string {
  return ["octant/connect-circle-last/v1", input.address, input.circleId, String(input.at)].join(
    "|",
  );
}

/**
 * How another copy of the circle stands to the one held here. `differs` is
 * another circle, or one where the two part ways: it is never taken over the
 * held one without the person.
 */
export function compareConnectCircles(
  held: Pick<ConnectCircle, "digests">,
  other: Pick<ConnectCircle, "digests">,
): "same" | "newer" | "older" | "differs" {
  const shared = Math.min(held.digests.length, other.digests.length);
  // Each digest covers all before it.
  if (shared === 0 || held.digests[shared - 1] !== other.digests[shared - 1]) return "differs";
  if (held.digests.length === other.digests.length) return "same";
  return other.digests.length > held.digests.length ? "newer" : "older";
}

const computerKeys = (members: ReadonlyMap<string, ConnectCircleMember>): ReadonlyArray<string> =>
  [...members].flatMap(([key, { role }]) => (role === "computer" ? [key] : []));

/** A circle without a computer has nobody to accept anyone, so the next computer starts another. */
export function connectCircleIsLive(circle: ConnectCircle | undefined): circle is ConnectCircle {
  return circle !== undefined && computerKeys(circle.members).length > 0;
}

/** `no-list`: no computer is on it, so there is nobody to wait for. */
export type ConnectListStanding = "no-list" | "in" | "waiting";

/** How a sign-in stands to the list, by the key it has shown to be its own. */
export function connectListStanding(
  members: ReadonlyMap<string, ConnectCircleMember>,
  memberKey: string | undefined,
): ConnectListStanding {
  if (computerKeys(members).length === 0) return "no-list";
  return memberKey !== undefined && members.has(memberKey) ? "in" : "waiting";
}

/**
 * Whether a sign-in may put another list in place of the one stored. Someone in
 * the person's mail can sign in, so while a listed computer is still signed in
 * that takes a passkey or the server's own code.
 */
export function connectMayStartOver(input: {
  /** The list stored now, and when it was last written; undefined when there is none. */
  readonly stored:
    | { readonly members: ReadonlyMap<string, ConnectCircleMember>; readonly at: number }
    | undefined;
  /** The asker's own proven key, and when it signed in. */
  readonly own: string;
  readonly signedInAt: number;
  /** The proven keys of every live sign-in on the account. */
  readonly signedIn: ReadonlySet<string>;
  /** It signed in with a passkey or the server's code a short while ago. */
  readonly proven: boolean;
}): boolean {
  const { own, proven, signedIn, signedInAt, stored } = input;
  if (proven || stored === undefined) return true;
  const computers = computerKeys(stored.members);
  // A sign-in parked before everyone was signed out must not take over what is left.
  if (computers.length === 0) return signedInAt >= stored.at;
  return !computers.some((key) => key !== own && signedIn.has(key));
}

/**
 * What is stored when a list the service has had is put up again. Someone with
 * a computer's stolen key could otherwise bring it back, longer by one, and a
 * computer that was away would take that for its own list. So one that ended
 * stays ended, whoever asks. An earlier one needs the person, and so do two
 * copies that part ways, as after a restored backup. The longer copy counts,
 * so nobody who was taken off comes back: for a computer that was, it has ended.
 */
export function connectListPutUpAgain<C extends Pick<ConnectCircle, "digests" | "members">>(input: {
  /** The last the service had of it. */
  readonly last: C;
  /** Another list stands in its place now. */
  readonly earlier: boolean;
  /** Everyone was signed out since, by a computer that was on it. */
  readonly closed: boolean;
  readonly put: C;
  /** The asker's own key, which has to be a computer there still. */
  readonly own: string;
  readonly proven: boolean;
}): C | "ended" | "not-allowed" {
  const { closed, earlier, last, own, proven, put } = input;
  if (closed || computerKeys(last.members).length === 0) return "ended";
  const stands = compareConnectCircles(last, put);
  const partsWays = stands === "differs";
  if (!proven && (earlier || partsWays)) return "not-allowed";
  const list = stands === "older" ? last : put;
  const isOn = ({ members }: Pick<C, "members">) => members.get(own)?.role === "computer";
  // One that was taken off could go on from a copy made before that.
  return isOn(list) && (!partsWays || isOn(last)) ? list : "ended";
}

/**
 * The computers of a circle, by host id and identity fingerprint, as a device
 * looks them up. A host has one identity at a time, so of two the one accepted
 * last is it.
 */
export function connectCircleComputers(
  circle: ConnectCircle,
): ReadonlyArray<{ readonly hostId: string; readonly fingerprint: string; readonly key: string }> {
  const computers = [...circle.members].flatMap(([fingerprint, member]) =>
    member.role === "computer"
      ? [{ hostId: String(member.hostId), fingerprint, key: member.publicKey }]
      : [],
  );
  return [...new Map(computers.map((computer) => [computer.hostId, computer])).values()];
}

// Asking to be accepted.
//
// The newcomer commits to its random half first, a computer answers with its
// own, and only then does the newcomer show what it committed to. The code is
// made from both, so a service in the middle that swaps a key cannot try first.
// It gets as many chances in a hundred million as there are answers it may
// choose among: see `CONNECT_CODES_SHOWN`.

/** What a newcomer hides in its commitment. */
export function connectJoinCommitmentText(input: {
  readonly member: ConnectCircleMember;
  readonly nonce: string;
}): string {
  return ["octant/connect-join/v1", memberText(input.member), input.nonce].join("|");
}

/** The text a computer signs under its random half: good for this one request. */
export function connectJoinAnswerText(input: {
  readonly circleId: string;
  readonly join: Pick<ConnectJoin, "joinId" | "commitment" | "member">;
  readonly answer: Omit<ConnectJoinAnswer, "signature">;
}): string {
  const { answer, circleId, join } = input;
  return [
    "octant/connect-join-answer/v1",
    circleId,
    join.joinId,
    join.commitment,
    memberText(join.member),
    answer.by,
    answer.random,
    answer.at,
  ].join("|");
}

/**
 * Eight digits, the same on both sides only when both saw the same keys and
 * circle. The first version had six. It has another name, so that an app that
 * knows only six never finds a match for part of eight.
 */
export async function connectJoinCode(
  input: {
    readonly circleId: string;
    readonly member: ConnectCircleMember;
    readonly nonce: string;
    readonly random: string;
  },
  crypto: Pick<ConnectCircleCrypto, "digest">,
): Promise<string> {
  const text = [
    "octant/connect-join-code/v2",
    input.circleId,
    memberText(input.member),
    input.nonce,
    input.random,
  ].join("|");
  // Forty-eight bits, so no code is likelier than another by more than one in two million.
  const value = Number.parseInt((await crypto.digest({ text })).slice(0, 12), 16) % 100_000_000;
  return String(value)
    .padStart(8, "0")
    .replace(/^(....)/, "$1 ");
}

const isFresh = (at: string, now: number, lifetime: number): boolean =>
  Math.abs(now - Date.parse(at)) <= lifetime;

export function connectJoinIsOpen(askedAt: string, now: number): boolean {
  return isFresh(askedAt, now, CONNECT_JOIN_LIFETIME_MS);
}

/**
 * The times to keep once one more code is shown, or nothing when it must wait.
 * A time ahead of the clock counts, so setting the clock back gives no more.
 */
export function nextConnectCodesShown(
  shown: ReadonlyArray<number>,
  now: number,
): ReadonlyArray<number> | undefined {
  const recent = shown.filter((at) => now - at < CONNECT_JOIN_LIFETIME_MS);
  return recent.length >= CONNECT_CODES_SHOWN ? undefined : [...recent, now];
}

export type ConnectJoinReading =
  /** No computer of this circle has answered it, so this one does. */
  | { readonly status: "unanswered" }
  /** Answered; the newcomer has not shown its half yet. */
  | { readonly status: "answered" }
  | { readonly status: "asks"; readonly code: string }
  /** It does not hold, or its member is in already. */
  | { readonly status: "void" };

/** What a computer in the circle makes of a request Connect passed on. */
export async function readConnectJoin(
  input: { readonly circle: ConnectCircle; readonly join: ConnectJoin; readonly now: number },
  crypto: ConnectCircleCrypto,
): Promise<ConnectJoinReading> {
  const { circle, join, now } = input;
  if (circle.members.has(await crypto.digest({ key: join.member.publicKey }))) {
    return { status: "void" };
  }
  const { answer, nonce } = join;
  if (answer === undefined) return { status: "unanswered" };
  const signer = circle.members.get(answer.by);
  // An old answer could have been collected to try codes against, so its age counts.
  if (signer?.role !== "computer" || !isFresh(answer.at, now, CONNECT_JOIN_LIFETIME_MS)) {
    return { status: "void" };
  }
  const payload = connectJoinAnswerText({ circleId: circle.id, join, answer });
  const { signature } = answer;
  if (!(await crypto.holds({ payload, signature, publicKey: signer.publicKey }))) {
    return { status: "void" };
  }
  if (nonce === undefined) return { status: "answered" };
  const committed = await crypto.digest({
    text: connectJoinCommitmentText({ member: join.member, nonce }),
  });
  if (committed !== join.commitment) return { status: "void" };
  const { member } = join;
  const code = await connectJoinCode(
    { circleId: circle.id, member, nonce, random: answer.random },
    crypto,
  );
  return { status: "asks", code };
}

// Adding a computer on an accepted device.

/** The text an accepted device signs to ask one computer to add it. */
export function connectIntroductionText(
  introduction: Omit<ConnectIntroduction, "signature">,
): string {
  return [
    "octant/connect-introduction/v1",
    introduction.hostId,
    introduction.circleId,
    introduction.by,
    introduction.devicePublicKey,
    introduction.platform,
    introduction.sealTo,
    String(introduction.at),
    // Last, since a name may hold the separator.
    introduction.name,
  ].join("|");
}

export function connectIntroductionIsTimely(at: number, now: number): boolean {
  return Math.abs(now - at) <= CONNECT_INTRODUCTION_WINDOW_MS;
}

/** What the answer's key is derived for, and what the computer signs beside the sealed text. */
export function connectSealContext(requestDigest: string): string {
  return `octant/connect-introduced/v1|${requestDigest}`;
}

export function connectSealedText(input: {
  readonly requestDigest: string;
  readonly sealedBy: string;
  readonly sealed: string;
}): string {
  return [connectSealContext(input.requestDigest), input.sealedBy, input.sealed].join("|");
}
