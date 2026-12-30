// Computers that share artifacts through a real Octant Connect service, with
// the sign-in and the signed list as a host has them. What the service answers
// can be put in a false one's place, one request at a time.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectSharedRight } from "@octant/contracts/connect-shared";
import type { ConnectSharedArtifact } from "@octant/contracts/connect-shared-version";
import { expect } from "vitest";
import {
  acceptComputer,
  computer,
  ME,
  service,
  signIn,
  type Computer,
} from "../connectHost.test-support";
import type { ConnectServiceProcess } from "../connectService.test-support";
import type { ConnectLibraryHost } from "../library/connectLibraryService";
import { LibraryVault } from "../library/connectLibraryVault";
import { ConnectSharedClient } from "./connectSharedClient";
import { SharedComputer } from "./connectSharedComputer";
import { openSharedPiece } from "./connectSharedFiles";
import { SharedInvitations } from "./connectSharedInvitations";
import { openSharedName } from "./connectSharedKeys";
import { SharedStore, type KeptShare } from "./connectSharedStore";
import { sendSharedVersion } from "./connectSharedSending";
import { SharedSync } from "./connectSharedSync";
import type { SharedVersionText } from "./connectSharedVersions";

type Asks = { readonly [Name in keyof ConnectSharedClient]: ConnectSharedClient[Name] };
/** What a false service answers in place of the real one. */
export type Instead = { -readonly [Name in keyof Asks]?: Asks[Name] | undefined };

/** Everything that the service can be asked, each answered by what stands in `instead`, or by it. */
export function answering(honest: ConnectSharedClient, instead: Instead): Asks {
  const asks = <Name extends keyof Asks>(name: Name): Asks[Name] =>
    ((...args: ReadonlyArray<never>) =>
      Reflect.apply(instead[name] ?? honest[name], honest, args)) as Asks[Name];
  return {
    state: asks("state"),
    circle: asks("circle"),
    setCard: asks("setCard"),
    book: asks("book"),
    add: asks("add"),
    people: asks("people"),
    file: asks("file"),
    sendFile: asks("sendFile"),
    askSeal: asks("askSeal"),
    seal: asks("seal"),
    invite: asks("invite"),
    takeBack: asks("takeBack"),
    invitation: asks("invitation"),
    answer: asks("answer"),
    refuse: asks("refuse"),
    stop: asks("stop"),
  };
}

const folders: string[] = [];
const computers: SharingComputer[] = [];
/** After each test, whatever became of it. */
export function stopSharing(): void {
  for (const each of computers.splice(0)) each.store.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
}

/** Octant Connect with sharing turned on. */
export async function sharingService(
  ...given: Parameters<typeof service>
): Promise<ConnectServiceProcess> {
  const at = await service(...given);
  at.admin("sharing", "on");
  return at;
}

export class SharingComputer {
  readonly name: string;
  readonly host: Computer;
  readonly #at: ConnectServiceProcess;
  readonly #folder = mkdtempSync(join(tmpdir(), "octant-sharing-"));
  readonly #credentials = new Map<string, string>();
  #attached: ConnectLibraryHost | undefined;
  readonly instead: Instead = {};
  /** The real one, whatever stands in its place. */
  service!: ConnectSharedClient;
  store!: SharedStore;
  computer!: SharedComputer;
  sync!: SharedSync;
  invitations!: SharedInvitations;
  /** How far its clock is ahead. */
  ahead = 0;
  /** The digests of pieces that something written here still shows. */
  shown: ReadonlySet<string> = new Set();
  /** Something here has still to take in what is in a share that is over. */
  needs = false;

