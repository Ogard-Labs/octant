import {
  SPEECH_SYNTHESIS_FORMAT_MEDIA_TYPES,
  SPEECH_SYNTHESIS_MAX_AUDIO_BYTES,
  SPEECH_TRANSCRIPT_MAX_CHARACTERS,
  SPEECH_TRANSCRIPTION_MAX_AUDIO_BYTES,
  type OpenAiCompatibleProviderInstance,
  type ProviderFailure,
  type ProviderModelId,
  type SpeechAudioMediaType,
  type SpeechSynthesisFormat,
  type SpeechSynthesisVoice,
  type SpeechTranscriptionLanguage,
  type VoiceDictionaryTerm,
  type VoiceSettings,
} from "@octant/contracts";
import {
  HUGGING_FACE_INFERENCE_SCOPE,
  isElevenLabsApiBaseUrl,
  isHuggingFaceOAuthGrantSufficientForSpeech,
  isHuggingFaceRouterBaseUrl,
  isMistralApiSpeechEndpoint,
  analyzeTranscriptionDictionary,
  effectiveTranscriptionLanguages,
  isOpenAiApiBaseUrl,
  isOpenAiApiSpeechEndpoint,
  isOpenAiGptTranscribeModelId,
  isRetiredOpenAiTtsModelId,
  isRetiringMistralVoxtral2ModelId,
  MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS,
  MISTRAL_VOXTRAL_2_RETIREMENT_DATE_LABEL,
  normalizeOpenAiTranscriptionLanguages,
  OPENAI_TTS_RETIREMENT_AT_MS,
  OPENAI_TTS_RETIREMENT_DATE_LABEL,
  openAiSpeechAuthenticationProblem,
  openAiTranscriptionRetirementCutoffForModel,
  subscriptionDescriptorIdOf,
  transcriptionPromptOf,
} from "@octant/domain";
import type { SubscriptionOAuthHost } from "@octant/provider-sdk/subscription-oauth";
import { makeElevenLabsSpeechAdapter } from "./elevenLabsSpeechAdapter";
import type { ProviderCredentialResolver } from "../providers/credentialBrokerClient";
import { inspectDirectEndpointCredential } from "../providers/directEndpointSubscriptionOAuth";
import {
  cancelResponseBody,
  classifyCompatibleHttpFailure,
  isProviderFailure,
  makeOpenAiCompatibleEndpoint,
  performCompatibleRequest,
  sanitizeCompatibleFailure,
  type CompatibleFetch,
  type CompatibleHttpLimits,
} from "../providers/openAiCompatibleEndpoint";

export {
  expressiveRealtimeSocketUrlFor,
  synthesizeExpressiveRealtime,
  type ExpressiveRealtimeLimits,
  type ExpressiveRealtimeOptions,
} from "./openaiRealtimeExpressiveAdapter";

export type SpeechTranscriptionResult =
  | { readonly status: "completed"; readonly text: string }
  | { readonly status: "failed"; readonly providerFailure: ProviderFailure };

export type SpeechSynthesisResult =
  | { readonly status: "completed"; readonly bytes: Uint8Array; readonly mediaType: string }
  | { readonly status: "failed"; readonly providerFailure: ProviderFailure };

export interface SpeechTranscriptionRequest {
  readonly audio: Uint8Array;
  readonly mediaType: SpeechAudioMediaType;
  readonly modelId: ProviderModelId;
  readonly language?: string;
  readonly signal?: AbortSignal;
}

export interface SpeechSynthesisRequestInput {
  readonly text: string;
  readonly modelId: ProviderModelId;
  readonly voice: SpeechSynthesisVoice;
  readonly format: SpeechSynthesisFormat;
  readonly signal?: AbortSignal;
}

export interface SpeechAdapter {
  transcribe(request: SpeechTranscriptionRequest): Promise<SpeechTranscriptionResult>;
  synthesize(request: SpeechSynthesisRequestInput): Promise<SpeechSynthesisResult>;
}

/**
 * What Voice settings ask of every transcription: the language(s) to assume
 * when a request names none, and the names and terms to spell the person's way.
 */
export interface SpeechTranscriptionPreferences {
  readonly language?: SpeechTranscriptionLanguage;
  readonly languages?: ReadonlyArray<SpeechTranscriptionLanguage>;
  readonly dictionary?: ReadonlyArray<VoiceDictionaryTerm>;
}

