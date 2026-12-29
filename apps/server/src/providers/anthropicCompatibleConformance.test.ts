import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  decodeProviderToolDefinition,
  type AnthropicCompatibleProtocol,
  type ProviderModelId,
  type ProviderRuntimeEvent,
  type ProviderToolDefinition,
} from "@octant/contracts";
import { runProviderConformance } from "@octant/provider-sdk/conformance";
import { runProviderThreadConformance } from "@octant/provider-sdk/thread-conformance";
import { runHarnessEndpointConformance } from "@octant/provider-sdk/harness-endpoint-conformance";
import { Effect, Fiber, Stream } from "effect";
import { describe, expect, it } from "vitest";
import type { AnthropicCompatibleFetch } from "./anthropicCompatibleEndpoint";
import { runOnNativeHarness } from "../harness/nativeHarnessEndpointDriver";
import { makeAnthropicCompatibleDriver } from "./anthropicCompatibleDriver";
import {
  recordProviderThreadConformanceEvidence,
  recordProviderConformanceEvidence,
} from "./folderlessProviderMatrixEvidence.test-support";
import { capabilityEchoToolDefinition } from "./openAiToolEncoding";
import { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000611");
const interruptedSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000612");
const successfulSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000614");
const modelId = "fixture-model" as ProviderModelId;

describe("Anthropic-compatible provider conformance", () => {
  it.each([
    {
      name: "Messages streaming",
      protocol: "messages" as const,
      expectedStreaming: "supported" as const,
      fixture: messagesStreamingFixture,
    },
    {
      name: "Auto protocol streaming",
      protocol: "auto" as const,
      expectedStreaming: "supported" as const,
      fixture: messagesStreamingFixture,
    },
  ])("passes successful, cancellation, and cleanup conformance for $name", async (profile) => {
    const runtimeRegistry = new ProviderRuntimeRegistry();
    let released = false;
    const fetch = profile.fixture();
    const driver = runOnNativeHarness(
      makeAnthropicCompatibleDriver({
        instanceId,
        configuration: configuration(profile.protocol),
        runtimeRegistry,
        credentialResolver: { has: async () => true, resolve: async () => "fixture-secret" },
        fetch,
        clock: () => "2026-07-15T12:00:00.000Z",
      }),
      {
        instanceId,
        runtimeRegistry,
        onConnectionReleased: () => {
          released = true;
        },
        clock: () => "2026-07-15T12:00:00.000Z",
        correlationId: () => "80000000-0000-4000-8000-000000000613",
      },
    );

    const evidence = await runProviderConformance({
      driver,
      probeInput: { instanceId },
      acquireInput: { instanceId, projectRoot: "/tmp/octant-anthropic-conformance", mode: "chat" },
      successfulTurn: {
        sessionStart: {
          sessionId: successfulSessionId,
          modelId,
          executionPolicy: "approval-gated",
        },
        turn: {
          sessionId: successfulSessionId,
          prompt: "successful fixture prompt",
          attachments: [],
          tools: [],
        },
        expectedEventKinds: ["text-delta", "usage", "completed"],
        expectedStreaming: profile.expectedStreaming,
        observed: () => runtimeRegistry.observedState(instanceId),
      },
      sessionStart: {
        sessionId: interruptedSessionId,
        modelId,
        executionPolicy: "approval-gated",
      },
      turn: {
        sessionId: interruptedSessionId,
        prompt: "interrupt fixture prompt",
        attachments: [],
        tools: [],
      },
      resume: {
        sessionId: interruptedSessionId,
        resumeCursor: { driverKind: "anthropic-compatible", value: interruptedSessionId },
        executionPolicy: "approval-gated",
      },
      staleResume: {
        sessionId: interruptedSessionId,
        resumeCursor: { driverKind: "anthropic-compatible", value: "stale" },
        executionPolicy: "approval-gated",
      },
      unknownApproval: { sessionId: interruptedSessionId, requestId: "unknown", approved: false },
      unknownUserInput: {
        sessionId: interruptedSessionId,
        requestId: "unknown",
        answer: "none",
      },
      expectedEventKinds: ["interrupted"],
      expectedFailureCategories: {
        staleResume: "stale-resume",
        unknownApproval: "unsupported",
        unknownUserInput: "unsupported",
      },
      isReleased: () => released,
    });
    const chatEvidence = await runProviderThreadConformance({
      driver,
      probeInput: { instanceId },
      acquireInput: { instanceId, projectRoot: "/tmp/octant-anthropic-conformance", mode: "chat" },
      sessionStart: { sessionId: successfulSessionId, modelId, executionPolicy: "approval-gated" },
      turn: {
        sessionId: successfulSessionId,
        prompt: "hello",
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "diagram.png",
            mediaType: "image/png",
            bytes: new Uint8Array([1, 2, 3]),
          },
        ],
        tools: [],
      },
      isReleased: () => released,
    });
    recordProviderConformanceEvidence("anthropic-compatible", evidence);
    recordProviderThreadConformanceEvidence("anthropic-compatible", chatEvidence);

    expect(evidence).toMatchObject({
      capabilityHonest: true,
      usageCapabilityHonest: true,
      researchCapabilityHonest: true,
      citationsCapabilityHonest: true,
      streamedInOrder: true,
      interrupted: true,
      released: true,
    });
    expect(runtimeRegistry.activeSessionCount(instanceId)).toBe(0);
    expect(chatEvidence).toMatchObject({ nativeAttachmentHonest: true, released: true });
  });

  it("reports the quota buckets a Messages response disclosed in its headers", async () => {
    const runtimeRegistry = new ProviderRuntimeRegistry();
    const driver = runOnNativeHarness(
      makeAnthropicCompatibleDriver({
        instanceId,
        configuration: configuration("messages"),
        runtimeRegistry,
        credentialResolver: { has: async () => true, resolve: async () => "fixture-secret" },
        fetch: async (url) =>
          String(url).endsWith("/models")
            ? models()
            : new Response(messagesStream("messages answer").body, {
                headers: {
                  "content-type": "text/event-stream",
                  "anthropic-ratelimit-requests-limit": "50",
                  "anthropic-ratelimit-requests-remaining": "49",
                  "anthropic-ratelimit-requests-reset": "2026-07-15T12:01:00Z",
                  "anthropic-ratelimit-tokens-limit": "40000",
                  "anthropic-ratelimit-tokens-remaining": "39000",
                },
              }),
        clock: () => "2026-07-15T12:00:00.000Z",
      }),
      {
        instanceId,
        runtimeRegistry,
        clock: () => "2026-07-15T12:00:00.000Z",
        correlationId: () => "80000000-0000-4000-8000-000000000613",
      },
    );

    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({
            instanceId,
            projectRoot: "/tmp/octant-anthropic-conformance",
            mode: "chat",
          });
          yield* connection.start({
            sessionId: successfulSessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          const collected = yield* Effect.forkChild(
            Stream.runCollect(
              (yield* connection.subscribe).pipe(
                Stream.takeUntil((event: ProviderRuntimeEvent) => event.kind === "completed"),
              ),
            ),
          );
          yield* connection.send({
            sessionId: successfulSessionId,
            prompt: "limits",
            attachments: [],
            tools: [],
          });
          return Array.from(yield* Fiber.join(collected));
        }),
      ),
    );

    expect(events.map((event) => event.kind)).toEqual([
      "text-delta",
      "usage",
      "rate-limit-bucket",
      "rate-limit-bucket",
      "completed",
    ]);
    expect(events[2]).toMatchObject({
      bucket: "requests",
      limit: 50,
      remaining: 49,
      resetsAt: "2026-07-15T12:01:00.000Z",
    });
    expect(events[3]).toMatchObject({ bucket: "tokens", limit: 40_000, remaining: 39_000 });
  });

  it("carries the cache buckets of a Messages response onto the runtime usage event", async () => {
    const runtimeRegistry = new ProviderRuntimeRegistry();
    const driver = runOnNativeHarness(
      makeAnthropicCompatibleDriver({
        instanceId,
        configuration: configuration("messages"),
        runtimeRegistry,
        credentialResolver: { has: async () => true, resolve: async () => "fixture-secret" },
        fetch: async (url) =>
          String(url).endsWith("/models")
            ? models()
            : messagesStream("cached answer", {
                input_tokens: 12,
                output_tokens: 0,
                cache_read_input_tokens: 800,
                cache_creation_input_tokens: 150,
              }),
        clock: () => "2026-07-15T12:00:00.000Z",
      }),
      {
        instanceId,
        runtimeRegistry,
        clock: () => "2026-07-15T12:00:00.000Z",
        correlationId: () => "80000000-0000-4000-8000-000000000613",
      },
    );

    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({
            instanceId,
            projectRoot: "/tmp/octant-anthropic-conformance",
            mode: "chat",
          });
          yield* connection.start({
            sessionId: successfulSessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          const collected = yield* Effect.forkChild(
            Stream.runCollect(
              (yield* connection.subscribe).pipe(
                Stream.takeUntil((event: ProviderRuntimeEvent) => event.kind === "completed"),
              ),
            ),
          );
          yield* connection.send({
            sessionId: successfulSessionId,
            prompt: "cache",
            attachments: [],
            tools: [],
          });
          return Array.from(yield* Fiber.join(collected));
        }),
      ),
    );

    const usage = events.find((event) => event.kind === "usage");
    expect(usage).toMatchObject({
      inputTokens: 962,
      outputTokens: 2,
      cacheReadInputTokens: 800,
      cacheWriteInputTokens: 150,
    });
    expect(usage).not.toHaveProperty("reasoningTokens");
  });

  it("verifies tool use on demand with one forced tool request", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const runtimeRegistry = new ProviderRuntimeRegistry();
    const driver = makeAnthropicCompatibleDriver({
      instanceId,
      configuration: configuration("messages"),
      runtimeRegistry,
      credentialResolver: { has: async () => true, resolve: async () => "fixture-secret" },
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return toolUseStream();
      },
      clock: () => "2026-07-15T12:00:00.000Z",
    });

    const result = await Effect.runPromise(
      Effect.scoped(driver.verifyToolCapability!({ instanceId, modelId })),
    );

    expect(result).toMatchObject({ modelId, appManagedTools: "supported" });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ tool_choice: { type: "any" } });
  });

  it("reports a model that answers in text as unsupported and keeps a verification across a probe", async () => {
    const registry = new ProviderRuntimeRegistry();
    const driver = makeAnthropicCompatibleDriver({
      instanceId,
      configuration: configuration("messages"),
      runtimeRegistry: registry,
      credentialResolver: { has: async () => true, resolve: async () => "fixture-secret" },
      fetch: async (url) =>
        String(url).endsWith("/models") ? models() : messagesStream("plain text"),
      clock: () => "2026-07-15T12:00:00.000Z",
    });

    const result = await Effect.runPromise(
      Effect.scoped(driver.verifyToolCapability!({ instanceId, modelId })),
    );
    expect(result.appManagedTools).toBe("unsupported");

    await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    registry.setVerifiedToolModels(instanceId, [modelId]);
    await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(registry.observedState(instanceId)?.verifiedToolModelIds).toEqual([modelId]);
  });

  it("keeps processState running during active sessions and preserves directoryBinding across turns", async () => {
    const runtimeRegistry = new ProviderRuntimeRegistry();
    const directoryBinding = {
      issuer: "https://idp.example.test/oauth2",
      clientId: "octant-gateway-client",
      endpointOrigin: "https://anthropic.example",
    };
    const driver = runOnNativeHarness(
      makeAnthropicCompatibleDriver({
        instanceId,
        configuration: configuration("messages"),
        runtimeRegistry,
        credentialResolver: { has: async () => true, resolve: async () => "fixture-secret" },
        fetch: async (url) =>
          String(url).endsWith("/models") ? models() : messagesStream("answer"),
        clock: () => "2026-07-15T12:00:00.000Z",
      }),
      { instanceId, runtimeRegistry, clock: () => "2026-07-15T12:00:00.000Z" },
    );

    const probed = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    runtimeRegistry.setObservedState({ ...probed, directoryBinding });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({
            instanceId,
            projectRoot: "/tmp/octant-anthropic-conformance",
            mode: "chat",
          });
          yield* connection.start({
            sessionId: successfulSessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          expect(runtimeRegistry.observedState(instanceId)?.processState).toBe("running");
          expect(runtimeRegistry.attentionReason()).toBeUndefined();

          const events = yield* Effect.forkChild(
            Stream.runCollect(
              (yield* connection.subscribe).pipe(
                Stream.filter((event) => event.sessionId === successfulSessionId),
                Stream.takeUntil((event) => event.kind === "completed" || event.kind === "failed"),
              ),
            ),
          );
          yield* connection.send({
            sessionId: successfulSessionId,
            prompt: "hi",
            attachments: [],
            tools: [],
          });
          expect(Array.from(yield* Fiber.join(events)).at(-1)?.kind).toBe("completed");

          expect(runtimeRegistry.observedState(instanceId)?.processState).toBe("running");
          expect(runtimeRegistry.attentionReason()).toBeUndefined();
          expect(runtimeRegistry.observedState(instanceId)?.directoryBinding).toEqual(
            directoryBinding,
          );

          yield* connection.stop(successfulSessionId);
          expect(runtimeRegistry.observedState(instanceId)?.processState).toBe("stopped");
          expect(runtimeRegistry.observedState(instanceId)?.directoryBinding).toEqual(
            directoryBinding,
          );
        }),
      ),
    );
  });
});

