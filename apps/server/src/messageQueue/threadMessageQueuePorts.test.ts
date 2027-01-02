import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { cleanedUpWorktreeSentence } from "@octant/domain";
import {
  OCTANT_HARNESS_OFF_MESSAGE,
  OCTANT_HARNESS_OFF_POOL_MESSAGE,
} from "@octant/domain/octant-harness-policy";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Effect, ManagedRuntime, Queue, Schema, Stream } from "effect";
import {
  decodeThreadWithoutFolder,
  decodeFolderlessThreadCommand,
  decodeFolderlessThreadView,
  decodeCodeCheckoutIdentity,
  decodeCodeEvidenceReference,
  decodeCodeOperationCommand,
  decodeCodeOperationResult,
  decodeCodeOperationId,
  decodeCodeRuntimeWork,
  decodeThreadWithCheckout,
  decodeDesktopLeaseId,
  decodeEventActor,
  EventEnvelope,
  decodeMentionableThreadId,
  decodeProject,
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderObservedState,
  decodeProviderRuntimeEvent,
  decodeProviderSessionId,
  decodeStartFolderThreadTurnCommand,
  type MessageSender,
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueuePayload,
  decodeThreadQueueMessageId,
  decodeWindowId,
  decodeThreadWithFolderGrant,
  decodeFolderTurnState,
  ThreadMessageQueuePayload,
  type DeviceAccessLevel,
  type FolderTurnState,
  type Project,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import type { ProviderConnection, ProviderDriver } from "@octant/provider-sdk/driver";
import { FolderlessThreadService } from "../folderless/folderlessThreadService";
import { ResearchRouter } from "../folderless/research/researchRouter";
import { ThreadWorkService } from "../folderless/threadWorkService";
import { ContextHarnessService } from "../context/contextHarnessService";
import { makeProviderCapacityScheduler } from "../context/contextRuntime";
import { FOLDERLESS_SETTINGS_AGGREGATE_ID } from "../persistence/folderlessThreadProjection";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { ThreadMessageQueueService } from "./threadMessageQueueService";
import { createThreadMessageQueueAuthority } from "./threadMessageQueueAuthority";
import {
  checkoutTurnParked,
  createThreadMessageQueuePort,
  type ThreadMessageQueuePortDependencies,
} from "./threadMessageQueuePorts";

const threadId = decodeMentionableThreadId("92000000-0000-4000-8000-000000000001");
const windowId = decodeWindowId("92000000-0000-4000-8000-000000000002");
const thread = decodeThreadWithoutFolder({
  id: threadId,
  title: "Queued conversation",
  lifecycle: "active",
  providerInstanceId: "92000000-0000-4000-8000-000000000003",
  modelId: "model-a",
  researchEnabled: false,
  researchRouting: "automatic",
  personalityInstructions: "Be helpful.",
  version: 1,
  createdAt: "2026-10-03T12:00:00.000Z",
  updatedAt: "2026-10-03T12:00:00.000Z",
});

function setup() {
  let current = thread;
  const deps: ThreadMessageQueuePortDependencies = {
    persistence: {
      readThreadWithoutFolder: () => current,
      readFolderlessThreadView: () => undefined,
      readThreadWithCheckout: () => undefined,
      readCheckoutRuntimeWorks: () => [],
      readCodeCheckout: () => undefined,
      readProject: () => undefined,
      readProviderInstance: () => undefined,
    },
    journal: { replayAggregate: () => [] },
    turnUnderWay: () => false,
    chat: {
      read: () =>
        decodeFolderlessThreadView({
          thread: current,
          turns: [],
          contents: [],
          attachments: [],
          citations: [],
          workItems: [],
          workListVersion: 0,
          followUpVersion: 0,
          lastSequence: 0,
        }),
      execute: vi.fn(async () => undefined),
    },
    work: { readThread: () => undefined, listTurns: () => [], startFirstTurn: vi.fn() },
    code: {},
    isModeEnabled: () => true,
    isWindowLive: () => true,
    canAccess: () => true,
    attachments: {
      retain: () => ({ status: "retained" }),
      commit: () => undefined,
      release: async () => ({ status: "released" }),
      prepare: async () => true,
    },
  };
  return {
    deps,
    changeModel: () => {
      current = { ...current, modelId: decodeProviderModelId("model-b") };
    },
  };
}

describe("queued turn admission", () => {
  it("refuses Tools off on enqueue and after reopening the journal before touching messages, attachments or a runtime", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-queue-authority-"));
    const open = () => ManagedRuntime.make(makePersistenceLive({ dataDirectory }));
    let runtime = open();
    try {
      const store = await runtime.runPromise(Persistence);
      const restricted = decodeThreadWithoutFolder({
        ...thread,
        toolsOff: true,
        restartContinuationOff: true,
      });
      store.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: restricted.id },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "thread.created@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor: { kind: "local-user", actorId: windowId },
            occurredAt: restricted.createdAt,
            payload: { kind: "thread-created", thread: restricted },
          },
        ],
      });
      await runtime.dispose();
      runtime = open();
      const persistence = await runtime.runPromise(Persistence);
      expect(persistence.readThreadWithoutFolder(restricted.id)?.toolsOff).toBe(true);
      const { deps } = setup();
      const readFolderlessThreadView = vi.fn(persistence.readFolderlessThreadView);
      const readProviderInstance = vi.fn(persistence.readProviderInstance);
      const prepare = vi.fn(deps.attachments.prepare);
      const retain = vi.fn(deps.attachments.retain);
      const liveTurn = vi.fn(() => undefined);
      const port = createThreadMessageQueuePort({
        ...deps,
        persistence: { ...persistence, readFolderlessThreadView, readProviderInstance },
        attachments: { ...deps.attachments, prepare, retain },
        steering: {
          liveTurn,
          admit: () => ({ declined: () => undefined }),
          recordSteered: vi.fn(),
        },
      });
      const scope = { mode: "chat", threadId } as const;
      const message = {
        scope,
        windowId,
        messageId: decodeThreadQueueMessageId(randomUUID()),
        payload: { mode: "chat", prompt: "Continue" },
      } as const;
      expect(await port.inspect({ ...message, intent: "enqueue" })).toEqual({
        status: "held",
        reason: "not-found",
      });
      expect(port.retain({ ...message, reason: "restore" })).toMatchObject({ status: "refused" });
      expect(await port.reconcile(message)).toEqual({ status: "unknown" });
      expect(await port.steer?.(message)).toBe("unavailable");
      expect(
        await port.admit({ ...message, binding: "prior", signal: new AbortController().signal }),
      ).toEqual({ status: "refused", reason: "thread-unavailable" });
      for (const effect of [
        readFolderlessThreadView,
        readProviderInstance,
        retain,
        prepare,
        liveTurn,
        deps.chat.execute,
      ])
        expect(effect).not.toHaveBeenCalled();
    } finally {
      await runtime.dispose();
      rmSync(dataDirectory, { recursive: true, force: true });
    }
  });

  it("holds a paired device's queued message if its level is now Read only", async () => {
    const { deps } = setup();
    let level: DeviceAccessLevel = "full";
    const deviceId = decodeWindowId("92000000-0000-4000-8000-000000000006");
    const deviceAuthority = {
      isLocalWindowLive: () => false,
      isPairedDevice: (id: typeof deviceId) => String(id) === String(deviceId),
      deviceAccessLevel: () => level,
      localWindowCanAccess: () => false,
      projectType: () => undefined,
      hasActiveCheckoutProject: () => false,
      isPersonDevice: () => true,
    };
    const port = createThreadMessageQueuePort({
      ...deps,
      ...createThreadMessageQueueAuthority(deviceAuthority),
    });
    const scope = { mode: "chat", threadId } as const;
    const inspection = await port.inspect({ scope, windowId: deviceId, intent: "enqueue" });
    if (inspection.status === "held") throw new Error("Expected an admitted scope.");

    level = "read-only";
    expect(await port.inspect({ scope, windowId: deviceId, intent: "read" })).toMatchObject({
      status: "ready",
    });
    expect(await port.inspect({ scope, windowId: deviceId, intent: "enqueue" })).toEqual({
      status: "held",
      reason: "unauthorized",
    });
    expect(
      await port.admit({
        scope,
        windowId: deviceId,
        messageId: decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000004"),
        binding: inspection.binding,
        payload: { mode: "chat", prompt: "Queued follow-up" },
        signal: new AbortController().signal,
      }),
    ).toEqual({ status: "refused", reason: "authority-revoked" });
    expect(deps.chat.execute).not.toHaveBeenCalled();
  });

  it("holds a waiting instruction once the agent that wrote it may not reach the thread", async () => {
    const { deps } = setup();
    let stands = true;
    const senderStands = vi.fn(() => stands);
    const port = createThreadMessageQueuePort({ ...deps, senderStands });
    const scope = { mode: "chat", threadId } as const;
    const inspection = await port.inspect({ scope, windowId, intent: "enqueue" });
    if (inspection.status === "held") throw new Error("Expected an admitted scope.");
    const admit = (sender: MessageSender | undefined) =>
      port.admit({
        scope,
        windowId,
        messageId: decodeThreadQueueMessageId(randomUUID()),
        binding: inspection.binding,
        payload: { mode: "chat", prompt: "Queued follow-up" },
        signal: new AbortController().signal,
        ...(sender === undefined ? {} : { sender }),
      });
    const coordinator = { kind: "coordinator", threadId: randomUUID() } as MessageSender;
    stands = false;
    expect(await admit(coordinator)).toEqual({ status: "refused", reason: "authority-revoked" });
    expect(deps.chat.execute).not.toHaveBeenCalled();
    // What the person wrote waits on nobody's relationship.
    await admit(undefined);
    expect(deps.chat.execute).toHaveBeenCalledTimes(1);
  });

  it("waits for Chat completion cleanup before dispatching at the current journal version", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-queue-version-"));
    const runtime = ManagedRuntime.make(makePersistenceLive({ dataDirectory }));
    const completion = Promise.withResolvers<void>();
    let firstTurn: Promise<unknown> | undefined;
    try {
      const persistence = await runtime.runPromise(Persistence);
      const now = thread.createdAt;
      const clock = () => now;
      const probe = decodeProviderObservedState({
        instanceId: thread.providerInstanceId,
        readiness: "ready",
        processState: "running",
        observedAt: now,
        models: [
          {
            id: thread.modelId,
            displayName: "Queue fixture",
            contextLimit: 8_000,
            reasoning: "unsupported",
            inputModalities: ["text"],
            options: [],
            source: "discovered",
            verification: "verified",
          },
        ],
        capabilities: {
          streaming: "supported",
          resume: "unsupported",
          interruption: "supported",
          approvals: "unsupported",
          userQuestions: "unsupported",
          reasoning: "unsupported",
          usage: "unsupported",
          toolActivity: "unsupported",
          fileChanges: "unsupported",
          diffs: "unsupported",
          taskProgress: "unsupported",
          nativeChildAgents: "unsupported",
          harnessAutoReview: "unsupported",
          nativeAttachments: "unsupported",
          nativeWebResearch: "unsupported",
          appManagedTools: "unsupported",
          citations: "unsupported",
        },
      });
      const driver: ProviderDriver = {
        kind: "openai-compatible",
        probe: () => Effect.succeed(probe),
        acquire: () =>
          Effect.gen(function* () {
            const events = yield* Queue.unbounded<ProviderRuntimeEvent>();
            return {
              subscribe: Effect.succeed(Stream.fromQueue(events)),
              start: (input) => Effect.succeed({ sessionId: input.sessionId }),
              resume: (input) => Effect.succeed({ sessionId: input.sessionId }),
              send: (input) =>
                Effect.gen(function* () {
                  const common = {
                    instanceId: probe.instanceId,
                    sessionId: input.sessionId,
                    correlationId: randomUUID(),
                    occurredAt: now,
                  };
                  yield* Queue.offer(
                    events,
                    decodeProviderRuntimeEvent({
                      ...common,
                      sequence: 1,
                      kind: "text-delta",
                      text: "Fixture reply",
                    }),
                  );
                  yield* Queue.offer(
                    events,
                    decodeProviderRuntimeEvent({
                      ...common,
                      sequence: 2,
                      kind: "completed",
                    }),
                  );
                }),
              interrupt: () => Effect.void,
              stop: () => Effect.void,
              answerApproval: () => Effect.void,
              answerUserInput: () => Effect.void,
              answerTool: () => Effect.void,
            };
          }),
      };
      persistence.journal.append({
        aggregate: {
          aggregateType: "text-settings",
          aggregateId: FOLDERLESS_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "text.settings-updated@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor: { kind: "system", actorId: windowId },
            occurredAt: now,
            payload: {
              kind: "settings-updated",
              settings: {
                defaultProviderInstanceId: thread.providerInstanceId,
                defaultModelId: thread.modelId,
                defaultResearchEnabled: false,
                defaultResearchRouting: "automatic",
                defaultPersonalityInstructions: "Be concise.",
                version: 1,
                updatedAt: now,
              },
            },
          },
        ],
      });
      const options = { persistence, uuid: randomUUID, clock };
      let returnAllowed = false;
      const validateReturn = vi.fn(async () => {
        if (!returnAllowed) throw new Error("purged reference");
        return "Exact returned answer provenance; no execution authority.";
      });
      const chat = new FolderlessThreadService({
        resolveSideChatReturns: validateReturn,
        ...options,
        dataDirectory,
        driver: () => driver,
        contextHarness: new ContextHarnessService(options),
        threadWork: new ThreadWorkService(options),
        capacityScheduler: makeProviderCapacityScheduler({
          now: () => Date.parse(now),
          random: () => 0.5,
          maxRetryJitterMs: 0,
          ambiguousReservationTtlMs: 60_000,
        }),
        researchRouter: new ResearchRouter({
          webSearch: { search: async () => ({ query: "", backend: "searxng", results: [] }) },
        }),
        turnTimeoutMs: 5_000,
        nativeHarness: {
          contextFor: () => [],
          turnStarted: () => undefined,
          turnCompleted: () => completion.promise,
        },
      });
      const created = await chat.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Queue version",
      });
      if (created.kind !== "thread-created") throw new Error("Expected a text thread.");
      firstTurn = chat.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "First message",
      });
      await expect
        .poll(() => chat.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome)
        .toBe("completed");
      const completed = chat.read(created.thread.id);
      expect(completed.turns[0]?.attempts.at(-1)?.outcome).toBe("completed");
      expect(persistence.readThreadWithoutFolder(created.thread.id)?.version).toBeLessThan(
        completed.thread.version,
      );
      const { deps } = setup();
      const port = createThreadMessageQueuePort({
        ...deps,
        persistence,
        journal: persistence.journal,
        chat,
        turnUnderWay: () => chat.turnUnderWay(created.thread.id),
      });
      const scope = {
        mode: "chat",
        threadId: decodeMentionableThreadId(created.thread.id),
      } as const;
      const inspection = await port.inspect({ scope, windowId, intent: "enqueue" });
      expect(inspection).toMatchObject({ status: "busy", tail: { status: "completed" } });
      if (inspection.status === "held") throw new Error("Expected an admitted scope.");
      completion.resolve();
      await firstTurn;
      expect(await port.inspect({ scope, windowId, intent: "dispatch" })).toMatchObject({
        status: "ready",
      });
      const messageId = decodeThreadQueueMessageId(randomUUID());
      const sideChatReturns = [
        {
          sidecarThreadId: decodeMentionableThreadId(String(thread.id)),
          sourceThreadId: scope.threadId,
          sourceMode: "chat" as const,
          turnId: randomUUID(),
          attemptId: randomUUID(),
          answerDigest: "a".repeat(64),
        },
      ];
      const admission = {
        scope,
        windowId,
        messageId,
        binding: inspection.binding,
        payload: { mode: "chat" as const, prompt: "Queued follow-up", sideChatReturns },
        signal: new AbortController().signal,
      };
      expect(await port.admit(admission)).toEqual({ status: "unknown" });
      expect(chat.read(created.thread.id).turns).toHaveLength(1);
      expect(validateReturn).toHaveBeenCalledWith({
        references: sideChatReturns,
        readerThreadId: String(created.thread.id),
        mode: "chat",
        windowId,
      });
      returnAllowed = true;
      expect(
        await port.admit({
          scope,
          windowId,
          messageId,
          binding: inspection.binding,
          payload: { mode: "chat", prompt: "Queued follow-up", sideChatReturns },
          signal: new AbortController().signal,
        }),
      ).toEqual({ status: "accepted" });
      await expect
        .poll(() => port.reconcile({ scope, messageId }))
        .toEqual({ status: "completed" });
      expect(chat.read(created.thread.id).turns).toMatchObject([
        { sequence: 1 },
        { sequence: 2, submissionId: messageId, sideChatReturns },
      ]);
    } finally {
      completion.resolve();
      await firstTurn;
      await runtime.dispose();
      rmSync(dataDirectory, { recursive: true, force: true });
    }
  });

  it.each(["work", "code"] as const)(
    "starts queued %s messages through ordinary admission with the recorded identity",
    async (mode) => {
      const { deps } = setup();
      const now = thread.createdAt;
      const projectId = "92000000-0000-4000-8000-000000000010";
      const bindingRevisionId = "92000000-0000-4000-8000-000000000011";
      const checkoutId = "92000000-0000-4000-8000-000000000012";
      const repositoryId = `repo_${"b".repeat(64)}`;
      const binding = { canonicalRoot: "/workspace/project" };
      const project = decodeProject({
        id: projectId,
        name: "Project",
        type: mode,
        lifecycle: "active",
        pinned: false,
        rank: "0/1",
        version: 1,
        createdAt: now,
        updatedAt: now,
        binding,
        bindingHistory: [
          {
            revisionId: bindingRevisionId,
            revision: 1,
            currentBinding: binding,
            actor: { kind: "local-user", actorId: windowId },
            changedAt: now,
          },
        ],
        ...(mode === "code" ? { codeAccessPersistence: "current-session" } : {}),
      });
      const fields = {
        id: threadId,
        projectId,
        bindingRevisionId,
        title: "Queued work",
        lifecycle: "active",
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      const folderThread = decodeThreadWithFolderGrant({ ...fields, workingDirectory: "docs" });
      let folderTurns: ReadonlyArray<FolderTurnState> = [];
      const replay = vi.fn<ThreadMessageQueuePortDependencies["journal"]["replayAggregate"]>(
        () => [],
      );
      const checkoutThread = decodeThreadWithCheckout({
        ...fields,
        checkoutId,
        repositoryId,
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: "feature/queued-work",
          remoteName: "origin",
          proposedBaseRepository: "octant/octant",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: now,
        },
      });
      const startFirstTurn = vi.fn<ThreadMessageQueuePortDependencies["work"]["startFirstTurn"]>(
        async (_window, raw) => {
          const command = decodeStartFolderThreadTurnCommand(raw);
          return {
            kind: "accepted",
            turn: decodeFolderTurnState({
              requestId: command.requestId,
              threadId: command.threadId,
              turnId: command.turnId,
              projectId,
              authority: command.authority,
              prompt: command.prompt,
              status: "accepted",
              transcript: [],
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
              acceptedAt: now,
              updatedAt: now,
            }),
          };
        },
      );
      const executeOperation = vi.fn<
        NonNullable<ThreadMessageQueuePortDependencies["code"]["executeOperation"]>
      >(async (_window, command) =>
        decodeCodeOperationResult({
          kind: "provider-turn-state",
          operationId: command.operationId,
          state: "running",
        }),
      );
      let preparing = true;
      const port = createThreadMessageQueuePort({
        ...deps,
        turnUnderWay: (scope) => preparing && scope.mode === mode && scope.threadId === threadId,
        journal: { replayAggregate: replay },
        persistence: {
          ...deps.persistence,
          readProject: () => project,
          readThreadWithCheckout: () => checkoutThread,
          readCodeCheckout: () =>
            decodeCodeCheckoutIdentity({
              id: checkoutId,
              repositoryId,
              kind: "plain-folder",
              availability: "available",
              head: { kind: "none" },
              observedAt: now,
            }),
        },
        work: {
          ...deps.work,
          readThread: () => folderThread,
          listTurns: () => folderTurns,
          startFirstTurn,
        },
        code: {
          executeOperation,
          stageEvidence: () =>
            decodeCodeEvidenceReference({
              contentId: checkoutId,
              digest: "a".repeat(64),
              byteLength: 8,
            }),
        },
      });
      const scope = { mode, threadId };
      const messageId = decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000004");
      const sideChatReturns = [
        {
          sidecarThreadId: threadId,
          sourceThreadId: threadId,
          sourceMode: mode,
          turnId: threadId,
          attemptId: threadId,
          answerDigest: "b".repeat(64),
        },
      ];
      const codeOperationId = decodeCodeOperationId("92000000-0000-4000-8000-000000000005");
      const desktopDestination = {
        kind: "desktop-lease" as const,
        leaseId: decodeDesktopLeaseId("92000000-0000-4000-8000-000000000006"),
      };
      expect(await port.inspect({ scope, windowId, intent: "dispatch" })).toMatchObject({
        status: "busy",
      });
      preparing = false;
      const inspection = await port.inspect({ scope, windowId, intent: "enqueue" });
      if (inspection.status !== "ready")
        throw new Error("Expected the previous turn to be released.");
      expect(
        await port.admit({
          scope,
          windowId,
          messageId,
          ...(mode === "code" ? { codeOperationId } : {}),
          binding: inspection.binding,
          coordinatorScopeOrigin: { deviceId: String(windowId) },
          payload: {
            mode,
            prompt: "Continue",
            threadMentionIds: [threadId],
            sideChatReturns,
            ...(mode === "code" ? { computerUseDestination: desktopDestination } : {}),
            typedByPerson: true,
          },
          signal: new AbortController().signal,
        }),
      ).toEqual({ status: "accepted" });
      if (mode === "work") {
        expect(startFirstTurn).toHaveBeenCalledWith(
          windowId,
          expect.objectContaining({
            requestId: messageId,
            turnId: messageId,
            sideChatReturns,
            authority: expect.objectContaining({
              confinementPosture: "project-root-confined",
              workingDirectory: "docs",
            }),
          }),
          // What the person typed is passed as the dispatching context, never as
          // a field of the command the person's route would have to vouch for.
          expect.objectContaining({
            admissionCurrent: expect.any(Function),
            typedByPerson: true,
          }),
        );
        const accepted = await startFirstTurn.mock.results[0]?.value;
        if (accepted?.kind !== "accepted") throw new Error("Expected Work admission.");
        const guard = startFirstTurn.mock.calls[0]?.[2]?.admissionCurrent;
        folderTurns = [accepted.turn];
        expect(guard?.()).toBe(true);
        folderTurns = [decodeFolderTurnState({ ...accepted.turn, status: "cancelled" })];
        expect(guard?.()).toBe(false);
        folderTurns = [
          decodeFolderTurnState({
            ...accepted.turn,
            turnId: "92000000-0000-4000-8000-000000000099",
          }),
        ];
        expect(guard?.()).toBe(false);
        folderTurns = folderTurns.map((turn) =>
          decodeFolderTurnState({ ...turn, status: "cancelled" }),
        );
        expect(guard?.()).toBe(false);
      } else {
        expect(executeOperation).toHaveBeenCalledWith(
          windowId,
          expect.objectContaining({
            operationId: codeOperationId,
            sessionId: codeOperationId,
            checkoutId,
            threadMentionIds: [threadId],
            sideChatReturns,
            computerUseDestination: desktopDestination,
          }),
          expect.objectContaining({
            admissionCurrent: expect.any(Function),
            typedByPerson: true,
            // The host may send it under its own id, so the turn is told whose it is.
            coordinatorScopeOrigin: { deviceId: String(windowId) },
          }),
        );
        const event = (sequence: number, payload: unknown) =>
          Schema.decodeUnknownSync(EventEnvelope)({
            eventId: messageId,
            globalSequence: sequence,
            aggregateType: "code-operation",
            aggregateId: codeOperationId,
            aggregateVersion: sequence,
            eventName: "thread.checkout.operation-event-recorded@1",
            eventVersion: 1,
            hostId: "local",
            correlationId: messageId,
            actor: { kind: "local-user", actorId: windowId },
            occurredAt: now,
            payload: {
              threadId,
              operationId: codeOperationId,
              cursor: sequence,
              occurredAt: now,
              event: payload,
            },
          });
        const started = event(1, {
          kind: "conversation-turn-started",
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
          sessionId: codeOperationId,
          prompt: { contentId: checkoutId, digest: "a".repeat(64), byteLength: 8 },
        });
        replay.mockReturnValue([started]);
        expect(await port.reconcile({ scope, messageId, codeOperationId })).toEqual({
          status: "unknown",
        });
        replay.mockReturnValue([
          started,
          event(2, {
            kind: "operation-result",
            result: {
              kind: "provider-turn-state",
              operationId: codeOperationId,
              state: "failed",
            },
          }),
        ]);
        expect(await port.reconcile({ scope, messageId, codeOperationId })).toEqual({
          status: "failed",
        });
        for (const kind of ["provider-turn-state", "operation-failed"]) {
          replay.mockReturnValue([
            started,
            event(2, {
              kind: "operation-result",
              result: {
                kind,
                operationId: codeOperationId,
                ...(kind === "provider-turn-state" ? { state: "failed" } : {}),
                admission: "refused",
                failure: { category: "unauthorized", message: "Admission was revoked." },
              },
            }),
          ]);
          expect(await port.reconcile({ scope, messageId, codeOperationId })).toEqual({
            status: "not-admitted",
          });
        }
        replay.mockReturnValue([
          started,
          event(2, {
            kind: "operation-result",
            result: {
              kind: "operation-failed",
              operationId: codeOperationId,
              failure: { category: "unavailable", message: "Provider preparation failed." },
            },
          }),
        ]);
        expect(await port.reconcile({ scope, messageId, codeOperationId })).toEqual({
          status: "failed",
        });
        expect(replay).toHaveBeenLastCalledWith(
          expect.objectContaining({ aggregateId: codeOperationId }),
        );
      }
    },
  );

  it("acknowledges a journaled Chat send before the reply finishes and preserves submission identity", async () => {
    const { deps } = setup();
    const execute: ThreadMessageQueuePortDependencies["chat"]["execute"] = vi.fn(
      (_command, context) => {
        context?.onTurnAccepted?.();
        return new Promise(() => undefined);
      },
    );
    const port = createThreadMessageQueuePort({ ...deps, chat: { ...deps.chat, execute } });
    const scope = { mode: "chat", threadId } as const;
    const inspection = await port.inspect({ scope, windowId, intent: "enqueue" });
    if (inspection.status === "held") throw new Error("Expected an admitted scope.");
    const messageId = decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000004");
    expect(
      await port.admit({
        scope,
        windowId,
        messageId,
        binding: inspection.binding,
        payload: {
          mode: "chat",
          prompt: "Continue with the next part.",
          contextInputPolicy: "text-only",
          threadMentionIds: [threadId],
        },
        signal: new AbortController().signal,
      }),
    ).toEqual({ status: "accepted" });
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.text.sendTurn,
        submissionId: messageId,
        prompt: "Continue with the next part.",
        contextInputPolicy: "text-only",
        threadMentionIds: [threadId],
        expectedVersion: thread.version,
      }),
      expect.objectContaining({ windowId }),
    );
  });

  it("rechecks a revoked grant after reading queued attachments", async () => {
    const { deps } = setup();
    let live = true;
    const execute = vi.fn(deps.chat.execute);
    const port = createThreadMessageQueuePort({
      ...deps,
      chat: { ...deps.chat, execute },
      isWindowLive: () => live,
      attachments: {
        ...deps.attachments,
        prepare: async () => {
          live = false;
          return true;
        },
      },
    });
    const scope = { mode: "chat", threadId } as const;
    const inspection = await port.inspect({ scope, windowId, intent: "enqueue" });
    if (inspection.status === "held") throw new Error("Expected an admitted scope.");
    expect(
      await port.admit({
        scope,
        windowId,
        messageId: decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000004"),
        binding: inspection.binding,
        payload: { mode: "chat", prompt: "Keep going." },
        signal: new AbortController().signal,
      }),
    ).toEqual({ status: "refused", reason: "authority-revoked" });
    expect(execute).not.toHaveBeenCalled();
  });
  it("holds a queued message back while the thread's session compacts, and releases it after", async () => {
    const { deps } = setup();
    let compacting = true;
    const port = createThreadMessageQueuePort({ ...deps, compacting: () => compacting });
    const input = { scope: { mode: "chat", threadId }, windowId, intent: "dispatch" } as const;

    // Busy, not held: the queue waits as it waits for a running turn, and
    // nothing asks the person to resume it.
    expect(await port.inspect(input)).toMatchObject({ status: "busy" });
    compacting = false;
    expect(await port.inspect(input)).toMatchObject({ status: "ready" });
  });

  it("holds a folder thread's queue while a person's Done mark stands, and releases it after reactivation", async () => {
    const { deps } = setup();
    const now = thread.createdAt;
    const projectId = "92000000-0000-4000-8000-000000000010";
    const bindingRevisionId = "92000000-0000-4000-8000-000000000011";
    const binding = { canonicalRoot: "/workspace/project" };
    const project = decodeProject({
      id: projectId,
      name: "Project",
      type: "work",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
      binding,
      bindingHistory: [
        {
          revisionId: bindingRevisionId,
          revision: 1,
          currentBinding: binding,
          actor: { kind: "local-user", actorId: windowId },
          changedAt: now,
        },
      ],
    });
    const active = decodeThreadWithFolderGrant({
      id: threadId,
      projectId,
      bindingRevisionId,
      title: "Queued work",
      lifecycle: "active",
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    let folderThread = decodeThreadWithFolderGrant({ ...active, completionConfirmed: true });
    const startFirstTurn = vi.fn<ThreadMessageQueuePortDependencies["work"]["startFirstTurn"]>();
    const port = createThreadMessageQueuePort({
      ...deps,
      persistence: { ...deps.persistence, readProject: () => project },
      work: { readThread: () => folderThread, listTurns: () => [], startFirstTurn },
    });
    const scope = { mode: "work", threadId } as const;
    const held = { status: "held", reason: "thread-unavailable" };

    for (const intent of ["enqueue", "dispatch", "resume"] as const)
      expect(await port.inspect({ scope, windowId, intent })).toEqual(held);
    // What the queue already holds stays readable and removable.
    expect(await port.inspect({ scope, windowId, intent: "read" })).toMatchObject({
      status: "ready",
    });
    expect(
      await port.admit({
        scope,
        windowId,
        messageId: decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000004"),
        binding: "previous binding",
        payload: { mode: "work", prompt: "Continue." },
        signal: new AbortController().signal,
      }),
    ).toEqual({ status: "refused", reason: "thread-unavailable" });
    expect(startFirstTurn).not.toHaveBeenCalled();

    folderThread = decodeThreadWithFolderGrant({ ...active, version: 3 });
    expect(await port.inspect({ scope, windowId, intent: "dispatch" })).toMatchObject({
      status: "ready",
    });
  });

  it.each([
    ["chat", OCTANT_HARNESS_OFF_MESSAGE],
    ["chat", OCTANT_HARNESS_OFF_POOL_MESSAGE],
    ["work", OCTANT_HARNESS_OFF_MESSAGE],
  ] as const)(
    "reads a %s send as refused while Octant Harness is off, and as unknown after another error (%s)",
    async (mode, refusal) => {
      const { deps } = setup();
      const folderThread = decodeThreadWithFolderGrant({
        id: threadId,
        projectId: "92000000-0000-4000-8000-000000000010",
        bindingRevisionId: "92000000-0000-4000-8000-000000000011",
        title: "Queued work",
        lifecycle: "active",
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        version: 1,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
      });
      let error = new Error(refusal);
      const send = vi.fn(async () => {
        throw error;
      });
      const port = createThreadMessageQueuePort({
        ...deps,
        persistence: {
          ...deps.persistence,
          readProject: () => ({ lifecycle: "active" }) as Project,
        },
        chat: { ...deps.chat, execute: send },
        work: { readThread: () => folderThread, listTurns: () => [], startFirstTurn: send },
      });
      const scope = { mode, threadId };
      const inspection = await port.inspect({ scope, windowId, intent: "dispatch" });
      if (inspection.status === "held") throw new Error("Expected an admitted scope.");
      const message = {
        scope,
        windowId,
        messageId: decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000004"),
        binding: inspection.binding,
        payload: decodeThreadMessageQueuePayload({ mode, prompt: "Continue." }),
        signal: new AbortController().signal,
      };

      expect(await port.admit(message)).toEqual({ status: "refused", reason: "admission-refused" });
      error = new Error("The connection closed.");
      expect(await port.admit(message)).toEqual({ status: "unknown" });
      expect(send).toHaveBeenCalledTimes(2);
    },
  );

  it("requires the original live window and refuses a disabled mode", async () => {
    const { deps } = setup();
    const input = { scope: { mode: "chat", threadId }, windowId, intent: "enqueue" } as const;
    expect(
      await createThreadMessageQueuePort({ ...deps, isWindowLive: () => false }).inspect(input),
    ).toEqual({ status: "held", reason: "authority-revoked" });
    expect(
      await createThreadMessageQueuePort({ ...deps, isModeEnabled: () => false }).inspect(input),
    ).toEqual({ status: "held", reason: "thread-unavailable" });
  });

  it("keeps an unavailable thread's reason when admission is refused", async () => {
    const { deps } = setup();
    const port = createThreadMessageQueuePort({ ...deps, isModeEnabled: () => false });
    expect(
      await port.admit({
        scope: { mode: "chat", threadId },
        windowId,
        messageId: decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000004"),
        binding: "previous binding",
        payload: { mode: "chat", prompt: "Continue." },
        signal: new AbortController().signal,
      }),
    ).toEqual({ status: "refused", reason: "thread-unavailable" });
  });

  it("changes the admission binding when the selected model changes", async () => {
    const { deps, changeModel } = setup();
    const port = createThreadMessageQueuePort(deps);
    const input = { scope: { mode: "chat", threadId }, windowId, intent: "read" } as const;
    const before = await port.inspect(input);
    changeModel();
    const after = await port.inspect(input);
    expect(before.status).toBe("ready");
    expect(after.status).toBe("ready");
    if (before.status !== "held" && after.status !== "held")
      expect(after.binding).not.toBe(before.binding);
  });
  it("keeps a binding across provider renames while detecting configuration changes", async () => {
    const { deps } = setup();
    let provider = decodeProviderInstance({
      id: thread.providerInstanceId,
      displayName: "My provider",
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      driverKind: "codex",
      configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/agent" },
    });
    const port = createThreadMessageQueuePort({
      ...deps,
      persistence: { ...deps.persistence, readProviderInstance: () => provider },
    });
    const input = { scope: { mode: "chat", threadId }, windowId, intent: "read" } as const;
    const before = await port.inspect(input);
    provider = decodeProviderInstance({ ...provider, displayName: "Renamed", version: 2 });
    expect(await port.inspect(input)).toEqual(before);
    provider = decodeProviderInstance({ ...provider, enabled: false, version: 3 });
    expect(await port.inspect(input)).not.toEqual(before);
  });
});

