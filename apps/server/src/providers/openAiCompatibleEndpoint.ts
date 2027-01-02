import { randomUUID } from "node:crypto";
import {
  decodeProviderFailure,
  type OpenAiCompatibleProviderConfiguration,
  type ProviderFailure,
  type ProviderInputModality,
  type ProviderModel,
  type ProviderReadiness,
  type ProviderSessionId,
} from "@octant/contracts";
import { readDirectoryOAuthCredential } from "@octant/provider-sdk/directory-oauth";
import type { ProviderCredentialLease, ProviderCredentialResolver } from "./credentialBrokerClient";
import { CONTEXT_OVERFLOW_FAILURE_MESSAGE } from "./contextOverflowRefusal";
import { modelFetch } from "./modelFetch";
import { acquireProviderCredential, reportKeyRejection } from "./providerApiKeyPool";
import {
  readReportedInputModalities,
  resolveModelInputModalities,
} from "@octant/domain/model-context-window";
import { trimTrailingSlashes } from "@octant/domain/trim-trailing";

const MAX_RETRY_AFTER_MS = 3_600_000;
const DEFAULT_LIMITS: CompatibleHttpLimits = {
  connectionTimeoutMs: 10_000,
  requestBodyBytes: 1_048_576,
  // A streamed token comes with a few hundred bytes around it, so an answer is
  // many times its own text.
  responseBodyBytes: 16_777_216,
  streamIdleTimeoutMs: 120_000,
};

export interface CompatibleHttpLimits {
  readonly connectionTimeoutMs: number;
  readonly requestBodyBytes: number;
  readonly responseBodyBytes: number;
  readonly streamIdleTimeoutMs: number;
}

export type OpenAiCompatibleAuthStrategy = "bearer" | "api-key" | "none";

/**
 * How a configuration's own credential travels. An organization sign-in's
 * bearer travels as `Authorization: Bearer`, but only through a caller's
 * per-request authorization, never from the store.
 */
export function openAiCompatibleAuthStrategy(
  configuration: OpenAiCompatibleProviderConfiguration,
): OpenAiCompatibleAuthStrategy {
  return configuration.authentication === "directory-oauth"
    ? "bearer"
    : configuration.authentication;
}

export interface OpenAiCompatibleEndpointOptions {
  readonly instanceId: string;
  /** The running harness version, supplied by the host for its model endpoint. */
  readonly octantVersion?: string;
  readonly configuration: OpenAiCompatibleProviderConfiguration;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly fetch?: CompatibleFetch;
  readonly limits?: Partial<CompatibleHttpLimits>;
  /**
   * How long the model may send nothing, before its first byte and between any
   * two, in place of `limits.streamIdleTimeoutMs`. Read as each request starts,
   * so a change in Settings needs no restart and never touches a running request.
   */
  readonly modelSilenceMs?: (() => number) | undefined;
  /**
   * Credential header strategy. Defaults to the OpenAI-compatible
   * configuration's authentication mode. Azure AI Foundry reuses this wire
   * adapter with `api-key` so it sends the documented `api-key` header instead
   * of `Authorization: Bearer` without forking the shared endpoint.
   */
  readonly authStrategy?: OpenAiCompatibleAuthStrategy;
  /**
   * A credential the caller resolves around each request in place of a
   * stored key, such as a directory sign-in's bearer. When present it
   * replaces the strategy's key lookup.
   */
  readonly requestAuthorization?: CompatibleRequestAuthorization;
}

/**
 * Runs one request with a credential the caller resolves for it. It is handed
 * a function that sends the request once with the headers it names; it may
 * send again after renewing the credential, and answers with the response to
 * read or rejects with a provider failure in the caller's own words.
 */
export type CompatibleRequestAuthorization = (
  send: (headers: Readonly<Record<string, string>>) => Promise<Response>,
) => Promise<Response>;

