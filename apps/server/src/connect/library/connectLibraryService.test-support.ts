// A computer with a journal, artifact sync and the artifact library, as a host
// wires them, on the signed list and the Octant Connect of
// connectLibrarySync.test-support.ts. Its Canvases are a list of versions, and
// what those show is in maps, by its name.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasVersion,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasId,
  type CanvasVersion,
  type CanvasVersionId,
} from "@octant/contracts/canvas";
import { decodeCanvasCommentEvent } from "@octant/contracts/canvas-board";
import type {
  ConnectLibraryHostAnswer,
  ConnectLibraryHostCommand,
} from "@octant/contracts/connect-library-host";
import type { UtcTimestamp } from "@octant/contracts/events";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import type { ReplicaInstanceId } from "@octant/contracts/replica-entry";
import { canvasVideoName } from "@octant/domain/canvas-enclosures";
import type { CanvasDesignAssetRead } from "../../canvas/canvasDesignAssets";
import { CanvasEnclosureCollector } from "../../canvas/canvasEnclosureCollector";
import { CanvasEnclosureStore } from "../../canvas/canvasEnclosureStore";
import { replicaVersionAuthor } from "../../canvas/canvasOutsideContentMark";
import { AggregateHeadsProjection } from "../../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../../persistence/eventRegistry";
import { Journal } from "../../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../../persistence/migrations";
import { catchUpProjection, ProjectionRegistry } from "../../persistence/projection";
import { openSqlite, type SqliteConnection } from "../../persistence/sqlitePort";
import { erasePurgedProjectData } from "../../persistence/threadPurge";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import {
  ReplicaArtifactProjection,
  replicaVersionsBefore,
} from "../../replica/replicaArtifactProjection";
import {
  REPLICA_SYNC_INTERVAL_MS,
  ReplicaArtifactImport,
  replicaSyncedLibraryEntries,
  ReplicaArtifactSyncService,
} from "../../replica/replicaArtifactSyncService";
import {
  createReplicaMembershipJournal,
  registerReplicaMembershipEvents,
  ReplicaMembershipProjection,
  type ReplicaMembershipState,
} from "../../replica/replicaMembershipProjection";
import { ConnectLibraryService, type ConnectLibraryHost } from "./connectLibraryService";
import { localArtifactSyncFacts, SyncedArtifactService } from "../../replica/syncedArtifactService";
import { LibraryStore } from "./connectLibraryStore";
import { TestComputer, TestService } from "./connectLibrarySync.test-support";

const PROJECT = "30000000-0000-4000-8000-000000000001";
/** Every version that a test computer writes is made in this one. */
export const THREAD = "40000000-0000-4000-8000-000000000001";
const ACTOR = "88888888-8888-4888-8888-888888888888";

/** Comes before all others. */
const DAMAGED = "0.sqlite";

const hosts: TestHost[] = [];
const folders: string[] = [];
/** After each test, whatever became of it. */
export async function stopTestHosts(): Promise<void> {
  for (const host of hosts.splice(0)) host.stop();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
}

/** How the Octant Connect sign-in of a computer stands to its library. */
export const signInOf = (
  listed: TestComputer,
  account: { readonly email: string; isSignedIn: boolean },
): ConnectLibraryHost => ({
  account: () =>
    account.isSignedIn
      ? { address: "https://connect.example.com", email: account.email, ended: false }
      : undefined,
  ask: async () => "unreachable" satisfies ConnectHostRefusalKind,
  circle: async () => listed.circle,
  circleIsNewer: () => void listed.hear(),
  matched: () => listed.matched,
  identity: () => listed.identity,
  entryOf: () => undefined,
  ended: () => void (account.isSignedIn = false),
  keepsChanged: () => undefined,
});