/**
 * A field the queue takes and a mode's own start does not would leave the
 * message held for good, after the sender was told it was sent.
 */
describe("every field a queued message can carry", () => {
  const now = thread.createdAt;
  const id = (suffix: number) =>
    `93000000-0000-4000-8000-${String(suffix).padStart(12, "0")}` as const;
  const projectId = id(1);
  const bindingRevisionId = id(2);
  const checkoutId = id(3);
  const digest = "a".repeat(64);
  const skill = {
    kind: "skill",
    skillId: `bundled:octant:review:sha256:${digest}`,
    packageDigest: `sha256:${digest}`,
    catalogEpoch: `sha256:${"c".repeat(64)}`,
    origin: { kind: "turn", reference: "turn-1" },
  };
  const everyField: Readonly<Record<string, unknown>> = {
    prompt: "Change only node b.",
    typedByPerson: true,
    contextInputPolicy: "preserve",
    attachmentIds: [id(4)],
    previewSelections: [
      {
        id: id(5),
        displayName: "report.pdf",
        selection: {
          kind: "pdf",
          targetId: id(6),
          sourceVersion: { contentSha256: digest, byteSize: 1_024, observedAt: now },
          page: 2,
        },
      },
    ],
    canvasSelections: [
      {
        id: id(7),
        canvasId: id(8),
        versionId: id(9),
        sequence: 3,
        displayName: "Launch board",
        scope: "element",
        target: { kind: "node", blockId: "diagram-1", nodeId: "b", label: "Report" },
      },
    ],
    extensionSelections: [skill],
    computerUseSelection: skill,
    computerUseDestination: { kind: "desktop-lease", leaseId: id(10) },
    threadMentionIds: [id(11)],
    sideChatReturns: [
      {
        sidecarThreadId: id(12),
        sourceThreadId: threadId,
        sourceMode: "chat",
        turnId: id(13),
        attemptId: id(14),
        answerDigest: digest,
      },
    ],
    fileMentionPaths: ["src/report.ts"],
    reviewFindingReferences: [
      { threadId, checkoutId, findingId: id(15), version: 1, anchorDigest: digest },
    ],
    executionPolicy: "approval-gated",
  };
  const binding = { canonicalRoot: "/workspace/project" };
  const project = (type: "work" | "code") =>
    decodeProject({
      id: projectId,
      name: "Project",
      type,
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
      binding,
      bindingHistory: [
        {
          revisionId: bindingRevisionId,
          revision: 1,
          currentBinding: binding,
          actor: { kind: "local-user", actorId: windowId },
          changedAt: now,
        },
      ],
      ...(type === "code" ? { codeAccessPersistence: "current-session" } : {}),
    });
  const fields = {
    id: threadId,
    projectId,
    bindingRevisionId,
    title: "Board",
    lifecycle: "active",
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  const repositoryId = `repo_${"b".repeat(64)}`;

  /** Sends one message carrying every field its mode's queue takes, and returns the start it became. */
  async function start(mode: "chat" | "work" | "code") {
    const member = ThreadMessageQueuePayload.members.find(
      (candidate) => String(candidate.fields.mode.literal) === mode,
    );
    if (member === undefined) throw new Error(`The queue takes no ${mode} message.`);
    const names = Object.keys(member.fields).filter((name) => name !== "mode");
    // A field added to the queue needs a value here, and so a place in the start below.
    expect(Object.keys(everyField)).toEqual(expect.arrayContaining(names));
    const payload = decodeThreadMessageQueuePayload({
      mode,
      ...Object.fromEntries(names.map((name) => [name, everyField[name]])),
    });
    const { deps } = setup();
    const starts: unknown[] = [];
    const port = createThreadMessageQueuePort({
      ...deps,
      persistence: {
        ...deps.persistence,
        readProject: () => (mode === "chat" ? undefined : project(mode)),
        readThreadWithCheckout: () =>
          mode === "code"
            ? decodeThreadWithCheckout({
                ...fields,
                checkoutId,
                repositoryId,
                executionPolicy: "approval-gated",
                permissionPersistence: "current-session",
                deliveryTarget: {
                  branchIntent: "feature/board",
                  remoteName: "origin",
                  proposedBaseRepository: "octant/octant",
                  proposedBaseBranch: "main",
                  outcomeKind: "local-implementation",
                  confirmedAt: now,
                },
              })
            : undefined,
        readCodeCheckout: () =>
          decodeCodeCheckoutIdentity({
            id: checkoutId,
            repositoryId,
            kind: "plain-folder",
            availability: "available",
            head: { kind: "none" },
            observedAt: now,
          }),
      },
      chat: {
        ...deps.chat,
        execute: async (command, options) => {
          starts.push(decodeFolderlessThreadCommand(command));
          options?.onTurnAccepted?.({} as never);
        },
      },
      work: {
        readThread: () => decodeThreadWithFolderGrant(fields),
        listTurns: () => [],
        startFirstTurn: async (_window, command) => {
          starts.push(decodeStartFolderThreadTurnCommand(command));
          return { kind: "accepted" } as never;
        },
      },
      code: {
        stageEvidence: async () =>
          decodeCodeEvidenceReference({ contentId: id(16), digest, byteLength: 19 }),
        executeOperation: async (_window, command) => {
          starts.push(decodeCodeOperationCommand(command));
          return decodeCodeOperationResult({
            kind: "provider-turn-state",
            operationId: command.operationId,
            state: "running",
          });
        },
      },
    });
    const scope = { mode, threadId } as const;
    const inspection = await port.inspect({ scope, windowId, intent: "enqueue" });
    if (inspection.status === "held") throw new Error(`Held: ${inspection.reason}`);
    const result = await port.admit({
      scope,
      windowId,
      messageId: decodeThreadQueueMessageId(id(18)),
      binding: inspection.binding,
      payload,
      signal: new AbortController().signal,
    });
    return { result, starts, payload };
  }

  it.each(["chat", "work", "code"] as const)(
    "reaches the turn a %s message starts",
    async (mode) => {
      const { result, starts, payload } = await start(mode);
      expect(result).toEqual({ status: "accepted" });
      expect(starts).toHaveLength(1);
      // The prompt is staged as evidence in Code, and the person's claim travels beside the command.
      const { mode: _mode, prompt: _prompt, typedByPerson: _typed, ...carried } = payload;
      expect(Object.keys(carried)).toContain("canvasSelections");
      expect(starts[0]).toMatchObject(carried);
    },
  );
});

describe("ordinary failure", () => {
  it("names only a turn its mode recorded as failed an ordinary failure", async () => {
    const { deps } = setup();
    const now = thread.createdAt;
    const projectId = "92000000-0000-4000-8000-000000000010";
    const bindingRevisionId = "92000000-0000-4000-8000-000000000011";
    const messageId = decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000004");
    const folderThread = decodeThreadWithFolderGrant({
      id: threadId,
      projectId,
      bindingRevisionId,
      title: "Queued work",
      lifecycle: "active",
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const turn = (status: FolderTurnState["status"]) =>
      decodeFolderTurnState({
        requestId: messageId,
        threadId,
        turnId: messageId,
        projectId,
        authority: {
          hostId: "local",
          projectId,
          bindingRevisionId,
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
        },
        prompt: "Continue.",
        status,
        transcript: [],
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
        acceptedAt: now,
        updatedAt: now,
      });
    let turns: ReadonlyArray<FolderTurnState> = [];
    const port = createThreadMessageQueuePort({
      ...deps,
      work: { readThread: () => folderThread, listTurns: () => turns, startFirstTurn: vi.fn() },
    });
    const scope = { mode: "work", threadId } as const;
    const tail = async () => {
      const inspected = await port.inspect({ scope, windowId, intent: "read" });
      return inspected.status === "held" ? undefined : inspected.tail;
    };

    turns = [turn("failed")];
    expect(await tail()).toEqual({ id: messageId, status: "failed", ordinaryFailure: true });
    expect(await port.reconcile({ scope, messageId })).toEqual({
      status: "failed",
      ordinaryFailure: true,
    });

    // A turn a restart or a person cut short, and one a person cancelled,
    // are not failures the queue may pass by itself.
    turns = [
      decodeFolderTurnState({
        ...turn("failed"),
        failure: { category: "interrupted", message: "Octant restarted." },
      }),
    ];
    expect(await tail()).toEqual({ id: messageId, status: "failed" });
    expect(await port.reconcile({ scope, messageId })).toEqual({ status: "failed" });
    turns = [turn("cancelled")];
    expect(await tail()).toEqual({ id: messageId, status: "cancelled" });
    expect(await port.reconcile({ scope, messageId })).toEqual({ status: "cancelled" });
  });
});

describe("a turn parked on a usage limit", () => {
  const now = thread.createdAt;
  const projectId = "92000000-0000-4000-8000-000000000010";
  const bindingRevisionId = "92000000-0000-4000-8000-000000000011";
  const stopId = "92000000-0000-4000-8000-000000000020";
  const personal = "92000000-0000-4000-8000-000000000021";
  const moved = {
    providerInstanceId: personal,
    providerHandoff: {
      previousProviderInstanceId: thread.providerInstanceId,
      previousModelId: thread.modelId,
      nextProviderInstanceId: personal,
      nextModelId: thread.modelId,
      changedAt: now,
      releasedStopId: stopId,
    },
  };
  const binding = { canonicalRoot: "/workspace/project" };
  const project = (type: "work" | "code") =>
    decodeProject({
      id: projectId,
      name: "Project",
      type,
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
      binding,
      bindingHistory: [
        {
          revisionId: bindingRevisionId,
          revision: 1,
          currentBinding: binding,
          actor: { kind: "local-user", actorId: windowId },
          changedAt: now,
        },
      ],
      ...(type === "code" ? { codeAccessPersistence: "current-session" } : {}),
    });
  const fields = {
    id: threadId,
    projectId,
    bindingRevisionId,
    title: "Limited work",
    lifecycle: "active",
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };

  const parked = decodeFolderTurnState({
    requestId: stopId,
    threadId,
    turnId: stopId,
    projectId,
    authority: {
      hostId: "local",
      projectId,
      bindingRevisionId,
      workingDirectory: ".",
      confinementPosture: "project-root-confined",
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
    },
    prompt: "Keep going.",
    status: "waiting",
    transcript: [],
    failure: {
      category: "rate-limited",
      message: "The provider's usage window is spent.",
      usageLimit: { kind: "exhausted" },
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
    acceptedAt: now,
    updatedAt: now,
  });

  it("dispatches once after a same-account continuation supersedes the queued folder turn", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-queue-limit-"));
    const runtime = ManagedRuntime.make(makePersistenceLive({ dataDirectory }));
    const { deps } = setup();
    const scope = { mode: "work", threadId } as const;
    const turns: FolderTurnState[] = [];
    const startFirstTurn = vi.fn<ThreadMessageQueuePortDependencies["work"]["startFirstTurn"]>(
      async (_window, raw) => {
        const command = decodeStartFolderThreadTurnCommand(raw);
        const turn =
          command.requestId === parked.requestId
            ? parked
            : decodeFolderTurnState({
                ...parked,
                requestId: command.requestId,
                turnId: command.turnId,
                status: "completed",
                failure: undefined,
              });
        turns.push(turn);
        return { kind: "accepted", turn };
      },
    );
    const port = createThreadMessageQueuePort({
      ...deps,
      persistence: { ...deps.persistence, readProject: () => project("work") },
      work: {
        readThread: () => decodeThreadWithFolderGrant(fields),
        listTurns: () => turns,
        startFirstTurn,
      },
    });
    let queue: ThreadMessageQueueService | undefined;
    try {
      const { connection, journal } = await runtime.runPromise(Persistence);
      queue = new ThreadMessageQueueService({
        connection,
        journal,
        port,
        actor: decodeEventActor({ kind: "local-user", actorId: windowId }),
      });
      const next = randomUUID();
      for (const [expectedVersion, messageId] of [stopId, next].entries()) {
        const command = decodeThreadMessageQueueCommand({
          kind: "enqueue",
          scope,
          requestId: randomUUID(),
          messageId,
          expectedVersion,
          payload: { mode: "work", prompt: "Keep going." },
        });
        expect(await queue.execute(windowId, command)).toMatchObject({ status: "applied" });
      }
      await queue.tick(scope);
      await queue.tick(scope);
      expect(startFirstTurn).toHaveBeenCalledTimes(1);
      expect(
        await port.reconcile({ scope, messageId: decodeThreadQueueMessageId(stopId) }),
      ).toEqual({ status: "accepted" });

      const continuation = decodeFolderTurnState({
        ...parked,
        requestId: randomUUID(),
        turnId: randomUUID(),
        status: "running",
        failure: undefined,
      });
      turns.push(continuation);
      await queue.tick(scope);
      expect(startFirstTurn).toHaveBeenCalledTimes(1);
      turns[1] = { ...continuation, status: "completed" };
      await queue.tick(scope);
      await queue.tick(scope);
      expect(startFirstTurn).toHaveBeenCalledTimes(2);
      expect(turns.at(-1)?.requestId).toBe(next);
      expect(queue.hasQueued(scope)).toBe(false);
    } finally {
      queue?.dispose();
      await runtime.dispose();
      rmSync(dataDirectory, { recursive: true, force: true });
    }
  });

  it("lets the next Work message dispatch once the hand-off released the parked turn", async () => {
    const { deps } = setup();
    let folderThread = decodeThreadWithFolderGrant(fields);
    const port = createThreadMessageQueuePort({
      ...deps,
      persistence: { ...deps.persistence, readProject: () => project("work") },
      work: { readThread: () => folderThread, listTurns: () => [parked], startFirstTurn: vi.fn() },
    });
    const input = { scope: { mode: "work", threadId }, windowId, intent: "dispatch" } as const;

    expect(await port.inspect(input)).toMatchObject({ status: "busy" });
    folderThread = decodeThreadWithFolderGrant({ ...fields, ...moved });
    expect(await port.inspect(input)).toMatchObject({
      status: "ready",
      tail: { id: stopId, status: "failed", ordinaryFailure: true },
    });
  });

  it("lets the next Code message dispatch once the hand-off released the parked turn", async () => {
    const { deps } = setup();
    const checkoutId = "92000000-0000-4000-8000-000000000012";
    const repositoryId = `repo_${"b".repeat(64)}`;
    const code = (extra: object) =>
      decodeThreadWithCheckout({
        ...fields,
        ...extra,
        checkoutId,
        repositoryId,
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: "feature/limited-work",
          remoteName: "origin",
          proposedBaseRepository: "octant/octant",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: now,
        },
      });
    let checkoutThread = code({});
    const port = createThreadMessageQueuePort({
      ...deps,
      persistence: {
        ...deps.persistence,
        readProject: () => project("code"),
        readThreadWithCheckout: () => checkoutThread,
        readCheckoutRuntimeWorks: () => [
          {
            work: decodeCodeRuntimeWork({
              id: stopId,
              threadId,
              kind: "provider-turn",
              state: "waiting",
              updatedAt: now,
            }),
            firstSequence: 1,
          },
        ],
        readCodeCheckout: () =>
          decodeCodeCheckoutIdentity({
            id: checkoutId,
            repositoryId,
            kind: "plain-folder",
            availability: "available",
            head: { kind: "none" },
            observedAt: now,
          }),
      },
    });
    const input = { scope: { mode: "code", threadId }, windowId, intent: "dispatch" } as const;

    expect(await port.inspect(input)).toMatchObject({ status: "busy" });
    checkoutThread = code(moved);
    expect(await port.inspect(input)).toMatchObject({
      status: "ready",
      tail: { id: stopId, status: "failed", ordinaryFailure: true },
    });
  });

  it("refuses a message for a checkout thread whose worktree was cleaned up, in the host's words", async () => {
    const { deps } = setup();
    const checkoutId = "92000000-0000-4000-8000-000000000012";
    const repositoryId = `repo_${"b".repeat(64)}`;
    const code = (extra: object) =>
      decodeThreadWithCheckout({
        ...fields,
        ...extra,
        checkoutId,
        repositoryId,
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: "feature/limited-work",
          remoteName: "origin",
          proposedBaseRepository: "octant/octant",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: now,
        },
      });
    let checkoutThread = code({});
    let standing: Parameters<typeof cleanedUpWorktreeSentence>[0] | undefined;
    const port = createThreadMessageQueuePort({
      ...deps,
      cleanedUpWorktree: async () => standing,
      persistence: {
        ...deps.persistence,
        readProject: () => project("code"),
        readThreadWithCheckout: () => checkoutThread,
        readCheckoutRuntimeWorks: () => [
          {
            work: decodeCodeRuntimeWork({
              id: stopId,
              threadId,
              kind: "provider-turn",
              state: "waiting",
              updatedAt: now,
            }),
            firstSequence: 1,
          },
        ],
        readCodeCheckout: () =>
          decodeCodeCheckoutIdentity({
            id: checkoutId,
            repositoryId,
            kind: "plain-folder",
            availability: "available",
            head: { kind: "none" },
            observedAt: now,
          }),
      },
    });
    const input = { scope: { mode: "code", threadId }, windowId, intent: "dispatch" } as const;

    expect(await port.inspect(input)).toMatchObject({ status: "busy" });
    standing = "cleaned-up";
    for (const intent of ["enqueue", "dispatch", "resume"] as const) {
      expect(await port.inspect({ ...input, intent }), intent).toEqual({
        status: "held",
        reason: "thread-unavailable",
        message: cleanedUpWorktreeSentence("cleaned-up"),
      });
    }
    // What the queue already holds stays readable and removable.
    expect(await port.inspect({ ...input, intent: "read" })).toMatchObject({ status: "busy" });
    standing = undefined;
    checkoutThread = code(moved);
    expect(await port.inspect(input)).toMatchObject({ status: "ready" });
  });
});

describe("a checkout turn parked because its saved session could not be resumed", () => {
  const now = thread.createdAt;
  const projectId = "92000000-0000-4000-8000-000000000030";
  const bindingRevisionId = "92000000-0000-4000-8000-000000000031";
  const checkoutId = "92000000-0000-4000-8000-000000000032";
  const operationId = "92000000-0000-4000-8000-000000000033";
  const repositoryId = `repo_${"c".repeat(64)}`;
  const binding = { canonicalRoot: "/workspace/project" };
  const scope = { mode: "code", threadId } as const;
  const frame = (sequence: number, event: object) =>
    Schema.decodeUnknownSync(EventEnvelope)({
      eventId: randomUUID(),
      globalSequence: sequence,
      aggregateType: "code-operation",
      aggregateId: operationId,
      aggregateVersion: sequence,
      eventName: "thread.checkout.operation-event-recorded@1",
      eventVersion: 1,
      hostId: "local",
      correlationId: operationId,
      actor: { kind: "local-user", actorId: windowId },
      occurredAt: now,
      payload: { threadId, operationId, cursor: sequence, occurredAt: now, event },
    });
  const started = frame(1, {
    kind: "conversation-turn-started",
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId,
    sessionId: operationId,
    prompt: { contentId: checkoutId, digest: "a".repeat(64), byteLength: 8 },
  });
  const parked = (category?: string) =>
    frame(2, {
      kind: "operation-state",
      state: "waiting",
      ...(category === undefined
        ? {}
        : { failure: { category, message: "Codex thread is no longer available for resume." } }),
    });
  const portWith = (frames: ReadonlyArray<ReturnType<typeof frame>>) =>
    createThreadMessageQueuePort({
      ...setup().deps,
      journal: { replayAggregate: () => frames },
      persistence: {
        ...setup().deps.persistence,
        readProject: () =>
          decodeProject({
            id: projectId,
            name: "Project",
            type: "code",
            lifecycle: "active",
            pinned: false,
            rank: "0/1",
            version: 1,
            createdAt: now,
            updatedAt: now,
            binding,
            bindingHistory: [
              {
                revisionId: bindingRevisionId,
                revision: 1,
                currentBinding: binding,
                actor: { kind: "local-user", actorId: windowId },
                changedAt: now,
              },
            ],
            codeAccessPersistence: "current-session",
          }),
        readThreadWithCheckout: () =>
          decodeThreadWithCheckout({
            id: threadId,
            projectId,
            bindingRevisionId,
            title: "Parked work",
            lifecycle: "active",
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
            version: 1,
            createdAt: now,
            updatedAt: now,
            checkoutId,
            repositoryId,
            executionPolicy: "approval-gated",
            permissionPersistence: "current-session",
            deliveryTarget: {
              branchIntent: "feature/parked-work",
              remoteName: "origin",
              proposedBaseRepository: "octant/octant",
              proposedBaseBranch: "main",
              outcomeKind: "local-implementation",
              confirmedAt: now,
            },
          }),
        readCheckoutRuntimeWorks: () => [
          {
            work: decodeCodeRuntimeWork({
              id: operationId,
              threadId,
              kind: "provider-turn",
              state: "waiting",
              updatedAt: now,
            }),
            firstSequence: 1,
          },
        ],
        readCodeCheckout: () =>
          decodeCodeCheckoutIdentity({
            id: checkoutId,
            repositoryId,
            kind: "plain-folder",
            availability: "available",
            head: { kind: "none" },
            observedAt: now,
          }),
      },
    });
  const inspection = { scope, windowId, intent: "dispatch" } as const;
  const settlement = {
    scope,
    messageId: decodeThreadQueueMessageId(operationId),
    codeOperationId: decodeCodeOperationId(operationId),
  };

  it.each(["stale", "tools-changed"])(
    "reads the turn as ended and failed, so the queue is held for review and not stuck behind it (%s)",
    async (category) => {
      const port = portWith([started, parked(category)]);

      const inspected = await port.inspect(inspection);
      expect(inspected).toMatchObject({
        status: "ready",
        tail: { id: operationId, status: "failed" },
      });
      // Sending the next message would be refused the same way, so the queue
      // does not pass this failure by itself.
      expect(inspected).not.toHaveProperty(["tail", "ordinaryFailure"]);
      expect(await port.reconcile(settlement)).toEqual({ status: "failed" });
    },
  );

  it("tells other readers which stopped turns keep a message waiting", () => {
    const keepsWaiting = (category?: string, releasedStopId?: string, state = "waiting") =>
      checkoutTurnParked(
        { journal: { replayAggregate: () => [started, parked(category)] } },
        releasedStopId === undefined ? {} : { releasedStopId },
        { id: operationId, state },
      );
    expect(keepsWaiting()).toBe(true);
    // The thread takes a new turn after each of these.
    expect(keepsWaiting("stale")).toBe(false);
    expect(keepsWaiting("tools-changed")).toBe(false);
    expect(keepsWaiting(undefined, operationId)).toBe(false);
    expect(keepsWaiting(undefined, undefined, "running")).toBe(false);
  });

  it("still reads a turn waiting on the person as running", async () => {
    const port = portWith([started, parked()]);

    expect(await port.inspect(inspection)).toMatchObject({ status: "busy" });
    expect(await port.reconcile(settlement)).toEqual({ status: "accepted" });
  });
});

describe("a parked folderless attempt", () => {
  const parked = (waitsOn: object) => {
    const now = thread.createdAt;
    const turnId = "92000000-0000-4000-8000-000000000030";
    const attemptId = "92000000-0000-4000-8000-000000000031";
    const reference = { contentId: turnId, digest: "c".repeat(64), byteLength: 4 };
    const view = (current: typeof thread) =>
      decodeFolderlessThreadView({
        thread: current,
        turns: [
          {
            id: turnId,
            threadId,
            sequence: 1,
            userMessageRef: reference,
            attachmentIds: [],
            attempts: [
              {
                id: attemptId,
                turnId,
                threadId,
                providerInstanceId: thread.providerInstanceId,
                providerSessionId: "92000000-0000-4000-8000-000000000032",
                modelId: thread.modelId,
                contextManifestId: "92000000-0000-4000-8000-000000000033",
                outcome: "waiting",
                responseRefs: [],
                citationIds: [],
                ...waitsOn,
                createdAt: now,
                updatedAt: now,
              },
            ],
            createdAt: now,
          },
        ],
        contents: [],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 0,
        followUpVersion: 0,
        lastSequence: 3,
      });
    return { attemptId, view };
  };
  const input = { scope: { mode: "chat", threadId }, windowId, intent: "dispatch" } as const;

  it("lets the next Chat message dispatch once a move to another account released it", async () => {
    const { deps } = setup();
    const { attemptId, view } = parked({ usageLimit: { kind: "exhausted" } });
    let current = thread;
    const port = createThreadMessageQueuePort({
      ...deps,
      persistence: {
        ...deps.persistence,
        readThreadWithoutFolder: () => current,
        readFolderlessThreadView: () => view(current),
      },
    });

    expect(await port.inspect(input)).toMatchObject({ status: "busy" });
    current = decodeThreadWithoutFolder({
      ...thread,
      providerInstanceId: "92000000-0000-4000-8000-000000000021",
      releasedStopId: attemptId,
    });
    expect(await port.inspect(input)).toMatchObject({
      status: "ready",
      tail: { id: attemptId, status: "failed", ordinaryFailure: true },
    });
  });

  it("lets the next Chat message dispatch when it waits on nothing", async () => {
    const { deps } = setup();
    const { attemptId, view } = parked({});
    const port = createThreadMessageQueuePort({
      ...deps,
      persistence: {
        ...deps.persistence,
        readThreadWithoutFolder: () => thread,
        readFolderlessThreadView: () => view(thread),
      },
    });

    expect(await port.inspect(input)).toMatchObject({
      status: "ready",
      tail: { id: attemptId, status: "failed", ordinaryFailure: true },
    });
  });
});

describe("a message sent while the thread's turn runs", () => {
  const now = thread.createdAt;
  const messageId = decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000004");
  const folderThread = decodeThreadWithFolderGrant({
    id: threadId,
    projectId: "92000000-0000-4000-8000-000000000010",
    bindingRevisionId: "92000000-0000-4000-8000-000000000011",
    title: "Steered work",
    lifecycle: "active",
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  const scope = { mode: "work", threadId } as const;
  const sessionId = decodeProviderSessionId("92000000-0000-4000-8000-000000000020");
  function steering(steer: ProviderConnection["steer"], takesOrigin?: () => boolean) {
    const { deps } = setup();
    const declined = vi.fn();
    const record =
      vi.fn<NonNullable<ThreadMessageQueuePortDependencies["steering"]>["recordSteered"]>();
    const connection = (steer === undefined ? {} : { steer }) as unknown as ProviderConnection;
    const port = createThreadMessageQueuePort({
      ...deps,
      work: { readThread: () => folderThread, listTurns: () => [], startFirstTurn: vi.fn() },
      steering: {
        liveTurn: (id) =>
          id === String(threadId)
            ? {
                connection,
                sessionId,
                providerInstanceId: thread.providerInstanceId,
                takesSteeredResults: true,
              }
            : undefined,
        ...(takesOrigin === undefined ? {} : { takesOrigin }),
        admit: (_scope, id) => (String(id) === String(windowId) ? { declined } : undefined),
        recordSteered: record,
      },
    });
    const asking = vi.fn();
    const send = (
      prompt: string,
      from = windowId,
      extra: {
        readonly attachmentIds?: ReadonlyArray<string>;
        readonly computerUseDestination?: {
          readonly kind: "desktop-lease";
          readonly leaseId: string;
        };
        readonly typedByPerson?: true;
      } = {},
    ) => {
      const steerQueued = port.steer;
      if (steerQueued === undefined) throw new Error("The port offers no steering.");
      return steerQueued({
        scope,
        messageId,
        windowId: from,
        payload: decodeThreadMessageQueuePayload({ mode: "work", prompt, ...extra }),
        coordinatorScopeOrigin: { deviceId: "one" },
        asking,
      });
    };
    return { send, record, asking, declined };
  }

  it("waits for its own turn when the running one holds more of a coordinator's scope", async () => {
    const steer = vi.fn<NonNullable<ProviderConnection["steer"]>>(() => Effect.succeed("steered"));
    const takes = vi.fn(() => false);
    const { send, record, asking, declined } = steering(steer, takes);
    expect(await send("Start one in the other Project.")).toBe("unavailable");
    expect(takes).toHaveBeenCalledWith(String(threadId), { deviceId: "one" });
    for (const effect of [steer, record, asking]) expect(effect).not.toHaveBeenCalled();
    // What the turn was held to for this message is lifted, and a message the
    // turn cannot take for its device takes no origin from it.
    expect(declined).toHaveBeenCalledOnce();
    takes.mockClear();
    expect(await send("Go on.", decodeWindowId("92000000-0000-4000-8000-000000000030"))).toBe(
      "unavailable",
    );
    expect(takes).not.toHaveBeenCalled();
    takes.mockReturnValue(true);
    expect(await send("Start one in the other Project.")).toBe("steered");
  });

  it("goes into the running turn as the person's note and is recorded on that turn", async () => {
    const steer = vi.fn<NonNullable<ProviderConnection["steer"]>>(() => Effect.succeed("steered"));
    const { send, record, asking, declined } = steering(steer);
    expect(await send("Use the staging database instead.")).toBe("steered");
    // The queue shows the message as being sent once the runtime is asked.
    expect(asking).toHaveBeenCalledOnce();
    expect(steer).toHaveBeenCalledWith({
      sessionId,
      message: "Use the staging database instead.",
      source: "person",
    });
    expect(record).toHaveBeenCalledWith({
      scope,
      messageId,
      windowId,
      body: "Use the staging database instead.",
      typedByPerson: false,
    });
    expect(declined).not.toHaveBeenCalled();
  });

  it("passes on that the person typed a steered message only when its queue entry says so", async () => {
    const steer = vi.fn<NonNullable<ProviderConnection["steer"]>>(() => Effect.succeed("steered"));
    const { send, record } = steering(steer);

    expect(await send("Use staging.", windowId, { typedByPerson: true })).toBe("steered");

    expect(record).toHaveBeenCalledWith(expect.objectContaining({ typedByPerson: true }));
  });

  it("is left to the queue when the runtime cannot steer, refuses, or fails, and is not recorded", async () => {
    expect(await steering(undefined).send("Wait for me.")).toBe("unavailable");
    const refused = steering(() => Effect.succeed("unsupported"));
    expect(await refused.send("Wait for me.")).toBe("refused");
    // What the running turn was held to for this message is lifted again.
    expect(refused.declined).toHaveBeenCalledOnce();
    const failed = steering(() =>
      Effect.fail({ category: "protocol", message: "The runtime went away." }),
    );
    expect(await failed.send("Wait for me.")).toBe("refused");
    expect(refused.record).not.toHaveBeenCalled();
    expect(failed.record).not.toHaveBeenCalled();
  });

  it("is never steered when it carries more than text, is a command, or waits under another scope", async () => {
    const steer = vi.fn<NonNullable<ProviderConnection["steer"]>>(() => Effect.succeed("steered"));
    const { send, record, asking } = steering(steer);
    const otherScope = decodeWindowId("92000000-0000-4000-8000-000000000030");
    expect(
      await send("See the attached log.", windowId, {
        attachmentIds: ["92000000-0000-4000-8000-000000000031"],
      }),
    ).toBe("unavailable");
    expect(
      await send("Use desktop 2.", windowId, {
        computerUseDestination: {
          kind: "desktop-lease",
          leaseId: "92000000-0000-4000-8000-000000000032",
        },
      }),
    ).toBe("unavailable");
    expect(await send("/compact")).toBe("unavailable");
    expect(await send("Use staging.", otherScope)).toBe("unavailable");
    expect(steer).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    // Nothing was asked, so the queue shows nothing as being sent.
    expect(asking).not.toHaveBeenCalled();
  });
});

describe("a Chat message sent while the thread's turn runs", () => {
  const messageId = decodeThreadQueueMessageId("92000000-0000-4000-8000-000000000104");
  const scope = { mode: "chat", threadId } as const;
  const sessionId = decodeProviderSessionId("92000000-0000-4000-8000-000000000120");
  const otherProvider = decodeProviderInstanceId("92000000-0000-4000-8000-000000000999");
  function steering(
    steer: ProviderConnection["steer"],
    options: {
      readonly liveProvider?: typeof thread.providerInstanceId;
      readonly admitted?: boolean;
      readonly compacting?: () => boolean;
    } = {},
  ) {
    const { deps } = setup();
    const record =
      vi.fn<NonNullable<ThreadMessageQueuePortDependencies["steering"]>["recordSteered"]>();
    const connection = (steer === undefined ? {} : { steer }) as unknown as ProviderConnection;
    const port = createThreadMessageQueuePort({
      ...deps,
      ...(options.compacting === undefined ? {} : { compacting: options.compacting }),
      steering: {
        liveTurn: (id) =>
          id === String(threadId)
            ? {
                connection,
                sessionId,
                providerInstanceId: options.liveProvider ?? thread.providerInstanceId,
                takesSteeredResults: true,
              }
            : undefined,
        admit: () => (options.admitted === false ? undefined : { declined: () => undefined }),
        recordSteered: record,
      },
    });
    const asking = vi.fn();
    const send = (prompt: string, extra: Record<string, unknown> = {}) => {
      const steerQueued = port.steer;
      if (steerQueued === undefined) throw new Error("The port offers no steering.");
      return steerQueued({
        scope,
        messageId,
        windowId,
        payload: decodeThreadMessageQueuePayload({ mode: "chat", prompt, ...extra }),
        asking,
      });
    };
    return { send, record, asking, port };
  }

  // The queue cannot tell a compaction a rule started from one the person
  // asked for, and needs not: no runtime takes input into its own compaction
  // (Codex refuses to steer a compact turn; Claude Code, OpenCode, Pi and the
  // ACP agents only take a message after it), so both hold the message the
  // same way. Only the composer differs: it holds Send for the person's own.
  it("a message sent during a rule-started compaction waits and is sent when it ends, since no runtime takes input into its compaction", async () => {
    const steer = vi.fn<NonNullable<ProviderConnection["steer"]>>(() => Effect.succeed("steered"));
    let compacting = true;
    const { send, record, asking, port } = steering(steer, { compacting: () => compacting });

    // Taken into the queue, not refused: the thread is busy, not held.
    expect(await port.inspect({ scope, windowId, intent: "enqueue" })).toMatchObject({
      status: "busy",
    });
    // Not offered to the runtime, which would not fold it into the compaction.
    expect(await send("Use the staging database instead.")).toBe("unavailable");
    expect(steer).not.toHaveBeenCalled();
    expect(asking).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();

    compacting = false;
    expect(await port.inspect({ scope, windowId, intent: "dispatch" })).toMatchObject({
      status: "ready",
    });
  });

  it("steers a Chat message into the running turn as the person's note and records it on that turn", async () => {
    const steer = vi.fn<NonNullable<ProviderConnection["steer"]>>(() => Effect.succeed("steered"));
    const { send, record, asking } = steering(steer);
    expect(await send("Use the staging database instead.")).toBe("steered");
    expect(asking).toHaveBeenCalledOnce();
    expect(steer).toHaveBeenCalledWith({
      sessionId,
      message: "Use the staging database instead.",
      source: "person",
    });
    expect(record).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith({
      scope,
      messageId,
      windowId,
      body: "Use the staging database instead.",
      typedByPerson: false,
    });
  });

  it("leaves a Chat message to the next turn when the running turn runs on another provider than the thread's, or the message carries a mention, an attachment or a leading /", async () => {
    const steer = vi.fn<NonNullable<ProviderConnection["steer"]>>(() => Effect.succeed("steered"));
    const pooled = steering(steer, { liveProvider: otherProvider });
    expect(await pooled.send("Use staging.")).toBe("unavailable");
    const { send, record, asking } = steering(steer);
    expect(
      await send("See the log.", { attachmentIds: ["92000000-0000-4000-8000-000000000131"] }),
    ).toBe("unavailable");
    expect(await send("/compact")).toBe("unavailable");
    expect(steer).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(pooled.record).not.toHaveBeenCalled();
    expect(asking).not.toHaveBeenCalled();
  });

  it("never offers a Chat message whose sender may not steer; it waits for the next turn", async () => {
    const steer = vi.fn<NonNullable<ProviderConnection["steer"]>>(() => Effect.succeed("steered"));
    const { send, record } = steering(steer, { admitted: false });
    expect(await send("Use staging.")).toBe("unavailable");
    expect(steer).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it("keeps a Chat message queued when the runtime cannot steer, refuses, or fails", async () => {
    expect(await steering(undefined).send("Wait for me.")).toBe("unavailable");
    const refused = steering(() => Effect.succeed("unsupported"));
    expect(await refused.send("Wait for me.")).toBe("refused");
    const failed = steering(() =>
      Effect.fail({ category: "protocol", message: "The runtime went away." }),
    );
    expect(await failed.send("Wait for me.")).toBe("refused");
    expect(refused.record).not.toHaveBeenCalled();
    expect(failed.record).not.toHaveBeenCalled();
  });

  it("dispatches queued Chat B once after A finishes and ignores a late targeted Stop for A", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-queue-chat-handoff-"));
    const runtime = ManagedRuntime.make(makePersistenceLive({ dataDirectory }));
    const turnAEntered = Promise.withResolvers<void>();
    const turnARelease = Promise.withResolvers<void>();
    const turnBEntered = Promise.withResolvers<void>();
    const turnBRelease = Promise.withResolvers<void>();
    let sendCount = 0;
    const interrupt = vi.fn(() => Effect.void);
    let queueService: ThreadMessageQueueService | undefined;
    let firstTurn: Promise<unknown> | undefined;
    try {
      const persistence = await runtime.runPromise(Persistence);
      const now = thread.createdAt;
      const clock = () => now;
      const probe = decodeProviderObservedState({
        instanceId: thread.providerInstanceId,
        readiness: "ready",
        processState: "running",
        observedAt: now,
        models: [
          {
            id: thread.modelId,
            displayName: "Queue fixture",
            contextLimit: 8_000,
            reasoning: "unsupported",
            inputModalities: ["text"],
            options: [],
            source: "discovered",
            verification: "verified",
          },
        ],
        capabilities: {
          streaming: "supported",
          resume: "unsupported",
          interruption: "supported",
          approvals: "unsupported",
          userQuestions: "unsupported",
          reasoning: "unsupported",
          usage: "unsupported",
          toolActivity: "unsupported",
          fileChanges: "unsupported",
          diffs: "unsupported",
          taskProgress: "unsupported",
          nativeChildAgents: "unsupported",
          harnessAutoReview: "unsupported",
          nativeAttachments: "unsupported",
          nativeWebResearch: "unsupported",
          appManagedTools: "unsupported",
          citations: "unsupported",
        },
      });
      const driver: ProviderDriver = {
        kind: "openai-compatible",
        probe: () => Effect.succeed(probe),
        acquire: () =>
          Effect.gen(function* () {
            const events = yield* Queue.unbounded<ProviderRuntimeEvent>();
            return {
              subscribe: Effect.succeed(Stream.fromQueue(events)),
              start: (input) => Effect.succeed({ sessionId: input.sessionId }),
              resume: (input) => Effect.succeed({ sessionId: input.sessionId }),
              send: (input) =>
                Effect.gen(function* () {
                  sendCount += 1;
                  const turnNumber = sendCount;
                  const common = {
                    instanceId: probe.instanceId,
                    sessionId: input.sessionId,
                    correlationId: randomUUID(),
                    occurredAt: now,
                  };
                  if (turnNumber === 1) {
                    turnAEntered.resolve();
                    yield* Effect.promise(() => turnARelease.promise);
                  } else {
                    turnBEntered.resolve();
                    yield* Effect.promise(() => turnBRelease.promise);
                  }
                  yield* Queue.offer(
                    events,
                    decodeProviderRuntimeEvent({
                      ...common,
                      sequence: 1,
                      kind: "text-delta",
                      text: `Reply ${String(turnNumber)}`,
                    }),
                  );
                  yield* Queue.offer(
                    events,
                    decodeProviderRuntimeEvent({
                      ...common,
                      sequence: 2,
                      kind: "completed",
                    }),
                  );
                }),
              interrupt,
              stop: () => Effect.void,
              answerApproval: () => Effect.void,
              answerUserInput: () => Effect.void,
              answerTool: () => Effect.void,
            };
          }),
      };
      persistence.journal.append({
        aggregate: {
          aggregateType: "text-settings",
          aggregateId: FOLDERLESS_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "text.settings-updated@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor: { kind: "system", actorId: windowId },
            occurredAt: now,
            payload: {
              kind: "settings-updated",
              settings: {
                defaultProviderInstanceId: thread.providerInstanceId,
                defaultModelId: thread.modelId,
                defaultResearchEnabled: false,
                defaultResearchRouting: "automatic",
                defaultPersonalityInstructions: "Be concise.",
                version: 1,
                updatedAt: now,
              },
            },
          },
        ],
      });
      const options = { persistence, uuid: randomUUID, clock };
      const chat = new FolderlessThreadService({
        ...options,
        dataDirectory,
        driver: () => driver,
        contextHarness: new ContextHarnessService(options),
        threadWork: new ThreadWorkService(options),
        capacityScheduler: makeProviderCapacityScheduler({
          now: () => Date.parse(now),
          random: () => 0.5,
          maxRetryJitterMs: 0,
          ambiguousReservationTtlMs: 60_000,
        }),
        researchRouter: new ResearchRouter({
          webSearch: { search: async () => ({ query: "", backend: "searxng", results: [] }) },
        }),
        turnTimeoutMs: 5_000,
      });
      const created = await chat.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Queue handoff",
      });
      if (created.kind !== "thread-created") throw new Error("Expected a text thread.");
      const scope = {
        mode: "chat" as const,
        threadId: decodeMentionableThreadId(created.thread.id),
      };
      const { deps } = setup();
      const port = createThreadMessageQueuePort({
        ...deps,
        persistence,
        journal: persistence.journal,
        chat,
        turnUnderWay: () => chat.turnUnderWay(created.thread.id),
      });
      queueService = new ThreadMessageQueueService({
        connection: persistence.connection,
        journal: persistence.journal,
        port,
        actor: decodeEventActor({ kind: "system", actorId: windowId }),
        clock,
      });

      // Start A and pause it at the provider send barrier.
      firstTurn = chat.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Turn A",
      });
      await turnAEntered.promise;

      // Competing direct send cannot slip past active A.
      await expect(
        chat.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: chat.read(created.thread.id).thread.version,
          prompt: "Competing start",
        }),
      ).rejects.toThrow();

      // Queue B while A is running; tick must leave B unsent.
      const messageB = decodeThreadQueueMessageId(randomUUID());
      expect(
        await queueService.execute(
          windowId,
          decodeThreadMessageQueueCommand({
            kind: "enqueue",
            scope,
            expectedVersion: 0,
            requestId: randomUUID(),
            messageId: messageB,
            payload: { mode: "chat", prompt: "Turn B" },
          }),
        ),
      ).toMatchObject({ status: "applied" });
      await queueService.tick(scope);
      expect(sendCount).toBe(1);

      const turnA = chat.read(created.thread.id).turns[0];
      const attemptA = turnA?.attempts[0];
      if (turnA === undefined || attemptA === undefined) throw new Error("Expected turn A");

      // Release A to complete, then let the queue admit B once.
      turnARelease.resolve();
      await firstTurn;
      await queueService.tick(scope);
      await turnBEntered.promise;
      expect(sendCount).toBe(2);

      // Late targeted Stop for A is refused and never interrupts running B.
      await expect(
        chat.execute({
          kind: THREAD_COMMAND.text.interruptTurn,
          threadId: created.thread.id,
          turnId: turnA.id,
          attemptId: attemptA.id,
        }),
      ).rejects.toThrow();
      expect(interrupt).not.toHaveBeenCalled();

      turnBRelease.resolve();
      await expect
        .poll(() => chat.read(created.thread.id).turns[1]?.attempts.at(-1)?.outcome)
        .toBe("completed");
      await queueService.tick(scope);
      expect(sendCount).toBe(2);
      expect(await queueService.read(windowId, scope)).toMatchObject({
        status: "ready",
        snapshot: { items: [] },
      });
    } finally {
      turnARelease.resolve();
      turnBRelease.resolve();
      await firstTurn?.catch(() => undefined);
      await queueService?.dispose();
      await runtime.dispose();
      rmSync(dataDirectory, { recursive: true, force: true });
    }
  });
});
