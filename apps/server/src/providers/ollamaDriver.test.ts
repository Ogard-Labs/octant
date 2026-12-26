import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type ProviderFailure,
  type ProviderModelId,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { Effect, Exit, Scope, Stream } from "effect";
import { describe, expect, it, vi } from "vitest";
import { HTML_VISUAL_TOOL_NAME } from "../canvas/htmlVisualTools";
import { seatmeterVisual, verifySavedVisualReply } from "./visualReply.test-support";
import { runOnNativeHarness } from "../harness/nativeHarnessEndpointDriver";
import { MemoryNativeHarnessTranscriptStore } from "../harness/nativeHarnessTranscriptStore";
import { makeOllamaDriver } from "./ollamaDriver";
import {
  OLLAMA_CONTEXT_WINDOW_CAP,
  OLLAMA_UNKNOWN_CONTEXT_WINDOW,
  type OllamaFetch,
} from "./ollamaEndpoint";
import { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";

const instanceId = decodeProviderInstanceId("90000000-0000-4000-8000-000000000711");
const sessionId = decodeProviderSessionId("90000000-0000-4000-8000-000000000712");
const modelId = "qwen3:latest" as ProviderModelId;
const root = "/tmp/octant-ollama";

function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function ndjson(values: readonly unknown[]) {
  return new Response(`${values.map((value) => JSON.stringify(value)).join("\n")}\n`, {
    status: 200,
    headers: { "content-type": "application/x-ndjson" },
  });
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function reply(message: Record<string, unknown>) {
  return ndjson([
    {
      model: "qwen3:latest",
      message: { role: "assistant", ...message },
      done: true,
      done_reason: "stop",
      prompt_eval_count: 3,
      eval_count: 1,
    },
  ]);
}

function driver(fetch: OllamaFetch, transcripts = new MemoryNativeHarnessTranscriptStore()) {
  const registry = new ProviderRuntimeRegistry();
  return {
    registry,
    driver: runOnNativeHarness(
      makeOllamaDriver({
        instanceId,
        configuration: { kind: "ollama-native-http", baseUrl: "http://127.0.0.1:11434" },
        runtimeRegistry: registry,
        fetch,
        clock: () => "2026-07-18T09:00:00.000Z",
      }),
      {
        instanceId,
        runtimeRegistry: registry,
        transcripts,
        clock: () => "2026-07-18T09:00:00.000Z",
        correlationId: () => "90000000-0000-4000-8000-000000000713",
      },
    ),
  };
}

async function terminal(events: Stream.Stream<ProviderRuntimeEvent, ProviderFailure>) {
  const items = await Effect.runPromise(
    Stream.runCollect(
      events.pipe(
        Stream.filter((event) => event.sessionId === sessionId),
        Stream.takeUntil((event) => ["completed", "interrupted", "failed"].includes(event.kind)),
      ),
    ),
  );
  return Array.from(items) as ProviderRuntimeEvent[];
}

/** A local service with one model that reports the given capabilities. */
function service(capabilities: readonly string[], chat: (body: unknown) => Response) {
  return vi.fn<OllamaFetch>(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/version")) return json({ version: "0.31.2" });
    if (url.endsWith("/tags")) return json({ models: [{ model: "qwen3:latest" }] });
    if (url.endsWith("/show")) return json({ capabilities });
    return chat(JSON.parse(String(init?.body)));
  });
}

describe("Ollama provider driver", () => {
  it("probes the native API without a prompt and records per-model capability truth", async () => {
    const fetch = vi.fn<OllamaFetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/version")) return json({ version: "0.31.2" });
      if (url.endsWith("/tags")) {
        return json({
          models: [{ model: "nomic-embed-text:latest" }, { model: "qwen3:latest" }],
        });
      }
      if (url.endsWith("/show")) {
        if (JSON.parse(String(init?.body)).model === "nomic-embed-text:latest") {
          return json({ capabilities: ["embedding"] });
        }
        return json({
          capabilities: ["completion", "thinking", "tools"],
          model_info: { "qwen3.context_length": 131072 },
        });
      }
      throw new Error("prompt endpoint must not be called");
    });
    const fixture = driver(fetch);
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe).toMatchObject({
      readiness: "ready",
      processState: "stopped",
      detectedVersion: "0.31.2",
      models: [{ id: modelId, reasoning: "supported", contextLimit: 32768 }],
      capabilities: {
        streaming: "unavailable",
        reasoning: "unavailable",
        usage: "unavailable",
        toolActivity: "unsupported",
        appManagedTools: "unsupported",
      },
    });
    expect(fixture.registry.observedState(instanceId)).toEqual(probe);
    expect(fetch.mock.calls.some(([input]) => String(input).endsWith("/chat"))).toBe(false);
  });

  it("keeps processState running across turns and probes during an active Ollama session", async () => {
    const fetch = service(["completion"], () => reply({ content: "ok" }));
    const fixture = driver(fetch);
    const initialProbe = await Effect.runPromise(
      Effect.scoped(fixture.driver.probe({ instanceId })),
    );
    expect(initialProbe.processState).toBe("stopped");
    expect(fixture.registry.attentionReason()).toBeUndefined();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* fixture.driver.acquire({
            instanceId,
            projectRoot: "/tmp/project",
            mode: "chat",
          });
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          expect(fixture.registry.observedState(instanceId)?.processState).toBe("running");
          expect(fixture.registry.attentionReason()).toBeUndefined();

          const collected = terminal(yield* connection.subscribe);
          yield* connection.send({ sessionId, prompt: "hi", attachments: [], tools: [] });
          expect((yield* Effect.promise(() => collected)).at(-1)?.kind).toBe("completed");

          expect(fixture.registry.observedState(instanceId)?.processState).toBe("running");
          expect(fixture.registry.attentionReason()).toBeUndefined();

          const duringSessionProbe = yield* fixture.driver.probe({ instanceId });
          expect(duringSessionProbe.processState).toBe("running");
          expect(fixture.registry.attentionReason()).toBeUndefined();

          yield* connection.stop(sessionId);
          expect(fixture.registry.observedState(instanceId)?.processState).toBe("stopped");
          expect(fixture.registry.attentionReason()).toBeUndefined();
        }),
      ),
    );
  });

  it("streams normalized events and resumes the conversation the harness journaled", async () => {
    const requestBodies: unknown[] = [];
    const fetch = vi.fn<OllamaFetch>(async (input, init) => {
      if (!String(input).endsWith("/chat")) throw new Error("unexpected probe");
      requestBodies.push(JSON.parse(String(init?.body)));
      return ndjson([
        {
          model: "qwen3:latest",
          message: { role: "assistant", thinking: "think", content: "hello" },
          done: false,
        },
        {
          model: "qwen3:latest",
          message: { role: "assistant", content: " world" },
          done: true,
          done_reason: "stop",
          prompt_eval_count: 4,
          eval_count: 2,
        },
      ]);
    });
    const transcripts = new MemoryNativeHarnessTranscriptStore();
    const fixture = driver(fetch, transcripts);
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      fixture.driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    const handle = await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    expect(handle.resumeCursor).toEqual({ driverKind: "ollama", value: sessionId });
    const first = terminal(Stream.unwrap(connection.subscribe));
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "first", attachments: [], tools: [] }),
    );
    const kinds = (await first).map((event) => event.kind);
    expect(kinds.filter((kind) => kind !== "usage")).toEqual([
      "reasoning-delta",
      "text-delta",
      "text-delta",
      "completed",
    ]);
    expect(kinds).toContain("usage");
    await Effect.runPromise(connection.stop(sessionId));
    await Effect.runPromise(Scope.close(scope, Exit.void));

    const restarted = driver(fetch, transcripts);
    const restartedScope = await Effect.runPromise(Scope.make());
    const restartedConnection = await Effect.runPromise(
      restarted.driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, restartedScope)),
    );
    if (handle.resumeCursor === undefined) throw new Error("The session returned no cursor.");
    await Effect.runPromise(
      restartedConnection.resume({
        sessionId,
        resumeCursor: handle.resumeCursor,
        executionPolicy: "plan",
      }),
    );
    const second = terminal(Stream.unwrap(restartedConnection.subscribe));
    await Effect.runPromise(
      restartedConnection.send({ sessionId, prompt: "second", attachments: [], tools: [] }),
    );
    await second;
    expect(requestBodies[1]).toMatchObject({
      messages: [
        { role: "user", content: "first" },
        { role: "assistant", content: "hello world" },
        { role: "user", content: "second" },
      ],
    });
    await Effect.runPromise(restartedConnection.stop(sessionId));
    await Effect.runPromise(Scope.close(restartedScope, Exit.void));
    expect(fixture.registry.activeSessionCount(instanceId)).toBe(0);
    expect(restarted.registry.activeSessionCount(instanceId)).toBe(0);
  });

  it("sends a turn's image attachment with that turn only", async () => {
    const requestBodies: Array<{ readonly messages: ReadonlyArray<Record<string, unknown>> }> = [];
    const fetch = service(["completion", "vision"], (body) => {
      requestBodies.push(body as (typeof requestBodies)[number]);
      return reply({ content: "seen" });
    });
    const fixture = driver(fetch);
    await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      fixture.driver
        .acquire({ instanceId, projectRoot: root, mode: "chat" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    for (const turn of [
      {
        prompt: "describe",
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "diagram.png",
            mediaType: "image/png",
            bytes: new Uint8Array([1, 2, 3]),
          },
        ],
      },
      { prompt: "again", attachments: [] },
    ]) {
      const events = terminal(Stream.unwrap(connection.subscribe));
      await Effect.runPromise(connection.send({ sessionId, ...turn, tools: [] }));
      expect((await events).at(-1)?.kind).toBe("completed");
    }
    const userMessages = (index: number) =>
      requestBodies[index]?.messages.filter(
        (message) =>
          message.role === "user" &&
          // The harness's window note rides each request; this checks the turns.
          !String(message.content).startsWith("[Note from Octant, not the user:"),
      );
    expect(userMessages(0)).toEqual([{ role: "user", content: "describe", images: ["AQID"] }]);
    expect(userMessages(1)).toEqual([
      { role: "user", content: "describe" },
      { role: "user", content: "again" },
    ]);
    await Effect.runPromise(connection.stop(sessionId));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("sends a vision turn whose photo is larger than the model's window counted as text", async () => {
    const fetch = vi.fn<OllamaFetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/version")) return json({ version: "0.31.2" });
      if (url.endsWith("/tags")) return json({ models: [{ model: "qwen3:latest" }] });
      if (url.endsWith("/show")) {
        return json({
          capabilities: ["completion", "vision"],
          model_info: { "qwen3.context_length": 131072 },
        });
      }
      JSON.parse(String(init?.body));
      return reply({ content: "seen" });
    });
    const fixture = driver(fetch);
    await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      fixture.driver
        .acquire({ instanceId, projectRoot: root, mode: "chat" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    await Effect.runPromise(
      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
    );
    const events = terminal(Stream.unwrap(connection.subscribe));
    // Ollama reads the photo as an image embedding; counting its bytes as
    // text tokens read as over a million and refused the turn.
    await Effect.runPromise(
      connection.send({
        sessionId,
        prompt: "describe",
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "photo.png",
            mediaType: "image/png",
            bytes: new Uint8Array(300_000).fill(200),
          },
        ],
        tools: [],
      }),
    );
    expect((await events).at(-1)?.kind).toBe("completed");
    await Effect.runPromise(connection.stop(sessionId));
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("measures each request against the window it asks Ollama to load", async () => {
    /**
     * One turn with a prompt of the given length against a model whose
     * `/api/show` detail is given; the window a person set, when one is.
     */
    async function turn(
      detail: Readonly<Record<string, unknown>>,
      promptLength: number,
      contextWindowOverride?: number,
    ) {
      const bodies: Array<Readonly<Record<string, unknown>>> = [];
      const fetch = vi.fn<OllamaFetch>(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/version")) return json({ version: "0.31.2" });
        if (url.endsWith("/tags")) return json({ models: [{ model: "qwen3:latest" }] });
        if (url.endsWith("/show")) return json({ capabilities: ["completion"], ...detail });
        bodies.push(JSON.parse(String(init?.body)));
        return reply({ content: "done" });
      });
      const fixture = driver(fetch);
      const probed = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
      if (contextWindowOverride !== undefined) {
        fixture.registry.setObservedState({
          ...probed,
          models: probed.models.map((model) => ({ ...model, contextWindowOverride })),
        });
        // Every turn probes first; the person's window outlives that probe.
        await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
      }
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        fixture.driver
          .acquire({ instanceId, projectRoot: root, mode: "chat" })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      await Effect.runPromise(
        connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
      );
      const events = terminal(Stream.unwrap(connection.subscribe));
      const sent = await Effect.runPromise(
        Effect.result(
          connection.send({
            sessionId,
            prompt: "x".repeat(promptLength),
            attachments: [],
            tools: [],
          }),
        ),
      );
      const outcome = sent._tag === "Failure" ? sent.failure.message : (await events).at(-1)?.kind;
      await Effect.runPromise(connection.stop(sessionId));
      await Effect.runPromise(Scope.close(scope, Exit.void));
      return { outcome, numCtx: bodies.map((body) => record(body.options)?.num_ctx) };
    }
    const trained = { model_info: { "qwen3.context_length": 131072 } };
    // About four characters a token, so these prompts sit either side of each window.
    const tokens = (count: number) => count * 4;

    // A trained 128K window is loaded and measured at the cap, not at 128K.
    expect(await turn(trained, tokens(OLLAMA_CONTEXT_WINDOW_CAP - 1024))).toEqual({
      outcome: "completed",
      numCtx: [OLLAMA_CONTEXT_WINDOW_CAP],
    });
    expect(await turn(trained, tokens(OLLAMA_CONTEXT_WINDOW_CAP + 1024))).toEqual({
      outcome: "The provider request exceeded the configured size limit.",
      numCtx: [],
    });
    // A window Ollama does not report is assumed small rather than guessed large.
    expect(await turn({}, tokens(OLLAMA_UNKNOWN_CONTEXT_WINDOW - 512))).toEqual({
      outcome: "completed",
      numCtx: [OLLAMA_UNKNOWN_CONTEXT_WINDOW],
    });
    expect(await turn({}, tokens(OLLAMA_UNKNOWN_CONTEXT_WINDOW + 512))).toEqual({
      outcome: "The provider request exceeded the configured size limit.",
      numCtx: [],
    });
    // A person's own window for the model is both the measure and the request.
    expect(await turn(trained, tokens(65536 - 1024), 65536)).toEqual({
      outcome: "completed",
      numCtx: [65536],
    });
    // Ollama loads no more than the trained window, so a larger setting is
    // held to it rather than measured against room the model never has.
    expect(await turn(trained, tokens(131072 - 1024), 262144)).toEqual({
      outcome: "completed",
      numCtx: [131072],
    });
    expect(await turn(trained, tokens(131072 + 1024), 262144)).toEqual({
      outcome: "The provider request exceeded the configured size limit.",
      numCtx: [],
    });
  });

  it("never declares usage unsupported because one response carried no counts", async () => {
    const replies = [
      { prompt_eval_count: 4, eval_count: 2 },
      // A response without counts says nothing about the next one; reading it
      // as "never reports" would leave every unreported turn of this endpoint
      // out of a spend ceiling.
      {},
    ];
    const fetch = vi.fn<OllamaFetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/version")) return json({ version: "0.31.2" });
      if (url.endsWith("/tags")) return json({ models: [{ model: "qwen3:latest" }] });
      if (url.endsWith("/show")) return json({ capabilities: ["completion"] });
      return ndjson([
        {
          model: "qwen3:latest",
          message: { role: "assistant", content: "hello" },
          done: true,
          done_reason: "stop",
          ...replies.shift(),
        },
      ]);
    });
    const fixture = driver(fetch);
    await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      fixture.driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    // One session per reply, so each turn reaches its own terminal event.
    for (const turn of [
      { id: sessionId, prompt: "counted" },
      { id: decodeProviderSessionId("90000000-0000-4000-8000-000000000714"), prompt: "uncounted" },
    ]) {
      await Effect.runPromise(
        connection.start({ sessionId: turn.id, modelId, executionPolicy: "approval-gated" }),
      );
      const events = Effect.runPromise(
        Stream.runCollect(
          Stream.unwrap(connection.subscribe).pipe(
            Stream.filter((event) => event.sessionId === turn.id),
            Stream.takeUntil((event) => event.kind === "completed" || event.kind === "failed"),
          ),
        ),
      );
      await Effect.runPromise(
        connection.send({ sessionId: turn.id, prompt: turn.prompt, attachments: [], tools: [] }),
      );
      await events;
      await Effect.runPromise(connection.stop(turn.id));
      expect(fixture.registry.observedState(instanceId)?.capabilities.usage).toBe("supported");
    }
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  it("interrupts only the owned HTTP request and rejects stale or mismatched resume", async () => {
    const fetch = vi.fn<OllamaFetch>(
      async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
        }),
    );
    const fixture = driver(fetch);
    const scope = await Effect.runPromise(Scope.make());
    const connection = await Effect.runPromise(
      fixture.driver
        .acquire({ instanceId, projectRoot: root, mode: "code" })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    const stale = await Effect.runPromise(
      Effect.result(
        connection.resume({
          sessionId,
          resumeCursor: { driverKind: "ollama", value: "unknown" },
          executionPolicy: "plan",
        }),
      ),
    );
    expect(stale).toMatchObject({ _tag: "Failure", failure: { category: "stale-resume" } });
    await Effect.runPromise(connection.start({ sessionId, modelId, executionPolicy: "plan" }));
    const collected = terminal(Stream.unwrap(connection.subscribe));
    await Effect.runPromise(
      connection.send({ sessionId, prompt: "wait", attachments: [], tools: [] }),
    );
    await Effect.runPromise(connection.interrupt(sessionId));
    expect((await collected).map((event) => event.kind)).toEqual(["interrupted"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    await Effect.runPromise(Scope.close(scope, Exit.void));
  });
});

