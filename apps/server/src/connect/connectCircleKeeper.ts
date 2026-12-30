// This computer's own copy of the circle, and its part in it: starting one,
// asking to be let in, answering who asks, and signing what its person
// decides. What Connect passes on is checked here each time; it can hold
// something back and change nothing. Rules: docs/design/octant-connect.md,
// "Accept once". Every call runs on the host service's own turn, so no two
// act on the circle at once.

import { createHash, randomBytes } from "node:crypto";
import type {
  ConnectEntryId,
  ConnectHostAsking,
  ConnectHostRefusalKind,
  ConnectHostStanding,
  ConnectName,
  StableHostId,
} from "@octant/contracts";
import { decodeUtcTimestamp, type UtcTimestamp } from "@octant/contracts";
import {
  CONNECT_CIRCLE_MAX_ENTRIES,
  CONNECT_CIRCLE_ROUTES,
  decodeConnectCircleState,
  type ConnectCircleEntry,
  type ConnectCircleLast,
  type ConnectCircleLastRequest,
  type ConnectCircleMember,
  type ConnectCircleState,
  type ConnectCircleWrite,
  type ConnectComputerClaim,
  type ConnectJoin,
  type ConnectJoinAnswer,
  type ConnectJoinStep,
} from "@octant/contracts/octant-connect-circle";
import {
  compareConnectCircles,
  connectCircleEntryText,
  connectCircleIsFull,
  connectCircleIsLive,
  connectCircleLastText,
  connectComputerClaimText,
  connectJoinAnswerText,
  connectJoinCode,
  connectJoinCommitmentText,
  connectJoinIsOpen,
  connectNameBeforeAccepted,
  nextConnectCircleEntry,
  nextConnectCodesShown,
  readConnectCircle,
  readConnectJoin,
  type ConnectCircle,
  type ConnectCircleCrypto,
  type ConnectReply,
} from "@octant/domain";
import { publicKeyFingerprint, verifySignature } from "../hub/hubCrypto";
import type { ConnectHostOther, ConnectHostState } from "./connectState";

/** The key this computer is known by, to paired devices and in the circle. */
export interface ConnectComputerIdentity {
  readonly hostId: StableHostId;
  readonly identityFingerprint: string;
  /** DER SubjectPublicKeyInfo, base64url. */
  readonly publicKey: string;
  readonly sign: (payload: string) => string;
}

/** What it keeps between runs; a change names only what it changes. */
export type ConnectCircleKept = Partial<
  Pick<ConnectHostState, "circle" | "joining" | "shown" | "other" | "matched">
>;

export interface ConnectCircleKeeperOptions {
  readonly identity: () => ConnectComputerIdentity;
  readonly entryId: () => ConnectEntryId | undefined;
  /** Of the Connect key this sign-in was made with; undefined while it cannot be read. */
  readonly connectKeyFingerprint: () => Promise<string | undefined>;
  /** Signed with this computer's Connect key. */
  readonly ask: (request: {
    readonly method: "GET" | "POST" | "PUT";
    readonly path: string;
    readonly body?: unknown;
    readonly decode: (value: unknown) => ConnectCircleState;
  }) => Promise<ConnectReply<ConnectCircleState>>;
  /**
   * Where this computer is signed in, or was until that ended, and how it asks
   * there about the list it held: its identity key signs, so no sign-in is needed.
   */
  readonly last: () =>
    | {
        readonly address: string;
        readonly ask: (body: ConnectCircleLastRequest) => Promise<ConnectReply<ConnectCircleLast>>;
      }
    | undefined;
  readonly kept: () => ConnectCircleKept;
  readonly keep: (change: ConnectCircleKept) => void;
  /** Who is in changed, by a list that goes on from the one this computer held. */
  readonly changed: (circle: ConnectCircle) => void;
  /**
   * Another of the person's computers signed this one out of the circle. Its
   * sign-in ends with it, unless it is one the person just made.
   */
  readonly takenOut: (input: { readonly endsSignIn: boolean }) => Promise<void>;
  readonly now: () => number;
}

type Refusal = ConnectHostRefusalKind | undefined;
type SendCircle = (
  write: ConnectCircleWrite,
) => Promise<{ readonly status: "refused"; readonly kind: ConnectHostRefusalKind } | undefined>;
type Change = Parameters<typeof nextConnectCircleEntry>[0]["change"];
type Request =
  | { readonly method: "GET"; readonly path: string }
  | {
      readonly method: "POST" | "PUT";
      readonly path: string;
      readonly body: ConnectCircleWrite | ConnectJoinStep | ConnectComputerClaim;
    };
