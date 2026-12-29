import { randomUUID } from "node:crypto";
import type {
  ConnectEntryId,
  ConnectJoinId,
  ConnectRefusalKind,
} from "@octant/contracts/octant-connect";
import type {
  ConnectCircleLast,
  ConnectCircleLastRequest,
  ConnectCircleMember,
  ConnectCircleState,
  ConnectCircleWrite,
  ConnectComputerClaim,
  ConnectJoin,
  ConnectJoinStep,
} from "@octant/contracts/octant-connect-circle";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  type ConnectCircle,
  type ConnectCircleCrypto,
  connectCircleIsLive,
  connectCircleLastText,
  connectCircleUntil,
  connectComputerClaimText,
  connectJoinIsOpen,
  type ConnectListStanding,
  connectListPutUpAgain,
  connectListStanding,
  connectMayStartOver,
  connectMemberLeft,
  connectStoredMembers,
  readConnectCircle,
  readConnectJoin,
} from "@octant/domain/octant-connect-circle";
import {
  connectNameBeforeAccepted,
  connectProofIsTimely,
  connectRoleMay,
} from "@octant/domain/octant-connect-policy";
import { isP256PublicKey, keyFingerprint, sha256Hex, signatureHolds } from "./keys.ts";
import { type Clock, WindowCounter } from "./limits.ts";
import type { WayInChange } from "./mail.ts";
import { type ConnectStore, readStoredCircle, type StoredEntry } from "./store.ts";

const JOINS_PER_ACCOUNT = 20;
/** Every list stays until its account goes, so new ones without end would fill the disk. */
const NEW_LISTS = { windowMs: 24 * 60 * 60 * 1000, limit: 10, capacity: 10_000 } as const;

const crypto: ConnectCircleCrypto = {
  digest: (input) => ("text" in input ? sha256Hex(input.text) : keyFingerprint(input.key)),
  holds: signatureHolds,
};

type Outcome = ConnectRefusalKind | undefined;

/**
 * Keeps each account's circle and passes on who asks to be let in. It checks
 * what it is given only so that a broken list is not stored: every computer
 * and device checks again for itself, and none of the keys that could sign an
 * entry is here. Requests to be accepted are held in memory alone.
 */
export class Circles {
  readonly #store: ConnectStore;
  readonly #clock: Clock;
  readonly #changed: (accountId: string) => void;
  readonly #proves: (entryId: string) => boolean;
  readonly #tellWaysIn: (email: string, what: WayInChange) => void;
  readonly #tellStays: (email: string) => void;
  /** Counted apart for whoever proved to be the person, so somebody in their mail uses up nothing of theirs. */
  readonly #newLists: WindowCounter;
  /** By the entry that asks, so each has one open. */
  readonly #joins = new Map<string, { readonly accountId: string; readonly join: ConnectJoin }>();

  constructor(options: {
    readonly store: ConnectStore;
    readonly clock: Clock;
    /** The account's computers are told to read the circle again. */
    readonly changed: (accountId: string) => void;
    /** Whether a sign-in counts as the person themselves for now. */
    readonly proves: (entryId: string) => boolean;
    /** Mails the person that ways to sign in went, with a computer or as a list was put back. */
    readonly tellWaysIn: (email: string, what: WayInChange) => void;
    /** Mails the person that the account stays, since what ordered it to go was taken off. */
    readonly tellStays: (email: string) => void;
  }) {
    this.#store = options.store;
    this.#clock = options.clock;
    this.#changed = options.changed;
    this.#proves = options.proves;
    this.#tellWaysIn = options.tellWaysIn;
    this.#tellStays = options.tellStays;
    this.#newLists = new WindowCounter({ clock: options.clock, ...NEW_LISTS });
  }

