import type {
  ProviderCatalogSnapshot,
  ProviderInstance,
  ProviderDriverKind,
  TurnUsage,
  ProviderInstanceId,
  ProviderModelId,
} from "@octant/contracts";
import { effectiveContextWindowOverride } from "@octant/domain/model-context-window";
import { admittedBundledProviderDriverKinds } from "@octant/plugin-host";
import type { ProviderCredentialResolver } from "./credentialBrokerClient";
import type { CompatibleFetch } from "./openAiCompatibleEndpoint";
import { directToolsOffEndpoint } from "./toolsOffDirectEndpoint";
import { makeOllamaEndpoint, ollamaChatInputFits, sendOllamaChat } from "./ollamaEndpoint";

export interface ToolsOffMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface ToolsOffTransport {
  readonly fetch?: CompatibleFetch | undefined;
  readonly credentialResolver?: ProviderCredentialResolver | undefined;
  readonly admittedDriverKinds?: ReadonlySet<ProviderDriverKind> | undefined;
  /** How long the person lets a model send nothing, read for each request. */
  readonly modelSilenceMs?: (() => number) | undefined;
}

interface PreparedTextRequest {
  readonly estimatedTokens: number;
  readonly send: (
    signal: AbortSignal,
    beforeRequest: (step: "credential" | "generation") => void,
  ) => Promise<{
    readonly text: string | undefined;
    readonly usage: TurnUsage | undefined;
  }>;
}

export type ToolsOffEndpoint =
  | { readonly status: "unsupported"; readonly message: string }
  | {
      readonly status: "ready";
      readonly digest: string | undefined;
      readonly contextWindow: number;
      readonly maxOutputTokens: number;
      readonly prepare: (
        messages: ReadonlyArray<ToolsOffMessage>,
      ) => PreparedTextRequest | undefined;
    };

// Eligibility uses only saved facts. No runtime launch, model probe or key access.
export function toolsOffThreadEndpoint(
  input: ToolsOffTransport & {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
    readonly instance: ProviderInstance | undefined;
    readonly catalog: ProviderCatalogSnapshot | undefined;
  },
): ToolsOffEndpoint {
  const { instance, catalog, modelId } = input;
  if (
    instance === undefined ||
    instance.id !== input.providerInstanceId ||
    !instance.enabled ||
    !(input.admittedDriverKinds ?? admittedBundledProviderDriverKinds()).has(instance.driverKind)
  ) {
    return {
      status: "unsupported",
      message: "Tools off requires an enabled account on this host.",
    };
  }
  if (
    instance.driverKind !== "ollama" &&
    instance.driverKind !== "openai-compatible" &&
    instance.driverKind !== "anthropic-compatible"
  ) {
    return {
      status: "unsupported",
      message:
        "Tools off needs a direct text API or local Ollama. This account cannot guarantee a tool-free request.",
    };
  }
  const model = catalog?.models.find((candidate) => candidate.id === modelId);
  if (
    catalog === undefined ||
    catalog.instanceId !== instance.id ||
    catalog.invalidated ||
    catalog.updatedAt < instance.updatedAt ||
    model?.verification !== "verified" ||
    !model.inputModalities.includes("text")
  ) {
    return {
      status: "unsupported",
      message:
        "Tools off requires a verified text model. Refresh the account's model list or select a verified model.",
    };
  }
  if (instance.driverKind !== "ollama") return directToolsOffEndpoint(input, instance, model);
  if (
    instance.configuration.baseUrl !== "http://127.0.0.1:11434" ||
    model.source !== "discovered" ||
    model.contextLimit === undefined ||
    (model.servedModelId !== undefined && model.servedModelId !== modelId) ||
    !/^[a-z0-9._-]+:[a-z0-9._-]+$/i.test(modelId) ||
    /cloud/i.test(modelId)
  ) {
    return {
      status: "unsupported",
      message:
        "Tools off with Ollama requires a verified local text model on the default loopback endpoint.",
    };
  }
  const endpoint = makeOllamaEndpoint({
    baseUrl: instance.configuration.baseUrl,
    ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
    modelSilenceMs: input.modelSilenceMs,
  });
  const contextWindow = effectiveContextWindowOverride(model) ?? model.contextLimit;
  const maxOutputTokens = Math.min(1_024, model.maxOutputTokens ?? 1_024);
  return {
    status: "ready",
    digest: undefined,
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
      return {
        estimatedTokens: contextWindow,
        async send(signal, beforeRequest) {
          const answer = await sendOllamaChat(
            {
              ...endpoint,
              fetch: (url, init) => {
                // The transport schedules the request in a microtask. Recheck
                // admission here, immediately before it leaves this process.
                beforeRequest("generation");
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
        },
      };
    },
  };
}
