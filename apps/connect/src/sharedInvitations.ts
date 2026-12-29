import {
  CONNECT_INVITATION_MOST,
  type ConnectAnswerHead,
  type ConnectInvitationAnswerRequest,
  type ConnectInvitationFound,
  type ConnectInvitationHead,
  type ConnectInvitationRequest,
} from "@octant/contracts/connect-shared-store";
import { CONNECT_PROOF_WINDOW_MS } from "@octant/contracts/octant-connect";
import { SHARED_OWNER } from "@octant/domain/connect-shared-book";
import { sha256Hex } from "./keys.ts";
import { type Clock, WindowCounter } from "./limits.ts";
import {
  type NotTaken,
  notTaken,
  type Refused,
  refused,
  type SharedAsker,
} from "./sharedAdding.ts";
import type { StoredInvitation } from "./sharedRecords.ts";
import type { ConnectStore } from "./store.ts";

const NEW = {
  windowMs: 24 * 60 * 60 * 1000,
  limit: CONNECT_INVITATION_MOST.aDay,
  capacity: 100_000,
} as const;

const iso = (at: number) => new Date(at).toISOString();

/** Done, and whose computers have something new by it. */
export interface Told {
  readonly status: "done";
  readonly told: Iterable<string>;
}
type Outcome = Told | Refused | NotTaken;
const done = (...told: ReadonlyArray<string>): Told => ({ status: "done", told });

/**
 * Invitations to a share, and who answered them. Both notes are locked with a
 * key that the service is not told, and it adds whose account each is of.
 */
export class SharedInvitations {
  readonly #store: ConnectStore;
  readonly #clock: Clock;
  readonly #new: WindowCounter;

  constructor(store: ConnectStore, clock: Clock) {
    this.#store = store;
    this.#clock = clock;
    this.#new = new WindowCounter({ clock, ...NEW });
  }

  // By whoever invites.