export interface OpenAiCompatibleEndpoint {
  readonly instanceId: string;
  readonly openCodeGo?: { readonly userAgent: string; readonly sessionId?: string };
  readonly configuration: OpenAiCompatibleProviderConfiguration;
  readonly authStrategy: OpenAiCompatibleAuthStrategy;
  readonly fetch: CompatibleFetch;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly requestAuthorization?: CompatibleRequestAuthorization;
  readonly limits: CompatibleHttpLimits;
  readonly modelSilenceMs?: () => number;
  readonly url: (path: CompatibleEndpointPath) => string;
}

/**
 * The paths one OpenAI-compatible base URL serves. Speech and image
 * generation both ride the same instance as chat: `/audio/*` and
 * `/images/*` resolve against the same base URL with the same credential and
 * endpoint policy, so neither capability ever needs a second URL a person
 * could point somewhere else.
 */
export type CompatibleEndpointPath =
  | "models"
  | "responses"
  | "chat/completions"
  | "audio/transcriptions"
  | "audio/speech"
  | "images/generations"
  | "images/edits";

export type CompatibleFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface CompatibleProbeResult {
  readonly readiness: ProviderReadiness;
  readonly models: readonly ProviderModel[];
  readonly failure?: ProviderFailure;
}

export interface CompatibleGenerationRequest {
  readonly path: "responses" | "chat/completions";
  readonly body: unknown;
  readonly signal?: AbortSignal;
  readonly classifyRejectedResponse?: (response: Response) => Promise<ProviderFailure | undefined>;
  readonly onRejected?: (metadata: CompatibleGenerationRejection) => void;
}

export interface CompatibleGenerationRejection {
  readonly httpStatus: number;
  readonly failure: ProviderFailure;
}

const OPEN_CODE_GO_BASES = new Set([
  "https://opencode.ai/inference/go/v1",
  "https://opencode.ai/inference/go/openai/v1",
  "https://opencode.ai/zen/go/v1",
]);

function openCodeGoIdentity(baseUrl: string, version: string | undefined) {
  if (version === undefined || !OPEN_CODE_GO_BASES.has(URL.parse(baseUrl)?.href ?? ""))
    return undefined;
  // A configured development version need not be a valid HTTP product token.
  const userAgent = /^[a-zA-Z0-9.+-]{1,64}$/.test(version)
    ? `octant-harness/${version}`
    : "octant-harness";
  return { userAgent };
}

/** Bind one immutable endpoint view to a conversation. A standalone tool check gets its own ID. */
export function forOpenCodeGoConversation(
  endpoint: OpenAiCompatibleEndpoint,
  sessionId?: ProviderSessionId,
): OpenAiCompatibleEndpoint {
  if (endpoint.openCodeGo === undefined) return endpoint;
  return {
    ...endpoint,
    openCodeGo: { ...endpoint.openCodeGo, sessionId: sessionId ?? randomUUID() },
  };
}

export function makeOpenAiCompatibleEndpoint(
  options: OpenAiCompatibleEndpointOptions,
): OpenAiCompatibleEndpoint {
  const baseUrl = trimTrailingSlashes(options.configuration.baseUrl);
  const limits = Object.freeze({ ...DEFAULT_LIMITS, ...options.limits });
  assertPositiveLimit(limits.connectionTimeoutMs);
  assertPositiveLimit(limits.requestBodyBytes);
  assertPositiveLimit(limits.responseBodyBytes);
  assertPositiveLimit(limits.streamIdleTimeoutMs);
  const authStrategy: OpenAiCompatibleAuthStrategy =
    options.authStrategy ?? openAiCompatibleAuthStrategy(options.configuration);
  const openCodeGo = openCodeGoIdentity(baseUrl, options.octantVersion);
  return Object.freeze({
    instanceId: options.instanceId,
    ...(openCodeGo === undefined ? {} : { openCodeGo }),
    configuration: options.configuration,
    authStrategy,
    fetch: options.fetch ?? modelFetch,
    ...(options.credentialResolver === undefined
      ? {}
      : { credentialResolver: options.credentialResolver }),
    ...(options.requestAuthorization === undefined
      ? {}
      : { requestAuthorization: options.requestAuthorization }),
    limits,
    ...(options.modelSilenceMs === undefined ? {} : { modelSilenceMs: options.modelSilenceMs }),
    url: (path: CompatibleEndpointPath) => `${baseUrl}/${path}`,
  });
}