  /** Only an accepted computer with a current proof may share thread settings. */
  async acceptedComputer(asking: StoredEntry): Promise<ConnectCircle | undefined> {
    const entries = this.#store.circle(asking.accountId);
    const circle = await readConnectCircle(entries, crypto);
    if (circle === undefined || !isComputerOf(circle, asking)) return undefined;
    const current = this.#store.entry(asking.entryId);
    if (current?.memberKey !== asking.memberKey) return undefined;
    if (JSON.stringify(this.#store.circle(asking.accountId)) !== JSON.stringify(entries))
      return undefined;
    return circle;
  }

  /** How a sign-in stands to the list as it is stored now. */
  standing({ accountId, memberKey }: StoredEntry): ConnectListStanding {
    return connectListStanding(
      connectStoredMembers(this.#store.circle(accountId), keyFingerprint),
      memberKey,
    );
  }

  /**
   * What one sign-in may see, by the entry as it is now; undefined once that
   * ended. While it waits it hears of nobody else who is signed in or asks.
   * The list is whole for everyone, since whoever is accepted checks all of it.
   */
  state(entryId: string): ConnectCircleState | undefined {
    const asking = this.#store.entry(entryId);
    if (asking === undefined) return undefined;
    const { accountId } = asking;
    const waits = this.standing(asking) === "waiting";
    const sees = (other: string) => !waits || other === entryId;
    return {
      status: "ok",
      entries: [...this.#store.circle(accountId)],
      joins: this.#open(accountId).filter((join) => sees(join.entryId)),
      members: this.#store
        .entries(accountId)
        .flatMap((entry) =>
          entry.memberKey === undefined || !sees(entry.entryId)
            ? []
            : [{ entryId: entry.entryId as ConnectEntryId, key: entry.memberKey }],
        ),
    };
  }

  /**
   * Lists a computer under an identity whose key signed for this very
   * sign-in. Anyone signed in to the account can name an identity; the circle
   * goes by the ones that were shown.
   */
  prove(asking: StoredEntry, { member, signature }: ConnectComputerClaim): Outcome {
    const { publicKey } = member;
    const payload = connectComputerClaimText({
      connectKeyFingerprint: asking.keyFingerprint,
      member,
    });
    if (!isP256PublicKey(publicKey) || !signatureHolds({ payload, signature, publicKey })) {
      return "invalid";
    }
    const identityFingerprint = keyFingerprint(publicKey);
    this.#store.proveComputer(asking, { hostId: member.hostId, identityFingerprint });
    return undefined;
  }

  /**
   * The circle as a computer that was in it may still read it, once its
   * sign-in ended. Its identity key asks, since it has no other left, and
   * learns nothing written after it was taken out.
   */
  last(
    request: ConnectCircleLastRequest,
    address: string,
  ): ConnectCircleLast | { readonly status: "refused"; readonly kind: ConnectRefusalKind } {
    const { at, circleId, publicKey, signature } = request;
    if (!connectProofIsTimely(at, this.#clock())) {
      return { status: "refused", kind: "clock-differs" };
    }
    const payload = connectCircleLastText({ address, circleId, at });
    if (!signatureHolds({ payload, signature, publicKey })) {
      return { status: "refused", kind: "bad-proof" };
    }
    const fingerprint = keyFingerprint(publicKey);
    const { departures } = this.#store;
    const entries = this.#store.circleNamed(circleId)?.entries ?? departures.endedList(circleId);
    const seen = connectCircleUntil(entries ?? [], { publicKey, fingerprint });
    return seen === undefined
      ? { status: "refused", kind: "not-found" }
      : { status: "ok", entries: [...seen] };
  }

  /** `within` does something else together with the writing, both or neither. */
  async write(
    asking: StoredEntry,
    write: ConnectCircleWrite,
    within: (writes: () => Outcome) => Outcome = (writes) => writes(),
  ): Promise<Outcome> {
    if (!connectRoleMay(asking.role, "accept-others") && !takesItselfOut(asking, write)) {
      return "not-allowed";
    }
    const { accountId } = asking;
    const stored = this.#store.storedCircle(accountId);
    const held = stored?.entries ?? [];
    const startOver = write.startOver === true;
    if (startOver ? write.after !== 0 : write.after !== held.length) {
      return startOver ? "invalid" : "circle-changed";
    }
    let circle = await readConnectCircle([...(startOver ? [] : held), ...write.entries], crypto);
    if (circle === undefined) return "invalid";
    const before = connectStoredMembers(held, keyFingerprint);
    // Looked up after the last wait, so nothing signs everyone out in between.
    const known = this.#store.circleNamed(circle.id);
    // A computer that finds no list here puts its own up without asking to start over.
    if (startOver || stored === undefined) {
      const own = asking.memberKey;
      if (own === undefined) return "invalid";
      // It ended with the account it was of, and its computers are to learn that.
      if (this.#store.departures.endedList(circle.id) !== undefined) return "not-found";
      const proven = this.#proves(asking.entryId);
      if (known?.accountId === accountId) {
        const list = connectListPutUpAgain({
          last: readStoredCircle(known),
          earlier: known.replacedAt !== undefined,
          closed: known.closed,
          put: circle,
          own,
          proven,
        });
        if (list === "ended") return "not-found";
        if (list === "not-allowed") return list;
        circle = list;
      }
      // It has to be a computer on that list itself, so nobody puts up one it could not go on from.
      if (!isComputerOf(circle, asking)) return "invalid";
      const may = connectMayStartOver({
        stored: stored === undefined ? undefined : { members: before, at: stored.updatedAt },
        own,
        signedInAt: asking.signedInAt,
        signedIn: new Set(
          this.#store.entries(accountId).flatMap(({ memberKey }) => memberKey ?? []),
        ),
        proven,
      });
      if (!may) return "not-allowed";
      // The way back that takes the server itself is never used up by somebody else.
      const isFree = proven && asking.signedInBy === "server";
      if (known === undefined && !isFree) {
        if (this.#newLists.take(`${accountId} ${String(proven)}`) > 0) return "too-many";
      }
    }
    const checked = circle;
    const refused = within(() => {
      const written = this.#store.writeCircle(accountId, held, checked);
      if (written === "written") return undefined;
      return written === "changed" ? "circle-changed" : "not-allowed";
    });
    if (refused !== undefined) return refused;
    for (const [entryId, { accountId: owner, join }] of this.#joins) {
      if (owner !== accountId) continue;
      const isIn = circle.members.has(keyFingerprint(join.member.publicKey));
      if (isIn || startOver) this.#joins.delete(entryId);
    }
    if (known?.replacedAt !== undefined) this.#removeWaysInSince(asking, known.replacedAt);
    if (!startOver) this.#undo(asking, before, circle);
    this.#changed(accountId);
    return undefined;
  }

  /**
   * What another one took off could have been in the wrong hands, so what a
   * computer added to sign in with goes too, and an account that it ordered to
   * go stays. One that takes itself off leaves both, and so does signing out
   * everywhere: the person signs in again with those passkeys.
   */
  #undo(
    { accountId, email }: StoredEntry,
    before: ReadonlyMap<string, ConnectCircleMember>,
    circle: ConnectCircle,
  ): void {
    if (!connectCircleIsLive(circle)) return;
    const takenOff = [...before].filter(
      ([key]) => !circle.members.has(key) && !connectMemberLeft(circle, key),
    );
    const computers = takenOff.flatMap(([key, { role }]) => (role === "computer" ? [key] : []));
    if (this.#store.removePasskeysAddedBy(accountId, computers) > 0) {
      this.#tellWaysIn(email, "passkey-removed");
    }
    const { departures } = this.#store;
    const orderedBy = departures.order(accountId)?.by;
    if (takenOff.some(([key]) => key === orderedBy)) {
      departures.takeBackOrder(accountId);
      this.#tellStays(email);
    }
  }

  /**
   * Whoever had the other list in its place could add a way in of their own,
   * and with a passkey count as the person later on.
   */
  #removeWaysInSince({ accountId, email }: StoredEntry, since: number): void {
    const { passkeys, providers } = this.#store.removeWaysInSince(accountId, since);
    if (passkeys > 0) this.#tellWaysIn(email, "passkey-removed");
    if (providers > 0) this.#tellWaysIn(email, "provider-unlinked");
  }

  async step(asking: StoredEntry, step: ConnectJoinStep): Promise<Outcome> {
    const { accountId } = asking;
    if (step.kind === "ask") return this.#ask(asking, step);
    const held = this.#open(accountId).find(({ joinId }) => joinId === step.joinId);
    if (held === undefined) return "not-found";
    const circle = await readConnectCircle(this.#store.circle(accountId), crypto);
    if (circle === undefined) return "not-found";
    if (step.kind === "decline") {
      if (!isComputerOf(circle, asking)) return "not-allowed";
      this.#joins.delete(held.entryId);
      this.#store.signOut(accountId, held.entryId);
      this.#changed(accountId);
      return undefined;
    }
    let next: ConnectJoin;
    if (step.kind === "answer") {
      if (!isComputerOf(circle, asking)) return "not-allowed";
      // The first answer stands: a second would show another code.
      if (held.answer !== undefined) return "circle-changed";
      next = { ...held, answer: step.answer };
    } else {
      if (held.entryId !== asking.entryId) return "not-allowed";
      if (held.answer === undefined || held.nonce !== undefined) return "circle-changed";
      next = { ...held, nonce: step.nonce };
    }
    const read = await readConnectJoin({ circle, join: next, now: this.#clock() }, crypto);
    if (read.status === "void") return "invalid";
    if (this.#joins.get(held.entryId)?.join !== held) return "circle-changed";
    this.#joins.set(held.entryId, { accountId, join: next });
    this.#changed(accountId);
    return undefined;
  }

  sweep(): void {
    const now = this.#clock();
    for (const [entryId, { join }] of this.#joins) {
      if (!connectJoinIsOpen(join.askedAt, now) || this.#store.entry(entryId) === undefined) {
        this.#joins.delete(entryId);
      }
    }
  }

  #ask(asking: StoredEntry, step: Extract<ConnectJoinStep, { readonly kind: "ask" }>): Outcome {
    if (!isP256PublicKey(step.member.publicKey) || !isItsOwn(asking, step.member)) return "invalid";
    const { accountId, entryId } = asking;
    this.sweep();
    if (!this.#joins.has(entryId) && this.#open(accountId).length >= JOINS_PER_ACCOUNT) {
      return "too-many";
    }
    this.#joins.set(entryId, {
      accountId,
      join: {
        joinId: randomUUID() as ConnectJoinId,
        entryId: entryId as ConnectEntryId,
        name: connectNameBeforeAccepted(asking),
        platform: asking.platform,
        role: asking.role,
        member: step.member,
        askedAt: decodeUtcTimestamp(new Date(this.#clock()).toISOString()),
        commitment: step.commitment,
      },
    });
    this.#changed(accountId);
    return undefined;
  }

  #open(accountId: string): ReadonlyArray<ConnectJoin> {
    this.sweep();
    return [...this.#joins.values()].flatMap((held) =>
      held.accountId === accountId ? [held.join] : [],
    );
  }
}

/** The one thing a device writes: that it is out, as it signs out. */
function takesItselfOut(
  { memberKey }: StoredEntry,
  { entries, startOver }: ConnectCircleWrite,
): boolean {
  return (
    startOver !== true &&
    entries.length > 0 &&
    entries.every(
      (entry) => entry.kind === "remove" && entry.member === memberKey && entry.by === memberKey,
    )
  );
}

/** The key a sign-in asks with is the one it was shown to have, so the list can say which entry is in. */
function isItsOwn(asking: StoredEntry, member: ConnectCircleMember): boolean {
  if (member.role === "device") {
    return asking.role === "device" && member.publicKey === asking.publicKey;
  }
  return (
    asking.role !== "device" &&
    asking.computer?.hostId === member.hostId &&
    asking.memberKey === keyFingerprint(member.publicKey)
  );
}

function isComputerOf(circle: ConnectCircle, { memberKey }: StoredEntry): boolean {
  return memberKey !== undefined && circle.members.get(memberKey)?.role === "computer";
}
