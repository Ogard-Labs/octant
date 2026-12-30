import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeThreadWithoutFolder,
  decodeCodeEvidenceBatchResponse,
  decodeCodeEvidenceContentId,
  decodeCodeEvidenceReference,
  decodeCodeOperationId,
  decodeThreadWithCheckout,
  decodeProviderInstanceId,
  decodeWindowId,
  decodeThreadWithFolderGrant,
  decodeFolderTurnState,
  type AgentRun,
  type EventEnvelope,
  type MessageSender,
  type UsageResumeRecord,
  type UtcTimestamp,
} from "@octant/contracts";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { CheckoutThreadServiceError } from "../checkout/checkoutThreadService";
import { COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE } from "../coordinator/coordinatorScopeOrigins";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { createUsageResumePorts, type UsageResumePortDependencies } from "./usageResumePorts";

const NOW = "2026-07-19T12:00:00.000Z" as UtcTimestamp;
const RESET = "2026-07-19T13:00:00.000Z" as UtcTimestamp;

const ids = {
  window: decodeWindowId("83000000-0000-4000-8000-000000000001"),
  project: "83000000-0000-4000-8000-000000000002",
  thread: "83000000-0000-4000-8000-000000000003",
  turn: "83000000-0000-4000-8000-000000000004",
  attempt: "83000000-0000-4000-8000-000000000005",
  binding: "83000000-0000-4000-8000-000000000006",
  checkout: "83000000-0000-4000-8000-000000000007",
  repository: "83000000-0000-4000-8000-000000000008",
  content: decodeCodeEvidenceContentId("83000000-0000-4000-8000-000000000009"),
  provider: "83000000-0000-4000-8000-00000000000a",
  request: "83000000-0000-4000-8000-00000000000b",
  correlation: "83000000-0000-4000-8000-00000000000c",
  run: "83000000-0000-4000-8000-000000000010",
};

let directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-usage-resume-ports-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => NOW);
  return connection;
}

function record(): UsageResumeRecord {
  return {
    threadId: ids.thread,
    turnId: ids.turn,
    attemptId: ids.attempt,
    providerInstanceId: decodeProviderInstanceId(ids.provider),
    usageLimit: { kind: "exhausted", resetsAt: RESET },
    resetsAt: RESET,
    scheduledAt: NOW,
  };
}

