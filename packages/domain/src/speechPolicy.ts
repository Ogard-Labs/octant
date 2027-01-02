import {
  MAX_VOICE_DICTIONARY_TERMS,
  MAX_VOICE_TRANSCRIPTION_LANGUAGES,
  OPENAI_EXPRESSIVE_REALTIME_MODEL_ID,
  OPENAI_TRANSCRIPTION_MODEL_PRESET,
  SPEECH_SYNTHESIS_MAX_TEXT_CHARACTERS,
  type OpenAiCompatibleProviderInstance,
  type ProviderInstance,
  type ProviderModelId,
  type SettingsDeepLink,
  type SpeechCapabilityStatus,
  type SpeechEndpointRef,
  type SpeechLocalEngineStatus,
  type SpeechSynthesisEndpointRef,
  type SpeechSynthesisVoice,
  type SpeechTranscriptionLanguage,
  type VoiceDictionaryTerm,
  type VoiceSettings,
} from "@octant/contracts";
import { subscriptionDescriptorIdOf } from "./subscriptionOAuthCatalog";

/** Deep link to the Voice transcription setting. */
export const VOICE_TRANSCRIPTION_TARGET: SettingsDeepLink = {
  section: "voice",
  setting: "transcription",
};

/** Deep link to the Voice synthesis setting. */
export const VOICE_SYNTHESIS_TARGET: SettingsDeepLink = {
  section: "voice",
  setting: "synthesis",
};

/** Deep link to the opt-in Voice expressive Realtime playback setting. */
export const VOICE_EXPRESSIVE_PLAYBACK_TARGET: SettingsDeepLink = {
  section: "voice",
  setting: "expressive-playback",
};

/**
 * OpenAI retires its classic `/audio/speech` text-to-speech models
 * (`gpt-4o-mini-tts`, `tts-1`, `tts-1-hd` and their snapshots) at this instant.
 * Saved settings remain inspectable, warning before the cutoff and failing
 * closed locally from the cutoff onward with zero outbound requests.
 */
export const OPENAI_TTS_RETIREMENT_AT_MS = Date.parse("2027-01-06T00:00:00.000Z");
export const OPENAI_TTS_RETIREMENT_DATE_LABEL = "January 6, 2027";

/**
 * OpenAI retires `gpt-4o-mini-transcribe-2025-03-20` on January 20, 2027 UTC,
 * and its remaining legacy `/audio/transcriptions` models (`whisper-1`,
 * `gpt-4o-transcribe`, `gpt-4o-mini-transcribe`, `gpt-4o-transcribe-diarize`,
 * and snapshots) on February 26, 2027 UTC.
 */
export const OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS = Date.parse(
  "2027-01-20T00:00:00.000Z",
);
export const OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_DATE_LABEL = "January 20, 2027";
export const OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS = Date.parse("2027-02-26T00:00:00.000Z");
export const OPENAI_TRANSCRIPTION_RETIREMENT_DATE_LABEL = "February 26, 2027";
export const OPENAI_GPT_TRANSCRIBE_MODEL_ID = OPENAI_TRANSCRIPTION_MODEL_PRESET;

const RETIRED_OPENAI_TTS_MODEL_PATTERN =
  /^(?:tts-1(?:-hd)?(?:-[a-z0-9-]+)?|gpt-4o-mini-tts(?:-[a-z0-9-]+)?)$/;
const OPENAI_GPT_TRANSCRIBE_MODEL_PATTERN = /^gpt-transcribe(?:-[a-z0-9-]+)?$/;
const OPENAI_EXPRESSIVE_REALTIME_MODEL_PATTERN = /^gpt-realtime-2\.1-mini(?:-[a-z0-9-]+)?$/;
const RETIRED_OPENAI_TRANSCRIPTION_SNAPSHOT_ID = "gpt-4o-mini-transcribe-2025-03-20";
const RETIRED_OPENAI_TRANSCRIPTION_MODEL_PATTERN =
  /^(?:whisper-1(?:-[a-z0-9-]+)?|gpt-4o-transcribe(?:-[a-z0-9-]+)?|gpt-4o-mini-transcribe(?:-[a-z0-9-]+)?)$/;

/** Whether `modelId` is OpenAI's `gpt-realtime-2.1-mini` expressive playback model (or snapshot). */
export function isOpenAiExpressiveRealtimeModelId(modelId: string): boolean {
  return OPENAI_EXPRESSIVE_REALTIME_MODEL_PATTERN.test(modelId.trim().toLowerCase());
}

/** Why paired devices and agent grants cannot call host-only expressive Realtime playback. */
export const EXPRESSIVE_PLAYBACK_PAIRED_REASON =
  "Expressive playback works only in Octant's windows on this computer.";

/**
 * Honest pricing and paraphrase disclosure shown before enabling opt-in
 * expressive Realtime playback (`gpt-realtime-2.1-mini`) on an OpenAI API
 * endpoint. Reflects OpenAI's documented Realtime token rates: $20.00/1M audio
 * output tokens and $0.60/1M text input tokens (audio input unused).
 */
export function openAiExpressivePricingDisclosure(input: {
  readonly accountName: string;
  readonly modelId?: string;
}): string {
  const model = input.modelId?.trim() || OPENAI_EXPRESSIVE_REALTIME_MODEL_ID;
  return `Expressive playback uses ${model} on ${input.accountName} over OpenAI Realtime ($20.00/1M audio output tokens and $0.60/1M text input tokens) and may paraphrase or alter exact code and wording.`;
}

