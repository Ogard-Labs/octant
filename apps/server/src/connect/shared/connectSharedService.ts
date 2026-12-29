// What people share with each other through Octant Connect as this computer has
// it: when it looks, what it sends, and everything that a person can do about
// it in a window. It has what one account shares at a time, that of whoever is
// signed in, and does one thing at a time with it.
//
// The Connect sign-in hands it what only that has, as it does for the artifact
// library. docs/design/connect-shared-artifacts.md owns the rules.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CanvasVersion } from "@octant/contracts";
import type {
  ConnectSharedHostAnswer,
  ConnectSharedHostCommand,
  ConnectSharedHostPreview,
  ConnectSharedHostRefusalKind,
  ConnectSharedHostStatus,
} from "@octant/contracts/connect-shared-host";
import type { ConnectShares } from "@octant/contracts/connect-shared-store";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import { connectSharedDeparture } from "@octant/domain/connect-shared-artifact";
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
}

interface Engine {
  readonly client: ConnectSharedClient;
  readonly computer: SharedComputer;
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
    const sync = new SharedSync({
      computer,
      client,
      circle: async () => (isStill() ? await host.circle() : undefined),
      circleIsNewer: host.circleIsNewer,
      member: () => member,
      knows: () => [...host.matched(), ...this.#options.knows()],
      shown: () => new Set(),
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
    looks.clear();
    opened.engine = { client, computer, home, invitations, people, sync };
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
    { home, invitations, sync }: Engine,
    begins: boolean,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const refusal = await sync.read({ begins });
    if (refusal !== undefined) return refusal;
    invitations.note();
    const stop = (await sync.tend()) ?? (await invitations.tend());
    if (typeof stop === "string") return stop;
    if (stop !== undefined && isSharedStopOfAll(stop)) return stop.kind;
    home.find();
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
    const { computer, sync } = engine;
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
    if (!this.#isStill(opened)) return;
    sync.sweep();
    for (const share of opened.looks.keys()) {
      if (computer.share(share) === undefined) opened.looks.delete(share);
    }
    this.#bringSoon();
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
          : { ...engine, looks: opened.looks, titleOf: this.#options.artifacts.title },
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
    }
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
    const computer = this.#readBefore()?.engine.computer;
    const home = computer?.share(share)?.home;
    if (computer === undefined || home === undefined) return {};
    const { both: _both, ...rest } = home;
    computer.setHome(share, rest);
    return {};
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
  { client, computer, home, sync }: Engine,
  share: string,
  kind: "close" | "left",
): Promise<SharedStop | undefined> {
  const says = (run: SharedRun): void => run.say({ kind });
  const { head, trouble } = sync.there(share);
  const kept = computer.share(share);
  if (kept?.end !== undefined) return undefined;
  const isIn = kept !== undefined && computer.personIn(kept) !== undefined;
  const isThere = trouble !== "gone" && trouble !== "over" && head?.stopped !== true;
  // The artifact has what others wrote before they lose it.
  if (kind === "close" && isIn) await home.take(share);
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
