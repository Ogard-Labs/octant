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
  readonly bufferedAmount?: number | undefined;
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
  if (options.instance.configuration.authentication !== "bearer") {
    return {
      status: "failed",
      providerFailure: {
        category: "unsupported",
        message: "Live cloud transcription requires an authenticated provider endpoint.",
      },
    };
  }

  const wsUrl = websocketUrlFor(
    options.provider,
    options.instance.configuration.baseUrl,
    String(options.modelId),
    options.language,
  );
  if (wsUrl === undefined) {
    return {
      status: "failed",
      providerFailure: {
        category: "unsupported",
        message: `Live transcription for ${options.instance.displayName} requires the provider's official HTTPS origin.`,
      },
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
  const confirmedBySegment = new Map<string, string>();
  const partialBuffers = new Map<string, string>();
  let totalBytes = 0;
  let segmentCounter = 0;
  let revisionCounter = 0;
  let closed = false;
  let finishing = false;
  let committedItemId: string | undefined;
  let geminiSetupReady = options.provider !== "google-live-transcribe";
  let geminiAudioStreamEnded = false;
  let geminiAudioSentSinceLastTurn = false;
  const pendingBeforeSetup: Array<string> = [];
  let pendingBeforeSetupBytes = 0;
  let geminiSettleTimer: ReturnType<typeof setTimeout> | undefined;
  let terminalFinishResult: SpeechStreamFinishResult | undefined;
  let finishResolve: ((result: SpeechStreamFinishResult) => void) | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let finishTimer: ReturnType<typeof setTimeout> | undefined;

  const emit = (event: SpeechStreamEvent) => {
    for (const listener of listeners) listener(event);
  };

  const clearTimers = () => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    if (finishTimer !== undefined) {
      clearTimeout(finishTimer);
      finishTimer = undefined;
    }
    if (geminiSettleTimer !== undefined) {
      clearTimeout(geminiSettleTimer);
      geminiSettleTimer = undefined;
    }
  };

  const confirmedTextNow = () => {
    const confirmed = Array.from(confirmedBySegment.values())
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const trailingPartials = Array.from(partialBuffers.values())
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    return [...confirmed, ...trailingPartials]
      .join(" ")
      .trim()
      .slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
  };

  const closeSession = (terminal?: SpeechStreamEvent, finishResult?: SpeechStreamFinishResult) => {
    if (closed) return;
    closed = true;
    clearTimers();
    try {
      socket.close(1000, "done");
    } catch {
      // Ignore close errors.
    }
    const resolvedOutcome: SpeechStreamFinishResult = finishResult ?? {
      status: "failed",
      providerFailure: {
        category: "unavailable",
        message: "Live transcription ended before completion.",
      },
    };
    terminalFinishResult = resolvedOutcome;
    if (terminal !== undefined) emit(terminal);
    const resolve = finishResolve;
    finishResolve = undefined;
    if (resolve !== undefined) resolve(resolvedOutcome);
  };

  const bumpIdle = () => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    idleTimer = setTimeout(() => {
      const confirmedText = confirmedTextNow();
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

  const handleProviderMessageText = (raw: string) => {
    if (closed || raw.length === 0) return;
    bumpIdle();
    let parsed: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value !== "object" || value === null) return;
      parsed = value as Record<string, unknown>;
    } catch {
      return;
    }

    if (options.provider === "google-live-transcribe" && parsed.setupComplete !== undefined) {
      geminiSetupReady = true;
      for (const frame of pendingBeforeSetup.splice(0)) {
        try {
          socket.send(frame);
        } catch {
          // Handled by error/close listeners.
        }
      }
      pendingBeforeSetupBytes = 0;
      return;
    }

    if (
      options.provider === "openai-live-transcribe" &&
      parsed.type === "input_audio_buffer.committed" &&
      typeof parsed.item_id === "string"
    ) {
      committedItemId = parsed.item_id;
      if (finishing && confirmedBySegment.has(committedItemId)) {
        const text = confirmedTextNow();
        closeSession({ kind: "completed", text }, { status: "completed", text });
      }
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
    if (translated === undefined) {
      if (options.provider === "google-live-transcribe") {
        const sc = parsed.serverContent as
          | { readonly turnComplete?: unknown; readonly generationComplete?: unknown }
          | undefined;
        if (sc?.turnComplete === true || sc?.generationComplete === true) {
          const hadFreshAudio = geminiAudioSentSinceLastTurn;
          geminiAudioSentSinceLastTurn = false;
          // Ignore stale turnComplete events from earlier turns before audioStreamEnd;
          // only complete when finishing after audioStreamEnd was actually sent.
          if (finishing && geminiAudioStreamEnded && hadFreshAudio) {
            const text = confirmedTextNow();
            closeSession({ kind: "completed", text }, { status: "completed", text });
          }
        }
      }
      return;
    }
    if (translated.kind === "final") {
      if (translated.text.trim().length > 0) {
        confirmedBySegment.set(translated.segmentId, translated.text.trim());
      }
      emit(translated);
      const completesAfterCommit =
        finishing &&
        ((options.provider === "openai-live-transcribe" &&
          committedItemId !== undefined &&
          translated.segmentId === committedItemId) ||
          options.provider === "elevenlabs-scribe-live" ||
          (options.provider === "google-live-transcribe" && geminiAudioStreamEnded));
      if (completesAfterCommit) {
        const text = confirmedTextNow();
        closeSession({ kind: "completed", text }, { status: "completed", text });
      }
      return;
    }
    if (translated.kind === "partial") {
      emit(translated);
      if (options.provider === "google-live-transcribe" && finishing) {
        if (geminiSettleTimer !== undefined) clearTimeout(geminiSettleTimer);
        geminiSettleTimer = setTimeout(() => {
          geminiSettleTimer = undefined;
          if (!closed && finishing) {
            const text = confirmedTextNow();
            closeSession({ kind: "completed", text }, { status: "completed", text });
          }
        }, 1_500);
      }
      return;
    }
    if (translated.kind === "completed") {
      const text =
        translated.text.trim().length > 0
          ? translated.text.trim().slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS)
          : confirmedTextNow();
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
  };

  socket.addEventListener("message", ({ data }) => {
    if (closed) return;
    if (typeof data === "string") {
      handleProviderMessageText(data);
      return;
    }
    if (data instanceof Uint8Array) {
      handleProviderMessageText(new TextDecoder().decode(data));
      return;
    }
    if (data instanceof ArrayBuffer) {
      handleProviderMessageText(new TextDecoder().decode(new Uint8Array(data)));
      return;
    }
    if (ArrayBuffer.isView(data)) {
      handleProviderMessageText(
        new TextDecoder().decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
      );
      return;
    }
    if (typeof Blob !== "undefined" && data instanceof Blob) {
      void data
        .text()
        .then((text) => handleProviderMessageText(text))
        .catch(() => undefined);
    }
  });

  socket.addEventListener("error", () => {
    const confirmedText = confirmedTextNow();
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
    const text = confirmedTextNow();
    closeSession(
      {
        kind: "interrupted",
        reason: finishing
          ? "The live transcription connection closed before returning the final transcript."
          : "The live transcription connection closed before completion.",
        confirmedText: text,
      },
      {
        status: "failed",
        providerFailure: {
          category: "unavailable",
          message: finishing
            ? "The live transcription connection closed before returning the final transcript."
            : "The live transcription connection closed before completion.",
        },
      },
    );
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
      const buffered = typeof socket.bufferedAmount === "number" ? socket.bufferedAmount : 0;
      if (buffered + pcm.byteLength > MAX_PENDING_BYTES) {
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
      bumpIdle();
      try {
        const frame = audioFramePayloadFor(options.provider, pcm);
        geminiAudioSentSinceLastTurn = true;
        if (!geminiSetupReady) {
          if (pendingBeforeSetupBytes + frame.length > MAX_PENDING_BYTES) {
            return {
              status: "rejected",
              message: "Audio arrived before Gemini Live setup completed.",
              category: "rate-limited",
            };
          }
          pendingBeforeSetup.push(frame);
          pendingBeforeSetupBytes += frame.length;
        } else {
          socket.send(frame);
        }
        return { status: "accepted" };
      } catch {
        closeSession(
          {
            kind: "interrupted",
            reason: "Could not send audio to the live transcription provider.",
            confirmedText: confirmedTextNow(),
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
        return Promise.resolve(
          terminalFinishResult ?? {
            status: "failed",
            providerFailure: {
              category: "unavailable",
              message: "Live transcription ended before completion.",
            },
          },
        );
      }
      finishing = true;
      return new Promise<SpeechStreamFinishResult>((resolve) => {
        finishResolve = resolve;
        try {
          const commitPayload = commitFramePayloadFor(options.provider);
          if (commitPayload !== undefined) {
            const encoded = JSON.stringify(commitPayload);
            if (!geminiSetupReady) {
              pendingBeforeSetup.push(encoded);
            } else {
              socket.send(encoded);
            }
          }
          if (options.provider === "google-live-transcribe") {
            geminiAudioStreamEnded = true;
            if (confirmedTextNow().length > 0) {
              geminiSettleTimer = setTimeout(() => {
                geminiSettleTimer = undefined;
                if (!closed && finishing) {
                  const text = confirmedTextNow();
                  closeSession({ kind: "completed", text }, { status: "completed", text });
                }
              }, 1_500);
            }
          }
        } catch {
          const text = confirmedTextNow();
          closeSession(
            {
              kind: "interrupted",
              reason: "Could not finalize the live transcription stream.",
              confirmedText: text,
            },
            {
              status: "failed",
              providerFailure: {
                category: "unavailable",
                message: "Could not finalize the live transcription stream.",
              },
            },
          );
          return;
        }
        finishTimer = setTimeout(() => {
          if (!closed) {
            const text = confirmedTextNow();
            closeSession(
              {
                kind: "interrupted",
                reason: "Live transcription timed out waiting for the final transcript.",
                confirmedText: text,
              },
              {
                status: "failed",
                providerFailure: {
                  category: "unavailable",
                  message: "Live transcription timed out waiting for the final transcript.",
                },
              },
            );
          }
        }, 5_000);
      });
    },
    cancel(reason) {
      closeSession(
        {
          kind: "interrupted",
          reason: reason ?? "Dictation cancelled.",
          confirmedText: confirmedTextNow(),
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

/**
 * Linearly resamples 16 kHz mono 16-bit signed little-endian PCM into 24 kHz
 * mono 16-bit signed little-endian PCM, as required by OpenAI Realtime `pcm16`.
 */
export function resamplePcm16kTo24k(pcm16k: Uint8Array): Uint8Array {
  const inputSamples = Math.floor(pcm16k.byteLength / 2);
  if (inputSamples === 0) return new Uint8Array(0);
  const inputView = new DataView(pcm16k.buffer, pcm16k.byteOffset, inputSamples * 2);
  const outputSamples = Math.ceil((inputSamples * 3) / 2);
  const output = new Uint8Array(outputSamples * 2);
  const outputView = new DataView(output.buffer);
  for (let i = 0; i < outputSamples; i += 1) {
    const srcPos = (i * 2) / 3;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = inputView.getInt16(Math.min(idx, inputSamples - 1) * 2, true);
    const s1 = inputView.getInt16(Math.min(idx + 1, inputSamples - 1) * 2, true);
    const interpolated = Math.round(s0 + (s1 - s0) * frac);
    const clamped = Math.max(-32768, Math.min(32767, interpolated));
    outputView.setInt16(i * 2, clamped, true);
  }
  return output;
}

const APPROVED_STREAMING_HOSTS: Readonly<Record<AuthorizedStreamingProvider, string>> = {
  "openai-live-transcribe": "api.openai.com",
  "mistral-voxtral-realtime": "api.mistral.ai",
  "elevenlabs-scribe-live": "api.elevenlabs.io",
  "google-live-transcribe": "generativelanguage.googleapis.com",
};

function websocketUrlFor(
  provider: AuthorizedStreamingProvider,
  baseUrl: string,
  modelId: string,
  language: string | undefined,
): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:") return undefined;
  if (parsed.username !== "" || parsed.password !== "") return undefined;
  if (parsed.port !== "" && parsed.port !== "443") return undefined;
  const canonicalHost = APPROVED_STREAMING_HOSTS[provider];
  if (parsed.hostname.toLowerCase() !== canonicalHost) return undefined;

  switch (provider) {
    case "openai-live-transcribe":
      return `wss://${canonicalHost}/v1/realtime?intent=transcription`;
    case "mistral-voxtral-realtime":
      return `wss://${canonicalHost}/v1/audio/transcriptions/realtime?model=${encodeURIComponent(modelId)}`;
    case "elevenlabs-scribe-live": {
      const params = new URLSearchParams({
        model_id: modelId,
        audio_format: "pcm_16000",
        multilang_mode: "true",
      });
      if (language !== undefined) params.set("language_code", language);
      return `wss://${canonicalHost}/v1/speech-to-text/realtime?${params.toString()}`;
    }
    case "google-live-transcribe":
      return `wss://${canonicalHost}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`;
  }
}

function websocketHeadersFor(
  provider: AuthorizedStreamingProvider,
  bearerToken: string | undefined,
): Record<string, string> {
  if (bearerToken === undefined) return {};
  switch (provider) {
    case "openai-live-transcribe":
      return { Authorization: `Bearer ${bearerToken}` };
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
        type: "session.update",
        session: {
          type: "transcription",
          audio: {
            input: {
              format: { type: "audio/pcm", rate: 24_000 },
              transcription: {
                model: modelId,
                ...(language === undefined ? {} : { languages: [language] }),
                ...(terms.length === 0 ? {} : { prompt: terms.join(", ").slice(0, 800) }),
              },
              turn_detection: null,
            },
          },
        },
      };
    case "mistral-voxtral-realtime":
      return {
        type: "session.update",
        session: {
          model: modelId,
          audio_format: { encoding: "pcm_s16le", sample_rate: 16_000 },
          ...(language === undefined ? {} : { language }),
          ...(terms.length === 0 ? {} : { context_bias: terms.slice(0, 100) }),
        },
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
  switch (provider) {
    case "openai-live-transcribe": {
      const pcm24k = resamplePcm16kTo24k(pcm);
      return JSON.stringify({
        type: "input_audio_buffer.append",
        audio: Buffer.from(pcm24k).toString("base64"),
      });
    }
    case "mistral-voxtral-realtime":
      return JSON.stringify({
        type: "input_audio.append",
        audio: Buffer.from(pcm).toString("base64"),
      });
    case "elevenlabs-scribe-live":
      return JSON.stringify({
        message_type: "input_audio_chunk",
        audio_base_64: Buffer.from(pcm).toString("base64"),
      });
    case "google-live-transcribe":
      return JSON.stringify({
        realtimeInput: {
          audio: {
            mimeType: "audio/pcm;rate=16000",
            data: Buffer.from(pcm).toString("base64"),
          },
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
        const piece =
          typeof payload.text === "string"
            ? payload.text
            : typeof payload.delta === "string"
              ? payload.delta
              : "";
        const segmentId =
          typeof payload.segment_id === "string" ? payload.segment_id : "mistral-seg-1";
        const accumulated = `${partialBuffers.get(segmentId) ?? ""}${piece}`;
        partialBuffers.set(segmentId, accumulated);
        return {
          kind: "partial",
          segmentId,
          revision: nextRevision(),
          text: accumulated,
          timestampMs,
        };
      }
      if (type === "transcription.done" || type === "transcript.final") {
        const explicitText = typeof payload.text === "string" ? payload.text : "";
        const fallbackAccumulated = Array.from(partialBuffers.values()).join("").trim();
        partialBuffers.clear();
        return {
          kind: "completed",
          text: explicitText.trim().length > 0 ? explicitText : fallbackAccumulated,
        };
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
        | {
            readonly inputTranscription?: { readonly text?: unknown; readonly finished?: unknown };
            readonly turnComplete?: unknown;
            readonly generationComplete?: unknown;
          }
        | undefined;
      const transcription = serverContent?.inputTranscription;
      if (transcription !== undefined && typeof transcription.text === "string") {
        const piece = transcription.text;
        const prev = partialBuffers.get("google-live") ?? "";
        const accumulated =
          prev.length === 0 ? piece : piece.startsWith(prev) ? piece : `${prev}${piece}`;
        partialBuffers.set("google-live", accumulated);
        if (
          transcription.finished === true ||
          serverContent?.turnComplete === true ||
          serverContent?.generationComplete === true
        ) {
          // Clear the partial buffer after finalizing this sentence so subsequent
          // finished pieces do not duplicate earlier sentences.
          partialBuffers.delete("google-live");
          return {
            kind: "final",
            segmentId: nextSegmentId(),
            revision: nextRevision(),
            text: accumulated.trim(),
            timestampMs,
          };
        }
        return {
          kind: "partial",
          segmentId: "google-live",
          revision: nextRevision(),
          text: accumulated,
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
