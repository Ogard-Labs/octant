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
      void readSseEvents(options, eventsPath, headers, sseAbort.signal, (event) => {
        if (!closed) input.onEvent(event);
      });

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
        async sendFrame(pcm) {
          if (closed) return;
          const frameResponse = await send(
            options,
            `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}/frames`,
            {
              method: "POST",
              headers: {
                ...headers,
                "content-type": "application/octet-stream",
                "x-octant-capture-revision": String(started.captureRevision),
              },
              body: Uint8Array.from(pcm),
              signal: sseAbort.signal,
            },
          );
          if (!frameResponse.ok) throw await failureOf(frameResponse, sseAbort.signal);
        },
        async finish() {
          try {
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
): Promise<void> {
  try {
    const response = await options.fetch(new URL(path, options.baseUrl).toString(), {
      method: "GET",
      headers,
      signal,
    });
    if (!response.ok || response.body === null) return;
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
    // Stream closed or aborted cleanly.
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
