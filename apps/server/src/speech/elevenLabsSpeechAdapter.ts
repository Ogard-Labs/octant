import {
  SPEECH_SYNTHESIS_FORMAT_MEDIA_TYPES,
  SPEECH_SYNTHESIS_MAX_AUDIO_BYTES,
  SPEECH_TRANSCRIPT_MAX_CHARACTERS,
  type OpenAiCompatibleProviderInstance,
  type ProviderFailure,
  type SpeechAudioMediaType,
  type SpeechSynthesisFormat,
} from "@octant/contracts";
import { isElevenLabsApiBaseUrl } from "@octant/domain";
import type { ProviderCredentialResolver } from "../providers/credentialBrokerClient";
import type { CompatibleFetch } from "../providers/openAiCompatibleEndpoint";
import type {
  SpeechAdapter,
  SpeechSynthesisRequestInput,
  SpeechSynthesisResult,
  SpeechTranscriptionPreferences,
  SpeechTranscriptionRequest,
  SpeechTranscriptionResult,
} from "./speechAdapter";

const SAFE_VOICE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

const AUDIO_FILE_EXTENSIONS: Readonly<Record<SpeechAudioMediaType, string>> = {
  "audio/wav": "wav",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/flac": "flac",
};

const WAV_HEADER_BYTES = 44;

/**
 * Wraps raw 44.1 kHz mono 16-bit signed little-endian PCM (ElevenLabs
 * `pcm_44100`) in a standard 44-byte RIFF/WAVE header so browsers and native
 * audio players decode it cleanly as `audio/wav`.
 */
export function wrapPcm16MonoAsWav(pcm: Uint8Array, sampleRate = 44_100): Uint8Array {
  const wav = new Uint8Array(WAV_HEADER_BYTES + pcm.byteLength);
  const view = new DataView(wav.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) wav[offset + i] = text.charCodeAt(i);
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + pcm.byteLength, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk length
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, sampleRate, true); // SampleRate
  view.setUint32(28, sampleRate * 2, true); // ByteRate = SampleRate * Channels * BitsPerSample/8
  view.setUint16(32, 2, true); // BlockAlign = Channels * BitsPerSample/8
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, "data");
  view.setUint32(40, pcm.byteLength, true);
  wav.set(pcm, WAV_HEADER_BYTES);
  return wav;
}

async function readBoundedResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: "empty" | "too-large" }
> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null) {
    const numeric = Number(declaredLength);
    if (Number.isFinite(numeric) && numeric > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, reason: "too-large" };
    }
  }
  if (response.body === null) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0) return { ok: false, reason: "empty" };
    if (bytes.byteLength > maxBytes) return { ok: false, reason: "too-large" };
    return { ok: true, bytes };
  }
  const reader = response.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value === undefined || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "too-large" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return { ok: false, reason: "empty" };
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: combined };
}

const ELEVENLABS_OUTPUT_FORMATS: Readonly<Record<SpeechSynthesisFormat, string>> = {
  mp3: "mp3_44100_128",
  opus: "opus_48000_64",
  wav: "pcm_44100",
};

export interface ElevenLabsVoiceCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly language: string;
  readonly accent: string;
  /** Preview audio is never auto-generated without explicit confirmation. */
  readonly requiresSampleConfirmation: true;
}

export interface ElevenLabsSpeechAdapterOptions {
  readonly instance: OpenAiCompatibleProviderInstance;
  readonly transcriptionPreferences?: SpeechTranscriptionPreferences | undefined;
  readonly credentialResolver?: ProviderCredentialResolver | undefined;
  readonly fetch?: CompatibleFetch | undefined;
}

function classifyElevenLabsFailure(status: number): ProviderFailure {
  if (status === 401 || status === 403) {
    return {
      category: "unauthenticated",
      message:
        "ElevenLabs rejected the API key or lacked speech permission. Check your key's scopes, or replace it in Settings › Octant Harness.",
    };
  }
  if (status === 402) {
    return {
      category: "rate-limited",
      message:
        "ElevenLabs credits are depleted for this account. Check your ElevenLabs plan or switch to local speech.",
    };
  }
  if (status === 404) {
    return {
      category: "unsupported",
      message:
        "The selected ElevenLabs voice or model was not found. Pick an available voice in Voice settings.",
    };
  }
  if (status === 429) {
    return {
      category: "rate-limited",
      message: "ElevenLabs rate-limited this request. Wait a moment before retrying.",
    };
  }
  return {
    category: "unavailable",
    message: `ElevenLabs returned HTTP ${String(status)}.`,
  };
}

function baseOriginOf(baseUrl: string): string | undefined {
  if (!isElevenLabsApiBaseUrl(baseUrl)) return undefined;
  try {
    return new URL(baseUrl).origin;
  } catch {
    return undefined;
  }
}

