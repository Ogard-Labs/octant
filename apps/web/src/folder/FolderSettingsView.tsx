import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  StrictPreferenceControl,
  strictPreferenceValue,
} from "../settings/StrictPreferenceControl";
import type {
  AutoReviewer,
  ProviderRegistrySnapshot,
  FolderDefaultAccess,
} from "@octant/contracts";
import { accessLevelName, buildModelPickerGroups } from "@octant/domain";
import { folderAccessOf, permissionModeOf } from "@octant/domain/guardrail-policy";
import { useMemo, type ReactNode } from "react";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { waitingModelProblem } from "../settings/harness/waitingModel";
import { SettingGroup, SettingRow, SettingsState } from "../settings/primitives";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import type { FolderSettingsController } from "./useFolderSettings";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { defaultAccessWords } from "../checkout/defaultAccessWords";
import { useFullAccessWarning } from "../checkout/FullAccessWarning";
import { useHostPlatform } from "../platform";

const AUTO_REVIEWER_OPTIONS: ReadonlyArray<{
  readonly id: AutoReviewer;
  readonly label: string;
}> = [
  { id: "provider", label: "Provider's own" },
  { id: "octant-shield", label: "Octant Shield" },
];

const ACCESS_ORDER: ReadonlyArray<FolderDefaultAccess> = [
  "auto",
  "ask-first",
  "auto-accept-edits",
  "plan",
  "full-access",
];

/**
 * Defaults for threads with a folder grant in Settings › Threads.
 * Existing threads keep their own settings.
 */
export function FolderSettingsView(props: {
  readonly controller: FolderSettingsController;
  readonly providerSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly focusedSetting?: string | undefined;
  /** Rows the page puts first in the group: whether these threads show at all. */
  readonly leading?: ReactNode;
  /** Opens Providers & Models, for a model row when no provider is ready. */
  readonly onOpenProviders?: (() => void) | undefined;
}) {
  const hostPlatform = useHostPlatform();
  const settings = props.controller.settings;
  const warning = useFullAccessWarning("machine");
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
        mode: THREAD_ROUTE.folder,
        currentSelection:
          settings?.defaultProviderInstanceId === undefined || settings.defaultModelId === undefined
            ? undefined
            : {
                providerInstanceId: settings.defaultProviderInstanceId,
                modelId: settings.defaultModelId,
              },
      }),
    [props.providerSnapshot, settings?.defaultProviderInstanceId, settings?.defaultModelId],
  );

  if (settings === undefined) {
    return (
      <SettingGroup label="Folder threads">
        {props.leading}
        <SettingsState kind={props.controller.message === undefined ? "loading" : "error"}>
          {props.controller.message ?? "Loading settings for folder threads…"}
        </SettingsState>
      </SettingGroup>
    );
  }

  return (
    <SettingGroup label="Folder threads">
      {props.leading}
      <SettingRow
        focused={props.focusedSetting === "folder-default-model"}
        label="Default model"
        problem={waitingModelProblem(groups, settings.defaultProviderInstanceId)}
        scope="host"
        settingId="folder-default-model"
      >
        <ComposerModelPicker
          ariaLabel="Default provider and model for folder threads"
          disabled={props.controller.busy}
          groups={groups}
          menuSide="bottom"
          onOpenSettings={props.onOpenProviders}
          onSelect={(selection) =>
            void props.controller.update({
              defaultModel: {
                providerInstanceId: selection.providerInstanceId,
                modelId: selection.modelId,
              },
            })
          }
          rememberChoice={false}
          selectedModelId={settings.defaultModelId}
          selectedProviderInstanceId={settings.defaultProviderInstanceId}
          setupVariant="secondary"
          unselectedLabel="First available"
        />
      </SettingRow>
      <SettingRow
        {...defaultAccessWords(
          permissionModeOf(folderAccessOf(settings.defaultAccess)),
          strictPreferenceValue(settings),
        )}
        focused={props.focusedSetting === "folder-default-access"}
        label="Access"
        scope="host"
        settingId="folder-default-access"
      >
        <OctantToggleGroup<FolderDefaultAccess>
          aria-label="Default access for folder threads"
          disabled={props.controller.busy}
          onValueChange={(value) => {
            const next = value[0];
            if (next !== undefined && next !== settings.defaultAccess) {
              warning.guard(
                next === "full-access" ? "full-access" : undefined,
                () => void props.controller.update({ defaultAccess: next }),
              );
            }
          }}
          value={[settings.defaultAccess]}
        >
          {ACCESS_ORDER.map((access) => (
            <OctantToggleGroupItem key={access} value={access}>
              {accessLevelName(access)}
            </OctantToggleGroupItem>
          ))}
        </OctantToggleGroup>
        {warning.dialog}
      </SettingRow>
      <SettingRow
        description="Chooses who approves actions for you in threads on Auto."
        more="Provider's own uses Octant Shield where the provider has no reviewer. A Project can choose another."
        focused={props.focusedSetting === "folder-auto-reviewer"}
        label="Auto reviewer"
        scope="mode"
        settingId="folder-auto-reviewer"
      >
        <OctantSelectField
          aria-label="Auto reviewer for folder threads"
          className="settings-view__select window-no-drag"
          disabled={props.controller.busy}
          onValueChange={(value) => {
            const option = AUTO_REVIEWER_OPTIONS.find((candidate) => candidate.id === value);
            if (option === undefined || option.id === (settings.autoReviewer ?? "provider")) {
              return;
            }
            void props.controller.update({ autoReviewer: option.id });
          }}
          options={AUTO_REVIEWER_OPTIONS}
          value={settings.autoReviewer ?? "provider"}
        />
      </SettingRow>
      <SettingRow
        description="Strict keeps provider sign-ins, SSH keys and cloud credentials protected."
        more={
          hostPlatform === "win32"
            ? "On Windows, Strict works at Full access with Codex, in Codex's own sandbox. Other providers and lower access levels do not start and say why. Changes apply to the next turn."
            : "It applies at every access level, and agents still ask where they would otherwise. Changes apply to the next turn."
        }
        focused={props.focusedSetting === "folder-strict"}
        label="Strict"
        scope="host"
        settingId="folder-strict"
      >
        <StrictPreferenceControl
          value={strictPreferenceValue(settings)}
          disabled={props.controller.busy}
          onChange={(value) => {
            if (typeof value === "boolean") void props.controller.update({ defaultStrict: value });
          }}
        />
      </SettingRow>
      <SettingRow
        description="Picks up interrupted work after a crash, quit or restart."
        more="You can turn it off for one thread in its own menu."
        focused={props.focusedSetting === "folder-restart-continuation"}
        label="Continue folder threads after restart"
        scope="mode"
        settingId="folder-restart-continuation"
      >
        <OctantSwitch
          checked={settings.restartContinuation !== false}
          disabled={props.controller.busy}
          label="Continue folder threads after restart"
          onCheckedChange={(checked) =>
            void props.controller.update({ restartContinuation: checked })
          }
        />
      </SettingRow>
      <div aria-live="polite" className="settings-group-message">
        {props.controller.message === undefined ? null : (
          <OctantAlert className="settings-view__error" tone="danger">
            {props.controller.message}
          </OctantAlert>
        )}
      </div>
    </SettingGroup>
  );
}
