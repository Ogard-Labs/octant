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
  StableHostId,
} from "@octant/contracts";
import { decodeUtcTimestamp } from "@octant/contracts";
import {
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
  nextConnectCircleEntry,
  nextConnectCodesShown,
  readConnectCircle,
  readConnectJoin,
  type ConnectCircle,
  type ConnectCircleCrypto,
  type ConnectReply,
} from "@octant/domain";
import { publicKeyFingerprint, verifySignature } from "../hub/hubCrypto";
import type { ConnectHostState } from "./connectState";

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
  Pick<ConnectHostState, "circle" | "joining" | "shown" | "other">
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
export type ConnectAccepted =
  | { readonly refusal: ConnectHostRefusalKind }
  | { readonly accepted: Pick<ConnectHostAsking, "name" | "computer"> };

/** Each answer is one try at a code for a service that lies, so there are few of them. */
const ANSWERS = 10;
/** And fewer still to one key, which would otherwise use up what the person's own devices need. */
const ANSWERS_TO_ONE_KEY = 3;
const ANSWERS_PER_MS = 10 * 60_000;
/** Somebody who types what they were told, or a program that guesses, soon gets no further. */
const WRONG_CODES = 5;
const WRONG_CODES_PER_MS = 10 * 60_000;
/** More than any honest exchange takes. A service that keeps changing its answer gets no further. */
const ASKS_A_TURN = 12;