export class TestHost {
  readonly name: string;
  /** Its host identity and its place on the signed list. */
  readonly listed: TestComputer;
  readonly #service: TestService | undefined;
  readonly folder = mkdtempSync(join(tmpdir(), "octant-library-host-"));
  readonly #journalAt = join(this.folder, "events.sqlite3");
  #connection: SqliteConnection;
  readonly credentials = new Map<string, string>();
  /** The next time that its credential store is written to. */
  onNextSecret: (() => void) | undefined;
  readonly canvases = new Map<string, CanvasVersion[]>();
  email = "me@example.com";
  isSignedIn = true;
  isMemberElsewhere = false;
  otherStoreIsOn = false;
  /** Its thread is in Plan, or was archived. */
  isPlan = false;
  isArchived = false;
  /** Hears of each version that an artifact in a thread here has from now on. */
  onVersion: ((version: CanvasVersion) => void) | undefined;
  /** Pictures that were made on it, and files of its Project. */
  readonly pictures = new Map<string, Uint8Array>();
  readonly files = new Map<string, { readonly bytes: Uint8Array; readonly changedAt: number }>();
  /** Finished videos, by their job. */
  readonly videos = new Map<string, Uint8Array>();
  /** How much its disk has to spare. */
  freeBytes = Number.MAX_SAFE_INTEGER;
  enclosures!: CanvasEnclosureStore;
  collector!: CanvasEnclosureCollector;
  library!: ConnectLibraryService;
  sync!: ReplicaArtifactSyncService;
  artifacts!: ReplicaArtifactProjection;
  #sharing!: () => ReplicaMembershipState;