/**
 * How a request profile reads a `/models` answer when the route it serves
 * does not promise a model list. Without one, the standard OpenAI listing is
 * required and a body that is not one is a protocol failure.
 */
export interface CompatibleModelsListing {
  /**
   * A structured rejection the profile recognizes: a typed failure to report,
   * "unlisted" when the rejection only means this route does not list models,
   * or undefined to fall back to the generic HTTP classification.
   */
  readonly classifyRejection: (
    status: number,
    body: string,
  ) => ProviderFailure | "unlisted" | undefined;
  /**
   * Read a 2xx body that is not the standard `{data:[{id}]}` list but is the
   * route's own listing shape. Items it cannot map are skipped; undefined
   * means the body is not a listing this profile knows.
   */
  readonly readListedModels?: (value: unknown) => CompatibleListedModels | undefined;
  /** What the person is told when the route answered but listed no models. */
  readonly unlistedMessage: (answer: "unlisted" | "empty", hasManualModels: boolean) => string;
}

/** Models a profile read from its route's own listing shape. */
export interface CompatibleListedModels {
  readonly models: ReadonlyArray<{
    readonly id: string;
    readonly displayName?: string;
    readonly contextLimit?: number;
    /** The input modalities the listing itself reported for this model. */
    readonly inputModalities?: ReadonlyArray<ProviderInputModality>;
  }>;
  /** The first listed item's key names, sorted, for the diagnostic; never its values. */
  readonly firstItemKeys?: ReadonlyArray<string>;
}

export async function probeModels(
  endpoint: OpenAiCompatibleEndpoint,
  signal?: AbortSignal,
  listing?: CompatibleModelsListing,
): Promise<CompatibleProbeResult> {
  const response = await performRequest(endpoint, endpoint.url("models"), {
    method: "GET",
    ...(signal === undefined ? {} : { signal }),
  });
  if (listing !== undefined) return readOptionalModelListing(endpoint, response, listing);
  if (!response.ok) {
    const failure = classifyCompatibleHttpFailure(response);
    await cancelResponseBody(response);
    if (failure.category === "unsupported") {
      const models = manualModels(endpoint.configuration.manualModelIds);
      return {
        readiness: models.length === 0 ? "unavailable" : "degraded",
        models,
        failure,
      };
    }
    throw failure;
  }

  const value = await readJson(response);
  if (!isStrictModelList(value)) {
    throw fail("protocol", "The provider returned an invalid models response.");
  }
  const models: ProviderModel[] = [];
  const discoveredIds = new Set<string>();
  for (const entry of value.data) {
    if (discoveredIds.has(entry.id)) continue;
    discoveredIds.add(entry.id);
    models.push(discoveredModel(entry.id, listedInputModalities(entry)));
  }
  for (const id of endpoint.configuration.manualModelIds) {
    if (!discoveredIds.has(id)) models.push(manualModel(id));
  }
  return { readiness: "ready", models };
}

/**
 * Read a `/models` answer from a route that may not list models. A 2xx that
 * is not a model list, a 403, or a route-not-served status is an honest
 * "cannot list" state with the configured model IDs, never a protocol
 * failure: the route answered, it just does not enumerate what it serves.
 * Credential, rate-limit, and availability failures still fail the probe.
 */
