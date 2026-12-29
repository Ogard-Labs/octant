import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  AGENT_MUTATION_RECEIPT_AGGREGATE,
  AgentGrantId,
  CorrelationId,
  DEFAULT_AGENT_GRANT_LIMITS,
  EventId,
  EventName,
  decodeAggregateVersion,
  decodeEventActor,
  decodeFolderlessAttachmentId,
  decodeFolderlessRouteCommand,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderObservedState,
  decodeThreadId,
  decodeUtcTimestamp,
  decodeWindowId,
  type AgentAccessResult,
  type AgentGrantScope,
  type FolderlessSettings,
  type ProviderProbeResult,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { runAgentMcpServer, type OpenedLocalControlSession } from "@octant/cli/agent-tools";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Cause, Context, Effect, Exit, Layer, Queue, Schema, Scope, Stream } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationInputTransfer } from "../attachments/conversationInputTransfer";
import { ContextHarnessService } from "../context/contextHarnessService";
import { makeProviderCapacityScheduler } from "../context/contextRuntime";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { FolderlessAttachmentStore } from "../folderless/folderlessAttachmentStore";
import { FolderlessThreadService } from "../folderless/folderlessThreadService";
import { ResearchRouter } from "../folderless/research/researchRouter";
import { ThreadWorkService } from "../folderless/threadWorkService";
import {
  FOLDERLESS_SETTINGS_AGGREGATE_ID,
  readFolderlessSettings,
  readThreadWithoutFolder,
  readThreadsWithoutFolder,
} from "../persistence/folderlessThreadProjection";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createAgentAccessAdministrationRouteHandler } from "./agentAccessAdministrationRoutes";
import { createAgentAccessListenerRouteHandler } from "./agentAccessRoutes";
import { AGENT_ACCESS_LOCAL_ACTOR, AgentAccessService } from "./agentAccessService";
import type { AgentSessionDependencies } from "./agentAccessSession";
import { AgentMutationReceiptService } from "./agentMutationReceiptService";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const hostId = "30000000-0000-4000-8000-000000000001";
const providerId = "86000000-0000-4000-8000-000000000003";
const modelId = "model-a";
const codeProjectId = "20000000-0000-4000-8000-000000000001";
const origin = "https://192.168.1.20:8443";
const pin = `sha256-${"A".repeat(43)}`;
const desktopSecret = "desktop-secret-for-local-cli-tests";

const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeGrantId = Schema.decodeUnknownSync(AgentGrantId);

function createdGrantId(result: AgentAccessResult): string {
  if (result.kind !== "grant") throw new Error(`Expected grant, got ${result.kind}`);
  return String(result.grant.grant.grantId);
}

function makeProbe(at: string): ProviderProbeResult {
  return decodeProviderObservedState({
    instanceId: decodeProviderInstanceId(providerId),
    readiness: "ready",
    processState: "running",
    models: [
      {
        id: modelId,
        displayName: modelId,
        contextLimit: 8_000,
        reasoning: "supported",
        inputModalities: ["text"],
        options: [],
        source: "discovered",
        verification: "verified",
      },
      {
        id: "model-b",
        displayName: "model-b",
        contextLimit: 8_000,
        reasoning: "supported",
        inputModalities: ["text"],
        options: [],
        source: "discovered",
        verification: "verified",
      },
    ],
    verifiedToolModelIds: [modelId],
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
    observedAt: at,
  });
}

function makeProvidersBootstrap(at: string) {
  return {
    instances: [
      {
        id: providerId,
        driverKind: "openai-compatible",
        displayName: "OpenAI",
        enabled: true,
        environmentPolicy: "inherit-host",
        configuration: {
          kind: "openai-compatible-http",
          baseUrl: "http://127.0.0.1:1/v1/",
          protocol: "auto",
          manualModelIds: [],
          authentication: "none",
        },
        version: 1,
        createdAt: at,
        updatedAt: at,
      },
    ],
    defaults: {
      permissionPersistence: "current-session",
      version: 0,
    },
    observedStates: [makeProbe(at)],
  };
}

async function createRealChatHost(options: {
  readonly dataDir: string;
  readonly clock: { now: number };
  readonly onProviderStart?: () => Promise<void> | void;
  readonly onProviderCompleted?: () => void;
  readonly onBeforeChatCommand?: (kind: string) => Promise<void> | void;
  readonly onBeforeThreadRead?: (threadId: string) => Promise<void> | void;
  readonly onBeforeProjectsRead?: () => Promise<void> | void;
  readonly onResolvePendingWait?: (toolName: string, keyDigest: string) => void;
  readonly isThreadDeleted?: (threadId: string) => boolean;
}) {
  const nowIso = () => new Date(options.clock.now).toISOString();
  const scope = Effect.runSync(Scope.make());
  const built = await Effect.runPromise(
    Layer.buildWithScope(
      makePersistenceLive({ dataDirectory: options.dataDir, clock: nowIso }),
      scope,
    ),
  );
  const persistence = Context.get(built, Persistence);
  const { connection, journal } = persistence;

  // Seed default Chat settings once on a fresh database.
  if (readFolderlessSettings(connection) === undefined) {
    const settings: FolderlessSettings = {
      defaultProviderInstanceId: decodeProviderInstanceId(providerId),
      defaultModelId: decodeProviderModelId(modelId),
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be concise.",
      version: decodeAggregateVersion(1),
      updatedAt: decodeUtcTimestamp(nowIso()),
    };
    journal.append({
      aggregate: { aggregateType: "text-settings", aggregateId: FOLDERLESS_SETTINGS_AGGREGATE_ID },
      expectedVersion: decodeAggregateVersion(0),
      events: [
        {
          eventId: decodeEventId(randomUUID()),
          eventName: decodeEventName("text.settings-updated@1"),
          eventVersion: 1,
          correlationId: decodeCorrelationId(randomUUID()),
          actor: decodeEventActor({
            kind: "local-user",
            actorId: "86000000-0000-4000-8000-000000000001",
          }),
          occurredAt: decodeUtcTimestamp(nowIso()),
          payload: { kind: "settings-updated", settings },
        },
      ],
    });
  }

  let providerTurnStarts = 0;
  let seq = 0;
  const driver: ProviderDriver = {
    kind: "openai-compatible",
    conversationOwnership: "host",
    probe: () => Effect.succeed(makeProbe(nowIso())),
    acquire: () => {
      const queue = Effect.runSync(Queue.unbounded<ProviderRuntimeEvent, Cause.Done>());
      return Effect.succeed({
        subscribe: Effect.succeed(Stream.fromQueue(queue)),
        start: (startInput) => Effect.succeed({ sessionId: startInput.sessionId }),
        resume: (resumeInput) =>
          Effect.succeed({
            sessionId: resumeInput.sessionId,
            resumeCursor: resumeInput.resumeCursor,
          }),
        send: (turn) =>
          Effect.gen(function* () {
            providerTurnStarts += 1;
            if (options.onProviderStart !== undefined) {
              yield* Effect.promise(async () => {
                await options.onProviderStart?.();
              });
            }
            const instanceId = decodeProviderInstanceId(providerId);
            const correlationId = decodeCorrelationId(randomUUID());
            seq += 1;
            yield* Queue.offer(queue, {
              kind: "text-delta",
              instanceId,
              sessionId: turn.sessionId,
              sequence: seq,
              correlationId,
              occurredAt: decodeUtcTimestamp(nowIso()),
              text: "All checks passed.",
            });
            seq += 1;
            yield* Queue.offer(queue, {
              kind: "completed",
              instanceId,
              sessionId: turn.sessionId,
              sequence: seq,
              correlationId,
              occurredAt: decodeUtcTimestamp(nowIso()),
            });
            options.onProviderCompleted?.();
          }),
        interrupt: () => Effect.void,
        stop: () => Effect.void,
        answerApproval: () => Effect.void,
        answerUserInput: () => Effect.void,
        answerTool: () => Effect.void,
      });
    },
  };

  const contextHarness = new ContextHarnessService({
    persistence,
    uuid: randomUUID,
    clock: nowIso,
  });
  const threadWork = new ThreadWorkService({
    persistence,
    uuid: randomUUID,
    clock: nowIso,
  });
  const externalContent = new ExternalContentIngestionStore({
    connection,
    journal,
    clock: nowIso,
    uuid: randomUUID,
    actor: AGENT_ACCESS_LOCAL_ACTOR,
  });

  const chatService = new FolderlessThreadService({
    persistence,
    dataDirectory: options.dataDir,
    conversationInputTransfer: new ConversationInputTransfer({
      dataDirectory: options.dataDir,
      ownerCurrent: (owner) =>
        persistence.readThreadWithoutFolder(decodeThreadId(owner.threadId))?.lifecycle === "active",
      sourceCurrent: (reference) =>
        persistence.readThreadWithoutFolder(decodeThreadId(reference.source.threadId))
          ?.lifecycle === "active",
      supports: () => true,
      read: (reference) =>
        new FolderlessAttachmentStore(options.dataDir).read({
          folderlessThreadId: decodeThreadId(reference.source.threadId),
          folderlessAttachmentId: decodeFolderlessAttachmentId(reference.source.attachmentId),
          displayName: reference.displayName,
          size: reference.byteLength,
          hash: reference.digest,
          finalizedAt: decodeUtcTimestamp(nowIso()),
        }),
    }),
    uuid: randomUUID,
    clock: nowIso,
    threadWork,
    driver: () => driver,
    contextHarness,
    capacityScheduler: makeProviderCapacityScheduler({
      now: () => options.clock.now,
      random: () => 0.5,
      maxRetryJitterMs: 0,
      ambiguousReservationTtlMs: 60_000,
    }),
    researchRouter: new ResearchRouter({
      webSearch: { search: async () => ({ query: "x", backend: "searxng", results: [] }) },
    }),
    turnTimeoutMs: 5_000,
    providerChangeProbeSettleMs: 0,
  });

  const windowAuthorityStore = new WindowAuthorityStore();
  const access = new AgentAccessService({
    connection,
    journal,
    uuid: randomUUID,
    now: () => options.clock.now,
    listener: () => ({ origin, pin, hostId }),
    projectType: (id) => (id === codeProjectId ? "code" : undefined),
  });
  const receipts = new AgentMutationReceiptService({
    connection,
    journal,
    access,
    uuid: randomUUID,
    now: () => options.clock.now,
    isLocalWindowAlive: (windowId) => {
      try {
        return (
          windowAuthorityStore.currentAuthority(decodeWindowId(windowId), options.clock.now) !==
          undefined
        );
      } catch {
        return false;
      }
    },
  });
  if (options.onResolvePendingWait !== undefined) {
    const origResolvePending = receipts.resolvePending.bind(receipts);
    receipts.resolvePending = async (input) => {
      options.onResolvePendingWait?.(input.toolName, input.keyDigest);
      return await origResolvePending(input);
    };
  }

  let injectChatSendFailure:
    | ((command: Record<string, unknown>) => Promise<Response | undefined> | Response | undefined)
    | undefined;
  let injectThreadReadFailure: ((threadId: string) => Response | undefined) | undefined;
  let injectMarkOutsideContentFailure = false;

  const sessionDeps: AgentSessionDependencies = {
    service: access,
    hostId: () => hostId,
    threadProject: (threadId) => {
      if (options.isThreadDeleted?.(threadId) === true) return undefined;
      try {
        const thread = readThreadWithoutFolder(connection, decodeThreadId(threadId));
        if (thread === undefined) return undefined;
        return thread.projectId === undefined ? {} : { projectId: String(thread.projectId) };
      } catch {
        return undefined;
      }
    },
    threadAccess: (threadId) => {
      if (options.isThreadDeleted?.(threadId) === true) return undefined;
      try {
        const thread = readThreadWithoutFolder(connection, decodeThreadId(threadId));
        if (thread === undefined) return undefined;
        return {
          kind: "chat",
          modelId: String(thread.modelId),
          lifecycle: thread.lifecycle,
          ...(thread.completedAt === undefined ? {} : { completedAt: String(thread.completedAt) }),
        };
      } catch {
        return undefined;
      }
    },
    markOutsideContent: (threadId, grant) => {
      if (injectMarkOutsideContentFailure) {
        throw new Error("outside content store unavailable");
      }
      externalContent.record({
        threadId,
        provenance: { origin: "external-content", sourceLabel: "outside-agent" },
        contentReference: `agent-access:${String(grant.grantId)}`,
        correlationId: randomUUID(),
        authorized: true,
      });
    },
    dispatch: async ({ request }) => {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/api/projects/bootstrap") {
        await options.onBeforeProjectsRead?.();
        return Response.json({ active: [], archived: [], availability: [], memory: [] });
      }
      if (request.method === "GET" && url.pathname === "/api/providers/bootstrap") {
        return Response.json(makeProvidersBootstrap(nowIso()));
      }
      if (request.method === "GET" && url.pathname === "/api/chat/bootstrap") {
        const projected = readFolderlessSettings(connection);
        return Response.json({
          settings: projected?.settings,
          threads: readThreadsWithoutFolder(connection),
        });
      }
      if (request.method === "GET" && url.pathname === "/api/pending-requests") {
        return Response.json({ requests: [], truncated: false });
      }
      const nativeSession = /^\/api\/native-harness\/sessions\/([^/]+)$/.exec(url.pathname);
      if (request.method === "GET" && nativeSession !== null) {
        return Response.json({ view: null });
      }
      const chatThread = /^\/api\/chat\/threads\/([^/]+)$/.exec(url.pathname);
      if (request.method === "GET" && chatThread !== null) {
        const tid = chatThread[1] ?? "";
        await options.onBeforeThreadRead?.(tid);
        const injectedRead = injectThreadReadFailure?.(tid);
        if (injectedRead !== undefined) return injectedRead;
        if (options.isThreadDeleted?.(tid) === true) {
          return Response.json({ message: "No thread found." }, { status: 404 });
        }
        try {
          return Response.json(chatService.read(decodeThreadId(tid)));
        } catch {
          return Response.json({ message: "No thread found." }, { status: 404 });
        }
      }
      if (request.method === "POST" && url.pathname === "/api/chat/commands") {
        const body = (await request.json()) as Record<string, unknown>;
        if (typeof body["kind"] === "string") {
          await options.onBeforeChatCommand?.(body["kind"]);
        }
        if (body["kind"] === "send-chat-turn" || body["kind"] === THREAD_COMMAND.text.sendTurn) {
          const injected = await injectChatSendFailure?.(body);
          if (injected !== undefined) return injected;
        }
        try {
          const command = decodeFolderlessRouteCommand(body);
          if (
            command.kind === THREAD_COMMAND.text.createToolsOff ||
            command.kind === THREAD_COMMAND.text.sendToolsOffTurn
          ) {
            return Response.json({ message: "Unsupported" }, { status: 400 });
          }
          const result = await chatService.execute(command);
          return Response.json(result);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return Response.json({ message }, { status: 400 });
        }
      }
      return Response.json(
        { message: `Unhandled ${request.method} ${url.pathname}` },
        { status: 404 },
      );
    },
  };

  const mcpHandler = createAgentAccessListenerRouteHandler({
    service: access,
    session: sessionDeps,
    mutationReceipts: receipts,
    version: "test",
    pollIntervalMs: 5,
  });

  const adminHandler = createAgentAccessAdministrationRouteHandler({
    desktopBridgeSecret: desktopSecret,
    windowAuthorityStore,
    service: access,
    mutationReceipts: receipts,
    stopRunningTurns: async () => undefined,
    now: () => options.clock.now,
  });

  return {
    connection,
    journal,
    chatService,
    access,
    receipts,
    windowAuthorityStore,
    mcpHandler,
    adminHandler,
    providerTurnStarts: () => providerTurnStarts,
    setInjectChatSendFailure: (
      fn:
        | ((
            command: Record<string, unknown>,
          ) => Promise<Response | undefined> | Response | undefined)
        | undefined,
    ) => {
      injectChatSendFailure = fn;
    },
    setInjectThreadReadFailure: (fn: ((threadId: string) => Response | undefined) | undefined) => {
      injectThreadReadFailure = fn;
    },
    setInjectMarkOutsideContentFailure: (enabled: boolean) => {
      injectMarkOutsideContentFailure = enabled;
    },
    close: async () => {
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  };
}

