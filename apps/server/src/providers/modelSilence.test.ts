import type { ProviderModelId } from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeAnthropicCompatibleEndpoint,
  probeAnthropicModels,
  requestAnthropicGeneration,
} from "./anthropicCompatibleEndpoint";
import { DEFAULT_BEDROCK_CONVERSE_LIMITS, sendBedrockConverse } from "./bedrockConverse";
import { encodeConverseEvents } from "./bedrockConverse.test-support";
import {
  makeOpenAiCompatibleEndpoint,
  probeModels,
  requestGeneration,
} from "./openAiCompatibleEndpoint";

const SILENCE_MS = 120_000;
const text = (value: string) => new TextEncoder().encode(value);

/** A response that sends each chunk `everyMs` after the last, then ends or stays open. */
function streaming(
  chunks: ReadonlyArray<Uint8Array<ArrayBuffer>>,
  everyMs: number,
  ends: boolean,
): Response {
  const waiting = [...chunks];
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = waiting.shift();
        if (next === undefined) {
          if (ends) controller.close();
          return ends ? undefined : new Promise<void>(() => undefined);
        }
        await new Promise((resolve) => setTimeout(resolve, everyMs));
        controller.enqueue(next);
      },
    }),
  );
}

type Answer = () => Response | Promise<Response>;

interface Kind {
  readonly name: string;
  readonly silent: string;
  /** What a proxy or the service sends only to say it is still there, then the answer itself. */
  readonly keepAliveThenAnswer: ReadonlyArray<Uint8Array<ArrayBuffer>>;
  readonly ask: (answer: Answer, modelSilenceMs?: () => number) => Promise<string>;
}

const manualModelIds = ["model" as ProviderModelId];
const bedrockAnswer = encodeConverseEvents([
  { type: "event", name: "messageStart", payload: { role: "assistant" } },
  {
    type: "event",
    name: "contentBlockDelta",
    payload: { contentBlockIndex: 0, delta: { text: "answer" } },
  },
  { type: "event", name: "contentBlockStop", payload: { contentBlockIndex: 0 } },
  { type: "event", name: "messageStop", payload: { stopReason: "end_turn" } },
]);

