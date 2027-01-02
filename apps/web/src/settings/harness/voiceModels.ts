import {
  OPENAI_TRANSCRIPTION_MODEL_PRESET,
  SPEECH_SYNTHESIS_MODEL_PRESETS,
  SPEECH_TRANSCRIPTION_MODEL_PRESETS,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderModel,
  type ProviderModelId,
  type ProviderObservedState,
} from "@octant/contracts";
import {
  isMistralApiSpeechEndpoint,
  isOpenAiApiBaseUrl,
  isOpenAiApiSpeechEndpoint,
  isOpenAiGptTranscribeModelId,
  isRetiredOpenAiTtsModelId,
  isRetiringMistralVoxtral2ModelId,
  isSpeechEligibleInstance,
  openAiSpeechAuthenticationProblem,
} from "@octant/domain";
import { endpointPreset, endpointPresetForUrl } from "./addEndpointSteps";

/** The voice models a preset knows its service serves, by model id. */
export interface VoiceModelHint {
  readonly transcription?: string;
  readonly speech?: string;
}

export interface VoiceModels {
  readonly transcription?: string;
  readonly speech?: string;
}

export interface VoiceModelsOptions {
  readonly instance?: ProviderInstance;
}

const TRANSCRIPTION_ID = /whisper|transcri|voxtral(?!.*tts)|speech-to-text|stt/i;
const SPEECH_ID = /tts|text-to-speech|(^|[-_/])speech/i;

/**
 * The voice models an endpoint offers, if any. A preset's hint wins when the
 * endpoint lists that model, or when it lists nothing yet; otherwise the model
 * ids themselves are read, the way a person would scan them. Retired OpenAI
 * `/audio/speech` models are never suggested on OpenAI's API, while private
 * compatible hosts and working third-party endpoints keep their own offers.
 */
export function voiceModelsOf(
  models: ReadonlyArray<Pick<ProviderModel, "id">> | undefined,
  hint?: VoiceModelHint,
  options?: VoiceModelsOptions,
): VoiceModels {
  const instance = options?.instance;
  if (
    instance !== undefined &&
    (!isSpeechEligibleInstance(instance) ||
      openAiSpeechAuthenticationProblem(instance) !== undefined)
  ) {
    return {};
  }
  const isOpenAi = instance !== undefined && isOpenAiApiSpeechEndpoint(instance);
  const excludeRetiringMistral = instance !== undefined && isMistralApiSpeechEndpoint(instance);
  const ids = (models ?? []).map((model) => String(model.id));
  const pick = (
    hinted: string | undefined,
    pattern: RegExp,
    allow: (id: string) => boolean = () => true,
  ): string | undefined => {
    if (hinted !== undefined && allow(hinted) && (ids.length === 0 || ids.includes(hinted))) {
      return hinted;
    }
    return ids.find((id) => pattern.test(id) && allow(id));
  };
  // On OpenAI's API, offer only the `gpt-transcribe` recorded-clip family
  // (excluding both retiring legacy models and live-only realtime models);
  // on Mistral's API, exclude retiring Voxtral 2 models in favor of Voxtral 3.
  const transcription = pick(hint?.transcription, TRANSCRIPTION_ID, (id) =>
    isOpenAi
      ? isOpenAiGptTranscribeModelId(id)
      : excludeRetiringMistral
        ? !isRetiringMistralVoxtral2ModelId(id)
        : true,
  );
  const speech = pick(hint?.speech, SPEECH_ID, (id) =>
    isOpenAi
      ? !isRetiredOpenAiTtsModelId(id)
      : excludeRetiringMistral
        ? !isRetiringMistralVoxtral2ModelId(id)
        : true,
  );
  return {
    ...(transcription === undefined ? {} : { transcription }),
    ...(speech === undefined || speech === transcription ? {} : { speech }),
  };
}

/**
 * Whether Voice could use this endpoint right now: the same rule the server
 * applies when it resolves a speech endpoint (an enabled OpenAI-compatible
 * instance with compatible auth), so a tip is never offered for a setting that
 * would be refused.
 */
export function isSpeechUsable(instance: ProviderInstance): boolean {
  return (
    instance.enabled &&
    isSpeechEligibleInstance(instance) &&
    openAiSpeechAuthenticationProblem(instance) === undefined
  );
}

/**
 * The voice models a preset knows, found by the address the endpoint actually
 * saved, not the preset it started from: an OpenAI preset whose address was
 * replaced with another server must not be offered OpenAI's models, and a
 * ChatGPT plan sign-in on OpenAI's address gets no speech offers.
 */
export function presetVoiceHintFor(instance: ProviderInstance): VoiceModelHint | undefined {
  if (!isSpeechEligibleInstance(instance)) return undefined;
  if (openAiSpeechAuthenticationProblem(instance) !== undefined) return undefined;
  if (isOpenAiApiBaseUrl(instance.configuration.baseUrl)) return endpointPreset("openai-api").voice;
  return endpointPresetForUrl(instance.configuration.baseUrl)?.voice;
}

