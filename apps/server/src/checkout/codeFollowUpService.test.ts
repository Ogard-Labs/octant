import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeThreadId,
  type ThreadId,
  type AggregateVersion,
  type ThreadWithCheckout,
} from "@octant/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  AUTO_FIX_OFFER,
  PULL_REQUEST_HANDOFF_HEADING,
  withoutPullRequestHandoffLine,
} from "@octant/domain/code-pull-request-switch-policy";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import type { PersistenceService } from "../persistence/persistenceService";
import { rebuildProjection } from "../persistence/projection";
import { CodeFollowUpService } from "./codeFollowUpService";

const directories: Array<string> = [];
const now = "2026-07-21T12:00:00.000Z";
const ids = {
  thread: "20000000-0000-4000-8000-000000000010",
  triggerEvent: "20000000-0000-4000-8000-000000000060",
  replayTrigger: "20000000-0000-4000-8000-000000000061",
  newTrigger: "20000000-0000-4000-8000-000000000062",
} as const;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-code-follow-up-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

function fixture(options?: { readonly lifecycle?: ThreadWithCheckout["lifecycle"] }): {
  persistence: PersistenceService;
  service: CodeFollowUpService;
} {
  const connection = openConnection();
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const checkoutThread = {
    id: decodeThreadId(ids.thread),
    lifecycle: options?.lifecycle ?? "active",
    title: "Follow-up thread",
  } as unknown as ThreadWithCheckout;
  const persistence = {
    connection,
    journal,
    projections: runtime.projections,
    readThreadWithCheckout: (threadId: ThreadId) =>
      String(threadId) === ids.thread ? checkoutThread : undefined,
    status: () => ({ state: "current", integrity: "ok" }),
  } as unknown as PersistenceService;
  return {
    persistence,
    service: new CodeFollowUpService({
      persistence,
      uuid: () => crypto.randomUUID(),
      clock: () => now,
    }),
  };
}

const threadId = decodeThreadId(ids.thread);