describe("Ollama Verify tools", () => {
  it("reports a model Ollama says takes no tools as Chat only without a generating request", async () => {
    const fetch = service(["completion"], () => {
      throw new Error("a model without tools must not be sent a chat request");
    });
    const fixture = driver(fetch);
    const result = await Effect.runPromise(
      Effect.scoped(fixture.driver.verifyToolCapability!({ instanceId, modelId })),
    );
    expect(result).toEqual({ instanceId, modelId, appManagedTools: "unsupported" });
  });

  it.each(["chat", "work", "code"] as const)(
    "saves and reopens a visual from a native tool call in %s",
    async (mode) => {
      const requests: unknown[] = [];
      const fixture = driver(
        service(["completion", "tools"], (body) => {
          requests.push(body);
          return requests.length === 1
            ? reply({
                content: "",
                tool_calls: [
                  { function: { name: HTML_VISUAL_TOOL_NAME, arguments: seatmeterVisual } },
                ],
              })
            : reply({ content: "Published." });
        }),
      );
      await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
      fixture.registry.setVerifiedToolModels(instanceId, [modelId]);
      await verifySavedVisualReply(fixture.driver, instanceId, root, mode);
      expect(requests).toHaveLength(2);
      expect(requests[0]).toMatchObject({
        tools: expect.arrayContaining([
          expect.objectContaining({
            function: expect.objectContaining({ name: HTML_VISUAL_TOOL_NAME }),
          }),
        ]),
      });
      expect(requests[1]).toMatchObject({
        messages: expect.arrayContaining([
          expect.objectContaining({ role: "tool", content: expect.stringContaining("rendered") }),
        ]),
      });
    },
  );

  it("verifies a model that calls the echo tool in one request", async () => {
    const bodies: unknown[] = [];
    const fetch = service(["completion", "tools"], (body) => {
      bodies.push(body);
      return reply({
        content: "",
        tool_calls: [
          { function: { name: "octant_capability_echo", arguments: { echo: "ready" } } },
        ],
      });
    });
    const fixture = driver(fetch);
    const result = await Effect.runPromise(
      Effect.scoped(fixture.driver.verifyToolCapability!({ instanceId, modelId })),
    );
    expect(result.appManagedTools).toBe("supported");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      model: "qwen3:latest",
      tools: [{ type: "function", function: { name: "octant_capability_echo" } }],
      // Turns ask for the same window, so the check does not reload the model.
      options: { num_ctx: OLLAMA_UNKNOWN_CONTEXT_WINDOW },
    });
  });

  it("reports a model that answers in text as unsupported and keeps a verification across a probe", async () => {
    const fetch = service(["completion", "tools"], () => reply({ content: "ready" }));
    const fixture = driver(fetch);
    const result = await Effect.runPromise(
      Effect.scoped(fixture.driver.verifyToolCapability!({ instanceId, modelId })),
    );
    expect(result.appManagedTools).toBe("unsupported");

    await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    fixture.registry.setVerifiedToolModels(instanceId, [modelId]);
    await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(fixture.registry.observedState(instanceId)?.verifiedToolModelIds).toEqual([modelId]);
  });

  it("reports an unreachable service as a failure rather than as Chat only", async () => {
    const fetch = vi.fn<OllamaFetch>(async () => {
      throw new TypeError("connection refused");
    });
    const fixture = driver(fetch);
    const unreachable = await Effect.runPromise(
      Effect.result(Effect.scoped(fixture.driver.verifyToolCapability!({ instanceId, modelId }))),
    );
    expect(unreachable).toMatchObject({ _tag: "Failure", failure: { category: "unavailable" } });
  });
});
