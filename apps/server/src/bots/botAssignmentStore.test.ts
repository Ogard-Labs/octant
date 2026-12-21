import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EventId,
  decodeAggregateVersion,
  decodeHostId,
  deriveAutomationOccurrenceKey,
} from "@octant/contracts";
import { Schema } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { automationRunIdForOccurrence } from "../automation/automationRunIdentity";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import {
  JournalBotAssignmentStore,
  RecordBotAssignment,
  TrackBotOccurrence,
  registerBotAssignmentEvents,
} from "./botAssignmentStore";

const now = "2026-12-18T12:00:00.000Z";
const id = (n: number) => `ac000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const commandId = (n: number) => Schema.decodeUnknownSync(EventId)(id(n));
const owner = { hostId: decodeHostId("home"), octoId: id(1), generation: 1 };
const trigger = { kind: "integration-event", automationId: id(2), definitionRevision: 3 };
const common = {
  ...owner,
  actor: { kind: "local-user", actorId: id(3) },
  correlationId: id(4),
  assignmentId: id(5),
  expectedRevision: 0,
};
const create = Schema.decodeUnknownSync(RecordBotAssignment)({
  ...common,
  commandId: id(6),
  assignment: {
    originalRequestRef: id(7),
    trigger,
    scopeSnapshotRef: id(8),
    limitsRef: id(9),
    dependencyRefs: [id(10)],
    destinationRef: id(11),
    audienceRef: id(12),
    evidenceRequiredRefs: [id(13)],
    nextCheckAt: now,
  },
});
const claim = Schema.decodeUnknownSync(TrackBotOccurrence)({
  ...common,
  commandId: id(14),
  assignmentRevision: 1,
  occurrence: {
    ...trigger,
    source: {
      checkpoint: {
        sourceIdentity: "a".repeat(64),
        observationRevision: 1,
        automaticStarts: 0,
        baselineReady: true,
        seen: [],
        pending: [],
        observedAt: now,
        phase: "watching",
        coverageGap: false,
      },
      event: {
        id: "private-source-id",
        label: "Private source",
        occurredAt: now,
        data: "Private message",
        routineOutput: false,
      },
    },
  },
  progress: { phase: "claimed", pendingDecisionRefs: [], resultRefs: [] },
});
const runId = automationRunIdForOccurrence(deriveAutomationOccurrenceKey(claim.occurrence));

function open(path = ":memory:") {
  const connection = openSqlite(path);
  onTestFinished(() => connection.close());
  applyMigrations(connection, MIGRATIONS, () => now);
  const journal = new Journal({
    connection,
    registry: registerBotAssignmentEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  const options = { journal, enabled: () => true, identity: () => owner };
  return {
    journal,
    options,
    store: new JournalBotAssignmentStore(options),
    close: connection.close,
  };
}

describe("host-local bot assignments", () => {
  it("skips lookups while disabled and preserves saved assignments", () => {
    const { journal } = open();
    const identity = vi.fn(() => owner);
    const transaction = vi.spyOn(journal, "transaction");
    const latest = vi.spyOn(journal, "latestAggregateEvent");
    let enabled = false;
    const store = new JournalBotAssignmentStore({ journal, enabled: () => enabled, identity });
    expect(store.read(create.assignmentId)).toBeUndefined();
    expect(store.readOccurrence(runId)).toBeUndefined();
    expect(store.record(create)).toEqual({ ok: false, reason: "disabled" });
    expect(store.trackOccurrence(claim)).toEqual({ ok: false, reason: "disabled" });
    expect(identity).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(latest).not.toHaveBeenCalled();
    enabled = true;
    expect(store.record(create).ok).toBe(true);
    enabled = false;
    expect(store.read(create.assignmentId)).toBeUndefined();
    expect(store.record(create)).toEqual({ ok: false, reason: "disabled" });
    enabled = true;
    expect(store.read(create.assignmentId)?.assignment).toEqual(create.assignment);
    expect(journal.headSequence()).toBe(1);
  });

  it("returns the original outcome after edits and replays pending work from disk", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-bot-assignment-"));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const path = join(directory, "journal.sqlite3");
    const before = open(path);
    const created = before.store.record(create);
    const claimed = before.store.trackOccurrence(claim);
    expect(created).toMatchObject({ ok: true, record: { revision: 1 } });
    expect(claimed).toMatchObject({ ok: true, record: { runId, revision: 1 } });
    const waiting = Schema.decodeUnknownSync(TrackBotOccurrence)({
      ...claim,
      commandId: id(15),
      expectedRevision: 1,
      progress: {
        phase: "waiting",
        workerThreadId: id(16),
        reasonRef: id(17),
        nextCheckAt: now,
        sourceVersionRef: id(18),
        pendingDecisionRefs: [id(19)],
        resultRefs: [id(20)],
      },
    });
    expect(before.store.trackOccurrence(waiting).ok).toBe(true);
    const edit = Schema.decodeUnknownSync(RecordBotAssignment)({
      ...create,
      commandId: id(21),
      expectedRevision: 1,
      assignment: { ...create.assignment, limitsRef: id(22) },
    });
    expect(before.store.record(edit).ok).toBe(true);
    before.close();

    const { store, journal } = open(path);
    expect(store.record(create)).toEqual(created);
    expect(store.trackOccurrence(claim)).toEqual(claimed);
    expect(store.read(create.assignmentId)).toMatchObject({
      revision: 2,
      assignment: edit.assignment,
    });
    expect(store.readOccurrence(runId)).toMatchObject({
      revision: 2,
      assignmentRevision: 1,
      progress: waiting.progress,
    });
    expect(journal.headSequence()).toBe(4);
    const events = journal.replayAggregateType({
      aggregateType: "bot-occurrence",
      afterSequence: 0,
      limit: 10,
    });
    expect(events[0]).toMatchObject({
      eventName: "bot.occurrence-tracked@1",
      eventVersion: 1,
      hostId: owner.hostId,
      actor: claim.actor,
      correlationId: claim.correlationId,
      aggregateId: runId,
      payload: { commandId: claim.commandId, expectedRevision: 0, runId },
    });
    expect(JSON.stringify(events)).not.toMatch(/private|checkpoint|sourceIdentity/i);
    const finish = Schema.decodeUnknownSync(TrackBotOccurrence)({
      ...waiting,
      commandId: id(41),
      expectedRevision: 2,
      progress: {
        phase: "completed",
        workerThreadId: id(16),
        pendingDecisionRefs: [],
        resultRefs: [id(42)],
      },
    });
    expect(
      store.trackOccurrence({ ...finish, assignmentRevision: decodeAggregateVersion(2) }),
    ).toMatchObject({ reason: "occurrence-conflict" });
    expect(store.trackOccurrence(finish)).toMatchObject({
      ok: true,
      record: { assignmentRevision: 1, revision: 3, progress: { phase: "completed" } },
    });
  });

  it("rejects stale revisions, changed retries and competing claims without a second run", () => {
    const { store, journal, options } = open();
    const other = new JournalBotAssignmentStore(options);
    expect(store.record(create).ok).toBe(true);
    expect(other.record({ ...create, commandId: commandId(23) })).toMatchObject({
      reason: "stale-revision",
    });
    const changed = { ...create.assignment, dependencyRefs: [] };
    expect(other.record({ ...create, assignment: changed })).toMatchObject({
      reason: "command-conflict",
    });
    expect(
      other.trackOccurrence({ ...claim, assignmentRevision: decodeAggregateVersion(2) }),
    ).toMatchObject({ reason: "stale-revision" });
    expect(store.trackOccurrence(claim).ok).toBe(true);
    expect(other.trackOccurrence({ ...claim, commandId: commandId(24) })).toMatchObject({
      reason: "stale-revision",
    });
    expect(
      other.trackOccurrence({
        ...claim,
        commandId: commandId(25),
        expectedRevision: decodeAggregateVersion(1),
      }),
    ).toMatchObject({ reason: "occurrence-conflict" });
    expect(journal.headSequence()).toBe(2);
  });

  it("rechecks the host, Octo and generation even for retries and reads", () => {
    const { journal, options } = open();
    let current: typeof owner | undefined = owner;
    const store = new JournalBotAssignmentStore({ ...options, identity: () => current });
    expect(store.record(create).ok).toBe(true);
    expect(store.trackOccurrence(claim).ok).toBe(true);
    for (const replacement of [
      undefined,
      { ...owner, hostId: decodeHostId("elsewhere") },
      { ...owner, octoId: id(26) },
      { ...owner, generation: 2 },
    ]) {
      current = replacement;
      expect(store.read(create.assignmentId)).toBeUndefined();
      expect(store.readOccurrence(runId)).toBeUndefined();
      expect(store.record(create)).toMatchObject({ reason: "stale-identity" });
      expect(store.trackOccurrence(claim)).toMatchObject({ reason: "stale-identity" });
    }
    expect(
      store.record({
        ...create,
        generation: 2,
        commandId: commandId(27),
        expectedRevision: decodeAggregateVersion(1),
      }),
    ).toMatchObject({ reason: "stale-identity" });
    expect(journal.headSequence()).toBe(2);
  });

  it("refuses extra content, invalid references and mismatched scheduler definitions", () => {
    const { store, journal } = open();
    const withContent = { ...create.assignment, message: "private text" };
    expect(store.record({ ...create, assignment: withContent })).toMatchObject({
      reason: "invalid-command",
    });
    expect(() =>
      Schema.decodeUnknownSync(RecordBotAssignment)({
        ...create,
        assignment: { ...create.assignment, originalRequestRef: "private text" },
      }),
    ).toThrow();
    expect(store.record(create).ok).toBe(true);
    const unrelated = Schema.decodeUnknownSync(TrackBotOccurrence)({
      ...claim,
      occurrence: { ...claim.occurrence, definitionRevision: 2 },
    });
    expect(store.trackOccurrence(unrelated)).toMatchObject({ reason: "assignment-conflict" });
    expect(journal.headSequence()).toBe(1);
  });

  it("does not retain an assignment or its command when the host transaction rolls back", () => {
    const { store, journal } = open();
    expect(() =>
      journal.transaction(() => {
        expect(store.record(create).ok).toBe(true);
        throw new Error("interrupted");
      }),
    ).toThrow("interrupted");
    expect(store.read(create.assignmentId)).toBeUndefined();
    expect(store.record(create).ok).toBe(true);
    expect(journal.headSequence()).toBe(1);
  });
});
