import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { openAiOwnSearchOrigin } from "@octant/domain";
import { chatCompletionsToolImages } from "./openAiToolEncoding";
import { attachedImagesSupport, sendsEveryAttachment } from "./promptImages";
import {
  chatCompletionsUserContent,
  promptImagesOf,
  responsesUserContent,
  type PromptImage,
} from "./promptImages";
import {
  decodeProviderFailure,
  decodeProviderObservedState,
  type OpenAiCompatibleProviderConfiguration,
  type ProviderCapabilities,
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderObservedState,
  type ProviderToolAnswer,
  type ProviderTurnInput,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  unsupportedThreadCapabilities,
  validateFolderlessTurnInput,
} from "@octant/provider-sdk/thread-conformance";
import type {
  HarnessEndpointDriver,
  HarnessEndpointRequest,
  HarnessEndpointStreamEvent,
  HarnessEndpointTransport,
} from "@octant/provider-sdk/harness-endpoint";
import { Cause, Effect, Exit, Option } from "effect";
import {
  resolveModelContextWindow,
  resolveModelInputModalities,
} from "@octant/domain/model-context-window";
import type { ProviderCredentialResolver } from "./credentialBrokerClient";
import { runProviderEffect } from "./runProviderEffect";
import {
  directEndpointRequestResolver,
  honestDirectEndpointCapabilities,
  inspectDirectEndpointCredential,
} from "./directEndpointSubscriptionOAuth";
import { subscriptionDescriptorIdOf } from "@octant/domain";
import { chatGptPlanModelsListing, isChatGptPlanDescriptor } from "./chatGptPlanProfile";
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
import { sendChatCompletionsTurn, type ChatCompletionsTurnResult } from "./openAiChatCompletions";
import {
  forOpenCodeGoConversation,
  makeOpenAiCompatibleEndpoint,
  markCompatibleModelVerified,
  probeModels,
  type CompatibleFetch,
  openAiCompatibleAuthStrategy,
  type CompatibleRequestAuthorization,
  type OpenAiCompatibleAuthStrategy,
  type OpenAiCompatibleEndpoint,
} from "./openAiCompatibleEndpoint";
import {
  selectCompatibleProtocol,
  type CompatibleProtocol,
  type CompatibleProtocolAttemptResult,
} from "./openAiProtocolSelection";
import {
  sendResponsesTurn,
  type ProtocolHistoryMessage,
  type ProtocolTurnEvent,
  type ProtocolTurnFailureMetadata,
  type ProtocolTurnResult,
} from "./openAiResponses";
import { capabilityEchoToolDefinition } from "./openAiToolEncoding";
import { carryModelContextWindowFacts } from "./modelContextWindowFacts";
import type { ProviderDriverRuntimeRegistry } from "./providerRuntimeRegistry";
import type { SubscriptionOAuthHost } from "@octant/provider-sdk/subscription-oauth";
import type { DirectoryOAuthHost } from "@octant/provider-sdk/directory-oauth";

/** The request profile the resolved credential selects, when it selects one. */
type CompatiblePlanProfile = "chatgpt-plan" | undefined;

function planProfileOf(options: OpenAiCompatibleDriverOptions): CompatiblePlanProfile {
  return isChatGptPlanDescriptor(subscriptionDescriptorIdOf(options.configuration))
    ? "chatgpt-plan"
    : undefined;
}

/**
 * The ChatGPT plan route speaks only the Responses protocol: its fixed wire
 * contract (`store:false`, `stream:true`, Responses input shape) cannot be
 * expressed as a Chat Completions request. Refusing here, before anything
 * leaves the process, keeps the module's guarantee that an unexpressible
 * request is typed and refused rather than sent under a protocol the plan
 * does not cover.
 */
function refuseChatCompletionsUnderPlan(
  profile: CompatiblePlanProfile,
  protocol: CompatibleProtocol,
): ProviderFailure | undefined {
  if (profile !== "chatgpt-plan" || protocol !== "chat-completions") return undefined;
  return failure("unsupported", "The ChatGPT plan route supports only the Responses API.");
}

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

export interface OpenAiCompatibleDriverProfile {
  readonly driverKind: "openai-compatible" | "azure-foundry";
  readonly authStrategy: OpenAiCompatibleAuthStrategy;
}

