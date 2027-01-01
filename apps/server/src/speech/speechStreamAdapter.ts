import {
  SPEECH_STREAM_IDLE_TIMEOUT_MS,
  SPEECH_STREAM_MAX_FRAME_BYTES,
  SPEECH_STREAM_MAX_TOTAL_BYTES,
  SPEECH_TRANSCRIPT_MAX_CHARACTERS,
  type OpenAiCompatibleProviderInstance,
  type ProviderFailure,
  type ProviderModelId,
  type SpeechStreamEvent,
  type VoiceDictionaryTerm,
} from "@octant/contracts";
import {
  openAiSpeechAuthenticationProblem,
  type AuthorizedStreamingProvider,
} from "@octant/domain";
import type { ProviderCredentialResolver } from "../providers/credentialBrokerClient";

export interface SpeechStreamSession {
  readonly route: "local" | "cloud";
  readonly language?: string | undefined;
  readonly modelId?: ProviderModelId | undefined;
  readonly subscribe: (listener: (event: SpeechStreamEvent) => void) => () => void;
  readonly sendFrame: (pcm: Uint8Array) => Promise<SpeechStreamFrameResult>;
  readonly finish: () => Promise<SpeechStreamFinishResult>;
  readonly cancel: (reason?: string) => void;
}

export type SpeechStreamFrameResult =
  | { readonly status: "accepted" }
  | {
      readonly status: "rejected";
      readonly message: string;
      readonly category: ProviderFailure["category"] | "invalid";
    };

export type SpeechStreamFinishResult =
  | { readonly status: "completed"; readonly text: string }
  | { readonly status: "failed"; readonly providerFailure: ProviderFailure };

export type SpeechStreamStartResult =
  | { readonly status: "ready"; readonly session: SpeechStreamSession }
  | { readonly status: "failed"; readonly providerFailure: ProviderFailure };

export interface SpeechWebSocket {
  readonly readyState: number;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  addEventListener(event: string, listener: (event: { readonly data?: unknown }) => void): void;
}

export type SpeechWebSocketFactory = (
  url: string,
  headers: Readonly<Record<string, string>>,
) => SpeechWebSocket;

export interface CloudSpeechStreamOptions {
  readonly provider: AuthorizedStreamingProvider;
  readonly instance: OpenAiCompatibleProviderInstance;
  readonly modelId: ProviderModelId;
  readonly language?: string | undefined;
  readonly dictionary?: ReadonlyArray<VoiceDictionaryTerm> | undefined;
  readonly credentialResolver?: ProviderCredentialResolver | undefined;
  readonly createWebSocket?: SpeechWebSocketFactory | undefined;
  readonly idleTimeoutMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

const WS_OPEN = 1;
const MAX_PENDING_BYTES = SPEECH_STREAM_MAX_FRAME_BYTES * 8;

/**
 * Establishes one dedicated cloud streaming STT session (never a conversational
 * agent) for an authorized live transcription model. Enforces frame bounds,
 * total byte bounds, idle timeout, single-shot failure (zero automatic retry),
 * and immediate socket close on cancel or completion.
 */
export async function startCloudSpeechStream(
  options: CloudSpeechStreamOptions,
): Promise<SpeechStreamStartResult> {
  const authProblem = openAiSpeechAuthenticationProblem(options.instance);
  if (authProblem !== undefined) {
    return {
      status: "failed",
      providerFailure: { category: "unsupported", message: authProblem },
    };
  }

  let bearerToken: string | undefined;
  if (options.instance.configuration.authentication === "bearer") {
    if (options.credentialResolver === undefined) {
      return {
        status: "failed",
        providerFailure: {
          category: "unauthenticated",
          message: `Missing credential for ${options.instance.displayName}.`,
        },
      };
    }
    try {
      const resolved = await options.credentialResolver.resolve(String(options.instance.id));
      if (resolved.trim().length === 0) {
        return {
          status: "failed",
          providerFailure: {
            category: "unauthenticated",
            message: `Credential for ${options.instance.displayName} is unavailable.`,
          },
        };
      }
      bearerToken = resolved.trim();
    } catch {
      return {
        status: "failed",
        providerFailure: {
          category: "unauthenticated",
          message: `Could not resolve credential for ${options.instance.displayName}.`,
        },
      };
    }
  }

  const wsUrl = websocketUrlFor(
    options.provider,
    options.instance.configuration.baseUrl,
    String(options.modelId),
    options.language,
  );
  const headers = websocketHeadersFor(options.provider, bearerToken);
  const factory = options.createWebSocket ?? defaultWebSocketFactory;
  const idleTimeoutMs = options.idleTimeoutMs ?? SPEECH_STREAM_IDLE_TIMEOUT_MS;
  const now = options.now ?? Date.now;

  let socket: SpeechWebSocket;
  try {
    socket = factory(wsUrl, headers);
  } catch {
    return {
      status: "failed",
      providerFailure: {
        category: "unavailable",
        message: "Live streaming transcription could not open a connection.",
      },
    };
  }

  const listeners = new Set<(event: SpeechStreamEvent) => void>();
  const confirmedSegments: Array<string> = [];
  const partialBuffers = new Map<string, string>();
  let totalBytes = 0;
  let pendingBytes = 0;
  let segmentCounter = 0;
  let revisionCounter = 0;
  let closed = false;
  let finishing = false;
  let finishResolve: ((result: SpeechStreamFinishResult) => void) | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const emit = (event: SpeechStreamEvent) => {
    for (const listener of listeners) listener(event);
  };

  const clearIdle = () => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  };

