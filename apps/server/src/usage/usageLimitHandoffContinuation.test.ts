import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeThreadWithoutFolder,
  decodeFolderlessThreadView,
  decodeCodeEvidenceBatchResponse,
  decodeCodeEvidenceContentId,
  decodeCodeEvidenceReference,
  decodeCodeOperationId,
  decodeCodeRuntimeWork,
  decodeThreadWithCheckout,
  decodeThreadWithFolderGrant,
  decodeFolderTurnState,
  type FolderlessThreadCommandResult,
  type CodeOperationCommand,
  type CodeOperationResult,
  type EventEnvelope,
  type ThreadUsageLimitContinuation,
  type UtcTimestamp,
} from "@octant/contracts";
import type { FolderlessThreadServiceExecutionContext } from "../folderless/folderlessThreadService";
import type { CodeOperationExecuteOptions } from "../checkout/codeOperationService";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { UsageLimitHandoffContinuation, type HandedOffStop } from "./usageLimitHandoffContinuation";
import type { UsageResumePortDependencies } from "./usageResumePorts";

const NOW = "2026-12-13T12:00:00.000Z" as UtcTimestamp;
const RESET = "2026-12-13T13:00:00.000Z" as UtcTimestamp;

const ids = {
  project: "83000000-0000-4000-8000-000000000002",
  thread: "83000000-0000-4000-8000-000000000003",
  turn: "83000000-0000-4000-8000-000000000004",
  attempt: "83000000-0000-4000-8000-000000000005",
  binding: "83000000-0000-4000-8000-000000000006",
  checkout: "83000000-0000-4000-8000-000000000007",
  content: decodeCodeEvidenceContentId("83000000-0000-4000-8000-000000000009"),
  limited: "83000000-0000-4000-8000-00000000000a",
  target: "83000000-0000-4000-8000-00000000000b",
  request: "83000000-0000-4000-8000-00000000000c",
  session: "83000000-0000-4000-8000-00000000000d",
  frame: "83000000-0000-4000-8000-00000000000e",
  actor: "83000000-0000-4000-8000-00000000000f",
  manifest: "83000000-0000-4000-8000-000000000010",
  message: "83000000-0000-4000-8000-000000000011",
};

let directories: Array<string> = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-usage-continuation-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => NOW);
  return connection;
}

const onTarget = { providerInstanceId: ids.target };

