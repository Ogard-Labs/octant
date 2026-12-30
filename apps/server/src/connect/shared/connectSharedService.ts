// What people share with each other through Octant Connect as this computer has
// it: when it looks, what it sends, and everything that a person can do about
// it in a window. It has what one account shares at a time, that of whoever is
// signed in, and does one thing at a time with it.
//
// The Connect sign-in hands it what only that has, as it does for the artifact
// library. docs/design/connect-shared-artifacts.md owns the rules.

import { randomBytes } from "node:crypto";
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
import type { ConnectSharedRight } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedHostAnswer,
  ConnectSharedHostBeginAnewReviewed,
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
import type {
  ConnectSharedAddRequest,
  ConnectShares,
} from "@octant/contracts/connect-shared-store";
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

export type SharedLeavingOutcome =
  | {
      readonly status: "ready";
      readonly closed: number;
      readonly left: number;
    }
  | {
      readonly status: "confirmation-required";
      readonly affectedOwn: number;
      readonly affectedOthers: number;
    }
  | {
      readonly status: "unavailable";
      readonly why: ConnectSharedHostRefusalKind;
    }
  | {
      readonly status: "incomplete";
      readonly closed: number;
      readonly left: number;
      readonly remainingOwn: number;
      readonly remainingOthers: number;
      readonly why: ConnectSharedHostRefusalKind;
    };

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
/** Shares whose local artifact was deleted while offline or replaced and still wait for a signed `close`. */
const PENDING_CLOSES = "pending-closes";
/** In-progress `begin-anew` replacements persisted so interruptions can resume cleanly without parallel publishing. */
const PENDING_REPLACEMENTS = "pending-replacements";
/** A share with nobody in it and no open invitation is closed after one day. */
const IDLE_EMPTY_MS = 24 * 60 * 60 * 1_000;
/** An artifact that is not shared yet leaves the same way whatever the share will be called. */
const NO_SHARE = "0".repeat(32);

interface PendingClose {
  readonly share: string;
  readonly next?: string;
}