/** Enabled OpenAI API-key endpoints eligible for opt-in expressive Realtime playback. */
export function listExpressivePlaybackEligibleInstances(
  instances: ReadonlyArray<ProviderInstance>,
): ReadonlyArray<OpenAiCompatibleProviderInstance> {
  return instances.filter(
    (instance): instance is OpenAiCompatibleProviderInstance =>
      instance.enabled && isOpenAiApiSpeechEndpoint(instance),
  );
}

/**
 * Resolves the opt-in expressive Realtime playback setting strictly against
 * enabled OpenAI API-key endpoints and `gpt-realtime-2.1-mini` models. Never
 * substitutes verbatim `synthesis`, ChatGPT plan sign-in, or system voices.
 */
export function resolveExpressivePlaybackEndpoint(
  ref: SpeechSynthesisEndpointRef | undefined,
  instances: ReadonlyArray<ProviderInstance>,
): SpeechEndpointResolution {
  if (ref === undefined) return { status: "unconfigured" };
  const instance = instances.find(
    (candidate) => String(candidate.id) === String(ref.providerInstanceId),
  );
  if (instance === undefined) {
    return { status: "unavailable", reason: "The chosen provider no longer exists." };
  }
  if (!isSpeechEligibleInstance(instance) || !isOpenAiApiBaseUrl(instance.configuration.baseUrl)) {
    return {
      status: "unavailable",
      reason: "Expressive playback requires an OpenAI API key endpoint.",
    };
  }
  if (!instance.enabled) {
    return { status: "unavailable", reason: "The chosen provider is disabled." };
  }
  const authProblem = openAiSpeechAuthenticationProblem(instance);
  if (authProblem !== undefined) {
    return { status: "unavailable", reason: authProblem };
  }
  if (!isOpenAiExpressiveRealtimeModelId(String(ref.modelId))) {
    return {
      status: "unavailable",
      reason: `Expressive playback requires ${OPENAI_EXPRESSIVE_REALTIME_MODEL_ID}.`,
    };
  }
  if (ref.voice === undefined) {
    return { status: "unavailable", reason: "No voice is chosen." };
  }
  return {
    status: "ready",
    instance,
    modelId: ref.modelId,
    voice: ref.voice,
  };
}

/** Wire readiness of opt-in expressive Realtime playback on the local computer. */
export function expressivePlaybackStatusOf(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderInstance>,
): SpeechCapabilityStatus {
  return speechCapabilityStatus(
    resolveExpressivePlaybackEndpoint(settings.expressivePlayback, instances),
    VOICE_EXPRESSIVE_PLAYBACK_TARGET,
  );
}

const ELEVENLABS_API_HOSTS: ReadonlySet<string> = new Set([
  "api.elevenlabs.io",
  "api.eu.residency.elevenlabs.io",
  "api.us.elevenlabs.io",
]);

/** Whether `baseUrl` targets ElevenLabs' own native API host. */
export function isElevenLabsApiBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl.trim());
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase().replace(/\.+$/, "");
    return ELEVENLABS_API_HOSTS.has(host) && (url.port === "" || url.port === "443");
  } catch {
    return false;
  }
}

/** Whether `baseUrl` targets Hugging Face's official inference router. */
export function isHuggingFaceRouterBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl.trim());
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase().replace(/\.+$/, "");
    return host === "router.huggingface.co" && (url.port === "" || url.port === "443");
  } catch {
    return false;
  }
}

/** Whether `baseUrl` targets OpenRouter's API (credit-funded API, distinct from subscriptions). */
export function isOpenRouterApiBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl.trim());
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase().replace(/\.+$/, "");
    return host === "openrouter.ai" && (url.port === "" || url.port === "443");
  } catch {
    return false;
  }
}

const OPENAI_API_HOSTS: ReadonlySet<string> = new Set([
  "api.openai.com",
  "us.api.openai.com",
  "eu.api.openai.com",
  "au.api.openai.com",
  "ca.api.openai.com",
  "jp.api.openai.com",
  "in.api.openai.com",
  "sg.api.openai.com",
  "kr.api.openai.com",
  "gb.api.openai.com",
  "ae.api.openai.com",
]);

/**
 * Whether `baseUrl` points at OpenAI's own public API host (including its
 * regional data-residency endpoints, trailing DNS dots, or repeated path
 * slashes) rather than a private gateway, local server, or another compatible
 * provider.
 */
export function isOpenAiApiBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl.trim());
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase().replace(/\.+$/, "");
    if (!OPENAI_API_HOSTS.has(host)) return false;
    return url.port === "" || url.port === "443";
  } catch {
    return false;
  }
}

/**
 * Whether an OpenAI API endpoint uses an authentication mode that cannot call
 * OpenAI's `/audio/*` endpoints (such as ChatGPT plan sign-in or unauthenticated
 * / directory OAuth bindings). Private and third-party hosts return `undefined`.
 */
export function openAiSpeechAuthenticationProblem(
  instance: OpenAiCompatibleProviderInstance,
): string | undefined {
  if (!isOpenAiApiBaseUrl(instance.configuration.baseUrl)) return undefined;
  const descriptorId = subscriptionDescriptorIdOf(instance.configuration);
  if (descriptorId === "chatgpt-plan") {
    return "Your ChatGPT plan sign-in does not support OpenAI speech endpoints. Use an OpenAI API key or another speech provider.";
  }
  if (instance.configuration.authentication !== "bearer" || descriptorId !== undefined) {
    return "OpenAI speech endpoints require an OpenAI API key.";
  }
  return undefined;
}

