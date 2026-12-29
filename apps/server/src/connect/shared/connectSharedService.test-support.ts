// A whole computer that shares artifacts through a real Octant Connect: the
// journal, artifact sync and library of connectLibraryService.test-support.ts,
// with sharing beside them as a host wires it. Its clock for when a version
// goes runs ahead of the real one as a test wants it.

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { ConnectSharedRight } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedHostAnswer,
  ConnectSharedHostCommand,
  ConnectSharedHostOwn,
  ConnectSharedHostStatus,
} from "@octant/contracts/connect-shared-host";
import type {
  CanvasDefinition,
  CanvasId,
  CanvasVersion,
  CanvasVersionId,
} from "@octant/contracts/canvas";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { ConnectSharedArtifact } from "@octant/contracts/connect-shared-version";
import { expect } from "vitest";
import { CanvasDesignRunTickets } from "../../canvas/canvasDesignPage";
import {
  acceptComputer,
  cleanUp,
  computer,
  ME,
  OTHER,
  signIn,
  type Computer,
} from "../connectHost.test-support";
import type { ConnectServiceProcess } from "../connectService.test-support";
import type { ConnectLibraryHost } from "../library/connectLibraryService";
import { stopTestHosts, TestHost } from "../library/connectLibraryService.test-support";
import { forgetTestFolders } from "../library/connectLibrarySync.test-support";
import { sharedArtifactsOf } from "./connectSharedArtifacts";
import { ConnectSharedClient } from "./connectSharedClient";
import { ConnectSharedService } from "./connectSharedService";
import {
  answering,
  SharingComputer,
  sharingService,
  stopSharing,
  type Instead,
} from "./connectSharedSync.test-support";

const hosts: SharingHost[] = [];
/** After each test, whatever became of it. */
export async function stopSharingHosts(): Promise<void> {
  for (const host of hosts.splice(0)) {
    host.shares.stop();
    await host.shares.idle();
  }
  await cleanUp();
  stopSharing();
  await stopTestHosts();
  forgetTestFolders();
}

type Does = Extract<ConnectSharedHostAnswer, { readonly status: "ok" }>;

export class SharingHost {
  readonly name: string;
  readonly #at: ConnectServiceProcess;
  /** Its artifacts, and what sync and the library know of them. */
  readonly has: TestHost;
  readonly host: Computer;
  shares!: ConnectSharedService;
  #attached: ConnectLibraryHost | undefined;
  /** It looks by itself when it hears of something, and time goes on at once to when a version goes. */
  follows = false;
  readonly instead: Instead = {};
  /** The real one, whatever stands in its place. */
  service!: ConnectSharedClient;
  /** How far the clock is ahead by which versions go. */
  ahead = 0;
  timer: { readonly at: number; readonly run: () => void } | undefined;
  /** That others wrote in an artifact, and how many versions it had when that was noted. */
  readonly noted: { readonly canvasId: string; readonly share: string; readonly at: number }[] = [];
  /** Canvas ids whose "Allow network" switch was turned off after somebody else wrote. */
  readonly networkRevoked: string[] = [];
  /** How many more versions its disk takes. */
  room = Infinity;
  /** Tickets issued for shared running prototypes. */
  readonly designRunTickets = new CanvasDesignRunTickets();
  /** Copies kept via Keep a copy on this host. */
  readonly copies: Array<{
    readonly canvasId: CanvasId;
    readonly versionId: CanvasVersionId;
    readonly threadId: ThreadId;
    readonly title: string;
    readonly definition: CanvasDefinition;
  }> = [];

  private constructor(at: ConnectServiceProcess, name: string) {
    this.name = name;
    this.#at = at;
    this.has = new TestHost(undefined, name);
    this.#make();
    const library = () => this.has.library;
    const shares = () => this.shares;
    const follows = () => this.follows;
    this.host = computer(
      {
        library: {
          attach: (host) => {
            this.#attached = host;
            library().attach(host);
          },
          leaving: () => library().leaving(),
          get listens() {
            return library().listens;
          },
          look: () => library().look(),
          soon: () => library().soon(),
          takingOff: (...given) => library().takingOff(...given),
        },
        shares: {
          attach: (host) => shares().attach(host),
          get listens() {
            return shares().listens;
          },
          look: () => follows() && shares().look(),
          soon: () => follows() && shares().soon(),
          leaving: (opts) => shares().leaving(opts),
          takingOff: (members, opts) => shares().takingOff(members, opts),
        },
      },
      name,
    );
    hosts.push(this);
  }

