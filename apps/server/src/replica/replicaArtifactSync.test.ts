import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import type { CredentialStore } from "@octant/host-runtime";
import {
  CANVAS_SCHEMA_VERSION,
  CanvasChoiceBlock,
  EventActor,
  LOCAL_HOST_ID,
  ReplayCursor,
  ReplicaOrigin,
  decodeCanvasVersion,
  encodeReplicaEntry,
  type CanvasId,
  type CanvasVersion,
  type ReplicaMembershipCommand,
  type ReplicaMembershipResult,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  buildCanvasPublicShareDocument,
  buildCanvasStaticExportDocument,
  canvasChoiceFormState,
  canvasChoiceQuestionFingerprint,
} from "@octant/domain";
import { replicaArtifactHeads, replicaArtifactStanding } from "@octant/domain/replica-entry-policy";
import type { ReplicaStore, ReplicaStorePutResult } from "@octant/plugin-host/ports/replica-store";
import { renderArtifactHtml, renderArtifactMarkdown } from "../canvas/artifactDocumentRender";
import { ArtifactLibraryService } from "../canvas/artifactLibraryService";
import {
  CanvasChoiceAnswerService,
  registerCanvasChoiceAnswerEvents,
} from "../canvas/canvasChoiceAnswerService";
import { CanvasCommentService, registerCanvasCommentEvents } from "../canvas/canvasCommentService";
import { MachineChangeFeed } from "../machineChangeFeed";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { catchUpProjection, ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { erasePurgedProjectData } from "../persistence/threadPurge";
import { REPLICA_ARTIFACT_EVENT_NAMES, ReplicaArtifactQueued } from "./replicaArtifactEvents";
import { ReplicaArtifactProjection } from "./replicaArtifactProjection";
import {
  ReplicaArtifactImport,
  ReplicaArtifactSyncService,
  replicaArtifactEntryFor,
  replicaSyncedLibraryEntries,
} from "./replicaArtifactSyncService";
import { createReplicaDeviceKey, makeReplicaDeviceSigner } from "./replicaDeviceKeyService";
import {
  createReplicaMembershipJournal,
  registerReplicaMembershipEvents,
  REPLICA_MEMBERSHIP_EVENT_NAMES,
  ReplicaMembershipProjection,
  type ReplicaMembershipJournal,
} from "./replicaMembershipProjection";
import {
  deriveReplicaJoinMatchingCode,
  ReplicaMembershipService,
  type ReplicaStoreSelection,
} from "./replicaMembershipService";
import { registerReplicaStoreSettingsEvents } from "./replicaStoreSettingsEvents";
import { ReplicaStoreSettingsService } from "./replicaStoreSettingsService";
import { bucketFake, type BucketFake } from "./s3BucketFake.test-support";
import {
  SyncedArtifactService,
  type SyncedArtifactPorts,
  type SyncedArtifactThread,
} from "./syncedArtifactService";

const NOW = "2026-10-08T09:00:00.000Z";
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "99999999-9999-4999-8999-999999999999",
});
const BUCKET = "octant-sync";
const decodeQueued = Schema.decodeUnknownSync(ReplicaArtifactQueued);
const decodeOrigin = Schema.decodeUnknownSync(ReplicaOrigin);
const ids = {
  canvas: "10000000-0000-4000-8000-000000000001" as CanvasId,
  second: "10000000-0000-4000-8000-000000000002" as CanvasId,
  third: "10000000-0000-4000-8000-000000000003" as CanvasId,
  v1: "20000000-0000-4000-8000-000000000001",
  v2a: "20000000-0000-4000-8000-00000000002a",
  v2b: "20000000-0000-4000-8000-00000000002b",
  studioProject: "30000000-0000-4000-8000-000000000001",
  laptopProject: "30000000-0000-4000-8000-000000000002",
  thread: "40000000-0000-4000-8000-000000000001",
};

const directories: string[] = [];
let uuid = 0;
afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

function scratch(parent: string): string {
  const directory = realpathSync(mkdtempSync(join(parent, "octant-artifact-sync-")));
  directories.push(directory);
  return directory;
}

function nextUuid(): string {
  uuid += 1;
  return `00000000-0000-4000-8000-${String(uuid).padStart(12, "0")}`;
}

function memoryCredentials(): CredentialStore {
  const values = new Map<string, string>();
  return {
    async set(id, credential) {
      values.set(id, credential);
    },
    async has(id) {
      return values.has(id);
    },
    async resolve(id) {
      const value = values.get(id);
      if (value === undefined) throw new Error("missing");
      return value;
    },
    async delete(id) {
      values.delete(id);
    },
  };
}

/** Where every host in one scenario keeps its replica. */
type SharedStore =
  | { readonly kind: "folder"; readonly folder: string }
  | { readonly kind: "s3"; readonly bucket: BucketFake }
  | { readonly kind: "direct"; readonly selection: () => ReplicaStoreSelection };

/** What a computer keeps between runs: its journal and its keychain. */
interface Disk {
  readonly connection: SqliteConnection;
  readonly deviceKeys: CredentialStore;
  readonly bucketKeys: CredentialStore;
}