/**
 * Whether `instance` targets OpenAI's own API with API-key bearer auth.
 * Intentionally ignores `enabled` so Settings can still warn on disabled or
 * imported OpenAI TTS configurations.
 */
export function isOpenAiApiSpeechEndpoint(
  instance: ProviderInstance,
): instance is OpenAiCompatibleProviderInstance {
  return (
    isSpeechEligibleInstance(instance) &&
    isOpenAiApiBaseUrl(instance.configuration.baseUrl) &&
    openAiSpeechAuthenticationProblem(instance) === undefined
  );
}

/**
 * Whether `modelId` is one of OpenAI's retiring `/audio/speech` TTS models
 * (`gpt-4o-mini-tts`, `tts-1`, `tts-1-hd`) or a dated/named snapshot of one.
 */
export function isRetiredOpenAiTtsModelId(modelId: string): boolean {
  return RETIRED_OPENAI_TTS_MODEL_PATTERN.test(modelId.trim().toLowerCase());
}

export type OpenAiTtsRetirement =
  | {
      readonly status: "retiring";
      readonly modelId: ProviderModelId;
      readonly retiresAtMs: number;
      readonly reason: string;
    }
  | {
      readonly status: "retired";
      readonly modelId: ProviderModelId;
      readonly retiresAtMs: number;
      readonly reason: string;
    };

/**
 * Retirement status of a saved synthesis setting targeting OpenAI's API.
 * Returns `undefined` for private/custom compatible hosts, working third-party
 * voices, ChatGPT plan bindings, or unaffected models.
 */
export function openAiTtsRetirementFor(
  ref: SpeechSynthesisEndpointRef | undefined,
  instances: ReadonlyArray<ProviderInstance>,
  now: number = Date.now(),
): OpenAiTtsRetirement | undefined {
  if (ref === undefined) return undefined;
  const instance = instances.find(
    (candidate) => String(candidate.id) === String(ref.providerInstanceId),
  );
  if (instance === undefined || !isOpenAiApiSpeechEndpoint(instance)) return undefined;
  if (!isRetiredOpenAiTtsModelId(String(ref.modelId))) return undefined;
  if (now >= OPENAI_TTS_RETIREMENT_AT_MS) {
    return {
      status: "retired",
      modelId: ref.modelId,
      retiresAtMs: OPENAI_TTS_RETIREMENT_AT_MS,
      reason: `OpenAI retired ${String(ref.modelId)} on ${OPENAI_TTS_RETIREMENT_DATE_LABEL}. Choose another voice in Settings › Voice, images & video.`,
    };
  }
  return {
    status: "retiring",
    modelId: ref.modelId,
    retiresAtMs: OPENAI_TTS_RETIREMENT_AT_MS,
    reason: `OpenAI is retiring ${String(ref.modelId)} on ${OPENAI_TTS_RETIREMENT_DATE_LABEL}. Choose another voice or switch to this computer's voices before it stops.`,
  };
}

/**
 * Whether `modelId` is OpenAI's `gpt-transcribe` family (which uses
 * `languages[]` and `keywords[]` instead of legacy `language` and `prompt`).
 */
export function isOpenAiGptTranscribeModelId(modelId: string): boolean {
  return OPENAI_GPT_TRANSCRIBE_MODEL_PATTERN.test(modelId.trim().toLowerCase());
}

export interface OpenAiRetirementCutoff {
  readonly retiresAtMs: number;
  readonly dateLabel: string;
}

/**
 * Exact UTC retirement cutoff for a legacy OpenAI `/audio/transcriptions` model
 * ID or snapshot, or `undefined` when unaffected.
 */
export function openAiTranscriptionRetirementCutoffForModel(
  modelId: string,
): OpenAiRetirementCutoff | undefined {
  const normalized = modelId.trim().toLowerCase();
  if (normalized === RETIRED_OPENAI_TRANSCRIPTION_SNAPSHOT_ID) {
    return {
      retiresAtMs: OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
      dateLabel: OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_DATE_LABEL,
    };
  }
  if (RETIRED_OPENAI_TRANSCRIPTION_MODEL_PATTERN.test(normalized)) {
    return {
      retiresAtMs: OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS,
      dateLabel: OPENAI_TRANSCRIPTION_RETIREMENT_DATE_LABEL,
    };
  }
  return undefined;
}

/** Whether `modelId` is one of OpenAI's retiring legacy transcription models or snapshots. */
export function isRetiredOpenAiTranscriptionModelId(modelId: string): boolean {
  return openAiTranscriptionRetirementCutoffForModel(modelId) !== undefined;
}

export type OpenAiTranscriptionRetirement =
  | {
      readonly status: "retiring";
      readonly modelId: ProviderModelId;
      readonly retiresAtMs: number;
      readonly dateLabel: string;
      readonly reason: string;
    }
  | {
      readonly status: "retired";
      readonly modelId: ProviderModelId;
      readonly retiresAtMs: number;
      readonly dateLabel: string;
      readonly reason: string;
    };

/**
 * Retirement status of a saved transcription setting targeting OpenAI's API.
 * Returns `undefined` for private/custom compatible hosts, Mistral, ChatGPT
 * plan bindings, `gpt-transcribe`, or unaffected models.
 */