  static async signedIn(at: ConnectServiceProcess, name: string, email = ME): Promise<SharingHost> {
    const made = new SharingHost(at, name);
    await signIn(made.host, at, email);
    return made;
  }

  /** One more of the same person's, which this one lets in with eight digits. */
  async accepts(name: string, email = ME): Promise<SharingHost> {
    const other = await SharingHost.signedIn(this.#at, name, email);
    await acceptComputer(this.host, other.host);
    return other;
  }

  #make(): void {
    const { has } = this;
    const artifacts = sharedArtifactsOf({
      canvasIds: () => [...has.canvases.keys()] as CanvasId[],
      canvas: (canvasId) => {
        const versions = has.canvases.get(String(canvasId));
        const currentVersion = versions?.at(-1);
        if (versions === undefined || currentVersion === undefined) return undefined;
        return { currentVersion, versions };
      },
      synced: () => has.artifacts.state(),
      stays: () => (has.isPlan ? "plan" : has.isArchived ? "thread" : undefined),
      takeIn: (canvasId, versionId) => has.syncedArtifacts.takeIn(canvasId, versionId),
      resolveNext: (canvasId, parents) => has.sync.resolveNext(canvasId, parents),
      record: ({ after, ...version }) => {
        if (this.room === 0) return false;
        this.room -= 1;
        has.adopt({ ...version, canvasId: String(after.canvasId) });
        return true;
      },
      noteOthers: ({ canvasId }, share) => {
        const at = has.canvases.get(String(canvasId))?.length ?? 0;
        this.noted.push({ canvasId: String(canvasId), share, at });
        return true;
      },
      revokeNetwork: (canvasId) => {
        this.networkRevoked.push(String(canvasId));
      },
    });
    this.shares = new ConnectSharedService({
      folder: join(has.folder, "connect-shares"),
      credentials: has.credentialStore,
      artifacts,
      enclosures: { store: has.enclosures, collector: has.collector },
      knows: () => has.library.known,
      client: (ask) => {
        this.service = new ConnectSharedClient({ ask });
        return answering(this.service, this.instead) as ConnectSharedClient;
      },
      after: (ms, run) => this.#after(ms, run),
      goesAt: () => this.#now,
      designRunTickets: this.designRunTickets,
      createCopy: async ({ copyEnclosures, definition, title }) => {
        const canvasId = randomUUID() as CanvasId;
        const versionId = randomUUID() as CanvasVersionId;
        const copied = await copyEnclosures?.(String(canvasId), String(versionId));
        if (copied?.status === "failed") return undefined;
        const created = {
          canvasId,
          versionId,
          threadId: randomUUID() as ThreadId,
          title,
          definition,
        };
        this.copies.push(created);
        return created;
      },
    });
    has.onVersion = (version) => this.shares.versionMade(version);
  }