export const connectCircleCrypto: ConnectCircleCrypto = {
  digest: (input) =>
    "text" in input
      ? createHash("sha256").update(input.text).digest("hex")
      : publicKeyFingerprint(input.key),
  holds: verifySignature,
};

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
  #service: "unknown" | "keeps-circles" | "older" = "unknown";
  #standing: ConnectHostStanding = { kind: "unknown" };
  /** By request: when it was answered, and for which key. */
  readonly #answered = new Map<string, { readonly at: number; readonly key: string }>();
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
    const [asked] = asks;
    if (asked === undefined || asks.length > 1) {
      // Counted though the service did not answer, so holding that back gives no more tries.
      this.#wrong = [...this.#wrong, now];
      return { refusal: unread ?? "wrong-code" };
    }
    const { computer, joinId, name } = asked.shown;
    const key = publicKeyFingerprint(asked.member.publicKey);
    for (let turn = 0; ; turn += 1) {
      const asking = this.#asksWith(code).find(({ shown }) => shown.joinId === joinId);
      if (asking === undefined) return { refusal: "not-found" };
      const held = await this.held();
      if (held !== undefined && connectCircleIsFull(held)) return { refusal: "list-full" };
      const refusal = await this.#sign([{ kind: "accept", member: asking.member }]);
      // What is done after it was written may fail by itself; being on the list is what counts.
      if ((await this.held())?.members.has(key) === true) return { accepted: { name, computer } };
      // Another computer may have signed something in between; then once more, on top of it.
      if (refusal !== "circle-changed" || turn > 0) return { refusal: refusal ?? "circle-changed" };
      await this.#look();
    }
  }

  #asksWith(code: string): ReadonlyArray<Asking> {
    const now = this.#options.now();
    return this.#asking.filter(
      (each) => each.code === code && connectJoinIsOpen(each.answeredAt, now),
    );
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
   */
  async removeEveryone(): Promise<Refusal> {
    this.#asks = 0;
    const own = this.#options.identity().identityFingerprint;
    let refusal: Refusal;
    for (let turn = 0; turn < 2; turn += 1) {
      const circle = await this.held();
      if (circle === undefined) return undefined;
      const place = (member: string): number =>
        member === own ? 2 : circle.members.get(member)?.role === "computer" ? 1 : 0;
      const out = [...circle.members.keys()].sort((one, other) => place(one) - place(other));
      refusal = await this.#sign(out.map((member) => ({ kind: "remove", member })));
      if (refusal !== "circle-changed") return refusal;
      await this.#look();
    }
    return refusal;
  }

  /**
   * Once the sign-in ended, asks how the list stood when this computer was
   * taken out, and takes off who was taken out before it. A service that
   * answers nothing, or something older, changes nothing here.
   */
  async readLast(at: {
    readonly address: string;
    readonly ask: (body: ConnectCircleLastRequest) => Promise<ConnectReply<ConnectCircleLast>>;
  }): Promise<void> {
    const held = await this.held();
    if (held === undefined) return;
    const { identityFingerprint, publicKey, sign } = this.#options.identity();
    const asked = { circleId: held.id, at: this.#options.now() };
    const signature = sign(connectCircleLastText({ ...asked, address: at.address }));
    const reply = await at.ask({ ...asked, publicKey, signature });
    if (reply.status === "refused") return;
    const last = await readConnectCircle(reply.value.entries, connectCircleCrypto);
    if (last === undefined || compareConnectCircles(held, last) !== "newer") return;
    if (!last.members.has(identityFingerprint)) return await this.#leaveAfter(last, false);
    this.#options.keep({ circle: last.entries });
    this.#read = { entries: last.entries, circle: last };
    this.#options.changed(last);
  }

  /** The person typed this code on the computer that accepted this one. */
  async confirm(code: string): Promise<Refusal> {
    const circle = this.#theirs;
    if (this.#standing.kind !== "confirm" || this.#standing.code !== code) return "not-found";
    if (circle === undefined) return "not-found";
    this.#hold(circle);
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
    this.#options.keep({ other: { id: other.id, answer: mine ? "move" : "keep" } });
    return await this.sync();
  }

  /** Puts the list this computer holds in place of the other one. */
  async putListBack(): Promise<Refusal> {
    this.#asks = 0;
    const held = await this.held();
    if (held === undefined || this.#options.kept().other === undefined) return "not-found";
    const written = await this.#ask({
      method: "POST",
      path: CONNECT_CIRCLE_ROUTES.circle,
      body: { after: 0, entries: held.entries, startOver: true },
    });
    if (written.status === "refused") {
      return written.kind === "not-allowed" ? "needs-proof" : written.kind;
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
    const held = await this.held();
    const justSignedIn = this.#justSignedIn;
    this.#justSignedIn = false;
    if (held !== undefined) {
      const stands = theirs === undefined ? "older" : compareConnectCircles(held, theirs);
      if (theirs === undefined || stands === "older") {
        return await this.#putBack(held, theirs?.entries.length ?? 0);
      }
      if (stands === "differs") {
        // Nothing here is given up for it, and nobody asks, before the person
        // has said that it is theirs.
        const answer = this.#answerTo(theirs);
        if (answer !== "move") {
          const [first] = theirs.entries;
          this.#asking = [];
          if (first !== undefined) {
            this.#standing = { kind: "replaced", at: first.at, kept: answer === "keep" };
          }
          return undefined;
        }
      } else if (theirs.members.has(this.#options.identity().identityFingerprint)) {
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

  /** What the person said about this other list, if they were asked about this very one. */
  #answerTo({ id }: ConnectCircle): "keep" | "move" | undefined {
    const { other } = this.#options.kept();
    if (other?.id === id) return other.answer;
    this.#options.keep({ other: { id }, joining: undefined });
    return undefined;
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

  /** Nobody is on the list to ask. Refused, it waits like any other until its person starts over. */
  async #startUnasked(startOver: boolean): Promise<Refusal> {
    const refusal = await this.#start(startOver);
    if (refusal !== "not-allowed") return refusal;
    this.#standing = { kind: "waiting" };
    return undefined;
  }

  async #sign(changes: ReadonlyArray<Change>): Promise<Refusal> {
    const circle = await this.held();
    // Nothing can be added to a list while another stands in its place.
    if (circle === undefined || this.#options.kept().other !== undefined) return "not-allowed";
    return await this.#push({ circle, changes });
  }

  async #push(input: {
    readonly circle?: ConnectCircle;
    readonly changes: ReadonlyArray<Change>;
    readonly startOver?: true;
  }): Promise<Refusal> {
    const { changes, circle, startOver } = input;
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
    const written = await this.#ask({
      method: "POST",
      path: CONNECT_CIRCLE_ROUTES.circle,
      body: {
        after: circle?.entries.length ?? 0,
        entries: added,
        ...(startOver === undefined ? {} : { startOver }),
      },
    });
    if (written.status === "refused") return written.kind;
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
    return await this.#follow(written);
  }

  async #step(step: ConnectJoinStep): Promise<Refusal> {
    return await this.#follow(
      await this.#ask({ method: "POST", path: CONNECT_CIRCLE_ROUTES.join, body: step }),
    );
  }

  #hold(circle: ConnectCircle): void {
    this.#options.keep({ circle: circle.entries, joining: undefined, other: undefined });
    this.#read = { entries: circle.entries, circle };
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
    this.#standing = { kind: "waiting", ...(code === undefined ? {} : { code }) };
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
    this.#standing = { kind: "waiting" };
    return undefined;
  }

  // Letting others in.

  /** Answers who has no answer yet, and reads the code of who has. */
  async #hear(joins: ReadonlyArray<ConnectJoin>): Promise<Refusal> {
    const circle = await this.held();
    if (circle === undefined) return undefined;
    const now = this.#options.now();
    const asking: Asking[] = [];
    let unanswered: ConnectJoin | undefined;
    for (const join of joins) {
      const read = await readConnectJoin({ circle, join, now }, connectCircleCrypto);
      if (read.status === "unanswered")
        unanswered ??= this.#mayAnswer(join, now) ? join : undefined;
      if (read.status !== "asks" || join.answer === undefined) continue;
      const { answer, askedAt, entryId, joinId, member, name, platform } = join;
      const computer = member.role === "computer";
      asking.push({
        shown: { joinId, entryId, name, platform, computer, askedAt },
        code: read.code,
        member,
        answeredAt: answer.at,
      });
    }
    this.#asking = asking;
    if (unanswered === undefined) return undefined;
    this.#answered.set(unanswered.joinId, { at: now, key: unanswered.member.publicKey });
    const { identityFingerprint, sign } = this.#options.identity();
    const answer = {
      by: identityFingerprint,
      random: random(),
      at: decodeUtcTimestamp(new Date(now).toISOString()),
    };
    const text = connectJoinAnswerText({ circleId: circle.id, join: unanswered, answer });
    const refusal = await this.#step({
      kind: "answer",
      joinId: unanswered.joinId,
      answer: { ...answer, signature: sign(text) },
    });
    // Another of the person's computers was first, and the one code fits on both.
    return refusal === "circle-changed" || refusal === "not-found" ? undefined : refusal;
  }

  #mayAnswer({ joinId, member }: ConnectJoin, now: number): boolean {
    for (const [each, { at }] of this.#answered) {
      if (now - at > ANSWERS_PER_MS) this.#answered.delete(each);
    }
    const toThisKey = [...this.#answered.values()].filter(({ key }) => key === member.publicKey);
    return (
      !this.#answered.has(joinId) &&
      this.#answered.size < ANSWERS &&
      toThisKey.length < ANSWERS_TO_ONE_KEY
    );
  }
}
