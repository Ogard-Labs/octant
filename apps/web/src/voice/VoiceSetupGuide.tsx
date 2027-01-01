import type { SpeechClient, SpeechProviderVoiceEntry } from "@octant/client-runtime/speech-client";
import {
  MISTRAL_VOXTRAL_VOICE_PRESETS,
  type ProviderInstance,
  type ProviderModelId,
  type SpeechLocalEngineStatus,
  type SpeechSynthesisVoice,
  type VoiceSettings,
} from "@octant/contracts";
import {
  isElevenLabsApiBaseUrl,
  voiceRouteDisclosureOf,
  voiceSetupPathsOf,
  type VoiceSetupPathOption,
} from "@octant/domain";
import { useEffect, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";

export interface VoiceSetupGuideProps {
  readonly settings: VoiceSettings;
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly localEngine?: SpeechLocalEngineStatus | undefined;
  readonly codexSignedIn?: boolean | undefined;
  readonly speechClient?: SpeechClient | undefined;
  readonly onApplySettings: (next: VoiceSettings) => void;
  readonly onDownloadLocalModel?: () => void;
  readonly onOpenModelEndpoints?: () => void;
  readonly onClose?: () => void;
}

const VOXTRAL_VOICE_OPTIONS = MISTRAL_VOXTRAL_VOICE_PRESETS.map((voice) => ({
  id: voice.id,
  label: voice.label,
}));

const INPUT_ONLY_VOICE = "__local_system_voices__";

/**
 * Guided three-path voice setup: (1) Use this computer, (2) Use a connected
 * account, (3) Connect a provider. Always computes and discloses the exact
 * resulting input and output routes before confirmation, requires explicit
 * billing acknowledgement for metered API routes, never reactivates dormant
 * cloud endpoints, and leaves the active coding agent untouched.
 */
export function VoiceSetupGuide(props: VoiceSetupGuideProps) {
  const systemSpeechAvailable = typeof window !== "undefined" && "speechSynthesis" in window;
  const paths = voiceSetupPathsOf({
    instances: props.instances,
    localEngine: props.localEngine,
    systemSpeechAvailable,
    codexSignedIn: props.codexSignedIn,
  });
  const disclosure = voiceRouteDisclosureOf(props.settings, props.instances, props.localEngine);
  const [selectedId, setSelectedId] = useState<string>(paths[0]?.id ?? "this-computer");
  const [billingAccepted, setBillingAccepted] = useState(false);
  const [mistralVoiceId, setMistralVoiceId] = useState<string>(MISTRAL_VOXTRAL_VOICE_PRESETS[0].id);
  const [useLiveTranscription, setUseLiveTranscription] = useState(false);
  const [elevenLabsVoices, setElevenLabsVoices] = useState<ReadonlyArray<SpeechProviderVoiceEntry>>(
    [],
  );
  const [elevenLabsLoading, setElevenLabsLoading] = useState(false);
  const [elevenLabsError, setElevenLabsError] = useState<string | undefined>(undefined);
  const [selectedElevenLabsVoiceId, setSelectedElevenLabsVoiceId] = useState<string>("");
  const [customSttModel, setCustomSttModel] = useState("");
  const [customTtsModel, setCustomTtsModel] = useState("");
  const [customTtsVoice, setCustomTtsVoice] = useState("");

  const selected: VoiceSetupPathOption | undefined =
    paths.find((entry) => entry.id === selectedId) ?? paths[0];
  const localPaths = paths.filter((entry) => entry.path === "local");
  const connectedPaths = paths.filter((entry) => entry.path === "connected-account");
  const providerPaths = paths.filter((entry) => entry.path === "connect-provider");

  const selectedInstance =
    selected?.instanceId === undefined
      ? undefined
      : props.instances.find((candidate) => String(candidate.id) === String(selected.instanceId));
  const selectedIsElevenLabs =
    selected?.path === "connected-account" &&
    selectedInstance !== undefined &&
    selectedInstance.driverKind === "openai-compatible" &&
    isElevenLabsApiBaseUrl(selectedInstance.configuration.baseUrl);
  const selectedNeedsCustomModels =
    selected?.path === "connected-account" &&
    selected.instanceId !== undefined &&
    selected.suggestedTranscriptionModel === undefined &&
    selected.suggestedLiveTranscriptionModel === undefined &&
    selected.suggestedSynthesisModel === undefined;

  useEffect(() => {
    if (!selectedIsElevenLabs || selected?.instanceId === undefined) {
      setElevenLabsVoices([]);
      setElevenLabsLoading(false);
      setElevenLabsError(undefined);
      return;
    }
    const listVoices = props.speechClient?.listProviderVoices;
    if (listVoices === undefined) {
      setElevenLabsVoices([]);
      setElevenLabsLoading(false);
      setElevenLabsError(
        "Voice discovery is unavailable right now. Choose Input only or configure a voice ID in Settings.",
      );
      return;
    }
    const controller = new AbortController();
    setElevenLabsLoading(true);
    setElevenLabsError(undefined);
    void listVoices(String(selected.instanceId), controller.signal).then(
      (voices) => {
        if (controller.signal.aborted) return;
        setElevenLabsLoading(false);
        setElevenLabsVoices(voices);
        setSelectedElevenLabsVoiceId((current) =>
          current === INPUT_ONLY_VOICE || voices.some((v) => v.id === current)
            ? current
            : (voices[0]?.id ?? ""),
        );
      },
      () => {
        if (controller.signal.aborted) return;
        setElevenLabsLoading(false);
        setElevenLabsVoices([]);
        setElevenLabsError(
          "Could not load ElevenLabs voices. Choose Input only (local voices) or try again.",
        );
      },
    );
    return () => controller.abort();
  }, [selectedIsElevenLabs, selected?.instanceId, props.speechClient]);

  const buildPlannedSettings = (
    option: VoiceSetupPathOption,
  ):
    | {
        readonly ok: true;
        readonly next: VoiceSettings;
        readonly inputSummary: string;
        readonly outputSummary: string;
      }
    | { readonly ok: false; readonly reason: string } => {
    const {
      transcriptionEngine: _dropLocal,
      transcription: _dropCloudStt,
      synthesis: _dropCloudTts,
      ...preservedPrefs
    } = props.settings;

    if (option.path === "local") {
      const localSupported =
        props.localEngine !== undefined && props.localEngine.status !== "unsupported";
      if (localSupported) {
        return {
          ok: true,
          next: { ...preservedPrefs, transcriptionEngine: "apple-speech" },
          inputSummary:
            props.localEngine?.status === "not-downloaded"
              ? "Apple Speech on this Mac (downloads model after confirmation)"
              : "Apple Speech on this Mac",
          outputSummary: "This computer's voices",
        };
      }
      // Never retain an existing cloud transcription endpoint when the person
      // chose "Use this computer" to keep audio off external services.
      return {
        ok: true,
        next: preservedPrefs,
        inputSummary: "Off (Apple Speech is unavailable on this computer)",
        outputSummary: "This computer's voices",
      };
    }

    if (option.path !== "connected-account" || option.instanceId === undefined) {
      return { ok: false, reason: "Open Model endpoints to add this provider first." };
    }

    if (selectedNeedsCustomModels) {
      const sttModel = customSttModel.trim();
      const ttsModel = customTtsModel.trim();
      const ttsVoice = customTtsVoice.trim();
      if (sttModel.length === 0 && ttsModel.length === 0) {
        return {
          ok: false,
          reason:
            "Enter at least one model ID for dictation or read-aloud before applying this account.",
        };
      }
      if (ttsModel.length > 0 && ttsVoice.length === 0) {
        return {
          ok: false,
          reason: "Enter a voice ID for the selected read-aloud model.",
        };
      }
      // Keep local Apple Speech dictation if no replacement dictation model was entered;
      // never reactivate a dormant cloud endpoint from another provider.
      const keepLocalStt =
        sttModel.length === 0 && props.settings.transcriptionEngine === "apple-speech";
      const next: VoiceSettings = {
        ...preservedPrefs,
        ...(keepLocalStt ? { transcriptionEngine: "apple-speech" as const } : {}),
        ...(sttModel.length > 0
          ? {
              transcription: {
                providerInstanceId: option.instanceId,
                modelId: sttModel as ProviderModelId,
              },
            }
          : {}),
        ...(ttsModel.length > 0
          ? {
              synthesis: {
                providerInstanceId: option.instanceId,
                modelId: ttsModel as ProviderModelId,
                voice: ttsVoice as SpeechSynthesisVoice,
              },
            }
          : {}),
      };
      return {
        ok: true,
        next,
        inputSummary:
          sttModel.length > 0
            ? `${option.title} (${sttModel})`
            : keepLocalStt
              ? "Apple Speech on this Mac (unchanged)"
              : "Off",
        outputSummary:
          ttsModel.length > 0
            ? `${option.title} (${ttsModel}, ${ttsVoice})`
            : "This computer's voices",
      };
    }

    const chosenSttModel =
      useLiveTranscription && option.suggestedLiveTranscriptionModel !== undefined
        ? option.suggestedLiveTranscriptionModel
        : (option.suggestedTranscriptionModel ?? option.suggestedLiveTranscriptionModel);

    if (selectedIsElevenLabs) {
      const wantElevenLabsTts =
        option.suggestedSynthesisModel !== undefined &&
        selectedElevenLabsVoiceId !== INPUT_ONLY_VOICE;
      if (wantElevenLabsTts && selectedElevenLabsVoiceId.trim().length === 0) {
        return {
          ok: false,
          reason: "Choose an available ElevenLabs voice (or select Input only) before applying.",
        };
      }
      const chosenVoiceEntry = elevenLabsVoices.find((v) => v.id === selectedElevenLabsVoiceId);
      const next: VoiceSettings = {
        ...preservedPrefs,
        ...(chosenSttModel === undefined
          ? {}
          : {
              transcription: {
                providerInstanceId: option.instanceId,
                modelId: chosenSttModel as ProviderModelId,
              },
            }),
        ...(wantElevenLabsTts && option.suggestedSynthesisModel !== undefined
          ? {
              synthesis: {
                providerInstanceId: option.instanceId,
                modelId: option.suggestedSynthesisModel as ProviderModelId,
                voice: selectedElevenLabsVoiceId as SpeechSynthesisVoice,
              },
            }
          : {}),
      };
      return {
        ok: true,
        next,
        inputSummary: chosenSttModel === undefined ? "Off" : `${option.title} (${chosenSttModel})`,
        outputSummary: wantElevenLabsTts
          ? `${option.title} (${option.suggestedSynthesisModel}, ${chosenVoiceEntry?.name ?? selectedElevenLabsVoiceId})`
          : "This computer's voices",
      };
    }

    const next: VoiceSettings = {
      ...preservedPrefs,
      ...(chosenSttModel === undefined
        ? {}
        : {
            transcription: {
              providerInstanceId: option.instanceId,
              modelId: chosenSttModel as ProviderModelId,
            },
          }),
      ...(option.suggestedSynthesisModel === undefined || option.suggestedVoiceId === undefined
        ? {}
        : {
            synthesis: {
              providerInstanceId: option.instanceId,
              modelId: option.suggestedSynthesisModel as ProviderModelId,
              voice: mistralVoiceId as SpeechSynthesisVoice,
            },
          }),
    };
    const mistralVoiceLabel =
      MISTRAL_VOXTRAL_VOICE_PRESETS.find((v) => v.id === mistralVoiceId)?.label ?? mistralVoiceId;
    return {
      ok: true,
      next,
      inputSummary: chosenSttModel === undefined ? "Off" : `${option.title} (${chosenSttModel})`,
      outputSummary:
        option.suggestedSynthesisModel !== undefined && option.suggestedVoiceId !== undefined
          ? `${option.title} (${option.suggestedSynthesisModel}, ${mistralVoiceLabel})`
          : "This computer's voices",
    };
  };

  const planned = selected === undefined ? undefined : buildPlannedSettings(selected);

  const applyOption = (option: VoiceSetupPathOption) => {
    if (option.path === "connect-provider") {
      props.onOpenModelEndpoints?.();
      return;
    }
    if (option.billingConsentRequired && !billingAccepted) return;
    const plan = buildPlannedSettings(option);
    if (!plan.ok) return;
    props.onApplySettings(plan.next);
    if (option.path === "local" && props.localEngine?.status === "not-downloaded") {
      props.onDownloadLocalModel?.();
    }
    props.onClose?.();
  };

  const renderGroup = (heading: string, group: ReadonlyArray<VoiceSetupPathOption>) => {
    if (group.length === 0) return null;
    return (
      <div className="voice-setup__group">
        <h4>{heading}</h4>
        <div aria-label={heading} role="group">
          {group.map((option) => {
            const active = selected?.id === option.id;
            return (
              <div
                key={option.id}
                data-availability={option.availability}
                data-selected={active ? "true" : "false"}
              >
                <OctantButton
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedId(option.id);
                    setBillingAccepted(false);
                    setUseLiveTranscription(false);
                    setCustomSttModel("");
                    setCustomTtsModel("");
                    setCustomTtsVoice("");
                  }}
                  size="sm"
                  type="button"
                  variant={active ? "secondary" : "ghost"}
                >
                  <span>{option.title}</span>
                </OctantButton>
                <p>{option.subtitle}</p>
                <p>{option.reason}</p>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const elevenLabsVoiceOptions = [
    ...elevenLabsVoices.map((voice) => ({
      id: voice.id,
      label: `${voice.name} (${voice.language}, ${voice.accent})`,
    })),
    { id: INPUT_ONLY_VOICE, label: "Input only (keep this computer's voices)" },
  ];

  const canApply =
    selected !== undefined &&
    selected.availability !== "unavailable" &&
    (selected.path === "connect-provider" ||
      ((!selected.billingConsentRequired || billingAccepted) && planned?.ok === true));

  return (
    <section aria-label="Guided voice setup">
      <OctantAlert title="Current voice route" tone="accent">
        <p>{disclosure.summary}</p>
      </OctantAlert>

      {renderGroup("1. Use this computer", localPaths)}
      {renderGroup("2. Use a connected account", connectedPaths)}
      {renderGroup("3. Connect a provider", providerPaths)}

      {selected === undefined ? null : (
        <div aria-label="Selected voice route disclosure">
          <p>
            <strong>Audio destination:</strong> {selected.audioDestination}
          </p>
          <p>
            <strong>Billing:</strong> {selected.billingDisclosure}
          </p>
          {planned?.ok === true ? (
            <p>
              <strong>Resulting routes:</strong> Input: {planned.inputSummary} · Output:{" "}
              {planned.outputSummary}
            </p>
          ) : planned !== undefined && selected.path === "connected-account" ? (
            <p>{planned.reason}</p>
          ) : null}
          <p>Your active coding agent is never changed by voice setup.</p>

          {selected.path === "connected-account" &&
          selected.suggestedTranscriptionModel !== undefined &&
          selected.suggestedLiveTranscriptionModel !== undefined ? (
            <label>
              <OctantCheckbox
                checked={useLiveTranscription}
                onChange={(event) => setUseLiveTranscription(event.currentTarget.checked)}
              />
              <span>
                Use live streaming dictation ({selected.suggestedLiveTranscriptionModel}) instead of
                clip dictation ({selected.suggestedTranscriptionModel})
              </span>
            </label>
          ) : null}

          {selected.suggestedVoiceId !== undefined ? (
            <div>
              <OctantSelectField
                aria-label="Mistral voice"
                onValueChange={(value) => setMistralVoiceId(value)}
                options={VOXTRAL_VOICE_OPTIONS}
                value={mistralVoiceId}
              />
            </div>
          ) : null}

          {selectedIsElevenLabs ? (
            <div>
              {elevenLabsLoading ? <p>Loading ElevenLabs voices…</p> : null}
              {elevenLabsError === undefined ? null : <p>{elevenLabsError}</p>}
              <OctantSelectField
                aria-label="ElevenLabs voice"
                onValueChange={(value) => setSelectedElevenLabsVoiceId(value)}
                options={elevenLabsVoiceOptions}
                value={selectedElevenLabsVoiceId || INPUT_ONLY_VOICE}
              />
            </div>
          ) : null}

          {selectedNeedsCustomModels ? (
            <div>
              <OctantInput
                aria-label="Dictation model ID"
                onChange={(event) => setCustomSttModel(event.currentTarget.value)}
                placeholder="Dictation model ID (optional)"
                spellCheck={false}
                value={customSttModel}
              />
              <OctantInput
                aria-label="Read-aloud model ID"
                onChange={(event) => setCustomTtsModel(event.currentTarget.value)}
                placeholder="Read-aloud model ID (optional)"
                spellCheck={false}
                value={customTtsModel}
              />
              {customTtsModel.trim().length > 0 ? (
                <OctantInput
                  aria-label="Read-aloud voice ID"
                  onChange={(event) => setCustomTtsVoice(event.currentTarget.value)}
                  placeholder="Voice ID"
                  spellCheck={false}
                  value={customTtsVoice}
                />
              ) : null}
            </div>
          ) : null}

          {selected.billingConsentRequired && selected.availability !== "unavailable" ? (
            <label>
              <OctantCheckbox
                checked={billingAccepted}
                onChange={(event) => setBillingAccepted(event.currentTarget.checked)}
              />
              <span>
                I understand audio goes to {selected.audioDestination} and usage may incur charges.
              </span>
            </label>
          ) : null}

          <div>
            <OctantButton
              disabled={!canApply}
              onClick={() => applyOption(selected)}
              size="sm"
              type="button"
              variant="solid"
            >
              {selected.path === "connect-provider"
                ? "Open Model endpoints"
                : selected.path === "local"
                  ? props.localEngine?.status === "not-downloaded"
                    ? "Use this computer and download model"
                    : "Use this computer"
                  : `Use ${selected.title}`}
            </OctantButton>
            {props.onClose === undefined ? null : (
              <OctantButton onClick={props.onClose} size="sm" type="button" variant="ghost">
                Close
              </OctantButton>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