  get #now(): number {
    return Date.now() + this.ahead;
  }

  #after(ms: number, run: () => void): () => void {
    const timer = { at: this.#now + ms, run };
    this.timer = timer;
    if (this.follows) setImmediate(() => this.timer === timer && this.#runs());
    return () => {
      if (this.timer === timer) this.timer = undefined;
    };
  }

  /** What is due next is due now. */
  #runs(): void {
    const { timer } = this;
    if (timer === undefined) return;
    this.timer = undefined;
    this.ahead += Math.max(0, timer.at - this.#now);
    timer.run();
  }

  /** What is on its disk stays. */
  async restarts(meanwhile?: () => void): Promise<void> {
    const attached = this.#attached;
    if (attached === undefined) throw new Error("The sign-in is not there.");
    this.shares.stop();
    await this.shares.idle();
    this.has.restart(meanwhile);
    this.has.library.attach(attached);
    this.#make();
    this.shares.attach(attached);
  }

  // What the person does.

  async does(command: ConnectSharedHostCommand): Promise<Does> {
    const answer = await this.shares.command(command);
    if (answer.status === "refused") throw new Error(`${this.name} was refused: ${answer.kind}.`);
    return answer;
  }

  async refusal(command: ConnectSharedHostCommand): Promise<string | undefined> {
    const answer = await this.shares.command(command);
    return answer.status === "refused" ? answer.kind : undefined;
  }

  /** Looks as it does once something is new, and waits until that is done. */
  async looks(): Promise<void> {
    this.shares.soon();
    await this.shares.idle();
  }

  /** Nothing changes until the next version goes. Answers how long that was. */
  async waits(): Promise<number | undefined> {
    if (this.timer === undefined) return undefined;
    const ms = this.timer.at - this.#now;
    this.#runs();
    await this.shares.idle();
    return ms;
  }

  /** So much time goes by. It looks before and after that, and does what is due in between. */
  async passes(ms: number): Promise<void> {
    const until = this.#now + ms;
    await this.looks();
    while (this.timer !== undefined && this.timer.at <= until) await this.waits();
    this.ahead += Math.max(0, until - this.#now);
    await this.looks();
  }

  // What it has.

  get status(): ConnectSharedHostStatus {
    return this.shares.status();
  }

  /** One of this person's own shares. */
  own(share: string): ConnectSharedHostOwn {
    const found = this.status.own.find((each) => each.share === share);
    if (found === undefined) throw new Error(`${this.name} does not share it.`);
    return found;
  }

  versions(canvasId: string): ReadonlyArray<CanvasVersion> {
    return this.has.canvases.get(canvasId) ?? [];
  }

  /** The version that stands in an artifact here. */
  head(canvasId: string): CanvasVersion {
    const head = this.versions(canvasId).at(-1);
    if (head === undefined) throw new Error("It is not here.");
    return head;
  }
}

// What is in an artifact.

/** The texts of an artifact, by their blocks. */
export const texts = ({ blocks }: Pick<ConnectSharedArtifact, "blocks">) =>
  Object.fromEntries(
    blocks.flatMap((block) => (block.kind === "rich-text" ? [[block.blockId, block.text]] : [])),
  );

type Block = CanvasDefinition["blocks"][number];
export const paragraph = (blockId: string, text: string) =>
  ({ blockId, schemaVersion: 1, kind: "rich-text", text }) as Block;
/** With another block in the place of the one with its id, or as the last where there is none. */
export const withBlock =
  (block: Block) =>
  <A extends Pick<CanvasDefinition, "blocks" | "schemaVersion">>(artifact: A): A => {
    const { blocks } = artifact;
    const has = blocks.some(({ blockId }) => blockId === block.blockId);
    const next = blocks.map((each) => (each.blockId === block.blockId ? block : each));
    const schemaVersion = Math.max(artifact.schemaVersion, block.schemaVersion);
    return { ...artifact, schemaVersion, blocks: has ? next : [...blocks, block] };
  };
/** With another text in one block, which it may not have yet. */
export const says = (blockId: string, text: string) => withBlock(paragraph(blockId, text));

// Between people.

/** Shares an artifact with one more person, for whom there is an invitation. */
export async function gives(
  owner: SharingHost,
  canvasId: string,
  may: ConnectSharedRight = "edit",
): Promise<{ readonly code: string; readonly share: ConnectSharedHostOwn["share"] }> {
  const asks = { kind: "share", canvasId: canvasId as CanvasId, may, name: owner.name };
  const { code, share } = await owner.does(asks as ConnectSharedHostCommand);
  if (code === undefined || share === undefined) throw new Error("There is no invitation.");
  return { code, share };
}

/** Lets one more person into an artifact by an invitation, and answers which share it is. */
export async function givesTo(
  owner: SharingHost,
  guest: SharingComputer,
  canvasId: string,
  may: ConnectSharedRight = "edit",
): Promise<string> {
  const { code, share } = await gives(owner, canvasId, may);
  await guest.asksBy(code);
  await owner.looks();
  const [asker, ...others] = owner.status.asks;
  if (asker === undefined || others.length > 0) throw new Error("One of them asks.");
  const { answer, invitation } = asker;
  await owner.does({ kind: "let-in", invitation, answer, may, hasCompared: false });
  expect(await guest.looks()).toBeUndefined();
  return share;
}

/** Anna shares an artifact with Ben, in which stands what `first` says. */
export async function sharedWithBen({
  first = () => ({}),
  may,
}: {
  readonly may?: ConnectSharedRight;
  readonly first?: (has: TestHost) => Parameters<TestHost["write"]>[1];
} = {}) {
  const at = await sharingService();
  const anna = await SharingHost.signedIn(at, "Anna");
  const ben = await SharingComputer.signedIn(at, "Ben", OTHER);
  const written = await anna.has.write("Lighthouse", first(anna.has));
  const canvasId = String(written.canvasId);
  const share = await givesTo(anna, ben, canvasId, may);
  return { at, anna, ben, canvasId, share };
}