async function readOptionalModelListing(
  endpoint: OpenAiCompatibleEndpoint,
  response: Response,
  listing: CompatibleModelsListing,
): Promise<CompatibleProbeResult> {
  const manual = manualModels(endpoint.configuration.manualModelIds);
  let body: string;
  try {
    body = await response.text();
  } catch (error) {
    throw sanitizeCompatibleFailure(error);
  }
  const unlisted = (
    answer: "unlisted" | "empty",
    firstItemKeys?: ReadonlyArray<string>,
  ): CompatibleProbeResult => {
    // Names what the route answered (status, content type, the JSON shape's
    // key names, and an unmappable item's key names) so a live check shows
    // why models were not listed without logging any value the body carried.
    console.warn("[provider] models route did not list models", {
      instanceId: endpoint.instanceId,
      httpStatus: response.status,
      contentType: response.headers.get("content-type") ?? "none",
      shape: jsonShape(body),
      ...(firstItemKeys === undefined ? {} : { firstItemKeys }),
    });
    return {
      readiness: "degraded",
      models: manual,
      failure: fail("unsupported", listing.unlistedMessage(answer, manual.length > 0)),
    };
  };
  if (!response.ok) {
    const recognized = listing.classifyRejection(response.status, body);
    if (recognized === "unlisted") return unlisted("unlisted");
    if (recognized !== undefined) throw sanitizeCompatibleFailure(recognized);
    const failure = classifyCompatibleHttpFailure(response);
    if (failure.category === "unsupported" || failure.category === "unauthorized") {
      return unlisted("unlisted");
    }
    throw failure;
  }
  let value: unknown;
  try {
    value = JSON.parse(body) as unknown;
  } catch {
    return unlisted("unlisted");
  }
  let listed: CompatibleListedModels["models"];
  if (isStrictModelList(value)) {
    listed = value.data.map((entry) => {
      const inputModalities = listedInputModalities(entry);
      return { id: entry.id, ...(inputModalities === undefined ? {} : { inputModalities }) };
    });
  } else {
    const own = listing.readListedModels?.(value);
    if (own === undefined) return unlisted("unlisted");
    if (own.models.length === 0) {
      // Items were listed but none could be mapped: report it honestly and
      // log the first item's key names so the live shape can be confirmed.
      return own.firstItemKeys === undefined
        ? unlisted("empty")
        : unlisted("unlisted", own.firstItemKeys);
    }
    listed = own.models;
  }
  const models: ProviderModel[] = [];
  const discoveredIds = new Set<string>();
  for (const entry of listed) {
    if (discoveredIds.has(entry.id)) continue;
    discoveredIds.add(entry.id);
    models.push({
      ...discoveredModel(entry.id, entry.inputModalities),
      ...(entry.displayName === undefined ? {} : { displayName: entry.displayName }),
      ...(entry.contextLimit === undefined ? {} : { contextLimit: entry.contextLimit }),
    });
  }
  for (const id of endpoint.configuration.manualModelIds) {
    if (!discoveredIds.has(id)) models.push(manualModel(id));
  }
  if (models.length === 0) return unlisted("empty");
  return { readiness: "ready", models };
}

/** The top-level key names of a JSON body, or its kind, and never its values. */
function jsonShape(body: string): string {
  let value: unknown;
  try {
    value = JSON.parse(body) as unknown;
  } catch {
    return body.length === 0 ? "empty" : "non-json";
  }
  if (Array.isArray(value)) return "array";
  if (typeof value !== "object" || value === null) return typeof value;
  return `{${Object.keys(value).slice(0, 12).join(",")}}`;
}

export async function requestGeneration(
  endpoint: OpenAiCompatibleEndpoint,
  request: CompatibleGenerationRequest,
): Promise<Response> {
  const body = JSON.stringify(request.body);
  if (body === undefined) {
    throw fail("invalid-configuration", "The provider request could not be encoded.");
  }
  if (Buffer.byteLength(body, "utf8") > endpoint.limits.requestBodyBytes) {
    throw fail("invalid-configuration", "The provider request exceeded the configured size limit.");
  }
  const response = await performRequest(endpoint, endpoint.url(request.path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    ...(request.signal === undefined ? {} : { signal: request.signal }),
  });
  if (!response.ok) {
    let failure = classifyCompatibleHttpFailure(response);
    if (request.classifyRejectedResponse !== undefined) {
      try {
        failure = (await request.classifyRejectedResponse(response)) ?? failure;
      } catch (error) {
        if (isProviderFailure(error)) failure = error;
      }
    }
    failure = sanitizeCompatibleFailure(failure);
    try {
      request.onRejected?.({ httpStatus: response.status, failure });
    } catch {
      // Rejection observation cannot replace the sanitized provider failure.
    }
    await cancelResponseBody(response);
    throw failure;
  }
  return response;
}