/** The transcription preferences Voice settings hold, as every adapter is given them. */
export function transcriptionPreferencesOf(
  settings: VoiceSettings,
): SpeechTranscriptionPreferences {
  return {
    ...(settings.language === undefined ? {} : { language: settings.language }),
    ...(settings.languages === undefined ? {} : { languages: settings.languages }),
    ...(settings.dictionary === undefined ? {} : { dictionary: settings.dictionary }),
  };
}

/**
 * What a transcription actually sends besides the audio: the language(s) after
 * the request's own override wins over Voice settings', and the dictionary in
 * the form this endpoint and model receive it. Two requests with the same
 * identity get the same answer, so a cache keyed on it neither repeats a paid
 * call for a settings change the provider never sees nor reuses text made under
 * different input.
 */
export function transcriptionRequestIdentity(
  baseUrl: string,
  language: string | undefined,
  preferences: SpeechTranscriptionPreferences,
  modelId?: string,
): string {
  const dictionary = preferences.dictionary ?? [];
  if (
    isOpenAiApiBaseUrl(baseUrl) &&
    modelId !== undefined &&
    isOpenAiGptTranscribeModelId(modelId)
  ) {
    const languages = normalizeOpenAiTranscriptionLanguages(
      language !== undefined ? [language] : effectiveTranscriptionLanguages(preferences),
    );
    const keywords = analyzeTranscriptionDictionary(dictionary, "openai-keywords").sent;
    return JSON.stringify({ languages, keywords });
  }
  return JSON.stringify({
    language: language ?? preferences.language ?? null,
    ...(isMistralHost(baseUrl)
      ? { contextBias: dictionary }
      : { prompt: transcriptionPromptOf(dictionary) ?? null }),
  });
}

export interface SpeechAdapterOptions {
  readonly instance: OpenAiCompatibleProviderInstance;
  readonly transcriptionPreferences?: SpeechTranscriptionPreferences;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly fetch?: CompatibleFetch;
  readonly limits?: Partial<CompatibleHttpLimits>;
  readonly now?: () => number;
  /** Verified scopes held by an OAuth grant (e.g. Hugging Face `inference-api`). */
  readonly grantedOAuthScopes?: ReadonlyArray<string>;
  /** Host OAuth token broker for subscription-oauth pointers (e.g. Hugging Face PKCE). */
  readonly subscriptionOAuthHost?: SubscriptionOAuthHost;
}

// A 10 MB clip can take a while to transcribe; the chat default of ten
// seconds would fail healthy requests. Synthesis returns bytes, not a stream
// of events, so its response bound is the audio ceiling plus header slack.
const TRANSCRIPTION_LIMITS: CompatibleHttpLimits = {
  connectionTimeoutMs: 120_000,
  requestBodyBytes: SPEECH_TRANSCRIPTION_MAX_AUDIO_BYTES + 65_536,
  responseBodyBytes: 1_048_576,
  streamIdleTimeoutMs: 30_000,
};
const SYNTHESIS_LIMITS: CompatibleHttpLimits = {
  connectionTimeoutMs: 120_000,
  requestBodyBytes: 65_536,
  responseBodyBytes: SPEECH_SYNTHESIS_MAX_AUDIO_BYTES + 65_536,
  streamIdleTimeoutMs: 30_000,
};

// Mistral answers JSON carrying the audio as base64, which is 4/3 the size of
// the audio itself, so the raw response must be allowed to be that much larger
// than the decoded ceiling or valid audio near the limit is cut off early.
const BASE64_ENCODED_SYNTHESIS_LIMITS: CompatibleHttpLimits = {
  ...SYNTHESIS_LIMITS,
  responseBodyBytes: Math.ceil((SPEECH_SYNTHESIS_MAX_AUDIO_BYTES * 4) / 3) + 65_536,
};

const AUDIO_FILE_EXTENSIONS: Readonly<Record<SpeechAudioMediaType, string>> = {
  "audio/wav": "wav",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/flac": "flac",
};

/**
 * Speech over an OpenAI-compatible HTTP instance. The instance's own base URL,
 * credential, and endpoint policy are reused unchanged; this adapter only adds
 * the two `/audio/*` paths and refuses to accept anything but text from
 * transcription or bytes from synthesis.
 */