describe("Anthropic-compatible harness endpoint conformance", () => {
  it("keeps the provider-sdk harness endpoint promises the host's loop relies on", async () => {
    const endpoint = makeAnthropicCompatibleDriver({
      instanceId,
      configuration: configuration("messages"),
      runtimeRegistry: new ProviderRuntimeRegistry(),
      credentialResolver: { has: async () => true, resolve: async () => "fixture-secret" },
      fetch: async (_url, init) =>
        init?.signal?.aborted === true
          ? Promise.reject(new DOMException("The request was aborted.", "AbortError"))
          : messagesStream("messages answer"),
    }).harnessEndpoint;

    await expect(
      runHarnessEndpointConformance({
        endpoint,
        modelId,
        request: {
          sessionId: successfulSessionId,
          modelId,
          system: undefined,
          history: [{ role: "user", text: "successful fixture prompt" }],
          tools: [],
        },
        unverifiedToolTurn: {
          sessionId: successfulSessionId,
          prompt: "Read the file",
          attachments: [],
          tools: [
            decodeProviderToolDefinition({
              name: "read_file",
              inputSchema: { type: "object", properties: {} },
            }),
          ],
        },
      }),
    ).resolves.toMatchObject({ cancelledRequestInterrupted: true, releasedSessionRefused: true });
  });
});

