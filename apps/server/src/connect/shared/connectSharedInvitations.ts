// Invitations to shared artifacts: making one, opening one, asking to be let
// in by it, and letting somebody in. The service hands on what is locked with
// a key that it is not told, and says whose accounts they are. docs/design/
// connect-shared-artifacts.md, "An invitation" and "A number to compare", owns
// the rules.

import {
  CONNECT_SHARED_ANSWER_FORMAT,
  CONNECT_SHARED_OFFER_FORMAT,
  type ConnectSharedAnswer,
  type ConnectSharedCard,
  type ConnectSharedOffer,
  type ConnectSharedRight,
} from "@octant/contracts/connect-shared";
import {
  CONNECT_INVITATION_MOST,
  decodeConnectInvitationRequest,
  type ConnectInvitationHead,
  type ConnectShares,
} from "@octant/contracts/connect-shared-store";
import { isConnectAddress } from "@octant/contracts/octant-connect";
import { SHARED_OWNER } from "@octant/domain/connect-shared-book";
import {
  readSharedCode,
  writeSharedCode,
  type ConnectInvitationCode,
} from "@octant/domain/connect-shared-forms";
import type { LibraryVault } from "../library/connectLibraryVault";
import type { ConnectSharedClient } from "./connectSharedClient";
import type { SharedComputer } from "./connectSharedComputer";
import {
  lockSharedNote,
  newSharedInvitation,
  openSharedInvitation,
  openSharedNote,
  sealSharedInvitation,
  sharedCardNameOf,
  sharedDigestOf,
  sharedInvitationOf,
  type SharedInvitationKeys,
  type SharedNoteRead,
} from "./connectSharedKeys";
import type { SharedStore } from "./connectSharedStore";
import type { SharedStop, SharedSync } from "./connectSharedSync";

/** Somebody on the other side of an invitation. */
export interface SharedOther {
  /** What they go by. */
  readonly name: string;
  /** Whose account it is, as the service says. */
  readonly address: string;
  /** The name of their card. */
  readonly card: string;
  /** That address came with other cards before, so the two compare numbers first. */
  readonly mustCompare: boolean;
}

/** Somebody who used an invitation of this person's. */
export interface SharedAsker extends SharedOther {
  /** The digest of the invitation offer they answered. */
  readonly offer: string;
  /** The digest of their answer. */
  readonly answer: string;
  readonly at: string;
  /** They were told no. */
  readonly isNo: boolean;
}

/** An invitation of this person's that can still be answered. */
export interface SharedInvitationMade {
  readonly invitation: string;
  readonly share: string;
  readonly until: string;
  /** Nothing where this computer cannot open it. */
  readonly opened?: {
    readonly may: ConnectSharedRight;
    readonly code: string;
    readonly answers: ReadonlyArray<SharedAsker>;
  };
}

/** Somebody else's invitation, once it was pasted here. */
export type SharedInvitationFound =
  | {
      readonly status: "found";
      readonly offer: string;
      readonly from: SharedOther;
      readonly may: ConnectSharedRight;
      readonly until: string;
      /** This person asked by it already. */
      readonly hasAsked: boolean;
    }
  /** What was pasted holds no code, or one that was copied wrong. */
  | { readonly status: "no-code" }
  /** It is for another Octant Connect. */
  | { readonly status: "elsewhere"; readonly address: string }
  /** This person made it. */
  | { readonly status: "own" }
  /** It was used, taken back or is too old. */
  | { readonly status: "over" }
  | SharedStop;

/** Somebody's numbers are compared first. */
export interface SharedNotCompared {
  readonly status: "not-compared";
}
const NOT_COMPARED: SharedNotCompared = { status: "not-compared" };
const NO_ANSWER: SharedStop = { status: "not-taken", why: "no-answer" };
const NOT_ALLOWED: SharedStop = { status: "refused", kind: "not-allowed" };

const DAY = 24 * 60 * 60 * 1000;
const NOTED = "invitations";
const SECRETS = "invitation/";

