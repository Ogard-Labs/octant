import {
  MAX_VOICE_DICTIONARY_TERMS,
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

/**
 * OpenAI retires its classic `/audio/speech` text-to-speech models
 * (`gpt-4o-mini-tts`, `tts-1`, `tts-1-hd` and their snapshots) at this instant.
 * Saved settings remain inspectable, warning before the cutoff and failing
 * closed locally from the cutoff onward with zero outbound requests.
 */
export const OPENAI_TTS_RETIREMENT_AT_MS = Date.parse("2027-01-06T00:00:00.000Z");
export const OPENAI_TTS_RETIREMENT_DATE_LABEL = "January 6, 2027";

const RETIRED_OPENAI_TTS_MODEL_PATTERN =
  /^(?:tts-1(?:-hd)?(?:-[a-z0-9-]+)?|gpt-4o-mini-tts(?:-[a-z0-9-]+)?)$/;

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
): SpeechEndpointResolution {
  if (settings.transcriptionEngine !== undefined) {
    return {
      status: "unavailable",
      reason: "Speech is turned into text on this computer, so no recording is sent to a provider.",
    };
  }
  return resolveSpeechEndpoint(settings.transcription, instances);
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
): { readonly transcription: SpeechCapabilityStatus; readonly synthesis: SpeechCapabilityStatus } {
  return {
    transcription: transcriptionStatusOf(settings, instances, local),
    synthesis: speechCapabilityStatus(
      resolveSpeechEndpoint(settings.synthesis, instances, options),
      VOICE_SYNTHESIS_TARGET,
    ),
  };
}

function transcriptionStatusOf(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderInstance>,
  local: SpeechLocalEngineStatus,
): SpeechCapabilityStatus {
  if (settings.transcriptionEngine === undefined) {
    return speechCapabilityStatus(
      resolveTranscriptionEndpoint(settings, instances),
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
): { readonly transcription: SpeechCapabilityStatus; readonly synthesis: SpeechCapabilityStatus } {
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

/**
 * Adds what a person typed (terms separated by commas or new lines) to the
 * dictionary. A term already there in any letter case is kept once, in its
 * first spelling; anything over the bounds is refused whole, so a paste never
 * half-lands.
 */
export function addVoiceDictionaryTerms(
  existing: ReadonlyArray<VoiceDictionaryTerm>,
  text: string,
): VoiceDictionaryAddition {
  const typed = text
    .split(/[,\n]/)
    .map((term) => term.trim())
    .filter((term) => term.length > 0);
  if (typed.length === 0) return { status: "refused", reason: "Enter a word or phrase." };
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
  let prompt = "";
  for (const term of dictionary ?? []) {
    const next = prompt.length === 0 ? term : `${prompt}, ${term}`;
    if (next.length > MAX_TRANSCRIPTION_PROMPT_CHARACTERS) break;
    prompt = next;
  }
  return prompt.length === 0 ? undefined : prompt;
}