export function openAiTranscriptionRetirementFor(
  ref: SpeechEndpointRef | undefined,
  instances: ReadonlyArray<ProviderInstance>,
  now: number = Date.now(),
): OpenAiTranscriptionRetirement | undefined {
  if (ref === undefined) return undefined;
  const instance = instances.find(
    (candidate) => String(candidate.id) === String(ref.providerInstanceId),
  );
  if (instance === undefined || !isOpenAiApiSpeechEndpoint(instance)) return undefined;
  const cutoff = openAiTranscriptionRetirementCutoffForModel(String(ref.modelId));
  if (cutoff === undefined) return undefined;
  if (now >= cutoff.retiresAtMs) {
    return {
      status: "retired",
      modelId: ref.modelId,
      retiresAtMs: cutoff.retiresAtMs,
      dateLabel: cutoff.dateLabel,
      reason: `OpenAI retired ${String(ref.modelId)} on ${cutoff.dateLabel}. Choose another dictation model in Settings › Voice, images & video.`,
    };
  }
  return {
    status: "retiring",
    modelId: ref.modelId,
    retiresAtMs: cutoff.retiresAtMs,
    dateLabel: cutoff.dateLabel,
    reason: `OpenAI is retiring ${String(ref.modelId)} on ${cutoff.dateLabel}. Switch to gpt-transcribe, another provider, or Apple Speech before it stops.`,
  };
}

/**
 * Honest pricing disclosure shown before accepting a change to `gpt-transcribe`
 * on an OpenAI API endpoint. Reflects OpenAI's documented per-minute audio
 * transcription rates: `gpt-transcribe` ($0.0045/min), `gpt-4o-mini-transcribe`
 * ($0.003/min), `whisper-1` and `gpt-4o-transcribe` ($0.006/min).
 */
export function openAiTranscriptionPricingDisclosure(input: {
  readonly accountName: string;
  readonly targetModelId: string;
  readonly previousModelId?: string;
}): string {
  const target = input.targetModelId.trim();
  const prev = input.previousModelId?.trim().toLowerCase();
  if (!isOpenAiGptTranscribeModelId(target)) {
    return `Dictation will bill ${input.accountName} using ${target}.`;
  }
  if (prev !== undefined && prev.startsWith("gpt-4o-mini-transcribe")) {
    return `Dictation will bill ${input.accountName} using ${target} at $0.0045/min (50% more than ${input.previousModelId} at $0.003/min).`;
  }
  if (
    prev !== undefined &&
    (prev.startsWith("whisper-1") || prev.startsWith("gpt-4o-transcribe"))
  ) {
    return `Dictation will bill ${input.accountName} using ${target} at $0.0045/min (25% less than ${input.previousModelId} at $0.006/min).`;
  }
  return `Dictation will bill ${input.accountName} using ${target} at $0.0045/min.`;
}

/**
 * Speech rides an OpenAI-compatible HTTP instance: the same base URL,
 * credential, and endpoint policy that instance already has for chat. Only
 * that family exposes the `/audio/*` routes the adapter speaks, so an
 * instance of any other kind is never offered and never resolves.
 */
export function isSpeechEligibleInstance(
  instance: ProviderInstance,
): instance is OpenAiCompatibleProviderInstance {
  return instance.driverKind === "openai-compatible";
}

/** Enabled instances Settings may name for a speech direction. */
export function listSpeechEligibleInstances(
  instances: ReadonlyArray<ProviderInstance>,
): ReadonlyArray<OpenAiCompatibleProviderInstance> {
  return instances.filter(
    (instance): instance is OpenAiCompatibleProviderInstance =>
      instance.enabled &&
      isSpeechEligibleInstance(instance) &&
      openAiSpeechAuthenticationProblem(instance) === undefined,
  );
}

export type SpeechEndpointResolution =
  | {
      readonly status: "ready";
      readonly instance: OpenAiCompatibleProviderInstance;
      readonly modelId: ProviderModelId;
      readonly voice?: SpeechSynthesisVoice;
    }
  | { readonly status: "unconfigured" }
  | { readonly status: "unavailable"; readonly reason: string };

export interface SpeechPolicyClockOptions {
  readonly now?: number;
}

/**
 * Resolve a configured speech endpoint against the live registry.
 *
 * Settings can outlive the instance they name: the instance may be removed,
 * disabled, incompatible in authentication, or — after an import — of a kind
 * that never served speech. Provider availability is verified independently of
 * the date; from the OpenAI TTS shutdown onward, affected OpenAI API synthesis
 * models also fail closed locally with zero outbound requests.
 */
export function resolveSpeechEndpoint(
  ref: SpeechEndpointRef | SpeechSynthesisEndpointRef | undefined,
  instances: ReadonlyArray<ProviderInstance>,
  options?: SpeechPolicyClockOptions,
): SpeechEndpointResolution {
  if (ref === undefined) return { status: "unconfigured" };
  const instance = instances.find(
    (candidate) => String(candidate.id) === String(ref.providerInstanceId),
  );
  if (instance === undefined) {
    return { status: "unavailable", reason: "The chosen provider no longer exists." };
  }
  if (!isSpeechEligibleInstance(instance)) {
    return {
      status: "unavailable",
      reason: "Voice needs an OpenAI-compatible HTTP provider.",
    };
  }
  if (!instance.enabled) {
    return { status: "unavailable", reason: "The chosen provider is disabled." };
  }
  const authProblem = openAiSpeechAuthenticationProblem(instance);
  if (authProblem !== undefined) {
    return { status: "unavailable", reason: authProblem };
  }
  // Synthesis needs a voice as much as it needs a model. Reporting ready
  // without one would promise a call the routes already refuse.
  if ("voice" in ref && ref.voice === undefined) {
    return { status: "unavailable", reason: "No voice is chosen." };
  }
  if (
    "voice" in ref &&
    isOpenAiApiSpeechEndpoint(instance) &&
    isRetiredOpenAiTtsModelId(String(ref.modelId))
  ) {
    const now = options?.now ?? Date.now();
    if (now >= OPENAI_TTS_RETIREMENT_AT_MS) {
      return {
        status: "unavailable",
        reason: `OpenAI retired ${String(ref.modelId)} on ${OPENAI_TTS_RETIREMENT_DATE_LABEL}. Choose another voice in Settings › Voice, images & video.`,
      };
    }
  }
  if (!("voice" in ref) && isOpenAiApiSpeechEndpoint(instance)) {
    const cutoff = openAiTranscriptionRetirementCutoffForModel(String(ref.modelId));
    if (cutoff !== undefined && (options?.now ?? Date.now()) >= cutoff.retiresAtMs) {
      return {
        status: "unavailable",
        reason: `OpenAI retired ${String(ref.modelId)} on ${cutoff.dateLabel}. Choose another dictation model in Settings › Voice, images & video.`,
      };
    }
  }
  return {
    status: "ready",
    instance,
    modelId: ref.modelId,
    ...("voice" in ref ? { voice: ref.voice } : {}),
  };
}