interface PendingReplacement {
  readonly fromShare: string;
  readonly nextShare: string;
  readonly canvasId: string;
  readonly targetPeople: ReadonlyArray<{
    readonly person: number;
    readonly may: ConnectSharedRight;
  }>;
  readonly settled: ReadonlyArray<number>;
  readonly reinvite: ReadonlyArray<{
    readonly person: number;
    readonly name?: string | undefined;
    readonly address?: string | undefined;
  }>;
}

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
    store.attachVault(vault);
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
    const refusal = await this.#readWith(engine, opened.store, begins);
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
    { computer, guest, home, invitations, sync }: Engine,
    store: SharedStore,
    begins: boolean,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const refusal = await sync.read({ begins });
    if (refusal !== undefined) return refusal;
    invitations.note();
    const stop = (await sync.tend()) ?? (await invitations.tend());
    if (typeof stop === "string") return stop;
    if (stop !== undefined && isSharedStopOfAll(stop)) return stop.kind;
    this.#reconcileReplacements(store, computer, sync.state);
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

    const carried = guest.reconcile();
    sync.sweep();
    for (const share of opened.looks.keys()) {
      if (computer.share(share) === undefined) opened.looks.delete(share);
    }
    if (carried) this.#take("send");
    this.#bringSoon();
  }

  #readPendingCloses(store: SharedStore): ReadonlyArray<PendingClose> {
    const raw = store.kept.read<ReadonlyArray<string | PendingClose>>(PENDING_CLOSES) ?? [];
    return raw.map((item) => (typeof item === "string" ? { share: item } : item));
  }

  #enqueuePendingCloses(store: SharedStore, items: ReadonlyArray<PendingClose>): void {
    if (items.length === 0) return;
    store.together(() => {
      const byShare = new Map<string, PendingClose>();
      for (const existing of this.#readPendingCloses(store)) {
        byShare.set(existing.share, existing);
      }
      for (const added of items) {
        const prev = byShare.get(added.share);
        const next = added.next ?? prev?.next;
        byShare.set(
          added.share,
          next === undefined ? { share: added.share } : { share: added.share, next },
        );
      }
      store.kept.write(PENDING_CLOSES, [...byShare.values()]);
    });
  }

  #removePendingClose(store: SharedStore, share: string): void {
    store.together(() => {
      const current = this.#readPendingCloses(store);
      const remaining = current.filter((item) => item.share !== share);
      if (remaining.length !== current.length) {
        store.kept.write(PENDING_CLOSES, remaining);
      }
    });
  }

  #readPendingReplacements(store: SharedStore): ReadonlyArray<PendingReplacement> {
    return store.kept.read<ReadonlyArray<PendingReplacement>>(PENDING_REPLACEMENTS) ?? [];
  }

  #upsertPendingReplacement(store: SharedStore, entry: PendingReplacement): void {
    store.together(() => {
      const current = this.#readPendingReplacements(store).filter(
        (each) => each.fromShare !== entry.fromShare,
      );
      store.kept.write(PENDING_REPLACEMENTS, [...current, entry]);
    });
  }

  #removePendingReplacement(store: SharedStore, fromShare: string): void {
    store.together(() => {
      const current = this.#readPendingReplacements(store);
      const remaining = current.filter((each) => each.fromShare !== fromShare);
      if (remaining.length !== current.length) {
        store.kept.write(PENDING_REPLACEMENTS, remaining);
      }
    });
  }

  /**
   * Reconciles persisted and cross-computer replacements after a sync:
   * - Prunes a persisted replacement ONLY when the successor itself ended, never existed
   *   on Connect, or the predecessor closed with a signed `close { next: nextShare }`.
   * - If a predecessor was explicitly closed WITHOUT naming its open successor as `next`,
   *   keeps that orphaned successor suspended and queues it to close so revoked guests
   *   can never receive subsequent edits.
   */
  #reconcileReplacements(
    store: SharedStore,
    computer: SharedComputer,
    syncState: ConnectShares | undefined,
  ): void {
    const heads =
      syncState === undefined
        ? undefined
        : new Map(syncState.shares.map((head) => [String(head.share), head]));
    const orphanedSuccessors: PendingClose[] = [];

    const current = this.#readPendingReplacements(store);
    if (current.length > 0) {
      const remaining = current.filter((entry) => {
        const fromKept = computer.share(entry.fromShare);
        const nextKept = computer.share(entry.nextShare);
        if (nextKept?.end !== undefined) return false;
        if (fromKept?.end !== undefined) {
          if (fromKept.book.closed?.next === entry.nextShare) return false;
          // Predecessor was stopped/ended WITHOUT completing replacement to `nextShare`.
          // Keep replacement state suspending `nextShare` and close the orphaned successor.
          if (nextKept !== undefined && computer.isOwnersIn(nextKept)) {
            orphanedSuccessors.push({ share: entry.nextShare });
          }
          return true;
        }
        if (heads !== undefined) {
          const nextHead = heads.get(entry.nextShare);
          if (nextHead?.stopped === true || nextHead?.leaving === true) return false;
          if (nextHead === undefined && nextKept === undefined) return false;
          const fromHead = heads.get(entry.fromShare);
          if (
            (fromHead === undefined || fromHead.stopped === true || fromHead.leaving === true) &&
            nextKept !== undefined &&
            computer.isOwnersIn(nextKept)
          ) {
            orphanedSuccessors.push({ share: entry.nextShare });
          }
        }
        return true;
      });
      if (remaining.length !== current.length) {
        store.kept.write(PENDING_REPLACEMENTS, remaining);
      }
    }

    // Cross-computer safety: even on another owner computer without a local PendingReplacement,
    // if an open successor's predecessor was explicitly closed WITHOUT naming it as `next`,
    // queue the orphaned successor to close.
    for (const kept of computer.shares.values()) {
      if (kept.end !== undefined || !computer.isOwnersIn(kept)) continue;
      const predShare = kept.book.after?.share;
      if (predShare === undefined) continue;
      const predKept = computer.share(predShare);
      if (predKept?.end !== undefined && predKept.book.closed?.next !== kept.book.share) {
        orphanedSuccessors.push({ share: kept.book.share });
      }
    }

    if (orphanedSuccessors.length > 0) {
      this.#enqueuePendingCloses(store, orphanedSuccessors);
    }
  }

  /** Whether publishing must stay paused for this share because it is closing or mid-replacement. */
  #isPublishingSuspended(store: SharedStore, share: string, syncState?: ConnectShares): boolean {
    if (this.#readPendingCloses(store).some((item) => item.share === share)) return true;
    const heads =
      syncState === undefined
        ? undefined
        : new Map(syncState.shares.map((head) => [String(head.share), head]));
    for (const item of this.#readPendingReplacements(store)) {
      if (item.fromShare !== share && item.nextShare !== share) continue;
      const fromKept = store.shares.get(item.fromShare);
      const nextKept = store.shares.get(item.nextShare);
      if (nextKept?.end !== undefined) continue;
      if (fromKept?.end !== undefined && fromKept.book.closed?.next === item.nextShare) continue;
      return true;
    }
    // Cross-computer safety: while an open successor (`after.share === pred`) exists alongside
    // an open predecessor — OR alongside a predecessor that closed WITHOUT naming this successor
    // as `next` — keep publishing suspended so an unreconciled successor never resumes.
    const kept = store.shares.get(share);
    const predecessor = kept?.book.after?.share;
    if (predecessor !== undefined) {
      const predKept = store.shares.get(predecessor);
      if (predKept !== undefined) {
        if (predKept.end === undefined || predKept.book.closed?.next !== share) return true;
      } else {
        const predHead = heads?.get(predecessor);
        if (predHead !== undefined && predHead.stopped !== true && predHead.leaving !== true) {
          return true;
        }
      }
    }
    for (const other of store.shares.values()) {
      if (other.end === undefined && other.book.after?.share === share) return true;
    }
    return false;
  }

  async #drainPendingCloses({ engine, opened }: Ready): Promise<void> {
    const rawSnapshot = this.#readPendingCloses(opened.store);
    if (rawSnapshot.length === 0) return;
    const snapshot = orderSuccessorsFirst(
      rawSnapshot,
      (item) => item.share,
      (share) => engine.computer.share(share)?.book.after?.share,
    );
    const seen = new Set(snapshot.map((item) => item.share));
    for (const item of snapshot) {
      if (!this.#isStill(opened)) return;
      const { next, share } = item;
      const kept = engine.computer.share(share);
      if (kept === undefined || kept.end !== undefined) {
        this.#removePendingClose(opened.store, share);
        this.#removePendingReplacement(opened.store, share);
        continue;
      }
      // Never close a predecessor without `next` while any open successor still exists.
      if (
        next === undefined &&
        hasOpenSuccessor(engine.computer.shares, this.#readPendingReplacements(opened.store), share)
      ) {
        continue;
      }
      let nextHead: ConnectSharedAddRequest["nextHead"];
      let expectedReviewed: ConnectSharedHostBeginAnewReviewed | undefined;
      if (next !== undefined) {
        const targets = membershipTargetsOf(kept);
        expectedReviewed = reviewedSnapshotOf(kept);
        const reconciled = await reconcileSuccessorMembership(
          engine,
          next,
          targets,
          share as Share,
        );
        if (!this.#isStill(opened)) return;
        if (reconciled !== undefined) continue;
        const nextKept = engine.computer.share(next);
        if (
          nextKept === undefined ||
          nextKept.end !== undefined ||
          !successorMatchesTargets(nextKept, targets, { requireAllTargets: true })
        ) {
          continue;
        }
        nextHead = {
          place: nextKept.book.place as NonNullable<ConnectSharedAddRequest["nextHead"]>["place"],
          entry: nextKept.book.last as NonNullable<ConnectSharedAddRequest["nextHead"]>["entry"],
        };
      }
      const stop = await endShare(
        engine,
        share,
        "close",
        next as Share | undefined,
        nextHead === undefined && expectedReviewed === undefined
          ? undefined
          : {
              ...(expectedReviewed === undefined ? {} : { expectedReviewed }),
              ...(nextHead === undefined ? {} : { nextHead }),
            },
      );
      if (!this.#isStill(opened)) return;
      if (stop === undefined && engine.computer.share(share)?.end !== undefined) {
        this.#removePendingClose(opened.store, share);
        this.#removePendingReplacement(opened.store, share);
      }
    }
    if (this.#readPendingCloses(opened.store).some((item) => !seen.has(item.share))) {
      this.soon();
    }
  }

  async #closeIdleEmpty({ engine, opened }: Ready): Promise<void> {
    const { computer, invitations, sync } = engine;
    const now = this.#now();
    for (const kept of computer.shares.values()) {
      const { book, end, home, isMet } = kept;
      if (end !== undefined || isMet !== true || home === undefined || !computer.isOwnersIn(kept)) {
        continue;
      }
      if (
        this.#isPublishingSuspended(opened.store, book.share, sync.state) ||
        hasOpenSuccessor(computer.shares, this.#readPendingReplacements(opened.store), book.share)
      ) {
        continue;
      }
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
        await endShare(engine, book.share, "close", undefined, { onlyIfIdleEmpty: true });
        const after = computer.share(book.share);
        if (
          after !== undefined &&
          after.end === undefined &&
          after.home?.emptySince !== undefined &&
          (SharedPeople.count(after) > 0 ||
            invitations.made.some((inv) => inv.share === book.share))
        ) {
          const { emptySince: _clear, ...rest } = after.home;
          computer.setHome(book.share, rest);
        }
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
    const pendingReplacements = this.#readPendingReplacements(opened.store);
    const goneShares = new Set<string>();
    for (const kept of opened.store.shares.values()) {
      if (kept.end === undefined && kept.home !== undefined && gone.has(kept.home.canvasId)) {
        goneShares.add(kept.book.share);
      }
    }
    for (const entry of pendingReplacements) {
      if (gone.has(entry.canvasId) || goneShares.has(entry.fromShare)) {
        goneShares.add(entry.fromShare);
        if (opened.store.shares.get(entry.nextShare)?.end === undefined) {
          goneShares.add(entry.nextShare);
        }
      }
    }
    // Expand recursively across any replacement chain (e.g. A -> B -> C) and order deepest
    // successors first so no predecessor is ever closed while an open successor remains.
    for (const root of [...goneShares]) {
      for (const descendant of openDescendantsOf(opened.store.shares, pendingReplacements, root)) {
        goneShares.add(descendant);
      }
    }
    const openGone = [...goneShares].filter((share) => {
      const kept = opened.store.shares.get(share);
      return kept !== undefined && kept.end === undefined;
    });
    const toClose: PendingClose[] = orderSuccessorsFirst(
      openGone,
      (share) => share,
      (share) => opened.store.shares.get(share)?.book.after?.share,
    ).map((share) => ({ share }));
    if (toClose.length === 0) return;
    this.#enqueuePendingCloses(opened.store, toClose);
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
   *
   * Establishes authoritative membership before acting and reports whether
   * closures completed, could not be checked, or left unresolved shares.
   */
  async leaving({
    all = false,
    requireConfirmation = false,
  }: {
    readonly all?: boolean;
    readonly requireConfirmation?: boolean;
  } = {}): Promise<SharedLeavingOutcome> {
    const outcome = await this.#turns.inTime("shares-busy" as const, async () => {
      const hasLocalStore = this.#open() !== undefined;
      const ready = await this.#read({ unlessJustNow: false });
      if (ready === undefined) {
        return { status: "ready" as const, closed: 0, left: 0 };
      }
      if (typeof ready === "string") {
        if (ready === "service-older" || ready === "not-offered") {
          return { status: "ready" as const, closed: 0, left: 0 };
        }
        // A computer with no local share store has never created a card in any share book,
        // so for local sign-out alone it cannot be the last computer in a share.
        if (!all && !hasLocalStore && this.#open() === undefined) {
          return { status: "ready" as const, closed: 0, left: 0 };
        }
        return { status: "unavailable" as const, why: ready };
      }
      const { engine } = ready;
      const { computer, sync } = engine;
      const ownCard = computer.own?.name;
      if (ownCard === undefined) {
        const hasAny = computer.shares.size > 0 || (sync.state?.shares.length ?? 0) > 0;
        return hasAny
          ? { status: "unavailable" as const, why: "not-allowed" as const }
          : { status: "ready" as const, closed: 0, left: 0 };
      }

      // Compute the full authoritative affected set BEFORE performing any destructive close/leave.
      const localTargets: Array<{ readonly share: string; readonly kind: "close" | "left" }> = [];
      const handled = new Set<string>();
      for (const kept of computer.shares.values()) {
        if (kept.end !== undefined || kept.isMet !== true) continue;
        const person = computer.personIn(kept);
        if (person === undefined) continue;
        const cards = kept.book.people[person]?.cards ?? [];
        const isLast = cards.length === 1 && cards[0] === ownCard;
        if (!all && !isLast) continue;
        const share = kept.book.share;
        handled.add(share);
        localTargets.push({ share, kind: person === SHARED_OWNER ? "close" : "left" });
      }
      const remoteTargets: Array<{ readonly share: string; readonly isOwner: boolean }> = [];
      if (all) {
        for (const head of sync.state?.shares ?? []) {
          if (head.stopped === true || head.leaving === true || handled.has(head.share)) continue;
          const kept = computer.share(head.share);
          if (kept?.end !== undefined) continue;
          remoteTargets.push({ share: head.share, isOwner: head.person === SHARED_OWNER });
        }
      }

      if (requireConfirmation && localTargets.length + remoteTargets.length > 0) {
        const affectedOwn =
          localTargets.filter((t) => t.kind === "close").length +
          remoteTargets.filter((t) => t.isOwner).length;
        const affectedOthers =
          localTargets.filter((t) => t.kind === "left").length +
          remoteTargets.filter((t) => !t.isOwner).length;
        return { status: "confirmation-required" as const, affectedOwn, affectedOthers };
      }

      let closed = 0;
      let left = 0;
      let remainingOwn = 0;
      let remainingOthers = 0;
      let firstWhy: ConnectSharedHostRefusalKind | undefined;
      const signedEndedShares: string[] = [];

      // Order successors before predecessors across arbitrary chains (e.g. C -> B -> A) and
      // never close a predecessor if any open successor failed to close or remains open.
      const orderedLocal = orderSuccessorsFirst(
        localTargets,
        (target) => target.share,
        (share) => computer.share(share)?.book.after?.share,
      );

      for (const { kind, share } of orderedLocal) {
        if (
          kind === "close" &&
          hasOpenSuccessor(
            computer.shares,
            this.#readPendingReplacements(ready.opened.store),
            share,
          )
        ) {
          remainingOwn += 1;
          firstWhy ??= "unavailable";
          continue;
        }
        const stop = await endShare(engine, share, kind);
        const signedEnd = computer.share(share)?.end !== undefined;
        const isEnded = stop === undefined && (kind === "left" || signedEnd);
        if (isEnded) {
          if (signedEnd) signedEndedShares.push(share);
          if (kind === "close") closed += 1;
          else left += 1;
        } else {
          if (kind === "close") remainingOwn += 1;
          else remainingOthers += 1;
          firstWhy ??= stop === undefined ? "unavailable" : refusalOf(stop);
        }
      }

      // For account-wide sign-out / immediate deletion, ask Connect to stop or leave
      // open shares held solely on other computers that this computer cannot sign for.
      for (const { isOwner, share } of remoteTargets) {
        if (
          isOwner &&
          hasOpenSuccessor(
            computer.shares,
            this.#readPendingReplacements(ready.opened.store),
            share,
          )
        ) {
          remainingOwn += 1;
          firstWhy ??= "unavailable";
          continue;
        }
        const stopOutcome = await engine.client.stop(share);
        if (stopOutcome.status === "done") {
          if (!isOwner) engine.sync.markLeaving(share);
          if (isOwner) closed += 1;
          else left += 1;
        } else {
          if (isOwner) remainingOwn += 1;
          else remainingOthers += 1;
          firstWhy ??= refusalOf(stopOutcome);
        }
      }

      // Reconcile kept work right away (including unsigned held-share departures so unsent
      // drafts become 30-day Kept work), then sweep and empty only shares with a signed end
      // so unsigned departures follow the unsigned-deletion rule consistently.
      engine.guest.reconcile();
      engine.sync.sweep();
      for (const share of signedEndedShares) {
        computer.emptyEnded(share, engine.guest.shownDigests(share));
      }
      for (const share of ready.opened.looks.keys()) {
        if (computer.share(share) === undefined) ready.opened.looks.delete(share);
      }

      if (remainingOwn > 0 || remainingOthers > 0) {
        return {
          status: "incomplete" as const,
          closed,
          left,
          remainingOwn,
          remainingOthers,
          why: firstWhy ?? ("unavailable" as const),
        };
      }
      return { status: "ready" as const, closed, left };
    });
    return typeof outcome === "string" ? { status: "unavailable", why: outcome } : outcome;
  }

  /**
   * Checks before taking another computer off the signed list whether those
   * computers are the only ones in any open share of this person's.
   * Distinguishes inability to verify (`shares-unchecked`) from a verified empty set.
   */
  async takingOff(
    members: ReadonlyArray<string>,
    { anyway }: { readonly anyway: boolean },
  ): Promise<"shares-last" | "shares-unchecked" | undefined> {
    if (anyway || members.length === 0) return undefined;
    const removed = new Set(members);
    const result = await this.#turns.inTime("shares-unchecked" as const, async () => {
      const ready = await this.#read({ unlessJustNow: false });
      if (ready === undefined) return undefined;
      if (typeof ready === "string") {
        if (ready === "service-older" || ready === "not-offered") return undefined;
        return "shares-unchecked" as const;
      }
      const { computer, sync } = ready.engine;
      let sawUnresolved = false;
      // Any share waiting solely on computers being removed has no surviving computer in it.
      for (const head of sync.state?.shares ?? []) {
        if (head.stopped === true || head.leaving === true) continue;
        const waits = head.waitsFor;
        if (waits !== undefined && waits.length > 0) {
          let anySurviving = false;
          let anyRemoved = false;
          let anyUnknown = false;
          for (const card of waits) {
            const member = computer.memberOf(card);
            if (member === undefined) {
              anyUnknown = true;
            } else if (removed.has(member)) {
              anyRemoved = true;
            } else {
              anySurviving = true;
            }
          }
          if (!anySurviving && !anyUnknown && anyRemoved) return "shares-last" as const;
          if (!anySurviving && anyUnknown) sawUnresolved = true;
        }
      }
      return sawUnresolved ? ("shares-unchecked" as const) : undefined;
    });
    return result === "shares-failed" ? "shares-unchecked" : result;
  }

  readonly #isStill = (opened: Opened): boolean => this.#open() === opened;

  /** One of this person's own. Of one that is over, once more after that, and while something waits. */
  #isToTend({ engine, opened }: Ready, { book, end, home }: KeptShare): boolean {
    if (home === undefined) return false;
    const { share } = book;
    if (this.#isPublishingSuspended(opened.store, share, engine.sync.state)) return false;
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
    if (opened === undefined) return;
    const shares = [...opened.store.shares.values()].filter(
      ({ book, end, home }) =>
        home?.canvasId === canvasId &&
        end === undefined &&
        !this.#isPublishingSuspended(opened.store, book.share, opened.engine?.sync.state),
    );
    if (shares.length === 0) return;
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
    // Low-priority background preservation of small media (<= 8 MB) referenced by guest work.
    for (const kept of engine.computer.shares.values()) {
      if (kept.end !== undefined || kept.guest === undefined) continue;
      if (kept.guest.draft === undefined && kept.guest.lastSent === undefined) continue;
      const pinned = await engine.guest.pinSmallMedia(kept.book.share, goesOn);
      if (!this.#isStill(opened)) return "nothing";
      if (pinned === "waits" || pinned === "more") return "more";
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
              ...(this.#options.artifacts.location === undefined
                ? {}
                : { locationOf: this.#options.artifacts.location }),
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
        return await this.#stop(command.share);
      case "both-seen":
        return this.#bothSeen(command.share);
      case "find":
        return await this.#find(command.pasted);
      case "ask":
        return await this.#ask(command);
      case "leave":
        return await this.#change((engine) => leaveShares(engine, command));
      case "begin-anew":
        return await this.#beginAnew(command.shares, command.reviewed);
      case "keep-copy":
        return await this.#keepCopy(command.from);
      case "keep-work-without-missing-media":
        return await this.#keepWorkWithoutMissingMedia(
          command.workId,
          command.expectedMissingDigest,
        );
      case "cache-media":
        return await this.#cacheMedia(command.target);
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
          result: {
            kind: "denied" as const,
            denialCode: "unavailable" as const,
            message: "Sign in to Octant Connect to edit shared artifacts.",
          },
        };
      }
      const { dueAt, result, workId } = await ready.engine.guest.edit(share, edit);
      if (dueAt !== undefined) this.#setDue(share, dueAt);
      if (result.kind === "accepted" && edit.kind !== "preserve-work") this.#bringSoon();
      return { result, ...(workId === undefined ? {} : { workId }) };
    });
    if (typeof answer === "string") {
      return {
        result: {
          kind: "denied" as const,
          denialCode: "unavailable" as const,
          message: "Octant is busy with another sharing request. Try again in a moment.",
        },
        shares: this.status(),
      };
    }
    return {
      result: answer.result,
      shares: this.status(),
      ...(answer.workId === undefined ? {} : { workId: answer.workId }),
    };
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
    ready.engine.guest.reconcile();
    ready.engine.sync.sweep();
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
    const ready = this.#readBefore();
    const share =
      ready === undefined
        ? undefined
        : (this.#shareForCanvas(ready, canvasId)?.book.share ??
          this.#suspendedShareForCanvas(ready, canvasId)?.share);
    const known = ready?.engine.people.known(share) ?? [];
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
    const has = this.#shareForCanvas(ready, canvasId);
    if (has !== undefined) {
      const { share } = has.book;
      const { head, trouble } = sync.there(share);
      if (trouble !== undefined) return { why: refusalOf({ status: "trouble", trouble }) };
      if (head?.held === true) return { why: "share-held" };
      return head?.stopped === true ? { why: "share-over" } : { share: share as Share };
    }
    // Never open a third parallel share while this artifact has an unresolved replacement or pending close.
    const suspended = this.#suspendedShareForCanvas(ready, canvasId);
    if (suspended !== undefined) {
      const { head } = sync.there(suspended.share);
      return { why: head?.held === true ? "share-held" : "shares-wait" };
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

  /**
   * Stops a share for everybody. If the share already ended (for example, after a
   * completed Begin anew), a stale Stop is a no-op and never cascades into a legitimate
   * successor. Otherwise closes every open unfinished descendant FIRST in reverse
   * dependency order so revoked or stale guests can never receive subsequent edits.
   */
  async #stop(share: Share): Promise<Outcome> {
    return await this.#change(async (engine) => {
      const target = engine.computer.share(share);
      const { head, trouble } = engine.sync.there(share);
      if (
        target?.end !== undefined ||
        head?.stopped === true ||
        trouble === "over" ||
        trouble === "gone" ||
        (target === undefined && head === undefined)
      ) {
        return undefined;
      }
      const opened = this.#open();
      if (target !== undefined) {
        const pending = opened === undefined ? [] : this.#readPendingReplacements(opened.store);
        const successors = openDescendantsOf(engine.computer.shares, pending, share).filter(
          (candidate) => {
            const kept = engine.computer.share(candidate);
            return kept !== undefined && kept.end === undefined && engine.computer.isOwnersIn(kept);
          },
        );
        for (const nextShare of successors) {
          const stopNext = await endShare(engine, nextShare, "close");
          if (stopNext !== undefined || engine.computer.share(nextShare)?.end === undefined) {
            return stopNext ?? { status: "refused", kind: "unavailable" };
          }
        }
      }
      const stopPred = await endShare(engine, share, "close");
      if (
        stopPred === undefined &&
        engine.computer.share(share)?.end !== undefined &&
        opened !== undefined
      ) {
        this.#removePendingReplacement(opened.store, share);
      }
      return stopPred;
    });
  }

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

  async #keepWorkWithoutMissingMedia(
    workId: string,
    expectedMissingDigest: string,
  ): Promise<Outcome> {
    const ready = await this.#ensureOpen();
    if (typeof ready !== "object") return ready ?? "share-over";
    const outcome = await ready.engine.guest.keepWorkWithoutMissingMedia(
      workId,
      expectedMissingDigest,
    );
    if (outcome.status === "refused") return outcome.kind;
    const { canvasId, threadId, title } = outcome.copied;
    return { copied: { canvasId, threadId, title } };
  }

  async #cacheMedia(target: ConnectSharedPageTarget): Promise<Outcome> {
    const ready = await this.#ensureOpen();
    if (typeof ready !== "object") return ready ?? "share-over";
    const outcome = await ready.engine.guest.cacheMedia(target);
    return outcome.status === "refused" ? outcome.kind : {};
  }

  #discardWork(workId: string): Outcome {
    const opened = this.#open();
    if (opened === undefined) return {};
    opened.store.deleteWork(workId);
    return {};
  }

  #shareForCanvas({ engine, opened }: Ready, canvasId: string): KeptShare | undefined {
    return [...engine.computer.shares.values()].find(
      (kept) =>
        kept.home?.canvasId === canvasId &&
        kept.end === undefined &&
        kept.isMet === true &&
        engine.computer.isOwnersIn(kept) &&
        !this.#isPublishingSuspended(opened.store, kept.book.share, engine.sync.state),
    );
  }

  #suspendedShareForCanvas(
    { engine, opened }: Ready,
    canvasId: string,
  ): { readonly share: string } | undefined {
    for (const kept of engine.computer.shares.values()) {
      if (
        kept.home?.canvasId === canvasId &&
        kept.end === undefined &&
        kept.isMet === true &&
        engine.computer.isOwnersIn(kept) &&
        this.#isPublishingSuspended(opened.store, kept.book.share, engine.sync.state)
      ) {
        return { share: kept.book.share };
      }
    }
    const pending = this.#readPendingReplacements(opened.store).find(
      (entry) =>
        entry.canvasId === canvasId &&
        opened.store.shares.get(entry.fromShare)?.end === undefined &&
        opened.store.shares.get(entry.nextShare)?.end === undefined,
    );
    return pending === undefined ? undefined : { share: pending.fromShare };
  }

  async #closePreview(share: string): Promise<Outcome> {
    await this.#read({ unlessJustNow: true });
    const engine = this.#readBefore()?.engine;
    const kept = engine?.computer.share(share);
    if (
      engine === undefined ||
      kept === undefined ||
      kept.isMet !== true ||
      !engine.computer.isOwnersIn(kept)
    ) {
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

  async #beginAnew(
    shares: ReadonlyArray<Share>,
    reviewed: ReadonlyArray<ConnectSharedHostBeginAnewReviewed>,
  ): Promise<Outcome> {
    const ready = await this.#read({ begins: true });
    if (typeof ready !== "object") return ready ?? "unavailable";
    const { engine, opened } = ready;
    const { computer, people, sync } = engine;
    const reviewedByShare = new Map<string, ConnectSharedHostBeginAnewReviewed>(
      reviewed.map((entry) => [String(entry.share), entry]),
    );
    // Validate every target share's reviewed membership snapshot and local artifact presence
    // before making any change so an owner computer lacking the artifact never silently skips it.
    for (const oldShare of shares) {
      const expected = reviewedByShare.get(String(oldShare));
      if (expected === undefined) return "membership-changed";
      const kept = computer.share(oldShare);
      if (kept === undefined || kept.isMet !== true || !computer.isOwnersIn(kept)) {
        return "share-over";
      }
      if (!membershipMatchesReviewed(kept, expected)) return "membership-changed";
      const canvasId = kept.home?.canvasId;
      if (canvasId === undefined || this.#options.artifacts.read(canvasId) === undefined) {
        return "artifact-elsewhere";
      }
    }

    const results: NonNullable<Done["begunAnew"]>[number][] = [];
    for (const oldShare of shares) {
      const kept = computer.share(oldShare);
      if (kept === undefined || kept.isMet !== true || !computer.isOwnersIn(kept)) {
        return "share-over";
      }
      const canvasId = kept.home?.canvasId;
      if (canvasId === undefined || this.#options.artifacts.read(canvasId) === undefined) {
        return "artifact-elsewhere";
      }
      const expected = reviewedByShare.get(String(oldShare));
      if (expected === undefined || !membershipMatchesReviewed(kept, expected)) {
        return "membership-changed";
      }

      const targetPeople = expected.people.map(({ may, person }) => ({ person, may }));
      // First check whether Connect already has an open successor for `oldShare` (for example,
      // from an interrupted `open` whose response was lost, or started on another computer).
      const discoveredNext = [...computer.shares.values()].find(
        (candidate) =>
          candidate.end === undefined &&
          candidate.isMet === true &&
          computer.isOwnersIn(candidate) &&
          candidate.book.after?.share === oldShare,
      );
      let replacement = this.#readPendingReplacements(opened.store).find(
        (each) => each.fromShare === oldShare,
      );
      if (discoveredNext !== undefined) {
        replacement = {
          fromShare: oldShare,
          nextShare: discoveredNext.book.share,
          canvasId,
          targetPeople,
          settled: [],
          reinvite: [],
        };
        this.#upsertPendingReplacement(opened.store, replacement);
      } else if (replacement !== undefined) {
        const existingNext = computer.share(replacement.nextShare);
        if (
          existingNext !== undefined &&
          (existingNext.end !== undefined || !computer.isOwnersIn(existingNext))
        ) {
          this.#removePendingReplacement(opened.store, oldShare);
          replacement = undefined;
        }
      }

      if (replacement === undefined) {
        // Persist the deterministic successor ID BEFORE sending `open` so a dropped response
        // can resume cleanly without generating a conflicting second successor.
        const plannedShare = randomBytes(16).toString("hex");
        replacement = {
          fromShare: oldShare,
          nextShare: plannedShare,
          canvasId,
          targetPeople,
          settled: [],
          reinvite: [],
        };
        this.#upsertPendingReplacement(opened.store, replacement);
      } else {
        replacement = {
          ...replacement,
          targetPeople,
          settled: [],
          reinvite: [],
        };
        this.#upsertPendingReplacement(opened.store, replacement);
      }

      const nextShare = replacement.nextShare as Share;
      if (computer.share(nextShare) === undefined) {
        const ownerName =
          people.who(kept, SHARED_OWNER).name ?? opened.store.kept.read<string>(NAME) ?? "Owner";
        const begun = await sync.begin({
          share: nextShare,
          canvasId,
          name: ownerName,
          after: { share: oldShare, place: kept.book.place, entry: kept.book.last },
        });
        if (begun.status !== "begun") {
          const definitiveReject =
            begun.status === "not-taken" ||
            (begun.status === "refused" && begun.kind !== "unavailable");
          if (definitiveReject && computer.share(nextShare) === undefined) {
            this.#removePendingReplacement(opened.store, oldShare);
          }
          if (begun.status === "not-taken" && begun.why === "not-next") {
            await sync.read({ begins: false });
            const refreshedOld = computer.share(oldShare);
            if (refreshedOld === undefined || refreshedOld.end !== undefined) return "share-over";
            if (!membershipMatchesReviewed(refreshedOld, expected)) return "membership-changed";
          }
          return refusalOf(begun);
        }
      }

      if (computer.share(nextShare)?.home === undefined) {
        computer.setHome(nextShare, { canvasId });
      }

      // Send the standing version first so nobody enters an empty share.
      if ((computer.share(nextShare)?.book.versions.length ?? 0) === 0) {
        const { state } = await engine.home.tend(nextShare);
        if ((computer.share(nextShare)?.book.versions.length ?? 0) === 0) {
          if (state.kind === "stopped") {
            return refusalOf(state.stop);
          }
          await endShare(engine, nextShare, "close");
          this.#removePendingReplacement(opened.store, oldShare);
          switch (state.kind) {
            case "too-large":
              return "artifact-too-large";
            case "held-back":
              return "artifact-held-back";
            case "stays":
              return state.why === "plan" ? "artifact-in-plan" : "artifact-stays";
            default:
              return "shares-wait";
          }
        }
      }

      // Reconcile actual successor membership and rights against the reviewed snapshot before
      // transferring remaining guests, so anyone removed or downgraded since an interruption
      // never retains revoked access on the successor.
      const reviewedTargets: ReadonlyArray<ReconcileTarget> = expected.people.map((entry) => ({
        person: entry.person,
        may: entry.may,
        cards: new Set(entry.cards),
      }));
      const reconcileStop = await reconcileSuccessorMembership(
        engine,
        nextShare,
        reviewedTargets,
        oldShare,
      );
      if (reconcileStop !== undefined) {
        if (reconcileStop.status === "not-taken" && reconcileStop.why === "not-next") {
          await sync.read({ begins: false });
          const refreshedOld = computer.share(oldShare);
          if (refreshedOld === undefined || refreshedOld.end !== undefined) return "share-over";
          return "membership-changed";
        }
        return refusalOf(reconcileStop);
      }

      // Derive already-transferred targets directly from the reconciled successor book.
      const matchTarget = (cards: ReadonlyArray<string>) =>
        reviewedTargets.find((target) => cards.some((card) => target.cards.has(card)));
      const settled = new Set<number>();
      const reconciledNext = computer.share(nextShare);
      if (reconciledNext !== undefined) {
        for (let nextPerson = 1; nextPerson < reconciledNext.book.people.length; nextPerson += 1) {
          const member = reconciledNext.book.people[nextPerson];
          if (member === undefined || !member.isIn) continue;
          const matched = matchTarget(member.cards);
          if (
            matched !== undefined &&
            member.may === matched.may &&
            cardsMatchTarget(member.cards, matched.cards)
          ) {
            settled.add(matched.person);
          }
        }
      }

      // Revalidate both predecessor AND successor state/membership against Connect right before
      // transferring remaining guests so concurrent removal, stop, or successor privilege changes
      // imported by the refresh are caught immediately.
      const preGiveRead = await sync.read({ begins: false });
      if (preGiveRead !== undefined) return preGiveRead;
      const oldBeforeGive = computer.share(oldShare);
      if (oldBeforeGive === undefined || oldBeforeGive.end !== undefined) {
        return "share-over";
      }
      if (!membershipMatchesReviewed(oldBeforeGive, expected)) {
        return "membership-changed";
      }
      const nextBeforeGive = computer.share(nextShare);
      if (nextBeforeGive === undefined || nextBeforeGive.end !== undefined) {
        return "share-over";
      }
      if (!successorMatchesTargets(nextBeforeGive, reviewedTargets)) {
        return "membership-changed";
      }

      // Give the new share to every reviewed guest still pending; only `not-met` / `no-card` means reinvite.
      const reinvite: Array<{
        readonly person: number;
        readonly name?: string | undefined;
        readonly address?: string | undefined;
      }> = [];
      for (const { may, person } of replacement.targetPeople) {
        if (settled.has(person)) continue;
        const stop = await people.give(nextShare, { share: oldShare, person }, may, {
          replacing: oldShare,
        });
        const alreadyIn = stop?.status === "not-taken" && stop.why === "is-in";
        if (stop === undefined || alreadyIn) {
          settled.add(person);
          replacement = { ...replacement, settled: [...settled], reinvite };
          this.#upsertPendingReplacement(opened.store, replacement);
          continue;
        }
        const unknownToService =
          stop.status === "not-met" || (stop.status === "not-taken" && stop.why === "no-card");
        if (unknownToService) {
          settled.add(person);
          reinvite.push({ person, ...people.who(kept, person) });
          replacement = { ...replacement, settled: [...settled], reinvite };
          this.#upsertPendingReplacement(opened.store, replacement);
          continue;
        }
        if (stop.status === "not-taken" && stop.why === "not-next") {
          await sync.read({ begins: false });
          const refreshedOld = computer.share(oldShare);
          if (refreshedOld === undefined || refreshedOld.end !== undefined) return "share-over";
          return "membership-changed";
        }
        // Transient, quota, or permission failure: keep replacement resumable and abort.
        return refusalOf(stop);
      }

      const verifiedNext = computer.share(nextShare);
      if (verifiedNext === undefined || verifiedNext.end !== undefined) return "share-over";
      const reinvitePeople = new Set(reinvite.map((entry) => entry.person));
      if (
        !successorMatchesTargets(verifiedNext, reviewedTargets, {
          allowMissing: reinvitePeople,
          requireAllTargets: true,
        })
      ) {
        return "membership-changed";
      }
      const nextHead: NonNullable<ConnectSharedAddRequest["nextHead"]> = {
        place: verifiedNext.book.place as NonNullable<ConnectSharedAddRequest["nextHead"]>["place"],
        entry: verifiedNext.book.last as NonNullable<ConnectSharedAddRequest["nextHead"]>["entry"],
      };
      const closeStop = await endShare(engine, oldShare, "close", nextShare, {
        expectedReviewed: expected,
        nextHead,
      });
      if (closeStop !== undefined || computer.share(oldShare)?.end === undefined) {
        // Keep replacement state in place so publishing stays suspended on both books and
        // any retry or deferred close revalidates membership before closing the predecessor.
        if (closeStop?.status === "not-taken" && closeStop.why === "not-next") {
          await sync.read({ begins: false });
          const refreshedOld = computer.share(oldShare);
          if (refreshedOld === undefined || refreshedOld.end !== undefined) return "share-over";
          return "membership-changed";
        }
        return refusalOf(closeStop ?? { status: "refused", kind: "unavailable" });
      }
      this.#removePendingReplacement(opened.store, oldShare);
      results.push({
        from: oldShare,
        next: nextShare,
        reinvite: reinvite.map(({ address, name }) => ({
          ...(name === undefined ? {} : { name }),
          ...(address === undefined ? {} : { address }),
        })) as NonNullable<Done["begunAnew"]>[number]["reinvite"],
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
    if (engine.computer.own === undefined) {
      await this.#read({ begins: true });
    }
    const { from, hasAsked, may, offer, until } = found;
    const mustCompare =
      from.mustCompare || engine.computer.isKnownOtherwise(from.address, from.card);
    const { mustCompare: _ignore, ...who } = from;
    return {
      found: {
        offer,
        ...who,
        may,
        until,
        ...(mustCompare ? { mustCompare: true } : {}),
        ...(hasAsked ? { hasAsked: true } : {}),
      } as NonNullable<Done["found"]>,
    };
  }

  /** Asks to be let in by it. */
  async #ask({ expected, hasCompared, name, pasted }: Command<"ask">): Promise<Outcome> {
    const ready = await this.#read({ begins: true });
    if (typeof ready !== "object") return ready ?? "unavailable";
    const { engine, opened } = ready;
    opened.store.kept.write(NAME, name);
    const asked = await engine.invitations.ask({
      hasCompared,
      name,
      pasted,
      ...(expected === undefined ? {} : { expected }),
    });
    await this.#read();
    return asked.status === "asked" ? {} : elsewhereOr(asked);
  }
}