  /** Without a service here, a ConnectHostService with this library attaches to it. */
  constructor(service: TestService | undefined, name: string) {
    this.name = name;
    this.#service = service;
    this.listed = TestComputer.onList(service ?? new TestService());
    folders.push(this.folder);
    this.#connection = openSqlite(this.#journalAt);
    applyMigrations(this.#connection, MIGRATIONS, () => this.now());
    this.start();
    hosts.push(this);
  }

  now(): string {
    return new Date(this.#clock()).toISOString();
  }

  #clock(): number {
    return this.#service?.now ?? Date.now();
  }
  /** Two that are saved in the same millisecond have no order, and one look answers several. */
  #passes(ms: number): void {
    if (this.#service !== undefined) this.#service.now += ms;
  }

  /** As the host does it when it starts, on what it kept. */
  start(): void {
    const membership = new ReplicaMembershipProjection();
    const artifacts = new ReplicaArtifactProjection();
    const journal = new Journal({
      connection: this.#connection,
      registry: registerReplicaMembershipEvents(new EventRegistry()),
      projections: new ProjectionRegistry()
        .register(new AggregateHeadsProjection())
        .register(membership)
        .register(artifacts),
      clock: () => this.now(),
    });
    for (const projection of [membership, artifacts]) {
      catchUpProjection({
        connection: this.#connection,
        journal,
        projection,
        clock: () => this.now(),
      });
    }
    const replicaJournal = createReplicaMembershipJournal({
      journal,
      uuid: randomUUID,
      clock: () => this.now(),
      actor: { kind: "local-user", actorId: ACTOR },
    });
    const service = this.#service;
    const sharing = () => library.membership() ?? membership.state();
    const reconciler = new ReplicaArtifactImport({
      membership: sharing,
      artifacts: () => artifacts.state(),
      localCanvasIds: () => [...this.canvases.keys()] as CanvasId[],
      journal: replicaJournal,
    });
    this.enclosures = new CanvasEnclosureStore({
      folder: join(this.folder, "artifact-enclosures"),
      now: () => this.#clock(),
      freeBytes: () => this.freeBytes,
    });
    this.collector = this.#collector(this.enclosures);
    const library = new ConnectLibraryService({
      folder: join(this.folder, "library"),
      enclosures: { store: this.enclosures, collector: this.collector },
      credentials: this.credentialStore,
      displayName: () => this.name,
      otherStore: {
        isMember: () => this.isMemberElsewhere,
        isOn: () => this.otherStoreIsOn,
        turnOff: async () => void (this.otherStoreIsOn = false),
      },
      artifacts: {
        state: () => artifacts.state(),
        membership: () => membership.state(),
        journal: replicaJournal,
        reconciler,
        sync: () => sync.sync(),
        drain: () => sync.drain(),
        restoring: () => {
          const restore = sync.restoreProgress();
          return restore === undefined || restore.state === "finished" ? undefined : restore;
        },
        countHeld: (input) => sync.countHeld(input),
        queueHeld: (input) => sync.queueHeld(input),
        standsHere: (canvasId) => this.canvases.get(canvasId)?.at(-1)?.versionId,
        withdraw: (canvasId, notes) => sync.withdraw(canvasId as CanvasId, notes),
      },
      now: () => this.#clock(),
      ...(service === undefined
        ? {}
        : { patienceMs: 300, client: () => service.for(this.listed.member) }),
    });
    const sync = new ReplicaArtifactSyncService({
      membership: library.replica,
      store: () => ({ status: library.isOn ? "selected" : "not-configured" }),
      membershipState: sharing,
      artifactState: () => artifacts.state(),
      journal: replicaJournal,
      uuid: randomUUID,
      canvas: (canvasId) => {
        const versions = this.canvases.get(String(canvasId));
        const currentVersion = versions?.at(-1);
        return versions === undefined || currentVersion === undefined
          ? undefined
          : { currentVersion, versions };
      },
      canvasIds: () => [...this.canvases.keys()] as CanvasId[],
      projectName: () => "Launch",
      planMode: () => this.isPlan,
    });
    this.library = library;
    this.#sharing = sharing;
    this.sync = sync;
    this.artifacts = artifacts;
    const { enclosures } = this;
    void library.sweep().then((toCome) => {
      if (toCome === undefined) return;
      enclosures.sweep(
        (canvasId) =>
          toCome.has(canvasId) ||
          this.canvases.has(canvasId) ||
          artifacts.state().artifact(canvasId as CanvasId) !== undefined,
      );
    });
    if (service !== undefined) library.attach(signInOf(this.listed, this));
  }

  #collector(store: CanvasEnclosureStore): CanvasEnclosureCollector {
    const read = (
      found: { readonly bytes: Uint8Array; readonly changedAt?: number } | undefined,
    ): Promise<CanvasDesignAssetRead> =>
      Promise.resolve(
        found === undefined
          ? { status: "unavailable", reason: "missing", hasNoFile: true }
          : {
              status: "read",
              bytes: found.bytes,
              ...(found.changedAt === undefined
                ? {}
                : { changedAt: BigInt(found.changedAt) * 1_000_000n }),
            },
      );
    const picture = (id: string) => {
      const bytes = this.pictures.get(id);
      return read(bytes === undefined ? undefined : { bytes });
    };
    return new CanvasEnclosureCollector({
      store,
      ports: {
        generatedImage: ({ imageId }) => picture(String(imageId)),
        browserCapture: ({ captureId }) => picture(String(captureId)),
        projectFile: ({ path }) => read(this.files.get(path)),
      },
      inThread: (canvasId, versionId) => {
        const versions = this.canvases.get(canvasId);
        if (versions === undefined) return undefined;
        const version = versions.find((each) => String(each.versionId) === versionId);
        return { version, isCurrent: version !== undefined && version === versions.at(-1) };
      },
      madeFrom: (canvasId, versionId) =>
        replicaVersionsBefore(this.artifacts.state(), canvasId as CanvasId, versionId),
      isPlan: () => this.isPlan,
      now: () => this.#clock(),
      recorded: async () => undefined,
      googleFaces: async () => [],
      video: (jobId) => {
        const bytes = this.videos.get(String(jobId));
        if (bytes === undefined) return undefined;
        const path = join(this.folder, `${canvasVideoName(String(jobId)).replace(":", "-")}.mp4`);
        // What is kept of a finished one is the same file, which nobody writes to again.
        if (!existsSync(path)) writeFileSync(path, bytes);
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        return { path, sha256, bytes: bytes.byteLength };
      },
    });
  }

