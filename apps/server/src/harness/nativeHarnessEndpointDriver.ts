import { randomUUID } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import {
  decodeProviderFailure,
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderModelId,
} from "@octant/contracts";
import { resolveModelContextWindow } from "@octant/domain/model-context-window";
import type { ProviderActiveSessionHandle } from "@octant/provider-sdk/runtime-lifecycle";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import type {
  HarnessEndpointDriver,
  HarnessEndpointRequest,
  HarnessEndpointResponse,
  HarnessEndpointTransport,
} from "@octant/provider-sdk/harness-endpoint";
import { Effect } from "effect";
import { sendWithEndpointRetry } from "../providers/endpointRetry";
import {
  learnFromEndpointRequest,
  type EndpointRequestOutcome,
} from "../providers/modelContextWindowFacts";
import type { ProviderRuntimeRegistry } from "../providers/providerRuntimeRegistry";
import type { NativeHarnessEndpointHooks } from "./nativeHarnessEndpointRegistry";
import type { NativeHarnessSendContext } from "./nativeHarnessTransport";
import {
  createNativeHarnessConnection,
  sortToolDefinitionsByName,
  UnusedBackgroundSummaries,
} from "./nativeHarnessLoop";
import {
  MemoryNativeHarnessTranscriptStore,
  type NativeHarnessTranscriptStore,
} from "./nativeHarnessTranscriptStore";

/** What the host lends a harness endpoint driver's sessions. */
export interface NativeHarnessEndpointHost {
  readonly instanceId: ProviderInstanceId;
  readonly runtimeRegistry: ProviderRuntimeRegistry;
  /** Where the sessions keep their conversation; shared so a later turn resumes an earlier one. */
  readonly transcripts?: NativeHarnessTranscriptStore;
  /**
   * How requests are retried, where the lead goes when its model stays down,
   * and where what a request teaches about its model's window is kept.
   */
  readonly harness?: NativeHarnessEndpointHooks;
  /**
   * `host-resumable` lets a Chat or Work follow-up continue the previous
   * turn's session instead of rebuilding its history (see the provider-sdk
   * `conversationOwnership`). The OpenAI-compatible, Anthropic-compatible and
   * Azure AI Foundry endpoints continue; Ollama has stayed `host`, the default.
   */
  readonly conversationOwnership?: "host" | "host-resumable";
  readonly clock?: () => string;
  readonly correlationId?: () => string;
  readonly onConnectionReleased?: () => void;
}

/**
 * Runs a driver that supplies only an endpoint through the provider-sdk
 * harness endpoint port. The host owns what the driver cannot reach: the
 * agent loop and its journal, retries around each request, what each request
 * teaches about its model's window, the registry another instance's lead
 * falls back through, and the instance's session count. The driver keeps its
 * probe, verification, and authentication.
 */