export function classifyCompatibleHttpFailure(
  response: Response,
  now = Date.now(),
): ProviderFailure {
  switch (response.status) {
    case 401:
      return fail("unauthenticated", "The provider rejected the configured credential.");
    case 403:
      return fail("unauthorized", "The provider denied this request.");
    case 404:
    case 405:
    case 501:
      return fail("unsupported", "The provider does not support this endpoint.");
    // A 413 is the OpenAI-compatible "request too large" shape; a filled
    // context window is the one that the harness can recover from by shrinking.
    case 413:
      return fail("provider-failed", CONTEXT_OVERFLOW_FAILURE_MESSAGE);
    case 408:
    case 504:
      return withRetryAfter(fail("unavailable", "The provider request timed out."), response, now);
    case 429:
      return withRetryAfter(
        fail("rate-limited", "The provider rate limit was reached."),
        response,
        now,
      );
    // Overload and gateway errors lift on their own, so they read as an
    // endpoint that is down for now rather than a request the provider refused.
    case 500:
    case 502:
    case 503:
    case 529:
      return withRetryAfter(
        fail("unavailable", `The provider request failed with HTTP ${response.status}.`),
        response,
        now,
      );
    default:
      return fail("provider-failed", `The provider request failed with HTTP ${response.status}.`);
  }
}

/**
 * One authenticated, deadline-bounded request against the endpoint for a
 * caller that builds its own body — multipart audio, or JSON whose response
 * is bytes rather than a stream of events. Rejections are returned, not
 * thrown, because what a non-2xx means differs per route.
 */
export function performCompatibleRequest(
  endpoint: OpenAiCompatibleEndpoint,
  path: CompatibleEndpointPath,
  init: RequestInit,
): Promise<Response> {
  return performRequest(endpoint, endpoint.url(path), init);
}

export function markCompatibleModelVerified(
  models: readonly ProviderModel[],
  modelId: string,
): readonly ProviderModel[] {
  return models.map((model): ProviderModel =>
    model.id === modelId && model.source === "manual" && model.verification === "unverified"
      ? { ...model, verification: "verified" }
      : model,
  );
}