  get credentialStore(): ProviderCredentialStore {
    return {
      resolve: async (ref) => this.credentials.get(ref) ?? Promise.reject(new Error("Not there.")),
      has: async (ref) => this.credentials.has(ref),
      set: async (ref, secret) => {
        this.credentials.set(ref, secret);
        this.onNextSecret?.();
        this.onNextSecret = undefined;
      },
      delete: async (ref) => void this.credentials.delete(ref),
    } as ProviderCredentialStore;
  }

  /** What is on its disk stays. */
  restart(meanwhile?: () => void): void {
    this.library.stop();
    this.enclosures.close();
    meanwhile?.();
    this.start();
  }
  /**
   * Octant's own database as it is now, which `restart` then puts back. What
   * the library and pictures have on the disk is not in that.
   */
  backup(): () => void {
    const canvases = [...this.canvases];
    const copy = join(this.folder, `${randomUUID()}.sqlite3`);
    this.#connection.exec(`VACUUM INTO '${copy}'`);
    return () => {
      this.#connection.close();
      for (const beside of ["", "-wal", "-shm"]) rmSync(this.#journalAt + beside, { force: true });
      copyFileSync(copy, this.#journalAt);
      this.#connection = openSqlite(this.#journalAt);
      this.canvases.clear();
      for (const [canvasId, versions] of canvases) this.canvases.set(canvasId, versions);
    };
  }
  /** Started anew with what an Octant from before left of the texts that it had to forget. */
  restartFromBefore(meanwhile?: () => void): void {
    this.restart(() => {
      meanwhile?.();
      const folder = join(this.folder, "library");
      for (const name of readdirSync(folder).filter((each) => each.endsWith(".sqlite"))) {
        const kept = openSqlite(join(folder, name));
        kept.exec("UPDATE files SET facts = json_remove(facts, '$.textDigest') WHERE text IS NULL");
        kept.close();
      }
    });
  }
  /** Started anew without what it kept of pictures and videos, or had them from. */
  restartWithoutPictures(meanwhile?: () => void): void {
    this.restart(() => {
      meanwhile?.();
      rmSync(join(this.folder, "artifact-enclosures"), { recursive: true });
      for (const all of [this.pictures, this.files, this.videos]) all.clear();
    });
  }
  /** Its disk opens every library for so long, and does not say which there are. */
  async whileLibrariesHide(run: () => Promise<void>): Promise<void> {
    const folder = join(this.folder, "library");
    chmodSync(folder, 0o300);
    try {
      await run();
    } finally {
      chmodSync(folder, 0o700);
    }
  }
  stop(): void {
    this.library.stop();
    this.enclosures.close();
    this.#connection.close();
  }

  // What the person does.

  async ask(command: ConnectLibraryHostCommand): Promise<ConnectLibraryHostAnswer> {
    return await this.library.command(command);
  }
  /** What came of it, or it throws why that was refused. */
  async does(
    command: ConnectLibraryHostCommand,
  ): Promise<Extract<ConnectLibraryHostAnswer, { readonly status: "ok" }>> {
    const answer = await this.ask(command);
    if (answer.status === "refused") throw new Error(`${this.name} was refused: ${answer.kind}.`);
    return answer;
  }
  async refusal(command: ConnectLibraryHostCommand): Promise<string | undefined> {
    const answer = await this.ask(command);
    return answer.status === "refused" ? answer.kind : undefined;
  }

  /** Saves a version, and answers once sync has done with it what it could. */
  async write(
    text: string,
    options: {
      readonly canvasId?: string;
      /** What it shows below its text. */
      readonly shows?: ReadonlyArray<CanvasBlock>;
      /** Everything in it, where that is more than its text. */
      readonly change?: (definition: CanvasDefinition) => CanvasDefinition;
    } = {},
  ): Promise<CanvasVersion> {
    const canvasId = options.canvasId ?? randomUUID();
    const before = this.canvases.get(canvasId) ?? [];
    this.#passes(1);
    const at = this.now();
    // Other computers have to read one that is only text whatever Octant they run.
    const schemaVersion = options.shows === undefined ? 1 : CANVAS_SCHEMA_VERSION;
    const written = decodeCanvasVersion({
      schemaVersion,
      canvasId,
      versionId: randomUUID(),
      sequence: (before.at(-1)?.sequence ?? 0) + 1,
      definition: {
        schemaVersion,
        title: text,
        provenance: {
          hostId: "local",
          projectId: PROJECT,
          actor: { kind: "system", actorId: ACTOR },
          providerInstanceId: "77777777-7777-4777-8777-777777777777",
          modelId: "octant-test-model",
          createdAt: at,
          mode: "work",
          threadId: THREAD,
        },
        sourceManifest: [],
        blocks: [
          { blockId: "t1", schemaVersion, kind: "rich-text", text },
          ...(options.shows ?? []),
        ],
      },
      createdBy: { kind: "system", actorId: ACTOR },
      createdAt: at,
    });
    const version = {
      ...written,
      definition: options.change?.(written.definition) ?? written.definition,
    };
    this.canvases.set(canvasId, [...before, version]);
    const syncing = this.sync.versionCommitted(version);
    this.library.versionMade(String(version.versionId));
    this.onVersion?.(version);
    await syncing;
    return version;
  }

  /** Records a version that was not made here as the next one of an artifact, as the host does. */
  adopt({
    canvasId,
    content,
    createdAt,
    versionId,
  }: {
    readonly canvasId: string;
    readonly versionId: string;
    readonly content: CanvasDefinition;
    readonly createdAt: string;
  }): CanvasVersion {
    const before = this.canvases.get(canvasId) ?? [];
    const now = before.at(-1);
    const { provenance = content.provenance } = now?.definition ?? {};
    const version = decodeCanvasVersion({
      schemaVersion: content.schemaVersion,
      canvasId,
      versionId,
      sequence: (now?.sequence ?? 0) + 1,
      definition: { ...content, provenance },
      createdBy: replicaVersionAuthor(versionId as CanvasVersionId),
      createdAt,
    });
    this.canvases.set(canvasId, [...before, version]);
    void this.sync.versionCommitted(version);
    this.library.versionMade(versionId);
    this.onVersion?.(version);
    return version;
  }

  /** Says something about an artifact, on its first block. */
  async comment(canvasId: string, body: string): Promise<void> {
    this.#passes(1);
    const comment = {
      commentId: randomUUID(),
      anchor: { kind: "block", blockId: "t1" },
      author: { kind: "system", actorId: ACTOR },
      body,
      createdAt: this.now(),
    };
    const event = decodeCanvasCommentEvent({
      kind: "added",
      event: { canvasId, sequence: 1, comment },
    });
    await this.sync.commentCommitted({ canvasId: canvasId as CanvasId, event });
  }

  /** What the person can do with artifacts that sync knows. */
  get syncedArtifacts(): SyncedArtifactService {
    const localCanvas = (id: string) => {
      const versions = this.canvases.get(id);
      const currentVersion = versions?.at(-1);
      if (versions === undefined || currentVersion === undefined) return undefined;
      return { currentVersion, versions, projectName: "Launch" };
    };
    const thread = {
      threadId: THREAD,
      title: "Launch",
      updatedAt: this.now(),
      projectId: PROJECT,
      projectName: "Launch",
      facts: {
        mode: "work" as const,
        active: true,
        projectActive: true,
        readOnly: this.isPlan || this.isArchived,
        workspaceResolved: true,
      },
    };
    return new SyncedArtifactService({
      artifacts: () => this.artifacts.state(),
      membership: this.#sharing,
      sync: this.sync,
      localCanvas: (id) => localCanvas(String(id)),
      threads: () => [thread],
      ingest: () => true,
      adopt: ({ canvasId, versionId, ...version }) => ({
        kind: "committed",
        version: this.adopt({
          ...version,
          canvasId: String(canvasId),
          versionId: String(versionId),
        }),
      }),
      revise: () => ({ kind: "denied", message: "Nobody asks for that here." }),
      entry: () => undefined,
      uuid: randomUUID,
      clock: () => this.now() as UtcTimestamp,
    });
  }

  /** Restores an artifact that was deleted, and says what came of it. */
  async restore(canvasId: string): Promise<string> {
    this.#passes(1);
    const command = { kind: "restore", canvasId: canvasId as CanvasId } as const;
    return (await this.syncedArtifacts.execute(command)).kind;
  }

  /** Deletes an artifact on this computer for good, which its journal has no more of either. */
  purge(canvasId: string): void {
    const connection = this.#connection;
    erasePurgedProjectData({ connection, projectId: PROJECT, canvasIds: [canvasId] });
    this.canvases.delete(canvasId);
    this.artifacts.evict([canvasId]);
    this.library.forgetArtifacts([canvasId]);
    this.enclosures.forget([canvasId]);
  }

  // What it has.

  /** One more account's library lies there, which does not open any more. */
  hasDamagedLibrary(): void {
    writeFileSync(join(this.folder, "library", DAMAGED), randomBytes(20_000));
  }
  /** All that its library keeps of the files there, which outlives what they were about. */
  libraryText(): string {
    const folder = join(this.folder, "library");
    return readdirSync(folder)
      .filter((name) => name.endsWith(".sqlite") && name !== DAMAGED)
      .map((name) => {
        const store = new LibraryStore(join(folder, name));
        const all = [...store.rows].flatMap(([row, files]) =>
          [...files].map(([number, kept]) => [kept, store.signed(row, number)?.text]),
        );
        store.close();
        return JSON.stringify(all);
      })
      .join("\n");
  }
  /** Every version that came through sync or went out by it, by its title. */
  synced(): ReadonlyArray<string> {
    return this.artifacts
      .state()
      .artifacts.flatMap(({ versions }) => versions.map(({ bundle }) => bundle.octant.title))
      .sort();
  }
  waiting(): number {
    return this.artifacts.state().queue.length;
  }
  /** How the artifact library shows one, in a thread here or as it came from the others. */
  shownAs(canvasId: string): { readonly status: string; readonly deletedOn?: string } | undefined {
    const state = this.artifacts.state();
    const versions = this.canvases.get(canvasId);
    const currentVersion = versions?.at(-1);
    if (versions !== undefined && currentVersion !== undefined) {
      const { deletedOn, syncStatus = "current" } = localArtifactSyncFacts(state, this.#sharing(), {
        currentVersion,
        versions,
      });
      return { status: syncStatus, ...(deletedOn === undefined ? {} : { deletedOn }) };
    }
    const entry = replicaSyncedLibraryEntries(state).find((each) => each.canvasId === canvasId);
    if (entry === undefined) return undefined;
    const { deletedOn, status } = entry;
    return { status, ...(deletedOn === undefined ? {} : { deletedOn }) };
  }
  get row(): ReplicaInstanceId | undefined {
    return this.library.membership()?.local?.instanceId;
  }
  standing(): string {
    return this.library.status().standing;
  }
  /** Looks as it does once something is new, and waits until that is done. */
  async look(): Promise<void> {
    this.#passes(6_000);
    this.library.soon();
    await this.#rests();
  }
  /** Looks as it does every five minutes, when nobody has told it of anything. */
  async looksByItself(): Promise<void> {
    this.#passes(REPLICA_SYNC_INTERVAL_MS);
    this.library.look();
    await this.sync.sync();
    await this.#rests();
  }
  async #rests(): Promise<void> {
    await this.library.idle();
    // A video that came whole is looked over, and is here after that.
    await this.enclosures.whenIdle();
  }
}

