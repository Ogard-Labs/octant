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
  connectCircleLastText,
  connectCircleUntil,
  connectComputerClaimText,
  connectJoinIsOpen,
  readConnectCircle,
  readConnectJoin,
} from "@octant/domain/octant-connect-circle";
import { connectProofIsTimely, connectRoleMay } from "@octant/domain/octant-connect-policy";
import { isP256PublicKey, keyFingerprint, sha256Hex, signatureHolds } from "./keys.ts";
import type { Clock } from "./limits.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";

const JOINS_PER_ACCOUNT = 20;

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
  /** By the entry that asks, so each has one open. */
  readonly #joins = new Map<string, { readonly accountId: string; readonly join: ConnectJoin }>();

  constructor(options: {
    readonly store: ConnectStore;
    readonly clock: Clock;
    /** The account's computers are told to read the circle again. */
    readonly changed: (accountId: string) => void;
  }) {
    this.#store = options.store;
    this.#clock = options.clock;
    this.#changed = options.changed;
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

  state(accountId: string): ConnectCircleState {
    return {
      status: "ok",
      entries: [...this.#store.circle(accountId)],
      joins: this.#open(accountId),
      members: this.#store
        .entries(accountId)
        .flatMap(({ entryId, memberKey }) =>
          memberKey === undefined ? [] : [{ entryId: entryId as ConnectEntryId, key: memberKey }],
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
    const entries = this.#store.circleNamed(circleId);
    const seen = connectCircleUntil(entries, { publicKey, fingerprint });
    return seen === undefined
      ? { status: "refused", kind: "not-found" }
      : { status: "ok", entries: [...seen] };
  }

  async write(asking: StoredEntry, write: ConnectCircleWrite): Promise<Outcome> {
    if (!connectRoleMay(asking.role, "accept-others") && !takesItselfOut(asking, write)) {
      return "not-allowed";
    }
    const { accountId } = asking;
    const held = this.#store.circle(accountId);
    if (write.startOver === true) {
      const first = write.entries[0];
      // Its own computer starts it, so nobody is put at the head of a circle by another.
      if (write.after !== 0 || first?.by !== asking.memberKey) return "invalid";
    } else if (write.after !== held.length) {
      return "circle-changed";
    }
    const entries = [...(write.startOver === true ? [] : held), ...write.entries];
    const circle = await readConnectCircle(entries, crypto);
    if (circle === undefined) return "invalid";
    const written = this.#store.writeCircle(accountId, held, circle);
    if (written !== "written") return written === "changed" ? "circle-changed" : "not-allowed";
    for (const [entryId, { accountId: owner, join }] of this.#joins) {
      if (owner !== accountId) continue;
      const isIn = circle.members.has(keyFingerprint(join.member.publicKey));
      if (isIn || write.startOver === true) this.#joins.delete(entryId);
    }
    this.#changed(accountId);
    return undefined;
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
        name: asking.name,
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