/** What this computer keeps of an invitation, until nobody can answer it any more. */
interface Noted {
  readonly until: number;
  /** The cards of this person's that were in when it first saw it, any of which may read it. */
  readonly readers: ReadonlyArray<string>;
  /** It was used or taken back, also where the service goes on to name it. */
  readonly isOver?: true;
}
type AllNoted = Readonly<Record<string, Noted>>;

interface Opened {
  readonly keys: SharedInvitationKeys;
  readonly offer: SharedNoteRead<"offer">;
}

/** An answer, with the card that a yes lets in. */
interface AnswerRead extends SharedAsker {
  readonly is: ConnectSharedCard;
}

export class SharedInvitations {
  readonly #address: string;
  readonly #computer: SharedComputer;
  readonly #sync: SharedSync;
  readonly #client: Pick<
    ConnectSharedClient,
    "answer" | "invitation" | "invite" | "refuse" | "takeBack"
  >;
  readonly #store: SharedStore;
  readonly #vault: LibraryVault;
  readonly #now: () => number;
  /** As it was worked out from what the service said last. */
  #made:
    | { readonly of: ConnectShares; readonly all: ReadonlyArray<SharedInvitationMade> }
    | undefined;

  constructor(options: {
    /** Of the Octant Connect that this person is signed in to. */
    readonly address: string;
    readonly computer: SharedComputer;
    readonly sync: SharedSync;
    readonly client: Pick<
      ConnectSharedClient,
      "answer" | "invitation" | "invite" | "refuse" | "takeBack"
    >;
    readonly store: SharedStore;
    readonly vault: LibraryVault;
    readonly now: () => number;
  }) {
    this.#address = options.address;
    this.#computer = options.computer;
    this.#sync = options.sync;
    this.#client = options.client;
    this.#store = options.store;
    this.#vault = options.vault;
    this.#now = options.now;
  }

  // By whoever invites.

  /** Makes one for one person, who may do so much. */
  async invite({
    may,
    name,
    share,
  }: {
    readonly share: string;
    readonly may: ConnectSharedRight;
    /** What this person goes by. */
    readonly name: string;
  }): Promise<
    { readonly status: "made"; readonly invitation: string; readonly code: string } | SharedStop
  > {
    const computer = this.#computer;
    const { own } = computer;
    const kept = computer.share(share);
    if (
      own === undefined ||
      kept === undefined ||
      kept.isMet !== true ||
      !computer.isOwnersIn(kept)
    ) {
      return NOT_ALLOWED;
    }
    const { book } = kept;
    const keys = newSharedInvitation(this.#address);
    const until = new Date(this.#now() + CONNECT_INVITATION_MOST.ms).toISOString();
    const offer = {
      format: CONNECT_SHARED_OFFER_FORMAT,
      invitation: keys.name,
      share,
      first: book.first,
      may,
      card: own.card,
      name,
      until,
    } as ConnectSharedOffer;
    const readers = book.people[SHARED_OWNER]?.cards ?? [];
    const seals = readers.flatMap((card) => {
      const to = card === own.name ? undefined : book.cards[card];
      return to === undefined ? [] : [{ card, ...sealSharedInvitation(keys, to) }];
    });
    const { locked } = lockSharedNote("offer", keys, offer, own);
    const random = Buffer.from(keys.random, "base64url");
    this.#store.together(() => {
      this.#store.kept.addSecret(this.#vault, `${SECRETS}${keys.name}`, random);
      this.#note({ [keys.name]: { until: Date.parse(until), readers } });
    });
    const request = { invitation: keys.name, share, until, offer: locked, seals };
    const reply = await this.#client.invite(decodeConnectInvitationRequest(request));
    if (reply.status !== "done") return reply;
    return { status: "made", invitation: keys.name, code: codeOf(keys) };
  }