async function resolveApiKey(
  instance: OpenAiCompatibleProviderInstance,
  resolver: ProviderCredentialResolver | undefined,
): Promise<
  | { readonly ok: true; readonly key: string }
  | { readonly ok: false; readonly failure: ProviderFailure }
> {
  const key = (await resolver?.resolve(String(instance.id)))?.trim() ?? "";
  if (key.length === 0) {
    return {
      ok: false,
      failure: {
        category: "unauthenticated",
        message: "ElevenLabs requires an API key stored in Octant's credential broker.",
      },
    };
  }
  return { ok: true, key };
}

/**
 * Native ElevenLabs speech adapter using `xi-api-key` resolved per request from
 * the host broker. Refuses cross-origin redirects, validates audio media types
 * and bounds, aborts immediately on Stop, and never retries across other keys.
 */
export function makeElevenLabsSpeechAdapter(
  options: ElevenLabsSpeechAdapterOptions,
): SpeechAdapter {
  const fetchFn: CompatibleFetch = options.fetch ?? globalThis.fetch;

  return {
    async transcribe(request: SpeechTranscriptionRequest): Promise<SpeechTranscriptionResult> {
      const origin = baseOriginOf(options.instance.configuration.baseUrl);
      if (origin === undefined) {
        return {
          status: "failed",
          providerFailure: {
            category: "unsupported",
            message: "ElevenLabs speech requires an official https://api.elevenlabs.io host.",
          },
        };
      }
      const keyResult = await resolveApiKey(options.instance, options.credentialResolver);
      if (!keyResult.ok) return { status: "failed", providerFailure: keyResult.failure };

      const form = new FormData();
      form.set("model_id", String(request.modelId));
      const language = request.language ?? options.transcriptionPreferences?.language;
      if (language !== undefined && language.trim().length > 0) {
        form.set("language_code", language.trim());
      }
      const dictionary = options.transcriptionPreferences?.dictionary ?? [];
      for (const term of dictionary.slice(0, 100)) {
        form.append("keyterms", term);
      }
      form.set(
        "file",
        new Blob([Uint8Array.from(request.audio)], { type: request.mediaType }),
        `recording.${AUDIO_FILE_EXTENSIONS[request.mediaType]}`,
      );

      try {
        const response = await fetchFn(`${origin}/v1/speech-to-text`, {
          method: "POST",
          headers: { "xi-api-key": keyResult.key },
          body: form,
          redirect: "error",
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        });
        if (!response.ok) {
          return { status: "failed", providerFailure: classifyElevenLabsFailure(response.status) };
        }
        const payload = (await response.json()) as { readonly text?: unknown };
        if (typeof payload?.text !== "string") {
          return {
            status: "failed",
            providerFailure: {
              category: "protocol",
              message: "ElevenLabs returned an invalid transcription response.",
            },
          };
        }
        const trimmed = payload.text.trim();
        return {
          status: "completed",
          text:
            trimmed.length > SPEECH_TRANSCRIPT_MAX_CHARACTERS
              ? trimmed.slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS)
              : trimmed,
        };
      } catch (error) {
        if (request.signal?.aborted) {
          return {
            status: "failed",
            providerFailure: { category: "interrupted", message: "Transcription was stopped." },
          };
        }
        return {
          status: "failed",
          providerFailure: {
            category: "unavailable",
            message:
              error instanceof Error && error.message.includes("redirect")
                ? "ElevenLabs request was blocked because it attempted a redirect."
                : "Could not reach ElevenLabs for transcription.",
          },
        };
      }
    },

    async synthesize(request: SpeechSynthesisRequestInput): Promise<SpeechSynthesisResult> {
      const origin = baseOriginOf(options.instance.configuration.baseUrl);
      if (origin === undefined) {
        return {
          status: "failed",
          providerFailure: {
            category: "unsupported",
            message: "ElevenLabs speech requires an official https://api.elevenlabs.io host.",
          },
        };
      }
      const voiceId = String(request.voice).trim();
      if (!SAFE_VOICE_ID_PATTERN.test(voiceId)) {
        return {
          status: "failed",
          providerFailure: {
            category: "unsupported",
            message:
              "Selected ElevenLabs voice ID is invalid. Choose a valid voice in Voice settings.",
          },
        };
      }
      const keyResult = await resolveApiKey(options.instance, options.credentialResolver);
      if (!keyResult.ok) return { status: "failed", providerFailure: keyResult.failure };

      const outputFormat = ELEVENLABS_OUTPUT_FORMATS[request.format];
      const url = `${origin}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${encodeURIComponent(outputFormat)}`;
      try {
        const response = await fetchFn(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "xi-api-key": keyResult.key,
          },
          body: JSON.stringify({
            text: request.text,
            model_id: String(request.modelId),
          }),
          redirect: "error",
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        });
        if (!response.ok) {
          return { status: "failed", providerFailure: classifyElevenLabsFailure(response.status) };
        }
        const declared =
          response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
        if (
          declared.length > 0 &&
          !declared.startsWith("audio/") &&
          declared !== "application/octet-stream"
        ) {
          return {
            status: "failed",
            providerFailure: {
              category: "protocol",
              message: "ElevenLabs returned a non-audio response.",
            },
          };
        }
        const maxRawBytes =
          request.format === "wav"
            ? SPEECH_SYNTHESIS_MAX_AUDIO_BYTES - WAV_HEADER_BYTES
            : SPEECH_SYNTHESIS_MAX_AUDIO_BYTES;
        const readResult = await readBoundedResponseBytes(response, maxRawBytes);
        if (!readResult.ok) {
          return {
            status: "failed",
            providerFailure: {
              category: "protocol",
              message:
                readResult.reason === "empty"
                  ? "ElevenLabs returned no audio."
                  : "ElevenLabs audio exceeded the configured size limit.",
            },
          };
        }
        const bytes =
          request.format === "wav"
            ? wrapPcm16MonoAsWav(readResult.bytes, 44_100)
            : readResult.bytes;
        return {
          status: "completed",
          bytes,
          mediaType:
            request.format === "wav"
              ? "audio/wav"
              : declared.startsWith("audio/")
                ? declared
                : SPEECH_SYNTHESIS_FORMAT_MEDIA_TYPES[request.format],
        };
      } catch (error) {
        if (request.signal?.aborted) {
          return {
            status: "failed",
            providerFailure: { category: "interrupted", message: "Playback was stopped." },
          };
        }
        return {
          status: "failed",
          providerFailure: {
            category: "unavailable",
            message:
              error instanceof Error && error.message.includes("redirect")
                ? "ElevenLabs request was blocked because it attempted a redirect."
                : "Could not reach ElevenLabs for speech synthesis.",
          },
        };
      }
    },
  };
}