  const closeSession = (terminal?: SpeechStreamEvent, finishResult?: SpeechStreamFinishResult) => {
    if (closed) return;
    closed = true;
    clearIdle();
    try {
      socket.close(1000, "done");
    } catch {
      // Ignore close errors.
    }
    if (terminal !== undefined) emit(terminal);
    const resolve = finishResolve;
    finishResolve = undefined;
    if (resolve !== undefined) {
      resolve(
        finishResult ?? {
          status: "completed",
          text: confirmedSegments.join(" ").trim().slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS),
        },
      );
    }
  };

  const bumpIdle = () => {
    clearIdle();
    idleTimer = setTimeout(() => {
      const confirmedText = confirmedSegments.join(" ").trim();
      closeSession(
        {
          kind: "interrupted",
          reason: "Live dictation timed out waiting for audio.",
          confirmedText,
        },
        {
          status: "failed",
          providerFailure: {
            category: "unavailable",
            message: "Live dictation timed out waiting for audio.",
          },
        },
      );
    }, idleTimeoutMs);
  };

  const opened = await new Promise<boolean>((resolve) => {
    let settled = false;
    const finishOpen = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const openTimer = setTimeout(() => finishOpen(false), 10_000);
    socket.addEventListener("open", () => {
      clearTimeout(openTimer);
      finishOpen(true);
    });
    socket.addEventListener("error", () => {
      clearTimeout(openTimer);
      finishOpen(false);
    });
    socket.addEventListener("close", () => {
      clearTimeout(openTimer);
      finishOpen(false);
    });
  });

  if (!opened) {
    try {
      socket.close(1000, "connect-failed");
    } catch {
      // Ignore.
    }
    return {
      status: "failed",
      providerFailure: {
        category: "unavailable",
        message: `Could not start live transcription with ${options.instance.displayName}.`,
      },
    };
  }

  // Send provider-specific dedicated transcription session configuration
  // immediately after open (no tools, no conversational replies).
  const initFrame = initialSessionFrameFor(
    options.provider,
    String(options.modelId),
    options.language,
    options.dictionary,
  );
  if (initFrame !== undefined) {
    socket.send(JSON.stringify(initFrame));
  }
  bumpIdle();

  socket.addEventListener("message", ({ data }) => {
    if (closed) return;
    bumpIdle();
    const raw = typeof data === "string" ? data : "";
    if (raw.length === 0) return;
    let parsed: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value !== "object" || value === null) return;
      parsed = value as Record<string, unknown>;
    } catch {
      return;
    }

    const translated = translateProviderStreamMessage(
      options.provider,
      parsed,
      partialBuffers,
      () => `seg-${String(++segmentCounter)}`,
      () => ++revisionCounter,
      now(),
    );
    if (translated === undefined) return;
    if (translated.kind === "final") {
      if (translated.text.trim().length > 0) confirmedSegments.push(translated.text.trim());
      emit(translated);
      if (finishing) {
        const text = confirmedSegments.join(" ").trim().slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
        closeSession({ kind: "completed", text }, { status: "completed", text });
      }
      return;
    }
    if (translated.kind === "partial") {
      emit(translated);
      return;
    }
    if (translated.kind === "completed") {
      const text =
        translated.text.trim().length > 0
          ? translated.text.trim().slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS)
          : confirmedSegments.join(" ").trim().slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
      closeSession({ kind: "completed", text }, { status: "completed", text });
      return;
    }
    if (translated.kind === "failed") {
      closeSession(translated, {
        status: "failed",
        providerFailure: {
          category:
            translated.category === "unconfigured" || translated.category === "invalid"
              ? "provider-failed"
              : translated.category,
          message: translated.error,
        },
      });
    }
  });

  socket.addEventListener("error", () => {
    const confirmedText = confirmedSegments.join(" ").trim();
    closeSession(
      {
        kind: "interrupted",
        reason: "The live transcription connection ended unexpectedly.",
        confirmedText,
      },
      {
        status: "failed",
        providerFailure: {
          category: "unavailable",
          message: "The live transcription connection ended unexpectedly.",
        },
      },
    );
  });

  socket.addEventListener("close", () => {
    if (closed) return;
    const text = confirmedSegments.join(" ").trim().slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
    if (finishing) {
      closeSession({ kind: "completed", text }, { status: "completed", text });
    } else {
      closeSession(
        {
          kind: "interrupted",
          reason: "The live transcription connection closed before completion.",
          confirmedText: text,
        },
        {
          status: "failed",
          providerFailure: {
            category: "unavailable",
            message: "The live transcription connection closed before completion.",
          },
        },
      );
    }
  });

  const session: SpeechStreamSession = {
    route: "cloud",
    language: options.language,
    modelId: options.modelId,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async sendFrame(pcm) {
      if (closed || finishing) {
        return {
          status: "rejected",
          message: "The live dictation session is already closed.",
          category: "invalid",
        };
      }
      if (
        pcm.byteLength === 0 ||
        pcm.byteLength % 2 !== 0 ||
        pcm.byteLength > SPEECH_STREAM_MAX_FRAME_BYTES
      ) {
        return {
          status: "rejected",
          message: "Audio frame size is invalid.",
          category: "invalid",
        };
      }
      if (totalBytes + pcm.byteLength > SPEECH_STREAM_MAX_TOTAL_BYTES) {
        return {
          status: "rejected",
          message: "The live dictation exceeded the two-minute recording limit.",
          category: "invalid",
        };
      }
      if (pendingBytes + pcm.byteLength > MAX_PENDING_BYTES) {
        return {
          status: "rejected",
          message: "Audio arrived faster than the live transcription connection could accept.",
          category: "rate-limited",
        };
      }
      if (socket.readyState !== WS_OPEN) {
        return {
          status: "rejected",
          message: "Live transcription connection is no longer open.",
          category: "unavailable",
        };
      }
      totalBytes += pcm.byteLength;
      pendingBytes += pcm.byteLength;
      bumpIdle();
      try {
        const frame = audioFramePayloadFor(options.provider, pcm);
        socket.send(frame);
        pendingBytes = Math.max(0, pendingBytes - pcm.byteLength);
        return { status: "accepted" };
      } catch {
        pendingBytes = Math.max(0, pendingBytes - pcm.byteLength);
        closeSession(
          {
            kind: "interrupted",
            reason: "Could not send audio to the live transcription provider.",
            confirmedText: confirmedSegments.join(" ").trim(),
          },
          {
            status: "failed",
            providerFailure: {
              category: "unavailable",
              message: "Could not send audio to the live transcription provider.",
            },
          },
        );
        return {
          status: "rejected",
          message: "Could not send audio to the live transcription provider.",
          category: "unavailable",
        };
      }
    },
    finish() {
      if (closed) {
        return Promise.resolve({
          status: "completed",
          text: confirmedSegments.join(" ").trim().slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS),
        });
      }
      finishing = true;
      return new Promise<SpeechStreamFinishResult>((resolve) => {
        finishResolve = resolve;
        try {
          const commitPayload = commitFramePayloadFor(options.provider);
          if (commitPayload !== undefined) socket.send(JSON.stringify(commitPayload));
        } catch {
          const text = confirmedSegments
            .join(" ")
            .trim()
            .slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
          closeSession({ kind: "completed", text }, { status: "completed", text });
          return;
        }
        setTimeout(() => {
          if (!closed) {
            const text = confirmedSegments
              .join(" ")
              .trim()
              .slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
            closeSession({ kind: "completed", text }, { status: "completed", text });
          }
        }, 5_000);
      });
    },
    cancel(reason) {
      closeSession(
        {
          kind: "interrupted",
          reason: reason ?? "Dictation cancelled.",
          confirmedText: confirmedSegments.join(" ").trim(),
        },
        {
          status: "failed",
          providerFailure: {
            category: "interrupted",
            message: reason ?? "Dictation cancelled.",
          },
        },
      );
    },
  };

  return { status: "ready", session };
}

