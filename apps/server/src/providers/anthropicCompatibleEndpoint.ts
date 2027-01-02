import {
  decodeProviderFailure,
  type AnthropicCompatibleProviderConfiguration,
  type ProviderFailure,
  type ProviderModel,
  type ProviderReadiness,
} from "@octant/contracts";
import { readDirectoryOAuthCredential } from "@octant/provider-sdk/directory-oauth";
import type { ProviderCredentialLease, ProviderCredentialResolver } from "./credentialBrokerClient";
import type { CompatibleRequestAuthorization } from "./openAiCompatibleEndpoint";
import { CONTEXT_OVERFLOW_FAILURE_MESSAGE } from "./contextOverflowRefusal";
import { modelFetch } from "./modelFetch";
import { acquireProviderCredential, reportKeyRejection } from "./providerApiKeyPool";
import { trimTrailingSlashes } from "@octant/domain/trim-trailing";
import { resolveModelInputModalities } from "@octant/domain/model-context-window";

const MAX_RETRY_AFTER_MS = 3_600_000;
const DEFAULT_LIMITS: AnthropicHttpLimits = {
  connectionTimeoutMs: 10_000,
  requestBodyBytes: 1_048_576,
  // A streamed token comes with a few hundred bytes around it, so an answer is
  // many times its own text.
  responseBodyBytes: 16_777_216,
  streamIdleTimeoutMs: 120_000,
};

export interface AnthropicHttpLimits {
  readonly connectionTimeoutMs: number;
  readonly requestBodyBytes: number;
  readonly responseBodyBytes: number;
  readonly streamIdleTimeoutMs: number;
}

export interface AnthropicCompatibleEndpointOptions {
  readonly instanceId: string;
  readonly configuration: AnthropicCompatibleProviderConfiguration;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly fetch?: AnthropicCompatibleFetch;
  readonly limits?: Partial<AnthropicHttpLimits>;
  /**
   * How long the model may send nothing, before its first byte and between any
   * two, in place of `limits.streamIdleTimeoutMs`. Read as each request starts,
   * so a change in Settings needs no restart and never touches a running request.
   */
  readonly modelSilenceMs?: (() => number) | undefined;
  /**
   * A credential the caller resolves around each request in place of a
   * stored key, such as an organization sign-in's bearer. When present it
   * replaces the key lookup.
   */
  readonly requestAuthorization?: CompatibleRequestAuthorization;
}

export interface AnthropicCompatibleEndpoint {
  readonly instanceId: string;
  readonly configuration: AnthropicCompatibleProviderConfiguration;
  readonly fetch: AnthropicCompatibleFetch;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly requestAuthorization?: CompatibleRequestAuthorization;
  readonly limits: AnthropicHttpLimits;
  readonly modelSilenceMs?: () => number;
  readonly url: (path: "models" | "messages") => string;
}

export type AnthropicCompatibleFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface AnthropicProbeResult {
  readonly readiness: ProviderReadiness;
  readonly models: readonly ProviderModel[];
  readonly failure?: ProviderFailure;
}

export interface AnthropicGenerationRequest {
  readonly path: "messages";
  readonly body: unknown;
  readonly signal?: AbortSignal;
  readonly classifyRejectedResponse?: (response: Response) => Promise<ProviderFailure | undefined>;
  readonly onRejected?: (metadata: AnthropicGenerationRejection) => void;
}

export interface AnthropicGenerationRejection {
  readonly httpStatus: number;
  readonly failure: ProviderFailure;
}

export function makeAnthropicCompatibleEndpoint(
  options: AnthropicCompatibleEndpointOptions,
): AnthropicCompatibleEndpoint {
  const baseUrl = trimTrailingSlashes(options.configuration.baseUrl);
  const limits = Object.freeze({ ...DEFAULT_LIMITS, ...options.limits });
  assertPositiveLimit(limits.connectionTimeoutMs);
  assertPositiveLimit(limits.requestBodyBytes);
  assertPositiveLimit(limits.responseBodyBytes);
  assertPositiveLimit(limits.streamIdleTimeoutMs);
  return Object.freeze({
    instanceId: options.instanceId,
    configuration: options.configuration,
    fetch: options.fetch ?? modelFetch,
    ...(options.credentialResolver === undefined
      ? {}
      : { credentialResolver: options.credentialResolver }),
    ...(options.requestAuthorization === undefined
      ? {}
      : { requestAuthorization: options.requestAuthorization }),
    limits,
    ...(options.modelSilenceMs === undefined ? {} : { modelSilenceMs: options.modelSilenceMs }),
    url: (path: "models" | "messages") => `${baseUrl}/${path}`,
  });
}