function disk(): Disk {
  const connection = openSqlite(join(scratch(tmpdir()), "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => NOW);
  return { connection, deviceKeys: memoryCredentials(), bucketKeys: memoryCredentials() };
}

/** A journal that refuses every append after the named event has been written `times` times. */
function stoppable(
  inner: ReplicaMembershipJournal,
  power: { stopAfter: string | undefined; times: number },
): ReplicaMembershipJournal {
  return {
    append: (input) => {
      if (power.times <= 0 && power.stopAfter !== undefined) throw new Error("The host stopped.");
      inner.append(input);
      if (input.eventName === power.stopAfter) power.times -= 1;
    },
  };
}

/**
 * One computer: its journal, projections, store settings, membership, and
 * artifact sync, with a local Canvas list standing in for the Canvas
 * projection. Built again on the same disk, it is that computer restarted.
 */
function computer(
  name: string,
  shared: SharedStore,
  options: {
    readonly disk?: Disk;
    readonly stopAfter?: { readonly eventName: string; readonly times: number };
    readonly planMode?: boolean;
    readonly publicationAllowed?: () => boolean;
    readonly clock?: () => string;
  } = {},
) {
  const saved = options.disk ?? disk();
  const membershipProjection = new ReplicaMembershipProjection();
  const artifactProjection = new ReplicaArtifactProjection();
  const journal = new Journal({
    connection: saved.connection,
    registry: registerCanvasChoiceAnswerEvents(
      registerCanvasCommentEvents(
        registerReplicaStoreSettingsEvents(registerReplicaMembershipEvents(new EventRegistry())),
      ),
    ),
    projections: new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(membershipProjection)
      .register(artifactProjection),
    clock: () => NOW,
  });
  for (const projection of [membershipProjection, artifactProjection]) {
    catchUpProjection({
      connection: saved.connection,
      journal,
      projection,
      clock: () => NOW,
    });
  }
  const settings = new ReplicaStoreSettingsService({
    journal,
    uuid: nextUuid,
    actor,
    clock: () => NOW as UtcTimestamp,
    home: homedir(),
    standingOutsideApproval: false,
    credentials: saved.bucketKeys,
    ...(shared.kind === "s3" ? { s3Transport: shared.bucket.transport } : {}),
    readFileFlags: async () => 0,
    memberOfReplica: () => membershipProjection.state().local !== undefined,
  });
  const power = {
    stopAfter: options.stopAfter?.eventName,
    times: options.stopAfter?.times ?? 0,
  };
  const replicaJournal = stoppable(
    createReplicaMembershipJournal({
      journal,
      uuid: nextUuid,
      clock: () => NOW,
      actor: { kind: "local-user", actorId: "77777777-7777-4777-8777-777777777777" },
    }),
    power,
  );
  const store = shared.kind === "direct" ? shared.selection : () => settings.selection();
  const canvases = new Map<string, CanvasVersion[]>();
  // Comments live on the Canvas's own comment aggregate, which exists here
  // whether or not the Canvas is open in a thread on this computer.
  const syncSlot: { service?: ReplicaArtifactSyncService } = {};
  const comments = new CanvasCommentService(
    {
      journal,
      // The service reads the head sequence to stamp a send-to-agent
      // request; comments here never send one, so any head will do.
      projection: { getById: () => ({ currentVersion: { sequence: 1 } }) as never },
      uuid: nextUuid,
      actor,
      committed: (canvasId, event) => {
        void syncSlot.service?.commentCommitted({ canvasId, event });
      },
    },
    { authorize: () => true },
  );
  const choiceAnswers = new CanvasChoiceAnswerService(
    {
      journal,
      projection: {
        getById: (canvasId) => {
          const versions = canvases.get(String(canvasId));
          const current = versions?.at(-1);
          return versions === undefined || current === undefined
            ? undefined
            : ({ currentVersion: current, versions } as never);
        },
      },
      uuid: nextUuid,
      actor,
      now: () => (options.clock?.() ?? NOW) as UtcTimestamp,
      committed: (canvasId, event) => {
        void syncSlot.service?.choiceAnswerCommitted({ canvasId, event });
      },
    },
    { authorize: () => true },
  );
  const projects = new Map<string, string>([
    [ids.studioProject, "Launch"],
    [ids.laptopProject, "Field notes"],
  ]);
  const membership = new ReplicaMembershipService({
    store,
    credentials: {
      create: () => createReplicaDeviceKey(saved.deviceKeys),
      sign: (instanceId, payload) =>
        makeReplicaDeviceSigner(saved.deviceKeys, instanceId).sign(payload),
      remove: (instanceId) => saved.deviceKeys.delete(instanceId),
    },
    journal: replicaJournal,
    artifacts: new ReplicaArtifactImport({
      membership: () => membershipProjection.state(),
      artifacts: () => artifactProjection.state(),
      localCanvasIds: () => [...canvases.keys()] as CanvasId[],
      journal: replicaJournal,
      comments: {
        adopt: ({ canvasId, change, writer }) => {
          comments.adoptReplicaChange({
            canvasId,
            change,
            writer: { instanceId: String(writer.instanceId), displayName: writer.displayName },
          });
        },
      },
      choiceAnswers: {
        adopt: ({ canvasId, change }) => {
          choiceAnswers.adoptReplicaChange({ canvasId, change });
        },
      },
    }),
    state: () => membershipProjection.state(),
    localHostId: LOCAL_HOST_ID,
    clock: () => Date.parse(NOW),
    syncOff: () => settings.turnSyncOff(),
    restoreStopped: () => {
      const local = membershipProjection.state().local;
      return (
        local !== undefined &&
        artifactProjection.state().restore(local.instanceId)?.state === "stopped"
      );
    },
  });
  const sync = new ReplicaArtifactSyncService({
    membership,
    store,
    membershipState: () => membershipProjection.state(),
    artifactState: () => artifactProjection.state(),
    journal: replicaJournal,
    uuid: nextUuid,
    canvas: (canvasId) => {
      const versions = canvases.get(String(canvasId));
      const current = versions?.at(-1);
      return versions === undefined || current === undefined
        ? undefined
        : { currentVersion: current, versions };
    },
    projectName: (projectId) => projects.get(projectId),
    planMode: () => options.planMode === true,
    ...(options.publicationAllowed === undefined
      ? {}
      : { publicationAllowed: options.publicationAllowed }),
  });
  syncSlot.service = sync;
  const library = new ArtifactLibraryService({
    projection: { snapshot: () => new Map() },
    projects: () => [],
    liveShares: () => new Set(),
    synced: () => replicaSyncedLibraryEntries(artifactProjection.state()),
    clock: () => NOW as UtcTimestamp,
  });

  // Threads this computer has, as the binding policy sees them, and every
  // content reference recorded as external content on a thread.
  const threads: SyncedArtifactThread[] = [];
  const ingested: { threadId: string; contentReference: string; sourceLabel: string }[] = [];
  /** Commit a version the way the Canvas service does: append, then announce. */
  const append = (version: CanvasVersion) => {
    canvases.set(String(version.canvasId), [
      ...(canvases.get(String(version.canvasId)) ?? []),
      version,
    ]);
    void sync.versionCommitted(version);
    return { kind: "committed" as const, version };
  };
  const syncedArtifacts = new SyncedArtifactService({
    artifacts: () => artifactProjection.state(),
    membership: () => membershipProjection.state(),
    sync,
    localCanvas: (canvasId) => {
      const versions = canvases.get(String(canvasId));
      const current = versions?.at(-1);
      return versions === undefined || current === undefined
        ? undefined
        : { currentVersion: current, versions, projectName: "Here" };
    },
    threads: () => threads,
    ingest: (input) => {
      ingested.push(input);
      return true;
    },
    adopt: ({ canvasId, versionId, content, createdAt, threadId }) => {
      const current = canvases.get(String(canvasId))?.at(-1);
      const thread = threads.find((candidate) => candidate.threadId === threadId);
      if (current === undefined && thread === undefined) {
        return { kind: "denied", message: "No thread." };
      }
      return append(
        decodeCanvasVersion({
          schemaVersion: 1,
          canvasId,
          versionId,
          sequence: (current?.sequence ?? 0) + 1,
          definition: {
            ...content,
            provenance: current?.definition.provenance ?? {
              ...content.provenance,
              hostId: "local",
              projectId: thread?.projectId,
              threadId: thread?.threadId,
            },
          },
          createdBy: actor,
          createdAt,
        }),
      );
    },
    revise: ({ canvasId, blocks }) => {
      const current = canvases.get(String(canvasId))?.at(-1);
      if (current === undefined) return { kind: "denied", message: "Not open here." };
      return append(
        decodeCanvasVersion({
          ...current,
          versionId: nextUuid(),
          sequence: current.sequence + 1,
          definition: { ...current.definition, blocks },
        }),
      );
    },
    entry: (canvasId) =>
      canvases.has(String(canvasId))
        ? ({ canvasId } as unknown as ReturnType<SyncedArtifactPorts["entry"]>)
        : undefined,
    uuid: nextUuid,
    clock: () => NOW as UtcTimestamp,
  });

  /** Commit a version locally, the way the Canvas service announces one. */
  const commit = async (version: CanvasVersion) => {
    canvases.set(String(version.canvasId), [
      ...(canvases.get(String(version.canvasId)) ?? []),
      version,
    ]);
    await sync.versionCommitted(version);
  };
  const events = () => {
    const all: { eventName: string; payload: unknown }[] = [];
    let afterSequence = 0;
    for (;;) {
      const page = journal.replay(
        Schema.decodeUnknownSync(ReplayCursor)({ afterSequence, limit: 1_000 }),
      );
      for (const event of page) all.push({ eventName: event.eventName, payload: event.payload });
      const last = page.at(-1);
      if (last === undefined || page.length < 1_000) return all;
      afterSequence = Number(last.globalSequence);
    }
  };
  const id = () => {
    const local = membershipProjection.state().local;
    if (local === undefined) throw new Error(`${name} has no identity.`);
    return local.instanceId;
  };
  const turnSyncOn = async () => {
    if (shared.kind === "folder") {
      const chosen = await settings.chooseFolder({
        folder: shared.folder,
        expectedVersion: settings.settings().version,
      });
      if (chosen.kind !== "replica-store-settings-view") throw new Error("folder refused");
    }
    if (shared.kind === "s3") {
      const configured = await settings.configureS3({
        settings: {
          endpoint: "https://s3.example.test",
          region: "eu-north-1",
          bucket: BUCKET,
          addressing: "path",
        },
        credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "example-secret-value" },
        expectedVersion: settings.settings().version,
      });
      if (configured.kind !== "replica-store-settings-view") throw new Error("bucket refused");
    }
    if (shared.kind !== "direct") {
      await settings.setSync({ syncOn: true, expectedVersion: settings.settings().version });
    }
  };
  /** Write a comment change the way the Canvas comments panel does. */
  const comment = (
    canvasId: CanvasId,
    command:
      | { readonly kind: "canvas-comment-add"; readonly commentId: string; readonly body: string }
      | {
          readonly kind: "canvas-comment-reply";
          readonly commentId: string;
          readonly replyId: string;
          readonly body: string;
        }
      | { readonly kind: "canvas-comment-delete"; readonly commentId: string },
  ) => {
    const current = threadsOf(canvasId);
    const result = comments.comment(
      {
        ...command,
        canvasId,
        ...(command.kind === "canvas-comment-add"
          ? { anchor: { kind: "block", blockId: "t1" }, author: actor }
          : command.kind === "canvas-comment-reply"
            ? { author: actor }
            : { deletedBy: actor }),
        expectedSequence: current.sequence,
        issuedAt: NOW,
      },
      { mode: "work", projectId: null },
      undefined,
      { kind: "host" },
    );
    if (result.kind !== "accepted") throw new Error(`comment refused: ${JSON.stringify(result)}`);
  };
  const threadsOf = (canvasId: CanvasId) => {
    const read = comments.comments(canvasId, { mode: "work", projectId: null }, undefined);
    if (read.kind !== "ready") throw new Error("comments unavailable");
    return read;
  };
  const answersOf = (canvasId: CanvasId) => {
    const read = choiceAnswers.answers(canvasId, { mode: "work", projectId: null }, undefined);
    if (read.kind !== "ready") throw new Error("choice answers unavailable");
    return read;
  };
  const answer = (
    canvasId: CanvasId,
    changes: ReadonlyArray<
      | {
          readonly kind: "set";
          readonly blockId: string;
          readonly questionId: string;
          readonly questionFingerprint: string;
          readonly selectedOptionIds: ReadonlyArray<string>;
          readonly customAnswer?: string;
          readonly note?: string;
          readonly acceptedRecommendation?: boolean;
        }
      | {
          readonly kind: "clear";
          readonly blockId: string;
          readonly questionId: string;
          readonly questionFingerprint: string;
        }
    >,
  ) => {
    const current = answersOf(canvasId);
    const result = choiceAnswers.revise(
      {
        kind: "canvas-choice-answers-revise",
        canvasId,
        expectedSequence: current.sequence,
        changes,
      },
      { mode: "work", projectId: null },
      undefined,
    );
    if (result.kind !== "accepted") throw new Error(`answer refused: ${JSON.stringify(result)}`);
  };
  return {
    name,
    disk: saved,
    journal,
    comment,
    threadsOf,
    choiceAnswers,
    answer,
    answersOf,
    connection: saved.connection,
    settings,
    membership,
    membershipProjection,
    artifactProjection,
    sync,
    library,
    canvases,
    commit,
    threads,
    ingested,
    syncedArtifacts,
    events,
    id,
    turnSyncOn,
  };
}

type Computer = ReturnType<typeof computer>;

function expectKind<K extends ReplicaMembershipResult["kind"]>(
  outcome: ReplicaMembershipResult | undefined,
  kind: K,
): Extract<ReplicaMembershipResult, { kind: K }> {
  if (outcome?.kind !== kind) throw new Error(`expected ${kind}, got ${JSON.stringify(outcome)}`);
  return outcome as Extract<ReplicaMembershipResult, { kind: K }>;
}

/** `joiner` asks; `approver` reads, approves with its code; the joiner confirms. */
async function joinThrough(joiner: Computer, approver: Computer): Promise<void> {
  const request = expectKind(
    await joiner.membership.execute({ kind: "write-join-request", displayName: joiner.name }),
    "join-requested",
  );
  expectKind(await approver.membership.execute({ kind: "pull" }), "pulled");
  const state = approver.membershipProjection.state();
  if (state.local === undefined || state.founder === undefined) throw new Error("no replica");
  const code = deriveReplicaJoinMatchingCode({
    joinRequest: request.entry,
    approver: state.local,
    founder: state.founder,
  });
  expectKind(
    await approver.membership.execute({
      kind: "approve-join",
      joinRequest: request.entry,
      confirmationCode: code,
    }),
    "join-approved",
  );
  expectKind(
    await joiner.membership.execute({
      kind: "confirm-join",
      approver: approver.id(),
      confirmationCode: code,
    }),
    "join-confirmed",
  );
}

/** The Studio Mac founds the replica and the MacBook Air joins it, both with sync on. */
async function pair(shared: SharedStore) {
  const studio = computer("Studio Mac", shared);
  const laptop = computer("MacBook Air", shared);
  await studio.turnSyncOn();
  await laptop.turnSyncOn();
  expectKind(
    await studio.membership.execute({ kind: "create-replica", displayName: studio.name }),
    "replica-created",
  );
  await joinThrough(laptop, studio);
  return { studio, laptop };
}

function canvasVersion(input: {
  readonly canvasId?: CanvasId;
  readonly versionId: string;
  readonly sequence: number;
  readonly text: string;
  readonly title?: string;
  readonly projectId?: string;
  readonly createdAt?: string;
}): CanvasVersion {
  const createdAt = input.createdAt ?? NOW;
  const projectId = input.projectId ?? ids.studioProject;
  return decodeCanvasVersion({
    schemaVersion: 1,
    canvasId: input.canvasId ?? ids.canvas,
    versionId: input.versionId,
    sequence: input.sequence,
    definition: {
      schemaVersion: 1,
      title: input.title ?? "Launch plan",
      provenance: {
        hostId: "local",
        projectId,
        actor: { kind: "system", actorId: "88888888-8888-4888-8888-888888888888" },
        providerInstanceId: "77777777-7777-4777-8777-777777777777",
        modelId: "octant-test-model",
        createdAt,
        mode: "work",
        threadId: ids.thread,
      },
      sourceManifest: [],
      blocks: [{ blockId: "t1", schemaVersion: 1, kind: "rich-text", text: input.text }],
    },
    createdBy: { kind: "system", actorId: "88888888-8888-4888-8888-888888888888" },
    createdAt,
  });
}

/** The most code units the text of a kept entry is journaled with. */
const KEPT_ENTRY_TEXT_BOUND = 8_388_608;

/**
 * A version whose one table is inside every bound of the Canvas contract and
 * far past the size a host publishes. Its last cell is as long as asked, so a
 * caller can size the entry that carries it to the code unit.
 */
function tableVersion(input: {
  readonly canvasId: CanvasId;
  readonly versionId: string;
  readonly sequence: number;
  readonly lastCell: number;
}): CanvasVersion {
  // One letter outside ASCII, so the entry's bytes and its code units differ.
  const base = canvasVersion({ ...input, sequence: 1, text: "Tabl\u00e9" });
  const columns = 52;
  const rows = 5;
  const cell = "plan ".repeat(6_460).trim();
  return decodeCanvasVersion({
    ...base,
    definition: {
      ...base.definition,
      blocks: [
        ...base.definition.blocks,
        {
          blockId: "t2",
          schemaVersion: 1,
          kind: "table",
          columns: Array.from({ length: columns }, (_, column) => ({
            id: `c${String(column)}`,
            label: `Column ${String(column)}`,
            type: "text",
          })),
          rows: Array.from({ length: rows }, (_, row) =>
            Array.from({ length: columns }, (_, column) =>
              row === rows - 1 && column === columns - 1 ? "p".repeat(input.lastCell) : cell,
            ),
          ),
        },
      ],
    },
  });
}

function headsOf(host: Computer, canvasId: CanvasId = ids.canvas) {
  const artifact = host.artifactProjection.state().artifact(canvasId);
  return artifact === undefined ? [] : replicaArtifactHeads(artifact);
}

function eventsNamed(host: Computer, eventName: string) {
  return host.events().filter((event) => event.eventName === eventName);
}

/** A write-once store in memory that counts every call and can go offline. */
function memoryStore() {
  const files = new Map<string, Uint8Array>();
  const state = { calls: 0, offline: false };
  const store: ReplicaStore = {
    kind: "replica-store",
    async status() {
      state.calls += 1;
      return state.offline ? "not-connected" : "ready";
    },
    async list() {
      state.calls += 1;
      if (state.offline) return { status: "not-connected" };
      return { status: "ready", entries: [...files.keys()].map((key) => ({ key })), reports: [] };
    },
    async get(key) {
      state.calls += 1;
      if (state.offline) return { status: "not-connected" };
      const bytes = files.get(key);
      return bytes === undefined ? { status: "missing" } : { status: "ready", bytes };
    },
    async putIfAbsent(key, bytes): Promise<ReplicaStorePutResult> {
      state.calls += 1;
      if (state.offline) return { status: "not-connected" };
      if (files.has(key)) return { status: "already-exists" };
      files.set(key, bytes);
      return { status: "stored" };
    },
  };
  return { store, files, state };
}

/**
 * Sign and write an artifact entry outside any sync service, as a computer
 * with that key could: a stranger, or a member writing around its own filter.
 */
async function writeArtifactEntry(
  files: Map<string, Uint8Array>,
  writer: {
    readonly keys: CredentialStore;
    readonly instanceId: string;
    readonly displayName: string;
    readonly publicKey: string;
    readonly sequence: number;
  },
  version: CanvasVersion,
): Promise<void> {
  const queued: ReplicaArtifactQueued = decodeQueued({
    queueId: nextUuid(),
    kind: "artifact-version",
    artifact: { canvasId: version.canvasId, hostId: writer.instanceId, projectName: "Launch" },
    parents: [],
    bundle: {
      octant: {
        format: "octant.artifact-bundle/1",
        canvasId: version.canvasId,
        versionId: version.versionId,
        sequence: version.sequence,
        title: version.definition.title,
        mode: "work",
        projectId: ids.studioProject,
        hostId: writer.instanceId,
        createdAt: NOW,
      },
      definition: version.definition,
    },
  });
  const entry = replicaArtifactEntryFor(
    queued,
    decodeOrigin({
      instanceId: writer.instanceId,
      displayName: writer.displayName,
      sequence: writer.sequence,
      publicKey: writer.publicKey,
    }),
  );
  const bytes = new TextEncoder().encode(encodeReplicaEntry(entry));
  const signed = await makeReplicaDeviceSigner(writer.keys, writer.instanceId).sign(bytes);
  if (signed.status !== "signed") throw new Error("signing refused");
  const path = `${writer.instanceId}/${String(writer.sequence)}`;
  files.set(`${path}.json`, bytes);
  files.set(`${path}.sig`, new TextEncoder().encode(signed.signature));
}

const STORES: ReadonlyArray<readonly [string, () => SharedStore]> = [
  ["a synced folder", () => ({ kind: "folder", folder: scratch(homedir()) })],
  ["an S3-compatible bucket", () => ({ kind: "s3", bucket: bucketFake(BUCKET) })],
];

describe.each(STORES)("artifact sync between two computers through %s", (_label, makeStore) => {
  it("shows a Canvas made on one computer on the other, keeps two heads, and carries a deletion", async () => {
    const shared = makeStore();
    const { studio, laptop } = await pair(shared);

    // A Canvas made on the Studio Mac shows up on the MacBook Air with the
    // Studio Mac's name and the Project it was filed under there.
    const v1 = canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship the preview first." });
    await studio.commit(v1);
    expect(studio.artifactProjection.state().outbox).toEqual([]);
    const pulled = expectKind(await laptop.sync.pull(), "pulled");
    expect(pulled.artifacts).toEqual([
      expect.objectContaining({ instanceId: studio.id(), outcome: "imported" }),
    ]);
    const imported = laptop.artifactProjection.state().artifact(ids.canvas);
    expect(imported?.versions.map((version) => version.writtenBy.displayName)).toEqual([
      "Studio Mac",
    ]);
    expect(imported?.versions[0]?.local).toBe(false);
    expect(imported?.originHostId).toBe(String(studio.id()));
    const listing = laptop.library.list({ tab: "all" }, { kind: "local-window" } as never);
    expect(listing.synced).toEqual([
      expect.objectContaining({
        canvasId: ids.canvas,
        computerName: "Studio Mac",
        projectName: "Launch",
        title: "Launch plan",
        headCount: 1,
      }),
    ]);
    // Imported, not bound: no local Canvas exists for it on the laptop.
    expect(laptop.canvases.has(String(ids.canvas))).toBe(false);

    // Both computers revise the same version. The laptop's revision stands in
    // for one made after a person opened the imported Canvas there.
    laptop.canvases.set(String(ids.canvas), [v1]);
    await studio.commit(
      canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Ship the preview on Monday." }),
    );
    await laptop.commit(
      canvasVersion({
        versionId: ids.v2b,
        sequence: 2,
        text: "Ship the preview after the beta.",
        projectId: ids.laptopProject,
      }),
    );
    await studio.sync.sync();
    await laptop.sync.sync();
    const twoHeads = [
      { kind: "version", versionId: ids.v2a },
      { kind: "version", versionId: ids.v2b },
    ];
    expect(headsOf(studio)).toEqual(twoHeads);
    expect(headsOf(laptop)).toEqual(twoHeads);
    // Each side records the other's revision as a second head, not a replacement.
    const concurrent = (host: Computer) =>
      eventsNamed(host, REPLICA_ARTIFACT_EVENT_NAMES.reconciled).map(
        (event) => (event.payload as { outcome: string }).outcome,
      );
    expect(concurrent(studio)).toEqual(["concurrent-head"]);
    expect(concurrent(laptop)).toEqual(["imported", "concurrent-head"]);

    // A deletion on the Studio Mac reaches the laptop as a tombstone over both
    // heads, and the laptop hides the artifact.
    await studio.sync.artifactDeleted(ids.canvas);
    const afterDelete = expectKind(await laptop.sync.pull(), "pulled");
    expect(afterDelete.artifacts).toEqual([
      expect.objectContaining({ instanceId: studio.id(), outcome: "tombstone" }),
    ]);
    const deleted = laptop.artifactProjection.state().artifact(ids.canvas);
    expect(deleted?.tombstones[0]?.parentVersionIds.toSorted()).toEqual([ids.v2a, ids.v2b].sort());
    expect(
      deleted === undefined ? false : replicaArtifactStanding(deleted).status === "deleted",
    ).toBe(true);
    // Its versions stay in the history; nothing was overwritten.
    expect(deleted?.versions.map((version) => String(version.versionId)).sort()).toEqual(
      [ids.v1, ids.v2a, ids.v2b].sort(),
    );
  });
});

describe("artifact sync", () => {
  it("previews existing versions without contacting the store and publishes only the person's reviewed selection", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    const first = canvasVersion({
      versionId: ids.v1,
      sequence: 1,
      text: "First historical version",
    });
    const second = canvasVersion({
      versionId: ids.v2a,
      sequence: 2,
      text: "Second historical version",
    });
    studio.canvases.set(String(ids.canvas), [first, second]);
    const slotsBefore = memory.files.size;
    const preview = studio.sync.publicationPreview(ids.canvas);
    expect(preview?.versions.map((version) => version.status)).toEqual(["eligible", "eligible"]);
    expect(memory.files.size).toBe(slotsBefore);
    if (preview === undefined) throw new Error("Missing reviewed publication preview");
    expect(
      studio.sync.startBackfill({
        canvasId: ids.canvas,
        backfillId: nextUuid(),
        previewToken: preview.previewToken,
        versionIds: [second.versionId],
      }),
    ).toEqual({ status: "accepted" });
    await studio.sync.drain();
    await laptop.sync.pull();
    expect(
      laptop.artifactProjection
        .state()
        .artifact(ids.canvas)
        ?.versions.map((version) => String(version.versionId)),
    ).toEqual([ids.v2a]);
  });

  it("keeps a stopped historical publication stopped after restart and resumes without duplicate entries", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    const versions = [
      canvasVersion({ versionId: ids.v1, sequence: 1, text: "Historical first" }),
      canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Historical second" }),
    ];
    studio.canvases.set(String(ids.canvas), versions);
    memory.state.offline = true;
    const preview = studio.sync.publicationPreview(ids.canvas);
    if (preview === undefined) throw new Error("Missing preview");
    const request = {
      canvasId: ids.canvas,
      backfillId: nextUuid(),
      previewToken: preview.previewToken,
      versionIds: versions.map((version) => version.versionId),
    };
    expect(studio.sync.startBackfill(request)).toEqual({ status: "accepted" });
    await studio.sync.drain();
    expect(studio.sync.controlBackfill(ids.canvas, request.backfillId, false)).toBe(true);
    const restarted = computer(studio.name, shared, { disk: studio.disk });
    restarted.canvases.set(String(ids.canvas), versions);
    memory.state.offline = false;
    await restarted.sync.drain();
    expect(restarted.sync.publicationPreview(ids.canvas)?.backfill).toMatchObject({
      state: "stopped",
      done: 0,
      total: 2,
    });
    expect(restarted.sync.controlBackfill(ids.canvas, request.backfillId, true)).toBe(true);
    await restarted.sync.drain();
    expect(restarted.sync.startBackfill(request)).toEqual({ status: "accepted" });
    await restarted.sync.drain();
    await laptop.sync.pull();
    expect(laptop.artifactProjection.state().artifact(ids.canvas)?.versions).toHaveLength(2);
    expect(restarted.sync.publicationPreview(ids.canvas)?.backfill).toMatchObject({
      state: "finished",
      done: 2,
    });
    expect(eventsNamed(restarted, REPLICA_ARTIFACT_EVENT_NAMES.backfillQueued)).toHaveLength(2);
  });

  it("refuses a changed preview and excludes content that cannot safely leave this computer", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio } = await pair(shared);
    const first = canvasVersion({ versionId: ids.v1, sequence: 1, text: "Historical first" });
    studio.canvases.set(String(ids.canvas), [first]);
    const preview = studio.sync.publicationPreview(ids.canvas);
    if (preview === undefined) throw new Error("Missing preview");
    const unsafe = canvasVersion({
      versionId: ids.v2a,
      sequence: 2,
      text: "/Users/person/private/account.txt",
    });
    studio.canvases.set(String(ids.canvas), [first, unsafe]);
    const before = memory.files.size;
    expect(
      studio.sync.startBackfill({
        canvasId: ids.canvas,
        backfillId: nextUuid(),
        previewToken: preview.previewToken,
        versionIds: [first.versionId],
      }),
    ).toMatchObject({ status: "refused", reason: "stale-preview" });
    expect(studio.sync.publicationPreview(ids.canvas)?.versions[1]).toMatchObject({
      status: "excluded",
    });
    expect(memory.files.size).toBe(before);
    expect(studio.artifactProjection.state().outbox).toHaveLength(0);
  });

  it("publishes a deliberate deletion without erasing local history and refuses to resume older publication", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    await studio.commit(
      canvasVersion({ versionId: ids.v1, sequence: 1, text: "Current published artifact" }),
    );
    const historical = canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Only queued here" });
    studio.canvases.set(String(ids.canvas), [
      ...(studio.canvases.get(String(ids.canvas)) ?? []),
      historical,
    ]);
    memory.state.offline = true;
    const preview = studio.sync.publicationPreview(ids.canvas);
    if (preview === undefined) throw new Error("Missing preview");
    const batchId = nextUuid();
    expect(
      studio.sync.startBackfill({
        canvasId: ids.canvas,
        backfillId: batchId,
        previewToken: preview.previewToken,
        versionIds: [historical.versionId],
      }),
    ).toEqual({ status: "accepted" });
    await studio.sync.drain();
    const deletion = studio.sync.publicationPreview(ids.canvas);
    if (deletion === undefined) throw new Error("Missing deletion preview");
    expect(studio.sync.deleteSynced(ids.canvas, preview.previewToken)).toMatchObject({
      status: "refused",
      reason: "stale-preview",
    });
    expect(studio.sync.deleteSynced(ids.canvas, deletion.previewToken)).toEqual({
      status: "accepted",
    });
    memory.state.offline = false;
    await studio.sync.drain();
    await laptop.sync.pull();
    const synced = laptop.artifactProjection.state().artifact(ids.canvas);
    expect(
      synced === undefined ? false : replicaArtifactStanding(synced).status === "deleted",
    ).toBe(true);
    expect(studio.canvases.get(String(ids.canvas))).toHaveLength(2);
    expect(studio.sync.controlBackfill(ids.canvas, batchId, true)).toBe(false);
  });

  it("keeps consecutive historical versions in one history across separate publication requests", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    const versions = [
      canvasVersion({ versionId: ids.v1, sequence: 1, text: "First historical version" }),
      canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Second historical version" }),
    ];
    studio.canvases.set(String(ids.canvas), versions);
    for (const version of versions) {
      const preview = studio.sync.publicationPreview(ids.canvas);
      if (preview === undefined) throw new Error("Missing preview");
      expect(
        studio.sync.startBackfill({
          canvasId: ids.canvas,
          backfillId: nextUuid(),
          previewToken: preview.previewToken,
          versionIds: [version.versionId],
        }),
      ).toEqual({ status: "accepted" });
      await studio.sync.drain();
    }
    await laptop.sync.pull();
    const artifact = laptop.artifactProjection.state().artifact(ids.canvas);
    if (artifact === undefined) throw new Error("Missing published history");
    expect(replicaArtifactHeads(artifact)).toEqual([
      { kind: "version", versionId: versions[1]?.versionId },
    ]);
  });

  it("keeps what is sent later in the history of a version that went before it", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    const [first, second, third] = [ids.v1, ids.v2a, ids.v2b].map((versionId, at) =>
      canvasVersion({ versionId, sequence: at + 1, text: `Version ${String(at + 1)}` }),
    ) as [CanvasVersion, CanvasVersion, CanvasVersion];
    // Sync was off until then.
    studio.canvases.set(String(ids.canvas), [first, second]);
    await studio.commit(third);
    const preview = studio.sync.publicationPreview(ids.canvas);
    if (preview === undefined) throw new Error("Missing preview");
    const request = {
      canvasId: ids.canvas,
      backfillId: nextUuid(),
      previewToken: preview.previewToken,
      versionIds: [first.versionId],
    };
    expect(studio.sync.startBackfill(request)).toEqual({ status: "accepted" });
    await studio.sync.drain();
    await laptop.sync.pull();
    const artifact = laptop.artifactProjection.state().artifact(ids.canvas);
    if (artifact === undefined) throw new Error("Missing published history");
    expect(artifact.versions).toHaveLength(2);
    expect(replicaArtifactHeads(artifact)).toEqual([
      { kind: "version", versionId: third.versionId },
    ]);
  });

  it("stops an already running publication when the next pull learns a deletion", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    await studio.commit(
      canvasVersion({ versionId: ids.v1, sequence: 1, text: "Shared initial version" }),
    );
    await laptop.sync.pull();
    const historical = canvasVersion({
      versionId: ids.v2a,
      sequence: 2,
      text: "Historical version waiting here",
    });
    studio.canvases.set(String(ids.canvas), [
      ...(studio.canvases.get(String(ids.canvas)) ?? []),
      historical,
    ]);
    memory.state.offline = true;
    const preview = studio.sync.publicationPreview(ids.canvas);
    if (preview === undefined) throw new Error("Missing preview");
    studio.sync.startBackfill({
      canvasId: ids.canvas,
      backfillId: nextUuid(),
      previewToken: preview.previewToken,
      versionIds: [historical.versionId],
    });
    await studio.sync.drain();
    memory.state.offline = false;
    const deletion = laptop.sync.publicationPreview(ids.canvas);
    if (deletion === undefined) throw new Error("Missing deletion preview");
    expect(laptop.sync.deleteSynced(ids.canvas, deletion.previewToken)).toEqual({
      status: "accepted",
    });
    await laptop.sync.drain();
    await studio.sync.sync();
    expect(studio.sync.publicationPreview(ids.canvas)?.backfill).toMatchObject({
      state: "stopped",
      done: 0,
    });
    expect(
      studio.artifactProjection
        .state()
        .artifact(ids.canvas)
        ?.versions.some((version) => String(version.versionId) === ids.v2a),
    ).toBe(false);
    studio.threads.push({ ...folderThread(ids.thread), projectId: ids.studioProject });
    expect(studio.sync.publicationPreview(ids.canvas)?.backfill?.restoreAvailable).toBe(true);
    expect(
      await studio.syncedArtifacts.execute({ kind: "restore", canvasId: ids.canvas }),
    ).toMatchObject({ kind: "artifact-synced-published", published: true });
    const batch = studio.sync.publicationPreview(ids.canvas)?.backfill;
    if (batch === undefined) throw new Error("Missing stopped batch");
    expect(studio.sync.controlBackfill(ids.canvas, batch.id, true)).toBe(true);
    await studio.sync.drain();
    expect(studio.sync.publicationPreview(ids.canvas)?.backfill).toMatchObject({
      state: "finished",
      done: 1,
    });
  });

  it("resumes a stopped historical publication after its explicit restore publishes and survives restart", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    studio.threads.push({ ...folderThread(ids.thread), projectId: ids.studioProject });
    await studio.commit(
      canvasVersion({ versionId: ids.v1, sequence: 1, text: "Shared first version" }),
    );
    const historical = canvasVersion({
      versionId: ids.v2a,
      sequence: 2,
      text: "Selected historical version",
    });
    studio.canvases.set(String(ids.canvas), [
      ...(studio.canvases.get(String(ids.canvas)) ?? []),
      historical,
    ]);
    memory.state.offline = true;
    const preview = studio.sync.publicationPreview(ids.canvas);
    if (preview === undefined) throw new Error("Missing preview");
    const batchId = nextUuid();
    studio.sync.startBackfill({
      canvasId: ids.canvas,
      backfillId: batchId,
      previewToken: preview.previewToken,
      versionIds: [historical.versionId],
    });
    await studio.sync.drain();
    const deletion = studio.sync.publicationPreview(ids.canvas);
    if (deletion === undefined) throw new Error("Missing deletion preview");
    studio.sync.deleteSynced(ids.canvas, deletion.previewToken);
    memory.state.offline = false;
    await studio.sync.drain();
    expect(studio.sync.controlBackfill(ids.canvas, batchId, true)).toBe(false);
    memory.state.offline = true;
    expect(
      await studio.syncedArtifacts.execute({ kind: "restore", canvasId: ids.canvas }),
    ).toMatchObject({ kind: "artifact-synced-published", published: false });
    expect(studio.sync.controlBackfill(ids.canvas, batchId, true)).toBe(false);
    const restarted = computer(studio.name, shared, { disk: studio.disk });
    restarted.canvases.set(String(ids.canvas), [
      ...(studio.canvases.get(String(ids.canvas)) ?? []),
    ]);
    expect(restarted.sync.controlBackfill(ids.canvas, batchId, true)).toBe(false);
    memory.state.offline = false;
    await restarted.sync.drain();
    expect(restarted.sync.controlBackfill(ids.canvas, batchId, true)).toBe(true);
    await restarted.sync.drain();
    await laptop.sync.pull();
    expect(restarted.sync.publicationPreview(ids.canvas)?.backfill).toMatchObject({
      state: "finished",
      done: 1,
    });
    const artifact = laptop.artifactProjection.state().artifact(ids.canvas);
    expect(
      artifact === undefined ? true : replicaArtifactStanding(artifact).status === "deleted",
    ).toBe(false);
  });

  it("rechecks current write authority before sending reviewed historical versions", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio } = await pair(shared);
    const version = canvasVersion({
      versionId: ids.v1,
      sequence: 1,
      text: "Reviewed historical version",
    });
    studio.canvases.set(String(ids.canvas), [version]);
    memory.state.offline = true;
    const preview = studio.sync.publicationPreview(ids.canvas);
    if (preview === undefined) throw new Error("Missing preview");
    studio.sync.startBackfill({
      canvasId: ids.canvas,
      backfillId: nextUuid(),
      previewToken: preview.previewToken,
      versionIds: [version.versionId],
    });
    await studio.sync.drain();
    const revoked = computer(studio.name, shared, {
      disk: studio.disk,
      publicationAllowed: () => false,
    });
    revoked.canvases.set(String(ids.canvas), [version]);
    memory.state.offline = false;
    const before = memory.files.size;
    await revoked.sync.drain();
    expect(memory.files.size).toBe(before);
    expect(revoked.sync.publicationPreview(ids.canvas)).toMatchObject({
      available: false,
      backfill: { state: "stopped", done: 0 },
    });
  });

  it("erases queued historical bundles during a local purge without publishing a deletion", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio } = await pair(shared);
    const version = canvasVersion({
      versionId: ids.v1,
      sequence: 1,
      text: "Private historical salary notes",
    });
    studio.canvases.set(String(ids.canvas), [version]);
    memory.state.offline = true;
    const preview = studio.sync.publicationPreview(ids.canvas);
    if (preview === undefined) throw new Error("Missing preview");
    studio.sync.startBackfill({
      canvasId: ids.canvas,
      backfillId: nextUuid(),
      previewToken: preview.previewToken,
      versionIds: [version.versionId],
    });
    await studio.sync.drain();
    expect(JSON.stringify(studio.events())).toContain("Private historical salary notes");
    erasePurgedProjectData({
      connection: studio.connection,
      projectId: ids.studioProject,
      canvasIds: [ids.canvas],
    });
    studio.artifactProjection.evict([ids.canvas]);
    const restarted = computer(studio.name, shared, { disk: studio.disk });
    expect(JSON.stringify(restarted.events())).not.toContain("Private historical salary notes");
    expect(restarted.artifactProjection.state().outbox).toHaveLength(0);
    expect(restarted.artifactProjection.state().backfills).toHaveLength(0);
    expect(studio.artifactProjection.state().backfills).toHaveLength(0);
  });

  it("sends nothing more of an artifact that was withdrawn, after a restart either, but what is made of it later", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    memory.state.offline = true;
    const first = canvasVersion({ versionId: ids.v1, sequence: 1, text: "Withdrawn first" });
    const second = canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Withdrawn second" });
    const other = canvasVersion({
      canvasId: ids.second,
      versionId: ids.v2b,
      sequence: 1,
      text: "Stays queued",
    });
    for (const version of [first, second, other]) await studio.commit(version);
    expect(studio.artifactProjection.state().queue).toHaveLength(3);

    const notes = ["90000000-0000-4000-8000-000000000001", "90000000-0000-4000-8000-000000000002"];
    studio.sync.withdraw(ids.canvas, notes);
    const queuedIn = (host: Computer) =>
      host.artifactProjection.state().queue.map(({ artifact }) => artifact.canvasId);
    expect(queuedIn(studio)).toEqual([ids.second]);
    const withdrawn = { canvasId: ids.canvas, versionId: ids.v2a, notes };
    expect(studio.artifactProjection.state().withdrawn(ids.canvas)).toEqual(withdrawn);
    expect(studio.artifactProjection.state().withdrawn(ids.second)).toBeUndefined();

    const restarted = computer(studio.name, shared, { disk: studio.disk });
    restarted.canvases.set(String(ids.canvas), [first, second]);
    expect(queuedIn(restarted)).toEqual([ids.second]);
    expect(restarted.artifactProjection.state().withdrawn(ids.canvas)).toEqual(withdrawn);
    memory.state.offline = false;
    await restarted.sync.drain();
    await laptop.sync.pull();
    expect(laptop.artifactProjection.state().artifact(ids.canvas)).toBeUndefined();
    expect(laptop.artifactProjection.state().artifact(ids.second)?.versions).toHaveLength(1);

    const later = canvasVersion({
      versionId: "20000000-0000-4000-8000-000000000003",
      sequence: 3,
      text: "Made after it was withdrawn",
    });
    await restarted.commit(later);
    await laptop.sync.pull();
    expect(
      laptop.artifactProjection
        .state()
        .artifact(ids.canvas)
        ?.versions.map(({ versionId }) => versionId),
    ).toEqual([later.versionId]);
  });

  it("names the version before the one it publishes, and once it was deleted some before that too", async () => {
    const { store } = memoryStore();
    const { studio, laptop } = await pair({
      kind: "direct",
      selection: () => ({ status: "selected", store }),
    });
    const id = (at: number) => `20000000-0000-4000-8000-0000000001${String(at).padStart(2, "0")}`;
    const change = (at: number) =>
      studio.commit(canvasVersion({ versionId: id(at), sequence: at, text: `Change ${at}` }));
    const named = () =>
      studio.artifactProjection
        .state()
        .artifact(ids.canvas)
        ?.versions.map(({ parentVersionIds }) => parentVersionIds);
    for (const at of [1, 2, 3]) await change(at);
    expect(named()).toEqual([[], [id(1)], [id(2)]]);

    studio.sync.withdraw(ids.canvas, []);
    for (let at = 4; at <= 18; at += 1) await change(at);
    expect(named()?.slice(3, 5)).toEqual([[3, 2, 1].map(id), [4, 3, 2, 1].map(id)]);
    const nearest = Array.from({ length: 15 }, (_, at) => id(17 - at));
    expect(named()?.at(-1)).toEqual([...nearest, id(1)]);
    await laptop.sync.pull();
    expect(laptop.artifactProjection.state().artifact(ids.canvas)?.versions).toHaveLength(18);
  });

  it.each([
    ["made in Plan", { planMode: true }, (at: number) => `Draft ${String(at)}`],
    ["that may not leave this computer", {}, () => "Logs are in /Users/me/Library/octant.log"],
  ] as const)("names the last version that went out too, past some %s", async (_, stays, text) => {
    const { store } = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store }),
    };
    const { studio, laptop } = await pair(shared);
    const { disk: saved, name } = studio;
    const id = (at: number) => `20000000-0000-4000-8000-0000000001${String(at).padStart(2, "0")}`;
    const all: CanvasVersion[] = [];
    const commits = async (on: Computer, at: number, says: string) => {
      const version = canvasVersion({ versionId: id(at), sequence: at, text: says });
      on.canvases.set(String(ids.canvas), [...all]);
      all.push(version);
      await on.commit(version);
    };
    const named = (at: number) =>
      studioNow.artifactProjection
        .state()
        .artifact(ids.canvas)
        ?.versions.find(({ versionId }) => versionId === id(at))?.parentVersionIds;
    let studioNow = studio;
    await commits(studioNow, 1, "One");
    for (const at of [2, 3]) {
      await commits(computer(name, shared, { disk: saved, ...stays }), at, text(at));
    }
    studioNow = computer(name, shared, { disk: saved });
    await commits(studioNow, 4, "Four");
    expect(named(4)).toEqual([3, 2, 1].map(id));

    for (let at = 5; at <= 24; at += 1) {
      await commits(computer(name, shared, { disk: saved, ...stays }), at, text(at));
    }
    studioNow = computer(name, shared, { disk: saved });
    await commits(studioNow, 25, "The last");
    const nearest = Array.from({ length: 15 }, (__, back) => id(24 - back));
    expect(named(25)).toEqual([...nearest, id(4)]);

    await laptop.sync.pull();
    const artifact = laptop.artifactProjection.state().artifact(ids.canvas);
    expect(artifact?.versions.map(({ versionId }) => versionId)).toEqual([1, 4, 25].map(id));
    expect(replicaArtifactHeads(artifact!)).toMatchObject([{ kind: "version", versionId: id(25) }]);
  });

  it("stops sending the history of an artifact that was withdrawn, until the person starts it again", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio } = await pair(shared);
    const versions = [
      canvasVersion({ versionId: ids.v1, sequence: 1, text: "Historical first" }),
      canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Historical second" }),
    ];
    studio.canvases.set(String(ids.canvas), versions);
    memory.state.offline = true;
    const preview = studio.sync.publicationPreview(ids.canvas);
    if (preview === undefined) throw new Error("Missing preview");
    const request = {
      canvasId: ids.canvas,
      backfillId: nextUuid(),
      previewToken: preview.previewToken,
      versionIds: versions.map((version) => version.versionId),
    };
    expect(studio.sync.startBackfill(request)).toEqual({ status: "accepted" });
    await studio.sync.drain();
    const before = memory.files.size;

    studio.sync.withdraw(ids.canvas, []);
    memory.state.offline = false;
    const restarted = computer(studio.name, shared, { disk: studio.disk });
    restarted.canvases.set(String(ids.canvas), versions);
    for (const host of [studio, restarted]) {
      await host.sync.drain();
      expect(host.sync.publicationPreview(ids.canvas)?.backfill).toMatchObject({
        state: "stopped",
        done: 0,
      });
      expect(host.artifactProjection.state().queue).toHaveLength(0);
    }
    expect(memory.files.size).toBe(before);
    expect(restarted.sync.controlBackfill(ids.canvas, request.backfillId, true)).toBe(true);
    await restarted.sync.drain();
    expect(memory.files.size).toBeGreaterThan(before);
  });

  it("forgets that an artifact was withdrawn when a person erases it for good", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio } = await pair(shared);
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Withdrawn" }));
    await studio.commit(
      canvasVersion({
        canvasId: ids.second,
        versionId: ids.v2a,
        sequence: 1,
        text: "Withdrawn too",
      }),
    );
    studio.sync.withdraw(ids.canvas, []);
    studio.sync.withdraw(ids.second, []);
    erasePurgedProjectData({
      connection: studio.connection,
      projectId: ids.studioProject,
      canvasIds: [ids.canvas],
    });
    studio.artifactProjection.evict([ids.canvas]);
    const restarted = computer(studio.name, shared, { disk: studio.disk });
    for (const host of [studio, restarted]) {
      expect(host.artifactProjection.state().withdrawn(ids.canvas)).toBeUndefined();
      expect(host.artifactProjection.state().withdrawn(ids.second)?.versionId).toBe(ids.v2a);
      expect(eventsNamed(host, REPLICA_ARTIFACT_EVENT_NAMES.withdrawn)).toHaveLength(1);
    }
  });

  it("rebuilds the same state after a restart in the middle of a pull", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    const observer = computer("Mac mini", shared);
    await observer.turnSyncOn();
    await joinThrough(observer, studio);
    for (const [index, canvasId] of [ids.canvas, ids.second, ids.third].entries()) {
      await studio.commit(
        canvasVersion({
          canvasId,
          versionId: `20000000-0000-4000-8000-00000000010${String(index)}`,
          sequence: 1,
          text: `Plan ${String(index)}`,
          title: `Plan ${String(index)}`,
        }),
      );
    }

    // The laptop stops right after it journals its second import.
    const stopping = computer(laptop.name, shared, {
      disk: laptop.disk,
      stopAfter: { eventName: REPLICA_ARTIFACT_EVENT_NAMES.reconciled, times: 2 },
    });
    await expect(stopping.sync.pull()).rejects.toThrow("The host stopped.");
    expect(eventsNamed(stopping, REPLICA_ARTIFACT_EVENT_NAMES.reconciled)).toHaveLength(2);

    // It starts again on the same journal and pulls again.
    const restarted = computer(laptop.name, shared, { disk: laptop.disk });
    const resumed = expectKind(await restarted.sync.pull(), "pulled");
    expect(resumed.artifacts).toHaveLength(1);
    expectKind(await observer.sync.pull(), "pulled");

    const summary = (host: Computer) =>
      host.artifactProjection
        .state()
        .artifacts.map((artifact) => ({
          canvasId: String(artifact.canvasId),
          versions: artifact.versions.map((version) => ({
            versionId: String(version.versionId),
            writtenBy: version.writtenBy,
          })),
          heads: replicaArtifactHeads(artifact),
        }))
        .sort((left, right) => left.canvasId.localeCompare(right.canvasId));
    // Same state as a computer whose pull was never interrupted.
    expect(summary(restarted)).toEqual(summary(observer));
    expect(eventsNamed(restarted, REPLICA_ARTIFACT_EVENT_NAMES.reconciled)).toHaveLength(3);
    // And replaying the journal from the start again gives the same state.
    const replayed = computer(laptop.name, shared, { disk: laptop.disk });
    expect(summary(replayed)).toEqual(summary(restarted));
    expect(replayed.membershipProjection.state().settledSlots).toEqual(
      restarted.membershipProjection.state().settledSlots,
    );
    // A further pull reads nothing it already settled.
    expect(expectKind(await replayed.sync.pull(), "pulled").artifacts).toEqual([]);
  });

  it("queues publishes durably while the store is unreachable and drains them in order", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio } = await pair(shared);
    memory.state.offline = true;

    const first = canvasVersion({ versionId: ids.v1, sequence: 1, text: "First" });
    const second = canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Second" });
    await studio.commit(first);
    await studio.commit(second);

    // The local versions stand; the failure is a receipt, once per reason.
    expect(studio.canvases.get(String(ids.canvas))).toEqual([first, second]);
    const outbox = studio.artifactProjection.state().outbox;
    expect(outbox.map((queued) => String(queued.bundle.octant.versionId))).toEqual([
      ids.v1,
      ids.v2a,
    ]);
    expect(outbox[0]?.lastFailure).toBe("not-connected");
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.publishFailed)).toEqual([
      {
        eventName: REPLICA_ARTIFACT_EVENT_NAMES.publishFailed,
        payload: { queueId: outbox[0]?.queueId, reason: "not-connected" },
      },
    ]);

    // The queue survives a restart, and drains oldest first once the store is back.
    const restarted = computer(studio.name, shared, { disk: studio.disk });
    expect(restarted.artifactProjection.state().outbox).toHaveLength(2);
    memory.state.offline = false;
    await restarted.sync.drain();
    expect(restarted.artifactProjection.state().outbox).toEqual([]);
    const published = eventsNamed(restarted, REPLICA_ARTIFACT_EVENT_NAMES.published).map(
      (event) => event.payload as { queueId: string; sequence: number },
    );
    expect(published.map((event) => event.queueId)).toEqual(outbox.map((queued) => queued.queueId));
    const [firstSlot, secondSlot] = published.map((event) => event.sequence);
    expect(firstSlot).toBeLessThan(secondSlot ?? 0);
    expect(
      memory.files.has(`${String(restarted.id())}/${String(firstSlot)}.json`) &&
        memory.files.has(`${String(restarted.id())}/${String(secondSlot)}.json`),
    ).toBe(true);
  });

  it("keeps the library after leaving, makes no store call, and leaves what it wrote counting elsewhere", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "From the studio" }));
    await laptop.sync.sync();
    await laptop.commit(
      canvasVersion({
        canvasId: ids.second,
        versionId: ids.v2a,
        sequence: 1,
        text: "From the laptop",
      }),
    );
    // A version that could not publish yet stays here, and is not carried out under the identity that left.
    memory.state.offline = true;
    await laptop.commit(
      canvasVersion({ canvasId: ids.second, versionId: ids.v2b, sequence: 2, text: "Unsent" }),
    );
    expect(laptop.artifactProjection.state().queue).toHaveLength(1);
    memory.state.offline = false;
    const library = laptop.artifactProjection.state().artifacts;
    const canvases = new Map(laptop.canvases);

    expect(await laptop.membership.execute({ kind: "leave" })).toMatchObject({
      kind: "left",
      toldStore: true,
    });
    expect(laptop.artifactProjection.state().artifacts).toEqual(library);
    expect(laptop.artifactProjection.state().queue).toEqual([]);
    expect(laptop.canvases).toEqual(canvases);

    const calls = memory.state.calls;
    await laptop.sync.sync();
    await laptop.commit(
      canvasVersion({
        canvasId: ids.second,
        versionId: ids.v1.replace(/1$/, "9"),
        sequence: 3,
        text: "After",
      }),
    );
    await laptop.sync.artifactDeleted(ids.second);
    await laptop.sync.drain();
    expect(await laptop.sync.pull()).toBeUndefined();
    expect(memory.state.calls).toBe(calls);
    expect(laptop.artifactProjection.state().queue).toEqual([]);

    // The studio still holds what the laptop wrote before it left, and shows it as left.
    await studio.sync.sync();
    expect(headsOf(studio, ids.second)).toEqual([{ kind: "version", versionId: ids.v2a }]);
    const laptopNode = studio.membershipProjection
      .state()
      .members.find((member) => member.displayName === laptop.name);
    expect(laptopNode).toMatchObject({ left: true });
  });

  it("cuts a revoked computer below a slot it left empty, so what it writes there later is refused", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    const local = laptop.membershipProjection.state().local;
    if (local === undefined) throw new Error("no identity");
    const writer = (sequence: number) => ({
      keys: laptop.disk.deviceKeys,
      instanceId: String(local.instanceId),
      displayName: local.displayName,
      publicKey: local.publicKey,
      sequence,
    });
    // The laptop's key writes at 4 and leaves 3 empty.
    await writeArtifactEntry(
      memory.files,
      writer(4),
      canvasVersion({ canvasId: ids.second, versionId: ids.v2a, sequence: 1, text: "Above" }),
    );
    const revoked = expectKind(
      await studio.membership.execute({ kind: "revoke", subject: local.instanceId }),
      "revoked",
    );
    expect(revoked.entry.cut).toBe(2);

    // Written into the empty slot after the revocation: past the cut.
    await writeArtifactEntry(
      memory.files,
      writer(3),
      canvasVersion({ canvasId: ids.third, versionId: ids.v2b, sequence: 1, text: "Filled in" }),
    );
    const pulled = expectKind(await studio.sync.pull(), "pulled");
    expect(pulled.refused).toContainEqual({
      instanceId: local.instanceId,
      sequence: 3,
      reason: "revoked-instance",
    });
    expect(studio.artifactProjection.state().artifact(ids.third)).toBeUndefined();
    expect(studio.artifactProjection.state().artifact(ids.second)).toBeUndefined();
  });

  it("refuses what a revoked key writes below the cut into a slot the revocation did not keep, and keeps the slot after it", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    const local = laptop.membershipProjection.state().local;
    if (local === undefined) throw new Error("no identity");
    const writer = (sequence: number) => ({
      keys: laptop.disk.deviceKeys,
      instanceId: String(local.instanceId),
      displayName: local.displayName,
      publicKey: local.publicKey,
      sequence,
    });
    // The laptop's slot 3 holds a file that is not its entry, and its key
    // writes on at 4, so the store lists an unbroken run up to 4.
    const slot3 = `${String(local.instanceId)}/3.json`;
    memory.files.set(slot3, new TextEncoder().encode("{}\n"));
    await writeArtifactEntry(
      memory.files,
      writer(4),
      canvasVersion({ canvasId: ids.second, versionId: ids.v2a, sequence: 1, text: "Kept" }),
    );
    const revoked = expectKind(
      await studio.membership.execute({ kind: "revoke", subject: local.instanceId }),
      "revoked",
    );
    expect(revoked.entry.cut).toBe(4);
    expect(revoked.entry.kept?.runs).toEqual([
      { from: 1, to: 2 },
      { from: 4, to: 4 },
    ]);

    // Someone with the laptop's key and write access replaces slot 3.
    memory.files.delete(slot3);
    await writeArtifactEntry(
      memory.files,
      writer(3),
      canvasVersion({ canvasId: ids.third, versionId: ids.v2b, sequence: 1, text: "Filled in" }),
    );
    const pulled = expectKind(await studio.sync.pull(), "pulled");
    expect(pulled.refused).toContainEqual({
      instanceId: local.instanceId,
      sequence: 3,
      reason: "revoked-instance",
    });
    expect(studio.artifactProjection.state().artifact(ids.third)).toBeUndefined();
    expect(studio.artifactProjection.state().artifact(ids.second)).toBeDefined();
  });

  it("journals a refused pull once and holds no content from it", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { laptop } = await pair(shared);
    // A computer nobody admitted signs an artifact entry with its own key.
    const strangerKeys = memoryCredentials();
    const stranger = await createReplicaDeviceKey(strangerKeys);
    await writeArtifactEntry(
      memory.files,
      { keys: strangerKeys, ...stranger, displayName: "Stranger", sequence: 1 },
      canvasVersion({ versionId: ids.v1, sequence: 1, text: "Hello" }),
    );

    const firstPull = expectKind(await laptop.sync.pull(), "pulled");
    const secondPull = expectKind(await laptop.sync.pull(), "pulled");
    for (const pulled of [firstPull, secondPull]) {
      expect(pulled.refused).toContainEqual({
        instanceId: stranger.instanceId,
        sequence: 1,
        reason: "unknown-instance",
      });
    }
    expect(eventsNamed(laptop, REPLICA_ARTIFACT_EVENT_NAMES.reconciled)).toEqual([
      {
        eventName: REPLICA_ARTIFACT_EVENT_NAMES.reconciled,
        payload: {
          instanceId: stranger.instanceId,
          sequence: 1,
          outcome: "refused",
          reason: "unknown-instance",
        },
      },
    ]);
    expect(laptop.artifactProjection.state().artifacts).toEqual([]);
  });

  it("refuses to publish or import an artifact whose text carries a secret or a path", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    const leaking = canvasVersion({
      versionId: ids.v1,
      sequence: 1,
      text: "Logs are in /Users/henrik/Library/Logs/octant.log",
    });
    const files = memory.files.size;
    await studio.commit(leaking);
    expect(memory.files.size).toBe(files);
    expect(studio.artifactProjection.state().outbox).toEqual([]);
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.publishRefused)).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({ reason: "unsafe-content", versionId: ids.v1 }),
      }),
    ]);

    // A member's copy that reached the store some other way is refused on import.
    const state = studio.membershipProjection.state();
    const local = state.local;
    if (local === undefined) throw new Error("no identity");
    const sequence = state.localSequence + 1;
    await writeArtifactEntry(
      memory.files,
      {
        keys: studio.disk.deviceKeys,
        instanceId: String(local.instanceId),
        displayName: local.displayName,
        publicKey: local.publicKey,
        sequence,
      },
      leaking,
    );
    const pulled = expectKind(await laptop.sync.pull(), "pulled");
    expect(pulled.refused).toContainEqual({
      instanceId: local.instanceId,
      sequence,
      reason: "unsafe-content",
    });
    expect(laptop.artifactProjection.state().artifacts).toEqual([]);
    // The slot is settled: the next pull does not read it again.
    expect(laptop.membershipProjection.state().holds(local.instanceId, sequence)).toBe(true);
  });

  it("finds an entry too long for the journal unreadable, and applies what follows it", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    const state = studio.membershipProjection.state();
    const local = state.local;
    if (local === undefined) throw new Error("no identity");
    const first = state.localSequence + 1;
    const writer = (sequence: number) => ({
      keys: studio.disk.deviceKeys,
      instanceId: String(local.instanceId),
      displayName: local.displayName,
      publicKey: local.publicKey,
      sequence,
    });
    // A member's key writing around the bundle bound its own host keeps: a
    // table inside every bound of the Canvas contract, with one cell sized so
    // that the entry's text is a given number of code units.
    const write = async (input: {
      readonly canvasId: CanvasId;
      readonly versionId: string;
      readonly sequence: number;
      readonly length: number;
    }) => {
      const key = `${String(local.instanceId)}/${String(input.sequence)}.json`;
      // The bound counts code units, so the file is measured as text.
      const units = (bytes: Uint8Array | undefined) =>
        new TextDecoder().decode(bytes ?? new Uint8Array()).length;
      const measured = new Map<string, Uint8Array>();
      await writeArtifactEntry(
        measured,
        writer(input.sequence),
        tableVersion({ ...input, lastCell: 1 }),
      );
      const spare = input.length - units(measured.get(key));
      await writeArtifactEntry(
        memory.files,
        writer(input.sequence),
        tableVersion({ ...input, lastCell: 1 + spare }),
      );
      expect(units(memory.files.get(key))).toBe(input.length);
      // A reader that counted bytes would find the entry at the bound too long.
      expect(memory.files.get(key)?.byteLength).toBe(input.length + 1);
    };
    await write({
      canvasId: ids.canvas,
      versionId: ids.v1,
      sequence: first,
      length: KEPT_ENTRY_TEXT_BOUND,
    });
    await write({
      canvasId: ids.second,
      versionId: ids.v2a,
      sequence: first + 1,
      length: KEPT_ENTRY_TEXT_BOUND + 1,
    });
    await writeArtifactEntry(
      memory.files,
      writer(first + 2),
      canvasVersion({ canvasId: ids.third, versionId: ids.v2b, sequence: 1, text: "After" }),
    );

    const tooLong = { instanceId: local.instanceId, sequence: first + 1, reason: "unreadable" };
    const firstPull = expectKind(await laptop.sync.pull(), "pulled");
    const secondPull = expectKind(await laptop.sync.pull(), "pulled");
    expect(firstPull.refused).toEqual([tooLong]);
    expect(secondPull.refused).toEqual([tooLong]);
    // The entry at the bound is kept, and the one after the long entry does
    // not wait for it: its slot is settled, and read again on every pull.
    expect(laptop.artifactProjection.state().artifact(ids.canvas)).toBeDefined();
    expect(laptop.artifactProjection.state().artifact(ids.second)).toBeUndefined();
    expect(laptop.artifactProjection.state().artifact(ids.third)).toBeDefined();
    expect(laptop.membershipProjection.state().holds(local.instanceId, first + 1)).toBe(false);
    expect(
      eventsNamed(laptop, REPLICA_MEMBERSHIP_EVENT_NAMES.entryUnreadable).map(
        (event) => event.payload,
      ),
    ).toEqual([tooLong]);
  });

  it("makes no store call in Plan mode", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio } = await pair(shared);
    const planning = computer(studio.name, shared, { disk: studio.disk, planMode: true });
    const calls = memory.state.calls;
    await planning.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Draft" }));
    await planning.sync.artifactDeleted(ids.canvas);
    expect(memory.state.calls).toBe(calls);
    expect(eventsNamed(planning, REPLICA_ARTIFACT_EVENT_NAMES.queued)).toEqual([]);
  });

  it("makes no store call and queues nothing with sync off", async () => {
    const bucket = bucketFake(BUCKET);
    const shared: SharedStore = { kind: "s3", bucket };
    const { studio } = await pair(shared);
    await studio.settings.setSync({
      syncOn: false,
      expectedVersion: studio.settings.settings().version,
    });
    const requests = bucket.requests.length;

    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Offline" }));
    await studio.sync.artifactDeleted(ids.canvas);
    await studio.sync.sync();
    const stop = studio.sync.start(60_000, {
      setInterval: () => undefined,
      clearInterval: () => undefined,
    });
    stop();
    await studio.sync.drain();

    expect(bucket.requests.length).toBe(requests);
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.queued)).toEqual([]);
    expect(eventsNamed(studio, "replica.command-refused@2")).toEqual([]);
  });

  it("erases its replica copies when a person erases the Canvas, without importing it again", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    await studio.commit(
      canvasVersion({ versionId: ids.v1, sequence: 1, text: "Quarterly salary bands" }),
    );
    expectKind(await laptop.sync.pull(), "pulled");
    const studioSequence = studio.membershipProjection.state().localSequence;

    for (const host of [studio, laptop]) {
      erasePurgedProjectData({
        connection: host.connection,
        projectId: ids.studioProject,
        canvasIds: [ids.canvas],
      });
      host.artifactProjection.evict([ids.canvas]);
      expect(host.artifactProjection.state().artifact(ids.canvas)).toBeUndefined();
    }

    const restartedStudio = computer(studio.name, shared, { disk: studio.disk });
    const restartedLaptop = computer(laptop.name, shared, { disk: laptop.disk });
    for (const host of [restartedStudio, restartedLaptop]) {
      expect(JSON.stringify(host.events())).not.toContain("Quarterly salary bands");
      expect(host.artifactProjection.state().artifact(ids.canvas)).toBeUndefined();
    }
    // The studio keeps its place in its own sequence; the laptop keeps the
    // slot settled, so a pull does not bring the erased content back.
    expect(restartedStudio.membershipProjection.state().localSequence).toBe(studioSequence);
    expect(expectKind(await restartedLaptop.sync.pull(), "pulled").artifacts).toEqual([]);
    expect(restartedLaptop.artifactProjection.state().artifact(ids.canvas)).toBeUndefined();
  });

  it("knows an erased file of a library by its digest, which settles nothing in its slot", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    const instanceId = laptop.id();
    const [erased, another] = ["a".repeat(64), "b".repeat(64)] as [string, string];
    createReplicaMembershipJournal({
      journal: studio.journal,
      uuid: nextUuid,
      clock: () => NOW,
      actor: { kind: "local-user", actorId: "77777777-7777-4777-8777-777777777777" },
    }).append({
      eventName: REPLICA_ARTIFACT_EVENT_NAMES.changeErased,
      payload: { instanceId, sequence: 7, digest: erased },
    });
    studio.artifactProjection.evict([ids.canvas]);
    const restarted = computer(studio.name, shared, { disk: studio.disk });
    for (const host of [studio, restarted]) {
      const { isErased } = host.artifactProjection.state();
      expect(isErased(instanceId, 7, erased)).toBe(true);
      expect(isErased(instanceId, 7, another)).toBe(false);
      expect(isErased(instanceId, 8, erased)).toBe(false);
      expect(host.membershipProjection.state().holds(instanceId, 7)).toBe(false);
    }
    restarted.artifactProjection.reset(restarted.connection);
    expect(restarted.artifactProjection.state().isErased(instanceId, 7, erased)).toBe(false);
  });
});