function websocketUrlFor(
  provider: AuthorizedStreamingProvider,
  baseUrl: string,
  modelId: string,
  language: string | undefined,
): string {
  const parsed = new URL(baseUrl);
  const protocol = parsed.protocol === "http:" ? "ws:" : "wss:";
  const host = parsed.host;
  switch (provider) {
    case "openai-live-transcribe":
      return `${protocol}//${host}/v1/realtime?intent=transcription`;
    case "mistral-voxtral-realtime":
      return `${protocol}//${host}/v1/audio/transcriptions/realtime?model=${encodeURIComponent(modelId)}`;
    case "elevenlabs-scribe-live": {
      const params = new URLSearchParams({
        model_id: modelId,
        audio_format: "pcm_16000",
        multilang_mode: "true",
      });
      if (language !== undefined) params.set("language_code", language);
      return `${protocol}//${host}/v1/speech-to-text/realtime?${params.toString()}`;
    }
    case "google-live-transcribe":
      return `${protocol}//${host}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`;
  }
}

function websocketHeadersFor(
  provider: AuthorizedStreamingProvider,
  bearerToken: string | undefined,
): Record<string, string> {
  if (bearerToken === undefined) return {};
  switch (provider) {
    case "openai-live-transcribe":
      return { Authorization: `Bearer ${bearerToken}`, "OpenAI-Beta": "realtime=v1" };
    case "mistral-voxtral-realtime":
      return { Authorization: `Bearer ${bearerToken}` };
    case "elevenlabs-scribe-live":
      return { "xi-api-key": bearerToken };
    case "google-live-transcribe":
      return { "x-goog-api-key": bearerToken };
  }
}

