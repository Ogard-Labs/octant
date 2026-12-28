import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import {
  GlobalSequence,
  OCTANT_IMPORT_AGGREGATE_ID,
  OCTANT_IMPORT_AGGREGATE_TYPE,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { AggregateHeadsProjection } from "./aggregateHeadsProjection";
import { ContextProjection } from "./contextProjection";
import { Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { rebuildProjections } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { SpendCeilingProjection } from "./spendCeilingProjection";
import { openSqlite, type SqliteConnection } from "./sqlitePort";

const now = "2026-12-28T09:00:00.000Z";
const clock = () => now;

function beforeUpgrade(db: SqliteConnection) {
  applyMigrations(
    db,
    MIGRATIONS.filter(({ version }) => version < 150),
    clock,
  );
  const insert = db.prepare(`INSERT INTO event_journal (
    event_id, aggregate_type, aggregate_id, aggregate_version, event_name, event_version,
    correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
  ) VALUES (?, ?, ?, ?, ?, 1, ?, 'system', ?, ?, ?, 'local')`);
  return (type: string, id: string, name: string, payload: unknown, version = 1) => {
    const result = insert.run(
      randomUUID(),
      type,
      id,
      version,
      name,
      randomUUID(),
      randomUUID(),
      now,
      JSON.stringify(payload),
    );
    db.prepare(`INSERT INTO aggregate_heads VALUES (?, ?, ?, ?)
      ON CONFLICT (aggregate_type, aggregate_id) DO UPDATE SET
      aggregate_version = excluded.aggregate_version, last_sequence = excluded.last_sequence`).run(
      type,
      id,
      version,
      result.lastInsertRowid,
    );
    return result.lastInsertRowid;
  };
}

describe("saved thread references", () => {
  it("keeps the context, spending policy, media, promotion and import references on their original thread", () => {
    const db = openSqlite(":memory:");
    try {
      const append = beforeUpgrade(db);
      const threadId = randomUUID();
      const providerInstanceId = randomUUID();
      const projectId = randomUUID();
      const subject = { aggregateType: "code-thread", aggregateId: threadId };
      const manifest = {
        id: randomUUID(),
        subject,
        providerInstanceId,
        modelId: "model",
        entries: [],
        overrides: { pinnedEntryIds: [], excludedEntryIds: [] },
        createdAt: now,
      };
      const reservation = {
        id: randomUUID(),
        subject,
        providerInstanceId,
        modelId: "model",
        state: "reserved",
        estimatedTokens: 20,
        requests: 1,
        createdAt: now,
        updatedAt: now,
      };
      const first = append("context-ledger", threadId, "context.manifest-created@1", { manifest });
      const second = append(
        "context-ledger",
        threadId,
        "context.capacity-reservation-updated@1",
        { reservation },
        2,
      );
      db.prepare("INSERT INTO context_manifest_projection VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)").run(
        manifest.id,
        subject.aggregateType,
        threadId,
        providerInstanceId,
        "model",
        JSON.stringify(manifest),
        now,
        first,
      );
      db.prepare(
        "INSERT INTO context_capacity_projection VALUES (?, ?, ?, ?, ?, 'reserved', 1, ?, ?, ?)",
      ).run(
        reservation.id,
        subject.aggregateType,
        threadId,
        providerInstanceId,
        "model",
        JSON.stringify(reservation),
        now,
        second,
      );
      const originalText = '{"aggregateType":"code-thread","threadKind":"chat-thread"}';
      db.prepare("INSERT INTO context_summary_content_store VALUES (?, ?, ?, ?, ?)").run(
        randomUUID(),
        subject.aggregateType,
        threadId,
        originalText,
        now,
      );
      const scope = { kind: "thread", threadType: "code-thread", threadId };
      const ceiling = {
        scope,
        window: { kind: "lifetime" },
        policy: { turnBudget: 3 },
        version: 1,
        setBy: { kind: "local-user", actorId: randomUUID() },
        setAt: now,
      };
      const limit = append("spend-ceiling", threadId, "spend.ceiling-set@1", { ceiling });
      db.prepare(
        "INSERT INTO spend_ceiling_projection VALUES ('thread', ?, ?, ?, ?, NULL, ?, ?, 1, ?)",
      ).run(
        threadId,
        scope.threadType,
        JSON.stringify(ceiling.window),
        JSON.stringify(ceiling.policy),
        now,
        JSON.stringify(ceiling.setBy),
        limit,
      );
      const turn = {
        reservationId: reservation.id,
        threadType: "code-thread",
        threadId,
        projectId,
        startedAt: now,
        settledAt: now,
        runTimeMs: 25,
      };
      const settled = append("spend-turn", reservation.id, "spend.turn-recorded@1", turn);
      db.prepare("INSERT INTO spend_turn_projection VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
        turn.reservationId,
        turn.threadType,
        threadId,
        projectId,
        now,
        now,
        turn.runTimeMs,
        settled,
      );

      const job = {
        id: randomUUID(),
        status: "queued",
        threadKind: "code-thread",
        scopeId: threadId,
        profileInstanceId: providerInstanceId,
        modelId: "model",
        promptHash: "a".repeat(64),
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      append("image-job", job.id, "image.job-queued@1", { job: { ...job, artifacts: [] } });
      const video = {
        ...job,
        id: randomUUID(),
        driverKind: "gemini-video",
        providerCopy: "none",
        options: { durationSeconds: 5, resolution: "720p", aspectRatio: "16:9", audio: false },
        imageCount: 0,
        estimatedCostUsdMicros: "unknown",
      };
      append("video-job", video.id, "video.job-queued@1", { job: video });
      const proposal = {
        proposalId: randomUUID(),
        originProjectId: randomUUID(),
        targetCodeProjectId: projectId,
        selectedContext: { summary: originalText, artifactRefs: ["artifact-1"] },
        status: "approved",
        version: 1,
        proposedCodeExecutionPolicy: "approval-gated",
        proposedCodePermissionPersistence: "current-session",
        proposedBy: ceiling.setBy,
        proposedAt: now,
        decidedAt: now,
        linkedCodeThreadId: threadId,
      };
      append("work-promotion", proposal.proposalId, "work.promotion-recorded@1", {
        kind: "approved",
        proposal,
        linkedCodeThreadId: threadId,
      });
      const heldBack = [
        "chat-thread",
        "code-thread-repositories",
        "code-thread-follow-up",
        "project",
        "work-thread",
      ].map((aggregateType) => ({ aggregateType, aggregateId: randomUUID() }));
      append(
        OCTANT_IMPORT_AGGREGATE_TYPE,
        OCTANT_IMPORT_AGGREGATE_ID,
        "data.octant-import-recorded@1",
        {
          importId: randomUUID(),
          octantMark: 20,
          copies: [],
          conflicts: [],
          heldBack,
          counts: { events: 20, threads: 1, contentRows: 0, settled: 0 },
          codeThreadIds: [threadId],
        },
      );

      applyMigrations(db, MIGRATIONS, clock);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection: db,
        registry: runtime.events,
        projections: runtime.projections,
        clock,
      });
      const migrated = { aggregateType: "thread.checkout", aggregateId: threadId };
      const events = journal.replay({
        afterSequence: Schema.decodeUnknownSync(GlobalSequence)(0),
        limit: 20,
      });
      expect(events.map((event) => event.payload)).toMatchObject([
        { manifest: { subject: migrated } },
        { reservation: { subject: migrated } },
        { ceiling: { scope: { ...scope, threadType: "thread.checkout" } } },
        { ...turn, threadType: "thread.checkout" },
        { job: { ...job, threadKind: "thread.checkout" } },
        { job: { ...video, threadKind: "thread.checkout" } },
        {
          linkedCheckoutThreadId: threadId,
          proposal: { linkedCheckoutThreadId: threadId, selectedContext: proposal.selectedContext },
        },
        {
          checkoutThreadIds: [threadId],
          heldBack: [
            "thread.text",
            "checkout-repositories",
            "checkout-follow-up",
            "project",
            "thread.folder",
          ].map((aggregateType, i) => ({ ...heldBack[i], aggregateType })),
        },
      ]);
      for (const replay of [false, true]) {
        if (replay)
          rebuildProjections({
            connection: db,
            journal,
            clock,
            projections: [
              new AggregateHeadsProjection(),
              new ContextProjection(),
              new SpendCeilingProjection(),
            ],
          });
        expect(
          db
            .prepare(
              "SELECT subject_type, json_extract(manifest_json, '$.subject.aggregateType') AS source FROM context_manifest_projection",
            )
            .get(),
        ).toEqual({ subject_type: "thread.checkout", source: "thread.checkout" });
        expect(
          db
            .prepare(
              "SELECT subject_type, json_extract(reservation_json, '$.subject.aggregateType') AS source FROM context_capacity_projection",
            )
            .get(),
        ).toEqual({ subject_type: "thread.checkout", source: "thread.checkout" });
        expect(
          db.prepare("SELECT subject_type, body_text FROM context_summary_content_store").get(),
        ).toEqual({ subject_type: "thread.checkout", body_text: originalText });
        expect(
          db
            .prepare("SELECT thread_type, scope_key, policy_json FROM spend_ceiling_projection")
            .get(),
        ).toEqual({
          thread_type: "thread.checkout",
          scope_key: threadId,
          policy_json: JSON.stringify(ceiling.policy),
        });
        expect(
          db.prepare("SELECT thread_type, thread_id, run_time_ms FROM spend_turn_projection").get(),
        ).toEqual({ thread_type: "thread.checkout", thread_id: threadId, run_time_ms: 25 });
      }
    } finally {
      db.close();
    }
  });

  it("keeps a terminal action linked to its folder without changing the action name or directory", () => {
    const db = openSqlite(":memory:");
    try {
      const append = beforeUpgrade(db);
      const terminalId = randomUUID();
      const threadId = randomUUID();
      const action = { actionId: randomUUID(), name: "workThreadId", folder: "/tmp/work-thread" };
      const started = {
        kind: "project-terminal-started",
        projectId: randomUUID(),
        terminalId,
        windowId: randomUUID(),
        bindingRevisionId: randomUUID(),
        posture: "approval-gated",
        startedAt: now,
        program: "provider",
      };
      append("project-terminal", terminalId, "code.project-terminal-started@1", {
        ...started,
        action: { ...action, workThreadId: threadId },
      });
      applyMigrations(db, MIGRATIONS, clock);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection: db,
        registry: runtime.events,
        projections: runtime.projections,
        clock,
      });
      expect(journal.inspectCompatibility()).toEqual({ compatible: true });
      const row = db.prepare("SELECT payload_json FROM event_journal").get() as {
        readonly payload_json: string;
      };
      expect(JSON.parse(row.payload_json)).toEqual({
        ...started,
        action: { ...action, folderThreadId: threadId },
      });
    } finally {
      db.close();
    }
  });

  it("keeps separate version histories when an older store used the same UUID twice", () => {
    const db = openSqlite(":memory:");
    try {
      const append = beforeUpgrade(db);
      const id = randomUUID();
      for (const type of ["chat", "code"]) {
        append(`${type}-thread`, id, `${type}.thread-created@1`, { thread: { id } });
      }
      applyMigrations(db, MIGRATIONS, clock);
      expect(
        db
          .prepare(`SELECT j.stream, j.aggregate_id, j.aggregate_version FROM event_journal j
        JOIN aggregate_heads h ON h.stream = j.stream AND h.aggregate_id = j.aggregate_id
        AND h.last_sequence = j.global_sequence WHERE j.aggregate_type = 'thread' ORDER BY j.global_sequence`)
          .all(),
      ).toEqual(
        ["thread.text", "thread.checkout"].map((stream) => ({
          stream,
          aggregate_id: id,
          aggregate_version: 1,
        })),
      );
    } finally {
      db.close();
    }
  });

  it("refuses to reinterpret an event recorded on a different resource", () => {
    const db = openSqlite(":memory:");
    try {
      const append = beforeUpgrade(db);
      append("chat-thread", randomUUID(), "code.thread-created@1", {});
      expect(() => applyMigrations(db, MIGRATIONS, clock)).toThrow();
      expect(db.prepare("SELECT aggregate_type, event_name FROM event_journal").get()).toEqual({
        aggregate_type: "chat-thread",
        event_name: "code.thread-created@1",
      });
      expect(db.prepare("SELECT max(version) AS version FROM schema_migrations").get()).toEqual({
        version: 149,
      });
    } finally {
      db.close();
    }
  });
});
