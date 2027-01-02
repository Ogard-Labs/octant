import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { defaultShellSettings, diagnosticBrief, diagnosticFacts } from "@octant/domain";
import {
  OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE,
  OCTANT_HARNESS_OFF_MESSAGE,
  defaultOctantHarnessSettings,
} from "@octant/domain/octant-harness-policy";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOCAL_HOST_ID,
  decodeAggregateVersion,
  decodeBrowserThreadId,
  decodeFolderlessAttachmentId,
  decodeFolderlessThreadCommandResult,
  decodeMentionableThreadId,
  decodeProviderCatalogSnapshot,
  decodeProviderInstance,
  decodeWindowId,
  type ThreadWithoutFolder,
  type ProviderCatalogSnapshot,
  type ProviderInstance,
} from "@octant/contracts";
import { Effect, ManagedRuntime } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  ServerBrowserAuthorityResolver,
  deriveToolHostId,
} from "../browser/browserAuthorityResolver";
import type { OctantHarnessSettings } from "@octant/contracts";
import { connectorAppCallThread } from "../extensions/connectorAppToolCalls";
import { conversationInputSource } from "../wiring/conversationInputs";
import { FolderThreadProjection } from "../folder/folderThreadProjection";
import { createFolderlessThreadRouteHandler } from "../folderlessThreadRoutes";
import { ContextHarnessService } from "../context/contextHarnessService";
import { makeProviderCapacityScheduler } from "../context/contextRuntime";
import { HostDrain } from "../hostDrain";
import { FolderlessThreadProjection } from "../persistence/folderlessThreadProjection";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { rebuildProjection } from "../persistence/projection";
import { readAllUsageRecords, UsageProjection } from "../persistence/usageProjection";
import type { OllamaFetch } from "../providers/ollamaEndpoint";
import { turnOnOctantHarness } from "../localWindow.test-support";
import { startOctantServer } from "../server";
import { SpendCeilingService } from "../spendCeilingService";
import { WINDOW_AUTHORITY_TTL_MS, WindowAuthorityStore } from "../windowAuthorityStore";
import { createWorktreePreviewGateway } from "../worktreePreviewGateway";
import { FolderlessThreadService } from "./folderlessThreadService";
import { ResearchRouter } from "./research/researchRouter";
import { createFolderlessThreadMentionDirectory } from "./threadMentionService";
import { ThreadWorkService } from "./threadWorkService";
import { createToolsOffFolderlessHost, ToolsOffThreadService } from "./toolsOffThreadService";

const now = "2026-12-18T08:00:00.000Z";
const clock = () => now;
const baseUrl = "http://127.0.0.1:11434";
const creation = {
  toolsOff: true,
  title: "Plain conversation",
  providerInstanceId: "84000000-0000-4000-8000-000000000003",
  modelId: "local:latest",
};
const instance = decodeProviderInstance({
  id: creation.providerInstanceId,
  displayName: "Local",
  driverKind: "ollama",
  configuration: { kind: "ollama-native-http", baseUrl },
  enabled: true,
  environmentPolicy: "inherit-host",
  version: 1,
  createdAt: now,
  updatedAt: now,
});
const model = {
  id: creation.modelId,
  displayName: "Local text",
  source: "discovered",
  verification: "verified",
  contextLimit: 8_192,
  reasoning: "unsupported",
  inputModalities: ["text"],
  options: [],
};
const catalog = decodeProviderCatalogSnapshot({
  instanceId: creation.providerInstanceId,
  models: [model],
  // Proving that another turn can use tools must never put them on this one.
  verifiedToolModelIds: [creation.modelId],
  manualModelOrder: [],
  invalidated: false,
  version: 1,
  updatedAt: now,
});
const signal = new AbortController().signal;

function message(thread: ThreadWithoutFolder, prompt = "Hello") {
  return {
    threadId: thread.id,
    submissionId: randomUUID(),
    expectedVersion: thread.version,
    prompt,
  };
}

function reply(extra: Record<string, unknown> = {}, doneReason = "stop") {
  return new Response(
    JSON.stringify({
      model: creation.modelId,
      message: { role: "assistant", content: "Text reply", ...extra },
      done: true,
      done_reason: doneReason,
      prompt_eval_count: 4,
      eval_count: 2,
    }) + "\n",
  );
}

async function fixture(directory?: string) {
  const dataDirectory = directory ?? mkdtempSync(join(tmpdir(), "octant-tools-off-"));
  const runtime = ManagedRuntime.make(makePersistenceLive({ dataDirectory, clock }));
  let closed = false;
  async function close() {
    if (!closed) await runtime.dispose();
    closed = true;
  }
  onTestFinished(async () => {
    await close();
    if (directory === undefined) rmSync(dataDirectory, { recursive: true, force: true });
  });
  const store = await runtime.runPromise(Persistence);
  const readProviderInstance = vi.fn((): ProviderInstance | undefined => instance);
  const readProviderCatalog = vi.fn((): ProviderCatalogSnapshot | undefined => catalog);
  const readFolderlessThreadView = vi.fn(store.readFolderlessThreadView);
  const persistence = {
    ...store,
    readProviderInstance,
    readProviderCatalog,
    readFolderlessThreadView,
  };
  const capacityScheduler = makeProviderCapacityScheduler({
    now: () => Date.parse(now),
    random: () => 0.5,
    maxRetryJitterMs: 0,
    ambiguousReservationTtlMs: 60_000,
  });
  const options = { persistence, clock, uuid: randomUUID, capacityScheduler };
  const hostDrain = new HostDrain({ now: () => Date.parse(now) });
  const forbidden = vi.fn((): never => {
    throw new Error("Ordinary Chat execution entered a restricted thread.");
  });
  const ordinary = new FolderlessThreadService({
    ...options,
    dataDirectory,
    threadWork: new ThreadWorkService(options),
    contextHarness: new ContextHarnessService(options),
    researchRouter: new ResearchRouter({ webSearch: { search: forbidden } }),
    driver: forbidden,
    verifyModelToolsOnFirstUse: forbidden,
    newThreadOfferIds: forbidden,
    resolveAppManagedTools: forbidden,
    resolveComputerUseTools: forbidden,
    resolveExtensionSelectionContext: forbidden,
    resolveHostRunTools: forbidden,
    resolveThreadMentionContext: forbidden,
    resolveSideChatSourceContext: forbidden,
    describeImages: forbidden,
    personMemoryBlock: forbidden,
    octantInstructionBlocks: forbidden,
    nativeHarness: {
      contextFor: forbidden,
      admitTurn: forbidden,
      acceptTurn: forbidden,
      turnStarted: forbidden,
      turnEnded: forbidden,
      turnCompleted: forbidden,
    },
  });
  const fetch = vi.fn<OllamaFetch>(async () => reply());
  const spendCeiling = {
    admit: vi.fn<SpendCeilingService["admit"]>(() => ({
      status: "admitted",
      reservedTokens: 0,
      reservations: [],
    })),
    settle: vi.fn(),
    abandon: vi.fn(),
  };
  const recordUsage = vi.fn();
  const localPersonAuthorized = vi.fn(() => true);
  const resolve = vi.fn(async (id: string) => {
    if (id !== creation.providerInstanceId) throw new Error("Wrong account.");
    return "fixture-provider-key";
  });
  const service = new ToolsOffThreadService({
    ...options,
    credentialResolver: { resolve, has: async () => true },
    hostDrain,
    fetch,
    spendCeiling,
    recordUsage,
    localPersonAuthorized,
  });
  return {
    service,
    resolve,
    hostDrain,
    capacityScheduler,
    ordinary,
    persistence,
    fetch,
    forbidden,
    spendCeiling,
    recordUsage,
    localPersonAuthorized,
    dataDirectory,
    close,
  };
}

