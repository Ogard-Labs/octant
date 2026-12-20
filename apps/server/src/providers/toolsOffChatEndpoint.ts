import type {
  ProviderCatalogSnapshot,
  ProviderInstance,
  ProviderInstanceId,
  ProviderModelId,
} from "@octant/contracts";
import { effectiveContextWindowOverride } from "@octant/domain/model-context-window";
import {
  makeOllamaEndpoint,
  ollamaChatInputFits,
  sendOllamaChat,
  type OllamaFetch,
} from "./ollamaEndpoint";

export interface ToolsOffMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

/**
 * A single built-in protocol and origin. No registry, driver factory, model
 * probe, credentials or provider session. The model's ability to call tools
 * on other requests grants nothing here.
 */
export function toolsOffChatEndpoint(input: {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly instance: ProviderInstance | undefined;
  readonly catalog: ProviderCatalogSnapshot | undefined;
  readonly fetch?: OllamaFetch | undefined;
}) {
  const { instance, catalog, modelId } = input;
  if (
    instance === undefined ||
    instance.id !== input.providerInstanceId ||
    instance.driverKind !== "ollama" ||
    instance.enabled !== true ||
    instance.configuration.kind !== "ollama-native-http" ||
    instance.configuration.baseUrl !== "http://127.0.0.1:11434" ||
    catalog === undefined ||
    catalog.instanceId !== instance.id ||
    catalog.invalidated !== false ||
    catalog.updatedAt < instance.updatedAt
  ) {
    return undefined;
  }
  const model = catalog.models.find((candidate) => candidate.id === modelId);
  if (
    model?.source !== "discovered" ||
    model.verification !== "verified" ||
    !model.inputModalities.includes("text") ||
    model.contextLimit === undefined ||
    (model.servedModelId !== undefined && model.servedModelId !== modelId) ||
    !/^[a-z0-9._-]+:[a-z0-9._-]+$/i.test(modelId) ||
    /cloud/i.test(modelId)
  ) {
    return undefined;
  }
  const endpoint = makeOllamaEndpoint({
    baseUrl: instance.configuration.baseUrl,
    ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
  });
  const contextWindow = effectiveContextWindowOverride(model) ?? model.contextLimit;
  const maxOutputTokens = Math.min(1_024, model.maxOutputTokens ?? 1_024);
  return {
    contextWindow,
    maxOutputTokens,
    prepare(messages: ReadonlyArray<ToolsOffMessage>) {
      // Rebuild every message at the transport boundary. A structurally
      // assignable object could otherwise smuggle in images or tool results.
      const request = {
        modelId,
        history: messages.map(({ role, text }) => ({ role, text })),
        contextWindow,
        maxOutputTokens,
        textOnly: true as const,
      };
      // Refuse an oversized history instead of invoking a summarizer.
      if (
        !ollamaChatInputFits(endpoint, request) ||
        Buffer.byteLength(JSON.stringify(request.history)) + request.maxOutputTokens > contextWindow
      ) {
        return undefined;
      }
      return async (signal: AbortSignal, beforeRequest: () => void) => {
        const answer = await sendOllamaChat(
          {
            ...endpoint,
            fetch: (url, init) => {
              // The transport schedules the request in a microtask. Recheck
              // admission here, immediately before it leaves this process.
              beforeRequest();
              return endpoint.fetch(url, init);
            },
          },
          { ...request, signal },
        );
        if (
          answer.doneReason !== "stop" ||
          answer.toolCalls.length !== 0 ||
          answer.reasoning !== "" ||
          answer.text.trim().length === 0 ||
          answer.text.length > 1_000_000
        ) {
          // The reply is unusable, but the endpoint may have counted tokens.
          return { text: undefined, usage: answer.usage };
        }
        return { text: answer.text, usage: answer.usage };
      };
    },
  };
}