/** A thread on one computer, compatible with a Work artifact unless told otherwise. */
function folderThread(
  threadId: string,
  facts: Partial<SyncedArtifactThread["facts"]> = {},
): SyncedArtifactThread {
  return {
    threadId,
    title: "Launch review",
    updatedAt: NOW,
    projectId: ids.laptopProject,
    projectName: "Field notes",
    facts: {
      mode: "work",
      active: true,
      projectActive: true,
      readOnly: false,
      workspaceResolved: true,
      ...facts,
    },
  };
}

function queuedParents(host: Computer): ReadonlyArray<ReadonlyArray<string>> {
  return eventsNamed(host, REPLICA_ARTIFACT_EVENT_NAMES.queued).map((event) =>
    (event.payload as { parents: { versionId: string }[] }).parents.map((parent) =>
      String(parent.versionId),
    ),
  );
}

describe("synced artifacts in the library", () => {
  const laptopThread = "40000000-0000-4000-8000-0000000000aa";

  it("opens a synced artifact only in a compatible thread, as external content, and never republishes it", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." }));
    await laptop.sync.pull();

    // Nothing on the laptop can take a Work artifact: an archived folder thread
    // and a checkout thread in Plan mode. The refusal says so, and nothing binds.
    laptop.threads.push(
      folderThread("40000000-0000-4000-8000-0000000000a1", { active: false }),
      folderThread("40000000-0000-4000-8000-0000000000a2", { mode: "code", readOnly: true }),
    );
    const detail = await laptop.syncedArtifacts.execute({ kind: "detail", canvasId: ids.canvas });
    expect(detail).toMatchObject({
      kind: "artifact-synced-detail",
      status: "current",
      openHere: false,
      threads: [],
      versions: [expect.objectContaining({ computerName: "Studio Mac", thisComputer: false })],
    });
    expect(
      await laptop.syncedArtifacts.execute({
        kind: "open",
        canvasId: ids.canvas,
        threadId: "40000000-0000-4000-8000-0000000000a1",
      }),
    ).toMatchObject({ kind: "artifact-synced-refused", reason: "no-compatible-thread" });
    expect(laptop.canvases.has(String(ids.canvas))).toBe(false);
    expect(laptop.ingested).toEqual([]);

    // With a compatible thread, a thread of the wrong mode is still refused.
    laptop.threads.push(folderThread(laptopThread));
    expect(
      await laptop.syncedArtifacts.execute({
        kind: "open",
        canvasId: ids.canvas,
        threadId: "40000000-0000-4000-8000-0000000000a2",
      }),
    ).toMatchObject({ kind: "artifact-synced-refused", reason: "incompatible-thread" });

    // Opened in the compatible thread: recorded as external content on that
    // thread first, then bound there under the id it has everywhere.
    expect(
      await laptop.syncedArtifacts.execute({
        kind: "open",
        canvasId: ids.canvas,
        threadId: laptopThread,
      }),
    ).toMatchObject({ kind: "artifact-synced-opened" });
    expect(laptop.ingested).toEqual([
      {
        threadId: laptopThread,
        contentReference: `replica-artifact:${ids.canvas}:${ids.v1}`,
        sourceLabel: "Synced from Studio Mac",
      },
    ]);
    const bound = laptop.canvases.get(String(ids.canvas));
    expect(bound?.map((version) => String(version.versionId))).toEqual([ids.v1]);
    expect(String(bound?.[0]?.definition.provenance.threadId)).toBe(laptopThread);
    expect(String(bound?.[0]?.definition.provenance.projectId)).toBe(ids.laptopProject);
    // The Studio Mac's version is already in the store; the laptop queues nothing.
    expect(eventsNamed(laptop, REPLICA_ARTIFACT_EVENT_NAMES.queued)).toEqual([]);
    expect(
      await laptop.syncedArtifacts.execute({
        kind: "open",
        canvasId: ids.canvas,
        threadId: laptopThread,
      }),
    ).toMatchObject({ kind: "artifact-synced-refused", reason: "already-open-here" });
  });

  it("keeps one of two versions by publishing a version that resolves both on every computer", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    const v1 = canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." });
    await studio.commit(v1);
    await laptop.sync.pull();
    laptop.threads.push(folderThread(laptopThread));
    await laptop.syncedArtifacts.execute({
      kind: "open",
      canvasId: ids.canvas,
      threadId: laptopThread,
    });

    // Both computers revise v1.
    await studio.commit(canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Ship Monday." }));
    const laptopV1 = laptop.canvases.get(String(ids.canvas))?.[0];
    if (laptopV1 === undefined) throw new Error("not bound");
    await laptop.commit(
      decodeCanvasVersion({
        ...laptopV1,
        versionId: ids.v2b,
        sequence: 2,
        definition: {
          ...laptopV1.definition,
          blocks: [
            { blockId: "t1", schemaVersion: 1, kind: "rich-text", text: "Ship after beta." },
          ],
        },
      }),
    );
    await studio.sync.sync();
    await laptop.sync.sync();

    const detail = await laptop.syncedArtifacts.execute({ kind: "detail", canvasId: ids.canvas });
    if (detail.kind !== "artifact-synced-detail") throw new Error(JSON.stringify(detail));
    expect(detail.status).toBe("two-versions");
    expect(
      detail.versions
        .filter((version) => version.candidate)
        .map((version) => [String(version.versionId), version.computerName, version.thisComputer])
        .sort(),
    ).toEqual(
      [
        [ids.v2a, "Studio Mac", false],
        [ids.v2b, "MacBook Air", true],
      ].sort(),
    );
    expect(detail.versions.every((version) => version.computerName !== "")).toBe(true);
    // Each candidate carries a preview, so the two can be compared side by side.
    expect(
      detail.versions.filter((version) => version.candidate && version.preview !== undefined),
    ).toHaveLength(2);

    expect(
      await laptop.syncedArtifacts.execute({
        kind: "keep",
        canvasId: ids.canvas,
        versionId: ids.v1 as never,
      }),
    ).toMatchObject({ reason: "unknown-version" });
    const kept = await laptop.syncedArtifacts.execute({
      kind: "keep",
      canvasId: ids.canvas,
      versionId: ids.v2a as never,
    });
    expect(kept).toMatchObject({ kind: "artifact-synced-published", published: true });
    // The kept version takes the Studio Mac's content and names both as parents.
    const laptopHead = laptop.canvases.get(String(ids.canvas))?.at(-1);
    expect(laptopHead?.definition.blocks).toEqual(
      v1.definition.blocks.map(() => expect.anything()),
    );
    expect((laptopHead?.definition.blocks[0] as { text: string } | undefined)?.text).toBe(
      "Ship Monday.",
    );
    expect(queuedParents(laptop).at(-1)).toEqual([ids.v2a, ids.v2b].sort());
    expect(
      await laptop.syncedArtifacts.execute({ kind: "detail", canvasId: ids.canvas }),
    ).toMatchObject({ status: "current" });

    // The Studio Mac takes the resolving version in on its next pull, on top
    // of the version it had: nothing left to choose there either. Not while
    // its thread is archived: nothing is recorded on a thread that cannot
    // take it.
    await studio.sync.sync();
    studio.threads.push({
      ...folderThread(ids.thread, { active: false }),
      projectId: ids.studioProject,
    });
    expect(studio.syncedArtifacts.catchUp()).toBe(0);
    expect(studio.ingested).toEqual([]);
    studio.threads.splice(0, 1, { ...folderThread(ids.thread), projectId: ids.studioProject });
    expect(headsOf(studio)).toEqual([{ kind: "version", versionId: laptopHead?.versionId }]);
    studio.syncedArtifacts.catchUp();
    expect(String(studio.canvases.get(String(ids.canvas))?.at(-1)?.versionId)).toBe(
      String(laptopHead?.versionId),
    );
    expect(
      await studio.syncedArtifacts.execute({ kind: "detail", canvasId: ids.canvas }),
    ).toMatchObject({ status: "current" });
  });

  it("merges two versions into a new one through the revise path, naming both as parents", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    const observer = computer("Mac mini", shared);
    await observer.turnSyncOn();
    await joinThrough(observer, studio);
    // Two computers revise one version; the laptop holds neither open.
    const v1 = canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." });
    await studio.commit(v1);
    await observer.sync.pull();
    observer.canvases.set(String(ids.canvas), [v1]);
    await studio.commit(canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Ship Monday." }));
    await observer.commit(
      canvasVersion({ versionId: ids.v2b, sequence: 2, text: "Ship after beta." }),
    );
    await observer.sync.sync();
    await laptop.sync.pull();

    // Merge needs a thread when it is not open here.
    expect(
      await laptop.syncedArtifacts.execute({ kind: "merge", canvasId: ids.canvas }),
    ).toMatchObject({ reason: "no-compatible-thread" });
    laptop.threads.push(folderThread(laptopThread));
    expect(
      await laptop.syncedArtifacts.execute({ kind: "merge", canvasId: ids.canvas }),
    ).toMatchObject({ reason: "thread-required" });

    const merged = await laptop.syncedArtifacts.execute({
      kind: "merge",
      canvasId: ids.canvas,
      threadId: laptopThread,
    });
    expect(merged).toMatchObject({ kind: "artifact-synced-opened" });
    const history = laptop.canvases.get(String(ids.canvas)) ?? [];
    // Bound at one of the two, then a revision carrying both sides.
    expect(history).toHaveLength(2);
    expect(
      history[1]?.definition.blocks.map((block) => (block as { text: string }).text).sort(),
    ).toEqual(["Ship Monday.", "Ship after beta."].sort());
    expect(queuedParents(laptop)).toEqual([[ids.v2a, ids.v2b].sort()]);
    expect(laptop.ingested.map((record) => record.contentReference).sort()).toEqual(
      [
        `replica-artifact:${ids.canvas}:${ids.v2a}`,
        `replica-artifact:${ids.canvas}:${ids.v2b}`,
      ].sort(),
    );
    expect(
      await laptop.syncedArtifacts.execute({ kind: "detail", canvasId: ids.canvas }),
    ).toMatchObject({ status: "current", openHere: true });
  });

  it("restores an artifact deleted elsewhere by publishing a version over the deletion", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." }));
    await studio.sync.artifactDeleted(ids.canvas);
    await laptop.sync.pull();

    const listing = laptop.library.list({ tab: "all" }, { kind: "local-window" } as never);
    expect(listing.synced).toEqual([
      expect.objectContaining({ status: "deleted", deletedOn: "Studio Mac", title: "Launch plan" }),
    ]);
    expect(
      await laptop.syncedArtifacts.execute({
        kind: "keep",
        canvasId: ids.canvas,
        versionId: ids.v1 as never,
      }),
    ).toMatchObject({ reason: "not-two-versions" });

    const restored = await laptop.syncedArtifacts.execute({
      kind: "restore",
      canvasId: ids.canvas,
    });
    expect(restored).toMatchObject({ kind: "artifact-synced-published", published: true });
    expect(queuedParents(laptop)).toEqual([[ids.v1]]);
    // It never was in the thread that the deleted one was made in.
    const { versions = [] } = laptop.artifactProjection.state().artifact(ids.canvas) ?? {};
    const threads = versions.map(({ bundle }) => bundle.definition.provenance.threadId);
    expect(threads).toHaveLength(2);
    expect(new Set(threads).size).toBe(2);
    // Restored here without opening it in a thread, and on the Studio Mac
    // once it pulls; the deletion stays in the history.
    expect(laptop.library.list({ tab: "all" }, { kind: "local-window" } as never).synced).toEqual([
      expect.objectContaining({ status: "current", computerName: "MacBook Air" }),
    ]);
    expect(laptop.canvases.has(String(ids.canvas))).toBe(false);
    await studio.sync.pull();
    expect(headsOf(studio).map((head) => head.kind)).toEqual(["version", "tombstone"]);
    expect(
      await laptop.syncedArtifacts.execute({ kind: "restore", canvasId: ids.canvas }),
    ).toMatchObject({ reason: "not-deleted" });
  });

  it("sends a restored version once, also where it is opened in a thread before it could go", async () => {
    const memory = memoryStore();
    const { studio, laptop } = await pair({
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    });
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." }));
    await studio.sync.artifactDeleted(ids.canvas);
    await laptop.sync.pull();
    memory.state.offline = true;
    expect(
      await laptop.syncedArtifacts.execute({ kind: "restore", canvasId: ids.canvas }),
    ).toMatchObject({ kind: "artifact-synced-published", published: false });
    laptop.threads.push(folderThread(laptopThread));
    expect(
      await laptop.syncedArtifacts.execute({
        kind: "open",
        canvasId: ids.canvas,
        threadId: laptopThread,
      }),
    ).toMatchObject({ kind: "artifact-synced-opened" });
    memory.state.offline = false;
    await laptop.sync.drain();
    expect(queuedParents(laptop)).toEqual([[ids.v1]]);
    await studio.sync.pull();
    expect(headsOf(studio).map((head) => head.kind)).toEqual(["version", "tombstone"]);
  });

  it("resolves and deletes more versions beside each other than one entry has room for", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." }));
    for (let at = 1; at <= 20; at += 1) {
      const versionId = numbered("2", 1, at);
      await studio.commit(canvasVersion({ versionId, sequence: 2, text: `Ship on day ${at}.` }));
    }
    await laptop.sync.pull();
    const standing = (host: Computer) =>
      headsOf(host).flatMap((head) => (head.kind === "version" ? [head.versionId] : []));
    expect(standing(laptop)).toHaveLength(20);

    // The first of these leaves four, and the version that was made of the others.
    for (const left of [5, 1]) {
      const [versionId] = standing(laptop);
      if (versionId === undefined) throw new Error("None of them stands.");
      expect(
        await laptop.syncedArtifacts.execute({ kind: "keep", canvasId: ids.canvas, versionId }),
      ).toMatchObject({ kind: "artifact-synced-published", published: true });
      expect(standing(laptop)).toHaveLength(left);
    }

    expect(standing(studio)).toHaveLength(20);
    await studio.sync.artifactDeleted(ids.canvas);
    expect(standing(studio)).toEqual([]);
    expect(headsOf(studio)).toHaveLength(2);
  });

  it("refuses to resolve two versions open here with sync off, rather than leave the choice behind", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." }));
    await laptop.sync.pull();
    laptop.threads.push(folderThread(laptopThread));
    await laptop.syncedArtifacts.execute({
      kind: "open",
      canvasId: ids.canvas,
      threadId: laptopThread,
    });
    await studio.commit(canvasVersion({ versionId: ids.v2a, sequence: 2, text: "Ship Monday." }));
    await laptop.sync.pull();
    const laptopV1 = laptop.canvases.get(String(ids.canvas))?.[0];
    if (laptopV1 === undefined) throw new Error("not bound");
    await laptop.settings.setSync({
      syncOn: false,
      expectedVersion: laptop.settings.settings().version,
    });
    await laptop.commit(decodeCanvasVersion({ ...laptopV1, versionId: ids.v2b, sequence: 2 }));
    for (const command of [
      { kind: "keep", canvasId: ids.canvas, versionId: ids.v2a as never },
      { kind: "merge", canvasId: ids.canvas },
    ] as const) {
      expect(await laptop.syncedArtifacts.execute(command)).toMatchObject({ reason: "sync-off" });
    }
    expect(laptop.canvases.get(String(ids.canvas))).toHaveLength(2);
  });

  it("refuses to publish a choice with sync off", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." }));
    await studio.sync.artifactDeleted(ids.canvas);
    await laptop.sync.pull();
    await laptop.settings.setSync({
      syncOn: false,
      expectedVersion: laptop.settings.settings().version,
    });
    expect(
      await laptop.syncedArtifacts.execute({ kind: "restore", canvasId: ids.canvas }),
    ).toMatchObject({ kind: "artifact-synced-refused", reason: "sync-off" });
    expect(eventsNamed(laptop, REPLICA_ARTIFACT_EVENT_NAMES.queued)).toEqual([]);
  });
});

