// What people share with each other through Octant Connect as this computer has
// it: when it looks, what it sends, and everything that a person can do about
// it in a window. It has what one account shares at a time, that of whoever is
// signed in, and does one thing at a time with it.
//
// The Connect sign-in hands it what only that has, as it does for the artifact
// library. docs/design/connect-shared-artifacts.md owns the rules.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type {
  CanvasDesignAssetsOutcome,
  CanvasDesignRunOutcome,
  CanvasVersion,
  CanvasVideoTicketOutcome,
  WindowId,
} from "@octant/contracts";
import type { CanvasLookFontsOutcome } from "@octant/contracts/canvas-look-fonts";
import type {
  ConnectSharedHostAnswer,
  ConnectSharedHostCommand,
  ConnectSharedHostPreview,
  ConnectSharedHostRefusalKind,
  ConnectSharedHostStatus,
  ConnectSharedPageDesignAssetsRequest,
  ConnectSharedPageDesignRunRequest,
  ConnectSharedPageEditAnswer,
  ConnectSharedPageEditCommand,
  ConnectSharedPageGetAnswer,
  ConnectSharedPageHistoryAnswer,
  ConnectSharedPageLookFontsRequest,
  ConnectSharedPageTarget,
  ConnectSharedPageVideoTicketRequest,
} from "@octant/contracts/connect-shared-host";
import type { ConnectShares } from "@octant/contracts/connect-shared-store";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import { connectSharedDeparture } from "@octant/domain/connect-shared-artifact";
import { SHARED_OWNER } from "@octant/domain/connect-shared-book";
import type { CanvasDesignRunTickets } from "../../canvas/canvasDesignPage";
import type { CanvasFontCatalogService } from "../../canvas/canvasFontCatalogService";
import type { ClientPrincipal } from "../../clientPrincipal";
import { publicKeyFingerprint } from "../../hub/hubCrypto";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import type { ConnectAsk } from "../connectAsker";
import { connectKeptName, type ConnectKeptAccount } from "../connectKept";
import { ConnectTurns } from "../connectTurns";
import { turnOver } from "../library/connectLibraryComputer";
import type { ConnectLibraryHost } from "../library/connectLibraryService";
import { LibraryVault } from "../library/connectLibraryVault";
import type { SharedArtifacts, SharedOwnArtifact } from "./connectSharedArtifacts";
import { ConnectSharedClient } from "./connectSharedClient";
import { SharedComputer } from "./connectSharedComputer";
import { sharedCanvasIdOf, SharedGuest, type SharedGuestOptions } from "./connectSharedGuest";
import {
  isMadeHere,
  SharedHome,
  type SharedHomeLook,
  type SharedHomeOptions,
} from "./connectSharedHome";
import {
  sharedCodeIn,
  SharedInvitations,
  type SharedInvitationFound,
  type SharedNotCompared,
} from "./connectSharedInvitations";
import { sharedDigestOf, sharedNumberOf } from "./connectSharedKeys";
import { SharedPeople } from "./connectSharedPeople";
import type { SharedRun } from "./connectSharedRun";
import { SharedBrings } from "./connectSharedSending";
import { sharedHostStatus, sharedRefusalOf } from "./connectSharedStatus";
import { SharedStore, type KeptShare } from "./connectSharedStore";
import { isSharedStopOfAll, SharedSync, type SharedStop } from "./connectSharedSync";

export interface ConnectSharedServiceOptions {
  /** Where what each account shares lies, in a folder of its own. */
  readonly folder: string;
  readonly credentials: ProviderCredentialStore | undefined;
  readonly artifacts: SharedArtifacts;
  /** The pictures, videos and fonts that artifacts show. */
  readonly enclosures: SharedHomeOptions["enclosures"];
  /** The acceptances of the person's other computers that their artifact library knows. */
  readonly knows: () => Iterable<string>;
  readonly now?: () => number;
  /** Only tests have a client, a timer or a shorter patience of their own, */
  readonly client?: (ask: ConnectAsk) => ConnectSharedClient;
  readonly after?: (ms: number, run: () => void) => () => void;
  readonly patienceMs?: number;
  /** and a clock that runs ahead for when a version goes. */
  readonly goesAt?: () => number;
  /** For rendering shared artifacts on their own page and keeping standalone copies. */
  readonly fontCatalog?: CanvasFontCatalogService | undefined;
  readonly designRunTickets?: CanvasDesignRunTickets | undefined;
  readonly issueVideoClipTicket?: SharedGuestOptions["issueVideoClipTicket"];
  readonly createCopy?: SharedGuestOptions["createCopy"];
}

interface Engine {
  readonly client: ConnectSharedClient;
  readonly computer: SharedComputer;
  readonly guest: SharedGuest;
  readonly home: SharedHome;
  readonly invitations: SharedInvitations;
  readonly people: SharedPeople;
  readonly sync: SharedSync;
}

/** What came of keeping an artifact in step, and when that was. */
interface Looked extends SharedHomeLook {
  readonly at: number;
  /** The share was over by then. */
  readonly isOver: boolean;
}

interface Opened {
  readonly path: string;
  readonly store: SharedStore;
  readonly looks: Map<string, Looked>;
  engine?: Engine;
}

/** What the service said last to the account at a path, also where nothing is kept here for it. */
interface Heard {
  readonly path: string;
  triedAt?: number;
  /** When it last answered about shares. */
  answeredAt?: number;
  why?: ConnectSharedHostRefusalKind | undefined;
  state?: ConnectShares;
}

interface Ready {
  readonly opened: Opened;
  readonly engine: Engine;
}

type Command<Kind extends ConnectSharedHostCommand["kind"]> = Extract<
  ConnectSharedHostCommand,
  { readonly kind: Kind }
>;
type Done = Omit<Extract<ConnectSharedHostAnswer, { status: "ok" }>, "shares" | "status">;
type Share = NonNullable<Done["share"]>;
type Invitation = NonNullable<Done["list"]>["invitations"][number];
/** An invitation is for the Octant Connect at that address. */
interface Elsewhere {
  readonly elsewhere: string;
}
type Outcome = Done | Elsewhere | ConnectSharedHostRefusalKind;

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** Several ask at once, and one look answers all of them. */
const JUST_NOW_MS = 5 * SECOND;
/** Connect says when something is new, and this makes up for what it could not say. */
const LOOKS_EVERY_MS = 5 * MINUTE;
/** For somebody who has no part in any share, and for a service that knows none. */
const LOOKS_SELDOM_MS = 60 * MINUTE;
/** After the service did not answer. */
const TRIES_AGAIN_MS = MINUTE;

/** Under which the store has what this person called themselves to others the last time. */
const NAME = "name";
/** Shares whose local artifact was deleted while offline and still wait for a signed `close`. */
const PENDING_CLOSES = "pending-closes";
/** A share with nobody in it and no open invitation is closed after one day. */
const IDLE_EMPTY_MS = 24 * 60 * 60 * 1_000;
/** An artifact that is not shared yet leaves the same way whatever the share will be called. */
const NO_SHARE = "0".repeat(32);