/** Why something that a person asked for was not done, beside what the service says. */
type NotDone = "membership-changed" | "no-code" | "not-compared" | "not-met" | "over" | "own";

const NOT_DONE: Readonly<Record<NotDone, ConnectSharedHostRefusalKind>> = {
  "membership-changed": "membership-changed",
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

/** Orders items so deeper replacement descendants always come before their predecessors. */
function orderSuccessorsFirst<T>(
  items: ReadonlyArray<T>,
  shareOf: (item: T) => string,
  predecessorOf: (share: string) => string | undefined,
): T[] {
  const depthOf = (share: string): number => {
    let depth = 0;
    let current = predecessorOf(share);
    const seen = new Set<string>([share]);
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      depth += 1;
      current = predecessorOf(current);
    }
    return depth;
  };
  return items
    .map((item, index) => ({ item, depth: depthOf(shareOf(item)), index }))
    .toSorted((one, other) => other.depth - one.depth || one.index - other.index)
    .map(({ item }) => item);
}

/** Whether `share` currently has any open unfinished successor book. */
function hasOpenSuccessor(
  shares: ReadonlyMap<string, KeptShare>,
  pendingReplacements: ReadonlyArray<PendingReplacement>,
  share: string,
): boolean {
  for (const candidate of shares.values()) {
    if (candidate.end === undefined && candidate.book.after?.share === share) return true;
  }
  for (const entry of pendingReplacements) {
    if (entry.fromShare !== share) continue;
    const nextKept = shares.get(entry.nextShare);
    if (nextKept !== undefined && nextKept.end === undefined) return true;
  }
  return false;
}