export async function probeAnthropicModels(
  endpoint: AnthropicCompatibleEndpoint,
  signal?: AbortSignal,
): Promise<AnthropicProbeResult> {
  const response = await performRequest(endpoint, endpoint.url("models"), {
    method: "GET",
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) {
    const failure = classifyAnthropicHttpFailure(response);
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
  const discoveredIds = parseAnthropicModelList(value);
  const discovered = new Set(discoveredIds);
  const models: ProviderModel[] = [...discovered].map(discoveredModel);
  for (const id of endpoint.configuration.manualModelIds) {
    if (!discovered.has(id)) models.push(manualModel(id));
  }
  return { readiness: "ready", models };
}

export async function requestAnthropicGeneration(
  endpoint: AnthropicCompatibleEndpoint,
  request: AnthropicGenerationRequest,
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
    let failure = classifyAnthropicHttpFailure(response);
    if (request.classifyRejectedResponse !== undefined) {
      try {
        failure = (await request.classifyRejectedResponse(response)) ?? failure;
      } catch (error) {
        if (isProviderFailure(error)) failure = error;
      }
    }
    failure = sanitizeAnthropicFailure(failure);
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

export function classifyAnthropicHttpFailure(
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
    // A 413 is the "request too large" shape; a filled context window is the
    // one the harness can recover from by shrinking the request.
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

export function markAnthropicModelVerified(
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
  endpoint: AnthropicCompatibleEndpoint,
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
    const headers = new Headers(init.headers);
    headers.set("anthropic-version", endpoint.configuration.protocolVersion);
    const authorize = endpoint.requestAuthorization;
    if (authorize !== undefined) {
      // The caller may send twice, renewing its credential between: a stream
      // body the refused send consumed could not be sent again.
      if (init.body instanceof ReadableStream) {
        throw fail("invalid-configuration", "The provider request could not be encoded.");
      }
      const authorized = authorize((authorization) => {
        const authorizedHeaders = new Headers(headers);
        for (const [name, value] of Object.entries(authorization)) {
          authorizedHeaders.set(name, value);
        }
        return send(authorizedHeaders);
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
    if (endpoint.configuration.authentication !== "none") {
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
      // An organization sign-in's pointer is a reference to a grant, not a
      // key. One left in the store after the instance moved to a key is never
      // sent.
      if (credential.length === 0 || readDirectoryOAuthCredential(credential) !== undefined) {
        throw fail("unauthenticated", "The provider credential is missing or unavailable.");
      }
      if (endpoint.configuration.authentication === "api-key") {
        headers.set("x-api-key", credential);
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
  endpoint: AnthropicCompatibleEndpoint,
  url: string,
  init: RequestInit,
  headers: Headers,
  deadline: RequestDeadline,
  callerSignal: AbortSignal | null | undefined,
): Promise<Response> {
  let response: Response;
  try {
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
  limits: AnthropicHttpLimits,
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

function parseAnthropicModelList(value: unknown): readonly string[] {
  if (!isRecord(value) || !Array.isArray(value.data)) {
    throw fail("protocol", "The provider returned an invalid models response.");
  }
  const ids: string[] = [];
  for (const model of value.data) {
    if (
      !isRecord(model) ||
      typeof model.id !== "string" ||
      model.id.length === 0 ||
      model.id !== model.id.trim()
    ) {
      throw fail("protocol", "The provider returned an invalid models response.");
    }
    ids.push(model.id);
  }
  return ids;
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
    // The Anthropic model list names no modalities, so the offline profile does.
    ...resolveModelInputModalities({ id }),
    options: [],
  };
}

function discoveredModel(id: string): ProviderModel {
  return {
    id: id as ProviderModel["id"],
    displayName: id,
    source: "discovered",
    verification: "verified",
    reasoning: "unavailable",
    // The Anthropic model list names no modalities, so the offline profile does.
    ...resolveModelInputModalities({ id }),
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

async function cancelResponseBody(response: Response): Promise<void> {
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
    throw new Error("Anthropic HTTP limits must be positive integers.");
  }
}

function interrupted(): ProviderFailure {
  return fail("interrupted", "The provider request was cancelled.");
}

function fail(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}

function isProviderFailure(error: unknown): error is ProviderFailure {
  return typeof error === "object" && error !== null && "category" in error && "message" in error;
}

function sanitizeAnthropicFailure(error: unknown): ProviderFailure {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