/** Each looks in turn, until all have heard of what the others said. */
export async function settleHosts(...all: ReadonlyArray<TestHost>): Promise<void> {
  for (let round = 0; round < 3; round += 1) for (const host of all) await host.look();
}

/** One of their computers that somebody else has now, and which is still in on the list. */
export async function stolen({
  hosts,
  service,
}: Awaited<ReturnType<typeof testHosts>>): Promise<TestComputer> {
  const thief = await TestComputer.make(service);
  await hosts[0]?.listed.accept(thief);
  for (const host of hosts) await host.listed.hear();
  for (let round = 0; round < 2; round += 1) {
    await settleHosts(...hosts);
    await thief.look();
  }
  return thief;
}

/** Computers of one person that let each other in, with no library yet. */
export async function testHosts(...names: ReadonlyArray<string>): Promise<{
  readonly service: TestService;
  readonly hosts: ReadonlyArray<TestHost>;
}> {
  const service = new TestService();
  const made = names.map((name) => new TestHost(service, name));
  const [first, ...others] = made;
  await first?.listed.start();
  for (const other of others) await first?.listed.accept(other.listed);
  for (const each of made) await each.listed.hear();
  return { service, hosts: made };
}

// What an artifact of a TestHost shows below its text.

export const EVERYTHING = { kind: "turn-on", send: "everything" } as const;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const digestOf = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** Random after its first bytes, so none of it gets smaller on the way. */
export const picture = (bytes = 2_000): Buffer => Buffer.concat([PNG, randomBytes(bytes)]);