export class ConnectSharedService {
  readonly #options: ConnectSharedServiceOptions;
  readonly #now: () => number;
  readonly #goesAt: () => number;
  readonly #turns: ConnectTurns<"shares-failed">;
  #host: ConnectLibraryHost | undefined;
  #opened: Opened | undefined;
  #heard: Heard | undefined;
  /** The next turn looks: it reads what is new first, or only sends what there is to send. */
  #due: "read" | "send" | undefined;
  /** When there is something to do for a share, and one timer for the first of them. */
  readonly #dues = new Map<string, number>();
  #timer: { readonly at: number; readonly cancel: () => void } | undefined;
  /** Large things go out one after another, and all else gets its turn between two of them. */
  #bringing: Promise<void> | undefined;
  /** What versions show that were made a moment ago is being looked for. */
  readonly #collecting = new Set<Promise<void>>();
  #stopped = false;

  constructor(options: ConnectSharedServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#goesAt = options.goesAt ?? this.#now;
    this.#turns = new ConnectTurns({
      failed: () => {
        this.#close();
        if (this.#heard !== undefined) this.#heard.why = "shares-failed";
        return "shares-failed";
      },
      patienceMs: options.patienceMs,
    });
    // A video is finished, for one, which a version showed already.
    options.enclosures.collector.onMore(() => this.#take("send"));
  }

  /** The Connect sign-in is there, which knows whose shares these are. */
  attach(host: ConnectLibraryHost): void {
    this.#host = host;
  }

  stop(): void {
    this.#stopped = true;
    this.#close();
  }

  /** Once nothing is being read, written or sent any more. */
  async idle(): Promise<void> {
    for (;;) {
      const { last } = this.#turns;
      await last;
      await Promise.all(this.#collecting);
      await this.#bringing;
      // What came after the turn is over begins a moment later.
      await turnOver();
      if (last === this.#turns.last && this.#bringing === undefined) return;
    }
  }

  // Whose shares they are, and what is kept of them.

  #close(): void {
    this.#timer?.cancel();
    this.#timer = undefined;
    this.#dues.clear();
    this.#opened?.store.close();
    this.#opened = undefined;
  }

  #pathOf(account: ConnectKeptAccount): string {
    return join(this.#options.folder, connectKeptName(account));
  }

  /** Nothing where nothing is kept here for whoever is signed in, unless it is to be made. */
  #open({ make = false }: { readonly make?: boolean } = {}): Opened | undefined {
    const account = this.#stopped ? undefined : this.#host?.account();
    const path = account === undefined ? undefined : this.#pathOf(account);
    if (this.#opened !== undefined && this.#opened.path !== path) this.#close();
    if (path === undefined || this.#opened !== undefined) return this.#opened;
    if (!make && !existsSync(path)) return undefined;
    this.#opened = { path, store: new SharedStore(path), looks: new Map() };
    return this.#opened;
  }

  #heardBy(account: ConnectKeptAccount): Heard {
    const path = this.#pathOf(account);
    if (this.#heard?.path !== path) this.#heard = { path };
    return this.#heard;
  }

  /** Requests for one account, which are for nothing once another one is signed in. */
  #client(host: ConnectLibraryHost, isStill: () => boolean): ConnectSharedClient {
    const ask: ConnectAsk = async (request) => (isStill() ? await host.ask(request) : "no-sign-in");
    return this.#options.client?.(ask) ?? new ConnectSharedClient({ ask });
  }

  async #engine(opened: Opened): Promise<Engine | ConnectHostRefusalKind> {
    if (opened.engine !== undefined) return opened.engine;
    const { artifacts, credentials, enclosures } = this.#options;
    const host = this.#host;
    const address = host?.account()?.address;
    if (host === undefined || address === undefined) return "no-sign-in";
    if (credentials === undefined) return "no-key-storage";
    const { looks, store } = opened;
    // Without its keys the books stay, and another card of this computer's is let in again.
    const vault = await LibraryVault.of(credentials, store.kept, () =>
      store.kept.forgetSecrets(),
    ).catch(() => undefined);
    if (vault === undefined) return "no-key-storage";
    const isStill = (): boolean => this.#open() === opened;
    const client = this.#client(host, isStill);
    const now = this.#now;
    const { publicKey, sign } = host.identity();
    const member = publicKeyFingerprint(publicKey);
    const computer = new SharedComputer({ store, vault, sign, now });
    let guestRef: SharedGuest | undefined;
    const sync = new SharedSync({
      computer,
      client,
      circle: async () => (isStill() ? await host.circle() : undefined),
      circleIsNewer: host.circleIsNewer,
      member: () => member,
      knows: () => [...host.matched(), ...this.#options.knows()],
      shown: (share) => guestRef?.shownDigests(share) ?? new Set(),
      needs: (share) => home.isWaiting(share),
      now,
    });
    const brings = new SharedBrings({ client, store, vault, now });
    const home = new SharedHome({
      artifacts,
      brings,
      client,
      computer,
      enclosures,
      sync,
      now: this.#goesAt,
    });
    const invitations = new SharedInvitations({
      address,
      client,
      computer,
      now,
      store,
      sync,
      vault,
    });
    const people = new SharedPeople({ computer, sync });
    const guest = new SharedGuest({
      store,
      computer,
      client,
      sync,
      people,
      now,
      goesAt: this.#goesAt,
      fontCatalog: this.#options.fontCatalog,
      designRunTickets: this.#options.designRunTickets,
      issueVideoClipTicket: this.#options.issueVideoClipTicket,
      enclosures: enclosures.store,
      createCopy: this.#options.createCopy,
    });
    guestRef = guest;
    looks.clear();
    opened.engine = { client, computer, guest, home, invitations, people, sync };
    return opened.engine;
  }

  // Looking.

  /** Connect said that something is new, or something changed here. */
  soon(): void {
    this.#take("read");
  }

  /** The regular look. The sign-in asks for it every few seconds. */
  look(): void {
    const account = this.#host?.account();
    if (account?.ended !== false) return;
    const { triedAt, why } = this.#heardBy(account);
    const hasPart = this.#open() !== undefined;
    const isSeldom = why === "service-older" || (why === undefined && !hasPart);
    const every = isSeldom ? LOOKS_SELDOM_MS : why === undefined ? LOOKS_EVERY_MS : TRIES_AGAIN_MS;
    if (triedAt === undefined || this.#now() - triedAt >= every) this.soon();
  }

  /** Whether Connect tells this computer that something is new. Only one that answered may be told. */
  get listens(): boolean {
    const account = this.#host?.account();
    return account !== undefined && this.#heardBy(account).answeredAt !== undefined;
  }

  #take(what: "read" | "send"): void {
    if (this.#stopped) return;
    const isDue = this.#due !== undefined;
    if (this.#due !== "read") this.#due = what;
    if (isDue) return;
    void this.#turns.take(async () => {
      const due = this.#due;
      this.#due = undefined;
      const ready = due === "read" ? await this.#read() : this.#readBefore();
      if (typeof ready === "object") await this.#send(ready);
    });
  }

  /** What is here, once anything of it was read. */
  #readBefore(): Ready | undefined {
    const opened = this.#open();
    return opened?.engine === undefined ? undefined : { opened, engine: opened.engine };
  }

