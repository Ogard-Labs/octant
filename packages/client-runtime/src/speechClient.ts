import {
  type SettingsDeepLink,
  type SpeechFailureCategory,
  type LiveVoiceSessionStartRequest,
  LiveVoiceSessionStartResponse,
  SPEECH_LOCAL_SAMPLE_RATE,
  SpeechLocalEngineStatus,
  SpeechStatusResponse,
  SpeechStreamEvent,
  SpeechStreamStartResponse,
  type SpeechSynthesisFormat,
  SpeechTranscript,
  SpeechFailureResponse,
  decodeHostAnswer,
} from "@octant/contracts";

export interface SpeechClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface SpeechSynthesisAudio {
  readonly bytes: Blob;
  readonly mediaType: string;
}

export interface SpeechProviderVoiceEntry {
  readonly id: string;
  readonly name: string;
  readonly language: string;
  readonly accent: string;
  readonly requiresSampleConfirmation: boolean;
}

export interface SpeechTranscriptionStreamHandle {
  readonly sessionId: string;
  readonly route: "local" | "cloud";
  readonly captureRevision: number;
  readonly language?: string | undefined;
  readonly modelId?: string | undefined;
  readonly sendFrame: (pcm: Uint8Array) => Promise<void>;
  readonly finish: () => Promise<SpeechTranscript>;
  readonly cancel: () => Promise<void>;
}

export interface SpeechClient {
  status(): Promise<SpeechStatusResponse>;
  transcribe(input: {
    readonly audio: Blob;
    readonly language?: string;
    readonly signal?: AbortSignal;
  }): Promise<SpeechTranscript>;
  startTranscriptionStream?(input: {
    readonly captureRevision: number;
    readonly language?: string;
    readonly onEvent: (event: SpeechStreamEvent) => void;
    readonly signal?: AbortSignal;
  }): Promise<SpeechTranscriptionStreamHandle>;
  synthesize(input: {
    readonly text: string;
    readonly format?: SpeechSynthesisFormat;
    readonly signal?: AbortSignal;
  }): Promise<SpeechSynthesisAudio>;
  /** Whether the host's own engine can transcribe in `language` (absent: the Mac's own). */
  localEngine(language?: string): Promise<SpeechLocalEngineStatus>;
  /** Asks the host to fetch the engine's model; only a person's press calls this. */
  downloadLocalModel(language?: string): Promise<SpeechLocalEngineStatus>;
  /** Opens a host-brokered GPT-Live or Gemini Live session for an explicit call. */
  startLiveVoiceSession?(input: {
    readonly request: LiveVoiceSessionStartRequest;
    readonly signal?: AbortSignal;
  }): Promise<LiveVoiceSessionStartResponse>;
  /** Ends a previously opened live voice session on the host. */
  closeLiveVoiceSession?(sessionId: string): Promise<void>;
  /** Lists voices available on a connected speech provider without generating billable audio. */
  listProviderVoices?(
    providerInstanceId: string,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<SpeechProviderVoiceEntry>>;
}

/**
 * A speech request the host refused or could not complete. `settingsTarget`
 * is present exactly when Settings can fix it, so a surface can offer the
 * destination instead of a dead end.
 */
export class SpeechClientFailure extends Error {
  readonly status: number;
  readonly category: SpeechFailureCategory;
  readonly retryAfterMs: number | undefined;
  readonly settingsTarget: SettingsDeepLink | undefined;

