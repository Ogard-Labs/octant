import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type ProviderFailure,
  type ProviderModelId,
  type ProviderRuntimeEvent,
  type ProviderToolDefinition,
  type TurnUsage,
} from "@octant/contracts";
import type { ProviderConnection } from "@octant/provider-sdk/driver";
import type {
  HarnessEndpointDriver,
  HarnessEndpointRequest,
  HarnessEndpointResponse,
  HarnessEndpointStreamEvent,
} from "@octant/provider-sdk/harness-endpoint";
import { Effect, Exit, Fiber, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { HTML_VISUAL_TOOL_DEFINITION, HTML_VISUAL_TOOL_NAME } from "../canvas/htmlVisualTools";
import { honestDirectEndpointCapabilities } from "../providers/directEndpointSubscriptionOAuth";
import { ProviderRuntimeRegistry } from "../providers/providerRuntimeRegistry";
import { verifySavedVisualReply } from "../providers/visualReply.test-support";
import { runOnNativeHarness } from "./nativeHarnessEndpointDriver";
import { NativeHarnessEndpointRegistry } from "./nativeHarnessEndpointRegistry";
import { MemoryNativeHarnessTranscriptStore } from "./nativeHarnessTranscriptStore";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000a01");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000a02");
const modelId = "port-model" as ProviderModelId;
const projectRoot = "/tmp/octant-harness-port";
const readTool: ProviderToolDefinition = {
  name: "read",
  inputSchema: { type: "object", properties: {} },
};

/**
 * A third-party-shaped driver: it supplies only an endpoint through the
 * provider-sdk port, answers from a script, and admits tools for no model
 * unless told to admit every turn.
 */
function portDriver(
  script: Array<HarnessEndpointResponse | ProviderFailure>,
  options: {
    readonly admitsEveryTurn?: boolean;
    readonly emits?: ReadonlyArray<HarnessEndpointStreamEvent>;
  } = {},
): {
  readonly driver: HarnessEndpointDriver;
  readonly requests: HarnessEndpointRequest[];
} {
  const requests: HarnessEndpointRequest[] = [];
  return {
    requests,
    driver: {
      kind: "openai-compatible",
      probe: () => Effect.die("not probed"),
      harnessEndpoint: {
        open: async () => ({
          fits: () => true,
          send: async (request, stream) => {
            requests.push(request);
            for (const event of options.emits ?? []) stream.onEvent(event);
            const next = script.shift();
            if (next === undefined) throw new Error("The script ran out of responses.");
            if ("category" in next) throw next;
            return next;
          },
          release: () => undefined,
        }),
        admitTurn: (turn) =>
          options.admitsEveryTurn === true || turn.tools.length === 0
            ? undefined
            : { category: "invalid-configuration", message: "This model's tools are unverified." },
      },
    },
  };
}

function host(
  transcripts: MemoryNativeHarnessTranscriptStore,
  endpoints = new NativeHarnessEndpointRegistry(),
  runtimeRegistry = new ProviderRuntimeRegistry(),
) {
  return {
    instanceId,
    runtimeRegistry,
    transcripts,
    harness: { endpoints, retry: { sleep: async () => undefined, random: () => 0.5 } },
    clock: () => "2026-10-26T09:00:00.000Z",
    correlationId: () => "80000000-0000-4000-8000-000000000a03",
  };
}

/** The host's record that a person ran Verify tools on the model. */
function verifiedToolsOn(model: ProviderModelId): ProviderRuntimeRegistry {
  const runtimeRegistry = new ProviderRuntimeRegistry();
  runtimeRegistry.setObservedState({
    instanceId,
    readiness: "ready",
    processState: "stopped",
    models: [
      {
        id: model,
        displayName: "Port model",
        source: "manual",
        verification: "verified",
        reasoning: "unavailable",
        inputModalities: ["text"],
        options: [],
      },
    ],
    capabilities: honestDirectEndpointCapabilities,
    observedAt: "2026-10-26T09:00:00.000Z",
  });
  runtimeRegistry.setVerifiedToolModels(instanceId, [model]);
  return runtimeRegistry;
}

function runTurn(
  connection: ProviderConnection,
  tools: ReadonlyArray<ProviderToolDefinition>,
): Effect.Effect<
  ReadonlyArray<ProviderRuntimeEvent>,
  ProviderFailure,
  import("effect").Scope.Scope