const kinds: ReadonlyArray<Kind> = [
  {
    name: "OpenAI-compatible",
    silent: "The provider response stream timed out.",
    keepAliveThenAnswer: [text(": keep-alive\n\n"), text(": "), text("\n\n"), text("answer")],
    ask: async (answer, modelSilenceMs) => {
      const endpoint = makeOpenAiCompatibleEndpoint({
        instanceId: "instance",
        configuration: {
          kind: "openai-compatible-http",
          baseUrl: "http://127.0.0.1:8080/v1",
          authentication: "none",
          protocol: "chat-completions",
          manualModelIds,
        },
        modelSilenceMs,
        fetch: async () => answer(),
      });
      return (await requestGeneration(endpoint, { path: "chat/completions", body: {} })).text();
    },
  },
  {
    name: "Anthropic-compatible",
    silent: "The provider response stream timed out.",
    keepAliveThenAnswer: [text("event: ping\n"), text(":\n\n"), text("\n"), text("answer")],
    ask: async (answer, modelSilenceMs) => {
      const endpoint = makeAnthropicCompatibleEndpoint({
        instanceId: "instance",
        configuration: {
          kind: "anthropic-compatible-http",
          baseUrl: "http://127.0.0.1:8080/v1",
          authentication: "none",
          protocol: "messages",
          protocolVersion: "2023-06-01",
          manualModelIds,
        },
        modelSilenceMs,
        fetch: async () => answer(),
      });
      return (await requestAnthropicGeneration(endpoint, { path: "messages", body: {} })).text();
    },
  },
  {
    name: "Amazon Bedrock",
    silent: "The provider stream stopped responding.",
    // Bedrock has no comment lines: any part of a message is a sign of life.
    keepAliveThenAnswer: [
      bedrockAnswer.slice(0, 3),
      bedrockAnswer.slice(3, 20),
      bedrockAnswer.slice(20),
    ],
    ask: async (answer, modelSilenceMs) =>
      (
        await sendBedrockConverse({
          endpoint: {
            host: "bedrock-runtime.us-west-2.amazonaws.com",
            limits: DEFAULT_BEDROCK_CONVERSE_LIMITS,
            modelSilenceMs,
            fetch: (_input, init) =>
              Promise.race([
                Promise.resolve(answer()),
                new Promise<never>((_resolve, reject) =>
                  init.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
                ),
              ]),
            authorize: (_request, send) => send({}),
          },
          request: {
            modelId: "model",
            system: undefined,
            history: [{ role: "user", text: "Hello" }],
            tools: [],
          },
          signal: new AbortController().signal,
          onEvent: () => undefined,
        })
      ).text,
  },
];

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe.each(kinds)("how long a silent $name model is waited for", (kind) => {
  it("waits for a first byte as long as the person set, and no longer", async () => {
    const thinks = async () => {
      await new Promise((resolve) => setTimeout(resolve, 200_000));
      return streaming(kind.keepAliveThenAnswer, 1_000, true);
    };
    const patient = kind.ask(thinks, () => 300_000);
    patient.catch(() => undefined);
    const impatient = kind.ask(thinks, () => 60_000).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(59_000);
    let gaveUp = false;
    void impatient.then(() => (gaveUp = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(gaveUp).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(impatient).resolves.toEqual({
      category: "unavailable",
      message: "The provider request timed out.",
    });

    await vi.advanceTimersByTimeAsync(200_000);
    await expect(patient).resolves.toContain("answer");
  });

  it("finishes an answer that lasts longer than the limit in all, kept alive by any byte", async () => {
    const everyMs = SILENCE_MS - 1_000;
    const answer = kind.ask(() => streaming(kind.keepAliveThenAnswer, everyMs, true));
    answer.catch(() => undefined);

    await vi.advanceTimersByTimeAsync(kind.keepAliveThenAnswer.length * everyMs);

    await expect(answer).resolves.toContain("answer");
  });

  it("gives the model up once it sends nothing for the whole limit", async () => {
    const answer = kind.ask(() => streaming(kind.keepAliveThenAnswer.slice(0, 1), 1_000, false));
    const outcome = answer.catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(1_000 + SILENCE_MS);

    await expect(outcome).resolves.toEqual({ category: "unavailable", message: kind.silent });
  });

  it("takes the person's limit as each request starts, and leaves one on its way alone", async () => {
    let silence = 300_000;
    const slow = () => streaming(kind.keepAliveThenAnswer, 200_000, true);
    const patient = kind.ask(slow, () => silence);
    patient.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    silence = 30_000;
    const impatient = kind.ask(slow, () => silence).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(kind.keepAliveThenAnswer.length * 200_000);

    await expect(patient).resolves.toContain("answer");
    await expect(impatient).resolves.toMatchObject({ category: "unavailable" });
  });
});

describe("what waits no longer however patient the person is with a model", () => {
  const configuration = {
    baseUrl: "http://127.0.0.1:8080/v1",
    authentication: "bearer",
    manualModelIds,
  } as const;
  const never = () => new Promise<never>(() => undefined);
  const endpoints = [
    {
      name: "OpenAI-compatible",
      make: (given: {
        readonly key: () => Promise<string>;
        readonly fetch: () => Promise<Response>;
      }) => {
        const endpoint = makeOpenAiCompatibleEndpoint({
          instanceId: "instance",
          configuration: {
            ...configuration,
            kind: "openai-compatible-http",
            protocol: "chat-completions",
          },
          credentialResolver: { has: async () => true, resolve: given.key },
          modelSilenceMs: () => 1_800_000,
          fetch: given.fetch,
        });
        return {
          list: () => probeModels(endpoint),
          ask: () => requestGeneration(endpoint, { path: "chat/completions", body: {} }),
        };
      },
    },
    {
      name: "Anthropic-compatible",
      make: (given: {
        readonly key: () => Promise<string>;
        readonly fetch: () => Promise<Response>;
      }) => {
        const endpoint = makeAnthropicCompatibleEndpoint({
          instanceId: "instance",
          configuration: {
            ...configuration,
            kind: "anthropic-compatible-http",
            protocol: "messages",
            protocolVersion: "2023-06-01",
          },
          credentialResolver: { has: async () => true, resolve: given.key },
          modelSilenceMs: () => 1_800_000,
          fetch: given.fetch,
        });
        return {
          list: () => probeAnthropicModels(endpoint),
          ask: () => requestAnthropicGeneration(endpoint, { path: "messages", body: {} }),
        };
      },
    },
  ];

  it.each(endpoints)(
    "gives up the $name model list and the key in ten seconds",
    async ({ make }) => {
      const silentService = make({ key: async () => "key", fetch: never });
      const silentKeychain = make({ key: never, fetch: never });
      const outcomes = Promise.allSettled([silentService.list(), silentKeychain.ask()]);

      await vi.advanceTimersByTimeAsync(10_000);

      expect(await outcomes).toEqual(
        Array.from({ length: 2 }, () => ({
          status: "rejected",
          reason: { category: "unavailable", message: "The provider request timed out." },
        })),
      );
    },
  );

  it.each(endpoints)("reads a $name answer many times longer than its words", async ({ make }) => {
    const pieces = 2_048;
    const answer = await make({
      key: async () => "key",
      // What a service wraps around one token, two megabytes of it in all.
      fetch: async () => new Response("x".repeat(1_024).repeat(pieces)),
    }).ask();

    expect((await answer.text()).length).toBe(pieces * 1_024);
  });
});
