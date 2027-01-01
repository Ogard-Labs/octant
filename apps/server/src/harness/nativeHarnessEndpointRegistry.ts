import type {
  OctantHarnessSettings,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderToolDefinition,
  ProviderTurnInput,
} from "@octant/contracts";
import type { ProviderHarnessEndpoint } from "@octant/provider-sdk/harness-endpoint";
import type { EndpointRetryOptions } from "../providers/endpointRetry";
import type { ModelContextWindowMemory } from "../providers/modelContextWindowFacts";
import type { UnusedBackgroundSummaries } from "./nativeHarnessLoop";
import type {
  NativeHarnessLeadFallback,
  NativeHarnessProviderSearchDecisions,
} from "./nativeHarnessTransport";

/** A direct endpoint as another instance's lead can reach it when its own model is down. */
export type NativeHarnessEndpoint = ProviderHarnessEndpoint;

/**
 * The direct endpoints this host runs, by provider instance. A lead whose
 * model keeps failing may continue on a model of a different instance; the
 * registry is how that instance's transport is found without the loop
 * knowing any driver. `runOnNativeHarness` registers a driver's endpoint
 * when the driver is built and replaces the entry when it is rebuilt.
 */
export class NativeHarnessEndpointRegistry {
  readonly #endpoints = new Map<string, NativeHarnessEndpoint>();

  register(instanceId: ProviderInstanceId, endpoint: NativeHarnessEndpoint): void {
    this.#endpoints.set(String(instanceId), endpoint);
  }

  get(instanceId: ProviderInstanceId): NativeHarnessEndpoint | undefined {
    return this.#endpoints.get(String(instanceId));
  }
}

/**
 * Where each session's provider-search grant is decided while its turn runs.
 * The composition tracks a session when its turn is sent with a grant; the
 * session's loop asks before each request and releases it when it ends.
 */
export class NativeHarnessProviderSearchGrants implements NativeHarnessProviderSearchDecisions {
  readonly #tracked = new Map<
    string,
    {
      readonly decide: (
        providerInstanceId: ProviderInstanceId,
      ) => ProviderTurnInput["providerWebSearch"];
      readonly webSearchTool: ProviderToolDefinition | undefined;
    }
  >();

  /**
   * Decides the session's grant from now on, for whichever endpoint a request
   * goes to, with the turn's own `web-search` (if any) to offer in its place.
   */
  track(
    sessionId: ProviderSessionId,
    decide: (providerInstanceId: ProviderInstanceId) => ProviderTurnInput["providerWebSearch"],
    webSearchTool: ProviderToolDefinition | undefined,
  ): void {
    this.#tracked.set(String(sessionId), { decide, webSearchTool });
  }

  now(
    sessionId: ProviderSessionId,
    providerInstanceId: ProviderInstanceId,
  ): ReturnType<NativeHarnessProviderSearchDecisions["now"]> {
    const tracked = this.#tracked.get(String(sessionId));
    return tracked === undefined
      ? { status: "untracked" }
      : {
          status: "decided",
          grant: tracked.decide(providerInstanceId),
          webSearchTool: tracked.webSearchTool,
        };
  }

  release(sessionId: ProviderSessionId): void {
    this.#tracked.delete(String(sessionId));
  }
}

/** What the server hands the harness that runs a direct endpoint so it can retry, fall back, and learn. */
export interface NativeHarnessEndpointHooks {
  readonly endpoints?: NativeHarnessEndpointRegistry;
  readonly leadFallback?: NativeHarnessLeadFallback;
  /** Whether an instance a lead falls back to runs the provider's own web search. */
  readonly ownSearchOn?: (instanceId: ProviderInstanceId) => boolean;
  /** Each running turn's provider-search grant as the host decides it now. */
  readonly providerSearch?: NativeHarnessProviderSearchDecisions;
  /**
   * The harness's own limits as Settings has them at this moment. Each request
   * reads how often it is tried and how long its model may be silent as it
   * starts, so a change applies to the next one and never to one on its way.
   * Absent, the defaults.
   */
  readonly limits?: () => OctantHarnessSettings;
  /** A test replaces the clock and the random source so no real time passes. */
  readonly retry?: EndpointRetryOptions;
  /** Where what a request teaches about its model's window is kept past the session. */
  readonly contextWindows?: ModelContextWindowMemory;
  /** Whether the person turned background compaction on; absent reads as off. */
  readonly backgroundCompaction?: (providerInstanceId: ProviderInstanceId) => boolean;
  /**
   * The host's memory of background summaries that went unused, shared by
   * every driver, so neither a session stopped at turn end nor a driver built
   * again forgets it.
   */
  readonly unusedBackgroundSummaries?: UnusedBackgroundSummaries;
}

/** How long a model may be silent under these hooks, for the driver that reads its stream. */
export function modelSilenceMsFrom(
  hooks: Pick<NativeHarnessEndpointHooks, "limits"> | undefined,
): (() => number) | undefined {
  const limits = hooks?.limits;
  return limits === undefined ? undefined : () => limits().modelSilenceSeconds * 1_000;
}
