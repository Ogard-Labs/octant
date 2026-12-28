import { readAgentThread } from "../threadReadAuthority";
import { readThreadRoutes } from "./threadIdentity";
import { FolderThreadProjection } from "../work/folderThreadProjection";
import { randomUUID } from "node:crypto";
import { decodeThreadId, type Thread } from "@octant/contracts/thread";
import { threadRoute } from "@octant/domain/thread-policy";
import { describe, expect, it } from "vitest";
import { readThreadWithoutFolder, ChatProjection } from "./chatProjection";
import { readThreadWithCheckout, CodeProjection } from "./codeProjection";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { Journal } from "./journal";
import { catchUpProjection, rebuildProjections } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import { FolderThreadEvents, readThread } from "./threadProjection";

const now = "2026-12-28T09:00:00.000Z";
const id = decodeThreadId("00000000-0000-4000-8000-000000000001");
const projectId = "00000000-0000-4000-8000-000000000002";
const otherId = decodeThreadId("00000000-0000-4000-8000-000000000003");
const checkoutId = "00000000-0000-4000-8000-000000000004";
const base = {
  id,
  title: "Notes",
  lifecycle: "active",
  providerInstanceId: "00000000-0000-4000-8000-000000000005",
  modelId: "model",
  pinned: true,
  version: 1,
  createdAt: now,
  updatedAt: now,
};
const text = {
  ...base,
  researchEnabled: false,
  researchRouting: "automatic",
  personalityInstructions: "Be concise.",
  toolsOff: true,
  restartContinuationOff: true,
};
const folder = { ...base, id: otherId, projectId };
const checkout = {
  ...base,
  id: decodeThreadId("00000000-0000-4000-8000-000000000006"),
  projectId,
  checkoutId,
  bindingRevisionId: "00000000-0000-4000-8000-000000000007",
  repositoryId: "repo_" + "1".repeat(64),
  linkedCheckouts: [
    {
      checkoutId: "00000000-0000-4000-8000-000000000008",
      repositoryId: "repo_" + "2".repeat(64),
      label: "App",
    },
  ],
  workingDirectory: "packages/server",
  modelOptionValues: { effort: "high" },
  profileId: "00000000-0000-4000-8000-000000000009",
  profileContext: { displayName: "Reviewer", approvedSkillIds: ["review"] },
  toolConstraints: ["read", "search"],
  strict: true,
  autoApprove: true,
  coordinator: true,
  coordinatorBounds: { rounds: 2 },
  coordinatorDoneWhen: { items: [{ kind: "thread-done", threadId: otherId }] },
  unlinkedPullRequests: [{ owner: "team", repository: "project", number: 7, unlinkedAt: now }],
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "review",
    remoteName: "origin",
    proposedBaseRepository: "team/project",
    proposedBaseBranch: "main",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
};
function journalFor(connection: SqliteConnection) {
  const { events, projections } = createPhase1RuntimeRegistries();
  return new Journal({ connection, registry: events, projections, clock: () => now });
}
function event(eventName: string, thread: unknown, kind = "thread-created") {
  return {
    eventName,
    eventId: randomUUID(),
    eventVersion: 1,
    correlationId: randomUUID(),
    actor: { kind: "system" as const, actorId: randomUUID() },
    occurredAt: now,
    payload: { kind, thread },
  };
}