/** The wire status for one speech direction, with the Settings link that fixes it. */
export function speechCapabilityStatus(
  resolution: SpeechEndpointResolution,
  settingsTarget: SettingsDeepLink,
): SpeechCapabilityStatus {
  switch (resolution.status) {
    case "ready":
      return {
        status: "ready",
        providerInstanceId: resolution.instance.id,
        modelId: resolution.modelId,
        ...(resolution.voice === undefined ? {} : { voice: resolution.voice }),
      };
    case "unconfigured":
      return { status: "unconfigured", settingsTarget };
    case "unavailable":
      return { status: "unavailable", reason: resolution.reason, settingsTarget };
  }
}

/**
 * The endpoint a recording may be sent to. With an on-device engine chosen
 * there is none, whatever endpoint Settings still hold, so no caller can send
 * a recording off this computer by reading the endpoint alone.
 */
export function resolveTranscriptionEndpoint(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderInstance>,
  options?: SpeechPolicyClockOptions,
): SpeechEndpointResolution {
  if (settings.transcriptionEngine !== undefined) {
    return {
      status: "unavailable",
      reason: "Speech is turned into text on this computer, so no recording is sent to a provider.",
    };
  }
  return resolveSpeechEndpoint(settings.transcription, instances, options);
}

/**
 * Said while the model is on its way. A window that reads it keeps asking, so
 * the microphone appears when the download ends wherever it was started.
 */
export const LOCAL_SPEECH_DOWNLOADING_REASON = "Apple's speech model is still downloading.";

/** What stands between the on-device engine and a transcript, in a sentence; none when ready. */
export function localSpeechProblem(status: SpeechLocalEngineStatus): string | undefined {
  switch (status.status) {
    case "ready":
      return undefined;
    case "unsupported":
      return status.reason;
    case "unsupported-language":
      return "Apple Speech has no on-device model for this language. Choose another language in Settings › Voice, images & video.";
    case "not-downloaded":
      return "Apple's speech model for this language is not on this Mac. Download it in Settings › Voice, images & video.";
    case "downloading":
      return LOCAL_SPEECH_DOWNLOADING_REASON;
    case "download-failed":
      return "Apple's speech model could not be downloaded. Try again in Settings › Voice, images & video.";
    case "failed":
      return "Apple Speech did not answer on this Mac.";
  }
}

/** Why a paired device cannot dictate while the host's own engine is chosen. */
export const LOCAL_SPEECH_PAIRED_REASON =
  "Apple Speech works only in Octant's windows on the Mac itself.";

/**
 * Both directions at once, as the status endpoint reports them. `local` is
 * what the host's own engine said; a caller that has not asked it passes
 * nothing and is told it is not ready.
 */
export function speechStatusOf(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderInstance>,
  local: SpeechLocalEngineStatus = { status: "failed" },
  options?: SpeechPolicyClockOptions,
): {
  readonly transcription: SpeechCapabilityStatus;
  readonly synthesis: SpeechCapabilityStatus;
  readonly expressivePlayback?: SpeechCapabilityStatus;
} {
  return {
    transcription: transcriptionStatusOf(settings, instances, local, options),
    synthesis: speechCapabilityStatus(
      resolveSpeechEndpoint(settings.synthesis, instances, options),
      VOICE_SYNTHESIS_TARGET,
    ),
    ...(settings.expressivePlayback === undefined
      ? {}
      : { expressivePlayback: expressivePlaybackStatusOf(settings, instances) }),
  };
}

function transcriptionStatusOf(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderInstance>,
  local: SpeechLocalEngineStatus,
  options?: SpeechPolicyClockOptions,
): SpeechCapabilityStatus {
  if (settings.transcriptionEngine === undefined) {
    return speechCapabilityStatus(
      resolveTranscriptionEndpoint(settings, instances, options),
      VOICE_TRANSCRIPTION_TARGET,
    );
  }
  const reason = localSpeechProblem(local);
  return reason === undefined
    ? { status: "ready", engine: settings.transcriptionEngine }
    : { status: "unavailable", reason, settingsTarget: VOICE_TRANSCRIPTION_TARGET };
}

/** What every paired device other than the host person's own is told about read-aloud. */
export const PAIRED_READ_ALOUD_REASON =
  "Read-aloud needs a device this computer's person paired at Full access.";