describe("CodeFollowUpService", () => {
  it("opens follow-up manually and reads it back durably", async () => {
    const { service } = fixture();
    const result = await service.execute({
      kind: THREAD_COMMAND.checkout.openFollowUp,
      threadId,
      expectedVersion: 0 as AggregateVersion,
      reason: "Revisit after review",
      origin: "manual",
      triggerSequence: 1,
    });
    expect(result.followUp.state).toBe("open");
    expect(result.followUp.origin).toBe("manual");
    expect(service.openForListedThreads([threadId])).toEqual(new Set([threadId]));
    expect(service.openForListedThreads([decodeThreadId(ids.triggerEvent)])).toEqual(new Set());

    const view = service.read(threadId);
    expect(view.followUpVersion).toBe(1);
    expect(view.followUp?.state).toBe("open");
    expect(view.followUp?.reason).toBe("Revisit after review");
  });

  it("completes only with matching acknowledgement and never clears on view", async () => {
    const { service } = fixture();
    await service.execute({
      kind: THREAD_COMMAND.checkout.openFollowUp,
      threadId,
      expectedVersion: 0 as AggregateVersion,
      reason: "Approval requested: git-push",
      origin: "automatic",
      triggerSequence: 5,
    });

    // Wrong acknowledgement is rejected as invalid.
    await expect(
      service.execute({
        kind: THREAD_COMMAND.checkout.completeFollowUp,
        threadId,
        expectedVersion: 1 as AggregateVersion,
        acknowledgedThroughSequence: 4,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    const completed = await service.execute({
      kind: THREAD_COMMAND.checkout.completeFollowUp,
      threadId,
      expectedVersion: 1 as AggregateVersion,
      acknowledgedThroughSequence: 5,
    });
    expect(completed.followUp.state).toBe("completed");
    expect(service.openForListedThreads([threadId])).toEqual(new Set());

    // Reading (viewing) the thread never reopens or clears the marker.
    const view = service.read(threadId);
    expect(view.followUp?.state).toBe("completed");
  });

  it("is idempotent for a replayed automatic trigger and reopens once on a newer one", async () => {
    const { service, persistence } = fixture();
    const first = await service.observeTrigger({
      threadId,
      sourceEventId: ids.triggerEvent,
      sourceSequence: 5,
      reason: "Approval requested: git-push",
      origin: "automatic",
      triggeredAt: now,
    });
    expect(first.state).toBe("open");
    expect(first.triggerSequence).toBe(5);

    const eventsAfterFirst = (
      persistence.connection.prepare("SELECT COUNT(*) AS count FROM event_journal").get() as {
        readonly count: number;
      }
    ).count;

    // Re-delivering the same source event appends nothing (idempotent).
    const replay = await service.observeTrigger({
      threadId,
      sourceEventId: ids.triggerEvent,
      sourceSequence: 5,
      reason: "Approval requested: git-push (replayed)",
      origin: "automatic",
      triggeredAt: now,
    });
    expect(replay.triggerSequence).toBe(5);
    expect(
      (
        persistence.connection.prepare("SELECT COUNT(*) AS count FROM event_journal").get() as {
          readonly count: number;
        }
      ).count,
    ).toBe(eventsAfterFirst);

    // Acknowledge, then a strictly newer trigger reopens exactly once.
    await service.execute({
      kind: THREAD_COMMAND.checkout.completeFollowUp,
      threadId,
      expectedVersion: 1 as AggregateVersion,
      acknowledgedThroughSequence: 5,
    });
    const reopened = await service.observeTrigger({
      threadId,
      sourceEventId: ids.newTrigger,
      sourceSequence: 12,
      reason: "Input requested",
      origin: "automatic",
      triggeredAt: now,
    });
    expect(reopened.state).toBe("open");
    expect(reopened.triggerSequence).toBe(12);
    expect(reopened.acknowledgedThroughSequence).toBe(5);

    // An acknowledged, older source can never reopen it.
    const staleReplay = await service.observeTrigger({
      threadId,
      sourceEventId: ids.replayTrigger,
      sourceSequence: 3,
      reason: "Stale",
      origin: "automatic",
      triggeredAt: now,
    });
    expect(staleReplay.triggerSequence).toBe(12);
  });

  it("rejects follow-up on an unknown or archived thread", async () => {
    const { service } = fixture({ lifecycle: "archived" });
    await expect(
      service.execute({
        kind: THREAD_COMMAND.checkout.openFollowUp,
        threadId,
        expectedVersion: 0 as AggregateVersion,
        reason: "Blocked",
        origin: "manual",
        triggerSequence: 1,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    const missing = fixture().service;
    const other = decodeThreadId("20000000-0000-4000-8000-0000000000ff");
    await expect(
      missing.execute({
        kind: THREAD_COMMAND.checkout.openFollowUp,
        threadId: other,
        expectedVersion: 0 as AggregateVersion,
        reason: "Blocked",
        origin: "manual",
        triggerSequence: 1,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("keeps an offer readable without marking the board as waiting", async () => {
    const { service } = fixture();
    const reason = PULL_REQUEST_HANDOFF_HEADING + "org/app#1 " + AUTO_FIX_OFFER;
    await service.observeTrigger({
      threadId,
      sourceEventId: ids.triggerEvent,
      sourceSequence: 4,
      reason,
      origin: "automatic",
      triggeredAt: now,
    });
    expect(service.openForListedThreads([threadId])).toEqual(new Set());
    expect(service.read(threadId).followUp).toMatchObject({ state: "open", reason });
  });

  it("keeps a dismissed Auto-fix offer removed after rebuilding the projection", async () => {
    const { service, persistence } = fixture();
    const line = "org/app#1 " + AUTO_FIX_OFFER;
    const notice = "org/app#2 ready to merge at abc123";
    const reason = PULL_REQUEST_HANDOFF_HEADING + line + "\n" + notice;
    await service.observeTrigger({
      threadId,
      sourceEventId: ids.triggerEvent,
      sourceSequence: 4,
      reason,
      origin: "automatic",
      triggeredAt: now,
    });
    expect(service.openForListedThreads([threadId])).toEqual(new Set([threadId]));
    await service.execute({
      kind: THREAD_COMMAND.checkout.openFollowUp,
      threadId,
      expectedVersion: service.read(threadId).followUpVersion,
      origin: "automatic",
      triggerSequence: 5,
      reason: withoutPullRequestHandoffLine(reason, line),
    });
    const projection = persistence.projections.get("code");
    if (projection === undefined) throw new Error("code projection must be registered");
    rebuildProjection({
      connection: persistence.connection,
      journal: persistence.journal,
      projection,
      clock: () => now,
    });
    expect(service.read(threadId).followUp).toMatchObject({
      state: "open",
      reason: PULL_REQUEST_HANDOFF_HEADING + notice,
    });
  });

  it("rebuilds follow-up state from the journal via projection reset", async () => {
    const { service, persistence } = fixture();
    await service.execute({
      kind: THREAD_COMMAND.checkout.openFollowUp,
      threadId,
      expectedVersion: 0 as AggregateVersion,
      reason: "Approval requested: git-push",
      origin: "automatic",
      triggerSequence: 7,
    });

    const projection = persistence.projections.get("code");
    if (projection === undefined) throw new Error("code projection must be registered");
    rebuildProjection({
      connection: persistence.connection,
      journal: persistence.journal,
      projection,
      clock: () => now,
    });
    const view = service.read(threadId);
    expect(view.followUp?.state).toBe("open");
    expect(view.followUp?.triggerSequence).toBe(7);
  });

  it("lists only open follow-ups on visible active threads and survives projection rebuild", async () => {
    const { service, persistence } = fixture();
    expect(service.listOpen()).toEqual({ followUps: [] });

    await service.execute({
      kind: THREAD_COMMAND.checkout.openFollowUp,
      threadId,
      expectedVersion: 0 as AggregateVersion,
      reason: "Check test failure",
      origin: "manual",
      triggerSequence: 3,
    });

    const open = service.listOpen();
    expect(open.followUps).toHaveLength(1);
    expect(open.followUps[0]).toMatchObject({
      threadId,
      followUpVersion: 1,
      followUp: { state: "open", reason: "Check test failure", triggerSequence: 3 },
    });
    expect(service.listOpen(() => false)).toEqual({ followUps: [] });

    const projection = persistence.projections.get("code");
    if (projection === undefined) throw new Error("code projection must be registered");
    rebuildProjection({
      connection: persistence.connection,
      journal: persistence.journal,
      projection,
      clock: () => now,
    });
    expect(service.listOpen().followUps).toHaveLength(1);

    await service.execute({
      kind: THREAD_COMMAND.checkout.completeFollowUp,
      threadId,
      expectedVersion: 1 as AggregateVersion,
      acknowledgedThroughSequence: 3,
    });
    expect(service.listOpen()).toEqual({ followUps: [] });

    await service.execute({
      kind: THREAD_COMMAND.checkout.openFollowUp,
      threadId,
      expectedVersion: 2 as AggregateVersion,
      reason: "Reopened before archive",
      origin: "manual",
      triggerSequence: 4,
    });
    expect(service.listOpen().followUps).toHaveLength(1);
    const activeThread = persistence.readThreadWithCheckout(threadId);
    if (activeThread === undefined) throw new Error("expected active thread");
    (activeThread as { lifecycle: ThreadWithCheckout["lifecycle"] }).lifecycle = "archived";
    expect(service.listOpen()).toEqual({ followUps: [] });
  });
});
