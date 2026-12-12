import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRun } from "@octant/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { journalAgentResultSteered, readAgentResultsSteered } from "./agentResultSteeredRecord";

const directories: string[] = [];
const connections: SqliteConnection[] = [];
afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("steered helper results of a parent thread", () => {
  it("keeps the newest of a thread steered into more often than it reads", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-results-steered-"));
    directories.push(directory);
    const connection = openSqlite(join(directory, "events.sqlite3"));
    connections.push(connection);
    const now = "2026-11-01T10:00:00.000Z";
    applyMigrations(connection, MIGRATIONS, () => now);
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => now,
    });
    const threadId = randomUUID();
    for (let index = 0; index < 1_001; index += 1)
      journalAgentResultSteered(journal, {
        runs: [{ id: randomUUID(), parentThreadId: threadId } as Partial<AgentRun> as AgentRun],
        body: `result ${String(index)}`,
        turnKey: randomUUID(),
        steeredAt: new Date(Date.parse(now) + index * 1_000).toISOString(),
        uuid: randomUUID,
        actorId: "00000000-0000-4000-8000-000000000001",
      });

    const read = readAgentResultsSteered(journal, threadId).map((record) => record.body);

    expect(read).toHaveLength(1_000);
    expect(read[0]).toBe("result 1");
    expect(read.at(-1)).toBe("result 1000");
  });
});
