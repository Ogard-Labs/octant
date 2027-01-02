import {
  MAX_VOICE_TRANSCRIPTION_LANGUAGES,
  OPENAI_EXPRESSIVE_REALTIME_MODEL_ID,
  OPENAI_EXPRESSIVE_VOICE_PRESETS,
  OPENAI_TRANSCRIPTION_MODEL_PRESET,
  SPEECH_SYNTHESIS_VOICE_PRESETS,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderObservedState,
  type SettingsSettingId,
  type SpeechEndpointRef,
  type SpeechLocalEngineStatus,
  type SpeechSynthesisEndpointRef,
  type SpeechSynthesisVoice,
  type SpeechTranscriptionLanguage,
  type VoiceDictionaryTerm,
  type VoiceSettings,
} from "@octant/contracts";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { ShellSettings } from "@octant/contracts/shell";
import {
  addVoiceDictionaryTerms,
  analyzeTranscriptionDictionary,
  applyTranscriptionLanguages,
  effectiveTranscriptionLanguages,
  isElevenLabsApiBaseUrl,
  isOpenAiApiSpeechEndpoint,
  isOpenAiExpressiveRealtimeModelId,
  isOpenAiGptTranscribeModelId,
  isRetiredOpenAiTtsModelId,
  listExpressivePlaybackEligibleInstances,
  listSpeechEligibleInstances,
  LOCAL_SPEECH_PAIRED_REASON,
  localSpeechProblem,
  MAX_TRANSCRIPTION_PROMPT_CHARACTERS,
  MISTRAL_VOXTRAL_2_RETIREMENT_DATE_LABEL,
  mistralVoxtralRetirementFor,
  OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS,
  OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
  OPENAI_TTS_RETIREMENT_AT_MS,
  OPENAI_TTS_RETIREMENT_DATE_LABEL,
  openAiExpressivePricingDisclosure,
  openAiSpeechAuthenticationProblem,
  openAiTranscriptionPricingDisclosure,
  openAiTranscriptionRetirementCutoffForModel,
  openAiTranscriptionRetirementFor,
  openAiTtsRetirementFor,
  resolveExpressivePlaybackEndpoint,
  resolveSpeechEndpoint,
  type SpeechEndpointResolution,
  type TranscriptionDictionaryMode,
} from "@octant/domain";
import { Suspense, lazy, useEffect, useId, useMemo, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantField, OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { X } from "../ui/icons";
import { MicrophonePicker } from "../voice/MicrophonePicker";
import { MicrophoneTest } from "../voice/MicrophoneTest";
import { useSpeechCapability, useSpeechPolicyNow } from "../voice/SpeechCapabilityContext";
import { SystemVoiceSettings } from "../voice/SystemVoiceSettings";

const LazyVoiceSetupGuide = lazy(() =>
  import("../voice/VoiceSetupGuide").then((module) => ({ default: module.VoiceSetupGuide })),
);
import {
  suggestedSynthesisModelsFor,
  suggestedTranscriptionModelsFor,
  transcriptionChoices,
  type TranscriptionChoice,
} from "./harness/voiceModels";
import { SettingAnchor, SettingRow, SettingsEmptyRow, SettingsSection } from "./primitives";
import { SettingsFormDialog } from "./SettingsFormDialog";
import { settingId } from "./registry";

export interface VoiceSettingsViewProps {
  readonly settings: VoiceSettings;
  readonly providerSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly focusedSetting?: SettingsSettingId | undefined;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly onOpenModelEndpoints?: () => void;
}

const SPEECH_SETTINGS: ReadonlySet<string> = new Set([
  "transcription",
  "dictation-language",
  "dictation-dictionary",
  "synthesis",
  "expressive-playback",
]);

/**
 * Voice settings section: where speech is turned into text, which provider
 * turns text into speech, and a microphone test. Both endpoints persist through
 * the journaled shell settings, and the section shows what the host would actually do with
 * each choice — the same resolution the speech routes run — so it cannot
 * promise a voice the runtime will refuse.
 */
export function VoiceSettingsView(props: VoiceSettingsViewProps) {
  const instances = props.providerSnapshot?.instances ?? [];
  const observedStates = props.providerSnapshot?.observedStates ?? [];
  const speech = useSpeechCapability();
  const codexSignedIn = instances.some((instance) => {
    if (instance.driverKind !== "codex" || !instance.enabled) return false;
    const observed = observedStates.find(
      (state) => String(state.instanceId) === String(instance.id),
    );
    return (
      observed?.readiness === "ready" ||
      observed?.credentialStatus === "stored" ||
      observed?.accountAuthentication !== undefined
    );
  });
  const eligible = listSpeechEligibleInstances(instances);
  const expressiveEligible = listExpressivePlaybackEligibleInstances(instances);
  const choices = transcriptionChoices(instances, observedStates);
  const hasOpenAiInstance = instances.some((instance) => isOpenAiApiSpeechEndpoint(instance));
  const watchCutoffs = useMemo(() => {
    const cutoffs: Array<number> = [];
    if (
      hasOpenAiInstance ||
      openAiTtsRetirementFor(
        props.settings.synthesis,
        instances,
        OPENAI_TTS_RETIREMENT_AT_MS - 1,
      ) !== undefined
    ) {
      cutoffs.push(OPENAI_TTS_RETIREMENT_AT_MS);
    }
    const pendingTranscription = openAiTranscriptionRetirementFor(
      props.settings.transcription,
      instances,
      OPENAI_TTS_RETIREMENT_AT_MS - 1,
    );
    if (hasOpenAiInstance || pendingTranscription !== undefined) {
      cutoffs.push(
        OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
        OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS,
      );
    }
    return cutoffs;
  }, [hasOpenAiInstance, props.settings.synthesis, props.settings.transcription, instances]);
  const policyNow = useSpeechPolicyNow(watchCutoffs);
  const transcriptionResolution = resolveSpeechEndpoint(props.settings.transcription, instances, {
    now: policyNow,
  });
  const transcriptionRetirement = openAiTranscriptionRetirementFor(
    props.settings.transcription,
    instances,
    policyNow,
  );
  const transcriptionNeedsChange =
    props.settings.transcriptionEngine === undefined &&
    props.settings.transcription !== undefined &&
    (transcriptionResolution.status === "unavailable" || transcriptionRetirement !== undefined);
  const synthesisResolution = resolveSpeechEndpoint(props.settings.synthesis, instances, {
    now: policyNow,
  });
  const expressiveResolution = resolveExpressivePlaybackEndpoint(
    props.settings.expressivePlayback,
    instances,
  );
  const expressiveNeedsChange =
    props.settings.expressivePlayback !== undefined &&
    expressiveResolution.status === "unavailable";
  const synthesisRetirement = openAiTtsRetirementFor(
    props.settings.synthesis,
    instances,
    policyNow,
  );
  const mistralTranscriptionRetirement = mistralVoxtralRetirementFor(
    props.settings.transcription,
    instances,
    policyNow,
  );
  const mistralSynthesisRetirement = mistralVoxtralRetirementFor(
    props.settings.synthesis,
    instances,
    policyNow,
  );
  const synthesisNeedsChange =
    props.settings.synthesis !== undefined &&
    (synthesisResolution.status === "unavailable" ||
      synthesisRetirement !== undefined ||
      mistralSynthesisRetirement !== undefined);
  const dictionaryMode = transcriptionDictionaryModeOf(props.settings, instances);
  const chosenLanguages = effectiveTranscriptionLanguages(props.settings);

  const apply = (next: VoiceSettings) => props.onSettingsChange({ voice: next });
  const [speechOpen, setSpeechOpen] = useState(false);
  const [expressiveOpen, setExpressiveOpen] = useState(false);
  const [setupGuideOpen, setSetupGuideOpen] = useState(false);
  const hasConfiguredEndpoint =
    props.settings.transcription !== undefined ||
    props.settings.synthesis !== undefined ||
    props.settings.expressivePlayback !== undefined;
  const showEndpoints = eligible.length > 0 || hasConfiguredEndpoint;
  const local = useLocalEngine(props.settings.language);
  const localOffered =
    props.settings.transcriptionEngine !== undefined ||
    (local.status !== undefined && local.status.status !== "unsupported");
  const systemSpeechAvailable = typeof window !== "undefined" && "speechSynthesis" in window;
  const endpointNeeded = (sentence: string) => (
    <div className="setgroup">
      <SettingsEmptyRow
        action={
          <div className="voice-settings__test-controls">
            <OctantButton
              onClick={() => setSetupGuideOpen(true)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Guided voice setup
            </OctantButton>
            {props.onOpenModelEndpoints === undefined ? null : (
              <OctantButton
                onClick={props.onOpenModelEndpoints}
                size="sm"
                type="button"
                variant="secondary"
              >
                Open Model endpoints
              </OctantButton>
            )}
          </div>
        }
      >
        {sentence}
      </SettingsEmptyRow>
    </div>
  );

  return (
    <section aria-label="Voice" id="settings-voice">
      {!showEndpoints && !localOffered ? (
        <>
          <SettingsSection title="Speech">
            {/* Every row of speech stands behind this one, so a link to any of
                them lands here. */}
            <SettingAnchor
              focused={SPEECH_SETTINGS.has(String(props.focusedSetting))}
              settingId="transcription"
            >
              {endpointNeeded(
                "Add a Mistral API key or another compatible endpoint for dictation and provider voices, or an OpenAI API key for dictation.",
              )}
            </SettingAnchor>
          </SettingsSection>
          {systemSpeechAvailable ? (
            <SettingsSection title="Text to speech">
              <div className="setgroup">
                <SystemVoiceSettings
                  preferredLanguage={props.settings.language}
                  usingSystemVoice={props.settings.synthesis === undefined}
                />
              </div>
            </SettingsSection>
          ) : null}
        </>
      ) : (
        <>
          <SettingsSection
            actions={
              <OctantButton
                onClick={() => setSetupGuideOpen((open) => !open)}
                size="sm"
                type="button"
                variant="ghost"
              >
                {setupGuideOpen ? "Hide guided setup" : "Guided setup"}
              </OctantButton>
            }
            title="Speech to text"
          >
            <div className="setgroup">
              <SettingRow
                // The row says what the choice does now in one sentence; how
                // to name a model waits behind More.
                description={
                  <TranscriptionStatus
                    current={props.settings.transcription}
                    instances={instances}
                    local={local}
                    localChosen={props.settings.transcriptionEngine !== undefined}
                    now={policyNow}
                  />
                }
                // Other model… stands in the menu only while a provider could take it.
                more={
                  eligible.length > 0 &&
                  choices.length === 0 &&
                  props.settings.transcription === undefined
                    ? "None of your providers lists a model for dictation yet. Choose Other model… to type its name."
                    : undefined
                }
                focused={props.focusedSetting === settingId("transcription")}
                label="Transcribe with"
                scope="app"
                settingId="transcription"
              >
                <TranscriptionMenu
                  choices={choices}
                  current={props.settings.transcription}
                  eligible={eligible}
                  instances={instances}
                  local={local}
                  localChosen={props.settings.transcriptionEngine !== undefined}
                  localOffered={localOffered}
                  needsChange={transcriptionNeedsChange}
                  now={policyNow}
                  observedStates={observedStates}
                  onClear={() => {
                    const {
                      transcription: _cleared,
                      transcriptionEngine: _engine,
                      ...rest
                    } = props.settings;
                    apply(rest);
                  }}
                  onSave={(ref) => {
                    const { transcriptionEngine: _engine, ...rest } = props.settings;
                    apply({ ...rest, transcription: ref });
                  }}
                  onUseLocal={() =>
                    apply({ ...props.settings, transcriptionEngine: "apple-speech" })
                  }
                />
              </SettingRow>
              {props.settings.transcriptionEngine !== undefined ||
              transcriptionRetirement === undefined ? null : (
                <OctantAlert
                  layout="row"
                  tone={transcriptionRetirement.status === "retired" ? "danger" : "warning"}
                >
                  {transcriptionRetirement.status === "retired"
                    ? `OpenAI retired ${String(transcriptionRetirement.modelId)} on ${transcriptionRetirement.dateLabel}. Octant blocks requests to this route and will not switch account, model, or billing automatically. Switch to ${OPENAI_TRANSCRIPTION_MODEL_PRESET}, another dictation provider, or Apple Speech.`
                    : `OpenAI is retiring ${String(transcriptionRetirement.modelId)} on ${transcriptionRetirement.dateLabel}. Octant will not switch account, model, or billing automatically — switch to ${OPENAI_TRANSCRIPTION_MODEL_PRESET}, another dictation provider, or Apple Speech before it stops.`}
                </OctantAlert>
              )}
              <SettingRow
                description={
                  props.settings.transcriptionEngine !== undefined
                    ? "Automatic uses this Mac's language."
                    : chosenLanguages.length > 1 && chosenLanguages[0] !== undefined
                      ? `OpenAI ${OPENAI_TRANSCRIPTION_MODEL_PRESET} uses all chosen languages (${chosenLanguages.map(languageName).join(", ")}). Other engines use ${languageName(chosenLanguages[0])}.`
                      : "Automatic lets the model detect the language."
                }
                focused={props.focusedSetting === settingId("dictation-language")}
                label="Language"
                scope="app"
                settingId="dictation-language"
              >
                <LanguageMenu
                  languages={chosenLanguages}
                  onChange={(nextLanguages) =>
                    apply(applyTranscriptionLanguages(props.settings, nextLanguages))
                  }
                />
              </SettingRow>
              <SettingRow
                focused={props.focusedSetting === settingId("dictation-dictionary")}
                label="Your dictionary"
                scope="app"
                settingId="dictation-dictionary"
              >
                <DictionaryEditor
                  dictionary={props.settings.dictionary ?? []}
                  mode={dictionaryMode}
                  onChange={(dictionary) => {
                    const { dictionary: _previous, ...rest } = props.settings;
                    apply(dictionary.length === 0 ? rest : { ...rest, dictionary });
                  }}
                />
              </SettingRow>
              {mistralTranscriptionRetirement === undefined ? null : (
                <OctantAlert
                  layout="row"
                  tone={mistralTranscriptionRetirement.status === "retired" ? "danger" : "warning"}
                >
                  {mistralTranscriptionRetirement.reason} ({MISTRAL_VOXTRAL_2_RETIREMENT_DATE_LABEL}
                  )
                </OctantAlert>
              )}
            </div>
          </SettingsSection>
          {!showEndpoints ? (
            <SettingsSection title="Text to speech">
              <SettingAnchor
                focused={props.focusedSetting === settingId("synthesis")}
                settingId="synthesis"
              >
                {endpointNeeded(
                  "Add a Mistral API key or another compatible speech endpoint to choose a provider's voice.",
                )}
              </SettingAnchor>
              {systemSpeechAvailable ? (
                <div className="setgroup">
                  <SystemVoiceSettings
                    preferredLanguage={props.settings.language}
                    usingSystemVoice={props.settings.synthesis === undefined}
                  />
                </div>
              ) : null}
            </SettingsSection>
          ) : (
            <SettingsSection title="Text to speech">
              <div className="setgroup">
                <SettingRow
                  description={describeResolution("synthesis", synthesisResolution)}
                  focused={props.focusedSetting === settingId("synthesis")}
                  label="Read aloud with"
                  scope="app"
                  settingId="synthesis"
                >
                  {props.settings.synthesis === undefined ? null : (
                    <OctantButton
                      onClick={() => {
                        const { synthesis: _cleared, ...rest } = props.settings;
                        apply(rest);
                      }}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Use this computer&apos;s voices
                    </OctantButton>
                  )}
                  <OctantButton
                    onClick={() => setSpeechOpen(true)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {props.settings.synthesis === undefined
                      ? "Choose a voice…"
                      : synthesisNeedsChange
                        ? "Change voice"
                        : "Change…"}
                  </OctantButton>
                  <SpeechEndpointForm
                    current={props.settings.synthesis}
                    direction="synthesis"
                    eligible={eligible}
                    instances={instances}
                    now={policyNow}
                    observedStates={observedStates}
                    onClose={() => setSpeechOpen(false)}
                    onSave={(ref) => {
                      setSpeechOpen(false);
                      apply({ ...props.settings, synthesis: ref });
                    }}
                    open={speechOpen}
                  />
                </SettingRow>
                {synthesisRetirement === undefined ? null : (
                  <OctantAlert
                    layout="row"
                    tone={synthesisRetirement.status === "retired" ? "danger" : "warning"}
                  >
                    {synthesisRetirement.status === "retired"
                      ? `OpenAI retired ${String(synthesisRetirement.modelId)} on ${OPENAI_TTS_RETIREMENT_DATE_LABEL}. Octant blocks requests to this route and will not switch voice or billing automatically. Choose another speech provider or switch to this computer's voices.`
                      : `OpenAI is retiring ${String(synthesisRetirement.modelId)} on ${OPENAI_TTS_RETIREMENT_DATE_LABEL}. Octant will not switch voice or billing automatically — choose another speech provider or switch to this computer's voices before it stops.`}
                  </OctantAlert>
                )}
                {mistralSynthesisRetirement === undefined ? null : (
                  <OctantAlert
                    layout="row"
                    tone={mistralSynthesisRetirement.status === "retired" ? "danger" : "warning"}
                  >
                    {mistralSynthesisRetirement.reason}
                  </OctantAlert>
                )}
                {expressiveEligible.length === 0 &&
                props.settings.expressivePlayback === undefined ? null : (
                  <SettingRow
                    description={describeExpressiveResolution(expressiveResolution)}
                    focused={props.focusedSetting === settingId("expressive-playback")}
                    label="Expressive playback (may paraphrase)"
                    scope="app"
                    settingId="expressive-playback"
                  >
                    <div className="voice-settings__test-controls">
                      {props.settings.expressivePlayback === undefined ? null : (
                        <OctantButton
                          onClick={() => {
                            const { expressivePlayback: _cleared, ...rest } = props.settings;
                            apply(rest);
                          }}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Turn off
                        </OctantButton>
                      )}
                      <OctantButton
                        onClick={() => setExpressiveOpen(true)}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        {props.settings.expressivePlayback === undefined
                          ? "Enable expressive playback…"
                          : expressiveNeedsChange
                            ? "Change expressive playback"
                            : "Change…"}
                      </OctantButton>
                    </div>
                    <ExpressivePlaybackDialog
                      current={props.settings.expressivePlayback}
                      eligible={expressiveEligible}
                      instances={instances}
                      onClose={() => setExpressiveOpen(false)}
                      onSave={(ref) => {
                        setExpressiveOpen(false);
                        apply({ ...props.settings, expressivePlayback: ref });
                      }}
                      open={expressiveOpen}
                    />
                  </SettingRow>
                )}
                <SystemVoiceSettings
                  preferredLanguage={props.settings.language}
                  usingSystemVoice={props.settings.synthesis === undefined}
                />
              </div>
            </SettingsSection>
          )}
        </>
      )}
      {setupGuideOpen ? (
        <SettingsSection title="Guided voice setup">
          <div className="setgroup">
            <Suspense fallback={null}>
              <LazyVoiceSetupGuide
                codexSignedIn={codexSignedIn}
                instances={instances}
                localEngine={local.status}
                onApplySettings={(next) => apply(next)}
                onClose={() => setSetupGuideOpen(false)}
                onDownloadLocalModel={local.download}
                {...(props.onOpenModelEndpoints === undefined
                  ? {}
                  : { onOpenModelEndpoints: props.onOpenModelEndpoints })}
                settings={props.settings}
                speechClient={speech.client}
              />
            </Suspense>
          </div>
        </SettingsSection>
      ) : null}
      <SettingsSection title="Microphone">
        <div className="setgroup">
          <MicrophonePicker
            layout={(control, note) => (
              <SettingRow
                description={note}
                focused={props.focusedSetting === settingId("microphone")}
                label="Microphone"
                scope="app"
                settingId="microphone"
              >
                {control}
              </SettingRow>
            )}
          />
          <SettingRow
            description="Records ten seconds on this computer and plays them back."
            more="Only Transcribe it sends the recording to the model you chose above."
            focused={props.focusedSetting === settingId("microphone-test")}
            label="Test microphone"
            scope="app"
            settingId="microphone-test"
          >
            <MicrophoneTest />
          </SettingRow>
        </div>
      </SettingsSection>
    </section>
  );
}

const OFF = "off";
const LOCAL = "apple-speech";

interface LocalEngine {
  /** Absent until the host answers, and where it cannot be asked. */
  readonly status: SpeechLocalEngineStatus | undefined;
  readonly download: () => void;
}

/**
 * What the host's own engine says about the language shown, read while
 * Settings is open and every second while its model downloads. When the model
 * arrives the composers are told, so a microphone appears without a reload.
 */
function useLocalEngine(language: string | undefined): LocalEngine {
  const speech = useSpeechCapability();
  const client = speech.client;
  const [status, setStatus] = useState<SpeechLocalEngineStatus>();
  const [asked, setAsked] = useState(0);
  const last = useRef<SpeechLocalEngineStatus | undefined>(undefined);
  const downloading = status?.status === "downloading";

  useEffect(() => {
    if (client === undefined) return undefined;
    let live = true;
    client.localEngine(language).then(
      (next) => {
        if (!live) return;
        // Told outside the state update: React may run an updater while it
        // renders, and the composers' provider must not change then.
        if (last.current?.status !== "ready" && next.status === "ready") speech.refresh();
        last.current = next;
        setStatus(next);
      },
      () => {
        if (!live) return;
        last.current = undefined;
        setStatus(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, [client, language, asked]);

  useEffect(() => {
    if (!downloading) return undefined;
    const timer = window.setTimeout(() => setAsked((count) => count + 1), 1_000);
    return () => window.clearTimeout(timer);
  }, [downloading, status]);

  return {
    status,
    download: () => {
      if (client === undefined) return;
      void client.downloadLocalModel(language).then(setStatus, () => {
        setStatus(
          status?.status === "not-downloaded" || status?.status === "download-failed"
            ? { status: "download-failed", language: status.language }
            : { status: "failed" },
        );
      });
    },
  };
}

function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/** What the on-device engine would do now, said for the person choosing it. */
/** What Apple Speech says now, and the one action it offers, if any. */
function localEngineState(
  local: LocalEngine,
  fallback: string | undefined,
): { readonly sentence: string; readonly action?: string } {
  const status = local.status;
  switch (status?.status) {
    case undefined:
      return { sentence: fallback ?? "Checking Apple Speech on this Mac…" };
    case "ready":
      return {
        sentence: `Dictation is turned into text on this Mac in ${languageName(status.language)}; no recording leaves it. Paired phones and browsers cannot dictate, and agents cannot transcribe recordings, while this is chosen.`,
      };
    case "not-downloaded":
      return {
        sentence: `Apple's speech model for ${languageName(status.language)} is not on this Mac yet. macOS downloads it from Apple when you ask; no audio is sent.`,
        action: "Download model",
      };
    case "downloading":
      return {
        sentence: `Downloading Apple's speech model for ${languageName(status.language)}… ${String(Math.round(status.fraction * 100))}%`,
      };
    case "download-failed":
      return {
        sentence: `Apple's speech model for ${languageName(status.language)} could not be downloaded. Check the connection and free space on this Mac.`,
        action: "Try again",
      };
    default:
      return {
        sentence:
          (status === undefined ? undefined : localSpeechProblem(status)) ??
          "Apple Speech did not answer on this Mac.",
      };
  }
}

/**
 * The paired-device refusal is the only host answer worth repeating while the
 * engine has not reported; before it answers, the status holds a placeholder.
 */
function useLocalFallback(): string | undefined {
  const speech = useSpeechCapability();
  return speech.status.transcription.status === "unavailable" &&
    speech.status.transcription.reason === LOCAL_SPEECH_PAIRED_REASON
    ? speech.status.transcription.reason
    : undefined;
}

function transcriptionDictionaryModeOf(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>,
): TranscriptionDictionaryMode {
  if (settings.transcriptionEngine !== undefined) return "local";
  const ref = settings.transcription;
  if (ref === undefined) return "prompt";
  const instance = instances.find(
    (candidate) => String(candidate.id) === String(ref.providerInstanceId),
  );
  if (instance === undefined || instance.driverKind !== "openai-compatible") return "prompt";
  try {
    if (new URL(instance.configuration.baseUrl).hostname.toLowerCase() === "api.mistral.ai") {
      return "mistral-context-bias";
    }
  } catch {
    // Fall through to generic prompt mode.
  }
  if (isOpenAiApiSpeechEndpoint(instance) && isOpenAiGptTranscribeModelId(String(ref.modelId))) {
    return "openai-keywords";
  }
  return "prompt";
}

/**
 * What the chosen transcription does, as the row's sentence: under the select
 * it stacked the row and pushed the select off the trailing edge.
 */
function TranscriptionStatus(props: {
  readonly current: SpeechEndpointRef | undefined;
  readonly instances: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
  readonly local: LocalEngine;
  readonly localChosen: boolean;
  readonly now: number;
}) {
  const fallback = useLocalFallback();
  const sentence = props.localChosen
    ? localEngineState(props.local, fallback).sentence
    : describeResolution(
        "transcription",
        resolveSpeechEndpoint(props.current, props.instances, { now: props.now }),
      );
  return <span role="status">{sentence}</span>;
}

const OTHER = "other";
const SAVED = "saved";

interface TranscriptionMenuProps {
  readonly choices: ReadonlyArray<TranscriptionChoice>;
  readonly current: SpeechEndpointRef | undefined;
  readonly eligible: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
  readonly instances: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
  readonly observedStates: ReadonlyArray<ProviderObservedState>;
  readonly onSave: (ref: SpeechEndpointRef) => void;
  readonly onClear: () => void;
  readonly local: LocalEngine;
  readonly localChosen: boolean;
  readonly localOffered: boolean;
  readonly needsChange: boolean;
  readonly now: number;
  readonly onUseLocal: () => void;
}

/**
 * Transcription is one choice: Off, Apple Speech on a Mac that can run it, or
 * a model an endpoint already serves.
 * Picking one saves it, except changing to OpenAI's `gpt-transcribe`, which
 * confirms the selected account, effective model, and pricing consequence
 * first. A model no endpoint lists stays reachable under Other model…, and a
 * saved one keeps its own entry so the menu never claims something else is in
 * use.
 */
function TranscriptionMenu(props: TranscriptionMenuProps) {
  const [otherOpen, setOtherOpen] = useState(false);
  const [pendingOpenAiChoice, setPendingOpenAiChoice] = useState<TranscriptionChoice | undefined>(
    undefined,
  );
  const current = props.current;
  const currentIndex =
    current === undefined
      ? -1
      : props.choices.findIndex(
          (choice) =>
            String(choice.instanceId) === String(current.providerInstanceId) &&
            String(choice.modelId) === String(current.modelId),
        );
  const options: Array<{ readonly id: string; readonly label: string }> = [
    { id: OFF, label: "Off" },
    ...(props.localOffered ? [{ id: LOCAL, label: "Apple Speech on this Mac" }] : []),
    ...props.choices.map((choice, index) => ({
      id: `choice-${index}`,
      label: `${String(choice.modelId)} on ${choice.instanceName}`,
    })),
  ];
  if (current !== undefined && currentIndex === -1) {
    const name =
      props.instances.find((instance) => String(instance.id) === String(current.providerInstanceId))
        ?.displayName ?? "Removed provider";
    options.push({ id: SAVED, label: `${String(current.modelId)} on ${name}` });
  }
  if (props.eligible.length > 0 || current !== undefined)
    options.push({ id: OTHER, label: "Other model…" });
  const selected = otherOpen
    ? OTHER
    : props.localChosen
      ? LOCAL
      : current === undefined
        ? OFF
        : currentIndex === -1
          ? SAVED
          : `choice-${currentIndex}`;
  const fallback = useLocalFallback();
  const action = props.localChosen ? localEngineState(props.local, fallback).action : undefined;
  const currentInstance =
    current === undefined
      ? undefined
      : props.instances.find(
          (candidate) => String(candidate.id) === String(current.providerInstanceId),
        );
  const currentIsOpenAi =
    currentInstance !== undefined && isOpenAiApiSpeechEndpoint(currentInstance);
  const pendingOpenAiNote =
    pendingOpenAiChoice === undefined
      ? undefined
      : openAiTranscriptionPricingDisclosure({
          accountName: pendingOpenAiChoice.instanceName,
          targetModelId: String(pendingOpenAiChoice.modelId),
          ...(!props.localChosen && current !== undefined && currentIsOpenAi
            ? { previousModelId: String(current.modelId) }
            : {}),
        });

  return (
    <div className="voice-settings__transcribe">
      <OctantSelectField
        aria-label="Transcribe with"
        className="settings-view__select window-no-drag"
        popupAlign="end"
        onValueChange={(value) => {
          if (value === OTHER) {
            setOtherOpen(true);
            return;
          }
          setOtherOpen(false);
          if (value === OFF) {
            if (current !== undefined || props.localChosen) props.onClear();
            return;
          }
          if (value === LOCAL) {
            if (!props.localChosen) props.onUseLocal();
            return;
          }
          if (value === SAVED) {
            if (current !== undefined) {
              if (
                props.localChosen &&
                currentInstance !== undefined &&
                currentIsOpenAi &&
                isOpenAiGptTranscribeModelId(String(current.modelId))
              ) {
                setPendingOpenAiChoice({
                  instanceId: current.providerInstanceId,
                  instanceName: currentInstance.displayName,
                  modelId: current.modelId,
                });
                return;
              }
              props.onSave(current);
            }
            return;
          }
          const choice = props.choices[Number(value.replace("choice-", ""))];
          if (choice === undefined) return;
          const instance = props.instances.find(
            (candidate) => String(candidate.id) === String(choice.instanceId),
          );
          const sameSavedChoice =
            !props.localChosen &&
            current !== undefined &&
            String(current.providerInstanceId) === String(choice.instanceId) &&
            String(current.modelId) === String(choice.modelId);
          if (
            !sameSavedChoice &&
            instance !== undefined &&
            isOpenAiApiSpeechEndpoint(instance) &&
            isOpenAiGptTranscribeModelId(String(choice.modelId))
          ) {
            setPendingOpenAiChoice(choice);
            return;
          }
          props.onSave({ providerInstanceId: choice.instanceId, modelId: choice.modelId });
        }}
        options={options}
        value={selected}
      />
      {props.needsChange ? (
        <OctantButton
          onClick={() => setOtherOpen(true)}
          size="sm"
          type="button"
          variant="secondary"
        >
          Change dictation model
        </OctantButton>
      ) : null}
      <SettingsFormDialog
        description={pendingOpenAiNote ?? ""}
        onClose={() => setPendingOpenAiChoice(undefined)}
        onSubmit={() => {
          if (pendingOpenAiChoice === undefined) return;
          const confirmed = pendingOpenAiChoice;
          setPendingOpenAiChoice(undefined);
          props.onSave({
            providerInstanceId: confirmed.instanceId,
            modelId: confirmed.modelId,
          });
        }}
        open={pendingOpenAiChoice !== undefined}
        submitLabel={`Use ${String(pendingOpenAiChoice?.modelId ?? OPENAI_TRANSCRIPTION_MODEL_PRESET)}`}
        title="Confirm dictation model"
      >
        {pendingOpenAiChoice === undefined ? null : (
          <OctantAlert layout="row" tone="neutral">
            {`Account: ${pendingOpenAiChoice.instanceName}. Effective model: ${String(pendingOpenAiChoice.modelId)}.`}
          </OctantAlert>
        )}
      </SettingsFormDialog>
      <SpeechEndpointForm
        current={current}
        direction="transcription"
        eligible={props.eligible}
        instances={props.instances}
        localChosen={props.localChosen}
        now={props.now}
        observedStates={props.observedStates}
        onClose={() => setOtherOpen(false)}
        onSave={(ref) => {
          setOtherOpen(false);
          props.onSave(ref);
        }}
        open={otherOpen}
      />
      {action === undefined ? null : (
        <OctantButton onClick={props.local.download} size="sm" type="button" variant="secondary">
          {action}
        </OctantButton>
      )}
    </div>
  );
}

/**
 * Languages offered by name. Transcription models accept many more; a tag set
 * some other way (an imported settings file) keeps its own entry.
 */
const DICTATION_LANGUAGES: ReadonlyArray<{ readonly tag: string; readonly name: string }> = [
  { tag: "ar", name: "Arabic" },
  { tag: "zh", name: "Chinese" },
  { tag: "da", name: "Danish" },
  { tag: "nl", name: "Dutch" },
  { tag: "en", name: "English" },
  { tag: "fi", name: "Finnish" },
  { tag: "fr", name: "French" },
  { tag: "de", name: "German" },
  { tag: "hi", name: "Hindi" },
  { tag: "it", name: "Italian" },
  { tag: "ja", name: "Japanese" },
  { tag: "ko", name: "Korean" },
  { tag: "no", name: "Norwegian" },
  { tag: "pl", name: "Polish" },
  { tag: "pt", name: "Portuguese" },
  { tag: "ru", name: "Russian" },
  { tag: "es", name: "Spanish" },
  { tag: "sv", name: "Swedish" },
  { tag: "tr", name: "Turkish" },
  { tag: "uk", name: "Ukrainian" },
];
const AUTOMATIC = "automatic";

const ADD_LANGUAGE = "add-language";

function LanguageMenu(props: {
  readonly languages: ReadonlyArray<SpeechTranscriptionLanguage>;
  readonly onChange: (languages: ReadonlyArray<SpeechTranscriptionLanguage>) => void;
}) {
  const primary = props.languages[0];
  const secondary = props.languages.slice(1);
  const known = DICTATION_LANGUAGES.some((language) => language.tag === primary);
  const primaryOptions = [
    { id: AUTOMATIC, label: "Automatic" },
    ...DICTATION_LANGUAGES.map((language) => ({ id: language.tag, label: language.name })),
    ...(primary !== undefined && !known ? [{ id: primary, label: primary }] : []),
  ];
  const chosenKeys = new Set(props.languages.map((tag) => tag.toLowerCase()));
  const additionalOptions = [
    { id: ADD_LANGUAGE, label: "Add language…" },
    ...DICTATION_LANGUAGES.filter((language) => !chosenKeys.has(language.tag.toLowerCase())).map(
      (language) => ({ id: language.tag, label: language.name }),
    ),
  ];

  return (
    <div className="voice-settings__choice">
      <div className="voice-settings__transcribe">
        <OctantSelectField
          aria-label="Dictation language"
          className="settings-view__select window-no-drag"
          onValueChange={(value) => {
            if (value === AUTOMATIC) {
              props.onChange([]);
              return;
            }
            const rest = secondary.filter((tag) => tag.toLowerCase() !== value.toLowerCase());
            props.onChange([value as SpeechTranscriptionLanguage, ...rest]);
          }}
          options={primaryOptions}
          value={primary ?? AUTOMATIC}
        />
        {primary !== undefined &&
        props.languages.length < MAX_VOICE_TRANSCRIPTION_LANGUAGES &&
        additionalOptions.length > 1 ? (
          <OctantSelectField
            aria-label="Additional dictation language"
            className="settings-view__select window-no-drag"
            onValueChange={(value) => {
              if (value === ADD_LANGUAGE) return;
              props.onChange([...props.languages, value as SpeechTranscriptionLanguage]);
            }}
            options={additionalOptions}
            value={ADD_LANGUAGE}
          />
        ) : null}
      </div>
      {secondary.length === 0 ? null : (
        <ul aria-label="Additional dictation languages" className="voice-settings__terms">
          {secondary.map((tag) => (
            <li key={tag}>
              <span>{languageName(tag)}</span>
              <OctantButton
                aria-label={`Remove ${languageName(tag)}`}
                onClick={() => props.onChange(props.languages.filter((other) => other !== tag))}
                size="icon"
                type="button"
                variant="ghost"
              >
                <X aria-hidden="true" size={12} />
              </OctantButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DictionaryEditor(props: {
  readonly dictionary: ReadonlyArray<VoiceDictionaryTerm>;
  readonly mode: TranscriptionDictionaryMode;
  readonly onChange: (dictionary: ReadonlyArray<VoiceDictionaryTerm>) => void;
}) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const problemId = useId();
  // Add waits for a word: enabled over an empty field, it looked ready to
  // add nothing.
  const empty = text.split(",").every((term) => term.trim() === "");
  const analysis = analyzeTranscriptionDictionary(props.dictionary, props.mode);
  return (
    <div className="voice-settings__choice">
      <form
        aria-label="Add to your dictionary"
        className="voice-settings__test-controls"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (empty) return;
          const result = addVoiceDictionaryTerms(props.dictionary, text, { mode: props.mode });
          if (result.status === "refused") {
            setProblem(result.reason);
            return;
          }
          setProblem(undefined);
          setText("");
          props.onChange(result.dictionary);
        }}
      >
        <OctantInput
          aria-label="Words to add"
          {...(problem === undefined
            ? {}
            : { "aria-describedby": problemId, "aria-invalid": true as const })}
          className="settings-view__text-input window-no-drag"
          name="terms"
          onChange={(event) => {
            setText(event.currentTarget.value);
            setProblem(undefined);
          }}
          placeholder="Name, product, term"
          spellCheck={false}
          value={text}
        />
        <OctantButton disabled={empty} size="sm" type="submit" variant="secondary">
          Add
        </OctantButton>
      </form>
      {problem === undefined ? null : <OctantFieldError id={problemId}>{problem}</OctantFieldError>}
      {props.dictionary.length === 0 ? null : (
        <ul aria-label="Your dictionary" className="voice-settings__terms">
          {props.dictionary.map((term) => (
            <li key={term}>
              <span>{term}</span>
              <OctantButton
                aria-label={`Remove ${term}`}
                onClick={() => props.onChange(props.dictionary.filter((other) => other !== term))}
                size="icon"
                type="button"
                variant="ghost"
              >
                <X aria-hidden="true" size={12} />
              </OctantButton>
            </li>
          ))}
        </ul>
      )}
      {analysis.skippedUnsupported.length === 0 ? null : (
        <OctantAlert layout="row" tone="warning">
          {`Skipped by OpenAI ${OPENAI_TRANSCRIPTION_MODEL_PRESET} (contains <, >, or a line break): ${analysis.skippedUnsupported.join(", ")}.`}
        </OctantAlert>
      )}
      {analysis.skippedOverLimit.length === 0 ? null : (
        <OctantAlert layout="row" tone="warning">
          {props.mode === "prompt"
            ? `${String(analysis.skippedOverLimit.length)} dictionary ${analysis.skippedOverLimit.length === 1 ? "term exceeds" : "terms exceed"} the ${String(MAX_TRANSCRIPTION_PROMPT_CHARACTERS)}-character prompt limit and will not be sent: ${analysis.skippedOverLimit.slice(0, 3).join(", ")}${analysis.skippedOverLimit.length > 3 ? "…" : ""}.`
            : `${String(analysis.skippedOverLimit.length)} dictionary ${analysis.skippedOverLimit.length === 1 ? "term exceeds" : "terms exceed"} this model's keyword limit and will not be sent.`}
        </OctantAlert>
      )}
    </div>
  );
}

function describeExpressiveResolution(resolution: SpeechEndpointResolution): string {
  if (resolution.status === "ready") {
    return `Opt-in expressive playback uses ${String(resolution.modelId)} on ${resolution.instance.displayName}${resolution.voice === undefined ? "" : ` with the voice ${resolution.voice}`} on this computer only. It may paraphrase wording and stays separate from verbatim Read aloud and audio file narration.`;
  }
  if (resolution.status === "unconfigured") {
    return `Off. Optional OpenAI Realtime playback (${OPENAI_EXPRESSIVE_REALTIME_MODEL_ID}) on this computer only; may paraphrase wording and never replaces verbatim Read aloud.`;
  }
  return `Expressive playback is unavailable: ${resolution.reason} Verbatim Read aloud stays separate.`;
}

function describeResolution(
  direction: "transcription" | "synthesis",
  resolution: SpeechEndpointResolution,
): string {
  const dictation = direction === "transcription";
  if (resolution.status === "ready") {
    return `${dictation ? "Dictation" : "Read aloud"} uses ${String(resolution.modelId)} on ${
      resolution.instance.displayName
    }${resolution.voice === undefined ? "" : ` with the voice ${resolution.voice}`}.`;
  }
  if (resolution.status === "unconfigured") {
    return dictation
      ? "Dictation is off, so microphone controls stay hidden."
      : "No provider voice is chosen, so Read aloud uses this computer's voices.";
  }
  // A saved provider voice that cannot play is kept distinct from no
  // selection: Octant never silently switches voices or billing.
  return dictation
    ? `Dictation is unavailable: ${resolution.reason}`
    : `Saved voice unavailable: ${resolution.reason} Paired read-aloud and file narration stay unavailable until you change it.`;
}

type SpeechEndpointFormProps = {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly observedStates?: ReadonlyArray<ProviderObservedState>;
  readonly now?: number;
} & (
  | {
      readonly direction: "transcription";
      readonly current: SpeechEndpointRef | undefined;
      readonly localChosen?: boolean;
      readonly onSave: (ref: SpeechEndpointRef) => void;
      readonly eligible: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
      readonly instances: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
    }
  | {
      readonly direction: "synthesis";
      readonly current: SpeechSynthesisEndpointRef | undefined;
      readonly onSave: (ref: SpeechSynthesisEndpointRef) => void;
      readonly eligible: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
      readonly instances: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
    }
);

/**
 * The provider, model and voice of one speech direction, in a dialog opened
 * from its row: the row says what is set, and the form waits until asked for.
 */
function SpeechEndpointForm(props: SpeechEndpointFormProps) {
  // A missing value is said under its own field, which is marked invalid
  // until it changes.
  const [problem, setProblem] = useState<
    { readonly field: "provider" | "model" | "voice"; readonly text: string } | undefined
  >(undefined);
  const fieldId = useId();
  const label = props.direction === "transcription" ? "Dictation" : "Voice";
  const options = props.eligible.map((instance) => ({
    id: String(instance.id),
    label: instance.displayName,
  }));
  const currentInstanceId =
    props.current === undefined ? undefined : String(props.current.providerInstanceId);
  // A configured instance that is no longer eligible still shows by name, so a
  // person sees what the setting points at instead of a silently reselected
  // first option.
  const selectOptions =
    currentInstanceId !== undefined && !options.some((option) => option.id === currentInstanceId)
      ? [
          ...options,
          {
            id: currentInstanceId,
            label:
              props.instances.find((instance) => String(instance.id) === currentInstanceId)
                ?.displayName ?? "Removed provider",
          },
        ]
      : options;
  const initialProviderId = currentInstanceId ?? selectOptions[0]?.id ?? "";
  const [selectedProviderId, setSelectedProviderId] = useState(initialProviderId);
  const [typedModelId, setTypedModelId] = useState(
    props.current?.modelId === undefined ? "" : String(props.current.modelId),
  );
  const speech = useSpeechCapability();
  const [discoveredVoices, setDiscoveredVoices] = useState<
    ReadonlyArray<{ readonly id: string; readonly label: string }>
  >([]);
  const currentVoice =
    props.direction === "synthesis" && props.current?.voice !== undefined
      ? String(props.current.voice)
      : "";
  const [typedVoiceId, setTypedVoiceId] = useState(currentVoice);
  useEffect(() => {
    if (props.open) {
      setSelectedProviderId(initialProviderId);
      setTypedModelId(props.current?.modelId === undefined ? "" : String(props.current.modelId));
      setTypedVoiceId(currentVoice);
    }
  }, [props.open, initialProviderId, props.current?.modelId, currentVoice]);
  const selectedInstance = props.instances.find(
    (instance) => String(instance.id) === selectedProviderId,
  );
  const selectedIsElevenLabs =
    props.direction === "synthesis" &&
    selectedInstance !== undefined &&
    selectedInstance.driverKind === "openai-compatible" &&
    isElevenLabsApiBaseUrl(selectedInstance.configuration.baseUrl);
  useEffect(() => {
    if (!props.open || !selectedIsElevenLabs || speech.client?.listProviderVoices === undefined) {
      setDiscoveredVoices([]);
      return;
    }
    const controller = new AbortController();
    void speech.client.listProviderVoices(selectedProviderId, controller.signal).then(
      (entries) => {
        if (controller.signal.aborted) return;
        setDiscoveredVoices(
          entries.map((entry) => ({
            id: entry.id,
            label: `${entry.name} (${entry.language}, ${entry.accent})`,
          })),
        );
      },
      () => {
        if (!controller.signal.aborted) setDiscoveredVoices([]);
      },
    );
    return () => controller.abort();
  }, [props.open, selectedIsElevenLabs, selectedProviderId, speech.client]);
  const selectedIsOpenAi =
    selectedInstance !== undefined && isOpenAiApiSpeechEndpoint(selectedInstance);
  const modelPresets =
    props.direction === "transcription"
      ? suggestedTranscriptionModelsFor(selectedInstance, props.observedStates)
      : suggestedSynthesisModelsFor(selectedInstance, props.observedStates);
  const now = props.now ?? Date.now();
  const effectiveOpenAiTranscriptionModel =
    typedModelId.trim().length > 0 ? typedModelId.trim() : OPENAI_TRANSCRIPTION_MODEL_PRESET;
  const currentInstance =
    props.current === undefined
      ? undefined
      : props.instances.find(
          (candidate) => String(candidate.id) === String(props.current?.providerInstanceId),
        );
  const currentIsOpenAi =
    currentInstance !== undefined && isOpenAiApiSpeechEndpoint(currentInstance);
  const openAiTranscriptionNote =
    props.direction === "transcription" && selectedIsOpenAi && selectedInstance !== undefined
      ? openAiTranscriptionPricingDisclosure({
          accountName: selectedInstance.displayName,
          targetModelId: effectiveOpenAiTranscriptionModel,
          ...(props.localChosen !== true && props.current !== undefined && currentIsOpenAi
            ? { previousModelId: String(props.current.modelId) }
            : {}),
        })
      : undefined;
  const dialogDescription =
    props.direction === "transcription"
      ? modelPresets.length > 0
        ? `Suggested models: ${modelPresets.join(", ")}. You can also enter another supported model ID.${openAiTranscriptionNote === undefined ? "" : ` ${openAiTranscriptionNote}`}`
        : `Enter a dictation model ID supported by your provider.${openAiTranscriptionNote === undefined ? "" : ` ${openAiTranscriptionNote}`}`
      : selectedIsOpenAi && modelPresets.length === 0
        ? now >= OPENAI_TTS_RETIREMENT_AT_MS
          ? `OpenAI retired its classic text-to-speech models on ${OPENAI_TTS_RETIREMENT_DATE_LABEL}. Choose another speech provider or use this computer's voices.`
          : `OpenAI is retiring its classic text-to-speech models on ${OPENAI_TTS_RETIREMENT_DATE_LABEL}. Choose another speech provider or use this computer's voices.`
        : modelPresets.length > 0
          ? `Suggested models: ${modelPresets.join(", ")}. Choose a voice supported by your model.`
          : "Enter a text-to-speech model ID and voice supported by your provider.";
  const voicePresetOptions = OPENAI_EXPRESSIVE_VOICE_PRESETS.map((preset) => ({
    id: preset,
    label: preset,
  }));
  const voiceOptions =
    selectedVoice.length > 0 && !voicePresetOptions.some((option) => option.id === selectedVoice)
      ? [...voicePresetOptions, { id: selectedVoice, label: selectedVoice }]
      : voicePresetOptions;
  const canSave = props.eligible.length > 0;
  const close = () => {
    setProblem(undefined);
    props.onClose();
  };
  const clear = (field: "provider" | "model" | "voice") => {
    if (problem?.field === field) setProblem(undefined);
  };
  const invalid = (field: "provider" | "model" | "voice") =>
    problem?.field === field
      ? { "aria-describedby": `${fieldId}-${field}-error`, "aria-invalid": true as const }
      : {};
  const fieldError = (field: "provider" | "model" | "voice") =>
    problem?.field === field ? (
      <OctantFieldError id={`${fieldId}-${field}-error`}>{problem.text}</OctantFieldError>
    ) : null;

  return (
    <SettingsFormDialog
      description={dialogDescription}
      onClose={close}
      onSubmit={(event) => {
        const data = new FormData(event.currentTarget);
        const providerInstanceId = String(data.get("providerInstanceId") ?? "").trim();
        const modelId = String(data.get("modelId") ?? "").trim();
        const voice = String(data.get("voice") ?? "").trim();
        if (providerInstanceId.length === 0) {
          setProblem({ field: "provider", text: "Choose a provider." });
          return;
        }
        if (modelId.length === 0) {
          setProblem({ field: "model", text: "Enter a model ID." });
          return;
        }
        const submittedInstance = props.instances.find(
          (instance) => String(instance.id) === providerInstanceId,
        );
        if (
          submittedInstance !== undefined &&
          submittedInstance.driverKind === "openai-compatible"
        ) {
          const authProblem = openAiSpeechAuthenticationProblem(submittedInstance);
          if (authProblem !== undefined) {
            setProblem({ field: "provider", text: authProblem });
            return;
          }
        }
        if (props.direction === "transcription") {
          if (submittedInstance !== undefined && isOpenAiApiSpeechEndpoint(submittedInstance)) {
            const cutoff = openAiTranscriptionRetirementCutoffForModel(modelId);
            if (cutoff !== undefined && now >= cutoff.retiresAtMs) {
              setProblem({
                field: "model",
                text: `OpenAI retired ${modelId} on ${cutoff.dateLabel}. Choose ${OPENAI_TRANSCRIPTION_MODEL_PRESET}, another provider, or Apple Speech.`,
              });
              return;
            }
          }
        }
        if (props.direction === "synthesis") {
          if (
            submittedInstance !== undefined &&
            isOpenAiApiSpeechEndpoint(submittedInstance) &&
            isRetiredOpenAiTtsModelId(modelId) &&
            now >= OPENAI_TTS_RETIREMENT_AT_MS
          ) {
            setProblem({
              field: "model",
              text: `OpenAI retired ${modelId} on ${OPENAI_TTS_RETIREMENT_DATE_LABEL}. Choose another speech provider or use this computer's voices.`,
            });
            return;
          }
          if (voice.length === 0) {
            setProblem({ field: "voice", text: "Enter a voice." });
            return;
          }
        }
        setProblem(undefined);
        const ref = {
          providerInstanceId: providerInstanceId as ProviderInstanceId,
          modelId: modelId as ProviderModelId,
        };
        if (props.direction === "synthesis") {
          props.onSave({ ...ref, voice: voice as SpeechSynthesisVoice });
        } else {
          props.onSave(ref);
        }
      }}
      open={props.open}
      reason={`None of your providers offers ${label === "Voice" ? "a voice" : "dictation"} yet.`}
      submitDisabled={!canSave}
      submitLabel={label === "Voice" ? "Save voice" : "Save dictation model"}
      title={label === "Voice" ? "Voice for reading aloud" : "Model for dictation"}
    >
      <OctantField>
        <OctantFieldLabel htmlFor={`${fieldId}-provider`}>Provider</OctantFieldLabel>
        <OctantSelectField
          aria-label={`${label} provider`}
          {...(problem?.field === "provider"
            ? { "aria-describedby": `${fieldId}-provider-error` }
            : {})}
          className="settings-view__select window-no-drag"
          defaultValue={initialProviderId}
          disabled={selectOptions.length === 0}
          id={`${fieldId}-provider`}
          name="providerInstanceId"
          onValueChange={(value) => {
            setSelectedProviderId(value);
            clear("provider");
            clear("model");
          }}
          options={
            selectOptions.length === 0 ? [{ id: "", label: "No eligible provider" }] : selectOptions
          }
        />
        {fieldError("provider")}
      </OctantField>
      <OctantField>
        <OctantFieldLabel htmlFor={`${fieldId}-model`}>Model</OctantFieldLabel>
        <OctantInput
          aria-label={`${label} model`}
          className="window-no-drag"
          defaultValue={props.current?.modelId === undefined ? "" : String(props.current.modelId)}
          {...invalid("model")}
          id={`${fieldId}-model`}
          name="modelId"
          onChange={(event) => {
            setTypedModelId(event.currentTarget.value);
            clear("model");
          }}
          placeholder={modelPresets[0] ?? "Model ID"}
          spellCheck={false}
        />
        {fieldError("model")}
      </OctantField>
      {props.direction === "synthesis" ? (
        <OctantField>
          <OctantFieldLabel htmlFor={`${fieldId}-voice`}>Voice</OctantFieldLabel>
          {discoveredVoices.length > 0 ? (
            <OctantSelectField
              aria-label="Voice"
              className="settings-view__select window-no-drag"
              id={`${fieldId}-voice`}
              name="voice"
              onValueChange={(value) => {
                setTypedVoiceId(value);
                clear("voice");
              }}
              options={discoveredVoices}
              value={
                discoveredVoices.some((entry) => entry.id === typedVoiceId)
                  ? typedVoiceId
                  : (discoveredVoices[0]?.id ?? "")
              }
            />
          ) : (
            <OctantInput
              aria-label="Voice"
              className="window-no-drag"
              defaultValue={props.current?.voice === undefined ? "" : String(props.current.voice)}
              {...invalid("voice")}
              id={`${fieldId}-voice`}
              name="voice"
              onChange={(event) => {
                setTypedVoiceId(event.currentTarget.value);
                clear("voice");
              }}
              placeholder={
                selectedIsElevenLabs ? "ElevenLabs voice ID" : SPEECH_SYNTHESIS_VOICE_PRESETS[0]
              }
              spellCheck={false}
            />
          )}
          {fieldError("voice")}
        </OctantField>
      ) : null}
    </SettingsFormDialog>
  );
}

interface ExpressivePlaybackDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly current: SpeechSynthesisEndpointRef | undefined;
  readonly onSave: (ref: SpeechSynthesisEndpointRef) => void;
  readonly eligible: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
  readonly instances: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
}

/**
 * Explicit opt-in confirmation for host-only OpenAI Realtime expressive
 * playback (`gpt-realtime-2.1-mini`). Shows the chosen OpenAI account, model,
 * token-based Realtime pricing, and paraphrase disclosure before saving.
 */
function ExpressivePlaybackDialog(props: ExpressivePlaybackDialogProps) {
  const [problem, setProblem] = useState<
    { readonly field: "provider" | "model" | "voice"; readonly text: string } | undefined
  >(undefined);
  const fieldId = useId();
  const options = props.eligible.map((instance) => ({
    id: String(instance.id),
    label: instance.displayName,
  }));
  const currentInstanceId =
    props.current === undefined ? undefined : String(props.current.providerInstanceId);
  const selectOptions =
    currentInstanceId !== undefined && !options.some((option) => option.id === currentInstanceId)
      ? [
          ...options,
          {
            id: currentInstanceId,
            label:
              props.instances.find((instance) => String(instance.id) === currentInstanceId)
                ?.displayName ?? "Removed provider",
          },
        ]
      : options;
  const initialProviderId = currentInstanceId ?? selectOptions[0]?.id ?? "";
  const initialModelId =
    props.current?.modelId === undefined
      ? OPENAI_EXPRESSIVE_REALTIME_MODEL_ID
      : String(props.current.modelId);
  const initialVoice =
    props.current?.voice === undefined
      ? OPENAI_EXPRESSIVE_VOICE_PRESETS[0]
      : String(props.current.voice);
  const [selectedProviderId, setSelectedProviderId] = useState(initialProviderId);
  const [typedModelId, setTypedModelId] = useState(initialModelId);
  const [selectedVoice, setSelectedVoice] = useState(initialVoice);

  useEffect(() => {
    if (props.open) {
      setSelectedProviderId(initialProviderId);
      setTypedModelId(initialModelId);
      setSelectedVoice(initialVoice);
      setProblem(undefined);
    }
  }, [props.open, initialProviderId, initialModelId, initialVoice]);

  const selectedInstance = props.instances.find(
    (instance) => String(instance.id) === selectedProviderId,
  );
  const disclosure = openAiExpressivePricingDisclosure({
    accountName: selectedInstance?.displayName ?? "your OpenAI account",
    modelId: typedModelId.trim() || OPENAI_EXPRESSIVE_REALTIME_MODEL_ID,
  });
  const voicePresetOptions = OPENAI_EXPRESSIVE_VOICE_PRESETS.map((preset) => ({
    id: preset,
    label: preset,
  }));
  const voiceOptions =
    selectedVoice.length > 0 && !voicePresetOptions.some((option) => option.id === selectedVoice)
      ? [...voicePresetOptions, { id: selectedVoice, label: selectedVoice }]
      : voicePresetOptions;
  const canSave = props.eligible.length > 0;

  const close = () => {
    setProblem(undefined);
    props.onClose();
  };
  const clear = (field: "provider" | "model" | "voice") => {
    if (problem?.field === field) setProblem(undefined);
  };
  const invalid = (field: "provider" | "model" | "voice") =>
    problem?.field === field
      ? { "aria-describedby": `${fieldId}-${field}-error`, "aria-invalid": true as const }
      : {};
  const fieldError = (field: "provider" | "model" | "voice") =>
    problem?.field === field ? (
      <OctantFieldError id={`${fieldId}-${field}-error`}>{problem.text}</OctantFieldError>
    ) : null;

  return (
    <SettingsFormDialog
      description={`${disclosure} Runs only in Octant windows on this computer, with no microphone, tools, or saved session history, and never replaces verbatim Read aloud, paired read-aloud, or audio file narration.`}
      onClose={close}
      onSubmit={(event) => {
        const data = new FormData(event.currentTarget);
        const providerInstanceId = String(data.get("providerInstanceId") ?? "").trim();
        const modelId = String(data.get("modelId") ?? "").trim();
        const voice = String(data.get("voice") ?? "").trim();
        if (providerInstanceId.length === 0) {
          setProblem({ field: "provider", text: "Choose an OpenAI API key provider." });
          return;
        }
        const submittedInstance = props.instances.find(
          (instance) => String(instance.id) === providerInstanceId,
        );
        if (submittedInstance === undefined || !isOpenAiApiSpeechEndpoint(submittedInstance)) {
          const authProblem =
            submittedInstance !== undefined && submittedInstance.driverKind === "openai-compatible"
              ? openAiSpeechAuthenticationProblem(submittedInstance)
              : undefined;
          setProblem({
            field: "provider",
            text: authProblem ?? "Expressive playback requires an OpenAI API key endpoint.",
          });
          return;
        }
        if (!isOpenAiExpressiveRealtimeModelId(modelId)) {
          setProblem({
            field: "model",
            text: `Expressive playback requires ${OPENAI_EXPRESSIVE_REALTIME_MODEL_ID}.`,
          });
          return;
        }
        if (voice.length === 0) {
          setProblem({ field: "voice", text: "Choose a voice." });
          return;
        }
        setProblem(undefined);
        props.onSave({
          providerInstanceId: providerInstanceId as ProviderInstanceId,
          modelId: modelId as ProviderModelId,
          voice: voice as SpeechSynthesisVoice,
        });
      }}
      open={props.open}
      reason="Add an OpenAI API key endpoint first to enable expressive playback."
      submitDisabled={!canSave}
      submitLabel="Enable expressive playback"
      title="Expressive playback (may paraphrase)"
    >
      <OctantField>
        <OctantFieldLabel htmlFor={`${fieldId}-provider`}>OpenAI account</OctantFieldLabel>
        <OctantSelectField
          aria-label="Expressive playback provider"
          {...(problem?.field === "provider"
            ? { "aria-describedby": `${fieldId}-provider-error` }
            : {})}
          className="settings-view__select window-no-drag"
          disabled={selectOptions.length === 0}
          id={`${fieldId}-provider`}
          name="providerInstanceId"
          onValueChange={(value) => {
            setSelectedProviderId(value);
            clear("provider");
          }}
          options={
            selectOptions.length === 0
              ? [{ id: "", label: "No OpenAI API key provider" }]
              : selectOptions
          }
          value={selectedProviderId}
        />
        {fieldError("provider")}
      </OctantField>
      <OctantField>
        <OctantFieldLabel htmlFor={`${fieldId}-model`}>Model</OctantFieldLabel>
        <OctantInput
          aria-label="Expressive playback model"
          className="window-no-drag"
          {...invalid("model")}
          id={`${fieldId}-model`}
          name="modelId"
          onChange={(event) => {
            setTypedModelId(event.currentTarget.value);
            clear("model");
          }}
          placeholder={OPENAI_EXPRESSIVE_REALTIME_MODEL_ID}
          spellCheck={false}
          value={typedModelId}
        />
        {fieldError("model")}
      </OctantField>
      <OctantField>
        <OctantFieldLabel htmlFor={`${fieldId}-voice`}>Voice</OctantFieldLabel>
        <OctantSelectField
          aria-label="Expressive playback voice"
          {...(problem?.field === "voice"
            ? { "aria-describedby": `${fieldId}-voice-error` }
            : {})}
          className="settings-view__select window-no-drag"
          id={`${fieldId}-voice`}
          name="voice"
          onValueChange={(value) => {
            setSelectedVoice(value);
            clear("voice");
          }}
          options={voiceOptions}
          value={selectedVoice}
        />
        {fieldError("voice")}
      </OctantField>
    </SettingsFormDialog>
  );
}