export function makeOpenAiCompatibleSpeechAdapter(options: SpeechAdapterOptions): SpeechAdapter {
  if (isElevenLabsApiBaseUrl(options.instance.configuration.baseUrl)) {
    return makeElevenLabsSpeechAdapter({
      instance: options.instance,
      transcriptionPreferences: options.transcriptionPreferences,
      credentialResolver: options.credentialResolver,
      fetch: options.fetch,
    });
  }
  const now = options.now ?? Date.now;
  const resolveExecutionCredential = async (): Promise<
    | { readonly ok: true; readonly credentialResolver: ProviderCredentialResolver | undefined }
    | { readonly ok: false; readonly failure: ProviderFailure }
  > => {
    const authProblem = openAiSpeechAuthenticationProblem(options.instance);
    if (authProblem !== undefined) {
      return { ok: false, failure: { category: "unsupported", message: authProblem } };
    }
    const descriptorId = subscriptionDescriptorIdOf(options.instance.configuration);
    if (descriptorId === "huggingface") {
      if (options.grantedOAuthScopes !== undefined) {
        const check = isHuggingFaceOAuthGrantSufficientForSpeech({
          descriptorId,
          baseUrl: options.instance.configuration.baseUrl,
          grantedScopes: options.grantedOAuthScopes,
        });
        if (!check.ok) {
          return { ok: false, failure: { category: "unsupported", message: check.reason } };
        }
      }
      if (
        options.subscriptionOAuthHost !== undefined &&
        options.credentialResolver !== undefined &&
        options.instance.configuration.authentication === "bearer"
      ) {
        const gate = await inspectDirectEndpointCredential({
          authentication: "bearer",
          expectedDescriptorId: "huggingface",
          credentialResolver: options.credentialResolver,
          instanceId: String(options.instance.id),
          host: options.subscriptionOAuthHost,
          now,
          baseUrl: options.instance.configuration.baseUrl,
        });
        if (gate.kind === "report") {
          return {
            ok: false,
            failure: {
              category:
                gate.readiness === "unauthenticated"
                  ? "unauthenticated"
                  : gate.readiness === "incompatible"
                    ? "unsupported"
                    : "unavailable",
              message: gate.message,
            },
          };
        }
        if (gate.kind === "oauth") {
          const scopes = options.grantedOAuthScopes ?? gate.grantedScopes ?? [];
          const check = isHuggingFaceOAuthGrantSufficientForSpeech({
            descriptorId: gate.credential.descriptorId,
            baseUrl: options.instance.configuration.baseUrl,
            grantedScopes: scopes,
          });
          if (!check.ok) {
            return { ok: false, failure: { category: "unsupported", message: check.reason } };
          }
          return {
            ok: true,
            credentialResolver: {
              has: async () => true,
              resolve: () => gate.resolve(),
            },
          };
        }
      }
      if (options.grantedOAuthScopes === undefined) {
        const check = isHuggingFaceOAuthGrantSufficientForSpeech({
          descriptorId,
          baseUrl: options.instance.configuration.baseUrl,
          grantedScopes: [],
        });
        if (!check.ok) {
          return { ok: false, failure: { category: "unsupported", message: check.reason } };
        }
      }
      return { ok: true, credentialResolver: options.credentialResolver };
    }
    if (
      isHuggingFaceRouterBaseUrl(options.instance.configuration.baseUrl) &&
      options.instance.configuration.authentication !== "bearer"
    ) {
      return {
        ok: false,
        failure: {
          category: "unsupported",
          message:
            "Hugging Face Inference Router speech requires Sign in with Hugging Face or a Hugging Face API token.",
        },
      };
    }
    return { ok: true, credentialResolver: options.credentialResolver };
  };
  const endpoint = (
    limits: CompatibleHttpLimits,
    resolver: ProviderCredentialResolver | undefined,
  ) =>
    makeOpenAiCompatibleEndpoint({
      instanceId: String(options.instance.id),
      configuration: options.instance.configuration,
      ...(resolver === undefined ? {} : { credentialResolver: resolver }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      limits: { ...limits, ...options.limits },
    });

  return {
    transcribe: async (request) => {
      const credential = await resolveExecutionCredential();
      if (!credential.ok) {
        return {
          status: "failed",
          providerFailure: credential.failure,
        };
      }
      if (
        isMistralApiSpeechEndpoint(options.instance) &&
        isRetiringMistralVoxtral2ModelId(String(request.modelId)) &&
        now() >= MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS
      ) {
        return {
          status: "failed",
          providerFailure: {
            category: "unsupported",
            message: `Mistral retired ${String(request.modelId)} on ${MISTRAL_VOXTRAL_2_RETIREMENT_DATE_LABEL}. Switch to voxtral-mini-transcribe-3-0 in Settings › Voice, images & video.`,
          },
        };
      }
      if (isOpenAiApiSpeechEndpoint(options.instance)) {
        const cutoff = openAiTranscriptionRetirementCutoffForModel(String(request.modelId));
        if (cutoff !== undefined && now() >= cutoff.retiresAtMs) {
          return {
            status: "failed",
            providerFailure: {
              category: "unsupported",
              message: `OpenAI retired ${String(request.modelId)} on ${cutoff.dateLabel}. Choose another dictation model in Settings › Voice, images & video.`,
            },
          };
        }
      }
      try {
        const form = new FormData();
        form.set("model", String(request.modelId));
        form.set("response_format", "json");
        const dictionary = options.transcriptionPreferences?.dictionary ?? [];
        const usesOpenAiGptTranscribe =
          isOpenAiApiSpeechEndpoint(options.instance) &&
          isOpenAiGptTranscribeModelId(String(request.modelId));
        if (usesOpenAiGptTranscribe) {
          // OpenAI `gpt-transcribe` replaces singular `language` with repeated
          // `languages[]` and dictionary `prompt` with repeated `keywords[]`.
          // Legacy `language` and `languages[]` are never mixed.
          const languages = normalizeOpenAiTranscriptionLanguages(
            request.language !== undefined
              ? [request.language]
              : effectiveTranscriptionLanguages(options.transcriptionPreferences ?? {}),
          );
          for (const code of languages) form.append("languages[]", code);
          const { sent: keywords } = analyzeTranscriptionDictionary(dictionary, "openai-keywords");
          for (const keyword of keywords) form.append("keywords[]", keyword);
        } else {
          // A language the request names wins: the agent's tool may name the
          // one a recording is in. Otherwise Voice settings' language applies.
          const language = request.language ?? options.transcriptionPreferences?.language;
          if (language !== undefined) form.set("language", language);
          if (isMistralHost(options.instance.configuration.baseUrl)) {
            // Mistral reads terms as `context_bias`, the field repeated once per
            // term, and has no `prompt`.
            for (const term of dictionary) form.append("context_bias", term);
          } else {
            const prompt = transcriptionPromptOf(dictionary);
            if (prompt !== undefined) form.set("prompt", prompt);
          }
        }
        form.set(
          "file",
          new Blob([Uint8Array.from(request.audio)], { type: request.mediaType }),
          `recording.${AUDIO_FILE_EXTENSIONS[request.mediaType]}`,
        );
        const response = await performCompatibleRequest(
          endpoint(TRANSCRIPTION_LIMITS, credential.credentialResolver),
          "audio/transcriptions",
          {
            method: "POST",
            body: form,
            ...(request.signal === undefined ? {} : { signal: request.signal }),
          },
        );
        if (!response.ok) {
          const failure = classifyCompatibleHttpFailure(response);
          await cancelResponseBody(response);
          return { status: "failed", providerFailure: failure };
        }
        const text = readTranscriptText(await readJson(response));
        if (text === undefined) {
          return {
            status: "failed",
            providerFailure: {
              category: "protocol",
              message: "The provider returned an invalid transcription response.",
            },
          };
        }
        return { status: "completed", text };
      } catch (error) {
        return { status: "failed", providerFailure: sanitizeCompatibleFailure(error) };
      }
    },

    synthesize: async (request) => {
      const credential = await resolveExecutionCredential();
      if (!credential.ok) {
        return {
          status: "failed",
          providerFailure: credential.failure,
        };
      }
      if (
        isOpenAiApiSpeechEndpoint(options.instance) &&
        isRetiredOpenAiTtsModelId(String(request.modelId)) &&
        now() >= OPENAI_TTS_RETIREMENT_AT_MS
      ) {
        return {
          status: "failed",
          providerFailure: {
            category: "unsupported",
            message: `OpenAI retired ${String(request.modelId)} on ${OPENAI_TTS_RETIREMENT_DATE_LABEL}. Choose another voice in Settings › Voice, images & video.`,
          },
        };
      }
      if (
        isMistralApiSpeechEndpoint(options.instance) &&
        isRetiringMistralVoxtral2ModelId(String(request.modelId)) &&
        now() >= MISTRAL_VOXTRAL_2_RETIREMENT_AT_MS
      ) {
        return {
          status: "failed",
          providerFailure: {
            category: "unsupported",
            message: `Mistral retired ${String(request.modelId)} on ${MISTRAL_VOXTRAL_2_RETIREMENT_DATE_LABEL}. Switch to voxtral-mini-tts-3-0 in Settings › Voice, images & video.`,
          },
        };
      }
      try {
        // Mistral's speech route takes the same model, input and
        // response_format as OpenAI's but names the voice `voice_id` and
        // answers JSON with the audio as base64 `audio_data` (its OpenAPI
        // description, read 2026-10-20), so that host gets its own body and
        // its own reading of the reply.
        const mistral = isMistralHost(options.instance.configuration.baseUrl);
        const response = await performCompatibleRequest(
          endpoint(
            mistral ? BASE64_ENCODED_SYNTHESIS_LIMITS : SYNTHESIS_LIMITS,
            credential.credentialResolver,
          ),
          "audio/speech",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              model: String(request.modelId),
              input: request.text,
              ...(mistral ? { voice_id: request.voice } : { voice: request.voice }),
              response_format: request.format,
            }),
            ...(request.signal === undefined ? {} : { signal: request.signal }),
          },
        );
        if (!response.ok) {
          const failure = classifyCompatibleHttpFailure(response);
          await cancelResponseBody(response);
          return { status: "failed", providerFailure: failure };
        }
        const bytes = mistral
          ? decodeAudioData(await readJson(response))
          : new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > SPEECH_SYNTHESIS_MAX_AUDIO_BYTES) {
          return {
            status: "failed",
            providerFailure: {
              category: "protocol",
              message:
                bytes.byteLength === 0
                  ? "The provider returned no audio."
                  : "The provider response exceeded the configured size limit.",
            },
          };
        }
        return {
          status: "completed",
          bytes,
          // The requested format decides what the caller may play; a provider
          // header is only trusted when it agrees it is audio at all.
          mediaType: audioMediaType(
            response.headers.get("content-type"),
            SPEECH_SYNTHESIS_FORMAT_MEDIA_TYPES[request.format],
          ),
        };
      } catch (error) {
        return { status: "failed", providerFailure: sanitizeCompatibleFailure(error) };
      }
    },
  };
}