/** Collects all open descendant successors of `rootShare`, ordered deepest-first. */
function openDescendantsOf(
  shares: ReadonlyMap<string, KeptShare>,
  pendingReplacements: ReadonlyArray<PendingReplacement>,
  rootShare: string,
): ReadonlyArray<string> {
  const found = new Set<string>();
  const frontier: string[] = [rootShare];
  while (frontier.length > 0) {
    const parent = frontier.shift();
    if (parent === undefined) break;
    for (const candidate of shares.values()) {
      const child = candidate.book.share;
      if (
        candidate.end === undefined &&
        candidate.book.after?.share === parent &&
        !found.has(child)
      ) {
        found.add(child);
        frontier.push(child);
      }
    }
    for (const entry of pendingReplacements) {
      if (entry.fromShare !== parent || found.has(entry.nextShare)) continue;
      const nextKept = shares.get(entry.nextShare);
      if (nextKept !== undefined && nextKept.end === undefined) {
        found.add(entry.nextShare);
        frontier.push(entry.nextShare);
      }
    }
  }
  return orderSuccessorsFirst(
    [...found],
    (share) => share,
    (share) => shares.get(share)?.book.after?.share,
  );
}

interface ReconcileTarget {
  readonly person: number;
  readonly may: ConnectSharedRight;
  readonly cards: ReadonlySet<string>;
}