function makeGrantScope(overrides: Partial<AgentGrantScope> = {}): AgentGrantScope {
  return {
    projects: [],
    modes: ["chat"],
    highestLevel: "ask-first",
    threads: "own",
    tools: ["start_work", "send_message", "read_thread"],
    limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 2, turnsPerDay: 5 },
    direct: true,
    ...overrides,
  };
}

async function callMcp(
  handler: ReturnType<typeof createAgentAccessListenerRouteHandler>,
  bearerKey: string,
  name: string,
  args: Record<string, unknown>,
  id = 1,
  extraHeaders: Readonly<Record<string, string>> = {},
) {
  const response = await handler(
    new Request(`${origin}/api/agent-access/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${bearerKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
    { sourceClass: "lan-private" },
  );
  if (response === undefined) throw new Error("Expected response.");
  const contentType = response.headers.get("content-type") ?? "";
  const raw = await response.text();
  let body: {
    result?: {
      isError?: boolean;
      content: Array<{ text: string }>;
      structuredContent: Record<string, unknown>;
    };
    error?: unknown;
  };
  if (contentType.includes("text/event-stream")) {
    const dataLine = raw
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trim())
      .join("\n");
    body = dataLine.length > 0 ? (JSON.parse(dataLine) as typeof body) : {};
  } else {
    body = JSON.parse(raw) as typeof body;
  }
  return {
    status: response.status,
    contentType,
    body,
  };
}

describe("Agent mutation retry keys end-to-end", () => {
  it("supports caller-supplied Chat threadId, guarantees single provider turn on retry/canonical match/concurrency, isolates grants, refunds deterministic refusals, and enforces narrowing/revocation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-retry-e2e-"));
    directories.push(dir);
    const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };
    const enteredCreate = Promise.withResolvers<void>();
    const releaseCreate = Promise.withResolvers<void>();
    const enteredCoalesce = Promise.withResolvers<void>();
    const firstTurnCompleted = Promise.withResolvers<void>();
    let gateCreate = false;
    let watchCoalesce = false;
    let completedTurns = 0;

    const host = await createRealChatHost({
      dataDir: dir,
      clock,
      onBeforeChatCommand: async (kind) => {
        if (gateCreate && kind === THREAD_COMMAND.text.create) {
          gateCreate = false;
          enteredCreate.resolve();
          await releaseCreate.promise;
        }
      },
      onResolvePendingWait: () => {
        if (watchCoalesce) {
          watchCoalesce = false;
          enteredCoalesce.resolve();
        }
      },
      onProviderCompleted: () => {
        completedTurns += 1;
        if (completedTurns === 1) firstTurnCompleted.resolve();
      },
    });
    try {
      // 1. Direct Chat thread create accepts caller-supplied UUID, validates UUID format, and rejects duplicates.
      const explicitThreadId = randomUUID();
      const directCreate = await host.chatService.execute({
        kind: THREAD_COMMAND.text.create,
        threadId: decodeThreadId(explicitThreadId),
        title: "Explicit UUID chat",
      });
      expect(directCreate).toMatchObject({
        kind: "thread-created",
        thread: { id: explicitThreadId },
      });
      await expect(
        host.chatService.execute({
          kind: THREAD_COMMAND.text.create,
          threadId: decodeThreadId(explicitThreadId),
          title: "Duplicate UUID chat",
        }),
      ).rejects.toThrow();
      expect(() =>
        decodeFolderlessRouteCommand({
          kind: "create-chat-thread",
          threadId: "not-a-valid-uuid",
          title: "Bad UUID",
        }),
      ).toThrow();

      // 2. Create two separate grants to prove strict cross-grant isolation.
      const grantAId = createdGrantId(
        host.access.execute(
          { kind: "create", draft: { name: "E2E bot A", scope: makeGrantScope(), days: 30 } },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const grantBId = createdGrantId(
        host.access.execute(
          { kind: "create", draft: { name: "E2E bot B", scope: makeGrantScope(), days: 30 } },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const rotA = host.access.execute(
        { kind: "rotate-direct-key", grantId: decodeGrantId(grantAId) },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      const rotB = host.access.execute(
        { kind: "rotate-direct-key", grantId: decodeGrantId(grantBId) },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      if (rotA.kind !== "direct-key" || rotB.kind !== "direct-key") {
        throw new Error("Expected direct keys.");
      }
      const keyA = rotA.key;
      const keyB = rotB.key;

      // 3. Concurrent duplicate start_work with same idempotencyKey -> coalesces onto ONE provider turn!
      gateCreate = true;
      watchCoalesce = true;
      const p1 = callMcp(host.mcpHandler, keyA, "start_work", {
        prompt: "Summarize status",
        idempotencyKey: "start-key-0001",
      });
      await enteredCreate.promise;
      const p2 = callMcp(host.mcpHandler, keyA, "start_work", {
        prompt: "Summarize status",
        // Canonical match: explicit case-variant endpoint/model matches omitted default!
        model: "openai/MODEL-A",
        idempotencyKey: "start-key-0001",
      });
      await enteredCoalesce.promise;
      releaseCreate.resolve();

      const [r1, r2] = await Promise.all([p1, p2]);
      await firstTurnCompleted.promise;
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r1.body.result?.isError).toBeUndefined();
      expect(r2.body.result?.isError).toBeUndefined();
      const createdThreadId = String(r1.body.result?.structuredContent["threadId"]);
      expect(createdThreadId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(r2.body.result?.structuredContent["threadId"]).toBe(createdThreadId);
      // Actual fake-provider turn starts === 1!
      expect(host.providerTurnStarts()).toBe(1);
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantAId)?.turnsToday).toBe(
        1,
      );

      // 4. Cross-grant isolation: grant B using the exact same key creates its own thread (no collision/leak).
      const rB = await callMcp(host.mcpHandler, keyB, "start_work", {
        prompt: "Grant B work",
        idempotencyKey: "start-key-0001",
        wait: true,
        timeoutSeconds: 10,
      });
      expect(rB.body.result?.isError).toBeUndefined();
      expect(rB.body.result?.structuredContent["threadId"]).not.toBe(createdThreadId);
      expect(host.providerTurnStarts()).toBe(2);

      // 5. Retry with transient option change (`wait: true`) replays cleanly without starting a new turn.
      const r3 = await callMcp(host.mcpHandler, keyA, "start_work", {
        prompt: "Summarize status",
        idempotencyKey: "start-key-0001",
        wait: true,
        timeoutSeconds: 10,
      });
      expect(r3.status).toBe(200);
      expect(r3.body.result?.isError).toBeUndefined();
      expect(r3.body.result?.structuredContent["threadId"]).toBe(createdThreadId);
      expect(host.providerTurnStarts()).toBe(2);
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantAId)?.turnsToday).toBe(
        1,
      );

      // 6. Same key with different payload -> conflict immediately, zero extra turns or budget!
      const conflict = await callMcp(host.mcpHandler, keyA, "start_work", {
        prompt: "Different prompt!",
        idempotencyKey: "start-key-0001",
      });
      expect(conflict.status).toBe(200);
      expect(conflict.body.result?.isError).toBe(true);
      expect(conflict.body.result?.structuredContent).toMatchObject({
        error: { category: "conflict" },
      });
      expect(host.providerTurnStarts()).toBe(2);
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantAId)?.turnsToday).toBe(
        1,
      );

      // 7. send_message with idempotencyKey -> starts 1 new turn, retry replays without 2nd turn.
      const send1 = await callMcp(host.mcpHandler, keyA, "send_message", {
        threadId: createdThreadId,
        prompt: "Second question",
        idempotencyKey: "send-key-0001",
        wait: true,
        timeoutSeconds: 10,
      });
      expect(send1.body.result?.isError).toBeUndefined();
      expect(host.providerTurnStarts()).toBe(3);

      const send2 = await callMcp(host.mcpHandler, keyA, "send_message", {
        threadId: createdThreadId,
        prompt: "Second question",
        idempotencyKey: "send-key-0001",
        wait: false,
      });
      expect(send2.body.result?.isError).toBeUndefined();
      expect(send2.body.result?.structuredContent["threadId"]).toBe(createdThreadId);
      expect(host.providerTurnStarts()).toBe(3);
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantAId)?.turnsToday).toBe(
        2,
      );

      // 8. Deterministic pre-provider refusal (HTTP 409 thread busy with secret-like raw upstream text)
      //    settles `rejected` with budgetRefunded: true and replays closed-enum template without leaking raw text!
      host.setInjectChatSendFailure(() =>
        Response.json(
          { message: "Thread already has a turn running (raw secret sk_live_secret_xyz)" },
          { status: 409 },
        ),
      );
      const rej1 = await callMcp(host.mcpHandler, keyA, "send_message", {
        threadId: createdThreadId,
        prompt: "Busy refusal test",
        idempotencyKey: "send-key-rej1",
      });
      expect(rej1.body.result?.isError).toBe(true);
      expect(rej1.body.result?.structuredContent).toMatchObject({
        error: { category: "conflict" },
      });
      expect(JSON.stringify(rej1.body)).not.toContain("sk_live_secret_xyz");
      // Daily budget was refunded back to 2!
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantAId)?.turnsToday).toBe(
        2,
      );

      // Replay returns identical deterministic template without touching provider or budget.
      host.setInjectChatSendFailure(undefined);
      const rej2 = await callMcp(host.mcpHandler, keyA, "send_message", {
        threadId: createdThreadId,
        prompt: "Busy refusal test",
        idempotencyKey: "send-key-rej1",
      });
      expect(rej2.body.result?.structuredContent).toEqual(rej1.body.result?.structuredContent);
      expect(host.providerTurnStarts()).toBe(3);
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantAId)?.turnsToday).toBe(
        2,
      );

      // 9. Ambiguous 503 during send_message -> settles unconfirmed, retains daily budget, retry returns unconfirmed without auto-resend!
      host.setInjectChatSendFailure(() =>
        Response.json({ message: "Gateway timeout upstream" }, { status: 503 }),
      );
      const unc1 = await callMcp(host.mcpHandler, keyA, "send_message", {
        threadId: createdThreadId,
        prompt: "Maybe dispatched",
        idempotencyKey: "send-key-unc1",
      });
      expect(unc1.body.result?.isError).toBe(true);
      expect(unc1.body.result?.structuredContent).toMatchObject({
        error: { category: "unconfirmed", threadId: createdThreadId },
      });
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantAId)?.turnsToday).toBe(
        3,
      );

      host.setInjectChatSendFailure(undefined);
      const unc2 = await callMcp(host.mcpHandler, keyA, "send_message", {
        threadId: createdThreadId,
        prompt: "Maybe dispatched",
        idempotencyKey: "send-key-unc1",
      });
      expect(unc2.body.result?.isError).toBe(true);
      expect(unc2.body.result?.structuredContent).toMatchObject({
        error: { category: "unconfirmed", threadId: createdThreadId },
      });
      expect(host.providerTurnStarts()).toBe(3);
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantAId)?.turnsToday).toBe(
        3,
      );

      // 10. Narrowing grant refuses replay without leaking threadId; revoking returns 401!
      const grantBeforeNarrow = host.access.read(grantAId);
      if (grantBeforeNarrow === undefined) throw new Error("Missing grant.");
      const narrowed = host.access.execute(
        {
          kind: "change",
          grantId: decodeGrantId(grantAId),
          expectedGeneration: grantBeforeNarrow.generation,
          name: grantBeforeNarrow.name,
          scope: {
            ...grantBeforeNarrow.scope,
            tools: ["read_thread"],
          },
        },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      expect(narrowed.kind).toBe("grant");
      const narrowedRetry = await callMcp(host.mcpHandler, keyA, "start_work", {
        prompt: "Summarize status",
        idempotencyKey: "start-key-0001",
      });
      expect(narrowedRetry.status).toBe(200);
      expect(narrowedRetry.body.error).toBeUndefined();
      expect(narrowedRetry.body.result?.isError).toBe(true);
      expect(narrowedRetry.body.result?.structuredContent).toMatchObject({
        error: { category: "forbidden" },
      });
      expect(JSON.stringify(narrowedRetry.body)).not.toContain(createdThreadId);

      host.access.execute(
        { kind: "revoke", grantId: decodeGrantId(grantAId), stopRunningTurns: false },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      const revokedRetry = await callMcp(host.mcpHandler, keyA, "start_work", {
        prompt: "Summarize status",
        idempotencyKey: "start-key-0001",
      });
      expect(revokedRetry.status).toBe(401);
      expect(JSON.stringify(revokedRetry.body)).not.toContain(createdThreadId);
    } finally {
      await host.close();
    }
  });

  it("reconciles every crash window across real SQLite restart and handles mid-flight revocation during coalescing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-retry-restart-"));
    directories.push(dir);
    const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };

    let grantId = "";
    let bearerKey = "";
    let keyBeforeCreateDigest = "";
    let keyAfterCreateDigest = "";
    let keyAfterTurnDigest = "";
    let threadAfterCreate = "";
    let threadAfterTurn = "";
    let turnAfterTurn = "";

    // Phase 1: create three realistic orphaned pending states before abrupt host shutdown.
    const host1 = await createRealChatHost({ dataDir: dir, clock });
    try {
      grantId = createdGrantId(
        host1.access.execute(
          {
            kind: "create",
            draft: {
              name: "Restart bot",
              scope: makeGrantScope({
                limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 4, turnsPerDay: 5 },
              }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const rot = host1.access.execute(
        { kind: "rotate-direct-key", grantId: decodeGrantId(grantId) },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      if (rot.kind !== "direct-key") throw new Error("Expected direct key.");
      bearerKey = rot.key;

      const callerId = `grant:${grantId}`;
      const digest = (s: string) => createHash("sha256").update(s).digest("hex");

      // Crash A: claimed start_work, crashed before thread creation.
      keyBeforeCreateDigest = digest("crash-before-create");
      const claimA = host1.receipts.claim({
        callerId,
        toolName: "start_work",
        keyDigest: keyBeforeCreateDigest,
        payloadDigest: digest("payload-a"),
        threadId: randomUUID(),
        plannedTurnId: randomUUID(),
        mode: "chat",
      });
      expect(claimA.kind).toBe("claimed");

      // Crash B: claimed start_work, Chat thread created in authoritative journal, crashed before turn accepted.
      keyAfterCreateDigest = digest("crash-after-create");
      threadAfterCreate = randomUUID();
      const claimB = host1.receipts.claim({
        callerId,
        toolName: "start_work",
        keyDigest: keyAfterCreateDigest,
        payloadDigest: digest("payload-b"),
        threadId: threadAfterCreate,
        plannedTurnId: randomUUID(),
        mode: "chat",
      });
      expect(claimB.kind).toBe("claimed");
      await host1.chatService.execute({
        kind: THREAD_COMMAND.text.create,
        threadId: decodeThreadId(threadAfterCreate),
        title: "Created before crash",
      });

      // Crash C: claimed start_work, Chat thread AND turn accepted in authoritative journal, crashed before settle!
      keyAfterTurnDigest = digest("crash-after-turn");
      threadAfterTurn = randomUUID();
      turnAfterTurn = randomUUID();
      const claimC = host1.receipts.claim({
        callerId,
        toolName: "start_work",
        keyDigest: keyAfterTurnDigest,
        payloadDigest: digest("payload-c"),
        threadId: threadAfterTurn,
        plannedTurnId: turnAfterTurn,
        mode: "chat",
      });
      expect(claimC.kind).toBe("claimed");
      await host1.chatService.execute({
        kind: THREAD_COMMAND.text.create,
        threadId: decodeThreadId(threadAfterTurn),
        title: "Accepted before crash",
      });
      const sendCmd = decodeFolderlessRouteCommand({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: threadAfterTurn,
        expectedVersion: 1,
        submissionId: turnAfterTurn,
        prompt: "Run once before crash",
      });
      if (
        sendCmd.kind === THREAD_COMMAND.text.createToolsOff ||
        sendCmd.kind === THREAD_COMMAND.text.sendToolsOffTurn
      ) {
        throw new Error("Unexpected command kind.");
      }
      await host1.chatService.execute(sendCmd);
      expect(host1.providerTurnStarts()).toBe(1);
      // Abrupt shutdown without settling any of the 3 pending receipts!
    } finally {
      await host1.close();
    }

    // Phase 2: Reopen SQLite on a fresh host instance and run startup recovery.
    const enteredCreate = Promise.withResolvers<void>();
    const releaseCreate = Promise.withResolvers<void>();
    const enteredCoalesce = Promise.withResolvers<void>();
    let gateCreate = false;
    let watchCoalesce = false;
    const host2 = await createRealChatHost({
      dataDir: dir,
      clock,
      onBeforeChatCommand: async (kind) => {
        if (gateCreate && kind === THREAD_COMMAND.text.create) {
          gateCreate = false;
          enteredCreate.resolve();
          await releaseCreate.promise;
        }
      },
      onResolvePendingWait: () => {
        if (watchCoalesce) {
          watchCoalesce = false;
          enteredCoalesce.resolve();
        }
      },
    });
    try {
      host2.receipts.recoverPendingOnStartup();
      // Startup recovery MUST NEVER start a provider turn!
      expect(host2.providerTurnStarts()).toBe(0);

      const callerId = `grant:${grantId}`;
      const rA = host2.receipts.read(callerId, "start_work", keyBeforeCreateDigest);
      expect(rA).toMatchObject({
        outcome: "rejected",
        errorCategory: "unavailable",
        refusalCode: "interrupted-before-create",
        budgetRefunded: true,
      });

      const rB = host2.receipts.read(callerId, "start_work", keyAfterCreateDigest);
      expect(rB).toMatchObject({
        outcome: "unconfirmed",
        errorCategory: "unconfirmed",
        refusalCode: "dispatch-unconfirmed",
        threadId: threadAfterCreate,
      });
      expect(rB?.budgetRefunded).toBe(false);

      const rC = host2.receipts.read(callerId, "start_work", keyAfterTurnDigest);
      expect(rC).toMatchObject({
        outcome: "accepted",
        threadId: threadAfterTurn,
        turnId: turnAfterTurn,
      });
      // Daily budget: A refunded (0), B kept charged (1), C kept charged (1) => total 2!
      expect(host2.access.list().find((g) => String(g.grant.grantId) === grantId)?.turnsToday).toBe(
        2,
      );
      // Attribution was ensured during recovery of C, so read_thread on threadAfterTurn works under "own" threads!
      const readC = await callMcp(host2.mcpHandler, bearerKey, "read_thread", {
        threadId: threadAfterTurn,
      });
      expect(readC.body.result?.isError).toBeUndefined();
      expect(readC.body.result?.structuredContent["threadId"]).toBe(threadAfterTurn);

      // Phase 3: Mid-flight grant revocation while a duplicate retry is deterministically coalescing over SSE!
      gateCreate = true;
      watchCoalesce = true;
      const live1 = callMcp(
        host2.mcpHandler,
        bearerKey,
        "start_work",
        {
          prompt: "Revoke me mid flight",
          idempotencyKey: "mid-flight-revoke-1",
        },
        1,
        { accept: "application/json, text/event-stream" },
      );
      await enteredCreate.promise;
      // Now live1 holds the durable `pending` claim and is blocked before thread create.
      // Launch live2 with the exact same key over SSE so it enters `resolvePending` coalescing.
      const live2 = callMcp(
        host2.mcpHandler,
        bearerKey,
        "start_work",
        {
          prompt: "Revoke me mid flight",
          idempotencyKey: "mid-flight-revoke-1",
        },
        2,
        { accept: "text/event-stream" },
      );
      await enteredCoalesce.promise;
      // Revoke the grant mid-flight while live2 is coalescing over SSE.
      host2.access.execute(
        { kind: "revoke", grantId: decodeGrantId(grantId), stopRunningTurns: false },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      releaseCreate.resolve();

      const [firstAfterRevoke, secondAfterRevoke] = await Promise.all([live1, live2]);
      expect(firstAfterRevoke.status).toBe(401);
      expect(secondAfterRevoke.status).toBe(401);
      expect(secondAfterRevoke.body).toEqual({ error: "unauthorized" });
      // Neither call could start a provider turn because grant was revoked before thread create completed.
      expect(host2.providerTurnStarts()).toBe(0);
    } finally {
      await host2.close();
    }
  });

  it("handles local stdio octant agent mcp with addProject: true retry, crash recovery reuse, local-cli isolation, and zero leaked secrets or paths in journal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-local-cli-retry-"));
    const repoFolder = realpathSync(mkdtempSync(join(tmpdir(), "octant-secret-repo-path-")));
    mkdirSync(join(repoFolder, "src"));
    directories.push(dir, repoFolder);
    const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };
    const dbPath = join(dir, "store.sqlite3");

    const openLocalHarness = () => {
      const connection = openSqlite(dbPath);
      const nowIso = () => new Date(clock.now).toISOString();
      applyMigrations(connection, MIGRATIONS, nowIso);
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: nowIso,
      });
      const windowAuthorityStore = new WindowAuthorityStore();
      const access = new AgentAccessService({
        connection,
        journal,
        uuid: randomUUID,
        now: () => clock.now,
        listener: () => ({ origin, pin, hostId }),
        projectType: () => undefined,
      });
      const receipts = new AgentMutationReceiptService({
        connection,
        journal,
        access,
        uuid: randomUUID,
        now: () => clock.now,
        isLocalWindowAlive: (windowId) => {
          try {
            return (
              windowAuthorityStore.currentAuthority(decodeWindowId(windowId), clock.now) !==
              undefined
            );
          } catch {
            return false;
          }
        },
      });
      const adminHandler = createAgentAccessAdministrationRouteHandler({
        desktopBridgeSecret: desktopSecret,
        windowAuthorityStore,
        service: access,
        mutationReceipts: receipts,
        stopRunningTurns: async () => undefined,
        now: () => clock.now,
      });
      return { connection, journal, windowAuthorityStore, access, receipts, adminHandler };
    };

    const h1 = openLocalHarness();
    const activeProjects: Array<Record<string, unknown>> = [];
    const codeThreads = new Map<
      string,
      {
        readonly id: string;
        readonly projectId: string;
        readonly title: string;
        readonly turns: Array<{ readonly operationId: string }>;
      }
    >();
    let projectCreateCount = 0;
    let threadCreateCount = 0;
    let turnStartCount = 0;
    let crashOnFirstThreadCreate = false;
    const at = new Date(clock.now).toISOString();
    const checkoutId = "50000000-0000-4000-8000-000000000005";
    const bindingRevisionId = "50000000-0000-4000-8000-000000000006";

    const openSession = async (): Promise<OpenedLocalControlSession> => {
      const windowId = randomUUID();
      const capability = randomBytes(32).toString("base64url");
      h1.windowAuthorityStore.register({
        windowId: decodeWindowId(windowId),
        capability,
        now: clock.now,
      });
      return {
        kind: "opened",
        windowId,
        close: async () => {
          h1.windowAuthorityStore.revoke(decodeWindowId(windowId));
        },
        send: async (request) => {
          if (request.path.startsWith("/api/desktop/agent-access")) {
            const res = await h1.adminHandler(
              new Request(`http://127.0.0.1:13773${request.path}`, {
                method: request.method,
                headers: {
                  "content-type": "application/json",
                  "x-octant-desktop-secret": desktopSecret,
                  "x-octant-window-capability": capability,
                },
                ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
              }),
            );
            return { status: res?.status ?? 404, body: res ? await res.json() : {} };
          }
          if (request.path === "/api/projects/bootstrap") {
            return {
              status: 200,
              body: { active: activeProjects, archived: [], availability: [], memory: [] },
            };
          }
          if (request.path === "/api/desktop/project-binding-receipts") {
            return { status: 201, body: { receiptId: "receipt-local-1" } };
          }
          if (request.path === "/api/projects/commands") {
            projectCreateCount += 1;
            const body = request.body as { projectId: string; name: string };
            activeProjects.push({
              id: body.projectId,
              name: body.name,
              type: "code",
              lifecycle: "active",
              pinned: false,
              rank: "1/2",
              version: 1,
              createdAt: at,
              updatedAt: at,
              binding: { canonicalRoot: repoFolder },
              bindingRevisionId,
              codeAccessPersistence: "current-session",
            });
            return { status: 200, body: {} };
          }
          if (request.path === "/api/providers/bootstrap") {
            return { status: 200, body: makeProvidersBootstrap(at) };
          }
          if (request.path === "/api/code/settings") {
            return {
              status: 200,
              body: {
                defaultModel: { providerInstanceId: providerId, modelId },
                defaultExecutionPolicy: "approval-gated",
                defaultPermissionPersistence: "current-session",
                version: 1,
                updatedAt: at,
              },
            };
          }
          if (request.path === "/api/shell/bootstrap") {
            return { status: 200, body: { workspaceVersion: 1 } };
          }
          if (request.path === "/api/shell/commands") {
            return { status: 200, body: {} };
          }
          if (request.path === "/api/pending-requests") {
            return { status: 200, body: { requests: [], truncated: false } };
          }
          if (request.path === "/api/code/navigation") {
            return {
              status: 200,
              body: {
                threads: [...codeThreads.values()].map((t) => ({
                  id: t.id,
                  projectId: t.projectId,
                  bindingRevisionId,
                  repositoryId: `repo_${"a".repeat(64)}`,
                  checkoutId,
                  title: t.title,
                  lifecycle: "active",
                  providerInstanceId: providerId,
                  modelId,
                  executionPolicy: "approval-gated",
                  permissionPersistence: "current-session",
                  deliveryTarget: {
                    branchIntent: "main",
                    remoteName: "origin",
                    proposedBaseRepository: "local/repo",
                    proposedBaseBranch: "main",
                    outcomeKind: "local-implementation",
                    confirmedAt: at,
                  },
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                })),
                activity: [],
                runtime: [],
                plannerThreadIds: [],
              },
            };
          }
          if (request.path === "/api/code/evidence" && request.method === "PUT") {
            return {
              status: 200,
              body: {
                contentId: "90000000-0000-4000-8000-000000000001",
                digest: "a".repeat(64),
                byteLength: 10,
              },
            };
          }
          if (request.path === "/api/code/evidence/batch") {
            const body = request.body as { threadId: string };
            return { status: 200, body: { threadId: body.threadId, items: [] } };
          }
          const codeThreadMatch = /^\/api\/code\/threads\/([^/]+)$/.exec(request.path);
          if (request.method === "GET" && codeThreadMatch !== null) {
            const t = codeThreads.get(codeThreadMatch[1] ?? "");
            if (t === undefined) return { status: 404, body: {} };
            return {
              status: 200,
              body: {
                thread: {
                  id: t.id,
                  projectId: t.projectId,
                  bindingRevisionId,
                  repositoryId: `repo_${"a".repeat(64)}`,
                  checkoutId,
                  title: t.title,
                  lifecycle: "active",
                  providerInstanceId: providerId,
                  modelId,
                  executionPolicy: "approval-gated",
                  permissionPersistence: "current-session",
                  deliveryTarget: {
                    branchIntent: "main",
                    remoteName: "origin",
                    proposedBaseRepository: "local/repo",
                    proposedBaseBranch: "main",
                    outcomeKind: "local-implementation",
                    confirmedAt: at,
                  },
                  version: 1,
                  createdAt: at,
                  updatedAt: at,
                },
                checkout: {
                  id: checkoutId,
                  repositoryId: `repo_${"a".repeat(64)}`,
                  kind: "existing-worktree",
                  availability: "available",
                  head: { kind: "branch", name: "main", oid: "b".repeat(40) },
                  observedAt: at,
                },
                lastSequence: 1,
              },
            };
          }
          const convWindow = /^\/api\/code\/threads\/([^/]+)\/conversation\/window/.exec(
            request.path,
          );
          if (request.method === "GET" && convWindow !== null) {
            const t = codeThreads.get(convWindow[1] ?? "");
            return {
              status: 200,
              body: {
                version: 1,
                threadId: convWindow[1] ?? "",
                turns: (t?.turns ?? []).map((turn) => ({
                  operationId: turn.operationId,
                  providerInstanceId: providerId,
                  modelId,
                  sessionId: "89000000-0000-4000-8000-000000000001",
                  startedAt: at,
                  updatedAt: at,
                  status: "completed",
                  prompt: {
                    contentId: "90000000-0000-4000-8000-000000000001",
                    digest: "a".repeat(64),
                    byteLength: 10,
                  },
                  assistant: [],
                })),
                hasEarlier: false,
                hasLater: false,
              },
            };
          }
          const harnessMatch = /^\/api\/native-harness\/sessions\/([^/]+)$/.exec(request.path);
          if (request.method === "GET" && harnessMatch !== null) {
            return { status: 200, body: { view: null } };
          }
          if (request.path === "/api/code/commands") {
            const body = request.body as Record<string, unknown>;
            if (body["kind"] === "prepare-code-project-checkout") {
              return {
                status: 200,
                body: {
                  kind: "checkout-prepared",
                  bindingRevisionId,
                  checkout: {
                    id: checkoutId,
                    repositoryId: `repo_${"a".repeat(64)}`,
                    kind: "existing-worktree",
                    availability: "available",
                    head: { kind: "branch", name: "main", oid: "b".repeat(40) },
                    observedAt: at,
                  },
                },
              };
            }
            if (
              body["kind"] === THREAD_COMMAND.checkout.create ||
              body["kind"] === "create-code-thread"
            ) {
              if (crashOnFirstThreadCreate) {
                crashOnFirstThreadCreate = false;
                return { status: 400, body: { message: "Checkout branch required" } };
              }
              threadCreateCount += 1;
              const thread = body["thread"] as { id: string; projectId: string; title: string };
              codeThreads.set(thread.id, {
                id: thread.id,
                projectId: thread.projectId,
                title: thread.title,
                turns: [],
              });
              return { status: 200, body: { kind: "thread-created", thread } };
            }
            if (body["kind"] === "start-provider-turn") {
              turnStartCount += 1;
              const tid = String(body["threadId"]);
              const opId = String(body["operationId"]);
              codeThreads.get(tid)?.turns.push({ operationId: opId });
              return {
                status: 200,
                body: { kind: "operation-accepted", operationId: opId },
              };
            }
          }
          return {
            status: 404,
            body: { message: `Unexpected ${request.method} ${request.path}` },
          };
        },
      };
    };

    try {
      const input = new PassThrough();
      const responses: Array<Record<string, unknown>> = [];
      const waiters: Array<() => void> = [];
      const done = runAgentMcpServer({
        openSession,
        input,
        stdout: {
          write: (chunk) => {
            for (const line of chunk.split("\n")) {
              if (line.trim()) responses.push(JSON.parse(line) as Record<string, unknown>);
            }
            for (const wake of waiters.splice(0)) wake();
          },
        },
        stderr: { write: () => undefined },
        version: "test",
        pollIntervalMs: 5,
      });

      const sendRpc = async (id: number, args: Record<string, unknown>) => {
        input.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: { name: "start_work", arguments: args },
          })}\n`,
        );
        for (;;) {
          const found = responses.find((msg) => msg["id"] === id);
          if (found !== undefined) return found;
          await new Promise<void>((resolve) => waiters.push(resolve));
        }
      };

      const secretPrompt = "Fix auth bug using sk_secret_token_do_not_persist";

      // Scenario A: addProject: true creates Project, then thread creation fails deterministically.
      // Subsequent call with a fresh key MUST reuse the already-created Project (`projectCreateCount === 1`).
      crashOnFirstThreadCreate = true;
      const failedAdd = await sendRpc(1, {
        prompt: secretPrompt,
        folder: repoFolder,
        addProject: true,
        idempotencyKey: "local-add-project-failed-1",
      });
      expect((failedAdd["result"] as { isError?: boolean }).isError).toBe(true);
      expect(projectCreateCount).toBe(1);
      expect(threadCreateCount).toBe(0);

      // Scenario B: retry with fresh key reuses the Project created in Scenario A (projectCreateCount stays 1!),
      // creates thread once, starts turn once.
      const key = "local-add-project-retry-key";
      const first = await sendRpc(2, {
        prompt: secretPrompt,
        folder: repoFolder,
        addProject: true,
        idempotencyKey: key,
      });
      const firstResult = first["result"] as {
        isError?: boolean;
        structuredContent: Record<string, unknown>;
      };
      expect(firstResult.structuredContent).not.toHaveProperty("error");
      expect(firstResult.isError).toBeUndefined();
      const threadId = String(firstResult.structuredContent["threadId"]);
      expect(projectCreateCount).toBe(1);
      expect(threadCreateCount).toBe(1);
      expect(turnStartCount).toBe(1);

      // Scenario C: retry with the SAME key & `addProject: true` AFTER Project exists matches canonical payloadDigest
      // (zero false conflict!) and replays cleanly without duplicating Project, thread, or turn!
      const second = await sendRpc(3, {
        prompt: secretPrompt,
        folder: repoFolder,
        addProject: true,
        idempotencyKey: key,
      });
      const secondResult = second["result"] as {
        isError?: boolean;
        structuredContent: Record<string, unknown>;
      };
      expect(secondResult.isError).toBeUndefined();
      expect(secondResult.structuredContent["threadId"]).toBe(threadId);
      expect(projectCreateCount).toBe(1);
      expect(threadCreateCount).toBe(1);
      expect(turnStartCount).toBe(1);

      // Scenario D: local-cli key isolation from a granted caller using the exact same key!
      const grantId = createdGrantId(
        h1.access.execute(
          { kind: "create", draft: { name: "Granted caller", scope: makeGrantScope(), days: 30 } },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const grantClaim = h1.receipts.claim({
        callerId: `grant:${grantId}`,
        toolName: "start_work",
        keyDigest: createHash("sha256").update(key).digest("hex"),
        payloadDigest: createHash("sha256").update("different-grant-payload").digest("hex"),
        threadId: randomUUID(),
        plannedTurnId: randomUUID(),
        mode: "chat",
      });
      expect(grantClaim.kind).toBe("claimed");

      input.end();
      expect(await done).toBe(0);

      // Secret-free & path-free audit of persisted journal events AND projection rows!
      const journalRows = h1.connection
        .prepare("SELECT payload_json FROM event_journal WHERE stream = ?")
        .all(AGENT_MUTATION_RECEIPT_AGGREGATE) as ReadonlyArray<{ readonly payload_json: string }>;
      expect(journalRows.length).toBeGreaterThanOrEqual(4);
      const projectionRows = h1.connection.prepare("SELECT * FROM agent_mutation_receipts").all();
      const serialized = JSON.stringify({ journalRows, projectionRows });
      expect(serialized).not.toContain(secretPrompt);
      expect(serialized).not.toContain("sk_secret_token_do_not_persist");
      expect(serialized).not.toContain(repoFolder);
      expect(serialized).not.toContain("octant-secret-repo-path");
      expect(serialized).not.toContain(key);
    } finally {
      h1.connection.close();
    }
  });

  it("enforces unified runningTurns admission across keyed pending, pending->accepted transitions, unkeyed starts, and post-grace key reuse", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-retry-admission-"));
    directories.push(dir);
    const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };

    const enteredCreate1 = Promise.withResolvers<void>();
    const releaseCreate1 = Promise.withResolvers<void>();
    const turn1Started = Promise.withResolvers<void>();
    const releaseTurn1 = Promise.withResolvers<void>();
    const turn1Completed = Promise.withResolvers<void>();
    const k2EnteredMidScan = Promise.withResolvers<void>();
    const releaseK2Scan = Promise.withResolvers<void>();
    const turn3Started = Promise.withResolvers<void>();
    const releaseTurn3 = Promise.withResolvers<void>();
    const turn3Completed = Promise.withResolvers<void>();
    let gateCreate1 = false;
    let pauseReadThreadId: string | undefined;
    let providerCallIndex = 0;

    const host = await createRealChatHost({
      dataDir: dir,
      clock,
      onBeforeChatCommand: async (kind) => {
        if (gateCreate1 && kind === THREAD_COMMAND.text.create) {
          gateCreate1 = false;
          enteredCreate1.resolve();
          await releaseCreate1.promise;
        }
      },
      onBeforeThreadRead: async (tid) => {
        if (pauseReadThreadId !== undefined && tid === pauseReadThreadId) {
          pauseReadThreadId = undefined;
          k2EnteredMidScan.resolve();
          await releaseK2Scan.promise;
        }
      },
      onProviderStart: async () => {
        providerCallIndex += 1;
        if (providerCallIndex === 2) {
          turn1Started.resolve();
          await releaseTurn1.promise;
        } else if (providerCallIndex === 3) {
          turn3Started.resolve();
          await releaseTurn3.promise;
        }
      },
      onProviderCompleted: () => {
        if (providerCallIndex === 2) turn1Completed.resolve();
        else if (providerCallIndex === 3) turn3Completed.resolve();
      },
    });
    try {
      const grantId = createdGrantId(
        host.access.execute(
          {
            kind: "create",
            draft: {
              name: "Single slot bot",
              scope: makeGrantScope({
                limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 1, turnsPerDay: 10 },
              }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const rot = host.access.execute(
        { kind: "rotate-direct-key", grantId: decodeGrantId(grantId) },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      if (rot.kind !== "direct-key") throw new Error("Expected direct key.");
      const key = rot.key;

      // 0. Seed one completed thread T0 so future admission scans perform an async thread read.
      const seedRes = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Seed idle thread",
        idempotencyKey: "admit-seed-0000",
        wait: true,
        timeoutSeconds: 10,
      });
      expect(seedRes.body.result?.isError).toBeUndefined();
      const seedThreadId = String(seedRes.body.result?.structuredContent["threadId"]);
      expect(host.providerTurnStarts()).toBe(1);

      // 1. Keyed request K1 holds durable `pending` claim at runningTurns: 1 ->
      //    concurrent unkeyed start_work MUST be blocked!
      gateCreate1 = true;
      const k1Promise = callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Keyed task 1",
        idempotencyKey: "admit-key-0001",
      });
      await enteredCreate1.promise;

      const unkeyedBlocked = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Unkeyed intruder",
      });
      expect(unkeyedBlocked.body.result?.isError).toBe(true);
      expect(unkeyedBlocked.body.result?.structuredContent).toMatchObject({
        error: { category: "rate-limited" },
      });

      // 2. Concurrent distinct keyed request K2 begins its admission scan while K1 is still `pending`
      //    (before T1 exists), pauses mid-scan while K1 creates T1, starts T1's running turn, and
      //    settles `pending -> accepted`, then resumes -> K2 MUST detect the epoch transition, re-scan,
      //    observe T1 running, and be blocked with `rate-limited`!
      pauseReadThreadId = seedThreadId;
      const k2Promise = callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Distinct keyed task 2",
        idempotencyKey: "admit-key-0002",
      });
      await k2EnteredMidScan.promise;

      releaseCreate1.resolve();
      await turn1Started.promise;
      const k1Result = await k1Promise;
      expect(k1Result.body.result?.isError).toBeUndefined();
      const k1ThreadId = String(k1Result.body.result?.structuredContent["threadId"]);

      releaseK2Scan.resolve();
      const k2Blocked = await k2Promise;
      expect(k2Blocked.body.result?.isError).toBe(true);
      expect(k2Blocked.body.result?.structuredContent).toMatchObject({
        error: { category: "rate-limited" },
      });
      expect(host.providerTurnStarts()).toBe(2);

      // Finish turn 1 and wait until the host's read_thread view for T1 reports
      // `idle` so step 3 never races the background turn-completion projection.
      releaseTurn1.resolve();
      await turn1Completed.promise;
      await vi.waitFor(async () => {
        const readT1 = await callMcp(host.mcpHandler, key, "read_thread", {
          threadId: k1ThreadId,
        });
        expect(readT1.body.result?.isError).toBeUndefined();
        expect(readT1.body.result?.structuredContent["status"]).toBe("idle");
      });

      // 3. Advance 9 days past K1's 7-day grace window, occupy runningTurns: 1 with K3,
      //    and reuse K1's expired post-grace key -> MUST NOT skip live scan and MUST be blocked!
      clock.now += 9 * 24 * 60 * 60 * 1_000;
      const k3Promise = callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Occupier task 3",
        idempotencyKey: "admit-key-0003",
      });
      const k3Checked = k3Promise.then((res) => {
        if (
          res.status !== 200 ||
          res.body.error !== undefined ||
          res.body.result?.isError === true
        ) {
          throw new Error(
            `Expected k3 to be admitted and start turn 3, got: ${JSON.stringify(res)}`,
          );
        }
        return res;
      });
      await Promise.race([turn3Started.promise, k3Checked.then(() => turn3Started.promise)]);
      const k3Result = await k3Checked;
      expect(k3Result.body.result?.isError).toBeUndefined();

      const postGraceBlocked = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Fresh post-grace reuse of K1",
        idempotencyKey: "admit-key-0001",
      });
      expect(postGraceBlocked.body.result?.isError).toBe(true);
      expect(postGraceBlocked.body.result?.structuredContent).toMatchObject({
        error: { category: "rate-limited" },
      });
      expect(host.providerTurnStarts()).toBe(3);

      releaseTurn3.resolve();
      await turn3Completed.promise;
    } finally {
      await host.close();
    }
  });

  it("handles deleted threads on unconfirmed replay, thrown dispatch errors, pre-dispatch outside-content refusal, unkeyed 503, and 2-host lazy recovery", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-retry-edge-cases-"));
    directories.push(dir);
    const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };
    const deletedThreads = new Set<string>();

    const host = await createRealChatHost({
      dataDir: dir,
      clock,
      isThreadDeleted: (tid) => deletedThreads.has(tid),
    });
    let grantId = "";
    let bearerKey = "";
    let activeThreadId = "";
    try {
      grantId = createdGrantId(
        host.access.execute(
          {
            kind: "create",
            draft: {
              name: "Edge bot",
              scope: makeGrantScope({
                limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 4, turnsPerDay: 10 },
              }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const rot = host.access.execute(
        { kind: "rotate-direct-key", grantId: decodeGrantId(grantId) },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      if (rot.kind !== "direct-key") throw new Error("Expected direct key.");
      bearerKey = rot.key;

      // Create an active thread (turnsToday -> 1).
      const created = await callMcp(host.mcpHandler, bearerKey, "start_work", {
        prompt: "Seed thread",
        idempotencyKey: "edge-seed-0001",
        wait: true,
        timeoutSeconds: 10,
      });
      expect(created.body.result?.isError).toBeUndefined();
      activeThreadId = String(created.body.result?.structuredContent["threadId"]);
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantId)?.turnsToday).toBe(
        1,
      );

      // 1. Outside-content mark failure BEFORE dispatch -> deterministic unavailable + budgetRefunded: true!
      host.setInjectMarkOutsideContentFailure(true);
      const markFailed = await callMcp(host.mcpHandler, bearerKey, "send_message", {
        threadId: activeThreadId,
        prompt: "Mark failure test",
        idempotencyKey: "edge-mark-fail-1",
      });
      host.setInjectMarkOutsideContentFailure(false);
      expect(markFailed.body.result?.isError).toBe(true);
      expect(markFailed.body.result?.structuredContent).toMatchObject({
        error: { category: "unavailable" },
      });
      expect(markFailed.body.result?.structuredContent["error"]).not.toHaveProperty("threadId");
      // Daily budget refunded cleanly (stays at 1!).
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantId)?.turnsToday).toBe(
        1,
      );
      const markReceipt = host.receipts.read(
        `grant:${grantId}`,
        "send_message",
        createHash("sha256").update("edge-mark-fail-1").digest("hex"),
      );
      expect(markReceipt).toMatchObject({
        outcome: "rejected",
        errorCategory: "unavailable",
        refusalCode: "outside-content-mark-failed",
        budgetRefunded: true,
      });

      // 2. Unkeyed Chat send receiving HTTP 503 preserves category: "unavailable" (NOT "unconfirmed")!
      host.setInjectChatSendFailure(() =>
        Response.json({ message: "Chat backend restarting" }, { status: 503 }),
      );
      const unkeyed503 = await callMcp(host.mcpHandler, bearerKey, "send_message", {
        threadId: activeThreadId,
        prompt: "Unkeyed 503 test",
      });
      host.setInjectChatSendFailure(undefined);
      expect(unkeyed503.body.result?.isError).toBe(true);
      expect(unkeyed503.body.result?.structuredContent).toMatchObject({
        error: { category: "unavailable" },
      });
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantId)?.turnsToday).toBe(
        2,
      );

      // 3a. Thrown product dispatch error (turn NOT committed) -> unconfirmed, NO erroneous refund!
      host.setInjectChatSendFailure(() => {
        throw new Error("dispatch socket dropped");
      });
      const thrownNoCommit = await callMcp(host.mcpHandler, bearerKey, "send_message", {
        threadId: activeThreadId,
        prompt: "Thrown without commit",
        idempotencyKey: "edge-throw-nocommit",
      });
      host.setInjectChatSendFailure(undefined);
      expect(thrownNoCommit.body.result?.isError).toBe(true);
      expect(thrownNoCommit.body.result?.structuredContent).toMatchObject({
        error: { category: "unconfirmed", threadId: activeThreadId },
      });
      // Budget kept charged (2 -> 3), NOT refunded!
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantId)?.turnsToday).toBe(
        3,
      );

      // 3b. Thrown product dispatch error AFTER committing turn to journal -> journal check settles accepted!
      host.setInjectChatSendFailure(async (commandBody) => {
        const decoded = decodeFolderlessRouteCommand(commandBody);
        if (
          decoded.kind !== THREAD_COMMAND.text.createToolsOff &&
          decoded.kind !== THREAD_COMMAND.text.sendToolsOffTurn
        ) {
          await host.chatService.execute(decoded);
        }
        throw new Error("response stream crashed after journal commit");
      });
      const thrownAfterCommit = await callMcp(host.mcpHandler, bearerKey, "send_message", {
        threadId: activeThreadId,
        prompt: "Thrown after commit",
        idempotencyKey: "edge-throw-committed",
        wait: true,
        timeoutSeconds: 10,
      });
      host.setInjectChatSendFailure(undefined);
      expect(thrownAfterCommit.body.result?.isError).toBeUndefined();
      expect(thrownAfterCommit.body.result?.structuredContent["threadId"]).toBe(activeThreadId);
      const committedReceipt = host.receipts.read(
        `grant:${grantId}`,
        "send_message",
        createHash("sha256").update("edge-throw-committed").digest("hex"),
      );
      expect(committedReceipt?.outcome).toBe("accepted");
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantId)?.turnsToday).toBe(
        4,
      );

      // 4. Unconfirmed start_work whose thread is later deleted -> replay fails closed with forbidden
      //    and withholds both threadId and openInOctant!
      const deletedThreadId = randomUUID();
      const deletedKeyDigest = createHash("sha256")
        .update("edge-deleted-unconfirmed")
        .digest("hex");
      const deletedClaim = host.receipts.claim({
        callerId: `grant:${grantId}`,
        toolName: "start_work",
        keyDigest: deletedKeyDigest,
        payloadDigest: createHash("sha256")
          .update(
            JSON.stringify({
              prompt: "Deleted thread task",
              resolvedAccess: null,
              resolvedModelId: modelId,
              resolvedProviderInstanceId: providerId,
              target: { kind: "project", resolvedMode: "chat", resolvedProjectId: null },
              title: "Deleted thread task",
              tool: "start_work",
            }),
          )
          .digest("hex"),
        threadId: deletedThreadId,
        plannedTurnId: randomUUID(),
        mode: "chat",
      });
      expect(deletedClaim.kind).toBe("claimed");
      host.receipts.settle({
        callerId: `grant:${grantId}`,
        toolName: "start_work",
        keyDigest: deletedKeyDigest,
        outcome: "unconfirmed",
        threadId: deletedThreadId,
        mode: "chat",
        errorCategory: "unconfirmed",
        refusalCode: "dispatch-unconfirmed",
      });
      deletedThreads.add(deletedThreadId);

      const deletedReplay = await callMcp(host.mcpHandler, bearerKey, "start_work", {
        prompt: "Deleted thread task",
        idempotencyKey: "edge-deleted-unconfirmed",
      });
      expect(deletedReplay.body.result?.isError).toBe(true);
      expect(deletedReplay.body.result?.structuredContent).toMatchObject({
        error: { category: "forbidden" },
      });
      expect(JSON.stringify(deletedReplay.body)).not.toContain(deletedThreadId);
      expect(JSON.stringify(deletedReplay.body)).not.toContain("octant://");

      // 5. Seed an orphaned pending send_message (without turn in journal) AND one WITH turn in journal
      //    for 2-host lazy recovery without recoverPendingOnStartup().
      const lazyMissingKey = "edge-lazy-send-missing";
      const lazyMissingDigest = createHash("sha256").update(lazyMissingKey).digest("hex");
      const lazyMissingPayload = createHash("sha256")
        .update(
          JSON.stringify({
            prompt: "Lazy missing turn",
            threadId: activeThreadId,
            tool: "send_message",
          }),
        )
        .digest("hex");
      expect(
        host.receipts.claim({
          callerId: `grant:${grantId}`,
          toolName: "send_message",
          keyDigest: lazyMissingDigest,
          payloadDigest: lazyMissingPayload,
          threadId: activeThreadId,
          plannedTurnId: randomUUID(),
          mode: "chat",
        }).kind,
      ).toBe("claimed");

      const lazyPresentKey = "edge-lazy-send-present";
      const lazyPresentDigest = createHash("sha256").update(lazyPresentKey).digest("hex");
      const lazyPresentTurnId = randomUUID();
      const lazyPresentPayload = createHash("sha256")
        .update(
          JSON.stringify({
            prompt: "Lazy present turn",
            threadId: activeThreadId,
            tool: "send_message",
          }),
        )
        .digest("hex");
      expect(
        host.receipts.claim({
          callerId: `grant:${grantId}`,
          toolName: "send_message",
          keyDigest: lazyPresentDigest,
          payloadDigest: lazyPresentPayload,
          threadId: activeThreadId,
          plannedTurnId: lazyPresentTurnId,
          mode: "chat",
        }).kind,
      ).toBe("claimed");
      const activeView = host.chatService.read(decodeThreadId(activeThreadId));
      const sendPresentCmd = decodeFolderlessRouteCommand({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: activeThreadId,
        expectedVersion: activeView.thread.version,
        submissionId: lazyPresentTurnId,
        prompt: "Lazy present turn",
      });
      if (
        sendPresentCmd.kind !== THREAD_COMMAND.text.createToolsOff &&
        sendPresentCmd.kind !== THREAD_COMMAND.text.sendToolsOffTurn
      ) {
        await host.chatService.execute(sendPresentCmd);
      }
    } finally {
      await host.close();
    }

    // Reopen second host instance on the same SQLite store WITHOUT calling recoverPendingOnStartup().
    const host2 = await createRealChatHost({ dataDir: dir, clock });
    try {
      // First retry of orphaned send_message without turn -> returns unconfirmed with threadId & read_thread guidance (NOT idempotency-key-expired)!
      const lazyMissingReply = await callMcp(host2.mcpHandler, bearerKey, "send_message", {
        threadId: activeThreadId,
        prompt: "Lazy missing turn",
        idempotencyKey: "edge-lazy-send-missing",
      });
      expect(lazyMissingReply.body.result?.isError).toBe(true);
      expect(lazyMissingReply.body.result?.structuredContent).toMatchObject({
        error: { category: "unconfirmed", threadId: activeThreadId },
      });
      expect(lazyMissingReply.body.result?.content[0]?.text).toContain("read_thread");
      expect(host2.providerTurnStarts()).toBe(0);

      // First retry of orphaned send_message WITH turn in journal -> lazily settles accepted and returns live thread state without re-sending!
      const lazyPresentReply = await callMcp(host2.mcpHandler, bearerKey, "send_message", {
        threadId: activeThreadId,
        prompt: "Lazy present turn",
        idempotencyKey: "edge-lazy-send-present",
      });
      expect(lazyPresentReply.body.result?.isError).toBeUndefined();
      expect(lazyPresentReply.body.result?.structuredContent["threadId"]).toBe(activeThreadId);
      expect(host2.providerTurnStarts()).toBe(0);
    } finally {
      await host2.close();
    }
  });

  it("settles initial outside-content marking failure on keyed start_work as rejected with refunded budget and leaks no hold on unkeyed start_work", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-retry-initial-mark-fail-"));
    directories.push(dir);
    const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };
    const host = await createRealChatHost({ dataDir: dir, clock });
    try {
      const grantId = createdGrantId(
        host.access.execute(
          {
            kind: "create",
            draft: {
              name: "Mark fail bot",
              scope: makeGrantScope({
                limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 1, turnsPerDay: 5 },
              }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const rot = host.access.execute(
        { kind: "rotate-direct-key", grantId: decodeGrantId(grantId) },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      if (rot.kind !== "direct-key") throw new Error("Expected direct key.");
      const key = rot.key;

      // (a) Keyed start_work with initial markOutsideContent failure -> deterministic unavailable,
      //     settled rejected with budgetRefunded: true, and same-key retry returns rejected (not unconfirmed).
      host.setInjectMarkOutsideContentFailure(true);
      const keyedFail = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Keyed initial mark failure",
        idempotencyKey: "initial-mark-fail-key-1",
      });
      expect(keyedFail.body.result?.isError).toBe(true);
      expect(keyedFail.body.result?.structuredContent).toMatchObject({
        error: { category: "unavailable" },
      });
      expect(keyedFail.body.result?.structuredContent["error"]).not.toHaveProperty("threadId");
      expect(host.providerTurnStarts()).toBe(0);
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantId)?.turnsToday).toBe(
        0,
      );
      const keyDigest = createHash("sha256").update("initial-mark-fail-key-1").digest("hex");
      expect(host.receipts.read(`grant:${grantId}`, "start_work", keyDigest)).toMatchObject({
        outcome: "rejected",
        errorCategory: "unavailable",
        refusalCode: "outside-content-mark-failed",
        budgetRefunded: true,
      });

      // Same-key retry after store recovers still replays rejected with budget refunded (not unconfirmed).
      host.setInjectMarkOutsideContentFailure(false);
      const keyedRetry = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Keyed initial mark failure",
        idempotencyKey: "initial-mark-fail-key-1",
      });
      expect(keyedRetry.body.result?.isError).toBe(true);
      expect(keyedRetry.body.result?.structuredContent).toMatchObject({
        error: { category: "unavailable" },
      });
      expect(keyedRetry.body.result?.structuredContent["error"]).not.toHaveProperty("threadId");
      expect(host.providerTurnStarts()).toBe(0);
      expect(host.access.list().find((g) => String(g.grant.grantId) === grantId)?.turnsToday).toBe(
        0,
      );
      expect(host.receipts.read(`grant:${grantId}`, "start_work", keyDigest)).toMatchObject({
        outcome: "rejected",
        errorCategory: "unavailable",
        refusalCode: "outside-content-mark-failed",
        budgetRefunded: true,
      });

      // (b) Unkeyed start_work with initial markOutsideContent failure fails cleanly and leaves
      //     zero leaked admission holds so a subsequent turn at runningTurns: 1 succeeds.
      host.setInjectMarkOutsideContentFailure(true);
      const unkeyedFail = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Unkeyed initial mark failure",
      });
      host.setInjectMarkOutsideContentFailure(false);
      expect(unkeyedFail.body.result?.isError).toBe(true);
      expect(unkeyedFail.body.result?.structuredContent).toMatchObject({
        error: { category: "unavailable" },
      });
      expect(host.providerTurnStarts()).toBe(0);
      expect(host.access.nonIdempotentTurnStarts(grantId)).toBe(0);

      const subsequent = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Subsequent turn after mark failure",
        wait: true,
        timeoutSeconds: 10,
      });
      expect(subsequent.body.result?.isError).toBeUndefined();
      expect(host.providerTurnStarts()).toBe(1);
    } finally {
      await host.close();
    }
  });

  it("scans all 21 owned threads past the old 20-thread cap and fails closed when thread status reads return 503 during admission", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-retry-21-threads-503-"));
    directories.push(dir);
    const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };
    const oldestTurnStarted = Promise.withResolvers<void>();
    const releaseOldestTurn = Promise.withResolvers<void>();
    const oldestTurnCompleted = Promise.withResolvers<void>();
    let providerCalls = 0;

    const host = await createRealChatHost({
      dataDir: dir,
      clock,
      onProviderStart: async () => {
        providerCalls += 1;
        if (providerCalls === 1) {
          oldestTurnStarted.resolve();
          await releaseOldestTurn.promise;
        }
      },
      onProviderCompleted: () => {
        if (providerCalls === 1) oldestTurnCompleted.resolve();
      },
    });
    try {
      const grantId = createdGrantId(
        host.access.execute(
          {
            kind: "create",
            draft: {
              name: "Full-scan bot",
              scope: makeGrantScope({
                limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 1, turnsPerDay: 30 },
              }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const rot = host.access.execute(
        { kind: "rotate-direct-key", grantId: decodeGrantId(grantId) },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      if (rot.kind !== "direct-key") throw new Error("Expected direct key.");
      const key = rot.key;

      // 1. Start the oldest (1st) owned thread and hold its turn running.
      const firstRes = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Oldest running thread 1",
        idempotencyKey: "scan-oldest-thread-1",
      });
      expect(firstRes.body.result?.isError).toBeUndefined();
      const oldestThreadId = String(firstRes.body.result?.structuredContent["threadId"]);
      await oldestTurnStarted.promise;

      // 2. Register 20 newer idle threads for this grant (21 owned threads total,
      //    so the running 1st thread is the 21st entry in newest-first order).
      for (let index = 2; index <= 21; index += 1) {
        const idleThreadId = randomUUID();
        const createCmd = decodeFolderlessRouteCommand({
          kind: THREAD_COMMAND.text.create,
          threadId: idleThreadId,
          title: `Idle thread ${index}`,
        });
        if (
          createCmd.kind !== THREAD_COMMAND.text.createToolsOff &&
          createCmd.kind !== THREAD_COMMAND.text.sendToolsOffTurn
        ) {
          await host.chatService.execute(createCmd);
        }
        host.access.recordThreadStarted({ grantId, threadId: idleThreadId, mode: "chat" });
      }
      expect(host.access.threadsOf(grantId)).toHaveLength(21);

      // (a) Admission scans all 21 threads, sees the oldest running, and refuses with rate-limited.
      const refused22Keyed = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "22nd thread keyed claim",
        idempotencyKey: "scan-refused-22-keyed",
      });
      expect(refused22Keyed.body.result?.isError).toBe(true);
      expect(refused22Keyed.body.result?.structuredContent).toMatchObject({
        error: { category: "rate-limited" },
      });
      expect(
        host.receipts.read(
          `grant:${grantId}`,
          "start_work",
          createHash("sha256").update("scan-refused-22-keyed").digest("hex"),
        ),
      ).toBeUndefined();
      const refused22Unkeyed = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "22nd thread unkeyed",
      });
      expect(refused22Unkeyed.body.result?.isError).toBe(true);
      expect(refused22Unkeyed.body.result?.structuredContent).toMatchObject({
        error: { category: "rate-limited" },
      });
      expect(host.providerTurnStarts()).toBe(1);

      // Finish the 1st thread and wait until its status is idle.
      releaseOldestTurn.resolve();
      await oldestTurnCompleted.promise;
      await vi.waitFor(async () => {
        const status = await callMcp(host.mcpHandler, key, "read_thread", {
          threadId: oldestThreadId,
        });
        expect(status.body.result?.isError).toBeUndefined();
        expect(status.body.result?.structuredContent["status"]).toBe("idle");
      });

      // (b) Inject HTTP 503 on thread-status reads during admission -> fails closed (no admission!).
      host.setInjectThreadReadFailure(() =>
        Response.json({ message: "Thread store temporarily unavailable" }, { status: 503 }),
      );
      const blocked503Keyed = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Blocked by 503 keyed",
        idempotencyKey: "scan-blocked-503-keyed",
      });
      expect(blocked503Keyed.body.result?.isError).toBe(true);
      expect(blocked503Keyed.body.result?.structuredContent).toMatchObject({
        error: { category: "unavailable" },
      });
      expect(
        host.receipts.read(
          `grant:${grantId}`,
          "start_work",
          createHash("sha256").update("scan-blocked-503-keyed").digest("hex"),
        ),
      ).toBeUndefined();

      const blocked503Unkeyed = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Blocked by 503 unkeyed",
      });
      expect(blocked503Unkeyed.body.result?.isError).toBe(true);
      expect(blocked503Unkeyed.body.result?.structuredContent).toMatchObject({
        error: { category: "unavailable" },
      });
      expect(host.access.nonIdempotentTurnStarts(grantId)).toBe(0);
      expect(host.providerTurnStarts()).toBe(1);

      // Once reads recover, admission succeeds cleanly.
      host.setInjectThreadReadFailure(undefined);
      const admittedAfterRecovery = await callMcp(host.mcpHandler, key, "start_work", {
        prompt: "Admitted after 503 clears",
        idempotencyKey: "scan-admitted-after-503",
        wait: true,
        timeoutSeconds: 10,
      });
      expect(admittedAfterRecovery.body.result?.isError).toBeUndefined();
      expect(host.providerTurnStarts()).toBe(2);
    } finally {
      await host.close();
    }
  });

  it("emits a sanitized terminal JSON-RPC -32001 error on mid-stream SSE revocation for both list_projects and keyed wait: true calls after streaming starts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-retry-midstream-revoke-"));
    directories.push(dir);
    const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };
    const enteredProjects = Promise.withResolvers<void>();
    const releaseProjects = Promise.withResolvers<void>();
    const waitTurnStarted = Promise.withResolvers<void>();
    const releaseWaitTurn = Promise.withResolvers<void>();

    const host = await createRealChatHost({
      dataDir: dir,
      clock,
      onBeforeProjectsRead: async () => {
        enteredProjects.resolve();
        await releaseProjects.promise;
      },
      onProviderStart: async () => {
        waitTurnStarted.resolve();
        await releaseWaitTurn.promise;
      },
    });
    const parseSseData = (raw: string) =>
      raw
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => JSON.parse(line.slice("data:".length).trim()) as Record<string, unknown>);

    try {
      // (a) Ordinary SSE call (`list_projects`) revoked after HTTP 200 SSE headers are sent.
      const grantA = createdGrantId(
        host.access.execute(
          {
            kind: "create",
            draft: {
              name: "SSE list bot",
              scope: makeGrantScope({ tools: ["list_projects"] }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const rotA = host.access.execute(
        { kind: "rotate-direct-key", grantId: decodeGrantId(grantA) },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      if (rotA.kind !== "direct-key") throw new Error("Expected direct key.");

      const listRes = await host.mcpHandler(
        new Request(`${origin}/api/agent-access/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${rotA.key}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: "list-midstream-101",
            method: "tools/call",
            params: { name: "list_projects", arguments: {} },
          }),
        }),
        { sourceClass: "lan-private" },
      );
      expect(listRes?.status).toBe(200);
      expect(listRes?.headers.get("content-type")).toBe("text/event-stream");
      await enteredProjects.promise;

      host.access.execute(
        { kind: "revoke", grantId: decodeGrantId(grantA), stopRunningTurns: false },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      const listRaw = await listRes?.text();
      releaseProjects.resolve();
      expect(parseSseData(listRaw ?? "")).toEqual([
        {
          jsonrpc: "2.0",
          id: "list-midstream-101",
          error: { code: -32001, message: "unauthorized" },
        },
      ]);

      // (b) Keyed `wait: true` call revoked AFTER streaming headers are committed while waiting on turn.
      const grantB = createdGrantId(
        host.access.execute(
          {
            kind: "create",
            draft: {
              name: "SSE wait bot",
              scope: makeGrantScope(),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const rotB = host.access.execute(
        { kind: "rotate-direct-key", grantId: decodeGrantId(grantB) },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      if (rotB.kind !== "direct-key") throw new Error("Expected direct key.");

      const waitRes = await host.mcpHandler(
        new Request(`${origin}/api/agent-access/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${rotB.key}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 202,
            method: "tools/call",
            params: {
              name: "start_work",
              arguments: {
                prompt: "Wait and revoke mid-stream",
                idempotencyKey: "wait-midstream-revoke-202",
                wait: true,
                timeoutSeconds: 10,
              },
            },
          }),
        }),
        { sourceClass: "lan-private" },
      );
      // Headers are now committed (onReadyToStream resolved after turn acceptance).
      expect(waitRes?.status).toBe(200);
      expect(waitRes?.headers.get("content-type")).toBe("text/event-stream");
      await waitTurnStarted.promise;

      host.access.execute(
        { kind: "revoke", grantId: decodeGrantId(grantB), stopRunningTurns: false },
        AGENT_ACCESS_LOCAL_ACTOR,
      );
      const waitRaw = await waitRes?.text();
      releaseWaitTurn.resolve();
      expect(parseSseData(waitRaw ?? "")).toEqual([
        {
          jsonrpc: "2.0",
          id: 202,
          error: { code: -32001, message: "unauthorized" },
        },
      ]);
    } finally {
      releaseProjects.resolve();
      releaseWaitTurn.resolve();
      await host.close();
    }
  });
});