function isMistralHost(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === "api.mistral.ai";
  } catch {
    return false;
  }
}

/** Mistral's reply: `{ audio_data: "<base64>" }`; anything else is no audio. */
function decodeAudioData(payload: unknown): Uint8Array {
  if (typeof payload !== "object" || payload === null) return new Uint8Array(0);
  const encoded = (payload as { readonly audio_data?: unknown }).audio_data;
  if (typeof encoded !== "string" || encoded.length === 0) return new Uint8Array(0);
  // Buffer.from skips anything outside the alphabet, so a damaged reply would
  // decode to garbage audio instead of failing; check the shape first.
  const compact = encoded.replace(/\s+/g, "");
  if (compact.length % 4 !== 0 || !BASE64_PATTERN.test(compact)) return new Uint8Array(0);
  return new Uint8Array(Buffer.from(compact, "base64"));
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

function readTranscriptText(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const text = (payload as { readonly text?: unknown }).text;
  if (typeof text !== "string") return undefined;
  const trimmed = text.trim();
  return trimmed.length > SPEECH_TRANSCRIPT_MAX_CHARACTERS
    ? trimmed.slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS)
    : trimmed;
}

function audioMediaType(header: string | null, requested: string): string {
  if (header === null) return requested;
  const declared = header.split(";")[0]?.trim().toLowerCase() ?? "";
  return declared.startsWith("audio/") ? declared : requested;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return JSON.parse(await response.text()) as unknown;
  } catch (error) {
    if (isProviderFailure(error)) throw error;
    return undefined;
  }
}