export function runOnNativeHarness(
  driver: HarnessEndpointDriver,
  host: NativeHarnessEndpointHost,
): ProviderDriver {
  const { harnessEndpoint, ...ownCapabilities } = driver;
  const clock = host.clock ?? (() => new Date().toISOString());
  const correlationId = host.correlationId ?? randomUUID;
  const transcripts = host.transcripts ?? new MemoryNativeHarnessTranscriptStore();
  const transport = hostedTransport(harnessEndpoint, host);
  // Every turn acquires its own connection, and its session stops at turn
  // end, so a background summary that went unused is remembered past both.
  const unusedBackgroundSummaries =
    host.harness?.unusedBackgroundSummaries ?? new UnusedBackgroundSummaries();
  // The host refuses tools for a model it holds no Verify tools record for
  // before the driver is asked, so a driver whose own verdict admits every
  // turn still cannot hand Octant's tools to an unverified model.
  const admitTurn: HarnessEndpointDriver["harnessEndpoint"]["admitTurn"] = (turn, modelId) =>
    refusesUnverifiedTools(host, turn.tools.length, modelId) ??
    harnessEndpoint.admitTurn(turn, modelId);
  // Registered retrying, so a lead that falls back onto this endpoint gets the
  // same recovery its own sessions do.
  host.harness?.endpoints?.register(host.instanceId, { open: transport.open, admitTurn });

  return {
    ...ownCapabilities,
    conversationOwnership: host.conversationOwnership ?? "host",
    acquire: ({ instanceId, projectRoot, mode }) => {
      if (String(instanceId) !== String(host.instanceId)) {
        return Effect.fail(
          failure("invalid-configuration", "Provider instance does not match driver."),
        );
      }
      // The harness scopes its tools by mode, so a connection without one is refused.
      if (mode === undefined) {
        return Effect.fail(
          failure("invalid-configuration", "This provider requires an explicit product mode."),
        );
      }
      if (!isAbsolute(projectRoot) || resolve(projectRoot) !== projectRoot) {
        return Effect.fail(
          failure(
            "invalid-configuration",
            "Provider Project root must be an absolute normalized path.",
          ),
        );
      }
      const activeSessions: ProviderActiveSessionHandle[] = [];
      return createNativeHarnessConnection({
        instanceId: host.instanceId,
        driverKind: driver.kind,
        projectRoot,
        mode,
        transport,
        transcripts,
        ...(host.harness?.leadFallback === undefined
          ? {}
          : { leadFallback: host.harness.leadFallback }),
        ...(host.harness?.ownSearchOn === undefined
          ? {}
          : {
              ownSearchOn: ({ providerInstanceId }) =>
                host.harness?.ownSearchOn?.(providerInstanceId) === true,
            }),
        ...(host.harness?.providerSearch === undefined
          ? {}
          : { providerSearch: host.harness.providerSearch }),
        ...(host.harness?.backgroundCompaction === undefined
          ? {}
          : { backgroundCompaction: host.harness.backgroundCompaction }),
        unusedBackgroundSummaries,
        admitTurn,
        contextWindow: (modelId) => {
          const model = host.runtimeRegistry
            .observedState(host.instanceId)
            ?.models.find((candidate) => String(candidate.id) === String(modelId));
          return model === undefined ? undefined : resolveModelContextWindow(model)?.contextWindow;
        },
        modelPrice: (target) =>
          host.runtimeRegistry
            .observedState(target.providerInstanceId)
            ?.models.find((candidate) => String(candidate.id) === String(target.modelId))
            ?.priceOverride,
        onSessionCountChange: (delta) => {
          if (delta > 0) {
            activeSessions.push(host.runtimeRegistry.beginActiveSession(host.instanceId));
          } else {
            activeSessions.pop()?.end();
          }
        },
        ...(host.onConnectionReleased === undefined
          ? {}
          : { onReleased: host.onConnectionReleased }),
        clock,
        correlationId,
      });
    },
  };
}

/**
 * The endpoint as the host runs it: every request sent again, on the host's
 * policy, while its failure usually passes, and what each attempt teaches
 * about its model's window kept in the live observation and the host's
 * memory. A refusal is learned from before the loop shrinks and resends, so
 * the shrink is measured against the window the endpoint named.
 */
