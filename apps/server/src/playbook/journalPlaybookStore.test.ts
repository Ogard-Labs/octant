import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CodeThreadId, ProjectId, UtcTimestamp } from "@octant/contracts";
import {
  type Playbook,
  type PlaybookId,
  type PlaybookRevisionId,
  type PlaybookRunId,
  type PlaybookStep,
  DEFAULT_PLAYBOOK_LIMITS,
} from "@octant/contracts/playbook";
import { applyPlaybookCommand, applyPlaybookRunCommand } from "@octant/domain/playbook-policy";
import { decodeThreadRetentionThreadId } from "@octant/contracts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { erasePurgedThread } from "../persistence/threadPurge";
import { eventActorForPrincipal } from "../principalEventActor";
import { JournalPlaybookStore } from "./journalPlaybookStore";

const now = "2026-12-09T09:00:00.000Z" as UtcTimestamp;
const directories: Array<string> = [];
const connections: Array<SqliteConnection> = [];

const ids = {
  project: "7c000000-0000-4000-8000-000000000001" as ProjectId,
  thread: "7c000000-0000-4000-8000-000000000002" as CodeThreadId,
  otherThread: "7c000000-0000-4000-8000-000000000003" as CodeThreadId,
  playbook: "7c000000-0000-4000-8000-000000000004" as PlaybookId,
  revision: "7c000000-0000-4000-8000-000000000005" as PlaybookRevisionId,
  nextRevision: "7c000000-0000-4000-8000-000000000006" as PlaybookRevisionId,
  run: "7c000000-0000-4000-8000-000000000007" as PlaybookRunId,
  otherRun: "7c000000-0000-4000-8000-000000000008" as PlaybookRunId,
} as const;

