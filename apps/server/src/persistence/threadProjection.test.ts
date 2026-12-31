import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeWindowId } from "@octant/contracts/shell";
import { defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { AggregateHeadsProjection } from "./aggregateHeadsProjection";
import {
  readShellSettings,
  readWindowWorkspace,
  SHELL_SETTINGS_AGGREGATE_ID,
  ShellProjection,
} from "./shellProjection";
import { migrateStoreWithBackup } from "./migrationBackup";
import { type ThreadRoute, THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import { selectedThreadRepositories } from "../checkout/threadRepositorySelections";
import { readAgentThread } from "../threadReadAuthority";
import { readThreadRoutes } from "./threadIdentity";
import { FolderThreadProjection } from "../folder/folderThreadProjection";
import { randomUUID } from "node:crypto";
import { decodeThreadId, type Thread } from "@octant/contracts/thread";
import { threadRoute } from "@octant/domain/thread-policy";
import { describe, expect, it } from "vitest";
import { readThreadWithoutFolder, FolderlessThreadProjection } from "./folderlessThreadProjection";
import { readThreadWithCheckout, CheckoutThreadProjection } from "./checkoutThreadProjection";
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
const folder = { ...base, id: otherId, projectId, access: "ask-first" };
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
  linkedPullRequests: [{ owner: "team", repository: "project", number: 8, linkedAt: now }],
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
  it("upgrades a populated store once, protects the backup, and replays all three bindings with the same identities", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-thread-upgrade-"));
    const databasePath = join(directory, "store.sqlite3");
    const options = {
      databasePath,
      dataDirectory: directory,
      clock: () => now,
      migrations: MIGRATIONS,
    };
    const windowId = decodeWindowId(randomUUID());
    const workspace = defaultWindowWorkspace(windowId);
    const savedPane = (mode: ThreadRoute, kind: string, threadId: string) => ({
      ...workspace.layouts[mode],
      surface: {
        id: randomUUID(),
        kind,
        mode,
        threadId,
        title: "chat-thread / work-thread / code-thread",
      },
    });
    const settings = {
      chatEnabled: false,
      workEnabled: true,
      sidebarWidth: 320,
      contextSidebarWidth: 360,
      lastContextSurface: "project-memory",
      sidebarMaterial: "opaque",
      modeSwitcherPresentation: "dropdown",
    };
    const preview = {
      kind: "preview",
      mode: "code",
      id: randomUUID(),
      title: "code-thread.txt",
      projectId,
      targetId: randomUUID(),
      hostId: randomUUID(),
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "code-thread.txt",
    };
    const layout = {
      ...workspace,
      version: 1,
      stowedLayouts: [
        {
          context: workspace.contextByMode.code,
          activePaneId: workspace.activePaneIds.code,
          layout: {
            ...workspace.layouts.code,
            surface: { ...preview, boundCodeThreadId: checkout.id },
          },
        },
      ],
      layouts: {
        chat: savedPane("chat", "chat-thread", id),
        work: savedPane("work", "work-thread", otherId),
        code: savedPane("code", "code-overview", checkout.id),
      },
    };
    const noFolder = {
      ...text,
      title: "work.thread-created@1",
      personalityInstructions: '{"kind":"code-thread","boundCodeThreadId":"old"}',
    };
    const { access: _missing, ...oldFolder } = folder;
    const { outcomeKind: _outcome, ...deliveryTarget } = checkout.deliveryTarget;
    const oldCheckout = { ...checkout, deliveryTarget };
    const rewindId = randomUUID();
    const fromRequestId = randomUUID();
    const rewind = {
      kind: "thread-rewound",
      threadId: otherId,
      rewindId,
      fromRequestId,
      removedRequestIds: [fromRequestId],
      rewoundAt: now,
    };
    const selection = {
      threadId: checkout.id,
      threadVersion: 1,
      projectId,
      bindingRevisionId: checkout.bindingRevisionId,
      primaryCheckoutId: checkoutId,
      repositories: [
        {
          canonicalRoot: "/projects/app",
          repositoryId: checkout.linkedCheckouts[0]!.repositoryId,
          checkoutId: checkout.linkedCheckouts[0]!.checkoutId,
          fileAccess: "read",
          agentAccess: "off",
          device: "1",
          inode: "2",
        },
      ],
    };
    const inputs = [
      ["chat-thread", id, "chat.thread-created@1", { kind: "thread-created", thread: noFolder }],
      [
        "work-thread",
        otherId,
        "work.thread-created@1",
        { kind: "thread-created", thread: oldFolder },
      ],
      [
        "code-thread",
        checkout.id,
        "code.thread-created@1",
        { kind: "thread-created", thread: oldCheckout },
      ],
      ["window-workspace", windowId, "workspace.layout-replaced", { workspace: layout }],
      ["shell-settings", SHELL_SETTINGS_AGGREGATE_ID, "shell.settings-replaced", { settings }],
      ["work-turn", rewindId, "work.thread-rewound@1", rewind],
      ["code-thread-repositories", checkout.id, "code.thread-repositories-selected@1", selection],
    ] as const;
    const seeded = openSqlite(databasePath);
    try {
      applyMigrations(
        seeded,
        MIGRATIONS.filter(({ version }) => version <= 149),
        () => now,
      );
      const append = seeded.prepare(`INSERT INTO event_journal (
        event_id, aggregate_type, aggregate_id, aggregate_version, event_name, event_version,
        correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
      ) VALUES (?, ?, ?, 1, ?, 1, ?, 'system', ?, ?, ?, 'local')`);
      for (const [type, threadId, name, payload] of inputs) {
        const result = append.run(
          randomUUID(),
          type,
          threadId,
          name,
          randomUUID(),
          randomUUID(),
          now,
          JSON.stringify(payload),
        );
        seeded
          .prepare("INSERT INTO aggregate_heads VALUES (?, ?, 1, ?)")
          .run(type, threadId, result.lastInsertRowid);
      }
      for (const [type, thread] of [
        ["chat-thread", noFolder],
        ["work-thread", oldFolder],
        ["code-thread", oldCheckout],
      ] as const) {
        seeded
          .prepare(`INSERT INTO thread_projection VALUES (?, ?, ?, ?, 'active', 1, ?, 1, ?, ?)`)
          .run(
            thread.id,
            type,
            "projectId" in thread ? thread.projectId : null,
            "checkoutId" in thread ? thread.checkoutId : null,
            JSON.stringify(thread),
            now,
            type === "chat-thread" ? 1 : type === "work-thread" ? 2 : 3,
          );
      }
      seeded
        .prepare("INSERT INTO window_workspace_projection VALUES (?, 1, ?, 1)")
        .run(windowId, JSON.stringify(layout));
      seeded
        .prepare("INSERT INTO shell_settings_projection VALUES ('shell-settings', 1, ?, 1)")
        .run(JSON.stringify(settings));
    } finally {
      seeded.close();
    }

    const journalMetadata = (db: SqliteConnection) =>
      db
        .prepare(`
      SELECT event_id, global_sequence, aggregate_id, aggregate_version, event_version,
             correlation_id, causation_id, actor_id, actor_kind, occurred_at, host_id
      FROM event_journal ORDER BY global_sequence`)
        .all();
    const before = openSqlite(databasePath);
    const original = journalMetadata(before);
    before.close();
    const readAll = (db: SqliteConnection) => [
      readThread(db, id),
      readThread(db, otherId),
      readThread(db, checkout.id),
    ];
    let live: SqliteConnection | undefined;
    try {
      // A failure after either rewrite restores the original store, even
      // after the first rewrite has already committed.
      for (const failedVersion of [150, 151]) {
        const interrupted = MIGRATIONS.map((step) =>
          step.version === failedVersion
            ? { ...step, sql: step.sql + " INSERT INTO deliberate_failure VALUES (1);" }
            : step,
        );
        expect(() => migrateStoreWithBackup({ ...options, migrations: interrupted })).toThrow(
          expect.objectContaining({ restored: true, fromVersion: 149 }),
        );
        live = openSqlite(databasePath);
        expect(journalMetadata(live)).toEqual(original);
        expect(
          live.prepare("SELECT aggregate_type FROM event_journal ORDER BY global_sequence").all(),
        ).toEqual(inputs.map(([aggregate_type]) => ({ aggregate_type })));
        expect(
          live.prepare("SELECT workspace_json FROM window_workspace_projection").get(),
        ).toEqual({
          workspace_json: JSON.stringify(layout),
        });
        live.close();
        live = undefined;
      }

      const startup = migrateStoreWithBackup(options);
      live = startup.connection;
      expect(startup).toMatchObject({
        outcome: "upgraded",
        backupProtected: true,
        status: {
          appliedVersions: MIGRATIONS.map(({ version }) => version).filter(
            (version) => version > 149,
          ),
        },
      });
      expect(journalMetadata(live)).toEqual(original);
      expect(
        live
          .prepare(`SELECT aggregate_type, stream, event_name FROM event_journal
        WHERE aggregate_type = 'thread' ORDER BY global_sequence`)
          .all(),
      ).toEqual(
        Object.values(THREAD_STREAM_BY_ROUTE).map((stream) => ({
          aggregate_type: "thread",
          stream,
          event_name: "thread.created@1",
        })),
      );
      expect(
        live
          .prepare(
            `SELECT stream FROM aggregate_heads WHERE aggregate_type = 'thread' ORDER BY last_sequence`,
          )
          .all(),
      ).toEqual(Object.values(THREAD_STREAM_BY_ROUTE).map((stream) => ({ stream })));
      expect(
        live
          .prepare(
            "SELECT name FROM sqlite_master WHERE name IN ('chat_thread_projection','code_thread_projection')",
          )
          .all(),
      ).toEqual([]);
      const expected = [
        noFolder,
        folder,
        { ...checkout, deliveryTarget: { ...deliveryTarget, outcomeKind: "local-implementation" } },
      ];
      const expectedPanes = Object.values(layout.layouts).map((pane) => ({
        ...pane.surface,
        kind: "thread",
      }));
      const journal = journalFor(live);
      for (let pass = 0; pass < 3; pass++) {
        if (pass !== 0)
          rebuildProjections({
            connection: live,
            journal,
            projections: [
              new AggregateHeadsProjection(),
              new FolderlessThreadProjection(),
              new CheckoutThreadProjection(),
              new FolderThreadEvents(),
              new ShellProjection(),
            ],
            clock: () => now,
          });
        expect(readAll(live)).toEqual(expected);
        expect(
          journal.latestAggregateEvent({ aggregateType: "work-turn", aggregateId: rewindId }),
        ).toMatchObject({ eventName: "thread.folder-rewound@1", payload: rewind });
        const bound = readThreadWithCheckout(live, checkout.id);
        if (!bound) throw new Error("Expected the original checkout");
        expect(
          selectedThreadRepositories(bound, (ref) => journal.latestAggregateEvent(ref)),
        ).toEqual({ version: 1, repositories: selection.repositories });
        const saved = readWindowWorkspace(live, windowId)?.workspace;
        expect(saved?.stowedLayouts[0]?.layout).toMatchObject({
          surface: { ...preview, checkoutThreadId: checkout.id },
        });
        expect(readShellSettings(live)?.settings).toMatchObject({
          textThreadsEnabled: false,
          folderThreadsEnabled: true,
          sidebarWidth: 320,
        });
        const panes = saved?.layouts;
        expect(
          Object.values(panes ?? {}).map((pane) => pane.kind === "pane" && pane.surface),
        ).toEqual(expectedPanes);
        expect(live.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      }
      const checkoutUpdate = { ...expected[2], title: "Changed after upgrade", version: 2 };
      journal.append({
        aggregate: { aggregateType: "thread.checkout", aggregateId: checkout.id },
        expectedVersion: 1,
        events: [event("thread.updated@1", checkoutUpdate, "thread-updated")],
      });
      expect(readThread(live, checkout.id)).toEqual(checkoutUpdate);
      const after = journalMetadata(live);
      live.close();
      live = undefined;

      const restart = migrateStoreWithBackup(options);
      live = restart.connection;
      expect(restart).toMatchObject({
        outcome: "up-to-date",
        backupProtected: false,
        status: { appliedVersions: [] },
      });
      expect(journalMetadata(live)).toEqual(after);
      expect(readAll(live)).toEqual([noFolder, folder, checkoutUpdate]);
      expect(live.pragma("integrity_check", { simple: true })).toBe("ok");
    } finally {
      live?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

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
          aggregate: { aggregateType: THREAD_STREAM_BY_ROUTE[route], aggregateId: thread.id },
          expectedVersion: 0,
          events: [event("thread.created@1", thread)],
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
        aggregate: { aggregateType: "thread.folder", aggregateId: otherId },
        expectedVersion: 1,
        events: [event("thread.updated@1", changed, "thread-updated")],
      });
      const snapshot = () => db.prepare("SELECT * FROM thread_projection ORDER BY thread_id").all();
      const rows = snapshot();
      expect(rows).toHaveLength(3);
      for (let pass = 0; pass < 3; pass++) {
        if (pass > 0)
          rebuildProjections({
            connection: db,
            journal,
            projections: [
              new FolderlessThreadProjection(),
              new CheckoutThreadProjection(),
              new FolderThreadEvents(),
            ],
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
          .prepare("INSERT INTO text_turn_projection VALUES (?, ?, 1, 1, '{}', 1, ?, 2)")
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
      expect(db.prepare("SELECT thread_id FROM text_turn_projection").all()).toEqual([
        { thread_id: id },
      ]);
      expect(db.prepare("SELECT * FROM event_journal").all()).toEqual([
        {
          ...(history[0] as object),
          stream: "thread.folder",
          aggregate_type: "thread",
          event_name: "thread.created@1",
        },
      ]);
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
          aggregate: { aggregateType: "thread.folder", aggregateId: id },
          expectedVersion: 0,
          events: [event("thread.created@1", folder)],
        }),
      ).toThrow();
      expect(readThread(db, id)).toBeUndefined();
      expect(readThread(db, otherId)).toBeUndefined();
      for (const aggregateType of [
        "chat-thread",
        "unrelated",
        "thread.folder",
        "thread.checkout",
      ]) {
        expect(() =>
          journal.append({
            aggregate: { aggregateType, aggregateId: id },
            expectedVersion: 0,
            events: [event("thread.created@1", text)],
          }),
        ).toThrow();
      }
      expect(db.prepare("SELECT count(*) AS count FROM event_journal").get()).toEqual({ count: 0 });
      journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: id },
        expectedVersion: 0,
        events: [event("thread.created@1", text)],
      });
      db.prepare("UPDATE thread_projection SET project_id = ? WHERE thread_id = ?").run(
        projectId,
        id,
      );
      expect(() => readThread(db, id)).toThrow(/inconsistent/i);
      db.prepare("UPDATE thread_projection SET project_id = NULL WHERE thread_id = ?").run(id);
      expect(readThread(db, id)).toEqual(text);
      db.prepare(`INSERT INTO event_journal(event_id,stream,aggregate_id,aggregate_version,event_name,event_version,correlation_id,actor_kind,actor_id,occurred_at,payload_json,host_id)
        VALUES (?, 'thread.checkout', ?, 1, 'fixture.legacy@1', 1, ?, 'system', ?, ?, '{}', 'local')`).run(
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
