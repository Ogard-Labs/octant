import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import { ConversationInputTransfer } from "../attachments/conversationInputTransfer";
import { FolderlessAttachmentStore } from "./folderlessAttachmentStore";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeFolderlessAttachmentId,
  decodeThreadId,
  type ThreadId,
  decodeContextSubjectRef,
  decodeEventActor,
  decodeProviderInstanceId,
  decodeProviderObservedState,
  type AggregateVersion,
  type FolderlessSettings,
  type ProviderProbeResult,
} from "@octant/contracts";
import { Cause, Effect, Queue, Stream } from "effect";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { afterEach, describe, expect, it } from "vitest";
import { ContextHarnessService } from "../context/contextHarnessService";
import { makeProviderCapacityScheduler } from "../context/contextRuntime";
import {
  FOLDERLESS_SETTINGS_AGGREGATE_ID,
  readFolderlessContent,
  readFolderlessThreadNavigation,
  readFolderlessSettings,
  readThreadWithoutFolder,
  readThreadsWithoutFolder,
  readFolderlessThreadView,
  readPendingFolderlessPurges,
  searchFolderlessThreads,
} from "../persistence/folderlessThreadProjection";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import type { PersistenceService } from "../persistence/persistenceService";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { ResearchRouter } from "./research/researchRouter";
import { FolderlessThreadService } from "./folderlessThreadService";
import { ThreadWorkService } from "./threadWorkService";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";

const directories: Array<string> = [];
const now = "2026-07-20T08:00:00.000Z";
const ids = {
  actor: "86000000-0000-4000-8000-000000000001",
  correlation: "86000000-0000-4000-8000-000000000002",
  providerA: "86000000-0000-4000-8000-000000000003",
  providerB: "86000000-0000-4000-8000-000000000004",
  attachment: "86000000-0000-4000-8000-000000000005",
  workItem: "86000000-0000-4000-8000-000000000006",
  settingsEvent: "86000000-0000-4000-8000-000000000007",
} as const;

type DriverBehavior =
  | "checkpoint-disconnect"
  | "complete"
  | "pending"
  | "question"
  | "secret-question";

interface SentTurn {
  readonly providerInstanceId: string;
  readonly prompt: string;
  readonly attachmentIds: ReadonlyArray<string>;
  readonly toolNames: ReadonlyArray<string>;
  readonly context: ReadonlyArray<{ readonly kind: string; readonly text: string }>;
  readonly resumedCursor?: string;
}