/** The code is for this computer alone to compare: whoever shows it here would tell it to a stranger. */
interface Asking {
  readonly shown: ConnectHostAsking;
  readonly code: string;
  readonly member: ConnectCircleMember;
  /** When one of the person's computers signed its half, which the code is good from. */
  readonly answeredAt: string;
}
interface Answered {
  readonly at: number;
  readonly key: string;
  /** Until the service has it. The same one is sent again, since another is one more try at a code. */
  readonly answer?: ConnectJoinAnswer;
}
export type ConnectAccepted =
  | { readonly refusal: ConnectHostRefusalKind }
  | { readonly accepted: Pick<ConnectHostAsking, "name" | "computer"> };

/** Each answer is one try at a code for a service that lies, so there are few of them. */
const ANSWERS = 10;
/** And fewer still to one key, which would otherwise use up what the person's own devices need. */
const ANSWERS_TO_ONE_KEY = 5;
const ANSWERS_PER_MS = 10 * 60_000;
/** Somebody who types what they were told, or a program that guesses, soon gets no further. */
const WRONG_CODES = 5;
const WRONG_CODES_PER_MS = 10 * 60_000;
/** A list that is refused for good, whoever this computer's person is. */
const NOT_TAKEN: ReadonlySet<ConnectHostRefusalKind> = new Set(["not-found", "not-allowed"]);
/** What was asked may have been done all the same. */
const NO_ANSWER: ReadonlySet<ConnectHostRefusalKind> = new Set([
  "unreachable",
  "unavailable",
  "not-connect",
]);
/** More than any honest exchange takes. A service that keeps changing its answer gets no further. */
const ASKS_A_TURN = 12;

export const connectCircleCrypto: ConnectCircleCrypto = {
  digest: (input) =>
    "text" in input
      ? createHash("sha256").update(input.text).digest("hex")
      : publicKeyFingerprint(input.key),
  holds: verifySignature,
};

/** The list as Connect has it, and the newest one that goes on from what is held here. */
export async function readNewestCircle(
  held: ConnectCircle,
  entries: ReadonlyArray<ConnectCircleEntry>,
): Promise<{ readonly theirs: ConnectCircle | undefined; readonly newest: ConnectCircle }> {
  const theirs = await readConnectCircle(entries, connectCircleCrypto);
  const goesOn = theirs !== undefined && compareConnectCircles(held, theirs) === "newer";
  return { theirs, newest: goesOn ? theirs : held };
}

const random = () => randomBytes(32).toString("base64url");

export class ConnectCircleKeeper {
  readonly #options: ConnectCircleKeeperOptions;
  /** The kept entries, read once. */
  #read: { readonly entries: ReadonlyArray<ConnectCircleEntry>; circle: ConnectCircle } | undefined;
  /** What Connect said last, whether or not this computer is in. */
  #theirs: ConnectCircle | undefined;
  #members: ConnectCircleState["members"] = [];
  /** The entry Connect was shown this computer's identity for. */
  #shownFor: ConnectEntryId | undefined;
  /** The person signed in a moment ago, so a removal from before says nothing about it. */
  #justSignedIn = false;
  #asking: ReadonlyArray<Asking> = [];
  /** Who asked here and was let in since, on any computer, while the code is good. */
  #letIn: ReadonlyArray<Asking> = [];
  #service: "unknown" | "keeps-circles" | "older" = "unknown";
  #standing: ConnectHostStanding = { kind: "unknown" };
  /** By request: when it was answered, and for which key. */
  readonly #answered = new Map<string, Answered>();
  /** Somebody asks and has no answer yet, since this computer gives only so many. */
  #leftOut = false;
  /** The other list for which the service said that it knows nothing of the one held here. */
  #nothingLastFor: string | undefined;
  /** The list this computer last tried to begin. It may stand though the answer was lost. */
  #began: string | undefined;
  /** When a code that fits nobody was typed. A right one, or signing in again, takes none away. */
  #wrong: ReadonlyArray<number> = [];
  #asks = 0;

  constructor(options: ConnectCircleKeeperOptions) {
    this.#options = options;
  }

  get standing(): ConnectHostStanding {
    return this.#standing;
  }

  get asking(): ReadonlyArray<ConnectHostAsking> {
    return this.#asking.map(({ shown }) => shown);
  }

  /** Whether somebody who asks may yet get an answer from here. Connect does not say when to look. */
  get owesAnswer(): boolean {
    return this.#leftOut || [...this.#answered.values()].some(({ answer }) => answer !== undefined);
  }

  /** Whether the service keeps circles at all; an older one has never heard of them. */
  get service(): "unknown" | "keeps-circles" | "older" {
    return this.#service;
  }

