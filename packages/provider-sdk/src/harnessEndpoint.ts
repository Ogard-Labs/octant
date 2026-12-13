import type {
  NativeHarnessTranscriptToolCall,
  ProviderAttachmentInput,
  ProviderFailure,
  ProviderModelId,
  ProviderOutputStopReason,
  ProviderRuntimeEvent,
  ProviderSessionId,
  ProviderToolDefinition,
  ProviderToolImage,
  ProviderTurnInput,
  UtcTimestamp,
} from "@octant/contracts";
import type { ProviderDriver } from "./driver";

/**
 * The harness endpoint port: how a direct model endpoint joins Octant's native
 * harness without reaching into the host.
 *
 * A direct endpoint (an HTTP model API with no agent runtime of its own)
 * supplies a transport that sends one model request and streams its output,
 * and a verdict on which turns its models accept. The host owns everything
 * else: the conversation and its journal, tool execution, retries, the
 * registry another instance's lead falls back through, and session counts.
 * These are types only; the host composes them into a `ProviderDriver`.
 */

/**
 * One message of the conversation the host sends. An assistant message may
 * carry the calls it made, and a message carrying only results answers the
 * calls before it. Images a tool returned ride along live; the journaled copy
 * only counts them.
 */
export interface HarnessEndpointMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
  /**
   * Files the person sent with this user message. Like tool images they ride
   * along live and are never journaled, and only for the turn they arrived
   * with: a later turn's requests carry the text alone, as they would after a
   * resume. Only an endpoint whose model takes native attachments is admitted
   * a turn that has them.
   */
  readonly attachments?: ReadonlyArray<ProviderAttachmentInput> | undefined;
  readonly toolCalls?: ReadonlyArray<NativeHarnessTranscriptToolCall> | undefined;
  readonly toolResults?:
    | ReadonlyArray<{
        readonly toolCallId: string;
        readonly resultJson: string;
        readonly isError: boolean;
        readonly images?: ReadonlyArray<ProviderToolImage> | undefined;
      }>
    | undefined;
}

/**
 * What one request cost, as the endpoint reported it. `inputTokens` is all
 * input, cached or not, so context math does not depend on whether an endpoint
 * caches; the cache figures are how much of it was read from or written to the
 * prompt cache. `reasoningTokens` is the part of `outputTokens` spent thinking.
 * A figure the endpoint did not report is absent, never zero.
 */
export interface HarnessEndpointUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens?: number;
  readonly cacheWriteInputTokens?: number;
  readonly reasoningTokens?: number;
  /** What the endpoint charged, in US dollars; absent when any request in the sum did not say. */
  readonly costUsd?: number;
}

/** A rate-limit window an accepted response reported about the endpoint. */
export interface HarnessEndpointRateLimitBucket {
  readonly bucket: "requests" | "tokens";
  readonly limit: number;
  readonly remaining: number;
  readonly resetsAt?: UtcTimestamp;
}

export type HarnessEndpointStreamEvent =
  | { readonly kind: "text-delta"; readonly text: string }
  | { readonly kind: "reasoning-delta"; readonly text: string }
  | ({ readonly kind: "usage" } & HarnessEndpointUsage)
  /**
   * The request failed in a way that usually passes and goes out again after
   * `delayMs`. The host announces its own retries with this; an endpoint
   * behind the port sends one attempt and does not emit it.
   */
  | {
      readonly kind: "retrying";
      readonly attempt: number;
      readonly maxAttempts: number;
      readonly delayMs: number;
      readonly reason: Extract<ProviderRuntimeEvent, { kind: "retrying" }>["reason"];
    }
  /**
   * One built-in web search the provider ran inside its own loop, reported
   * after the fact: the query the provider says it sent, the pages it found,
   * and the text its reply cited from them. Page bodies are never carried, so
   * the host reads only titles, addresses, and cited text.
   */
  | {
      readonly kind: "provider-web-search";
      readonly searchId: string;
      readonly query?: string;
      readonly sources: ReadonlyArray<{ readonly title?: string; readonly url: string }>;
      readonly citedText: ReadonlyArray<string>;
    };