interface LifecycleFixture {
  readonly dataDirectory: string;
  readonly databasePath: string;
  readonly sentTurns: Array<SentTurn>;
  readonly interruptedSessions: Array<string>;
  persistence: PersistenceService;
  service: FolderlessThreadService;
  contextHarness: ContextHarnessService;
  threadWork: ThreadWorkService;
  restart(): Promise<void>;
  close(): void;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function nextUuid() {
  let value = 100;
  return () => `86000000-0000-4000-8000-${(value++).toString(16).padStart(12, "0")}`;
}

function probe(
  instanceId: string,
  modelId: string,
  overrides: Partial<ProviderProbeResult> = {},
): ProviderProbeResult {
  return decodeProviderObservedState({
    instanceId: decodeProviderInstanceId(instanceId),
    readiness: "ready",
    processState: "running",
    models: [
      {
        id: modelId,
        displayName: modelId,
        contextLimit: 8_000,
        reasoning: "supported",
        inputModalities: ["text", "document"],
        options: [],
        source: "discovered",
        verification: "verified",
      },
    ],
    capabilities: {
      streaming: "supported",
      resume: "supported",
      interruption: "supported",
      approvals: "supported",
      userQuestions: "supported",
      reasoning: "supported",
      usage: "supported",
      toolActivity: "supported",
      fileChanges: "supported",
      diffs: "supported",
      taskProgress: "supported",
      nativeChildAgents: "supported",
      harnessAutoReview: "unsupported",
      nativeAttachments: "supported",
      nativeWebResearch: "supported",
      appManagedTools: "supported",
      citations: "supported",
    },
    observedAt: now,
    ...overrides,
  });
}

function makeDriver(input: {
  readonly instanceId: string;
  readonly probe: ProviderProbeResult;
  readonly probeSequence?: Array<ProviderProbeResult>;
  readonly behaviors: Array<DriverBehavior>;
  readonly sentTurns: Array<SentTurn>;
  readonly interruptedSessions: Array<string>;
  readonly conversationOwnership?: "host" | "provider";
  readonly resumeCursorValue?: string;
}): ProviderDriver {
  return {
    kind: "openai-compatible",
    conversationOwnership: input.conversationOwnership ?? "host",
    probe: () => Effect.succeed(input.probeSequence?.shift() ?? input.probe),
    acquire: () => {
      const behavior = input.behaviors.shift() ?? "complete";
      const queue = Effect.runSync(Queue.unbounded<never, Cause.Done>());
      let resumedCursor: string | undefined;
      return Effect.succeed({
        subscribe: Effect.succeed(Stream.fromQueue(queue)),
        start: (startInput: { readonly sessionId: string }) =>
          Effect.succeed({
            sessionId: startInput.sessionId,
            ...(input.resumeCursorValue === undefined
              ? {}
              : {
                  resumeCursor: {
                    driverKind: "openai-compatible",
                    value: input.resumeCursorValue,
                  },
                }),
          }),
        resume: (resumeInput: {
          readonly sessionId: string;
          readonly resumeCursor: { readonly value: string };
        }) => {
          resumedCursor = resumeInput.resumeCursor.value;
          return Effect.succeed({
            sessionId: resumeInput.sessionId,
            resumeCursor: resumeInput.resumeCursor,
          });
        },
        send: (turn: {
          readonly sessionId: string;
          readonly prompt: string;
          readonly attachments: ReadonlyArray<{ readonly attachmentId: string }>;
          readonly tools: ReadonlyArray<{ readonly name: string }>;
          readonly context?: ReadonlyArray<{ readonly kind: string; readonly text: string }>;
        }) =>
          Effect.gen(function* () {
            input.sentTurns.push({
              providerInstanceId: input.instanceId,
              prompt: turn.prompt,
              attachmentIds: turn.attachments.map((attachment) => attachment.attachmentId),
              toolNames: turn.tools.map((tool) => tool.name),
              context: turn.context ?? [],
              ...(resumedCursor === undefined ? {} : { resumedCursor }),
            });
            yield* Queue.offer(queue, {
              kind: "text-delta",
              sessionId: turn.sessionId,
              text: behavior === "checkpoint-disconnect" ? "checkpoint" : "streaming",
            } as never);
            if (behavior === "pending") return;
            if (behavior === "question" || behavior === "secret-question") {
              yield* Queue.offer(queue, {
                kind: "user-input-request",
                sessionId: turn.sessionId,
                requestId: "q-parked",
                prompt: behavior === "secret-question" ? "Enter token?" : "Approve the plan?",
                options: behavior === "secret-question" ? [] : [{ label: "Yes" }, { label: "No" }],
                ...(behavior === "secret-question" ? { secret: true } : {}),
              } as never);
              return;
            }
            if (behavior === "checkpoint-disconnect") {
              yield* Queue.end(queue);
              return;
            }
            yield* Queue.offer(queue, { kind: "completed", sessionId: turn.sessionId } as never);
          }),
        interrupt: (sessionId: string) =>
          Effect.sync(() => {
            input.interruptedSessions.push(sessionId);
          }),
        stop: () => Effect.void,
        answerApproval: () => Effect.void,
        answerUserInput: () => Effect.void,
        answerTool: () => Effect.void,
      });
    },
  } as unknown as ProviderDriver;
}

function makePersistence(databasePath: string): PersistenceService {
  const connection = openSqlite(databasePath);
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  return {
    connection,
    journal,
    projections: runtime.projections,
    readShellSettings: () => undefined,
    readWindowWorkspace: () => undefined,
    readWindowWorkspaces: () => [],
    readProject: () => undefined,
    readProjects: () => [],
    searchProjects: () => [],
    readMemoryEntry: () => undefined,
    readProjectMemory: () => ({ active: [], history: [] }),
    readProviderInstance: () => undefined,
    readProviderInstances: () => [],
    readProviderDefaults: () => ({
      defaultProviderInstanceId: ids.providerA,
      version: 1 as AggregateVersion,
      updatedAt: now,
      permissionPersistence: { mode: "approval-gated" },
    }),
    readFolderlessSettings: () => readFolderlessSettings(connection),
    readFolderlessThreadNavigation: () => readFolderlessThreadNavigation(connection),
    readThreadWithoutFolder: (threadId: ThreadId) => readThreadWithoutFolder(connection, threadId),
    readThreadsWithoutFolder: () => readThreadsWithoutFolder(connection),
    readFolderlessThreadView: (threadId: ThreadId) =>
      readFolderlessThreadView(connection, threadId),
    readFolderlessContent: (contentId: string) => readFolderlessContent(connection, contentId),
    searchFolderlessThreads: (query: string) => searchFolderlessThreads(connection, query),
    readPendingFolderlessPurges: () => readPendingFolderlessPurges(connection),
    status: () => ({ state: "current", integrity: "ok" }),
  } as unknown as PersistenceService;
}

function seedSettings(persistence: PersistenceService): void {
  const settings = {
    defaultProviderInstanceId: ids.providerA,
    defaultModelId: "model-a",
    defaultResearchEnabled: false,
    defaultResearchRouting: "automatic",
    searxngBaseUrl: "https://search.example.test",
    defaultPersonalityInstructions: "Be calm.",
    version: 1 as AggregateVersion,
    updatedAt: now,
  } as FolderlessSettings;
  persistence.journal.append({
    aggregate: { aggregateType: "text-settings", aggregateId: FOLDERLESS_SETTINGS_AGGREGATE_ID },
    expectedVersion: 0,
    events: [
      {
        eventId: ids.settingsEvent,
        eventName: "text.settings-updated@1",
        eventVersion: 1,
        correlationId: ids.correlation,
        actor: { kind: "system", actorId: ids.actor },
        occurredAt: now,
        payload: { kind: "settings-updated", settings },
      },
    ],
  });
}

function createFixture(behaviors?: {
  readonly providerA?: Array<DriverBehavior>;
  readonly providerAConversationOwnership?: "host" | "provider";
  readonly providerAResumeCursorValue?: string;
  readonly providerB?: Array<DriverBehavior>;
  readonly providerBReadiness?: ProviderProbeResult["readiness"];
  readonly providerBAttachments?: boolean;
  readonly originalInputsCurrent?: () => boolean;
  readonly providerBProbeSequence?: Array<ProviderProbeResult["readiness"]>;
}): LifecycleFixture {
  const dataDirectory = mkdtempSync(join(tmpdir(), "octant-chat-lifecycle-"));
  directories.push(dataDirectory);
  const databasePath = join(dataDirectory, "events.sqlite3");
  const uuid = nextUuid();
  const sentTurns: SentTurn[] = [];
  const interruptedSessions: string[] = [];
  const providerA = makeDriver({
    instanceId: ids.providerA,
    probe: probe(ids.providerA, "model-a"),
    behaviors: [...(behaviors?.providerA ?? [])],
    sentTurns,
    interruptedSessions,
    ...(behaviors?.providerAConversationOwnership === undefined
      ? {}
      : { conversationOwnership: behaviors.providerAConversationOwnership }),
    ...(behaviors?.providerAResumeCursorValue === undefined
      ? {}
      : { resumeCursorValue: behaviors.providerAResumeCursorValue }),
  });
  const providerBBaseProbe = probe(ids.providerB, "model-b", {
    readiness: behaviors?.providerBReadiness ?? "ready",
    capabilities: {
      ...probe(ids.providerB, "model-b").capabilities,
      nativeAttachments: behaviors?.providerBAttachments === true ? "supported" : "unsupported",
    },
  });
  const providerB = makeDriver({
    instanceId: ids.providerB,
    probe: providerBBaseProbe,
    probeSequence: (behaviors?.providerBProbeSequence ?? []).map((readiness) => ({
      ...providerBBaseProbe,
      readiness,
    })),
    behaviors: [...(behaviors?.providerB ?? [])],
    sentTurns,
    interruptedSessions,
  });
  const drivers = new Map<string, ProviderDriver>([
    [ids.providerA, providerA],
    [ids.providerB, providerB],
  ]);

  const createRuntime = (persistence: PersistenceService) => {
    const contextHarness = new ContextHarnessService({ persistence, uuid, clock: () => now });
    const threadWork = new ThreadWorkService({ persistence, uuid, clock: () => now });
    return {
      threadWork,
      contextHarness,
      service: new FolderlessThreadService({
        persistence,
        dataDirectory,
        conversationInputTransfer: new ConversationInputTransfer({
          dataDirectory,
          ownerCurrent: (owner) =>
            persistence.readThreadWithoutFolder(decodeThreadId(owner.threadId))?.lifecycle ===
            "active",
          sourceCurrent: (reference) =>
            behaviors?.originalInputsCurrent?.() !== false &&
            persistence.readThreadWithoutFolder(decodeThreadId(reference.source.threadId))
              ?.lifecycle === "active",
          supports: (target) =>
            target.providerInstanceId === ids.providerA || behaviors?.providerBAttachments === true,
          read: (reference) =>
            new FolderlessAttachmentStore(dataDirectory).read({
              folderlessThreadId: decodeThreadId(reference.source.threadId),
              folderlessAttachmentId: decodeFolderlessAttachmentId(reference.source.attachmentId),
              displayName: reference.displayName,
              size: reference.byteLength,
              hash: reference.digest,
              finalizedAt: now,
            }),
        }),
        uuid,
        clock: () => now,
        threadWork,
        driver: (providerInstanceId) => {
          const driver = drivers.get(String(providerInstanceId));
          if (driver === undefined) throw new Error("Fixture provider is not registered.");
          return driver;
        },
        contextHarness,
        capacityScheduler: makeProviderCapacityScheduler({
          now: () => Date.parse(now),
          random: () => 0.5,
          maxRetryJitterMs: 0,
          ambiguousReservationTtlMs: 60_000,
        }),
        researchRouter: new ResearchRouter({
          webSearch: { search: async () => ({ query: "x", backend: "searxng", results: [] }) },
        }),
        turnTimeoutMs: 5_000,
        providerChangeProbeSettleMs: 0,
      }),
    };
  };

  const persistence = makePersistence(databasePath);
  seedSettings(persistence);
  const runtime = createRuntime(persistence);
  const fixture: LifecycleFixture = {
    dataDirectory,
    databasePath,
    sentTurns,
    interruptedSessions,
    persistence,
    service: runtime.service,
    contextHarness: runtime.contextHarness,
    threadWork: runtime.threadWork,
    async restart() {
      fixture.persistence.connection.close();
      fixture.persistence = makePersistence(databasePath);
      const restarted = createRuntime(fixture.persistence);
      fixture.service = restarted.service;
      fixture.contextHarness = restarted.contextHarness;
      fixture.threadWork = restarted.threadWork;
      await fixture.service.recoverPendingDeletions();
    },
    close() {
      fixture.persistence.connection.close();
    },
  };
  return fixture;
}

async function until(predicate: () => boolean): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > 5_000) throw new Error("Timed out waiting for lifecycle state.");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function replayAll(service: FolderlessThreadService, threadId: ThreadId) {
  const frames = [];
  for await (const frame of service.subscribe(threadId, 0)) frames.push(frame);
  return frames;
}