async function performRequest(
  endpoint: OpenAiCompatibleEndpoint,
  url: string,
  init: RequestInit,
): Promise<Response> {
  const callerSignal = init.signal;
  if (isAborted(callerSignal)) throw interrupted();
  const silenceMs = endpoint.modelSilenceMs?.();
  const limits =
    silenceMs === undefined
      ? endpoint.limits
      : { ...endpoint.limits, streamIdleTimeoutMs: silenceMs };
  const deadline = makeRequestDeadline(callerSignal, limits.connectionTimeoutMs);
  const send = (headers: Headers) => {
    // A model may load or think before its first byte, which is the same
    // silence as in the middle of its answer. The short limit keeps the
    // credential and the questions about the service itself.
    if (silenceMs !== undefined && init.method === "POST") deadline.restart(silenceMs);
    return sendOnce(endpoint, url, init, headers, deadline, callerSignal);
  };
  const attempt: { lease?: ProviderCredentialLease | undefined } = {};

  try {
    const authorize = endpoint.requestAuthorization;
    if (authorize !== undefined) {
      // The caller may send twice, renewing its credential between: a stream
      // body the refused send consumed could not be sent again.
      if (init.body instanceof ReadableStream) {
        throw fail("invalid-configuration", "The provider request could not be encoded.");
      }
      const authorized = authorize((authorization) => {
        const headers = new Headers(init.headers);
        for (const [name, value] of Object.entries(authorization)) headers.set(name, value);
        return send(headers);
      });
      // The deadline may win while the broker is still answering; that late
      // rejection has nobody left to read it.
      authorized.catch(() => undefined);
      const response = await Promise.race([authorized, deadline.failure]);
      return boundResponse(response, limits, callerSignal);
    }
    // An organization sign-in sends only the bearer its caller resolves for
    // each request; without one, nothing stored is sent in its place.
    if (endpoint.configuration.authentication === "directory-oauth") {
      throw fail("unauthenticated", "The provider credential is missing or unavailable.");
    }
    const headers = new Headers(init.headers);
    if (endpoint.authStrategy !== "none") {
      let credential: string;
      try {
        const resolution = Promise.resolve().then(async () => {
          const acquired = await acquireProviderCredential(
            endpoint.credentialResolver,
            endpoint.instanceId,
          );
          attempt.lease = acquired.lease;
          return acquired.credential;
        });
        credential = await Promise.race([resolution, deadline.failure]);
      } catch (error) {
        if (isProviderFailure(error)) throw error;
        throw fail("unauthenticated", "The provider credential is missing or unavailable.");
      }
      // A directory sign-in's pointer is a reference to a grant, not a key. One
      // left in the store after the instance moved to a key is never sent.
      if (credential.length === 0 || readDirectoryOAuthCredential(credential) !== undefined) {
        throw fail("unauthenticated", "The provider credential is missing or unavailable.");
      }
      if (endpoint.authStrategy === "api-key") {
        // Azure AI Foundry documents the `api-key` header for its OpenAI v1
        // endpoint. Reusing the shared adapter with this strategy keeps a
        // single wire path for both bearer and Foundry api-key credentials.
        headers.set("api-key", credential);
      } else {
        headers.set("authorization", `Bearer ${credential}`);
      }
    }
    const response = await send(headers);
    await reportKeyRejection(attempt.lease, response);
    return boundResponse(response, limits, callerSignal);
  } finally {
    deadline.close();
  }
}

/** One send of the request with these headers, within the request's deadline. */
async function sendOnce(
  endpoint: OpenAiCompatibleEndpoint,
  url: string,
  init: RequestInit,
  headers: Headers,
  deadline: RequestDeadline,
  callerSignal: AbortSignal | null | undefined,
): Promise<Response> {
  let response: Response;
  try {
    if (endpoint.openCodeGo !== undefined) {
      headers.set("user-agent", endpoint.openCodeGo.userAgent);
      if (endpoint.openCodeGo.sessionId !== undefined) {
        headers.set("x-opencode-session", endpoint.openCodeGo.sessionId);
      }
    }
    const fetchRequest = Promise.resolve().then(async () =>
      endpoint.fetch(url, {
        ...init,
        headers: Object.fromEntries(headers),
        redirect: "manual",
        signal: deadline.signal,
      }),
    );
    const outcome = await Promise.race([
      fetchRequest.then(
        (value) => ({ kind: "response", value }) as const,
        (error: unknown) => ({ kind: "fetch-failure", error }) as const,
      ),
      deadline.failure.catch(
        (failure: ProviderFailure) => ({ kind: "deadline-failure", failure }) as const,
      ),
    ]);
    if (outcome.kind === "deadline-failure") {
      safelyCancelLateResponse(fetchRequest);
      throw outcome.failure;
    }
    if (outcome.kind === "fetch-failure") throw outcome.error;
    response = outcome.value;
  } catch (error) {
    if (isProviderFailure(error)) throw error;
    if (isAborted(callerSignal)) throw interrupted();
    throw fail("unavailable", "The provider endpoint could not be reached.");
  }
  if (response.status >= 300 && response.status < 400) {
    await cancelResponseBody(response);
    throw fail("invalid-configuration", "The configured endpoint returned a redirect.");
  }
  return response;
}