/** Sets Octant Harness as Settings would, on a store this fixture made. */
function setHarness(
  persistence: Awaited<ReturnType<typeof fixture>>["persistence"],
  enabled: boolean,
  limits: Partial<OctantHarnessSettings> = {},
) {
  vi.spyOn(persistence, "readShellSettings").mockReturnValue({
    settings: {
      ...defaultShellSettings(),
      octantHarness: { ...defaultOctantHarnessSettings(enabled), ...limits },
    },
    aggregateVersion: decodeAggregateVersion(1),
  });
}

async function hostFixture(worktreePreviewEnabled = false) {
  const base = await fixture();
  const { persistence, ordinary, capacityScheduler, hostDrain, fetch } = base;
  const windowAuthorityStore = new WindowAuthorityStore(undefined, { worktreePreviewEnabled });
  const windowId = decodeWindowId(randomUUID());
  const capability = "A".repeat(43);
  windowAuthorityStore.register({
    windowId,
    capability,
    now: Date.now(),
    ...(worktreePreviewEnabled ? { rendererIdentity: randomBytes(32).toString("base64url") } : {}),
  });
  const hidden = new Set<string>();
  const spend = new SpendCeilingService({
    connection: persistence.connection,
    journal: persistence.journal,
    clock,
    uuid: randomUUID,
  });
  const route = createFolderlessThreadRouteHandler({
    service: ordinary,
    windowAuthorityStore,
    toolsOff: createToolsOffFolderlessHost({
      persistence,
      capacityScheduler,
      hostDrain,
      spendCeiling: spend,
      hiddenThreadIds: () => hidden,
      clock,
      uuid: randomUUID,
      fetch,
    }),
  });
  const post = (command: unknown) =>
    route(
      new Request("http://127.0.0.1/api/chat/commands", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body: JSON.stringify(command),
      }),
    );
  const result = decodeFolderlessThreadCommandResult(
    await (await post({ kind: THREAD_COMMAND.text.createToolsOff, ...creation }))?.json(),
  );
  if (result.kind !== "thread-created") throw new Error("Expected a Tools off thread.");
  return {
    ...base,
    thread: result.thread,
    route,
    windowAuthorityStore,
    windowId,
    capability,
    send: (input: ReturnType<typeof message>) =>
      post({ kind: THREAD_COMMAND.text.sendToolsOffTurn, ...input }),
    revoke: () => windowAuthorityStore.revoke(windowId),
    spend,
    hidden,
  };
}

async function rotatingHost() {
  const host = await hostFixture(true);
  const { windowAuthorityStore, route, windowId, thread } = host;
  const dispatch = createWorktreePreviewGateway(
    windowAuthorityStore,
    undefined,
  )(async (request) => (await route(request)) ?? new Response(null, { status: 404 }));
  let generation = 0;
  let headers: Record<string, string> = { "x-octant-window-capability": host.capability };
  const rotate = (preview: boolean) => {
    const newCapability = randomBytes(32).toString("base64url");
    const newRendererIdentity = randomBytes(32).toString("base64url");
    const origin = "octant-worktree://" + randomBytes(24).toString("hex");
    windowAuthorityStore.rotateRenderer({
      windowId,
      expectedGeneration: generation,
      newCapability,
      newRendererIdentity,
      newExpectedOrigin: preview ? origin : null,
      previewProfile: preview,
      now: Date.now(),
    });
    generation++;
    headers = {
      "x-octant-window-capability": newCapability,
      "x-octant-renderer-identity": newRendererIdentity,
      ...(preview ? { origin } : {}),
    };
  };
  const sender = () => {
    const presenting = headers;
    return (signal: AbortSignal) =>
      dispatch(
        new Request("http://127.0.0.1:13774/api/chat/commands", {
          method: "POST",
          headers: { ...presenting, "content-type": "application/json" },
          signal,
          body: JSON.stringify({ kind: THREAD_COMMAND.text.sendToolsOffTurn, ...message(thread) }),
        }),
      );
  };
  return { ...host, sender, rotate };
}

async function delayedTurn(preview = false) {
  const host = await rotatingHost();
  if (preview) host.rotate(true);
  const started = Promise.withResolvers<void>();
  const delayed = Promise.withResolvers<Response>();
  host.fetch.mockImplementationOnce(() => {
    started.resolve();
    return delayed.promise;
  });
  const send = host.sender();
  const connection = new AbortController();
  const sending = send(connection.signal);
  await started.promise;
  return { ...host, send, connection, sending, delayed };
}

const openAi = {
  kind: "openai-compatible-http",
  baseUrl: "https://api.openai.com/v1/",
  authentication: "bearer",
  protocol: "auto",
  manualModelIds: [],
} as const;

const anthropic = {
  kind: "anthropic-compatible-http",
  baseUrl: "https://api.anthropic.com/v1",
  authentication: "api-key",
  protocol: "messages",
  protocolVersion: "2023-06-01",
  manualModelIds: [],
} as const;

function useApi(
  persistence: Awaited<ReturnType<typeof fixture>>["persistence"],
  configuration: ProviderInstance["configuration"] = openAi,
  modelId = "gpt-4o",
) {
  persistence.readProviderInstance.mockReturnValue(
    decodeProviderInstance({
      ...instance,
      driverKind:
        configuration.kind === "anthropic-compatible-http"
          ? "anthropic-compatible"
          : "openai-compatible",
      configuration,
    }),
  );
  // Standard model-list responses omit the context limit and tool support.
  persistence.readProviderCatalog.mockReturnValue(
    decodeProviderCatalogSnapshot({
      ...catalog,
      models: [{ ...model, id: modelId, contextLimit: undefined }],
      verifiedToolModelIds: [],
    }),
  );
  return { ...creation, modelId };
}

function textCompletion(text = "Answer") {
  return {
    object: "chat.completion",
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: text } }],
    usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
  };
}

const textResponse = {
  object: "response",
  status: "completed",
  output: [
    {
      type: "message",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: "Answer" }],
    },
  ],
  usage: {
    input_tokens: 4,
    output_tokens: 2,
    total_tokens: 6,
    cost: 0.002,
    input_tokens_details: { cached_tokens: 1 },
  },
};

