import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasId,
  decodeCanvasVersion,
  decodeThreadWithoutFolder,
  decodeThreadId,
  decodeProject,
  decodeProjectId,
} from "@octant/contracts";
import { decodeThreadRetentionThreadId } from "@octant/contracts/thread-retention";
import { afterEach, describe, expect, it } from "vitest";
import {
  writeChatContent,
  readThreadWithoutFolder,
  readThreadsWithoutFolder,
} from "./persistence/chatProjection";
import { Journal } from "./persistence/journal";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { rebuildProjection } from "./persistence/projection";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "./persistence/sqlitePort";
import { CanvasNetworkAccessService } from "./canvas/canvasNetworkAccessService";
import { JournalNavigatorAssistantBindingStore } from "./navigatorAssistant/navigatorAssistantBindingStore";
import {
  ThreadPurgeStopped,
  ThreadRetentionService,
  type ThreadRetentionWorkflowScope,
} from "./threadRetentionService";

const directories: Array<string> = [];
const now = "2026-08-19T12:00:00.000Z";
const ids = {
  actor: "c1000000-0000-4000-8000-000000000001",
  correlation: "c1000000-0000-4000-8000-000000000002",
  provider: "c1000000-0000-4000-8000-000000000003",
  thread: decodeThreadRetentionThreadId("c1000000-0000-4000-8000-000000000010"),
  other: "c1000000-0000-4000-8000-000000000011",
  content: "c1000000-0000-4000-8000-000000000030",
} as const;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openHarness(
  options: {
    readonly clock?: () => string;
    readonly folderThreads?: ReadonlyArray<{
      readonly id: string;
      readonly projectId: string;
      readonly updatedAt: string;
    }>;
    readonly purgeThreadArtifacts?: ConstructorParameters<
      typeof ThreadRetentionService
    >[0]["purgeThreadArtifacts"];
    readonly quiesceWorkflows?: ConstructorParameters<
      typeof ThreadRetentionService
    >[0]["quiesceWorkflows"];
    readonly forgetErasedAggregates?: ConstructorParameters<
      typeof ThreadRetentionService
    >[0]["forgetErasedAggregates"];
    readonly purgeCanvasFiles?: (canvasIds: ReadonlyArray<string>) => void;
  } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "octant-thread-retention-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  // The live "Allow network" switch, told of erased Canvases as the server's wiring tells it.
  const canvasNetwork = new CanvasNetworkAccessService({
    journal,
    uuid: randomUUID,
    actor: { kind: "system", actorId: ids.actor } as never,
    clock: () => now as never,
  });
  const erasedCanvasFiles: Array<ReadonlyArray<string>> = [];
  const navigator = new JournalNavigatorAssistantBindingStore({ journal });
  const forgottenProjects: string[] = [];
  const forgottenPresentation: Array<string> = [];
  for (const thread of options.folderThreads ?? [])
    connection
      .prepare(`
      INSERT INTO thread_projection (
        aggregate_type, thread_id, project_id, lifecycle, schema_version, thread_json,
        aggregate_version, updated_at, last_sequence
      ) VALUES ('work-thread', ?, ?, 'active', 1, '{}', 1, ?, 1)
    `)
      .run(thread.id, thread.projectId, thread.updatedAt);
  const service = new ThreadRetentionService({
    connection,
    journal,
    navigatorThreadId: () => navigator.read(),
    clock: options.clock ?? (() => now),
    uuid: randomUUID,
    forgetThreadPresentation: (threads) => {
      forgottenPresentation.push(
        ...threads.map((thread) => `${thread.mode}:${String(thread.threadId)}`),
      );
    },
    forgetCanvases: (canvasIds) => {
      runtime.canvasProjection.evict(canvasIds);
      canvasNetwork.forget(canvasIds);
    },
    purgeCanvasFiles: (canvasIds) => {
      options.purgeCanvasFiles?.(canvasIds);
      erasedCanvasFiles.push(canvasIds);
    },
    forgetProjectData: (projectId) => {
      forgottenProjects.push(projectId);
    },
    ...(options.purgeThreadArtifacts === undefined
      ? {}
      : { purgeThreadArtifacts: options.purgeThreadArtifacts }),
    ...(options.quiesceWorkflows === undefined
      ? {}
      : { quiesceWorkflows: options.quiesceWorkflows }),
    ...(options.forgetErasedAggregates === undefined
      ? {}
      : { forgetErasedAggregates: options.forgetErasedAggregates }),
  });
  return {
    connection,
    journal,
    service,
    navigator,
    runtime,
    canvasNetwork,
    erasedCanvasFiles,
    forgottenProjects,
    forgottenPresentation,
  };
}

function pending(eventName: string, payload: unknown) {
  return {
    eventId: randomUUID(),
    eventName,
    eventVersion: 1,
    correlationId: ids.correlation,
    actor: { kind: "system" as const, actorId: ids.actor },
    occurredAt: now,
    payload,
  };
}

