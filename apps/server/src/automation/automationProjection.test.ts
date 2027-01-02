import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AutomationThreadDefinition as AutomationDefinitionSchema,
  AutomationSummary,
  decodeAutomationDefinition,
  decodeAutomationFileSourceCheckpoint,
  decodeAutomationOccurrence,
  decodeAutomationRun,
  deriveAutomationOccurrenceKey,
  type AutomationThreadDefinition,
  type AutomationId,
  type AutomationOccurrence,
  type AutomationRunId,
  type UtcTimestamp,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import { ScriptedWorkflowRunId } from "@octant/contracts/scripted-workflows";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry, catchUpProjection } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  AUTOMATION_BLOCKED,
  AUTOMATION_DEFINITION_AGGREGATE_TYPE,
  AUTOMATION_DEFINITION_EXHAUSTED,
  AUTOMATION_DISPATCH_INTENT_RECORDED,
  AUTOMATION_FIRST_TURN_ACCEPTED,
  AUTOMATION_FIRST_TURN_RUNTIME_CLAIMED,
  AUTOMATION_OCCURRENCE_CLAIMED,
  AUTOMATION_OCCURRENCE_SKIPPED,
  AUTOMATION_RUN_AGGREGATE_TYPE,
  AUTOMATION_RUN_RESULT_REPORTED,
  AutomationEventStore,
  registerAutomationEvents,
} from "./automationEventStore";
import { AutomationCommandService } from "./automationCommandService";
import { AutomationProjection } from "./automationProjection";
import { journaledEventCheckpoint } from "./automationEventSourceState";
import {
  automationSourceSnapshotDigest,
  initialAutomationFileCheckpoint,
  reconcileAutomationFileObservation,
} from "./automationFileSourceState";
import { buildAutomationRunForOccurrence } from "./automationRunIdentity";
import { automationRunIdForOccurrence } from "./automationRunIdentity";
import {
  AUTOMATION_TEST_IDS,
  AUTOMATION_TEST_NOW,
  automationDefinitionFixture,
  automationLocalWindowPrincipal,
  automationRunForDefinition,
  automationWorkflowDraftFixture,
} from "./automationTestFixtures";

const directories: Array<string> = [];
const now = AUTOMATION_TEST_NOW as UtcTimestamp;
const later = "2026-08-10T12:10:00.000Z" as UtcTimestamp;

