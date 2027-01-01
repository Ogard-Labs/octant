import type {
  ProviderInstance,
  ProviderInstanceId,
  ProviderModelId,
  VoiceSettings,
} from "@octant/contracts";
import {
  isOpenAiApiSpeechEndpoint,
  isOpenAiGptTranscribeModelId,
  openAiTranscriptionPricingDisclosure,
} from "@octant/domain";
import { useState } from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import type { VoiceModels } from "./voiceModels";

/** How an endpoint page reaches Voice settings: what they hold, and the two things it may do. */
export interface VoiceLinks {
  readonly settings: VoiceSettings | undefined;
  readonly instances?: ReadonlyArray<ProviderInstance>;
  readonly onUseForTranscription: (
    instanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => Promise<unknown> | unknown;
  readonly onOpenVoice: () => void;
}

export interface VoiceTipProps {
  readonly instanceId: ProviderInstanceId;
  readonly instanceName: string;
  readonly isOpenAiApi?: boolean;
  readonly voiceModels: VoiceModels;
  readonly links: VoiceLinks;
  readonly disabled?: boolean;
}

/**
 * A tip under an endpoint that serves voice models: one click makes its
 * transcription model the one Voice uses, and speech is named with what it
 * still needs (a voice), since Octant cannot pick a voice for the person.
 */
export function VoiceTip(props: VoiceTipProps) {
  const [saving, setSaving] = useState(false);
  const { transcription, speech } = props.voiceModels;
  if (transcription === undefined && speech === undefined) return null;
  const current = props.links.settings?.transcription;
  const transcriptionInUse =
    transcription !== undefined &&
    props.links.settings?.transcriptionEngine === undefined &&
    current !== undefined &&
    String(current.providerInstanceId) === String(props.instanceId) &&
    String(current.modelId) === transcription;
  const showOpenAiPricing =
    props.isOpenAiApi === true &&
    transcription !== undefined &&
    isOpenAiGptTranscribeModelId(transcription);
  const previousIsOpenAiApi = (() => {
    if (current === undefined || props.links.settings?.transcriptionEngine !== undefined) {
      return false;
    }
    if (String(current.providerInstanceId) === String(props.instanceId)) {
      return props.isOpenAiApi === true;
    }
    const previousInstance = props.links.instances?.find(
      (candidate) => String(candidate.id) === String(current.providerInstanceId),
    );
    return previousInstance !== undefined && isOpenAiApiSpeechEndpoint(previousInstance);
  })();
  return (
    <div className="voice-tip" data-testid="voice-tip">
      <p className="voice-tip__lead">This endpoint has voice models.</p>
      {transcription === undefined ? null : (
        <p className="voice-tip__row">
          <span>
            {transcriptionInUse
              ? `Dictation uses ${transcription} on ${props.instanceName}.`
              : showOpenAiPricing
                ? `${transcription} can turn your speech into text. ${openAiTranscriptionPricingDisclosure(
                    {
                      accountName: props.instanceName,
                      targetModelId: transcription,
                      ...(current !== undefined && previousIsOpenAiApi
                        ? { previousModelId: String(current.modelId) }
                        : {}),
                    },
                  )}`
                : `${transcription} can turn your speech into text.`}
          </span>
          {transcriptionInUse ? null : (
            <OctantButton
              disabled={props.disabled === true || saving}
              onClick={() => {
                setSaving(true);
                void Promise.resolve(
                  props.links.onUseForTranscription(
                    props.instanceId,
                    transcription as ProviderModelId,
                  ),
                ).finally(() => setSaving(false));
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Use for dictation
            </OctantButton>
          )}
        </p>
      )}
      {speech === undefined ? null : (
        <p className="voice-tip__row">
          <span>
            {speech} can read replies aloud. It needs a voice id from the provider, which you give
            in Settings › Voice, images &amp; video.
          </span>
          <OctantButton
            disabled={props.disabled === true}
            onClick={props.links.onOpenVoice}
            size="sm"
            type="button"
            variant="ghost"
          >
            Open Voice, images &amp; video
          </OctantButton>
        </p>
      )}
    </div>
  );
}