function membershipTargetsOf(kept: KeptShare): ReadonlyArray<ReconcileTarget> {
  return kept.book.people.flatMap(({ cards, isIn, may }, person) =>
    isIn && person !== SHARED_OWNER && may !== "own"
      ? [{ person, may, cards: new Set(cards) }]
      : [],
  );
}

function reviewedSnapshotOf(kept: KeptShare): ConnectSharedHostBeginAnewReviewed {
  return {
    share: kept.book.share as Share,
    people: kept.book.people.flatMap(({ cards, isIn, may }, person) =>
      isIn && person !== SHARED_OWNER && may !== "own" ? [{ person, may, cards: [...cards] }] : [],
    ),
  } as ConnectSharedHostBeginAnewReviewed;
}

function cardsMatchTarget(
  memberCards: ReadonlyArray<string>,
  targetCards: ReadonlySet<string>,
): boolean {
  const unique = new Set(memberCards);
  if (unique.size !== targetCards.size) return false;
  for (const card of unique) {
    if (!targetCards.has(card)) return false;
  }
  return true;
}

/**
 * Verifies that live non-owner membership, rights, and exact card sets in `nextKept` match
 * `targets`, with no unreviewed guests, rights, extra cards, or omitted reviewed cards.
 * When `requireAllTargets` is true, every target not in `allowMissing` must be active in `nextKept`.
 */