describe("one thread projection", () => {
  it("projects every existing event format into the same table and rebuilds twice without changing access", () => {
    const db = openSqlite(":memory:");
    try {
      applyMigrations(db, MIGRATIONS, () => now);
      const journal = journalFor(db);
      const inputs = [
        ["chat", text],
        ["work", folder],
        ["code", checkout],
      ] as const;
      for (const [route, thread] of inputs)
        journal.append({
          aggregate: { aggregateType: route + "-thread", aggregateId: thread.id },
          expectedVersion: 0,
          events: [event(route + ".thread-created@1", thread)],
        });
      const source = { readThread: (threadId: Thread["id"]) => readThread(db, threadId) };
      expect(readAgentThread(source, "not-an-id")).toBeUndefined();
      expect(readAgentThread(source, id)).toBeUndefined();
      expect(readAgentThread(source, otherId)).toMatchObject({ id: otherId, projectId });
      const live = new FolderThreadProjection(db);
      expect(live.read(otherId)).toEqual({ ...folder, access: "ask-first" });
      expect(live.read(id)).toBeUndefined();
      const changed = { ...folder, version: 2, access: "plan", title: "Review" };
      journal.append({
        aggregate: { aggregateType: "work-thread", aggregateId: otherId },
        expectedVersion: 1,
        events: [event("work.thread-updated@1", changed, "thread-updated")],
      });
      const snapshot = () => db.prepare("SELECT * FROM thread_projection ORDER BY thread_id").all();
      const rows = snapshot();
      expect(rows).toHaveLength(3);
      for (let pass = 0; pass < 3; pass++) {
        if (pass > 0)
          rebuildProjections({
            connection: db,
            journal,
            projections: [new ChatProjection(), new CodeProjection(), new FolderThreadEvents()],
            clock: () => now,
          });
        expect(snapshot()).toEqual(rows);
        const records: Thread[] = [];
        for (const [route, source] of inputs) {
          const thread = readThread(db, source.id);
          if (!thread) throw new Error("Lost a thread");
          expect(threadRoute(thread)).toBe(route);
          expect(thread).toEqual(source === folder ? changed : source);
          records.push(thread);
        }
        expect(readThreadRoutes(db, [id, otherId, checkout.id])).toEqual(
          new Map<string, string>([
            [id, "chat"],
            [otherId, "work"],
            [checkout.id, "code"],
          ]),
        );
        expect(live.read(otherId)).toEqual(changed);
        expect(live.list()).toEqual([changed]);
        expect(readThreadWithoutFolder(db, id)).toEqual(records[0]);
        expect(readThreadWithCheckout(db, checkout.id)).toEqual(records[2]);
        expect(readThreadWithCheckout(db, id)).toBeUndefined();
        expect(readThreadWithoutFolder(db, checkout.id)).toBeUndefined();
        expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      }
    } finally {
      db.close();
    }
  });

  it("upgrades a populated database, retaining transcript keys, old settings, and both sides of a historical ID collision", () => {
    const db = openSqlite(":memory:");
    try {
      db.pragma("foreign_keys = ON");
      applyMigrations(
        db,
        MIGRATIONS.filter(({ version }) => version < 149),
        () => now,
      );
      db.prepare(
        "INSERT INTO chat_thread_projection VALUES (?, NULL, 'active', 1, ?, 1, ?, 1)",
      ).run(id, JSON.stringify(text), now);
      db.prepare("INSERT INTO chat_turn_projection VALUES (?, ?, 1, 1, '{}', 1, ?, 2)").run(
        randomUUID(),
        id,
        now,
      );
      const { outcomeKind: _old, ...legacyTarget } = checkout.deliveryTarget;
      db.prepare(
        "INSERT INTO code_thread_projection VALUES (?, ?, ?, 'active', 1, ?, 1, ?, 3)",
      ).run(
        id,
        projectId,
        checkoutId,
        JSON.stringify({ ...checkout, id, deliveryTarget: legacyTarget }),
        now,
      );
      db.prepare(`INSERT INTO event_journal(event_id,aggregate_type,aggregate_id,aggregate_version,event_name,event_version,correlation_id,actor_kind,actor_id,occurred_at,payload_json,host_id)
        VALUES (?, 'work-thread', ?, 1, 'work.thread-created@1', 1, ?, 'system', ?, ?, ?, 'local')`).run(
        randomUUID(),
        otherId,
        randomUUID(),
        randomUUID(),
        now,
        JSON.stringify({ kind: "thread-created", thread: folder }),
      );
      const history = db.prepare("SELECT * FROM event_journal").all();
      applyMigrations(db, MIGRATIONS, () => now);
      expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
      expect(db.pragma("defer_foreign_keys", { simple: true })).toBe(0);
      expect(() =>
        db
          .prepare("INSERT INTO chat_turn_projection VALUES (?, ?, 1, 1, '{}', 1, ?, 2)")
          .run(randomUUID(), otherId, now),
      ).toThrow();
      const journal = journalFor(db);
      const projection = new FolderThreadEvents();
      for (let i = 0; i < 2; i++)
        catchUpProjection({ connection: db, projection, journal, clock: () => now });
      expect(readThread(db, id)).toBeUndefined();
      expect(
        readAgentThread({ readThread: (threadId) => readThread(db, threadId) }, id),
      ).toBeUndefined();
      expect(readThreadRoutes(db, [id, otherId])).toEqual(new Map([[otherId, "work"]]));
      expect(readThreadWithoutFolder(db, id)).toEqual(text);
      expect(readThreadWithCheckout(db, id)).toEqual({
        ...checkout,
        id,
        deliveryTarget: { ...legacyTarget, outcomeKind: "local-implementation" },
      });
      expect(readThread(db, otherId)).toEqual({ ...folder, access: "ask-first" });
      expect(db.prepare("SELECT thread_id FROM chat_turn_projection").all()).toEqual([
        { thread_id: id },
      ]);
      expect(db.prepare("SELECT * FROM event_journal").all()).toEqual(history);
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(db.prepare("SELECT COUNT(*) AS n FROM thread_projection").get()).toEqual({ n: 3 });
    } finally {
      db.close();
    }
  });

  it("rejects mismatched streams and snapshot columns and never guesses when a competing stream appears", () => {
    const db = openSqlite(":memory:");
    try {
      applyMigrations(db, MIGRATIONS, () => now);
      const journal = journalFor(db);
      expect(() =>
        journal.append({
          aggregate: { aggregateType: "work-thread", aggregateId: id },
          expectedVersion: 0,
          events: [event("work.thread-created@1", folder)],
        }),
      ).toThrow();
      expect(readThread(db, id)).toBeUndefined();
      expect(readThread(db, otherId)).toBeUndefined();
      journal.append({
        aggregate: { aggregateType: "chat-thread", aggregateId: id },
        expectedVersion: 0,
        events: [event("chat.thread-created@1", text)],
      });
      db.prepare("UPDATE thread_projection SET project_id = ? WHERE thread_id = ?").run(
        projectId,
        id,
      );
      expect(() => readThread(db, id)).toThrow(/inconsistent/i);
      db.prepare("UPDATE thread_projection SET project_id = NULL WHERE thread_id = ?").run(id);
      expect(readThread(db, id)).toEqual(text);
      db.prepare(`INSERT INTO event_journal(event_id,aggregate_type,aggregate_id,aggregate_version,event_name,event_version,correlation_id,actor_kind,actor_id,occurred_at,payload_json,host_id)
        VALUES (?, 'code-thread', ?, 1, 'fixture.legacy@1', 1, ?, 'system', ?, ?, '{}', 'local')`).run(
        randomUUID(),
        id,
        randomUUID(),
        randomUUID(),
        now,
      );
      expect(readThread(db, id)).toBeUndefined();
      expect(readThreadRoutes(db, [id])).toEqual(new Map());
    } finally {
      db.close();
    }
  });
});
