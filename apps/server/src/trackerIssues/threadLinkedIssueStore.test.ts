import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { ThreadLinkedIssueStore } from "./threadLinkedIssueStore";

const directories: string[] = [];
const now = "2026-11-26T12:00:00.000Z";
const threadId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function openJournal() {
  const directory = mkdtempSync(join(tmpdir(), "octant-linked-issue-store-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const store = () =>
    new ThreadLinkedIssueStore({
      journal,
      connection,
      uuid: randomUUID,
      clock: () => now,
      actor: { kind: "system", actorId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" } as never,
    });
  return { store };
}

describe("ThreadLinkedIssueStore", () => {
  it("lists a repeated thread once and sees its first issue link and subsequent unlink", () => {
    const { store } = openJournal();
    const reader = store();
    const writer = store();
    const other = randomUUID();
    const ids = [threadId, other, threadId];
    const issue = { forge: "github", owner: "acme", repository: "app", number: 12 } as const;
    expect([...reader.listForThreads(ids)]).toEqual([
      [threadId, []],
      [other, []],
    ]);

    writer.link(threadId, issue, "person");
    expect([...reader.listForThreads(ids)]).toMatchObject([
      [threadId, [{ issue }]],
      [other, []],
    ]);
    expect([...reader.listForThreads([other])]).toEqual([[other, []]]);

    writer.unlink(threadId, issue);
    expect(reader.listForThreads(ids).get(threadId)).toEqual([]);
  });

  it("reads issue links journaled before hosts were recorded as github.com issues", () => {
    const { store } = openJournal();
    // A link made before hosts were recorded names none.
    store().link(
      threadId,
      { forge: "github", owner: "acme", repository: "app", number: 12 },
      "person",
    );

    const replayed = store();
    expect(replayed.list(threadId).map((entry) => entry.issue)).toEqual([
      { forge: "github", owner: "acme", repository: "app", number: 12 },
    ]);
    // The same-named issue on an Enterprise host is another issue.
    expect(
      replayed.link(
        threadId,
        { forge: "github", host: "ghe.example.com", owner: "acme", repository: "app", number: 12 },
        "person",
      ).status,
    ).toBe("linked");
    expect(replayed.list(threadId)).toHaveLength(2);
    // Naming github.com reaches the link journaled without a host.
    expect(
      replayed.unlink(threadId, {
        forge: "github",
        host: "github.com",
        owner: "acme",
        repository: "app",
        number: 12,
      }).status,
    ).toBe("unlinked");
    expect(replayed.list(threadId).map((entry) => entry.issue)).toEqual([
      { forge: "github", host: "ghe.example.com", owner: "acme", repository: "app", number: 12 },
    ]);
  });
});