const decodeSummary = Schema.decodeUnknownSync(AutomationSummary, {
  onExcessProperty: "error",
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-automation-projection-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

const actor = Schema.decodeUnknownSync(EventActor, { onExcessProperty: "error" })({
  kind: "local-user",
  actorId: AUTOMATION_TEST_IDS.actor,
});

let uuidCounter = 1_000;
function nextUuid(): string {
  uuidCounter += 1;
  return `cc000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

interface Harness {
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly store: AutomationEventStore;
  readonly projection: AutomationProjection;
}

function createHarness(): Harness {
  const connection = openConnection();
  const registry = registerAutomationEvents(new EventRegistry());
  const projection = new AutomationProjection();
  const journal = new Journal({
    connection,
    registry,
    projections: new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(projection),
    clock: () => now,
  });
  const store = new AutomationEventStore({ journal, uuid: nextUuid, actor });
  return { connection, journal, store, projection };
}

function automationId(suffix: string): AutomationId {
  return `aa000000-0000-4000-8000-00000000${suffix}` as AutomationId;
}

function runId(suffix: string): AutomationRunId {
  return `ab000000-0000-4000-8000-00000000${suffix}` as AutomationRunId;
}

describe("automation projection", () => {
  it("replays a completed workflow handoff linked to its occurrence without adding a routine thread", () => {
    const { journal, store, projection } = createHarness();
    const draft = automationWorkflowDraftFixture();
    const definition = decodeAutomationDefinition({
      ...draft,
      id: AUTOMATION_TEST_IDS.automation,
      lifecycle: "enabled",
      definitionRevision: 1,
      nextDueAt: draft.trigger.kind === "once" ? draft.trigger.scheduledAt : null,
      createdBy: actor,
      updatedBy: actor,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const ordinary = automationDefinitionFixture({
      id: automationId("1001"),
      createdAt: "2026-08-10T11:55:00.000Z" as UtcTimestamp,
      updatedAt: "2026-08-10T11:55:00.000Z" as UtcTimestamp,
    });
    store.appendDefinitionCreated({ automation: ordinary });
    store.appendDefinitionCreated({ automation: definition });
    const occurrence = decodeAutomationOccurrence({
      kind: "scheduled",
      automationId: definition.id,
      definitionRevision: 1,
      triggerKind: "once",
      scheduledAt: definition.nextDueAt,
    });
    const run = buildAutomationRunForOccurrence({ definition, occurrence, now });
    expect(run.definitionSnapshot.workflow).toEqual(draft.workflow);
    expect(run).not.toHaveProperty("authoritySnapshot");
    store.appendRunCreated({ run });
    const status = {
      automationId: run.automationId,
      runId: run.id,
      updatedAt: later,
    };
    store.appendRunStatusChanged({
      ...status,
      previousLifecycle: "queued",
      lifecycle: "dispatching",
      version: 2,
      expectedVersion: 1,
    });
    const handoff = {
      ...status,
      previousLifecycle: "dispatching",
      lifecycle: "completed",
      version: 3,
      expectedVersion: 2,
      workflowHandoff: {
        workflowRunId: Schema.decodeUnknownSync(ScriptedWorkflowRunId)(AUTOMATION_TEST_IDS.run),
        startedAt: later,
      },
    } as const;
    expect(() => store.appendRunStatusChanged({ ...handoff, lifecycle: "cancelled" })).toThrow();
    expect(() =>
      journal.transaction(() => {
        store.appendRunStatusChanged(handoff);
        throw new Error("combined commit failed");
      }),
    ).toThrow("combined commit failed");
    expect(projection.getRun(run.id)?.lifecycle).toBe("dispatching");
    store.appendRunStatusChanged(handoff);
    const { workflowHandoff: _handoff, ...staleStatus } = handoff;
    expect(() =>
      store.appendRunStatusChanged({ ...staleStatus, lifecycle: "cancelled" }),
    ).toThrow();
    expect(projection.getRun(run.id)).toEqual({
      ...run,
      lifecycle: "completed",
      workflowHandoff: handoff.workflowHandoff,
      version: 3,
      updatedAt: later,
    });
    const rebuilt = new AutomationProjection();
    store.replayEach((frame) => rebuilt.applyEnvelope(frame));
    expect(rebuilt.getRun(run.id)).toEqual(projection.getRun(run.id));
    expect(rebuilt.getDefinition(definition.id)).toEqual(definition);
    expect(projection.listDefinitions()).toEqual([ordinary, definition]);
    expect(projection.listSummaries({ hostId: definition.hostId, mode: "all", limit: 1 })).toEqual({
      items: [expect.objectContaining({ id: ordinary.id })],
    });
    expect(
      projection.totals({
        hostId: definition.hostId,
        mode: "all",
        since: now,
        accessible: new Map([[String(definition.projectId), definition.mode]]),
      }),
    ).toEqual({ automations: 1, enabled: 1, runs: 0, succeeded: 0, ended: 0 });
  });

  it("retains an explicit unknown-activity hold when manual starts exceed the owned window bound, including replay", () => {
    const { store, projection } = createHarness();
    const definition = automationDefinitionFixture({
      trigger: {
        kind: "file-arrival",
        directory: "Inbox",
        includeExtensions: ["txt"],
        excludeDirectories: [],
        settleSeconds: 2,
        automaticStartLimit: 8,
      },
      nextDueAt: null,
    });
    store.appendDefinitionCreated({
      automation: definition,
      fileSource: initialAutomationFileCheckpoint("a".repeat(64), now),
    });
    for (let index = 0; index < 65; index++) {
      const suffix = String(3000 + index);
      const run = automationRunForDefinition(definition, {
        id: runId(suffix),
        runNowRequestId: `ad000000-0000-4000-8000-00000000${suffix}`,
      });
      store.appendRunCreated({ run });
      store.appendRunStatusChanged({
        automationId: run.automationId,
        runId: run.id,
        previousLifecycle: "queued",
        lifecycle: "cancelled",
        version: 2,
        expectedVersion: 1,
        updatedAt: now,
      });
    }
    const source = projection.getFileSource(definition.id);
    expect(source).toMatchObject({
      phase: "needs-rearm",
      reason: "activity-history-limit",
      automaticStarts: 0,
    });
    expect(source?.activityWindow).toHaveLength(64);
    const rebuilt = new AutomationProjection();
    store.replayEach((frame) => rebuilt.applyEnvelope(frame));
    expect(rebuilt.getFileSource(definition.id)).toEqual(source);
  });

  it("holds more runs once the person raises a file routine's activity window, and clears it only after its runs and their delegated children finish, including replay", () => {
    const { store, projection } = createHarness();
    let childStatus: "running" | "completed" = "running";
    const commands = new AutomationCommandService({
      store,
      projection,
      hostId: String(automationDefinitionFixture().hostId),
      clock: () => now,
      readChildren: (threadId) =>
        threadId === "thread-of-finished-run" ? [{ lifecycleStatus: childStatus }] : [],
    });
    const definition = automationDefinitionFixture({
      trigger: {
        kind: "file-arrival",
        directory: "Inbox",
        includeExtensions: ["txt"],
        excludeDirectories: [],
        settleSeconds: 2,
        automaticStartLimit: 8,
      },
      nextDueAt: null,
    });
    store.appendDefinitionCreated({
      automation: definition,
      fileSource: initialAutomationFileCheckpoint("a".repeat(64), now),
    });
    const change = (
      change:
        | { readonly kind: "raise"; readonly activityWindowLimit: number }
        | { readonly kind: "clear" },
    ) =>
      commands.execute({
        kind: "change-file-automation-activity-window",
        automationId: definition.id,
        expectedVersion: projection.getDefinition(definition.id)?.version ?? 0,
        principal: automationLocalWindowPrincipal(),
        origin: { kind: "interactive" },
        change,
      } as never);
    expect(change({ kind: "raise", activityWindowLimit: 128 }).kind).toBe("automation-updated");
    const start = (index: number, finished: boolean) => {
      const suffix = String(4000 + index);
      const run = automationRunForDefinition(definition, {
        id: runId(suffix),
        runNowRequestId: `ad000000-0000-4000-8000-00000000${suffix}`,
      });
      store.appendRunCreated({ run });
      if (finished)
        store.appendRunStatusChanged({
          automationId: run.automationId,
          runId: run.id,
          previousLifecycle: "queued",
          lifecycle: "cancelled",
          version: 2,
          expectedVersion: 1,
          updatedAt: now,
        });
      return run;
    };
    for (let index = 0; index < 65; index++) start(index, true);
    expect(projection.getFileSource(definition.id)).toMatchObject({
      phase: "arming",
      activityWindowLimit: 128,
    });
    expect(projection.getFileSource(definition.id)?.activityWindow).toHaveLength(65);
    expect(change({ kind: "raise", activityWindowLimit: 64 })).toMatchObject({ reason: "invalid" });

    const running = start(99, false);
    expect(change({ kind: "clear" })).toMatchObject({ reason: "active-occurrence" });
    expect(projection.getFileSource(definition.id)?.activityWindow).toHaveLength(66);
    store.appendRunStatusChanged({
      automationId: running.automationId,
      runId: running.id,
      previousLifecycle: "queued",
      lifecycle: "cancelled",
      version: 2,
      expectedVersion: 1,
      updatedAt: now,
    });
    // The run has finished but a child it delegated is still writing.
    const readRun = projection.getRun.bind(projection);
    const withThread = vi.spyOn(projection, "getRun").mockImplementation((id) => {
      const run = readRun(id);
      return run !== undefined && String(run.id) === String(running.id)
        ? ({ ...run, threadId: "thread-of-finished-run" } as typeof run)
        : run;
    });
    expect(change({ kind: "clear" })).toMatchObject({ reason: "active-occurrence" });
    childStatus = "completed";
    expect(change({ kind: "clear" }).kind).toBe("automation-updated");
    withThread.mockRestore();
    const cleared = projection.getFileSource(definition.id);
    expect(cleared).toMatchObject({
      phase: "arming",
      reason: "activity-unknown",
      activityWindow: [],
      activityWindowLimit: 128,
    });
    const rebuilt = new AutomationProjection();
    store.replayEach((frame) => rebuilt.applyEnvelope(frame));
    expect(rebuilt.getFileSource(definition.id)).toEqual(cleared);
  });

  it("atomically retains a complete file observation and one debit with its deterministic run through replay", () => {
    const { store, projection } = createHarness();
    const definition = automationDefinitionFixture({
      trigger: {
        kind: "file-arrival",
        directory: "Inbox",
        includeExtensions: ["txt"],
        excludeDirectories: [],
        settleSeconds: 2,
        automaticStartLimit: 8,
      },
      nextDueAt: null,
    });
    const initial = initialAutomationFileCheckpoint("a".repeat(64), now);
    store.appendDefinitionCreated({ automation: definition, fileSource: initial });
    const baseline = {
      ...initial,
      observationRevision: 2,
      baselineReady: true,
      phase: "watching" as const,
    };
    store.appendOccurrenceLedger({
      automationId: definition.id,
      expectedVersion: 1,
      events: [
        { kind: "file-source-observed", definitionRevision: 1, checkpoint: baseline, at: now },
      ],
    });
    const snapshot = [{ path: "new.txt", digest: "b".repeat(64), size: 2 }];
    const checkpoint = {
      ...baseline,
      observationRevision: 3,
      automaticStarts: 1,
      baseline: snapshot,
      baselineDigest: automationSourceSnapshotDigest(snapshot),
    };
    const occurrence: AutomationOccurrence = {
      kind: "file-arrival",
      automationId: definition.id,
      definitionRevision: definition.definitionRevision,
      source: { checkpoint, files: ["new.txt"], automaticStartOrdinal: 1 },
    };
    const run = buildAutomationRunForOccurrence({ definition, occurrence, now });
    store.appendRunCreated({ run });
    // A crash at this boundary leaves a run, but no authoritative occurrence debit/dispatch.
    expect(projection.getFileSource(definition.id)?.automaticStarts).toBe(0);
    const frames = store.appendOccurrenceLedger({
      automationId: definition.id,
      expectedVersion: 2,
      events: [
        { kind: "file-source-observed", definitionRevision: 1, checkpoint, at: now },
        { kind: "occurrence-claimed", occurrence, runId: run.id, at: now },
      ],
    });
    expect(projection.getFileSource(definition.id)).toMatchObject({
      automaticStarts: 1,
      activityWindow: [run.id],
      baseline: snapshot,
    });
    expect(projection.isOccurrenceConsumed(definition.id, run.occurrenceKey)).toBe(true);
    expect(() =>
      store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: 2,
        events: [{ kind: "file-source-observed", definitionRevision: 1, checkpoint, at: now }],
      }),
    ).toThrow();
    for (const frame of frames) projection.applyEnvelope(frame);
    expect(projection.getFileSource(definition.id)?.automaticStarts).toBe(1);
    projection.clear();
    store.replayEach((frame) => projection.applyEnvelope(frame));
    expect(projection.getFileSource(definition.id)).toMatchObject({
      automaticStarts: 1,
      observationRevision: 3,
      activityWindow: [run.id],
    });
    expect(projection.listRuns({ automationId: definition.id, limit: 10 }).runs).toHaveLength(1);
    const summary = decodeSummary(
      projection.listSummaries({ hostId: definition.hostId, mode: "all", limit: 10 }).items[0],
    );
    expect(summary.fileSource).toMatchObject({ phase: "watching", remainingStarts: 7 });
    expect(JSON.stringify(summary)).not.toContain("new.txt");
  });

  // The frames an older host wrote are the same; only what is read from them changed.
  it.each(["could not read the folder", "started a run for a file from the pause"])(
    "replays an older journal in which Octant paused a file routine itself and, once resumed, %s",
    (next) => {
      const { store, projection } = createHarness();
      const trigger = {
        kind: "file-arrival" as const,
        directory: "Inbox",
        includeExtensions: ["txt"],
        excludeDirectories: [],
        settleSeconds: 2,
        automaticStartLimit: 8,
      };
      const definition = automationDefinitionFixture({ trigger, nextDueAt: null });
      const initial = initialAutomationFileCheckpoint("a".repeat(64), now);
      const watching = {
        ...initial,
        observationRevision: 2,
        baselineReady: true,
        phase: "watching" as const,
      };
      store.appendDefinitionCreated({ automation: definition, fileSource: initial });
      store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: 1,
        events: [
          { kind: "file-source-observed", definitionRevision: 1, checkpoint: watching, at: now },
          { kind: "blocked", reason: "host-mismatch", at: now },
        ],
      });
      const replayed = () => {
        const rebuilt = new AutomationProjection();
        store.replayEach((frame) => rebuilt.applyEnvelope(frame));
        expect(rebuilt.getFileSource(definition.id)).toEqual(
          projection.getFileSource(definition.id),
        );
        return {
          source: decodeAutomationFileSourceCheckpoint(rebuilt.getFileSource(definition.id)),
          runs: rebuilt.listRuns({ automationId: definition.id, limit: 10 }).runs.length,
        };
      };
      expect(replayed()).toEqual({ source: { ...watching, phase: "arming" }, runs: 0 });

      store.appendDefinitionLifecycleChanged({
        automation: { ...definition, version: 4 as never },
        previousLifecycle: "paused",
        expectedVersion: 3,
      });
      const arrived = [{ path: "in-the-pause.txt", digest: "b".repeat(64), size: 2 }];
      const seen = { ...watching, observationRevision: 3, coverageGap: true };
      if (next === "could not read the folder") {
        store.appendOccurrenceLedger({
          automationId: definition.id,
          expectedVersion: 4,
          events: [
            {
              kind: "file-source-observed",
              definitionRevision: 1,
              checkpoint: { ...seen, phase: "unavailable", reason: "source-unavailable" },
              at: now,
            },
          ],
        });
        const { source, runs } = replayed();
        expect(source).toEqual({ ...seen, phase: "arming", reason: "source-unavailable" });
        expect(runs).toBe(0);
        expect(
          reconcileAutomationFileObservation({
            trigger,
            previous: source,
            snapshot: arrived,
            observedAt: now,
            settled: true,
            activity: "quiet",
            coverageGap: true,
            missedRunPolicy: "run-once",
          }),
        ).toMatchObject({
          kind: "checkpoint",
          checkpoint: { phase: "watching", automaticStarts: 0, baseline: arrived },
        });
        return;
      }
      const checkpoint = {
        ...seen,
        automaticStarts: 1,
        baseline: arrived,
        baselineDigest: automationSourceSnapshotDigest(arrived),
      };
      const occurrence: AutomationOccurrence = {
        kind: "file-arrival",
        automationId: definition.id,
        definitionRevision: definition.definitionRevision,
        source: { checkpoint, files: ["in-the-pause.txt"], automaticStartOrdinal: 1 },
      };
      const run = buildAutomationRunForOccurrence({ definition, occurrence, now });
      store.appendRunCreated({ run });
      store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: 4,
        events: [
          { kind: "file-source-observed", definitionRevision: 1, checkpoint, at: now },
          { kind: "occurrence-claimed", occurrence, runId: run.id, at: now },
        ],
      });
      expect(replayed()).toEqual({ source: { ...checkpoint, activityWindow: [run.id] }, runs: 1 });
    },
  );

  it("does not persist a partial observation or mismatched content digest", () => {
    const { store, projection } = createHarness();
    const definition = automationDefinitionFixture({
      trigger: {
        kind: "file-arrival",
        directory: "Inbox",
        includeExtensions: [],
        excludeDirectories: [],
        settleSeconds: 2,
        automaticStartLimit: 8,
      },
      nextDueAt: null,
    });
    const initial = initialAutomationFileCheckpoint("a".repeat(64), now);
    store.appendDefinitionCreated({ automation: definition, fileSource: initial });
    expect(() =>
      store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: 1,
        events: [
          {
            kind: "file-source-observed",
            definitionRevision: 1,
            checkpoint: {
              ...initial,
              observationRevision: 2,
              baseline: [{ path: "secret.txt", size: 1, digest: "b".repeat(64) }],
              baselineReady: true,
            },
            at: now,
          },
        ],
      }),
    ).toThrow();
    expect(projection.getDefinition(definition.id)?.version).toBe(1);
    expect(projection.getFileSource(definition.id)).toEqual(initial);
  });

  it("projects bounded sanitized summaries with next due and latest run state", () => {
    const { store, projection } = createHarness();
    const work = automationDefinitionFixture({ id: automationId("1001") as never });
    store.appendDefinitionCreated({ automation: work });

    const run = automationRunForDefinition(work, { id: runId("2001") });
    store.appendRunCreated({ run });

    const list = projection.listSummaries({
      hostId: work.hostId,
      mode: "all",
      limit: 10,
    });
    expect(list.items).toHaveLength(1);
    const summary = decodeSummary(list.items[0]);
    expect(summary).toMatchObject({
      id: work.id,
      displayName: work.displayName,
      lifecycle: "enabled",
      nextDueAt: work.nextDueAt,
      latestRunLifecycle: "queued",
      version: 1,
    });
    // Sanitized: the summary never leaks prompts, bindings, receipts, or
    // authority facts.
    const keys = Object.keys(list.items[0] as Record<string, unknown>);
    for (const forbidden of [
      "taskPrompt",
      "binding",
      "executionProfile",
      "authorityProfile",
      "deliveryTarget",
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it("lists the last seven runs oldest first so a strip reads left to right in time", () => {
    const { store, projection } = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1031") as never });
    store.appendDefinitionCreated({ automation: definition });
    for (let hour = 1; hour <= 9; hour += 1) {
      const suffix = String(3000 + hour);
      const at = `2026-08-09T${String(hour).padStart(2, "0")}:00:00.000Z`;
      store.appendRunCreated({
        run: automationRunForDefinition(definition, {
          id: runId(suffix),
          runNowRequestId: `ad000000-0000-4000-8000-00000000${suffix}`,
          at,
        }),
      });
    }
    const summary = decodeSummary(
      projection.listSummaries({ hostId: definition.hostId, mode: "all", limit: 10 }).items[0],
    );
    expect(summary.recentRuns?.map((run) => run.at)).toEqual(
      [3, 4, 5, 6, 7, 8, 9].map((hour) => `2026-08-09T0${hour}:00:00.000Z`),
    );
  });

  it("rejects a summary that carries more than seven recent runs", () => {
    const { store, projection } = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1032") as never });
    store.appendDefinitionCreated({ automation: definition });
    const [summary] = projection.listSummaries({
      hostId: definition.hostId,
      mode: "all",
      limit: 10,
    }).items;
    const run = { lifecycle: "completed", at: now };
    expect(() =>
      decodeSummary({ ...summary, recentRuns: Array.from({ length: 8 }, () => run) }),
    ).toThrow();
  });

  it("totals only visible Automations and only runs inside the window", () => {
    const { store, projection } = createHarness();
    const visible = automationDefinitionFixture({ id: automationId("1041") as never });
    const hidden = automationDefinitionFixture({
      id: automationId("1042") as never,
      projectId: AUTOMATION_TEST_IDS.otherProject as never,
      binding: { ...visible.binding, projectId: AUTOMATION_TEST_IDS.otherProject as never },
      executionProfile: {
        ...visible.executionProfile,
        projectId: AUTOMATION_TEST_IDS.otherProject as never,
      },
    });
    store.appendDefinitionCreated({ automation: visible });
    store.appendDefinitionCreated({ automation: hidden });
    const since = "2026-08-10T00:00:00.000Z" as UtcTimestamp;
    const addRun = (
      definition: AutomationThreadDefinition,
      suffix: string,
      at: string,
      lifecycle: "completed" | "failed" | "queued",
    ) => {
      const run = automationRunForDefinition(definition, {
        id: runId(suffix),
        runNowRequestId: `ad000000-0000-4000-8000-00000000${suffix}`,
        at,
      });
      store.appendRunCreated({ run });
      const updatedAt = at as UtcTimestamp;
      const change = (
        previousLifecycle: "queued" | "running",
        next: "running" | "completed" | "failed",
        version: number,
      ) =>
        store.appendRunStatusChanged({
          automationId: run.automationId,
          runId: run.id,
          previousLifecycle,
          lifecycle: next,
          version,
          expectedVersion: version - 1,
          ...(next === "failed"
            ? { failure: { reason: "runtime-failed" as const, message: "The run failed." } }
            : {}),
          updatedAt,
        });
      if (lifecycle === "completed") {
        change("queued", "running", 2);
        change("running", "completed", 3);
      } else if (lifecycle === "failed") {
        change("queued", "failed", 2);
      }
    };
    addRun(visible, "4001", since, "completed");
    addRun(visible, "4002", "2026-08-10T06:00:00.000Z", "failed");
    addRun(visible, "4003", "2026-08-09T23:59:59.999Z", "completed");
    // One still going counts as a run, and not yet toward how many succeeded.
    addRun(visible, "4005", "2026-08-10T08:00:00.000Z", "queued");
    addRun(hidden, "4004", "2026-08-10T07:00:00.000Z", "completed");

    expect(
      projection.totals({
        hostId: visible.hostId,
        mode: "all",
        accessible: new Map([[String(visible.projectId), visible.mode]]),
        since,
      }),
    ).toEqual({ automations: 1, enabled: 1, runs: 3, succeeded: 1, ended: 2 });
  });

  it("filters by mode and project, searches names, and paginates with a cursor", () => {
    const { store, projection } = createHarness();
    const first = automationDefinitionFixture({
      id: automationId("1011") as never,
      displayName: "Nightly notes" as never,
    });
    const second = automationDefinitionFixture({
      id: automationId("1012") as never,
      displayName: "Weekly digest" as never,
      updatedAt: later,
      createdAt: later,
    });
    store.appendDefinitionCreated({ automation: first });
    store.appendDefinitionCreated({ automation: second });

    const firstPage = projection.listSummaries({ hostId: first.hostId, mode: "work", limit: 1 });
    expect(firstPage.items.map((item) => item.id)).toEqual([second.id]);
    expect(firstPage.nextCursor).toBeDefined();
    const secondPage = projection.listSummaries({
      hostId: first.hostId,
      mode: "work",
      limit: 1,
      cursor: firstPage.nextCursor,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual([first.id]);
    expect(secondPage.nextCursor).toBeUndefined();

    expect(
      projection
        .listSummaries({ hostId: first.hostId, mode: "code", limit: 10 })
        .items.map((item) => item.id),
    ).toEqual([]);
    expect(
      projection
        .listSummaries({ hostId: first.hostId, mode: "all", limit: 10, search: "digest" })
        .items.map((item) => item.id),
    ).toEqual([second.id]);
    expect(
      projection
        .listSummaries({
          hostId: first.hostId,
          mode: "all",
          limit: 10,
          projectId: AUTOMATION_TEST_IDS.otherProject as never,
        })
        .items.map((item) => item.id),
    ).toEqual([]);
  });

  it("keeps bounded newest-first run history with cursor replay", () => {
    const { store, projection } = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1021") as never });
    store.appendDefinitionCreated({ automation: definition });

    const runIds = ["2011", "2012", "2013"].map((suffix, index) => {
      const run = automationRunForDefinition(definition, {
        id: runId(suffix),
        runNowRequestId: `ad000000-0000-4000-8000-00000000${suffix}`,
        at: `2026-08-10T12:0${index + 1}:00.000Z`,
      });
      store.appendRunCreated({ run });
      return run.id;
    });

    store.appendRunStatusChanged({
      automationId: definition.id,
      runId: runIds[0]!,
      previousLifecycle: "queued",
      lifecycle: "cancelled",
      version: 2,
      expectedVersion: 1,
      updatedAt: later,
    });

    const firstPage = projection.listRuns({ automationId: definition.id, limit: 2 });
    expect(firstPage.runs.map((run) => run.id)).toEqual([runIds[2], runIds[1]]);
    expect(firstPage.nextCursor).toBeDefined();
    const secondPage = projection.listRuns({
      automationId: definition.id,
      limit: 2,
      cursor: firstPage.nextCursor,
    });
    expect(secondPage.runs.map((run) => run.id)).toEqual([runIds[0]]);
    expect(secondPage.nextCursor).toBeUndefined();
    expect(secondPage.runs[0]?.lifecycle).toBe("cancelled");

    expect(projection.latestRun(definition.id)?.id).toBe(runIds[2]);
    expect(projection.activeRun(definition.id)?.id).toBe(runIds[2]);
    for (const run of firstPage.runs) {
      expect(() => decodeAutomationRun(run)).not.toThrow();
    }
  });

  it("applies run receipts and archive lifecycle while preserving history", () => {
    const { store, projection } = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1031") as never });
    store.appendDefinitionCreated({ automation: definition });
    const run = automationRunForDefinition(definition, { id: runId("2031") });
    store.appendRunCreated({ run });
    store.appendRunCancellation({
      automationId: definition.id,
      runId: run.id,
      previousLifecycle: "queued",
      tombstone: { requestId: AUTOMATION_TEST_IDS.cancelRequest as never, cancelledAt: later },
      expectedVersion: 1,
      updatedAt: later,
    });

    const cancelled = projection.getRun(run.id);
    expect(cancelled?.lifecycle).toBe("cancelled");
    expect(cancelled?.cancellationTombstone?.requestId).toBe(AUTOMATION_TEST_IDS.cancelRequest);
    expect(cancelled?.version).toBe(3);
    expect(() => decodeAutomationRun(cancelled)).not.toThrow();

    const archived = automationDefinitionFixture({
      id: definition.id as never,
      lifecycle: "archived",
      nextDueAt: null,
      version: 2 as never,
      updatedAt: later,
    });
    store.appendDefinitionLifecycleChanged({
      automation: archived,
      previousLifecycle: "enabled",
      expectedVersion: 1,
    });
    expect(projection.getDefinition(definition.id)?.lifecycle).toBe("archived");
    // Archive preserves run history.
    expect(projection.listRuns({ automationId: definition.id, limit: 10 }).runs).toHaveLength(1);
  });

  it("rebuilds identically from replay and ignores stale duplicate frames", () => {
    const { store, projection } = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1041") as never });
    store.appendDefinitionCreated({ automation: definition });
    const updated = automationDefinitionFixture({
      id: definition.id as never,
      displayName: "Renamed" as never,
      definitionRevision: 2 as never,
      version: 2 as never,
      updatedAt: later,
    });
    store.appendDefinitionUpdated({
      automation: updated,
      previousDefinitionRevision: 1,
      expectedVersion: 1,
    });

    const replay = store.replayAll();
    expect(replay.status).toBe("ok");
    if (replay.status !== "ok") return;

    const rebuilt = new AutomationProjection();
    for (const envelope of replay.events) rebuilt.apply(undefined as never, envelope);
    // Applying the same frames a second time must not change state.
    for (const envelope of replay.events) rebuilt.apply(undefined as never, envelope);

    expect(rebuilt.getDefinition(definition.id)).toEqual(projection.getDefinition(definition.id));
    expect(rebuilt.listSummaries({ hostId: definition.hostId, mode: "all", limit: 10 })).toEqual(
      projection.listSummaries({ hostId: definition.hostId, mode: "all", limit: 10 }),
    );
  });
});

describe("a routine's latest event run in its summary", () => {
  it("keeps a small event's data, which Home reads for its branch, and leaves out a webhook delivery's", () => {
    const { store, projection } = createHarness();
    const summaryFor = (suffix: string, integrationId: string, data: string) => {
      const base = automationDefinitionFixture({ id: automationId(suffix) });
      const definition = Schema.decodeUnknownSync(AutomationDefinitionSchema)({
        ...base,
        nextDueAt: null,
        trigger: {
          kind: "integration-event",
          integrationId,
          sourceId: "endpoint",
          filters: { endpoint: "AAAAAAAAAAAAAAAAAAAAAA" },
          sourceIdentity: "d".repeat(64),
          sourceLabel: "Events",
          pollMinutes: 1,
          automaticStartLimit: 8,
        },
      });
      const checkpoint = {
        sourceIdentity: "d".repeat(64),
        observationRevision: 0,
        automaticStarts: 0,
        baselineReady: false,
        seen: [],
        pending: [],
        observedAt: now,
        phase: "arming" as const,
        coverageGap: false,
      };
      store.appendDefinitionCreated({ automation: definition, eventSource: checkpoint });
      const event = { id: "e-1", label: "Event", occurredAt: now, data, routineOutput: false };
      const occurrence: AutomationOccurrence = {
        kind: "integration-event",
        automationId: definition.id,
        definitionRevision: definition.definitionRevision,
        source: {
          event,
          checkpoint: {
            ...checkpoint,
            observationRevision: 1,
            automaticStarts: 1,
            baselineReady: true,
            phase: "watching",
            seen: ["e-1"],
          },
        },
      };
      const built = buildAutomationRunForOccurrence({ definition, occurrence, now });
      store.appendRunCreated({ run: built });
      return decodeSummary(
        projection
          .listSummaries({ hostId: definition.hostId, mode: "all", limit: 10 })
          .items.find((item) => String(item.id) === String(definition.id)),
      );
    };
    const ci = JSON.stringify({ repository: "octant/octant", branch: "feature/list" });
    expect(summaryFor("1401", "octant.github", ci).latestEventRun?.event.data).toBe(ci);
    const delivery = JSON.stringify({ body: "x".repeat(50_000) });
    expect(summaryFor("1402", "octant.webhooks", delivery).latestEventRun?.event.data).toBe("");
  });
});

describe("a webhook routine's deliveries that did not start a run", () => {
  it("counts deliveries that did not start a run, and rebuilds the same count from the journal", () => {
    const { store, projection } = createHarness();
    const identity = "b".repeat(64);
    const base = automationDefinitionFixture({ id: automationId("1201") });
    const definition = Schema.decodeUnknownSync(AutomationDefinitionSchema)({
      ...base,
      nextDueAt: null,
      trigger: {
        kind: "integration-event",
        integrationId: "fixture",
        sourceId: "deliveries",
        filters: {},
        sourceIdentity: identity,
        sourceLabel: "Fixture deliveries",
        pollMinutes: 1,
        automaticStartLimit: 8,
      },
    });
    const checkpoint = (
      revision: number,
      baselineReady: boolean,
      seen: ReadonlyArray<string>,
      observedWindow: ReadonlyArray<string>,
      pending: ReadonlyArray<string> = [],
      held = false,
    ) => ({
      sourceIdentity: identity,
      observationRevision: revision,
      automaticStarts: 0,
      baselineReady,
      seen,
      pending: pending.map((id) => ({
        id,
        label: id,
        occurredAt: now,
        data: "{}",
        routineOutput: false,
      })),
      observedAt: now,
      observedWindow,
      ...(held
        ? { phase: "held" as const, reason: "busy-input" as const }
        : { phase: baselineReady ? ("watching" as const) : ("arming" as const) }),
      coverageGap: false,
    });
    store.appendDefinitionCreated({
      automation: definition,
      eventSource: checkpoint(0, false, [], []),
    });
    let version = 1;
    const look = (
      revision: number,
      seen: ReadonlyArray<string>,
      window: ReadonlyArray<string>,
      pending: ReadonlyArray<string> = [],
      held = false,
    ) => {
      store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: version,
        events: [
          {
            kind: "event-source-observed",
            definitionRevision: definition.definitionRevision,
            checkpoint: checkpoint(revision, true, seen, window, pending, held),
            at: later,
          },
        ],
      });
      version += 1;
    };
    // The baseline look counts nothing it left out.
    look(1, ["a"], ["a", "b"]);
    expect(projection.getEventSourceNotRun(definition.id)).toBe(0);
    look(2, ["a", "d"], ["a", "b", "c", "d"]);
    expect(projection.getEventSourceNotRun(definition.id)).toBe(1);
    // A delivery still in the window is counted once.
    look(3, [], ["c", "e"]);
    expect(projection.getEventSourceNotRun(definition.id)).toBe(2);
    // A waiting delivery its routine's edited conditions now leave out is counted.
    look(4, ["e", "p"], ["c", "e", "p"], ["p"]);
    expect(projection.getEventSourceNotRun(definition.id)).toBe(2);
    look(5, ["e"], ["c", "e", "p"]);
    expect(projection.getEventSourceNotRun(definition.id)).toBe(3);
    // So is one dropped on a look that holds the routine for a new arrival.
    look(6, ["e", "q"], ["c", "e", "q"], ["q"]);
    expect(projection.getEventSourceNotRun(definition.id)).toBe(3);
    look(7, ["e", "r"], ["c", "e", "q", "r"], ["r"], true);
    expect(projection.getEventSourceNotRun(definition.id)).toBe(4);
    // A new event waiting its turn, kept out of seen as a source that reads
    // back keeps it, is not one left out.
    look(8, ["c", "e"], ["c", "e", "s"], ["s"]);
    expect(projection.getEventSourceNotRun(definition.id)).toBe(4);

    const replay = store.replayAll();
    if (replay.status !== "ok") throw new Error(replay.status);
    const rebuilt = new AutomationProjection();
    for (const envelope of replay.events) rebuilt.apply(undefined as never, envelope);
    expect(rebuilt.getEventSourceNotRun(definition.id)).toBe(4);
  });
});

describe("the events of a routine that started no run", () => {
  const identity = "e".repeat(64);
  const minute = (index: number) =>
    new Date(Date.parse(later) + index * 60_000).toISOString() as UtcTimestamp;

  function routine(suffix: string) {
    const { store, projection } = createHarness();
    const base = automationDefinitionFixture({ id: automationId(suffix) });
    const definition = Schema.decodeUnknownSync(AutomationDefinitionSchema)({
      ...base,
      nextDueAt: null,
      trigger: {
        kind: "integration-event",
        integrationId: "fixture",
        sourceId: "deliveries",
        filters: { "when-1": "body.action is opened" },
        sourceIdentity: identity,
        sourceLabel: "Fixture deliveries",
        pollMinutes: 1,
      },
    });
    let revision = 0;
    let current = definition;
    const checkpoint = (input: Look) => ({
      sourceIdentity: identity,
      observationRevision: revision,
      automaticStarts: 0,
      baselineReady: input.arming !== true,
      seen: input.seen ?? [],
      pending: (input.pending ?? []).map((id) => ({
        id,
        label: id,
        occurredAt: now,
        data: "{}",
        routineOutput: false,
      })),
      observedAt: minute(revision),
      ...(input.window === undefined ? {} : { observedWindow: input.window }),
      phase: input.phase ?? (input.arming === true ? ("arming" as const) : ("watching" as const)),
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      coverageGap: false,
    });
    store.appendDefinitionCreated({
      automation: definition,
      eventSource: checkpoint({ arming: true }),
    });
    const look = (input: Look) => {
      revision += 1;
      store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: current.version,
        events: [
          {
            kind: "event-source-observed",
            definitionRevision: current.definitionRevision,
            checkpoint: checkpoint(input),
            at: minute(revision),
          },
        ],
      });
      current = { ...current, version: (current.version + 1) as typeof current.version };
    };
    const save = (filters: Readonly<Record<string, string>>, rearm = false) => {
      if (rearm) revision += 1;
      const automation = Schema.decodeUnknownSync(AutomationDefinitionSchema)({
        ...current,
        trigger: { ...current.trigger, filters },
        version: current.version + 1,
        definitionRevision: current.definitionRevision + 1,
      });
      store.appendDefinitionUpdated({
        automation,
        previousDefinitionRevision: current.definitionRevision,
        expectedVersion: current.version,
        ...(rearm ? { eventSource: checkpoint({ arming: true }) } : {}),
      });
      current = automation;
    };
    const ids = (from = projection) =>
      from.getUnstartedEvents(definition.id).map((event) => `${event.id}:${event.why}`);
    const rebuilt = () => {
      const replay = store.replayAll();
      if (replay.status !== "ok") throw new Error(replay.status);
      const again = new AutomationProjection();
      for (const envelope of replay.events) again.apply(undefined as never, envelope);
      return again;
    };
    return { definition, projection, look, save, ids, rebuilt };
  }

  interface Look {
    readonly arming?: boolean;
    readonly seen?: ReadonlyArray<string>;
    readonly window?: ReadonlyArray<string>;
    readonly pending?: ReadonlyArray<string>;
    readonly phase?: "held" | "needs-rearm" | "unavailable";
    readonly reason?: "busy-input" | "source-limit" | "automatic-start-limit";
  }

  it("names those at the first look, those the filters left out and those a re-arm skipped, and rebuilds the same", () => {
    const { definition, projection, look, save, ids, rebuilt } = routine("1501");
    const filters = { "when-1": "body.action is opened" };
    // Held back at the first look (`b`) counts as there, matching or not (`a`).
    look({ seen: ["a", "b"], window: ["a", "c"] });
    expect(ids()).toEqual(["a:first-check", "c:first-check", "b:first-check"]);
    look({ seen: ["run"], window: ["a", "c", "run", "d"] });
    look({ seen: ["p"], window: ["d", "p"], pending: ["p"] });
    // A waiting one the filters no longer take, on a look that stops the routine.
    look({
      seen: ["q"],
      window: ["p", "q", "e"],
      pending: ["q"],
      phase: "held",
      reason: "busy-input",
    });
    expect(ids().slice(3)).toEqual(["d:rules", "e:rules", "p:rules"]);
    const at = (id: string) =>
      projection.getUnstartedEvents(definition.id).find((event) => event.id === id)?.at;
    expect([at("a"), at("d"), at("e")]).toEqual([minute(1), minute(2), minute(4)]);
    // The re-arm skips what waited; the next first look is not the routine's first.
    save(filters, true);
    look({ seen: ["late"], window: ["q", "e", "late"] });
    expect(ids().slice(3)).toEqual(["d:rules", "e:rules", "p:rules", "q:other", "late:other"]);
    expect(projection.getEventSourceNotRun(definition.id)).toBe(0);
    expect(rebuilt().getUnstartedEvents(definition.id)).toEqual(
      projection.getUnstartedEvents(definition.id),
    );
  });

  it("forgets the reasons once the filters are edited, and keeps them through any other save", () => {
    const { look, save, ids } = routine("1502");
    look({ window: ["a"] });
    look({ window: ["a", "b"] });
    save({ "when-1": "body.action is opened" });
    expect(ids()).toEqual(["a:first-check", "b:rules"]);
    save({ "when-1": "body.action is closed" });
    expect(ids()).toEqual(["a:first-check", "b:other"]);
    look({ window: ["b", "c"] });
    expect(ids()).toEqual(["a:first-check", "b:other", "c:rules"]);
  });

  it("gives no reason for an event a routine stopped on because it could not take them all", () => {
    const { look, ids } = routine("1503");
    look({ window: [] });
    look({ window: ["a", "b"], phase: "needs-rearm", reason: "source-limit" });
    expect(ids()).toEqual([]);
  });

  it("keeps the newest fifty", () => {
    const { look, ids } = routine("1504");
    look({ window: [] });
    look({ window: Array.from({ length: 60 }, (_, index) => `e-${index}`) });
    expect(ids()).toHaveLength(50);
    expect(ids().at(-1)).toBe("e-59:rules");
  });
});

describe("a pending delivery's data in the journal", () => {
  it("journals a pending delivery's data once and rebuilds it from the first look", () => {
    const { store, projection } = createHarness();
    const identity = "c".repeat(64);
    const base = automationDefinitionFixture({ id: automationId("1301") });
    const definition = Schema.decodeUnknownSync(AutomationDefinitionSchema)({
      ...base,
      nextDueAt: null,
      trigger: {
        kind: "integration-event",
        integrationId: "fixture",
        sourceId: "deliveries",
        filters: {},
        sourceIdentity: identity,
        sourceLabel: "Fixture deliveries",
        pollMinutes: 1,
        automaticStartLimit: 8,
      },
    });
    const data = JSON.stringify({
      method: "POST",
      headers: {},
      query: {},
      body: "x".repeat(100_000),
    });
    const delivery = {
      id: "AAAAAAAAAAAAAAAAAAAAAA:one",
      label: "Webhook delivery",
      occurredAt: now,
      data,
      routineOutput: false,
    };
    const checkpoint = (revision: number, pending: ReadonlyArray<typeof delivery>) => ({
      sourceIdentity: identity,
      observationRevision: revision,
      automaticStarts: 0,
      baselineReady: true,
      seen: [],
      pending,
      observedAt: now,
      phase: "watching" as const,
      coverageGap: false,
    });
    store.appendDefinitionCreated({
      automation: definition,
      eventSource: { ...checkpoint(0, []), baselineReady: false, phase: "arming" as const },
    });
    let version = 1;
    const look = (journaled: ReturnType<typeof checkpoint>) => {
      store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: version,
        events: [
          {
            kind: "event-source-observed",
            definitionRevision: definition.definitionRevision,
            checkpoint: journaled,
            at: later,
          },
        ],
      });
      version += 1;
    };
    // The first look journals the data; the next two journal only its digest.
    for (const revision of [1, 2, 3])
      look(
        journaledEventCheckpoint(
          checkpoint(revision, [delivery]),
          projection.getEventSource(definition.id),
        ) as ReturnType<typeof checkpoint>,
      );
    expect(projection.getEventSource(definition.id)?.pending).toEqual([delivery]);
    const replay = store.replayAll();
    if (replay.status !== "ok") throw new Error(replay.status);
    const journaled = JSON.stringify(replay.events);
    expect(journaled.split("x".repeat(100_000)).length - 1).toBe(1);
    const rebuilt = new AutomationProjection();
    for (const envelope of replay.events) rebuilt.apply(undefined as never, envelope);
    expect(rebuilt.getEventSource(definition.id)?.pending).toEqual([delivery]);

    // A digest that no earlier look's data matches is a lost window, for Review.
    // Re-arm's baseline skips what the source still holds, so the reason says
    // the event is gone rather than that the source changed.
    look({
      ...checkpoint(4, [{ ...delivery, data: "" }]),
      pending: [{ ...delivery, data: "", dataDigest: "0".repeat(64) }],
    } as never);
    expect(projection.getEventSource(definition.id)).toMatchObject({
      pending: [],
      phase: "needs-rearm",
      reason: "events-lost",
      coverageGap: true,
    });
  });
});

const INTERVAL_ANCHOR = "2026-08-10T13:00:00.000Z" as UtcTimestamp;
const INTERVAL_NEXT = "2026-08-10T14:00:00.000Z" as UtcTimestamp;

function intervalDefinitionFixture(id: AutomationId): AutomationThreadDefinition {
  return automationDefinitionFixture({
    id: id as never,
    trigger: { kind: "interval", anchorAt: INTERVAL_ANCHOR, intervalMinutes: 60 } as never,
    nextDueAt: INTERVAL_ANCHOR,
  });
}

function scheduledIntervalOccurrence(
  definition: AutomationThreadDefinition,
  scheduledAt: UtcTimestamp,
  definitionRevision = definition.definitionRevision,
): AutomationOccurrence {
  return {
    kind: "scheduled",
    automationId: definition.id,
    definitionRevision,
    triggerKind: "interval",
    scheduledAt,
  } as AutomationOccurrence;
}

function appendDefinitionEvent(
  harness: Harness,
  definition: AutomationThreadDefinition,
  expectedVersion: number,
  eventName: string,
  payload: unknown,
): void {
  harness.journal.append({
    aggregate: {
      aggregateType: AUTOMATION_DEFINITION_AGGREGATE_TYPE,
      aggregateId: String(definition.id),
    },
    expectedVersion,
    events: [
      {
        eventId: nextUuid(),
        eventName,
        eventVersion: 1,
        correlationId: nextUuid(),
        actor,
        occurredAt: later,
        payload,
      },
    ],
  });
}

function appendRunEvent(
  harness: Harness,
  runId: AutomationRunId,
  expectedVersion: number,
  eventName: string,
  payload: unknown,
): void {
  harness.journal.append({
    aggregate: { aggregateType: AUTOMATION_RUN_AGGREGATE_TYPE, aggregateId: String(runId) },
    expectedVersion,
    events: [
      {
        eventId: nextUuid(),
        eventName,
        eventVersion: 1,
        correlationId: nextUuid(),
        actor,
        occurredAt: later,
        payload,
      },
    ],
  });
}

describe("automation projection occurrence ledger", () => {
  it("advances the recurring due ledger when a scheduled occurrence is claimed", () => {
    const harness = createHarness();
    const definition = intervalDefinitionFixture(automationId("1101"));
    harness.store.appendDefinitionCreated({ automation: definition });

    const occurrence = scheduledIntervalOccurrence(definition, INTERVAL_ANCHOR);
    const occurrenceKey = deriveAutomationOccurrenceKey(occurrence);
    appendDefinitionEvent(harness, definition, 1, AUTOMATION_OCCURRENCE_CLAIMED, {
      automationId: definition.id,
      runId: automationRunIdForOccurrence(occurrenceKey),
      occurrence,
      occurrenceKey,
      claimedAt: later,
    });

    const projected = harness.projection.getDefinition(definition.id);
    expect(projected?.nextDueAt).toBe(INTERVAL_NEXT);
    expect(projected?.lifecycle).toBe("enabled");
    expect(projected?.version).toBe(2);
    expect(harness.projection.isOccurrenceConsumed(definition.id, occurrenceKey)).toBe(true);
    expect(
      harness.projection.isOccurrenceConsumed(
        definition.id,
        deriveAutomationOccurrenceKey(scheduledIntervalOccurrence(definition, INTERVAL_NEXT)),
      ),
    ).toBe(false);
  });

  it("advances the ledger for skipped occurrences and records consumed receipts", () => {
    const harness = createHarness();
    const definition = intervalDefinitionFixture(automationId("1102"));
    harness.store.appendDefinitionCreated({ automation: definition });

    const first = scheduledIntervalOccurrence(definition, INTERVAL_ANCHOR);
    const second = scheduledIntervalOccurrence(definition, INTERVAL_NEXT);
    for (const [index, occurrence] of [first, second].entries()) {
      const occurrenceKey = deriveAutomationOccurrenceKey(occurrence);
      appendDefinitionEvent(harness, definition, 1 + index, AUTOMATION_OCCURRENCE_SKIPPED, {
        automationId: definition.id,
        occurrence,
        occurrenceKey,
        skippedAt: later,
        reason: "missed-run-policy",
      });
    }

    const projected = harness.projection.getDefinition(definition.id);
    expect(projected?.nextDueAt).toBe("2026-08-10T15:00:00.000Z");
    expect(projected?.version).toBe(3);
    expect(
      harness.projection.isOccurrenceConsumed(definition.id, deriveAutomationOccurrenceKey(first)),
    ).toBe(true);
    expect(
      harness.projection.isOccurrenceConsumed(definition.id, deriveAutomationOccurrenceKey(second)),
    ).toBe(true);
  });

  it("pauses the definition with a typed reason and the run that blocked it", () => {
    const harness = createHarness();
    const definition = intervalDefinitionFixture(automationId("1103"));
    harness.store.appendDefinitionCreated({ automation: definition });

    const pausingRunId = runId("1103");
    appendDefinitionEvent(harness, definition, 1, AUTOMATION_BLOCKED, {
      automationId: definition.id,
      runId: pausingRunId,
      reason: "missed-run-cap-exceeded",
      examinedFrom: INTERVAL_ANCHOR,
      examinedThrough: INTERVAL_NEXT,
      nextFutureOccurrence: "2026-08-10T15:00:00.000Z",
      recordedAt: later,
    });

    const projected = harness.projection.getDefinition(definition.id);
    expect(projected?.lifecycle).toBe("paused");
    expect(projected?.blockedReason).toBe("missed-run-cap-exceeded");
    expect(projected?.blockedRunId).toBe(pausingRunId);
    expect(
      harness.projection
        .listSummaries({ hostId: definition.hostId, mode: "all", limit: 10 })
        .items.find((item) => item.id === definition.id),
    ).toMatchObject({ lifecycle: "paused", blockedReason: "missed-run-cap-exceeded" });
    expect(projected?.nextDueAt).toBeNull();
    expect(projected?.version).toBe(2);
  });

  it("keeps the once due instant after a claim and clears it only on exhaustion", () => {
    const harness = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1104") as never });
    if (definition.trigger.kind !== "once") throw new Error("fixture must be once");
    harness.store.appendDefinitionCreated({ automation: definition });

    const occurrence: AutomationOccurrence = {
      kind: "scheduled",
      automationId: definition.id,
      definitionRevision: definition.definitionRevision,
      triggerKind: "once",
      scheduledAt: definition.trigger.scheduledAt,
    } as AutomationOccurrence;
    const occurrenceKey = deriveAutomationOccurrenceKey(occurrence);
    appendDefinitionEvent(harness, definition, 1, AUTOMATION_OCCURRENCE_CLAIMED, {
      automationId: definition.id,
      runId: automationRunIdForOccurrence(occurrenceKey),
      occurrence,
      occurrenceKey,
      claimedAt: later,
    });

    const claimed = harness.projection.getDefinition(definition.id);
    expect(claimed?.nextDueAt).toBe(definition.trigger.scheduledAt);
    expect(claimed?.version).toBe(2);
    expect(harness.projection.isOccurrenceConsumed(definition.id, occurrenceKey)).toBe(true);

    appendDefinitionEvent(harness, definition, 2, AUTOMATION_DEFINITION_EXHAUSTED, {
      automationId: definition.id,
      definitionRevision: definition.definitionRevision,
      consumedScheduledAt: definition.trigger.scheduledAt,
      version: 3,
    });
    const exhausted = harness.projection.getDefinition(definition.id);
    expect(exhausted?.lifecycle).toBe("exhausted");
    expect(exhausted?.nextDueAt).toBeNull();
    expect(exhausted?.version).toBe(3);
  });

  it("does not mutate a newer revision's schedule from an old revision's occurrence", () => {
    const harness = createHarness();
    const definition = intervalDefinitionFixture(automationId("1105"));
    harness.store.appendDefinitionCreated({ automation: definition });
    const updated = automationDefinitionFixture({
      id: definition.id as never,
      trigger: { kind: "interval", anchorAt: INTERVAL_ANCHOR, intervalMinutes: 120 } as never,
      nextDueAt: INTERVAL_ANCHOR,
      definitionRevision: 2 as never,
      version: 2 as never,
      updatedAt: later,
    });
    harness.store.appendDefinitionUpdated({
      automation: updated,
      previousDefinitionRevision: 1,
      expectedVersion: 1,
    });

    // A claim for the superseded revision arrives late; the aggregate head
    // advances but the newer schedule remains untouched.
    const stale = scheduledIntervalOccurrence(
      definition,
      INTERVAL_ANCHOR,
      definition.definitionRevision,
    );
    const staleKey = deriveAutomationOccurrenceKey(stale);
    appendDefinitionEvent(harness, definition, 2, AUTOMATION_OCCURRENCE_CLAIMED, {
      automationId: definition.id,
      runId: automationRunIdForOccurrence(staleKey),
      occurrence: stale,
      occurrenceKey: staleKey,
      claimedAt: later,
    });

    const projected = harness.projection.getDefinition(definition.id);
    expect(projected?.nextDueAt).toBe(INTERVAL_ANCHOR);
    expect(projected?.version).toBe(3);
  });

  it("attaches dispatch intent, launch claim, and acceptance receipts to the run", () => {
    const harness = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1106") as never });
    harness.store.appendDefinitionCreated({ automation: definition });
    const run = automationRunForDefinition(definition, { id: runId("2106") });
    harness.store.appendRunCreated({ run });
    harness.store.appendRunStatusChanged({
      automationId: definition.id,
      runId: run.id,
      previousLifecycle: "queued",
      lifecycle: "dispatching",
      version: 2,
      expectedVersion: 1,
      updatedAt: later,
    });

    const threadId = "ae000000-0000-4000-8000-000000002106";
    appendRunEvent(harness, run.id, 2, AUTOMATION_DISPATCH_INTENT_RECORDED, {
      automationId: definition.id,
      runId: run.id,
      intent: {
        firstTurnRequestId: run.firstTurnRequestId,
        threadId,
        authoritySnapshot: run.authoritySnapshot,
        promptDigest: "prompt-digest",
        recordedAt: later,
      },
    });
    appendRunEvent(harness, run.id, 3, AUTOMATION_FIRST_TURN_RUNTIME_CLAIMED, {
      automationId: definition.id,
      runId: run.id,
      claim: {
        firstTurnRequestId: run.firstTurnRequestId,
        generation: 1,
        leaseExpiresAt: "2026-08-10T12:20:00.000Z",
        claimedAt: later,
      },
    });
    appendRunEvent(harness, run.id, 4, AUTOMATION_FIRST_TURN_ACCEPTED, {
      automationId: definition.id,
      runId: run.id,
      receipt: {
        firstTurnRequestId: run.firstTurnRequestId,
        runtimeReceipt: "provider-turn-1",
        acceptedAt: later,
      },
    });

    const projected = harness.projection.getRun(run.id);
    expect(projected?.threadId).toBe(threadId);
    expect(projected?.dispatchIntent?.threadId).toBe(threadId);
    expect(projected?.runtimeLaunchClaim?.generation).toBe(1);
    expect(projected?.firstTurnAcceptance?.runtimeReceipt).toBe("provider-turn-1");
    expect(projected?.version).toBe(5);

    // Replay is idempotent: re-applying the same frames changes nothing.
    const replay = harness.store.replayAll();
    expect(replay.status).toBe("ok");
    if (replay.status !== "ok") return;
    const rebuilt = new AutomationProjection();
    for (const envelope of replay.events) rebuilt.applyEnvelope(envelope);
    for (const envelope of replay.events) rebuilt.applyEnvelope(envelope);
    expect(rebuilt.getRun(run.id)).toEqual(projected);
    expect(rebuilt.getDefinition(definition.id)).toEqual(
      harness.projection.getDefinition(definition.id),
    );
  });

  it("forgets the launch claim of a run that goes back to waiting, through replay", () => {
    const harness = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1108") as never });
    harness.store.appendDefinitionCreated({ automation: definition });
    const run = automationRunForDefinition(definition, { id: runId("2108") });
    harness.store.appendRunCreated({ run });
    harness.store.appendRunStatusChanged({
      automationId: definition.id,
      runId: run.id,
      previousLifecycle: "queued",
      lifecycle: "dispatching",
      version: 2,
      expectedVersion: 1,
      updatedAt: later,
    });
    const threadId = "ae000000-0000-4000-8000-000000002108";
    appendRunEvent(harness, run.id, 2, AUTOMATION_DISPATCH_INTENT_RECORDED, {
      automationId: definition.id,
      runId: run.id,
      intent: {
        firstTurnRequestId: run.firstTurnRequestId,
        threadId,
        authoritySnapshot: run.authoritySnapshot,
        promptDigest: "prompt-digest",
        recordedAt: later,
      },
    });
    appendRunEvent(harness, run.id, 3, AUTOMATION_FIRST_TURN_RUNTIME_CLAIMED, {
      automationId: definition.id,
      runId: run.id,
      claim: {
        firstTurnRequestId: run.firstTurnRequestId,
        generation: 1,
        leaseExpiresAt: "2026-08-10T12:20:00.000Z",
        claimedAt: later,
      },
    });
    harness.store.appendRunStatusChanged({
      automationId: definition.id,
      runId: run.id,
      previousLifecycle: "dispatching",
      lifecycle: "recovering-dispatch",
      version: 5,
      expectedVersion: 4,
      updatedAt: later,
    });

    const projected = harness.projection.getRun(run.id);
    expect(projected?.lifecycle).toBe("recovering-dispatch");
    expect(projected?.runtimeLaunchClaim).toBeUndefined();
    expect(projected?.threadId).toBe(threadId);
    expect(projected?.version).toBe(5);

    const replay = harness.store.replayAll();
    expect(replay.status).toBe("ok");
    if (replay.status !== "ok") return;
    const rebuilt = new AutomationProjection();
    for (const envelope of replay.events) rebuilt.applyEnvelope(envelope);
    for (const envelope of replay.events) rebuilt.applyEnvelope(envelope);
    expect(rebuilt.getRun(run.id)).toEqual(projected);
  });

  it("shows the first result a run reported without changing its lifecycle, through replay", () => {
    const harness = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1107") as never });
    harness.store.appendDefinitionCreated({ automation: definition });
    const run = automationRunForDefinition(definition, { id: runId("2107") });
    harness.store.appendRunCreated({ run });
    const first = {
      outcome: "needs-attention",
      summary: "Two invoices lack a total.",
      reportedAt: later,
    } as const;
    harness.store.appendRunResultReported({
      automationId: definition.id,
      runId: run.id,
      result: first,
      expectedVersion: 1,
    });
    // The host refuses a second report; a journal that holds one anyway
    // still rebuilds the result the person first saw.
    appendRunEvent(harness, run.id, 2, AUTOMATION_RUN_RESULT_REPORTED, {
      automationId: definition.id,
      runId: run.id,
      result: { outcome: "succeeded", summary: "All good.", reportedAt: later },
    });

    const projected = harness.projection.getRun(run.id);
    expect(projected?.reportedResult).toEqual(first);
    expect(projected?.lifecycle).toBe("queued");
    expect(projected?.version).toBe(3);
    expect(() => decodeAutomationRun(projected)).not.toThrow();

    const replay = harness.store.replayAll();
    expect(replay.status).toBe("ok");
    if (replay.status !== "ok") return;
    const rebuilt = new AutomationProjection();
    for (const envelope of replay.events) rebuilt.applyEnvelope(envelope);
    for (const envelope of replay.events) rebuilt.applyEnvelope(envelope);
    expect(rebuilt.getRun(run.id)).toEqual(projected);
  });

  it("rehydrates definitions and runs on restart when catch-up runs against an up-to-date checkpoint", () => {
    const { connection, store } = createHarness();
    const definition = automationDefinitionFixture({ id: automationId("1199") as never });
    store.appendDefinitionCreated({ automation: definition });
    const run = automationRunForDefinition(definition, { id: runId("2199") });
    store.appendRunCreated({ run });

    // Simulate a fresh host start where the SQLite checkpoint is already at the
    // journal head, so only projections declaring in-memory state are replayed.
    const restartedProjection = new AutomationProjection();
    expect(restartedProjection.holdsStateInMemory).toBe(true);
    const restartedRegistry = registerAutomationEvents(new EventRegistry());
    const restartedProjections = new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(restartedProjection);
    const restartedJournal = new Journal({
      connection,
      registry: restartedRegistry,
      projections: restartedProjections,
      clock: () => now,
    });
    catchUpProjection({
      connection,
      journal: restartedJournal,
      projection: restartedProjection,
      clock: () => now,
    });

    expect(restartedProjection.getDefinition(definition.id)).toEqual(definition);
    expect(restartedProjection.getRun(run.id)).toEqual(run);
  });
});
