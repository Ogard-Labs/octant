import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { anthropicOwnSearchOrigin } from "@octant/domain";
import {
  decodeProviderFailure,
  decodeProviderObservedState,
  type AnthropicCompatibleProviderConfiguration,
  type ProviderCapabilities,
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderObservedState,
  type ProviderTurnInput,
  type UtcTimestamp,
} from "@octant/contracts";
import { attachedImagesSupport, sendsEveryAttachment } from "./promptImages";
import {
  unsupportedThreadCapabilities,
  validateFolderlessTurnInput,
} from "@octant/provider-sdk/thread-conformance";
import type {
  HarnessEndpointDriver,
  HarnessEndpointRequest,
  HarnessEndpointTransport,
} from "@octant/provider-sdk/harness-endpoint";
import { Effect } from "effect";
import {
  resolveModelContextWindow,
  resolveModelInputModalities,
} from "@octant/domain/model-context-window";
import type { ProviderCredentialResolver } from "./credentialBrokerClient";
import { runProviderEffect } from "./runProviderEffect";
import { capabilityEchoToolDefinition, isCapabilityEchoToolCall } from "./openAiToolEncoding";
import {
  directEndpointRequestResolver,
  honestDirectEndpointCapabilities,
  inspectDirectEndpointCredential,
} from "./directEndpointSubscriptionOAuth";
import { subscriptionDescriptorIdOf } from "@octant/domain";
import {
  directoryRefusalOf,
  directoryRefusalReport,
  directoryRequestAuthorization,
  gatewayDirectorySignIn,
  observedDirectoryBinding,
  readDirectoryPointer,
  refusedFailure,
  type DirectEndpointDirectoryOAuth,
} from "./directEndpointDirectoryOAuth";
import type { CompatibleRequestAuthorization } from "./openAiCompatibleEndpoint";
import {
  makeAnthropicCompatibleEndpoint,
  markAnthropicModelVerified,
  probeAnthropicModels,
  type AnthropicCompatibleEndpoint,
  type AnthropicCompatibleFetch,
} from "./anthropicCompatibleEndpoint";
import {
  buildAnthropicMessagesBody,
  sendAnthropicMessagesTurn,
  type AnthropicTurnEvent,
  type AnthropicTurnResult,
} from "./anthropicMessages";
import { carryModelContextWindowFacts } from "./modelContextWindowFacts";
import type { ProviderDriverRuntimeRegistry } from "./providerRuntimeRegistry";
import type { SubscriptionOAuthHost } from "@octant/provider-sdk/subscription-oauth";
import type { DirectoryOAuthHost } from "@octant/provider-sdk/directory-oauth";

const initialCapabilities: ProviderCapabilities = {
  streaming: "unavailable",
  resume: "supported",
  interruption: "supported",
  approvals: "unsupported",
  userQuestions: "unsupported",
  reasoning: "unavailable",
  usage: "unavailable",
  toolActivity: "unsupported",
  fileChanges: "unsupported",
  diffs: "unsupported",
  taskProgress: "unsupported",
  nativeChildAgents: "unsupported",
  harnessAutoReview: "unsupported",
  // appManagedTools stays "unsupported" for the whole endpoint. Every server
  // tool gate reads "provider flag supported, or this model verified", so a
  // provider-level "supported" offered Octant tools to every model the
  // endpoint routes, including ones that answer a tool call in text. Tools
  // follow a person's per-model Verify tools result (verifiedToolModelIds).
  // Octant Harness keeps a Code session's transcript and compacts it. Chat and
  // Work continue their journaled session too, but the host plans and compacts
  // their history and rebuilds a fresh session from it after a compaction.
  sessionCompaction: {
    [THREAD_ROUTE.text]: "unsupported",
    [THREAD_ROUTE.folder]: "unsupported",
    [THREAD_ROUTE.checkout]: "supported",
  },
  // Code runs on Octant Harness, which summarizes earlier turns once a step
  // passes the point.
  compactionPoint: "supported",
  // A rewound checkout thread continues a copy of its own transcript cut back at
  // the last kept turn, so the removed turns never reach the model.
  sessionRollback: "supported",
  ...unsupportedThreadCapabilities,
};

