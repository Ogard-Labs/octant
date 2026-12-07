import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { holdSecretValue } from "../process/secretRedaction";
import type { LiveTasks } from "./outlivingSessions";
import { createRestartCutOffTasks, restartCutOffNote } from "./restartCutOffTasks";

const threadA = "74000000-0000-4000-8000-00000000000a";
const threadB = "74000000-0000-4000-8000-00000000000b";
const clock = () => "2026-12-07T12:00:00.000Z";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function database(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-restart-cut-off-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, clock);
  return connection;
}

function live(...tasks: ReadonlyArray<{ taskId: string; description?: string }>): LiveTasks {
  return { tasks, turnRunning: false };
}

/** A host that ran, then stopped (a quit or a crash), and started again on the same database. */
function restarted(connection: SqliteConnection, mode: "code" | "work") {
  const next = createRestartCutOffTasks(connection, mode, clock);
  next.markCutOffAtStart();
  return next;
}

describe("background tasks a restart cut off", () => {
  it("lists the tasks still running when the host stopped, once", () => {
    const connection = database();
    const before = createRestartCutOffTasks(connection, "code", clock);
    before.markCutOffAtStart();
    before.record(
      threadA,
      live({ taskId: "t1", description: "bun run dev" }, { taskId: "t2", description: "watch" }),
    );

    const after = restarted(connection, "code");
    const note = after.note(threadA);
    expect(note).toBe(
      'Octant restarted. These background tasks were running when it stopped and may no longer be running: "bun run dev", "watch". This is a report, not a request: start one again only if still needed.',
    );
    after.delivered(threadA);
    expect(after.note(threadA)).toBeUndefined();
  });

  it("says nothing about a task stopped before the restart", () => {
    const connection = database();
    const before = createRestartCutOffTasks(connection, "work", clock);
    before.record(threadA, live({ taskId: "t1", description: "bun run dev" }));
    before.record(threadB, live({ taskId: "t2", description: "tail -f log" }));
    // The task ended, or the person stopped it: the keeper reports nothing live.
    before.record(threadA, undefined);
    before.record(threadB, { tasks: [], turnRunning: true });

    const after = restarted(connection, "work");
    expect(after.note(threadA)).toBeUndefined();
    expect(after.note(threadB)).toBeUndefined();
  });

  it("keeps the tasks a shutdown stops, as a crash would", () => {
    const connection = database();
    const before = createRestartCutOffTasks(connection, "code", clock);
    before.record(threadA, live({ taskId: "t1", description: "bun run dev" }));
    // Closing the keeper at shutdown stops every session and reports each as gone.
    before.holdForShutdown();
    before.record(threadA, undefined);

    expect(restarted(connection, "code").note(threadA)).toContain('"bun run dev"');
  });

  it("keeps a note nobody delivered while new tasks of the thread come and go", () => {
    const connection = database();
    createRestartCutOffTasks(connection, "code", clock).record(
      threadA,
      live({ taskId: "t1", description: "before" }),
    );
    const after = restarted(connection, "code");
    after.record(threadA, undefined);
    after.record(threadA, live({ taskId: "t9", description: "after" }));
    expect(after.note(threadA)).toContain('"before"');
    expect(after.note(threadA)).not.toContain('"after"');
  });

  it("keeps each mode's threads apart", () => {
    const connection = database();
    createRestartCutOffTasks(connection, "code", clock).record(
      threadA,
      live({ taskId: "t1", description: "code task" }),
    );
    expect(restarted(connection, "work").note(threadA)).toBeUndefined();
    expect(restarted(connection, "code").note(threadA)).toContain('"code task"');
  });

  it("cuts a long label and redacts a secret in it", () => {
    const secret = "sk-live-0123456789abcdefghijklmnop";
    const release = holdSecretValue(secret);
    try {
      const connection = database();
      createRestartCutOffTasks(connection, "work", clock).record(
        threadA,
        live({
          taskId: "t1",
          description: `deploy --token ${secret}\nthen ${"x".repeat(400)}`,
        }),
      );
      const note = restarted(connection, "work").note(threadA) ?? "";
      expect(note).not.toContain(secret);
      const label = /"([^"]*)"/u.exec(note)?.[1] ?? "";
      expect(Array.from(label).length).toBeLessThanOrEqual(160);
      expect(label).not.toContain("\n");
      expect(label.startsWith("deploy --token ")).toBe(true);
    } finally {
      release();
    }
  });
});

describe("the note a restart leaves", () => {
  it("names at most eight tasks, then says how many more", () => {
    const tasks = Array.from({ length: 11 }, (_, index) => ({
      taskId: `t${index}`,
      label: `task ${index}`,
    }));
    const note = restartCutOffNote(tasks);
    expect(note).toContain('"task 7", and 3 more.');
    expect(note).not.toContain('"task 8"');
  });

  it("names a task with no description as an unnamed one", () => {
    expect(restartCutOffNote([{ taskId: "t1" }])).toContain("an unnamed task.");
  });
});