/**
 * Lists ElevenLabs voices grouped by language and accent without generating
 * any billable sample audio.
 */
export async function listElevenLabsVoices(options: {
  readonly instance: OpenAiCompatibleProviderInstance;
  readonly credentialResolver?: ProviderCredentialResolver | undefined;
  readonly fetch?: CompatibleFetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<
  | { readonly status: "ok"; readonly voices: ReadonlyArray<ElevenLabsVoiceCatalogEntry> }
  | { readonly status: "failed"; readonly providerFailure: ProviderFailure }
> {
  const origin = baseOriginOf(options.instance.configuration.baseUrl);
  if (origin === undefined) {
    return {
      status: "failed",
      providerFailure: {
        category: "unsupported",
        message: "ElevenLabs voice listing requires an official https://api.elevenlabs.io host.",
      },
    };
  }
  const keyResult = await resolveApiKey(options.instance, options.credentialResolver);
  if (!keyResult.ok) return { status: "failed", providerFailure: keyResult.failure };
  const fetchFn: CompatibleFetch = options.fetch ?? globalThis.fetch;
  try {
    const response = await fetchFn(`${origin}/v1/voices`, {
      method: "GET",
      headers: { "xi-api-key": keyResult.key },
      redirect: "error",
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (!response.ok) {
      return { status: "failed", providerFailure: classifyElevenLabsFailure(response.status) };
    }
    const payload = (await response.json()) as {
      readonly voices?: ReadonlyArray<{
        readonly voice_id?: unknown;
        readonly name?: unknown;
        readonly labels?: Readonly<Record<string, unknown>>;
      }>;
    };
    const rawVoices = Array.isArray(payload?.voices) ? payload.voices : [];
    const voices: ElevenLabsVoiceCatalogEntry[] = [];
    for (const item of rawVoices) {
      if (typeof item.voice_id !== "string" || !SAFE_VOICE_ID_PATTERN.test(item.voice_id)) continue;
      if (typeof item.name !== "string" || item.name.trim().length === 0) continue;
      const labels = item.labels ?? {};
      const language = typeof labels.language === "string" ? labels.language : "multilingual";
      const accent = typeof labels.accent === "string" ? labels.accent : "neutral";
      voices.push({
        id: item.voice_id,
        name: item.name.trim(),
        language,
        accent,
        requiresSampleConfirmation: true,
      });
    }
    voices.sort(
      (a, b) =>
        a.language.localeCompare(b.language) ||
        a.accent.localeCompare(b.accent) ||
        a.name.localeCompare(b.name),
    );
    return { status: "ok", voices };
  } catch {
    return {
      status: "failed",
      providerFailure: { category: "unavailable", message: "Could not load ElevenLabs voices." },
    };
  }
}