  invite(
    { accountId, card }: SharedAsker,
    { invitation, offer, seals, share, until }: ConnectInvitationRequest,
  ): Outcome {
    const { shares } = this.#store;
    if (!this.#isOwners({ accountId, card }, share)) return refused("not-allowed");
    if (!shares.takes()) return notTaken("off");
    const held = shares.share(share);
    if (held === undefined || held.overAt !== undefined) return notTaken("over");
    if (held.isHeld) return notTaken("held");
    const left = Date.parse(until) - this.#clock();
    if (left <= 0 || left > CONNECT_INVITATION_MOST.ms + CONNECT_PROOF_WINDOW_MS) {
      return notTaken("broken");
    }
    const others = new Set(shares.cardsIn(share, SHARED_OWNER).filter((each) => each !== card));
    const isFor = new Set(seals.map((seal) => seal.card));
    if (isFor.size < seals.length || seals.some((seal) => !others.has(seal.card))) {
      return notTaken("no-card");
    }
    const before = shares.invitation(invitation);
    if (before !== undefined) {
      // The same once more is one whose answer got lost.
      return before.accountId === accountId && before.offer === offer ? done() : notTaken("broken");
    }
    const isFull = shares.invitations(accountId).length >= CONNECT_INVITATION_MOST.open;
    if (isFull || this.#new.take(accountId) > 0) return notTaken("too-many");
    shares.addInvitation({
      invitation,
      accountId,
      share,
      card,
      offer,
      seals,
      until: Date.parse(until),
    });
    return done(accountId);
  }

  takeBack(asker: SharedAsker, name: string): Outcome {
    const { shares } = this.#store;
    const held = shares.invitation(name);
    if (held === undefined) return notTaken("no-answer");
    if (!this.#isOwners(asker, held.share)) return refused("not-allowed");
    const answered = shares.answers(name).map(({ accountId }) => accountId);
    shares.removeInvitation(name);
    return done(asker.accountId, ...answered);
  }

  /** A no to somebody who asked, who is told so. */
  refuse(asker: SharedAsker, name: string, answer: string): Outcome {
    const { shares } = this.#store;
    const held = shares.invitation(name);
    const given = shares.answer(answer);
    if (held === undefined || given?.invitation !== name) return notTaken("no-answer");
    if (!this.#isOwners(asker, held.share)) return refused("not-allowed");
    shares.refuseAnswer(answer);
    return done(asker.accountId, given.accountId);
  }

  /** Whether a computer is in a share as one of the owner's. */
  #isOwners({ accountId, card }: SharedAsker, share: string): boolean {
    const own = this.#store.shares.card(share, card, accountId);
    return own?.person === SHARED_OWNER && own.outPlace === undefined;
  }

  // By whoever was invited.

  find(accountId: string, name: string): ConnectInvitationFound | Refused {
    const { shares } = this.#store;
    const held = shares.invitation(name);
    if (held === undefined) return refused("not-found");
    if (held.accountId === accountId) return refused("not-allowed");
    const own = shares.answers(name).find((answer) => answer.accountId === accountId);
    return {
      status: "ok",
      offer: held.offer,
      address: this.#addressOf(held.accountId),
      until: iso(held.until),
      ...(own === undefined ? {} : { answered: own.digest }),
    } as ConnectInvitationFound;
  }

  answer(
    { accountId }: SharedAsker,
    { answer, invitation }: ConnectInvitationAnswerRequest,
  ): Outcome {
    const { shares } = this.#store;
    const held = shares.invitation(invitation);
    if (held === undefined) return notTaken("no-answer");
    if (held.accountId === accountId) return refused("not-allowed");
    const digest = sha256Hex(answer);
    const answers = shares.answers(invitation);
    const before = answers.find((each) => each.accountId === accountId);
    if (before !== undefined) return before.digest === digest ? done() : notTaken("is-in");
    const person = shares.personOf(held.share, accountId);
    if (person !== undefined && person.outAt === undefined) return notTaken("is-in");
    if (!shares.takes()) return notTaken("off");
    if (answers.length >= CONNECT_INVITATION_MOST.answers) return notTaken("too-many");
    // Every answer is locked with random bytes of its own, so two that are alike are no accident.
    if (shares.answer(digest) !== undefined) return notTaken("broken");
    shares.addAnswer({ invitation, accountId, digest, answer });
    return done(accountId, held.accountId);
  }

  // What there is.

  /** Those that a person made, and what opens each for the computer that asks. */
  made(accountId: string, card: string | undefined): ReadonlyArray<ConnectInvitationHead> {
    return this.#store.shares.invitations(accountId).map((held) => {
      const seal = held.seals.find((each) => each.card === card);
      return {
        invitation: held.invitation,
        share: held.share,
        card: held.card,
        until: iso(held.until),
        offer: held.offer,
        ...(seal === undefined ? {} : { seal: { sealedBy: seal.sealedBy, sealed: seal.sealed } }),
        answers: this.#answersTo(held),
      } as ConnectInvitationHead;
    });
  }

  #answersTo({ invitation }: StoredInvitation): ConnectInvitationHead["answers"] {
    const answers = this.#store.shares.answers(invitation);
    const addresses = this.#store.emailsOf(answers.map(({ accountId }) => accountId));
    return answers.map(
      ({ accountId, answer, at, isNo }) =>
        ({
          answer,
          address: addresses.get(accountId) ?? "",
          at: iso(at),
          ...(isNo ? { no: true } : {}),
        }) as ConnectInvitationHead["answers"][number],
    );
  }

  /** What a person answered to others. */
  given(accountId: string): ReadonlyArray<ConnectAnswerHead> {
    return this.#store.shares.answersBy(accountId).map(
      ({ at, digest, email, invitation, isNo, until }) =>
        ({
          invitation,
          answer: digest,
          address: email,
          at: iso(at),
          until: iso(until),
          ...(isNo ? { no: true } : {}),
        }) as ConnectAnswerHead,
    );
  }

  #addressOf(accountId: string): string {
    return this.#store.emailsOf([accountId]).get(accountId) ?? "";
  }
}
