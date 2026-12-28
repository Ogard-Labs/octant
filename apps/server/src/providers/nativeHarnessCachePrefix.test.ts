import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  NATIVE_HARNESS_TOOL_DEFINITIONS,
  type OpenAiCompatibleProviderConfiguration,
  type ProviderModelId,
  type ProviderRuntimeEvent,
  type ProviderToolDefinition,
} from "@octant/contracts";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect, Fiber, Stream } from "effect";
import { describe, expect, it, vi } from "vitest";
import { runOnNativeHarness } from "../harness/nativeHarnessEndpointDriver";
import { makeOpenAiCompatibleDriver } from "./openAiCompatibleDriver";
import { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000601");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000602");
const modelId = "manual-model" as ProviderModelId;
const encoder = new TextEncoder();
const configuration: OpenAiCompatibleProviderConfiguration = {
  kind: "openai-compatible-http",
  baseUrl: "https://provider.example/v1",
  authentication: "bearer",
  protocol: "chat-completions",
  manualModelIds: [modelId],
};

function chatChunk(delta: Record<string, unknown>, finishReason: string | null = null) {
  return {
    id: "chatcmpl_private",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta, finish_reason: finishReason, logprobs: null }],
    usage: null,
  };
}

function folderlessStream(text: string): Response {
  const chunks = [
    chatChunk({ role: "assistant", content: text }),
    chatChunk({}, "stop"),
    {
      id: "chatcmpl_private",
      object: "chat.completion.chunk",
      choices: [],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    },
    "[DONE]",
  ];
  const body = chunks
    .map((value) => `data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`)
    .join("");
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(body));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

/**
 * The cache-stable assembly contract, checked at the wire: the second turn of
 * a session must send the first turn's request as a byte-identical prefix —
 * same tool definitions in the same order, same history — so a provider's
 * prefix cache serves everything before the new message. A single reordered
 * key would silently re-bill the whole prefix on every turn.
 */
describe("native harness request prefix stability", () => {
  it("keeps the short prediction and its tool-free context outside the next request prefix", async () => {
    const bodies: string[] = [];
    await runTurns(
      harnessDriver(bodies),
      ["first", "next"],
      [...NATIVE_HARNESS_TOOL_DEFINITIONS],
      true,
    );
    expect(bodies).toHaveLength(3);
    const prediction = JSON.parse(bodies[1] ?? "{}");
    expect(prediction).toMatchObject({ model: modelId, max_completion_tokens: 96 });
    expect(prediction.tools).toBeUndefined();
    expect(bodies[1]).not.toContain("Stable harness instructions.");
    expect(bodies[1]).toContain("first answer");
    expect(bodies[2]).not.toContain("second answer");
    expect(bodies[2]).not.toContain("max_completion_tokens");
  });
  it("sends the first turn's tools and history unchanged at the front of the second turn", async () => {
    const bodies: string[] = [];
    await runTurns(
      harnessDriver(bodies),
      ["first", "second"],
      [...NATIVE_HARNESS_TOOL_DEFINITIONS],
    );
    expect(bodies).toHaveLength(2);
    const first = JSON.parse(bodies[0]!) as { messages: unknown[]; tools: unknown[] };
    const second = JSON.parse(bodies[1]!) as { messages: unknown[]; tools: unknown[] };
    expect(JSON.stringify(second.tools)).toBe(JSON.stringify(first.tools));
    expect(JSON.stringify(second.messages.slice(0, first.messages.length))).toBe(
      JSON.stringify(first.messages),
    );
    expect(second.messages.length).toBe(first.messages.length + 2);
  });

  it("sends the tool definitions in one name order however the turn composed them", async () => {
    const forward: string[] = [];
    const reversed: string[] = [];
    await runTurns(harnessDriver(forward), ["hello"], [...NATIVE_HARNESS_TOOL_DEFINITIONS]);
    await runTurns(
      harnessDriver(reversed),
      ["hello"],
      [...NATIVE_HARNESS_TOOL_DEFINITIONS].reverse(),
    );

    const forwardTools = (JSON.parse(forward[0]!) as { tools: EncodedTool[] }).tools;
    const reversedTools = (JSON.parse(reversed[0]!) as { tools: EncodedTool[] }).tools;
    expect(reversedTools).toEqual(forwardTools);
    const names = forwardTools.map((tool) => tool.function.name);
    expect(names).toEqual([...names].sort());
  });
});

interface EncodedTool {
  readonly function: { readonly name: string };
}

function harnessDriver(bodies: string[]): ProviderDriver {
  const runtimeRegistry = new ProviderRuntimeRegistry();
  runtimeRegistry.setObservedState({
    instanceId,
    readiness: "ready",
    processState: "stopped",
    models: [
      {
        id: modelId,
        displayName: "manual",
        source: "manual",
        verification: "unverified",
        reasoning: "unavailable",
        inputModalities: ["text"],
        options: [],
      },
    ],
    capabilities: {
      streaming: "supported",
      resume: "unsupported",
      interruption: "supported",
      approvals: "unsupported",
      userQuestions: "unsupported",
      reasoning: "unavailable",
      usage: "supported",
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
    observedAt: "2026-09-05T12:00:00.000Z",
  } as never);
  runtimeRegistry.setVerifiedToolModels(instanceId, [modelId]);
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/models")) return new Response(null, { status: 404 });
    bodies.push(String(init?.body));
    return folderlessStream(bodies.length === 1 ? "first answer" : "second answer");
  });
  return runOnNativeHarness(
    makeOpenAiCompatibleDriver({
      instanceId,
      configuration,
      credentialResolver: { has: async () => true, resolve: async () => "private-key" },
      fetch: fetch as never,
      runtimeRegistry,
      clock: () => "2026-09-05T12:00:00.000Z",
    }),
    {
      instanceId,
      runtimeRegistry,
      clock: () => "2026-09-05T12:00:00.000Z",
      correlationId: () => "80000000-0000-4000-8000-000000000603",
    },
  );
}

async function runTurns(
  driver: ProviderDriver,
  prompts: readonly string[],
  tools: readonly ProviderToolDefinition[],
  predictFirst = false,
): Promise<void> {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* driver.acquire({
          instanceId,
          projectRoot: "/tmp/project",
          mode: "chat",
        });
        yield* connection.start({
          sessionId,
          modelId,
          executionPolicy: "approval-gated",
          ...(predictFirst ? { nativePromptPrediction: true as const } : {}),
        });
        for (const prompt of prompts) {
          const events = yield* Effect.forkChild(
            Stream.runCollect(
              (yield* connection.subscribe).pipe(
                Stream.filter((event: ProviderRuntimeEvent) => event.sessionId === sessionId),
                Stream.takeUntil((event) => event.kind === "completed" || event.kind === "failed"),
              ),
            ),
          );
          yield* connection.send({
            sessionId,
            prompt,
            context: [{ kind: "instructions" as const, text: "Stable harness instructions." }],
            attachments: [],
            tools,
          });
          const collected = Array.from(yield* Fiber.join(events));
          const last = collected.at(-1);
          if (last?.kind !== "completed") throw new Error(`terminal: ${JSON.stringify(last)}`);
          if (predictFirst && prompt === prompts[0]) {
            yield* Effect.promise(async () =>
              connection.predictNextMessage?.(sessionId, new AbortController().signal),
            );
          }
        }
        yield* connection.stop(sessionId);
      }),
    ),
  );
}