export interface AnthropicCompatibleDriverOptions {
  readonly instanceId: ProviderInstanceId;
  readonly configuration: AnthropicCompatibleProviderConfiguration;
  readonly runtimeRegistry: ProviderDriverRuntimeRegistry;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly fetch?: AnthropicCompatibleFetch;
  readonly clock?: () => string;
  /** How long a model may send nothing before its request is given up, read as each request starts. */
  readonly modelSilenceMs?: (() => number) | undefined;
  /** Host refresh and access for a subscription-oauth credential. */
  readonly subscriptionOAuth?: SubscriptionOAuthHost;
  /**
   * The broker as a gateway's organization sign-in reaches it. A gateway
   * configured to sign in with its organization's own issuer sends only that
   * bearer; without a broker it reads `unavailable`, never a stored value.
   */
  readonly directoryOAuth?: DirectoryOAuthHost;
}

/**
 * An Anthropic-compatible Messages endpoint as an Octant Harness endpoint,
 * through the provider-sdk harness endpoint port. The host's harness loop owns
 * the conversation, every tool call, retries, and what each request teaches
 * about its model's window; this driver supplies one request attempt, its
 * credential gate, and the per-model Verify tools check.
 */
export function makeAnthropicCompatibleDriver(
  options: AnthropicCompatibleDriverOptions,
): HarnessEndpointDriver {
  const clock = options.clock ?? (() => new Date().toISOString());
  const directory = gatewayDirectorySignIn(options.configuration, options.directoryOAuth);
  return {
    kind: "anthropic-compatible",
    harnessEndpoint: {
      ...anthropicCompatibleTransport(options, clock),
      admitTurn: (turn, modelId) => admitTurn(options, turn, modelId),
    },
    probe: ({ instanceId }) =>
      instanceId !== options.instanceId
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.tryPromise({
            try: async () => {
              const observedAt = clock() as UtcTimestamp;
              if (directory !== undefined) {
                return probeDirectoryEndpoint(options, directory, instanceId, observedAt);
              }
              const gate = await inspectDirectEndpointCredential({
                authentication: keyAuthenticationOf(options),
                expectedDescriptorId: subscriptionDescriptorIdOf(options.configuration),
                credentialResolver: options.credentialResolver,
                instanceId,
                host: options.subscriptionOAuth,
                now: () => Date.parse(observedAt),
                baseUrl: options.configuration.baseUrl,
              });
              if (gate.kind === "report") {
                const refused = decodeProviderObservedState({
                  instanceId,
                  readiness: gate.readiness,
                  processState: "stopped",
                  credentialStatus: gate.credentialStatus,
                  models: [],
                  capabilities: honestDirectEndpointCapabilities,
                  message: gate.message,
                  observedAt,
                });
                options.runtimeRegistry.setObservedState(refused);
                return refused;
              }
              const endpoint = endpointFor(
                options,
                gate.kind === "oauth"
                  ? directEndpointRequestResolver(anthropicOAuthInput(options, clock))
                  : options.credentialResolver,
                gate.kind === "oauth",
              );
              const result = await probeAnthropicModels(endpoint);
              return recordProbe(options, instanceId, result, observedAt);
            },
            catch: sanitizeFailure,
          }),
    verifyToolCapability: ({ instanceId, modelId }) =>
      instanceId !== options.instanceId
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.tryPromise({
            try: async () => {
              const endpoint =
                directory === undefined
                  ? await keyedEndpointFor(options, clock)
                  : await directoryEndpointFor(options, directory, clock);
              // One forced tool call proves the model answers with a tool use.
              // Transport failures (auth, timeout, provider error) propagate so
              // the person sees the real error instead of a false "unsupported".
              const result = await runProviderEffect(
                sendAnthropicMessagesTurn({
                  endpoint,
                  modelId,
                  history: [],
                  prompt: "echo ready",
                  tools: [capabilityEchoToolDefinition()],
                  toolChoice: "required",
                  maxTokens: 256,
                }),
              );
              return {
                instanceId,
                modelId,
                appManagedTools: result.toolCalls.some((call) =>
                  isCapabilityEchoToolCall(call.toolName),
                )
                  ? ("supported" as const)
                  : ("unsupported" as const),
              };
            },
            catch: sanitizeFailure,
          }),
  };
}