describe("Anthropic-compatible per-model tool verification", () => {
  const octantTool = decodeProviderToolDefinition({
    name: "octant_agents",
    inputSchema: { type: "object", properties: {} },
  });
  const siblingModelId = "sibling-model" as ProviderModelId;

  function makeDriver(turn: () => Response) {
    const runtimeRegistry = new ProviderRuntimeRegistry();
    const driver = runOnNativeHarness(
      makeAnthropicCompatibleDriver({
        instanceId,
        configuration: configuration("messages"),
        runtimeRegistry,
        credentialResolver: { has: async () => true, resolve: async () => "fixture-secret" },
        fetch: async (url) =>
          String(url).endsWith("/models")
            ? Response.json({ data: [{ id: modelId }, { id: siblingModelId }] })
            : turn(),
        clock: () => "2026-07-15T12:00:00.000Z",
      }),
      {
        instanceId,
        runtimeRegistry,
        clock: () => "2026-07-15T12:00:00.000Z",
      },
    );
    return { driver, runtimeRegistry };
  }

  function verify(runtimeRegistry: ProviderRuntimeRegistry, verified: ProviderModelId) {
    const observed = runtimeRegistry.observedState(instanceId);
    if (observed === undefined) throw new Error("The driver was not probed.");
    runtimeRegistry.setVerifiedToolModels(instanceId, [verified]);
  }

  async function sendWithTools(
    driver: ReturnType<typeof makeDriver>["driver"],
    model: ProviderModelId,
    tools: ReadonlyArray<ProviderToolDefinition>,
  ) {
    return Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({
            instanceId,
            projectRoot: "/tmp/octant-anthropic-conformance",
            mode: "chat",
          });
          yield* connection.start({
            sessionId: successfulSessionId,
            modelId: model,
            executionPolicy: "approval-gated",
          });
          const outcome = yield* Effect.result(
            connection.send({
              sessionId: successfulSessionId,
              prompt: "list agents",
              attachments: [],
              tools,
            }),
          );
          yield* connection.stop(successfulSessionId);
          return outcome;
        }),
      ),
    );
  }

  it("refuses Octant tools for an unverified model and sends them for a verified one on the same endpoint", async () => {
    const { driver, runtimeRegistry } = makeDriver(() => messagesStream("ok"));
    await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));

    expect((await sendWithTools(driver, modelId, [octantTool]))._tag).toBe("Failure");
    // A routine probe reports tools unsupported and runs no generating request.
    expect(runtimeRegistry.observedState(instanceId)?.capabilities.appManagedTools).toBe(
      "unsupported",
    );
    // Verify tools sends its capability echo outside any session, so a
    // session offers an unverified model not even the echo.
    expect((await sendWithTools(driver, modelId, [capabilityEchoToolDefinition()]))._tag).toBe(
      "Failure",
    );

    verify(runtimeRegistry, modelId);

    expect((await sendWithTools(driver, modelId, [octantTool]))._tag).toBe("Success");
    expect((await sendWithTools(driver, siblingModelId, [octantTool]))._tag).toBe("Failure");
  });

  it("keeps Octant tools to the verified model after it calls a tool in a real turn", async () => {
    const { driver, runtimeRegistry } = makeDriver(() => toolUseStream("octant_agents", "{}"));
    await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    verify(runtimeRegistry, modelId);

    const events = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* driver.acquire({
            instanceId,
            projectRoot: "/tmp/octant-anthropic-conformance",
            mode: "chat",
          });
          yield* connection.start({
            sessionId: successfulSessionId,
            modelId,
            executionPolicy: "approval-gated",
          });
          const collected = yield* Effect.forkChild(
            Stream.runCollect(
              (yield* connection.subscribe).pipe(
                Stream.takeUntil((event: ProviderRuntimeEvent) => event.kind === "tool-request"),
              ),
            ),
          );
          yield* connection.send({
            sessionId: successfulSessionId,
            prompt: "list agents",
            attachments: [],
            tools: [octantTool],
          });
          const seen = Array.from(yield* Fiber.join(collected));
          yield* connection.stop(successfulSessionId);
          return seen;
        }),
      ),
    );

    expect(events.at(-1)).toMatchObject({ kind: "tool-request", toolName: "octant_agents" });
    expect(runtimeRegistry.observedState(instanceId)?.capabilities.appManagedTools).toBe(
      "unsupported",
    );
    expect((await sendWithTools(driver, siblingModelId, [octantTool]))._tag).toBe("Failure");
    await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect((await sendWithTools(driver, siblingModelId, [octantTool]))._tag).toBe("Failure");
    expect((await sendWithTools(driver, modelId, [octantTool]))._tag).toBe("Success");
  });
});