  /**
   * Reads all that is new, and does what each computer does for the others in
   * a share. Nothing is kept here for somebody who has no part in any, unless
   * this `begins` one: then there is nothing to answer.
   */
  async #read({
    begins = false,
    unlessJustNow = false,
  }: { readonly begins?: boolean; readonly unlessJustNow?: boolean } = {}): Promise<
    Ready | ConnectSharedHostRefusalKind | undefined
  > {
    const host = this.#host;
    const account = host?.account();
    if (host === undefined || account?.ended !== false) return "no-sign-in";
    const heard = this.#heardBy(account);
    const { answeredAt = -Infinity, why } = heard;
    const isFresh = unlessJustNow && why === undefined && this.#now() - answeredAt < JUST_NOW_MS;
    const before = this.#open(begins ? { make: true } : {});
    if (isFresh && !begins) return this.#readBefore();
    heard.triedAt = this.#now();
    if (before === undefined) {
      const refusal = await this.#askWhatIsThere(host, heard);
      if (refusal !== undefined) return refusal;
      if (heard.state?.shares.length === 0) return undefined;
    }
    const opened = before ?? this.#open({ make: true });
    if (opened?.path !== heard.path) return "no-sign-in";
    const engine = await this.#engine(opened);
    if (typeof engine === "string") return (heard.why = engine);
    const refusal = await this.#readWith(engine, begins);
    if (engine.sync.state !== undefined) heard.state = engine.sync.state;
    return this.#hears(heard, refusal) ?? { opened, engine };
  }

  /** For a computer that keeps nothing of a share. */
  async #askWhatIsThere(
    host: ConnectLibraryHost,
    heard: Heard,
  ): Promise<ConnectHostRefusalKind | undefined> {
    if ((await host.circle()) === undefined) return this.#hears(heard, "not-allowed");
    const account = host.account();
    const isStill = () =>
      this.#stopped || account === undefined ? false : this.#pathOf(account) === heard.path;
    const reply = await this.#client(host, isStill).state();
    if (reply.status === "ok") {
      heard.state = reply.value;
      return this.#hears(heard, undefined);
    }
    return this.#hears(heard, reply.kind === "not-found" ? "service-older" : reply.kind);
  }

  async #readWith(
    { guest, home, invitations, sync }: Engine,
    begins: boolean,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const refusal = await sync.read({ begins });
    if (refusal !== undefined) return refusal;
    invitations.note();
    const stop = (await sync.tend()) ?? (await invitations.tend());
    if (typeof stop === "string") return stop;
    if (stop !== undefined && isSharedStopOfAll(stop)) return stop.kind;
    home.find();
    guest.reconcile();
    return undefined;
  }

  /** What came of asking the service. */
  #hears<Why extends ConnectHostRefusalKind>(heard: Heard, why: Why | undefined): Why | undefined {
    heard.why = why;
    if (why === "not-signed-in") this.#host?.ended();
    if (why !== undefined) return why;
    const isFirst = heard.answeredAt === undefined;
    heard.answeredAt = this.#now();
    if (isFirst) this.#host?.keepsChanged();
    return undefined;
  }

  // Keeping what this person shares in step.

  /** What was looked after longest ago goes first, and whatever waits meanwhile comes before the rest. */
  async #send(ready: Ready): Promise<void> {
    const { engine, opened } = ready;
    const { computer, guest, sync } = engine;
    const at = (share: string): number => opened.looks.get(share)?.at ?? 0;
    const shares = [...computer.shares.values()]
      .filter((kept) => this.#isToTend(ready, kept))
      .map(({ book }) => book.share)
      .toSorted((one, other) => at(one) - at(other));
    for (const share of shares) {
      const { state } = await this.#tend(ready, share);
      if (!this.#isStill(opened)) return;
      if (state.kind === "stopped" && isSharedStopOfAll(state.stop)) {
        this.#hearsNow(state.stop.kind);
        return;
      }
      await turnOver();
      if (this.#turns.isWaitedFor && share !== shares.at(-1)) return this.#take("send");
    }
    // Send any pending guest edits on cadence as well.
    const guestShares = [...computer.shares.values()]
      .filter((kept) => kept.guest?.draft !== undefined && kept.end === undefined)
      .map(({ book }) => book.share);
    for (const share of guestShares) {
      const outcome = await guest.tend(
        share,
        () => !this.#turns.isWaitedFor && this.#isStill(opened),
      );
      if (!this.#isStill(opened)) return;
      if (outcome.state === "waiting") {
        this.#setDue(share, outcome.next);
      } else if (outcome.state === "stopped") {
        if (isSharedStopOfAll(outcome.stop)) {
          this.#hearsNow(outcome.stop.kind);
          return;
        }
        this.#setDue(share, outcome.next);
      } else {
        this.#setDue(share, undefined);
      }
      await turnOver();
      if (this.#turns.isWaitedFor && share !== guestShares.at(-1)) return this.#take("send");
    }
    if (!this.#isStill(opened)) return;
    // Drain shares whose local artifact was deleted for good (even if offline earlier).
    await this.#drainPendingCloses(ready);
    if (!this.#isStill(opened)) return;

    // Auto-close any owned share that has had nobody in it and no open invitation for a day.
    await this.#closeIdleEmpty(ready);
    if (!this.#isStill(opened)) return;

    guest.reconcile();
    sync.sweep();
    for (const share of opened.looks.keys()) {
      if (computer.share(share) === undefined) opened.looks.delete(share);
    }
    this.#bringSoon();
  }

  async #drainPendingCloses({ engine, opened }: Ready): Promise<void> {
    const raw =
      opened.store.kept.read<
        ReadonlyArray<string | { readonly share: string; readonly next?: string }>
      >(PENDING_CLOSES) ?? [];
    if (raw.length === 0) return;
    const remaining: Array<string | { readonly share: string; readonly next?: string }> = [];
    for (const item of raw) {
      const share = typeof item === "string" ? item : item.share;
      const next = (typeof item === "string" ? undefined : item.next) as Share | undefined;
      const kept = engine.computer.share(share);
      if (kept === undefined || kept.end !== undefined) continue;
      const stop = await endShare(engine, share, "close", next);
      if (stop !== undefined && isSharedStopOfAll(stop)) {
        remaining.push(item);
        continue;
      }
      if (engine.computer.share(share)?.end === undefined) remaining.push(item);
    }
    opened.store.kept.write(PENDING_CLOSES, remaining);
  }

  async #closeIdleEmpty({ engine }: Ready): Promise<void> {
    const { computer, invitations, sync } = engine;
    const now = this.#now();
    for (const kept of computer.shares.values()) {
      const { book, end, home } = kept;
      if (end !== undefined || home === undefined || !computer.isOwnersIn(kept)) continue;
      const { head, trouble } = sync.there(book.share);
      if (trouble !== undefined || head?.held === true || head?.stopped === true) continue;
      const hasGuests = SharedPeople.count(kept) > 0;
      const hasInvites = invitations.made.some((inv) => inv.share === book.share);
      if (hasGuests || hasInvites) {
        if (home.emptySince !== undefined) {
          const { emptySince: _clear, ...rest } = home;
          computer.setHome(book.share, rest);
        }
        continue;
      }
      if (home.emptySince === undefined) {
        computer.setHome(book.share, { ...home, emptySince: now });
        continue;
      }
      if (now - home.emptySince >= IDLE_EMPTY_MS) {
        await endShare(engine, book.share, "close");
      }
    }
  }

  // Lifecycle hooks: artifact deletion, sign-out, computer removal, account deletion.

  /**
   * Deleting an artifact (or its thread or Project) closes its share. When the
   * service is away, the close is queued and sent as soon as it can be.
   */
  purged(canvasIds: ReadonlyArray<string>): void {
    const gone = new Set(canvasIds);
    if (gone.size === 0) return;
    const opened = this.#open();
    if (opened === undefined) return;
    const toClose: string[] = [];
    for (const kept of opened.store.shares.values()) {
      if (kept.end === undefined && kept.home !== undefined && gone.has(kept.home.canvasId)) {
        toClose.push(kept.book.share);
      }
    }
    if (toClose.length === 0) return;
    const existing = opened.store.kept.read<ReadonlyArray<string>>(PENDING_CLOSES) ?? [];
    const merged = [...new Set([...existing, ...toClose])];
    opened.store.kept.write(PENDING_CLOSES, merged);
    this.soon();
  }

  /** How many open shares and people would lose access if these artifacts are deleted. */
  sharedPeopleCount(canvasIds: ReadonlyArray<string>): {
    readonly shares: number;
    readonly people: number;
  } {
    const targets = new Set(canvasIds);
    if (targets.size === 0) return { shares: 0, people: 0 };
    const opened = this.#open();
    if (opened === undefined) return { shares: 0, people: 0 };
    let shares = 0;
    let people = 0;
    for (const kept of opened.store.shares.values()) {
      if (kept.end !== undefined || kept.home === undefined || !targets.has(kept.home.canvasId)) {
        continue;
      }
      shares += 1;
      people += SharedPeople.count(kept);
    }
    return { shares, people };
  }

  /** Open shares where this computer is the only computer of this person in the share. */
  lastComputerShares(): { readonly own: number; readonly others: number } {
    const engine = this.#readBefore()?.engine;
    const ownCard = engine?.computer.own?.name;
    if (engine === undefined || ownCard === undefined) return { own: 0, others: 0 };
    let own = 0;
    let others = 0;
    for (const kept of engine.computer.shares.values()) {
      if (kept.end !== undefined || kept.isMet !== true) continue;
      const person = engine.computer.personIn(kept);
      if (person === undefined) continue;
      const cards = kept.book.people[person]?.cards ?? [];
      if (cards.length === 1 && cards[0] === ownCard) {
        if (person === SHARED_OWNER) own += 1;
        else others += 1;
      }
    }
    return { own, others };
  }

  /**
   * Signs `close` / `left` before this computer signs out or the account is
   * deleted at once. With `all: true` (immediate account deletion or signing
   * out everywhere), ends every open share; otherwise ends only those where
   * this computer is the last computer of this person in the share.
   */
  async leaving({ all = false }: { readonly all?: boolean } = {}): Promise<void> {
    await this.#turns.inTime(undefined, async () => {
      const ready = await this.#ensureOpen();
      if (typeof ready !== "object") return;
      const { engine } = ready;
      const { computer } = engine;
      const ownCard = computer.own?.name;
      if (ownCard === undefined) return;
      for (const kept of computer.shares.values()) {
        if (kept.end !== undefined || kept.isMet !== true) continue;
        const person = computer.personIn(kept);
        if (person === undefined) continue;
        const cards = kept.book.people[person]?.cards ?? [];
        const isLast = cards.length === 1 && cards[0] === ownCard;
        if (!all && !isLast) continue;
        await endShare(engine, kept.book.share, person === SHARED_OWNER ? "close" : "left");
      }
    });
  }

  /**
   * Checks before taking another computer off the signed list whether those
   * computers are the only ones in any open share of this person's.
   */
  async takingOff(
    members: ReadonlyArray<string>,
    { anyway }: { readonly anyway: boolean },
  ): Promise<"shares-last" | undefined> {
    if (anyway || members.length === 0) return undefined;
    const removed = new Set(members);
    const result = await this.#turns.inTime(undefined, async () => {
      const ready = await this.#read({ unlessJustNow: true });
      if (typeof ready !== "object") return undefined;
      const { computer, sync } = ready.engine;
      // Any share waiting solely on computers being removed has no surviving computer in it.
      for (const head of sync.state?.shares ?? []) {
        if (head.stopped === true || head.leaving === true) continue;
        const waits = head.waitsFor;
        if (waits !== undefined && waits.length > 0) {
          const allRemoved = waits.every((card) => {
            const member = computer.memberOf(card);
            return member !== undefined && removed.has(member);
          });
          if (allRemoved) return "shares-last" as const;
        }
      }
      return undefined;
    });
    return result === "shares-last" ? "shares-last" : undefined;
  }

  readonly #isStill = (opened: Opened): boolean => this.#open() === opened;

  /** One of this person's own. Of one that is over, once more after that, and while something waits. */
  #isToTend({ engine, opened }: Ready, { book, end, home }: KeptShare): boolean {
    if (home === undefined) return false;
    const { share } = book;
    return (
      end === undefined || opened.looks.get(share)?.isOver !== true || engine.home.isWaiting(share)
    );
  }

  async #tend({ engine, opened }: Ready, share: string): Promise<SharedHomeLook> {
    const isOver = engine.computer.share(share)?.end !== undefined;
    const goesOn = () => !this.#turns.isWaitedFor && this.#isStill(opened);
    const look = await engine.home.tend(share, goesOn);
    if (!this.#isStill(opened)) return look;
    opened.looks.set(share, { ...look, at: this.#now(), isOver });
    this.#setDue(share, look.next);
    return look;
  }

  #hearsNow(why: ConnectHostRefusalKind): void {
    const account = this.#host?.account();
    if (account !== undefined) this.#hears(this.#heardBy(account), why);
  }

  #setDue(share: string, at: number | undefined): void {
    if (at === undefined) this.#dues.delete(share);
    else this.#dues.set(share, at);
    const first = this.#dues.size === 0 ? undefined : Math.min(...this.#dues.values());
    if (first === this.#timer?.at) return;
    this.#timer?.cancel();
    this.#timer = undefined;
    if (first === undefined || this.#stopped) return;
    const cancel = this.#after(Math.max(0, first - this.#goesAt()), () => {
      this.#timer = undefined;
      // The look says anew when there is something to do.
      this.#dues.clear();
      this.soon();
    });
    this.#timer = { at: first, cancel };
  }

  #after(ms: number, run: () => void): () => void {
    if (this.#options.after !== undefined) return this.#options.after(ms, run);
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  }

  /** An artifact has another version. What that shows is kept as it is now, also where it goes later. */
  versionMade(version: CanvasVersion): void {
    const canvasId = String(version.canvasId);
    const opened = this.#open();
    const shares = [...(opened?.store.shares.values() ?? [])].filter(
      ({ end, home }) => home?.canvasId === canvasId && end === undefined,
    );
    if (opened === undefined || shares.length === 0) return;
    if (!isMadeHere(version)) {
      // Another of the person's computers made it, and what others wrote may go on from it.
      const isBehind = shares.some(
        ({ book }) => opened.looks.get(book.share)?.state.kind === "behind",
      );
      if (isBehind) this.soon();
      return;
    }
    const collecting = this.#options.enclosures.collector
      .collect({
        canvasId,
        versionId: String(version.versionId),
        madeAt: Date.parse(version.createdAt),
        definition: version.definition,
        isLocal: true,
      })
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => this.#collecting.delete(collecting));
    this.#collecting.add(collecting);
    if (opened.engine === undefined) return this.soon();
    const at = opened.engine.home.made(canvasId);
    for (const { book } of shares) this.#setDue(book.share, at);
  }

  #bringSoon(): void {
    this.#bringing ??= this.#bringAll()
      .catch(() => undefined)
      .finally(() => {
        this.#bringing = undefined;
      });
  }

  async #bringAll(): Promise<void> {
    for (;;) {
      const came = await this.#turns.take(() => this.#bringNext());
      if (came !== "more") return;
    }
  }

  /** One large thing that a version shows, and that version once it is there. */
  async #bringNext(): Promise<"more" | "nothing"> {
    const ready = this.#readBefore();
    if (ready === undefined) return "nothing";
    const { engine, opened } = ready;
    const goesOn = () => !this.#turns.isWaitedFor && this.#isStill(opened);
    for (const share of opened.looks.keys()) {
      const came = await engine.home.bring(share, goesOn);
      if (!this.#isStill(opened)) return "nothing";
      if (came.status === "waits") return "more";
      if (came.status === "more") {
        await this.#tend(ready, share);
        return "more";
      }
      // The next look tells why nothing more goes there, and tries again.
      if (came.status !== "nothing") return "nothing";
    }
    return "nothing";
  }

  // How it stands.

  status(): ConnectSharedHostStatus {
    const account = this.#host?.account();
    const opened = this.#open();
    const heard = account === undefined ? undefined : this.#heardBy(account);
    const engine = opened?.engine;
    return sharedHostStatus({
      address: account?.address,
      why: account?.ended === false ? heard?.why : "no-sign-in",
      lookedAt: heard?.answeredAt,
      state: engine?.sync.state ?? heard?.state,
      name: opened?.store.kept.read(NAME),
      now: this.#now(),
      open:
        opened === undefined || engine === undefined
          ? undefined
          : {
              ...engine,
              store: opened.store,
              looks: opened.looks,
              titleOf: this.#options.artifacts.title,
            },
      entryOf: (member) => this.#host?.entryOf(member),
    });
  }

  // What the person asks for.

  async command(command: ConnectSharedHostCommand): Promise<ConnectSharedHostAnswer> {
    const done =
      command.kind === "numbers"
        ? // It takes a moment, and nothing else waits for it.
          { numbers: await Promise.all(command.cards.map(sharedNumberOf)) }
        : await this.#turns.inTime("shares-busy" as const, () => this.#do(command));
    const shares = this.status();
    if (typeof done === "string") return { status: "refused", kind: done, shares };
    if ("elsewhere" in done) {
      const { elsewhere: address } = done;
      return { status: "refused", kind: "invitation-elsewhere", address, shares };
    }
    return { status: "ok", shares, ...done };
  }

  async #do(
    command: Exclude<ConnectSharedHostCommand, { readonly kind: "numbers" }>,
  ): Promise<Outcome> {
    switch (command.kind) {
      case "look": {
        const ready = await this.#read({ unlessJustNow: true });
        this.#take("send");
        return typeof ready === "string" ? ready : {};
      }
      case "preview":
        return await this.#preview(command.canvasId);
      case "share":
        return await this.#share(command);
      case "take-back":
        return await this.#change(({ invitations }) => invitations.takeBack(command.invitation));
      case "let-in":
        return await this.#change(({ invitations }) => invitations.letIn(command));
      case "refuse":
        return await this.#change(({ invitations }) =>
          invitations.refuse(command.invitation, command.answer),
        );
      case "list":
        return await this.#list(command.share);
      case "change-right":
        return await this.#change(({ people }) => people.changeRight(command, command.may));
      case "end":
        return await this.#change(({ people }) => people.end(command));
      case "stop":
        return await this.#change((engine) => endShare(engine, command.share, "close"));
      case "both-seen":
        return this.#bothSeen(command.share);
      case "find":
        return await this.#find(command.pasted);
      case "ask":
        return await this.#ask(command);
      case "leave":
        return await this.#change((engine) => leaveShares(engine, command));
      case "begin-anew":
        return await this.#beginAnew(command.shares);
      case "keep-copy":
        return await this.#keepCopy(command.from);
      case "discard-work":
        return this.#discardWork(command.workId);
      case "close-preview":
        return await this.#closePreview(command.share);
    }
  }

  // Reading and editing a shared artifact on its own page.

  async pageGet(target: ConnectSharedPageTarget): Promise<ConnectSharedPageGetAnswer> {
    const ready = await this.#turns.inTime("shares-busy" as const, () => this.#ensureOpen());
    if (typeof ready !== "object") {
      const canvasId =
        target.kind === "share" ? sharedCanvasIdOf(target.share) : sharedCanvasIdOf(target.workId);
      return {
        outcome: {
          kind: "unavailable",
          canvasId,
          reason: "Sign in to Octant Connect to open shared artifacts.",
        },
      };
    }
    return await this.#turns
      .inTime("shares-busy" as const, async () => {
        return await ready.engine.guest.get(target);
      })
      .then((answer) =>
        typeof answer === "string"
          ? {
              outcome: {
                kind: "unavailable",
                canvasId:
                  target.kind === "share"
                    ? sharedCanvasIdOf(target.share)
                    : sharedCanvasIdOf(target.workId),
                reason: "Octant is busy with another sharing request. Try again in a moment.",
              },
            }
          : answer,
      );
  }

  async pageHistory(share: string): Promise<ConnectSharedPageHistoryAnswer> {
    const canvasId = sharedCanvasIdOf(share);
    const unavailable: ConnectSharedPageHistoryAnswer = {
      outcome: { kind: "unavailable", canvasId, reason: "This shared artifact is unavailable." },
      isCapped: false,
      passedOver: [],
      authors: {},
    };
    const answer = await this.#turns.inTime("shares-busy" as const, async () => {
      const ready = await this.#ensureOpen();
      if (typeof ready !== "object") return unavailable;
      return await ready.engine.guest.history(share);
    });
    return typeof answer === "string" ? unavailable : answer;
  }

  async pageDesignAssets(
    request: ConnectSharedPageDesignAssetsRequest,
  ): Promise<CanvasDesignAssetsOutcome> {
    const canvasId =
      request.target.kind === "share"
        ? sharedCanvasIdOf(request.target.share)
        : sharedCanvasIdOf(request.target.workId);
    const answer = await this.#turns.inTime("shares-busy" as const, async () => {
      const ready = await this.#ensureOpen();
      if (typeof ready !== "object") {
        return { kind: "unavailable" as const, canvasId, reason: "Shared artifact unavailable." };
      }
      return await ready.engine.guest.designAssets(request);
    });
    return typeof answer === "string"
      ? { kind: "unavailable", canvasId, reason: "Octant is busy. Try again in a moment." }
      : answer;
  }

  async pageLookFonts(request: ConnectSharedPageLookFontsRequest): Promise<CanvasLookFontsOutcome> {
    const canvasId =
      request.target.kind === "share"
        ? sharedCanvasIdOf(request.target.share)
        : sharedCanvasIdOf(request.target.workId);
    const answer = await this.#turns.inTime("shares-busy" as const, async () => {
      const ready = await this.#ensureOpen();
      if (typeof ready !== "object") {
        return { kind: "unavailable" as const, canvasId, reason: "Shared artifact unavailable." };
      }
      return await ready.engine.guest.lookFonts(request);
    });
    return typeof answer === "string"
      ? { kind: "unavailable", canvasId, reason: "Octant is busy. Try again in a moment." }
      : answer;
  }

  async pageDesignRun(request: ConnectSharedPageDesignRunRequest): Promise<CanvasDesignRunOutcome> {
    const canvasId =
      request.target.kind === "share"
        ? sharedCanvasIdOf(request.target.share)
        : sharedCanvasIdOf(request.target.workId);
    const answer = await this.#turns.inTime("shares-busy" as const, async () => {
      const ready = await this.#ensureOpen();
      if (typeof ready !== "object") {
        return { kind: "unavailable" as const, canvasId, reason: "Shared artifact unavailable." };
      }
      return await ready.engine.guest.designRun(request);
    });
    return typeof answer === "string"
      ? { kind: "unavailable", canvasId, reason: "Octant is busy. Try again in a moment." }
      : answer;
  }

  async pageVideoTicket(
    request: ConnectSharedPageVideoTicketRequest,
    holder: {
      readonly windowId: WindowId;
      readonly principal: ClientPrincipal;
      readonly sessionNow?: () => number;
    },
  ): Promise<CanvasVideoTicketOutcome> {
    const canvasId =
      request.target.kind === "share"
        ? sharedCanvasIdOf(request.target.share)
        : sharedCanvasIdOf(request.target.workId);
    const answer = await this.#turns.inTime("shares-busy" as const, async () => {
      const ready = await this.#ensureOpen();
      if (typeof ready !== "object") {
        return { kind: "unavailable" as const, canvasId, reason: "Shared artifact unavailable." };
      }
      return await ready.engine.guest.videoTicket(request, holder);
    });
    return typeof answer === "string"
      ? { kind: "unavailable", canvasId, reason: "Octant is busy. Try again in a moment." }
      : answer;
  }

  async pageEdit(
    share: string,
    edit: ConnectSharedPageEditCommand,
  ): Promise<ConnectSharedPageEditAnswer> {
    const answer = await this.#turns.inTime("shares-busy" as const, async () => {
      const ready = await this.#ensureOpen();
      if (typeof ready !== "object") {
        return {
          kind: "denied" as const,
          denialCode: "unavailable" as const,
          message: "Sign in to Octant Connect to edit shared artifacts.",
        };
      }
      const { dueAt, result } = await ready.engine.guest.edit(share, edit);
      if (dueAt !== undefined) this.#setDue(share, dueAt);
      return result;
    });
    const result =
      typeof answer === "string"
        ? {
            kind: "denied" as const,
            denialCode: "unavailable" as const,
            message: "Octant is busy with another sharing request. Try again in a moment.",
          }
        : answer;
    return { result, shares: this.status() };
  }

  /** Ensures the local store & engine are open without requiring a network round-trip. */
  async #ensureOpen(): Promise<Ready | ConnectSharedHostRefusalKind | undefined> {
    const existing = this.#readBefore();
    if (existing !== undefined) return existing;
    const opened = this.#open();
    if (opened === undefined) return await this.#read({ unlessJustNow: true });
    const engine = await this.#engine(opened);
    return typeof engine === "string" ? engine : { opened, engine };
  }

  /** Changes something once all that is new was read, and reads once more so that it shows at once. */
  async #change(
    run: (engine: Engine) => Promise<SharedStop | { readonly status: NotDone } | undefined>,
  ): Promise<Outcome> {
    const ready = await this.#read();
    if (typeof ready === "string") return ready;
    if (ready === undefined) return "share-over";
    const stop = await run(ready.engine);
    await this.#read();
    this.#take("send");
    return stop === undefined ? {} : refusalOf(stop);
  }

  // Sharing an artifact.

  /** The artifact as it stands in a thread here, or why it does not go to others. */
  #ownOf(canvasId: string): SharedOwnArtifact | ConnectSharedHostRefusalKind {
    const here = this.#options.artifacts.read(canvasId);
    if (here === undefined) return "artifact-elsewhere";
    if (here.stays === undefined) return here;
    return here.stays === "plan" ? "artifact-in-plan" : "artifact-stays";
  }

  /** What is taken out of it when it leaves. Also without the service, which this asks as well. */
  async #preview(canvasId: string): Promise<Outcome> {
    const here = this.#ownOf(canvasId);
    if (typeof here === "string") return here;
    await this.#read({ unlessJustNow: true });
    const engine = this.#readBefore()?.engine;
    const share = engine === undefined ? undefined : shareOf(engine, canvasId)?.book.share;
    const known = engine?.people.known(share) ?? [];
    return {
      ...(share === undefined ? {} : { share: share as Share }),
      preview: { leaves: leavesOf(here, canvasId, share), known },
    };
  }

  /** With one more person: somebody that is known already, or whoever an invitation is sent to. */
  async #share({ canvasId, known, may, name }: Command<"share">): Promise<Outcome> {
    const here = this.#ownOf(canvasId);
    if (typeof here === "string") return here;
    if (leavesOf(here, canvasId).kind === "held-back") return "artifact-held-back";
    const ready = await this.#read({ begins: true });
    if (typeof ready !== "object") return ready ?? "unavailable";
    const { engine, opened } = ready;
    opened.store.kept.write(NAME, name);
    const share = await this.#shareFor(ready, canvasId, name);
    if ("why" in share) return share.why;
    const stop =
      known === undefined
        ? await engine.invitations.invite({ share: share.share, may, name })
        : await engine.people.give(share.share, known, may);
    await this.#read();
    this.#take("send");
    if (stop === undefined) return { share: share.share };
    return stop.status === "made" ? { share: share.share, code: stop.code } : refusalOf(stop);
  }

  /** The one that the artifact is shared by, begun with its first version where there is none. */
  async #shareFor(
    ready: Ready,
    canvasId: string,
    name: string,
  ): Promise<{ readonly share: Share } | { readonly why: ConnectSharedHostRefusalKind }> {
    const { engine } = ready;
    const { computer, sync } = engine;
    const has = shareOf(engine, canvasId);
    if (has !== undefined) {
      const { share } = has.book;
      const { head, trouble } = sync.there(share);
      if (trouble !== undefined) return { why: refusalOf({ status: "trouble", trouble }) };
      if (head?.held === true) return { why: "share-held" };
      return head?.stopped === true ? { why: "share-over" } : { share: share as Share };
    }
    const begun = await sync.begin({ canvasId, name });
    if (begun.status !== "begun") return { why: refusalOf(begun) };
    const { share } = begun;
    computer.setHome(share, { canvasId });
    // Nobody is asked into a share that has nothing in it.
    const { state } = await engine.home.tend(share);
    if (computer.share(share)?.book.versions.length !== 0) return { share: share as Share };
    await endShare(engine, share, "close");
    switch (state.kind) {
      case "too-large":
        return { why: "artifact-too-large" };
      case "held-back":
        return { why: "artifact-held-back" };
      case "stays":
        return { why: state.why === "plan" ? "artifact-in-plan" : "artifact-stays" };
      case "stopped":
        return { why: refusalOf(state.stop) };
      default:
        return { why: "shares-wait" };
    }
  }

  // Who is in it.

  /** Also without the service, as this computer knows it. */
  async #list(share: Share): Promise<Outcome> {
    const read = await this.#read({ unlessJustNow: true });
    const engine = this.#readBefore()?.engine;
    const kept = engine?.computer.share(share);
    const isIn = kept !== undefined && engine?.computer.personIn(kept) !== undefined;
    if (engine === undefined || !isIn) return typeof read === "string" ? read : "share-over";
    const made = engine.invitations.made.filter((each) => each.share === share);
    const invitations = made.map(({ invitation, opened, until }) => {
      const { code, may } = opened ?? {};
      return { invitation, until, ...(opened === undefined ? {} : { code, may }) } as Invitation;
    });
    return { list: { share, people: engine.people.in(kept), invitations } };
  }

  #bothSeen(share: string): Outcome {
    const engine = this.#readBefore()?.engine;
    if (engine === undefined) return {};
    const home = engine.computer.share(share)?.home;
    if (home !== undefined) {
      const { both: _both, ...rest } = home;
      engine.computer.setHome(share, rest);
    }
    engine.guest.markBothSeen(share);
    return {};
  }

  async #keepCopy(from: Command<"keep-copy">["from"]): Promise<Outcome> {
    const ready = await this.#ensureOpen();
    if (typeof ready !== "object") return ready ?? "share-over";
    const outcome = await ready.engine.guest.keepCopy(from);
    if (outcome.status === "refused") return outcome.kind;
    const { canvasId, threadId, title } = outcome.copied;
    return { copied: { canvasId, threadId, title } };
  }

  #discardWork(workId: string): Outcome {
    const opened = this.#open();
    if (opened === undefined) return {};
    opened.store.deleteWork(workId);
    return {};
  }

  async #closePreview(share: string): Promise<Outcome> {
    await this.#read({ unlessJustNow: true });
    const engine = this.#readBefore()?.engine;
    const kept = engine?.computer.share(share);
    if (engine === undefined || kept === undefined || !engine.computer.isOwnersIn(kept)) {
      return "share-over";
    }
    const canvasId = kept.home?.canvasId;
    const here = canvasId === undefined ? undefined : this.#options.artifacts.read(canvasId);
    const mayLack = here === undefined || here.stays !== undefined;
    if (!mayLack) return { closePreview: { mayLack: false, writers: [] } };
    const seen = new Set<number>();
    const writers: Array<{
      readonly name?: string | undefined;
      readonly address?: string | undefined;
    }> = [];
    for (const at of kept.book.versions) {
      if (at.person === SHARED_OWNER || seen.has(at.person)) continue;
      seen.add(at.person);
      writers.push(engine.people.who(kept, at.person));
    }
    return {
      closePreview: {
        mayLack: true,
        writers: writers as NonNullable<Done["closePreview"]>["writers"],
      },
    };
  }

  async #beginAnew(shares: ReadonlyArray<Share>): Promise<Outcome> {
    const ready = await this.#read({ begins: true });
    if (typeof ready !== "object") return ready ?? "unavailable";
    const { engine } = ready;
    const { computer, people, sync } = engine;
    const results: NonNullable<Done["begunAnew"]>[number][] = [];
    for (const oldShare of shares) {
      const kept = computer.share(oldShare);
      if (kept === undefined || !computer.isOwnersIn(kept)) continue;
      const canvasId = kept.home?.canvasId;
      if (canvasId === undefined) continue;
      const ownerName =
        people.who(kept, SHARED_OWNER).name ??
        ready.opened.store.kept.read<string>(NAME) ??
        "Owner";
      const begun = await sync.begin({
        canvasId,
        name: ownerName,
        after: { share: oldShare, place: kept.book.place, entry: kept.book.last },
      });
      if (begun.status !== "begun") return refusalOf(begun);
      const nextShare = begun.share as Share;
      computer.setHome(nextShare, { canvasId });
      // Send the standing version first so nobody enters an empty share.
      await engine.home.tend(nextShare);
      if ((computer.share(nextShare)?.book.versions.length ?? 0) === 0) {
        await endShare(engine, nextShare, "close");
        return "shares-wait";
      }
      // Give the new share to every guest who is in the old one; anyone unknown to the service needs a new invitation.
      const reinvite: Array<{
        readonly name?: string | undefined;
        readonly address?: string | undefined;
      }> = [];
      for (let person = 1; person < kept.book.people.length; person += 1) {
        const entry = kept.book.people[person];
        if (entry === undefined || !entry.isIn || entry.may === "own") continue;
        const stop = await people.give(nextShare, { share: oldShare, person }, entry.may);
        if (stop !== undefined) {
          if (stop.status !== "not-met" && isSharedStopOfAll(stop)) return refusalOf(stop);
          reinvite.push(people.who(kept, person));
        }
      }
      const closeStop = await endShare(engine, oldShare, "close", nextShare);
      if (closeStop !== undefined || computer.share(oldShare)?.end === undefined) {
        const existing =
          ready.opened.store.kept.read<
            ReadonlyArray<string | { readonly share: string; readonly next?: string }>
          >(PENDING_CLOSES) ?? [];
        const has = existing.some(
          (item) => (typeof item === "string" ? item : item.share) === oldShare,
        );
        if (!has) {
          ready.opened.store.kept.write(PENDING_CLOSES, [
            ...existing,
            { share: oldShare, next: nextShare },
          ]);
        }
      }
      results.push({
        from: oldShare,
        next: nextShare,
        reinvite: reinvite as NonNullable<Done["begunAnew"]>[number]["reinvite"],
      });
    }
    await this.#read();
    this.#take("send");
    return { begunAnew: results };
  }

  // Somebody else's invitation.

  /** What it says. Nothing is kept here before it is one that can be read. */
  async #find(pasted: string): Promise<Outcome> {
    const host = this.#host;
    const account = host?.account();
    if (host === undefined || account?.ended !== false) return "no-sign-in";
    const code = sharedCodeIn(pasted, account.address);
    if (code.status !== "code") return elsewhereOr(code);
    if ((await host.circle()) === undefined) return "not-allowed";
    const opened = this.#open({ make: true });
    const engine = opened === undefined ? "no-sign-in" : await this.#engine(opened);
    if (typeof engine === "string") return engine;
    const found = await engine.invitations.find(pasted);
    if (found.status !== "found") return elsewhereOr(found);
    const { from, hasAsked, may, until } = found;
    const { mustCompare, ...who } = from;
    return {
      found: {
        ...who,
        may,
        until,
        ...(mustCompare ? { mustCompare: true } : {}),
        ...(hasAsked ? { hasAsked: true } : {}),
      } as NonNullable<Done["found"]>,
    };
  }

  /** Asks to be let in by it. */
  async #ask({ hasCompared, name, pasted }: Command<"ask">): Promise<Outcome> {
    const ready = await this.#read({ begins: true });
    if (typeof ready !== "object") return ready ?? "unavailable";
    const { engine, opened } = ready;
    opened.store.kept.write(NAME, name);
    const asked = await engine.invitations.ask({ hasCompared, name, pasted });
    await this.#read();
    return asked.status === "asked" ? {} : elsewhereOr(asked);
  }
}