describe("Tools off direct APIs", () => {
  it("checks the reviewed destination and current model before creating a conversation", async () => {
    const { service, persistence, fetch, resolve, spendCeiling } = await fixture();
    const digest = "b".repeat(64);
    expect(() => service.create({ ...creation, reviewedEndpointDigest: digest })).toThrow(
      /destination changed/,
    );
    const api = useApi(persistence);
    for (const reviewedEndpointDigest of [null, digest]) {
      expect(() => service.create({ ...api, reviewedEndpointDigest })).toThrow(
        /destination changed/,
      );
    }
    expect(() =>
      service.create({ ...api, modelId: "removed", reviewedEndpointDigest: digest }),
    ).toThrow();
    expect(persistence.readThreadsWithoutFolder()).toEqual([]);
    const original = service.create(api);
    const reviewed = service.create({
      ...api,
      reviewedEndpointDigest: original.toolsOffEndpointDigest,
    });
    expect(reviewed.toolsOffEndpointDigest).toBe(original.toolsOffEndpointDigest);
    expect(reviewed).not.toHaveProperty("reviewedEndpointDigest");
    expect(fetch).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(spendCeiling.admit).not.toHaveBeenCalled();
  });

  it.each([
    {
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
      modelId: "gemini-2.5-flash",
      max: "max_tokens",
    },
    { baseUrl: "https://gateway.example/v1/", modelId: "gpt-4o", max: "max_completion_tokens" },
    { baseUrl: openAi.baseUrl, modelId: "gpt-4o", max: "max_completion_tokens" },
    { baseUrl: "http://127.0.0.1:1234/v1/", modelId: "gpt-4o", max: "max_completion_tokens" },
  ])(
    "uses exactly one text request to $baseUrl without probing or launching a runtime",
    async ({ baseUrl, modelId, max }) => {
      const { service, persistence, resolve, fetch, forbidden, spendCeiling } = await fixture();
      const local = baseUrl.startsWith("http:");
      const thread = service.create(
        useApi(
          persistence,
          {
            ...openAi,
            baseUrl,
            authentication: local ? "none" : "bearer",
            protocol: baseUrl === openAi.baseUrl ? "chat-completions" : "auto",
          },
          modelId,
        ),
      );
      expect(resolve).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      fetch.mockResolvedValueOnce(Response.json(textCompletion()));
      const turn = await service.send(message(thread), signal);
      expect(turn.attempts[0]?.outcome).toBe("completed");
      expect(resolve).toHaveBeenCalledTimes(local ? 0 : 1);
      expect(fetch).toHaveBeenCalledOnce();
      const [url, init] = fetch.mock.calls[0] ?? [];
      expect(url).toBe(baseUrl + "chat/completions");
      expect(init?.redirect).toBe("manual");
      expect(new Headers(init?.headers).get("authorization")).toBe(
        local ? null : "Bearer fixture-provider-key",
      );
      expect(JSON.parse(String(init?.body))).toEqual({
        model: modelId,
        stream: false,
        messages: [{ role: "user", content: "Hello" }],
        [max]: 1_024,
      });
      expect(spendCeiling.admit).toHaveBeenCalledWith(
        expect.objectContaining({
          turnUpperBoundTokens: Buffer.byteLength(String(init?.body)) + 1_024,
          estimatedCostUsdMicros: "unknown",
        }),
      );
      expect(forbidden).not.toHaveBeenCalled();
    },
  );

  it("keeps the Anthropic destination and only completed text across replay", async () => {
    const first = await fixture();
    const modelId = "claude-sonnet-4";
    const thread = first.service.create(useApi(first.persistence, anthropic, modelId));
    const response = {
      id: "msg_1",
      model: modelId,
      type: "message",
      role: "assistant",
      stop_reason: "end_turn",
      stop_sequence: null,
      content: [{ type: "text", text: "Answer" }],
      usage: { input_tokens: 3, cache_read_input_tokens: 1, output_tokens: 2 },
    };
    first.fetch.mockResolvedValueOnce(Response.json(response));
    const turn = await first.service.send(message(thread), signal);
    expect(turn.attempts[0]).toMatchObject({
      outcome: "completed",
      usage: { inputTokens: 4, outputTokens: 2 },
    });
    expect(first.recordUsage).toHaveBeenCalledWith(thread, {
      inputTokens: 4,
      outputTokens: 2,
      cacheReadInputTokens: 1,
    });
    await first.close();

    const second = await fixture(first.dataDirectory);
    rebuildProjection({
      connection: second.persistence.connection,
      journal: second.persistence.journal,
      projection: new FolderlessThreadProjection(),
      clock,
    });
    useApi(second.persistence, { ...anthropic, baseUrl: anthropic.baseUrl + "/" }, modelId);
    const restored = second.ordinary.read(thread.id).thread;
    expect(restored.toolsOffEndpointDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(restored.toolsOffEndpointDigest).toBe(thread.toolsOffEndpointDigest);
    second.fetch.mockResolvedValueOnce(Response.json(response));
    await second.service.send(message(restored, "Again"), signal);
    expect(second.fetch).toHaveBeenCalledOnce();
    const [url, init] = second.fetch.mock.calls[0] ?? [];
    expect(url).toBe(anthropic.baseUrl + "/messages");
    const headers = new Headers(init?.headers);
    expect(headers.get("x-api-key")).toBe("fixture-provider-key");
    expect(headers.get("anthropic-version")).toBe(anthropic.protocolVersion);
    expect(headers.has("authorization")).toBe(false);
    expect(JSON.parse(String(init?.body))).toEqual({
      model: modelId,
      stream: false,
      max_tokens: 1_024,
      messages: [
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Answer" },
        { role: "user", content: "Again" },
      ],
    });
    expect(second.forbidden).not.toHaveBeenCalled();
  });

  it("refuses unsupported routes and missing limits before reading history, keys or spend", async () => {
    const { service, persistence, fetch, resolve, spendCeiling } = await fixture();
    const account = useApi(persistence);
    persistence.readProviderInstance.mockReturnValue(
      decodeProviderInstance({
        ...instance,
        driverKind: "openai-compatible",
        configuration: { ...openAi, oauthDescriptorId: "openrouter" },
      }),
    );
    expect(() => service.create(account)).toThrow(/API key/);
    expect(() =>
      service.create(useApi(persistence, { ...openAi, authentication: "none" })),
    ).toThrow(/API key/);
    expect(() =>
      service.create(useApi(persistence, { ...openAi, baseUrl: "http://example.test/v1" })),
    ).toThrow(/HTTPS/);
    expect(() =>
      service.create(
        useApi(persistence, {
          ...openAi,
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/",
        }),
      ),
    ).toThrow(/Gemini/);
    const geminiResponses = {
      ...openAi,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
      protocol: "responses",
    } as const;
    expect(() => service.create(useApi(persistence, geminiResponses, "gemini-2.5-flash"))).toThrow(
      /Gemini.*Chat Completions/,
    );
    expect(() =>
      service.create(useApi(persistence, geminiResponses, "unknown-deployment")),
    ).toThrow(/context window/);
    expect(() => service.create(useApi(persistence, openAi, "unknown-deployment"))).toThrow(
      /context window/,
    );
    const thread = service.create(useApi(persistence));
    for (const config of [
      { ...openAi, baseUrl: "https://changed.example/v1" },
      { ...openAi, protocol: "chat-completions" },
    ] as const) {
      useApi(persistence, config);
      await expect(service.send(message(thread), signal)).rejects.toThrow(/destination changed/);
    }
    expect(persistence.readFolderlessThreadView).not.toHaveBeenCalled();
    expect(spendCeiling.admit).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never moves a legacy local conversation to a direct API", async () => {
    const { service, persistence, fetch, resolve } = await fixture();
    const thread = service.create(creation);
    useApi(persistence, openAi, creation.modelId);
    persistence.readProviderCatalog.mockReturnValue(catalog);
    await expect(service.send(message(thread), signal)).rejects.toThrow(/destination changed/);
    expect(persistence.readFolderlessThreadView).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["revocation", "account change", "sign-in reference"])(
    "abandons the request before dispatch on %s",
    async (reason) => {
      const {
        service,
        persistence,
        fetch,
        resolve,
        spendCeiling,
        localPersonAuthorized,
        capacityScheduler,
        recordUsage,
      } = await fixture();
      const release = vi.spyOn(capacityScheduler, "releaseUnstarted");
      const thread = service.create(useApi(persistence));
      const unsubscribe = persistence.journal.subscribeCommitted(({ events }) => {
        if (
          reason === "revocation" &&
          events.some((event) => event.eventName === "thread.text.turn-created@1")
        )
          localPersonAuthorized.mockReturnValue(false);
      });
      resolve.mockImplementationOnce(async () => {
        if (reason === "account change")
          useApi(persistence, { ...openAi, baseUrl: "https://changed.example/v1" });
        return reason === "sign-in reference"
          ? JSON.stringify({
              kind: "subscription-oauth",
              credentialRef: randomUUID(),
              descriptorId: "example",
              accountLabel: "Example",
            })
          : "fixture-provider-key";
      });
      const turn = await service.send(message(thread), signal);
      unsubscribe();
      expect(turn.attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [] });
      expect(resolve).toHaveBeenCalledTimes(reason === "revocation" ? 0 : 1);
      expect(fetch).not.toHaveBeenCalled();
      expect(spendCeiling.abandon).toHaveBeenCalledOnce();
      expect(release).toHaveBeenCalledOnce();
      expect(recordUsage).not.toHaveBeenCalled();
    },
  );

  it.each(["redirect", "key echo", "tool request"])(
    "withholds a %s and never retries or changes protocol",
    async (reason) => {
      const { service, persistence, fetch, resolve, recordUsage, ordinary } = await fixture();
      const thread = service.create(useApi(persistence));
      const input = message(thread);
      const output =
        reason === "key echo"
          ? [
              {
                ...textResponse.output[0],
                content: [{ type: "output_text", text: "fixture-provider-key" }],
              },
            ]
          : [...textResponse.output, { type: "function_call" }];
      fetch.mockResolvedValueOnce(
        reason === "redirect"
          ? Response.redirect("https://other.example/v1")
          : Response.json({ ...textResponse, output }),
      );
      const turn = await service.send(input, signal);
      expect(turn.attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [] });
      expect(await service.send(input, signal)).toEqual(turn);
      expect(resolve).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledOnce();
      expect(recordUsage).toHaveBeenCalledWith(
        thread,
        reason === "redirect"
          ? undefined
          : { inputTokens: 4, outputTokens: 2, cacheReadInputTokens: 1, costUsd: 0.002 },
      );
      expect(ordinary.read(thread.id).contents.map((content) => content.body)).toEqual(["Hello"]);
    },
  );
});