  /** Those of this person that are open, with whoever used them. */
  get made(): ReadonlyArray<SharedInvitationMade> {
    const { state } = this.#sync;
    if (state === undefined) return [];
    if (this.#made?.of !== state) {
      this.#made = { of: state, all: state.invitations.map((head) => this.#madeOf(head)) };
    }
    const noted = this.#noted;
    return this.#made.all.filter(
      ({ invitation, until }) =>
        Date.parse(until) > this.#now() && noted[invitation]?.isOver !== true,
    );
  }

  #madeOf(head: ConnectInvitationHead): SharedInvitationMade {
    const { invitation, share, until } = head;
    const opened = this.#open(head);
    if (opened === undefined) return { invitation, share, until };
    const answers = this.#answersTo(head, opened).map(({ is: _is, ...asker }) => asker);
    const { keys, offer } = opened;
    const { may } = offer.says;
    return { invitation, share, until, opened: { may, code: codeOf(keys), answers } };
  }

  /** The person said yes to somebody who used an invitation. */
  async letIn({
    answer,
    expected,
    hasCompared,
    invitation,
    may,
  }: {
    readonly invitation: string;
    readonly answer: string;
    /** Where it is another than the invitation said. */
    readonly may?: ConnectSharedRight | undefined;
    readonly hasCompared: boolean;
    readonly expected?:
      | {
          readonly offer: string;
          readonly card: string;
          readonly ownCard?: string | undefined;
        }
      | undefined;
  }): Promise<SharedStop | SharedNotCompared | undefined> {
    const isOpen = this.made.some((each) => each.invitation === invitation);
    const head = this.#sync.state?.invitations.find((each) => each.invitation === invitation);
    const opened = head === undefined || !isOpen ? undefined : this.#open(head);
    if (head === undefined || opened === undefined) return NO_ANSWER;
    const asker = this.#answersTo(head, opened).find((each) => each.answer === answer);
    if (asker === undefined || asker.isNo) return NO_ANSWER;
    const { own } = this.#computer;
    if (own === undefined) return NOT_ALLOWED;
    const expectedMatches =
      expected === undefined
        ? true
        : expected.offer === asker.offer &&
          expected.card === asker.card &&
          (expected.ownCard === undefined || expected.ownCard === own.name);
    if (!expectedMatches) return NOT_COMPARED;
    if (asker.mustCompare) {
      if (
        !hasCompared ||
        expected === undefined ||
        expected.offer !== asker.offer ||
        expected.card !== asker.card ||
        expected.ownCard !== own.name
      ) {
        return NOT_COMPARED;
      }
    }
    const { share } = head;
    const right = may ?? opened.offer.says.may;
    const { address, card, is, name } = asker;
    const stop = await this.#sync.say(share, (run) => {
      // Another of this person's computers said yes as well.
      if (run.book.cards[card] !== undefined) return;
      run.give({ may: right, cards: [is], answer, name });
    });
    if (stop !== undefined) return stop;
    this.#end(invitation);
    const person = this.#computer.share(share)?.book.cards[card]?.person;
    if (person !== undefined) this.#computer.addAddresses(share, new Map([[person, address]]));
    return undefined;
  }

  /** A no to somebody who used it, who is told so. */
  async refuse(invitation: string, answer: string): Promise<SharedStop | undefined> {
    const reply = await this.#client.refuse(invitation, answer);
    return reply.status === "done" ? undefined : reply;
  }

  async takeBack(invitation: string): Promise<SharedStop | undefined> {
    this.#end(invitation);
    const reply = await this.#client.takeBack(invitation);
    const isGone = reply.status === "not-taken" && reply.why === "no-answer";
    return reply.status === "done" || isGone ? undefined : reply;
  }

  // What this computer keeps of them.

  get #noted(): AllNoted {
    return this.#store.kept.read<AllNoted>(NOTED) ?? {};
  }

  #note(more: AllNoted): void {
    const now = this.#now();
    const all = Object.entries({ ...this.#noted, ...more });
    // The service names it no longer than that, whatever the clock here says.
    const still = all.filter(([, { until }]) => until + DAY > now);
    this.#store.kept.write(NOTED, Object.fromEntries(still));
  }

  /** Nobody is let in by it any more, also where the service goes on to name it. */
  #end(invitation: string): void {
    const until = this.#now() + CONNECT_INVITATION_MOST.ms;
    const before = this.#noted[invitation] ?? { until, readers: [] };
    this.#note({ [invitation]: { ...before, isOver: true } });
    this.#store.kept.forgetSecret(`${SECRETS}${invitation}`);
  }

  /** Once all was read, and before this computer drops anybody: who can read those that are open. */
  note(): void {
    const { state } = this.#sync;
    this.#made = undefined;
    if (state === undefined) return;
    const noted = this.#noted;
    const named = new Set<string>(state.invitations.map(({ invitation }) => invitation));
    const more = state.invitations.flatMap(({ card, invitation, share, until }) => {
      const kept = this.#computer.share(share);
      if (noted[invitation] !== undefined || kept === undefined) return [];
      const readers = new Set([card, ...(kept.book.people[SHARED_OWNER]?.cards ?? [])]);
      return [[invitation, { until: Date.parse(until), readers: [...readers] }] as const];
    });
    if (more.length > 0) this.#note(Object.fromEntries(more));
    for (const [invitation, { isOver }] of Object.entries(noted)) {
      if (isOver !== true && !named.has(invitation)) this.#end(invitation);
    }
  }

  /**
   * Takes back those that a card of this person's could read which is out by
   * now, for whoever has that computer could stand between the two.
   */
  async tend(): Promise<SharedStop | undefined> {
    const noted = this.#noted;
    this.#made = undefined;
    for (const { invitation, share } of this.#sync.state?.invitations ?? []) {
      const { isOver, readers = [] } = noted[invitation] ?? {};
      const cards = this.#computer.share(share)?.book.cards;
      if (cards === undefined) continue;
      const isGood =
        isOver !== true && readers.every((each) => cards[each]?.person === SHARED_OWNER);
      const stop = isGood ? undefined : await this.takeBack(invitation);
      if (stop !== undefined) return stop;
    }
    return undefined;
  }

  /** Nothing where this computer has no key to it, or where no card of this person's made it. */
  #open(head: ConnectInvitationHead): Opened | undefined {
    const { card, invitation, offer: locked, seal, share } = head;
    const { own } = this.#computer;
    const book = this.#computer.share(share)?.book;
    const random = this.#store.kept.secret(this.#vault, `${SECRETS}${invitation}`);
    const address = this.#address;
    const keys =
      random !== undefined
        ? sharedInvitationOf({ address, random: random.toString("base64url") })
        : seal !== undefined && own !== undefined
          ? openSharedInvitation({ address, name: invitation }, seal, own)
          : undefined;
    const offer = keys === undefined ? undefined : openSharedNote("offer", keys, locked);
    if (keys === undefined || offer === undefined || book === undefined) return undefined;
    const { says } = offer;
    const isOwn =
      says.share === share &&
      says.first === book.first &&
      sharedCardNameOf(says.card) === card &&
      book.cards[card]?.person === SHARED_OWNER;
    return isOwn ? { keys, offer } : undefined;
  }

  /** Those that this computer can read, from somebody who is not in the share already. */
  #answersTo(head: ConnectInvitationHead, { keys, offer }: Opened): ReadonlyArray<AnswerRead> {
    const cards = this.#computer.share(head.share)?.book.cards ?? {};
    return head.answers.flatMap(({ address, answer, at, no }) => {
      const read = openSharedNote("answer", keys, answer);
      if (read === undefined || read.says.offer !== offer.digest) return [];
      const { card: is, name } = read.says;
      const card = sharedCardNameOf(is);
      if (cards[card] !== undefined) return [];
      return [
        {
          address,
          offer: offer.digest,
          answer: sharedDigestOf(answer),
          at,
          card,
          is,
          name,
          isNo: no === true,
          mustCompare: this.#computer.isKnownOtherwise(address, card),
        },
      ];
    });
  }

  // By whoever was invited.

  /** What an invitation says, in whatever it was pasted with. */
  async find(pasted: string): Promise<SharedInvitationFound> {
    const found = await this.#find(pasted);
    if (found.status !== "opened") return found;
    const { answered, from, offer } = found;
    const { may, until } = offer.says;
    return {
      status: "found",
      offer: offer.digest,
      from,
      may,
      until,
      hasAsked: answered !== undefined,
    };
  }

  /** Asks to be let in by it, as somebody who goes by this name. */
  async ask({
    expected,
    hasCompared,
    name,
    pasted,
  }: {
    readonly pasted: string;
    readonly name: string;
    readonly hasCompared: boolean;
    readonly expected?:
      | {
          readonly offer: string;
          readonly card: string;
          readonly ownCard?: string | undefined;
        }
      | undefined;
  }): Promise<{ readonly status: "asked" } | SharedNotCompared | NotFound> {
    const computer = this.#computer;
    const found = await this.#find(pasted);
    if (found.status !== "opened") return found;
    const { answered, from, keys, offer } = found;
    if (answered !== undefined) return { status: "asked" };
    const { own } = computer;
    if (own === undefined) return NOT_ALLOWED;
    const expectedMatches =
      expected === undefined
        ? true
        : expected.offer === offer.digest &&
          expected.card === from.card &&
          (expected.ownCard === undefined || expected.ownCard === own.name);
    if (!expectedMatches) return NOT_COMPARED;
    if (
      from.mustCompare &&
      (!hasCompared ||
        expected === undefined ||
        expected.offer !== offer.digest ||
        expected.card !== from.card ||
        expected.ownCard !== own.name)
    ) {
      return NOT_COMPARED;
    }
    const says = {
      format: CONNECT_SHARED_ANSWER_FORMAT,
      invitation: keys.name,
      offer: offer.digest,
      card: own.card,
      name,
    } as ConnectSharedAnswer;
    const { locked } = lockSharedNote("answer", keys, says, own);
    const { first, share } = offer.says;
    computer.asks({
      invitation: keys.name,
      answer: sharedDigestOf(locked),
      share,
      first,
      from: from.name,
      card: from.card,
    });
    const reply = await this.#client.answer(keys.name, locked);
    return reply.status === "done" ? { status: "asked" } : reply;
  }

  async #find(pasted: string): Promise<NotFound | InvitationOpened> {
    const read = sharedCodeIn(pasted, this.#address);
    if (read.status !== "code") return read;
    const keys = sharedInvitationOf(read.code);
    const reply = await this.#client.invitation(keys.name);
    if (reply.status === "refused") {
      if (reply.kind === "not-found") return { status: "over" };
      return reply.kind === "not-allowed" ? { status: "own" } : reply;
    }
    const { address, answered, offer: locked } = reply.value;
    const offer = openSharedNote("offer", keys, locked);
    if (offer === undefined) return { status: "trouble", trouble: "wrong" };
    const { card: is, name, until } = offer.says;
    if (Date.parse(until) <= this.#now()) return { status: "over" };
    const card = sharedCardNameOf(is);
    const mustCompare = this.#computer.isKnownOtherwise(address, card);
    const from = { name, address, card, mustCompare };
    return { status: "opened", keys, offer, from, ...(answered === undefined ? {} : { answered }) };
  }
}

type NotFound = Exclude<SharedInvitationFound, { readonly status: "found" }>;

/** The code in what was pasted, if it is one for the Octant Connect at this address. */
export function sharedCodeIn(
  pasted: string,
  address: string,
):
  | { readonly status: "code"; readonly code: ConnectInvitationCode }
  | Extract<NotFound, { readonly status: "no-code" | "elsewhere" }> {
  const code = readSharedCode(pasted, sharedDigestOf);
  if (code === undefined || !isConnectAddress(code.address)) return { status: "no-code" };
  return code.address === address
    ? { status: "code", code }
    : { status: "elsewhere", address: code.address };
}

/** Somebody's invitation, once it was read. */
interface InvitationOpened extends Opened {
  readonly status: "opened";
  readonly from: SharedOther;
  /** The digest of what this person answered already. */
  readonly answered?: string;
}

const codeOf = ({ address, random }: SharedInvitationKeys): string =>
  writeSharedCode({ address, random }, sharedDigestOf);
