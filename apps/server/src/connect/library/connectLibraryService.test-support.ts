// A computer with a journal, artifact sync and the artifact library, as a host
// wires them, on the signed list and the Octant Connect of
// connectLibrarySync.test-support.ts. Its Canvases are a list of versions.

import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeCanvasVersion, type CanvasId, type CanvasVersion } from "@octant/contracts/canvas";
import type {
  ConnectLibraryHostAnswer,
  ConnectLibraryHostCommand,
} from "@octant/contracts/connect-library-host";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import type { ReplicaInstanceId } from "@octant/contracts/replica-entry";
import { AggregateHeadsProjection } from "../../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../../persistence/eventRegistry";
import { Journal } from "../../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../../persistence/migrations";
import { catchUpProjection, ProjectionRegistry } from "../../persistence/projection";
import { openSqlite, type SqliteConnection } from "../../persistence/sqlitePort";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import { ReplicaArtifactProjection } from "../../replica/replicaArtifactProjection";
import {
  ReplicaArtifactImport,
  ReplicaArtifactSyncService,
} from "../../replica/replicaArtifactSyncService";
import {
  createReplicaMembershipJournal,
  registerReplicaMembershipEvents,
  ReplicaMembershipProjection,
} from "../../replica/replicaMembershipProjection";
import { ConnectLibraryService } from "./connectLibraryService";
import { TestComputer, TestService } from "./connectLibrarySync.test-support";

const PROJECT = "30000000-0000-4000-8000-000000000001";
const ACTOR = "88888888-8888-4888-8888-888888888888";

const hosts: TestHost[] = [];
const folders: string[] = [];
/** After each test, whatever became of it. */
export async function stopTestHosts(): Promise<void> {
  for (const host of hosts.splice(0)) host.stop();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
}

export class TestHost {
  readonly name: string;
  /** Its host identity and its place on the signed list. */
  readonly listed: TestComputer;
  readonly #service: TestService | undefined;
  readonly #folder = mkdtempSync(join(tmpdir(), "octant-library-host-"));
  readonly #connection: SqliteConnection;
  readonly credentials = new Map<string, string>();
  /** The next time that its credential store is written to. */
  onNextSecret: (() => void) | undefined;
  readonly canvases = new Map<string, CanvasVersion[]>();
  email = "me@example.com";
  isSignedIn = true;
  isMemberElsewhere = false;
  otherStoreIsOn = false;
  /** Its thread is in Plan. */
  isPlan = false;
  library!: ConnectLibraryService;
  sync!: ReplicaArtifactSyncService;
  artifacts!: ReplicaArtifactProjection;

  /** Without a service here, a ConnectHostService with this library attaches to it. */
  constructor(service: TestService | undefined, name: string) {
    this.name = name;
    this.#service = service;
    this.listed = TestComputer.onList(service ?? new TestService());
    folders.push(this.#folder);
    this.#connection = openSqlite(join(this.#folder, "events.sqlite3"));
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
    const library = new ConnectLibraryService({
      folder: join(this.#folder, "library"),
      credentials: this.#credentials(),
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
    this.sync = sync;
    this.artifacts = artifacts;
    if (service === undefined) return;
    library.attach({
      account: () =>
        this.isSignedIn
          ? { address: "https://connect.example.com", email: this.email, ended: false }
          : undefined,
      ask: async () => "unreachable" satisfies ConnectHostRefusalKind,
      circle: async () => this.listed.circle,
      circleIsNewer: () => void this.listed.hear(),
      matched: () => this.listed.matched,
      identity: () => this.listed.identity,
      entryOf: () => undefined,
      ended: () => void (this.isSignedIn = false),
      keepsChanged: () => undefined,
    });
  }

  #credentials(): ProviderCredentialStore {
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
  restart(): void {
    this.library.stop();
    this.start();
  }
  stop(): void {
    this.library.stop();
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
  async write(text: string, options: { readonly canvasId?: string } = {}): Promise<CanvasVersion> {
    const canvasId = options.canvasId ?? randomUUID();
    const before = this.canvases.get(canvasId) ?? [];
    this.#passes(1);
    const at = this.now();
    const version = decodeCanvasVersion({
      schemaVersion: 1,
      canvasId,
      versionId: randomUUID(),
      sequence: (before.at(-1)?.sequence ?? 0) + 1,
      definition: {
        schemaVersion: 1,
        title: text,
        provenance: {
          hostId: "local",
          projectId: PROJECT,
          actor: { kind: "system", actorId: ACTOR },
          providerInstanceId: "77777777-7777-4777-8777-777777777777",
          modelId: "octant-test-model",
          createdAt: at,
          mode: "work",
          threadId: "40000000-0000-4000-8000-000000000001",
        },
        sourceManifest: [],
        blocks: [{ blockId: "t1", schemaVersion: 1, kind: "rich-text", text }],
      },
      createdBy: { kind: "system", actorId: ACTOR },
      createdAt: at,
    });
    this.canvases.set(canvasId, [...before, version]);
    await this.sync.versionCommitted(version);
    return version;
  }

  // What it has.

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
  get row(): ReplicaInstanceId | undefined {
    return this.library.membership()?.local?.instanceId;
  }
  standing(): string {
    return this.library.status().standing;
  }
  /** Looks as it does by itself, and waits until that is done. */
  async look(): Promise<void> {
    this.#passes(6_000);
    this.library.soon();
    await this.library.idle();
  }
}

/** Each looks in turn, until all have heard of what the others said. */
export async function settleHosts(...all: ReadonlyArray<TestHost>): Promise<void> {
  for (let round = 0; round < 3; round += 1) for (const host of all) await host.look();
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