/** Why something that a person asked for was not done, beside what the service says. */
type NotDone = "no-code" | "not-compared" | "not-met" | "over" | "own";

const NOT_DONE: Readonly<Record<NotDone, ConnectSharedHostRefusalKind>> = {
  "no-code": "invitation-mistyped",
  "not-compared": "not-compared",
  "not-met": "not-met",
  over: "invitation-over",
  own: "invitation-own",
};

function refusalOf(stop: SharedStop | { readonly status: NotDone }): ConnectSharedHostRefusalKind {
  switch (stop.status) {
    case "refused":
    case "not-taken":
    case "trouble":
      return sharedRefusalOf(stop);
    default:
      return NOT_DONE[stop.status];
  }
}

const elsewhereOr = (
  found: Exclude<SharedInvitationFound, { readonly status: "found" }> | SharedNotCompared,
): Elsewhere | ConnectSharedHostRefusalKind =>
  found.status === "elsewhere" ? { elsewhere: found.address } : refusalOf(found);

/** The share of an artifact that goes on, where this computer knows of one. */
const shareOf = ({ computer }: Engine, canvasId: string): KeptShare | undefined =>
  [...computer.shares.values()].find(
    (kept) => kept.home?.canvasId === canvasId && kept.isMet === true && computer.isOwnersIn(kept),
  );