function folderlessThread(overrides: Record<string, unknown> = {}) {
  return decodeThreadWithoutFolder({
    id: ids.thread,
    title: "Provider-neutral Chat",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be calm, direct, and useful.",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}

function folderThread(overrides: Record<string, unknown> = {}) {
  return decodeThreadWithFolderGrant({
    id: ids.thread,
    projectId: ids.project,
    title: "Draft brief",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    bindingRevisionId: ids.binding,
    workingDirectory: ".",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}

function waitingFolderTurn() {
  return decodeFolderTurnState({
    requestId: ids.request,
    threadId: ids.thread,
    turnId: ids.turn,
    projectId: ids.project,
    authority: {
      hostId: "local",
      projectId: ids.project,
      bindingRevisionId: ids.binding,
      workingDirectory: ".",
      confinementPosture: "project-root-confined",
      providerInstanceId: ids.provider,
      modelId: "model-a",
    },
    providerSessionId: "83000000-0000-4000-8000-00000000000d",
    resumeCursor: { driverKind: "openai-compatible", value: "session-1" },
    status: "waiting",
    prompt: "Keep going.",
    transcript: [],
    failure: {
      category: "rate-limited",
      message: "The provider's usage window is spent.",
      usageLimit: { kind: "exhausted", resetsAt: RESET },
    },
    capabilities: {
      workspace: "project-backed",
      confinement: "project-root-confined",
      shell: "denied",
      git: "denied",
      worktree: "denied",
      pullRequest: "denied",
      code: "denied",
    },
    version: 1,
    acceptedAt: NOW,
    updatedAt: NOW,
  });
}

function checkoutThread(overrides: Record<string, unknown> = {}) {
  return decodeThreadWithCheckout({
    id: ids.thread,
    projectId: ids.project,
    bindingRevisionId: ids.binding,
    repositoryId: `repo_${"d".repeat(64)}`,
    checkoutId: ids.checkout,
    title: "Authority foundation",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/phase-7",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: NOW,
    },
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}

function waitingProviderTurnFrame(): EventEnvelope {
  return {
    eventId: "83000000-0000-4000-8000-00000000000e",
    globalSequence: 1,
    aggregateType: "code-operation",
    aggregateId: ids.turn,
    aggregateVersion: 1,
    eventName: "thread.checkout.operation-event-recorded@1",
    eventVersion: 1,
    correlationId: ids.correlation,
    actor: { kind: "system", actorId: "83000000-0000-4000-8000-00000000000f" },
    occurredAt: NOW,
    payload: {
      threadId: ids.thread,
      operationId: ids.turn,
      cursor: 1,
      occurredAt: NOW,
      event: {
        kind: "operation-result",
        result: {
          kind: "provider-turn-state",
          operationId: ids.turn,
          state: "waiting",
          evidence: {
            contentId: String(ids.content),
            digest: "a".repeat(64),
            byteLength: 11,
          },
          failure: {
            category: "waiting",
            message: "The provider's usage window is spent.",
            usageLimit: { kind: "exhausted", resetsAt: RESET },
          },
        },
      },
    },
  } as EventEnvelope;
}

function checkoutTurnStartedFrame(
  start: {
    readonly executionPolicy?: string;
    readonly autoApprove?: boolean | string;
    readonly sender?: MessageSender;
    readonly coordinatorScopeOrigin?: { readonly deviceId?: string };
  },
  starter: "system" | "local-user" = "system",
): EventEnvelope {
  return {
    ...waitingProviderTurnFrame(),
    eventId: "83000000-0000-4000-8000-000000000011",
    aggregateVersion: 1,
    actor: { kind: starter, actorId: "83000000-0000-4000-8000-00000000000f" },
    payload: {
      threadId: ids.thread,
      operationId: ids.turn,
      cursor: 1,
      occurredAt: NOW,
      event: {
        kind: "conversation-turn-started",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        sessionId: "83000000-0000-4000-8000-00000000000d",
        prompt: { contentId: String(ids.content), digest: "a".repeat(64), byteLength: 11 },
        ...start,
      },
    },
  } as EventEnvelope;
}

/** A journal holding the stopped checkout turn: its start (when given), then its stop. */
function checkoutTurnJournal(start?: EventEnvelope): UsageResumePortDependencies["journal"] {
  const stop = { ...waitingProviderTurnFrame(), aggregateVersion: 2 } as EventEnvelope;
  const frames = start === undefined ? [stop] : [start, stop];
  return {
    replayAggregate: ({ aggregateType, afterVersion }) =>
      aggregateType === COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE
        ? []
        : frames.filter((frame) => frame.aggregateVersion > afterVersion),
  };
}

function folderTurnAcceptedJournal(accepted: {
  readonly access?: string;
  readonly shell: string;
}): UsageResumePortDependencies["journal"] {
  // A held turn's acceptance names its level; one that followed its thread does not.
  return {
    replayAggregate: ({ aggregateType, aggregateId }) =>
      aggregateType === "work-turn" && aggregateId === ids.request
        ? [
            {
              eventId: "83000000-0000-4000-8000-000000000012",
              globalSequence: 1,
              aggregateType: "work-turn",
              aggregateId: ids.request,
              aggregateVersion: 1,
              eventName: "thread.folder.turn-accepted@1",
              eventVersion: 1,
              correlationId: ids.correlation,
              actor: { kind: "local-user", actorId: "83000000-0000-4000-8000-00000000000f" },
              occurredAt: NOW,
              payload: {
                kind: "turn-accepted",
                requestId: ids.request,
                capabilities: { shell: accepted.shell, git: accepted.shell },
                ...(accepted.access === undefined ? {} : { access: accepted.access }),
              },
            } as EventEnvelope,
          ]
        : [],
  };
}

function dependencies(
  overrides: {
    readonly journal?: UsageResumePortDependencies["journal"];
    readonly chat?: UsageResumePortDependencies["chat"];
    readonly work?: Omit<UsageResumePortDependencies["work"], "isEnabled">;
    readonly folderThreadsEnabled?: boolean;
    readonly code?: UsageResumePortDependencies["code"];
    readonly agentRun?: UsageResumePortDependencies["agentRun"];
  } = {},
): UsageResumePortDependencies {
  return {
    connection: openConnection(),
    journal: overrides.journal ?? { replayAggregate: () => [] },
    clock: () => new Date(NOW),
    uuid: () => crypto.randomUUID(),
    chat: overrides.chat ?? {
      readThread: () => undefined,
      readThreadView: () => undefined,
      execute: async () => ({}),
    },
    work: {
      isEnabled: () => overrides.folderThreadsEnabled ?? true,
      ...(overrides.work ?? {
        readThread: () => undefined,
        listTurns: () => [],
        startFirstTurn: async () => ({
          kind: "accepted",
          turn: waitingFolderTurn(),
        }),
      }),
    },
    code: overrides.code ?? {
      readThread: () => undefined,
      readRuntimeWorks: () => [],
    },
    agentRun: overrides.agentRun ?? {
      readRun: () => undefined,
      liveAuthority: () => undefined,
      resume: () => ({ kind: "run-command-failed", reason: "invalid", message: "invalid" }),
    },
  };
}

function resumableCode(
  executeOperation: NonNullable<UsageResumePortDependencies["code"]["executeOperation"]>,
): UsageResumePortDependencies["code"] {
  return {
    readThread: () => checkoutThread(),
    readRuntimeWorks: () => [],
    readOperationContents: async () =>
      decodeCodeEvidenceBatchResponse({
        threadId: String(checkoutThread().id),
        items: [{ operationId: ids.turn, contentId: String(ids.content), text: "Keep going." }],
      }),
    stageEvidence: async () =>
      decodeCodeEvidenceReference({
        contentId: String(ids.content),
        digest: "a".repeat(64),
        byteLength: 11,
      }),
    executeOperation,
  };
}

describe("usage-resume ports", () => {
  it("resumes a usage-limited turn with no window open", async () => {
    const startFirstTurn = vi.fn(async () => ({
      kind: "accepted" as const,
      turn: waitingFolderTurn(),
    }));
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state" as const,
      operationId: decodeCodeOperationId(ids.turn),
      state: "running" as const,
    }));
    // No local window is registered on this host at all.
    const ports = createUsageResumePorts(
      dependencies({
        journal: { replayAggregate: () => [waitingProviderTurnFrame()] },
        work: {
          readThread: () => folderThread(),
          listTurns: () => [waitingFolderTurn()],
          startFirstTurn,
        },
        code: resumableCode(executeOperation),
      }),
    );

    await expect(ports.work.dispatch(record())).resolves.toEqual({ kind: "dispatched" });
    await expect(ports.code.dispatch(record())).resolves.toEqual({ kind: "dispatched" });
    expect(startFirstTurn).toHaveBeenCalledOnce();
    expect(executeOperation).toHaveBeenCalledOnce();
  });

  it("does not borrow an open window to resume", async () => {
    const startFirstTurn = vi.fn(async (..._args: ReadonlyArray<unknown>) => ({
      kind: "accepted" as const,
      turn: waitingFolderTurn(),
    }));
    const executeOperation = vi.fn(async (..._args: ReadonlyArray<unknown>) => ({
      kind: "provider-turn-state" as const,
      operationId: decodeCodeOperationId(ids.turn),
      state: "running" as const,
    }));
    // A local window is open; the resume still acts as the host, so the
    // window lends it neither identity nor Project binding.
    const ports = createUsageResumePorts(
      dependencies({
        journal: { replayAggregate: () => [waitingProviderTurnFrame()] },
        work: {
          readThread: () => folderThread(),
          listTurns: () => [waitingFolderTurn()],
          startFirstTurn,
        },
        code: resumableCode(executeOperation),
      }),
    );

    await ports.work.dispatch(record());
    await ports.code.dispatch(record());
    const scopes = [startFirstTurn.mock.calls[0]?.[0], executeOperation.mock.calls[0]?.[0]];
    expect(scopes).toEqual([ROUTINE_HOST_SCOPE_ID, ROUTINE_HOST_SCOPE_ID]);
    expect(scopes).not.toContain(ids.window);
  });

  it("refuses to resume a folder turn after Work was turned off", async () => {
    const startFirstTurn = vi.fn(async () => ({
      kind: "accepted" as const,
      turn: waitingFolderTurn(),
    }));
    const ports = createUsageResumePorts(
      dependencies({
        folderThreadsEnabled: false,
        work: {
          readThread: () => folderThread(),
          listTurns: () => [waitingFolderTurn()],
          startFirstTurn,
        },
      }),
    );

    await expect(ports.work.dispatch(record())).resolves.toEqual({
      kind: "refused",
      detail: "Folder threads are turned off on this host.",
    });
    expect(startFirstTurn).not.toHaveBeenCalled();
  });

  it("ends a scheduled Work continuation with a note when a person marked the thread Done", async () => {
    let markedDone = true;
    const startFirstTurn = vi.fn(async () => ({
      kind: "accepted" as const,
      turn: waitingFolderTurn(),
    }));
    const ports = createUsageResumePorts(
      dependencies({
        work: {
          readThread: () =>
            folderThread({
              usageResume: { record: record(), status: "scheduled" },
              ...(markedDone ? { completionConfirmed: true } : {}),
            }),
          listTurns: () => [waitingFolderTurn()],
          startFirstTurn,
        },
      }),
    );

    await expect(ports.work.inspect(record())).resolves.toEqual({
      kind: "invalid",
      detail: "The thread was marked Done.",
    });
    markedDone = false;
    await expect(ports.work.inspect(record())).resolves.toEqual({ kind: "ready" });
  });

  it("defers a Work continuation the Done mark refused during dispatch, so inspection ends it with the note", async () => {
    let reads = 0;
    const ports = createUsageResumePorts(
      dependencies({
        work: {
          readThread: () => folderThread(reads++ === 0 ? {} : { completionConfirmed: true }),
          listTurns: () => [waitingFolderTurn()],
          startFirstTurn: async () => {
            throw new Error("This task is marked Done.");
          },
        },
      }),
    );

    await expect(ports.work.dispatch(record())).resolves.toEqual({
      kind: "deferred",
      detail: "The thread was marked Done.",
    });
  });

  it("marks a Chat limit recovery retry as the host's own dispatch", async () => {
    const execute = vi.fn(async () => ({}));
    const ports = createUsageResumePorts(
      dependencies({
        chat: { readThread: () => undefined, readThreadView: () => undefined, execute },
      }),
    );

    const result = await ports.chat.dispatch(record());
    expect(result).toEqual({ kind: "dispatched" });
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.text.retryTurn }),
      {
        limitRecovery: true,
      },
    );
  });

  it("marks a Work limit recovery turn as the host's own dispatch", async () => {
    const startFirstTurn = vi.fn(async () => ({
      kind: "accepted" as const,
      turn: waitingFolderTurn(),
    }));
    const ports = createUsageResumePorts(
      dependencies({
        work: {
          readThread: () => folderThread(),
          listTurns: () => [waitingFolderTurn()],
          startFirstTurn,
        },
      }),
    );

    await ports.work.dispatch(record());
    expect(startFirstTurn).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      expect.objectContaining({
        kind: THREAD_COMMAND.folder.startTurn,
        prompt: "Keep going.",
      }),
      // No level recorded: the turn followed its thread, and so does this.
      { limitRecovery: true },
    );
  });

  it("defers a Chat or Work continuation a compaction refused, and spends one refused otherwise", async () => {
    let compacting = true;
    const ports = createUsageResumePorts(
      dependencies({
        chat: {
          readThread: () => undefined,
          readThreadView: () => undefined,
          execute: async () => {
            throw new Error("This session is being compacted. Send again when it finishes.");
          },
          compacting: () => compacting,
        },
        work: {
          readThread: () => folderThread(),
          listTurns: () => [waitingFolderTurn()],
          startFirstTurn: async () => {
            throw new Error("This session is being compacted. Send again when it finishes.");
          },
          compacting: () => compacting,
        },
      }),
    );

    const deferred = {
      kind: "deferred",
      detail: "The session is being compacted; the continuation runs once it finishes.",
    };
    await expect(ports.chat.dispatch(record())).resolves.toEqual(deferred);
    await expect(ports.work.dispatch(record())).resolves.toEqual(deferred);
    compacting = false;
    await expect(ports.chat.dispatch(record())).resolves.toMatchObject({ kind: "refused" });
    await expect(ports.work.dispatch(record())).resolves.toMatchObject({ kind: "refused" });
  });

  it("defers a Code continuation while the session compacts, before staging its prompt", async () => {
    let compacting = true;
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state" as const,
      operationId: decodeCodeOperationId(ids.turn),
      state: "running" as const,
    }));
    const code = resumableCode(executeOperation);
    const stageEvidence = vi.fn(code.stageEvidence);
    const ports = createUsageResumePorts(
      dependencies({
        journal: { replayAggregate: () => [waitingProviderTurnFrame()] },
        code: { ...code, stageEvidence, compacting: () => compacting },
      }),
    );

    await expect(ports.code.dispatch(record())).resolves.toEqual({
      kind: "deferred",
      detail: "The session is being compacted; the continuation runs once it finishes.",
    });
    expect(stageEvidence).not.toHaveBeenCalled();
    expect(executeOperation).not.toHaveBeenCalled();
    compacting = false;
    await expect(ports.code.dispatch(record())).resolves.toEqual({ kind: "dispatched" });
  });

  it("defers a Code continuation its turn was refused for a compaction, even one already over", async () => {
    // The compaction started while the prompt was staged and ended before the
    // refusal reached the port: only the refusal says why.
    const executeOperation = vi.fn(async () => {
      throw new CheckoutThreadServiceError({
        category: "waiting",
        message: "This session is being compacted. Send again when it finishes.",
      });
    });
    const ports = createUsageResumePorts(
      dependencies({
        journal: { replayAggregate: () => [waitingProviderTurnFrame()] },
        code: { ...resumableCode(executeOperation), compacting: () => false },
      }),
    );

    await expect(ports.code.dispatch(record())).resolves.toEqual({
      kind: "deferred",
      detail: "This session is being compacted. Send again when it finishes.",
    });
  });

  it("marks a Code limit recovery turn as the host's own dispatch", async () => {
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state" as const,
      operationId: decodeCodeOperationId(ids.turn),
      state: "running" as const,
    }));
    const ports = createUsageResumePorts(
      dependencies({
        journal: { replayAggregate: () => [waitingProviderTurnFrame()] },
        code: {
          readThread: () => checkoutThread(),
          readRuntimeWorks: () => [],
          readOperationContents: async () =>
            decodeCodeEvidenceBatchResponse({
              threadId: String(checkoutThread().id),
              items: [
                {
                  operationId: ids.turn,
                  contentId: String(ids.content),
                  text: "Keep going.",
                },
              ],
            }),
          stageEvidence: async () =>
            decodeCodeEvidenceReference({
              contentId: String(ids.content),
              digest: "a".repeat(64),
              byteLength: 11,
            }),
          executeOperation,
        },
      }),
    );

    const result = await ports.code.dispatch(record());
    expect(result).toEqual({ kind: "dispatched" });
    expect(executeOperation).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      expect.not.objectContaining({ executionPolicy: expect.anything() }),
      { limitRecovery: true, admissionCurrent: expect.any(Function) },
    );
  });

  it("resends another sender's folder or checkout turn as that sender's, never as the person's", async () => {
    const sender = {
      kind: "thread",
      threadId: "83000000-0000-4000-8000-000000000020",
      textAt: { start: 5, end: 11 },
    } as const;
    const startFirstTurn = vi.fn(async () => ({
      kind: "accepted" as const,
      turn: waitingFolderTurn(),
    }));
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state" as const,
      operationId: decodeCodeOperationId(ids.turn),
      state: "running" as const,
    }));
    const ports = createUsageResumePorts(
      dependencies({
        journal: checkoutTurnJournal(checkoutTurnStartedFrame({ sender })),
        work: {
          readThread: () => folderThread(),
          listTurns: () => [{ ...waitingFolderTurn(), sender }],
          startFirstTurn,
        },
        code: resumableCode(executeOperation),
      }),
    );

    await ports.work.dispatch(record());
    expect(startFirstTurn).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      expect.objectContaining({ prompt: "Keep going." }),
      expect.objectContaining({ sender }),
    );
    expect(await ports.code.dispatch(record())).toEqual({ kind: "dispatched" });
    expect(executeOperation).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      expect.objectContaining({ kind: "start-provider-turn" }),
      expect.objectContaining({ sender }),
    );
  });

  it("resends a checkout turn with the origin its start recorded, and with none when it recorded none", async () => {
    const device = { deviceId: "83000000-0000-4000-8000-000000000021" };
    for (const recorded of [{}, device, undefined]) {
      const executeOperation = vi.fn(async (..._call: ReadonlyArray<unknown>) => ({
        kind: "provider-turn-state" as const,
        operationId: decodeCodeOperationId(ids.turn),
        state: "running" as const,
      }));
      const ports = createUsageResumePorts(
        dependencies({
          journal: checkoutTurnJournal(
            checkoutTurnStartedFrame(
              recorded === undefined ? {} : { coordinatorScopeOrigin: recorded },
            ),
          ),
          code: resumableCode(executeOperation),
        }),
      );
      expect(await ports.code.dispatch(record())).toEqual({ kind: "dispatched" });
      const [scopeId, , options] = executeOperation.mock.calls[0] ?? [];
      expect(scopeId).toBe(ROUTINE_HOST_SCOPE_ID);
      expect(
        (options as { readonly coordinatorScopeOrigin?: unknown }).coordinatorScopeOrigin,
      ).toEqual(recorded);
    }
  });

  it("continues a held checkout turn under its level and Auto, and one that followed its thread as the thread now stands", async () => {
    const cases = [
      // A message the person sent at Ask first in a Full access thread.
      {
        start: checkoutTurnStartedFrame(
          { executionPolicy: "approval-gated", autoApprove: true },
          "local-user",
        ),
        command: { executionPolicy: "approval-gated" },
        options: { limitRecovery: true, continuesHeldTurn: { autoApprove: true } },
      },
      // A routine given Ask first in an Auto thread: held without Auto.
      {
        start: checkoutTurnStartedFrame({ executionPolicy: "approval-gated", autoApprove: false }),
        command: { executionPolicy: "approval-gated" },
        options: { limitRecovery: true, continuesHeldTurn: { autoApprove: false } },
      },
      // A turn that followed its thread names no Auto fact: the continuation
      // takes the thread's level and Auto as the person set them after the stop.
      {
        start: checkoutTurnStartedFrame({ executionPolicy: "approval-gated" }, "local-user"),
        command: {},
        options: { limitRecovery: true },
      },
      // A held turn stopped before the fact was journaled resumes as it used to.
      {
        start: checkoutTurnStartedFrame({ executionPolicy: "approval-gated" }),
        command: {},
        options: { limitRecovery: true },
      },
    ] as const;
    for (const { start, command, options } of cases) {
      const executeOperation = vi.fn(async () => ({
        kind: "provider-turn-state" as const,
        operationId: decodeCodeOperationId(ids.turn),
        state: "running" as const,
      }));
      const ports = createUsageResumePorts(
        dependencies({
          journal: checkoutTurnJournal(start),
          code: resumableCode(executeOperation),
        }),
      );

      await expect(ports.code.dispatch(record())).resolves.toEqual({ kind: "dispatched" });
      const sent = executeOperation.mock.calls.at(-1) as unknown as
        | readonly [unknown, { readonly executionPolicy?: string }, unknown]
        | undefined;
      expect(sent?.[1].executionPolicy).toBe(
        "executionPolicy" in command ? command.executionPolicy : undefined,
      );
      expect(sent?.[2]).toEqual({ ...options, admissionCurrent: expect.any(Function) });
    }
  });

  it("sends no Code continuation when the stopped turn's held fact cannot be read", async () => {
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state" as const,
      operationId: decodeCodeOperationId(ids.turn),
      state: "running" as const,
    }));
    const ports = createUsageResumePorts(
      dependencies({
        journal: checkoutTurnJournal(
          checkoutTurnStartedFrame({ executionPolicy: "approval-gated", autoApprove: "yes" }),
        ),
        code: resumableCode(executeOperation),
      }),
    );

    await expect(ports.code.dispatch(record())).rejects.toThrow();
    expect(executeOperation).not.toHaveBeenCalled();
  });

  it("continues a held folder turn under its level, a delegation's or goal loop's cap included, and one that followed its thread as the thread now stands", async () => {
    const cases = [
      // A round capped at Ask first in a Full access thread.
      {
        accepted: { access: "ask-first", shell: "guarded" },
        options: { accessCeiling: "ask-first" },
      },
      {
        accepted: { access: "auto", shell: "provider-review" },
        options: { accessCeiling: "auto" },
      },
      // A turn that followed its thread records no level.
      { accepted: { shell: "guarded" }, options: {} },
      // A level that cannot be read holds the continuation at Ask first.
      {
        accepted: { access: "trusted", shell: "guarded" },
        options: { accessCeiling: "ask-first" },
      },
    ] as const;
    for (const { accepted, options } of cases) {
      const startFirstTurn = vi.fn(async () => ({
        kind: "accepted" as const,
        turn: waitingFolderTurn(),
      }));
      const ports = createUsageResumePorts(
        dependencies({
          journal: folderTurnAcceptedJournal(accepted),
          work: {
            readThread: () => folderThread({ access: "full-access" }),
            listTurns: () => [waitingFolderTurn()],
            startFirstTurn,
          },
        }),
      );

      await expect(ports.work.dispatch(record())).resolves.toEqual({ kind: "dispatched" });
      expect(startFirstTurn).toHaveBeenCalledWith(
        ROUTINE_HOST_SCOPE_ID,
        expect.objectContaining({ kind: THREAD_COMMAND.folder.startTurn }),
        { limitRecovery: true, ...options },
      );
    }
  });

  it("lifts a limit-owned snooze when the resume dispatch settles", () => {
    const ports = createUsageResumePorts(
      dependencies({
        chat: {
          readThread: () =>
            folderlessThread({ snooze: { until: RESET, at: NOW, origin: "usage-limit" } }),
          readThreadView: () => undefined,
          execute: async () => ({}),
        },
      }),
    );

    const update = ports.chat.settleUpdate?.(record(), "dispatched", undefined, 4);
    if (update === undefined) throw new Error("Expected the settle update.");
    const thread = (update.payload as { thread: Record<string, unknown> }).thread;
    expect(thread).not.toHaveProperty("snooze");
    expect(thread.usageResume).toMatchObject({ status: "dispatched" });
  });

  it("leaves a snooze the person set alone when the resume dispatch settles", () => {
    const ports = createUsageResumePorts(
      dependencies({
        chat: {
          readThread: () => folderlessThread({ snooze: { until: RESET, at: NOW } }),
          readThreadView: () => undefined,
          execute: async () => ({}),
        },
      }),
    );

    const update = ports.chat.settleUpdate?.(record(), "dispatched", undefined, 4);
    if (update === undefined) throw new Error("Expected the settle update.");
    const thread = (update.payload as { thread: Record<string, unknown> }).thread;
    expect(thread.snooze).toEqual({ until: RESET, at: NOW });
  });

  it("keeps a limit-owned snooze when the resume settles without dispatching", () => {
    const ports = createUsageResumePorts(
      dependencies({
        chat: {
          readThread: () =>
            folderlessThread({ snooze: { until: RESET, at: NOW, origin: "usage-limit" } }),
          readThreadView: () => undefined,
          execute: async () => ({}),
        },
      }),
    );

    const update = ports.chat.settleUpdate?.(record(), "invalidated", "Stale", 4);
    if (update === undefined) throw new Error("Expected the settle update.");
    const thread = (update.payload as { thread: { snooze?: unknown } }).thread;
    expect(thread.snooze).toMatchObject({ origin: "usage-limit" });
  });

  function runRecord(): UsageResumeRecord {
    const { attemptId: _attempt, ...rest } = record();
    return { ...rest, threadId: ids.run, turnId: ids.run };
  }

  function run(overrides: Record<string, unknown> = {}): AgentRun {
    return {
      id: ids.run,
      parentThreadId: ids.thread,
      lifecycleStatus: "waiting",
      usageLimit: { kind: "exhausted", resetsAt: RESET },
      usageResume: { record: runRecord(), status: "scheduled" },
      routingReceipt: {
        selectedProviderInstanceId: ids.provider,
        selectedModelId: "gpt-4o",
      },
      version: 5,
      ...overrides,
    } as AgentRun;
  }

  it("reports a limited child run ready only while every journaled premise holds", async () => {
    const ports = createUsageResumePorts(
      dependencies({
        agentRun: {
          readRun: () => run(),
          liveAuthority: () => ({}) as never,
          resume: () => ({ kind: "run-updated", run: run() }) as never,
        },
      }),
    );

    expect(await ports.agentRun.inspect(runRecord())).toEqual({ kind: "ready" });
    const premises: ReadonlyArray<Record<string, unknown>> = [
      { lifecycleStatus: "cancelled" },
      { usageLimit: undefined },
      { usageLimit: { kind: "exhausted", resetsAt: "2026-07-19T14:00:00.000Z" } },
      {
        routingReceipt: {
          selectedProviderInstanceId: "83000000-0000-4000-8000-00000000000d",
          selectedModelId: "gpt-4o",
        },
      },
      { usageResume: undefined },
    ];
    for (const premise of premises) {
      const narrow = createUsageResumePorts(
        dependencies({
          agentRun: {
            readRun: () => run(premise),
            liveAuthority: () => ({}) as never,
            resume: () => ({ kind: "run-updated", run: run() }) as never,
          },
        }),
      );
      expect((await narrow.agentRun.inspect(runRecord())).kind).toBe("invalid");
    }
  });

  it("resumes a limited child through the ordinary start path with the live grant", async () => {
    const authority = { executionPolicy: "plan" } as never;
    const resume = vi.fn(() => ({ kind: "run-updated", run: run() }) as never);
    const ports = createUsageResumePorts(
      dependencies({
        agentRun: {
          readRun: () => run(),
          liveAuthority: () => authority,
          resume,
        },
      }),
    );

    const result = await ports.agentRun.dispatch(runRecord());
    expect(result).toEqual({ kind: "dispatched" });
    expect(resume).toHaveBeenCalledWith(ids.run, 5, authority);
  });

  it("refuses to resume a child whose parent grant no longer exists", async () => {
    const ports = createUsageResumePorts(
      dependencies({
        agentRun: {
          readRun: () => run(),
          liveAuthority: () => undefined,
          resume: () => ({ kind: "run-updated", run: run() }) as never,
        },
      }),
    );

    const result = await ports.agentRun.dispatch(runRecord());
    expect(result.kind).toBe("refused");
    if (result.kind === "refused") {
      expect(result.detail).toMatch(/parent thread grant/);
    }
  });

  it("folds a journaled settle back into the run projection", () => {
    const applySettled = vi.fn();
    const ports = createUsageResumePorts(
      dependencies({
        agentRun: {
          readRun: () => run(),
          liveAuthority: () => undefined,
          resume: () =>
            ({ kind: "run-command-failed", reason: "invalid", message: "invalid" }) as never,
          applySettled,
        },
      }),
    );

    const settled = { resume: runRecord(), outcome: "dispatched" as const };
    ports.agentRun.settleApplied?.(settled, undefined);
    expect(applySettled).toHaveBeenCalledWith(settled);
  });
});