describe("Chat lifecycle integration", () => {
  it("retries with the original attempt provider after the thread selection changes", async () => {
    const fixture = createFixture({
      providerA: ["checkpoint-disconnect", "complete"],
      providerB: ["complete"],
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retry",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Fail on provider A",
    });
    const failed = fixture.service.read(created.thread.id);
    const turn = failed.turns[0]!;
    const attempt = turn.attempts[0]!;
    expect(attempt.outcome).toBe("interrupted");
    const handedOff = await fixture.service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: created.thread.id,
      expectedVersion: failed.thread.version,
      providerInstanceId: ids.providerB,
      modelId: "model-b",
    });
    if (handedOff.kind !== "thread-updated") throw new Error("Expected a provider handoff.");

    const retried = await fixture.service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: handedOff.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });
    expect(retried).toMatchObject({
      kind: "attempt-updated",
      attempt: { providerInstanceId: ids.providerA, modelId: "model-a", outcome: "queued" },
    });
    expect(fixture.sentTurns.map((sent) => sent.providerInstanceId)).toEqual([
      ids.providerA,
      ids.providerA,
    ]);
    expect(fixture.service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome).toBe(
      "completed",
    );
    fixture.close();
  });

  it.each([
    { policy: "preserve", revoke: false },
    { policy: "text-only", revoke: false },
    { policy: "preserve", revoke: true },
  ] as const)(
    "revalidates the admitted $policy originals on a host-rebuilt retry (revoked: $revoke)",
    async ({ policy, revoke }) => {
      let originalsCurrent = true;
      const fixture = createFixture({
        providerA: ["complete"],
        providerB: ["checkpoint-disconnect", "complete"],
        providerBAttachments: true,
        originalInputsCurrent: () => originalsCurrent,
      });
      const created = await fixture.service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Retry admitted originals",
      });
      if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");
      const attachment = await fixture.service.uploadAttachment({
        threadId: created.thread.id,
        attachmentId: decodeFolderlessAttachmentId(ids.attachment),
        displayName: "original.txt",
        mediaType: "text/plain",
        bytes: new TextEncoder().encode("original bytes"),
      });
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: fixture.service.read(created.thread.id).thread.version,
        prompt: "Read the original.",
        attachmentIds: [attachment.id],
      });
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: created.thread.id,
        expectedVersion: fixture.service.read(created.thread.id).thread.version,
        providerInstanceId: ids.providerB,
        modelId: "model-b",
      });
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: fixture.service.read(created.thread.id).thread.version,
        prompt: "Continue with those originals.",
        contextInputPolicy: policy,
      });
      const failed = fixture.service.read(created.thread.id).turns.at(-1);
      const attempt = failed?.attempts.at(-1);
      if (failed === undefined || attempt === undefined)
        throw new Error("Expected a failed handoff.");
      expect(attempt.outcome).toBe("interrupted");
      expect(attempt.inputReceipt).toMatchObject({
        purpose: "provider-switch",
        policy,
        included: policy === "preserve" ? 1 : 0,
        omitted: policy === "text-only" ? 1 : 0,
      });
      const admittedAttachments = fixture.sentTurns.at(-1)?.attachmentIds;
      await fixture.restart();
      originalsCurrent = !revoke;
      const retry = fixture.service.execute({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId: created.thread.id,
        expectedVersion: fixture.service.read(created.thread.id).thread.version,
        turnId: failed.id,
        attemptId: attempt.id,
      });
      if (revoke) {
        await expect(retry).rejects.toMatchObject({ failure: { category: "unavailable" } });
        expect(fixture.sentTurns).toHaveLength(2);
        expect(fixture.service.read(created.thread.id).turns.at(-1)?.attempts).toHaveLength(1);
        fixture.close();
        return;
      }
      await retry;
      const retried = fixture.service.read(created.thread.id).turns.at(-1)?.attempts.at(-1);
      expect(retried?.outcome).toBe("completed");
      expect(retried?.inputReceipt).toEqual(attempt.inputReceipt);
      expect(fixture.sentTurns.at(-1)?.attachmentIds).toEqual(admittedAttachments);
      fixture.close();
    },
  );

  it("validates interrupt ownership before aborting another thread's attempt", async () => {
    const fixture = createFixture({ providerA: ["pending"] });
    const running = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Running",
    });
    if (running.kind !== "thread-created") throw new Error("Expected a created text thread.");
    const pendingSend = fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: running.thread.id,
      expectedVersion: running.thread.version,
      prompt: "Keep running",
    });
    await until(
      () => fixture.service.read(running.thread.id).turns[0]?.attempts[0]?.outcome === "streaming",
    );
    const runningView = fixture.service.read(running.thread.id);
    const runningTurn = runningView.turns[0]!;
    const runningAttempt = runningTurn.attempts[0]!;
    const other = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Other",
    });
    if (other.kind !== "thread-created") throw new Error("Expected a created text thread.");

    await expect(
      fixture.service.execute({
        kind: THREAD_COMMAND.text.interruptTurn,
        threadId: other.thread.id,
        expectedVersion: other.thread.version,
        turnId: crypto.randomUUID(),
        attemptId: runningAttempt.id,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const abortedWrongAttempt = fixture.interruptedSessions.includes(
      String(runningAttempt.providerSessionId),
    );
    const afterInvalid = fixture.service.read(running.thread.id).turns[0]?.attempts[0];
    if (afterInvalid?.outcome === "streaming") {
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.interruptTurn,
        threadId: running.thread.id,
        expectedVersion: fixture.service.read(running.thread.id).thread.version,
        turnId: runningTurn.id,
        attemptId: runningAttempt.id,
      });
    }
    await pendingSend;
    expect(abortedWrongAttempt).toBe(false);
    fixture.close();
  });

  it("rejects a handoff to a target provider that is not ready", async () => {
    const fixture = createFixture({ providerBReadiness: "unavailable" });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Readiness-gated handoff",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");

    await expect(
      fixture.service.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        providerInstanceId: ids.providerB,
        modelId: "model-b",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(fixture.service.read(created.thread.id).thread.providerInstanceId).toBe(ids.providerA);
    fixture.close();
  });

  it("applies a provider change once a still-settling provider reports ready on re-probe", async () => {
    const fixture = createFixture({
      providerBProbeSequence: ["unavailable", "ready"],
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Settling provider",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");

    const changed = await fixture.service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      providerInstanceId: ids.providerB,
      modelId: "model-b",
    });
    expect(changed).toMatchObject({
      kind: "thread-updated",
      thread: { providerInstanceId: ids.providerB, modelId: "model-b" },
    });
    fixture.close();
  });

  it("still refuses a provider change that stays unready after the settle window", async () => {
    const fixture = createFixture({
      providerBProbeSequence: ["unavailable", "unavailable"],
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Unready provider",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");

    await expect(
      fixture.service.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        providerInstanceId: ids.providerB,
        modelId: "model-b",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(fixture.service.read(created.thread.id).thread.providerInstanceId).toBe(ids.providerA);
    fixture.close();
  });

  it("persists a checkpointed disconnected turn for replay after restart", async () => {
    const fixture = createFixture({ providerA: ["checkpoint-disconnect"] });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Restart-safe checkpoint",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");

    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Keep the checkpoint.",
    });

    const beforeRestart = fixture.service.read(created.thread.id);
    expect(beforeRestart.turns[0]?.attempts[0]).toMatchObject({
      outcome: "interrupted",
      responseRefs: [expect.any(Object)],
    });
    expect(beforeRestart.contents.map((content) => content.body)).toContain("checkpoint");
    expect(
      (await replayAll(fixture.service, created.thread.id)).map((frame) => frame.event.kind),
    ).toEqual(expect.arrayContaining(["thread-created", "turn-created", "attempt-updated"]));

    await fixture.restart();
    const restarted = fixture.service.read(created.thread.id);
    expect(restarted).toMatchObject({
      turns: [{ attempts: [{ outcome: "interrupted" }] }],
    });
    expect(restarted.contents.map((content) => content.body)).toContain("checkpoint");
    expect((await replayAll(fixture.service, created.thread.id)).at(-1)?.sequence).toBe(
      restarted.lastSequence,
    );
    fixture.close();
  });

  it("settles a restored waiting attempt before a restart continuation without delivering an old answer", async () => {
    const fixture = createFixture({ providerA: ["question"] });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Restart continuation",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");
    const pending = fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Ask the question.",
    });
    void pending.catch(() => undefined);
    await until(
      () => fixture.service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "waiting",
    );
    // A live question belongs to its running turn and cannot be expired by recovery.
    fixture.service.settleCutOffTurns(created.thread.id);
    expect(fixture.service.read(created.thread.id).turns[0]?.attempts[0]?.outcome).toBe("waiting");
    await fixture.restart();
    fixture.service.settleCutOffTurns(created.thread.id);
    const attempt = fixture.service.read(created.thread.id).turns[0]?.attempts[0];
    expect(attempt?.outcome).toBe("interrupted");
    expect(attempt?.pendingQuestion).toBeUndefined();
    fixture.close();
  });

  it.each([
    {
      who: "the person",
      context: { initiator: "user" },
      confirmed: true,
    },
    {
      who: "an outside agent",
      context: { initiator: "agent", fromOutsideAgent: true },
      confirmed: undefined,
    },
  ] as const)(
    "keeps a restored waiting question answerable after restart and continues with the answer of $who",
    async ({ context, confirmed }) => {
      const fixture = createFixture({ providerA: ["question", "complete"] });
      const created = await fixture.service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Waiting question",
      });
      if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");

      // The send parks on the provider's question and stays open on purpose —
      // the turn never settles before the restart.
      const pendingSend = fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Ask the question.",
      });
      void pendingSend.catch(() => undefined);
      await until(() => {
        const attempt = fixture.service.read(created.thread.id).turns[0]?.attempts[0];
        return attempt?.outcome === "waiting" && attempt.pendingQuestion !== undefined;
      });

      await fixture.restart();
      // Startup reaping retains a waiting attempt instead of settling it interrupted.
      const reaped = await fixture.service.reapStaleProviderSessions({ staleAfterMs: 0 });
      expect(reaped.reaped).toBe(0);

      const restored = fixture.service.read(created.thread.id);
      const turn = restored.turns[0];
      const attempt = turn?.attempts[0];
      if (turn === undefined || attempt === undefined)
        throw new Error("Expected the waiting attempt after restart.");
      expect(attempt.outcome).toBe("waiting");
      expect(attempt.pendingQuestion?.requestId).toBe("q-parked");
      expect(fixture.service.listPendingQuestions()).toEqual([
        expect.objectContaining({
          mode: "chat",
          kind: "question",
          threadId: created.thread.id,
          text: "Approve the plan?",
          answer: expect.objectContaining({
            threadId: created.thread.id,
            turnId: turn.id,
            attemptId: attempt.id,
            requestId: "q-parked",
          }),
        }),
      ]);
      expect(fixture.service.navigationRow(created.thread.id)).toMatchObject({
        awaitingInput: true,
        awaitingKind: "user-input",
      });

      const answered = await fixture.service.execute(
        {
          kind: THREAD_COMMAND.text.answerTurnQuestion,
          threadId: created.thread.id,
          expectedVersion: restored.thread.version,
          turnId: turn.id,
          attemptId: attempt.id,
          requestId: "q-parked",
          answer: "Yes",
        },
        context,
      );
      expect(answered).toMatchObject({
        kind: "attempt-updated",
        attempt: {
          id: attempt.id,
          outcome: "interrupted",
          answeredQuestions: [
            expect.objectContaining({
              requestId: "q-parked",
              prompt: "Approve the plan?",
              answer: "Yes",
            }),
          ],
        },
      });

      await until(
        () =>
          fixture.service.read(created.thread.id).turns[1]?.attempts[0]?.outcome === "completed",
      );
      const afterContinue = fixture.service.read(created.thread.id);
      expect(afterContinue.turns[0]?.attempts[0]?.failure).toBeUndefined();
      expect(afterContinue.turns[0]?.attempts[0]?.pendingQuestion).toBeUndefined();
      expect(afterContinue.turns[1]?.attempts[0]?.outcome).toBe("completed");
      expect(fixture.sentTurns.at(-1)?.prompt).toContain("Approve the plan?");
      expect(fixture.sentTurns.at(-1)?.prompt).toContain("Answer: Yes");
      // The words around the answer are Octant's, so the turn does not read as a
      // message the person typed, and only their own answer reads as confirmed.
      const sender = afterContinue.turns[1]?.sender;
      expect(sender?.kind).toBe("wake");
      expect(sender?.confirmedByPerson).toBe(confirmed);
      expect(fixture.service.listPendingQuestions()).toEqual([]);
      fixture.close();
    },
  );

  it("resumes a provider-owned session cleanly when answering a waiting question after restart", async () => {
    const fixture = createFixture({
      providerA: ["question", "complete"],
      providerAConversationOwnership: "provider",
      providerAResumeCursorValue: "provider-session-42",
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Provider-owned waiting question",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");

    const pendingSend = fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Ask before proceeding.",
    });
    void pendingSend.catch(() => undefined);
    await until(() => {
      const attempt = fixture.service.read(created.thread.id).turns[0]?.attempts[0];
      return attempt?.outcome === "waiting" && attempt.pendingQuestion !== undefined;
    });

    await fixture.restart();
    await fixture.service.reapStaleProviderSessions({ staleAfterMs: 0 });
    const restored = fixture.service.read(created.thread.id);
    const turn = restored.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined)
      throw new Error("Expected the waiting attempt after restart.");
    expect(attempt.outcome).toBe("waiting");

    await fixture.service.execute({
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: created.thread.id,
      expectedVersion: restored.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
      requestId: "q-parked",
      answer: "Yes",
    });

    await until(
      () => fixture.service.read(created.thread.id).turns[1]?.attempts[0]?.outcome === "completed",
    );
    expect(fixture.sentTurns.at(-1)?.resumedCursor).toBe("provider-session-42");
    expect(fixture.sentTurns.at(-1)?.prompt).toContain("Answer: Yes");
    fixture.close();
  });

  it("settles a restored waiting attempt interrupted when its question outlived an unresumable provider session", async () => {
    const fixture = createFixture({
      providerA: ["question"],
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Unresumable waiting question",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");

    const pendingSend = fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Ask the question.",
    });
    void pendingSend.catch(() => undefined);
    await until(() => {
      const attempt = fixture.service.read(created.thread.id).turns[0]?.attempts[0];
      return attempt?.outcome === "waiting" && attempt.pendingQuestion !== undefined;
    });

    // Simulate restarting with a provider-owned driver for an attempt that has no resume cursor.
    fixture.persistence.connection.close();
    const reopened = makePersistence(fixture.databasePath);
    const providerOwnedWithoutCursor = makeDriver({
      instanceId: ids.providerA,
      probe: probe(ids.providerA, "model-a"),
      behaviors: ["complete"],
      sentTurns: fixture.sentTurns,
      interruptedSessions: fixture.interruptedSessions,
      conversationOwnership: "provider",
    });
    const restartedService = new FolderlessThreadService({
      persistence: reopened,
      dataDirectory: fixture.dataDirectory,
      uuid: nextUuid(),
      clock: () => now,
      threadWork: new ThreadWorkService({
        persistence: reopened,
        uuid: nextUuid(),
        clock: () => now,
      }),
      driver: () => providerOwnedWithoutCursor,
      contextHarness: new ContextHarnessService({
        persistence: reopened,
        uuid: nextUuid(),
        clock: () => now,
      }),
      capacityScheduler: makeProviderCapacityScheduler({
        now: () => Date.parse(now),
        random: () => 0.5,
        maxRetryJitterMs: 0,
        ambiguousReservationTtlMs: 60_000,
      }),
      researchRouter: new ResearchRouter({
        webSearch: { search: async () => ({ query: "x", backend: "searxng", results: [] }) },
      }),
    });

    const restored = restartedService.read(created.thread.id);
    const turn = restored.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined)
      throw new Error("Expected the waiting attempt after restart.");
    expect(attempt.outcome).toBe("waiting");
    expect(attempt.pendingQuestion?.requestId).toBe("q-parked");
    expect(restartedService.listPendingQuestions()).toEqual([]);

    await expect(
      restartedService.execute({
        kind: THREAD_COMMAND.text.answerTurnQuestion,
        threadId: created.thread.id,
        expectedVersion: restored.thread.version,
        turnId: turn.id,
        attemptId: attempt.id,
        requestId: "q-parked",
        answer: "Yes",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });

    const settled = restartedService.read(created.thread.id).turns[0]?.attempts[0];
    expect(settled?.outcome).toBe("interrupted");
    expect(settled?.failure?.code).toBe("unavailable");
    expect(settled?.pendingQuestion).toBeUndefined();
    reopened.connection.close();
  });

  it("refuses to continue a secret question after restart and clears an orphaned question when the person sends a new message", async () => {
    const fixture = createFixture({ providerA: ["secret-question", "complete"] });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Secret waiting question",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");

    const pendingSend = fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Ask for a token.",
    });
    void pendingSend.catch(() => undefined);
    await until(() => {
      const attempt = fixture.service.read(created.thread.id).turns[0]?.attempts[0];
      return attempt?.outcome === "waiting" && attempt.pendingQuestion !== undefined;
    });

    await fixture.restart();
    const restored = fixture.service.read(created.thread.id);
    const turn = restored.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined)
      throw new Error("Expected the waiting attempt after restart.");
    expect(fixture.service.listPendingQuestions()).toEqual([]);

    await expect(
      fixture.service.execute(
        {
          kind: THREAD_COMMAND.text.answerTurnQuestion,
          threadId: created.thread.id,
          expectedVersion: restored.thread.version,
          turnId: turn.id,
          attemptId: attempt.id,
          requestId: "q-parked",
          secretAnswer: "super-secret-value",
        },
        { initiator: "user" },
      ),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });

    // And a fresh message supersedes a waiting question without leaving an old card.
    const nextFixture = createFixture({ providerA: ["question", "complete"] });
    const nextThread = await nextFixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Superseded waiting question",
    });
    if (nextThread.kind !== "thread-created") throw new Error("Expected a created text thread.");
    const pendingNext = nextFixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: nextThread.thread.id,
      expectedVersion: nextThread.thread.version,
      prompt: "Ask before restart.",
    });
    void pendingNext.catch(() => undefined);
    await until(
      () =>
        nextFixture.service.read(nextThread.thread.id).turns[0]?.attempts[0]?.outcome === "waiting",
    );
    await nextFixture.restart();
    const afterRestart = nextFixture.service.read(nextThread.thread.id);
    await nextFixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: nextThread.thread.id,
      expectedVersion: afterRestart.thread.version,
      prompt: "Never mind, do something else.",
    });
    const afterSend = nextFixture.service.read(nextThread.thread.id);
    expect(afterSend.turns[0]?.attempts[0]?.outcome).toBe("interrupted");
    expect(afterSend.turns[0]?.attempts[0]?.pendingQuestion).toBeUndefined();
    expect(afterSend.turns[1]?.attempts[0]?.outcome).toBe("completed");
    fixture.close();
    nextFixture.close();
  });

  it("cancels, refuses unsupported original inputs until an explicit text-only choice, and persists research and work state", async () => {
    const fixture = createFixture({
      providerA: ["complete", "pending"],
      providerB: ["complete", "complete"],
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Handoff lifecycle",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");

    const attachment = await fixture.service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "historical-note.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("kept locally"),
    });
    const afterUpload = fixture.service.read(created.thread.id);
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: afterUpload.thread.version,
      prompt: "First provider turn.",
      attachmentIds: [attachment.id],
    });
    expect(fixture.service.read(created.thread.id).turns[0]?.attempts[0]?.outcome).toBe(
      "completed",
    );

    const beforeCancellation = fixture.service.read(created.thread.id);
    const pendingSend = fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: beforeCancellation.thread.version,
      prompt: "Cancel this turn.",
    });
    await until(
      () => fixture.service.read(created.thread.id).turns[1]?.attempts[0]?.outcome === "streaming",
    );
    const streaming = fixture.service.read(created.thread.id);
    const pendingTurn = streaming.turns[1]!;
    const pendingAttempt = pendingTurn.attempts[0]!;
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.interruptTurn,
      threadId: created.thread.id,
      expectedVersion: streaming.thread.version,
      turnId: pendingTurn.id,
      attemptId: pendingAttempt.id,
    });
    await pendingSend;
    expect(fixture.service.read(created.thread.id).turns[1]?.attempts[0]?.outcome).toBe(
      "cancelled",
    );
    expect(fixture.interruptedSessions).toContain(String(pendingAttempt.providerSessionId));

    const beforeRejectedHandoff = fixture.service.read(created.thread.id);
    await expect(
      fixture.service.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: created.thread.id,
        expectedVersion: beforeRejectedHandoff.thread.version,
        providerInstanceId: ids.providerB,
        modelId: "missing-model",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.service.read(created.thread.id).thread.providerInstanceId).toBe(ids.providerA);

    const beforeHandoff = fixture.service.read(created.thread.id);
    const handedOff = await fixture.service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: created.thread.id,
      expectedVersion: beforeHandoff.thread.version,
      providerInstanceId: ids.providerB,
      modelId: "model-b",
    });
    if (handedOff.kind !== "thread-updated") throw new Error("Expected a provider handoff update.");
    expect(handedOff).toMatchObject({
      thread: {
        handoffWarning: {
          targetProviderInstanceId: ids.providerB,
          targetModelId: "model-b",
          omittedAttachments: [
            {
              attachmentId: attachment.id,
              displayName: "historical-note.txt",
              mediaType: "text/plain",
              reason: "native-attachments-unsupported",
            },
          ],
        },
      },
    });

    const searxng = await fixture.service.execute({
      kind: THREAD_COMMAND.text.changeResearch,
      threadId: created.thread.id,
      expectedVersion: handedOff.thread.version,
      researchEnabled: true,
      researchRouting: "searxng",
    });
    if (searxng.kind !== "thread-updated") throw new Error("Expected a research update.");
    const beforeRefusal = fixture.service.read(created.thread.id);
    const sendsBeforeRefusal = fixture.sentTurns.length;
    await expect(
      fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: searxng.thread.version,
        prompt: "Use configured search.",
      }),
    ).rejects.toMatchObject({
      failure: { message: expect.stringContaining("historical-note.txt (unsupported)") },
    });
    expect(fixture.sentTurns).toHaveLength(sendsBeforeRefusal);
    expect(fixture.service.read(created.thread.id).turns).toHaveLength(beforeRefusal.turns.length);
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: searxng.thread.version,
      prompt: "Use configured search.",
      contextInputPolicy: "text-only",
    });
    expect(
      fixture.service.read(created.thread.id).turns.at(-1)?.attempts.at(-1)?.inputReceipt,
    ).toMatchObject({ purpose: "provider-switch", policy: "text-only", included: 0, omitted: 1 });
    const searxngTurn = fixture.sentTurns.at(-1);
    expect(searxngTurn).toMatchObject({
      providerInstanceId: ids.providerB,
      attachmentIds: [],
      toolNames: ["web-search"],
    });
    expect(fixture.sentTurns[0]?.attachmentIds).toEqual([attachment.id]);
    expect(fixture.service.read(created.thread.id).attachments).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: attachment.id })]),
    );
    const contextSnapshot = fixture.contextHarness.inspect(
      decodeContextSubjectRef({
        aggregateType: "thread.text",
        aggregateId: String(created.thread.id),
      }),
    );
    expect(contextSnapshot.next.manifest.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: { kind: "file", referenceId: String(attachment.id) },
          label: "historical-note.txt",
          state: "omitted",
          includedSize: 0,
        }),
      ]),
    );
    const omittedAttachment = contextSnapshot.next.manifest.entries.find(
      (entry) => entry.source.kind === "file" && entry.source.referenceId === String(attachment.id),
    );
    expect(contextSnapshot.next.plan.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entryId: omittedAttachment?.id,
          state: "omitted",
          reason: "ineligible",
        }),
      ]),
    );

    const beforeNativeResearch = fixture.service.read(created.thread.id);
    const nativeResearch = await fixture.service.execute({
      kind: THREAD_COMMAND.text.changeResearch,
      threadId: created.thread.id,
      expectedVersion: beforeNativeResearch.thread.version,
      researchEnabled: true,
      researchRouting: "provider-native",
    });
    if (nativeResearch.kind !== "thread-updated") throw new Error("Expected a research update.");
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: nativeResearch.thread.version,
      prompt: "Use native research.",
    });
    expect(fixture.sentTurns.at(-1)).toMatchObject({
      providerInstanceId: ids.providerB,
      toolNames: [],
    });

    await fixture.service.execute({
      kind: THREAD_COMMAND.text.addWorkItem,
      threadId: created.thread.id,
      expectedVersion: 0 as AggregateVersion,
      itemId: ids.workItem,
      title: "Review the handoff",
      status: "pending",
      position: 0,
      origin: "user",
    });
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.openFollowUp,
      threadId: created.thread.id,
      expectedVersion: 0 as AggregateVersion,
      triggerSequence: 9,
      reason: "Review the handoff",
      origin: "manual",
    });

    await fixture.restart();
    const restarted = fixture.service.read(created.thread.id);
    expect(restarted).toMatchObject({
      thread: {
        handoffWarning: {
          omittedAttachments: [expect.objectContaining({ attachmentId: attachment.id })],
        },
      },
    });
    expect(restarted.workItems).toEqual([
      expect.objectContaining({ id: ids.workItem, title: "Review the handoff" }),
    ]);
    expect(restarted.followUp).toMatchObject({ state: "open", reason: "Review the handoff" });
    const archived = await fixture.service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: created.thread.id,
      expectedVersion: restarted.thread.version,
      lifecycle: "archived",
    });
    expect(archived).toMatchObject({ kind: "thread-updated", thread: { lifecycle: "archived" } });
    fixture.close();
  });

  it("resumes an interrupted purge after restart and leaves deleted content absent", async () => {
    const fixture = createFixture({ providerA: ["complete"] });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Purge lifecycle",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Delete this content.",
    });
    const view = fixture.service.read(created.thread.id);
    const contentIds = view.contents.map((content) => content.contentId);
    expect(contentIds).not.toHaveLength(0);

    fixture.persistence.connection.exec(`
      CREATE TRIGGER fail_deleted_lifecycle_event
      BEFORE INSERT ON event_journal
      WHEN NEW.event_name = 'thread.text.deleted@1'
      BEGIN
        SELECT RAISE(ABORT, 'deterministic purge interruption');
      END;
    `);
    await expect(
      fixture.service.execute({
        kind: THREAD_COMMAND.text.delete,
        threadId: created.thread.id,
        expectedVersion: view.thread.version,
      }),
    ).rejects.toThrow();
    expect(fixture.persistence.readThreadWithoutFolder(created.thread.id)?.lifecycle).toBe(
      "deleting",
    );
    expect(fixture.persistence.readPendingFolderlessPurges()).toHaveLength(1);
    fixture.persistence.connection.exec("DROP TRIGGER fail_deleted_lifecycle_event");

    await fixture.restart();
    expect(fixture.persistence.readThreadWithoutFolder(created.thread.id)?.lifecycle).toBe(
      "deleted",
    );
    await expect(
      fixture.service.bootstrap().then((bootstrap) => bootstrap.threads),
    ).resolves.toEqual([]);
    for (const contentId of contentIds) {
      expect(fixture.persistence.readFolderlessContent(String(contentId))).toBeUndefined();
    }
    try {
      fixture.service.read(created.thread.id);
      expect.unreachable("Deleted thread must not be readable.");
    } catch (error) {
      expect(error).toMatchObject({ failure: { category: "invalid" } });
    }
    fixture.close();
  });

  it("refuses a text thread or branch under the id of a marked checkout or folder thread and leaves that thread's mark", async () => {
    for (const mode of ["code", "work"] as const) {
      const fixture = createFixture({ providerA: ["complete"] });
      const { connection, journal } = fixture.persistence;
      const heldId = decodeThreadId(
        mode === "code"
          ? "86000000-0000-4000-8000-0000000c0de1"
          : "86000000-0000-4000-8000-0000000a0be1",
      );
      connection
        .prepare(
          `INSERT INTO event_journal (
            event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
            correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
          ) VALUES (?, ?, ?, 1, ?, 1, ?, 'system', ?, ?, ?, 'local')`,
        )
        .run(
          randomUUID(),
          THREAD_STREAM_BY_ROUTE[mode],
          heldId,
          "thread.created@1",
          randomUUID(),
          ids.actor,
          now,
          JSON.stringify({ kind: "thread-created", thread: { id: heldId } }),
        );
      const marked = new ExternalContentIngestionStore({
        journal,
        connection,
        uuid: randomUUID,
        clock: () => now,
        actor: decodeEventActor({ kind: "system", actorId: ids.actor }),
      }).record({
        threadId: heldId,
        provenance: { origin: "external-content", sourceLabel: "web" },
        contentReference: "page-1",
        correlationId: randomUUID(),
        authorized: true,
      });
      expect(marked.kind).toBe("recorded");

      await expect(
        fixture.service.execute({
          kind: THREAD_COMMAND.text.create,
          hostId: "local",
          title: "Same id",
          threadId: heldId,
        }),
      ).rejects.toMatchObject({
        failure: { category: "invalid", message: "That thread ID is already in use." },
      });

      const source = await fixture.service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Source",
      });
      if (source.kind !== "thread-created") throw new Error("Expected a created text thread.");
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: source.thread.id,
        expectedVersion: source.thread.version,
        prompt: "First question",
      });
      const view = fixture.service.read(source.thread.id);
      const turn = view.turns[0];
      if (turn === undefined) throw new Error("Expected a Chat turn.");
      await expect(
        fixture.service.execute({
          kind: THREAD_COMMAND.text.branch,
          threadId: source.thread.id,
          expectedVersion: view.thread.version,
          turnId: turn.id,
          title: "Same id branch",
          branchThreadId: heldId,
        }),
      ).rejects.toMatchObject({
        failure: { category: "invalid", message: "That thread ID is already in use." },
      });

      expect(fixture.persistence.readThreadWithoutFolder(heldId)).toBeUndefined();
      expect(readThreadExternalContentTaint(connection, heldId).externalContentIngested).toBe(true);
      fixture.close();
    }
  });

  it("carries attached text files across a host restart and honors an explicit text-only provider switch boundary", async () => {
    const fixture = createFixture({
      providerA: ["complete", "complete"],
      providerB: ["complete", "complete"],
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Restart attached files",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a created text thread.");
    const beforeRestartAttachment = await fixture.service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "deploy.yaml",
      mediaType: "application/yaml",
      bytes: new TextEncoder().encode("replicas: 3\n"),
    });
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: fixture.service.read(created.thread.id).thread.version,
      prompt: "Review this deployment",
      attachmentIds: [beforeRestartAttachment.id],
    });

    await fixture.restart();

    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: fixture.service.read(created.thread.id).thread.version,
      prompt: "Continue after restart",
    });
    const rebuiltAfterRestart = fixture.sentTurns
      .at(-1)
      ?.context.find(
        (block) => block.kind === "user-message" && block.text.includes("Review this deployment"),
      );
    expect(rebuiltAfterRestart?.text).toContain("replicas: 3");

    // Switching to provider B with explicit text-only keeps the excluded earlier file out of rebuilt history.
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: created.thread.id,
      expectedVersion: fixture.service.read(created.thread.id).thread.version,
      providerInstanceId: ids.providerB,
      modelId: "model-b",
    });
    const afterSwitchAttachment = await fixture.service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("86000000-0000-4000-8000-000000000099"),
      displayName: "next.yaml",
      mediaType: "application/yaml",
      bytes: new TextEncoder().encode("replicas: 5\n"),
    });
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: fixture.service.read(created.thread.id).thread.version,
      prompt: "Switch without old files",
      attachmentIds: [afterSwitchAttachment.id],
      contextInputPolicy: "text-only",
    });
    const switchContextText = (fixture.sentTurns.at(-1)?.context ?? [])
      .map((block) => block.text)
      .join("\n");
    expect(switchContextText).not.toContain("replicas: 3");
    expect(switchContextText).toContain("replicas: 5");

    // A follow-up turn on provider B carries the file attached after the switch, still excluding the pre-switch one.
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: fixture.service.read(created.thread.id).thread.version,
      prompt: "Follow up on provider B",
    });
    const followUpContextText = (fixture.sentTurns.at(-1)?.context ?? [])
      .map((block) => block.text)
      .join("\n");
    expect(followUpContextText).not.toContain("replicas: 3");
    expect(followUpContextText).toContain("replicas: 5");
    fixture.close();
  });
});
