import { describe, expect, it } from "vitest";
import { openNodeSqlite } from "./persistence/sqlitePort.node";
import {
  readFolderlessThreadActivityTime,
  readFolderlessThreadActivityTimes,
  readCheckoutThreadActivityTime,
  readCheckoutThreadActivityTimes,
} from "./inactiveThreadActivity";

function database() {
  const connection = openNodeSqlite(":memory:");
  connection.exec(`
    CREATE TABLE event_journal (global_sequence INTEGER PRIMARY KEY, occurred_at TEXT NOT NULL);
    CREATE TABLE checkout_activity_projection (thread_id TEXT PRIMARY KEY, last_sequence INTEGER NOT NULL, last_turn_at TEXT);
    CREATE TABLE chat_attempt_projection (attempt_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, last_sequence INTEGER NOT NULL);
    INSERT INTO event_journal VALUES (1, '2026-09-01T10:00:00.000Z'), (2, '2026-09-05T10:00:00.000Z'), (3, '2026-09-09T10:00:00.000Z');
    INSERT INTO checkout_activity_projection VALUES
      ('code-a', 3, '2026-09-05T10:00:00.000Z'), ('code-b', 3, '2026-09-09T10:00:00.000Z'), ('code-looked-at', 3, NULL);
    INSERT INTO chat_attempt_projection VALUES ('one', 'chat-a', 1), ('two', 'chat-a', 3), ('three', 'chat-b', 2);
  `);
  return connection;
}

describe("quiet-thread activity reads", () => {
  it("reads the latest turn time of every checkout thread in one statement", () => {
    const connection = database();
    const prepared: string[] = [];
    const counting = {
      prepare: (sql: string) => {
        prepared.push(sql);
        return connection.prepare(sql);
      },
    };
    expect(readCheckoutThreadActivityTimes(counting)).toEqual(
      new Map([
        ["code-a", "2026-09-05T10:00:00.000Z"],
        ["code-b", "2026-09-09T10:00:00.000Z"],
      ]),
    );
    expect(prepared).toHaveLength(1);
  });

  it("reads the latest attempt time of every text thread, grouped, in one statement", () => {
    const connection = database();
    const prepared: string[] = [];
    const counting = {
      prepare: (sql: string) => {
        prepared.push(sql);
        return connection.prepare(sql);
      },
    };
    expect(readFolderlessThreadActivityTimes(counting)).toEqual(
      new Map([
        ["chat-a", "2026-09-09T10:00:00.000Z"],
        ["chat-b", "2026-09-05T10:00:00.000Z"],
      ]),
    );
    expect(prepared).toHaveLength(1);
  });

  it("counts a checkout thread's last turn, not a later read of its checkout", () => {
    const connection = database();
    // code-a's newest operation event (sequence 3, 9 September) is a read a
    // window made; its last turn moved on 5 September.
    expect(readCheckoutThreadActivityTime(connection, "code-a")).toBe("2026-09-05T10:00:00.000Z");
    // A thread a window only ever read has no activity at all.
    expect(readCheckoutThreadActivityTimes(connection).has("code-looked-at")).toBe(false);
    expect(readCheckoutThreadActivityTime(connection, "code-looked-at")).toBeUndefined();
  });

  it("reads one thread's latest activity, and none for a thread that never ran", () => {
    const connection = database();
    expect(readCheckoutThreadActivityTime(connection, "code-b")).toBe("2026-09-09T10:00:00.000Z");
    expect(readCheckoutThreadActivityTime(connection, "code-none")).toBeUndefined();
    expect(readFolderlessThreadActivityTime(connection, "chat-a")).toBe("2026-09-09T10:00:00.000Z");
    expect(readFolderlessThreadActivityTime(connection, "chat-none")).toBeUndefined();
  });
});