export interface OpenAiCompatibleDriverOptions {
  readonly instanceId: ProviderInstanceId;
  readonly octantVersion?: string;
  readonly configuration: OpenAiCompatibleProviderConfiguration;
  readonly runtimeRegistry: ProviderDriverRuntimeRegistry;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly fetch?: CompatibleFetch;
  readonly clock?: () => string;
  /** How long a model may send nothing before its request is given up, read as each request starts. */
  readonly modelSilenceMs?: (() => number) | undefined;
  /**
   * Driver identity and credential strategy. Defaults to the OpenAI-compatible
   * profile derived from the configuration. Azure AI Foundry reuses this driver
   * core with `azure-foundry` identity and `api-key` authentication.
   */
  readonly profile?: OpenAiCompatibleDriverProfile;
  /**
   * Host refresh and access for a subscription-oauth credential. Absent means
   * a stored pointer cannot be used; it is never sent as an API key.
   */
  readonly subscriptionOAuth?: SubscriptionOAuthHost;
  /**
   * A tenant kind's organization sign-in in place of a stored key, with the
   * kind's own audience and host list (Azure AI Foundry). When present the
   * instance sends only a directory bearer resolved per request, never a
   * stored value.
   */
  readonly directorySignIn?: DirectEndpointDirectoryOAuth;
  /**
   * The broker as a gateway's organization sign-in reaches it. A gateway
   * configured to sign in with its organization's own issuer sends only that
   * bearer; without a broker it reads `unavailable`, never a stored value.
   */
  readonly directoryOAuth?: DirectoryOAuthHost;
}

/** The organization sign-in this instance uses, if it uses one. */
function directorySignInOf(
  options: OpenAiCompatibleDriverOptions,
): DirectEndpointDirectoryOAuth | undefined {
  return (
    options.directorySignIn ?? gatewayDirectorySignIn(options.configuration, options.directoryOAuth)
  );
}

type CompatibleTurnResult = ProtocolTurnResult | ChatCompletionsTurnResult;

/**
 * An OpenAI-compatible endpoint as an Octant Harness endpoint, through the
 * provider-sdk harness endpoint port. The host's harness loop owns the
 * conversation, every tool call, retries, and what each request teaches about
 * its model's window; this driver supplies one request attempt over whichever
 * OpenAI protocol the endpoint speaks, its credential gate, and the per-model
 * Verify tools check.
 */
