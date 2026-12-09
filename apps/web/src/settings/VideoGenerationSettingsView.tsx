import type { ProviderInstanceId, VideoGenerationSettings } from "@octant/contracts";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { ShellSettings } from "@octant/contracts/shell";
import { admitsListedOutsideVideoDriver, isVideoProfileDriverKind } from "@octant/domain";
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
  const admitsOutside = admitsListedOutsideVideoDriver(props.providerSnapshot?.outsideDrivers);
  const ready = (props.providerSnapshot?.instances ?? []).filter(
    (instance) =>
      instance.enabled &&
      isVideoProfileDriverKind(instance.driverKind) &&
      (instance.driverKind !== "outside-video" || admitsOutside(instance)),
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
          note="Connect a video API and choose its models. Under Strict, an agent asks on a card, with the price, before it makes a clip."
        />
      )}
      {ready.length < 2 ? null : (
        <SettingsSection title="Used without asking">
          <div className="setgroup">
            <SettingRow
              description="A thread at Full access, or outside Strict, whose Project keeps no choice makes clips with this profile without asking."
              more={`It uses this profile's first model. First ready profile is ${firstReady ?? "the first one listed"} now. With First ready profile, a thread outside Strict uses a ready profile the agent names before that one. A choice the Project keeps comes first, and under Strict a clip made from images always asks. Under Strict below Full access the thread asks.`}
              label="Video profile used without asking"
              scope="host"
              settingId="video-profile-full-access"
            >
              <OctantSelectField
                aria-label="Video profile used without asking"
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
                  { id: "", label: "First ready profile" },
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