/**
 * What a paired device is told. An on-device engine serves only the host's own
 * windows, so with one chosen a device has no transcription; otherwise
 * transcription is the host's own answer. Read-aloud is the computer's own
 * answer only for a device the host's own person paired at Full; every other
 * device is told it is unavailable, so the phone never offers a control the
 * host refuses.
 */
export function pairedDeviceSpeechStatusOf(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderInstance>,
  access: { readonly actsAsHostPerson: boolean },
  options?: SpeechPolicyClockOptions,
): {
  readonly transcription: SpeechCapabilityStatus;
  readonly synthesis: SpeechCapabilityStatus;
  readonly expressivePlayback?: SpeechCapabilityStatus;
} {
  const hostStatus = speechStatusOf(settings, instances, undefined, options);
  const sttInstance =
    settings.transcription === undefined
      ? undefined
      : instances.find(
          (candidate) =>
            String(candidate.id) === String(settings.transcription?.providerInstanceId),
        );
  const ttsInstance =
    settings.synthesis === undefined
      ? undefined
      : instances.find(
          (candidate) => String(candidate.id) === String(settings.synthesis?.providerInstanceId),
        );
  const elevenLabsStt =
    sttInstance !== undefined &&
    isSpeechEligibleInstance(sttInstance) &&
    isElevenLabsApiBaseUrl(sttInstance.configuration.baseUrl);
  const elevenLabsTts =
    ttsInstance !== undefined &&
    isSpeechEligibleInstance(ttsInstance) &&
    isElevenLabsApiBaseUrl(ttsInstance.configuration.baseUrl);

  return {
    transcription:
      settings.transcriptionEngine !== undefined
        ? {
            status: "unavailable",
            reason: LOCAL_SPEECH_PAIRED_REASON,
            settingsTarget: VOICE_TRANSCRIPTION_TARGET,
          }
        : elevenLabsStt
          ? {
              status: "unavailable",
              reason: "ElevenLabs paired-device transcription stays off until separately verified.",
              settingsTarget: VOICE_TRANSCRIPTION_TARGET,
            }
          : hostStatus.transcription,
    synthesis: !access.actsAsHostPerson
      ? {
          status: "unavailable",
          reason: PAIRED_READ_ALOUD_REASON,
          settingsTarget: VOICE_SYNTHESIS_TARGET,
        }
      : elevenLabsTts
        ? {
            status: "unavailable",
            reason: "ElevenLabs paired-device read-aloud stays off until separately verified.",
            settingsTarget: VOICE_SYNTHESIS_TARGET,
          }
        : hostStatus.synthesis,
    ...(settings.expressivePlayback === undefined
      ? {}
      : {
          expressivePlayback: {
            status: "unavailable" as const,
            reason: EXPRESSIVE_PLAYBACK_PAIRED_REASON,
            settingsTarget: VOICE_EXPRESSIVE_PLAYBACK_TARGET,
          },
        }),
  };
}

/**
 * A paired device's share of the host owner's transcription endpoint: thirty
 * clips in any rolling hour. A phone clip is at most a minute, so a device can
 * spend at most half an hour of audio an hour, and a lost or misbehaving phone
 * cannot run up the owner's bill faster than that before it is revoked.
 */
export const REMOTE_TRANSCRIPTION_BUDGET = { maximum: 30, windowMs: 60 * 60_000 } as const;

/** The longest clip a phone records before it stops on its own. */
export const REMOTE_TRANSCRIPTION_MAX_CLIP_MS = 60_000;

/**
 * The most audio one paired-device clip may carry. The private listener reads
 * at most 1 MiB of any request body, and the multipart framing around the clip
 * needs the rest. A minute of mono AAC at 64 kbit/s is about 480 kB.
 */
export const REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES = 1_000_000;

export type RemoteTranscriptionAdmission =
  | { readonly kind: "admit"; readonly recent: ReadonlyArray<number> }
  | {
      readonly kind: "over-budget";
      readonly recent: ReadonlyArray<number>;
      readonly retryAfterMs: number;
    };

/** `recent` holds the device's admitted clip times (ms) still inside the window. */
export function admitRemoteTranscription(input: {
  readonly recent: ReadonlyArray<number>;
  readonly now: number;
}): RemoteTranscriptionAdmission {
  const windowStart = input.now - REMOTE_TRANSCRIPTION_BUDGET.windowMs;
  const recent = input.recent.filter((admittedAt) => admittedAt > windowStart);
  const oldest = recent[0];
  if (oldest !== undefined && recent.length >= REMOTE_TRANSCRIPTION_BUDGET.maximum) {
    return {
      kind: "over-budget",
      recent,
      retryAfterMs: Math.max(1, oldest + REMOTE_TRANSCRIPTION_BUDGET.windowMs - input.now),
    };
  }
  return { kind: "admit", recent: [...recent, input.now] };
}

/**
 * A paired device's share of the host owner's synthesis endpoint under Strict:
 * 120,000 characters in any rolling hour, about two hours of speech an hour.
 * Outside Strict there is none: the device acts as the person, whose own
 * windows have no budget.
 */
export const REMOTE_SYNTHESIS_BUDGET = { maxCharacters: 120_000, windowMs: 60 * 60_000 } as const;

export type RemoteSynthesisEntry = { readonly at: number; readonly characters: number };

export type RemoteSynthesisAdmission =
  | { readonly kind: "admit"; readonly recent: ReadonlyArray<RemoteSynthesisEntry> }
  | {
      readonly kind: "over-budget";
      readonly recent: ReadonlyArray<RemoteSynthesisEntry>;
      readonly retryAfterMs: number;
    };

