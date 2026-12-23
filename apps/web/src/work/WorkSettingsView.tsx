import {
  StrictPreferenceControl,
  strictPreferenceValue,
} from "../settings/StrictPreferenceControl";
import type { AutoReviewer, ProviderRegistrySnapshot, WorkDefaultAccess } from "@octant/contracts";
import { buildModelPickerGroups } from "@octant/domain";
import { useMemo } from "react";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { SettingRow, SettingsSection } from "../settings/primitives";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import type { WorkSettingsController } from "./useWorkSettings";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import {
  FULL_ACCESS_REDACTION,
  FULL_ACCESS_RISK,
  useFullAccessWarning,
} from "../code/FullAccessWarning";
import { useHostPlatform } from "../platform";

const AUTO_REVIEWER_OPTIONS: ReadonlyArray<{
  readonly id: AutoReviewer;
  readonly label: string;
}> = [
  { id: "provider", label: "Provider's own" },
  { id: "octant-shield", label: "Octant Shield" },
];

const ACCESS_NOTES: Readonly<Record<WorkDefaultAccess, string>> = {
  auto: "The provider's own reviewer approves each command and file change, or it asks you when there is none.",
  "ask-first": "Asks before running a command or changing a file in the Project folder.",
  "auto-accept-edits":
    "Edits files in the Project folder without asking, asks before commands, and refuses anything outside the folder.",
  "full-access": FULL_ACCESS_RISK,
  plan: "Starts each new thread read-only: the agent looks and proposes a plan, and changes nothing until you approve it.",
};

/**
 * Settings › Chat & Work: what a new Work thread starts with. A thread keeps what it
 * started with, so changing these never changes one that already exists.
 */
export function WorkSettingsView(props: {
  readonly controller: WorkSettingsController;
  readonly providerSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly focusedSetting?: string | undefined;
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
        mode: "work",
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
      <p className="settings-view__empty" role="status">
        {props.controller.message ?? "Loading settings for older folder threads…"}
      </p>
    );
  }

  return (
    <SettingsSection
      description="Defaults for new threads in older folder Projects."
      title="Older folder threads"
    >
      <div className="settings-feedback-slot" aria-live="polite">
        {props.controller.message === undefined ? null : (
          <OctantAlert className="settings-view__error" tone="danger">
            {props.controller.message}
          </OctantAlert>
        )}
      </div>
      <div className="setgroup">
        <SettingRow
          description="The provider and model for new threads in these Projects."
          focused={props.focusedSetting === "work-default-model"}
          label="Default model"
          scope="host"
          settingId="work-default-model"
        >
          <ComposerModelPicker
            ariaLabel="Default provider and model for older folder threads"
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
          description={ACCESS_NOTES[settings.defaultAccess]}
          {...(settings.defaultAccess === "full-access" ? { more: FULL_ACCESS_REDACTION } : {})}
          focused={props.focusedSetting === "work-default-access"}
          label="Access"
          scope="host"
          settingId="work-default-access"
        >
          <OctantToggleGroup<WorkDefaultAccess>
            aria-label="Default access for older folder threads"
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
            <OctantToggleGroupItem value="auto">Auto</OctantToggleGroupItem>
            <OctantToggleGroupItem value="ask-first">Ask first</OctantToggleGroupItem>
            <OctantToggleGroupItem value="auto-accept-edits">Accept edits</OctantToggleGroupItem>
            <OctantToggleGroupItem value="plan">Plan</OctantToggleGroupItem>
            <OctantToggleGroupItem value="full-access">Full access</OctantToggleGroupItem>
          </OctantToggleGroup>
          {warning.dialog}
        </SettingRow>
        <SettingRow
          description="Who approves at Auto."
          more="Provider's own uses the provider's reviewer, or Octant Shield if it has none. Projects can choose their own."
          focused={props.focusedSetting === "work-auto-reviewer"}
          label="Auto reviewer"
          scope="mode"
          settingId="work-auto-reviewer"
        >
          <OctantSelectField
            aria-label="Auto reviewer for older folder threads"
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
              ? "On Windows, phase 1 works at Full access with native Codex, in Codex's own Windows sandbox; other providers and lower levels refuse by name. Changes apply to the next turn."
              : "It applies at every access level and preserves required approvals. Changes apply to the next turn."
          }
          focused={
            props.focusedSetting === "work-strict" ||
            props.focusedSetting === "work-full-access-sandbox"
          }
          label="Strict"
          scope="host"
          settingId="work-strict"
        >
          <StrictPreferenceControl
            value={strictPreferenceValue(settings)}
            disabled={props.controller.busy}
            onChange={(value) => {
              if (typeof value === "boolean")
                void props.controller.update({ defaultStrict: value });
            }}
          />
        </SettingRow>
        <SettingRow
          description="Resumes an interrupted turn when Octant opens again."
          more="This applies to all older folder threads after a crash, quit or restart. You can turn it off in a thread’s menu."
          focused={props.focusedSetting === "work-restart-continuation"}
          label="Continue older folder threads after restart"
          scope="mode"
          settingId="work-restart-continuation"
        >
          <OctantSwitch
            checked={settings.restartContinuation !== false}
            disabled={props.controller.busy}
            label="Continue older folder threads after restart"
            onCheckedChange={(checked) =>
              void props.controller.update({ restartContinuation: checked })
            }
          />
        </SettingRow>
      </div>
    </SettingsSection>
  );
}
