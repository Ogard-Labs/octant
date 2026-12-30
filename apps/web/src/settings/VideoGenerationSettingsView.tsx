import type { ProviderInstanceId, VideoGenerationSettings } from "@octant/contracts";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { ShellSettings } from "@octant/contracts/shell";
import { isVideoProfileDriverKind } from "@octant/domain";
import type { ReactNode } from "react";
import { ProviderCreateForm } from "../providers/ProviderSettingsConfiguration";
import type { ProviderController } from "../providers/useProviderController";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { MediaProviderSettings } from "./ImageGenerationSettingsView";
import { SettingRow, SettingsSection } from "./primitives";

export interface VideoGenerationSettingsViewProps {
  readonly settings: VideoGenerationSettings;
  readonly providerSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly providerController?: ProviderController;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
}

/**
 * Video settings: the video providers, and which one a thread uses without
 * asking when several are on, exactly as for images. Clips are billed by the
 * provider; the price shows on each card before anything is made.
 */
export function VideoGenerationSettingsView(props: VideoGenerationSettingsViewProps) {
  const ready = (props.providerSnapshot?.instances ?? []).filter(
    (instance) => instance.enabled && isVideoProfileDriverKind(instance.driverKind),
  );
  const firstReady = ready[0]?.displayName;
  return (
    <section
      aria-label="Video generation"
      className="image-generation-settings"
      id="settings-video-generation"
    >
      {props.providerController === undefined ? null : (
        <MediaProviderSettings
          controller={props.providerController}
          createForm={<VideoProviderCreateForm controller={props.providerController} />}
          heading="Video providers"
          includes={isVideoProfileDriverKind}
          // When agents ask is worth reading once there is a provider to ask about.
          {...(props.providerController.instances.some((instance) =>
            isVideoProfileDriverKind(instance.driverKind),
          )
            ? {
                note: "With Strict on, an agent shows you the price and asks before it makes a clip, except at Full access or where you chose Don't ask again. A clip made from images always asks, and so does every clip in a Project set to ask again.",
              }
            : {})}
        />
      )}
      {ready.length < 2 ? null : (
        <SettingsSection title="Used without asking">
          <div className="setgroup">
            <SettingRow
              description="Agents make video with this provider when nothing asks you first."
              more={`That is a general or folder thread at Full access or with Strict off, in a Project without a choice of its own. First ready provider is ${firstReady ?? "the first one listed"} now, and with Strict off the agent may name another ready one instead. A clip made from images always asks.`}
              label="Video provider used without asking"
              scope="host"
              settingId="video-profile-full-access"
            >
              <OctantSelectField
                aria-label="Video provider used without asking"
                className="settings-view__select window-no-drag"
                onValueChange={(value) => {
                  const { defaultProfileInstanceId: _previous, ...rest } = props.settings;
                  props.onSettingsChange({
                    videoGeneration:
                      value === ""
                        ? rest
                        : { ...rest, defaultProfileInstanceId: value as ProviderInstanceId },
                  });
                }}
                options={[
                  { id: "", label: "First ready provider" },
                  ...ready.map((instance) => ({
                    id: String(instance.id),
                    label: instance.displayName,
                  })),
                ]}
                value={
                  ready.some(
                    (instance) =>
                      String(instance.id) === String(props.settings.defaultProfileInstanceId),
                  )
                    ? String(props.settings.defaultProfileInstanceId)
                    : ""
                }
              />
            </SettingRow>
          </div>
        </SettingsSection>
      )}
    </section>
  );
}

function VideoProviderCreateForm(props: { readonly controller: ProviderController }): ReactNode {
  const controller = props.controller;
  return (
    <ProviderCreateForm
      allowedProviderTypes={["gemini-video", "runway-video", "fal-video"]}
      busy={controller.busy}
      credentialManagementAvailable={controller.credentialManagementAvailable}
      heading="Connect a video provider"
      hint="Use a Gemini, Runway, or fal API key. Keys stay in this computer's secure store."
      initialProviderType="gemini-video"
      onCreate={controller.create}
      onCreateAnthropicCompatible={controller.createAnthropicCompatible}
      onCreateAzureFoundry={controller.createAzureFoundry}
      onCreateBflImage={controller.createBflImage}
      onCreateAcpAgent={controller.createAcpAgent}
      onCreateClaude={controller.createClaude}
      onCreateGeminiImage={controller.createGeminiImage}
      onCreateVideo={controller.createVideo}
      onCreateIdeogramImage={controller.createIdeogramImage}
      onCreateOllama={controller.createOllama}
      onCreateOpenAiCompatible={controller.createOpenAiCompatible}
      onCreateOpenAiImage={controller.createOpenAiImage}
      triggerLabel="Add video provider"
    />
  );
}