/** `recent` holds the device's admitted requests (ms, characters) still inside the window. */
export function admitRemoteSynthesis(input: {
  readonly recent: ReadonlyArray<RemoteSynthesisEntry>;
  readonly characters: number;
  readonly now: number;
}): RemoteSynthesisAdmission {
  const { maxCharacters, windowMs } = REMOTE_SYNTHESIS_BUDGET;
  const recent = input.recent.filter((entry) => entry.at > input.now - windowMs);
  let spent = recent.reduce((total, entry) => total + entry.characters, 0);
  if (spent + input.characters <= maxCharacters) {
    return { kind: "admit", recent: [...recent, { at: input.now, characters: input.characters }] };
  }
  // The earliest moment enough of the oldest entries have aged out.
  let freesAt = input.now + windowMs;
  for (const entry of recent) {
    spent -= entry.characters;
    freesAt = entry.at + windowMs;
    if (spent + input.characters <= maxCharacters) break;
  }
  return { kind: "over-budget", recent, retryAfterMs: Math.max(1, freesAt - input.now) };
}

/**
 * Cuts text into pieces one synthesis request accepts. A cut prefers a
 * paragraph end, then a sentence end, then any whitespace, and only then
 * falls back to a hard cut that never splits a surrogate pair.
 */
export function readAloudPieces(
  text: string,
  maxCharacters: number = SPEECH_SYNTHESIS_MAX_TEXT_CHARACTERS,
): ReadonlyArray<string> {
  const pieces: Array<string> = [];
  let rest = text.trim();
  while (rest.length > maxCharacters) {
    const window = rest.slice(0, maxCharacters);
    const paragraph = window.lastIndexOf("\n\n");
    const sentence = lastSentenceEnd(window);
    const space = lastWhitespace(window);
    let cut = paragraph > 0 ? paragraph : sentence > 0 ? sentence : space;
    if (cut <= 0) {
      const last = window.charCodeAt(maxCharacters - 1);
      cut = last >= 0xd800 && last <= 0xdbff ? maxCharacters - 1 : maxCharacters;
    }
    const piece = rest.slice(0, cut).trim();
    if (piece.length > 0) pieces.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest.length > 0) pieces.push(rest);
  return pieces;
}

function lastSentenceEnd(window: string): number {
  let cut = -1;
  for (const match of window.matchAll(/[.!?](?=\s)/g)) cut = match.index + 1;
  return cut;
}

function lastWhitespace(window: string): number {
  for (let index = window.length - 1; index > 0; index -= 1) {
    if (/\s/.test(window.charAt(index))) return index;
  }
  return -1;
}

/** The longest term Voice keeps, matching the contract's bound. */
const MAX_VOICE_DICTIONARY_TERM_LENGTH = 64;

export type VoiceDictionaryAddition =
  | { readonly status: "added"; readonly dictionary: ReadonlyArray<VoiceDictionaryTerm> }
  | { readonly status: "refused"; readonly reason: string };

const DISALLOWED_OPENAI_KEYWORD_CHARS = /[<>]|[\r\n]/;

/** Whether a dictionary term is safe to send in OpenAI's `keywords[]` field. */
export function isValidOpenAiTranscriptionKeyword(term: string): boolean {
  const trimmed = term.trim();
  return trimmed.length > 0 && !DISALLOWED_OPENAI_KEYWORD_CHARS.test(trimmed);
}

/**
 * Adds what a person typed (terms separated by commas or new lines) to the
 * dictionary. A term already there in any letter case is kept once, in its
 * first spelling; anything over the bounds — or, when targeting OpenAI's
 * `gpt-transcribe` `keywords[]` API, containing its disallowed `<`/`>` or line
 * break characters — is refused whole, so a paste never half-lands.
 */
export function addVoiceDictionaryTerms(
  existing: ReadonlyArray<VoiceDictionaryTerm>,
  text: string,
  options?: { readonly mode?: TranscriptionDictionaryMode },
): VoiceDictionaryAddition {
  const typed = text
    .split(/[,\n]/)
    .map((term) => term.trim())
    .filter((term) => term.length > 0);
  if (typed.length === 0) return { status: "refused", reason: "Enter a word or phrase." };
  if (options?.mode === "openai-keywords") {
    const invalid = typed.find((term) => !isValidOpenAiTranscriptionKeyword(term));
    if (invalid !== undefined) {
      return {
        status: "refused",
        reason: "OpenAI gpt-transcribe keywords cannot contain <, >, or line breaks.",
      };
    }
  }
  const tooLong = typed.find((term) => term.length > MAX_VOICE_DICTIONARY_TERM_LENGTH);
  if (tooLong !== undefined) {
    return {
      status: "refused",
      reason: `“${tooLong.slice(0, 24)}…” is longer than ${String(MAX_VOICE_DICTIONARY_TERM_LENGTH)} characters.`,
    };
  }
  const seen = new Set(existing.map((term) => term.toLowerCase()));
  const added: Array<VoiceDictionaryTerm> = [];
  for (const term of typed) {
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    added.push(term);
  }
  if (added.length === 0) {
    return { status: "refused", reason: "Those terms are already in your dictionary." };
  }
  if (existing.length + added.length > MAX_VOICE_DICTIONARY_TERMS) {
    return {
      status: "refused",
      reason: `Your dictionary holds at most ${String(MAX_VOICE_DICTIONARY_TERMS)} terms.`,
    };
  }
  return { status: "added", dictionary: [...existing, ...added] };
}