/** What is taken out of the version that stands, or what keeps that here. */
function leavesOf(
  { versions }: SharedOwnArtifact,
  canvasId: string,
  share = NO_SHARE,
): ConnectSharedHostPreview["leaves"] {
  const definition = versions.at(-1)?.definition;
  if (definition === undefined) return { kind: "held-back", reason: "refused" };
  const leaves = connectSharedDeparture(definition, { share, canvasId, digestOf: sharedDigestOf });
  return leaves.kind === "ready" ? { kind: "ready", ...leaves.leftOut } : leaves;
}

/**
 * Ends a share for everybody, or this person's part in it. Where nobody can
 * sign that in the book that is there, the service is asked itself, and where
 * it has none any more this computer lets go of it alone.
 */
async function endShare(
  { client, computer, guest, home, sync }: Engine,
  share: string,
  kind: "close" | "left",
  next?: Share,
): Promise<SharedStop | undefined> {
  const says = (run: SharedRun): void =>
    run.say(kind === "close" && next !== undefined ? { kind: "close", next } : { kind });
  const { head, trouble } = sync.there(share);
  const kept = computer.share(share);
  if (kept?.end !== undefined) return undefined;
  const isIn = kept !== undefined && computer.personIn(kept) !== undefined;
  const isThere = trouble !== "gone" && trouble !== "over" && head?.stopped !== true;
  // The artifact has what others wrote before they lose it; if it cannot take it in, keep it for 30 days.
  if (kind === "close" && isIn) {
    const took = await home.take(share);
    if (took.kind === "elsewhere" || took.kind === "stays") {
      guest.saveCloseUnkept(share);
    }
  }
  if (
    kind === "close" &&
    isIn &&
    head?.held === true &&
    head.stopped !== true &&
    (head.place !== kept.book.place || head.last !== kept.book.last)
  ) {
    return await sync.closeHeld(share, head, next);
  }
  if (isThere && isIn && trouble === undefined && (kind === "close" || head?.held !== true)) {
    return await sync.say(share, says);
  }
  if (isThere) {
    const outcome = await client.stop(share);
    if (outcome.status !== "done") return outcome;
    // The owner hears of it, and signs that this person is out.
    if (kind === "left") return undefined;
  }
  sync.sayHere(share, says);
  return undefined;
}

/** One of somebody else's, or all that its owner shares with this person. */
async function leaveShares(
  engine: Engine,
  { all, share }: Command<"leave">,
): Promise<SharedStop | undefined> {
  for (const each of all === true ? engine.people.ofSameOwner(share) : [share]) {
    const stop = await endShare(engine, each, "left");
    if (stop !== undefined) return stop;
  }
  return undefined;
}