/**
 * Suggested transcription model IDs for the selected endpoint in Voice
 * settings. Retiring OpenAI transcription models and snapshots are omitted on
 * OpenAI's own API (preferring `gpt-transcribe`) while remaining available for
 * private compatible hosts that reuse those names.
 */
export function suggestedTranscriptionModelsFor(
  instance: ProviderInstance | undefined,
  observedStates?: ReadonlyArray<ProviderObservedState>,
): ReadonlyArray<string> {
  if (instance === undefined || !isSpeechEligibleInstance(instance)) return [];
  if (openAiSpeechAuthenticationProblem(instance) !== undefined) return [];
  const observed = observedStates?.find(
    (state) => String(state.instanceId) === String(instance.id),
  );
  const isOpenAi = isOpenAiApiBaseUrl(instance.configuration.baseUrl);
  // On OpenAI's API, suggest only the `gpt-transcribe` recorded-clip family
  // (never retiring legacy models or live-only realtime models).
  const allowTranscription = (id: string) => (isOpenAi ? isOpenAiGptTranscribeModelId(id) : true);
  const preset = isOpenAi
    ? endpointPreset("openai-api")
    : endpointPresetForUrl(instance.configuration.baseUrl);
  const suggestions: Array<string> = [];
  const push = (id: string | undefined) => {
    if (id === undefined || !allowTranscription(id) || suggestions.includes(id)) return;
    suggestions.push(id);
  };
  push(preset?.voice?.transcription);
  if (isOpenAi) push(OPENAI_TRANSCRIPTION_MODEL_PRESET);
  for (const model of observed?.models ?? []) {
    const id = String(model.id);
    if (TRANSCRIPTION_ID.test(id)) push(id);
  }
  if (suggestions.length === 0 && !isOpenAi && preset === undefined) {
    for (const id of SPEECH_TRANSCRIPTION_MODEL_PRESETS) push(id);
  }
  return suggestions;
}

/**
 * Suggested synthesis model IDs for the selected endpoint in Voice settings.
 * Retired OpenAI TTS models are omitted on OpenAI's own API while remaining
 * available for private compatible hosts that reuse those names.
 */
export function suggestedSynthesisModelsFor(
  instance: ProviderInstance | undefined,
  observedStates?: ReadonlyArray<ProviderObservedState>,
): ReadonlyArray<string> {
  if (instance === undefined || !isSpeechEligibleInstance(instance)) return [];
  if (openAiSpeechAuthenticationProblem(instance) !== undefined) return [];
  const observed = observedStates?.find(
    (state) => String(state.instanceId) === String(instance.id),
  );
  const isOpenAi = isOpenAiApiSpeechEndpoint(instance);
  const isMistral = isMistralApiSpeechEndpoint(instance);
  const allowSpeech = (id: string) =>
    isOpenAi
      ? !isRetiredOpenAiTtsModelId(id)
      : isMistral
        ? !isRetiringMistralVoxtral2ModelId(id)
        : true;
  const preset = endpointPresetForUrl(instance.configuration.baseUrl);
  const suggestions: Array<string> = [];
  const push = (id: string | undefined) => {
    if (id === undefined || !allowSpeech(id) || suggestions.includes(id)) return;
    suggestions.push(id);
  };
  push(preset?.voice?.speech);
  for (const model of observed?.models ?? []) {
    const id = String(model.id);
    if (SPEECH_ID.test(id)) push(id);
  }
  if (suggestions.length === 0 && !isOpenAi && preset === undefined) {
    for (const id of SPEECH_SYNTHESIS_MODEL_PRESETS) push(id);
  }
  return suggestions;
}

/** One endpoint and the transcription model Voice could use on it. */
export interface TranscriptionChoice {
  readonly instanceId: ProviderInstanceId;
  readonly instanceName: string;
  readonly modelId: ProviderModelId;
}

/**
 * Every enabled OpenAI-compatible endpoint that lists, or whose preset knows,
 * a transcription model, so Voice settings can offer them as one menu instead
 * of asking for a typed model id. The host still checks the route on use.
 */
export function transcriptionChoices(
  instances: ReadonlyArray<ProviderInstance>,
  observedStates: ReadonlyArray<ProviderObservedState>,
): ReadonlyArray<TranscriptionChoice> {
  const choices: Array<TranscriptionChoice> = [];
  for (const instance of instances) {
    if (!isSpeechUsable(instance)) continue;
    const observed = observedStates.find(
      (state) => String(state.instanceId) === String(instance.id),
    );
    const { transcription } = voiceModelsOf(observed?.models, presetVoiceHintFor(instance), {
      instance,
    });
    if (transcription === undefined) continue;
    choices.push({
      instanceId: instance.id,
      instanceName: instance.displayName,
      modelId: transcription as ProviderModelId,
    });
  }
  return choices;
}