function boundResponse(
  response: Response,
  limits: CompatibleHttpLimits,
  signal: AbortSignal | null | undefined,
): Response {
  const declaredLength = parseContentLength(response.headers.get("content-length"));
  if (declaredLength !== undefined && declaredLength > limits.responseBodyBytes) {
    safelyCancel(response.body);
    throw fail("protocol", "The provider response exceeded the configured size limit.");
  }
  if (response.body === null) return response;

  const reader = response.body.getReader();
  let bytesRead = 0;
  let terminated = false;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const cleanup = () => signal?.removeEventListener("abort", abort);
  const abort = () => {
    if (terminated) return;
    terminated = true;
    void reader.cancel().catch(() => undefined);
    streamController?.error(interrupted());
    cleanup();
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      signal?.addEventListener("abort", abort, { once: true });
      if (isAborted(signal)) abort();
    },
    async pull(controller) {
      if (terminated) return;
      try {
        const result = await readWithIdleTimeout(reader, limits.streamIdleTimeoutMs);
        if (terminated) return;
        if (result.done) {
          terminated = true;
          cleanup();
          controller.close();
          return;
        }
        bytesRead += result.value.byteLength;
        if (bytesRead > limits.responseBodyBytes) {
          terminated = true;
          cleanup();
          await reader.cancel();
          controller.error(
            fail("protocol", "The provider response exceeded the configured size limit."),
          );
          return;
        }
        controller.enqueue(result.value);
      } catch (error) {
        if (terminated) return;
        terminated = true;
        cleanup();
        await reader.cancel().catch(() => undefined);
        controller.error(
          isProviderFailure(error)
            ? error
            : fail("unavailable", "The provider response stream timed out."),
        );
      }
    },
    cancel(reason) {
      terminated = true;
      cleanup();
      return reader.cancel(reason);
    },
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(fail("unavailable", "The provider response stream timed out.")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return JSON.parse(await response.text()) as unknown;
  } catch (error) {
    if (isProviderFailure(error)) throw error;
    throw fail("protocol", "The provider returned an invalid models response.");
  }
}

/**
 * The input modalities a model-list entry carries, where the endpoint names
 * them: OpenRouter's `architecture.input_modalities`, or a top-level
 * `input_modalities`. The plain OpenAI list names none.
 */
function listedInputModalities(
  entry: Readonly<Record<string, unknown>>,
): ReadonlyArray<ProviderInputModality> | undefined {
  const architecture = entry.architecture;
  const nested =
    typeof architecture === "object" && architecture !== null && !Array.isArray(architecture)
      ? readReportedInputModalities((architecture as Record<string, unknown>).input_modalities)
      : undefined;
  return nested ?? readReportedInputModalities(entry.input_modalities);
}

function isStrictModelList(
  value: unknown,
): value is { readonly data: Array<{ readonly id: string } & Record<string, unknown>> } {
  // Accept the standard OpenAI model-list shape `{ object: "list", data: [...] }`
  // (and Azure AI Foundry's equivalent) without rejecting extra top-level or
  // per-entry metadata fields. Only the required `data` array and string `id`
  // fields are validated so real provider responses parse alongside the
  // minimal fixture shape used in tests.
  if (typeof value !== "object" || value === null) return false;
  const data = (value as { data?: unknown }).data;
  if (!Array.isArray(data)) return false;
  return data.every(
    (model) =>
      typeof model === "object" &&
      model !== null &&
      typeof (model as { id?: unknown }).id === "string" &&
      (model as { id: string }).id.length > 0 &&
      (model as { id: string }).id === (model as { id: string }).id.trim(),
  );
}

function manualModels(ids: readonly string[]): ProviderModel[] {
  return ids.map(manualModel);
}

function manualModel(id: string): ProviderModel {
  return {
    id: id as ProviderModel["id"],
    displayName: id,
    source: "manual",
    verification: "unverified",
    reasoning: "unavailable",
    ...resolveModelInputModalities({ id }),
    options: [],
  };
}