function successorMatchesTargets(
  nextKept: KeptShare,
  targets: ReadonlyArray<ReconcileTarget>,
  options?: {
    readonly allowMissing?: ReadonlySet<number>;
    readonly requireAllTargets?: boolean;
  },
): boolean {
  const matchedTargets = new Set<number>();
  for (let nextPerson = 1; nextPerson < nextKept.book.people.length; nextPerson += 1) {
    const member = nextKept.book.people[nextPerson];
    if (member === undefined || !member.isIn) continue;
    const matched = targets.find((target) => member.cards.some((card) => target.cards.has(card)));
    if (matched === undefined) return false;
    if (matchedTargets.has(matched.person)) return false;
    if (member.may !== matched.may) return false;
    if (!cardsMatchTarget(member.cards, matched.cards)) return false;
    matchedTargets.add(matched.person);
  }
  if (options?.requireAllTargets === true) {
    const allowMissing = options.allowMissing;
    for (const target of targets) {
      if (allowMissing?.has(target.person) === true) continue;
      if (!matchedTargets.has(target.person)) return false;
    }
  }
  return true;
}

/**
 * Reconciles live non-owner membership, rights, and exact card sets in `nextShare` against
 * `targets`, revoking anyone excluded or mismatched in cards (with key rotation) and updating
 * changed rights.
 */