afterEach(() => {
  for (const connection of connections.splice(0)) {
    try {
      connection.close();
    } catch {
      // Already closed by the test that exercised a restart.
    }
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function storePath(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-playbook-store-"));
  directories.push(directory);
  return join(directory, "octant.sqlite3");
}

function openJournal(path: string) {
  const connection = openSqlite(path);
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  return {
    connection,
    journal: new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => now,
    }),
  };
}

const step = (title: string): PlaybookStep => ({
  title,
  instructions: `Do ${title}.`,
  kind: "work",
});

function save(
  store: JournalPlaybookStore,
  steps: ReadonlyArray<PlaybookStep>,
  revisionId: PlaybookRevisionId,
): Playbook {
  const outcome = applyPlaybookCommand(
    store.playbooks(ids.project),
    {
      kind: "save",
      projectId: ids.project,
      newPlaybookId: ids.playbook,
      revisionId,
      name: "Release",
      steps,
      savedBy: "agent",
      replace: true,
      at: now,
    },
    DEFAULT_PLAYBOOK_LIMITS,
  );
  if (outcome.status !== "saved") throw new Error(outcome.status);
  expect(
    store.writePlaybook(ids.project, { kind: "saved", playbook: outcome.playbook }, now),
  ).toEqual({ status: "stored" });
  return outcome.playbook;
}

function start(
  store: JournalPlaybookStore,
  playbook: Playbook,
  playbookRunId: PlaybookRunId,
  threadId: CodeThreadId,
): void {
  const outcome = applyPlaybookRunCommand(
    undefined,
    { kind: "start", playbookRunId, threadId, playbook, at: now },
    DEFAULT_PLAYBOOK_LIMITS,
  );
  if (outcome.status !== "accepted") throw new Error(outcome.reason);
  expect(store.writeRun(playbookRunId, outcome.events)).toEqual({ status: "stored" });
}

function begin(store: JournalPlaybookStore, playbookRunId: PlaybookRunId): void {
  const outcome = applyPlaybookRunCommand(
    store.run(playbookRunId),
    { kind: "begin", step: 1, at: now },
    DEFAULT_PLAYBOOK_LIMITS,
  );
  if (outcome.status !== "accepted") throw new Error(outcome.reason);
  expect(store.writeRun(playbookRunId, outcome.events)).toEqual({ status: "stored" });
}

describe("JournalPlaybookStore", () => {
  it("a run keeps its steps when the playbook is saved again", () => {
    const store = new JournalPlaybookStore({ journal: openJournal(storePath()).journal });
    const first = save(store, [step("Build"), step("Ship")], ids.revision);
    start(store, first, ids.run, ids.thread);

    const second = save(store, [step("Build"), step("Test"), step("Ship")], ids.nextRevision);

    expect(second.id).toBe(first.id);
    expect(store.playbooks(ids.project).map((playbook) => playbook.revisionId)).toEqual([
      ids.nextRevision,
    ]);
    const run = store.run(ids.run);
    expect(run?.revisionId).toBe(ids.revision);
    expect(run?.steps.map((entry) => entry.title)).toEqual(["Build", "Ship"]);
  });

  it("a restarted host reads the same playbooks and runs; purging the thread removes its runs and keeps the Project's playbooks", () => {
    const path = storePath();
    const first = openJournal(path);
    const before = new JournalPlaybookStore({ journal: first.journal });
    const playbook = save(before, [step("Build"), step("Ship")], ids.revision);
    start(before, playbook, ids.run, ids.thread);
    begin(before, ids.run);
    start(before, playbook, ids.otherRun, ids.otherThread);
    const runBefore = before.run(ids.run);
    first.connection.close();

    const second = openJournal(path);
    const after = new JournalPlaybookStore({ journal: second.journal });
    expect(after.playbooks(ids.project)).toEqual(before.playbooks(ids.project));
    expect(after.run(ids.run)).toEqual(runBefore);
    expect(after.run(ids.run)?.stepStates[0]?.status).toBe("running");
    expect(
      after
        .liveRuns()
        .map((run) => run.playbookRunId)
        .toSorted(),
    ).toEqual([ids.run, ids.otherRun].toSorted());
    // Writing after the restart continues the same journal versions.
    begin(after, ids.otherRun);

    erasePurgedThread({
      connection: second.connection,
      mode: "code",
      threadId: decodeThreadRetentionThreadId(String(ids.thread)),
    });
    second.connection.close();

    const third = openJournal(path);
    const purged = new JournalPlaybookStore({ journal: third.journal });
    expect(purged.run(ids.run)).toBeUndefined();
    expect(purged.runsOfThread(ids.thread)).toEqual([]);
    expect(purged.run(ids.otherRun)?.stepStates[0]?.status).toBe("running");
    expect(purged.playbooks(ids.project).map((entry) => entry.name)).toEqual(["Release"]);
  });

  it("deletes a playbook and keeps it deleted across a restart", () => {
    const path = storePath();
    const first = openJournal(path);
    const store = new JournalPlaybookStore({ journal: first.journal });
    const playbook = save(store, [step("Build")], ids.revision);
    expect(
      store.writePlaybook(ids.project, { kind: "deleted", playbookId: playbook.id }, now),
    ).toEqual({
      status: "stored",
    });
    expect(store.playbooks(ids.project)).toEqual([]);
    first.connection.close();

    const reopened = new JournalPlaybookStore({ journal: openJournal(path).journal });
    expect(reopened.playbooks(ids.project)).toEqual([]);
  });
});

describe("playbook limits", () => {
  it("read as the defaults until the person sets them, and a raised limit with no ceiling survives a restart", () => {
    const path = storePath();
    const first = openJournal(path);
    const store = new JournalPlaybookStore({ journal: first.journal });
    expect(store.limits()).toEqual({ limits: DEFAULT_PLAYBOOK_LIMITS, version: 0 });

    const raised = { stepsPerPlaybook: 500, playbooksPerProject: 10_000, resultBytes: 1_000_000 };
    expect(store.writeLimits(raised, now, 0, eventActorForPrincipal(undefined))).toEqual({
      status: "stored",
    });
    expect(
      store.writeLimits(DEFAULT_PLAYBOOK_LIMITS, now, 0, eventActorForPrincipal(undefined)).status,
    ).toBe("conflict");
    first.connection.close();

    const restarted = new JournalPlaybookStore({ journal: openJournal(path).journal });
    expect(restarted.limits()).toEqual({ limits: raised, version: 1 });
  });
});
