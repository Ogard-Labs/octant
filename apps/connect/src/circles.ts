import { randomUUID } from "node:crypto";
import type {
  ConnectEntryId,
  ConnectJoinId,
  ConnectRefusalKind,
} from "@octant/contracts/octant-connect";
import type {
  ConnectCircleMember,
  ConnectCircleState,
  ConnectCircleWrite,
  ConnectJoin,
  ConnectJoinStep,
} from "@octant/contracts/octant-connect-circle";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  type ConnectCircle,
  type ConnectCircleCrypto,
  connectJoinIsOpen,
  readConnectCircle,
  readConnectJoin,
} from "@octant/domain/octant-connect-circle";
import { connectRoleMay } from "@octant/domain/octant-connect-policy";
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

  state(accountId: string): ConnectCircleState {
    return {
      status: "ok",
      entries: [...this.#store.circle(accountId)],
      joins: this.#open(accountId),
      devices: this.#store
        .entries(accountId)
        .filter(({ role }) => role === "device")
        .map((entry) => ({ entryId: entry.entryId as ConnectEntryId, key: entry.keyFingerprint })),
    };
  }

  async write(asking: StoredEntry, write: ConnectCircleWrite): Promise<Outcome> {
    if (!connectRoleMay(asking.role, "accept-others")) return "not-allowed";
    const { accountId } = asking;
    const held = this.#store.circle(accountId);
    if (write.startOver === true) {
      const first = write.entries[0];
      // Its own computer starts it, so nobody is put at the head of a circle by another.
      if (write.after !== 0 || first?.by !== asking.computer?.identityFingerprint) return "invalid";
    } else if (write.after !== held.length) {
      return "circle-changed";
    }
    const entries = [...(write.startOver === true ? [] : held), ...write.entries];
    const circle = await readConnectCircle(entries, crypto);
    if (circle === undefined) return "invalid";
    if (!this.#store.writeCircle(accountId, held, entries)) return "circle-changed";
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

/** The key a sign-in asks with is the one its entry names, so the list can say which entry is in. */
function isItsOwn(asking: StoredEntry, member: ConnectCircleMember): boolean {
  if (member.role === "device") {
    return asking.role === "device" && member.publicKey === asking.publicKey;
  }
  return (
    asking.computer?.hostId === member.hostId &&
    asking.computer.identityFingerprint === keyFingerprint(member.publicKey)
  );
}

function isComputerOf(circle: ConnectCircle, asking: StoredEntry): boolean {
  const key = asking.computer?.identityFingerprint;
  return key !== undefined && circle.members.get(key)?.role === "computer";
}