/** A Canvas id and version id that stay distinct across many Canvases. */
function numbered(prefix: "1" | "2", canvas: number, version = 0): string {
  return `${prefix}0000000-0000-4000-8${String(version).padStart(3, "0")}-${String(canvas).padStart(12, "0")}`;
}

/** Every artifact a computer holds, by Canvas: its versions and its heads. */
function librarySummary(host: Computer) {
  return host.artifactProjection
    .state()
    .artifacts.map((artifact) => ({
      canvasId: String(artifact.canvasId),
      versions: artifact.versions.map((version) => String(version.versionId)).sort(),
      tombstones: artifact.tombstones.length,
      heads: replicaArtifactHeads(artifact),
    }))
    .sort((left, right) => left.canvasId.localeCompare(right.canvasId));
}

function keptSlots(host: Computer): ReadonlyArray<string> {
  return eventsNamed(host, REPLICA_ARTIFACT_EVENT_NAMES.reconciled).flatMap((event) => {
    const payload = event.payload as { instanceId: string; sequence: number; outcome: string };
    return payload.outcome === "refused" ? [] : [`${payload.instanceId}/${payload.sequence}`];
  });
}

describe("restoring a whole library on a computer that joins", () => {
  it("brings 50 Canvases and their history, newest first, and resumes after a restart with no duplicates", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const studio = computer("Studio Mac", shared);
    await studio.turnSyncOn();
    expectKind(
      await studio.membership.execute({ kind: "create-replica", displayName: studio.name }),
      "replica-created",
    );
    // Three rounds of revisions over 50 Canvases, the newest round last.
    for (let round = 1; round <= 3; round += 1) {
      for (let canvas = 1; canvas <= 50; canvas += 1) {
        await studio.commit(
          canvasVersion({
            canvasId: numbered("1", canvas) as CanvasId,
            versionId: numbered("2", canvas, round),
            sequence: round,
            text: `Plan ${String(canvas)}, round ${String(round)}`,
            title: `Plan ${String(canvas)}`,
          }),
        );
      }
    }
    await studio.sync.artifactDeleted(numbered("1", 50) as CanvasId);
    expect(studio.artifactProjection.state().queue).toEqual([]);

    // A fresh computer joins, and stops after its second restore batch.
    const fresh = computer("New PC", shared);
    await fresh.turnSyncOn();
    await joinThrough(fresh, studio);
    const stopping = computer(fresh.name, shared, {
      disk: fresh.disk,
      stopAfter: { eventName: REPLICA_ARTIFACT_EVENT_NAMES.restoreProgress, times: 2 },
    });
    await expect(stopping.sync.restore()).rejects.toThrow("The host stopped.");
    expect(stopping.sync.restoreProgress()).toEqual({ state: "running", done: 50, total: 151 });
    // Newest first: the deletion and the newest round arrived before any
    // history - 50 slots, the deletion and the newest versions of 49 Canvases.
    const partial = librarySummary(stopping);
    expect(partial).toHaveLength(49);
    expect(partial.filter((artifact) => artifact.tombstones === 1)).toHaveLength(1);
    expect(
      partial.flatMap((artifact) => artifact.versions).every((id) => id.includes("-8003-")),
    ).toBe(true);

    // It starts again on the same journal and finishes the restore.
    const restarted = computer(fresh.name, shared, { disk: fresh.disk });
    expect(restarted.sync.restoreProgress()).toEqual({ state: "running", done: 50, total: 151 });
    await restarted.sync.restore();
    expect(restarted.sync.restoreProgress()).toEqual({ state: "finished", done: 151, total: 151 });

    // The same library as the computer that wrote it, every slot kept once.
    expect(librarySummary(restarted)).toEqual(librarySummary(studio));
    const kept = keptSlots(restarted);
    expect(kept).toHaveLength(151);
    expect(new Set(kept).size).toBe(151);
    expect(
      restarted.library.list({ tab: "all" }, { kind: "local-window" } as never).synced,
    ).toHaveLength(50);
    // A later sync reads nothing it already holds.
    expect(expectKind(await restarted.sync.pull(), "pulled").artifacts).toEqual([]);
    expect(keptSlots(computer(fresh.name, shared, { disk: fresh.disk }))).toEqual(kept);
  });

  it("stops when asked, reads nothing while stopped, and resumes where it stopped", async () => {
    const memory = memoryStore();
    const hooks: { onGet: (() => void) | undefined } = { onGet: undefined };
    const store: ReplicaStore = {
      ...memory.store,
      async get(key) {
        hooks.onGet?.();
        return memory.store.get(key);
      },
    };
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store }),
    };
    const { studio, laptop } = await pair(shared);
    for (let canvas = 1; canvas <= 60; canvas += 1) {
      await studio.commit(
        canvasVersion({
          canvasId: numbered("1", canvas) as CanvasId,
          versionId: numbered("2", canvas, 1),
          sequence: 1,
          text: `Plan ${String(canvas)}`,
        }),
      );
    }
    // The person presses Stop while the first batch is being read.
    let reads = 0;
    hooks.onGet = () => {
      reads += 1;
      if (reads === 3) expect(laptop.sync.stopRestore().kind).toBe("restore");
    };
    await laptop.sync.restore();
    hooks.onGet = undefined;
    expect(laptop.sync.restoreProgress()).toEqual({ state: "stopped", done: 25, total: 60 });
    expect(librarySummary(laptop)).toHaveLength(25);

    // Stopped stays stopped, across a restart too, and reads nothing.
    const calls = memory.state.calls;
    await laptop.sync.sync();
    expect(await laptop.sync.pull()).toBeUndefined();
    const restarted = computer(laptop.name, shared, { disk: laptop.disk });
    await restarted.sync.sync();
    expect(memory.state.calls).toBe(calls);
    expect(restarted.sync.restoreProgress()?.state).toBe("stopped");

    const resumed = restarted.sync.resumeRestore();
    expect(resumed).toEqual({
      kind: "restore",
      restore: { state: "running", done: 25, total: 60 },
    });
    await restarted.sync.restore();
    expect(restarted.sync.restoreProgress()).toEqual({ state: "finished", done: 60, total: 60 });
    expect(librarySummary(restarted)).toEqual(librarySummary(studio));
    expect(new Set(keptSlots(restarted)).size).toBe(60);
    expect(restarted.sync.stopRestore()).toEqual(
      expect.objectContaining({ kind: "refused", reason: "finished" }),
    );
  });

  it("refuses every action that reads the store while the restore is stopped, with no store call", async () => {
    const memory = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: memory.store }),
    };
    const { studio, laptop } = await pair(shared);
    for (let canvas = 1; canvas <= 30; canvas += 1) {
      await studio.commit(
        canvasVersion({
          canvasId: numbered("1", canvas) as CanvasId,
          versionId: numbered("2", canvas, 1),
          sequence: 1,
          text: `Plan ${String(canvas)}`,
        }),
      );
    }
    const mini = computer("Mac mini", shared);
    const request = expectKind(
      await mini.membership.execute({ kind: "write-join-request", displayName: mini.name }),
      "join-requested",
    );
    const stopping = computer(laptop.name, shared, {
      disk: laptop.disk,
      stopAfter: { eventName: REPLICA_ARTIFACT_EVENT_NAMES.restoreProgress, times: 1 },
    });
    await expect(stopping.sync.restore()).rejects.toThrow("The host stopped.");
    const stopped = computer(laptop.name, shared, { disk: laptop.disk });
    // 30 versions and the Mac mini's request.
    expect(stopped.sync.stopRestore()).toEqual({
      kind: "restore",
      restore: { state: "stopped", done: 25, total: 31 },
    });

    const calls = memory.state.calls;
    const refusedReason = async (command: ReplicaMembershipCommand) => {
      const outcome = expectKind(await stopped.membership.execute(command), "refused");
      return outcome.reason;
    };
    expect(await refusedReason({ kind: "pull" })).toBe("restore-stopped");
    expect(
      await refusedReason({
        kind: "approve-join",
        joinRequest: request.entry,
        confirmationCode: "000000",
      }),
    ).toBe("restore-stopped");
    expect(await refusedReason({ kind: "revoke-preview", subject: studio.id() })).toBe(
      "restore-stopped",
    );
    expect(await refusedReason({ kind: "revoke", subject: studio.id() })).toBe("restore-stopped");
    await stopped.sync.sync();
    // A restore's own reads, had they waited in the command line, find the Stop too.
    expect((await stopped.membership.restoreListing()).status).toBe("stopped");
    expect(
      (
        await stopped.membership.restoreRead({
          slots: [{ instanceId: studio.id(), sequence: 1 }],
          listed: [],
        })
      ).status,
    ).toBe("stopped");
    expect(memory.state.calls).toBe(calls);

    // Resume, and the store answers again.
    expect(stopped.sync.resumeRestore().kind).toBe("restore");
    await stopped.sync.restore();
    expect(stopped.sync.restoreProgress()?.state).toBe("finished");
    expect(expectKind(await stopped.membership.execute({ kind: "pull" }), "pulled").kind).toBe(
      "pulled",
    );
  });

  it("shows a join confirmation's read newest first, stops it when asked, and carries on after a restart with nothing read twice", async () => {
    const memory = memoryStore();
    const hooks: { onGet: (() => void) | undefined; onList: (() => void) | undefined } = {
      onGet: undefined,
      onList: undefined,
    };
    let gets = 0;
    const store: ReplicaStore = {
      ...memory.store,
      async list(cursor) {
        hooks.onList?.();
        return memory.store.list(cursor);
      },
      async get(key) {
        gets += 1;
        hooks.onGet?.();
        return memory.store.get(key);
      },
    };
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store }),
    };
    const studio = computer("Studio Mac", shared);
    const laptop = computer("MacBook Air", shared);
    expectKind(
      await studio.membership.execute({ kind: "create-replica", displayName: studio.name }),
      "replica-created",
    );
    for (let canvas = 1; canvas <= 60; canvas += 1) {
      await studio.commit(
        canvasVersion({
          canvasId: numbered("1", canvas) as CanvasId,
          versionId: numbered("2", canvas, 1),
          sequence: 1,
          text: `Plan ${String(canvas)}`,
        }),
      );
    }
    const request = expectKind(
      await laptop.membership.execute({ kind: "write-join-request", displayName: laptop.name }),
      "join-requested",
    );
    expectKind(await studio.membership.execute({ kind: "pull" }), "pulled");
    const pinned = studio.membershipProjection.state();
    if (pinned.local === undefined || pinned.founder === undefined) throw new Error("no replica");
    const code = deriveReplicaJoinMatchingCode({
      joinRequest: request.entry,
      approver: pinned.local,
      founder: pinned.founder,
    });
    expectKind(
      await studio.membership.execute({
        kind: "approve-join",
        joinRequest: request.entry,
        confirmationCode: code,
      }),
      "join-approved",
    );
    const confirm = {
      kind: "confirm-join",
      approver: studio.id(),
      confirmationCode: code,
    } as const;
    // The Studio Mac wrote its founding record, 60 versions, and the approval.
    const total = 62;

    // The person presses Stop while the store is being listed: nothing is read.
    hooks.onList = () => {
      hooks.onList = undefined;
      expect(laptop.membership.joinReadProgress()?.state).toBe("running");
      expect(laptop.membership.stopJoinRead().kind).toBe("join-read");
    };
    gets = 0;
    expect(expectKind(await laptop.membership.execute(confirm), "refused").reason).toBe(
      "join-stopped",
    );
    expect(gets).toBe(0);
    expect(laptop.membership.joinReadProgress()).toEqual({ state: "stopped", done: 0, total });

    // Confirming again, the person presses Stop while the first batch is being read.
    let reads = 0;
    hooks.onGet = () => {
      reads += 1;
      if (reads === 3) expect(laptop.membership.stopJoinRead().kind).toBe("join-read");
    };
    expect(expectKind(await laptop.membership.execute(confirm), "refused").reason).toBe(
      "join-stopped",
    );
    hooks.onGet = undefined;
    expect(laptop.membership.joinReadProgress()).toEqual({ state: "stopped", done: 25, total });
    expect(laptop.membershipProjection.state().localAccepted).toBe(false);

    // Confirming again carries on; the host stops after its next batch.
    const interrupted = computer(laptop.name, shared, {
      disk: laptop.disk,
      stopAfter: { eventName: REPLICA_MEMBERSHIP_EVENT_NAMES.joinReadProgress, times: 1 },
    });
    await expect(interrupted.membership.execute(confirm)).rejects.toThrow("The host stopped.");

    // After the restart the read shows as stopped, and confirming again reads
    // only the slots no earlier batch read: two files for each.
    const restarted = computer(laptop.name, shared, { disk: laptop.disk });
    expect(restarted.membership.joinReadProgress()).toEqual({ state: "stopped", done: 50, total });
    gets = 0;
    expectKind(await restarted.membership.execute(confirm), "join-confirmed");
    expect(gets).toBe((total - 50) * 2);
    expect(restarted.membership.joinReadProgress()).toEqual({
      state: "finished",
      done: total,
      total,
    });
    // Newest first: the approval is the first slot read, in the first batch.
    const progress = restarted
      .events()
      .filter((event) => event.eventName === REPLICA_MEMBERSHIP_EVENT_NAMES.joinReadProgress)
      .map((event) => (event.payload as { done: number }).done);
    expect(progress).toEqual([0, 25, 50, total]);
    expect(restarted.membership.stopJoinRead()).toEqual(
      expect.objectContaining({ kind: "refused", reason: "no-join-read" }),
    );
  });

  it("stays stopped when Stop is pressed during the restore's final pull", async () => {
    const memory = memoryStore();
    const hooks: { onList: (() => void) | undefined } = { onList: undefined };
    const store: ReplicaStore = {
      ...memory.store,
      async list(cursor) {
        hooks.onList?.();
        return memory.store.list(cursor);
      },
    };
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store }),
    };
    const { studio, laptop } = await pair(shared);
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." }));
    // The restore lists once to plan, then once more for its final pull.
    let lists = 0;
    hooks.onList = () => {
      lists += 1;
      if (lists === 2) laptop.sync.stopRestore();
    };
    await laptop.sync.restore();
    expect(lists).toBe(2);
    expect(laptop.sync.restoreProgress()?.state).toBe("stopped");
  });

  it("stops a restore with sync off, and resumes it only once sync is on", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    for (let canvas = 1; canvas <= 30; canvas += 1) {
      await studio.commit(
        canvasVersion({
          canvasId: numbered("1", canvas) as CanvasId,
          versionId: numbered("2", canvas, 1),
          sequence: 1,
          text: `Plan ${String(canvas)}`,
        }),
      );
    }
    const stopping = computer(laptop.name, shared, {
      disk: laptop.disk,
      stopAfter: { eventName: REPLICA_ARTIFACT_EVENT_NAMES.restoreProgress, times: 1 },
    });
    await expect(stopping.sync.restore()).rejects.toThrow("The host stopped.");
    const restarted = computer(laptop.name, shared, { disk: laptop.disk });
    await restarted.settings.setSync({
      syncOn: false,
      expectedVersion: restarted.settings.settings().version,
    });
    expect(restarted.sync.stopRestore()).toEqual({
      kind: "restore",
      restore: { state: "stopped", done: 25, total: 30 },
    });
    expect(restarted.sync.resumeRestore()).toEqual(
      expect.objectContaining({ kind: "refused", reason: "not-configured" }),
    );
    expect(restarted.sync.restoreProgress()?.state).toBe("stopped");
  });
});