  constructor(input: {
    readonly message: string;
    readonly status: number;
    readonly category: SpeechFailureCategory;
    readonly retryAfterMs?: number;
    readonly settingsTarget?: SettingsDeepLink;
  }) {
    super(input.message);
    this.name = "SpeechClientFailure";
    this.status = input.status;
    this.category = input.category;
    this.retryAfterMs = input.retryAfterMs;
    this.settingsTarget = input.settingsTarget;
  }
}

export function createSpeechClient(options: SpeechClientOptions): SpeechClient {
  const headers = { "x-octant-window-capability": options.windowCapability };
  return {
    async status() {
      const response = await send(options, "/api/speech/status", { method: "GET", headers });
      return decodeOrFail(response, decodeHostAnswer(SpeechStatusResponse), undefined);
    },
    async transcribe(input) {
      const form = new FormData();
      form.set("audio", input.audio, "recording");
      if (input.language !== undefined) form.set("language", input.language);
      const response = await send(options, "/api/speech/transcriptions", {
        method: "POST",
        headers,
        body: form,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      return decodeOrFail(response, decodeHostAnswer(SpeechTranscript), input.signal);
    },
    async startTranscriptionStream(input) {
      const response = await send(options, "/api/speech/transcriptions/streams", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          captureRevision: input.captureRevision,
          sampleRate: SPEECH_LOCAL_SAMPLE_RATE,
          ...(input.language === undefined ? {} : { language: input.language }),
        }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      const started = await decodeOrFail(
        response,
        decodeHostAnswer(SpeechStreamStartResponse),
        input.signal,
      );
      const sseAbort = new AbortController();
      let closed = false;
      const onExternalAbort = () => {
        sseAbort.abort();
      };
      input.signal?.addEventListener("abort", onExternalAbort, { once: true });

      const eventsPath = `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}/events`;
      let nextFrameSeq = 1;
      let uploadChain: Promise<void> = Promise.resolve();
      let uploadFailure: SpeechClientFailure | undefined;
      let sseFailure: SpeechClientFailure | undefined;

      const recordAsyncFailure = (failure: SpeechClientFailure) => {
        if (uploadFailure === undefined && sseFailure === undefined && !closed) {
          input.onEvent({
            kind: "failed",
            error: failure.message,
            category: failure.category,
          });
        }
      };

      void readSseEvents(
        options,
        eventsPath,
        headers,
        sseAbort.signal,
        (event) => {
          if (!closed) input.onEvent(event);
        },
        (failure) => {
          if (closed || sseAbort.signal.aborted) return;
          if (sseFailure === undefined) {
            recordAsyncFailure(failure);
            sseFailure = failure;
          }
        },
      );

      const cleanup = () => {
        closed = true;
        input.signal?.removeEventListener("abort", onExternalAbort);
        sseAbort.abort();
      };

      return {
        sessionId: started.sessionId,
        route: started.route,
        captureRevision: started.captureRevision,
        ...(started.language === undefined ? {} : { language: started.language }),
        ...(started.modelId === undefined ? {} : { modelId: String(started.modelId) }),
        sendFrame(pcm) {
          if (closed) return Promise.resolve();
          if (uploadFailure !== undefined) return Promise.reject(uploadFailure);
          if (sseFailure !== undefined) return Promise.reject(sseFailure);
          const payload = Uint8Array.from(pcm);
          const seq = nextFrameSeq++;
          const runUpload = async () => {
            if (closed) return;
            if (uploadFailure !== undefined) throw uploadFailure;
            if (sseFailure !== undefined) throw sseFailure;
            try {
              const frameResponse = await send(
                options,
                `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}/frames`,
                {
                  method: "POST",
                  headers: {
                    ...headers,
                    "content-type": "application/octet-stream",
                    "x-octant-capture-revision": String(started.captureRevision),
                    "x-octant-frame-seq": String(seq),
                  },
                  body: payload,
                  signal: sseAbort.signal,
                },
              );
              if (!frameResponse.ok) throw await failureOf(frameResponse, sseAbort.signal);
            } catch (error) {
              const failure =
                error instanceof SpeechClientFailure
                  ? error
                  : new SpeechClientFailure({
                      message: "Could not deliver live dictation audio to the host.",
                      status: 0,
                      category: "unavailable",
                    });
              if (uploadFailure === undefined) {
                recordAsyncFailure(failure);
                uploadFailure = failure;
              }
              throw failure;
            }
          };
          const step = uploadChain.then(runUpload, runUpload);
          uploadChain = step.catch(() => undefined);
          return step;
        },
        async finish() {
          try {
            await uploadChain;
            const priorFailure = uploadFailure ?? sseFailure;
            if (priorFailure !== undefined) {
              try {
                await options.fetch(
                  new URL(
                    `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}`,
                    options.baseUrl,
                  ).toString(),
                  { method: "DELETE", headers },
                );
              } catch {
                // Best-effort cleanup after frame/SSE failure.
              }
              throw priorFailure;
            }
            const finishResponse = await send(
              options,
              `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}/finish`,
              {
                method: "POST",
                headers,
                ...(input.signal === undefined ? {} : { signal: input.signal }),
              },
            );
            return await decodeOrFail(
              finishResponse,
              decodeHostAnswer(SpeechTranscript),
              input.signal,
            );
          } finally {
            cleanup();
          }
        },
        async cancel() {
          if (closed) return;
          cleanup();
          try {
            await options.fetch(
              new URL(
                `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}`,
                options.baseUrl,
              ).toString(),
              { method: "DELETE", headers },
            );
          } catch {
            // Best-effort server cleanup on cancel.
          }
        },
      };
    },
    async localEngine(language) {
      const response = await send(options, localEnginePath(language), { method: "GET", headers });
      return decodeOrFail(response, decodeHostAnswer(SpeechLocalEngineStatus), undefined);
    },
    async downloadLocalModel(language) {
      const response = await send(options, localEnginePath(language), { method: "POST", headers });
      return decodeOrFail(response, decodeHostAnswer(SpeechLocalEngineStatus), undefined);
    },
    async startLiveVoiceSession(input) {
      const response = await send(options, "/api/speech/live-sessions", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(input.request),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      return decodeOrFail(response, decodeHostAnswer(LiveVoiceSessionStartResponse), input.signal);
    },
    async closeLiveVoiceSession(sessionId) {
      await send(options, `/api/speech/live-sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
        headers,
      });
    },
    async listProviderVoices(providerInstanceId, signal) {
      const response = await send(
        options,
        `/api/speech/voices?${new URLSearchParams({ providerInstanceId }).toString()}`,
        {
          method: "GET",
          headers,
          ...(signal === undefined ? {} : { signal }),
        },
      );
      return decodeOrFail(
        response,
        (payload): ReadonlyArray<SpeechProviderVoiceEntry> => {
          if (typeof payload !== "object" || payload === null) {
            throw new Error("Invalid voices payload");
          }
          const raw = (payload as { readonly voices?: unknown }).voices;
          if (!Array.isArray(raw)) throw new Error("Missing voices array");
          const entries: SpeechProviderVoiceEntry[] = [];
          for (const item of raw) {
            if (
              typeof item === "object" &&
              item !== null &&
              typeof (item as { readonly id?: unknown }).id === "string" &&
              typeof (item as { readonly name?: unknown }).name === "string"
            ) {
              const entry = item as {
                readonly id: string;
                readonly name: string;
                readonly language?: unknown;
                readonly accent?: unknown;
                readonly requiresSampleConfirmation?: unknown;
              };
              entries.push({
                id: entry.id,
                name: entry.name,
                language: typeof entry.language === "string" ? entry.language : "multilingual",
                accent: typeof entry.accent === "string" ? entry.accent : "neutral",
                requiresSampleConfirmation: entry.requiresSampleConfirmation !== false,
              });
            }
          }
          return entries;
        },
        signal,
      );
    },
    async synthesize(input) {
      const response = await send(options, "/api/speech/synthesis", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          text: input.text,
          ...(input.format === undefined ? {} : { format: input.format }),
        }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      if (!response.ok) throw await failureOf(response, input.signal);
      const mediaType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
      if (!mediaType.startsWith("audio/")) {
        throw new SpeechClientFailure({
          message: "Speech synthesis returned something that is not audio.",
          status: response.status,
          category: "protocol",
        });
      }
      let bytes: Blob;
      try {
        bytes = await response.blob();
      } catch {
        throw (
          cancelled(input.signal) ??
          new SpeechClientFailure({
            message: "Voice returned an invalid response.",
            status: response.status,
            category: "protocol",
          })
        );
      }
      return { bytes, mediaType };
    },
  };
}

function localEnginePath(language: string | undefined): string {
  return language === undefined
    ? "/api/speech/local-engine"
    : `/api/speech/local-engine?${new URLSearchParams({ language }).toString()}`;
}

async function readSseEvents(
  options: SpeechClientOptions,
  path: string,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
  onEvent: (event: SpeechStreamEvent) => void,
  onError: (failure: SpeechClientFailure) => void,
): Promise<void> {
  try {
    const response = await options.fetch(new URL(path, options.baseUrl).toString(), {
      method: "GET",
      headers,
      signal,
    });
    if (!response.ok) {
      onError(await failureOf(response, signal));
      return;
    }
    if (response.body === null) {
      onError(
        new SpeechClientFailure({
          message: "Live dictation event stream was unavailable.",
          status: response.status,
          category: "unavailable",
        }),
      );
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const decodeEvent = decodeHostAnswer(SpeechStreamEvent);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const boundary = buffer.indexOf("\n\n");
        if (boundary === -1) break;
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const dataLines = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim());
        if (dataLines.length === 0) continue;
        try {
          const parsed: unknown = JSON.parse(dataLines.join("\n"));
          onEvent(decodeEvent(parsed));
        } catch {
          // Ignore malformed keepalive or unrecognized lines.
        }
      }
    }
  } catch {
    if (signal.aborted) return;
    onError(
      new SpeechClientFailure({
        message: "Live dictation event stream disconnected unexpectedly.",
        status: 0,
        category: "unavailable",
      }),
    );
  }
}

async function send(options: SpeechClientOptions, path: string, init: RequestInit) {
  try {
    return await options.fetch(new URL(path, options.baseUrl).toString(), init);
  } catch {
    if (init.signal?.aborted === true) {
      throw new SpeechClientFailure({
        message: "The voice request was cancelled.",
        status: 0,
        category: "interrupted",
      });
    }
    throw new SpeechClientFailure({
      message: "Voice is unavailable.",
      status: 0,
      category: "unavailable",
    });
  }
}

/**
 * An abort that lands after the response headers surfaces from the body read
 * rather than from `fetch`, so every body path has to name it a cancellation
 * instead of a protocol or provider fault.
 */
function cancelled(signal: AbortSignal | undefined): SpeechClientFailure | undefined {
  if (signal?.aborted !== true) return undefined;
  return new SpeechClientFailure({
    message: "The voice request was cancelled.",
    status: 0,
    category: "interrupted",
  });
}

async function decodeOrFail<T>(
  response: Response,
  decode: (value: unknown) => T,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (!response.ok) throw await failureOf(response, signal);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw (
      cancelled(signal) ??
      new SpeechClientFailure({
        message: "Voice returned an invalid response.",
        status: response.status,
        category: "protocol",
      })
    );
  }
  try {
    return decode(body);
  } catch {
    throw new SpeechClientFailure({
      message: "Voice response did not match the contract.",
      status: response.status,
      category: "protocol",
    });
  }
}

async function failureOf(
  response: Response,
  signal: AbortSignal | undefined,
): Promise<SpeechClientFailure> {
  try {
    const failure = decodeHostAnswer(SpeechFailureResponse)(await response.json());
    return new SpeechClientFailure({
      message: failure.error,
      status: response.status,
      category: failure.category,
      ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
      ...(failure.settingsTarget === undefined ? {} : { settingsTarget: failure.settingsTarget }),
    });
  } catch {
    return (
      cancelled(signal) ??
      new SpeechClientFailure({
        message: "Voice request failed.",
        status: response.status,
        category: "provider-failed",
      })
    );
  }
}