describe("Tools off host commands", () => {
  it.each(["local", "direct"])(
    "serves %s text through the assembled server and a registered local window",
    async (account) => {
      const { persistence } = await fixture();
      const capability = "A".repeat(43);
      const rendererIdentity = randomBytes(32).toString("base64url");
      const windowHeaders = {
        "x-octant-window-capability": capability,
        "x-octant-renderer-identity": rendererIdentity,
      };
      const direct = account === "direct";
      const brokerUrl = "http://127.0.0.1:41000/";
      const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
        if (direct) {
          if (String(url) === `${brokerUrl}v1/credentials/resolve`) {
            if (JSON.parse(String(init?.body)).providerInstanceId !== instance.id)
              throw new Error("Wrong account.");
            return Response.json({ credential: "broker-fixture-key" });
          }
          if (
            String(url) === "https://api.openai.com/v1/responses" &&
            new Headers(init?.headers).get("authorization") === "Bearer broker-fixture-key"
          ) {
            return Response.json(textResponse);
          }
        } else if (String(url) === `${baseUrl}/api/chat`) return reply();
        throw new Error("Unexpected request.");
      });
      onTestFinished(() => transport.mockRestore());
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            let route: ((request: Request) => Response | Promise<Response>) | undefined;
            yield* startOctantServer({
              hostname: "127.0.0.1",
              port: 0,
              ...(direct
                ? { credentialBrokerUrl: brokerUrl, credentialBrokerToken: "B".repeat(43) }
                : {}),
              desktopBridgeSecret: "desktop-secret",
              serve: (options) => {
                route = options.fetch;
                return { url: new URL("http://127.0.0.1:13773"), stop: () => undefined };
              },
            });
            const post = (path: string, headers: Record<string, string>, body: unknown) =>
              Effect.promise(async () => {
                if (route === undefined) throw new Error("No host route.");
                return route(
                  new Request(`http://127.0.0.1:13773${path}`, {
                    method: "POST",
                    headers: { ...headers, "content-type": "application/json" },
                    body: JSON.stringify(body),
                  }),
                );
              });
            const registered = yield* post(
              "/api/desktop/window-authorities",
              {
                "x-octant-desktop-secret": "desktop-secret",
              },
              { windowId: randomUUID(), capability, rendererIdentity },
            );
            expect(registered.status).toBe(204);
            yield* Effect.promise(() =>
              turnOnOctantHarness(async (path, _method, body) =>
                (await Effect.runPromise(post(path, windowHeaders, body))).json(),
              ),
            );
            const command = (body: unknown) => post("/api/chat/commands", windowHeaders, body);
            // Account for the commands independently of broker checks during server startup.
            transport.mockClear();
            const selected = direct ? useApi(persistence) : creation;
            const created = yield* command({
              kind: THREAD_COMMAND.text.createToolsOff,
              ...selected,
            });
            expect(created.status).toBe(200);
            const result = decodeFolderlessThreadCommandResult(
              yield* Effect.promise(() => created.json()),
            );
            if (result.kind !== "thread-created") throw new Error("Expected a thread.");
            expect(result.thread.toolsOff).toBe(true);
            const sent = yield* command({
              kind: THREAD_COMMAND.text.sendToolsOffTurn,
              ...message(result.thread),
            });
            expect(sent.status).toBe(200);
            expect(yield* Effect.promise(() => sent.json())).toMatchObject({
              kind: "turn-created",
              turn: { attempts: [{ outcome: "completed" }] },
            });
            expect(transport.mock.calls.map(([url]) => String(url))).toEqual(
              direct
                ? [`${brokerUrl}v1/credentials/resolve`, "https://api.openai.com/v1/responses"]
                : [`${baseUrl}/api/chat`],
            );
            const records = readAllUsageRecords(persistence.connection);
            expect(records).toHaveLength(1);
            if (direct)
              expect(records[0]).toMatchObject({
                inputTokens: 4,
                outputTokens: 2,
                cacheReadInputTokens: 1,
                cost: { kind: "provider-recorded", usdMicros: 2_000 },
              });
          }),
        ).pipe(Effect.provideService(Persistence, persistence)),
      );
    },
  );

  it("hands the provider only the reviewed troubleshooting text on explicit send", async () => {
    const { thread, send, fetch } = await hostFixture();
    expect(fetch).not.toHaveBeenCalled();
    const planted = "ghp_" + "a".repeat(32);
    const prepared = diagnosticBrief(
      "Startup failed. " + planted,
      diagnosticFacts({ host: { version: "1.2.3" }, crashes: { host: 1, desktop: 0 } }),
      ["providers"],
      false,
    );
    const reviewed = prepared.replace("Startup failed.", "Provider failed after restarting twice.");
    expect(reviewed).not.toMatch(/1\.2\.3|crash records|ghp_|Startup failed/i);
    expect(reviewed).toContain("Providers unavailable");
    expect((await send(message(thread, reviewed)))?.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(body.messages).toEqual([{ role: "user", content: reviewed }]);
    expect(body.tools).toBeUndefined();
  });

  it("accounts one local send once, rebuilds the ledger and enforces the shared ceiling", async () => {
    const { thread, send, persistence, capacityScheduler, spend, ordinary, fetch, forbidden } =
      await hostFixture();
    expect(thread).toMatchObject({ toolsOff: true, version: 1 });
    expect(ordinary.navigation().threads.map(({ id }) => id)).toEqual([thread.id]);
    expect(ordinary.navigation({ excludeToolsOff: true }).threads).toEqual([]);
    expect(() => ordinary.readForTools(thread.id)).toThrow(/Tools off/);
    expect(persistence.readFolderlessThreadView).not.toHaveBeenCalled();
    const terminal = vi.spyOn(capacityScheduler, "recordTerminal");
    spend.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "thread.text", threadId: thread.id },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 8_192, turnBudget: 1 },
      window: { kind: "lifetime" },
    });
    const input = message(thread);
    const sent = await send(input);
    expect(sent?.status).toBe(200);
    const result = decodeFolderlessThreadCommandResult(await sent?.json());
    expect(result).toMatchObject({
      kind: "turn-created",
      turn: { attempts: [{ outcome: "completed", usage: { inputTokens: 4, outputTokens: 2 } }] },
    });
    expect(await (await send(input))?.json()).toEqual(result);
    expect((await send(message(thread)))?.status).toBe(409);
    const view = ordinary.read(thread.id);
    expect(view.contents.map(({ body }) => body).sort()).toEqual(["Hello", "Text reply"]);
    expect((await send(message(view.thread)))?.status).toBe(503);
    expect(terminal).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ outcome: "completed", actualTokens: 6 }),
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(forbidden).not.toHaveBeenCalled();
    const records = readAllUsageRecords(persistence.connection);
    expect(records).toMatchObject([
      {
        subject: { aggregateType: "thread.text", aggregateId: thread.id },
        requestShape: "tools-off-chat-turn",
        quality: "exact",
        inputTokens: 4,
        outputTokens: 2,
      },
    ]);
    rebuildProjection({
      connection: persistence.connection,
      journal: persistence.journal,
      projection: new UsageProjection(),
      clock,
    });
    expect(readAllUsageRecords(persistence.connection)).toEqual(records);
    expect(
      spend.snapshot({
        principalKind: "local-window",
        threadId: thread.id,
        threadType: "thread.text",
      }),
    ).toMatchObject({ threadRemaining: { committedTokens: 6, reservedTokens: 0, usedTurns: 1 } });
  });

  it("counts a send at the price the person gave the model", async () => {
    const { thread, send, persistence, fetch } = await hostFixture();
    const pricedAt = (input: number, output: number) =>
      persistence.readProviderCatalog.mockReturnValue(
        decodeProviderCatalogSnapshot({
          ...catalog,
          models: [{ ...model, priceOverride: { input, output } }],
        }),
      );
    pricedAt(500, 1_000);
    // Another price, typed while the answer is on its way, is for the next message.
    fetch.mockImplementationOnce(async () => {
      pricedAt(900, 9_000);
      return reply();
    });

    expect((await send(message(thread)))?.status).toBe(200);

    // 4 tokens in at $500 a million and 2 out at $1,000.
    expect(readAllUsageRecords(persistence.connection)).toMatchObject([
      { inputTokens: 4, outputTokens: 2, cost: { kind: "api-estimate", usdMicros: 4_000 } },
    ]);
  });

  it("refuses browser, connector and attachment transfer access after restart", async () => {
    const first = await hostFixture();
    const { id } = first.thread;
    await first.close();
    const { persistence, dataDirectory } = await fixture(first.dataDirectory);
    const browser = new ServerBrowserAuthorityResolver({
      hostId: deriveToolHostId(dataDirectory),
      workspaceHostId: LOCAL_HOST_ID,
      persistence,
      folderThreads: { read: () => undefined },
      isPersonPairedDevice: () => true,
    });
    expect(
      browser.canAccessWindow(decodeWindowId(randomUUID()), decodeBrowserThreadId(id), "chat"),
    ).toBe(false);
    expect(
      connectorAppCallThread("chat", id, {
        readThreadWithoutFolder: () => persistence.readThreadWithoutFolder(id),
        readThreadWithFolderGrant: () => undefined,
        readThreadWithCheckout: () => undefined,
      }),
    ).toBeUndefined();
    const transfer = conversationInputSource(persistence, new FolderThreadProjection());
    const reference = {
      source: { mode: "chat", threadId: id, attachmentId: randomUUID() },
      mediaType: "image/png",
      displayName: "image.png",
      byteLength: 1,
      digest: "0".repeat(64),
    } as const;
    expect(transfer.ownerCurrent(reference.source)).toBe(false);
    expect(transfer.size(reference)).toBeUndefined();
    expect(await transfer.read(reference)).toBeUndefined();
    expect(persistence.readProviderInstance).not.toHaveBeenCalled();
    expect(persistence.readFolderlessThreadView).not.toHaveBeenCalled();
  });

  it("refuses hidden threads and draining hosts before capacity or dispatch", async () => {
    const { thread, send, hidden, hostDrain, capacityScheduler, fetch, ordinary } =
      await hostFixture();
    const submit = vi.spyOn(capacityScheduler, "submit");
    hidden.add(thread.id);
    expect((await send(message(thread)))?.status).toBe(401);
    hidden.clear();
    hostDrain.enter(1);
    expect((await send(message(thread)))?.status).toBe(503);
    expect(submit).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(ordinary.read(thread.id).turns).toEqual([]);
  });

  it("abandons a send when a commit listener revokes the local window before dispatch", async () => {
    const { thread, send, persistence, spend, capacityScheduler, fetch, revoke } =
      await hostFixture();
    const abandon = vi.spyOn(spend, "abandon");
    const release = vi.spyOn(capacityScheduler, "releaseUnstarted");
    const unsubscribe = persistence.journal.subscribeCommitted(({ events }) => {
      if (events.some((event) => event.eventName === "thread.text.turn-created@1")) revoke();
    });
    expect((await send(message(thread)))?.status).toBe(403);
    unsubscribe();
    expect(fetch).not.toHaveBeenCalled();
    expect(abandon).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(readAllUsageRecords(persistence.connection)).toEqual([]);
  });

  it("releases a reservation when the spend ceiling changes before dispatch", async () => {
    const { thread, send, persistence, spend, capacityScheduler, fetch, ordinary } =
      await hostFixture();
    const abandon = vi.spyOn(spend, "abandon");
    const release = vi.spyOn(capacityScheduler, "releaseUnstarted");
    const start = vi.spyOn(capacityScheduler, "markRunning");
    const unsubscribe = persistence.journal.subscribeCommitted(({ events }) => {
      if (!events.some((event) => event.eventName === "thread.text.turn-created@1")) return;
      spend.execute("local-window", {
        kind: "set-spend-ceiling",
        scope: { kind: "thread", threadType: "thread.text", threadId: thread.id },
        expectedVersion: decodeAggregateVersion(0),
        policy: { tokenBudget: 1, turnBudget: 1 },
        window: { kind: "lifetime" },
      });
    });
    const response = await send(message(thread));
    unsubscribe();
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({
      kind: "turn-created",
      turn: { attempts: [{ outcome: "failed", responseRefs: [] }] },
    });
    expect(start).not.toHaveBeenCalled();
    expect(abandon).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(readAllUsageRecords(persistence.connection)).toEqual([]);
    expect(
      spend.snapshot({
        principalKind: "local-window",
        threadId: thread.id,
        threadType: "thread.text",
      }),
    ).toMatchObject({ threadRemaining: { reservedTokens: 0, usedTurns: 0 } });
    expect((await send(message(ordinary.read(thread.id).thread)))?.status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["switch", "emergency restore", "switch and restore"])(
    "settles a dispatched Tools off answer after %s without restoring retired admission",
    async (reason) => {
      const {
        send,
        sending,
        connection,
        delayed,
        rotate,
        fetch,
        ordinary,
        thread,
        persistence,
        hostDrain,
      } = await delayedTurn(reason === "emergency restore");
      rotate(reason !== "emergency restore");
      if (reason === "switch and restore") rotate(false);
      connection.abort();
      expect([401, 403]).toContain((await send(signal)).status);
      const retired = await sending;
      expect([401, 403]).toContain(retired.status);
      expect(await retired.text()).not.toContain("Text reply");
      expect(hostDrain.enter(1)).toEqual({ state: "draining", running: 1 });
      expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
      delayed.resolve(reply());
      await vi.waitFor(() => expect(hostDrain.status()).toEqual({ state: "drained" }));
      const view = ordinary.read(thread.id);
      expect(view.turns[0]?.attempts[0]?.outcome).toBe("completed");
      expect(view.contents.map(({ body }) => body)).toContain("Text reply");
      expect(readAllUsageRecords(persistence.connection)).toMatchObject([
        { inputTokens: 4, outputTokens: 2 },
      ]);
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it.each(["disconnect", "close", "close after rotation", "expiry after rotation"])(
    "still cancels an admitted Tools off request on %s",
    async (reason) => {
      const {
        sending,
        connection,
        delayed,
        rotate,
        fetch,
        revoke,
        ordinary,
        thread,
        windowAuthorityStore,
        windowId,
      } = await delayedTurn();
      if (reason.endsWith("after rotation")) rotate(true);
      if (reason === "disconnect") connection.abort();
      else if (reason === "expiry after rotation")
        expect(
          windowAuthorityStore.currentAuthority(windowId, Date.now() + WINDOW_AUTHORITY_TTL_MS + 1),
        ).toBeUndefined();
      else revoke();
      expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      delayed.resolve(reply());
      expect((await sending).ok).toBe(false);
      await vi.waitFor(() =>
        expect(ordinary.read(thread.id).turns[0]?.attempts[0]?.outcome).toBe("cancelled"),
      );
      expect(ordinary.read(thread.id).contents.map(({ body }) => body)).toEqual(["Hello"]);
    },
  );

  it("withholds a dispatched reply if the thread becomes hidden after rotation", async () => {
    const { sending, delayed, rotate, hidden, ordinary, thread } = await delayedTurn();
    rotate(true);
    expect((await sending).status).toBe(401);
    hidden.add(thread.id);
    delayed.resolve(reply());
    await vi.waitFor(() =>
      expect(ordinary.read(thread.id).turns[0]?.attempts[0]?.outcome).toBe("failed"),
    );
    expect(ordinary.read(thread.id).contents.map(({ body }) => body)).toEqual(["Hello"]);
  });

  it("does not start a provider request on behalf of a renderer retired before dispatch", async () => {
    const { sender, rotate, fetch, persistence } = await rotatingHost();
    const unsubscribe = persistence.journal.subscribeCommitted(({ events }) => {
      if (events.some((event) => event.eventName === "thread.text.turn-created@1")) rotate(true);
    });
    try {
      expect((await sender()(signal)).ok).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("discards a late answer after revocation but still accounts the request", async () => {
    const { thread, send, persistence, hostDrain, fetch, ordinary, revoke } = await hostFixture();
    const pending = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    fetch.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    const sending = send(message(thread));
    await started.promise;
    expect(hostDrain.enter(1)).toEqual({ state: "draining", running: 1 });
    revoke();
    pending.resolve(reply());
    expect((await sending)?.status).toBe(403);
    expect(hostDrain.status()).toEqual({ state: "drained" });
    expect(ordinary.read(thread.id).contents.map(({ body }) => body)).toEqual(["Hello"]);
    expect(readAllUsageRecords(persistence.connection)).toMatchObject([
      { inputTokens: 4, outputTokens: 2 },
    ]);
  });

  it("records an unreported provider failure as unavailable and does not resubmit", async () => {
    const { thread, send, fetch, persistence } = await hostFixture();
    fetch.mockRejectedValueOnce(new Error("private provider detail"));
    const input = message(thread);
    const failed = await (await send(input))?.json();
    expect(failed).toMatchObject({ turn: { attempts: [{ outcome: "failed", responseRefs: [] }] } });
    expect(await (await send(input))?.json()).toEqual(failed);
    expect(fetch).toHaveBeenCalledOnce();
    expect(readAllUsageRecords(persistence.connection)).toMatchObject([
      {
        subject: { aggregateType: "thread.text", aggregateId: thread.id },
        quality: "unavailable",
      },
    ]);
  });
});

describe("Tools off Chat", () => {
  it("sends only this thread's completed text across restart and projection rebuild", async () => {
    const first = await fixture();
    const thread = first.service.create(creation);
    expect(thread).toMatchObject({
      toolsOff: true,
      restartContinuationOff: true,
      researchEnabled: false,
    });
    expect(thread.projectId).toBeUndefined();
    expect(thread.offeredExtensionIds).toBeUndefined();
    const input = message(thread);
    const turn = await first.service.send(input, signal);
    expect(turn.attempts[0]).toMatchObject({
      outcome: "completed",
      usage: { inputTokens: 4, outputTokens: 2 },
    });
    expect(turn.attempts[0]).not.toHaveProperty("resumeCursor");
    expect(await first.service.send(input, signal)).toEqual(turn);
    await expect(
      first.service.send({ ...input, prompt: "Different" }, signal),
    ).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    expect(first.fetch).toHaveBeenCalledTimes(1);
    expect(first.fetch).toHaveBeenCalledWith(
      baseUrl + "/api/chat",
      expect.objectContaining({
        redirect: "manual",
        method: "POST",
      }),
    );
    expect(first.spendCeiling.settle).toHaveBeenCalledWith(
      expect.objectContaining({ observedTokens: 6 }),
    );
    expect(first.recordUsage).toHaveBeenCalledOnce();
    expect(first.forbidden).not.toHaveBeenCalled();
    await first.close();

    const second = await fixture(first.dataDirectory);
    rebuildProjection({
      connection: second.persistence.connection,
      journal: second.persistence.journal,
      projection: new FolderlessThreadProjection(),
      clock,
    });
    const restored = second.ordinary.read(thread.id).thread;
    expect(restored.toolsOff).toBe(true);
    await expect(
      second.ordinary.execute({ kind: THREAD_COMMAND.text.sendTurn, ...message(restored) }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    const next = await second.service.send(message(restored, "Again"), signal);
    expect(next.attempts[0]?.providerSessionId).not.toBe(turn.attempts[0]?.providerSessionId);
    expect(next.attempts[0]?.outcome).toBe("completed");
    expect(second.fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(String(second.fetch.mock.calls[0]?.[1]?.body))).toEqual({
      model: creation.modelId,
      messages: [
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Text reply" },
        { role: "user", content: "Again" },
      ],
      options: { num_ctx: 8_192, num_predict: 1_024 },
      stream: true,
    });
    expect(second.forbidden).not.toHaveBeenCalled();
    expect(existsSync(join(first.dataDirectory, "scratch", thread.id))).toBe(false);
  });

  it("starts and sends nothing while Octant Harness is off, and keeps the conversation readable", async () => {
    const { persistence, service, fetch, spendCeiling } = await fixture();
    setHarness(persistence, true);
    const thread = service.create(creation);

    setHarness(persistence, false);
    expect(() => service.create(creation)).toThrow(OCTANT_HARNESS_OFF_MESSAGE);
    // This conversation keeps its model, so it is not told to choose another.
    await expect(service.send(message(thread), signal)).rejects.toMatchObject({
      failure: { category: "unavailable", message: OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE },
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(spendCeiling.admit).not.toHaveBeenCalled();
    expect(persistence.readFolderlessThreadView(thread.id)?.thread.id).toBe(thread.id);
  });

  it("keeps an answer that was on its way when Octant Harness is turned off, and sends nothing new", async () => {
    const { persistence, service, ordinary, fetch } = await fixture();
    setHarness(persistence, true);
    const thread = service.create(creation);
    const input = message(thread);
    const pending = Promise.withResolvers<Response>();
    fetch.mockReturnValueOnce(pending.promise);
    const sending = service.send(input, signal);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());

    setHarness(persistence, false);
    pending.resolve(reply());
    const turn = await sending;
    expect(turn.attempts[0]?.outcome).toBe("completed");
    const view = ordinary.read(thread.id);
    expect(view.contents.map((item) => item.body).toSorted()).toEqual(["Hello", "Text reply"]);

    // The same message sent again finds its answer; a new one waits for the switch.
    expect(await service.send(input, signal)).toEqual(turn);
    await expect(service.send(message(view.thread, "Next"), signal)).rejects.toMatchObject({
      failure: { category: "unavailable", message: OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE },
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("gives up a silent model after the time the person set for Octant Harness", async () => {
    const { persistence, service, fetch } = await fixture();
    setHarness(persistence, true, { modelSilenceSeconds: 300 });
    const thread = service.create(creation);
    fetch.mockReturnValueOnce(new Promise<Response>(() => undefined));
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    let settled = false;
    const sending = service.send(message(thread), signal).finally(() => (settled = true));

    await vi.advanceTimersByTimeAsync(299_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await sending).attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [] });
  });

  it("refuses incompatible accounts and unverified catalogues before context or spend", async () => {
    const { service, persistence, fetch, spendCeiling } = await fixture();
    const thread = service.create(creation);
    const input = message(thread);
    for (const unavailable of [
      undefined,
      decodeProviderInstance({ ...instance, enabled: false }),
      decodeProviderInstance({
        ...instance,
        driverKind: "pi",
        configuration: { kind: "pi-rpc", binaryPath: "/opt/bin/pi" },
      }),
      decodeProviderInstance({
        ...instance,
        configuration: { kind: "ollama-native-http", baseUrl: "https://example.test" },
      }),
    ]) {
      persistence.readProviderInstance.mockReturnValue(unavailable);
      expect(() => service.create(creation)).toThrow(/Tools off/);
      await expect(service.send(input, signal)).rejects.toMatchObject({
        failure: { category: "unsupported" },
      });
    }
    persistence.readProviderInstance.mockReturnValue(instance);
    for (const unavailable of [
      undefined,
      { ...catalog, invalidated: true },
      { ...catalog, models: [] },
      decodeProviderCatalogSnapshot({
        ...catalog,
        models: [{ ...model, source: "manual", verification: "unverified" }],
      }),
    ]) {
      persistence.readProviderCatalog.mockReturnValue(unavailable);
      expect(() => service.create(creation)).toThrow(/Tools off/);
      await expect(service.send(input, signal)).rejects.toMatchObject({
        failure: { category: "unsupported" },
      });
    }
    expect(persistence.readFolderlessThreadView).not.toHaveBeenCalled();
    expect(spendCeiling.admit).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(persistence.readThreadsWithoutFolder()).toEqual([thread]);
  });

  it("keeps legacy commands, mentions, delegation, files and recovery outside the text path", async () => {
    const { service, ordinary, forbidden, fetch, dataDirectory } = await fixture();
    const thread = service.create(creation);
    const target = { threadId: thread.id, expectedVersion: thread.version };
    const attempt = { ...target, turnId: randomUUID(), attemptId: randomUUID() };
    const attachmentId = decodeFolderlessAttachmentId(randomUUID());
    for (const command of [
      { kind: THREAD_COMMAND.text.sendTurn, ...target, prompt: "Plain" },
      {
        kind: THREAD_COMMAND.text.sendTurn,
        ...target,
        prompt: "File",
        attachmentIds: [attachmentId],
      },
      { kind: THREAD_COMMAND.text.retryTurn, ...attempt },
      { kind: THREAD_COMMAND.text.resumeTurn, ...attempt },
      { kind: THREAD_COMMAND.text.deliverAgentResult, ...target, runId: randomUUID() },
      { kind: THREAD_COMMAND.text.branch, ...target, turnId: attempt.turnId, title: "Branch" },
      {
        kind: THREAD_COMMAND.text.changeProvider,
        ...target,
        providerInstanceId: randomUUID(),
        modelId: "native",
      },
      { kind: THREAD_COMMAND.text.moveAccount, ...target, providerInstanceId: randomUUID() },
      {
        kind: THREAD_COMMAND.text.setUsageLimitHandoff,
        ...target,
        providerInstanceId: randomUUID(),
      },
      { kind: THREAD_COMMAND.text.selectMultiModelPool, ...target },
      { kind: THREAD_COMMAND.text.setRestartContinuation, ...target, continueAfterRestart: true },
      {
        kind: THREAD_COMMAND.text.changeResearch,
        ...target,
        researchEnabled: true,
        researchRouting: "automatic",
      },
      {
        kind: THREAD_COMMAND.text.openFollowUp,
        ...target,
        reason: "More",
        origin: "manual",
        triggerSequence: 1,
      },
      { kind: THREAD_COMMAND.text.move, ...target, projectId: randomUUID() },
    ]) {
      await expect(ordinary.execute(command)).rejects.toMatchObject({
        failure: { category: "unauthorized" },
      });
    }
    await expect(
      ordinary.uploadAttachment({
        threadId: thread.id,
        attachmentId,
        displayName: "note.txt",
        mediaType: "text/plain",
        bytes: new Uint8Array([1]),
      }),
    ).rejects.toThrow(/Tools off/);
    await expect(ordinary.readAttachment(thread.id, attachmentId)).rejects.toThrow(/Tools off/);
    await expect(ordinary.discardAttachment(thread.id, attachmentId)).rejects.toThrow(/Tools off/);
    await expect(ordinary.scratchRoot(thread.id)).rejects.toThrow(/Tools off/);
    expect(() => ordinary.sessionCompactionConversation(thread.id)).toThrow(/Tools off/);
    expect(ordinary.idleForMove(thread.id)).toBe(false);
    const directory = createFolderlessThreadMentionDirectory({
      bootstrap: async () => ({ threads: [thread] }),
      read: (id) => ordinary.read(id),
    });
    const windowId = decodeWindowId(randomUUID());
    expect(await directory.listOpenable(windowId)).toEqual([]);
    expect(
      await directory.readTranscript(windowId, decodeMentionableThreadId(thread.id)),
    ).toBeUndefined();
    expect(ordinary.read(thread.id).turns).toEqual([]);
    expect(existsSync(join(dataDirectory, "scratch", thread.id))).toBe(false);
    expect(forbidden).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects extra inputs and revoked authority before the text request", async () => {
    const { service, fetch, localPersonAuthorized, spendCeiling, persistence } = await fixture();
    const thread = service.create(creation);
    const input = message(thread);
    for (const extra of [
      { extensionSelections: [] },
      { attachmentIds: [randomUUID()] },
      { freshContext: true },
      { threadMentionIds: [randomUUID()] },
      { toolsOff: false },
      { hostRun: true },
      { toolCatalogHandoff: true },
    ]) {
      await expect(service.send({ ...input, ...extra }, signal)).rejects.toMatchObject({
        failure: { category: "invalid" },
      });
    }
    localPersonAuthorized.mockReturnValue(false);
    expect(() => service.create(creation)).toThrow(/unavailable/);
    await expect(service.send(input, signal)).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    expect(persistence.readFolderlessThreadView).not.toHaveBeenCalled();
    expect(spendCeiling.admit).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["local", "direct"])(
    "honours spend refusal and abandons an admitted %s request if authority is withdrawn",
    async (account) => {
      const {
        service,
        persistence,
        resolve,
        ordinary,
        fetch,
        spendCeiling,
        recordUsage,
        localPersonAuthorized,
        capacityScheduler,
      } = await fixture();
      const released = vi.spyOn(capacityScheduler, "releaseUnstarted");
      const started = vi.spyOn(capacityScheduler, "markRunning");
      const thread = service.create(account === "local" ? creation : useApi(persistence));
      const input = message(thread);
      spendCeiling.admit.mockReturnValueOnce({
        status: "refused",
        refusal: {
          kind: "exhausted",
          scopeKind: "thread",
          scopeId: thread.id,
          dimension: "turns",
          recovery: ["raise-ceiling"],
          message: "No more turns.",
        },
      });
      await expect(service.send(input, signal)).rejects.toThrow("No more turns.");
      expect(ordinary.read(thread.id).turns).toEqual([]);
      spendCeiling.admit.mockImplementationOnce(() => {
        localPersonAuthorized.mockReturnValue(false);
        return { status: "admitted", reservedTokens: 0, reservations: [] };
      });
      await expect(service.send(input, signal)).rejects.toMatchObject({
        failure: { category: "unauthorized" },
      });
      expect(ordinary.read(thread.id).turns).toEqual([]);
      expect(spendCeiling.abandon).toHaveBeenCalledOnce();
      expect(spendCeiling.settle).not.toHaveBeenCalled();
      expect(started).not.toHaveBeenCalled();
      expect(released).toHaveBeenCalledTimes(2);
      expect(recordUsage).not.toHaveBeenCalled();
      expect(resolve).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(["ledger", "spend"])(
    "withholds replies after a %s failure and releases capacity",
    async (failed) => {
      const { service, ordinary, fetch, capacityScheduler, recordUsage, spendCeiling } =
        await fixture();
      const thread = service.create(creation);
      const terminal = vi.spyOn(capacityScheduler, "recordTerminal");
      const input = message(thread);
      const failure = failed === "ledger" ? recordUsage : spendCeiling.settle;
      failure.mockImplementationOnce(() => {
        throw new Error("Private accounting failure");
      });
      await expect(service.send(input, signal)).rejects.toMatchObject({
        failure: { category: "unavailable", message: "Usage accounting is unavailable." },
      });
      expect(terminal).toHaveBeenCalledOnce();
      expect(spendCeiling.settle).toHaveBeenCalledOnce();
      expect(spendCeiling.abandon).toHaveBeenCalledTimes(failed === "spend" ? 1 : 0);
      const view = ordinary.read(thread.id);
      expect(view.contents.map(({ body }) => body)).toEqual(["Hello"]);
      expect(view.turns[0]?.attempts[0]).toMatchObject({
        outcome: "failed",
        responseRefs: [],
        usage: { inputTokens: 4, outputTokens: 2 },
      });
      await expect(service.send(message(view.thread), signal)).rejects.toMatchObject({
        failure: { category: "unavailable" },
      });
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it("revalidates the provider immediately before transport dispatch", async () => {
    const { service, fetch, persistence, spendCeiling } = await fixture();
    const thread = service.create(creation);
    const sending = service.send(message(thread), signal);
    persistence.readProviderCatalog.mockReturnValue({ ...catalog, invalidated: true });
    const refused = await sending;
    expect(refused.attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [] });
    expect(fetch).not.toHaveBeenCalled();
    expect(spendCeiling.abandon).toHaveBeenCalledOnce();
  });

  it("never resumes an interrupted request or accepts a late completion after recovery", async () => {
    const { service, ordinary, fetch, forbidden } = await fixture();
    const thread = service.create(creation);
    const input = message(thread);
    const pending = Promise.withResolvers<Response>();
    fetch.mockReturnValueOnce(pending.promise);
    const sending = service.send(input, signal);
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledOnce();
    const [turn] = ordinary.read(thread.id).turns;
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) throw new Error("Missing in-flight attempt.");
    expect(
      ordinary.restartContinuationReadiness({
        threadId: thread.id,
        turnId: turn.id,
        attemptId: attempt.id,
      }),
    ).toEqual({ kind: "settled" });
    expect(await ordinary.reapStaleProviderSessions({ staleAfterMs: 0 })).toEqual({
      reaped: 1,
      resumable: 0,
      cutOff: [],
    });
    pending.resolve(reply());
    await expect(sending).rejects.toThrow();
    const recovered = await service.send(input, signal);
    expect(recovered.attempts[0]).toMatchObject({ outcome: "interrupted", responseRefs: [] });
    expect(fetch).toHaveBeenCalledOnce();
    expect(forbidden).not.toHaveBeenCalled();
  });

  it("settles reported token usage even when a truncated response cannot be published", async () => {
    const { service, fetch, recordUsage, spendCeiling } = await fixture();
    const thread = service.create(creation);
    fetch.mockResolvedValueOnce(reply({}, "length"));
    const turn = await service.send(message(thread), signal);
    const usage = { inputTokens: 4, outputTokens: 2 };
    expect(turn.attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [], usage });
    expect(recordUsage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(usage));
    expect(spendCeiling.settle).toHaveBeenCalledWith(
      expect.objectContaining({ observedTokens: 6 }),
    );
  });

  it("discards an entire reply containing a tool request and never resubmits it", async () => {
    const { service, ordinary, fetch, recordUsage, forbidden } = await fixture();
    const thread = service.create(creation);
    const input = message(thread);
    fetch.mockResolvedValueOnce(
      reply({ tool_calls: [{ function: { name: "shell", arguments: {} } }] }),
    );
    const turn = await service.send(input, signal);
    expect(turn.attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [] });
    expect(await service.send(input, signal)).toEqual(turn);
    expect(fetch).toHaveBeenCalledOnce();
    expect(recordUsage).toHaveBeenCalledWith(expect.anything(), undefined);
    const view = ordinary.read(thread.id);
    expect(view.contents.map((item) => item.body)).toEqual(["Hello"]);
    await service.send(message(view.thread, "Next"), signal);
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).messages).toEqual([
      { role: "user", content: "Next" },
    ]);
    expect(forbidden).not.toHaveBeenCalled();
  });
});