> {
  return Effect.gen(function* () {
    const events = yield* Effect.forkChild(
      Stream.runCollect(
        (yield* connection.subscribe).pipe(
          Stream.takeUntil((event) => event.kind === "completed" || event.kind === "failed"),
        ),
      ),
    );
    yield* connection.send({ sessionId, prompt: "Say hello", context: [], attachments: [], tools });
    return Array.from(yield* Fiber.join(events));
  });
}

describe("native harness endpoint port", () => {
  it("offers one transient prediction on the same model after starting and resuming a conversation", async () => {
    const { driver, requests } = portDriver([
      { text: "Done.\n```octant-follow-ups\n{}\n```", toolCalls: [] },
      { text: "Check it", toolCalls: [], usage: { inputTokens: 35, outputTokens: 3 } },
      { text: "Fixed.", toolCalls: [] },
      { category: "unavailable", message: "The prediction is unavailable." },
    ]);
    const charges: Array<TurnUsage | undefined> = [];
    const transcripts = new MemoryNativeHarnessTranscriptStore();
    const composed = runOnNativeHarness(driver, host(transcripts));
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "chat" });
          const input = {
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            nativePromptPrediction: true,
          } as const;
          const handle = yield* connection.start(input);
          const read = () =>
            Effect.promise(async () =>
              connection.predictNextMessage?.(sessionId, new AbortController().signal, (usage) =>
                charges.push(usage),
              ),
            );
          expect(yield* read()).toBeUndefined();
          yield* runTurn(connection, []);
          expect(yield* read()).toBe("Check it");
          expect(yield* read()).toBeUndefined();
          expect(transcripts.load(sessionId)?.messages).toHaveLength(2);
          yield* connection.stop(sessionId);
          if (!handle.resumeCursor) throw new Error("No resume cursor");
          yield* connection.resume({ ...input, resumeCursor: handle.resumeCursor });
          expect(yield* read()).toBeUndefined();
          yield* runTurn(connection, []);
          expect(yield* read()).toBeUndefined();
        }),
      ),
    );
    // A failed prediction is never retried. It leaves the normal answer intact.
    expect(charges).toEqual([{ inputTokens: 35, outputTokens: 3 }, undefined]);
    expect(requests).toHaveLength(4);
    expect(requests[1]).toMatchObject({ modelId, tools: [], maxOutputTokens: 96 });
    expect(requests[1]?.history).toHaveLength(1);
    expect(requests[1]?.history[0]?.text).toContain("Say hello");
    expect(requests[1]?.history[0]?.text).toContain("Done.");
    expect(requests[1]?.history[0]?.text).not.toContain("octant-follow-ups");
    expect(requests[1]?.providerWebSearch).toBeUndefined();
    expect(requests[3]?.history[0]?.text).not.toContain("Done.");
    expect(transcripts.load(sessionId)?.messages).toHaveLength(4);
    expect(JSON.stringify(transcripts.load(sessionId))).not.toContain("Check it");
  });

  it("accounts once for a canceled prediction, even when its response arrives late", async () => {
    const { driver } = portDriver([
      { text: "Done.", toolCalls: [] },
      { text: "Late.", toolCalls: [], usage: { inputTokens: 34, outputTokens: 2 } },
    ]);
    const charges: Array<TurnUsage | undefined> = [];
    const composed = runOnNativeHarness(driver, host(new MemoryNativeHarnessTranscriptStore()));
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "chat" });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            nativePromptPrediction: true,
          });
          yield* runTurn(connection, []);
          yield* Effect.promise(async () => {
            const timeout = new AbortController();
            const response = connection.predictNextMessage?.(sessionId, timeout.signal, (usage) =>
              charges.push(usage),
            );
            timeout.abort();
            expect(charges).toEqual([undefined]);
            expect(await response).toBeUndefined();
          });
        }),
      ),
    );
    expect(charges).toEqual([undefined]);
  });

  it.each([
    { executionPolicy: "approval-gated" },
    { executionPolicy: "plan", nativePromptPrediction: true },
    { executionPolicy: "approval-gated", nativePromptPrediction: true, singleUse: true },
  ] as const)("keeps the in-reply suggestion without another request for %j", async (policy) => {
    const { driver, requests } = portDriver([{ text: "Done.", toolCalls: [] }]);
    const composed = runOnNativeHarness(driver, host(new MemoryNativeHarnessTranscriptStore()));
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "chat" });
          yield* connection.start({ sessionId, modelId, ...policy });
          yield* runTurn(connection, []);
          yield* Effect.promise(async () =>
            connection.predictNextMessage?.(sessionId, new AbortController().signal),
          );
        }),
      ),
    );
    expect(requests).toHaveLength(1);
  });
  it("runs a port driver's turn on the host loop, retrying a failure that usually passes and journaling the conversation", async () => {
    const { driver, requests } = portDriver([
      { category: "unavailable", message: "The endpoint is warming up." },
      { text: "Hello.", toolCalls: [] },
    ]);
    const transcripts = new MemoryNativeHarnessTranscriptStore();
    const composed = runOnNativeHarness(driver, host(transcripts));

    expect(composed.conversationOwnership).toBe("host");
    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "chat" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          return yield* runTurn(connection, []);
        }),
      ),
    );

    expect(requests).toHaveLength(2);
    expect(events.map((event) => event.kind)).toContain("retrying");
    expect(events.at(-1)?.kind).toBe("completed");
    expect(
      transcripts.load(sessionId)?.messages.map((message) => [message.role, message.text]),
    ).toEqual([
      ["user", expect.stringContaining("Say hello")],
      ["assistant", "Hello."],
    ]);
  });

  it("reports a running process while a harness endpoint session is active and returns to stopped when it ends", async () => {
    const { driver } = portDriver([{ text: "Hello.", toolCalls: [] }]);
    const runtimeRegistry = new ProviderRuntimeRegistry();
    runtimeRegistry.setObservedState({
      instanceId,
      readiness: "ready",
      processState: "stopped",
      models: [],
      capabilities: honestDirectEndpointCapabilities,
      observedAt: "2026-10-26T09:00:00.000Z",
    });
    const composed = runOnNativeHarness(
      driver,
      host(
        new MemoryNativeHarnessTranscriptStore(),
        new NativeHarnessEndpointRegistry(),
        runtimeRegistry,
      ),
    );

    expect(runtimeRegistry.attentionReason()).toBeUndefined();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "chat" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          expect(runtimeRegistry.activeSessionCount(instanceId)).toBe(1);
          expect(runtimeRegistry.observedState(instanceId)?.processState).toBe("running");
          expect(runtimeRegistry.attentionReason()).toBeUndefined();

          yield* runTurn(connection, []);
          expect(runtimeRegistry.observedState(instanceId)?.processState).toBe("running");
          expect(runtimeRegistry.attentionReason()).toBeUndefined();

          yield* connection.stop(sessionId);
          expect(runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
          expect(runtimeRegistry.observedState(instanceId)?.processState).toBe("stopped");
          expect(runtimeRegistry.attentionReason()).toBeUndefined();
        }),
      ),
    );
  });

  it("tells the lead how full a named window is when no compaction point is set", async () => {
    const { driver, requests } = portDriver([{ text: "Hello.", toolCalls: [] }]);
    const runtimeRegistry = new ProviderRuntimeRegistry();
    runtimeRegistry.setObservedState({
      instanceId,
      readiness: "ready",
      processState: "stopped",
      models: [
        {
          id: modelId,
          displayName: "Port model",
          source: "manual",
          verification: "unverified",
          reasoning: "unavailable",
          inputModalities: ["text"],
          options: [],
          contextLimit: 200_000,
        },
      ],
      capabilities: honestDirectEndpointCapabilities,
      observedAt: "2026-10-26T09:00:00.000Z",
    });
    const transcripts = new MemoryNativeHarnessTranscriptStore();
    const composed = runOnNativeHarness(
      driver,
      host(transcripts, new NativeHarnessEndpointRegistry(), runtimeRegistry),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "chat" });
          // The window-fill rule is off: the session carries no compaction point.
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          return yield* runTurn(connection, []);
        }),
      ),
    );

    expect(requests[0]?.history.at(-1)).toEqual({
      role: "user",
      text: expect.stringMatching(
        /^\[Note from Octant, not the user: this request fills about \d+% of the model's 200K-token window\. Octant summarizes earlier turns only when a request no longer fits\.\]$/,
      ),
    });
    expect(transcripts.load(sessionId)?.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
    ]);
  });

  it("announces only the host's own retries, never a retry notice the driver streams itself", async () => {
    const { driver } = portDriver([{ text: "Hello.", toolCalls: [] }], {
      emits: [
        { kind: "retrying", attempt: 2, maxAttempts: 9, delayMs: 1, reason: "unavailable" },
        { kind: "text-delta", text: "Hello." },
      ],
    });
    const composed = runOnNativeHarness(driver, host(new MemoryNativeHarnessTranscriptStore()));

    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "chat" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          return yield* runTurn(connection, []);
        }),
      ),
    );

    expect(events.map((event) => event.kind)).not.toContain("retrying");
    expect(events.at(-1)?.kind).toBe("completed");
  });

  it("refuses a turn the driver does not admit before any request is sent or recorded", async () => {
    const { driver, requests } = portDriver([{ text: "unused", toolCalls: [] }]);
    const transcripts = new MemoryNativeHarnessTranscriptStore();
    const composed = runOnNativeHarness(
      driver,
      host(transcripts, new NativeHarnessEndpointRegistry(), verifiedToolsOn(modelId)),
    );

    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "work" });
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          return yield* runTurn(connection, [readTool]);
        }),
      ),
    );

    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("This model's tools are unverified.");
    expect(requests).toHaveLength(0);
    expect(transcripts.load(sessionId)?.messages).toEqual([]);
  });

  it.each(["chat", "work", "code"] as const)(
    "saves and reopens a tool-verified model’s inline HTML publication in %s",
    async (mode) => {
      const call = {
        toolCallId: "render-1",
        toolName: HTML_VISUAL_TOOL_NAME,
        argumentsJson: JSON.stringify({
          operation: "render",
          title: "Seatmeter",
          height: 320,
          html:
            '<label>Seats<input type="range" id="seats" value="5"></label><output id="cost"></output>' +
            '<script>const compare=()=>cost.textContent=[12*seats.value,40+5*seats.value].join(" vs ");seats.oninput=compare;compare()</script>',
        }),
      };
      const { driver, requests } = portDriver(
        [
          { text: "", toolCalls: [call] },
          { text: "Published.", toolCalls: [] },
        ],
        { admitsEveryTurn: true },
      );
      const registry = verifiedToolsOn(modelId);
      const probe = registry.observedState(instanceId);
      if (!probe) throw new Error("Expected the verified model's probe.");
      const composed = runOnNativeHarness(
        { ...driver, probe: () => Effect.succeed(probe) },
        host(
          new MemoryNativeHarnessTranscriptStore(),
          new NativeHarnessEndpointRegistry(),
          registry,
        ),
      );

      await verifySavedVisualReply(composed, instanceId, projectRoot, mode);

      expect(requests).toHaveLength(2);
      expect(requests[0]?.tools).toContainEqual(HTML_VISUAL_TOOL_DEFINITION);
      const result = requests[1]?.history.at(-1)?.toolResults?.[0];
      expect(result).toMatchObject({ toolCallId: call.toolCallId, isError: false });
      expect(JSON.parse(result?.resultJson ?? "{}")).toMatchObject({
        status: "rendered",
        title: "Seatmeter",
        height: 320,
        canvasId: expect.any(String),
      });
    },
  );

  it.each([readTool, HTML_VISUAL_TOOL_DEFINITION])(
    "refuses $name without host tool verification even when the driver admits every turn",
    async (tool) => {
      const { driver, requests } = portDriver([{ text: "unused", toolCalls: [] }], {
        admitsEveryTurn: true,
      });
      const transcripts = new MemoryNativeHarnessTranscriptStore();
      const composed = runOnNativeHarness(driver, host(transcripts));

      const exit = await Effect.runPromiseExit(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "work" });
            yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
            return yield* runTurn(connection, [tool]);
          }),
        ),
      );

      expect(Exit.isFailure(exit)).toBe(true);
      expect(JSON.stringify(exit)).toContain("App-managed tools are unsupported.");
      expect(requests).toHaveLength(0);
    },
  );

  it("registers the endpoint so another instance's lead can fall back onto it with the same retries", async () => {
    const { driver, requests } = portDriver([
      { category: "rate-limited", message: "Slow down." },
      { text: "Picked up.", toolCalls: [] },
    ]);
    const endpoints = new NativeHarnessEndpointRegistry();
    runOnNativeHarness(driver, host(new MemoryNativeHarnessTranscriptStore(), endpoints));

    const registered = endpoints.get(instanceId);
    expect(
      registered?.admitTurn(
        { sessionId, prompt: "x", context: [], attachments: [], tools: [readTool] },
        modelId,
      ),
    ).toMatchObject({
      category: "unsupported",
    });
    const session = await registered?.open(modelId);
    const response = await session?.send(
      { sessionId, modelId, system: undefined, history: [{ role: "user", text: "go" }], tools: [] },
      { signal: new AbortController().signal, onEvent: () => undefined },
    );

    expect(response?.text).toBe("Picked up.");
    expect(requests).toHaveLength(2);
  });

  it("checks the resumed turn's live search grant again when retrying the same conversation", async () => {
    const liveSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000a04");
    const { driver, requests } = portDriver(
      [
        { category: "unavailable", message: "The endpoint is warming up." },
        { text: "Searched without it.", toolCalls: [] },
      ],
      { admitsEveryTurn: true },
    );
    const webSearch: ProviderToolDefinition = {
      name: "web-search",
      inputSchema: { type: "object", properties: {} },
    };
    let grant: { readonly withdrawAfterFirstStep: boolean } | undefined = {
      withdrawAfterFirstStep: false,
    };
    const composed = runOnNativeHarness(driver, {
      ...host(new MemoryNativeHarnessTranscriptStore()),
      runtimeRegistry: verifiedToolsOn(modelId),
      harness: {
        retry: {
          // The turn's level drops below Full access while the retry waits.
          sleep: async () => {
            grant = undefined;
          },
          random: () => 0.5,
        },
        providerSearch: {
          now: (id) =>
            String(id) === String(liveSessionId)
              ? { status: "decided", grant, webSearchTool: webSearch }
              : { status: "untracked" },
          release: () => undefined,
        },
      },
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* composed.acquire({ instanceId, projectRoot, mode: "code" });
          const handle = yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          if (handle.resumeCursor === undefined) throw new Error("Expected a saved conversation.");
          yield* connection.stop(sessionId);
          yield* connection.resume({
            sessionId: liveSessionId,
            resumeCursor: handle.resumeCursor,
            executionPolicy: "plan",
          });
          const done = yield* Effect.forkChild(
            Stream.runCollect(
              (yield* connection.subscribe).pipe(
                Stream.takeUntil((event) => event.kind === "completed" || event.kind === "failed"),
              ),
            ),
          );
          yield* connection.send({
            sessionId: liveSessionId,
            prompt: "go",
            attachments: [],
            tools: [readTool],
            providerWebSearch: { withdrawAfterFirstStep: false },
          });
          expect(Array.from(yield* Fiber.join(done)).at(-1)?.kind).toBe("completed");
        }),
      ),
    );

    expect(
      requests.map((request) => ({
        sessionId: request.sessionId,
        providerWebSearch: request.providerWebSearch,
        tools: request.tools.map((tool) => tool.name),
      })),
    ).toEqual([
      { sessionId, providerWebSearch: true, tools: ["read"] },
      { sessionId, providerWebSearch: undefined, tools: ["read", "web-search"] },
    ]);
  });

  it("keeps what a port endpoint's requests teach about its model's window and the model it served", async () => {
    const { driver } = portDriver([
      {
        category: "provider-failed",
        message:
          "This model's maximum context length is 2048 tokens. However, your messages resulted in 3100 tokens.",
      },
      {
        text: "Fits now.",
        toolCalls: [],
        usage: { inputTokens: 2_000, outputTokens: 500 },
        servedModelId: "served-model-2026-10-01",
      },
    ]);
    const runtimeRegistry = new ProviderRuntimeRegistry();
    runtimeRegistry.setObservedState({
      instanceId,
      readiness: "ready",
      processState: "stopped",
      models: [
        {
          id: modelId,
          displayName: "Port model",
          source: "manual",
          verification: "unverified",
          reasoning: "unavailable",
          inputModalities: ["text"],
          options: [],
        },
      ],
      capabilities: honestDirectEndpointCapabilities,
      observedAt: "2026-10-26T09:00:00.000Z",
    });
    const remembered: unknown[] = [];
    const endpoints = new NativeHarnessEndpointRegistry();
    runOnNativeHarness(driver, {
      ...host(new MemoryNativeHarnessTranscriptStore(), endpoints, runtimeRegistry),
      harness: {
        endpoints,
        retry: { sleep: async () => undefined, random: () => 0.5 },
        contextWindows: { remember: (...lesson) => remembered.push(lesson) },
      },
    });
    const session = await endpoints.get(instanceId)?.open(modelId);
    const request: HarnessEndpointRequest = {
      sessionId,
      modelId,
      system: undefined,
      history: [{ role: "user", text: "go" }],
      tools: [],
    };
    const stream = { signal: new AbortController().signal, onEvent: () => undefined };

    await expect(session?.send(request, stream)).rejects.toMatchObject({
      category: "provider-failed",
    });
    expect(runtimeRegistry.observedState(instanceId)?.models[0]?.learnedContextWindow).toBe(2_048);

    await session?.send(request, stream);
    expect(runtimeRegistry.observedState(instanceId)?.models[0]).toMatchObject({
      learnedContextWindow: 2_500,
      servedModelId: "served-model-2026-10-01",
    });
    expect(remembered).toEqual([
      [instanceId, modelId, { learnedContextWindow: 2_048 }],
      [
        instanceId,
        modelId,
        { servedModelId: "served-model-2026-10-01", learnedContextWindow: 2_500 },
      ],
    ]);
  });

  it("answers with a port endpoint's response even when what it reports about its model cannot be kept", async () => {
    const { driver } = portDriver([
      {
        text: "Answered.",
        toolCalls: [],
        usage: { inputTokens: 2_000.5, outputTokens: 500 },
        servedModelId: "   ",
      },
      { text: "Answered again.", toolCalls: [], servedModelId: "x".repeat(300) },
      { text: "Named.", toolCalls: [], servedModelId: "  served-model-2026-10-01 " },
    ]);
    const runtimeRegistry = new ProviderRuntimeRegistry();
    runtimeRegistry.setObservedState({
      instanceId,
      readiness: "ready",
      processState: "stopped",
      models: [
        {
          id: modelId,
          displayName: "Port model",
          source: "manual",
          verification: "unverified",
          reasoning: "unavailable",
          inputModalities: ["text"],
          options: [],
          learnedContextWindow: 1_500,
        },
      ],
      capabilities: honestDirectEndpointCapabilities,
      observedAt: "2026-10-26T09:00:00.000Z",
    });
    const endpoints = new NativeHarnessEndpointRegistry();
    runOnNativeHarness(driver, {
      ...host(new MemoryNativeHarnessTranscriptStore(), endpoints, runtimeRegistry),
      harness: { endpoints, retry: { sleep: async () => undefined, random: () => 0.5 } },
    });
    const session = await endpoints.get(instanceId)?.open(modelId);
    const request: HarnessEndpointRequest = {
      sessionId,
      modelId,
      system: undefined,
      history: [{ role: "user", text: "go" }],
      tools: [],
    };
    const stream = { signal: new AbortController().signal, onEvent: () => undefined };

    await expect(session?.send(request, stream)).resolves.toMatchObject({ text: "Answered." });
    await expect(session?.send(request, stream)).resolves.toMatchObject({
      text: "Answered again.",
    });
    expect(runtimeRegistry.observedState(instanceId)?.models[0]?.servedModelId).toBeUndefined();
    await expect(session?.send(request, stream)).resolves.toMatchObject({ text: "Named." });
    expect(runtimeRegistry.observedState(instanceId)?.models[0]?.servedModelId).toBe(
      "served-model-2026-10-01",
    );
  });

  it("refuses a connection without a product mode", async () => {
    const composed = runOnNativeHarness(
      portDriver([]).driver,
      host(new MemoryNativeHarnessTranscriptStore()),
    );

    const exit = await Effect.runPromiseExit(
      Effect.scoped(composed.acquire({ instanceId, projectRoot })),
    );

    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("explicit product mode");
  });
});