describe("Canvas comments through the replica", () => {
  const ids2 = {
    first: "50000000-0000-4000-8000-000000000001",
    second: "50000000-0000-4000-8000-000000000002",
    studioAside: "50000000-0000-4000-8000-000000000003",
    laptopAside: "50000000-0000-4000-8000-000000000004",
    reply: "60000000-0000-4000-8000-000000000001",
  };
  const bodies = (host: Computer) =>
    host.threadsOf(ids.canvas).threads.map((thread) => ({
      body: thread.comment.body,
      from: thread.comment.origin?.kind === "replica" ? thread.comment.origin.computerName : "here",
      replies: thread.replies.map((reply) => reply.body),
    }));

  it("shows comments made on two computers on both, in the order their writers saw them", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    await studio.commit(canvasVersion({ versionId: ids.v1, sequence: 1, text: "Ship it." }));
    await laptop.sync.pull();

    // The Studio Mac comments; the MacBook Air reads it, then answers with a
    // comment of its own and a reply.
    studio.comment(ids.canvas, {
      kind: "canvas-comment-add",
      commentId: ids2.first,
      body: "Is Monday too early?",
    });
    await studio.sync.drain();
    await laptop.sync.pull();
    laptop.comment(ids.canvas, {
      kind: "canvas-comment-add",
      commentId: ids2.second,
      body: "Tuesday works better.",
    });
    laptop.comment(ids.canvas, {
      kind: "canvas-comment-reply",
      commentId: ids2.first,
      replyId: ids2.reply,
      body: "A little.",
    });
    // Then both comment at once, neither having seen the other's.
    studio.comment(ids.canvas, {
      kind: "canvas-comment-add",
      commentId: ids2.studioAside,
      body: "Studio aside.",
    });
    laptop.comment(ids.canvas, {
      kind: "canvas-comment-add",
      commentId: ids2.laptopAside,
      body: "Laptop aside.",
    });
    await studio.sync.drain();
    await laptop.sync.drain();
    await studio.sync.sync();
    await laptop.sync.sync();

    // Each shows its own comments where it wrote them and the other's after
    // what it had already shown: the asides were written at once, so either
    // order is one their writers saw.
    expect(bodies(studio)).toEqual([
      { body: "Is Monday too early?", from: "here", replies: ["A little."] },
      { body: "Studio aside.", from: "here", replies: [] },
      { body: "Tuesday works better.", from: "MacBook Air", replies: [] },
      { body: "Laptop aside.", from: "MacBook Air", replies: [] },
    ]);
    expect(bodies(laptop)).toEqual([
      { body: "Is Monday too early?", from: "Studio Mac", replies: ["A little."] },
      { body: "Tuesday works better.", from: "here", replies: [] },
      { body: "Laptop aside.", from: "here", replies: [] },
      { body: "Studio aside.", from: "Studio Mac", replies: [] },
    ]);

    // A deletion travels as a tombstone and stays in the log.
    studio.comment(ids.canvas, { kind: "canvas-comment-delete", commentId: ids2.studioAside });
    await studio.sync.drain();
    await laptop.sync.pull();
    expect(bodies(laptop).map((thread) => thread.body)).not.toContain("Studio aside.");

    // A computer that joins later restores the threads in an order each
    // writer saw: the MacBook Air's comment and reply after the comment they
    // answer, whichever computer's entries it read first.
    const later = computer("Mac mini", shared);
    await later.turnSyncOn();
    await joinThrough(later, studio);
    await later.sync.sync();
    const restored = bodies(later);
    expect(restored.map((thread) => thread.body)).toEqual(
      expect.arrayContaining(["Is Monday too early?", "Tuesday works better.", "Laptop aside."]),
    );
    expect(restored).toHaveLength(3);
    expect(restored.findIndex((thread) => thread.body === "Is Monday too early?")).toBeLessThan(
      restored.findIndex((thread) => thread.body === "Tuesday works better."),
    );
    expect(restored.find((thread) => thread.body === "Is Monday too early?")?.replies).toEqual([
      "A little.",
    ]);
    // Nothing a pull took in is published again under the importer's name.
    const published = (host: Computer) =>
      eventsNamed(host, REPLICA_ARTIFACT_EVENT_NAMES.commentQueued).length;
    expect(published(later)).toBe(0);
    expect(published(laptop)).toBe(3);
    expect(published(studio)).toBe(3);
  });

  it("keeps the comments of a Canvas that never left this computer here", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio } = await pair(shared);
    studio.comment(ids.second, {
      kind: "canvas-comment-add",
      commentId: ids2.first,
      body: "Only here.",
    });
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.commentQueued)).toEqual([]);
  });
});