export interface Shown {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly block: CanvasBlock;
}

export function madePicture(host: TestHost, bytes = picture()): Shown {
  const id = randomUUID();
  host.pictures.set(id, bytes);
  const block = {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "image",
    generatedImageId: id,
    alt: "A lighthouse",
  };
  return {
    name: `generated-image:${id}`,
    bytes,
    block: { blockId: `i-${id.slice(0, 8)}`, ...block } as unknown as CanvasBlock,
  };
}

export function madeVideo(host: TestHost, bytes: Uint8Array): Shown {
  const id = randomUUID();
  host.videos.set(id, bytes);
  const block = {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "video",
    generatedVideoJobId: id,
    alt: "Waves",
  };
  return {
    name: `video:${id}`,
    bytes,
    block: { blockId: `v-${id.slice(0, 8)}`, ...block } as unknown as CanvasBlock,
  };
}

/** A design that draws a file of the Project, as that is just now. */
export function projectFile(host: TestHost, path: string, bytes = picture()): Shown {
  host.files.set(path, { bytes, changedAt: 0 });
  const block = {
    blockId: "design",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "design",
    title: "Front page",
    size: "desktop",
    assets: [{ assetId: "hero", source: { kind: "project-file", path } }],
    frames: [{ frameId: "home", title: "Home", html: '<img src="octant-asset:hero" alt="Hero">' }],
  };
  return { name: `project-file:${path}`, bytes, block: block as unknown as CanvasBlock };
}

/** Which bytes a computer shows by that name, or how it stands with it. */
export async function seen(host: TestHost, version: CanvasVersion, { name }: Pick<Shown, "name">) {
  const { canvasId, versionId } = version;
  const madeAt = Date.parse(version.createdAt);
  const found = host.enclosures.find(String(canvasId), String(versionId), name, madeAt);
  if (found?.status !== "here") return found?.status;
  const bytes = await host.enclosures.read(String(canvasId), found.sha256);
  return bytes === undefined ? "lost" : digestOf(bytes);
}
