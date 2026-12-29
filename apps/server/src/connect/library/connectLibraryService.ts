// The artifact library on Octant Connect as this computer has it: whether the
// person turned it on here, what stands in its way, and everything they can do
// about it. It holds one library at a time, that of the account that is signed
// in, and does one thing at a time with it.
//
// The Connect sign-in hands it what only that has: signed requests, the signed
// list and the host identity. Artifact sync asks it the same things that it
// asks a folder or a bucket. It never waits for either of them while one of
// them waits for it. docs/design/connect-artifact-library.md owns the rules.

import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ConnectLibraryNote } from "@octant/contracts/connect-library";
import type {
  ConnectLibraryHostAnswer,
  ConnectLibraryHostCommand,
  ConnectLibraryHostRefusalKind,
  ConnectLibraryHostRoomLevel,
  ConnectLibraryHostStatus,
} from "@octant/contracts/connect-library-host";
import type { ConnectLibraryState } from "@octant/contracts/connect-library-store";
import type { CanvasId } from "@octant/contracts/canvas";
import type { ConnectEntryId, ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import type { ReplicaInstanceId } from "@octant/contracts/replica-entry";
import { isLibraryCodeEnd } from "@octant/domain/connect-library-forms";
import { libraryListOf } from "@octant/domain/connect-library-rows";
import { connectEmailKey } from "@octant/domain/octant-connect-policy";
import type { ConnectCircle } from "@octant/domain/octant-connect-circle";
import type { CanvasMadeVersion } from "../../canvas/canvasEnclosureCollector";
import { publicKeyFingerprint } from "../../hub/hubCrypto";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import { REPLICA_ARTIFACT_EVENT_NAMES } from "../../replica/replicaArtifactEvents";
import type { ReplicaArtifactState } from "../../replica/replicaArtifactProjection";
import {
  replicaCanvasEntryFor,
  type ReplicaArtifactSyncPorts,
} from "../../replica/replicaArtifactSyncService";
import {
  REPLICA_MEMBERSHIP_EVENT_NAMES,
  type ReplicaMembershipJournal,
  type ReplicaMembershipState,
} from "../../replica/replicaMembershipProjection";
import type {
  ReplicaArtifactPublishOutcome,
  ReplicaArtifactRead,
  ReplicaArtifactReconciler,
  Slot,
} from "../../replica/replicaMembershipService";
import { ConnectLibraryClient, type LibraryAsk } from "./connectLibraryClient";
import { LibraryComputer, turnOver, type LibraryPieces } from "./connectLibraryComputer";
import {
  LibraryEnclosures,
  libraryVersionWaiting,
  type ConnectLibraryEnclosures,
} from "./connectLibraryEnclosures";
import { libraryCodeKeys, makeLibraryCode } from "./connectLibraryKeys";
import {
  isLibraryDoneWith,
  libraryArrived,
  libraryArtifactMark,
  libraryDeletions,
  libraryFilesOf,
  libraryForgetPurged,
  libraryMembership,
  libraryReads,
  libraryRoom,
  libraryRowMember,
  libraryRowName,
  libraryShown,
  libraryStillToCome,
  libraryUnread,
  libraryVersionsEver,
  libraryWritingKey,
  type LibraryLocal,
  type LibraryShown,
  type LibraryView,
} from "./connectLibraryReplica";
import {
  isLibraryOwnStop,
  libraryHostStatus,
  libraryNames,
  libraryQuestions,
  type LibraryOwnStop,
  type LibraryWhy,
} from "./connectLibraryStatus";
import { LibraryStore, type KeptLockedFile } from "./connectLibraryStore";
import { LibrarySync, type LibraryService, type LibraryStop } from "./connectLibrarySync";
import { LibraryVault } from "./connectLibraryVault";

/** What only the Connect sign-in on this computer has. */
export interface ConnectLibraryHost {
  readonly account: () =>
    | { readonly address: string; readonly email: string; readonly ended: boolean }
    | undefined;
  readonly ask: LibraryAsk;
  /** The signed list, while this computer is in on it and on no other. */
  readonly circle: () => Promise<ConnectCircle | undefined>;
  readonly circleIsNewer: () => void;
  readonly matched: () => Iterable<string>;
  readonly identity: () => {
    readonly publicKey: string;
    readonly sign: (text: string) => string;
  };
  readonly entryOf: (member: string) => ConnectEntryId | undefined;
  /** Connect no longer knows this sign-in. */
  readonly ended: () => void;
  /** Whether Connect may be told that a library is kept here changed. */
  readonly keepsChanged: () => void;
}

/** What artifact sync has, and what it is asked to do. */
export interface ConnectLibraryArtifacts {
  readonly state: () => ReplicaArtifactState;
  readonly membership: () => ReplicaMembershipState;
  readonly journal: ReplicaMembershipJournal;
  readonly reconciler: ReplicaArtifactReconciler;
  readonly sync: () => Promise<void>;
  readonly drain: () => Promise<void>;
  readonly restoring: () => { readonly done: number; readonly total: number } | undefined;
  /**
   * What is held here that `inStore` does not name, and how much of it was
   * queued now. `shows` says how much there is of what a version shows.
   */
  readonly countHeld: (input: {
    readonly inStore: ReadonlySet<string>;
    readonly shows?: (canvasId: string, versionId: string) => Promise<number>;
  }) => Promise<{ readonly versions: number; readonly bytes: number }>;
  readonly queueHeld: (given: {
    readonly inStore: ReadonlySet<string>;
    readonly since?: string | undefined;
    readonly most: number;
  }) => number;
  /** The version of an artifact that stands in a thread here. */
  readonly standsHere: (canvasId: string) => string | undefined;
  /** Nothing goes out any more of what is queued of an artifact now, which these notes delete. */
  readonly withdraw: (canvasId: string, notes: ReadonlyArray<string>) => void;
}

export interface ConnectLibraryServiceOptions {
  /** Where each account's library lies, in a file of its own. */
  readonly folder: string;
  readonly credentials: ProviderCredentialStore | undefined;
  readonly displayName: () => string;
  /** The folder or bucket that sync can use instead: one of them at a time. */
  readonly otherStore: {
    readonly isMember: () => boolean;
    readonly isOn: () => boolean;
    readonly turnOff: () => Promise<void>;
  };
  readonly artifacts: ConnectLibraryArtifacts;
  /** The pictures, videos and fonts that go along with them. */
  readonly enclosures: ConnectLibraryEnclosures;
  readonly now?: () => number;
  /** Only tests shorten the one, and have a service of their own for the other. */
  readonly patienceMs?: number;
  readonly client?: (ask: LibraryAsk) => LibraryClient;
}
/** What the service is asked. */
export type LibraryClient = LibraryService & Pick<ConnectLibraryClient, "order">;

/** That the person turned it on here, and what of the versions made before is still to be sent. */
interface On {
  readonly at: string;
  /** All of it, or what was made since. Nothing once that is done. */
  readonly sends?: { readonly since?: string };
}

const NAMES = {
  on: "on",
  vault: "vault",
  row: "row",
  deleted: "deleted",
  /** When each recovery code was first seen here. */
  codes: "codes-seen",
  /** What each computer called itself, which goes on after what it wrote was deleted. */
  names: "names",
  /** How little room the person was told is left. */
  roomSaid: "room-said",
} as const;

interface Engine {
  readonly computer: LibraryComputer;
  readonly sync: LibrarySync;
  readonly client: LibraryClient;
  readonly enclosures: LibraryEnclosures;
}

interface Opened {
  readonly path: string;
  readonly store: LibraryStore;
  on: On | undefined;
  engine?: Engine;
  lookedAt?: number;
  why?: LibraryWhy | undefined;
}

/** Lets go of what was deleted for good here, in one library. Doing it twice changes nothing more. */
type ForgetsIn = (library: Pick<Opened, "path" | "store">) => void;

/** What the person deleted here for good at one time. */
interface Leaving {
  readonly canvasIds: ReadonlySet<string>;
  /** The digests of the changes to these that the library of whoever was signed in had then. */
  readonly changes: ReadonlySet<string>;
}

interface Memo<A> {
  readonly of: ReadonlyArray<unknown>;
  readonly value: A;
}
const isOf = (memo: Memo<unknown> | undefined, of: ReadonlyArray<unknown>): boolean =>
  memo !== undefined && of.every((each, at) => each === memo.of[at]);

type Done = Omit<Extract<ConnectLibraryHostAnswer, { status: "ok" }>, "library" | "status">;
type Unsure = "library-last" | "library-no-end" | "library-short-end";
type Outcome = Done | ConnectLibraryHostRefusalKind;
/** Makes the change that sync asked for, once it is known where in a row that is. */
type Builds = Parameters<ReplicaArtifactSyncPorts["membership"]["publishArtifact"]>[0]["build"];

/** Somebody waits for it, so what is still being read must not keep them. */
const PATIENCE_MS = 30_000;
/** Several ask at once, and one look answers all of them. */
const LOOKED_JUST_NOW_MS = 5_000;
/** So that each one that is sent can be read again before more are put in the queue. */
const HELD_AT_ONCE = 20;
/** How many changes are taken in before anything else on this computer gets its turn. */
const READS_AT_ONCE = 50;
/** A code that was shown and never typed back is forgotten. */
const CODE_LASTS_MS = 60 * 60_000;

/** Reading went as far as there was anything, and only what this computer writes has to wait. */
const ONLY_WRITING: ReadonlySet<LibraryStop> = new Set([
  "off",
  "full",
  "not-next",
  "broken",
  "too-large",
  "waits",
  "new-row",
] satisfies ReadonlyArray<LibraryStop>);

const REFUSALS: Readonly<Record<LibraryOwnStop, ConnectLibraryHostRefusalKind>> = {
  off: "library-paused",
  full: "library-full",
  over: "library-off",
  "not-next": "library-waits",
  broken: "library-waits",
  "too-large": "library-waits",
  reading: "library-busy",
  waits: "library-waits",
  "new-row": "library-waits",
};
const refusalOf = (why: LibraryStop): ConnectLibraryHostRefusalKind =>
  isLibraryOwnStop(why) ? REFUSALS[why] : why;
/** Nothing was read, so what is known here is from before. */
const isNotRead = (why: LibraryStop | undefined): why is LibraryStop =>
  why !== undefined && !ONLY_WRITING.has(why);
/** Connect itself would not take anybody off now either. */
const TAKES_NOBODY_OFF: ReadonlySet<LibraryStop> = new Set([
  "unreachable",
  "no-sign-in",
  "not-signed-in",
  "not-allowed",
] satisfies ReadonlyArray<LibraryStop>);

export class ConnectLibraryService {
  readonly #options: ConnectLibraryServiceOptions;
  readonly #now: () => number;
  #host: ConnectLibraryHost | undefined;
  #opened: Opened | undefined;
  /** An account that has no library here, so that its file is not looked for each time. */
  #hasNone: string | undefined;
  #turn: Promise<unknown> = Promise.resolve();
  /** Until the library has let go of it, which waits for whatever goes on there right now. */
  readonly #leaving = new Set<Leaving>();
  /** What was not done in every library here yet, which waits for its turn and for the disk. */
  readonly #owedInAll = new Set<ForgetsIn>();
  /** What the disk did not let go of in a library here, by where that lies. */
  readonly #owed = new Map<string, ReadonlyArray<ForgetsIn>>();
  /** Something went wrong on this computer itself, which the library says once it is opened anew. */
  #hasFailed = false;
  #isDue = false;
  #syncing: Promise<void> | undefined;
  /** Pictures, videos and fonts go out beside all else, which gets its turn between two of them. */
  #enclosing: Promise<void> | undefined;
  #isEncloseDue = false;
  /** What versions show that were made a moment ago is being looked for. */
  readonly #collecting = new Set<Promise<void>>();
  /** Made and shown, and not in use before the person typed its end back. */
  #made: { readonly code: string; readonly at: number } | undefined;
  #shown: Memo<LibraryShown> | undefined;
  #membership: Memo<ReplicaMembershipState> | undefined;
  /** What the service said last to a computer that has no library here. */
  #there:
    | { readonly path: string; readonly state: ConnectLibraryState; readonly earlier: number }
    | undefined;
  #stopped = false;

  constructor(options: ConnectLibraryServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    options.enclosures.collector.onMore(() => this.#encloseSoon());
  }

  /** The Connect sign-in is there, which knows whose library this is. */
  attach(host: ConnectLibraryHost): void {
    this.#host = host;
  }

  stop(): void {
    this.#stopped = true;
    this.#close();
  }

  /** Once nothing is being read, written or synced for it any more. */
  async idle(): Promise<void> {
    for (;;) {
      const turn = this.#turn;
      await turn;
      await this.#syncing;
      await Promise.all(this.#collecting);
      await this.#enclosing;
      // What came after the turn is over begins a moment later.
      await turnOver();
      const isBusy = this.#syncing !== undefined || this.#enclosing !== undefined;
      if (turn === this.#turn && !isBusy) return;
    }
  }

  // Whose library it is, and what is kept of it.

  #close(): void {
    this.#opened?.store.close();
    this.#opened = undefined;
    this.#membership = undefined;
    this.#made = undefined;
  }

  #open(options: { readonly make?: true } = {}): Opened | undefined {
    const account = this.#stopped ? undefined : this.#host?.account();
    const path = account === undefined ? undefined : this.#pathOf(account);
    if (this.#opened !== undefined && this.#opened.path !== path) this.#close();
    if (path === undefined || this.#opened !== undefined) return this.#opened;
    if (options.make !== true) {
      if (this.#hasNone === path) return undefined;
      this.#hasNone = existsSync(path) ? undefined : path;
      if (this.#hasNone !== undefined) return undefined;
    }
    this.#hasNone = undefined;
    const store = new LibraryStore(path);
    const why = this.#hasFailed ? "library-failed" : undefined;
    this.#opened = { path, store, on: store.read<On>(NAMES.on), why };
    this.#hasFailed = false;
    return this.#opened;
  }

  #pathOf({ address, email }: { readonly address: string; readonly email: string }): string {
    const name = createHash("sha256")
      .update(`${address}|${connectEmailKey(email)}`)
      .digest("hex");
    return join(this.#options.folder, `${name.slice(0, 32)}.sqlite`);
  }

  #client(ask: LibraryAsk): LibraryClient {
    return this.#options.client?.(ask) ?? new ConnectLibraryClient({ ask });
  }

  async #engine(opened: Opened): Promise<Engine | ConnectHostRefusalKind> {
    if (opened.engine !== undefined) return opened.engine;
    const { store } = opened;
    const { credentials } = this.#options;
    const host = this.#host;
    if (credentials === undefined) return "no-key-storage";
    if (host === undefined) return "no-sign-in";
    let vault: LibraryVault;
    try {
      let ref = store.read<string>(NAMES.vault);
      if (ref !== undefined && !(await credentials.has(ref))) {
        // Its own keys are gone for good, and what it wrote with them stays. It begins anew.
        store.together(() => {
          store.forgetSecrets();
          store.write(NAMES.row, undefined);
          store.write(NAMES.vault, undefined);
        });
        ref = undefined;
      }
      if (ref === undefined) {
        ref = crypto.randomUUID();
        // Written down first, so no key is left there that nothing here names.
        store.write(NAMES.vault, ref);
        vault = await LibraryVault.make(credentials, ref);
      } else {
        vault = await LibraryVault.open(credentials, ref);
      }
    } catch {
      return "no-key-storage";
    }
    // Another account may sign in while something of this one still goes on.
    const isStill = () => this.#open() === opened;
    const client = this.#client(async (request) =>
      isStill() ? await host.ask(request) : "no-sign-in",
    );
    const { state } = this.#options.artifacts;
    const computer = await LibraryComputer.open({
      store,
      vault,
      pieces: this.#piecesFor(opened),
      synced: {
        isDoneWith: (file) => isLibraryDoneWith(this.#synced(), file),
        hasVersion: (canvasId, id) => {
          const versions = state().artifact(canvasId as CanvasId)?.versions ?? [];
          return versions.some(({ versionId }) => String(versionId) === id);
        },
      },
      identity: host.identity(),
    });
    const enclosures = new LibraryEnclosures(this.#options.enclosures, {
      onSince: () => (opened.on === undefined ? undefined : Date.parse(opened.on.at)),
      now: this.#now,
    });
    const sync = new LibrarySync({
      computer,
      store,
      vault,
      client,
      circle: async () => (isStill() ? await host.circle() : undefined),
      circleIsNewer: host.circleIsNewer,
      matched: host.matched,
      isOn: () => isStill() && opened.on !== undefined,
      isHeldBack: (kept) =>
        this.#isLeaving(kept) ||
        (kept.encloses !== undefined && enclosures.isHeldBack(kept.encloses)),
      now: this.#now,
    });
    opened.engine = { computer, sync, client, enclosures };
    this.#membership = undefined;
    return opened.engine;
  }

  /** While it is off here, what others send is read on, but takes up no room for its own sake. */
  #piecesFor(opened: Opened): LibraryPieces {
    const { pieces } = this.#options.enclosures.store;
    return {
      ...pieces,
      keep: (...piece) => {
        if (opened.on !== undefined) pieces.keep(...piece);
      },
      lacks: (...piece) => opened.on !== undefined && pieces.lacks(...piece),
    };
  }

  // One thing at a time.

  /** Whatever is still to be forgotten goes first, since it might go out otherwise. */
  #next<A>(run: () => Promise<A>): Promise<A | "library-failed"> {
    return this.#inTurn(async () => {
      await this.#forgetOwed();
      return await run();
    });
  }

  #inTurn<A>(run: () => Promise<A>): Promise<A | "library-failed"> {
    const result = this.#turn.then(async () => {
      try {
        return await run();
      } catch {
        // What is in memory may be ahead of the disk now, so it is read anew.
        this.#close();
        this.#hasFailed = true;
        return "library-failed" as const;
      }
    });
    this.#turn = result;
    return result;
  }

  /** What a person waits for. It does not begin any more once `late` was the answer. */
  async #inTime<A, B>(late: B, run: () => Promise<A>): Promise<A | B | "library-failed"> {
    let begun = false;
    let isLate = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<B>((resolve) => {
      timer = setTimeout(() => {
        if (begun) return;
        isLate = true;
        resolve(late);
      }, this.#options.patienceMs ?? PATIENCE_MS);
    });
    const done = this.#next(async () => {
      if (isLate) return late;
      begun = true;
      return await run();
    });
    try {
      return await Promise.race([done, waited]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Something changed: at the service, on the signed list, or here. */
  soon(): void {
    if (this.#isDue || this.#stopped) return;
    this.#isDue = true;
    void this.#inTurn(async () => {
      this.#isDue = false;
      await this.#forgetOwed();
      await this.#look();
    }).then(() => this.#sync());
  }

  /**
   * The regular look. While artifact sync goes on by itself here, that looks
   * instead, but it does not go on with what was here before it was turned on.
   */
  look(): void {
    const opened = this.#open();
    const syncs =
      opened?.on !== undefined &&
      opened.on.sends === undefined &&
      opened.engine?.computer.row !== undefined;
    if (opened !== undefined && !syncs) this.soon();
  }

  async #look(options: { readonly unlessJustNow?: true } = {}): Promise<LibraryStop | undefined> {
    const opened = this.#open();
    if (opened === undefined) return undefined;
    const { store } = opened;
    const account = this.#host?.account();
    if (account?.ended !== false) return "no-sign-in";
    // One without a row has nothing to tell the others while it is off.
    const begins = opened.on !== undefined;
    if (!begins && store.read(NAMES.row) === undefined) return undefined;
    const isFresh = this.#now() - (opened.lookedAt ?? -Infinity) < LOOKED_JUST_NOW_MS;
    if (options.unlessJustNow === true && isFresh && opened.why === undefined) return undefined;
    const engine = await this.#engine(opened);
    if (typeof engine === "string") return (opened.why = engine);
    const had = engine.computer.row;
    return this.#heard(opened, engine, await engine.sync.look({ begins }), had);
  }

  /** What came of asking the service. */
  #heard(
    opened: Opened,
    { computer, sync }: Engine,
    why: LibraryStop | undefined,
    had: string | undefined,
  ): LibraryStop | undefined {
    const isFirst = opened.lookedAt === undefined;
    opened.why = why;
    if (!isNotRead(why)) opened.lookedAt = this.#now();
    if (why === "not-signed-in") this.#host?.ended();
    // There is more to read, once whatever else waits had its turn.
    if (why === "reading") this.soon();
    this.#there = undefined;
    if (sync.deleted !== undefined && opened.on !== undefined) this.#turnOff(opened, had);
    if (computer.list !== undefined) {
      this.#noteCodes(opened, computer);
      this.#noteNames(opened, computer);
    }
    this.#noteRoom(opened);
    if (isFirst && opened.lookedAt !== undefined) this.#host?.keepsChanged();
    return why;
  }

  #noteCodes({ store }: Opened, computer: LibraryComputer): void {
    const seen = store.read<Readonly<Record<string, string>>>(NAMES.codes) ?? {};
    const news = computer.stand().codes.filter(({ signs }) => !Object.hasOwn(seen, signs));
    if (news.length === 0) return;
    const at = new Date(this.#now()).toISOString();
    store.write(NAMES.codes, {
      ...seen,
      ...Object.fromEntries(news.map(({ signs }) => [signs, at])),
    });
  }

  #noteNames({ store }: Opened, computer: LibraryComputer): void {
    const had = this.#namesIn(store);
    const names = new Map([...had, ...libraryNames({ computer, store })]);
    const isSame = [...names].every(([member, name]) => had.get(member) === name);
    if (!isSame) store.write(NAMES.names, [...names]);
  }

  /** Once there is more room again, the person is told anew when that is used up. */
  #noteRoom({ store }: Opened): void {
    const said = store.read<ConnectLibraryHostRoomLevel>(NAMES.roomSaid);
    if (said === undefined) return;
    const level = this.status().space?.level;
    if (level !== said && level !== "full") store.write(NAMES.roomSaid, level);
  }

  #namesIn(store: LibraryStore | undefined): ReadonlyMap<string, string> {
    return new Map(store?.read<ReadonlyArray<readonly [string, string]>>(NAMES.names));
  }

  /** Whether Connect tells this computer that something is new. Only one that answered may be told. */
  get listens(): boolean {
    const opened = this.#open();
    return opened?.lookedAt !== undefined && this.#isKeptHere(opened);
  }

  #hasRow({ engine, store }: Opened): boolean {
    return (engine?.computer.row ?? store.read(NAMES.row)) !== undefined;
  }

  /** Whether this computer has a part in the library, also while it is off here. */
  #isKeptHere(opened = this.#open()): opened is Opened {
    return opened !== undefined && (opened.on !== undefined || this.#hasRow(opened));
  }

  // As artifact sync has it.

  get isOn(): boolean {
    return this.#open()?.on !== undefined;
  }

  get address(): string | undefined {
    return this.#host?.account()?.address;
  }

  #local({ engine, store }: Opened): LibraryLocal | undefined {
    const row = engine?.computer.row ?? store.read<{ readonly row: string }>(NAMES.row)?.row;
    const writingKey = row === undefined ? undefined : libraryWritingKey(store, row);
    if (row === undefined || writingKey === undefined) return undefined;
    return { row, writingKey, displayName: this.#options.displayName() };
  }

  #view({ engine, store }: Opened): LibraryView | undefined {
    if (engine?.computer.list === undefined || !engine.computer.isRowOwn) return undefined;
    return { computer: engine.computer, store, sync: engine.sync };
  }

  /** Worked out once for as long as nothing was read or written. Artifact sync asks for each change. */
  #shownNow(view: LibraryView): LibraryShown {
    const { computer, sync } = view;
    const heldBack = sync.heldBack();
    const of = [computer.stand(), sync.state, heldBack.join()];
    if (this.#shown === undefined || !isOf(this.#shown, of)) {
      this.#shown = { of, value: libraryShown(view, new Set(heldBack)) };
    }
    return this.#shown.value;
  }

  /**
   * Who shares the library, for artifact sync, or nothing while it is off here.
   * Before its keys were read this computer has its name only: what is made
   * then waits in the queue.
   */
  membership(): ReplicaMembershipState | undefined {
    const opened = this.#open();
    if (opened?.on === undefined) return undefined;
    const local = this.#local(opened);
    if (local === undefined) return undefined;
    const view = this.#view(opened);
    const shown = view === undefined ? undefined : this.#shownNow(view);
    const projection = this.#options.artifacts.membership();
    const of = [projection, shown, local.row, local.displayName];
    if (this.#membership === undefined || !isOf(this.#membership, of)) {
      this.#membership = { of, value: libraryMembership(projection, local, shown) };
    }
    return this.#membership.value;
  }

  /**
   * What artifact sync asks for waits for its turn. By then it may be for
   * nothing: the person turned it off, or signed in to another account.
   */
  async #whileOn<A>(run: () => Promise<A>): Promise<A | "off" | "library-failed"> {
    const asked = this.#open();
    const at = asked?.on?.at;
    if (asked === undefined || at === undefined) return "off";
    return await this.#next(async () => {
      const now = this.#open();
      return now?.path === asked.path && now.on?.at === at ? await run() : "off";
    });
  }

  /** What artifact sync asks a replica in a folder or a bucket for. */
  readonly replica: ReplicaArtifactSyncPorts["membership"] = {
    execute: async (command) => {
      if (command.kind !== "pull") return notConfigured();
      const read = await this.#whileOn(async () => {
        const why = await this.#look({ unlessJustNow: true });
        const taken = await this.#takeIn();
        this.#settle();
        return { why, ...taken };
      });
      if (read === "off") return notConfigured();
      // What waited may have room by now, here or there, or may be this computer's to send. A file
      // may also be there that was not, which is looked for however little can be read just now.
      this.#encloseSoon();
      // While there is more to read, what came so far is taken in already.
      const isRead = read !== "library-failed" && (read.why === "reading" || !isNotRead(read.why));
      if (!isRead) {
        return {
          kind: "refused",
          reason: "store-unavailable",
          message: "Octant Connect cannot be read right now.",
        };
      }
      return {
        kind: "pulled",
        applied: 0,
        refused: read.refused,
        artifacts: read.kept,
        joinRequests: [],
      };
    },
    restoreListing: async () => {
      const listing = await this.#whileOn(async () => {
        const why = await this.#look({ unlessJustNow: true });
        const view = this.#viewNow();
        if (view === undefined || isNotRead(why)) return undefined;
        return { listed: this.#shownNow(view).listed, unread: this.#unread(view) };
      });
      if (listing === "off") return { status: "not-configured" };
      return listing === undefined || listing === "library-failed"
        ? { status: "unavailable" }
        : { status: "listed", ...listing };
    },
    restoreRead: async ({ listed, slots }) => {
      const read = await this.#whileOn(async () => {
        const view = this.#viewNow();
        if (view === undefined) return undefined;
        const reads = this.#reads(view.store, slots);
        const { reconciler } = this.#options.artifacts;
        const done = reconciler.reconcile({ reads, listed, restoring: true });
        this.#settle();
        return done;
      });
      if (read === "off") return { status: "not-configured" };
      // Others get their turn between two of these.
      await turnOver();
      return read === undefined || read === "library-failed"
        ? { status: "unavailable" }
        : { status: "read", ...read };
    },
    publishArtifact: async ({ build, queueId }) => {
      const sent = await this.#whileOn(async () => await this.#publish(queueId, build));
      if (sent === "off") return { status: "not-configured" };
      if (sent === "library-failed") return { status: "failed", reason: "not-connected" };
      if (sent.status === "published") this.#encloseSoon();
      return sent;
    },
  };

  /** What came of the pictures, videos and fonts belongs to the versions that are here now. */
  #settle(): void {
    const view = this.#viewNow();
    const engine = this.#open()?.engine;
    if (view !== undefined) engine?.enclosures.settle(view, this.#options.artifacts.state());
  }

  #viewNow(): LibraryView | undefined {
    const opened = this.#open();
    return opened === undefined ? undefined : this.#view(opened);
  }

  #unread(view: LibraryView) {
    const { membership, state } = this.#options.artifacts;
    const queued = new Set(state().queue.map(({ queueId }) => queueId));
    return libraryUnread(view, { holds: membership().holds, queued });
  }

  /** What was signed at these places, without what the person deleted here for good just now. */
  #reads(store: LibraryStore, slots: ReadonlyArray<Slot>): ReadonlyArray<ReplicaArtifactRead> {
    const staying = slots.filter(({ instanceId, sequence }) => {
      const kept = store.file(instanceId, sequence);
      return kept?.kind === "locked" && !this.#isLeaving(kept);
    });
    return libraryReads(store, staying);
  }

  /**
   * What got there counts as sent from when that is known. So it does before
   * anything is taken in that others made of it, or that says it was deleted.
   */
  #takeInArrived(): void {
    const view = this.isOn ? this.#viewNow() : undefined;
    if (view === undefined) return;
    for (const { queued, slot } of libraryArrived(view, this.#options.artifacts.state().queue)) {
      const entry = this.#entryAt(view.store, slot, (origin) =>
        replicaCanvasEntryFor(queued, origin),
      );
      this.#notePublished(queued.queueId, entry);
    }
  }

  /**
   * What was asked for, as it is at its place in this computer's row. It is
   * made from what was asked, since the library lets go of the text once the
   * artifact is deleted here for good.
   */
  #entryAt(store: LibraryStore, slot: Slot, build: Builds): ReturnType<Builds> {
    const displayName = this.#options.displayName();
    const publicKey = libraryWritingKey(store, slot.instanceId);
    return build({ ...slot, displayName, publicKey } as Parameters<Builds>[0]);
  }

  #notePublished(queueId: string, { contentHash, origin }: ReturnType<Builds>): void {
    const { displayName, instanceId, sequence } = origin;
    this.#options.artifacts.journal.append({
      eventName: REPLICA_ARTIFACT_EVENT_NAMES.published,
      payload: { queueId, instanceId, displayName, sequence, contentHash },
    });
  }

  /** Takes in what is new, some at a time, and again for as long as that brings any. */
  async #takeIn(): Promise<ReturnType<ReplicaArtifactReconciler["reconcile"]>> {
    const { reconciler } = this.#options.artifacts;
    this.#takeInArrived();
    const kept = new Map<
      string,
      ReturnType<ReplicaArtifactReconciler["reconcile"]>["kept"][number]
    >();
    let refused: ReturnType<ReplicaArtifactReconciler["reconcile"]>["refused"] = [];
    for (;;) {
      const view = this.isOn ? this.#viewNow() : undefined;
      const unread = view === undefined ? [] : this.#unread(view);
      if (view === undefined || unread.length === 0) break;
      const listed = this.#shownNow(view).listed;
      const before = kept.size;
      const all: Array<(typeof refused)[number]> = [];
      for (let from = 0; from < unread.length && this.isOn; from += READS_AT_ONCE) {
        const reads = this.#reads(view.store, unread.slice(from, from + READS_AT_ONCE));
        const done = reconciler.reconcile({ reads, listed });
        for (const each of done.kept) kept.set(`${each.instanceId}/${String(each.sequence)}`, each);
        all.push(...done.refused);
        await turnOver();
      }
      refused = all;
      if (kept.size === before || unread.length <= READS_AT_ONCE) break;
    }
    const deleted = this.#takeInDeletions();
    return { kept: [...kept.values(), ...deleted.kept], refused: [...refused, ...deleted.refused] };
  }

  /**
   * All that is there of an artifact, before it goes. What is not taken in here
   * by then never is, so nothing of it waits for what is missing before it.
   */
  async #takeInAllOf(canvasId: string): Promise<void> {
    await this.#takeIn();
    const view = this.#viewNow();
    if (view === undefined) return;
    const { store } = view;
    const left = this.#unread(view).filter(({ instanceId, sequence }) => {
      const kept = store.file(instanceId, sequence);
      return kept?.kind === "locked" && kept.about?.canvasId === canvasId;
    });
    for (let from = 0; from < left.length; from += READS_AT_ONCE) {
      const reads = this.#reads(store, left.slice(from, from + READS_AT_ONCE));
      this.#options.artifacts.reconciler.reconcile({ reads, listed: reads, restoring: true });
      await turnOver();
    }
  }

  /**
   * What was deleted for good shows as deleted here at once. It waits for
   * nothing that came before the note in its row, since nobody could say what
   * is missing there.
   */
  #takeInDeletions(): ReturnType<ReplicaArtifactReconciler["reconcile"]> {
    const { artifacts, displayName } = this.#options;
    const view = this.isOn ? this.#viewNow() : undefined;
    if (view === undefined) return { kept: [], refused: [] };
    const names = this.#namesIn(view.store);
    const reads = libraryDeletions(view, {
      holds: artifacts.membership().holds,
      artifacts: artifacts.state(),
      standsHere: artifacts.standsHere,
      nameOf: (row) =>
        row === view.computer.row
          ? displayName()
          : (names.get(libraryRowMember(view, row) ?? "") ??
            libraryRowName(view.store, row) ??
            // It never sent anything that says what it is called.
            "another computer"),
    });
    if (reads.length === 0) return { kept: [], refused: [] };
    return artifacts.reconciler.reconcile({ reads, listed: [] });
  }

  async #publish(queueId: string, build: Builds): Promise<ReplicaArtifactPublishOutcome> {
    const opened = this.#open();
    const engine = opened === undefined ? "no-sign-in" : await this.#engine(opened);
    if (opened === undefined || typeof engine === "string") {
      return { status: "failed", reason: "key-unavailable" };
    }
    if (!this.#isQueued(queueId)) return { status: "withdrawn" };
    const displayName = this.#options.displayName();
    const had = engine.computer.row;
    const sent = await engine.sync.publish({ queueId, displayName, build: build as never }, () =>
      this.#isQueued(queueId),
    );
    if (sent === "withdrawn") return { status: "withdrawn" };
    if (typeof sent === "string") {
      this.#heard(opened, engine, sent, had);
      if (opened.on === undefined) return { status: "not-configured" };
      if (sent === "no-key-storage") return { status: "failed", reason: "key-unavailable" };
      if (sent === "not-allowed") return { status: "failed", reason: "not-a-member" };
      return { status: "failed", reason: isLibraryOwnStop(sent) ? "refused" : "not-connected" };
    }
    opened.why = undefined;
    const { number: sequence, row } = sent;
    const slot = { instanceId: row as ReplicaInstanceId, sequence };
    const entry = this.#entryAt(opened.store, slot, build);
    // Turned off while it went out, it comes from there like any other once that is on again.
    if (!this.#isQueued(queueId) && this.#isKnown(entry.artifact.canvasId)) {
      return { status: "withdrawn" };
    }
    this.#notePublished(queueId, entry);
    return { status: "published", sequence };
  }

  #isQueued(queueId: string): boolean {
    return this.#options.artifacts.state().queue.some((queued) => queued.queueId === queueId);
  }

  /** Whether there is anything of an artifact here, which there is not once it is deleted for good. */
  #isKnown(canvasId: string): boolean {
    const { standsHere, state } = this.#options.artifacts;
    return (
      state().artifact(canvasId as CanvasId) !== undefined || standsHere(canvasId) !== undefined
    );
  }

  /** Reads and sends through artifact sync, and then what was here before it was turned on. */
  async #sync(): Promise<void> {
    if (this.#syncing !== undefined) return await this.#syncing;
    this.#syncing = this.#syncOnce()
      .catch(() => undefined)
      .finally(() => {
        this.#syncing = undefined;
      });
    await this.#syncing;
  }

  async #syncOnce(): Promise<void> {
    if (this.membership() === undefined) return;
    await this.#options.artifacts.sync();
    await this.#sendHeld();
    this.#encloseSoon();
  }

  async #sendHeld(): Promise<void> {
    const { artifacts } = this.#options;
    for (;;) {
      const opened = this.#open();
      const sends = opened?.on?.sends;
      const view = this.#viewNow();
      if (opened === undefined || sends === undefined || view === undefined) return;
      if (opened.why !== undefined || artifacts.restoring() !== undefined) return;
      if (artifacts.state().queue.length === 0) {
        const inStore = libraryVersionsEver(view);
        const queued = artifacts.queueHeld({ inStore, since: sends.since, most: HELD_AT_ONCE });
        if (queued === 0) {
          this.#setOn(opened, { at: opened.on?.at ?? "" });
          return;
        }
      }
      const waiting = artifacts.state().queue.length;
      await artifacts.drain();
      if (artifacts.state().queue.length >= waiting) return;
    }
  }

  // Pictures, videos and fonts.

  /**
   * A version was just made here. What it shows is kept as it is now, also
   * where the version itself has to wait before it gets there.
   */
  versionMade(versionId: string): void {
    if (!this.isOn) return;
    const { collector, store } = this.#options.enclosures;
    const state = this.#options.artifacts.state();
    const queued = state.outbox.find(({ bundle }) => String(bundle.octant.versionId) === versionId);
    // As it waits to go: one that was restored a moment ago may only be opened in a thread now.
    const version = queued && libraryVersionWaiting(queued, state, store);
    if (version === undefined) return;
    const collecting = collector
      .collect(version)
      .catch(() => undefined)
      .then(() => this.#encloseSoon())
      .finally(() => this.#collecting.delete(collecting));
    this.#collecting.add(collecting);
  }

  /** Once more after what goes on now, which may have passed over what is new. */
  #encloseSoon(): void {
    this.#isEncloseDue = true;
    this.#enclosing ??= this.#encloseWhileDue()
      .catch(() => undefined)
      .finally(() => {
        this.#enclosing = undefined;
      });
  }

  async #encloseWhileDue(): Promise<void> {
    while (this.#isEncloseDue && !this.#stopped) {
      this.#isEncloseDue = false;
      await this.#encloseAll();
    }
  }

  /**
   * Sends what is here of them, and looks for those of one version after
   * another, also where nothing can go there or has room: a file may not be
   * the same by the time that it can.
   */
  async #encloseAll(): Promise<void> {
    const { artifacts } = this.#options;
    const { collector, store } = this.#options.enclosures;
    let left: ReadonlyArray<CanvasMadeVersion> | undefined;
    for (;;) {
      const next = await this.#whileOn(() => this.#encloseNext());
      if (next === "sent") continue;
      const view = next === "waits" || next === "nothing" ? this.#viewNow() : undefined;
      const engine = this.#open()?.engine;
      if (view === undefined || engine === undefined) return;
      left ??= engine.enclosures.uncollected(view, artifacts.state());
      const { revision } = store;
      while (next === "waits" || store.revision === revision) {
        const [version, ...others] = left;
        if (version === undefined || !this.isOn) return;
        left = others;
        // It may have been deleted for good since that list was made.
        if (!this.#isKnown(version.canvasId)) continue;
        // One that cannot be looked at just now keeps no other waiting.
        await collector.collect(version).catch(() => undefined);
      }
    }
  }

  /** One of them, once no text of an artifact waits any more. */
  async #encloseNext(): Promise<"sent" | "nothing" | "waits"> {
    const { artifacts } = this.#options;
    const opened = this.#open();
    const engine = opened?.engine;
    const view = this.#viewNow();
    if (opened === undefined || engine === undefined || view === undefined) return "waits";
    const isBefore = opened.on?.sends !== undefined || artifacts.state().queue.length > 0;
    if (isBefore || opened.why !== undefined || artifacts.restoring() !== undefined) return "waits";
    const what = await engine.enclosures.next(view);
    if (what === undefined) return "nothing";
    const had = engine.computer.row;
    const why = await engine.sync.enclose(what);
    if (why === undefined) engine.enclosures.wasSent(view, what);
    if (why === "unread") engine.enclosures.passOver(what);
    // Without room it waits by itself, and what is smaller may still go.
    if (why === undefined || why === "full" || why === "unread") return "sent";
    this.#heard(opened, engine, why, had);
    // One that has to begin another row does so with the next look, and not at once each time.
    return "waits";
  }

  // Turning it on and off.

  #setOn(opened: Opened, on: On | undefined): void {
    opened.on = on;
    opened.store.write(NAMES.on, on);
    this.#membership = undefined;
  }

  #turnOff(opened: Opened, row = this.#local(opened)?.row): void {
    if (opened.on === undefined) return;
    this.#setOn(opened, undefined);
    if (row === undefined) return;
    // What waits in the queue was for this library, and would otherwise go to the next store.
    this.#options.artifacts.journal.append({
      eventName: REPLICA_MEMBERSHIP_EVENT_NAMES.left,
      payload: { instanceId: row, toldStore: false },
    });
  }

  async #turnOn(send: "new" | "everything"): Promise<Outcome> {
    if (this.#options.otherStore.isMember()) return "other-store";
    if (this.#options.credentials === undefined) return "no-key-storage";
    const ready = await this.#ready({ make: true });
    if (typeof ready === "string") return ready;
    const { engine, opened } = ready;
    if (opened.on !== undefined) {
      // On already, and now also with what was here before that.
      if (send === "everything") this.#setOn(opened, { at: opened.on.at, sends: {} });
      this.soon();
      return {};
    }
    const state = await engine.client.state();
    if (state.status === "refused") return this.#refusedBy(state.kind);
    if (!state.value.takes && state.value.rows.length === 0) return "not-offered";
    // What was not sent before it was turned off is asked about anew.
    const notKept = await engine.sync.keepBack();
    if (notKept !== undefined && notKept !== "new-row") return refusalOf(notKept);
    await this.#options.otherStore.turnOff();
    engine.sync.forgetDeleted();
    const at = new Date(this.#now()).toISOString();
    this.#setOn(opened, { at, sends: send === "new" ? { since: at } : {} });
    this.soon();
    return {};
  }

  /** Its keys are open, and this computer is in on the signed list. */
  async #ready(
    options: { readonly make?: true } = {},
  ): Promise<{ readonly opened: Opened; readonly engine: Engine } | ConnectHostRefusalKind> {
    const account = this.#host?.account();
    if (account === undefined || account.ended) return "no-sign-in";
    if ((await this.#host?.circle()) === undefined) return "not-allowed";
    const opened = this.#open(options);
    if (opened === undefined) return "not-found";
    const engine = await this.#engine(opened);
    return typeof engine === "string" ? engine : { opened, engine };
  }

  #refusedBy(kind: ConnectHostRefusalKind): ConnectHostRefusalKind {
    if (kind === "not-signed-in") this.#host?.ended();
    return kind;
  }

  // What the person asks for.

  async command(command: ConnectLibraryHostCommand): Promise<ConnectLibraryHostAnswer> {
    const done = await this.#do(command);
    const library = this.status();
    return typeof done === "string"
      ? { status: "refused", kind: done, library }
      : { status: "ok", library, ...done };
  }

  async #do(command: ConnectLibraryHostCommand): Promise<Outcome> {
    switch (command.kind) {
      case "look": {
        if (!this.#isKeptHere()) {
          return await this.#inTime("library-busy", () => this.#askWhatIsThere());
        }
        if (this.isOn) {
          this.soon();
          return {};
        }
        // Off says nothing of what stands in its way, so the answer does.
        return await this.#inTime("library-busy" as const, async () => {
          const why = await this.#look({ unlessJustNow: true });
          return isNotRead(why) ? refusalOf(why) : {};
        });
      }
      case "count": {
        const { artifacts, enclosures } = this.#options;
        const view = this.#viewNow();
        const inStore = view === undefined ? new Set<string>() : libraryVersionsEver(view);
        return {
          count: await artifacts.countHeld({ inStore, shows: enclosures.collector.measure() }),
        };
      }
      case "turn-off": {
        // At once, also while something is being read.
        const opened = this.#open();
        if (opened !== undefined) this.#turnOff(opened);
        // What was signed and did not get there is taken back.
        this.soon();
        return {};
      }
      case "make-code": {
        const opened = this.#open();
        if (opened?.on === undefined) return "library-off";
        // Right after it was turned on, there is no row yet to say the code in.
        if (!this.#hasRow(opened)) {
          const why = await this.#inTime("library-busy" as const, () => this.#begin());
          if (why !== undefined) return why;
        }
        this.#made = { code: makeLibraryCode(), at: this.#now() };
        return { code: this.#made.code };
      }
      case "room-said": {
        this.#open()?.store.write(NAMES.roomSaid, command.level);
        return {};
      }
      default:
        return await this.#inTime("library-busy", () => this.#act(command));
    }
  }

  async #act(
    command: Exclude<
      ConnectLibraryHostCommand,
      { readonly kind: "look" | "count" | "turn-off" | "make-code" | "room-said" }
    >,
  ): Promise<Outcome> {
    switch (command.kind) {
      case "turn-on":
        return await this.#turnOn(command.send);
      case "keep-code":
        return await this.#keepCode(command.typed);
      case "use-code":
        return await this.#useCode(command.code, command.had);
      case "go-on": {
        const ready = await this.#ready();
        if (typeof ready === "string") return ready;
        ready.engine.computer.goOn();
        this.soon();
        return {};
      }
      case "delete-everything":
        return await this.#deleteEverything();
      case "list-room": {
        const read = await this.#readNow();
        if (typeof read === "string") return read;
        return { room: libraryRoom(read.view, this.#options.artifacts.state()) };
      }
      case "delete-artifact":
        return await this.#deleteArtifact(command);
      case "order-deletion":
      case "stop-deletion": {
        const host = this.#host;
        if (host === undefined) return "no-sign-in";
        const reply = await this.#client(host.ask).order(command.kind === "order-deletion");
        if (reply.status === "refused") return this.#refusedBy(reply.kind);
        if (reply.value !== "done")
          return refusalOf(reply.value === "taken" ? "waits" : reply.value);
        await this.#readState();
        return {};
      }
    }
  }

  /** Whether the service keeps libraries at all, for a computer that has none here. */
  async #askWhatIsThere(): Promise<Outcome> {
    const host = this.#host;
    const account = host?.account();
    if (host === undefined || account?.ended !== false) return "no-sign-in";
    const circle = await host.circle();
    if (circle === undefined) return "not-allowed";
    const state = await this.#client(host.ask).state();
    if (state.status === "refused") return this.#refusedBy(state.kind);
    this.#there = {
      path: this.#pathOf(account),
      state: state.value,
      earlier: state.value.rows.filter(({ list }) => list !== circle.id).length,
    };
    return {};
  }

  /** So that what was just changed there shows at once, whether or not the library is on here. */
  async #readState(): Promise<void> {
    if (!this.#isKeptHere()) return void (await this.#askWhatIsThere());
    const ready = await this.#ready();
    if (typeof ready === "string") return;
    const { engine, opened } = ready;
    const had = engine.computer.row;
    this.#heard(opened, engine, await engine.sync.look({ begins: opened.on !== undefined }), had);
  }

  async #begin(): Promise<ConnectLibraryHostRefusalKind | undefined> {
    const ready = await this.#ready();
    if (typeof ready === "string") return ready;
    const { engine, opened } = ready;
    const had = engine.computer.row;
    const looked = this.#heard(opened, engine, await engine.sync.look({ begins: true }), had);
    if (this.#hasRow(opened)) return undefined;
    return looked === undefined ? "library-waits" : refusalOf(looked);
  }

  async #keepCode(typed: string): Promise<Outcome> {
    const made = this.#made;
    if (made === undefined || this.#now() - made.at > CODE_LASTS_MS) return "not-found";
    if (!isLibraryCodeEnd(made.code, typed)) return "code-mistyped";
    const newCode = libraryCodeKeys(made.code);
    const ready = await this.#ready();
    if (typeof ready === "string") return ready;
    const { engine, opened } = ready;
    if (opened.on === undefined) return "library-off";
    const { computer, sync } = engine;
    const had = computer.row;
    const looked = this.#heard(opened, engine, await sync.look({ begins: true }), had);
    if (isNotRead(looked)) return refusalOf(looked);
    // It was deleted meanwhile, on another computer.
    if (opened.on === undefined) return "library-off";
    if (newCode === undefined) return "code-mistyped";
    const stands = () =>
      computer.stand().codes.some(({ signs }) => signs === newCode.signs.publicKey);
    // Said once, also when the person types it again: another time would be another code of the
    // same letters.
    const why = await sync.say(() => {
      if (!stands()) computer.writeKeyFile({ newCode });
    });
    this.#heard(opened, engine, why, had);
    // Nobody may rely on one that is only here, on the computer that it is there to replace, or on
    // one that went with the library while it was being said.
    if (!stands() || computer.waiting().length > 0 || sync.deleted !== undefined) {
      return why === undefined ? "library-waits" : refusalOf(why);
    }
    this.#made = undefined;
    return {};
  }

  async #useCode(typed: string, had: ReadonlyArray<string> | undefined): Promise<Outcome> {
    const code = libraryCodeKeys(typed);
    if (code === undefined) return "code-mistyped";
    if (this.#options.otherStore.isMember()) return "other-store";
    const ready = await this.#ready({ make: true });
    if (typeof ready === "string") return ready;
    const { engine, opened } = ready;
    const { computer, sync } = engine;
    const row = computer.row;
    const looked = this.#heard(opened, engine, await sync.look({ begins: false }), row);
    if (isNotRead(looked)) return refusalOf(looked);
    const fetched = await sync.fetchEverything();
    if (fetched !== undefined) return refusalOf(fetched);
    const found = await computer.readWithCode(code, new Set(had));
    if (found === undefined) return "code-unknown";
    if (had === undefined && found.asks.length > 0) {
      return { asks: libraryQuestions({ computer, store: opened.store }, found.asks) };
    }
    await this.#options.otherStore.turnOff();
    sync.forgetDeleted();
    computer.recover(code, found.standing);
    this.#setOn(opened, { at: new Date(this.#now()).toISOString() });
    // It is open here from now on. Whether the rest gets there is told by how it stands.
    this.#heard(opened, engine, await sync.look({ begins: true }), computer.row);
    this.soon();
    return {};
  }

  /** What is there now, for something that is done with it while it is on here. */
  async #readNow(): Promise<
    | { readonly opened: Opened; readonly engine: Engine; readonly view: LibraryView }
    | ConnectLibraryHostRefusalKind
  > {
    const ready = await this.#ready();
    if (typeof ready === "string") return ready === "not-found" ? "library-off" : ready;
    const { engine, opened } = ready;
    if (opened.on === undefined) return "library-off";
    const had = engine.computer.row;
    const looked = this.#heard(opened, engine, await engine.sync.look({ begins: true }), had);
    if (isNotRead(looked)) return refusalOf(looked);
    const view = this.#viewNow();
    // It was deleted meanwhile, on another computer.
    return opened.on === undefined || view === undefined ? "library-off" : { ...ready, view };
  }

  /**
   * Every version of one artifact that this computer knows of, with all that
   * they show, when they are those that the person was asked about. What was
   * made meanwhile on another stays, and so does what is made of it from now on.
   */
  async #deleteArtifact({
    canvasId,
    mark,
  }: Extract<ConnectLibraryHostCommand, { readonly kind: "delete-artifact" }>): Promise<Outcome> {
    const read = await this.#readNow();
    if (typeof read === "string") return read;
    const { engine, opened, view } = read;
    // What that computer sent may be of this artifact too, and nobody here can tell.
    const needsKeys = this.status().computers.some(({ standing }) => standing === "needs-keys");
    if (needsKeys) return "library-needs-keys";
    const now = libraryArtifactMark(view, canvasId);
    if (now === undefined)
      return engine.sync.isGoing(canvasId) ? { deletion: "waits" } : "not-found";
    if (now !== mark) return "library-artifact-changed";
    await this.#takeInAllOf(canvasId);
    if (opened.on === undefined) return "library-off";
    const files = libraryFilesOf(view, canvasId);
    const { artifacts } = this.#options;
    const known = artifacts.state().artifact(canvasId as CanvasId);
    const row = engine.computer.row ?? "";
    const artifact = {
      canvasId,
      hostId: known?.originHostId ?? row,
      projectName: known?.projectName ?? "Project",
    } as ConnectLibraryNote["artifact"];
    const done = await engine.sync.delete(artifact, files, (notes) =>
      artifacts.withdraw(canvasId, notes),
    );
    if (typeof done === "string") return refusalOf(done);
    const { isPart, why } = done;
    this.#heard(opened, engine, why, row);
    await this.#takeIn();
    this.#settle();
    // There may be room now for what had none.
    this.soon();
    if (engine.sync.isGoing(canvasId)) return { deletion: "waits" };
    return { deletion: isPart ? "partly" : "done" };
  }

  async #deleteEverything(): Promise<Outcome> {
    const ready = await this.#ready({ make: true });
    if (typeof ready === "string") return ready;
    const { engine, opened } = ready;
    const had = engine.computer.row;
    const looked = this.#heard(
      opened,
      engine,
      await engine.sync.look({ begins: opened.on !== undefined }),
      had,
    );
    if (isNotRead(looked)) return refusalOf(looked);
    const row = engine.computer.row;
    const why = await engine.sync.deleteAll();
    this.#heard(opened, engine, why, row);
    if (why !== undefined) return refusalOf(why);
    await this.#readState();
    return {};
  }

  // Taking computers off, and going itself.

  /**
   * Before others are taken off the signed list, says where their rows end.
   * Answers why that is not certain, unless it is to go on `anyway`.
   */
  async takingOff(
    members: ReadonlyArray<string>,
    { anyway }: { readonly anyway: boolean },
  ): Promise<Unsure | undefined> {
    const unsure: Unsure | undefined = anyway ? undefined : "library-no-end";
    const why = await this.#inTime(unsure, async (): Promise<Unsure | undefined> => {
      const opened = this.#open();
      if (!this.#isKeptHere(opened)) {
        return anyway ? undefined : await this.#leftWithout(members);
      }
      const engine = await this.#engine(opened);
      if (typeof engine === "string") return unsure;
      const had = engine.computer.row;
      const begins = opened.on !== undefined;
      const looked = this.#heard(opened, engine, await engine.sync.look({ begins }), had);
      if (isNotRead(looked)) {
        return (await this.#takesNobodyOff(looked, engine.client)) ? undefined : unsure;
      }
      const ended = await engine.sync.end(members, { anyway });
      if (ended === undefined) return undefined;
      return ended === "short" && !anyway ? "library-short-end" : unsure;
    });
    return why === "library-failed" ? unsure : why;
  }

  /**
   * Whether Connect would refuse to take anybody off as well, and says so
   * itself. One that did not answer in time about the library may still do it.
   */
  async #takesNobodyOff(why: LibraryStop, client: LibraryClient): Promise<boolean> {
    if (why !== "unreachable") return TAKES_NOBODY_OFF.has(why);
    const circle = await client.circle();
    return circle.status === "refused" && TAKES_NOBODY_OFF.has(circle.kind);
  }

  /** For a computer that never had the library: what is lost with one that goes and does. */
  async #leftWithout(members: ReadonlyArray<string>): Promise<Unsure | undefined> {
    const host = this.#host;
    const circle = await host?.circle();
    if (host === undefined || circle === undefined) return undefined;
    const client = this.#client(host.ask);
    const state = await client.state();
    if (state.status === "refused") {
      // Older than libraries, it keeps none.
      if (state.kind === "not-found" || state.kind === "service-older") return undefined;
      return (await this.#takesNobodyOff(state.kind, client)) ? undefined : "library-no-end";
    }
    const { rows } = state.value;
    const having = [...libraryListOf(circle, publicKeyFingerprint).computers.values()].filter(
      ({ entry: own, off }) => off === undefined && rows.some(({ entry }) => entry === own),
    );
    if (!having.some(({ member }) => members.includes(member))) return undefined;
    const isLast = having.every(({ member }) => members.includes(member));
    return isLast ? "library-last" : "library-no-end";
  }

  /**
   * Before this computer signs itself out: the others then know how far its own
   * row goes. Its keys stay here, so it can bring the library along again.
   */
  async leaving(): Promise<void> {
    const opened = this.#open();
    if (opened === undefined) return;
    if (this.#hasRow(opened) && this.#host?.account()?.ended === false) {
      await this.#inTime(undefined, async () => {
        const engine = await this.#engine(opened);
        if (typeof engine === "string" || engine.computer.list === undefined) return;
        await engine.sync.say(() => engine.computer.writeKeyFile({ leaving: true }));
      });
    }
    const now = this.#open();
    if (now !== undefined) this.#turnOff(now);
  }

  // What was deleted for good here.

  /**
   * The person deleted these artifacts here for good. What of them was read
   * by now goes, and what comes after this moment stays. Until the library has
   * its turn for that, none of it goes out or is taken in either.
   */
  forgetArtifacts(canvasIds: ReadonlyArray<string>): void {
    const deleted = new Set(canvasIds);
    if (deleted.size === 0) return;
    const before = this.#changesOf(deleted);
    const changes = new Set(before?.all.map(({ kept }) => kept.file.digest));
    const leaving: Leaving = { canvasIds: deleted, changes };
    this.#leaving.add(leaving);
    void this.#inEachStore(({ path, store }) => {
      store.forgetArtifacts(deleted, {
        cameSince: ({ file }) => before?.path === path && !changes.has(file.digest),
        goes: this.#saysGone(),
      });
    }).then(() => this.#leaving.delete(leaving));
    try {
      // At once, since Octant may stop before the library has its turn.
      const goes = this.#saysGone();
      for (const { kept, number, row } of before?.all ?? []) goes(kept, row, number);
    } catch {
      // The library has it said as well, before it lets go of anything.
    }
  }

  /** Whether it is one of those. What they show goes by the artifact alone. */
  #isLeaving({ about, encloses, file }: KeptLockedFile): boolean {
    return [...this.#leaving].some(({ canvasIds, changes }) =>
      about === undefined ? canvasIds.has(encloses?.canvasId ?? "") : changes.has(file.digest),
    );
  }

  /** The changes to these that the library of whoever is signed in has. */
  #changesOf(canvasIds: ReadonlySet<string>):
    | {
        readonly path: string;
        readonly all: ReadonlyArray<{ kept: KeptLockedFile; row: string; number: number }>;
      }
    | undefined {
    try {
      const opened = this.#open();
      if (opened === undefined) return undefined;
      const all = [...opened.store.rows].flatMap(([row, files]) =>
        [...files].flatMap(([number, kept]) =>
          kept.kind === "locked" && canvasIds.has(kept.about?.canvasId ?? "")
            ? [{ kept, row, number }]
            : [],
        ),
      );
      return { path: opened.path, all };
    } catch {
      // It does not open, so nothing comes to it either.
      return undefined;
    }
  }

  /** What artifact sync has here, by what the journal says now. */
  #synced(): Parameters<typeof isLibraryDoneWith>[0] {
    const { membership, state } = this.#options.artifacts;
    return { holds: membership().holds, artifacts: state() };
  }

  /**
   * Has the journal say of a change that sync is done with it, before the
   * library lets go of its text. So one without its text that the journal has
   * no word of was forgotten in a time that an older backup knows nothing of.
   */
  #saysGone(): Parameters<LibraryStore["forgetArtifacts"]>[1]["goes"] {
    const { journal } = this.#options.artifacts;
    const synced = this.#synced();
    return ({ file: { digest } }, row, number) => {
      if (isLibraryDoneWith(synced, { row, number, digest })) return;
      const payload = { instanceId: row as ReplicaInstanceId, sequence: number, digest };
      journal.append({ eventName: REPLICA_ARTIFACT_EVENT_NAMES.changeErased, payload });
    };
  }

  /**
   * Once Octant has started: forgets what was deleted for good just before it
   * stopped. Answers the artifacts that a library here still has something of
   * for sync, which this computer may know nothing of before that. Nothing
   * where it could not go through all of them, and so cannot tell.
   */
  async sweep(): Promise<ReadonlySet<string> | undefined> {
    const { standsHere } = this.#options.artifacts;
    const toCome = new Set<string>();
    const isAll = await this.#inEachStore(({ store }) => {
      libraryForgetPurged(store, { ...this.#synced(), standsHere, goes: this.#saysGone() });
      for (const canvasId of libraryStillToCome(store, this.#synced())) toCome.add(canvasId);
    });
    return isAll ? toCome : undefined;
  }

  /**
   * Every library that is kept here, also of an account that is not signed in
   * any more. Answers whether it was done in all of them.
   */
  async #inEachStore(run: ForgetsIn): Promise<boolean> {
    this.#owedInAll.add(run);
    await this.#inTurn(() => this.#forgetInAll());
    return !this.#owedInAll.has(run) && ![...this.#owed.values()].flat().includes(run);
  }

  /** Nothing else goes on before the disk says which libraries there are: one may be in use. */
  async #forgetInAll(): Promise<void> {
    for (const run of this.#owedInAll) {
      for (const path of librariesIn(this.#options.folder)) {
        if (this.#stopped) return;
        this.#inStoreAt(path, run);
        await turnOver();
      }
      this.#owedInAll.delete(run);
    }
  }

  /** Where it cannot be done now, that is done before anything else once the library is in use. */
  #inStoreAt(path: string, run: ForgetsIn): void {
    const account = this.#host?.account();
    const isNow = account !== undefined && this.#pathOf(account) === path;
    try {
      // That of whoever is signed in is wanted soon after this too, and is read only once.
      const opened = isNow ? this.#open() : undefined;
      if (opened !== undefined) {
        this.#forgetIn(opened, [run]);
        return;
      }
      const store = new LibraryStore(path);
      try {
        run({ path, store });
      } finally {
        store.close();
      }
    } catch {
      this.#owed.set(path, [...(this.#owed.get(path) ?? []), run]);
      // What is in memory may be ahead of the disk now, so it is read anew.
      if (isNow) this.#close();
    }
  }

  #forgetIn(opened: Opened, all: ReadonlyArray<ForgetsIn>): void {
    for (const run of all) run(opened);
    // Both were worked out with what is forgotten now.
    this.#shown = undefined;
    opened.engine?.enclosures.forget();
  }

  async #forgetOwed(): Promise<void> {
    await this.#forgetInAll();
    const opened = this.#owed.size === 0 ? undefined : this.#open();
    const owed = this.#owed.get(opened?.path ?? "");
    if (opened === undefined || owed === undefined) return;
    this.#forgetIn(opened, owed);
    this.#owed.delete(opened.path);
  }

  // How it stands.

  status(): ConnectLibraryHostStatus {
    const opened = this.#open();
    const account = this.#host?.account();
    const { artifacts } = this.#options;
    const engine = opened?.engine;
    const view = this.#viewNow();
    const path = account === undefined ? undefined : this.#pathOf(account);
    return libraryHostStatus({
      otherStore: this.#options.otherStore.isMember()
        ? "joined"
        : this.#options.otherStore.isOn()
          ? "in-use"
          : undefined,
      address: account?.address,
      isSignedIn: account?.ended === false,
      isOn: opened?.on !== undefined,
      hasMoreToSend: opened?.on?.sends !== undefined,
      waiting: artifacts.state().queue.length + (engine?.sync.going.length ?? 0),
      takingIn: artifacts.restoring(),
      lookedAt: opened?.lookedAt,
      why: this.#owed.has(path ?? "") ? "library-failed" : opened?.why,
      roomSaid: opened?.store.read(NAMES.roomSaid),
      enclosures: view === undefined ? undefined : engine?.enclosures.status(view),
      deleted: opened?.store.read(NAMES.deleted),
      names: this.#namesIn(opened?.store),
      there: this.#there?.path === path ? this.#there : undefined,
      open:
        opened === undefined || engine === undefined
          ? undefined
          : { ...engine, store: opened.store, codesSeen: opened.store.read(NAMES.codes) ?? {} },
      entryOf: (member) => this.#host?.entryOf(member),
    });
  }
}

function librariesIn(folder: string): ReadonlyArray<string> {
  try {
    return readdirSync(folder).flatMap((name) =>
      name.endsWith(".sqlite") ? [join(folder, name)] : [],
    );
  } catch (error) {
    // The first library makes the folder. One that cannot be read may have some.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

const notConfigured = () =>
  ({
    kind: "refused",
    reason: "not-configured",
    message: "The artifact library is off on this computer.",
  }) as const;
