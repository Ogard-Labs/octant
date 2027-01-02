import {
  sendSteeringFollowUp,
  takeSteeringFollowUp,
} from "../../../../packages/cli/src/agentSteeringFollowUp";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import {
  NativeHarnessSteeringNote,
  EventActor,
  decodeNativeHarnessSlotCandidate,
  decodeProjectId,
} from "@octant/contracts";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { registerNativeHarnessEvents } from "./nativeHarnessEvents";
import { NativeHarnessRoutingStore } from "./nativeHarnessRoutingStore";
import {
  MAX_WAITING_NATIVE_HARNESS_APPROVALS,
  NativeHarnessApprovalStore,
  withApprovalAnswers,
} from "./nativeHarnessApprovals";
import {
  MAX_WAITING_NATIVE_HARNESS_QUESTIONS,
  NativeHarnessQuestionStore,
} from "./nativeHarnessQuestions";
import { NativeHarnessSessionStore } from "./nativeHarnessSessionStore";

const directories: string[] = [];
const now = "2026-09-05T12:00:00.000Z";
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
});
const host = "00000000-0000-4000-8000-0000000000aa";
const candidate = (model: string) =>
  decodeNativeHarnessSlotCandidate({
    hostId: host,
    providerInstanceId: "00000000-0000-4000-8000-000000000001",
    modelId: model,
  });
function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-harness-store-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop()!, { recursive: true, force: true });
});