  /** The key each entry on the account signs the circle with, as Connect was shown them. */
  get members(): ReadonlyMap<ConnectEntryId, string> {
    return new Map(this.#members.map(({ entryId, key }) => [entryId, key]));
  }

  /** Forgets what was heard, not what is kept: another sign-in begins, or this one ended. */
  reset(options: { readonly justSignedIn?: true } = {}): void {
    this.#justSignedIn = options.justSignedIn === true;
    if (this.#justSignedIn) this.#options.keep({ shown: undefined });
    this.#read = undefined;
    this.#theirs = undefined;
    this.#members = [];
    this.#shownFor = undefined;
    this.#asking = [];
    this.#leftOut = false;
    this.#nothingLastFor = undefined;
    this.#service = "unknown";
    this.#standing = { kind: "unknown" };
  }

  /** The circle this computer is in, by its own copy; undefined while it is in none. */
  async held(): Promise<ConnectCircle | undefined> {
    const entries = this.#options.kept().circle;
    if (entries === undefined) return undefined;
    if (this.#read?.entries !== entries) {
      const circle = await readConnectCircle(entries, connectCircleCrypto);
      if (circle === undefined) return undefined;
      this.#read = { entries, circle };
    }
    return this.#read.circle;
  }

  /** Reads what Connect has and does this computer's part. */
  async sync(): Promise<Refusal> {
    this.#asks = 0;
    return await this.#look();
  }

  /**
   * Lets in the one request whose screen shows this code. The code alone says
   * which: the person reads it off the new device, and no list here shows it.
   */
  async accept(code: string): Promise<ConnectAccepted> {
    this.#asks = 0;
    const now = this.#options.now();
    this.#wrong = this.#wrong.filter((at) => now - at < WRONG_CODES_PER_MS);
    if (this.#wrong.length >= WRONG_CODES) return { refusal: "too-many" };
    let asks = this.#asksWith(code);
    let unread: Refusal;
    if (asks.length === 0) {
      // It may have shown its half a moment ago.
      unread = await this.#look();
      if (unread === undefined && this.#standing.kind !== "in") return { refusal: "not-allowed" };
      asks = this.#asksWith(code);
    }
    const asked = asks[0] ?? this.#asksWith(code, this.#letIn)[0];
    if (asked === undefined || asks.length > 1) {
      // Counted though the service did not answer, so holding that back gives no more tries.
      this.#wrong = [...this.#wrong, now];
      return { refusal: unread ?? "wrong-code" };
    }
    const { joinId } = asked.shown;
    const key = publicKeyFingerprint(asked.member.publicKey);
    for (let turn = 0; ; turn += 1) {
      const held = await this.held();
      // Let in before, on another computer just now, or here by a write whose answer was lost.
      if (held?.members.has(key) === true) return this.#letItIn(held, asked);
      const asking = this.#asksWith(code).find(({ shown }) => shown.joinId === joinId);
      if (asking === undefined) return { refusal: "not-found" };
      if (held !== undefined && connectCircleIsFull(held)) return { refusal: "list-full" };
      const refusal = await this.#sign([{ kind: "accept", member: asking.member }]);
      // What is done after it was written may fail by itself; being on the list is what counts.
      const after = await this.held();
      if (after?.members.has(key) === true) return this.#letItIn(after, asked);
      // Another computer may have signed something in between; then once more, on top of it.
      if (refusal !== "circle-changed" || turn > 0) return { refusal: refusal ?? "circle-changed" };
      await this.#look();
    }
  }

  #letItIn(circle: ConnectCircle, { member, shown }: Asking): ConnectAccepted {
    if (member.role === "computer") {
      this.#match(circle.digests[acceptedAt(circle, publicKeyFingerprint(member.publicKey))]);
    }
    return { accepted: { name: shown.name, computer: shown.computer } };
  }

  /** Its person matched the digits of the computer that this entry let in. */
  #match(entry: string | undefined): void {
    const matched = this.#options.kept().matched ?? [];
    if (entry === undefined || matched.includes(entry)) return;
    this.#options.keep({ matched: [...matched, entry].slice(-CONNECT_CIRCLE_MAX_ENTRIES) });
  }

  #asksWith(code: string, among = this.#asking): ReadonlyArray<Asking> {
    const now = this.#options.now();
    return among.filter((each) => each.code === code && connectJoinIsOpen(each.answeredAt, now));
  }

  async decline(joinId: string): Promise<Refusal> {
    this.#asks = 0;
    const asking = this.#asking.find(({ shown }) => String(shown.joinId) === joinId);
    if (asking === undefined) return "not-found";
    return await this.#step({ kind: "decline", joinId: asking.shown.joinId });
  }

  /** Takes one out by its key's fingerprint; nothing to do when it is not in. */
  async remove(member: string): Promise<Refusal> {
    this.#asks = 0;
    let refusal: Refusal;
    for (let turn = 0; turn < 2; turn += 1) {
      if ((await this.held())?.members.has(member) !== true) return undefined;
      refusal = await this.#sign([{ kind: "remove", member }]);
      if (refusal !== "circle-changed") return refusal;
      await this.#look();
    }
    return refusal;
  }

  /**
   * Takes everyone out, this computer last, in one write. A computer may read
   * no further than its own removal, so the devices go before any of them.
   * `send` hands it over with something else that ends there at the same time.
   */
  async removeEveryone(send?: SendCircle): Promise<Refusal> {
    this.#asks = 0;
    const own = this.#options.identity().identityFingerprint;
    let refusal: Refusal;
    for (let turn = 0; turn < 2; turn += 1) {
      const circle = await this.held();
      if (circle === undefined) return undefined;
      const place = (member: string): number =>
        member === own ? 2 : circle.members.get(member)?.role === "computer" ? 1 : 0;
      const out = [...circle.members.keys()].sort((one, other) => place(one) - place(other));
      refusal = await this.#sign(
        out.map((member) => ({ kind: "remove", member })),
        send,
      );
      if (refusal !== "circle-changed") return refusal;
      await this.#look();
    }
    return refusal;
  }