/**
 * OpenAI-shaped transcription reads at most the last 224 tokens of `prompt`,
 * so a long dictionary would lose its first terms silently. Stopping at about
 * 800 characters keeps the prompt inside that window; the terms added first
 * are the ones kept.
 */
export const MAX_TRANSCRIPTION_PROMPT_CHARACTERS = 800;

/** The dictionary as one transcription prompt, or `undefined` when it is empty. */
export function transcriptionPromptOf(
  dictionary: ReadonlyArray<VoiceDictionaryTerm> | undefined,
): string | undefined {
  const analysis = analyzeTranscriptionDictionary(dictionary, "prompt");
  return analysis.sent.length === 0 ? undefined : analysis.sent.join(", ");
}

export type TranscriptionDictionaryMode =
  | "openai-keywords"
  | "prompt"
  | "mistral-context-bias"
  | "local";

export interface TranscriptionDictionaryAnalysis {
  readonly sent: ReadonlyArray<string>;
  readonly skippedUnsupported: ReadonlyArray<string>;
  readonly skippedOverLimit: ReadonlyArray<string>;
}

/**
 * Computes which dictionary terms a transcription destination actually receives
 * and surfaces any unsupported or over-limit entries so neither Settings nor
 * the adapter drops terms silently.
 */
export function analyzeTranscriptionDictionary(
  dictionary: ReadonlyArray<VoiceDictionaryTerm> | undefined,
  mode: TranscriptionDictionaryMode,
): TranscriptionDictionaryAnalysis {
  const terms = dictionary ?? [];
  if (mode === "openai-keywords") {
    const sent: Array<string> = [];
    const skippedUnsupported: Array<string> = [];
    const skippedOverLimit: Array<string> = [];
    for (const term of terms) {
      if (!isValidOpenAiTranscriptionKeyword(term)) {
        skippedUnsupported.push(term);
        continue;
      }
      if (sent.length >= MAX_VOICE_DICTIONARY_TERMS) {
        skippedOverLimit.push(term);
        continue;
      }
      sent.push(term.trim());
    }
    return { sent, skippedUnsupported, skippedOverLimit };
  }
  if (mode === "prompt") {
    const sent: Array<string> = [];
    const skippedOverLimit: Array<string> = [];
    let length = 0;
    let truncated = false;
    for (const term of terms) {
      const addition = length === 0 ? term.length : term.length + 2;
      if (truncated || length + addition > MAX_TRANSCRIPTION_PROMPT_CHARACTERS) {
        truncated = true;
        skippedOverLimit.push(term);
        continue;
      }
      sent.push(term);
      length += addition;
    }
    return { sent, skippedUnsupported: [], skippedOverLimit };
  }
  return { sent: [...terms], skippedUnsupported: [], skippedOverLimit: [] };
}

const OPENAI_REGIONAL_CHINESE_CODES: ReadonlySet<string> = new Set(["zh-cn", "zh-tw", "zh-hk"]);

/**
 * Normalizes a BCP-47 language tag (such as `nb-NO` or `en-US`) into the short
 * code expected by OpenAI's `gpt-transcribe` `languages[]` parameter (`no`,
 * `en`, or documented regional Chinese tags `zh-cn`/`zh-tw`/`zh-hk`).
 */
export function normalizeOpenAiTranscriptionLanguage(tag: string): string {
  const cleaned = tag.trim().toLowerCase().replace(/_/g, "-");
  if (OPENAI_REGIONAL_CHINESE_CODES.has(cleaned)) return cleaned;
  const primary = cleaned.split("-")[0] ?? cleaned;
  if (primary === "nb" || primary === "nn") return "no";
  return primary;
}

/** Normalizes and deduplicates language tags for OpenAI's `languages[]` parameter. */
export function normalizeOpenAiTranscriptionLanguages(
  tags: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const result: Array<string> = [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const normalized = normalizeOpenAiTranscriptionLanguage(tag);
    if (normalized.length === 0 || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

/**
 * Effective ordered transcription languages from Voice settings, preserving
 * `language` as the primary language and deduplicating case-insensitively.
 */
export function effectiveTranscriptionLanguages(settings: {
  readonly language?: SpeechTranscriptionLanguage | undefined;
  readonly languages?: ReadonlyArray<SpeechTranscriptionLanguage> | undefined;
}): ReadonlyArray<SpeechTranscriptionLanguage> {
  const ordered: Array<SpeechTranscriptionLanguage> = [];
  const seen = new Set<string>();
  const push = (tag: SpeechTranscriptionLanguage | undefined) => {
    if (tag === undefined) return;
    const key = tag.trim().toLowerCase();
    if (key.length === 0 || seen.has(key)) return;
    if (ordered.length >= MAX_VOICE_TRANSCRIPTION_LANGUAGES) return;
    seen.add(key);
    ordered.push(tag);
  };
  push(settings.language);
  for (const tag of settings.languages ?? []) push(tag);
  return ordered;
}

/**
 * Writes the chosen transcription languages into Voice settings while keeping
 * `language` populated for single-language engines (such as Apple Speech) and
 * omitting `languages` unless two or more languages are chosen.
 */
export function applyTranscriptionLanguages(
  settings: VoiceSettings,
  languages: ReadonlyArray<SpeechTranscriptionLanguage>,
): VoiceSettings {
  const { language: _prevLanguage, languages: _prevLanguages, ...rest } = settings;
  const unique = effectiveTranscriptionLanguages({ languages });
  const primary = unique[0];
  if (primary === undefined) return rest;
  if (unique.length === 1) return { ...rest, language: primary };
  return { ...rest, language: primary, languages: unique };
}
