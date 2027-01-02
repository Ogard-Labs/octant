import {
  decodeProviderCatalogSnapshot,
  decodeProviderInstance,
  type ProviderInstance,
} from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolsOffThreadEndpoint } from "./toolsOffThreadEndpoint";

const now = "2026-12-18T08:00:00.000Z";
const providerInstanceId = "84000000-0000-4000-8000-000000000003";
const modelId = "local:latest";

const ollama = { kind: "ollama-native-http", baseUrl: "http://127.0.0.1:11434" } as const;
const openAi = {
  kind: "openai-compatible-http",
  baseUrl: "http://127.0.0.1:1234/v1",
  authentication: "none",
  protocol: "chat-completions",
  manualModelIds: [],
} as const;
const anthropic = {
  kind: "anthropic-compatible-http",
  baseUrl: "http://127.0.0.1:1235/v1",
  authentication: "none",
  protocol: "messages",
  protocolVersion: "2023-06-01",
  manualModelIds: [],
} as const;

/** The endpoint of a model that takes the question and never says a word. */
function silentEndpoint(
  driverKind: ProviderInstance["driverKind"],
  configuration: object,
  modelSilenceMs: (() => number) | undefined,
) {
  const endpoint = toolsOffThreadEndpoint({
    providerInstanceId: providerInstanceId as never,
    modelId: modelId as never,
    instance: decodeProviderInstance({
      id: providerInstanceId,
      displayName: "Local",
      driverKind,
      configuration,
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: now,
      updatedAt: now,
    }),
    catalog: decodeProviderCatalogSnapshot({
      instanceId: providerInstanceId,
      models: [
        {
          id: modelId,
          displayName: "Local text",
          source: "discovered",
          verification: "verified",
          contextLimit: 8_192,
          reasoning: "unsupported",
          inputModalities: ["text"],
          options: [],
        },
      ],
      verifiedToolModelIds: [],
      manualModelOrder: [],
      invalidated: false,
      version: 1,
      updatedAt: now,
    }),
    fetch: () => new Promise<Response>(() => undefined),
    modelSilenceMs,
  });
  if (endpoint.status !== "ready") throw new Error(endpoint.message);
  return endpoint;
}

describe("how long a Tools off chat waits for a silent model", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  async function secondsUntilGivenUp(endpoint: ReturnType<typeof silentEndpoint>) {
    const startedAt = Date.now();
    const gaveUp = endpoint
      .prepare([{ role: "user", text: "Hello" }])
      ?.send(new AbortController().signal, () => undefined)
      .then(
        () => undefined,
        () => (Date.now() - startedAt) / 1_000,
      );
    await vi.advanceTimersByTimeAsync(3_600_000);
    return gaveUp;
  }

  it.each([
    { name: "Ollama", driverKind: "ollama", configuration: ollama, short: 30 },
    // Their answer comes in one piece, so a shorter wait would end good answers.
    { name: "OpenAI", driverKind: "openai-compatible", configuration: openAi, short: 120 },
    { name: "Anthropic", driverKind: "anthropic-compatible", configuration: anthropic, short: 120 },
  ] as const)(
    "follows the person's limit for $name",
    async ({ driverKind, configuration, short }) => {
      const wait = (modelSilenceMs: (() => number) | undefined) =>
        secondsUntilGivenUp(silentEndpoint(driverKind, configuration, modelSilenceMs));

      expect(await wait(() => 1_800_000)).toBe(1_800);
      expect(await wait(() => 30_000)).toBe(short);
      expect(await wait(undefined)).toBe(120);
    },
  );
});