function initialSessionFrameFor(
  provider: AuthorizedStreamingProvider,
  modelId: string,
  language: string | undefined,
  dictionary: ReadonlyArray<VoiceDictionaryTerm> | undefined,
): Record<string, unknown> | undefined {
  const terms = dictionary?.map(String) ?? [];
  switch (provider) {
    case "openai-live-transcribe":
      return {
        type: "transcription_session.update",
        session: {
          input_audio_format: "pcm16",
          input_audio_transcription: {
            model: modelId,
            ...(language === undefined ? {} : { language }),
            ...(terms.length === 0 ? {} : { prompt: terms.join(", ").slice(0, 800) }),
          },
          turn_detection: null,
        },
      };
    case "mistral-voxtral-realtime":
      return {
        type: "session.update",
        model: modelId,
        audio_format: { encoding: "pcm_s16le", sample_rate: 16_000 },
        ...(language === undefined ? {} : { language }),
        ...(terms.length === 0 ? {} : { context_bias: terms.slice(0, 100) }),
      };
    case "elevenlabs-scribe-live":
      return {
        message_type: "session_config",
        multilang_mode: true,
        ...(terms.length === 0 ? {} : { keyterms: terms.slice(0, 100) }),
      };
    case "google-live-transcribe":
      return {
        setup: {
          model: `models/${modelId}`,
          generationConfig: { responseModalities: ["TEXT"] },
          inputAudioTranscription: {},
        },
      };
  }
}

function audioFramePayloadFor(provider: AuthorizedStreamingProvider, pcm: Uint8Array): string {
  const audioBase64 = Buffer.from(pcm).toString("base64");
  switch (provider) {
    case "openai-live-transcribe":
      return JSON.stringify({ type: "input_audio_buffer.append", audio: audioBase64 });
    case "mistral-voxtral-realtime":
      return JSON.stringify({ type: "input_audio.append", audio: audioBase64 });
    case "elevenlabs-scribe-live":
      return JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: audioBase64 });
    case "google-live-transcribe":
      return JSON.stringify({
        realtimeInput: {
          mediaChunks: [{ mimeType: "audio/pcm;rate=16000", data: audioBase64 }],
        },
      });
  }
}

function commitFramePayloadFor(
  provider: AuthorizedStreamingProvider,
): Record<string, unknown> | undefined {
  switch (provider) {
    case "openai-live-transcribe":
      return { type: "input_audio_buffer.commit" };
    case "mistral-voxtral-realtime":
      return { type: "input_audio.end" };
    case "elevenlabs-scribe-live":
      return { message_type: "input_audio_chunk", audio_base_64: "", commit: true };
    case "google-live-transcribe":
      return { realtimeInput: { audioStreamEnd: true } };
  }
}