function journalFor(connection: SqliteConnection): Journal {
  return new Journal({
    connection,
    registry: registerNativeHarnessEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
}

function uuidFactory() {
  let counter = 0;
  return () => `aaaaaaaa-aaaa-4aaa-8aaa-${(++counter).toString(16).padStart(12, "0")}`;
}

describe("native harness routing store", () => {
  it("starts with bindings but no slots, and keeps a saved table across a restart", () => {
    const connection = openConnection();
    const uuid = uuidFactory();
    const store = new NativeHarnessRoutingStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    expect(store.host().configuration.slots).toEqual([]);
    expect(store.host().configuration.jobSlots.length).toBeGreaterThan(0);
    const updated = store.updateHost({
      configuration: {
        slots: [{ id: "default" as never, candidates: [candidate("big")] }],
        jobSlots: [{ job: "lead", slotId: "default" as never }],
      } as never,
      expectedVersion: 0 as never,
    });
    expect(updated.kind).toBe("routing-settings");
    const restarted = new NativeHarnessRoutingStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    expect(restarted.host().version).toBe(1);
    expect(restarted.host().configuration.slots[0]?.candidates[0]?.modelId).toBe("big");
  });

  it("refuses a stale update instead of overwriting a newer table", () => {
    const store = new NativeHarnessRoutingStore({
      journal: journalFor(openConnection()),
      uuid: uuidFactory(),
      actor,
      clock: () => now,
    });
    store.updateHost({ configuration: { slots: [], jobSlots: [] }, expectedVersion: 0 });
    const stale = store.updateHost({
      configuration: { slots: [], jobSlots: [] },
      expectedVersion: 0 as never,
    });
    expect(stale).toMatchObject({ kind: "routing-refused", reason: "stale-version" });
  });

  it("leaves the choice for helpers of started threads unset until a person makes it, then keeps it through role changes and a restart", () => {
    const connection = openConnection();
    const uuid = uuidFactory();
    const store = new NativeHarnessRoutingStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    const roles = {
      slots: [{ id: "default" as never, candidates: [candidate("big")] }],
      jobSlots: [],
    };
    expect(store.host()).not.toHaveProperty("helpersOfStartedThreads");
    // A role saved by a writer that does not know the choice leaves it unset.
    store.updateHost({ configuration: roles, expectedVersion: 0 });
    expect(store.host()).not.toHaveProperty("helpersOfStartedThreads");
    expect(
      store.updateHost({
        configuration: roles,
        helpersOfStartedThreads: "model-roles",
        expectedVersion: 1,
      }),
    ).toMatchObject({
      kind: "routing-settings",
      settings: { helpersOfStartedThreads: "model-roles", version: 2 },
    });
    store.updateHost({ configuration: { slots: [], jobSlots: [] }, expectedVersion: 2 });
    expect(store.host()).toMatchObject({ helpersOfStartedThreads: "model-roles", version: 3 });
    const restarted = new NativeHarnessRoutingStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    expect(restarted.host()).toMatchObject({ helpersOfStartedThreads: "model-roles", version: 3 });
    restarted.updateHost({
      configuration: { slots: [], jobSlots: [] },
      helpersOfStartedThreads: "thread-model",
      expectedVersion: 3,
    });
    expect(restarted.host().helpersOfStartedThreads).toBe("thread-model");
    // A stale choice changes nothing.
    expect(
      restarted.updateHost({
        configuration: { slots: [], jobSlots: [] },
        helpersOfStartedThreads: "model-roles",
        expectedVersion: 3,
      }),
    ).toMatchObject({ kind: "routing-refused", reason: "stale-version" });
    expect(restarted.host().helpersOfStartedThreads).toBe("thread-model");
  });

  it("leaves a thread's own choice of its agents' model off until a person turns it on, journals the change with who made it, and keeps it through role changes and a restart", () => {
    const connection = openConnection();
    const uuid = uuidFactory();
    const journal = journalFor(connection);
    const store = new NativeHarnessRoutingStore({ journal, uuid, actor, clock: () => now });
    const roles = {
      slots: [{ id: "default" as never, candidates: [candidate("big")] }],
      jobSlots: [],
    };
    expect(store.host()).not.toHaveProperty("helperModelsPerThread");
    // A role saved by a writer that does not know the switch leaves it unset.
    store.updateHost({ configuration: roles, expectedVersion: 0 });
    expect(store.host()).not.toHaveProperty("helperModelsPerThread");

    const journaled: Array<{ readonly actor: unknown; readonly payload: unknown }> = [];
    const unsubscribe = journal.subscribeCommitted((append) => {
      for (const event of append.events)
        journaled.push({ actor: event.actor, payload: event.payload });
    });
    const device = Schema.decodeUnknownSync(EventActor)({
      kind: "remote-device",
      actorId: "77777777-7777-4777-8777-777777777778",
      deviceId: "77777777-7777-4777-8777-777777777778",
    });
    expect(
      store.updateHost(
        { configuration: roles, helperModelsPerThread: true, expectedVersion: 1 },
        device,
      ),
    ).toMatchObject({
      kind: "routing-settings",
      settings: { helperModelsPerThread: true, version: 2 },
    });
    unsubscribe();
    expect(journaled).toHaveLength(1);
    expect(journaled[0]).toMatchObject({
      actor: { kind: "remote-device" },
      payload: { helperModelsPerThread: true, version: 2 },
    });

    // The two choices are kept apart: changing one keeps the other.
    store.updateHost({
      configuration: roles,
      helpersOfStartedThreads: "model-roles",
      expectedVersion: 2,
    });
    expect(store.host()).toMatchObject({
      helperModelsPerThread: true,
      helpersOfStartedThreads: "model-roles",
      version: 3,
    });
    const restarted = new NativeHarnessRoutingStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    expect(restarted.host()).toMatchObject({ helperModelsPerThread: true, version: 3 });
    restarted.updateHost({
      configuration: roles,
      helperModelsPerThread: false,
      expectedVersion: 3,
    });
    expect(restarted.host()).toMatchObject({
      helperModelsPerThread: false,
      helpersOfStartedThreads: "model-roles",
    });
    // A stale change turns nothing on.
    expect(
      restarted.updateHost({
        configuration: roles,
        helperModelsPerThread: true,
        expectedVersion: 3,
      }),
    ).toMatchObject({ kind: "routing-refused", reason: "stale-version" });
    expect(restarted.host().helperModelsPerThread).toBe(false);
  });

  it("keeps a Project override apart from the host default and clears it on request", () => {
    const connection = openConnection();
    const uuid = uuidFactory();
    const store = new NativeHarnessRoutingStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    const projectId = decodeProjectId("00000000-0000-4000-8000-0000000000cc");
    // An override may only narrow the host table, so it is refused until the
    // host names the slot and the model it wants to use.
    const override = {
      kind: "set-project-routing-override" as const,
      projectId,
      configuration: {
        slots: [{ id: "task" as never, candidates: [candidate("small")] }],
        jobSlots: [],
      },
      expectedVersion: 0 as never,
    };
    expect(store.applyProjectCommand(override)).toMatchObject({
      kind: "routing-refused",
      reason: "not-a-subset",
    });
    store.updateHost({
      configuration: {
        slots: [{ id: "task" as never, candidates: [candidate("small"), candidate("big")] }],
        jobSlots: [{ job: "lead", slotId: "task" as never }],
      } as never,
      expectedVersion: 0 as never,
    });
    const set = store.applyProjectCommand(override);
    expect(set.kind).toBe("project-routing-override");
    expect(store.host().version).toBe(1);
    const restarted = new NativeHarnessRoutingStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    expect(restarted.projectOverride(projectId)?.configuration.slots[0]?.id).toBe("task");
    const cleared = restarted.applyProjectCommand({
      kind: "clear-project-routing-override",
      projectId,
      expectedVersion: 1 as never,
    });
    expect(cleared.kind).toBe("project-routing-override-cleared");
    expect(restarted.projectOverride(projectId)).toBeUndefined();
    // Clearing keeps the aggregate's version, so the Project can be set again.
    expect(restarted.applyProjectCommand({ ...override, expectedVersion: 2 as never }).kind).toBe(
      "project-routing-override",
    );
    const again = new NativeHarnessRoutingStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    expect(again.projectOverride(projectId)?.version).toBe(3);
  });
});

describe("native harness routing store, per role", () => {
  const projectId = decodeProjectId("00000000-0000-4000-8000-0000000000dd");
  function openStore() {
    return new NativeHarnessRoutingStore({
      journal: journalFor(openConnection()),
      uuid: uuidFactory(),
      actor,
      clock: () => now,
    });
  }

  it("keeps a role's two flags with the role and leaves them absent until a person sets them", () => {
    const store = openStore();
    store.updateHost({
      configuration: {
        slots: [
          { id: "plan" as never, candidates: [candidate("big")] },
          {
            id: "deep" as never,
            candidates: [candidate("big"), candidate("spare")],
            askBeforeUsing: true,
            continueOnFallback: false,
          },
        ],
        jobSlots: [],
      },
      expectedVersion: 0 as never,
    });
    const [plan, deep] = store.host().configuration.slots;
    expect(plan?.askBeforeUsing).toBeUndefined();
    expect(plan?.continueOnFallback).toBeUndefined();
    expect(deep?.askBeforeUsing).toBe(true);
    expect(deep?.continueOnFallback).toBe(false);
  });

  it("lets a Project choose one role and leaves every other role to Settings", () => {
    const store = openStore();
    store.updateHost({
      configuration: {
        slots: [
          { id: "plan" as never, candidates: [candidate("big"), candidate("spare")] },
          { id: "quick" as never, candidates: [candidate("small")] },
        ],
        jobSlots: [],
      },
      expectedVersion: 0 as never,
    });
    const set = store.applyProjectCommand({
      kind: "set-project-routing-override",
      projectId,
      configuration: {
        slots: [{ id: "plan" as never, candidates: [candidate("spare")], askBeforeUsing: true }],
        jobSlots: [],
      },
      expectedVersion: 0 as never,
    });
    expect(set.kind).toBe("project-routing-override");
    const override = store.projectOverride(projectId);
    expect(override?.configuration.slots.map((slot) => String(slot.id))).toEqual(["plan"]);
    expect(override?.configuration.slots[0]?.askBeforeUsing).toBe(true);
  });

  it("still refuses a Project role that names a model Settings does not list for that role", () => {
    const store = openStore();
    store.updateHost({
      configuration: {
        slots: [
          { id: "plan" as never, candidates: [candidate("big")] },
          { id: "quick" as never, candidates: [candidate("small")] },
        ],
        jobSlots: [],
      },
      expectedVersion: 0 as never,
    });
    const refused = store.applyProjectCommand({
      kind: "set-project-routing-override",
      projectId,
      // "small" is in Settings, but for Quick edit, not for Planner.
      configuration: {
        slots: [{ id: "plan" as never, candidates: [candidate("small")] }],
        jobSlots: [],
      },
      expectedVersion: 0 as never,
    });
    expect(refused).toMatchObject({ kind: "routing-refused", reason: "not-a-subset" });
    expect(store.projectOverride(projectId)).toBeUndefined();
  });

  it("keeps a role that lists models from several providers, and a Project may narrow to one", () => {
    const store = openStore();
    const other = decodeNativeHarnessSlotCandidate({
      hostId: host,
      providerInstanceId: "00000000-0000-4000-8000-000000000009",
      modelId: "sonnet",
    });
    const saved = store.updateHost({
      configuration: {
        slots: [{ id: "default" as never, candidates: [other, candidate("small")] }],
        jobSlots: [],
      },
      expectedVersion: 0 as never,
    });
    expect(saved.kind).toBe("routing-settings");
    const narrowed = store.applyProjectCommand({
      kind: "set-project-routing-override",
      projectId,
      configuration: { slots: [{ id: "default" as never, candidates: [other] }], jobSlots: [] },
      expectedVersion: 0 as never,
    });
    expect(narrowed.kind).toBe("project-routing-override");
  });

  it("refuses a Project change made from an older version", () => {
    const store = openStore();
    store.updateHost({
      configuration: {
        slots: [{ id: "plan" as never, candidates: [candidate("big")] }],
        jobSlots: [],
      },
      expectedVersion: 0 as never,
    });
    const configuration = {
      slots: [{ id: "plan" as never, candidates: [candidate("big")] }],
      jobSlots: [],
    };
    store.applyProjectCommand({
      kind: "set-project-routing-override",
      projectId,
      configuration,
      expectedVersion: 0 as never,
    });
    expect(
      store.applyProjectCommand({
        kind: "set-project-routing-override",
        projectId,
        configuration,
        expectedVersion: 0 as never,
      }),
    ).toMatchObject({ kind: "routing-refused", reason: "stale-version" });
  });
});

describe("native harness session store", () => {
  it("journals a session's routes and pause and rebuilds them after a restart", () => {
    const connection = openConnection();
    const threadId = "00000000-0000-4000-8000-000000000020";
    const uuid = uuidFactory();
    const store = new NativeHarnessSessionStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    store.ensure({
      threadId,
      mode: "code",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    store.recordRouteDecision(threadId, {
      kind: "primary",
      job: "researcher",
      slotId: "task" as never,
      candidate: candidate("small") as never,
      decidedAt: now as never,
      rejected: [],
    });
    store.pause(threadId, "paused-by-advisor", "The diff touches the release script.");
    const restarted = new NativeHarnessSessionStore({
      journal: journalFor(connection),
      uuid,
      actor,
      clock: () => now,
    });
    const view = restarted.read(threadId);
    expect(view?.routes).toHaveLength(1);
    expect(view?.session.status).toBe("paused-by-advisor");
    expect(restarted.resume(threadId)).toBe(true);
    expect(restarted.read(threadId)?.session.status).toBe("idle");
  });

  it("keeps a pause made while a turn was finishing after a restart", () => {
    const threadId = "00000000-0000-4000-8000-000000000030";
    const connection = openConnection();
    const uuid = uuidFactory();
    const open = () =>
      new NativeHarnessSessionStore({
        journal: journalFor(connection),
        uuid,
        actor,
        clock: () => now,
      });
    const store = open();
    store.ensure({
      threadId,
      mode: "code",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    store.markRunning(threadId);
    store.pause(threadId, "paused-by-user", "Paused by the user.");
    expect(store.turnInFlight(threadId)).toBe(true);
    store.recordTurn(threadId, turnRecord(store, threadId));

    const restarted = open();
    expect(restarted.read(threadId)?.session.status).toBe("paused-by-user");
    expect(restarted.turnInFlight(threadId)).toBe(false);
  });

  it("asks a person to recover a turn a restart cut off, and a resume settles it for good", () => {
    const threadId = "00000000-0000-4000-8000-000000000031";
    const connection = openConnection();
    const uuid = uuidFactory();
    const open = () =>
      new NativeHarnessSessionStore({
        journal: journalFor(connection),
        uuid,
        actor,
        clock: () => now,
      });
    const store = open();
    store.ensure({
      threadId,
      mode: "code",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    store.markRunning(threadId);

    // The process stops mid-turn; nothing picks the work back up on its own.
    const restarted = open();
    expect(restarted.read(threadId)?.session).toMatchObject({
      status: "recovery-required",
      detail: expect.stringContaining("restarted while a turn was running"),
    });
    expect(restarted.resume(threadId)).toBe(true);
    expect(restarted.read(threadId)?.session.status).toBe("idle");
    expect(open().read(threadId)?.session.status).toBe("idle");
  });

  it("expires a question a restart left unanswerable when the recovery is resumed", () => {
    const threadId = "00000000-0000-4000-8000-000000000032";
    const connection = openConnection();
    const uuid = uuidFactory();
    const open = () =>
      new NativeHarnessSessionStore({
        journal: journalFor(connection),
        uuid,
        actor,
        clock: () => now,
      });
    const store = open();
    store.ensure({
      threadId,
      mode: "chat",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    store.askQuestion(threadId, {
      id: "00000000-0000-4000-8000-0000000000c1",
      prompt: "Which database?",
      options: [],
      status: "pending",
      askedAt: now,
    } as never);

    const restarted = open();
    expect(restarted.read(threadId)?.session.status).toBe("recovery-required");
    restarted.resume(threadId);
    expect(restarted.read(threadId)?.questions[0]?.status).toBe("expired");
    expect(open().read(threadId)?.session.status).toBe("idle");
  });

  it("closes a turn that failed so neither a pause nor a restart waits on it", () => {
    const threadId = "00000000-0000-4000-8000-000000000033";
    const connection = openConnection();
    const uuid = uuidFactory();
    const open = () =>
      new NativeHarnessSessionStore({
        journal: journalFor(connection),
        uuid,
        actor,
        clock: () => now,
      });
    const store = open();
    store.ensure({
      threadId,
      mode: "work",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    store.markRunning(threadId);
    store.settleTurn(threadId);

    expect(store.turnInFlight(threadId)).toBe(false);
    expect(store.read(threadId)?.session.status).toBe("idle");
    expect(open().read(threadId)?.session.status).toBe("idle");
  });

  it.each([false, true])(
    "keeps plain or grouped questions until one valid answer and rebuilds the exchange (%s)",
    async (grouped) => {
      const questionnaire = {
        questions: [
          {
            id: "database",
            prompt: "Which databases?",
            selection: "multiple" as const,
            options: [
              { id: "sqlite", label: "SQLite" },
              { id: "postgres", label: "Postgres" },
            ],
          },
        ],
      };
      const answer = grouped
        ? JSON.stringify({
            version: 1,
            answers: [{ questionId: "database", selectedOptionIds: ["sqlite", "postgres"] }],
            comment: "Use both",
          })
        : "sqlite";
      const threadId = "00000000-0000-4000-8000-000000000021";
      const connection = openConnection();
      const uuid = uuidFactory();
      const sessions = new NativeHarnessSessionStore({
        journal: journalFor(connection),
        uuid,
        actor,
        clock: () => now,
      });
      const shown: string[] = [];
      const questions = new NativeHarnessQuestionStore({
        sessions,
        uuid,
        clock: () => now,
        onAsked: ({ question }) => shown.push(question.prompt),
      });
      const asked = questions.ask({
        threadId,
        mode: "chat",
        lead: candidate("big") as never,
        prompt: "Which database?",
        ...(grouped ? { questionnaire } : {}),
        options: ["sqlite", "postgres"],
      });
      const pending = sessions.read(threadId)?.questions[0];
      expect(pending?.status).toBe("pending");
      expect(shown).toEqual(["Which database?"]);
      expect(questions.answer("other-thread", String(pending!.id), "sqlite")).toBe(
        "question-not-found",
      );
      if (grouped) {
        expect(questions.answer(threadId, String(pending!.id), "sqlite")).toBe("invalid-answer");
        expect(sessions.read(threadId)?.questions[0]?.status).toBe("pending");
      }
      expect(questions.answer(threadId, String(pending!.id), answer)).toBe("answered");
      await expect(asked).resolves.toMatchObject({ status: "answered", answer });
      expect(questions.answer(threadId, String(pending!.id), "postgres")).toBe("already-settled");

      const restarted = new NativeHarnessSessionStore({
        journal: journalFor(connection),
        uuid,
        actor,
        clock: () => now,
      });
      expect(restarted.read(threadId)?.questions[0]).toMatchObject({
        status: "answered",
        ...(grouped ? { questionnaire } : {}),
        answer,
      });
    },
  );

  it("settles a question as cancelled when the turn asking it is aborted", async () => {
    const threadId = "00000000-0000-4000-8000-000000000022";
    const uuid = uuidFactory();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock: () => now,
    });
    const questions = new NativeHarnessQuestionStore({ sessions, uuid, clock: () => now });
    const controller = new AbortController();
    const asked = questions.ask({
      threadId,
      mode: "code",
      lead: candidate("big") as never,
      prompt: "Continue?",
      options: [],
      signal: controller.signal,
    });
    controller.abort();
    await expect(asked).resolves.toMatchObject({ status: "cancelled" });
    expect(sessions.read(threadId)?.questions[0]?.status).toBe("cancelled");
  });

  it("keeps a question waiting a day later and still takes the person's answer", async () => {
    vi.useFakeTimers();
    try {
      const threadId = "00000000-0000-4000-8000-000000000030";
      const uuid = uuidFactory();
      let at = Date.parse(now);
      const clock = () => new Date(at).toISOString();
      const sessions = new NativeHarnessSessionStore({
        journal: journalFor(openConnection()),
        uuid,
        actor,
        clock,
      });
      const questions = new NativeHarnessQuestionStore({ sessions, uuid, clock });
      const asked = questions.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        prompt: "Which database?",
        options: ["sqlite", "postgres"],
      });
      const questionId = String(sessions.read(threadId)?.questions[0]?.id);

      at += 24 * 60 * 60_000;
      await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
      expect(questions.waiting()).toEqual([{ threadId, questionId }]);
      expect(sessions.read(threadId)?.questions[0]?.status).toBe("pending");
      // Nothing is left behind to fire later: the wait holds no timer.
      expect(vi.getTimerCount()).toBe(0);

      expect(questions.answer(threadId, questionId, "sqlite")).toBe("answered");
      await expect(asked).resolves.toMatchObject({ status: "answered", answer: "sqlite" });
      expect(questions.waiting()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks a question past the waiting cap when its thread is outside Strict", () => {
    const uuid = uuidFactory();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock: () => now,
    });
    const relaxed = "00000000-0000-4000-8000-000000000035";
    const questions = new NativeHarnessQuestionStore({
      sessions,
      uuid,
      clock: () => now,
      strict: (threadId) => threadId !== relaxed,
    });
    const ask = (threadId: string) =>
      questions.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        prompt: "Continue?",
        options: [],
      });
    for (let index = 0; index < MAX_WAITING_NATIVE_HARNESS_QUESTIONS; index += 1) {
      void ask("00000000-0000-4000-8000-000000000034");
    }

    void ask(relaxed);
    expect(sessions.read(relaxed)?.questions[0]?.status).toBe("pending");
    expect(questions.waiting()).toHaveLength(MAX_WAITING_NATIVE_HARNESS_QUESTIONS + 1);
  });

  it("refuses a Strict thread's question past the host-wide waiting cap at once and journals nothing for it", async () => {
    vi.useFakeTimers();
    const uuid = uuidFactory();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock: () => now,
    });
    const questions = new NativeHarnessQuestionStore({
      sessions,
      uuid,
      clock: () => now,
      strict: () => true,
    });
    // The cap is shared by every thread, so the waiting questions are spread
    // over two threads and the refused one comes from a third.
    const ask = (threadId: string) =>
      questions.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        prompt: "Continue?",
        options: [],
      });
    const first = "00000000-0000-4000-8000-000000000031";
    const second = "00000000-0000-4000-8000-000000000032";
    const third = "00000000-0000-4000-8000-000000000033";
    const held = Array.from({ length: MAX_WAITING_NATIVE_HARNESS_QUESTIONS }, (_, index) =>
      ask(index % 2 === 0 ? first : second),
    );

    await expect(ask(third)).resolves.toEqual({ status: "too-many-waiting" });
    expect(sessions.read(third)).toBeUndefined();
    expect(questions.waiting()).toHaveLength(MAX_WAITING_NATIVE_HARNESS_QUESTIONS);

    const answered = questions.waiting()[0];
    expect(questions.answer(String(answered?.threadId), String(answered?.questionId), "yes")).toBe(
      "answered",
    );
    void ask(third);
    expect(sessions.read(third)?.questions[0]?.status).toBe("pending");
    await expect(held[0]).resolves.toMatchObject({ status: "answered" });

    // Time frees no slot: a day on, the same questions wait and the cap holds.
    vi.advanceTimersByTime(24 * 60 * 60_000);
    await expect(ask(first)).resolves.toEqual({ status: "too-many-waiting" });
    expect(questions.waiting()).toHaveLength(MAX_WAITING_NATIVE_HARNESS_QUESTIONS);
    vi.useRealTimers();
  });

  it("shows the running turn's calls live and hands them to the record exactly once", () => {
    const threadId = "00000000-0000-4000-8000-000000000023";
    const store = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid: uuidFactory(),
      actor,
      clock: () => now,
    });
    store.ensure({
      threadId,
      mode: "code",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    const call = { name: "read", summary: "read: a.ts", status: "ok", durationMs: 5, at: now };
    store.noteToolCall(threadId, call as never);
    expect(store.read(threadId)?.activeTools).toEqual([call]);
    expect(store.takeToolCalls(threadId)).toEqual([call]);
    expect(store.takeToolCalls(threadId)).toEqual([]);
    expect(store.read(threadId)?.activeTools).toEqual([]);
  });

  it("holds a tool call until a person allows it, and remembers an always for the session", async () => {
    const threadId = "00000000-0000-4000-8000-000000000024";
    const uuid = uuidFactory();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock: () => now,
    });
    const approvals = new NativeHarnessApprovalStore({ sessions, uuid, clock: () => now });
    const ask = () =>
      approvals.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        toolName: "bash",
        summary: "bash: bun test",
        approvalClass: "shell-commands",
      });
    const first = ask();
    const pending = sessions.read(threadId)?.approvals?.[0];
    expect(pending).toMatchObject({ status: "pending", toolName: "bash" });
    expect(approvals.decide("other-thread", String(pending!.id), "approve")).toBe(
      "approval-not-found",
    );
    expect(approvals.decide(threadId, String(pending!.id), "deny")).toBe("decided");
    // A second submission before the waiting call resumes keeps the first answer.
    expect(approvals.decide(threadId, String(pending!.id), "approve")).toBe("already-settled");
    await expect(first).resolves.toBe("denied");
    expect(sessions.read(threadId)?.approvals?.[0]).toMatchObject({ status: "denied" });
    expect(approvals.decide(threadId, String(pending!.id), "approve")).toBe("already-settled");

    const second = ask();
    const again = sessions.read(threadId)?.approvals?.[1];
    expect(approvals.decide(threadId, String(again!.id), "approve-always")).toBe("decided");
    await expect(second).resolves.toBe("approved");
    expect(sessions.read(threadId)?.approvals?.[1]).toMatchObject({
      status: "approved",
      remembered: true,
    });
    // The class is remembered: no third approval is journaled.
    await expect(ask()).resolves.toBe("approved");
    expect(sessions.read(threadId)?.approvals).toHaveLength(2);
  });

  it("refuses an allow answered after the thread's posture changed, keeps asking, and still takes a denial", async () => {
    const threadId = "00000000-0000-4000-8000-000000000027";
    const uuid = uuidFactory();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock: () => now,
    });
    let posture = "ask-first";
    const approvals = new NativeHarnessApprovalStore({
      sessions,
      uuid,
      clock: () => now,
      posture: (thread, mode) => (thread === threadId && mode === "code" ? posture : undefined),
    });
    const ask = (source?: {
      readonly runId: never;
      readonly providerInstanceId: never;
      readonly modelId: never;
    }) =>
      approvals.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        toolName: "bash",
        summary: "bash: bun test",
        approvalClass: "shell-commands",
        ...(source === undefined ? {} : { source }),
      });

    const lead = ask();
    const leadApproval = sessions.read(threadId)?.approvals?.[0];
    posture = "plan";
    expect(approvals.decide(threadId, String(leadApproval?.id), "approve")).toBe("posture-changed");
    expect(approvals.decide(threadId, String(leadApproval?.id), "approve")).toBe("decided");
    // Asked again under the posture the thread holds now, the allow goes through.
    await expect(lead).resolves.toBe("approved");

    // A child's request is asked on its parent thread and follows the parent's posture.
    const child = ask({
      runId: "00000000-0000-4000-8000-000000000091" as never,
      providerInstanceId: candidate("big").providerInstanceId as never,
      modelId: "big" as never,
    });
    const childApproval = sessions.read(threadId)?.approvals?.[1];
    expect(childApproval).toMatchObject({ status: "pending" });
    posture = "ask-first";
    expect(approvals.decide(threadId, String(childApproval?.id), "approve")).toBe(
      "posture-changed",
    );
    expect(sessions.read(threadId)?.approvals?.[1]).toMatchObject({ status: "pending" });
    expect(approvals.decide(threadId, String(childApproval?.id), "deny")).toBe("decided");
    await expect(child).resolves.toBe("denied");
  });

  it("stops answering with an always grant once the thread's permissions change, and asks again", async () => {
    const threadId = "00000000-0000-4000-8000-000000000028";
    const uuid = uuidFactory();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock: () => now,
    });
    let posture = "auto";
    const approvals = new NativeHarnessApprovalStore({
      sessions,
      uuid,
      clock: () => now,
      posture: (thread) => (thread === threadId ? posture : undefined),
    });
    const ask = () =>
      approvals.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        toolName: "bash",
        summary: "bash: bun test",
        approvalClass: "shell-commands",
      });
    const idAt = (index: number) => String(sessions.read(threadId)?.approvals?.[index]?.id);

    const first = ask();
    expect(approvals.decide(threadId, idAt(0), "approve-always")).toBe("decided");
    await expect(first).resolves.toBe("approved");
    await expect(ask()).resolves.toBe("approved");
    expect(approvals.remembers(threadId, "shell-commands", false)).toBe(true);

    // Narrowed: the grant given under the wider posture no longer answers.
    posture = "ask-first";
    expect(approvals.remembers(threadId, "shell-commands", false)).toBe(false);
    const narrowed = ask();
    expect(sessions.read(threadId)?.approvals?.[1]).toMatchObject({ status: "pending" });
    expect(approvals.decide(threadId, idAt(1), "deny")).toBe("decided");
    await expect(narrowed).resolves.toBe("denied");

    // Back on the posture it was granted under, the grant still holds.
    posture = "auto";
    await expect(ask()).resolves.toBe("approved");
    expect(sessions.read(threadId)?.approvals).toHaveLength(2);
  });

  it("refuses an allow for an approval that waited a day once the thread's posture changed, and keeps it waiting", async () => {
    const threadId = "00000000-0000-4000-8000-000000000036";
    const uuid = uuidFactory();
    let at = Date.parse(now);
    const clock = () => new Date(at).toISOString();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock,
    });
    let posture = "auto";
    const approvals = new NativeHarnessApprovalStore({
      sessions,
      uuid,
      clock,
      posture: (thread) => (thread === threadId ? posture : undefined),
    });
    const asked = approvals.ask({
      threadId,
      mode: "code",
      lead: candidate("big") as never,
      toolName: "bash",
      summary: "bash: bun test",
      approvalClass: "shell-commands",
    });
    const approvalId = String(sessions.read(threadId)?.approvals?.[0]?.id);

    // The wait itself never lapses, but the answer is still held to the
    // posture: narrowed while the approval waited, the first allow is refused.
    at += 24 * 60 * 60_000;
    posture = "ask-first";
    expect(approvals.decide(threadId, approvalId, "approve")).toBe("posture-changed");
    expect(approvals.waiting()).toEqual([{ threadId, approvalId }]);
    expect(sessions.read(threadId)?.approvals?.[0]?.status).toBe("pending");

    at += 24 * 60 * 60_000;
    expect(approvals.decide(threadId, approvalId, "approve")).toBe("decided");
    await expect(asked).resolves.toBe("approved");
  });

  it("keeps an approval waiting a day later and still takes the person's decision", async () => {
    vi.useFakeTimers();
    try {
      const threadId = "00000000-0000-4000-8000-000000000026";
      const uuid = uuidFactory();
      let at = Date.parse(now);
      const clock = () => new Date(at).toISOString();
      const sessions = new NativeHarnessSessionStore({
        journal: journalFor(openConnection()),
        uuid,
        actor,
        clock,
      });
      const approvals = new NativeHarnessApprovalStore({ sessions, uuid, clock });
      const asked = approvals.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        toolName: "bash",
        summary: "bash: bun test",
        approvalClass: "shell-commands",
      });
      const approvalId = String(sessions.read(threadId)?.approvals?.[0]?.id);

      at += 24 * 60 * 60_000;
      await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
      expect(approvals.waiting()).toEqual([{ threadId, approvalId }]);
      expect(sessions.read(threadId)?.approvals?.[0]?.status).toBe("pending");
      // Nothing is left behind to fire later: the wait holds no timer.
      expect(vi.getTimerCount()).toBe(0);

      expect(approvals.decide(threadId, approvalId, "approve")).toBe("decided");
      await expect(asked).resolves.toBe("approved");
      expect(approvals.waiting()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up an archived thread's waiting approval and question, and leaves another thread's", async () => {
    const archived = "00000000-0000-4000-8000-000000000034";
    const kept = "00000000-0000-4000-8000-000000000035";
    const uuid = uuidFactory();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock: () => now,
    });
    const approvals = new NativeHarnessApprovalStore({ sessions, uuid, clock: () => now });
    const questions = new NativeHarnessQuestionStore({ sessions, uuid, clock: () => now });
    const approval = (threadId: string) =>
      approvals.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        toolName: "bash",
        summary: "bash: bun test",
        approvalClass: "shell-commands",
      });
    const question = (threadId: string) =>
      questions.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        prompt: "Continue?",
        options: [],
      });
    const asked = [approval(archived), question(archived)] as const;
    void approval(kept);
    void question(kept);

    approvals.withdrawThread(archived);
    questions.withdrawThread(archived);

    await expect(asked[0]).resolves.toBe("cancelled");
    await expect(asked[1]).resolves.toMatchObject({ status: "cancelled" });
    expect(sessions.read(archived)?.approvals?.[0]?.status).toBe("cancelled");
    expect(sessions.read(archived)?.questions[0]?.status).toBe("cancelled");
    expect(approvals.waiting().map((waiting) => waiting.threadId)).toEqual([kept]);
    expect(questions.waiting().map((waiting) => waiting.threadId)).toEqual([kept]);
  });

  it("asks an approval past the waiting cap when its thread is outside Strict", () => {
    const uuid = uuidFactory();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock: () => now,
    });
    const relaxed = "00000000-0000-4000-8000-000000000037";
    const approvals = new NativeHarnessApprovalStore({
      sessions,
      uuid,
      clock: () => now,
      strict: (threadId) => threadId !== relaxed,
    });
    const ask = (threadId: string) =>
      approvals.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        toolName: "bash",
        summary: "bash: bun test",
        approvalClass: "shell-commands",
      });
    for (let index = 0; index < MAX_WAITING_NATIVE_HARNESS_APPROVALS; index += 1) {
      void ask("00000000-0000-4000-8000-000000000036");
    }

    void ask(relaxed);
    expect(sessions.read(relaxed)?.approvals?.[0]?.status).toBe("pending");
    expect(approvals.waiting()).toHaveLength(MAX_WAITING_NATIVE_HARNESS_APPROVALS + 1);
  });

  it("refuses a Strict thread's approval past the host-wide waiting cap at once and journals nothing for it", async () => {
    vi.useFakeTimers();
    const uuid = uuidFactory();
    const sessions = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid,
      actor,
      clock: () => now,
    });
    const approvals = new NativeHarnessApprovalStore({
      sessions,
      uuid,
      clock: () => now,
      strict: () => true,
    });
    // The cap is shared by every thread, so the waiting approvals are spread
    // over two threads and the refused one comes from a third.
    const ask = (threadId: string) =>
      approvals.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        toolName: "bash",
        summary: "bash: bun test",
        approvalClass: "shell-commands",
      });
    const first = "00000000-0000-4000-8000-000000000027";
    const second = "00000000-0000-4000-8000-000000000028";
    const third = "00000000-0000-4000-8000-000000000029";
    const held = Array.from({ length: MAX_WAITING_NATIVE_HARNESS_APPROVALS }, (_, index) =>
      ask(index % 2 === 0 ? first : second),
    );

    await expect(ask(third)).resolves.toBe("too-many-waiting");
    expect(sessions.read(third)).toBeUndefined();
    expect(approvals.waiting()).toHaveLength(MAX_WAITING_NATIVE_HARNESS_APPROVALS);

    const answered = approvals.waiting()[0];
    expect(approvals.decide(String(answered?.threadId), String(answered?.approvalId), "deny")).toBe(
      "decided",
    );
    void ask(third);
    expect(sessions.read(third)?.approvals?.[0]?.status).toBe("pending");
    await expect(held[0]).resolves.toBe("denied");

    // Time frees no slot: a day on, the same approvals wait and the cap holds.
    vi.advanceTimersByTime(24 * 60 * 60_000);
    await expect(ask(first)).resolves.toBe("too-many-waiting");
    expect(approvals.waiting()).toHaveLength(MAX_WAITING_NATIVE_HARNESS_APPROVALS);
    vi.useRealTimers();
  });

  it("keeps a child's approval local to one request and expires unanswered child interactions on restart", async () => {
    vi.useFakeTimers();
    const threadId = "00000000-0000-4000-8000-000000000024";
    const uuid = uuidFactory();
    const journal = journalFor(openConnection());
    const sessions = new NativeHarnessSessionStore({ journal, uuid, actor, clock: () => now });
    const approvals = new NativeHarnessApprovalStore({ sessions, uuid, clock: () => now });
    const source = {
      runId: "00000000-0000-4000-8000-000000000090" as never,
      providerInstanceId: candidate("big").providerInstanceId as never,
      modelId: "big" as never,
    };
    const controller = new AbortController();
    const ask = () =>
      approvals.ask({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        toolName: "provider-action",
        summary: "Run the child command",
        approvalClass: "provider-action",
        source,
        signal: controller.signal,
      });
    const first = ask();
    const pending = sessions.read(threadId)?.approvals?.[0];
    expect(pending).toMatchObject({ source, status: "pending" });
    expect(approvals.decide(threadId, String(pending?.id), "approve-always")).toBe("decided");
    await expect(first).resolves.toBe("approved");
    expect(sessions.read(threadId)?.approvals?.[0]?.remembered).not.toBe(true);
    void ask();
    expect(sessions.read(threadId)?.approvals).toHaveLength(2);
    const questions = new NativeHarnessQuestionStore({ sessions, uuid, clock: () => now });
    void questions.ask({
      threadId,
      mode: "code",
      lead: candidate("big") as never,
      prompt: "Choose a target",
      options: [],
      source,
      signal: controller.signal,
    });
    const restored = new NativeHarnessSessionStore({ journal, uuid, actor, clock: () => now });
    expect(restored.read(threadId)?.approvals?.[1]?.status).toBe("expired");
    expect(restored.read(threadId)?.questions[0]?.status).toBe("expired");
    const afterRestart = new NativeHarnessApprovalStore({
      sessions: restored,
      uuid,
      clock: () => now,
    });
    expect(
      afterRestart.decide(threadId, String(restored.read(threadId)?.approvals?.[1]?.id), "approve"),
    ).toBe("withdrawn");
    // The old process no longer exists after a restart; its waiters never run.
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  describe("a child's action whose runtime can keep the answer", () => {
    const threadId = "00000000-0000-4000-8000-000000000039";
    const waitingAsk = (kept: () => boolean, offer: "offered" | "only" = "only") => {
      const uuid = uuidFactory();
      const sessions = new NativeHarnessSessionStore({
        journal: journalFor(openConnection()),
        uuid,
        actor,
        clock: () => now,
      });
      const approvals = new NativeHarnessApprovalStore({ sessions, uuid, clock: () => now });
      const asked = approvals.askAgentAction({
        threadId,
        mode: "code",
        lead: candidate("big") as never,
        toolName: "provider-action",
        summary: "edit: src/app.ts",
        approvalClass: "child-provider-action",
        source: {
          runId: "00000000-0000-4000-8000-000000000090" as never,
          providerInstanceId: candidate("big").providerInstanceId as never,
          modelId: "big" as never,
        },
        sessionAnswer: { offer, kept },
      });
      const read = () => sessions.read(threadId)?.approvals?.[0];
      const approvalId = String(read()?.id);
      return { approvals, asked, approvalId, read };
    };

    it("refuses an allow for one action and keeps waiting, then keeps the session answer", async () => {
      const { approvals, asked, approvalId, read } = waitingAsk(() => true);
      expect(approvals.sessionAnswers(threadId)).toEqual([{ approvalId, session: "only" }]);
      expect(approvals.sessionAnswers("00000000-0000-4000-8000-000000000040")).toEqual([]);
      expect(approvals.decide(threadId, approvalId, "approve")).toBe("session-answer-only");
      expect(read()?.status).toBe("pending");
      expect(approvals.decide(threadId, approvalId, "approve-always")).toBe("decided");
      await expect(asked).resolves.toEqual({ outcome: "approved", forSession: true });
      expect(read()).toMatchObject({ status: "approved", remembered: true });
      // The child's runtime keeps it; nothing is remembered for the parent thread.
      expect(approvals.remembers(threadId, "child-provider-action", false)).toBe(false);
      expect(approvals.sessionAnswers(threadId)).toEqual([]);
    });

    it("takes only a denial once answers cover one action at a time", async () => {
      let keeps = true;
      const { approvals, asked, approvalId, read } = waitingAsk(() => keeps);
      keeps = false;
      expect(approvals.decide(threadId, approvalId, "approve-always")).toBe("session-answer-only");
      expect(approvals.decide(threadId, approvalId, "approve")).toBe("session-answer-only");
      // Its card must not fall back to Allow once, so the mark stands.
      expect(approvals.sessionAnswers(threadId)).toEqual([{ approvalId, session: "only" }]);
      expect(approvals.decide(threadId, approvalId, "deny")).toBe("decided");
      await expect(asked).resolves.toEqual({ outcome: "denied" });
      expect(read()?.remembered).not.toBe(true);
    });

    it.each([
      ["approve", true, { outcome: "approved" }],
      ["approve-always", true, { outcome: "approved", forSession: true }],
      ["approve-always", false, { outcome: "approved" }],
    ] as const)(
      "beside a one-call allow, takes %s with answers kept: %s",
      async (decision, keeps, outcome) => {
        const { approvals, asked, approvalId, read } = waitingAsk(() => keeps, "offered");
        // The mark goes with the setting, so its card falls back to Allow once.
        expect(approvals.sessionAnswers(threadId)).toEqual(
          keeps ? [{ approvalId, session: "offered" }] : [],
        );
        expect(approvals.decide(threadId, approvalId, decision)).toBe("decided");
        await expect(asked).resolves.toEqual(outcome);
        expect(read()?.remembered === true).toBe("forSession" in outcome);
        expect(approvals.remembers(threadId, "child-provider-action", false)).toBe(false);
      },
    );

    it("is marked beside the asks of the view that holds it, and an unmarked view is left alone", () => {
      const approvalId = "00000000-0000-4000-8000-000000000091" as never;
      const view = (status: string) => ({ approvals: [{ id: approvalId, status }] }) as never;
      const answers = [{ approvalId, session: "only" as const }];
      expect(withApprovalAnswers(view("pending"), answers)).toMatchObject({
        approvalAnswers: answers,
      });
      expect(withApprovalAnswers(view("approved"), answers)).not.toHaveProperty("approvalAnswers");
      const plain = view("pending");
      expect(withApprovalAnswers(plain, [])).toBe(plain);
    });
  });

  it("queues a steering note, delivers it once to the next tool step, and drops it when the turn ends", () => {
    const threadId = "00000000-0000-4000-8000-000000000025";
    const store = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid: uuidFactory(),
      actor,
      clock: () => now,
    });
    store.ensure({
      threadId,
      mode: "chat",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    const note = {
      id: "00000000-0000-4000-8000-000000000091",
      text: "Use sqlite.",
      status: "queued",
      at: now,
    };
    expect(store.queueSteering(threadId, note as never)).toBe("queued");
    expect(store.read(threadId)?.steering).toMatchObject([
      { text: "Use sqlite.", status: "queued" },
    ]);
    expect(store.deliverSteering(threadId, 8_192)).toEqual(["Use sqlite."]);
    expect(store.deliverSteering(threadId, 8_192)).toEqual([]);
    expect(store.read(threadId)?.steering).toMatchObject([{ status: "delivered" }]);
    store.clearSteering(threadId, "delivered");
    expect(store.read(threadId)?.steering).toEqual([]);
  });

  it("hands over the oldest notes a tool result has room for, in order, and keeps the rest queued", () => {
    const threadId = "00000000-0000-4000-8000-000000000027";
    const store = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid: uuidFactory(),
      actor,
      clock: () => now,
    });
    store.ensure({
      threadId,
      mode: "code",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    // A note counts as it is sent: three bytes a character here, and quotes around it.
    const texts = ["First.", "最".repeat(1_000), "Last."];
    for (const [index, text] of texts.entries())
      store.queueSteering(threadId, {
        id: `00000000-0000-4000-8000-00000000008${index}`,
        text,
        status: "queued",
        at: now,
      } as never);

    expect(store.deliverSteering(threadId, 3_000)).toEqual(["First."]);
    expect(store.read(threadId)?.steering?.map((note) => note.status)).toEqual([
      "delivered",
      "queued",
      "queued",
    ]);
    expect(store.deliverSteering(threadId, 3_002)).toEqual([]);
    expect(store.deliverSteering(threadId, 8_192)).toEqual(texts.slice(1));
  });

  it("keeps a steering note typed before a restart and hands it to the lead on the next turn", () => {
    const threadId = "00000000-0000-4000-8000-000000000026";
    const connection = openConnection();
    const uuid = uuidFactory();
    const open = () =>
      new NativeHarnessSessionStore({
        journal: journalFor(connection),
        uuid,
        actor,
        clock: () => now,
      });
    const note = (n: number, text: string) =>
      ({
        id: `00000000-0000-4000-8000-00000000009${n}`,
        text,
        status: "queued",
        at: now,
      }) as never;
    const before = open();
    before.ensure({
      threadId,
      mode: "code",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    before.queueSteering(threadId, note(1, "Use sqlite."));
    expect(before.deliverSteering(threadId, 8_192)).toEqual(["Use sqlite."]);
    // Typed after the last tool step of a turn the process never finished.
    before.queueSteering(threadId, note(2, "Skip the docs."));

    const after = open();
    expect(after.read(threadId)?.steering).toMatchObject([
      { text: "Use sqlite.", status: "delivered" },
      { text: "Skip the docs.", status: "queued" },
    ]);
    after.clearSteering(threadId, "delivered");
    expect(after.deliverSteering(threadId, 8_192)).toEqual(["Skip the docs."]);
    after.clearSteering(threadId, "delivered");
    expect(open().read(threadId)?.steering).toEqual([]);
  });

  it("queues a retried note once and hands the leftover notes to only one of two clients, across a restart", () => {
    const threadId = "00000000-0000-4000-8000-000000000028";
    const connection = openConnection();
    const uuid = uuidFactory();
    const open = () =>
      new NativeHarnessSessionStore({
        journal: journalFor(connection),
        uuid,
        actor,
        clock: () => now,
      });
    const note = (n: number, text: string) =>
      ({
        id: `00000000-0000-4000-8000-00000000008${n}`,
        text,
        status: "queued",
        at: now,
      }) as never;
    const before = open();
    before.ensure({
      threadId,
      mode: "code",
      leadSlotId: "default" as never,
      lead: candidate("big") as never,
    });
    expect(before.queueSteering(threadId, note(1, "Use sqlite."))).toBe("queued");
    // The client did not hear back and sent the same note again.
    expect(before.queueSteering(threadId, note(1, "Use sqlite."))).toBe("queued");
    before.queueSteering(threadId, note(2, "Skip the docs."));

    const after = open();
    expect(after.read(threadId)?.steering).toHaveLength(2);
    // Two terminals see the turn end together; only the first one sends the notes.
    expect(after.takeSteering(threadId).map((entry) => entry.text)).toEqual([
      "Use sqlite.",
      "Skip the docs.",
    ]);
    expect(after.takeSteering(threadId)).toEqual([]);
    // A retry that arrives after the note was taken is still the same note.
    expect(after.queueSteering(threadId, note(1, "Use sqlite."))).toBe("queued");
    expect(open().read(threadId)?.steering).toEqual([]);
  });

  it("retains notes claimed by a terminal after refusal without defeating consumed-note deduplication", async () => {
    const threadId = "00000000-0000-4000-8000-000000000028";
    const connection = openConnection();
    const uuid = uuidFactory();
    const open = () =>
      new NativeHarnessSessionStore({
        journal: journalFor(connection),
        uuid,
        actor,
        clock: () => now,
      });
    const store = open();
    store.ensure({
      threadId,
      mode: "code",
      leadSlotId: "default" as never,
      lead: candidate("big"),
    });
    const note = Schema.decodeUnknownSync(NativeHarnessSteeringNote)({
      id: "00000000-0000-4000-8000-000000000081",
      text: "Use sqlite.",
      status: "queued",
      at: now,
    });
    const second = Schema.decodeUnknownSync(NativeHarnessSteeringNote)({
      ...note,
      id: "00000000-0000-4000-8000-000000000082",
      text: "Skip the docs.",
    });
    store.queueSteering(threadId, note);
    store.queueSteering(threadId, second);
    const send = vi.fn(async () => ({
      kind: "refused" as const,
      message: "The thread is paused.",
    }));
    const retained = await takeSteeringFollowUp({
      displayedText: "stale display",
      take: async () => ({ kind: "taken", notes: store.takeSteering(threadId) }),
      send,
    });
    expect(retained).toEqual({
      text: "Use sqlite.\n\nSkip the docs.",
      status: "submission-unknown",
      message:
        "The thread is paused. Acceptance was not confirmed. Check the conversation and queue before resending.",
    });
    expect(send).toHaveBeenCalledExactlyOnceWith("Use sqlite.\n\nSkip the docs.");
    const otherClient = vi.fn(async () => ({ kind: "sent" as const }));
    expect(
      await takeSteeringFollowUp({
        displayedText: note.text,
        take: async () => ({ kind: "taken", notes: open().takeSteering(threadId) }),
        send: otherClient,
      }),
    ).toBeUndefined();
    expect(otherClient).not.toHaveBeenCalled();
    store.queueSteering(threadId, note);
    expect(open().read(threadId)?.steering).toEqual([]);
    if (retained === undefined) throw new Error("The terminal lost its notes.");
    expect(retained.text).toBe("Use sqlite.\n\nSkip the docs.");
    expect(otherClient).not.toHaveBeenCalled();
  });

  it("does not send a displayed snapshot when the destructive take response is lost", async () => {
    const send = vi.fn(async () => ({ kind: "sent" as const }));
    expect(
      await takeSteeringFollowUp({
        displayedText: "Use sqlite.",
        take: async () => {
          throw new Error("Connection lost");
        },
        send,
      }),
    ).toMatchObject({ text: "Use sqlite.", status: "ownership-unknown" });
    expect(send).not.toHaveBeenCalled();
  });

  it("retains text with uncertain submission rather than claiming a lost prompt response was refused", async () => {
    expect(
      await sendSteeringFollowUp("Use sqlite.", async () => {
        throw new Error("Connection lost");
      }),
    ).toMatchObject({ text: "Use sqlite.", status: "submission-unknown" });
  });

  it("refuses a steering note for a thread with no harness run yet", () => {
    const store = new NativeHarnessSessionStore({
      journal: journalFor(openConnection()),
      uuid: uuidFactory(),
      actor,
      clock: () => now,
    });
    expect(
      store.queueSteering("00000000-0000-4000-8000-000000000027", {
        id: "00000000-0000-4000-8000-000000000099",
        text: "Hello",
        status: "queued",
        at: now,
      } as never),
    ).toBe("no-session");
  });
});

/** A completed turn as the observer records it, for tests that only need one to exist. */
function turnRecord(store: NativeHarnessSessionStore, threadId: string): never {
  const session = store.read(threadId)?.session;
  if (session === undefined) throw new Error("no session");
  return {
    turnId: "00000000-0000-4000-8000-0000000000d1",
    sessionId: session.id,
    sequence: session.turnsRun + 1,
    job: "lead",
    route: {
      kind: "primary",
      job: "lead",
      slotId: session.leadSlotId,
      candidate: session.lead,
      decidedAt: now,
      rejected: [],
    },
    toolCalls: 0,
    stopReason: "end-of-turn",
    usage: { inputTokens: 1, outputTokens: 1 },
    startedAt: now,
    endedAt: now,
  } as never;
}