function toolUseStream(
  toolName = "octant_capability_echo",
  inputJson = '{"echo":"ready"}',
): Response {
  const events = [
    {
      type: "message_start",
      message: {
        id: "msg_fixture",
        type: "message",
        role: "assistant",
        content: [],
        model: "fixture-model",
        stop_reason: null,
        usage: { input_tokens: 2, output_tokens: 0 },
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "toolu_1", name: toolName, input: {} },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: inputJson },
    },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 2 } },
    { type: "message_stop" },
  ];
  return new Response(
    events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

function configuration(protocol: AnthropicCompatibleProtocol) {
  return {
    kind: "anthropic-compatible-http" as const,
    baseUrl: "https://fixture.example/v1",
    authentication: "api-key" as const,
    protocol,
    protocolVersion: "2023-06-01",
    manualModelIds: [modelId],
  };
}

function messagesStreamingFixture(): AnthropicCompatibleFetch {
  let completed = false;
  return async (url, init) => {
    if (String(url).endsWith("/models")) return models();
    if (!completed) {
      completed = true;
      return messagesStream("messages answer");
    }
    return hangingResponse(init?.signal ?? undefined);
  };
}

function models() {
  return Response.json({ data: [{ id: modelId }] });
}

function hangingResponse(signal?: AbortSignal): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        signal?.addEventListener("abort", () => controller.error(new Error("private abort")));
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

function messagesStream(
  text: string,
  openingUsage: Record<string, unknown> = { input_tokens: 2, output_tokens: 0 },
): Response {
  const events = [
    {
      type: "message_start",
      message: {
        id: "msg_fixture",
        type: "message",
        role: "assistant",
        content: [],
        model: "fixture-model",
        stop_reason: null,
        usage: openingUsage,
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text },
    },
    {
      type: "content_block_stop",
      index: 0,
    },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn" },
      usage: { output_tokens: 2 },
    },
    {
      type: "message_stop",
    },
  ];
  return new Response(
    events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}