/** Whether the endpoint accepts this turn's input for the session's model. */
function admitTurn(
  options: AnthropicCompatibleDriverOptions,
  turn: ProviderTurnInput,
  modelId: ProviderModelId,
): ProviderFailure | undefined {
  const observed = options.runtimeRegistry.observedState(options.instanceId);
  const model = observed?.models.find((candidate) => candidate.id === modelId);
  // A tool call proves only the model that made it, so admission reads the
  // per-model verifiedToolModelIds set and one verified model never unlocks
  // tools for its siblings on the same endpoint.
  const isVerifiedModel =
    observed?.verifiedToolModelIds?.some((id) => String(id) === String(modelId)) ?? false;
  // The request carries images only; a document the model lists would be
  // dropped on the wire, so it is refused here instead.
  if (!sendsEveryAttachment(turn.attachments)) {
    return failure("unsupported", "This endpoint sends attached images only.");
  }
  return validateFolderlessTurnInput(
    turn,
    {
      ...(observed?.capabilities ?? initialCapabilities),
      appManagedTools: isVerifiedModel ? "supported" : "unsupported",
    },
    model,
  );
}

/**
 * The endpoint as the harness loop sees it, one request attempt sent once.
 * The Messages API takes the whole conversation, results included, so the
 * request is the loop's history as is; the system prompt goes in its cached
 * system block. The host retries a failure that usually passes and keeps
 * what the response or refusal teaches about the model's window.
 */
function anthropicCompatibleTransport(
  options: AnthropicCompatibleDriverOptions,
  clock: () => string,
): HarnessEndpointTransport {
  return {
    open: async () => {
      const observedAt = clock();
      const directory = gatewayDirectorySignIn(options.configuration, options.directoryOAuth);
      if (directory !== undefined) {
        // The pointer is read once per session; the bearer is resolved for
        // every send, since a session outlives a token.
        return sessionOver(options, await directoryEndpointFor(options, directory, clock), clock);
      }
      const gate = await inspectDirectEndpointCredential({
        authentication: keyAuthenticationOf(options),
        expectedDescriptorId: subscriptionDescriptorIdOf(options.configuration),
        credentialResolver: options.credentialResolver,
        instanceId: options.instanceId,
        host: options.subscriptionOAuth,
        now: () => Date.parse(observedAt),
        baseUrl: options.configuration.baseUrl,
      });
      if (gate.kind === "report") throw failure(gate.readiness, gate.message);
      const plainCredential = gate.kind === "plain" ? gate.credential : undefined;
      if (
        options.configuration.authentication !== "none" &&
        gate.kind !== "oauth" &&
        (plainCredential === undefined || plainCredential.length === 0)
      ) {
        throw failure("unauthenticated", "The provider credential is missing or unavailable.");
      }
      const resolver =
        gate.kind === "oauth"
          ? directEndpointRequestResolver(anthropicOAuthInput(options, clock))
          : plainCredential !== undefined && plainCredential.length > 0
            ? { has: async () => true, resolve: async () => plainCredential }
            : undefined;
      return sessionOver(options, endpointFor(options, resolver, gate.kind === "oauth"), clock);
    },
  };
}