async function reconcileSuccessorMembership(
  { computer, sync }: Engine,
  nextShare: string,
  targets: ReadonlyArray<ReconcileTarget>,
  replacing: Share,
): Promise<SharedStop | undefined> {
  const nextKept = computer.share(nextShare);
  if (nextKept === undefined || nextKept.end !== undefined) return undefined;
  const matchTarget = (cards: ReadonlyArray<string>) =>
    targets.find((target) => cards.some((card) => target.cards.has(card)));
  for (let nextPerson = 1; nextPerson < nextKept.book.people.length; nextPerson += 1) {
    const member = nextKept.book.people[nextPerson];
    if (member === undefined || !member.isIn) continue;
    const matched = matchTarget(member.cards);
    if (matched === undefined || !cardsMatchTarget(member.cards, matched.cards)) {
      const revokeStop = await sync.say(
        nextShare,
        (run) => {
          if (run.book.people[nextPerson]?.isIn !== true) return;
          run.say({ kind: "end", person: nextPerson });
          run.key();
        },
        { replacing },
      );
      if (revokeStop !== undefined) return revokeStop;
    } else if (member.may !== matched.may) {
      const rightStop = await sync.say(
        nextShare,
        (run) => {
          if (run.book.people[nextPerson]?.isIn !== true) return;
          if (run.book.people[nextPerson]?.may === matched.may) return;
          run.say({ kind: "right", person: nextPerson, may: matched.may });
        },
        { replacing },
      );
      if (rightStop !== undefined) return rightStop;
    }
  }
  return undefined;
}

/** Checks that the live non-owner membership of `kept` matches what the owner reviewed. */
function membershipMatchesReviewed(
  kept: KeptShare,
  reviewed: ConnectSharedHostBeginAnewReviewed,
): boolean {
  const actual = kept.book.people
    .flatMap(({ cards, isIn, may }, person) =>
      isIn && person !== SHARED_OWNER && may !== "own"
        ? [{ person, may, cards: [...cards].sort() }]
        : [],
    )
    .toSorted((a, b) => a.person - b.person);
  const expected = reviewed.people
    .map(({ cards, may, person }) => ({ person, may, cards: [...cards].sort() }))
    .toSorted((a, b) => a.person - b.person);
  if (actual.length !== expected.length) return false;
  return actual.every((item, index) => {
    const other = expected[index];
    return (
      other !== undefined &&
      item.person === other.person &&
      item.may === other.may &&
      item.cards.length === other.cards.length &&
      item.cards.every((card, cardIndex) => card === other.cards[cardIndex])
    );
  });
}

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

const CLOSE_TRIES = 5;