  /**
   * Once the sign-in ended, or another list stands in this one's place, asks
   * how the list stood when this computer was taken out, and takes off who was
   * taken out before it. A service that answers nothing, or something older,
   * changes nothing here.
   */
  async readLast(): Promise<"taken-out" | "not-there" | undefined> {
    const held = await this.held();
    const at = this.#options.last();
    if (held === undefined || at === undefined) return undefined;
    const { identityFingerprint, publicKey, sign } = this.#options.identity();
    const asked = { circleId: held.id, at: this.#options.now() };
    const signature = sign(connectCircleLastText({ ...asked, address: at.address }));
    const reply = await at.ask({ ...asked, publicKey, signature });
    if (reply.status === "refused") return reply.kind === "not-found" ? "not-there" : undefined;
    const last = await readConnectCircle(reply.value.entries, connectCircleCrypto);
    if (last === undefined || compareConnectCircles(held, last) !== "newer") return undefined;
    if (!last.members.has(identityFingerprint)) {
      await this.#leaveAfter(last, false);
      return "taken-out";
    }
    this.#options.keep({ circle: last.entries });
    this.#read = { entries: last.entries, circle: last };
    this.#options.changed(last);
    return undefined;
  }

  /** The person typed this code on the computer that accepted this one. */
  async confirm(code: string): Promise<Refusal> {
    const circle = this.#theirs;
    if (this.#standing.kind !== "confirm" || this.#standing.code !== code) return "not-found";
    if (circle === undefined) return "not-found";
    this.#hold(circle);
    // The computer that the person typed the digits on, as it was in then.
    const own = acceptedAt(circle, this.#options.identity().identityFingerprint);
    const by = circle.entries[own]?.by;
    if (by !== undefined) this.#match(circle.digests[acceptedAt(circle, by, own)]);
    return await this.sync();
  }

  /** Begins another circle with this computer alone; every other member asks again. */
  async startOver(): Promise<Refusal> {
    this.#asks = 0;
    const refusal = await this.#start(true);
    return refusal === "not-allowed" ? "needs-proof" : refusal;
  }

  /** Shows codes again after it stopped. */
  async askAgain(): Promise<Refusal> {
    if (this.#standing.kind === "stopped") this.#options.keep({ shown: undefined });
    return await this.sync();
  }

  /** Whether the person started the other list themselves. Their word is for that one list. */
  async answerReplaced(mine: boolean): Promise<Refusal> {
    const { other } = this.#options.kept();
    if (this.#standing.kind !== "replaced" || other === undefined) return "not-found";
    if (!mine) this.#began = undefined;
    this.#options.keep({ other: { ...other, answer: mine ? "move" : "keep" } });
    return await this.sync();
  }

  /** Puts the list this computer holds in place of the other one. */
  async putListBack(): Promise<Refusal> {
    this.#asks = 0;
    const held = await this.held();
    const { other } = this.#options.kept();
    if (held === undefined || other === undefined) return "not-found";
    const written = await this.#ask({
      method: "POST",
      path: CONNECT_CIRCLE_ROUTES.circle,
      body: { after: 0, entries: held.entries, startOver: true },
    });
    if (written.status === "refused") {
      if (written.kind !== "not-allowed" && written.kind !== "not-found") return written.kind;
      // Whoever was taken off a list may not put it back, and has none to put back.
      const isOut = (await this.readLast()) === "taken-out";
      if (!isOut && written.kind === "not-allowed") return "needs-proof";
      if (!isOut) this.#options.keep({ other: { ...other, ownEnded: true } });
      await this.#look();
      return "list-ended";
    }
    this.#hold(held);
    return await this.#follow(written);
  }

  /** Leaves as this computer signs out, so signing in again asks again; says when it is still in. */
  async leave(): Promise<Refusal> {
    this.#asks = 0;
    let refusal: Refusal;
    const member = this.#options.identity().identityFingerprint;
    // Another computer may have left a moment before; then once more, on top of it.
    for (let turn = 0; turn < 2; turn += 1) {
      // The one it holds is not there to write to while another stands in its place.
      const replaced = this.#options.kept().other !== undefined;
      const circle = (replaced ? undefined : await this.held()) ?? this.#theirs;
      refusal = undefined;
      if (circle?.members.has(member) !== true) break;
      refusal = await this.#push({ circle, changes: [{ kind: "remove", member }] });
      if (refusal !== "circle-changed") break;
      await this.#look();
    }
    this.#letGo();
    this.reset();
    return refusal;
  }

  async #look(): Promise<Refusal> {
    const reply = await this.#ask({ method: "GET", path: CONNECT_CIRCLE_ROUTES.circle });
    // Only a service without circles has nothing here, and one put back to an
    // earlier version is such a one, whatever it said before.
    if (reply.status === "refused" && reply.kind === "not-found") {
      this.#service = "older";
      this.#standing = { kind: "service-older" };
      this.#asking = [];
      return undefined;
    }
    return await this.#follow(reply);
  }

  /** Before anything else a sign-in asks, it shows whose computer it is; the answer is the circle. */
  async #ask(request: Request): Promise<ConnectReply<ConnectCircleState>> {
    const entryId = this.#options.entryId();
    if (this.#shownFor !== entryId) {
      const claim = await this.#claim();
      if (claim === undefined) return { status: "refused", kind: "no-key-storage" };
      const shown = await this.#send({
        method: "PUT",
        path: CONNECT_CIRCLE_ROUTES.computer,
        body: claim,
      });
      if (shown.status === "ok") this.#shownFor = entryId;
      if (shown.status === "refused" || request.method === "GET") return shown;
    }
    return await this.#send(request);
  }

  async #send(request: Request): Promise<ConnectReply<ConnectCircleState>> {
    this.#asks += 1;
    if (this.#asks > ASKS_A_TURN) return { status: "refused", kind: "circle-changed" };
    return await this.#options.ask({ ...request, decode: decodeConnectCircleState });
  }

  async #claim(): Promise<ConnectComputerClaim | undefined> {
    const connectKeyFingerprint = await this.#options.connectKeyFingerprint();
    if (connectKeyFingerprint === undefined) return undefined;
    const { hostId, publicKey, sign } = this.#options.identity();
    const member = { role: "computer", publicKey, hostId } as const;
    return { member, signature: sign(connectComputerClaimText({ connectKeyFingerprint, member })) };
  }

  async #follow(reply: ConnectReply<ConnectCircleState>): Promise<Refusal> {
    if (reply.status === "refused") return reply.kind;
    this.#service = "keeps-circles";
    const { entries, joins, members } = reply.value;
    const theirs = await readConnectCircle(entries, connectCircleCrypto);
    if (theirs === undefined && entries.length > 0) return "not-connect";
    this.#theirs = theirs;
    this.#members = members;
    const own = this.#options.identity().identityFingerprint;
    // Begun here, by a write whose answer was lost, so there is nothing to ask its person.
    if (theirs?.id === this.#began && theirs?.members.has(own) === true) this.#hold(theirs);
    const held = await this.held();
    const justSignedIn = this.#justSignedIn;
    this.#justSignedIn = false;
    if (held !== undefined) {
      const stands = theirs === undefined ? "older" : compareConnectCircles(held, theirs);
      if (theirs === undefined || stands === "older") {
        return await this.#putBack(held, theirs?.entries.length ?? 0);
      }
      if (stands === "differs") {
        // Taken off its own before the other one began, it has nothing to keep
        // and its person nothing to answer.
        const last = this.#nothingLastFor === theirs.id ? undefined : await this.readLast();
        if (last === "not-there") this.#nothingLastFor = theirs.id;
        if (last !== "taken-out" && !this.#mayFollow(theirs, held)) return undefined;
      } else if (theirs.members.has(own)) {
        if (stands === "newer") this.#hold(theirs);
        else this.#agree();
        return await this.#hear(joins);
      } else {
        await this.#leaveAfter(theirs, !justSignedIn);
        if (!justSignedIn) return "not-signed-in";
      }
    }
    this.#asking = [];
    if (connectCircleIsLive(theirs)) return await this.#join(theirs, joins);
    return await this.#startUnasked(theirs !== undefined);
  }

  /**
   * Whether the person said that this very list is theirs. Until then nothing
   * here is given up for it, and nobody asks.
   */
  #mayFollow(theirs: ConnectCircle, held: ConnectCircle): boolean {
    const kept = this.#options.kept().other;
    const other: ConnectHostOther = kept?.id === theirs.id ? kept : { id: theirs.id };
    if (other.answer === "move") return true;
    if (other !== kept) this.#options.keep({ other, joining: undefined });
    this.#asking = [];
    const ownEnded = other.ownEnded === true;
    this.#standing = {
      kind: "replaced",
      ...beganLater(theirs, held),
      kept: other.answer === "keep",
      ...(ownEnded ? { ownEnded } : {}),
    };
    return false;
  }

  /** The service has the list held here, so there is no other and nothing to be let in to. */
  #agree(): void {
    const { joining, other } = this.#options.kept();
    if (joining !== undefined || other !== undefined) {
      this.#options.keep({ joining: undefined, other: undefined });
    }
    this.#standing = { kind: "in" };
  }

  #letGo(): void {
    this.#options.keep({ circle: undefined, joining: undefined, other: undefined });
    this.#read = undefined;
  }

  /** Its own removal is signed by one of the person's computers: who left before it goes, then the rest. */
  async #leaveAfter(circle: ConnectCircle, endsSignIn: boolean): Promise<void> {
    this.#options.changed(circle);
    this.#letGo();
    if (endsSignIn) this.reset();
    await this.#options.takenOut({ endsSignIn });
  }

  /** A service restored from a backup is behind; what it lacks is signed and still here. */
  async #putBack(held: ConnectCircle, after: number): Promise<Refusal> {
    const written = await this.#ask({
      method: "POST",
      path: CONNECT_CIRCLE_ROUTES.circle,
      body: { after, entries: held.entries.slice(after) },
    });
    if (after === 0 && written.status === "refused" && NOT_TAKEN.has(written.kind)) {
      // No list stands there, and this one may not: it had ended, or a restored
      // service gave it to somebody else who came first.
      if ((await this.readLast()) === "taken-out") return await this.#look();
      this.#asking = [];
      this.#waits({ nobody: true });
      return undefined;
    }
    // Another of the person's computers may have been first.
    if (written.status === "refused" && written.kind !== "circle-changed") return written.kind;
    this.#agree();
    return undefined;
  }

  async #start(startOver: boolean): Promise<Refusal> {
    const { hostId, publicKey } = this.#options.identity();
    const refusal = await this.#push({
      changes: [{ kind: "start", member: { role: "computer", publicKey, hostId } }],
      ...(startOver ? { startOver: true } : {}),
    });
    // Another computer was first; the next look asks it.
    return refusal === "circle-changed" ? await this.#look() : refusal;
  }

  /**
   * Nobody is on the list to ask. Refused, it waits like any other until its
   * person starts over. So does one with a list of its own still, which a new
   * one would throw away.
   */
  async #startUnasked(startOver: boolean): Promise<Refusal> {
    if ((await this.held()) === undefined) {
      const refusal = await this.#start(startOver);
      if (refusal !== "not-allowed" && refusal !== "too-many") return refusal;
    }
    this.#waits({ nobody: true });
    return undefined;
  }

  #waits(how: { readonly code?: string; readonly nobody?: true } = {}): void {
    const { circle, other } = this.#options.kept();
    const ownList = circle !== undefined && other !== undefined && other.ownEnded !== true;
    this.#standing = { kind: "waiting", ...how, ...(ownList ? { ownList } : {}) };
  }

  async #sign(changes: ReadonlyArray<Change>, send?: SendCircle): Promise<Refusal> {
    const circle = await this.held();
    // Nothing can be added to a list while another stands in its place.
    if (circle === undefined || this.#options.kept().other !== undefined) return "not-allowed";
    return await this.#push({ circle, changes, ...(send === undefined ? {} : { send }) });
  }

  async #push(input: {
    readonly circle?: ConnectCircle;
    readonly changes: ReadonlyArray<Change>;
    readonly startOver?: true;
    readonly send?: SendCircle;
  }): Promise<Refusal> {
    const { changes, circle, send, startOver } = input;
    const { identityFingerprint, sign } = this.#options.identity();
    const at = decodeUtcTimestamp(new Date(this.#options.now()).toISOString());
    const digests = [...(circle?.digests ?? [])];
    const added: ConnectCircleEntry[] = [];
    for (const change of changes) {
      const next = nextConnectCircleEntry({
        circle: { digests },
        by: identityFingerprint,
        change,
        at,
      });
      const text = connectCircleEntryText(next);
      added.push({ ...next, signature: sign(text) } as ConnectCircleEntry);
      digests.push(await connectCircleCrypto.digest({ text }));
    }
    if (circle === undefined) this.#began = digests[0];
    const body: ConnectCircleWrite = {
      after: circle?.entries.length ?? 0,
      entries: added,
      ...(startOver === undefined ? {} : { startOver }),
    };
    const written =
      send === undefined
        ? await this.#ask({ method: "POST", path: CONNECT_CIRCLE_ROUTES.circle, body })
        : await send(body);
    if (written !== undefined && written.status === "refused") {
      // Refused, it was not begun: a service that shows it later as the one that stands is asked about.
      if (!NO_ANSWER.has(written.kind)) this.#began = undefined;
      return written.kind;
    }
    const read = await readConnectCircle(
      [...(circle?.entries ?? []), ...added],
      connectCircleCrypto,
    );
    if (read === undefined) return "invalid";
    if (!read.members.has(identityFingerprint)) {
      // Out by its own hand. A list it never held says nothing about its devices.
      if (circle === (await this.held())) this.#options.changed(read);
      return undefined;
    }
    this.#hold(read);
    return written === undefined ? undefined : await this.#follow(written);
  }

  async #step(step: ConnectJoinStep): Promise<Refusal> {
    return await this.#follow(
      await this.#ask({ method: "POST", path: CONNECT_CIRCLE_ROUTES.join, body: step }),
    );
  }

  #hold(circle: ConnectCircle): void {
    this.#options.keep({ circle: circle.entries, joining: undefined, other: undefined });
    this.#read = { entries: circle.entries, circle };
    this.#began = undefined;
    this.#standing = { kind: "in" };
    this.#options.changed(circle);
  }

  // Asking to be let in.

  async #join(theirs: ConnectCircle, joins: ReadonlyArray<ConnectJoin>): Promise<Refusal> {
    const { hostId, identityFingerprint, publicKey } = this.#options.identity();
    const member: ConnectCircleMember = { role: "computer", publicKey, hostId };
    const { joining } = this.#options.kept();
    const answered = joining?.answered?.circleId === theirs.id ? joining.answered : undefined;
    const code =
      joining === undefined || answered === undefined
        ? undefined
        : await connectJoinCode({ ...answered, member, nonce: joining.nonce }, connectCircleCrypto);
    if (theirs.members.has(identityFingerprint)) {
      if (code !== undefined) {
        this.#standing = { kind: "confirm", code };
        return undefined;
      }
      // It was in before it lost its own copy. Being on a list Connect shows
      // proves nothing, so it steps out and asks again.
      const others = [...theirs.members].some(
        ([key, { role }]) => role === "computer" && key !== identityFingerprint,
      );
      // Alone there it has nobody to ask, and stepping out first would leave a
      // list that was written after this sign-in, which it may not replace.
      if (!others) return await this.#startUnasked(true);
      const refusal = await this.#push({
        circle: theirs,
        changes: [{ kind: "remove", member: identityFingerprint }],
      });
      return refusal ?? (await this.#askToJoin(member));
    }
    this.#waits(code === undefined ? {} : { code });
    const open = joins.find(({ entryId }) => entryId === this.#options.entryId());
    if (open === undefined || joining === undefined || open.joinId !== joining.joinId) {
      return await this.#askToJoin(member);
    }
    if (joining.answered !== undefined && answered === undefined) {
      // The circle was started over after its answer.
      return await this.#askToJoin(member);
    }
    if (open.answer === undefined || open.nonce !== undefined) return undefined;
    if (answered === undefined) {
      const shown = this.#nextShown();
      if (shown === undefined) return undefined;
      // Kept before this half is shown: a service that could change the other
      // half afterwards could choose the code.
      this.#options.keep({
        shown,
        joining: { ...joining, answered: { circleId: theirs.id, random: open.answer.random } },
      });
    }
    return await this.#step({ kind: "reveal", joinId: open.joinId, nonce: joining.nonce });
  }

  /** One more code to show, or it stops: each is a chance for a service that swaps the new key. */
  #nextShown(): ReadonlyArray<number> | undefined {
    const shown = nextConnectCodesShown(this.#options.kept().shown ?? [], this.#options.now());
    if (shown === undefined) this.#standing = { kind: "stopped" };
    return shown;
  }

  async #askToJoin(member: ConnectCircleMember): Promise<Refusal> {
    if (this.#nextShown() === undefined) return undefined;
    const nonce = random();
    const commitment = await connectCircleCrypto.digest({
      text: connectJoinCommitmentText({ member, nonce }),
    });
    const reply = await this.#ask({
      method: "POST",
      path: CONNECT_CIRCLE_ROUTES.join,
      body: { kind: "ask", member, commitment },
    });
    if (reply.status === "refused") return reply.kind;
    const own = reply.value.joins.find(({ entryId }) => entryId === this.#options.entryId());
    if (own === undefined) return "not-connect";
    this.#options.keep({ joining: { joinId: own.joinId, nonce } });
    this.#waits();
    return undefined;
  }

  // Letting others in.

  /** Answers who has no answer yet, and reads the code of who has. */
  async #hear(joins: ReadonlyArray<ConnectJoin>): Promise<Refusal> {
    const circle = await this.held();
    if (circle === undefined) return undefined;
    const now = this.#options.now();
    const asking: Asking[] = [];
    const unanswered: ConnectJoin[] = [];
    for (const join of joins) {
      const read = await readConnectJoin({ circle, join, now }, connectCircleCrypto);
      if (read.status === "unanswered") unanswered.push(join);
      if (read.status !== "asks" || join.answer === undefined) continue;
      const { answer, askedAt, entryId, joinId, member, platform } = join;
      const computer = member.role === "computer";
      // Here and not only at the service, since one that lies writes any name.
      const name = connectNameBeforeAccepted(join) as ConnectName;
      asking.push({
        shown: { joinId, entryId, name, platform, computer, askedAt },
        code: read.code,
        member,
        answeredAt: answer.at,
      });
    }
    const isIn = ({ member }: Asking) => circle.members.has(publicKeyFingerprint(member.publicKey));
    this.#letIn = [...this.#letIn, ...this.#asking.filter(isIn)].filter(({ answeredAt }) =>
      connectJoinIsOpen(answeredAt, now),
    );
    this.#asking = asking;
    for (const [joinId, { answer, at, key }] of this.#answered) {
      // The service has one for a request it shows answered, or shows no more.
      if (answer !== undefined && unanswered.some((join) => join.joinId === joinId)) continue;
      if (now - at > ANSWERS_PER_MS) this.#answered.delete(joinId);
      else this.#answered.set(joinId, { at, key });
    }
    const next = unanswered.find((join) => this.#mayAnswer(join));
    this.#leftOut = unanswered.some((join) => join !== next && !this.#answered.has(join.joinId));
    if (next === undefined) return undefined;
    const { joinId, member } = next;
    const answer = this.#answered.get(joinId)?.answer ?? this.#answerFor(next, circle, now);
    const answered = { at: now, key: member.publicKey };
    this.#answered.set(joinId, { ...answered, answer });
    const reply = await this.#ask({
      method: "POST",
      path: CONNECT_CIRCLE_ROUTES.join,
      body: { kind: "answer", joinId, answer },
    });
    if (reply.status === "ok" || reply.kind === "invalid") this.#answered.set(joinId, answered);
    const refusal = await this.#follow(reply);
    // Another of the person's computers was first, and the one code fits on both.
    return refusal === "circle-changed" || refusal === "not-found" ? undefined : refusal;
  }

  #answerFor(join: ConnectJoin, circle: ConnectCircle, now: number): ConnectJoinAnswer {
    const { identityFingerprint, sign } = this.#options.identity();
    const answer = {
      by: identityFingerprint,
      random: random(),
      at: decodeUtcTimestamp(new Date(now).toISOString()),
    };
    const text = connectJoinAnswerText({ circleId: circle.id, join, answer });
    return { ...answer, signature: sign(text) };
  }

  /** The answer that got lost once more, or a new one while there may be one more. */
  #mayAnswer({ joinId, member }: ConnectJoin): boolean {
    const before = this.#answered.get(joinId);
    if (before !== undefined) return before.answer !== undefined;
    const toThisKey = [...this.#answered.values()].filter(({ key }) => key === member.publicKey);
    return this.#answered.size < ANSWERS && toThisKey.length < ANSWERS_TO_ONE_KEY;
  }
}

/** Where a computer was last let in, before a given place in the list. */
function acceptedAt({ entries }: ConnectCircle, member: string, before = entries.length): number {
  return entries.findLastIndex(
    (entry, index) =>
      index < before &&
      entry.kind !== "remove" &&
      entry.member.role === "computer" &&
      publicKeyFingerprint(entry.member.publicKey) === member,
  );
}

/**
 * When the other list began, or nothing when that was no later than the one
 * held here: then an earlier one was put back, and its first day says nothing
 * of when.
 */
function beganLater(
  { entries: [other] }: ConnectCircle,
  { entries: [own] }: ConnectCircle,
): { readonly at?: UtcTimestamp } {
  if (other === undefined || own === undefined) return {};
  return Date.parse(other.at) > Date.parse(own.at) ? { at: other.at } : {};
}