/** One harness session over an endpoint whose credential path is already settled. */
function sessionOver(
  options: AnthropicCompatibleDriverOptions,
  opened: AnthropicCompatibleEndpoint,
  clock: () => string,
): Awaited<ReturnType<HarnessEndpointTransport["open"]>> {
  let endpoint: AnthropicCompatibleEndpoint | undefined = opened;
  return {
    fits: (request) => endpoint !== undefined && requestFits(options, endpoint, request),
    send: async (request, stream) => {
      const active = endpoint;
      if (active === undefined) throw failure("protocol", "Provider session is not active.");
      let result: AnthropicTurnResult;
      try {
        result = await runProviderEffect(
          sendAnthropicMessagesTurn({
            endpoint: active,
            modelId: request.modelId,
            history: request.history,
            prompt: "",
            ...(request.system === undefined ? {} : { system: request.system }),
            tools: request.tools,
            ...(request.maxOutputTokens === undefined
              ? {}
              : { maxTokens: request.maxOutputTokens }),
            toolAnswers: [],
            // Only Anthropic's own API runs a search whose terms Octant knows;
            // anywhere else the request leaves the tool out.
            ...(request.providerWebSearch !== undefined &&
            anthropicOwnSearchOrigin(options.configuration) !== undefined
              ? { webSearch: true }
              : {}),
            signal: stream.signal,
            onEvent: (event: AnthropicTurnEvent) => {
              if (event.kind === "usage") {
                const { sequence: _sequence, ...usage } = event;
                stream.onEvent(usage);
                return;
              }
              if (event.kind === "web-search") {
                const { sequence: _sequence, kind: _kind, ...search } = event;
                stream.onEvent({ kind: "provider-web-search", ...search });
                return;
              }
              stream.onEvent({ kind: event.kind, text: event.text });
            },
          }),
        );
      } catch (error) {
        if (stream.signal.aborted) {
          throw failure("interrupted", "The provider request was cancelled.");
        }
        throw error;
      }
      recordObservedTurn(options, result, clock);
      return {
        text: result.text,
        toolCalls: result.toolCalls,
        ...(result.usage === undefined ? {} : { usage: result.usage }),
        ...(result.rateLimitBuckets === undefined
          ? {}
          : { rateLimitBuckets: result.rateLimitBuckets }),
        ...(result.outputStopReason === undefined
          ? {}
          : { outputStopReason: result.outputStopReason }),
      };
    },
    release: () => {
      endpoint = undefined;
    },
  };
}

/** What a successful response proves about the endpoint and its model. */
function recordObservedTurn(
  options: AnthropicCompatibleDriverOptions,
  result: AnthropicTurnResult,
  clock: () => string,
): void {
  const current = options.runtimeRegistry.observedState(options.instanceId);
  const models = markAnthropicModelVerified(
    current?.models ?? manualModels(options.configuration.manualModelIds),
    result.verifiedManualModelId ?? "",
  );
  options.runtimeRegistry.setObservedState({
    instanceId: options.instanceId,
    readiness: current?.readiness ?? "degraded",
    processState: "stopped",
    ...(options.configuration.authentication !== "none" ? { credentialStatus: "stored" } : {}),
    ...(current?.directoryBinding === undefined
      ? {}
      : { directoryBinding: current.directoryBinding }),
    models,
    capabilities: {
      ...capabilitiesFor(options),
      nativeAttachments: attachedImagesSupport(models),
      streaming: "supported",
      reasoning: result.reasoning.length > 0 ? "supported" : "unavailable",
      usage: result.usage === undefined ? "unavailable" : "supported",
    },
    ...(current?.message === undefined ? {} : { message: current.message }),
    ...(current?.lastSuccessfulProbeAt === undefined
      ? {}
      : { lastSuccessfulProbeAt: current.lastSuccessfulProbeAt }),
    observedAt: clock(),
  });
}