export function makeOpenAiCompatibleDriver(
  options: OpenAiCompatibleDriverOptions,
): HarnessEndpointDriver {
  const clock = options.clock ?? (() => new Date().toISOString());
  const profile: OpenAiCompatibleDriverProfile = options.profile ?? {
    driverKind: "openai-compatible",
    authStrategy: openAiCompatibleAuthStrategy(options.configuration),
  };
  const directory = directorySignInOf(options);
  return {
    kind: profile.driverKind,
    harnessEndpoint: {
      ...openAiCompatibleTransport(options, profile, clock),
      admitTurn: (turn, modelId) => admitTurn(options, turn, modelId),
    },
    probe: ({ instanceId }) =>
      instanceId !== options.instanceId
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.tryPromise({
            try: async () => {
              const observedAt = clock() as UtcTimestamp;
              if (directory !== undefined) {
                return probeDirectoryEndpoint(options, directory, profile, instanceId, observedAt);
              }
              const gate = await inspectDirectEndpointCredential({
                authentication: profile.authStrategy,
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
              const plainCredential = gate.kind === "plain" ? gate.credential : undefined;
              const endpoint = endpointFor(
                options,
                gate.kind === "oauth"
                  ? directEndpointRequestResolver(oauthResolverInput(options, profile, clock))
                  : plainCredential !== undefined && plainCredential.length > 0
                    ? { has: async () => true, resolve: async () => plainCredential }
                    : options.credentialResolver,
                profile,
              );
              // The plan route may not enumerate models; its profile reads that
              // answer as an honest "cannot list" state instead of a failure.
              const result = await probeModels(
                endpoint,
                undefined,
                planProfileOf(options) === "chatgpt-plan" ? chatGptPlanModelsListing : undefined,
              );
              // Do NOT run a generating tool-echo turn during routine probes:
              // FolderlessThreadService.#prepareTurnExecution calls driver.probe() before
              // every folderless turn, so a probe-time tool echo would add an
              // unadvertised paid request per turn and would only test the
              // first listed model while setting the provider-level
              // appManagedTools flag, enabling tools for unverified models.
              // Tool support is gated on per-model verification instead: a
              // person's "Verify tools" request records the model in the
              // host's verifiedToolModelIds, which outlives this probe. The
              // provider-level flag stays "unsupported" so one verified model
              // never unlocks tools for the other models of the profile.
              return recordProbe(options, profile, instanceId, result, observedAt);
            },
            catch: sanitizeFailure,
          }),
    verifyToolCapability: ({ instanceId, modelId }) =>
      instanceId !== options.instanceId
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.tryPromise({
            try: async () => {
              const { endpoint, plan } = await resolveEndpointAndPlan(
                options,
                directory,
                profile,
                clock,
              );
              // Propagate transport failures (auth, timeout, provider error)
              // so the user sees the actual error instead of a false
              // "unsupported" result.
              const toolSupport = await probeToolCapabilityForModel(
                options,
                endpoint,
                modelId,
                true,
                plan,
              );
              return {
                instanceId,
                modelId,
                appManagedTools: toolSupport,
              };
            },
            catch: sanitizeFailure,
          }),
  };
}

/** Whether the endpoint accepts this turn's input for the session's model. */
function admitTurn(
  options: OpenAiCompatibleDriverOptions,
  input: ProviderTurnInput,
  modelId: ProviderModelId,
): ProviderFailure | undefined {
  const observed = options.runtimeRegistry.observedState(options.instanceId);
  const model = observed?.models.find((candidate) => candidate.id === modelId);
  // Tool support is verified per model through the verify-model-tools command,
  // and the sender gates tool requests on the per-model verifiedToolModelIds
  // set alone, so one verified model does not unlock tools for the other
  // models of the same profile.
  const isVerifiedModel =
    observed?.verifiedToolModelIds?.some((id) => String(id) === String(modelId)) ?? false;
  const effectiveCapabilities = {
    ...(observed?.capabilities ?? initialCapabilities),
    appManagedTools: isVerifiedModel ? ("supported" as const) : ("unsupported" as const),
  };
  // The request carries images only; a document the model lists would be
  // dropped on the wire, so it is refused here instead.
  if (!sendsEveryAttachment(input.attachments)) {
    return failure("unsupported", "This endpoint sends attached images only.");
  }
  return validateFolderlessTurnInput(input, effectiveCapabilities, model);
}

interface CompatiblePlanContext {
  readonly profile: CompatiblePlanProfile;
  readonly subscriptionUsageGranted: boolean | undefined;
}

/**
 * Resolves the endpoint and active ChatGPT plan grant for a session or tool
 * verification check, failing closed before any network request when a
 * credential is missing, refused, or lacks plan usage.
 */
async function resolveEndpointAndPlan(
  options: OpenAiCompatibleDriverOptions,
  directory: DirectEndpointDirectoryOAuth | undefined,
  profile: OpenAiCompatibleDriverProfile,
  clock: () => string,
): Promise<{
  readonly endpoint: OpenAiCompatibleEndpoint;
  readonly plan: CompatiblePlanContext;
}> {
  if (directory !== undefined) {
    // The pointer is read once per session; the bearer is resolved for
    // every send, since a session outlives a token.
    return {
      endpoint: await directoryEndpointFor(options, directory, profile, clock),
      plan: { profile: undefined, subscriptionUsageGranted: undefined },
    };
  }
  const observedAt = clock();
  const gate = await inspectDirectEndpointCredential({
    authentication: profile.authStrategy,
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
    profile.authStrategy !== "none" &&
    (plainCredential === undefined || plainCredential.length === 0) &&
    gate.kind !== "oauth"
  ) {
    throw failure("unauthenticated", "The provider credential is missing or unavailable.");
  }
  const resolver =
    gate.kind === "oauth"
      ? directEndpointRequestResolver(oauthResolverInput(options, profile, clock))
      : plainCredential !== undefined && plainCredential.length > 0
        ? { has: async () => true, resolve: async () => plainCredential }
        : undefined;
  // The ChatGPT plan request profile applies when the resolved credential's
  // descriptor is the plan offer; plan usage is disabled when the sign-in
  // did not grant use of the subscription.
  return {
    endpoint: endpointFor(options, resolver, profile),
    plan: {
      profile: planProfileOf(options),
      subscriptionUsageGranted: gate.kind === "oauth" ? gate.subscriptionUsageGranted : undefined,
    },
  };
}

/**
 * The endpoint as the harness loop sees it: one request attempt over
 * whichever OpenAI protocol the endpoint speaks, sent once. The host retries
 * a failure that usually passes and keeps what the response or refusal
 * teaches about the model's window.
 */
function openAiCompatibleTransport(
  options: OpenAiCompatibleDriverOptions,
  profile: OpenAiCompatibleDriverProfile,
  clock: () => string,
): HarnessEndpointTransport {
  return {
    open: async () => {
      const { endpoint, plan } = await resolveEndpointAndPlan(
        options,
        directorySignInOf(options),
        profile,
        clock,
      );
      return sessionOver(options, endpoint, clock, plan);
    },
  };
}

interface SuccessfulRoute {
  readonly protocol: CompatibleProtocol;
  readonly streaming: boolean;
}

/** One harness session over an endpoint whose credential path is already settled. */
function sessionOver(
  options: OpenAiCompatibleDriverOptions,
  opened: OpenAiCompatibleEndpoint,
  clock: () => string,
  plan: {
    readonly profile: CompatiblePlanProfile;
    readonly subscriptionUsageGranted: boolean | undefined;
  },
): Awaited<ReturnType<HarnessEndpointTransport["open"]>> {
  let endpoint: OpenAiCompatibleEndpoint | undefined = opened;
  let lastRoute: SuccessfulRoute | undefined;
  // What each protocol's last successful call measured and billed. A
  // responses token count must not calibrate a request automatic mode may
  // send as chat completions.
  const calibration: Partial<Record<CompatibleProtocol, ObservedRequestCalibration>> = {};
  return {
    fits: (request) =>
      endpoint !== undefined &&
      // The plan preview forbids output caps. Skip the request before accounting.
      (request.maxOutputTokens === undefined || plan.profile !== "chatgpt-plan") &&
      requestFits(options, endpoint, request, calibration),
    send: async (request, stream) => {
      const active = endpoint;
      if (active === undefined) throw failure("protocol", "Provider session is not active.");
      // Stick to the protocol and stream mode that answered this session.
      // A small prediction must neither renegotiate nor recalibrate a normal turn.
      const pinned = request.maxOutputTokens === undefined ? undefined : lastRoute;
      const result = await sendCompatibleRequest(options, active, request, stream, plan, pinned);
      if (pinned === undefined) {
        lastRoute = {
          protocol: result.protocol,
          streaming: result.protocol === "responses" || result.streaming === "supported",
        };
        recordObservedTurn(options, result, clock);
      }
      if (pinned === undefined && result.usage !== undefined && result.usage.inputTokens > 0) {
        calibration[result.protocol] = {
          measured: JSON.stringify(estimateBody(request, result.protocol)).length,
          tokens: result.usage.inputTokens,
        };
      }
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
        ...(result.servedModelId === undefined ? {} : { servedModelId: result.servedModelId }),
      };
    },
    release: () => {
      endpoint = undefined;
    },
  };
}

/**
 * The wire split both OpenAI protocols expect: a trailing plain user message
 * is the turn's prompt, and a trailing results message continues a tool loop.
 * Results are sent once, from the conversation; passing them again as answers
 * would encode every result twice.
 */
function protocolInput(request: HarnessEndpointRequest): {
  readonly history: readonly ProtocolHistoryMessage[];
  readonly prompt: string;
  readonly promptImages?: ReadonlyArray<PromptImage>;
  readonly toolAnswers: readonly ProviderToolAnswer[] | undefined;
} {
  const last = request.history.at(-1);
  if (last?.role === "user" && last.toolResults === undefined) {
    // A turn's attachments ride on its own user message only.
    const promptImages = promptImagesOf(last.attachments);
    return {
      history: request.history.slice(0, -1),
      prompt: last.text,
      ...(promptImages.length === 0 ? {} : { promptImages }),
      toolAnswers: undefined,
    };
  }
  return {
    history: request.history,
    prompt: "",
    toolAnswers: [],
  };
}

async function sendCompatibleRequest(
  options: OpenAiCompatibleDriverOptions,
  endpoint: OpenAiCompatibleEndpoint,
  request: HarnessEndpointRequest,
  stream: {
    readonly signal: AbortSignal;
    readonly onEvent: (event: HarnessEndpointStreamEvent) => void;
  },
  plan: {
    readonly profile: "chatgpt-plan" | undefined;
    readonly subscriptionUsageGranted: boolean | undefined;
  } = { profile: undefined, subscriptionUsageGranted: undefined },
  pinned?: SuccessfulRoute,
): Promise<CompatibleTurnResult> {
  const { history, prompt, promptImages, toolAnswers } = protocolInput(request);
  const onEvent = (event: ProtocolTurnEvent) => {
    // Tool calls arrive on the result; the loop asks for them as a step.
    if (event.kind === "tool-call") return;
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
  };
  const shared = {
    endpoint: forOpenCodeGoConversation(endpoint, request.sessionId),
    ...(request.maxOutputTokens === undefined ? {} : { maxOutputTokens: request.maxOutputTokens }),
    modelId: request.modelId,
    history,
    prompt,
    ...(promptImages === undefined ? {} : { promptImages }),
    ...(request.system === undefined ? {} : { system: request.system }),
    ...(request.tools.length === 0 ? {} : { tools: request.tools }),
    ...(toolAnswers === undefined ? {} : { toolAnswers }),
    ...(plan.profile === undefined ? {} : { profile: plan.profile }),
    ...(plan.subscriptionUsageGranted === undefined
      ? {}
      : { subscriptionUsageGranted: plan.subscriptionUsageGranted }),
    signal: stream.signal,
    onEvent,
  };
  const { signal } = stream;
  return selectCompatibleProtocol({
    instanceId: options.instanceId,
    preference: pinned?.protocol ?? options.configuration.protocol,
    cache: protocolCache(options),
    attempt: async (protocol): Promise<CompatibleProtocolAttemptResult<CompatibleTurnResult>> => {
      // The plan profile never speaks Chat Completions: an explicit
      // chat-completions preference, or an auto fallback onto it, is refused
      // before anything leaves the process.
      const refusal = refuseChatCompletionsUnderPlan(plan.profile, protocol);
      if (refusal !== undefined) {
        return { ok: false, failure: refusal, accepted: false, outputStarted: false };
      }
      if (protocol === "chat-completions") {
        try {
          return {
            ok: true,
            value: await runProviderEffect(
              sendChatCompletionsTurn({
                ...shared,
                ...(pinned === undefined ? {} : { fixedStreaming: pinned.streaming }),
              }),
            ),
          };
        } catch (error) {
          return {
            ok: false,
            failure: signal.aborted
              ? failure("interrupted", "The provider request was cancelled.")
              : sanitizeFailure(error),
            accepted: false,
            outputStarted: false,
          };
        }
      }
      let metadata: ProtocolTurnFailureMetadata | undefined;
      try {
        return {
          ok: true,
          value: await runProviderEffect(
            sendResponsesTurn({
              ...shared,
              // Only OpenAI's own API on Responses runs a search whose terms
              // Octant knows; anywhere else the request leaves the tool out.
              ...(request.providerWebSearch !== undefined &&
              options.profile === undefined &&
              openAiOwnSearchOrigin(options.configuration) !== undefined
                ? { webSearch: true }
                : {}),
              // One stable key per harness session, so every step of the
              // conversation is routed to the same prompt cache.
              promptCacheKey: String(request.sessionId),
              onAttemptFailure: (value) => {
                metadata = value;
              },
            }),
          ),
        };
      } catch (error) {
        return {
          ok: false,
          failure: signal.aborted
            ? failure("interrupted", "The provider request was cancelled.")
            : sanitizeFailure(error),
          accepted: metadata?.accepted ?? false,
          outputStarted: metadata?.outputStarted ?? false,
          ...(metadata?.httpStatus === undefined ? {} : { httpStatus: metadata.httpStatus }),
        };
      }
    },
  });
}

function protocolCache(options: OpenAiCompatibleDriverOptions) {
  return {
    get: () => options.runtimeRegistry.compatibleProtocol(options.instanceId),
    set: (_instanceId: string, protocol: CompatibleProtocol) =>
      options.runtimeRegistry.setCompatibleProtocol(options.instanceId, protocol),
    delete: () => options.runtimeRegistry.clearCompatibleProtocol(options.instanceId),
    clear: () => options.runtimeRegistry.clearCompatibleProtocol(options.instanceId),
  };
}

/** What a successful response proves about the endpoint and its model. */
function recordObservedTurn(
  options: OpenAiCompatibleDriverOptions,
  result: CompatibleTurnResult,
  clock: () => string,
): void {
  const current = options.runtimeRegistry.observedState(options.instanceId);
  const models = markCompatibleModelVerified(
    current?.models ?? manualModels(options.configuration.manualModelIds),
    result.verifiedManualModelId ?? "",
  );
  options.runtimeRegistry.setObservedState({
    instanceId: options.instanceId,
    readiness: current?.readiness ?? "degraded",
    processState: "stopped",
    observedProtocol: result.protocol,
    ...(authStrategyOf(options) !== "none" ? { credentialStatus: "stored" } : {}),
    ...(current?.directoryBinding === undefined
      ? {}
      : { directoryBinding: current.directoryBinding }),
    models,
    capabilities: {
      ...capabilitiesFor(options),
      nativeAttachments: attachedImagesSupport(models),
      streaming: result.protocol === "chat-completions" ? result.streaming : "supported",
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

function oauthResolverInput(
  options: OpenAiCompatibleDriverOptions,
  profile: OpenAiCompatibleDriverProfile,
  clock: () => string,
) {
  return {
    authentication: profile.authStrategy,
    expectedDescriptorId: subscriptionDescriptorIdOf(options.configuration),
    credentialResolver: options.credentialResolver,
    instanceId: options.instanceId,
    host: options.subscriptionOAuth,
    now: () => Date.parse(clock()),
    baseUrl: options.configuration.baseUrl,
  };
}

function authStrategyOf(options: OpenAiCompatibleDriverOptions): OpenAiCompatibleAuthStrategy {
  return options.profile?.authStrategy ?? openAiCompatibleAuthStrategy(options.configuration);
}

function endpointFor(
  options: OpenAiCompatibleDriverOptions,
  credentialResolver: ProviderCredentialResolver | undefined,
  profile: OpenAiCompatibleDriverProfile,
  requestAuthorization?: CompatibleRequestAuthorization,
): OpenAiCompatibleEndpoint {
  return makeOpenAiCompatibleEndpoint({
    instanceId: options.instanceId,
    octantVersion: options.octantVersion ?? "0.0.0-dev",
    configuration: options.configuration,
    authStrategy: profile.authStrategy,
    ...(credentialResolver === undefined ? {} : { credentialResolver }),
    ...(requestAuthorization === undefined ? {} : { requestAuthorization }),
    modelSilenceMs: options.modelSilenceMs,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
}

/**
 * The endpoint for a directory sign-in: no stored value is ever sent, and
 * each request resolves its own bearer. A missing or unreadable pointer, or a
 * store that cannot be reached, refuses before any request.
 */
async function directoryEndpointFor(
  options: OpenAiCompatibleDriverOptions,
  directory: DirectEndpointDirectoryOAuth,
  profile: OpenAiCompatibleDriverProfile,
  clock: () => string,
): Promise<OpenAiCompatibleEndpoint> {
  const pointer = await readDirectoryPointer(options.credentialResolver, options.instanceId);
  if (pointer.kind === "refused") throw refusedFailure(pointer.refusal);
  return endpointFor(
    options,
    undefined,
    profile,
    directoryRequestAuthorization({
      credential: pointer.credential,
      directory,
      now: () => Date.parse(clock()),
    }),
  );
}

/**
 * The authenticated probe of a directory sign-in. Every refusal, whether the
 * pointer, the broker, or the endpoint gave it, reads as its own readiness
 * and reason with nothing claimed; the binding it checked is recorded.
 */
async function probeDirectoryEndpoint(
  options: OpenAiCompatibleDriverOptions,
  directory: DirectEndpointDirectoryOAuth,
  profile: OpenAiCompatibleDriverProfile,
  instanceId: ProviderInstanceId,
  observedAt: UtcTimestamp,
): Promise<ProviderObservedState> {
  const binding = observedDirectoryBinding(directory.endpoint);
  let result: Awaited<ReturnType<typeof probeModels>>;
  try {
    const endpoint = await directoryEndpointFor(options, directory, profile, () => observedAt);
    result = await probeModels(endpoint);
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
  return recordProbe(options, profile, instanceId, result, observedAt, binding);
}

/** A probe that reached the endpoint, as readiness records it. */
function recordProbe(
  options: OpenAiCompatibleDriverOptions,
  profile: OpenAiCompatibleDriverProfile,
  instanceId: ProviderInstanceId,
  result: Awaited<ReturnType<typeof probeModels>>,
  observedAt: UtcTimestamp,
  directoryBinding?: ProviderObservedState["directoryBinding"],
): ProviderObservedState {
  const prior = options.runtimeRegistry.observedState(instanceId);
  const probe = decodeProviderObservedState({
    instanceId,
    readiness: result.readiness,
    processState: "stopped",
    ...(profile.authStrategy !== "none" ? { credentialStatus: "stored" } : {}),
    ...(directoryBinding === undefined ? {} : { directoryBinding }),
    // What requests taught about each model's window, and a
    // person's override, outlive the probe a folderless turn runs first.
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

// Probe tool support by sending a minimal turn with the
// octant_capability_echo tool (P2 #7). The probe uses the same protocol
// selection/fallback path as real turns (P2 #3) and forces tool use with
// tool_choice: "required" so a model that supports tools but would otherwise
// answer normally still proves tool support (P2 #4). Any failure or non-tool
// response leaves tool support at the default ("unsupported") so the probe
// never fails the whole provider setup just because tool calling is unavailable.
async function probeToolCapabilityForModel(
  options: OpenAiCompatibleDriverOptions,
  endpoint: OpenAiCompatibleEndpoint,
  modelId: ProviderModelId,
  propagateFailures = false,
  plan: CompatiblePlanContext = { profile: undefined, subscriptionUsageGranted: undefined },
): Promise<"supported" | "unsupported"> {
  const echoTool = capabilityEchoToolDefinition();
  const probeEndpoint = forOpenCodeGoConversation(endpoint);
  const cache = {
    get: () => options.runtimeRegistry.compatibleProtocol(options.instanceId),
    set: (_instanceId: string, protocol: CompatibleProtocol) =>
      options.runtimeRegistry.setCompatibleProtocol(options.instanceId, protocol),
    delete: () => options.runtimeRegistry.clearCompatibleProtocol(options.instanceId),
    clear: () => options.runtimeRegistry.clearCompatibleProtocol(options.instanceId),
  };
  try {
    const result = await selectCompatibleProtocol({
      instanceId: options.instanceId,
      preference: options.configuration.protocol,
      cache,
      attempt: async (protocol): Promise<CompatibleProtocolAttemptResult<CompatibleTurnResult>> => {
        // The probe speaks only the protocols the active request profile
        // permits; the ChatGPT plan route supports only Responses, and its
        // usage refusal must be checked by the Responses sender too.
        const refusal = refuseChatCompletionsUnderPlan(plan.profile, protocol);
        if (refusal !== undefined) {
          return { ok: false, failure: refusal, accepted: false, outputStarted: false };
        }
        if (protocol === "chat-completions") {
          const exit = await Effect.runPromiseExit(
            sendChatCompletionsTurn({
              endpoint: probeEndpoint,
              modelId,
              history: [],
              prompt: "echo ready",
              tools: [echoTool],
              toolChoice: "required",
            }),
          );
          if (Exit.isSuccess(exit)) {
            return { ok: true, value: exit.value };
          }
          const typedFailure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
          return protocolFailure(typedFailure ?? exit.cause);
        }
        // Capture attempt metadata (httpStatus, accepted, outputStarted) via
        // onAttemptFailure so selectCompatibleProtocol can decide whether chat
        // fallback is permitted. Without httpStatus, a 404 from an endpoint
        // that only implements /chat/completions would not qualify for
        // fallback and Verify tools would report unsupported even though
        // chat-completions tool calling works.
        let metadata: ProtocolTurnFailureMetadata | undefined;
        const exit = await Effect.runPromiseExit(
          sendResponsesTurn({
            endpoint: probeEndpoint,
            modelId,
            history: [],
            prompt: "echo ready",
            tools: [echoTool],
            toolChoice: "required",
            ...(plan.profile === undefined ? {} : { profile: plan.profile }),
            ...(plan.subscriptionUsageGranted === undefined
              ? {}
              : { subscriptionUsageGranted: plan.subscriptionUsageGranted }),
            onAttemptFailure: (value) => {
              metadata = value;
            },
          }),
        );
        if (Exit.isSuccess(exit)) {
          return { ok: true, value: exit.value };
        }
        const typedFailure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
        return protocolFailure(typedFailure ?? exit.cause, metadata);
      },
    });
    return result.terminal === "tool-calls" ? "supported" : "unsupported";
  } catch (error) {
    // When propagateFailures is set (explicit Verify tools action), surface
    // transport failures (auth, timeout, provider error) instead of
    // converting them into a "unsupported" capability result. The caller
    // maps these to a user-visible error.
    if (propagateFailures) throw error;
    return "unsupported";
  }
}

function protocolFailure(
  error: unknown,
  metadata?: ProtocolTurnFailureMetadata,
): {
  ok: false;
  failure: ProviderFailure;
  accepted: boolean;
  outputStarted: boolean;
  httpStatus?: number;
} {
  const failure = sanitizeFailure(error);
  return {
    ok: false,
    failure,
    accepted: metadata?.accepted ?? false,
    outputStarted: metadata?.outputStarted ?? false,
    ...(metadata?.httpStatus === undefined ? {} : { httpStatus: metadata.httpStatus }),
  };
}

/**
 * What this endpoint can do before a turn proves more. Its provider's own web
 * search is reported only on OpenAI's own API on Responses, the one origin
 * where Octant knows whose search runs the query.
 */
function capabilitiesFor(options: OpenAiCompatibleDriverOptions): ProviderCapabilities {
  return options.profile !== undefined || openAiOwnSearchOrigin(options.configuration) === undefined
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

/**
 * Whether a request fits the endpoint as the protocol that may be sent would
 * send it. The measured body carries the system prompt, every message including
 * tool payloads, and the tool schemas, so the estimate matches that protocol.
 *
 * When the last call on that protocol reported how many input tokens it billed,
 * that figure calibrates the measurement. Automatic mode may abandon a cached
 * responses route for chat completions, so that decision uses the chat estimate
 * and the chat calibration — never a ratio learned from a responses call.
 */
function requestFits(
  options: OpenAiCompatibleDriverOptions,
  endpoint: OpenAiCompatibleEndpoint,
  request: HarnessEndpointRequest,
  calibration: Partial<Record<CompatibleProtocol, ObservedRequestCalibration>>,
): boolean {
  const body = compatibleEstimateBody(request);
  if (Buffer.byteLength(JSON.stringify(body), "utf8") > endpoint.limits.requestBodyBytes) {
    return false;
  }
  const model = options.runtimeRegistry
    .observedState(options.instanceId)
    ?.models.find((candidate) => String(candidate.id) === String(request.modelId));
  const contextLimit =
    model === undefined ? undefined : resolveModelContextWindow(model)?.contextWindow;
  if (contextLimit === undefined) return true;
  return contextProtocols(options).every((protocol) =>
    contextEstimateFits(request, protocol, calibration[protocol], contextLimit),
  );
}

/**
 * The protocol a pre-send context check can honestly judge. A fixed preference
 * is only itself. Automatic mode may still switch a cached responses route to
 * chat completions, so the check judges the chat estimate.
 */
function contextProtocols(options: OpenAiCompatibleDriverOptions): readonly CompatibleProtocol[] {
  const preference = options.configuration.protocol;
  if (preference === "chat-completions" || preference === "responses") return [preference];
  return ["chat-completions"];
}

function contextEstimateFits(
  request: HarnessEndpointRequest,
  protocol: CompatibleProtocol,
  calibration: ObservedRequestCalibration | undefined,
  contextLimit: number,
): boolean {
  const measured = JSON.stringify(estimateBody(request, protocol)).length;
  const bytesPerToken =
    calibration !== undefined && calibration.tokens > 0 && calibration.measured > 0
      ? calibration.measured / calibration.tokens
      : 4;
  return measured / bytesPerToken <= contextLimit;
}

/** The bytes one call measured and the input tokens the endpoint billed for it. */
interface ObservedRequestCalibration {
  readonly measured: number;
  readonly tokens: number;
}

function estimateBody(
  request: HarnessEndpointRequest,
  protocol: CompatibleProtocol,
): Record<string, unknown> {
  return protocol === "responses"
    ? responsesEstimateBody(request)
    : compatibleEstimateBody(request);
}

/**
 * The same responses-shaped proxy a calibration measurement and a later fit
 * check share. It is not the wire body; both sides must use this function so
 * a responses token count is never paired with a chat-completions estimate.
 */
function responsesEstimateBody(request: HarnessEndpointRequest): Record<string, unknown> {
  const { history, prompt, promptImages, toolAnswers } = protocolInput(request);
  const includeUserPrompt = !(prompt.length === 0 && toolAnswers !== undefined);
  const input = [
    ...history.flatMap((entry) => {
      if (entry.toolResults !== undefined && entry.toolCalls === undefined) {
        return entry.toolResults.map((result) => ({
          type: "function_call_output" as const,
          call_id: result.toolCallId,
          output: result.resultJson,
        }));
      }
      return [
        {
          role: entry.role,
          content:
            entry.role === "user"
              ? responsesUserContent(entry.text, promptImagesOf(entry.attachments))
              : entry.text,
        },
        ...(entry.toolCalls === undefined
          ? []
          : entry.toolCalls.map((call) => ({
              type: "function_call" as const,
              call_id: call.toolCallId,
              name: call.toolName,
              arguments: call.argumentsJson,
            }))),
        ...(entry.toolResults === undefined
          ? []
          : entry.toolResults.map((result) => ({
              type: "function_call_output" as const,
              call_id: result.toolCallId,
              output: result.resultJson,
            }))),
      ];
    }),
    ...(includeUserPrompt
      ? [{ role: "user" as const, content: responsesUserContent(prompt, promptImages) }]
      : []),
    ...(toolAnswers === undefined
      ? []
      : toolAnswers.map((answer) => ({
          type: "function_call_output" as const,
          call_id: answer.requestId,
          output: answer.resultJson,
        }))),
  ];
  return {
    model: request.modelId,
    ...(request.system === undefined ? {} : { instructions: request.system }),
    input,
    stream: true,
    store: false,
    ...(request.maxOutputTokens === undefined
      ? {}
      : { max_output_tokens: request.maxOutputTokens }),
    prompt_cache_key: String(request.sessionId),
    ...(request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map((tool) => ({
            type: "function",
            name: tool.name,
            parameters: tool.inputSchema,
          })),
        }),
  };
}

function compatibleEstimateBody(request: HarnessEndpointRequest): Record<string, unknown> {
  const messages = [
    ...(request.system === undefined ? [] : [{ role: "system", content: request.system }]),
    ...request.history.flatMap((entry): Record<string, unknown>[] => {
      if (entry.toolResults !== undefined) {
        return [
          ...entry.toolResults.map((result) => ({
            role: "tool",
            tool_call_id: result.toolCallId,
            content: result.resultJson,
          })),
          ...chatCompletionsToolImages(entry.toolResults),
        ];
      }
      return [
        entry.toolCalls === undefined
          ? {
              role: entry.role,
              content: chatCompletionsUserContent(entry.text, promptImagesOf(entry.attachments)),
            }
          : {
              role: entry.role,
              content: entry.text,
              tool_calls: entry.toolCalls.map((call) => ({
                id: call.toolCallId,
                type: "function",
                function: { name: call.toolName, arguments: call.argumentsJson },
              })),
            },
      ];
    }),
  ];
  const tools =
    request.tools.length === 0
      ? {}
      : { tools: request.tools.map((tool) => ({ type: "function", function: tool })) };
  return {
    model: request.modelId,
    messages,
    stream: true,
    ...tools,
    ...(request.maxOutputTokens === undefined
      ? {}
      : { max_completion_tokens: request.maxOutputTokens }),
  };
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
