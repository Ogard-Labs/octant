import {
  MISTRAL_VOXTRAL_VOICE_PRESETS,
  type ProviderInstance,
  type ProviderModelId,
  type SpeechLocalEngineStatus,
  type VoiceSettings,
} from "@octant/contracts";
import {
  voiceRouteDisclosureOf,
  voiceSetupPathsOf,
  type VoiceSetupPathOption,
} from "@octant/domain";
import { useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantSelectField } from "../ui/base/OctantSelect";

export interface VoiceSetupGuideProps {
  readonly settings: VoiceSettings;
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly localEngine?: SpeechLocalEngineStatus | undefined;
  readonly codexSignedIn?: boolean | undefined;
  readonly onApplySettings: (next: VoiceSettings) => void;
  readonly onDownloadLocalModel?: () => void;
  readonly onOpenModelEndpoints?: () => void;
  readonly onClose?: () => void;
}

const VOXTRAL_VOICE_OPTIONS = MISTRAL_VOXTRAL_VOICE_PRESETS.map((voice) => ({
  id: voice.id,
  label: voice.label,
}));

/**
 * Guided three-path voice setup: (1) Use this computer, (2) Use a connected
 * account, (3) Connect a provider. Always discloses where audio goes and who
 * pays, requires explicit billing acknowledgement before activating any
 * metered API route, and leaves the active coding agent untouched.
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

  const selected: VoiceSetupPathOption | undefined =
    paths.find((entry) => entry.id === selectedId) ?? paths[0];
  const localPaths = paths.filter((entry) => entry.path === "local");
  const connectedPaths = paths.filter((entry) => entry.path === "connected-account");
  const providerPaths = paths.filter((entry) => entry.path === "connect-provider");

  const applyOption = (option: VoiceSetupPathOption) => {
    if (option.billingConsentRequired && !billingAccepted) return;
    if (option.path === "local") {
      const { synthesis: _clearCloudVoice, ...rest } = props.settings;
      if (props.localEngine !== undefined && props.localEngine.status !== "unsupported") {
        props.onApplySettings({ ...rest, transcriptionEngine: "apple-speech" });
        if (props.localEngine.status === "not-downloaded") {
          props.onDownloadLocalModel?.();
        }
      } else {
        props.onApplySettings(rest);
      }
      props.onClose?.();
      return;
    }

    if (option.path === "connected-account" && option.instanceId !== undefined) {
      const { transcriptionEngine: _clearLocal, ...rest } = props.settings;
      const next: VoiceSettings = {
        ...rest,
        ...(option.suggestedTranscriptionModel === undefined
          ? {}
          : {
              transcription: {
                providerInstanceId: option.instanceId,
                modelId: option.suggestedTranscriptionModel as ProviderModelId,
              },
            }),
        ...(option.suggestedSynthesisModel === undefined
          ? {}
          : {
              synthesis: {
                providerInstanceId: option.instanceId,
                modelId: option.suggestedSynthesisModel as ProviderModelId,
                voice: (option.suggestedVoiceId !== undefined ? mistralVoiceId : "alloy") as never,
              },
            }),
      };
      props.onApplySettings(next);
      props.onClose?.();
      return;
    }

    props.onOpenModelEndpoints?.();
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
          <p>Your active coding agent is never changed by voice setup.</p>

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
              disabled={
                selected.availability === "unavailable" ||
                (selected.billingConsentRequired && !billingAccepted)
              }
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