function endpointFor(
  options: AnthropicCompatibleDriverOptions,
  credentialResolver: ProviderCredentialResolver | undefined,
  bearerOverride = false,
  requestAuthorization?: CompatibleRequestAuthorization,
): AnthropicCompatibleEndpoint {
  const configuration =
    bearerOverride && options.configuration.authentication === "api-key"
      ? { ...options.configuration, authentication: "bearer" as const }
      : options.configuration;
  return makeAnthropicCompatibleEndpoint({
    instanceId: options.instanceId,
    configuration,
    ...(credentialResolver === undefined ? {} : { credentialResolver }),
    ...(requestAuthorization === undefined ? {} : { requestAuthorization }),
    modelSilenceMs: options.modelSilenceMs,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
}

/**
 * How the key path sends a stored credential. An organization sign-in never
 * reaches the key path; were it to, it sends nothing stored.
 */
function keyAuthenticationOf(
  options: AnthropicCompatibleDriverOptions,
): "api-key" | "bearer" | "none" {
  const authentication = options.configuration.authentication;
  return authentication === "directory-oauth" ? "none" : authentication;
}

/** The endpoint for a stored key or a catalog sign-in, refusing before any request. */
async function keyedEndpointFor(
  options: AnthropicCompatibleDriverOptions,
  clock: () => string,
): Promise<AnthropicCompatibleEndpoint> {
  const observedAt = clock();
  const gate = await inspectDirectEndpointCredential({
    authentication: keyAuthenticationOf(options),
    expectedDescriptorId: subscriptionDescriptorIdOf(options.configuration),
    credentialResolver: options.credentialResolver,
    instanceId: options.instanceId,
    host: options.subscriptionOAuth,
    now: () => Date.parse(observedAt),
    baseUrl: options.configuration.baseUrl,
  });
  if (gate.kind === "report") throw failure(gate.readiness, gate.message);
  return endpointFor(
    options,
    gate.kind === "oauth"
      ? directEndpointRequestResolver(anthropicOAuthInput(options, clock))
      : options.credentialResolver,
    gate.kind === "oauth",
  );
}

/**
 * The endpoint for a gateway's organization sign-in: no stored value is ever
 * sent, and each request resolves its own bearer. A missing or unreadable
 * pointer, or a store that cannot be reached, refuses before any request.
 */
async function directoryEndpointFor(
  options: AnthropicCompatibleDriverOptions,
  directory: DirectEndpointDirectoryOAuth,
  clock: () => string,
): Promise<AnthropicCompatibleEndpoint> {
  const pointer = await readDirectoryPointer(options.credentialResolver, options.instanceId);
  if (pointer.kind === "refused") throw refusedFailure(pointer.refusal);
  return endpointFor(
    options,
    undefined,
    false,
    directoryRequestAuthorization({
      credential: pointer.credential,
      directory,
      now: () => Date.parse(clock()),
    }),
  );
}

/**
 * The authenticated probe of a gateway's organization sign-in. Every refusal,
 * whether the pointer, the broker, or the gateway gave it, reads as its own
 * readiness and reason with nothing claimed; the binding it checked is
 * recorded.
 */
async function probeDirectoryEndpoint(
  options: AnthropicCompatibleDriverOptions,
  directory: DirectEndpointDirectoryOAuth,
  instanceId: ProviderInstanceId,
  observedAt: UtcTimestamp,
): Promise<ProviderObservedState> {
  const binding = observedDirectoryBinding(directory.endpoint);
  let result: Awaited<ReturnType<typeof probeAnthropicModels>>;
  try {
    const endpoint = await directoryEndpointFor(options, directory, () => observedAt);
    result = await probeAnthropicModels(endpoint);
  } catch (error) {
    const refusal = directoryRefusalOf(error);
    if (refusal === undefined) throw error;
    const report = directoryRefusalReport(refusal);
    const refused = decodeProviderObservedState({
      instanceId,
      readiness: report.readiness,
      processState: "stopped",
      credentialStatus: report.credentialStatus,
      ...(report.unauthenticatedReason === undefined
        ? {}
        : { unauthenticatedReason: report.unauthenticatedReason }),
      ...(binding === undefined ? {} : { directoryBinding: binding }),
      models: [],
      capabilities: honestDirectEndpointCapabilities,
      message: report.message,
      observedAt,
    });
    options.runtimeRegistry.setObservedState(refused);
    return refused;
  }
  return recordProbe(options, instanceId, result, observedAt, binding);
}

/** A probe that reached the endpoint, as readiness records it. */
function recordProbe(
  options: AnthropicCompatibleDriverOptions,
  instanceId: ProviderInstanceId,
  result: Awaited<ReturnType<typeof probeAnthropicModels>>,
  observedAt: UtcTimestamp,
  directoryBinding?: ProviderObservedState["directoryBinding"],
): ProviderObservedState {
  const prior = options.runtimeRegistry.observedState(instanceId);
  const probe = decodeProviderObservedState({
    instanceId,
    readiness: result.readiness,
    processState: "stopped",
    ...(options.configuration.authentication !== "none" ? { credentialStatus: "stored" } : {}),
    ...(directoryBinding === undefined ? {} : { directoryBinding }),
    // What requests taught about each model's window, and a person's
    // override, outlive the probe a folderless turn runs first.
    models: carryModelContextWindowFacts(result.models, prior?.models),
    capabilities: {
      ...capabilitiesFor(options),
      nativeAttachments: attachedImagesSupport(result.models),
    },
    ...(result.failure === undefined ? {} : { message: result.failure.message }),
    lastSuccessfulProbeAt: observedAt,
    observedAt,
  });
  const stored = options.runtimeRegistry.setObservedState(probe);
  return stored.processState === probe.processState
    ? probe
    : { ...probe, processState: stored.processState };
}

function anthropicOAuthInput(options: AnthropicCompatibleDriverOptions, clock: () => string) {
  return {
    authentication: keyAuthenticationOf(options),
    expectedDescriptorId: subscriptionDescriptorIdOf(options.configuration),
    credentialResolver: options.credentialResolver,
    instanceId: options.instanceId,
    host: options.subscriptionOAuth,
    now: () => Date.parse(clock()),
    baseUrl: options.configuration.baseUrl,
  };
}

/**
 * What this endpoint can do before a turn proves more. Its provider's own web
 * search is reported only on Anthropic's own API, the one origin where Octant
 * knows whose search runs the query.
 */
function capabilitiesFor(options: AnthropicCompatibleDriverOptions): ProviderCapabilities {
  return anthropicOwnSearchOrigin(options.configuration) === undefined
    ? initialCapabilities
    : { ...initialCapabilities, nativeWebResearch: "supported" };
}

function manualModels(modelIds: readonly ProviderModelId[]) {
  return modelIds.map((id) => ({
    id,
    displayName: id,
    source: "manual" as const,
    verification: "unverified" as const,
    reasoning: "unavailable" as const,
    ...resolveModelInputModalities({ id: String(id) }),
    options: [],
  }));
}

/** Whether a request fits the endpoint, measured on the body that would be sent. */
function requestFits(
  options: AnthropicCompatibleDriverOptions,
  endpoint: AnthropicCompatibleEndpoint,
  request: HarnessEndpointRequest,
): boolean {
  const body = JSON.stringify(
    buildAnthropicMessagesBody({
      modelId: request.modelId,
      history: request.history,
      prompt: "",
      ...(request.system === undefined ? {} : { system: request.system }),
      tools: request.tools,
      ...(request.maxOutputTokens === undefined ? {} : { maxTokens: request.maxOutputTokens }),
      toolAnswers: [],
    }),
  );
  if (Buffer.byteLength(body, "utf8") > endpoint.limits.requestBodyBytes) return false;
  const model = options.runtimeRegistry
    .observedState(options.instanceId)
    ?.models.find((candidate) => String(candidate.id) === String(request.modelId));
  const contextLimit =
    model === undefined ? undefined : resolveModelContextWindow(model)?.contextWindow;
  // Roughly four bytes per token; only a model whose window is known is held to it.
  return contextLimit === undefined || body.length / 4 <= contextLimit;
}

function sanitizeFailure(error: unknown): ProviderFailure {
  try {
    const decoded = decodeProviderFailure(error);
    return {
      category: decoded.category,
      message: decoded.message,
      ...(decoded.retryAfterMs === undefined ? {} : { retryAfterMs: decoded.retryAfterMs }),
    };
  } catch {
    return failure("provider-failed", "The provider request failed.");
  }
}

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}