function discoveredModel(
  id: string,
  reportedInputModalities?: ReadonlyArray<ProviderInputModality>,
): ProviderModel {
  return {
    id: id as ProviderModel["id"],
    displayName: id,
    source: "discovered",
    verification: "verified",
    reasoning: "unavailable",
    // What the listing reported, else the offline profile, else text-only.
    ...resolveModelInputModalities({ id, reportedInputModalities }),
    options: [],
  };
}

function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (value === null) return undefined;
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    if (!Number.isSafeInteger(seconds) || seconds <= 0) return undefined;
    return Math.min(seconds * 1_000, MAX_RETRY_AFTER_MS);
  }
  const retryAt = Date.parse(value);
  if (!Number.isFinite(retryAt)) return undefined;
  const delay = retryAt - now;
  return delay <= 0 ? undefined : Math.min(delay, MAX_RETRY_AFTER_MS);
}

/** A provider's own `Retry-After`, carried on the failure so a retry waits as long as it asked. */
function withRetryAfter(
  failure: ProviderFailure,
  response: Response,
  now: number,
): ProviderFailure {
  const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), now);
  return retryAfterMs === undefined ? failure : { ...failure, retryAfterMs };
}

function parseContentLength(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : undefined;
}

interface RequestDeadline {
  readonly signal: AbortSignal;
  readonly failure: Promise<never>;
  /** Gives what comes next a limit of its own, counted from now. */
  readonly restart: (timeoutMs: number) => void;
  readonly close: () => void;
}

function makeRequestDeadline(
  callerSignal: AbortSignal | null | undefined,
  timeoutMs: number,
): RequestDeadline {
  const controller = new AbortController();
  let closed = false;
  let rejectFailure: (failure: ProviderFailure) => void = () => undefined;
  const failure = new Promise<never>((_resolve, reject) => {
    rejectFailure = reject;
  });
  const abort = (reason: ProviderFailure) => {
    if (closed) return;
    closed = true;
    rejectFailure(reason);
    controller.abort();
  };
  const abortFromCaller = () => abort(interrupted());
  callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const restart = (limitMs: number) => {
    clearTimeout(timeout);
    if (closed) return;
    timeout = setTimeout(
      () => abort(fail("unavailable", "The provider request timed out.")),
      limitMs,
    );
  };
  restart(timeoutMs);
  if (isAborted(callerSignal)) abortFromCaller();

  return {
    signal: controller.signal,
    failure,
    restart,
    close: () => {
      closed = true;
      clearTimeout(timeout);
      callerSignal?.removeEventListener("abort", abortFromCaller);
    },
  };
}

export async function cancelResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Cancellation cleanup must not replace the sanitized provider failure.
  }
}

function safelyCancelLateResponse(fetchRequest: Promise<Response>): void {
  void fetchRequest
    .then(
      (response) => cancelResponseBody(response),
      () => undefined,
    )
    .catch(() => undefined);
}

function safelyCancel(body: ReadableStream<Uint8Array> | null): void {
  if (body !== null) void body.cancel().catch(() => undefined);
}

function assertPositiveLimit(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error("Compatible HTTP limits must be positive integers.");
  }
}

function interrupted(): ProviderFailure {
  return fail("interrupted", "The provider request was cancelled.");
}

function fail(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}

export function isProviderFailure(error: unknown): error is ProviderFailure {
  return typeof error === "object" && error !== null && "category" in error && "message" in error;
}

export function sanitizeCompatibleFailure(error: unknown): ProviderFailure {
  try {
    const decoded = decodeProviderFailure(error);
    return {
      category: decoded.category,
      message: decoded.message,
      ...(decoded.retryAfterMs === undefined ? {} : { retryAfterMs: decoded.retryAfterMs }),
    };
  } catch {
    return fail("provider-failed", "The provider request failed.");
  }
}

function isAborted(signal: AbortSignal | null | undefined): boolean {
  return signal?.aborted ?? false;
}