  private constructor(at: ConnectServiceProcess, name: string) {
    this.#at = at;
    this.name = name;
    folders.push(this.#folder);
    const library = {
      attach: (host: ConnectLibraryHost) => void (this.#attached = host),
      soon: () => undefined,
      look: () => undefined,
      listens: false,
      leaving: async () => undefined,
      takingOff: async () => undefined,
    };
    this.host = computer({ library: library as never }, name);
  }

  /** Signed in, and in on the list when it is the first of its person's. */
  static async signedIn(
    at: ConnectServiceProcess,
    name: string,
    email = ME,
  ): Promise<SharingComputer> {
    const made = new SharingComputer(at, name);
    await signIn(made.host, at, email);
    await made.open();
    computers.push(made);
    return made;
  }

  /** One more of the same person's, which this one lets in with eight digits. */
  async accepts(name: string, email = ME): Promise<SharingComputer> {
    const other = await SharingComputer.signedIn(this.#at, name, email);
    await acceptComputer(this.host, other.host);
    return other;
  }

  /** As after a restart: everything is read from the disk again. */
  async open(): Promise<void> {
    const attached = this.#attached;
    if (attached === undefined) throw new Error("The sign-in is not there.");
    const credentials = {
      resolve: async (ref: string) => {
        const secret = this.#credentials.get(ref);
        if (secret === undefined) throw new Error("missing");
        return secret;
      },
      set: async (ref: string, secret: string) => void this.#credentials.set(ref, secret),
      delete: async (ref: string) => void this.#credentials.delete(ref),
    };
    const store = new SharedStore(join(this.#folder, "shares"));
    const ref = store.kept.read<string>("vault");
    const vault =
      ref === undefined
        ? await LibraryVault.make(credentials as never)
        : await LibraryVault.open(credentials as never, ref);
    store.kept.write("vault", vault.ref);
    const now = () => Date.now() + this.ahead;
    const { sign } = attached.identity();
    this.service = new ConnectSharedClient({ ask: attached.ask });
    const client = answering(this.service, this.instead);
    this.store = store;
    this.computer = new SharedComputer({ store, vault, sign, now });
    this.sync = new SharedSync({
      computer: this.computer,
      client,
      circle: attached.circle,
      circleIsNewer: attached.circleIsNewer,
      member: () => this.host.identity.identityFingerprint,
      knows: attached.matched,
      shown: () => this.shown,
      needs: () => this.needs,
      now,
    });
    this.invitations = new SharedInvitations({
      address: this.#at.address,
      computer: this.computer,
      sync: this.sync,
      client,
      store,
      vault,
      now,
    });
  }

  async restarts(): Promise<void> {
    this.store.close();
    await this.open();
  }

  /** Looks once, and answers why the service gave nothing more. */
  async looks(options: { readonly begins?: boolean } = {}) {
    const why = await this.sync.read(options);
    if (why !== undefined) return why;
    this.invitations.note();
    const stop = await this.sync.tend();
    if (stop !== undefined) return stop;
    expect(await this.invitations.tend()).toBeUndefined();
    this.sync.sweep();
    return undefined;
  }

  // What a person does.

  /** Begins to share an artifact, with nobody in it yet. */
  async shares(canvasId = "aaaaaaaa-0000-4000-8000-000000000001"): Promise<string> {
    expect(await this.looks({ begins: true })).toBeUndefined();
    const begun = await this.sync.begin({ canvasId, name: this.name });
    if (begun.status !== "begun") throw new Error(JSON.stringify(begun));
    expect(await this.looks()).toBeUndefined();
    return begun.share;
  }

  async invites(share: string, may: ConnectSharedRight = "view"): Promise<string> {
    const made = await this.invitations.invite({ share, may, name: this.name });
    if (made.status !== "made") throw new Error(JSON.stringify(made));
    expect(await this.looks()).toBeUndefined();
    return made.code;
  }

  /** Asks to be let in by what was pasted, and hears that it was sent. */
  async asksBy(pasted: string, hasCompared = false): Promise<void> {
    expect(await this.looks({ begins: true })).toBeUndefined();
    const asked = await this.invitations.ask({ pasted, name: this.name, hasCompared });
    expect(asked).toEqual({ status: "asked" });
    expect(await this.looks()).toBeUndefined();
  }

  /** Changes what stands in a share, as somebody who can edit does. */
  async writes(
    share: string,
    change: (artifact: ConnectSharedArtifact) => ConnectSharedArtifact,
  ): Promise<void> {
    expect(await this.looks()).toBeUndefined();
    const { artifact, shows } = this.stands(share);
    const after = this.kept(share).book.versions.at(-1)?.entry;
    const going = {
      artifact: change(artifact),
      after,
      shows: [...shows.values()].map(({ thing: _thing, ...shown }) => shown),
    };
    const { computer, service: client, sync } = this;
    const sent = await sendSharedVersion({ client, computer, sync }, share, going);
    expect(sent).toEqual({ status: "sent" });
  }

  /** The version that stands in a share. */
  stands(share: string): SharedVersionText {
    const { standing } = this.computer.standing(this.kept(share));
    if (standing.kind !== "stands") throw new Error(`Nothing stands there: ${standing.kind}`);
    return standing.text;
  }

  /** What that version shows: the digests of all of it, once its pieces were fetched and opened. */
  async sees(share: string): Promise<ReadonlyArray<string>> {
    const { things } = this.kept(share).book;
    const seen: string[] = [];
    for (const { thing, ...shown } of this.stands(share).shows.values()) {
      const hash = createHash("sha256");
      for (const [piece, { digest }] of (things[thing]?.files ?? []).entries()) {
        const file = await this.service.file(share, digest);
        if (file.status !== "ok") throw new Error(`The service gave no piece: ${file.kind}`);
        hash.update(openSharedPiece(share, shown, piece, file.value) ?? "It does not open.");
      }
      seen.push(hash.digest("hex"));
    }
    return seen.toSorted();
  }

  /** Those who used an invitation of this person's, as this computer asks about them. */
  get askers() {
    return this.invitations.made.flatMap(({ invitation, opened }) =>
      (opened?.answers ?? []).map((answer) => ({ invitation, ...answer })),
    );
  }

  /** Says yes to the one that asks. */
  async letsIn(hasCompared = false): Promise<void> {
    expect(await this.looks()).toBeUndefined();
    const [asker, ...others] = this.askers;
    if (asker === undefined || others.length > 0) throw new Error("One of them asks.");
    const { answer, card, invitation, offer } = asker;
    const ownCard = this.computer.own?.name;
    expect(
      await this.invitations.letIn({
        invitation,
        answer,
        hasCompared,
        ...(hasCompared && ownCard !== undefined ? { expected: { offer, card, ownCard } } : {}),
      }),
    ).toBeUndefined();
  }

  // What it has.

  kept(share: string): KeptShare {
    const kept = this.computer.share(share);
    if (kept === undefined) throw new Error("It is not here.");
    return kept;
  }

  /** The names of those who are in, as this computer can read them, the owner first. */
  names(share: string): ReadonlyArray<string | undefined> {
    const { book } = this.kept(share);
    const keys = this.computer.keys(share);
    return book.people.flatMap(({ isIn, name }) => {
      const key = name === undefined ? undefined : keys.get(name.key);
      if (!isIn || name === undefined) return [];
      return [
        key === undefined
          ? undefined
          : openSharedName({ share, number: name.key, key }, name.locked),
      ];
    });
  }

  /** Whether it goes by a share, is in it, and has what everything is locked with. */
  hasAll(share: string): boolean {
    const kept = this.computer.share(share);
    return (
      kept?.isMet === true &&
      this.computer.personIn(kept) !== undefined &&
      this.computer.hasPresentKey(kept)
    );
  }
}