/**
 * Ends a share for everybody, or this person's part in it. Before closing,
 * imports or preserves outstanding guest versions against every refreshed book
 * head, deferring close if safety cannot be established.
 */
async function endShare(
  { client, computer, guest, home, invitations, sync }: Engine,
  share: string,
  kind: "close" | "left",
  next?: Share,
  options?: {
    readonly expectedReviewed?: ConnectSharedHostBeginAnewReviewed;
    readonly nextHead?: ConnectSharedAddRequest["nextHead"];
    readonly onlyIfIdleEmpty?: boolean;
  },
): Promise<SharedStop | { readonly status: "membership-changed" } | undefined> {
  const onlyIfIdleEmpty = options?.onlyIfIdleEmpty === true;
  const expectedReviewed = options?.expectedReviewed;
  const nextHead = options?.nextHead;
  const says = (run: SharedRun): void =>
    run.say(kind === "close" && next !== undefined ? { kind: "close", next } : { kind });

  for (let attempt = 0; attempt < CLOSE_TRIES; attempt += 1) {
    const { head, trouble } = sync.there(share);
    const kept = computer.share(share);
    if (kept?.end !== undefined) return undefined;
    const isIn = kept !== undefined && computer.personIn(kept) !== undefined;
    const isThere = trouble !== "gone" && trouble !== "over" && head?.stopped !== true;

    if (onlyIfIdleEmpty) {
      if (
        !isIn ||
        kept.isMet !== true ||
        !computer.isOwnersIn(kept) ||
        trouble !== undefined ||
        head?.held === true ||
        head?.stopped === true
      ) {
        return undefined;
      }
      if (SharedPeople.count(kept) > 0 || invitations.made.some((inv) => inv.share === share)) {
        return undefined;
      }
    }

    // Before closing, import or preserve what others wrote at the current head.
    if (kind === "close" && isIn && computer.isOwnersIn(kept)) {
      const took = await home.take(share);
      if (took.kind === "stopped") return took.stop;
      const hasGuestVersions = kept.book.versions.some((at) => at.person !== SHARED_OWNER);
      if (took.kind === "no-key") {
        if (hasGuestVersions) return { status: "not-taken", why: "key-due" };
      } else if (took.kind === "later") {
        if (hasGuestVersions) return { status: "trouble", trouble: "later" };
      } else if (
        took.kind === "elsewhere" ||
        took.kind === "stays" ||
        took.kind === "not-taken" ||
        took.kind === "behind"
      ) {
        if (onlyIfIdleEmpty && took.kind === "not-taken") {
          return { status: "refused", kind: "unavailable" };
        }
        // `home.take()` can return `elsewhere` or `stays` before checking whether the
        // present key is available. Never sign `close` if a standing guest version cannot
        // be decrypted/fetched and preserved first.
        const initialStanding = computer.standing(kept).standing;
        if (
          hasGuestVersions &&
          !computer.hasPresentKey(kept) &&
          initialStanding.kind !== "stands"
        ) {
          return { status: "not-taken", why: "key-due" };
        }
        // Fetch the standing version if needed before preserving it for 30 days.
        if (isThere && computer.hasPresentKey(kept)) {
          for (;;) {
            const current = computer.share(share);
            if (current === undefined) break;
            const standing = computer.standing(current).standing;
            if (standing.kind !== "waits") break;
            const fetchStop = await sync.fetch(share, standing.at);
            if (fetchStop !== undefined) return fetchStop;
          }
        }
        const refreshed = computer.share(share);
        const standing =
          refreshed === undefined ? undefined : computer.standing(refreshed).standing;
        if (standing?.kind === "later" && hasGuestVersions) {
          return { status: "trouble", trouble: "later" };
        }
        if (standing?.kind === "waits" && hasGuestVersions) {
          return { status: "refused", kind: "unavailable" };
        }
        if (standing?.kind === "stands") {
          if (took.kind !== "behind" || standing.text.at.person !== SHARED_OWNER) {
            guest.saveCloseUnkept(share);
          }
        } else if (
          hasGuestVersions &&
          (refreshed === undefined || !computer.hasPresentKey(refreshed))
        ) {
          return { status: "not-taken", why: "key-due" };
        } else if (took.kind === "not-taken" && hasGuestVersions) {
          return { status: "refused", kind: "unavailable" };
        }
      }
    }

    const verifiedKept = computer.share(share);
    if (verifiedKept?.end !== undefined) return undefined;
    if (
      expectedReviewed !== undefined &&
      verifiedKept !== undefined &&
      !membershipMatchesReviewed(verifiedKept, expectedReviewed)
    ) {
      return { status: "membership-changed" };
    }
    const verifiedVersionEntry = verifiedKept?.book.versions.at(-1)?.entry;

    if (
      kind === "close" &&
      isIn &&
      verifiedKept !== undefined &&
      head?.held === true &&
      head.stopped !== true &&
      (head.place !== verifiedKept.book.place || head.last !== verifiedKept.book.last)
    ) {
      return await sync.closeHeld(share, head, next, nextHead);
    }

    if (isThere && isIn && trouble === undefined && (kind === "close" || head?.held !== true)) {
      let aborted: "membership-changed" | "not-empty" | "new-version" | undefined;
      const sayOptions =
        onlyIfIdleEmpty || nextHead !== undefined
          ? {
              ...(onlyIfIdleEmpty ? { onlyIfEmpty: true as const } : {}),
              ...(nextHead === undefined ? {} : { nextHead }),
            }
          : undefined;
      const stop = await sync.say(
        share,
        (run, currentKept) => {
          if (onlyIfIdleEmpty) {
            const hasGuests = SharedPeople.count(currentKept) > 0;
            const hasInvites = invitations.made.some((inv) => inv.share === share);
            if (hasGuests || hasInvites) {
              aborted = "not-empty";
              return undefined;
            }
          }
          if (
            expectedReviewed !== undefined &&
            !membershipMatchesReviewed(currentKept, expectedReviewed)
          ) {
            aborted = "membership-changed";
            return undefined;
          }
          if (
            kind === "close" &&
            computer.isOwnersIn(currentKept) &&
            currentKept.book.versions.at(-1)?.entry !== verifiedVersionEntry
          ) {
            aborted = "new-version";
            return undefined;
          }
          says(run);
          return undefined;
        },
        sayOptions,
      );
      if (aborted === "not-empty") return undefined;
      if (aborted === "membership-changed") return { status: "membership-changed" };
      if (onlyIfIdleEmpty && stop?.status === "not-taken" && stop.why === "is-in") {
        return undefined;
      }
      if (aborted === "new-version") continue;
      return stop;
    }

    if (isThere) {
      if (onlyIfIdleEmpty) return undefined;
      const outcome = await client.stop(share);
      if (outcome.status !== "done") return outcome;
      // The owner hears of it, and signs that this person is out.
      if (kind === "left") {
        sync.markLeaving(share);
        return undefined;
      }
    }
    sync.sayHere(share, says);
    return undefined;
  }
  return { status: "not-taken", why: "not-next" };
}

/** One of somebody else's, or all that its owner shares with this person. */
async function leaveShares(
  engine: Engine,
  { all, share }: Command<"leave">,
): Promise<SharedStop | { readonly status: NotDone } | undefined> {
  for (const each of all === true ? engine.people.ofSameOwner(share) : [share]) {
    const stop = await endShare(engine, each, "left");
    if (stop !== undefined) return stop;
  }
  return undefined;
}
