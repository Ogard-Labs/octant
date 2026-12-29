import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import { THREAD_RECORD_EVENT_NAMES } from "./threadRecordMigration";

const clock = () => "2026-12-28T10:00:00.000Z";

function previousStore(db: SqliteConnection) {
  applyMigrations(
    db,
    MIGRATIONS.filter(({ version }) => version <= 150),
    clock,
  );
  const insert = db.prepare(`INSERT INTO event_journal (
    event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
    correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
  ) VALUES (?, ?, ?, 1, ?, 1, ?, 'system', ?, ?, ?, 'local')`);
  return (stream: string, event: string, payload = "{}") => {
    const id = randomUUID();
    const row = insert.run(
      randomUUID(),
      stream,
      id,
      event,
      randomUUID(),
      randomUUID(),
      clock(),
      payload,
    );
    db.prepare(
      "INSERT INTO aggregate_heads(stream, aggregate_id, aggregate_version, last_sequence) VALUES (?, ?, 1, ?)",
    ).run(stream, id, row.lastInsertRowid);
  };
}

describe("journal records after upgrading the thread snapshots", () => {
  it("keeps every translated event unique and registered for replay", () => {
    const { events } = createPhase1RuntimeRegistries();
    const registered = new Set(events.registrations().map(({ eventName }) => eventName));
    const names = Object.values(THREAD_RECORD_EVENT_NAMES);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((name) => !registered.has(name))).toEqual([]);
    expect([...registered].filter((name) => /^(chat|work|code)\./.test(name))).toEqual([]);
  });

  it("moves only known record names and held-back stream identities, without changing payload text or history", () => {
    const db = openSqlite(":memory:");
    try {
      const append = previousStore(db);
      const body =
        '{"body":"chat.attempt-updated@1","raw":"chat-settings", "source":{"kind":"code-thread"}}';
      append("chat-settings", "chat.settings-updated@1", body);
      append("work-settings", "work.settings-updated@1", body);
      append("code-settings", "code.settings-updated@1", body);
      append("chat-turn-route", "chat.turn-route-decided@1", body);
      append("thread.text", "chat.attempt-updated@1", body);
      append("work-turn", "work.turn-accepted@1", body);
      append("code-operation", "code.operation-event-recorded@1", body);
      append("thread.text", "chat.unknown@2", body);
      const heldBack = [
        { aggregateType: "chat-settings", id: "unseen" },
        { aggregateType: "third-party", id: "work-settings" },
      ];
      append("octant-import", "data.octant-import-recorded@1", JSON.stringify({ heldBack }));
      db.prepare("INSERT INTO chat_settings_projection VALUES ('chat-settings',1,?,3)").run(body);
      db.prepare("INSERT INTO code_settings_projection VALUES ('code-settings',1,?,5,7)").run(body);
      const ids = () =>
        db
          .prepare(
            "SELECT event_id,aggregate_id,aggregate_version,global_sequence,correlation_id,actor_id,event_version FROM event_journal ORDER BY global_sequence",
          )
          .all();
      const original = ids();
      expect(applyMigrations(db, MIGRATIONS, clock).appliedVersions).toEqual(
        MIGRATIONS.map(({ version }) => version).filter((version) => version > 150),
      );
      expect(ids()).toEqual(original);
      const events = db
        .prepare(
          "SELECT stream, event_name, payload_json FROM event_journal ORDER BY global_sequence",
        )
        .all() as ReadonlyArray<{ stream: string; event_name: string; payload_json: string }>;
      expect(
        events
          .slice(0, -1)
          .map(({ stream, event_name, payload_json }) => [stream, event_name, payload_json]),
      ).toEqual([
        ["text-settings", "text.settings-updated@1", body],
        ["folder-settings", "folder.settings-updated@1", body],
        ["checkout-settings", "checkout.settings-updated@1", body],
        ["text-turn-route", "thread.text.turn-route-decided@1", body],
        ["thread.text", "thread.text.attempt-updated@1", body],
        ["work-turn", "thread.folder.turn-accepted@1", body],
        ["code-operation", "thread.checkout.operation-event-recorded@1", body],
        ["thread.text", "chat.unknown@2", body],
      ]);
      expect(JSON.parse(events.at(-1)!.payload_json)).toEqual({
        heldBack: [{ aggregateType: "text-settings", id: "unseen" }, heldBack[1]],
      });
      expect(db.prepare("SELECT stream FROM aggregate_heads ORDER BY last_sequence").all()).toEqual(
        events.map(({ stream }) => ({ stream })),
      );
      expect(db.prepare("SELECT * FROM text_settings_projection").get()).toEqual({
        projection_key: "text-settings",
        schema_version: 1,
        settings_json: body,
        aggregate_version: 3,
      });
      expect(db.prepare("SELECT * FROM checkout_settings_projection").get()).toEqual({
        projection_key: "checkout-settings",
        schema_version: 1,
        settings_json: body,
        aggregate_version: 5,
        last_sequence: 7,
      });
      expect(applyMigrations(db, MIGRATIONS, clock).appliedVersions).toEqual([]);
      expect(ids()).toEqual(original);
    } finally {
      db.close();
    }
  });

  it("preserves transcript ownership, file contents and snapshot invalidation in the renamed tables", () => {
    const db = openSqlite(":memory:");
    try {
      const append = previousStore(db);
      append("work-turn", "work.turn-updated@1");
      db.prepare("INSERT INTO thread_transcript_owner VALUES ('thread')").run();
      db.prepare("INSERT INTO chat_turn_projection VALUES ('turn','thread',1,1,'{}',1,?,1)").run(
        clock(),
      );
      db.prepare(
        "INSERT INTO chat_attempt_projection VALUES ('attempt','turn','thread',1,'{}',1,1)",
      ).run();
      db.prepare("INSERT INTO chat_content_store VALUES ('text','thread','user','body',?,4)").run(
        "a".repeat(64),
      );
      db.prepare("INSERT INTO code_evidence_content_store VALUES ('file','body',?,4,?)").run(
        "b".repeat(64),
        clock(),
      );
      applyMigrations(db, MIGRATIONS, clock);
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(db.prepare("SELECT turn_id,thread_id FROM text_attempt_projection").get()).toEqual({
        turn_id: "turn",
        thread_id: "thread",
      });
      expect(() =>
        db.prepare("DELETE FROM text_turn_projection WHERE turn_id='turn'").run(),
      ).toThrow();
      expect(db.prepare("SELECT body_text,digest FROM text_content_store").get()).toEqual({
        body_text: "body",
        digest: "a".repeat(64),
      });
      expect(
        db.prepare("SELECT body_text,digest FROM checkout_evidence_content_store").get(),
      ).toEqual({ body_text: "body", digest: "b".repeat(64) });
      const remember = () =>
        db
          .prepare("INSERT INTO folder_turn_projection_snapshot VALUES (1,'hash',1,1,'{}',?)")
          .run(clock());
      const rows = () => db.prepare("SELECT * FROM folder_turn_projection_snapshot").all();
      remember();
      db.exec("UPDATE event_journal SET payload_json = '{}' WHERE stream = 'work-turn'");
      expect(rows()).toEqual([]);
      remember();
      db.exec("DELETE FROM aggregate_heads; DELETE FROM event_journal WHERE stream = 'work-turn'");
      expect(rows()).toEqual([]);
    } finally {
      db.close();
    }
  });
});
