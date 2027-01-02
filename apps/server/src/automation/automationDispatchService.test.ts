import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeWindowId,
  deriveAutomationOccurrenceKey,
  decodeAutomationThreadDefinition,
  decodeAutomationId,
  decodeThreadWithCheckout,
  CheckoutConversationTurn,
  decodeFolderlessSubmissionId,
  decodeThreadId,
  ReplayCursor,
  type FolderlessAttemptOutcome,
  type AutomationThreadDefinition,
  type AutomationRun,
  type AutomationThreadRun,
  type AutomationRunResultOutcome,
  type UsageResumeThreadState,
  type UtcTimestamp,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import {
  AUTOMATION_THREAD_FOLDER_UNREACHABLE,
  isAutomationMutationAllowed,
  type AutomationFollowUpThreadFacts,
} from "@octant/domain";
import {
  OCTANT_HARNESS_OFF_MESSAGE,
  OCTANT_HARNESS_OFF_POOL_MESSAGE,
} from "@octant/domain/octant-harness-policy";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { makeProviderCapacityScheduler } from "../context/contextRuntime";
import { createAutomationCapacityAdmission } from "./automationCapacityAdmission";
import { AutomationCommandService } from "./automationCommandService";
import {
  automationThreadIdForOccurrence,
  AutomationDispatchService,
} from "./automationDispatchService";
import type { AutomationDispatchOffer } from "./automationDispatchPort";
import { AutomationEventStore } from "./automationEventStore";
import { AutomationProjection, hydrateAutomationProjection } from "./automationProjection";
import {
  automationFolderlessSubmissionId,
  automationRunIdForOccurrence,
  automationCodeOperationId,
  automationFolderTurnId,
} from "./automationRunIdentity";
import { automationCodeEvidenceFromText } from "./automationCheckoutDispatchPort";
import { AutomationSchedulerService } from "./automationSchedulerService";
import type {
  AutomationCapacityAdmissionPort,
  AutomationCheckoutDispatchPort,
  AutomationFolderDispatchPort,
} from "./automationModeDispatchPorts";
import {
  AUTOMATION_TEST_IDS,
  automationDefinitionFixture,
  automationWorkflowDefinitionFixture,
  automationLocalWindowPrincipal,
  automationRunForDefinition,
  unavailableAutomationFolderDispatchPort,
} from "./automationTestFixtures";
import { buildAutomationAuthorityFactsFromHost } from "./automationDispatchService";
import {
  resolveAutomationAuthorityLiveFacts,
  type AutomationServerProjectBinding,
} from "./resolveAutomationAuthorityLiveFacts";
import {
  FolderTurnProjection,
  hydrateFolderTurnProjectionFromJournal,
} from "../folder/folderTurnProjection";
import { createAutomationFolderDispatchPort } from "./automationFolderDispatchPort";
import {
  decodeStartFolderThreadTurnCommand,
  decodeFolderTurnRequestId,
  decodeFolderTurnAccepted,
  decodeFolderTurnUpdated,
  decodeFolderTurnState,
  type FolderTurnUpdated,
  type FolderTurnFailure,
  FOLDER_TURN_CAPABILITIES,
} from "@octant/contracts/folder-turns";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";

const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: AUTOMATION_TEST_IDS.actor,
});