function folderlessThread(threadId: string, title: string) {
  return decodeThreadWithoutFolder({
    id: threadId,
    title,
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be useful.",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function seedFolderlessThread(
  journal: Journal,
  connection: SqliteConnection,
  threadId: string,
  title: string,
  body: string,
): void {
  journal.append({
    aggregate: { aggregateType: "chat-thread", aggregateId: threadId },
    expectedVersion: 0,
    events: [
      pending("chat.thread-created@1", {
        kind: "thread-created",
        thread: folderlessThread(threadId, title),
      }),
    ],
  });
  writeChatContent(connection, {
    contentId: randomUUID(),
    threadId,
    role: "user",
    body,
    digest: createHash("sha256").update(body).digest("hex"),
    byteLength: body.length,
  });
}

describe("ThreadRetentionService", () => {
  it("refuses a rule or purge for a deleted folder snapshot even when its history remains", async () => {
    const { service, connection, journal } = openHarness({
      folderThreads: [
        { id: ids.thread, projectId: "c1000000-0000-4000-8000-0000000000c1", updatedAt: now },
      ],
    });
    connection
      .prepare("UPDATE thread_projection SET lifecycle = 'deleted' WHERE thread_id = ?")
      .run(ids.thread);
    const head = journal.headSequence();
    const scope = { kind: "thread", mode: "work", threadId: ids.thread } as const;
    const refused = { kind: "refused", reason: "unknown-thread" };
    expect(
      service.setWindow({ scope, window: { kind: "duration-days", days: 7 } }, "local-window"),
    ).toMatchObject(refused);
    expect(await service.purge({ scope, confirm: true }, "local-window")).toMatchObject(refused);
    expect(journal.headSequence()).toBe(head);
  });

  it("keeps Navigator out of retention settings and both direct and host purges", async () => {
    let time = now;
    const { connection, journal, navigator, service, forgottenPresentation } = openHarness({
      clock: () => time,
    });
    seedFolderlessThread(journal, connection, ids.thread, "Navigator", "private");
    seedFolderlessThread(journal, connection, ids.other, "Ordinary", "old");
    const scope = { kind: "thread", mode: "chat", threadId: ids.thread } as const;
    const window = { kind: "duration-days", days: 7 } as const;
    // An earlier host could already have saved a window for the private conversation.
    service.setWindow({ scope, window }, "local-window");
    navigator.bind({ threadId: decodeThreadId(ids.thread), boundAt: now });
    expect(service.readState().windows).toEqual([]);
    const refused = { kind: "refused", reason: "unknown-thread" };
    const head = journal.headSequence();
    expect(service.setWindow({ scope, window }, "local-window")).toMatchObject(refused);
    expect(await service.purge({ scope, confirm: true }, "person-paired-device")).toMatchObject(
      refused,
    );
    expect(journal.headSequence()).toBe(head);

    time = "2026-09-01T00:00:00.000Z";
    service.setWindow({ scope: { kind: "host" }, window }, "local-window");
    const report = await service.purge({ scope: { kind: "host" }, confirm: true }, "local-window");
    expect(report).toMatchObject({ purged: [{ mode: "chat", threadId: ids.other }] });
    expect(forgottenPresentation).toEqual([`chat:${ids.other}`]);
    const reopened = new JournalNavigatorAssistantBindingStore({ journal });
    expect(reopened.read()).toBe(ids.thread);
    expect(readThreadWithoutFolder(connection, decodeThreadId(ids.thread))?.title).toBe(
      "Navigator",
    );
  });

  it("refuses a remote principal and a purge without confirmation", async () => {
    const { service } = openHarness();
    const scope = { kind: "thread" as const, mode: "chat" as const, threadId: ids.thread };
    expect(await service.purge({ scope, confirm: true }, "remote-device")).toMatchObject({
      kind: "refused",
      reason: "unauthorized",
    });
    expect(await service.purge({ scope, confirm: false }, "local-window")).toMatchObject({
      kind: "refused",
      reason: "confirmation-required",
    });
  });

  it("journals a retention window a paired device set as that device", () => {
    const { journal, service } = openHarness();
    const deviceId = "71000000-0000-4000-8000-0000000000de";
    const outcome = service.setWindow(
      { scope: { kind: "host" }, window: { kind: "duration-days", days: 30 } } as never,
      "person-paired-device",
      { kind: "remote-device", actorId: deviceId, deviceId } as never,
    );
    expect("kind" in outcome ? outcome.kind : "saved").toBe("saved");

    const events = journal.replayAggregateType({
      aggregateType: "thread-retention",
      afterSequence: 0,
      limit: 10,
    });
    expect(events.at(-1)?.actor).toMatchObject({ kind: "remote-device", deviceId });
  });

  it("purges a named thread from ordinary reads and from the journal so a rebuild cannot resurrect it", async () => {
    const { connection, journal, service, runtime } = openHarness();
    seedFolderlessThread(journal, connection, ids.thread, "Secret title", "user said a secret");
    seedFolderlessThread(journal, connection, ids.other, "Keep this one", "other body");
    const report = await service.purge(
      { scope: { kind: "thread", mode: "chat", threadId: ids.thread }, confirm: true },
      "local-window",
    );
    expect(report).toMatchObject({
      operation: "purge-threads",
      purged: [{ mode: "chat", threadId: ids.thread }],
    });
    expect(readThreadWithoutFolder(connection, decodeThreadId(ids.thread))).toBeUndefined();
    expect(readThreadsWithoutFolder(connection).map((thread) => String(thread.id))).toEqual([
      ids.other,
    ]);
    expect(
      (
        connection
          .prepare("SELECT COUNT(*) AS count FROM chat_content_store WHERE thread_id = ?")
          .get(ids.thread) as { readonly count: number }
      ).count,
    ).toBe(0);
    expect(
      (
        connection
          .prepare(
            "SELECT COUNT(*) AS count FROM event_journal WHERE aggregate_type = 'chat-thread' AND aggregate_id = ?",
          )
          .get(ids.thread) as { readonly count: number }
      ).count,
    ).toBe(0);
    const chat = runtime.projections.get("chat");
    if (chat === undefined) throw new Error("chat projection must be registered");
    rebuildProjection({ connection, journal, projection: chat, clock: () => now });
    expect(readThreadWithoutFolder(connection, decodeThreadId(ids.thread))).toBeUndefined();
    expect(readThreadWithoutFolder(connection, decodeThreadId(ids.other))?.title).toBe(
      "Keep this one",
    );
  });

  it("erases a Project's memory and Canvases completely on a Project-scoped purge", async () => {
    const harness = openHarness();
    const { connection, journal, runtime, service } = harness;
    const projectId = "c1000000-0000-4000-8000-0000000000a1";
    const canvasId = "c1000000-0000-4000-8000-0000000000a3";
    const keptCanvasId = "c1000000-0000-4000-8000-0000000000a4";
    const past = "2026-08-01T12:00:00.000Z";
    seedProject(connection, projectId);
    connection
      .prepare(
        `INSERT INTO thread_projection (
          aggregate_type, thread_id, project_id, checkout_id, lifecycle, schema_version, thread_json,
          aggregate_version, updated_at, last_sequence
        ) VALUES ('code-thread', ?, ?, 'checkout-a', 'active', 1, '{}', 1, ?, 1)`,
      )
      .run(ids.thread, projectId, past);
    service.setWindow(
      {
        scope: { kind: "project", projectId: decodeProjectId(projectId) },
        window: { kind: "duration-days", days: 7 },
      },
      "local-window",
    );
    journal.append({
      aggregate: { aggregateType: "project-memory", aggregateId: projectId },
      expectedVersion: 0,
      events: [pending("memory.entry-created@1", { entry: memoryEntry(projectId) })],
    });
    appendCanvas(journal, canvasId, projectId);
    appendCanvas(journal, keptCanvasId, "c1000000-0000-4000-8000-0000000000b1");
    appendRaw(connection, "canvas-comments", canvasId, "canvas.comment-created@1", { canvasId });
    appendRaw(connection, "artifact-mirror", canvasId, "canvas.artifact-written@1", { canvasId });
    appendRaw(connection, "canvas-refresh", `${canvasId}-refresh`, "canvas.refresh@1", {
      canvasId,
    });
    connection
      .prepare(
        `INSERT INTO event_quarantine (projection_name, global_sequence, event_id, reason, observed_at)
         SELECT 'canvas', global_sequence, event_id, 'projection-application-failed', ?
         FROM event_journal WHERE aggregate_type = 'canvas' AND aggregate_id = ?`,
      )
      .run(now, canvasId);
    expect(runtime.canvasProjection.getById(decodeCanvasId(canvasId))).toBeDefined();

    const report = await service.purge(
      { scope: { kind: "project", projectId: decodeProjectId(projectId) }, confirm: true },
      "local-window",
    );

    if (!("deleted" in report) || "kind" in report) throw new Error("purge did not report scopes");
    expect(report.deleted).toContain("project-memory");
    expect(report.deleted).toContain("project-canvases");
    // Live services drop what they held for the erased Project, such as its egress rules.
    expect(harness.forgottenProjects).toEqual([projectId]);
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM event_journal
         WHERE aggregate_type IN ('project-memory', 'canvas-comments', 'artifact-mirror', 'canvas-refresh')
            OR (aggregate_type = 'canvas' AND aggregate_id = '${canvasId}')`,
      ),
    ).toBe(0);
    expect(count(connection, "SELECT COUNT(*) AS count FROM project_memory_projection")).toBe(0);
    // Heads and quarantine rows that referenced the removed history leave with
    // it, and the foreign-key relation between them still holds.
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM aggregate_heads
         WHERE aggregate_type IN ('project-memory', 'canvas-comments', 'artifact-mirror')
            OR (aggregate_type = 'canvas' AND aggregate_id = '${canvasId}')`,
      ),
    ).toBe(0);
    expect(count(connection, "SELECT COUNT(*) AS count FROM event_quarantine")).toBe(0);
    expect(connection.pragma("foreign_key_check")).toEqual([]);
    // The live Canvas projection stops serving the erased Canvas at once, and
    // another Project's Canvas stays.
    expect(runtime.canvasProjection.getById(decodeCanvasId(canvasId))).toBeUndefined();
    expect(runtime.canvasProjection.byProject(decodeProjectId(projectId))).toEqual([]);
    expect(runtime.canvasProjection.getById(decodeCanvasId(keptCanvasId))).toBeDefined();
    expect(harness.erasedCanvasFiles).toEqual([[canvasId]]);

    // A rebuild from the journal cannot resurrect either.
    const projects = runtime.projections.get("projects");
    if (projects === undefined) throw new Error("projects projection must be registered");
    rebuildProjection({ connection, journal, projection: projects, clock: () => now });
    expect(count(connection, "SELECT COUNT(*) AS count FROM project_memory_projection")).toBe(0);
    rebuildProjection({
      connection,
      journal,
      projection: runtime.canvasProjection,
      clock: () => now,
    });
    expect(runtime.canvasProjection.getById(decodeCanvasId(canvasId))).toBeUndefined();
    expect(runtime.canvasProjection.getById(decodeCanvasId(keptCanvasId))).toBeDefined();
  });

  it("evicts a purged thread's Canvas from the live projection", async () => {
    const { connection, journal, runtime, service } = openHarness();
    const projectId = "c1000000-0000-4000-8000-0000000000a1";
    const canvasId = "c1000000-0000-4000-8000-0000000000a3";
    seedFolderlessThread(journal, connection, ids.thread, "Has an artifact", "body");
    appendCanvas(journal, canvasId, projectId, ids.thread);
    expect(runtime.canvasProjection.getById(decodeCanvasId(canvasId))).toBeDefined();
    await service.purge(
      { scope: { kind: "thread", mode: "chat", threadId: ids.thread }, confirm: true },
      "local-window",
    );
    expect(runtime.canvasProjection.getById(decodeCanvasId(canvasId))).toBeUndefined();
  });

  it("takes a purged thread's Canvas off the network at once: its switch reads off and its page's token is dead", async () => {
    const { connection, journal, canvasNetwork, service } = openHarness();
    const canvasId = decodeCanvasId("c1000000-0000-4000-8000-0000000000a3");
    const keptCanvasId = decodeCanvasId("c1000000-0000-4000-8000-0000000000a4");
    seedFolderlessThread(journal, connection, ids.thread, "Has an artifact", "body");
    appendCanvas(journal, String(canvasId), "c1000000-0000-4000-8000-0000000000a1", ids.thread);
    canvasNetwork.set(canvasId, true);
    canvasNetwork.set(keptCanvasId, true);
    const token = canvasNetwork.issueToken(canvasId) ?? "";
    const keptToken = canvasNetwork.issueToken(keptCanvasId) ?? "";
    expect(canvasNetwork.canvasForToken(token)).toBe(canvasId);

    await service.purge(
      { scope: { kind: "thread", mode: "chat", threadId: ids.thread }, confirm: true },
      "local-window",
    );

    expect(canvasNetwork.canvasForToken(token)).toBeUndefined();
    expect(canvasNetwork.isAllowed(canvasId)).toBe(false);
    expect(canvasNetwork.issueToken(canvasId)).toBeUndefined();
    // Another Canvas's choice and page are untouched.
    expect(canvasNetwork.isAllowed(keptCanvasId)).toBe(true);
    expect(canvasNetwork.canvasForToken(keptToken)).toBe(keptCanvasId);
  });

  it("takes a purged Project's Canvases off the network at once", async () => {
    const { connection, journal, canvasNetwork, service } = openHarness();
    const projectId = "c1000000-0000-4000-8000-0000000000a1";
    const canvasId = decodeCanvasId("c1000000-0000-4000-8000-0000000000a3");
    seedProject(connection, projectId);
    appendCanvas(journal, String(canvasId), projectId);
    canvasNetwork.set(canvasId, true);
    const token = canvasNetwork.issueToken(canvasId) ?? "";
    expect(canvasNetwork.canvasForToken(token)).toBe(canvasId);

    await service.purge(
      { scope: { kind: "project", projectId: decodeProjectId(projectId) }, confirm: true },
      "local-window",
    );

    expect(canvasNetwork.canvasForToken(token)).toBeUndefined();
    expect(canvasNetwork.isAllowed(canvasId)).toBe(false);
    // A Canvas later made under the same identity starts from the journal: off, at version 0.
    expect(() => canvasNetwork.set(canvasId, true)).not.toThrow();
  });

  it("erases the Canvas a purged Chat thread outside every Project owned, from the journal and the live projection", async () => {
    const { connection, journal, runtime, service } = openHarness();
    const canvasId = "c1000000-0000-4000-8000-0000000000a5";
    seedFolderlessThread(journal, connection, ids.thread, "Has its own artifact", "body");
    appendCanvas(journal, canvasId, null, ids.thread);
    expect(
      runtime.canvasProjection.byThread({ mode: "chat", projectId: null, threadId: ids.thread }),
    ).toHaveLength(1);
    await service.purge(
      { scope: { kind: "thread", mode: "chat", threadId: ids.thread }, confirm: true },
      "local-window",
    );
    expect(runtime.canvasProjection.getById(decodeCanvasId(canvasId))).toBeUndefined();
    expect(
      connection
        .prepare(
          `SELECT count(*) AS remaining FROM event_journal
           WHERE aggregate_type = 'canvas' AND aggregate_id = ?`,
        )
        .get(canvasId),
    ).toEqual({ remaining: 0 });
  });
});

