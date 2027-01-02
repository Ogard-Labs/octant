import { createHash } from "node:crypto";
import type {
  AnthropicCompatibleProviderInstance,
  OpenAiCompatibleProviderInstance,
  ProviderModel,
} from "@octant/contracts";
import { resolveModelContextWindow } from "@octant/domain/model-context-window";
import {
  isEndpointLoopbackHostname,
  normalizeOpenAiCompatibleBaseUrl,
  resolveToolsOffDirectRoute,
  toolsOffDirectDestination,
} from "@octant/domain/provider-policy";
import { readDirectoryOAuthCredential } from "@octant/provider-sdk/directory-oauth";
import { readSubscriptionOAuthCredential } from "@octant/provider-sdk/subscription-oauth";
import { redactHostSecrets } from "../process/secretRedaction";
import {
  makeAnthropicCompatibleEndpoint,
  requestAnthropicGeneration,
} from "./anthropicCompatibleEndpoint";
import type { ProviderCredentialResolver } from "./credentialBrokerClient";
import { modelFetch } from "./modelFetch";
import {
  makeOpenAiCompatibleEndpoint,
  requestGeneration,
  type CompatibleFetch,
} from "./openAiCompatibleEndpoint";
import { readToolsOffAnthropicReply, toolsOffAnthropicBody } from "./toolsOffAnthropic";
import type { ToolsOffEndpoint, ToolsOffTransport } from "./toolsOffThreadEndpoint";
import { readToolsOffOpenAiReply, toolsOffOpenAiBody } from "./toolsOffOpenAi";

type DirectAccount = OpenAiCompatibleProviderInstance | AnthropicCompatibleProviderInstance;

/**
 * The answer comes in one piece, so a working model is silent until its last
 * word: a shorter limit from the person would end good answers.
 */
const SHORTEST_ANSWER_WAIT_MS = 120_000;

// The endpoint adapter leases one key from the account's pool. Do not follow
// stored sign-in references, refresh a token or try a second credential here.
function requestCredentials(
  resolver: ProviderCredentialResolver,
  beforeLookup: () => void,
  accept: (key: string) => void,
): ProviderCredentialResolver {
  const check = (key: string) => {
    if (
      !key ||
      key !== key.trim() ||
      readDirectoryOAuthCredential(key) !== undefined ||
      readSubscriptionOAuthCredential(key) !== undefined
    ) {
      throw new Error("Tools off requires an API key.");
    }
    accept(key);
    return key;
  };
  const lease = resolver.lease;
  return {
    has: resolver.has,
    resolve: async (id) => {
      beforeLookup();
      return check(await resolver.resolve(id));
    },
    ...(lease === undefined
      ? {}
      : {
          lease: async (id: string) => {
            beforeLookup();
            const selected = await lease(id);
            check(selected.credential);
            return selected;
          },
        }),
  };
}

export function directToolsOffEndpoint(
  transport: ToolsOffTransport,
  instance: DirectAccount,
  model: ProviderModel,
): ToolsOffEndpoint {
  const config = instance.configuration;
  if (config.authentication === "directory-oauth" || config.oauthDescriptorId !== undefined) {
    return {
      status: "unsupported",
      message: "Tools off requires an API key for this connection. Choose a direct API account.",
    };
  }
  let baseUrl: string;
  try {
    baseUrl = normalizeOpenAiCompatibleBaseUrl(config.baseUrl);
  } catch {
    return {
      status: "unsupported",
      message: "Tools off requires an HTTPS or loopback API endpoint.",
    };
  }
  const url = new URL(baseUrl);
  if (config.authentication === "none" && !isEndpointLoopbackHostname(url.hostname)) {
    return { status: "unsupported", message: "A remote Tools off endpoint requires an API key." };
  }
  if (config.authentication !== "none" && transport.credentialResolver === undefined) {
    return { status: "unsupported", message: "The host cannot access this account's API key." };
  }
  const limits = resolveModelContextWindow(model);
  if (limits === undefined) {
    return {
      status: "unsupported",
      message: "Set a context window for this model before using Tools off.",
    };
  }
  const { contextWindow } = limits;
  const maxOutputTokens = Math.min(1_024, limits.maxOutput ?? 1_024);
  const route = resolveToolsOffDirectRoute(config, url);
  if (route.status === "unsupported") return route;
  const { gemini, protocol } = route;
  // Reconfiguring an account can change the recipient without changing its
  // ID. Preserve that boundary across restart without journaling the URL.
  const digest = createHash("sha256")
    .update(toolsOffDirectDestination(instance, baseUrl, protocol))
    .digest("hex");
  return {
    status: "ready",
    digest,
    contextWindow,
    maxOutputTokens,
    prepare(messages) {
      const body =
        protocol === "messages"
          ? toolsOffAnthropicBody(model.id, messages, maxOutputTokens)
          : toolsOffOpenAiBody(protocol, model.id, messages, maxOutputTokens, gemini);
      const bytes = Buffer.byteLength(JSON.stringify(body));
      if (bytes > 1_048_576 || bytes + maxOutputTokens > contextWindow) return undefined;
      // Reserve a conservative input bound for this exact request, plus the
      // enforced output limit. A large context window is not a per-turn cost.
      return {
        estimatedTokens: bytes + maxOutputTokens,
        async send(signal, beforeRequest) {
          let key: string | undefined;
          const fetch: CompatibleFetch = (target, init) => {
            signal.throwIfAborted();
            init?.signal?.throwIfAborted();
            beforeRequest("generation");
            return (transport.fetch ?? modelFetch)(target, init);
          };
          const options = {
            instanceId: instance.id,
            fetch,
            limits: { connectionTimeoutMs: SHORTEST_ANSWER_WAIT_MS },
            modelSilenceMs: () =>
              Math.max(SHORTEST_ANSWER_WAIT_MS, transport.modelSilenceMs?.() ?? 0),
            ...(transport.credentialResolver === undefined
              ? {}
              : {
                  credentialResolver: requestCredentials(
                    transport.credentialResolver,
                    () => beforeRequest("credential"),
                    (value) => {
                      key = value;
                    },
                  ),
                }),
          };
          const response =
            config.kind === "anthropic-compatible-http"
              ? await requestAnthropicGeneration(
                  makeAnthropicCompatibleEndpoint({
                    ...options,
                    configuration: { ...config, baseUrl },
                  }),
                  { path: "messages", body, signal },
                )
              : await requestGeneration(
                  makeOpenAiCompatibleEndpoint({
                    ...options,
                    configuration: { ...config, baseUrl },
                  }),
                  {
                    path: protocol === "responses" ? "responses" : "chat/completions",
                    body,
                    signal,
                  },
                );
          const value: unknown = await response.json();
          const reply =
            protocol === "messages"
              ? readToolsOffAnthropicReply(value)
              : readToolsOffOpenAiReply(protocol, value, gemini);
          const { text, usage } = reply;
          if (
            text !== undefined &&
            ((key !== undefined && text.includes(key)) || redactHostSecrets(text) !== text)
          ) {
            return { text: undefined, usage };
          }
          return reply;
        },
      };
    },
  };
}
