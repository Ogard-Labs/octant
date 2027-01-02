import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  NavigatorAssistantModelRef,
  NavigatorAssistantSettings,
  SettingsSettingId,
} from "@octant/contracts";
import type { ShellSettings } from "@octant/contracts/shell";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import { buildModelPickerGroups } from "@octant/domain";
import { useMemo } from "react";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { OctantButton } from "../ui/base/OctantButton";
import { BotAvatarPicker } from "./BotAvatarPicker";
import { waitingModelProblem } from "./harness/waitingModel";
import { SettingRow, SettingsSection } from "./primitives";
import { settingId } from "./registry";

export interface NavigatorAssistantSettingsViewProps {
  readonly settings: NavigatorAssistantSettings;
  readonly providerSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly focusedSetting?: SettingsSettingId | undefined;
  /** Opens Providers & Models, for a model row when no provider is ready. */
  readonly onOpenProviders?: (() => void) | undefined;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
}

/**
 * Navigator's avatar and the default model it converses with.
 * Persists through the journaled shell settings; clearing the default model
 * returns Navigator to its honest unconfigured state. Any stored
 * `visionReviewer` field is preserved untouched in settings until vision
 * routing ships.
 */
export function NavigatorAssistantSettingsView(props: NavigatorAssistantSettingsViewProps) {
  const groups = useMemo(
    () =>
      buildModelPickerGroups({
        instances: props.providerSnapshot?.instances ?? [],
        observedByInstance: new Map(
          (props.providerSnapshot?.observedStates ?? []).map(
            (state) => [state.instanceId, state] as const,
          ),
        ),
        providerOrder: props.providerSnapshot?.defaults.providerOrder,
        hiddenModels: props.providerSnapshot?.defaults.hiddenModels,
        mode: THREAD_ROUTE.text,
        currentSelection: props.settings.defaultProvider,
      }),
    [props.providerSnapshot, props.settings.defaultProvider],
  );

  const apply = (next: NavigatorAssistantSettings) => {
    props.onSettingsChange({ navigatorAssistant: next });
  };

  return (
    <section aria-label="Navigator" id="settings-navigator-assistant">
      <SettingsSection
        description="Navigator is the assistant you ask about all your work. It can also start threads and change settings for you."
        title="Navigator"
      >
        <div className="setgroup">
          <SettingRow
            atDefault={props.settings.avatar == null && props.settings.avatarColor == null}
            defaultValue="Robot, automatic color"
            focused={props.focusedSetting === settingId("navigator-avatar")}
            description="Choose a shape and color."
            label="Avatar"
            scope="host"
            settingId="navigator-avatar"
          >
            <BotAvatarPicker
              avatar={props.settings.avatar ?? null}
              avatarColor={props.settings.avatarColor ?? null}
              onColorChange={(avatarColor) => apply({ ...props.settings, avatarColor })}
              onChoose={(avatar) => apply({ ...props.settings, avatar })}
            />
          </SettingRow>
          <SettingRow
            description="The model Navigator answers with; Navigator is off until you choose one."
            focused={props.focusedSetting === settingId("default-model")}
            label="Default model"
            problem={waitingModelProblem(
              groups,
              props.settings.defaultProvider?.providerInstanceId,
            )}
            scope="app"
            settingId="default-model"
          >
            <ComposerModelPicker
              rememberChoice={false}
              menuSide="bottom"
              unselectedLabel="Choose model"
              ariaLabel="Navigator default model"
              groups={groups}
              onOpenSettings={props.onOpenProviders}
              onSelect={(selection) =>
                apply({
                  ...props.settings,
                  defaultProvider: selection as NavigatorAssistantModelRef,
                })
              }
              selectedModelId={props.settings.defaultProvider?.modelId}
              selectedProviderInstanceId={props.settings.defaultProvider?.providerInstanceId}
              setupVariant="secondary"
            />
            {props.settings.defaultProvider === undefined ? null : (
              <OctantButton
                onClick={() => {
                  const { defaultProvider: _cleared, ...rest } = props.settings;
                  apply(rest);
                }}
                type="button"
                variant="ghost"
              >
                Clear default model
              </OctantButton>
            )}
          </SettingRow>
        </div>
      </SettingsSection>
    </section>
  );
}