let uuidCounter = 71_000;
function nextUuid(): string {
  uuidCounter += 1;
  return `ab000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

interface Session {
  readonly databasePath: string;
  readonly journal: Journal;
  readonly connection: SqliteConnection;
  readonly store: AutomationEventStore;
  readonly projection: AutomationProjection;
}

function openSession(existingPath?: string): Session {
  const directory =
    existingPath === undefined
      ? mkdtempSync(join(tmpdir(), "octant-automation-dispatch-"))
      : dirname(existingPath);
  if (existingPath === undefined) directories.push(directory);
  const databasePath = existingPath ?? join(directory, "octant.sqlite3");
  const connection = openSqlite(databasePath);
  applyMigrations(connection, MIGRATIONS, () => "2026-08-10T12:00:00.000Z");
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => "2026-08-10T12:00:00.000Z",
  });
  const store = new AutomationEventStore({ journal, uuid: nextUuid, actor });
  if (
    existingPath !== undefined &&
    hydrateAutomationProjection({ store, projection: runtime.automationProjection }) !== "ok"
  )
    throw new Error("Automation history did not rehydrate");
  return { databasePath, connection, journal, store, projection: runtime.automationProjection };
}

const INTERVAL_ANCHOR = "2026-08-10T13:00:00.000Z";

function codeDefinition(
  overrides: Partial<AutomationThreadDefinition> = {},
): AutomationThreadDefinition {
  return automationDefinitionFixture({
    mode: "code",
    displayName: "Nightly build check",
    binding: {
      kind: "code",
      hostId: "local",
      projectId: AUTOMATION_TEST_IDS.project,
      projectVersion: 1,
      bindingRevisionId: AUTOMATION_TEST_IDS.bindingRevision,
      repositoryId: `repo_${"a".repeat(64)}`,
      checkoutId: "aa000000-0000-4000-8000-0000000000d1",
      worktreeReceiptId: "aa000000-0000-4000-8000-0000000000d2",
    },
    executionProfile: {
      profileId: AUTOMATION_TEST_IDS.executionProfile,
      profileVersion: 1,
      hostId: "local",
      mode: "code",
      projectId: AUTOMATION_TEST_IDS.project,
      providerInstanceId: AUTOMATION_TEST_IDS.providerInstance,
      modelId: "approved-model",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
    },
    authorityProfile: {
      profileId: AUTOMATION_TEST_IDS.authorityProfile,
      profileVersion: 1,
      requested: {
        filesystem: true,
        shell: true,
        git: true,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
      },
      effective: {
        filesystem: true,
        shell: true,
        git: true,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
      },
      effectiveAuthorityDigest: "automation-authority-digest",
    },
    deliveryTarget: {
      revisionId: AUTOMATION_TEST_IDS.deliveryTargetRevision,
      revision: 1,
      mode: "code",
      summary: "A green build report exists on the checkout.",
      confirmed: true,
      confirmedBy: AUTOMATION_TEST_IDS.actor,
      confirmedAt: "2026-08-10T12:00:00.000Z",
    },
    trigger: {
      kind: "interval",
      anchorAt: INTERVAL_ANCHOR,
      intervalMinutes: 60,
    },
    nextDueAt: INTERVAL_ANCHOR,
    ...overrides,
  } as never);
}

function workDefinition(
  overrides: Partial<AutomationThreadDefinition> = {},
): AutomationThreadDefinition {
  return automationDefinitionFixture({
    trigger: {
      kind: "interval",
      anchorAt: INTERVAL_ANCHOR,
      intervalMinutes: 60,
    } as never,
    nextDueAt: INTERVAL_ANCHOR as never,
    ...overrides,
  });
}

function chatDefinition(
  overrides: Partial<AutomationThreadDefinition> = {},
): AutomationThreadDefinition {
  const authority = {
    filesystem: false,
    shell: false,
    git: false,
    network: false,
    tools: true,
    subagents: false,
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
  } as const;
  return automationDefinitionFixture({
    mode: "chat",
    displayName: "Morning briefing",
    binding: {
      kind: "chat",
      hostId: "local",
      projectId: AUTOMATION_TEST_IDS.project,
      projectVersion: 1,
    },
    executionProfile: {
      profileId: AUTOMATION_TEST_IDS.executionProfile,
      profileVersion: 1,
      hostId: "local",
      mode: "chat",
      projectId: AUTOMATION_TEST_IDS.project,
      providerInstanceId: AUTOMATION_TEST_IDS.providerInstance,
      modelId: "approved-model",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
    },
    authorityProfile: {
      profileId: AUTOMATION_TEST_IDS.authorityProfile,
      profileVersion: 1,
      requested: authority,
      effective: authority,
      effectiveAuthorityDigest: "automation-authority-digest",
    },
    deliveryTarget: {
      revisionId: AUTOMATION_TEST_IDS.deliveryTargetRevision,
      revision: 1,
      mode: "chat",
      summary: "A short briefing is in the thread.",
      confirmed: true,
      confirmedBy: AUTOMATION_TEST_IDS.actor,
      confirmedAt: "2026-08-10T12:00:00.000Z",
    },
    trigger: { kind: "interval", anchorAt: INTERVAL_ANCHOR, intervalMinutes: 60 },
    nextDueAt: INTERVAL_ANCHOR,
    ...overrides,
  } as never);
}

function matchingFacts(definition: AutomationThreadDefinition) {
  return buildAutomationAuthorityFactsFromHost({
    hostId: "local",
    project: {
      id: definition.projectId,
      type: definition.mode,
      lifecycle: "active",
      version: definition.projectVersion,
      binding: { canonicalRoot: "/tmp/project" },
      bindingHistory: [
        {
          revisionId: AUTOMATION_TEST_IDS.bindingRevision,
          currentBinding: { canonicalRoot: "/tmp/project" },
        },
      ],
    } as never,
    providerInstance: {
      id: AUTOMATION_TEST_IDS.providerInstance,
      enabled: true,
    } as never,
    providerSupportsModel: true,
    executionProfileMatches: true,
    authorityDigestMatches: true,
    codeBindingMatches: true,
    workBindingMatches: true,
  });
}

function claimQueuedRun(
  session: Session,
  definition: AutomationThreadDefinition,
): AutomationThreadRun {
  session.store.appendDefinitionCreated({ automation: definition });
  const scheduler = new AutomationSchedulerService({
    store: session.store,
    projection: session.projection,
    dispatch: { offer: () => undefined },
    now: () => "2026-08-10T13:00:10.000Z" as UtcTimestamp,
  });
  const summary = scheduler.runPass();
  expect(summary.claimedRunIds).toHaveLength(1);
  const run = session.projection.getThreadRun(summary.claimedRunIds[0] as never);
  if (run === undefined) throw new Error("expected claimed run");
  return run;
}

function createCodePort(overrides: Partial<AutomationCheckoutDispatchPort> = {}): {
  readonly port: AutomationCheckoutDispatchPort;
  readonly create: ReturnType<typeof vi.fn>;
  readonly launch: ReturnType<typeof vi.fn>;
} {
  const create = vi.fn(async (input: { readonly threadId: string }) => ({
    kind: "created" as const,
    threadId: input.threadId as never,
    createdAt: "2026-08-10T13:00:20.000Z" as UtcTimestamp,
  }));
  const launch = vi.fn(async () => ({
    kind: "accepted" as const,
    runtimeReceipt: "code-operation:test",
    acceptedAt: "2026-08-10T13:00:30.000Z" as UtcTimestamp,
  }));
  return {
    create,
    launch,
    port: {
      createApprovalGatedThread: create,
      startOrRecoverFirstTurn: launch,
      ...overrides,
    },
  };
}

function alwaysAdmit(): AutomationCapacityAdmissionPort {
  return {
    admit: () => ({ kind: "admitted", release: () => undefined }),
  };
}

async function persistedWorkRoutine(
  options: {
    readonly status?: FolderTurnUpdated["status"];
    readonly failure?: FolderTurnFailure;
    readonly receipt?: string;
    readonly quiet?: boolean;
    readonly wroteFiles?: FolderTurnUpdated["wroteFiles"];
  } = {},
) {
  const session = openSession();
  try {
    const definition = workDefinition(options.quiet ? { quietWhenNothingToDo: true } : {});
    const run = claimQueuedRun(session, definition);
    const folderTurns = new FolderTurnProjection();
    let starts = 0;
    const actualWork = createAutomationFolderDispatchPort({
      threads: {
        bootstrap: async () => ({ threads: [] }),
        execute: async (_scope, raw) => {
          if (typeof raw !== "object" || raw === null || !("threadId" in raw))
            throw new Error("Missing actual created thread identity");
          return { kind: "thread-created", thread: { id: decodeThreadId(raw.threadId) } };
        },
      },
      turns: {
        startFirstTurn: async (_scope, raw) => {
          ++starts;
          const command = decodeStartFolderThreadTurnCommand(raw);
          const accepted = decodeFolderTurnAccepted({
            kind: "turn-accepted",
            requestId: command.requestId,
            threadId: command.threadId,
            turnId: command.turnId,
            projectId: definition.projectId,
            authority: command.authority,
            providerSessionId: run.firstTurnRequestId,
            prompt: command.prompt,
            capabilities: FOLDER_TURN_CAPABILITIES,
            acceptedAt: "2026-08-10T13:00:23.000Z",
          });
          const completed = decodeFolderTurnUpdated({
            kind: "turn-updated",
            requestId: command.requestId,
            threadId: command.threadId,
            turnId: command.turnId,
            status: options.status ?? "completed",
            ...(options.failure === undefined ? {} : { failure: options.failure }),
            ...(options.wroteFiles === undefined ? {} : { wroteFiles: options.wroteFiles }),
            response: "Controlled provider finished",
            updatedAt: "2026-08-10T13:00:23.000Z",
          });
          session.journal.append({
            aggregate: { aggregateType: "work-turn", aggregateId: command.requestId },
            expectedVersion: 0,
            events: [
              {
                eventId: nextUuid(),
                eventName: "thread.folder.turn-accepted@1",
                eventVersion: 1,
                correlationId: nextUuid(),
                actor,
                payload: accepted,
                occurredAt: accepted.acceptedAt,
              },
              {
                eventId: nextUuid(),
                eventName: "thread.folder.turn-updated@1",
                eventVersion: 1,
                correlationId: nextUuid(),
                actor,
                payload: completed,
                occurredAt: completed.updatedAt,
              },
            ],
          });
          folderTurns.apply(accepted);
          folderTurns.apply(completed);
          const persisted = folderTurns.lookup(command.requestId);
          if (persisted === undefined) throw new Error("Missing journaled Work turn");
          return { kind: "accepted", turn: persisted };
        },
      },
      clock: () => "2026-08-10T13:00:23.000Z" as UtcTimestamp,
      uuid: nextUuid,
    });
    const work: AutomationFolderDispatchPort =
      options.receipt === undefined
        ? actualWork
        : {
            ...actualWork,
            startOrRecoverFirstTurn: async (input) => {
              const outcome = await actualWork.startOrRecoverFirstTurn(input);
              return outcome.kind === "accepted"
                ? { ...outcome, runtimeReceipt: options.receipt ?? outcome.runtimeReceipt }
                : outcome;
            },
          };
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: createCodePort().port,
      work,
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:23.000Z" as UtcTimestamp,
    });
    await dispatcher.dispatchNow(definition.id, run.id);
    return { session, definition, run, folderTurns, startCount: () => starts };
  } catch (error) {
    session.connection.close();
    throw error;
  }
}

/** A routine whose run has started its turn in a checkout thread, with that turn's record. */
async function startedCheckoutRoutine(overrides: Partial<AutomationThreadDefinition> = {}) {
  const session = openSession();
  const definition = codeDefinition(overrides);
  const run = claimQueuedRun(session, definition);
  const operationId = automationCodeOperationId(run);
  const code = createCodePort({
    startOrRecoverFirstTurn: async () => ({
      kind: "accepted",
      runtimeReceipt: `code-operation:${operationId}`,
      acceptedAt: definition.createdAt,
    }),
  });
  const dispatcher = new AutomationDispatchService({
    store: session.store,
    projection: session.projection,
    code: code.port,
    work: unavailableAutomationFolderDispatchPort(),
    capacity: alwaysAdmit(),
    resolveFacts: () => matchingFacts(definition),
    now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
  });
  await dispatcher.dispatchNow(definition.id, run.id);
  const thread = decodeThreadWithCheckout({
    id: automationThreadIdForOccurrence(String(run.occurrenceKey)),
    projectId: definition.projectId,
    bindingRevisionId: AUTOMATION_TEST_IDS.bindingRevision,
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "aa000000-0000-4000-8000-0000000000e3",
    title: "Routine",
    lifecycle: "active",
    providerInstanceId: definition.executionProfile.providerInstanceId,
    modelId: definition.executionProfile.modelId,
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "automation/example",
      remoteName: "origin",
      proposedBaseRepository: "example/project",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: definition.createdAt,
    },
    version: 1,
    createdAt: definition.createdAt,
    updatedAt: definition.createdAt,
  });
  const turn = Schema.decodeUnknownSync(CheckoutConversationTurn)({
    operationId,
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId,
    sessionId: run.firstTurnRequestId,
    checkoutId: thread.checkoutId,
    prompt: automationCodeEvidenceFromText().put(definition.taskPrompt),
    assistant: [],
    status: "waiting",
    startedAt: definition.createdAt,
    updatedAt: definition.createdAt,
  });
  return { session, definition, run, operationId, code, thread, turn };
}

/** A routine whose run has started its turn in a text thread. */
async function startedTextRoutine() {
  const session = openSession();
  const definition = chatDefinition();
  const run = claimQueuedRun(session, definition);
  await new AutomationDispatchService({
    store: session.store,
    projection: session.projection,
    code: createCodePort().port,
    work: unavailableAutomationFolderDispatchPort(),
    chat: {
      createThread: async (input) => ({
        kind: "created",
        threadId: input.threadId as never,
        createdAt: "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      }),
      startOrRecoverFirstTurn: async () => ({
        kind: "accepted",
        runtimeReceipt: `chat-turn:${String(run.firstTurnRequestId)}`,
        acceptedAt: "2026-08-10T13:00:30.000Z" as UtcTimestamp,
      }),
    },
    capacity: alwaysAdmit(),
    resolveFacts: () => matchingFacts(definition),
    now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
  }).dispatchNow(definition.id, run.id);
  const threadId = decodeThreadId(automationThreadIdForOccurrence(String(run.occurrenceKey)));
  return { session, definition, run, thread: { id: threadId, projectId: definition.projectId } };
}

function reportResult(
  session: Session,
  run: AutomationThreadRun,
  outcome: AutomationRunResultOutcome,
) {
  const active = session.projection.getThreadRun(run.id);
  if (active === undefined) throw new Error("Missing active run");
  session.store.appendRunResultReported({
    automationId: run.automationId,
    runId: run.id,
    result: {
      outcome,
      summary: "Checked the queue",
      reportedAt: "2026-08-10T13:00:24.000Z" as UtcTimestamp,
    },
    expectedVersion: active.version,
  });
}

describe("Quiet routine completions", () => {
  const empty = { paths: [], truncated: false };
  it.each(["observation", "status write"])(
    "keeps ordinary alerts after a transient %s failure releases the thread alert",
    async (failure) => {
      const { session, run, folderTurns } = await persistedWorkRoutine({
        quiet: true,
        wroteFiles: empty,
      });
      try {
        reportResult(session, run, "nothing-to-do");
        const turn = folderTurns.lookup(decodeFolderTurnRequestId(run.firstTurnRequestId));
        if (turn === undefined) throw new Error("Missing Work turn");
        const settle = vi.fn(() => true);
        const notify = vi.fn();
        const alert = vi.fn();
        const fail = (): never => {
          throw new Error("Transient storage failure");
        };
        if (failure === "observation") vi.spyOn(folderTurns, "lookup").mockImplementationOnce(fail);
        else vi.spyOn(session.store, "appendRunStatusChanged").mockImplementationOnce(fail);
        const scheduler = new AutomationSchedulerService({
          store: session.store,
          projection: session.projection,
          dispatch: { offer: () => undefined },
          readFolderTurn: (id) => folderTurns.lookup(id),
          onRunStatusChanged: notify,
          settleQuietRun: settle,
          now: () => "2026-08-10T13:00:30.000Z" as UtcTimestamp,
        });
        expect(scheduler.holdThreadCompletion(turn.threadId, turn.turnId, alert)).toBe(true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(alert).toHaveBeenCalledOnce();
        expect(notify).not.toHaveBeenCalled();
        expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
        expect(
          hydrateAutomationProjection({ store: session.store, projection: session.projection }),
        ).toBe("ok");
        expect(scheduler.runPass().errors).toEqual([]);
        expect(session.projection.getRun(run.id)?.lifecycle).toBe("completed");
        expect(scheduler.runPass().errors).toEqual([]);
        expect(settle).not.toHaveBeenCalled();
        expect(alert).toHaveBeenCalledOnce();
        expect(notify).toHaveBeenCalledOnce();
      } finally {
        session.connection.close();
      }
    },
  );

  it.each([
    { name: "a complete, unchanged run", quiet: true },
    { name: "a regular pass observing the same completion first", pass: true, quiet: true },
    { name: "the default setting", optOut: true },
    { name: "no explicit report", outcome: undefined },
    { name: "success", outcome: "succeeded" },
    { name: "an attention report", outcome: "needs-attention" },
    { name: "a failure report", outcome: "failed" },
    { name: "no observation", wroteFiles: undefined },
    { name: "an incomplete observation", wroteFiles: { ...empty, truncated: true } },
    { name: "a changed file", wroteFiles: { ...empty, paths: ["a.txt"] } },
    { name: "an open request", held: true },
    { name: "a failed settlement", throws: true },
    { name: "an interrupted run", failure: "interrupted" },
    { name: "a runtime failure after the report", failure: "failed" },
  ] as const)("keeps alerts and history consistent for $name", async (example) => {
    const optedIn = !("optOut" in example);
    const failure = "failure" in example ? example.failure : undefined;
    const { session, run, folderTurns } = await persistedWorkRoutine({
      quiet: optedIn,
      wroteFiles: "wroteFiles" in example ? example.wroteFiles : empty,
      ...(failure === undefined
        ? {}
        : { status: "failed" as const, failure: { category: failure, message: "Stopped" } }),
    });
    const outcome = "outcome" in example ? example.outcome : "nothing-to-do";
    const quiet = "quiet" in example;
    const notify = vi.fn();
    const alert = vi.fn();
    const settle = vi.fn(() => {
      if ("throws" in example) throw new Error("Could not journal settlement");
      return !("held" in example);
    });
    try {
      if (outcome !== undefined) reportResult(session, run, outcome);
      if ("pass" in example) {
        expect(
          hydrateAutomationProjection({ store: session.store, projection: session.projection }),
        ).toBe("ok");
      }
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        readFolderTurn: (id) => folderTurns.lookup(id),
        onRunStatusChanged: notify,
        settleQuietRun: settle,
        now: () => "2026-08-10T13:00:30.000Z" as UtcTimestamp,
      });
      const turn = folderTurns.lookup(decodeFolderTurnRequestId(run.firstTurnRequestId));
      if (turn === undefined) throw new Error("Missing Work turn");
      expect(scheduler.holdThreadCompletion(turn.threadId, nextUuid(), alert)).toBe(false);
      if (!scheduler.holdThreadCompletion(turn.threadId, turn.turnId, alert)) alert();
      if ("pass" in example) expect(scheduler.runPass().errors).toEqual([]);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(scheduler.runPass().errors).toEqual([]);
      expect(settle).toHaveBeenCalledTimes(
        quiet || "held" in example || "throws" in example ? 1 : 0,
      );
      expect(alert).toHaveBeenCalledTimes(quiet ? 0 : 1);
      expect(notify).toHaveBeenCalledTimes(quiet ? 0 : 1);
      expect(
        hydrateAutomationProjection({ store: session.store, projection: session.projection }),
      ).toBe("ok");
      expect(scheduler.runPass().errors).toEqual([]);
      const replay = session.projection.getThreadRun(run.id);
      expect(replay?.lifecycle).toBe(failure ?? "completed");
      expect(replay?.definitionSnapshot.quietWhenNothingToDo).toBe(optedIn ? true : undefined);
      expect(replay?.reportedResult?.summary).toBe(
        outcome === undefined ? undefined : "Checked the queue",
      );
      expect(notify).toHaveBeenCalledTimes(quiet ? 0 : 1);
      if (quiet) expect(settle).toHaveBeenCalledOnce();
    } finally {
      session.connection.close();
    }
  });
});

describe("AutomationDispatchService", () => {
  it("releases the routine slot after the persisted first folder turn has completed", async () => {
    const { session, definition, run, folderTurns, startCount } = await persistedWorkRoutine();
    try {
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
      expect(folderTurns.listForProject(definition.projectId)[0]?.status).toBe("completed");
      expect(session.projection.getRun(run.id)?.firstTurnAcceptance?.runtimeReceipt).toBe(
        `work-turn:${run.firstTurnRequestId}`,
      );
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        readFolderTurn: (requestId) => folderTurns.lookup(requestId),
        now: () => "2026-08-10T14:00:10.000Z" as UtcTimestamp,
      });
      const next = scheduler.runPass();
      expect.soft(session.projection.getRun(run.id)?.lifecycle).toBe("completed");
      expect.soft(next.deferredAutomationIds).not.toContain(definition.id);
      expect.soft(next.claimedRunIds).toHaveLength(1);
      expect(startCount()).toBe(1);
    } finally {
      session.connection.close();
    }
  });
  it.each([
    "missing-reader",
    "missing-turn",
    "request",
    "thread",
    "project",
    "authority-project",
    "host",
    "binding",
    "provider",
    "model",
    "receipt",
  ] as const)("retains the active slot with %s evidence", async (variant) => {
    const fixture = await persistedWorkRoutine(
      variant === "receipt" ? { receipt: "work-turn:unrelated" } : {},
    );
    const { session, run, folderTurns, startCount } = fixture;
    try {
      const other = "bb000000-0000-4000-8000-000000000010";
      const read: NonNullable<
        ConstructorParameters<typeof AutomationSchedulerService>[0]["readFolderTurn"]
      > = (requestId) => {
        const turn = folderTurns.lookup(requestId);
        if (turn === undefined || variant === "missing-turn") return undefined;
        switch (variant) {
          case "request":
            return decodeFolderTurnState({ ...turn, requestId: other });
          case "thread":
            return decodeFolderTurnState({ ...turn, threadId: other });
          case "project":
            return decodeFolderTurnState({ ...turn, projectId: other });
          case "authority-project":
            return decodeFolderTurnState({
              ...turn,
              authority: { ...turn.authority, projectId: other },
            });
          case "host":
            return decodeFolderTurnState({
              ...turn,
              authority: { ...turn.authority, hostId: "other-host" },
            });
          case "binding":
            return decodeFolderTurnState({
              ...turn,
              authority: { ...turn.authority, bindingRevisionId: other },
            });
          case "provider":
            return decodeFolderTurnState({
              ...turn,
              authority: { ...turn.authority, providerInstanceId: other },
            });
          case "model":
            return decodeFolderTurnState({
              ...turn,
              authority: { ...turn.authority, modelId: "other-model" },
            });
          default:
            return turn;
        }
      };
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        ...(variant === "missing-reader" ? {} : { readFolderTurn: read }),
        now: () => "2026-08-10T14:00:10.000Z" as UtcTimestamp,
      });
      const result = scheduler.runPass();
      expect(result.errors).toEqual([]);
      expect(result.claimedRunIds).toEqual([]);
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
      expect(startCount()).toBe(1);
    } finally {
      session.connection.close();
    }
  });

  it.each(["cancelled", "failed", "waiting"] as const)(
    "records actual Work %s truth without replay",
    async (status) => {
      const { session, run, folderTurns, startCount } = await persistedWorkRoutine({
        status,
      });
      try {
        const scheduler = new AutomationSchedulerService({
          store: session.store,
          projection: session.projection,
          dispatch: { offer: () => undefined },
          readFolderTurn: (id) => folderTurns.lookup(id),
          now: () => "2026-08-10T14:00:10.000Z" as UtcTimestamp,
        });
        const result = scheduler.runPass();
        const after = session.projection.getRun(run.id);
        expect(result.errors).toEqual([]);
        expect(after?.lifecycle).toBe(status === "cancelled" ? "interrupted" : status);
        if (status === "failed") expect(after?.failure?.reason).toBe("runtime-failed");
        expect(result.claimedRunIds).toHaveLength(status === "waiting" ? 0 : 1);
        scheduler.runPass();
        expect(startCount()).toBe(1);
      } finally {
        session.connection.close();
      }
    },
  );

  it("ends a folder thread's run that stopped at a usage limit, so the routine runs again", async () => {
    const { session, run, folderTurns, startCount } = await persistedWorkRoutine({
      status: "waiting",
      failure: {
        category: "rate-limited",
        message: "Usage limit reached.",
        usageLimit: { kind: "exhausted" },
      },
    });
    try {
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        readFolderTurn: (id) => folderTurns.lookup(id),
        now: () => "2026-08-10T14:00:10.000Z" as UtcTimestamp,
      });
      const result = scheduler.runPass();
      expect(result.errors).toEqual([]);
      expect(session.projection.getRun(run.id)).toMatchObject({
        lifecycle: "failed",
        failure: { reason: "runtime-failed" },
      });
      expect(result.claimedRunIds).toHaveLength(1);
      expect(startCount()).toBe(1);
    } finally {
      session.connection.close();
    }
  });

  it("ends a checkout thread's run that stopped at a usage limit, so the routine runs again", async () => {
    const { session, definition, run, thread, turn } = await startedCheckoutRoutine();
    try {
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        readCheckoutTurn: () => ({
          thread,
          turn: {
            ...turn,
            failure: {
              category: "waiting",
              message: "Usage limit reached.",
              usageLimit: { kind: "exhausted" },
            },
          },
          prompt: definition.taskPrompt,
          runtimeActive: false,
        }),
        now: () => "2026-08-10T14:00:10.000Z" as UtcTimestamp,
      });
      const result = scheduler.runPass();
      expect(result.errors).toEqual([]);
      expect(session.projection.getRun(run.id)).toMatchObject({
        lifecycle: "failed",
        failure: { reason: "runtime-failed" },
      });
      expect(result.claimedRunIds).toHaveLength(1);
    } finally {
      session.connection.close();
    }
  });

  it("ends a text thread's run that stopped at a usage limit once nothing will resume it", async () => {
    const { session, run, thread } = await startedTextRoutine();
    try {
      const resetsAt = "2026-08-10T13:10:00.000Z" as UtcTimestamp;
      const usageLimit = { kind: "exhausted", resetsAt } as const;
      let now = "2026-08-10T13:00:40.000Z" as UtcTimestamp;
      let usageResume: UsageResumeThreadState | undefined;
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        now: () => now,
        readThreadWithoutFolder: () => ({
          thread: { ...thread, usageResume },
          turns: [
            {
              id: "routine-turn",
              threadId: thread.id,
              submissionId: automationFolderlessSubmissionId(run),
              attempts: [{ id: "attempt-0", outcome: "waiting", usageLimit }],
            },
          ],
        }),
      });
      scheduler.runPass();
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("waiting");

      now = "2026-08-10T13:20:00.000Z" as UtcTimestamp;
      const record = { turnId: "routine-turn", attemptId: "attempt-0" };
      usageResume = { status: "scheduled", record } as never;
      scheduler.runPass();
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("waiting");

      now = "2026-08-10T14:00:10.000Z" as UtcTimestamp;
      usageResume = undefined;
      const result = scheduler.runPass();
      expect(result.errors).toEqual([]);
      expect(session.projection.getRun(run.id)).toMatchObject({
        lifecycle: "failed",
        failure: { reason: "runtime-failed" },
      });
      expect(result.claimedRunIds).toHaveLength(1);
    } finally {
      session.connection.close();
    }
  });

  it.each(["paused", "archived"] as const)(
    "settles an already accepted run while its definition is %s",
    async (lifecycle) => {
      const { session, definition, run, folderTurns } = await persistedWorkRoutine();
      try {
        const current = session.projection.getDefinition(definition.id);
        if (current === undefined) throw new Error("Missing definition");
        session.store.appendDefinitionLifecycleChanged({
          automation: decodeAutomationThreadDefinition({
            ...current,
            lifecycle,
            nextDueAt: null,
            version: Number(current.version) + 1,
            updatedAt: "2026-08-10T13:00:24.000Z",
          }),
          previousLifecycle: current.lifecycle,
          expectedVersion: current.version,
        });
        const scheduler = new AutomationSchedulerService({
          store: session.store,
          projection: session.projection,
          dispatch: { offer: () => undefined },
          readFolderTurn: (id) => folderTurns.lookup(id),
          now: () => "2026-08-10T14:00:10.000Z" as UtcTimestamp,
        });
        expect(scheduler.runPass().claimedRunIds).toEqual([]);
        expect(session.projection.getRun(run.id)?.lifecycle).toBe("completed");
        expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe(lifecycle);
      } finally {
        session.connection.close();
      }
    },
  );

  it("uses the run snapshot after the current definition is edited", async () => {
    const { session, definition, run, folderTurns } = await persistedWorkRoutine();
    try {
      const current = session.projection.getDefinition(definition.id);
      if (current === undefined) throw new Error("Missing definition");
      session.store.appendDefinitionUpdated({
        automation: decodeAutomationThreadDefinition({
          ...current,
          executionProfile: { ...current.executionProfile, modelId: "updated-model" },
          taskPrompt: "A later task",
          definitionRevision: Number(current.definitionRevision) + 1,
          version: Number(current.version) + 1,
          updatedAt: "2026-08-10T13:00:24.000Z",
        }),
        previousDefinitionRevision: current.definitionRevision,
        expectedVersion: current.version,
      });
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        readFolderTurn: (id) => folderTurns.lookup(id),
        now: () => "2026-08-10T13:00:30.000Z" as UtcTimestamp,
      });
      expect(scheduler.runPass().errors).toEqual([]);
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("completed");
      expect(
        session.projection.getThreadRun(run.id)?.definitionSnapshot.executionProfile.modelId,
      ).toBe(definition.executionProfile.modelId);
    } finally {
      session.connection.close();
    }
  });

  it("does not admit the next occurrence until terminal status is durably committed", async () => {
    const { session, run, folderTurns, startCount } = await persistedWorkRoutine();
    try {
      const append = session.store.appendRunStatusChanged.bind(session.store);
      const failed = vi
        .spyOn(session.store, "appendRunStatusChanged")
        .mockImplementation((input) => {
          if (input.lifecycle === "completed") throw new Error("Synthetic storage failure");
          return append(input);
        });
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        readFolderTurn: (id) => folderTurns.lookup(id),
        now: () => "2026-08-10T14:00:10.000Z" as UtcTimestamp,
      });
      const refused = scheduler.runPass();
      expect(refused.errors).toHaveLength(1);
      expect(refused.claimedRunIds).toEqual([]);
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
      failed.mockRestore();
      expect(scheduler.runPass().claimedRunIds).toHaveLength(1);
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("completed");
      expect(startCount()).toBe(1);
    } finally {
      session.connection.close();
    }
  });

  it("replays a committed terminal status after a failed notification without replaying the provider", async () => {
    const fixture = await persistedWorkRoutine();
    const { session, definition, run, folderTurns, startCount } = fixture;
    const notify = vi.fn(() => {
      throw new Error("Synthetic notification unavailable");
    });
    const first = new AutomationSchedulerService({
      store: session.store,
      projection: session.projection,
      dispatch: { offer: () => undefined },
      readFolderTurn: (id) => folderTurns.lookup(id),
      onRunStatusChanged: notify,
      now: () => "2026-08-10T13:00:30.000Z" as UtcTimestamp,
    });
    try {
      expect(first.runPass().errors).toEqual([]);
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("completed");
      expect(notify).toHaveBeenCalledOnce();
    } finally {
      session.connection.close();
    }
    const restarted = openSession(session.databasePath);
    try {
      const turns = new FolderTurnProjection();
      expect(
        hydrateFolderTurnProjectionFromJournal({
          projection: turns,
          replay: (cursor) =>
            restarted.journal.replayAggregateType({
              ...Schema.decodeUnknownSync(ReplayCursor)({
                afterSequence: cursor.afterSequence,
                limit: cursor.limit,
              }),
              aggregateType: cursor.aggregateType ?? "work-turn",
            }),
        }),
      ).toBe("ok");
      const offers: AutomationRun[] = [];
      const scheduler = new AutomationSchedulerService({
        store: restarted.store,
        projection: restarted.projection,
        dispatch: { offer: (input) => offers.push(input.run) },
        readFolderTurn: (id) => turns.lookup(id),
        onRunStatusChanged: notify,
        now: () => "2026-08-10T14:00:10.000Z" as UtcTimestamp,
      });
      expect(scheduler.runPass().claimedRunIds).toHaveLength(1);
      expect(scheduler.runPass().claimedRunIds).toEqual([]);
      expect(restarted.projection.getRun(run.id)?.lifecycle).toBe("completed");
      expect(
        restarted.projection.listRuns({ automationId: definition.id, limit: 20 }).runs,
      ).toHaveLength(2);
      expect(offers).toHaveLength(1);
      expect(notify).toHaveBeenCalledOnce();
      expect(startCount()).toBe(1);
    } finally {
      restarted.connection.close();
    }
  });

  it("records an interrupted Work failure as interruption", async () => {
    const { session, run, folderTurns } = await persistedWorkRoutine({
      status: "failed",
      failure: { category: "interrupted", message: "Synthetic stopped provider" },
    });
    try {
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        readFolderTurn: (id) => folderTurns.lookup(id),
        now: () => "2026-08-10T13:00:30.000Z" as UtcTimestamp,
      });
      expect(scheduler.runPass().errors).toEqual([]);
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("interrupted");
    } finally {
      session.connection.close();
    }
  });

  it("creates exactly one checkout thread per occurrence and links the dispatch intent", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      schedule: (work) => {
        void work();
      },
    });

    await dispatcher.dispatchNow(definition.id, run.id);
    await dispatcher.dispatchNow(definition.id, run.id);

    expect(code.create).toHaveBeenCalledTimes(1);
    expect(code.launch).toHaveBeenCalledTimes(1);
    const after = session.projection.getRun(run.id);
    expect(after?.lifecycle).toBe("running");
    expect(after?.threadId).toBe(automationThreadIdForOccurrence(String(run.occurrenceKey)));
    expect(after?.dispatchIntent?.threadId).toBe(after?.threadId);
    expect(after?.firstTurnAcceptance?.runtimeReceipt).toBe("code-operation:test");
    session.connection.close();
  });

  it("starts no routine run while the host drains, and starts it once the drain lifts", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    let draining = true;
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      refusesNewRuns: () => draining,
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      schedule: (work) => {
        void work();
      },
    });

    await dispatcher.dispatchNow(definition.id, run.id);
    expect(code.create).not.toHaveBeenCalled();
    // It waits as dispatching with no thread, which the scheduler's lease
    // recovery offers again; nothing failed it.
    expect(session.projection.getRun(run.id)).toMatchObject({ lifecycle: "dispatching" });
    expect(session.projection.getRun(run.id)?.dispatchIntent).toBeUndefined();

    draining = false;
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(code.create).toHaveBeenCalledTimes(1);
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  const observations = ["clean", "missing", "changed", "missing runtime", "orphaned runtime"];
  it.each(observations)("checks Code evidence (%s)", async (evidence) => {
    const started = await startedCheckoutRoutine({ quietWhenNothingToDo: true });
    const { session, definition, run, operationId, code, thread } = started;
    let turn = started.turn;
    reportResult(session, run, "nothing-to-do");
    const settle = vi.fn(() => true);
    const notify = vi.fn();
    let runtimeState: "running" | "completed" | undefined = "running";
    let runtimeActive = true;
    let now = "2026-08-10T13:00:30.000Z" as UtcTimestamp;
    let prompt = "Different retained task";
    const scheduler = new AutomationSchedulerService({
      store: session.store,
      projection: session.projection,
      dispatch: { offer: () => undefined },
      now: () => now,
      settleQuietRun: settle,
      onRunStatusChanged: notify,
      readCheckoutTurn: () => ({ thread, turn, prompt, runtimeState, runtimeActive }),
    });
    scheduler.runPass();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    prompt = definition.taskPrompt;
    scheduler.runPass();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("waiting");
    expect(notify).toHaveBeenCalledOnce();
    expect(settle).not.toHaveBeenCalled();
    turn = {
      ...turn,
      status: "completed",
      ...(evidence === "missing"
        ? {}
        : {
            changedFiles: {
              files: [],
              truncated: evidence === "changed",
              total: evidence === "changed" ? 1 : 0,
            },
          }),
    };
    // A periodic pass sees the final provider message while Code still
    // awaits cleanup. It must leave the completion available to the runtime.
    scheduler.runPass();
    expect(session.projection.activeRun(definition.id)?.id).toBe(run.id);
    expect(notify).toHaveBeenCalledOnce();
    expect(settle).not.toHaveBeenCalled();
    runtimeActive = false;
    // A failed terminal journal append leaves the running row and produces
    // no completion event. Reconciliation must free the slot on its own.
    if (evidence !== "orphaned runtime") {
      runtimeState = evidence === "missing runtime" ? undefined : "completed";
      const threadAlert = vi.fn();
      expect(scheduler.holdThreadCompletion(thread.id, operationId, threadAlert)).toBe(true);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(threadAlert).toHaveBeenCalledTimes(evidence === "clean" ? 0 : 1);
    }
    scheduler.runPass();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("completed");
    expect(session.projection.activeRun(definition.id)).toBeUndefined();
    expect(code.create).toHaveBeenCalledOnce();
    expect(settle).toHaveBeenCalledTimes(evidence === "clean" ? 1 : 0);
    expect(notify).toHaveBeenCalledTimes(evidence === "clean" ? 1 : 2);
    expect(
      hydrateAutomationProjection({ store: session.store, projection: session.projection }),
    ).toBe("ok");
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("completed");
    now = "2026-08-10T14:00:10.000Z" as UtcTimestamp;
    expect(scheduler.runPass().claimedRunIds).toHaveLength(1);
    session.connection.close();
  });

  it("revalidates authority and blocks the definition on stale Project facts", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => ({
        ...matchingFacts(definition),
        project: undefined,
      }),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });

    await dispatcher.dispatchNow(definition.id, run.id);

    expect(code.create).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("failed");
    expect(session.projection.getRun(run.id)?.failure?.reason).toBe("project-mismatch");
    expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("paused");
    expect(session.projection.getDefinition(definition.id)?.blockedReason).toBe("project-mismatch");
    session.connection.close();
  });

  it.each(["unattended", "started by the person"] as const)(
    "fails a due run (%s) with the reason while Octant Harness is off, makes no thread and leaves the automation on",
    async (start) => {
      const session = openSession();
      const definition = codeDefinition();
      const run = claimQueuedRun(session, definition);
      const due = session.projection.getDefinition(definition.id);
      const code = createCodePort();
      const dispatcher = new AutomationDispatchService({
        store: session.store,
        projection: session.projection,
        code: code.port,
        work: unavailableAutomationFolderDispatchPort(),
        capacity: alwaysAdmit(),
        resolveFacts: () => ({
          ...matchingFacts(definition),
          providerRefusal: OCTANT_HARNESS_OFF_MESSAGE,
        }),
        now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      });

      await dispatcher.dispatchNow(
        definition.id,
        run.id,
        start === "unattended" ? undefined : decodeWindowId("00000000-0000-4000-8000-000000000099"),
      );

      expect(code.create).not.toHaveBeenCalled();
      expect(session.projection.getRun(run.id)).toMatchObject({
        lifecycle: "failed",
        failure: { reason: "provider-capability-mismatch", message: OCTANT_HARNESS_OFF_MESSAGE },
      });
      expect(session.projection.getDefinition(definition.id)).toEqual(due);
      expect(due).toMatchObject({ lifecycle: "enabled", nextDueAt: expect.any(String) });
      session.connection.close();
    },
  );

  it("dispatches a routine on Google Antigravity personal sign-in directly now that personal sign-in limits are lifted", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => ({
        ...matchingFacts(definition),
        providerInstance: {
          id: AUTOMATION_TEST_IDS.providerInstance,
          enabled: true,
          driverKind: "antigravity",
        } as never,
      }),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });

    await dispatcher.dispatchNow(definition.id, run.id);

    expect(code.create).toHaveBeenCalledOnce();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    expect(session.projection.getRun(run.id)?.failure).toBeUndefined();
    expect(session.projection.getDefinition(definition.id)?.blockedReason).toBeUndefined();
    expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("enabled");
    session.connection.close();
  });

  it("an Antigravity instance signed in with a Gemini API key may run a routine", async () => {
    for (const configuration of [
      { kind: "antigravity-acp", binaryPath: "/opt/homebrew/bin/agy", authentication: "api-key" },
      {
        kind: "antigravity-acp",
        binaryPath: "/opt/homebrew/bin/agy",
        authentication: "agent-platform",
        googleCloud: { project: "octant-example-1", location: "us-central1" },
      },
    ]) {
      const session = openSession();
      const definition = codeDefinition();
      const run = claimQueuedRun(session, definition);
      const code = createCodePort();
      const dispatcher = new AutomationDispatchService({
        store: session.store,
        projection: session.projection,
        code: code.port,
        work: unavailableAutomationFolderDispatchPort(),
        capacity: alwaysAdmit(),
        resolveFacts: () => ({
          ...matchingFacts(definition),
          providerInstance: {
            id: AUTOMATION_TEST_IDS.providerInstance,
            enabled: true,
            driverKind: "antigravity",
            configuration,
          } as never,
        }),
        now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      });

      await dispatcher.dispatchNow(definition.id, run.id);

      expect(code.create, configuration.authentication).toHaveBeenCalledOnce();
      expect(session.projection.getRun(run.id)?.failure).toBeUndefined();
      session.connection.close();
    }
  });

  it("holds a routine for confirmation when the profile sets prompt-human and launches it once confirmed by a person's window", async () => {
    const promptHumanPolicy = () => ({
      refusesUnattendedRuns: "Confirm before running unattended.",
      routineConfirmation: "prompt-human" as const,
    });
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    const confirmedWindowId = "00000000-0000-4000-8000-000000000099" as never;
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      personalSignInRefusals: promptHumanPolicy,
      resolveFacts: () => ({
        ...matchingFacts(definition),
        providerInstance: {
          id: AUTOMATION_TEST_IDS.providerInstance,
          enabled: true,
          driverKind: "antigravity",
          configuration: {
            kind: "antigravity-acp",
            binaryPath: "/opt/homebrew/bin/agy",
            authentication: "provider-owned",
          },
        } as never,
      }),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });

    await dispatcher.dispatchNow(definition.id, run.id);

    expect(code.create).not.toHaveBeenCalled();
    const held = session.projection.getRun(run.id);
    expect(held?.lifecycle).toBe("awaiting-confirmation");
    expect(held?.threadId).toBeUndefined();

    // Unattended offers while awaiting-confirmation do not launch the run.
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(code.create).not.toHaveBeenCalled();

    // Confirming moves the run to dispatching and dispatches under the confirming window.
    session.store.appendRunStatusChanged({
      automationId: definition.id,
      runId: run.id,
      previousLifecycle: "awaiting-confirmation",
      lifecycle: "dispatching",
      version: (held?.version ?? 1) + 1,
      expectedVersion: held?.version ?? 1,
      updatedAt: "2026-08-10T13:01:00.000Z" as UtcTimestamp,
    });

    await dispatcher.dispatchNow(definition.id, run.id, confirmedWindowId);

    expect(code.create).toHaveBeenCalledOnce();
    expect(code.launch).toHaveBeenCalledWith(
      expect.objectContaining({ scopeId: confirmedWindowId }),
    );
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  it.each([
    { shows: false, unattended: true, scope: "host" },
    { shows: true, unattended: true, scope: "window" },
    { shows: true, unattended: false, scope: "window" },
  ] as const)(
    "launches a run a person started for the $scope when the window shows its Project: $shows, and unattended runs are allowed: $unattended",
    async ({ shows, unattended, scope }) => {
      const session = openSession();
      const definition = codeDefinition();
      const run = claimQueuedRun(session, definition);
      const code = createCodePort();
      const windowId = "00000000-0000-4000-8000-000000000099" as never;
      const dispatcher = new AutomationDispatchService({
        store: session.store,
        projection: session.projection,
        code: code.port,
        work: unavailableAutomationFolderDispatchPort(),
        capacity: alwaysAdmit(),
        confirmedScopeShowsProject: () => shows,
        ...(unattended
          ? {}
          : {
              personalSignInRefusals: () => ({
                refusesUnattendedRuns: "Confirm before running unattended.",
                routineConfirmation: "prompt-human" as const,
              }),
            }),
        resolveFacts: () => matchingFacts(definition),
        now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      });

      await dispatcher.dispatchNow(definition.id, run.id, windowId);

      expect(code.launch).toHaveBeenCalledWith(
        expect.objectContaining({
          scopeId: scope === "window" ? windowId : ROUTINE_HOST_SCOPE_ID,
        }),
      );
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
      session.connection.close();
    },
  );

  it("ends a run on a sign-in that needs the person, before any thread, when the window does not show its Project", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      confirmedScopeShowsProject: () => false,
      personalSignInRefusals: () => ({
        refusesUnattendedRuns: "Confirm before running unattended.",
        routineConfirmation: "prompt-human" as const,
      }),
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });

    await dispatcher.dispatchNow(
      definition.id,
      run.id,
      "00000000-0000-4000-8000-000000000099" as never,
    );

    expect(code.create).not.toHaveBeenCalled();
    expect(code.launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)).toMatchObject({
      lifecycle: "failed",
      failure: { message: expect.stringContaining("Open the Project in this window") },
    });
    // The automation stays on for its next run, and Retry is offered.
    expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("enabled");
    session.connection.close();
  });

  it("retains confirmation across same-process capacity waits and fails closed after a restart", async () => {
    const promptHumanPolicy = () => ({
      refusesUnattendedRuns: "Confirm before running unattended.",
      routineConfirmation: "prompt-human" as const,
    });
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    code.launch.mockResolvedValueOnce({ kind: "waiting-capacity", message: "wait" });
    const confirmedWindowId = "00000000-0000-4000-8000-000000000099" as never;
    const makeDispatcher = (isConfirmedScopeCurrent?: (windowId: unknown) => boolean) =>
      new AutomationDispatchService({
        store: session.store,
        projection: session.projection,
        code: code.port,
        work: unavailableAutomationFolderDispatchPort(),
        capacity: alwaysAdmit(),
        personalSignInRefusals: promptHumanPolicy,
        ...(isConfirmedScopeCurrent === undefined ? {} : { isConfirmedScopeCurrent }),
        resolveFacts: () => ({
          ...matchingFacts(definition),
          providerInstance: {
            id: AUTOMATION_TEST_IDS.providerInstance,
            enabled: true,
            driverKind: "antigravity",
            configuration: {
              kind: "antigravity-acp",
              binaryPath: "/opt/homebrew/bin/agy",
              authentication: "provider-owned",
            },
          } as never,
        }),
        now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      });

    // Same-process re-offer after a capacity wait retains the confirming window and succeeds.
    const sameProcess = makeDispatcher(() => true);
    await sameProcess.dispatchNow(definition.id, run.id, confirmedWindowId);
    expect(session.projection.getRun(run.id)?.dispatchIntent).toBeDefined();
    expect(session.projection.getRun(run.id)?.firstTurnAcceptance).toBeUndefined();

    await sameProcess.dispatchNow(definition.id, run.id);
    expect(code.launch).toHaveBeenCalledTimes(2);
    expect(code.launch).toHaveBeenLastCalledWith(
      expect.objectContaining({ scopeId: confirmedWindowId }),
    );
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();

    // A fresh dispatcher (simulating a host restart) has no in-memory confirmation and fails closed.
    const restartedSession = openSession();
    const restartedDef = codeDefinition();
    const restartedRun = claimQueuedRun(restartedSession, restartedDef);
    const restartedCode = createCodePort();
    restartedCode.launch.mockResolvedValueOnce({ kind: "waiting-capacity", message: "wait" });
    const beforeRestart = new AutomationDispatchService({
      store: restartedSession.store,
      projection: restartedSession.projection,
      code: restartedCode.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      personalSignInRefusals: promptHumanPolicy,
      resolveFacts: () => ({
        ...matchingFacts(restartedDef),
        providerInstance: {
          id: AUTOMATION_TEST_IDS.providerInstance,
          enabled: true,
          driverKind: "antigravity",
          configuration: {
            kind: "antigravity-acp",
            binaryPath: "/opt/homebrew/bin/agy",
            authentication: "provider-owned",
          },
        } as never,
      }),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });
    await beforeRestart.dispatchNow(restartedDef.id, restartedRun.id, confirmedWindowId);
    expect(restartedSession.projection.getRun(restartedRun.id)?.dispatchIntent).toBeDefined();

    const afterRestart = new AutomationDispatchService({
      store: restartedSession.store,
      projection: restartedSession.projection,
      code: restartedCode.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      personalSignInRefusals: promptHumanPolicy,
      resolveFacts: () => ({
        ...matchingFacts(restartedDef),
        providerInstance: {
          id: AUTOMATION_TEST_IDS.providerInstance,
          enabled: true,
          driverKind: "antigravity",
          configuration: {
            kind: "antigravity-acp",
            binaryPath: "/opt/homebrew/bin/agy",
            authentication: "provider-owned",
          },
        } as never,
      }),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });
    await afterRestart.dispatchNow(restartedDef.id, restartedRun.id);
    expect(restartedCode.launch).toHaveBeenCalledTimes(1);
    expect(restartedSession.projection.getRun(restartedRun.id)?.lifecycle).toBe("failed");
    expect(restartedSession.projection.getRun(restartedRun.id)?.failure?.reason).toBe(
      "provider-capability-mismatch",
    );
    restartedSession.connection.close();
  });

  it("retains confirmation across a busy follow-up wait until the thread is free, and re-prompts if the window is revoked", async () => {
    const promptHumanPolicy = () => ({
      refusesUnattendedRuns: "Confirm before running unattended.",
      routineConfirmation: "prompt-human" as const,
    });
    const originThreadId = "00000000-0000-4000-8000-000000000077" as never;
    const confirmedWindowId = "00000000-0000-4000-8000-000000000099" as never;
    const makeFollowUp = () =>
      codeDefinition({
        trigger: { kind: "once", scheduledAt: "2026-08-10T13:00:00.000Z" } as never,
        nextDueAt: "2026-08-10T13:00:00.000Z" as never,
        missedRunPolicy: "run-once",
        targetPolicy: "same-thread",
        originThreadId,
      });

    const session = openSession();
    const definition = makeFollowUp();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    let busy = true;
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      personalSignInRefusals: promptHumanPolicy,
      isConfirmedScopeCurrent: () => true,
      readFollowUpThread: () => ({
        kind: "present",
        projectId: String(definition.projectId),
        archived: false,
        done: false,
        busy,
        providerInstanceId: String(definition.executionProfile.providerInstanceId),
        modelId: String(definition.executionProfile.modelId),
        executionPolicy: "approval-gated",
      }),
      resolveFacts: () => ({
        ...matchingFacts(definition),
        providerInstance: {
          id: AUTOMATION_TEST_IDS.providerInstance,
          enabled: true,
          driverKind: "antigravity",
          configuration: {
            kind: "antigravity-acp",
            binaryPath: "/opt/homebrew/bin/agy",
            authentication: "provider-owned",
          },
        } as never,
      }),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });

    // Confirmed while the thread is busy: stays dispatching without falling back to awaiting-confirmation.
    await dispatcher.dispatchNow(definition.id, run.id, confirmedWindowId);
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");
    expect(session.projection.getRun(run.id)?.dispatchIntent).toBeUndefined();

    // Scheduler re-offer while still busy keeps waiting in dispatching (no re-prompt).
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");

    // Once the thread finishes its turn, the next scheduler offer launches under the confirmed window.
    busy = false;
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(code.launch).toHaveBeenCalledWith(
      expect.objectContaining({ scopeId: confirmedWindowId }),
    );
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();

    // Confirming scope revocation returns a waiting run to awaiting-confirmation instead of launching.
    const revokedSession = openSession();
    const revokedDef = makeFollowUp();
    const revokedRun = claimQueuedRun(revokedSession, revokedDef);
    const revokedCode = createCodePort();
    let revokedBusy = true;
    let scopeCurrent = true;
    const revokedDispatcher = new AutomationDispatchService({
      store: revokedSession.store,
      projection: revokedSession.projection,
      code: revokedCode.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      personalSignInRefusals: promptHumanPolicy,
      isConfirmedScopeCurrent: () => scopeCurrent,
      readFollowUpThread: () => ({
        kind: "present",
        projectId: String(revokedDef.projectId),
        archived: false,
        done: false,
        busy: revokedBusy,
        providerInstanceId: String(revokedDef.executionProfile.providerInstanceId),
        modelId: String(revokedDef.executionProfile.modelId),
        executionPolicy: "approval-gated",
      }),
      resolveFacts: () => ({
        ...matchingFacts(revokedDef),
        providerInstance: {
          id: AUTOMATION_TEST_IDS.providerInstance,
          enabled: true,
          driverKind: "antigravity",
          configuration: {
            kind: "antigravity-acp",
            binaryPath: "/opt/homebrew/bin/agy",
            authentication: "provider-owned",
          },
        } as never,
      }),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });
    await revokedDispatcher.dispatchNow(revokedDef.id, revokedRun.id, confirmedWindowId);
    scopeCurrent = false;
    revokedBusy = false;
    await revokedDispatcher.dispatchNow(revokedDef.id, revokedRun.id);
    expect(revokedSession.projection.getRun(revokedRun.id)?.lifecycle).toBe(
      "awaiting-confirmation",
    );
    expect(revokedCode.launch).not.toHaveBeenCalled();
    revokedSession.connection.close();
  });

  it("capability-gates Work when the first-turn runtime port is unavailable", async () => {
    const session = openSession();
    const definition = workDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    const work: AutomationFolderDispatchPort = unavailableAutomationFolderDispatchPort(
      "Work first-turn runtime is unavailable for this test.",
    );
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work,
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });

    await dispatcher.dispatchNow(definition.id, run.id);

    expect(code.create).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("failed");
    expect(session.projection.getRun(run.id)?.failure?.reason).toBe("unsupported-mode");
    expect(session.projection.getDefinition(definition.id)?.blockedReason).toBe("unsupported-mode");
    session.connection.close();
  });

  it("dispatches a Work run end-to-end through an available work port", async () => {
    const session = openSession();
    const definition = workDefinition();
    const run = claimQueuedRun(session, definition);
    const create = vi.fn(async (input: { readonly threadId: string }) => ({
      kind: "created" as const,
      threadId: input.threadId as never,
      createdAt: "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    }));
    const launch = vi.fn(async () => ({
      kind: "accepted" as const,
      runtimeReceipt: "work-turn:test",
      acceptedAt: "2026-08-10T13:00:30.000Z" as UtcTimestamp,
    }));
    const work: AutomationFolderDispatchPort = {
      available: true,
      unavailableReason: undefined,
      createThread: create,
      startOrRecoverFirstTurn: launch,
    };
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: createCodePort().port,
      work,
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      schedule: (work) => {
        void work();
      },
    });

    await dispatcher.dispatchNow(definition.id, run.id);

    expect(create).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenCalledTimes(1);
    const after = session.projection.getRun(run.id);
    expect(after?.lifecycle).toBe("running");
    expect(after?.threadId).toBe(automationThreadIdForOccurrence(String(run.occurrenceKey)));
    expect(after?.firstTurnAcceptance?.runtimeReceipt).toBe("work-turn:test");
    session.connection.close();
  });

  it("dispatches a Chat run through the Chat port, and refuses it when none is wired", async () => {
    const session = openSession();
    const definition = chatDefinition();
    const run = claimQueuedRun(session, definition);
    const create = vi.fn(async (input: { readonly threadId: string }) => ({
      kind: "created" as const,
      threadId: input.threadId as never,
      createdAt: "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    }));
    const launch = vi.fn(async () => ({
      kind: "accepted" as const,
      runtimeReceipt: "chat-turn:test",
      acceptedAt: "2026-08-10T13:00:30.000Z" as UtcTimestamp,
    }));
    const common = {
      store: session.store,
      projection: session.projection,
      code: createCodePort().port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    };

    await new AutomationDispatchService(common).dispatchNow(definition.id, run.id);
    expect(session.projection.getRun(run.id)?.failure?.reason).toBe("unsupported-mode");

    const second = openSession();
    const secondRun = claimQueuedRun(second, definition);
    await new AutomationDispatchService({
      ...common,
      store: second.store,
      projection: second.projection,
      chat: { createThread: create, startOrRecoverFirstTurn: launch },
    }).dispatchNow(definition.id, secondRun.id);

    expect(create).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenCalledTimes(1);
    const after = second.projection.getRun(secondRun.id);
    expect(after?.lifecycle).toBe("running");
    expect(after?.threadId).toBe(automationThreadIdForOccurrence(String(secondRun.occurrenceKey)));
    expect(after?.firstTurnAcceptance?.runtimeReceipt).toBe("chat-turn:test");
    session.connection.close();
    second.connection.close();
  });

  it.each([
    ["completed", "completed"],
    ["failed", "failed"],
    ["cancelled", "interrupted"],
    ["interrupted", "interrupted"],
  ] as const)(
    "finishes a Chat run once the routine's own Chat turn settles as %s, recording %s",
    async (outcome, lifecycle) => {
      const { session, definition, run, thread } = await startedTextRoutine();
      const attemptsOf = (outcomes: ReadonlyArray<FolderlessAttemptOutcome>) =>
        outcomes.map((entry, index) => ({ id: `attempt-${String(index)}`, outcome: entry }));
      // A turn the person sent into the thread is not the routine's turn.
      const personTurn = {
        id: "person-turn",
        threadId: thread.id,
        submissionId: decodeFolderlessSubmissionId("ab000000-0000-4000-8000-0000000000f1"),
        attempts: attemptsOf(["completed"]),
      };
      const routineTurn = (...outcomes: ReadonlyArray<FolderlessAttemptOutcome>) => ({
        id: "routine-turn",
        threadId: thread.id,
        submissionId: automationFolderlessSubmissionId(run),
        attempts: attemptsOf(outcomes),
      });
      let turns = [personTurn];
      const scheduler = new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        now: () => "2026-08-10T13:00:40.000Z" as UtcTimestamp,
        readThreadWithoutFolder: (id) =>
          String(id) === String(thread.id) ? { thread, turns } : undefined,
      });
      scheduler.runPass();
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
      turns = [routineTurn("streaming"), personTurn];
      scheduler.runPass();
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
      turns = [routineTurn("waiting"), personTurn];
      scheduler.runPass();
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("waiting");
      turns = [routineTurn("failed", outcome), personTurn];
      scheduler.runPass();
      expect(session.projection.getRun(run.id)?.lifecycle).toBe(lifecycle);
      expect(session.projection.activeRun(definition.id)).toBeUndefined();
      expect(
        hydrateAutomationProjection({ store: session.store, projection: session.projection }),
      ).toBe("ok");
      expect(session.projection.getRun(run.id)?.lifecycle).toBe(lifecycle);
      session.connection.close();
    },
  );

  it("leaves a Chat run's provider capacity to the ordinary folderless turn path", async () => {
    const session = openSession();
    const definition = chatDefinition();
    const run = claimQueuedRun(session, definition);
    const admit = vi.fn(() => ({ kind: "waiting" as const, message: "full" }));
    const launch = vi.fn(async () => ({
      kind: "accepted" as const,
      runtimeReceipt: "chat-turn:test",
      acceptedAt: "2026-08-10T13:00:30.000Z" as UtcTimestamp,
    }));

    await new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: createCodePort().port,
      work: unavailableAutomationFolderDispatchPort(),
      chat: {
        createThread: async (input) => ({
          kind: "created",
          threadId: input.threadId as never,
          createdAt: "2026-08-10T13:00:20.000Z" as UtcTimestamp,
        }),
        startOrRecoverFirstTurn: launch,
      },
      capacity: { admit },
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    }).dispatchNow(definition.id, run.id);

    expect(admit).not.toHaveBeenCalled();
    expect(launch).toHaveBeenCalledTimes(1);
    session.connection.close();
  });

  it("runs a due routine with no window open, acting as the host for Code and Work", async () => {
    // The dispatcher is given no window or window registry at all: a routine's
    // thread and first turn are the host's, so nothing about which windows are
    // open can stop the run or lend it an identity.
    for (const definition of [codeDefinition(), workDefinition()]) {
      const session = openSession();
      const run = claimQueuedRun(session, definition);
      const code = createCodePort();
      const workCreate = vi.fn(async (input: { readonly threadId: string }) => ({
        kind: "created" as const,
        threadId: input.threadId as never,
        createdAt: "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      }));
      const workLaunch = vi.fn(async () => ({
        kind: "accepted" as const,
        runtimeReceipt: "work-turn:test",
        acceptedAt: "2026-08-10T13:00:30.000Z" as UtcTimestamp,
      }));
      const dispatcher = new AutomationDispatchService({
        store: session.store,
        projection: session.projection,
        code: code.port,
        work: {
          available: true,
          unavailableReason: undefined,
          createThread: workCreate,
          startOrRecoverFirstTurn: workLaunch,
        },
        capacity: alwaysAdmit(),
        resolveFacts: () => matchingFacts(definition),
        now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      });

      await dispatcher.dispatchNow(definition.id, run.id);

      expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
      const [create, launch] =
        definition.mode === "code" ? [code.create, code.launch] : [workCreate, workLaunch];
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ scopeId: ROUTINE_HOST_SCOPE_ID }),
      );
      expect(launch).toHaveBeenCalledWith(
        expect.objectContaining({ scopeId: ROUTINE_HOST_SCOPE_ID }),
      );
      session.connection.close();
    }
  });

  it("holds a routine run that already has its thread while the host drains, then starts it", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    let capacity: "waiting" | "admit" = "waiting";
    let draining = false;
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: {
        admit: (input) =>
          capacity === "waiting"
            ? { kind: "waiting", message: "Provider capacity exhausted." }
            : alwaysAdmit().admit(input),
      },
      refusesNewRuns: () => draining,
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(session.projection.getRun(run.id)?.dispatchIntent).toBeDefined();

    capacity = "admit";
    draining = true;
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(code.launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");

    draining = false;
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(code.launch).toHaveBeenCalledTimes(1);
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  it("waits on provider capacity without accepting a first turn", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: {
        admit: () => ({ kind: "waiting", message: "Provider capacity exhausted." }),
      },
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });

    await dispatcher.dispatchNow(definition.id, run.id);

    expect(code.create).toHaveBeenCalledTimes(1);
    expect(code.launch).not.toHaveBeenCalled();
    const after = session.projection.getRun(run.id);
    expect(after?.lifecycle).toBe("dispatching");
    expect(after?.dispatchIntent).toBeDefined();
    expect(after?.firstTurnAcceptance).toBeUndefined();
    session.connection.close();
  });

  it("releases admitted capacity when persisting the launch claim throws", async () => {
    const session = openSession();
    try {
      const definition = codeDefinition();
      const run = claimQueuedRun(session, definition);
      const code = createCodePort();
      const release = vi.fn();
      vi.spyOn(session.store, "appendFirstTurnRuntimeClaimed").mockImplementationOnce(() => {
        throw new Error("Synthetic journal persistence error");
      });
      const dispatcher = new AutomationDispatchService({
        store: session.store,
        projection: session.projection,
        code: code.port,
        work: unavailableAutomationFolderDispatchPort(),
        capacity: {
          admit: () => ({ kind: "admitted", release }),
        },
        resolveFacts: () => matchingFacts(definition),
        now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      });

      await expect(dispatcher.dispatchNow(definition.id, run.id)).rejects.toThrow(
        "Synthetic journal persistence error",
      );

      expect(release).toHaveBeenCalledTimes(1);
      expect(code.launch).not.toHaveBeenCalled();
    } finally {
      session.connection.close();
    }
  });

  it("is idempotent across restart for the same occurrence thread receipt", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });
    await dispatcher.dispatchNow(definition.id, run.id);

    const rebuilt = new AutomationProjection();
    const hydrate = await import("./automationProjection").then((module) =>
      module.hydrateAutomationProjection({ store: session.store, projection: rebuilt }),
    );
    expect(hydrate).toBe("ok");
    code.create.mockClear();
    code.launch.mockClear();
    const restarted = new AutomationDispatchService({
      store: session.store,
      projection: rebuilt,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:05:00.000Z" as UtcTimestamp,
    });
    await restarted.dispatchNow(definition.id, run.id);
    expect(code.create).not.toHaveBeenCalled();
    expect(code.launch).not.toHaveBeenCalled();
    expect(rebuilt.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  it("does not launch after a cancellation tombstone", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const currentDefinition = session.projection.getDefinition(definition.id);
    if (currentDefinition === undefined) throw new Error("expected definition");
    const commands = new AutomationCommandService({
      store: session.store,
      projection: session.projection,
      hostId: "local",
      clock: () => "2026-08-10T13:00:15.000Z",
    });
    // Move to dispatching with a thread receipt, then cancel before acceptance.
    session.store.appendRunStatusChanged({
      automationId: definition.id,
      runId: run.id,
      previousLifecycle: "queued",
      lifecycle: "dispatching",
      version: 2,
      expectedVersion: 1,
      updatedAt: "2026-08-10T13:00:12.000Z" as never,
    });
    const threadId = automationThreadIdForOccurrence(String(run.occurrenceKey));
    session.store.appendDispatchIntentRecorded({
      automationId: definition.id,
      runId: run.id,
      intent: {
        firstTurnRequestId: run.firstTurnRequestId,
        threadId,
        authoritySnapshot: run.authoritySnapshot,
        promptDigest: "a".repeat(64) as never,
        recordedAt: "2026-08-10T13:00:13.000Z" as never,
      },
      expectedVersion: 2,
    });
    const cancelled = commands.execute({
      kind: "cancel-current-automation-run",
      automationId: definition.id,
      expectedVersion: currentDefinition.version,
      principal: automationLocalWindowPrincipal(),
      origin: { kind: "interactive" },
      runId: run.id,
      expectedRunVersion: 3,
      cancelRunRequestId: AUTOMATION_TEST_IDS.cancelRequest,
    } as never);
    expect(cancelled.kind).toBe("automation-run-cancelled");

    const code = createCodePort();
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(code.launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("cancelled");
    session.connection.close();
  });

  it("rejects automation-origin mutations of automations", () => {
    expect(
      isAutomationMutationAllowed({
        kind: "automation-run",
        automationId: AUTOMATION_TEST_IDS.automation as never,
        runId: AUTOMATION_TEST_IDS.run as never,
        occurrenceKey: "occurrence" as never,
      }),
    ).toBe(false);
    const session = openSession();
    const definition = codeDefinition();
    session.store.appendDefinitionCreated({ automation: definition });
    const commands = new AutomationCommandService({
      store: session.store,
      projection: session.projection,
      hostId: "local",
      clock: () => "2026-08-10T13:00:00.000Z",
    });
    const result = commands.execute({
      kind: "pause-automation",
      automationId: definition.id,
      expectedVersion: definition.version,
      principal: automationLocalWindowPrincipal(),
      origin: {
        kind: "automation-run",
        automationId: definition.id,
        runId: AUTOMATION_TEST_IDS.run,
        occurrenceKey: "occurrence",
      },
    } as never);
    expect(result).toMatchObject({
      kind: "automation-command-failed",
      reason: "unauthorized",
    });
    session.connection.close();
  });

  it("re-offers post-intent launch recovery after an expired claim lease", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const offers: Array<{ readonly run: AutomationRun }> = [];
    const scheduler = new AutomationSchedulerService({
      store: session.store,
      projection: session.projection,
      dispatch: { offer: (offer) => offers.push(offer) },
      now: () => "2026-08-10T13:00:10.000Z" as UtcTimestamp,
      config: { leaseDurationMs: 60_000 },
    });
    session.store.appendRunStatusChanged({
      automationId: definition.id,
      runId: run.id,
      previousLifecycle: "queued",
      lifecycle: "dispatching",
      version: 2,
      expectedVersion: 1,
      updatedAt: "2026-08-10T13:00:12.000Z" as never,
    });
    const threadId = automationThreadIdForOccurrence(String(run.occurrenceKey));
    session.store.appendDispatchIntentRecorded({
      automationId: definition.id,
      runId: run.id,
      intent: {
        firstTurnRequestId: run.firstTurnRequestId,
        threadId,
        authoritySnapshot: run.authoritySnapshot,
        promptDigest: "b".repeat(64) as never,
        recordedAt: "2026-08-10T13:00:13.000Z" as never,
      },
      expectedVersion: 2,
    });
    session.store.appendFirstTurnRuntimeClaimed({
      automationId: definition.id,
      runId: run.id,
      claim: {
        firstTurnRequestId: run.firstTurnRequestId,
        generation: 1 as never,
        claimedAt: "2026-08-10T13:00:14.000Z" as never,
        leaseExpiresAt: "2026-08-10T13:01:14.000Z" as never,
      },
      expectedVersion: 3,
    });

    const early = new AutomationSchedulerService({
      store: session.store,
      projection: session.projection,
      dispatch: { offer: (offer) => offers.push(offer) },
      now: () => "2026-08-10T13:00:30.000Z" as UtcTimestamp,
      config: { leaseDurationMs: 60_000 },
    });
    early.runPass();
    expect(offers).toHaveLength(0);

    const late = new AutomationSchedulerService({
      store: session.store,
      projection: session.projection,
      dispatch: { offer: (offer) => offers.push(offer) },
      now: () => "2026-08-10T13:02:00.000Z" as UtcTimestamp,
      config: { leaseDurationMs: 60_000 },
    });
    late.runPass();
    expect(offers.map((offer) => offer.run.id)).toEqual([run.id]);
    void scheduler;
    void deriveAutomationOccurrenceKey;
    void automationRunIdForOccurrence;
    void automationRunForDefinition;
    session.connection.close();
  });
});

describe("a routine run that waits for provider capacity", () => {
  const AT = "2026-08-10T13:00:20.000Z" as UtcTimestamp;

  const LEASE_MS = 300_000;

  /** The host's own capacity scheduler, with request slots on the routine's provider. */
  function providerWithSlots(
    slots: number,
    options: { readonly requests?: number; readonly nowMs?: () => number } = {},
  ) {
    const capacity = makeProviderCapacityScheduler({
      now: () => Date.parse(AT),
      random: () => 0,
      maxRetryJitterMs: 0,
      ambiguousReservationTtlMs: 60_000,
    });
    capacity.updateProviderFacts({
      limits: {
        providerInstanceId: AUTOMATION_TEST_IDS.providerInstance as never,
        scope: "provider-instance",
        requests: {
          status: "available",
          limit: options.requests ?? 1_000,
          remaining: options.requests ?? 1_000,
        },
        tokens: { status: "available", limit: 1_000_000, remaining: 1_000_000 },
        concurrency: { status: "available", limit: slots, remaining: slots },
        retry: { status: "inactive" },
        quota: "available",
        source: "runtime-reported",
        confidence: "high",
        updatedAt: AT,
      } as never,
      enforcement: { kind: "observable-api", maxObservableConcurrency: slots },
    });
    /** Takes the slot as a thread turn would; undefined when the provider is full. */
    const occupy = (): (() => void) | undefined => {
      const reservationId = nextUuid() as never;
      const submission = capacity.submit({
        reservationId,
        subject: { aggregateType: "thread.text", aggregateId: nextUuid() } as never,
        providerInstanceId: AUTOMATION_TEST_IDS.providerInstance as never,
        modelId: "approved-model" as never,
        estimatedTokens: 0,
        requests: 1,
        origin: "thread",
      });
      if (submission.status !== "dispatched") {
        capacity.recordTerminal({ reservationId, outcome: "cancelled" });
        return undefined;
      }
      capacity.markRunning(reservationId);
      return () => {
        capacity.recordTerminal({ reservationId, outcome: "completed" });
      };
    };
    const slotIsFree = (): boolean => {
      const end = occupy();
      end?.();
      return end !== undefined;
    };
    const wake = vi.fn();
    return {
      admission: createAutomationCapacityAdmission({
        scheduler: capacity,
        newReservationId: nextUuid,
        now: options.nowMs ?? (() => Date.parse(AT)),
        launchLeaseMs: LEASE_MS,
        wake,
      }),
      occupy,
      slotIsFree,
      wake,
    };
  }

  /** A routine scheduler and dispatcher driven pass by pass, each pass settled before the next. */
  function host(
    session: Session,
    definition: AutomationThreadDefinition,
    capacity: AutomationCapacityAdmissionPort,
    ports: {
      readonly code?: AutomationCheckoutDispatchPort;
      readonly work?: AutomationFolderDispatchPort;
      readonly resolveFacts?: () => ReturnType<typeof matchingFacts>;
      readonly clock?: () => UtcTimestamp;
    },
  ) {
    const now = ports.clock ?? (() => AT);
    const pending: Array<Promise<void>> = [];
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: ports.code ?? createCodePort().port,
      work: ports.work ?? unavailableAutomationFolderDispatchPort(),
      capacity,
      resolveFacts: ports.resolveFacts ?? (() => matchingFacts(definition)),
      now,
      schedule: (work) => {
        pending.push(work());
      },
    });
    const scheduler = new AutomationSchedulerService({
      store: session.store,
      projection: session.projection,
      dispatch: dispatcher,
      now,
    });
    return {
      pass: async () => {
        scheduler.runPass();
        while (pending.length > 0) await Promise.all(pending.splice(0));
      },
    };
  }

  function workPort() {
    const create = vi.fn(async (input: { readonly threadId: string }) => ({
      kind: "created" as const,
      threadId: input.threadId as never,
      createdAt: AT,
    }));
    const launch = vi.fn(async () => ({
      kind: "accepted" as const,
      runtimeReceipt: "work-turn:test",
      acceptedAt: AT,
    }));
    const port: AutomationFolderDispatchPort = {
      available: true,
      unavailableReason: undefined,
      createThread: create,
      startOrRecoverFirstTurn: launch,
    };
    return { port, create, launch };
  }

  it.each(["code", "work"] as const)(
    "starts a %s run once the provider it found full frees a slot, without a restart",
    async (mode) => {
      const session = openSession();
      const definition = mode === "code" ? codeDefinition() : workDefinition();
      const run = claimQueuedRun(session, definition);
      const provider = providerWithSlots(1);
      const code = createCodePort();
      const work = workPort();
      const launch = mode === "code" ? code.launch : work.launch;
      const routines = host(session, definition, provider.admission, {
        code: code.port,
        work: work.port,
      });
      const endTurn = provider.occupy();

      // Still full on the next pass, when the run asks again.
      await routines.pass();
      await routines.pass();
      expect(launch).not.toHaveBeenCalled();
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");
      expect(session.projection.getRun(run.id)?.dispatchIntent).toBeDefined();

      endTurn?.();
      // The waiting run left nothing queued that could take the freed slot.
      expect(provider.slotIsFree()).toBe(true);

      await routines.pass();
      expect(launch).toHaveBeenCalledOnce();
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
      // Its admission ended with its launch.
      expect(provider.slotIsFree()).toBe(true);
      session.connection.close();
    },
  );

  it("gives one run one admission at a time, and a fresh one after it is returned", () => {
    const provider = providerWithSlots(2);
    const ask = () =>
      provider.admission.admit({
        reservationId: "ab000000-0000-4000-8000-0000000000f1",
        providerInstanceId: AUTOMATION_TEST_IDS.providerInstance,
        modelId: "approved-model",
        subjectThreadId: "ab000000-0000-4000-8000-0000000000f2",
      });

    const first = ask();
    expect(first.kind).toBe("admitted");
    expect(ask().kind).toBe("waiting");
    if (first.kind === "admitted") first.release({ reachedProvider: true });
    const again = ask();
    expect(again.kind).toBe("admitted");
    if (again.kind === "admitted") again.release({ reachedProvider: true });
    // Two thread turns still fit: nothing the run asked for is held.
    const turns = [provider.occupy(), provider.occupy()];
    expect(turns.every((end) => end !== undefined)).toBe(true);
  });

  const askAs = (admission: AutomationCapacityAdmissionPort) =>
    admission.admit({
      reservationId: "ab000000-0000-4000-8000-0000000000f1",
      providerInstanceId: AUTOMATION_TEST_IDS.providerInstance,
      modelId: "approved-model",
      subjectThreadId: "ab000000-0000-4000-8000-0000000000f2",
    });

  it("gives up an admission whose launch never settled once the launch lease has passed", () => {
    let nowMs = Date.parse(AT);
    const provider = providerWithSlots(1, { nowMs: () => nowMs });
    const hung = askAs(provider.admission);
    expect(hung.kind).toBe("admitted");
    nowMs += LEASE_MS - 1;
    expect(askAs(provider.admission).kind).toBe("waiting");

    nowMs += 1;
    const fresh = askAs(provider.admission);
    expect(fresh.kind).toBe("admitted");
    // The launch that never settled returning late does not free the fresh one.
    if (hung.kind === "admitted") hung.release({ reachedProvider: true });
    expect(provider.occupy()).toBeUndefined();
    if (fresh.kind === "admitted") fresh.release({ reachedProvider: true });
    expect(provider.slotIsFree()).toBe(true);
  });

  it("frees the slot of a launch that never settled once the lease has passed, even if its run never asks again", () => {
    let nowMs = Date.parse(AT);
    const provider = providerWithSlots(1, { nowMs: () => nowMs });
    expect(askAs(provider.admission).kind).toBe("admitted");
    nowMs += LEASE_MS;

    const other = provider.admission.admit({
      reservationId: "ab000000-0000-4000-8000-0000000000f3",
      providerInstanceId: AUTOMATION_TEST_IDS.providerInstance,
      modelId: "approved-model",
      subjectThreadId: "ab000000-0000-4000-8000-0000000000f4",
    });

    expect(other.kind).toBe("admitted");
  });

  it("asks for a pass when a slot frees on a provider a run waits for, and only then", () => {
    const provider = providerWithSlots(1);
    const endFirst = provider.occupy();
    expect(askAs(provider.admission).kind).toBe("waiting");

    endFirst?.();
    expect(provider.wake).toHaveBeenCalledOnce();
    // Nobody waits any more until the run asks again.
    provider.occupy()?.();
    expect(provider.wake).toHaveBeenCalledOnce();
  });

  it("spends none of the provider's requests when the folder turn path answers that it is full", async () => {
    const session = openSession();
    const definition = workDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1, { requests: 1 });
    const work = workPort();
    work.launch.mockResolvedValueOnce({
      kind: "waiting-capacity",
      message: "Provider capacity is unavailable.",
    } as never);
    const routines = host(session, definition, provider.admission, { work: work.port });

    await routines.pass();

    expect(work.launch).toHaveBeenCalledOnce();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");
    // The provider's one request is still there for a person's turn.
    expect(provider.occupy()).toBeDefined();
    session.connection.close();
  });

  /** A clock the test moves forward past the launch claim's lease. */
  function movableClock() {
    let nowMs = Date.parse(AT);
    return {
      now: () => new Date(nowMs).toISOString() as UtcTimestamp,
      passLease: () => {
        nowMs += LEASE_MS + 1_000;
      },
    };
  }

  it("keeps a run whose dispatch throws once to be offered again, and it starts on the next pass", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1);
    const code = createCodePort();
    let unreadablePasses = 0;
    const routines = host(session, definition, provider.admission, {
      code: code.port,
      resolveFacts: () => {
        if (unreadablePasses > 0) {
          unreadablePasses -= 1;
          throw new Error("Project facts are unreadable.");
        }
        return matchingFacts(definition);
      },
    });
    const endTurn = provider.occupy();
    await routines.pass();
    expect(session.projection.getRun(run.id)?.dispatchIntent).toBeDefined();

    unreadablePasses = 2;
    await expect(routines.pass()).resolves.toBeUndefined();
    await expect(routines.pass()).resolves.toBeUndefined();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");
    endTurn?.();
    await routines.pass();

    expect(code.launch).toHaveBeenCalledOnce();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  it("offers a queued run again after its first journal write throws once, and it starts", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1);
    const code = createCodePort();
    vi.spyOn(session.store, "appendRunStatusChanged").mockImplementationOnce(() => {
      throw new Error("The database is busy.");
    });
    const routines = host(session, definition, provider.admission, { code: code.port });

    await expect(routines.pass()).resolves.toBeUndefined();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("queued");
    await routines.pass();

    expect(code.launch).toHaveBeenCalledOnce();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  it("fails a run with the cause once its dispatch has thrown on three passes in a row", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1);
    const code = createCodePort();
    let factsReadable = true;
    const routines = host(session, definition, provider.admission, {
      code: code.port,
      resolveFacts: () => {
        if (!factsReadable) throw new Error("Project facts are unreadable.");
        return matchingFacts(definition);
      },
    });
    provider.occupy();
    await routines.pass();

    factsReadable = false;
    await routines.pass();
    await routines.pass();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");
    await expect(routines.pass()).resolves.toBeUndefined();

    const failed = session.projection.getRun(run.id);
    expect(failed?.lifecycle).toBe("failed");
    expect(failed?.failure?.reason).toBe("dispatch-failed");
    expect(failed?.failure?.message).toContain("Project facts are unreadable.");
    expect(code.launch).not.toHaveBeenCalled();
    session.connection.close();
  });

  it("fails a run whose launch keeps throwing before sending anything, though each throw was under its own live claim", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1);
    const code = createCodePort();
    code.launch.mockRejectedValue(new Error("The checkout could not be resolved."));
    const clock = movableClock();
    const routines = host(session, definition, provider.admission, {
      code: code.port,
      clock: clock.now,
    });

    await expect(routines.pass()).resolves.toBeUndefined();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");
    // Nothing was sent, so the slot is free while the run waits out its claim.
    expect(provider.slotIsFree()).toBe(true);
    clock.passLease();
    await routines.pass();
    clock.passLease();
    await routines.pass();

    const failed = session.projection.getRun(run.id);
    expect(code.launch).toHaveBeenCalledTimes(3);
    expect(failed?.lifecycle).toBe("failed");
    expect(failed?.failure?.reason).toBe("dispatch-failed");
    expect(failed?.failure?.message).toContain("The checkout could not be resolved.");
    session.connection.close();
  });

  it("never fails a run whose launch returned, even when recording it throws after the lease has passed", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1);
    const clock = movableClock();
    const code = createCodePort();
    code.launch.mockImplementation(async () => {
      clock.passLease();
      return { kind: "accepted", runtimeReceipt: "code-operation:test", acceptedAt: AT };
    });
    const accepted = vi.spyOn(session.store, "appendFirstTurnAccepted");
    accepted.mockImplementation(() => {
      throw new Error("The journal could not be written.");
    });
    const routines = host(session, definition, provider.admission, {
      code: code.port,
      clock: clock.now,
    });

    for (let pass = 0; pass < 4; pass += 1) {
      await expect(routines.pass()).resolves.toBeUndefined();
    }

    expect(code.launch.mock.calls.length).toBeGreaterThan(2);
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");
    expect(session.projection.getRun(run.id)?.failure).toBeUndefined();
    session.connection.close();
  });

  it("spends none of the provider's requests when the port refuses before sending", async () => {
    const session = openSession();
    const definition = workDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1, { requests: 1 });
    const work = workPort();
    work.launch.mockResolvedValueOnce({
      kind: "failed",
      reason: "provider-launch-failed",
      message: "The observed file context could not be recorded. No task was sent.",
      sentNothing: true,
    } as never);
    const routines = host(session, definition, provider.admission, { work: work.port });

    await routines.pass();

    expect(session.projection.getRun(run.id)?.lifecycle).toBe("failed");
    expect(provider.occupy()).toBeDefined();
    session.connection.close();
  });

  it("starts at once when the provider has a free slot, and holds nothing afterwards", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1);
    const code = createCodePort();
    const routines = host(session, definition, provider.admission, { code: code.port });

    await routines.pass();

    expect(code.launch).toHaveBeenCalledOnce();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    expect(provider.slotIsFree()).toBe(true);
    session.connection.close();
  });

  it("holds no slot while it waits and releases it when its launch fails", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1);
    const code = createCodePort();
    code.launch.mockResolvedValueOnce({
      kind: "failed",
      reason: "provider-launch-failed",
      message: "The provider refused the turn.",
    });
    const routines = host(session, definition, provider.admission, { code: code.port });
    const endTurn = provider.occupy();
    await routines.pass();
    await routines.pass();
    expect(code.launch).not.toHaveBeenCalled();
    endTurn?.();

    await routines.pass();

    expect(code.launch).toHaveBeenCalledOnce();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("failed");
    expect(provider.slotIsFree()).toBe(true);
    session.connection.close();
  });

  it("never starts a run cancelled while it waits, and leaves the slot free", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const provider = providerWithSlots(1);
    const code = createCodePort();
    const routines = host(session, definition, provider.admission, { code: code.port });
    const endTurn = provider.occupy();
    await routines.pass();
    const waiting = session.projection.getRun(run.id);
    const current = session.projection.getDefinition(definition.id);
    if (waiting === undefined || current === undefined) throw new Error("expected the run");
    const commands = new AutomationCommandService({
      store: session.store,
      projection: session.projection,
      hostId: "local",
      clock: () => AT,
    });
    const cancelled = commands.execute({
      kind: "cancel-current-automation-run",
      automationId: definition.id,
      expectedVersion: current.version,
      principal: automationLocalWindowPrincipal(),
      origin: { kind: "interactive" },
      runId: run.id,
      expectedRunVersion: waiting.version,
      cancelRunRequestId: AUTOMATION_TEST_IDS.cancelRequest,
    } as never);
    expect(cancelled.kind).toBe("automation-run-cancelled");
    endTurn?.();

    await routines.pass();

    expect(code.launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("cancelled");
    expect(provider.slotIsFree()).toBe(true);
    session.connection.close();
  });

  it.each([
    ["paused", "pause-automation"],
    ["archived", "archive-automation"],
  ] as const)(
    "still starts a run that was already waiting when its routine was %s, since that only stops later occurrences",
    async (_lifecycle, kind) => {
      const session = openSession();
      const definition = codeDefinition();
      const run = claimQueuedRun(session, definition);
      const provider = providerWithSlots(1);
      const code = createCodePort();
      const routines = host(session, definition, provider.admission, { code: code.port });
      const endTurn = provider.occupy();
      await routines.pass();
      const current = session.projection.getDefinition(definition.id);
      if (current === undefined) throw new Error("expected the routine");
      const changed = new AutomationCommandService({
        store: session.store,
        projection: session.projection,
        hostId: "local",
        clock: () => AT,
      }).execute({
        kind,
        automationId: definition.id,
        expectedVersion: current.version,
        principal: automationLocalWindowPrincipal(),
        origin: { kind: "interactive" },
      } as never);
      expect(changed.kind).not.toBe("automation-command-failed");
      endTurn?.();

      await routines.pass();

      expect(code.launch).toHaveBeenCalledOnce();
      expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
      expect(provider.slotIsFree()).toBe(true);
      session.connection.close();
    },
  );

  it("starts after a host restart that found it waiting", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const before = providerWithSlots(1);
    const endTurn = before.occupy();
    await host(session, definition, before.admission, { code: createCodePort().port }).pass();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");
    endTurn?.();
    session.connection.close();

    const restarted = openSession(session.databasePath);
    const after = providerWithSlots(1);
    const code = createCodePort();
    await host(restarted, definition, after.admission, { code: code.port }).pass();

    expect(code.launch).toHaveBeenCalledOnce();
    expect(restarted.projection.getRun(run.id)?.lifecycle).toBe("running");
    expect(after.slotIsFree()).toBe(true);
    restarted.connection.close();
  });

  it("starts two runs waiting on the same provider one slot at a time", async () => {
    const session = openSession();
    const first = codeDefinition();
    const second = codeDefinition({
      id: "aa000000-0000-4000-8000-0000000000e2" as never,
      displayName: "Nightly lint check",
    });
    const firstRun = claimQueuedRun(session, first);
    const secondRun = claimQueuedRun(session, second);
    const provider = providerWithSlots(1);
    // The launch of whichever run starts first keeps its slot until the turn
    // is accepted, so the other run finds the provider full on that pass.
    let acceptFirstLaunch: () => void = () => undefined;
    const code = createCodePort();
    code.launch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          acceptFirstLaunch = () =>
            resolve({ kind: "accepted", runtimeReceipt: "code-operation:test", acceptedAt: AT });
        }),
    );
    const routines = host(session, first, provider.admission, { code: code.port });
    const endTurn = provider.occupy();
    await routines.pass();
    expect(code.create).toHaveBeenCalledTimes(2);
    endTurn?.();

    const pass = routines.pass();
    await vi.waitFor(() => expect(code.launch).toHaveBeenCalledOnce());
    acceptFirstLaunch();
    await pass;
    const lifecycles = () =>
      [firstRun, secondRun].map((run) => session.projection.getRun(run.id)?.lifecycle).sort();
    expect(lifecycles()).toEqual(["dispatching", "running"]);

    await routines.pass();
    expect(code.launch).toHaveBeenCalledTimes(2);
    expect(lifecycles()).toEqual(["running", "running"]);
    expect(provider.slotIsFree()).toBe(true);
    session.connection.close();
  });
});

describe("one-time follow-ups into their own thread", () => {
  const ORIGIN = "aa000000-0000-4000-8000-0000000000f1";
  const AT = "2026-08-10T13:00:00.000Z";
  const idleThread = {
    kind: "present" as const,
    projectId: AUTOMATION_TEST_IDS.project,
    archived: false,
    done: false,
    busy: false,
    providerInstanceId: AUTOMATION_TEST_IDS.providerInstance,
    modelId: workDefinition().executionProfile.modelId,
  };

  function followUpDefinition(): AutomationThreadDefinition {
    return workDefinition({
      trigger: { kind: "once", scheduledAt: AT } as never,
      nextDueAt: AT as never,
      missedRunPolicy: "run-once",
      targetPolicy: "same-thread",
      originThreadId: ORIGIN as never,
    });
  }

  function claim(
    session: Session,
    definition: AutomationThreadDefinition,
    now: string,
  ): AutomationThreadRun {
    session.store.appendDefinitionCreated({ automation: definition });
    const scheduler = new AutomationSchedulerService({
      store: session.store,
      projection: session.projection,
      dispatch: { offer: () => undefined },
      now: () => now as UtcTimestamp,
    });
    const claimed = scheduler.runPass().claimedRunIds[0];
    const run = claimed === undefined ? undefined : session.projection.getThreadRun(claimed);
    if (run === undefined) throw new Error("expected a claimed follow-up");
    return run;
  }

  async function fire(input: {
    readonly thread: AutomationFollowUpThreadFacts;
    readonly now?: string;
  }) {
    const session = openSession();
    const definition = followUpDefinition();
    const now = input.now ?? "2026-08-10T13:00:10.000Z";
    const run = claim(session, definition, now);
    const create = vi.fn();
    const launch = vi.fn(async (_input: { readonly threadId: string }) => ({
      kind: "accepted" as const,
      runtimeReceipt: "work-turn:follow-up",
      acceptedAt: now as UtcTimestamp,
    }));
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: createCodePort().port,
      work: {
        available: true,
        unavailableReason: undefined,
        createThread: create,
        startOrRecoverFirstTurn: launch,
      },
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      readFollowUpThread: () => input.thread,
      now: () => now as UtcTimestamp,
    });
    await dispatcher.dispatchNow(definition.id, run.id);
    // The next scheduler pass ends a once routine whose run is terminal.
    new AutomationSchedulerService({
      store: session.store,
      projection: session.projection,
      dispatch: { offer: () => undefined },
      now: () => now as UtcTimestamp,
    }).runPass();
    return { session, definition, run, create, launch };
  }

  it("sends one turn into the thread it came from and creates no thread", async () => {
    const { session, run, create, launch } = await fire({ thread: idleThread });
    expect(create).not.toHaveBeenCalled();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ threadId: ORIGIN });
    const after = session.projection.getRun(run.id);
    expect(after?.lifecycle).toBe("running");
    expect(after?.dispatchIntent?.threadId).toBe(ORIGIN);
    session.connection.close();
  });

  it.each([
    ["archived", { ...idleThread, archived: true }, "thread-unavailable"],
    ["marked done", { ...idleThread, done: true }, "thread-done"],
    ["on another model", { ...idleThread, modelId: "other-model" }, "execution-profile-mismatch"],
  ] as const)(
    "never runs when its thread is %s, records why, and ends itself",
    async (_label, thread, reason) => {
      const { session, definition, run, launch } = await fire({ thread });
      expect(launch).not.toHaveBeenCalled();
      expect(session.projection.getRun(run.id)).toMatchObject({
        lifecycle: "failed",
        failure: { reason },
      });
      expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("exhausted");
      session.connection.close();
    },
  );

  function followUpWorkPort(acceptedAt: () => string) {
    const launch = vi.fn(async (_input: { readonly threadId: string }) => ({
      kind: "accepted" as const,
      runtimeReceipt: "work-turn:follow-up",
      acceptedAt: acceptedAt() as UtcTimestamp,
    }));
    return {
      launch,
      work: {
        available: true,
        unavailableReason: undefined,
        createThread: vi.fn(),
        startOrRecoverFirstTurn: launch,
      },
    };
  }

  function waitingFollowUp() {
    const session = openSession();
    const definition = followUpDefinition();
    let now = "2026-08-10T13:00:10.000Z";
    let thread: AutomationFollowUpThreadFacts = { ...idleThread, busy: true };
    let harnessOn = true;
    /** Whether its conversation also has a model on another account, which only a launch asks. */
    let otherAccount = false;
    let slotFree = true;
    const run = claim(session, definition, now);
    const { launch, work } = followUpWorkPort(() => now);
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: createCodePort().port,
      work,
      capacity: {
        admit: () =>
          slotFree
            ? { kind: "admitted", release: () => undefined }
            : { kind: "waiting", message: "No slot free." },
      },
      resolveFacts: ({ accountsAsked }) => ({
        ...matchingFacts(definition),
        ...(harnessOn || (otherAccount && accountsAsked !== true)
          ? {}
          : { providerRefusal: OCTANT_HARNESS_OFF_MESSAGE }),
      }),
      readFollowUpThread: () => thread,
      now: () => now as UtcTimestamp,
    });
    const pass = (): ReadonlyArray<AutomationDispatchOffer> => {
      const offers: Array<AutomationDispatchOffer> = [];
      new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: (offer) => offers.push(offer) },
        now: () => now as UtcTimestamp,
      }).runPass();
      return offers;
    };
    return {
      session,
      definition,
      run,
      launch,
      dispatcher,
      pass,
      setThread: (next: AutomationFollowUpThreadFacts) => {
        thread = next;
      },
      setNow: (next: string) => {
        now = next;
      },
      setHarness: (on: boolean) => {
        harnessOn = on;
      },
      addOtherAccount: () => {
        otherAccount = true;
      },
      setSlotFree: (free: boolean) => {
        slotFree = free;
      },
    };
  }

  it("waits while its thread runs a turn, then sends its one turn when the thread is free", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, launch, dispatcher } = waiting;
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)).toMatchObject({ lifecycle: "dispatching" });
    expect(session.projection.getRun(run.id)?.failure).toBeUndefined();
    // The routine is not spent while its one turn is still owed.
    waiting.pass();
    expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("enabled");

    waiting.setThread(idleThread);
    waiting.setNow("2026-08-10T13:20:00.000Z");
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ threadId: ORIGIN });
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");

    // A later offer of the same run, or a later pass, never sends it again.
    await dispatcher.dispatchNow(definition.id, run.id);
    for (const offer of waiting.pass()) {
      await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    }
    expect(launch).toHaveBeenCalledTimes(1);
    session.connection.close();
  });

  it("is offered again on every scheduler pass while it waits, without new journal rows", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, dispatcher } = waiting;
    await dispatcher.dispatchNow(definition.id, run.id);
    const version = session.projection.getRun(run.id)?.version;
    waiting.setNow("2026-08-10T13:10:00.000Z");
    expect(waiting.pass().map((offer) => offer.run.id)).toEqual([run.id]);
    expect(waiting.pass().map((offer) => offer.run.id)).toEqual([run.id]);
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(session.projection.getRun(run.id)?.version).toBe(version);
    session.connection.close();
  });

  it("waits while Octant Harness is off, writes nothing meanwhile, and sends its one turn once it is on", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, launch, dispatcher } = waiting;
    waiting.setThread(idleThread);
    waiting.setHarness(false);
    await dispatcher.dispatchNow(definition.id, run.id);
    const held = session.projection.getRun(run.id);
    expect(held).toMatchObject({ lifecycle: "dispatching" });
    expect(held?.failure).toBeUndefined();

    waiting.setNow("2026-08-10T18:00:00.000Z");
    const offers = waiting.pass();
    expect(offers.map((offer) => offer.run.id)).toEqual([run.id]);
    for (const offer of offers) await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    expect(launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)).toEqual(held);
    // Its one turn is still owed, so the scheduler has not ended the follow-up.
    expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("enabled");

    waiting.setHarness(true);
    for (const offer of waiting.pass())
      await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ threadId: ORIGIN });
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  /** Octant Harness goes off while the follow-up's launch prepares its turn. */
  function refuseLaunch(waiting: ReturnType<typeof waitingFollowUp>) {
    waiting.launch.mockImplementationOnce(async () => {
      waiting.setHarness(false);
      return {
        kind: "failed",
        reason: "provider-launch-failed",
        message: OCTANT_HARNESS_OFF_MESSAGE,
      } as never;
    });
  }

  const waitedTooLong = {
    thread: idleThread,
    now: "2026-08-11T13:00:01.000Z",
    reason: "follow-up-missed",
  } as const;
  const waitedPastItsThread = {
    thread: { ...idleThread, archived: true },
    now: "2026-08-10T18:00:00.000Z",
    reason: "thread-unavailable",
  } as const;
  it.each([
    ["before its launch, more than a day", false, waitedTooLong],
    ["before its launch, until its thread is archived", false, waitedPastItsThread],
    ["during its launch, more than a day", true, waitedTooLong],
    ["during its launch, until its thread is archived", true, waitedPastItsThread],
  ] as const)(
    "ends with its reason when Octant Harness went off %s",
    async (_label, launched, { thread, now, reason }) => {
      const waiting = waitingFollowUp();
      const { session, definition, run, launch, dispatcher } = waiting;
      waiting.setThread(idleThread);
      if (launched) refuseLaunch(waiting);
      else waiting.setHarness(false);
      await dispatcher.dispatchNow(definition.id, run.id);

      waiting.setThread(thread);
      waiting.setNow(now);
      for (const offer of waiting.pass())
        await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
      expect(session.projection.getRun(run.id)).toMatchObject({
        lifecycle: "failed",
        failure: { reason },
      });
      waiting.pass();
      expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("exhausted");
      expect(launch).toHaveBeenCalledTimes(launched ? 1 : 0);
      session.connection.close();
    },
  );

  it("waits too when Octant Harness goes off after it recorded its thread", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, launch, dispatcher } = waiting;
    waiting.setThread(idleThread);
    waiting.setSlotFree(false);
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(session.projection.getRun(run.id)?.dispatchIntent?.threadId).toBe(ORIGIN);

    waiting.setSlotFree(true);
    waiting.setHarness(false);
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)).toMatchObject({ lifecycle: "dispatching" });

    waiting.setHarness(true);
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  it("is still owed its turn when Octant Harness goes off while the turn is launched", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, launch, dispatcher } = waiting;
    waiting.setThread(idleThread);
    refuseLaunch(waiting);
    await dispatcher.dispatchNow(definition.id, run.id);

    // The next pass offers it, and it waits as if it had never been launched.
    for (const offer of waiting.pass())
      await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    const held = session.projection.getRun(run.id);
    expect(held).toMatchObject({ lifecycle: "dispatching" });
    expect(held?.failure).toBeUndefined();
    expect(held?.runtimeLaunchClaim).toBeUndefined();

    // Meanwhile nothing is journaled, however often it is offered.
    waiting.setNow("2026-08-10T13:30:00.000Z");
    for (const offer of waiting.pass())
      await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(session.projection.getRun(run.id)).toEqual(held);

    waiting.setHarness(true);
    for (const offer of waiting.pass())
      await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  /** A launch has asked every account in the pool: one waits for the harness, none can answer. */
  const waitsForHarness = {
    kind: "waiting-capacity",
    message: OCTANT_HARNESS_OFF_POOL_MESSAGE,
  } as const;

  it("keeps no launch that says its conversation waits for Octant Harness, and sends the turn once it is on", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, launch, dispatcher } = waiting;
    waiting.setThread(idleThread);
    waiting.setHarness(false);
    waiting.addOtherAccount();
    launch.mockResolvedValueOnce(waitsForHarness as never);
    await dispatcher.dispatchNow(definition.id, run.id);
    for (const offer of waiting.pass())
      await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    const held = session.projection.getRun(run.id);
    expect(held).toMatchObject({ lifecycle: "dispatching" });
    expect(held?.failure).toBeUndefined();
    expect(held?.runtimeLaunchClaim).toBeUndefined();
    expect(launch).toHaveBeenCalledTimes(1);

    waiting.setHarness(true);
    for (const offer of waiting.pass())
      await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  /** A scheduler pass at a later time, and how it leaves the follow-up. */
  async function offeredAt(waiting: ReturnType<typeof waitingFollowUp>, now: string) {
    waiting.setNow(now);
    for (const offer of waiting.pass())
      await waiting.dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    return waiting.session.projection.getRun(waiting.run.id);
  }

  it("has its conversation's other accounts asked again each quarter of an hour, until it is too late", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, launch, dispatcher } = waiting;
    waiting.setThread(idleThread);
    waiting.setHarness(false);
    waiting.addOtherAccount();
    launch.mockResolvedValue(waitsForHarness as never);
    await dispatcher.dispatchNow(definition.id, run.id);

    // Until then nothing is launched or journaled, however often it is offered.
    const held = await offeredAt(waiting, "2026-08-10T13:00:25.000Z");
    expect(await offeredAt(waiting, "2026-08-10T13:15:09.000Z")).toEqual(held);
    expect(launch).toHaveBeenCalledTimes(1);
    await offeredAt(waiting, "2026-08-10T13:15:10.000Z");
    expect(launch).toHaveBeenCalledTimes(2);

    expect(await offeredAt(waiting, waitedTooLong.now)).toMatchObject({
      lifecycle: "failed",
      failure: { reason: waitedTooLong.reason },
    });
    expect(launch).toHaveBeenCalledTimes(2);
    session.connection.close();
  });

  it("waits too when Octant Harness goes off under the model its pool chose, then has the others asked", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, launch, dispatcher } = waiting;
    waiting.setThread(idleThread);
    waiting.addOtherAccount();
    refuseLaunch(waiting);
    await dispatcher.dispatchNow(definition.id, run.id);

    const held = await offeredAt(waiting, "2026-08-10T13:15:09.000Z");
    expect(held).toMatchObject({ lifecycle: "dispatching" });
    expect(held?.failure).toBeUndefined();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(await offeredAt(waiting, "2026-08-10T13:15:10.000Z")).toMatchObject({
      lifecycle: "running",
    });
    expect(launch).toHaveBeenCalledTimes(2);
    session.connection.close();
  });

  /** Its next launch finds the thread paused. */
  function findPaused(waiting: ReturnType<typeof waitingFollowUp>) {
    waiting.launch.mockResolvedValueOnce({
      kind: "waiting-capacity",
      message: "This thread is paused.",
    } as never);
  }

  /** Its launch finds the thread paused and is kept. Then Octant Harness goes off. */
  async function keepLaunch(waiting: ReturnType<typeof waitingFollowUp>) {
    const { session, definition, run, dispatcher } = waiting;
    waiting.setThread(idleThread);
    findPaused(waiting);
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(session.projection.getRun(run.id)?.runtimeLaunchClaim).toBeDefined();
    waiting.setHarness(false);
  }
  const keptLaunchRunsOut = "2026-08-10T13:05:10.000Z";

  it.each([
    { finds: "the harness off", launchAgain: refuseLaunch, ...waitedTooLong },
    { finds: "the harness off", launchAgain: refuseLaunch, ...waitedPastItsThread },
    { finds: "the thread still paused", launchAgain: findPaused, ...waitedTooLong },
    { finds: "the thread still paused", launchAgain: findPaused, ...waitedPastItsThread },
  ])(
    "launches once more when Octant Harness went off behind a kept launch, finds $finds, and still ends with $reason",
    async ({ launchAgain, thread, now, reason }) => {
      const waiting = waitingFollowUp();
      await keepLaunch(waiting);
      launchAgain(waiting);
      const held = await offeredAt(waiting, keptLaunchRunsOut);
      expect(waiting.launch).toHaveBeenCalledTimes(2);
      expect(held?.failure).toBeUndefined();
      expect(held?.runtimeLaunchClaim).toBeUndefined();

      waiting.setThread(thread);
      expect(await offeredAt(waiting, now)).toMatchObject({
        lifecycle: "failed",
        failure: { reason },
      });
      expect(waiting.launch).toHaveBeenCalledTimes(2);
      waiting.session.connection.close();
    },
  );

  it("ends at once while Octant Harness is off when its launch failed for another reason", async () => {
    const waiting = waitingFollowUp();
    await keepLaunch(waiting);
    const failure = { reason: "recovery-failed", message: "Provider turn recovery failed." };
    waiting.launch.mockResolvedValueOnce({ kind: "failed", ...failure } as never);
    expect(await offeredAt(waiting, keptLaunchRunsOut)).toMatchObject({
      lifecycle: "failed",
      failure,
    });
    waiting.session.connection.close();
  });

  it("never runs a waiting follow-up whose thread was archived meanwhile", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, launch, dispatcher } = waiting;
    await dispatcher.dispatchNow(definition.id, run.id);
    waiting.setThread({ ...idleThread, archived: true });
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)).toMatchObject({
      lifecycle: "failed",
      failure: { reason: "thread-unavailable" },
    });
    waiting.pass();
    expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("exhausted");
    session.connection.close();
  });

  it("never runs a waiting follow-up that was cancelled meanwhile", async () => {
    const waiting = waitingFollowUp();
    const { session, definition, run, launch, dispatcher } = waiting;
    await dispatcher.dispatchNow(definition.id, run.id);
    const current = session.projection.getDefinition(definition.id);
    if (current === undefined) throw new Error("expected the follow-up");
    const commands = new AutomationCommandService({
      store: session.store,
      projection: session.projection,
      hostId: "local",
      clock: () => "2026-08-10T13:05:00.000Z",
    });
    const archived = commands.execute({
      kind: "archive-automation",
      automationId: definition.id,
      expectedVersion: current.version,
      principal: automationLocalWindowPrincipal(),
      origin: { kind: "interactive" },
    } as never);
    expect(archived.kind).toBe("automation-archived");

    waiting.setThread(idleThread);
    for (const offer of waiting.pass()) {
      await dispatcher.dispatchNow(offer.definition.id, offer.run.id);
    }
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("cancelled");
    session.connection.close();
  });

  it("still runs after a host restart that found it waiting", async () => {
    const waiting = waitingFollowUp();
    const { definition, run } = waiting;
    await waiting.dispatcher.dispatchNow(definition.id, run.id);

    // A restart rebuilds the projection from the journal and loses every
    // in-process timer and offer; the journaled run is all that remains.
    waiting.session.connection.close();
    const reopened = openSession(waiting.session.databasePath);
    const later = "2026-08-10T13:30:00.000Z";
    const { launch, work } = followUpWorkPort(() => later);
    const afterRestart = new AutomationDispatchService({
      store: reopened.store,
      projection: reopened.projection,
      code: createCodePort().port,
      work,
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      readFollowUpThread: () => idleThread,
      now: () => later as UtcTimestamp,
    });
    const offers: Array<AutomationDispatchOffer> = [];
    new AutomationSchedulerService({
      store: reopened.store,
      projection: reopened.projection,
      dispatch: { offer: (offer) => offers.push(offer) },
      now: () => later as UtcTimestamp,
    }).runPass();
    expect(offers.map((offer) => offer.run.id)).toEqual([run.id]);
    for (const offer of offers) await afterRestart.dispatchNow(offer.definition.id, offer.run.id);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(reopened.projection.getRun(run.id)?.lifecycle).toBe("running");
    reopened.connection.close();
  });

  it("records a follow-up missed by more than a day instead of running it", async () => {
    const { session, definition, run, launch } = await fire({
      thread: idleThread,
      now: "2026-08-11T13:00:01.000Z",
    });
    expect(launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)?.failure?.reason).toBe("follow-up-missed");
    expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("exhausted");
    session.connection.close();
  });

  it("still runs a follow-up missed by less than a day", async () => {
    const { session, launch } = await fire({
      thread: idleThread,
      now: "2026-08-11T12:59:00.000Z",
    });
    expect(launch).toHaveBeenCalledTimes(1);
    session.connection.close();
  });
});

describe("recurring routines in their own thread", () => {
  const ORIGIN = "aa000000-0000-4000-8000-0000000000f2";
  const idleThread = {
    kind: "present" as const,
    projectId: AUTOMATION_TEST_IDS.project,
    archived: false,
    done: false,
    busy: false,
    providerInstanceId: AUTOMATION_TEST_IDS.providerInstance,
    modelId: workDefinition().executionProfile.modelId,
  };

  function inThreadDefinition(overrides: Partial<AutomationThreadDefinition> = {}) {
    return workDefinition({
      missedRunPolicy: "skip",
      targetPolicy: "same-thread",
      originThreadId: ORIGIN as never,
      ...overrides,
    });
  }

  function harness(definition: AutomationThreadDefinition = inThreadDefinition()) {
    const session = openSession();
    let now = "2026-08-10T13:00:10.000Z";
    let thread: AutomationFollowUpThreadFacts = idleThread;
    const create = vi.fn();
    let launchWaits = false;
    const launch = vi.fn(
      async (_input: {
        readonly threadId: string;
        readonly threadProfile?: { readonly providerInstanceId: string; readonly modelId: string };
      }) =>
        launchWaits
          ? { kind: "waiting-capacity" as const, message: "The provider has no slot yet." }
          : {
              kind: "accepted" as const,
              runtimeReceipt: "work-turn:in-thread",
              acceptedAt: now as UtcTimestamp,
            },
    );
    const admitted: Array<{ readonly providerInstanceId: string; readonly modelId: string }> = [];
    let capacityWaits = false;
    /** Provider instances removed from this computer, and those on a personal sign-in. */
    const removedProviders = new Set<string>();
    const personalSignIns = new Set<string>();
    /** Whether this computer finds the thread's folder back when it looks again. */
    let folderBack = false;
    const recheckThreadFolder = vi.fn(async () => {
      if (folderBack) thread = idleThread;
    });
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: createCodePort().port,
      work: {
        available: true,
        unavailableReason: undefined,
        createThread: create,
        startOrRecoverFirstTurn: launch,
      },
      capacity: {
        admit: (input) => {
          if (capacityWaits) return { kind: "waiting", message: "No slot free." };
          admitted.push({ providerInstanceId: input.providerInstanceId, modelId: input.modelId });
          return { kind: "admitted", release: () => undefined };
        },
      },
      // Read for the provider the run names, as the host reads it.
      resolveFacts: (input) => {
        const providerInstanceId = String(
          input.run.definitionSnapshot.executionProfile.providerInstanceId,
        );
        return {
          ...matchingFacts(input.definition),
          providerInstance: removedProviders.has(providerInstanceId)
            ? undefined
            : ({ id: providerInstanceId, enabled: true } as never),
        };
      },
      personalSignInRefusals: (instance) =>
        instance !== undefined && "id" in instance && personalSignIns.has(String(instance.id))
          ? { refusesUnattendedRuns: "This sign-in does not run unattended." }
          : undefined,
      readFollowUpThread: () => thread,
      recheckThreadFolder,
      now: () => now as UtcTimestamp,
    });
    session.store.appendDefinitionCreated({ automation: definition });
    const pass = () =>
      new AutomationSchedulerService({
        store: session.store,
        projection: session.projection,
        dispatch: { offer: () => undefined },
        now: () => now as UtcTimestamp,
      }).runPass();
    return {
      session,
      definition,
      dispatcher,
      create,
      launch,
      admitted,
      pass,
      setThread: (next: AutomationFollowUpThreadFacts) => {
        thread = next;
      },
      setNow: (next: string) => {
        now = next;
      },
      removedProviders,
      personalSignIns,
      recheckThreadFolder,
      setFolderBack: (next: boolean) => {
        folderBack = next;
      },
      setCapacityWaits: (next: boolean) => {
        capacityWaits = next;
      },
      setLaunchWaits: (next: boolean) => {
        launchWaits = next;
      },
      editPrompt: (taskPrompt: string) => {
        const current = session.projection.getDefinition(definition.id);
        if (current === undefined) throw new Error("expected the routine");
        session.store.appendDefinitionUpdated({
          automation: decodeAutomationThreadDefinition({
            ...current,
            taskPrompt,
            definitionRevision: Number(current.definitionRevision) + 1,
            version: Number(current.version) + 1,
            updatedAt: now,
          }),
          previousDefinitionRevision: current.definitionRevision,
          expectedVersion: current.version,
        });
      },
      moveTo: (projectId: string, threadId: string) => {
        const current = session.projection.getDefinition(definition.id);
        if (current === undefined) throw new Error("expected the routine");
        session.store.appendDefinitionUpdated({
          automation: decodeAutomationThreadDefinition({
            ...current,
            projectId,
            binding: { ...current.binding, projectId },
            executionProfile: { ...current.executionProfile, projectId },
            originThreadId: threadId,
            definitionRevision: Number(current.definitionRevision) + 1,
            version: Number(current.version) + 1,
            updatedAt: now,
          }),
          previousDefinitionRevision: current.definitionRevision,
          expectedVersion: current.version,
        });
      },
      setLifecycle: (
        id: AutomationThreadDefinition["id"],
        lifecycle: "enabled" | "paused" | "archived",
      ) => {
        const found = session.projection.getDefinition(id);
        if (found === undefined) throw new Error("expected the routine");
        // Resuming clears the reason a routine was paused for.
        const { blockedReason: _reason, blockedRunId: _run, ...current } = found;
        session.store.appendDefinitionLifecycleChanged({
          automation: decodeAutomationThreadDefinition({
            ...(lifecycle === "enabled"
              ? { ...current, nextDueAt: current.nextDueAt ?? "2026-08-10T14:00:00.000Z" }
              : found),
            lifecycle,
            ...(lifecycle === "archived" ? { nextDueAt: null } : {}),
            version: Number(current.version) + 1,
            updatedAt: now,
          }),
          previousLifecycle: current.lifecycle,
          expectedVersion: current.version,
        });
      },
      settle: (runId: AutomationThreadRun["id"]) => {
        const run = session.projection.getRun(runId);
        if (run === undefined) throw new Error("expected the run");
        session.store.appendRunStatusChanged({
          automationId: run.automationId,
          runId: run.id,
          previousLifecycle: run.lifecycle,
          lifecycle: "completed",
          version: run.version + 1,
          expectedVersion: run.version,
          updatedAt: now as UtcTimestamp,
        });
      },
    };
  }

  it("holds the exact quiet completion when two routines claimed together continue the same thread", async () => {
    const h = harness(inThreadDefinition({ quietWhenNothingToDo: true }));
    const { store, projection } = h.session;
    try {
      const other = inThreadDefinition({
        id: decodeAutomationId(nextUuid()),
        quietWhenNothingToDo: true,
      });
      store.appendDefinitionCreated({ automation: other });
      const [firstId, secondId] = h.pass().claimedRunIds;
      if (firstId === undefined || secondId === undefined) throw new Error("Expected two claims");
      const first = projection.getThreadRun(firstId);
      const second = projection.getThreadRun(secondId);
      if (!first || !second) throw new Error("Missing claims");
      expect(first.createdAt).toBe(second.createdAt);
      await h.dispatcher.dispatchNow(first.automationId, first.id);
      h.settle(first.id);
      await h.dispatcher.dispatchNow(second.automationId, second.id);
      reportResult(h.session, second, "nothing-to-do");
      expect(hydrateAutomationProjection({ store, projection })).toBe("ok");
      expect(projection.getThreadRun(first.id)).toMatchObject({
        threadId: ORIGIN,
        lifecycle: "completed",
      });
      expect(projection.getThreadRun(second.id)).toMatchObject({
        threadId: ORIGIN,
        lifecycle: "running",
      });
      const scheduler = new AutomationSchedulerService({
        store,
        projection,
        dispatch: { offer: () => undefined },
        settleQuietRun: () => true,
        now: () => "2026-08-10T13:00:30.000Z" as UtcTimestamp,
      });
      const alert = vi.fn();
      expect(scheduler.holdThreadCompletion(ORIGIN, automationFolderTurnId(first), alert)).toBe(
        false,
      );
      expect(scheduler.holdThreadCompletion(ORIGIN, automationFolderTurnId(second), alert)).toBe(
        true,
      );
      expect(alert).not.toHaveBeenCalled();
      await new Promise<void>((resolve) => setImmediate(resolve));
      // No turn reader here. Unknown evidence must release the held alert.
      expect(alert).toHaveBeenCalledOnce();
    } finally {
      h.session.connection.close();
    }
  });

  it("sends each occurrence as a new turn in the origin thread and creates no thread", async () => {
    const h = harness();
    const first = h.pass().claimedRunIds[0];
    if (first === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, first);
    h.settle(first);
    h.setNow("2026-08-10T14:00:10.000Z");
    const second = h.pass().claimedRunIds[0];
    if (second === undefined) throw new Error("expected the next run");
    await h.dispatcher.dispatchNow(h.definition.id, second);
    expect(h.create).not.toHaveBeenCalled();
    expect(h.launch).toHaveBeenCalledTimes(2);
    for (const call of h.launch.mock.calls) expect(call[0]).toMatchObject({ threadId: ORIGIN });
    expect(h.session.projection.getRun(second)?.dispatchIntent?.threadId).toBe(ORIGIN);
    expect(h.session.projection.getDefinition(h.definition.id)?.lifecycle).toBe("enabled");
    h.session.connection.close();
  });

  it("holds a due run behind a running turn and sends it once the thread is free", async () => {
    const h = harness();
    h.setThread({ ...idleThread, busy: true });
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.session.projection.getRun(run)?.lifecycle).toBe("dispatching");
    h.setThread(idleThread);
    h.setNow("2026-08-10T13:30:00.000Z");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.session.projection.getRun(run)?.lifecycle).toBe("running");
    h.session.connection.close();
  });

  it("fails a run whose launch says its conversation waits for Octant Harness, and leaves the routine on", async () => {
    const h = harness();
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    // Only the launch knows: it checked each account, and the host's facts name none.
    h.launch.mockResolvedValueOnce({
      kind: "waiting-capacity",
      message: OCTANT_HARNESS_OFF_POOL_MESSAGE,
    });
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.session.projection.getRun(run)).toMatchObject({
      lifecycle: "failed",
      failure: { reason: "provider-capability-mismatch", message: OCTANT_HARNESS_OFF_POOL_MESSAGE },
    });
    expect(h.session.projection.getDefinition(h.definition.id)?.lifecycle).toBe("enabled");
    h.session.connection.close();
  });

  it("claims the next occurrence only after the first run's turn settles", async () => {
    const h = harness();
    const first = h.pass().claimedRunIds[0];
    if (first === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, first);
    h.setNow("2026-08-10T14:00:10.000Z");
    expect(h.pass().claimedRunIds).toEqual([]);
    h.settle(first);
    h.setNow("2026-08-10T15:00:10.000Z");
    expect(h.pass().claimedRunIds).toHaveLength(1);
    h.session.connection.close();
  });

  it.each([
    ["archived", { ...idleThread, archived: true }, "thread-unavailable"],
    ["marked done", { ...idleThread, done: true }, "thread-done"],
    ["without its folder", { ...idleThread, checkoutUnavailable: true }, "thread-unavailable"],
  ] as const)(
    "pauses an in-thread routine with the reason, sending nothing, when its thread is %s",
    async (_label, thread, reason) => {
      const h = harness();
      h.setThread(thread);
      const run = h.pass().claimedRunIds[0];
      if (run === undefined) throw new Error("expected a claimed run");
      await h.dispatcher.dispatchNow(h.definition.id, run);
      expect(h.launch).not.toHaveBeenCalled();
      expect(h.session.projection.getRun(run)).toMatchObject({
        lifecycle: "failed",
        failure: { reason },
      });
      expect(h.session.projection.getDefinition(h.definition.id)).toMatchObject({
        lifecycle: "paused",
        blockedReason: reason,
      });
      h.session.connection.close();
    },
  );

  it("looks at the folder again before it pauses, and still pauses with the folder's reason while the folder is gone", async () => {
    const h = harness();
    h.setThread({ ...idleThread, checkoutUnavailable: true });
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.recheckThreadFolder).toHaveBeenCalledTimes(1);
    expect(h.recheckThreadFolder).toHaveBeenCalledWith({ mode: "work", threadId: ORIGIN });
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.session.projection.getRun(run)?.failure?.message).toBe(
      `${AUTOMATION_THREAD_FOLDER_UNREACHABLE}, so the run did not start.`,
    );
    expect(h.session.projection.getDefinition(h.definition.id)?.lifecycle).toBe("paused");
    h.session.connection.close();
  });

  it("runs a routine resumed after its folder came back, with no window having loaded its threads", async () => {
    const h = harness();
    h.setThread({ ...idleThread, checkoutUnavailable: true });
    const paused = h.pass().claimedRunIds[0];
    if (paused === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, paused);
    expect(h.session.projection.getDefinition(h.definition.id)?.lifecycle).toBe("paused");
    // The person puts the folder back and resumes; the thread's mark still
    // says unavailable, since no window has loaded the Project's threads.
    h.setFolderBack(true);
    h.setLifecycle(h.definition.id, "enabled");
    h.setNow("2026-08-10T14:00:10.000Z");
    const next = h.pass().claimedRunIds[0];
    if (next === undefined) throw new Error("expected the next run");
    await h.dispatcher.dispatchNow(h.definition.id, next);
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.session.projection.getRun(next)?.lifecycle).toBe("running");
    expect(h.session.projection.getDefinition(h.definition.id)?.lifecycle).toBe("enabled");
    h.session.connection.close();
  });

  it("fails only the run when a held run outlasts the lateness limit", async () => {
    const h = harness();
    h.setThread({ ...idleThread, busy: true });
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    h.setNow("2026-08-11T13:00:11.000Z");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.session.projection.getRun(run)?.failure?.reason).toBe("follow-up-missed");
    expect(h.session.projection.getDefinition(h.definition.id)?.lifecycle).toBe("enabled");
    h.session.connection.close();
  });

  it("sends one turn for the occurrences missed while this computer slept, under run-once", async () => {
    const h = harness(inThreadDefinition({ missedRunPolicy: "run-once" }));
    h.setNow("2026-08-10T16:00:10.000Z");
    const pass = h.pass();
    expect(pass.claimedRunIds).toHaveLength(1);
    expect(pass.skippedOccurrenceKeys.length).toBeGreaterThanOrEqual(2);
    const run = pass.claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.create).not.toHaveBeenCalled();
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.launch.mock.calls[0]?.[0]).toMatchObject({ threadId: ORIGIN });
    h.session.connection.close();
  });

  it("lets a second routine in the same thread wait while the first holds it before its turn starts", async () => {
    const h = harness();
    const other = inThreadDefinition({ id: AUTOMATION_TEST_IDS.otherAutomation as never });
    h.session.store.appendDefinitionCreated({ automation: other });
    const claimed = h.pass().claimedRunIds;
    const first = claimed.find(
      (id) => String(h.session.projection.getRun(id)?.automationId) === String(h.definition.id),
    );
    const second = claimed.find(
      (id) => String(h.session.projection.getRun(id)?.automationId) === String(other.id),
    );
    if (first === undefined || second === undefined) throw new Error("expected two claimed runs");
    // The first run records the thread, then waits for provider capacity.
    h.setCapacityWaits(true);
    await h.dispatcher.dispatchNow(h.definition.id, first);
    expect(h.session.projection.getRun(first)?.dispatchIntent?.threadId).toBe(ORIGIN);
    h.setCapacityWaits(false);
    await h.dispatcher.dispatchNow(other.id, second);
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.session.projection.getRun(second)).toMatchObject({ lifecycle: "dispatching" });
    expect(h.session.projection.getRun(second)?.dispatchIntent).toBeUndefined();
    await h.dispatcher.dispatchNow(h.definition.id, first);
    expect(h.launch).toHaveBeenCalledTimes(1);
    h.setThread({ ...idleThread, busy: true });
    await h.dispatcher.dispatchNow(other.id, second);
    expect(h.launch).toHaveBeenCalledTimes(1);
    h.settle(first);
    h.setThread(idleThread);
    await h.dispatcher.dispatchNow(other.id, second);
    expect(h.launch).toHaveBeenCalledTimes(2);
    expect(h.session.projection.getRun(second)?.lifecycle).toBe("running");
    h.session.connection.close();
  });

  it("does not let a paused routine's waiting run hold its thread, and never sends two turns once it is resumed", async () => {
    const h = harness();
    const other = inThreadDefinition({ id: AUTOMATION_TEST_IDS.otherAutomation as never });
    h.session.store.appendDefinitionCreated({ automation: other });
    const claimed = h.pass().claimedRunIds;
    const runOf = (id: string) =>
      claimed.find((run) => String(h.session.projection.getRun(run)?.automationId) === id);
    const first = runOf(String(h.definition.id));
    const second = runOf(String(other.id));
    if (first === undefined || second === undefined) throw new Error("expected two claimed runs");
    h.setCapacityWaits(true);
    await h.dispatcher.dispatchNow(h.definition.id, first);
    h.setCapacityWaits(false);
    h.setLifecycle(h.definition.id, "paused");
    // The paused routine's run no longer holds the thread, so the other
    // routine's run records it; its launch is under way but not yet accepted.
    h.setLaunchWaits(true);
    await h.dispatcher.dispatchNow(other.id, second);
    expect(h.session.projection.getRun(second)?.dispatchIntent?.threadId).toBe(ORIGIN);
    expect(h.launch).toHaveBeenCalledTimes(1);
    h.setLaunchWaits(false);
    // Resumed, the earlier run yields to the one whose launch is under way.
    h.setLifecycle(h.definition.id, "enabled");
    await h.dispatcher.dispatchNow(h.definition.id, first);
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.session.projection.getRun(first)?.lifecycle).toBe("dispatching");
    h.session.connection.close();
  });

  it.each([
    ["archived", { ...idleThread, archived: true }],
    ["moved to another Project", { ...idleThread, projectId: AUTOMATION_TEST_IDS.otherProject }],
  ] as const)(
    "checks its thread again before launching a run that recorded it, and sends nothing once it was %s",
    async (_label, thread) => {
      const h = harness();
      const run = h.pass().claimedRunIds[0];
      if (run === undefined) throw new Error("expected a claimed run");
      h.setCapacityWaits(true);
      await h.dispatcher.dispatchNow(h.definition.id, run);
      expect(h.session.projection.getRun(run)?.dispatchIntent?.threadId).toBe(ORIGIN);
      h.setCapacityWaits(false);
      h.setThread(thread);
      await h.dispatcher.dispatchNow(h.definition.id, run);
      expect(h.launch).not.toHaveBeenCalled();
      expect(h.session.projection.getRun(run)).toMatchObject({
        lifecycle: "failed",
        failure: { reason: "thread-unavailable" },
      });
      expect(h.session.projection.getDefinition(h.definition.id)?.lifecycle).toBe("paused");
      h.session.connection.close();
    },
  );

  it("waits, after recording its thread, while a person's turn runs there, then sends its turn", async () => {
    const h = harness();
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    h.setCapacityWaits(true);
    await h.dispatcher.dispatchNow(h.definition.id, run);
    h.setCapacityWaits(false);
    h.setThread({ ...idleThread, busy: true });
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.session.projection.getRun(run)?.lifecycle).toBe("dispatching");
    h.setThread(idleThread);
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.session.projection.getRun(run)?.lifecycle).toBe("running");
    h.session.connection.close();
  });

  it("runs an in-thread routine on the thread's current provider and model after the person changed them", async () => {
    const h = harness();
    const changed = {
      ...idleThread,
      providerInstanceId: "aa000000-0000-4000-8000-0000000000f9",
      modelId: "the-person's-new-model",
    };
    h.setThread(changed);
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.launch.mock.calls[0]?.[0].threadProfile).toEqual({
      providerInstanceId: changed.providerInstanceId,
      modelId: changed.modelId,
    });
    expect(h.admitted).toEqual([
      { providerInstanceId: changed.providerInstanceId, modelId: changed.modelId },
    ]);
    h.session.connection.close();
  });

  it("cancels, on its next offer, a run that recorded its thread and never launched once its routine is archived", async () => {
    const h = harness();
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    h.setCapacityWaits(true);
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.session.projection.getRun(run)?.dispatchIntent?.threadId).toBe(ORIGIN);
    h.setCapacityWaits(false);
    h.setLifecycle(h.definition.id, "archived");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.session.projection.getRun(run)?.lifecycle).toBe("cancelled");
    h.session.connection.close();
  });

  it("fails only a waiting run claimed before the person moved its routine to another Project's thread, leaving the routine on", async () => {
    const h = harness();
    h.setThread({ ...idleThread, busy: true });
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.session.projection.getRun(run)?.lifecycle).toBe("dispatching");
    const moved = "aa000000-0000-4000-8000-0000000000f7";
    h.moveTo(AUTOMATION_TEST_IDS.otherProject, moved);
    h.setThread({ ...idleThread, projectId: AUTOMATION_TEST_IDS.otherProject });
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.session.projection.getRun(run)).toMatchObject({
      lifecycle: "failed",
      failure: { reason: "project-mismatch" },
    });
    expect(h.session.projection.getDefinition(h.definition.id)?.lifecycle).toBe("enabled");
    h.session.connection.close();
  });

  it("keeps a waiting run going after an ordinary edit to its routine, and spares a run whose launch began from a move", async () => {
    const h = harness();
    h.setThread({ ...idleThread, busy: true });
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    h.editPrompt("Summarise what changed since the last run.");
    h.setThread(idleThread);
    // Its launch begins and has not been accepted yet.
    h.setLaunchWaits(true);
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.session.projection.getRun(run)?.runtimeLaunchClaim).toBeDefined();
    h.setLaunchWaits(false);
    h.moveTo(AUTOMATION_TEST_IDS.otherProject, "aa000000-0000-4000-8000-0000000000f7");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).toHaveBeenCalledTimes(2);
    expect(h.session.projection.getRun(run)?.lifecycle).toBe("running");
    h.session.connection.close();
  });

  it("judges an in-thread run by the provider its thread runs on now, refusing a personal sign-in the person switched the thread to", async () => {
    const h = harness();
    const personal = "aa000000-0000-4000-8000-0000000000f9";
    h.personalSignIns.add(personal);
    h.setThread({ ...idleThread, providerInstanceId: personal });
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.session.projection.getRun(run)).toMatchObject({
      lifecycle: "failed",
      failure: { reason: "provider-capability-mismatch" },
    });
    h.session.connection.close();
  });

  it("refuses a run that recorded its thread once the person switches that thread to a personal sign-in that refuses unattended runs", async () => {
    const h = harness();
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    h.setCapacityWaits(true);
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.session.projection.getRun(run)?.dispatchIntent?.threadId).toBe(ORIGIN);
    h.setCapacityWaits(false);
    const personal = "aa000000-0000-4000-8000-0000000000f9";
    h.personalSignIns.add(personal);
    h.setThread({ ...idleThread, providerInstanceId: personal });
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.session.projection.getRun(run)).toMatchObject({
      lifecycle: "failed",
      failure: { reason: "provider-capability-mismatch" },
    });
    h.session.connection.close();
  });

  it("runs an in-thread routine whose saved provider was removed when its thread now runs on one that remains", async () => {
    const h = harness();
    const current = "aa000000-0000-4000-8000-0000000000f9";
    h.removedProviders.add(String(AUTOMATION_TEST_IDS.providerInstance));
    h.setThread({ ...idleThread, providerInstanceId: current });
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.session.projection.getRun(run)?.lifecycle).toBe("running");
    expect(h.session.projection.getDefinition(h.definition.id)?.lifecycle).toBe("enabled");
    h.session.connection.close();
  });

  it("runs a person's in-thread routine at its thread's current level, Full access included", async () => {
    const h = harness();
    h.setThread({ ...idleThread, executionPolicy: "full-access" });
    const run = h.pass().claimedRunIds[0];
    if (run === undefined) throw new Error("expected a claimed run");
    await h.dispatcher.dispatchNow(h.definition.id, run);
    expect(h.launch).toHaveBeenCalledTimes(1);
    expect(h.session.projection.getRun(run)?.lifecycle).toBe("running");
    h.session.connection.close();
  });
});

describe("routines on a Project on a server", () => {
  // A server Project lives in its own catalog, so the local one never names it.
  function serverFacts(
    definition: AutomationThreadDefinition,
    server: AutomationServerProjectBinding | undefined,
  ) {
    return resolveAutomationAuthorityLiveFacts(
      {
        hostId: "local",
        readProject: () => undefined,
        readServerProject: (projectId) =>
          projectId === String(definition.projectId) ? server : undefined,
        readProviderInstance: () =>
          ({ id: AUTOMATION_TEST_IDS.providerInstance, enabled: true }) as never,
        providerSupportsModel: () => true,
        readExecutionProfileVersion: () => ({ version: 1, executionPolicy: "approval-gated" }),
        readCodeCheckoutAvailable: () => false,
      },
      { definition, run: automationRunForDefinition(definition) },
    );
  }

  function boundServerProject(
    definition: AutomationThreadDefinition,
  ): Extract<AutomationServerProjectBinding, { readonly mode: "code" }> {
    if (definition.binding.kind !== "code") throw new Error("expected a Code binding");
    return {
      kind: "bound",
      mode: "code",
      serverRegistered: true,
      bindingRevisionId: String(definition.binding.bindingRevisionId),
      repositoryId: String(definition.binding.repositoryId),
      checkoutId: String(definition.binding.checkoutId),
    };
  }

  function dispatcherFor(
    session: Session,
    definition: AutomationThreadDefinition,
    server: AutomationServerProjectBinding | undefined,
    code: AutomationCheckoutDispatchPort,
  ) {
    return new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => serverFacts(definition, server),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      schedule: (work) => {
        void work();
      },
    });
  }

  it("passes revalidation and starts its turn in the server Project", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();

    await dispatcherFor(session, definition, boundServerProject(definition), code.port).dispatchNow(
      definition.id,
      run.id,
    );

    expect(code.create).toHaveBeenCalledTimes(1);
    expect(code.launch).toHaveBeenCalledTimes(1);
    const after = session.projection.getRun(run.id);
    expect(after?.lifecycle).toBe("running");
    expect(after?.firstTurnAcceptance?.runtimeReceipt).toBe("code-operation:test");
    session.connection.close();
  });

  it("refuses a routine whose server Project was removed, saying so", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();

    await dispatcherFor(session, definition, { kind: "removed" }, code.port).dispatchNow(
      definition.id,
      run.id,
    );

    expect(code.create).not.toHaveBeenCalled();
    const after = session.projection.getRun(run.id);
    expect(after?.lifecycle).toBe("failed");
    expect(after?.failure?.reason).toBe("project-mismatch");
    expect(after?.failure?.message).toMatch(/Project on a server was removed/);
    expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe("paused");
    session.connection.close();
  });

  it("refuses a routine whose server left the registry, naming the server", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();

    await dispatcherFor(
      session,
      definition,
      { ...boundServerProject(definition), serverRegistered: false },
      code.port,
    ).dispatchNow(definition.id, run.id);

    expect(code.create).not.toHaveBeenCalled();
    const after = session.projection.getRun(run.id);
    expect(after?.failure?.reason).toBe("binding-mismatch");
    expect(after?.failure?.message).toMatch(/server is no longer registered/);
    session.connection.close();
  });

  it.each([
    ["starts the run and stays on when the folder is there", true],
    ["pauses with the reason when the folder is gone", false],
  ] as const)(
    "looks at a Code automation's folder before it judges the first run after a restart, and %s",
    async (_label, folderThere) => {
      const session = openSession();
      const definition = codeDefinition();
      const run = claimQueuedRun(session, definition);
      const code = createCodePort();
      // A restart leaves the checkout unknown until something looks at it.
      let known = false;
      const recheckBoundFolder = vi.fn(async () => {
        known = folderThere;
      });
      const dispatcher = new AutomationDispatchService({
        store: session.store,
        projection: session.projection,
        code: code.port,
        work: unavailableAutomationFolderDispatchPort(),
        capacity: alwaysAdmit(),
        resolveFacts: () => ({ ...matchingFacts(definition), codeBindingMatches: known }),
        recheckBoundFolder,
        now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
      });

      await dispatcher.dispatchNow(definition.id, run.id);

      expect(recheckBoundFolder).toHaveBeenCalledWith(definition.binding);
      expect(code.launch).toHaveBeenCalledTimes(folderThere ? 1 : 0);
      expect(session.projection.getRun(run.id)?.lifecycle).toBe(folderThere ? "running" : "failed");
      expect(session.projection.getDefinition(definition.id)?.lifecycle).toBe(
        folderThere ? "enabled" : "paused",
      );
      session.connection.close();
    },
  );

  it("starts one thread when Run now and the scheduler offer the same run while the folder is looked at", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    const looks: Array<() => void> = [];
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => matchingFacts(definition),
      recheckBoundFolder: () => new Promise((resolve) => looks.push(resolve)),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });

    const both = [
      dispatcher.dispatchNow(definition.id, run.id, decodeWindowId(nextUuid())),
      dispatcher.dispatchNow(definition.id, run.id),
    ];
    await vi.waitFor(() => expect(looks).toHaveLength(2));
    for (const seen of looks) seen();
    await Promise.all(both);

    expect(code.create).toHaveBeenCalledTimes(1);
    expect(code.launch).toHaveBeenCalledTimes(1);
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });

  it("checks capacity before recording a launch claim so a queued capacity wait launches as soon as a slot opens", async () => {
    const session = openSession();
    const definition = codeDefinition();
    const run = claimQueuedRun(session, definition);
    const code = createCodePort();
    let allowCapacity = false;
    const dispatcher = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: {
        admit: () =>
          allowCapacity
            ? { kind: "admitted" as const, release: vi.fn() }
            : { kind: "waiting" as const, message: "Provider busy." },
      },
      resolveFacts: () => matchingFacts(definition),
      now: () => "2026-08-10T13:00:20.000Z" as UtcTimestamp,
    });

    await dispatcher.dispatchNow(definition.id, run.id);
    expect(code.create).toHaveBeenCalledTimes(1);
    expect(code.launch).not.toHaveBeenCalled();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("dispatching");
    expect(session.projection.getRun(run.id)?.runtimeLaunchClaim).toBeUndefined();

    // Once capacity frees up immediately (even at the exact same clock tick),
    // dispatch acquires the launch claim and proceeds.
    allowCapacity = true;
    await dispatcher.dispatchNow(definition.id, run.id);
    expect(code.create).toHaveBeenCalledTimes(1);
    expect(code.launch).toHaveBeenCalledTimes(1);
    expect(session.projection.getRun(run.id)?.runtimeLaunchClaim).toBeDefined();
    expect(session.projection.getRun(run.id)?.lifecycle).toBe("running");
    session.connection.close();
  });
});

it("records an unavailable workflow occurrence without creating a thread", async () => {
  const session = openSession();
  try {
    const definition = {
      ...automationWorkflowDefinitionFixture(),
      missedRunPolicy: "run-once" as const,
    };
    session.store.appendDefinitionCreated({ automation: definition });
    const scheduler = new AutomationSchedulerService({
      store: session.store,
      projection: session.projection,
      dispatch: { offer: () => undefined },
      now: () => definition.nextDueAt ?? definition.createdAt,
    });
    const summary = scheduler.runPass();
    const [runId] = summary.claimedRunIds;
    if (runId === undefined) throw new Error(JSON.stringify(summary));
    const code = createCodePort();
    const dispatch = new AutomationDispatchService({
      store: session.store,
      projection: session.projection,
      code: code.port,
      work: unavailableAutomationFolderDispatchPort(),
      capacity: alwaysAdmit(),
      resolveFacts: () => {
        throw new Error("A workflow has no routine provider.");
      },
      now: () => definition.nextDueAt ?? definition.createdAt,
    });
    await dispatch.dispatchNow(definition.id, runId);
    expect(session.projection.getRun(runId)).toMatchObject({
      lifecycle: "failed",
      failure: { reason: "workflow-not-enabled" },
    });
    expect(code.create).not.toHaveBeenCalled();
  } finally {
    session.connection.close();
  }
});