describe("Canvas decision-form answers through the replica", () => {
  const decisionQuestion = (
    prompt = "Which day should launch happen?",
    options: ReadonlyArray<{ readonly id: string; readonly label: string }> = [
      { id: "monday", label: "Monday" },
      { id: "tuesday", label: "Tuesday" },
    ],
  ) => ({
    id: "q1",
    prompt,
    selection: "single" as const,
    options,
  });

  const decisionBlock = (question = decisionQuestion()): CanvasChoiceBlock =>
    Schema.decodeUnknownSync(CanvasChoiceBlock)({
      blockId: "decisions",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "choice",
      prompt: "Launch decisions",
      questions: [question],
    });

  const decisionVersion = (input: {
    readonly canvasId?: CanvasId;
    readonly versionId: string;
    readonly sequence: number;
    readonly question?: ReturnType<typeof decisionQuestion>;
  }): CanvasVersion =>
    decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: input.canvasId ?? ids.canvas,
      versionId: input.versionId,
      sequence: input.sequence,
      definition: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: "Launch decisions",
        provenance: {
          hostId: "local",
          projectId: ids.studioProject,
          actor: { kind: "system", actorId: "88888888-8888-4888-8888-888888888888" },
          providerInstanceId: "77777777-7777-4777-8777-777777777777",
          modelId: "octant-test-model",
          createdAt: NOW,
          mode: "work",
          threadId: ids.thread,
        },
        sourceManifest: [],
        blocks: [decisionBlock(input.question)],
      },
      createdBy: { kind: "system", actorId: "88888888-8888-4888-8888-888888888888" },
      createdAt: NOW,
    });

  const bindOn = (host: Computer, version: CanvasVersion) => {
    host.canvases.set(String(version.canvasId), [version]);
  };

  it("carries a saved answer and note to another computer with author and time, and never republishes it", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    const question = decisionQuestion();
    const fp = canvasChoiceQuestionFingerprint(question, {});
    const v1 = decisionVersion({ versionId: ids.v1, sequence: 1, question });
    await studio.commit(v1);
    await laptop.sync.pull();

    studio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["monday"],
        note: "Gives QA the whole weekend.",
      },
    ]);
    await studio.sync.drain();
    const feed = new MachineChangeFeed();
    const unsubscribe = laptop.journal.subscribeCommitted((append) =>
      feed.publishCommitted(append),
    );
    const listening = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: listening.signal });
    await laptop.sync.pull();
    await expect(stream.next()).resolves.toMatchObject({
      done: false,
      value: { kind: "changed", topics: ["canvas-choice-answers"] },
    });
    listening.abort();
    unsubscribe();

    // Answers land on the aggregate even before the Canvas is open locally,
    // and appear as soon as the Canvas opens.
    bindOn(laptop, v1);
    expect(laptop.answersOf(ids.canvas).answers).toEqual([
      {
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["monday"],
        selectedLabels: ["Monday"],
        note: "Gives QA the whole weekend.",
        author: { kind: "local-user", actorId: actor.actorId },
        answeredAt: NOW,
      },
    ]);
    expect(eventsNamed(laptop, REPLICA_ARTIFACT_EVENT_NAMES.choiceAnswerQueued)).toEqual([]);
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.choiceAnswerQueued)).toHaveLength(1);
  });

  it("carries a clear from one computer to another", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    const question = decisionQuestion();
    const fp = canvasChoiceQuestionFingerprint(question, {});
    const v1 = decisionVersion({ versionId: ids.v1, sequence: 1, question });
    await studio.commit(v1);
    await laptop.sync.pull();
    bindOn(laptop, v1);

    studio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["monday"],
      },
    ]);
    await studio.sync.drain();
    await laptop.sync.pull();
    expect(laptop.answersOf(ids.canvas).answers).toHaveLength(1);

    studio.answer(ids.canvas, [
      {
        kind: "clear",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
      },
    ]);
    await studio.sync.drain();
    await laptop.sync.pull();
    expect(laptop.answersOf(ids.canvas).answers).toEqual([]);
  });

  it("settles concurrent answers from two computers to the same answer, and lets a later causal answer win", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    let studioTime = "2026-10-08T10:00:00.000Z";
    let laptopTime = "2026-10-08T10:00:00.000Z";
    const studio = computer("Studio Mac", shared, { clock: () => studioTime });
    const laptop = computer("MacBook Air", shared, { clock: () => laptopTime });
    await studio.turnSyncOn();
    await laptop.turnSyncOn();
    expectKind(
      await studio.membership.execute({ kind: "create-replica", displayName: studio.name }),
      "replica-created",
    );
    await joinThrough(laptop, studio);

    const question = decisionQuestion();
    const fp = canvasChoiceQuestionFingerprint(question, {});
    const v1 = decisionVersion({ versionId: ids.v1, sequence: 1, question });
    await studio.commit(v1);
    await laptop.sync.pull();
    bindOn(laptop, v1);

    // Both computers answer q1 concurrently without seeing each other's answer.
    // Studio drains first; Laptop pulls BEFORE draining its own queued answer.
    studio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["monday"],
        note: "Studio choice",
      },
    ]);
    laptop.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["tuesday"],
        note: "Laptop choice",
      },
    ]);
    await studio.sync.drain();
    await laptop.sync.sync();
    await studio.sync.sync();

    expect(studio.answersOf(ids.canvas).answers).toEqual(laptop.answersOf(ids.canvas).answers);
    expect(studio.answersOf(ids.canvas).answers).toHaveLength(1);

    // A third computer joining later restores the exact same settled answer.
    const mini = computer("Mac mini", shared);
    await mini.turnSyncOn();
    await joinThrough(mini, studio);
    await mini.sync.sync();
    bindOn(mini, v1);
    expect(mini.answersOf(ids.canvas).answers).toEqual(studio.answersOf(ids.canvas).answers);

    // A causal update after seeing both wins even if its writer's clock is earlier.
    studioTime = "2026-10-08T09:30:00.000Z";
    laptopTime = "2026-10-08T09:30:00.000Z";
    const chosen = studio.answersOf(ids.canvas).answers[0]?.selectedOptionIds[0];
    const nextOption = chosen === "monday" ? "tuesday" : "monday";
    studio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: [nextOption],
        note: "Final call after seeing both",
      },
    ]);
    await studio.sync.drain();
    await laptop.sync.pull();
    await mini.sync.pull();

    expect(laptop.answersOf(ids.canvas).answers[0]).toMatchObject({
      selectedOptionIds: [nextOption],
      note: "Final call after seeing both",
    });
    expect(mini.answersOf(ids.canvas).answers).toEqual(laptop.answersOf(ids.canvas).answers);
  });

  it("carries an answer whose question fingerprint no longer matches the Canvas head and reads it as stale", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    const oldQuestion = decisionQuestion("Which day should launch happen?");
    const newQuestion = decisionQuestion("Which day should beta happen?", [
      { id: "monday", label: "Monday" },
      { id: "wednesday", label: "Wednesday" },
    ]);
    const oldFp = canvasChoiceQuestionFingerprint(oldQuestion, {});
    const v1 = decisionVersion({ versionId: ids.v1, sequence: 1, question: oldQuestion });
    const v2 = decisionVersion({ versionId: ids.v2a, sequence: 2, question: newQuestion });
    await studio.commit(v1);
    await laptop.sync.pull();
    bindOn(laptop, v1);

    // Studio advances to v2 with a revised question, while Laptop still holds v1
    // and answers the old question.
    await studio.commit(v2);
    laptop.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: oldFp,
        selectedOptionIds: ["monday"],
        note: "Answered against launch prompt",
      },
    ]);
    await laptop.sync.drain();
    await studio.sync.pull();

    const saved = studio.answersOf(ids.canvas).answers;
    expect(saved).toHaveLength(1);
    const form = canvasChoiceFormState(decisionBlock(newQuestion), saved);
    expect(form.answered).toBe(0);
    expect(form.questions[0]?.answer).toBeUndefined();
    expect(form.questions[0]?.stale).toMatchObject({
      questionFingerprint: oldFp,
      selectedOptionIds: ["monday"],
      selectedLabels: ["Monday"],
      note: "Answered against launch prompt",
    });
  });

  it("keeps saved answers and notes out of shares, public links, and exports", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio, laptop } = await pair(shared);
    const question = decisionQuestion();
    const fp = canvasChoiceQuestionFingerprint(question, {});
    const v1 = decisionVersion({ versionId: ids.v1, sequence: 1, question });
    await studio.commit(v1);
    await laptop.sync.pull();
    bindOn(laptop, v1);

    const privateNote = "Do not leak this private note into shares or exports.";
    studio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["monday"],
        note: privateNote,
      },
    ]);
    await studio.sync.drain();
    await laptop.sync.pull();
    expect(laptop.answersOf(ids.canvas).answers[0]?.note).toBe(privateNote);

    const shareDoc = buildCanvasStaticExportDocument({
      request: {
        schemaVersion: 1,
        kind: "canvas-static-export",
        exportId: nextUuid() as never,
        canvasId: ids.canvas,
        versionId: v1.versionId,
        expectedSequence: 1,
        hostId: LOCAL_HOST_ID,
        mode: "work",
        projectId: ids.studioProject as never,
        actor: { kind: "local-user", actorId: actor.actorId },
        consent: {
          confirmedByUser: true,
          acknowledgedSnapshotOnly: true,
          acknowledgedNoLiveAuthority: true,
        },
      } as never,
      current: v1,
      exportedAt: NOW,
    });
    const publicLinkDoc = buildCanvasPublicShareDocument({
      definition: v1.definition,
      publishedAt: NOW,
      markupAcknowledged: false,
    });
    const markdown = renderArtifactMarkdown(v1.definition);
    const html = renderArtifactHtml(v1.definition);
    if (markdown.kind !== "rendered" || html.kind !== "rendered") {
      throw new Error("export render failed");
    }

    for (const serialized of [
      JSON.stringify(shareDoc),
      JSON.stringify(publicLinkDoc),
      markdown.body,
      html.body,
    ]) {
      expect(serialized).not.toContain(privateNote);
      expect(serialized).not.toContain("selectedOptionIds");
      expect(serialized).not.toContain("questionFingerprint");
    }
  });

  it("rebuilds synced answers on journal replay, keeps unsynced or unsafe answers local, and refuses an unknown entry kind cleanly", async () => {
    const store = memoryStore();
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: store.store }),
    };
    const { studio, laptop } = await pair(shared);
    const question = decisionQuestion();
    const fp = canvasChoiceQuestionFingerprint(question, {});
    const v1 = decisionVersion({ versionId: ids.v1, sequence: 1, question });
    await studio.commit(v1);
    await laptop.sync.pull();

    // A Canvas that never left this computer keeps its answers local.
    const localOnly = decisionVersion({ canvasId: ids.second, versionId: ids.v2b, sequence: 1 });
    studio.canvases.set(String(ids.second), [localOnly]);
    studio.answer(ids.second, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["monday"],
      },
    ]);
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.choiceAnswerQueued)).toEqual([]);

    // An unsafe note fails the share filter and is never queued.
    studio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["monday"],
        note: "See /Users/alice/private/secret.txt",
      },
    ]);
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.choiceAnswerQueued)).toEqual([]);
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.publishRefused)).toContainEqual({
      eventName: REPLICA_ARTIFACT_EVENT_NAMES.publishRefused,
      payload: {
        canvasId: ids.canvas,
        kind: "canvas-choice-answer",
        reason: "unsafe-content",
      },
    });

    // A safe answer syncs, and survives restart + replay on both computers.
    studio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["tuesday"],
        note: "Replay check",
      },
    ]);
    await studio.sync.drain();
    await laptop.sync.pull();

    const restartedLaptop = computer("MacBook Air", shared, { disk: laptop.disk });
    bindOn(restartedLaptop, v1);
    expect(restartedLaptop.answersOf(ids.canvas).answers).toEqual([
      expect.objectContaining({
        selectedOptionIds: ["tuesday"],
        note: "Replay check",
        author: { kind: "local-user", actorId: actor.actorId },
        answeredAt: NOW,
      }),
    ]);

    // An unknown future entry kind in the store (what an older reader sees when
    // encountering a new entry kind) is refused cleanly as unreadable without
    // blocking later entries from the same writer.
    const nextSlot = 99;
    const futurePayload = `${JSON.stringify({
      format: "octant.replica-entry/2",
      kind: "canvas-future-kind",
      origin: {
        instanceId: studio.id(),
        displayName: studio.name,
        sequence: nextSlot,
        publicKey: studio.membershipProjection.state().local?.publicKey,
      },
    })}\n`;
    store.files.set(
      `${String(studio.id())}/${String(nextSlot)}.json`,
      new TextEncoder().encode(futurePayload),
    );
    store.files.set(
      `${String(studio.id())}/${String(nextSlot)}.sig`,
      new TextEncoder().encode("AAAA"),
    );
    const pulled = expectKind(await restartedLaptop.membership.execute({ kind: "pull" }), "pulled");
    expect(pulled.refused).toContainEqual({
      instanceId: studio.id(),
      sequence: nextSlot,
      reason: "unreadable",
    });

    // Erasing the Project drops queued choice-answer events and rewrites kept ones to slot-erased.
    studio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["monday"],
        note: "Will be erased before drain",
      },
    ]);
    erasePurgedProjectData({
      connection: studio.connection,
      projectId: ids.studioProject,
      canvasIds: [String(ids.canvas)],
    });
    studio.artifactProjection.evict([String(ids.canvas)]);
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.choiceAnswerQueued)).toEqual([]);
  });

  it("retires a recovered local upload on pull so an earlier-clock causal reply wins and nothing is republished", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const studio = computer("Studio Mac", shared, { clock: () => "2026-10-08T10:10:00.000Z" });
    const laptop = computer("MacBook Air", shared, { clock: () => "2026-10-08T10:09:00.000Z" });
    await studio.turnSyncOn();
    await laptop.turnSyncOn();
    expectKind(
      await studio.membership.execute({ kind: "create-replica", displayName: studio.name }),
      "replica-created",
    );
    await joinThrough(laptop, studio);

    const question = decisionQuestion();
    const fp = canvasChoiceQuestionFingerprint(question, {});
    const v1 = decisionVersion({ versionId: ids.v1, sequence: 1, question });
    await studio.commit(v1);
    await laptop.sync.pull();
    bindOn(laptop, v1);

    // Studio queues Monday at 10:10 and uploads both store files, then stops
    // before journaling its `published` receipt.
    const crashingStudio = computer("Studio Mac", shared, {
      disk: studio.disk,
      clock: () => "2026-10-08T10:10:00.000Z",
      stopAfter: { eventName: REPLICA_ARTIFACT_EVENT_NAMES.choiceAnswerQueued, times: 1 },
    });
    bindOn(crashingStudio, v1);
    crashingStudio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["monday"],
        note: "Initial answer",
      },
    ]);
    await crashingStudio.sync.drain().catch(() => undefined);
    expect(crashingStudio.artifactProjection.state().queue).toHaveLength(1);

    // Laptop pulls Studio's landed upload and replies Tuesday with a slower clock (10:09).
    await laptop.sync.pull();
    expect(laptop.answersOf(ids.canvas).answers[0]?.selectedOptionIds).toEqual(["monday"]);
    laptop.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: "q1",
        questionFingerprint: fp,
        selectedOptionIds: ["tuesday"],
        note: "Causal follow-up",
      },
    ]);
    await laptop.sync.drain();

    // Studio restarts, pulls both its own landed slot and Laptop's causal reply,
    // settles to Tuesday, and drains without republishing Monday at a new slot.
    const recoveredStudio = computer("Studio Mac", shared, {
      disk: studio.disk,
      clock: () => "2026-10-08T10:10:00.000Z",
    });
    bindOn(recoveredStudio, v1);
    const publishedBefore = eventsNamed(
      recoveredStudio,
      REPLICA_ARTIFACT_EVENT_NAMES.published,
    ).length;
    await recoveredStudio.sync.sync();

    expect(recoveredStudio.answersOf(ids.canvas).answers[0]).toMatchObject({
      selectedOptionIds: ["tuesday"],
      note: "Causal follow-up",
    });
    expect(recoveredStudio.artifactProjection.state().queue).toEqual([]);
    expect(eventsNamed(recoveredStudio, REPLICA_ARTIFACT_EVENT_NAMES.published)).toHaveLength(
      publishedBefore,
    );

    // Pulling again on Laptop keeps Tuesday.
    await laptop.sync.pull();
    expect(laptop.answersOf(ids.canvas).answers[0]).toMatchObject({
      selectedOptionIds: ["tuesday"],
      note: "Causal follow-up",
    });
  });

  it("refuses to publish an answer whose question or option identifier carries a secret or path", async () => {
    const shared: SharedStore = { kind: "folder", folder: scratch(homedir()) };
    const { studio } = await pair(shared);
    const v1 = decisionVersion({ versionId: ids.v1, sequence: 1 });
    await studio.commit(v1);

    // Local revision with a secret-bearing option id is refused from replica
    // publication, so selecting it on an already-synced Canvas must not leak it.
    const secretQuestion = decisionQuestion("Which token?", [
      { id: "/Users/alice/private/id_rsa", label: "Primary" },
    ]);
    const secretVersion = decisionVersion({
      versionId: ids.v2a,
      sequence: 2,
      question: secretQuestion,
    });
    studio.canvases.set(String(ids.canvas), [v1, secretVersion]);
    studio.answer(ids.canvas, [
      {
        kind: "set",
        blockId: "decisions",
        questionId: secretQuestion.id,
        questionFingerprint: canvasChoiceQuestionFingerprint(secretQuestion, {}),
        selectedOptionIds: ["/Users/alice/private/id_rsa"],
      },
    ]);
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.choiceAnswerQueued)).toEqual([]);
    expect(eventsNamed(studio, REPLICA_ARTIFACT_EVENT_NAMES.publishRefused)).toContainEqual({
      eventName: REPLICA_ARTIFACT_EVENT_NAMES.publishRefused,
      payload: {
        canvasId: ids.canvas,
        kind: "canvas-choice-answer",
        reason: "unsafe-content",
      },
    });
  });

  it("flushes a stopped pending membership write during background artifact sync", async () => {
    const mem = memoryStore();
    let failNextKey: string | undefined;
    const flakyStore: ReplicaStore = {
      ...mem.store,
      async putIfAbsent(key, bytes) {
        if (failNextKey !== undefined && key.endsWith(failNextKey)) {
          failNextKey = undefined;
          return { status: "not-connected" };
        }
        return mem.store.putIfAbsent(key, bytes);
      },
    };
    const shared: SharedStore = {
      kind: "direct",
      selection: () => ({ status: "selected", store: flakyStore }),
    };
    const { studio, laptop } = await pair(shared);

    failNextKey = `${studio.id()}/3.json`;
    const failed = await studio.membership.execute({ kind: "revoke", subject: laptop.id() });
    expect(failed.kind).toBe("store-failed");
    expect(studio.membershipProjection.state().pending?.origin.sequence).toBe(3);
    expect(mem.files.has(`${studio.id()}/3.json`)).toBe(false);

    await studio.sync.sync();
    expect(studio.membershipProjection.state().pending).toBeUndefined();
    expect(mem.files.has(`${studio.id()}/3.json`)).toBe(true);
  });
});