function seedProject(connection: SqliteConnection, projectId: string): void {
  const project = decodeProject({
    id: projectId,
    name: "Erased project",
    type: "chat",
    lifecycle: "active",
    pinned: false,
    rank: "1/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  connection
    .prepare(
      `INSERT INTO project_projection (
        project_id, schema_version, project_type, lifecycle, pinned, project_json, aggregate_version
      ) VALUES (?, 1, 'chat', 'active', 0, ?, 1)`,
    )
    .run(projectId, JSON.stringify(project));
}

function memoryEntry(projectId: string) {
  return {
    id: "c1000000-0000-4000-8000-0000000000a2",
    projectId,
    kind: "decision",
    content: "Prefers small PRs.",
    provenance: { kind: "user-authored" },
    author: { kind: "local-user", actorId: ids.actor },
    status: "active",
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function appendCanvas(
  journal: Journal,
  canvasId: string,
  projectId: string | null,
  threadId: string = "c1000000-0000-4000-8000-0000000000c1",
): void {
  const provenance = {
    mode: "chat",
    hostId: "local",
    projectId,
    threadId,
    actor: { kind: "local-user", actorId: ids.actor },
    providerInstanceId: ids.provider,
    modelId: "octant-test-model",
    createdAt: now,
  };
  const version = decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId,
    versionId: randomUUID(),
    sequence: 1,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Erasable artifact",
      provenance,
      sourceManifest: [],
      blocks: [
        {
          blockId: "block-1",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "heading",
          level: 1,
          text: "Sensitive heading",
        },
      ],
    },
    createdBy: provenance.actor,
    createdAt: now,
  });
  journal.append({
    aggregate: { aggregateType: "canvas", aggregateId: canvasId },
    expectedVersion: 0,
    events: [pending("canvas.created@1", { canvasId, version })],
  });
}

/** A journaled event with its aggregate head, as the journal itself would leave it. */
function appendRaw(
  connection: SqliteConnection,
  aggregateType: string,
  aggregateId: string,
  eventName: string,
  payload: unknown,
): void {
  const inserted = connection
    .prepare(
      `INSERT INTO event_journal (
        event_id, aggregate_type, aggregate_id, aggregate_version, event_name, event_version,
        correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
      ) VALUES (?, ?, ?, 1, ?, 1, ?, 'system', ?, ?, ?, 'local')`,
    )
    .run(
      randomUUID(),
      aggregateType,
      aggregateId,
      eventName,
      ids.correlation,
      ids.actor,
      now,
      JSON.stringify(payload),
    );
  connection
    .prepare(
      `INSERT INTO aggregate_heads (aggregate_type, aggregate_id, aggregate_version, last_sequence)
       VALUES (?, ?, 1, ?)`,
    )
    .run(aggregateType, aggregateId, Number(inserted.lastInsertRowid));
}

describe("a purged thread's presentation choices", () => {
  const purge = (service: ThreadRetentionService, mode: "chat" | "work" | "code") =>
    service.purge(
      { scope: { kind: "thread", mode, threadId: ids.thread }, confirm: true },
      "local-window",
    );

  it("leave with a purged Chat thread", async () => {
    const { connection, journal, service, forgottenPresentation } = openHarness();
    seedFolderlessThread(journal, connection, ids.thread, "Gone", "body");
    seedFolderlessThread(journal, connection, ids.other, "Kept", "body");
    await purge(service, "chat");
    expect(forgottenPresentation).toEqual([`chat:${ids.thread}`]);
  });

  it("leave with a purged Work thread", async () => {
    const projectId = "c1000000-0000-4000-8000-0000000000c1";
    const { service, forgottenPresentation } = openHarness({
      folderThreads: [{ id: ids.thread, projectId, updatedAt: now }],
    });
    await purge(service, "work");
    expect(forgottenPresentation).toEqual([`work:${ids.thread}`]);
  });

  it("leave with a purged Code thread", async () => {
    const projectId = "c1000000-0000-4000-8000-0000000000c2";
    const { connection, service, forgottenPresentation } = openHarness();
    seedProject(connection, projectId);
    connection
      .prepare(
        `INSERT INTO thread_projection (
          aggregate_type, thread_id, project_id, checkout_id, lifecycle, schema_version, thread_json,
          aggregate_version, updated_at, last_sequence
        ) VALUES ('code-thread', ?, ?, 'checkout-a', 'active', 1, '{}', 1, ?, 1)`,
      )
      .run(ids.thread, projectId, now);
    await purge(service, "code");
    expect(forgottenPresentation).toEqual([`code:${ids.thread}`]);
  });

  it("leave with the threads a host purge erased before a step stopped it", async () => {
    const projectId = "c1000000-0000-4000-8000-0000000000c3";
    const earlier = "2026-01-01T00:00:00.000Z";
    const stopped = "Octant cannot read its delegation state at /tmp/delegations.json.";
    const reached: Array<string> = [];
    const { service, forgottenPresentation } = openHarness({
      folderThreads: [
        { id: ids.thread, projectId, updatedAt: earlier },
        { id: ids.other, projectId, updatedAt: earlier },
      ],
      purgeThreadArtifacts: async ({ threadId }) => {
        reached.push(String(threadId));
        if (reached.length === 2) throw new Error(stopped);
      },
    });
    service.setWindow(
      { scope: { kind: "host" }, window: { kind: "duration-days", days: 30 } },
      "local-window",
    );

    await expect(
      service.purge({ scope: { kind: "host" }, confirm: true }, "local-window"),
    ).rejects.toThrow(stopped);
    expect(reached).toHaveLength(2);
    expect(forgottenPresentation).toEqual([`work:${reached[0]}`]);
  });

  it("are not touched when a purge erases no thread", async () => {
    const { service, forgottenPresentation } = openHarness();
    await purge(service, "chat");
    expect(forgottenPresentation).toEqual([]);
  });
});

function count(connection: SqliteConnection, sql: string): number {
  return (connection.prepare(sql).get() as { readonly count: number }).count;
}

describe("workflow records in a purge", () => {
  const projectId = "c1000000-0000-4000-8000-0000000000d1";
  const otherProjectId = "c1000000-0000-4000-8000-0000000000d2";
  const earlier = "2026-01-01T00:00:00.000Z";
  const keptThread = "c1000000-0000-4000-8000-0000000000d3";
  const runId = "c1000000-0000-4000-8000-0000000000d4";
  const otherRunId = "c1000000-0000-4000-8000-0000000000d5";

  /** A quiesce that records what it held and when each hold ended. */
  function quiesceLog(failOn?: (scope: ThreadRetentionWorkflowScope, call: number) => boolean) {
    const log: string[] = [];
    let calls = 0;
    const quiesceWorkflows = async (scope: ThreadRetentionWorkflowScope) => {
      calls += 1;
      const name =
        scope.kind === "project" ? `project:${scope.projectId}` : `thread:${scope.threadId}`;
      if (failOn?.(scope, calls) === true) {
        log.push(`refused ${name}`);
        throw new Error("A workflow run is still stopping. Try again in a moment.");
      }
      log.push(`quiet ${name}`);
      return { end: () => log.push(`end ${name}`) };
    };
    return { log, quiesceWorkflows };
  }

  function seedWorkflowRecords(connection: SqliteConnection, project: string, run: string): void {
    const definitionId = createHash("sha256").update(`definition:${project}`).digest("hex");
    appendRaw(connection, "scripted-workflow-definition", definitionId, "fixture.enabled@1", {
      definitionId,
      projectId: project,
    });
    appendRaw(connection, "scripted-workflow-run", run, "fixture.started@1", {
      runId: run,
      projectId: project,
      ownerThreadId: ids.thread,
    });
    appendRaw(connection, "scripted-workflow-thread-link", `${run}-link`, "fixture.linked@1", {
      workflowLinkedThreadId: keptThread,
      runId: run,
      projectId: project,
    });
    appendRaw(connection, "scripted-workflow-receipt", `${run}-receipt`, "fixture.receipt@1", {
      runId: run,
      projectId: project,
    });
  }

  function workflowRows(connection: SqliteConnection, project: string): number {
    return count(
      connection,
      `SELECT COUNT(*) AS count FROM event_journal
       WHERE aggregate_type LIKE 'scripted-workflow-%'
         AND json_extract(payload_json, '$.projectId') = '${project}'`,
    );
  }

  it("a Project erasure whose selection holds no thread still erases every workflow record of the Project", async () => {
    const { log, quiesceWorkflows } = quiesceLog();
    const forgotten: string[] = [];
    const { connection, service } = openHarness({
      quiesceWorkflows,
      forgetErasedAggregates: (aggregates) =>
        forgotten.push(...aggregates.map((aggregate) => aggregate.aggregateType)),
    });
    seedProject(connection, projectId);
    seedWorkflowRecords(connection, projectId, runId);
    seedWorkflowRecords(connection, otherProjectId, otherRunId);
    appendRaw(connection, "scripted-workflow-released-turn", keptThread, "fixture.released@1", {
      threadId: keptThread,
      released: [],
    });

    const report = await service.purge(
      { scope: { kind: "project", projectId: decodeProjectId(projectId) }, confirm: true },
      "local-window",
    );

    if (!("purged" in report)) throw new Error("the purge was refused");
    expect(report.purged).toEqual([]);
    expect(workflowRows(connection, projectId)).toBe(0);
    expect(workflowRows(connection, otherProjectId)).toBe(4);
    // The released turns name no Project; they stay with their thread.
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM event_journal
         WHERE aggregate_type = 'scripted-workflow-released-turn'`,
      ),
    ).toBe(1);
    expect(log).toEqual([`quiet project:${projectId}`, `end project:${projectId}`]);
    expect([...new Set(forgotten)].sort()).toEqual(
      expect.arrayContaining([
        "scripted-workflow-definition",
        "scripted-workflow-receipt",
        "scripted-workflow-run",
        "scripted-workflow-thread-link",
      ]),
    );
  });

  it("a thread the retention selection keeps gets its released turns and loses its links", async () => {
    const { quiesceWorkflows } = quiesceLog();
    const { connection, service } = openHarness({
      quiesceWorkflows,
      folderThreads: [
        { id: String(ids.thread), projectId, updatedAt: earlier },
        { id: keptThread, projectId, updatedAt: now },
      ],
    });
    seedProject(connection, projectId);
    service.setWindow(
      {
        scope: { kind: "project", projectId: decodeProjectId(projectId) },
        window: { kind: "duration-days", days: 30 },
      },
      "local-window",
    );
    seedWorkflowRecords(connection, projectId, runId);
    appendRaw(connection, "scripted-workflow-released-turn", keptThread, "fixture.released@1", {
      threadId: keptThread,
      released: [],
    });

    const report = await service.purge(
      { scope: { kind: "project", projectId: decodeProjectId(projectId) }, confirm: true },
      "local-window",
    );

    if (!("purged" in report)) throw new Error("the purge was refused");
    expect(report.purged.map((thread) => String(thread.threadId))).toEqual([String(ids.thread)]);
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM event_journal
         WHERE aggregate_type = 'scripted-workflow-thread-link'`,
      ),
    ).toBe(0);
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM event_journal
         WHERE aggregate_type = 'scripted-workflow-released-turn' AND aggregate_id = '${keptThread}'`,
      ),
    ).toBe(1);
  });

  it("quiets workflow runs before a thread loses anything and holds them until its erasure is done", async () => {
    const steps: string[] = [];
    const { log, quiesceWorkflows } = quiesceLog();
    const { connection, service } = openHarness({
      folderThreads: [{ id: String(ids.thread), projectId, updatedAt: now }],
      quiesceWorkflows: async (scope) => {
        const held = await quiesceWorkflows(scope);
        steps.push("quiet");
        return { end: () => (held.end(), steps.push("end")) };
      },
      purgeThreadArtifacts: async ({ beforeRemoval }) => {
        await beforeRemoval();
        steps.push("files removed");
      },
      forgetErasedAggregates: () => steps.push("journal erased"),
    });
    seedWorkflowRecords(connection, projectId, runId);

    await service.purge(
      { scope: { kind: "thread", mode: "work", threadId: ids.thread }, confirm: true },
      "local-window",
    );

    expect(steps).toEqual(["quiet", "files removed", "journal erased", "end"]);
    expect(log).toEqual([`quiet thread:${ids.thread}`, `end thread:${ids.thread}`]);
    // The thread owned the run, so the run went with it; the Project's definition stays.
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM event_journal WHERE aggregate_type LIKE 'scripted-workflow-%'`,
      ),
    ).toBe(1);
  });

  it("a run that cannot quiesce in time stops the purge with nothing erased, and a retry succeeds", async () => {
    let refuse = true;
    const { log, quiesceWorkflows } = quiesceLog(() => refuse);
    const removed: string[] = [];
    const { connection, service } = openHarness({
      folderThreads: [{ id: String(ids.thread), projectId, updatedAt: now }],
      quiesceWorkflows,
      purgeThreadArtifacts: async ({ beforeRemoval, threadId }) => {
        await beforeRemoval();
        removed.push(String(threadId));
      },
    });
    seedWorkflowRecords(connection, projectId, runId);
    const purge = () =>
      service.purge(
        { scope: { kind: "thread", mode: "work", threadId: ids.thread }, confirm: true },
        "local-window",
      );

    await expect(purge()).rejects.toThrow(
      "A workflow run is still stopping. Try again in a moment.",
    );
    expect(removed).toEqual([]);
    expect(service.readState().tombstones).toEqual([]);
    expect(workflowRows(connection, projectId)).toBe(4);

    refuse = false;
    await purge();
    expect(removed).toEqual([String(ids.thread)]);
    expect(workflowRows(connection, projectId)).toBe(1);
    expect(log.at(-1)).toBe(`end thread:${ids.thread}`);
  });

  it("a step thread whose removal failed after its owner was removed keeps its released turns", async () => {
    const { quiesceWorkflows } = quiesceLog(
      (scope) => scope.kind === "thread" && scope.threadId === ids.other,
    );
    const { connection, service } = openHarness({
      quiesceWorkflows,
      folderThreads: [
        { id: String(ids.thread), projectId, updatedAt: earlier },
        { id: ids.other, projectId, updatedAt: earlier },
      ],
    });
    seedProject(connection, projectId);
    service.setWindow(
      {
        scope: { kind: "project", projectId: decodeProjectId(projectId) },
        window: { kind: "duration-days", days: 30 },
      },
      "local-window",
    );
    // The owner's run claimed a turn on the step thread; a purge released it there.
    seedWorkflowRecords(connection, projectId, runId);
    appendRaw(connection, "scripted-workflow-released-turn", ids.other, "fixture.released@1", {
      threadId: ids.other,
      released: [{ mode: "work", requestId: "request-1", turnId: "turn-1" }],
    });

    const stopped = await service
      .purge(
        { scope: { kind: "project", projectId: decodeProjectId(projectId) }, confirm: true },
        "local-window",
      )
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(stopped).toBeInstanceOf(ThreadPurgeStopped);
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM event_journal WHERE aggregate_type = 'scripted-workflow-run'`,
      ),
    ).toBe(0);
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM event_journal
         WHERE aggregate_type = 'scripted-workflow-released-turn' AND aggregate_id = '${ids.other}'`,
      ),
    ).toBe(1);
  });

  it("a failure on the Project's own records after its threads were removed reports what was erased, and a retry finishes", async () => {
    let failFiles = true;
    const { quiesceWorkflows } = quiesceLog();
    const { connection, journal, service } = openHarness({
      quiesceWorkflows,
      folderThreads: [{ id: String(ids.thread), projectId, updatedAt: earlier }],
      purgeCanvasFiles: () => {
        if (failFiles) throw new Error("The artifact folder could not be removed.");
      },
    });
    seedProject(connection, projectId);
    service.setWindow(
      {
        scope: { kind: "project", projectId: decodeProjectId(projectId) },
        window: { kind: "duration-days", days: 30 },
      },
      "local-window",
    );
    seedWorkflowRecords(connection, projectId, runId);
    appendCanvas(journal, "c1000000-0000-4000-8000-0000000000d6", projectId);
    const purge = () =>
      service.purge(
        { scope: { kind: "project", projectId: decodeProjectId(projectId) }, confirm: true },
        "local-window",
      );

    const stopped = await purge().then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(stopped).toBeInstanceOf(ThreadPurgeStopped);
    if (!(stopped instanceof ThreadPurgeStopped)) throw new Error("not a stopped purge");
    expect(stopped.erasedThreads).toBe(1);
    expect(stopped.projectRecordsLeft).toBe(true);
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM event_journal WHERE aggregate_type = 'scripted-workflow-definition'`,
      ),
    ).toBe(1);

    failFiles = false;
    await purge();
    expect(workflowRows(connection, projectId)).toBe(0);
  });

  it("a failure on a second thread after the first was removed reports what was erased, and a retry finishes", async () => {
    let failSecond = true;
    const { log, quiesceWorkflows } = quiesceLog(
      (scope, call) => failSecond && scope.kind === "thread" && call === 3,
    );
    const { connection, service } = openHarness({
      quiesceWorkflows,
      folderThreads: [
        { id: String(ids.thread), projectId, updatedAt: earlier },
        { id: ids.other, projectId, updatedAt: earlier },
      ],
    });
    seedProject(connection, projectId);
    service.setWindow(
      {
        scope: { kind: "project", projectId: decodeProjectId(projectId) },
        window: { kind: "duration-days", days: 30 },
      },
      "local-window",
    );
    seedWorkflowRecords(connection, projectId, runId);
    const purge = () =>
      service.purge(
        { scope: { kind: "project", projectId: decodeProjectId(projectId) }, confirm: true },
        "local-window",
      );

    const stopped = await purge().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(stopped).toBeInstanceOf(ThreadPurgeStopped);
    if (!(stopped instanceof ThreadPurgeStopped)) throw new Error("not a stopped purge");
    expect(stopped.erasedThreads).toBe(1);
    expect(stopped.projectRecordsLeft).toBe(true);
    expect(stopped.message).toContain(
      "It erased 1 thread first; the Project's own records are not erased yet. Run the purge again to finish.",
    );
    // The Project's own workflow records wait for the retry; every hold has ended.
    expect(
      count(
        connection,
        `SELECT COUNT(*) AS count FROM event_journal WHERE aggregate_type = 'scripted-workflow-definition'`,
      ),
    ).toBe(1);
    expect(log.filter((line) => line.startsWith("quiet")).length).toBe(
      log.filter((line) => line.startsWith("end")).length,
    );

    failSecond = false;
    await purge();
    expect(workflowRows(connection, projectId)).toBe(0);
    expect(service.readState().tombstones).toHaveLength(2);
  });
});