function folderlessThread(overrides: Record<string, unknown> = {}) {
  return decodeThreadWithoutFolder({
    id: ids.thread,
    title: "Provider-neutral Chat",
    lifecycle: "active",
    providerInstanceId: ids.target,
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

function folderlessView(attemptId: string) {
  return decodeFolderlessThreadView({
    thread: folderlessThread(),
    turns: [
      {
        id: ids.turn,
        threadId: ids.thread,
        sequence: 1,
        userMessageRef: { contentId: ids.message, digest: "a".repeat(64), byteLength: 4 },
        attachmentIds: [],
        attempts: [
          {
            id: attemptId,
            turnId: ids.turn,
            threadId: ids.thread,
            providerInstanceId: ids.limited,
            providerSessionId: ids.session,
            modelId: "model-a",
            contextManifestId: ids.manifest,
            outcome: "waiting",
            responseRefs: [],
            citationIds: [],
            usageLimit: { kind: "exhausted", resetsAt: RESET },
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        createdAt: NOW,
      },
    ],
    contents: [],
    attachments: [],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
    lastSequence: 0,
  });
}

function folderThread(overrides: Record<string, unknown> = {}) {
  return decodeThreadWithFolderGrant({
    id: ids.thread,
    projectId: ids.project,
    title: "Draft brief",
    lifecycle: "active",
    providerInstanceId: ids.target,
    modelId: "model-a",
    bindingRevisionId: ids.binding,
    workingDirectory: ".",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}

function stoppedFolderTurn(turnId = ids.turn) {
  return decodeFolderTurnState({
    requestId: ids.request,
    threadId: ids.thread,
    turnId,
    projectId: ids.project,
    authority: {
      hostId: "local",
      projectId: ids.project,
      bindingRevisionId: ids.binding,
      workingDirectory: ".",
      confinementPosture: "project-root-confined",
      providerInstanceId: ids.limited,
      modelId: "model-a",
    },
    providerSessionId: ids.session,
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
    providerInstanceId: ids.target,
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

function codeWork(id: string) {
  return {
    work: decodeCodeRuntimeWork({
      id,
      threadId: ids.thread,
      kind: "provider-turn",
      state: "waiting",
      updatedAt: NOW,
    }),
    firstSequence: 1,
  };
}

function stoppedCheckoutTurnJournal(): UsageResumePortDependencies["journal"] {
  const frame = {
    eventId: ids.frame,
    globalSequence: 1,
    aggregateType: "code-operation",
    aggregateId: ids.turn,
    aggregateVersion: 1,
    eventName: "thread.checkout.operation-event-recorded@1",
    eventVersion: 1,
    correlationId: ids.frame,
    actor: { kind: "system", actorId: ids.actor },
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
          evidence: { contentId: String(ids.content), digest: "a".repeat(64), byteLength: 11 },
          failure: {
            category: "waiting",
            message: "The provider's usage window is spent.",
            usageLimit: { kind: "exhausted", resetsAt: RESET },
          },
        },
      },
    },
  } as EventEnvelope;
  return { replayAggregate: ({ afterVersion }) => (afterVersion < 1 ? [frame] : []) };
}

/** The journal frame that records the level a folder turn was accepted at. */
function heldFolderTurnJournal(access: string): UsageResumePortDependencies["journal"] {
  const frame = {
    eventId: ids.frame,
    globalSequence: 1,
    aggregateType: "work-turn",
    aggregateId: ids.request,
    aggregateVersion: 1,
    eventName: "thread.folder.turn-accepted@1",
    eventVersion: 1,
    correlationId: ids.frame,
    actor: { kind: "local-user", actorId: ids.actor },
    occurredAt: NOW,
    payload: { kind: "turn-accepted", requestId: ids.request, access },
  } as EventEnvelope;
  return { replayAggregate: ({ afterVersion }) => (afterVersion < 1 ? [frame] : []) };
}

function setup(
  ports: Partial<{
    chat: UsageResumePortDependencies["chat"];
    work: Partial<UsageResumePortDependencies["work"]>;
    code: Partial<UsageResumePortDependencies["code"]>;
    folderThreadsEnabled: boolean;
  }> = {},
  options: {
    readonly draining?: boolean;
    readonly refusesUnattendedRuns?: string;
    readonly journal?: UsageResumePortDependencies["journal"];
  } = {},
) {
  const recorded: Array<{ stop: HandedOffStop; continuation: ThreadUsageLimitContinuation }> = [];
  const dependencies: UsageResumePortDependencies = {
    connection: openConnection(),
    journal: options.journal ?? stoppedCheckoutTurnJournal(),
    clock: () => new Date(NOW),
    uuid: () => crypto.randomUUID(),
    chat: ports.chat ?? {
      readThread: () => folderlessThread(),
      readThreadView: () => folderlessView(ids.attempt),
      execute: async () => ({}),
    },
    work: {
      isEnabled: () => ports.folderThreadsEnabled ?? true,
      readThread: () => folderThread(),
      listTurns: () => [stoppedFolderTurn()],
      startFirstTurn: async () => ({ kind: "accepted", turn: stoppedFolderTurn() }),
      ...ports.work,
    },
    code: {
      readThread: () => checkoutThread(),
      readRuntimeWorks: () => [codeWork(ids.turn)],
      readOperationContents: async () =>
        decodeCodeEvidenceBatchResponse({
          threadId: ids.thread,
          items: [{ operationId: ids.turn, contentId: String(ids.content), text: "Keep going." }],
        }),
      stageEvidence: async () =>
        decodeCodeEvidenceReference({
          contentId: String(ids.content),
          digest: "a".repeat(64),
          byteLength: 11,
        }),
      executeOperation: async () => ({
        kind: "provider-turn-state",
        operationId: decodeCodeOperationId(ids.turn),
        state: "running",
      }),
      ...ports.code,
    },
    agentRun: {
      readRun: () => undefined,
      liveAuthority: () => undefined,
      resume: () => ({ kind: "run-command-failed", reason: "invalid", message: "invalid" }),
    },
  };
  const continuation = new UsageLimitHandoffContinuation({
    ports: dependencies,
    refusesNewTurns: () => options.draining === true,
    refusesUnattendedRuns: () => options.refusesUnattendedRuns,
    record: (stop, outcome) => recorded.push({ stop, continuation: outcome }),
    clock: () => new Date(NOW),
    defer: (task) => task(),
    onError: (message, error) => {
      throw new Error(`${message} ${String(error)}`);
    },
  });
  const run = async (stop: HandedOffStop) => {
    continuation.continueAfter(stop);
    await vi.waitFor(() => expect(recorded).toHaveLength(1));
    return recorded[0]?.continuation;
  };
  return { run, recorded };
}

const chatStop: HandedOffStop = {
  mode: "chat",
  threadId: ids.thread,
  stopId: ids.attempt,
  turnId: ids.turn,
  toProviderInstanceId: ids.target,
};
const workStop: HandedOffStop = { ...chatStop, mode: "work", stopId: ids.turn };
const codeStop: HandedOffStop = { ...chatStop, mode: "code", stopId: ids.turn };

describe("continuing a thread on the account it was handed to", () => {
  it("resends a checkout thread's stopped prompt once on the account it was handed to and records that it continued", async () => {
    const executeOperation = vi.fn(async (..._args: ReadonlyArray<unknown>) => ({
      kind: "provider-turn-state" as const,
      operationId: decodeCodeOperationId(ids.turn),
      state: "running" as const,
    }));
    const { run, recorded } = setup({ code: { executeOperation } });

    await expect(run(codeStop)).resolves.toEqual({ kind: "continued", at: NOW });
    expect(executeOperation).toHaveBeenCalledOnce();
    expect(executeOperation.mock.calls[0]?.[0]).toBe(ROUTINE_HOST_SCOPE_ID);
    expect(executeOperation.mock.calls[0]?.[1]).toMatchObject({
      kind: "start-provider-turn",
      threadId: ids.thread,
    });
    expect(recorded).toHaveLength(1);
  });

  it("resends a folder thread's stopped prompt at the stopped turn's held level on the new account", async () => {
    const startFirstTurn = vi.fn(async (..._args: ReadonlyArray<unknown>) => ({
      kind: "accepted" as const,
      turn: stoppedFolderTurn(),
    }));
    const { run } = setup({ work: { startFirstTurn } }, { journal: heldFolderTurnJournal("plan") });
    expect(await run(workStop)).toEqual({ kind: "continued", at: NOW });
    expect(startFirstTurn).toHaveBeenCalledWith(
      ROUTINE_HOST_SCOPE_ID,
      expect.objectContaining({
        kind: THREAD_COMMAND.folder.startTurn,
        prompt: "Keep going.",
        authority: expect.objectContaining({ providerInstanceId: ids.target }),
      }),
      { limitRecovery: true, accessCeiling: "plan" },
    );
  });

  it("retries a text thread's stopped attempt on the account it was handed to, not the limited one", async () => {
    const execute = vi.fn(
      async (_input: unknown, context?: FolderlessThreadServiceExecutionContext) => {
        context?.onTurnAccepted?.({} as FolderlessThreadCommandResult);
        // The reply keeps running after the thread already says it continued.
        await new Promise((resolve) => setTimeout(resolve, 20));
        return {};
      },
    );
    const { run } = setup({
      chat: {
        readThread: () => folderlessThread(),
        readThreadView: () => folderlessView(ids.attempt),
        execute,
      },
    });

    await expect(run(chatStop)).resolves.toEqual({ kind: "continued", at: NOW });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.[0]).toMatchObject({
      kind: THREAD_COMMAND.text.retryTurn,
      attemptId: ids.attempt,
      turnId: ids.turn,
    });
    expect(execute.mock.calls[0]?.[1]).toMatchObject({
      limitRecovery: true,
      continuesOnThreadAccount: true,
    });
  });

  it("starts no turn and says why when the thread moved again, a newer turn replaced the stop, Work is off, or the new account refuses unattended runs", async () => {
    const executeOperation = vi.fn();
    const startFirstTurn = vi.fn();
    const execute = vi.fn();
    const detail = async (
      stop: HandedOffStop,
      ports: Parameters<typeof setup>[0],
      options?: Parameters<typeof setup>[1],
    ) => {
      const { run } = setup(
        {
          ...ports,
          code: { executeOperation, ...ports?.code },
          work: { startFirstTurn, ...ports?.work },
        },
        options,
      );
      const outcome = await run(stop);
      expect(outcome?.kind).toBe("not-continued");
      return outcome?.detail;
    };

    expect(
      await detail(codeStop, {
        code: { readThread: () => checkoutThread({ providerInstanceId: ids.limited }) },
      }),
    ).toBe("The thread moved to another account before it could continue.");
    expect(
      await detail(codeStop, {
        code: { readRuntimeWorks: () => [codeWork(ids.turn), codeWork(ids.session)] },
      }),
    ).toBe("A newer message took the thread's next turn.");
    expect(
      await detail(workStop, {
        work: { listTurns: () => [stoppedFolderTurn(), stoppedFolderTurn(ids.session)] },
      }),
    ).toBe("A newer message took the thread's next turn.");
    expect(await detail(workStop, { folderThreadsEnabled: false })).toBe(
      "Folder threads are turned off on this host.",
    );
    expect(
      await detail(workStop, {
        work: { readThread: () => folderThread({ completionConfirmed: true }) },
      }),
    ).toBe("The thread was marked Done.");
    expect(
      await detail(codeStop, {
        code: { readThread: () => checkoutThread({ lifecycle: "archived" }) },
      }),
    ).toBe("The thread is no longer active.");
    expect(
      await detail(
        codeStop,
        {},
        { refusesUnattendedRuns: "This sign-in does not cover unattended runs." },
      ),
    ).toBe("This sign-in does not cover unattended runs.");
    expect(await detail(codeStop, {}, { draining: true })).toMatch(/shutting down/);
    expect(
      await detail(chatStop, {
        chat: {
          readThread: () => folderlessThread(),
          readThreadView: () => folderlessView(ids.session),
          execute,
        },
      }),
    ).toBe("A newer message took the thread's next turn.");
    expect(
      await detail(chatStop, {
        chat: {
          readThread: () => folderlessThread({ lifecycle: "archived" }),
          readThreadView: () => folderlessView(ids.attempt),
          execute,
        },
      }),
    ).toBe("The thread is no longer active.");
    expect(executeOperation).not.toHaveBeenCalled();
    expect(startFirstTurn).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a Code continuation at admission when the thread moves again or a newer turn starts while the prompt is staged", async () => {
    const admitted = (
      _scope: unknown,
      command: CodeOperationCommand,
      options?: CodeOperationExecuteOptions,
    ): CodeOperationResult =>
      options?.admissionCurrent?.() === false
        ? {
            kind: "provider-turn-state",
            operationId: decodeCodeOperationId(String(command.operationId)),
            state: "failed",
            failure: {
              category: "unauthorized",
              message: "Turn admission is no longer current.",
            },
          }
        : {
            kind: "provider-turn-state",
            operationId: decodeCodeOperationId(String(command.operationId)),
            state: "running",
          };

    let provider = ids.target;
    const movedDuringStaging = setup({
      code: {
        readThread: () => checkoutThread({ providerInstanceId: provider }),
        stageEvidence: async () => {
          provider = ids.limited;
          return decodeCodeEvidenceReference({
            contentId: String(ids.content),
            digest: "a".repeat(64),
            byteLength: 11,
          });
        },
        executeOperation: admitted,
      },
    });
    await expect(movedDuringStaging.run(codeStop)).resolves.toEqual({
      kind: "not-continued",
      at: NOW,
      detail: "The thread moved to another account before it could continue.",
    });

    let works = [codeWork(ids.turn)];
    const replacedDuringStaging = setup({
      code: {
        readRuntimeWorks: () => works,
        stageEvidence: async () => {
          works = [codeWork(ids.turn), codeWork(ids.request)];
          return decodeCodeEvidenceReference({
            contentId: String(ids.content),
            digest: "a".repeat(64),
            byteLength: 11,
          });
        },
        executeOperation: admitted,
      },
    });
    await expect(replacedDuringStaging.run(codeStop)).resolves.toEqual({
      kind: "not-continued",
      at: NOW,
      detail: "A newer message took the thread's next turn.",
    });

    // The continuation's own turn, once journaled, is not a newer turn.
    let ownTurnStillCurrent: boolean | undefined;
    const continued = setup({
      code: {
        readRuntimeWorks: () => works,
        executeOperation: (scope, command, options) => {
          works = [codeWork(ids.turn), codeWork(String(command.operationId))];
          ownTurnStillCurrent = options?.admissionCurrent?.();
          return admitted(scope, command, options);
        },
      },
    });
    works = [codeWork(ids.turn)];
    await expect(continued.run(codeStop)).resolves.toEqual({ kind: "continued", at: NOW });
    expect(ownTurnStillCurrent).toBe(true);
  });

  it("says the thread did not continue when admission refuses the resend", async () => {
    const { run } = setup({
      code: {
        executeOperation: async () => {
          throw new Error("Project access changed.");
        },
      },
    });
    await expect(run(codeStop)).resolves.toEqual({
      kind: "not-continued",
      at: NOW,
      detail: "Project access changed.",
    });
  });

  it("records a reason the thread accepts when the refusal message is blank or padded", async () => {
    const blank = setup({
      code: {
        executeOperation: async () => {
          throw new Error("");
        },
      },
    });
    await expect(blank.run(codeStop)).resolves.toEqual({
      kind: "not-continued",
      at: NOW,
      detail: "The thread could not continue on the new account.",
    });
    const padded = setup({
      code: {
        executeOperation: async () => {
          throw new Error("  Project access changed.\n");
        },
      },
    });
    await expect(padded.run(codeStop)).resolves.toEqual({
      kind: "not-continued",
      at: NOW,
      detail: "Project access changed.",
    });
  });
});