function translateProviderStreamMessage(
  provider: AuthorizedStreamingProvider,
  payload: Record<string, unknown>,
  partialBuffers: Map<string, string>,
  nextSegmentId: () => string,
  nextRevision: () => number,
  timestampMs: number,
): SpeechStreamEvent | undefined {
  const type =
    typeof payload.type === "string"
      ? payload.type
      : typeof payload.message_type === "string"
        ? payload.message_type
        : undefined;

  if (type === "error" || payload.error !== undefined) {
    const errObj = payload.error as
      | { readonly message?: unknown; readonly code?: unknown }
      | undefined;
    const rawCode = typeof errObj?.code === "string" ? errObj.code.toLowerCase() : "";
    const category: ProviderFailure["category"] =
      rawCode.includes("rate") || rawCode.includes("quota")
        ? "rate-limited"
        : rawCode.includes("auth") || rawCode.includes("key")
          ? "unauthenticated"
          : "provider-failed";
    return {
      kind: "failed",
      error: "Live transcription failed at the speech provider.",
      category,
    };
  }

  switch (provider) {
    case "openai-live-transcribe": {
      if (type === "conversation.item.input_audio_transcription.delta") {
        const delta = typeof payload.delta === "string" ? payload.delta : "";
        const segmentId = typeof payload.item_id === "string" ? payload.item_id : "openai-live";
        const accumulated = `${partialBuffers.get(segmentId) ?? ""}${delta}`;
        partialBuffers.set(segmentId, accumulated);
        return {
          kind: "partial",
          segmentId,
          revision: nextRevision(),
          text: accumulated,
          timestampMs,
        };
      }
      if (type === "conversation.item.input_audio_transcription.completed") {
        const text = typeof payload.transcript === "string" ? payload.transcript : "";
        const segmentId = typeof payload.item_id === "string" ? payload.item_id : nextSegmentId();
        partialBuffers.delete(segmentId);
        return { kind: "final", segmentId, revision: nextRevision(), text, timestampMs };
      }
      return undefined;
    }
    case "mistral-voxtral-realtime": {
      if (type === "transcription.text.delta" || type === "transcript.partial") {
        const text = typeof payload.text === "string" ? payload.text : "";
        const segmentId =
          typeof payload.segment_id === "string" ? payload.segment_id : "mistral-seg-1";
        return { kind: "partial", segmentId, revision: nextRevision(), text, timestampMs };
      }
      if (type === "transcription.done" || type === "transcript.final") {
        const text = typeof payload.text === "string" ? payload.text : "";
        return { kind: "completed", text };
      }
      return undefined;
    }
    case "elevenlabs-scribe-live": {
      if (type === "partial_transcript") {
        const text = typeof payload.text === "string" ? payload.text : "";
        return {
          kind: "partial",
          segmentId: typeof payload.segment_id === "string" ? payload.segment_id : "scribe-live",
          revision: nextRevision(),
          text,
          timestampMs,
        };
      }
      if (type === "committed_transcript") {
        const text = typeof payload.text === "string" ? payload.text : "";
        return {
          kind: "final",
          segmentId: typeof payload.segment_id === "string" ? payload.segment_id : nextSegmentId(),
          revision: nextRevision(),
          text,
          timestampMs,
        };
      }
      return undefined;
    }
    case "google-live-transcribe": {
      const serverContent = payload.serverContent as
        | { readonly inputTranscription?: { readonly text?: unknown; readonly finished?: unknown } }
        | undefined;
      const transcription = serverContent?.inputTranscription;
      if (transcription !== undefined && typeof transcription.text === "string") {
        if (transcription.finished === true) {
          return {
            kind: "final",
            segmentId: nextSegmentId(),
            revision: nextRevision(),
            text: transcription.text,
            timestampMs,
          };
        }
        return {
          kind: "partial",
          segmentId: "google-live",
          revision: nextRevision(),
          text: transcription.text,
          timestampMs,
        };
      }
      return undefined;
    }
  }
}

interface WebSocketCtor {
  new (
    url: string,
    options?: { readonly headers?: Readonly<Record<string, string>> },
  ): SpeechWebSocket;
}

function defaultWebSocketFactory(
  url: string,
  headers: Readonly<Record<string, string>>,
): SpeechWebSocket {
  const ctor: unknown = Reflect.get(globalThis, "WebSocket");
  if (typeof ctor !== "function") {
    throw new Error("WebSocket is not available in this runtime.");
  }
  const SocketClass = ctor as WebSocketCtor;
  return new SocketClass(url, { headers });
}