function hostedTransport(
  endpoint: HarnessEndpointTransport,
  host: NativeHarnessEndpointHost,
): HarnessEndpointTransport {
  return {
    open: async (modelId) => {
      const session = await endpoint.open(modelId);
      return {
        fits: (request) => session.fits(request),
        send: (request, stream: NativeHarnessSendContext) => {
          // Repeating a charged background request would spend more than the person opted into.
          if (stream.prediction) return session.send(request, stream);
          // What the endpoint reports is untrusted and the observation it
          // lands in is schema-checked, so a lesson the host cannot keep (a
          // blank or overlong model name, a fractional token count) is
          // dropped; it never turns the request it came with into a failure.
          const learn = (outcome: EndpointRequestOutcome) => {
            try {
              learnFromEndpointRequest({
                runtimeRegistry: host.runtimeRegistry,
                instanceId: host.instanceId,
                modelId: request.modelId,
                outcome,
                memory: host.harness?.contextWindows,
              });
            } catch {
              // The request's own outcome stands without the lesson.
            }
          };
          return sendWithEndpointRetry({
            signal: stream.signal,
            onEvent: stream.onEvent,
            options: {
              ...(host.harness?.limits === undefined
                ? {}
                : { maxAttempts: host.harness.limits().requestTries }),
              ...host.harness?.retry,
            },
            attempt: async (attempt) => {
              let response: HarnessEndpointResponse;
              try {
                // The host announces its own retries; a notice the driver
                // streams would report a retry the host never ran, or report
                // one twice.
                response = await session.send(
                  withSearchStillGranted(request, host, stream.liveSessionId),
                  {
                    signal: attempt.signal,
                    onEvent: (event) => {
                      if (event.kind !== "retrying") attempt.onEvent(event);
                    },
                  },
                );
              } catch (error) {
                const refusal = decodedFailure(error);
                if (refusal !== undefined) learn({ kind: "refused", failure: refusal });
                throw error;
              }
              learn({
                kind: "completed",
                servedModelId: servedModelName(response.servedModelId),
                usedTokens:
                  response.usage === undefined
                    ? undefined
                    : response.usage.inputTokens + response.usage.outputTokens,
              });
              return response;
            },
          });
        },
        release: () => session.release(),
      };
    },
  };
}

/**
 * The request as one attempt may send it. A retry waits out its backoff
 * while the turn's level can drop or its thread be marked, so each attempt
 * asks the turn's grant again for this endpoint: a request whose grant is now
 * withdrawn goes without the provider's own search, with the turn's own
 * `web-search` in its place when it has one. An attempt never gains the
 * provider's search; the loop withdraws it for the rest of the turn on its
 * next request.
 */
function withSearchStillGranted(
  request: HarnessEndpointRequest,
  host: NativeHarnessEndpointHost,
  liveSessionId = request.sessionId,
): HarnessEndpointRequest {
  if (request.providerWebSearch !== true) return request;
  const asked = host.harness?.providerSearch?.now(liveSessionId, host.instanceId);
  if (asked === undefined || asked.status === "untracked" || asked.grant !== undefined) {
    return request;
  }
  const { providerWebSearch: _withdrawn, ...withoutSearch } = request;
  const webSearchTool = asked.webSearchTool;
  return webSearchTool === undefined ||
    withoutSearch.tools.some((tool) => tool.name === webSearchTool.name)
    ? withoutSearch
    : {
        ...withoutSearch,
        tools: sortToolDefinitionsByName([...withoutSearch.tools, webSearchTool]),
      };
}

/** The served model name as the catalogue keeps it, or undefined when it is blank or longer than 256 characters. */
function servedModelName(reported: string | undefined): string | undefined {
  const trimmed = reported?.trim();
  return trimmed === undefined || trimmed.length === 0 || trimmed.length > 256
    ? undefined
    : trimmed;
}

function decodedFailure(error: unknown): ProviderFailure | undefined {
  try {
    return decodeProviderFailure(error);
  } catch {
    return undefined;
  }
}

/**
 * Tools go only to a model a person verified on this instance. The record is
 * per model, as for every direct endpoint, so one verified model never
 * unlocks tools for its siblings.
 */
function refusesUnverifiedTools(
  host: NativeHarnessEndpointHost,
  toolCount: number,
  modelId: ProviderModelId,
): ProviderFailure | undefined {
  if (toolCount === 0) return undefined;
  const verified = host.runtimeRegistry
    .observedState(host.instanceId)
    ?.verifiedToolModelIds?.some((candidate) => String(candidate) === String(modelId));
  return verified === true
    ? undefined
    : failure("unsupported", "App-managed tools are unsupported.");
}

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}