/** Everything one model request is made of. */
export interface HarnessEndpointRequest {
  /** A short background completion may have a smaller limit than an ordinary turn. */
  readonly maxOutputTokens?: number;
  /**
   * The harness session's stable identity. A provider that caches by request
   * routes on it, so every step of one conversation reaches the same cache
   * while a different session never shares one.
   */
  readonly sessionId: ProviderSessionId;
  readonly modelId: ProviderModelId;
  /** Stable instructions, sent where the protocol keeps a system prompt so its cache survives. */
  readonly system: string | undefined;
  /** Ends with a user message or with the results of the previous step's calls. */
  readonly history: ReadonlyArray<HarnessEndpointMessage>;
  readonly tools: ReadonlyArray<ProviderToolDefinition>;
  /**
   * Offer the provider's own built-in web search on this request, capped at
   * one search, in its basic form, never a version that runs more of its own
   * tools. An endpoint whose provider search Octant cannot name ignores it,
   * and every other built-in tool stays refused.
   */
  readonly providerWebSearch?: true;
}

export interface HarnessEndpointResponse {
  readonly text: string;
  readonly toolCalls: ReadonlyArray<NativeHarnessTranscriptToolCall>;
  readonly usage?: HarnessEndpointUsage;
  readonly rateLimitBuckets?: ReadonlyArray<HarnessEndpointRateLimitBucket>;
  /**
   * Why this reply stopped, when the endpoint said. Absent for a normal
   * finish and for a step that continued into tool calls.
   */
  readonly outputStopReason?: ProviderOutputStopReason;
  /**
   * The model the endpoint said it served, when it named one: a deployment
   * with a name of its own may run a model whose window and inputs Octant
   * knows. The host keeps it with the requested model, trimmed, as it keeps
   * the window a completed request proved from `usage`; a blank name or one
   * longer than 256 characters is ignored, and the response stands either way.
   */
  readonly servedModelId?: string;
}

/**
 * A direct endpoint reduced to what the loop needs from it for one session:
 * send one request and stream its output. The endpoint owns its wire protocol,
 * credentials, size limits, and what it records about the endpoint; it owns no
 * conversation, tools, or recovery.
 *
 * `send` rejects with a `ProviderFailure`. Behind the port it is one attempt:
 * the host sends it again after a failure that usually passes (a rate limit,
 * unavailability, a stream cut short, an empty completion) and after an abort
 * the endpoint must reject with category `interrupted`.
 *
 * What a request teaches about the model's context window reaches the host
 * through what `send` settles with, and the host keeps it for every endpoint
 * alike: a refusal because the request outgrew the window says so in its
 * message, naming the window when the endpoint did ("maximum context length
 * is N tokens"), and a response reports its `usage` and `servedModelId`.
 */
export interface HarnessEndpointSession {
  /** Whether a request fits the endpoint's bounds as it would be sent. */
  readonly fits: (request: HarnessEndpointRequest) => boolean;
  readonly send: (
    request: HarnessEndpointRequest,
    stream: {
      readonly signal: AbortSignal;
      readonly onEvent: (event: HarnessEndpointStreamEvent) => void;
    },
  ) => Promise<HarnessEndpointResponse>;
  readonly release: () => void;
}

export interface HarnessEndpointTransport {
  /**
   * Resolves the endpoint for one session. Its credential is resolved for
   * each `send`, never once here: a session outlives a short-lived token.
   */
  readonly open: (modelId: ProviderModelId) => Promise<HarnessEndpointSession>;
}

/** A direct endpoint as the host's harness reaches it. */
export interface ProviderHarnessEndpoint extends HarnessEndpointTransport {
  /**
   * The endpoint's verdict on a turn's input for one of its models: a failure
   * refuses the turn before any request is sent or anything is recorded.
   */
  readonly admitTurn: (
    input: ProviderTurnInput,
    modelId: ProviderModelId,
  ) => ProviderFailure | undefined;
}

/**
 * A driver whose sessions the host runs through its native harness. It keeps
 * its own probe, verification, and authentication and supplies the endpoint;
 * it has no `acquire` of its own because the host builds every connection, and
 * its conversations are always host-owned.
 */
export interface HarnessEndpointDriver extends Omit<
  ProviderDriver,
  "acquire" | "conversationOwnership"
> {
  readonly harnessEndpoint: ProviderHarnessEndpoint;
}
