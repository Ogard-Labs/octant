import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type {
  FolderlessThreadCommand,
  FolderlessSettings,
} from "@octant/contracts/folderless-threads";
import type {
  ProviderInstanceId,
  ProviderModelId,
  ProviderRegistrySnapshot,
} from "@octant/contracts/providers";
import { buildModelPickerGroups } from "@octant/domain";
import { useId, useMemo, useState, type ReactNode } from "react";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { waitingModelProblem } from "../settings/harness/waitingModel";
import { SettingRow } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantAlert } from "../ui/base/OctantAlert";
import "../settings/octant-instructions.css";

export type UpdateFolderlessSettingsCommand = Extract<
  FolderlessThreadCommand,
  { readonly kind: typeof THREAD_COMMAND.text.updateSettings }
>;

export interface FolderlessSettingsViewProps {
  readonly settings: FolderlessSettings;
  readonly providerSnapshot?: ProviderRegistrySnapshot;
  readonly busy?: boolean;
  readonly message?: string;
  readonly onUpdate: (command: UpdateFolderlessSettingsCommand) => Promise<boolean> | boolean;
  /** The row a link named, which takes focus and comes into view. */
  readonly focusedSetting?: string | undefined;
  /** Rows the page puts first in the group: whether these conversations show at all. */
  readonly leading?: ReactNode;
  /** Opens Providers & Models, for a model row when no provider is ready. */
  readonly onOpenProviders?: (() => void) | undefined;
}

const characterCount = new Intl.NumberFormat("en-US");

/**
 * Defaults for text conversations in Settings › Threads.
 */
export function FolderlessSettingsView(props: FolderlessSettingsViewProps) {
  const personalityId = useId();
  const personalityCountId = useId();
  const [draft, setDraft] = useState(() => draftFrom(props.settings));
  const [previousSettings, setPreviousSettings] = useState(props.settings);
  // Saved revisions update untouched fields without remounting a focused editor
  // or replacing text the user is still composing in another field.
  if (previousSettings !== props.settings) {
    const before = draftFrom(previousSettings);
    const next = draftFrom(props.settings);
    setPreviousSettings(props.settings);
    setDraft((current) => {
      // The fallback is one choice, a provider and one of its models. Taken
      // field by field, an unsaved provider could meet a newly saved model
      // and make a pair nobody picked, which the provider may not even serve.
      const fallbackUntouched =
        current.fallbackProviderInstanceId === before.fallbackProviderInstanceId &&
        current.fallbackModelId === before.fallbackModelId;
      return {
        defaultProviderInstanceId:
          current.defaultProviderInstanceId === before.defaultProviderInstanceId
            ? next.defaultProviderInstanceId
            : current.defaultProviderInstanceId,
        defaultModelId:
          current.defaultModelId === before.defaultModelId
            ? next.defaultModelId
            : current.defaultModelId,
        defaultResearchEnabled:
          current.defaultResearchEnabled === before.defaultResearchEnabled
            ? next.defaultResearchEnabled
            : current.defaultResearchEnabled,
        defaultResearchRouting:
          current.defaultResearchRouting === before.defaultResearchRouting
            ? next.defaultResearchRouting
            : current.defaultResearchRouting,
        searxngBaseUrl:
          current.searxngBaseUrl === before.searxngBaseUrl
            ? next.searxngBaseUrl
            : current.searxngBaseUrl,
        defaultPersonalityInstructions:
          current.defaultPersonalityInstructions === before.defaultPersonalityInstructions
            ? next.defaultPersonalityInstructions
            : current.defaultPersonalityInstructions,
        fallbackProviderInstanceId: fallbackUntouched
          ? next.fallbackProviderInstanceId
          : current.fallbackProviderInstanceId,
        fallbackModelId: fallbackUntouched ? next.fallbackModelId : current.fallbackModelId,
        restartContinuation:
          current.restartContinuation === before.restartContinuation
            ? next.restartContinuation
            : current.restartContinuation,
      };
    });
  }
  const [formError, setFormError] = useState<string>();
  const [saving, setSaving] = useState(false);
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
        currentSelection:
          draft.defaultProviderInstanceId === "" || draft.defaultModelId === ""
            ? undefined
            : {
                providerInstanceId: draft.defaultProviderInstanceId as ProviderInstanceId,
                modelId: draft.defaultModelId as ProviderModelId,
              },
      }),
    [props.providerSnapshot, draft.defaultProviderInstanceId, draft.defaultModelId],
  );
  const selectedProviderInstanceId =
    draft.defaultProviderInstanceId === ""
      ? undefined
      : (draft.defaultProviderInstanceId as ProviderInstanceId);
  const selectedModelId =
    draft.defaultModelId === "" ? undefined : (draft.defaultModelId as ProviderModelId);
  const fallbackGroups = useMemo(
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
        currentSelection:
          draft.fallbackProviderInstanceId === "" || draft.fallbackModelId === ""
            ? undefined
            : {
                providerInstanceId: draft.fallbackProviderInstanceId as ProviderInstanceId,
                modelId: draft.fallbackModelId as ProviderModelId,
              },
      }),
    [props.providerSnapshot, draft.fallbackProviderInstanceId, draft.fallbackModelId],
  );

  const fallbackProviderInstanceId =
    draft.fallbackProviderInstanceId === ""
      ? undefined
      : (draft.fallbackProviderInstanceId as ProviderInstanceId);

  const busy = props.busy === true || saving;

  /**
   * Every page in Settings keeps what you change; a Save button here meant a
   * choice could look made and not be. A pick commits as it is made, and free
   * text commits when it is finished, because a URL is not valid halfway
   * through typing it.
   */
  async function commit(change: Partial<ReturnType<typeof draftFrom>>) {
    const next = { ...draft, ...change };
    const providerInstanceId =
      next.defaultProviderInstanceId === ""
        ? undefined
        : (next.defaultProviderInstanceId as ProviderInstanceId);
    const modelId =
      next.defaultModelId === "" ? undefined : (next.defaultModelId as ProviderModelId);
    if (providerInstanceId === undefined || modelId === undefined) {
      setFormError("Choose a ready provider and model for text conversations.");
      return;
    }
    const instructions = next.defaultPersonalityInstructions.trim();
    if (instructions.length === 0) {
      setFormError("Enter at least one instruction.");
      return;
    }
    setFormError(undefined);
    // The SearXNG address moved to web search on Settings › Integrations. Until a backend list
    // is saved there, the host reads its first entry from this stored address,
    // so a Chat save carries it unchanged rather than clearing it.
    const searxngBaseUrl = next.searxngBaseUrl.trim();
    const command: UpdateFolderlessSettingsCommand = {
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: props.settings.version,
      defaultProviderInstanceId: providerInstanceId,
      defaultModelId: modelId,
      defaultResearchEnabled: next.defaultResearchEnabled,
      defaultResearchRouting: next.defaultResearchRouting,
      ...(searxngBaseUrl === "" ? {} : { searxngBaseUrl }),
      defaultPersonalityInstructions: instructions,
      ...(next.fallbackProviderInstanceId === "" || next.fallbackModelId === ""
        ? {}
        : {
            providerFallback: {
              providerInstanceId: next.fallbackProviderInstanceId as ProviderInstanceId,
              modelId: next.fallbackModelId as ProviderModelId,
            },
          }),
      // Sent only when it changes: a save from elsewhere keeps the stored choice.
      ...(next.restartContinuation === (props.settings.restartContinuation !== false)
        ? {}
        : { restartContinuation: next.restartContinuation }),
    };
    setSaving(true);
    try {
      if (!(await props.onUpdate(command))) {
        setFormError("Text conversation settings were not saved. Review the values and try again.");
      }
    } catch {
      setFormError("Text conversation settings were not saved. Review the values and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      aria-label="Text conversations"
      className="setgroup folderless-settings"
      noValidate
      onSubmit={(event) => {
        // Enter in a text field submits without blurring it, so the commit
        // that blur would have made has to happen here too.
        event.preventDefault();
        void commit({});
      }}
    >
      <div className="setgroup-head">Text conversations</div>
      {props.leading}
      <SettingRow
        label="Default provider and model"
        problem={waitingModelProblem(groups, selectedProviderInstanceId)}
        scope="host"
        focused={props.focusedSetting === "text-default-model"}
        settingId="text-default-model"
      >
        <ComposerModelPicker
          rememberChoice={false}
          menuSide="bottom"
          unselectedLabel="Choose model"
          ariaLabel="Default provider and model for text conversations"
          groups={groups}
          onOpenSettings={props.onOpenProviders}
          onSelect={(selection) => {
            const change = {
              defaultProviderInstanceId: String(selection.providerInstanceId),
              defaultModelId: String(selection.modelId),
            };
            setDraft((current) => ({ ...current, ...change }));
            setFormError(undefined);
            void commit(change);
          }}
          selectedModelId={selectedModelId}
          selectedProviderInstanceId={selectedProviderInstanceId}
          setupVariant="secondary"
        />
      </SettingRow>
      {/* The server already routes a turn to this model when the default
            provider cannot serve it, but nothing in Settings could set it. */}
      <SettingRow
        description="Answers when the default provider cannot."
        label="Fallback model"
        problem={waitingModelProblem(fallbackGroups, fallbackProviderInstanceId)}
        scope="host"
        focused={props.focusedSetting === "text-fallback-model"}
        settingId="text-fallback-model"
      >
        <div className="folderless-settings__fallback">
          <ComposerModelPicker
            rememberChoice={false}
            menuSide="bottom"
            unselectedLabel="None"
            ariaLabel="Fallback provider and model for text conversations"
            groups={fallbackGroups}
            onOpenSettings={props.onOpenProviders}
            onSelect={(selection) => {
              const change = {
                fallbackProviderInstanceId: String(selection.providerInstanceId),
                fallbackModelId: String(selection.modelId),
              };
              setDraft((current) => ({ ...current, ...change }));
              void commit(change);
            }}
            selectedModelId={
              draft.fallbackModelId === "" ? undefined : (draft.fallbackModelId as ProviderModelId)
            }
            selectedProviderInstanceId={fallbackProviderInstanceId}
            setupVariant="secondary"
          />
          {draft.fallbackModelId === "" ? null : (
            <OctantButton
              disabled={busy}
              onClick={() => {
                const change = { fallbackProviderInstanceId: "", fallbackModelId: "" };
                setDraft((current) => ({ ...current, ...change }));
                void commit(change);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              Clear
            </OctantButton>
          )}
        </div>
      </SettingRow>
      <SettingRow
        label="Research by default"
        scope="host"
        focused={props.focusedSetting === "text-research-enabled"}
        settingId="text-research-enabled"
      >
        <OctantSwitch
          checked={draft.defaultResearchEnabled}
          disabled={busy}
          label="Enable research by default"
          onCheckedChange={(defaultResearchEnabled) => {
            setDraft((current) => ({ ...current, defaultResearchEnabled }));
            void commit({ defaultResearchEnabled });
          }}
        />
      </SettingRow>
      <SettingRow
        description="Where research looks things up."
        label="Search used for research"
        more="Provider-native uses the provider's own web search."
        scope="host"
        focused={props.focusedSetting === "text-research-backend"}
        settingId="text-research-backend"
      >
        <OctantSelectField
          aria-label="Search used for research"
          className="settings-view__select window-no-drag"
          disabled={busy}
          onValueChange={(value) => {
            const defaultResearchRouting = value as FolderlessSettings["defaultResearchRouting"];
            setDraft((current) => ({
              ...current,
              defaultResearchRouting,
            }));
            void commit({ defaultResearchRouting });
          }}
          options={[
            { id: "automatic", label: "Automatic" },
            { id: "searxng", label: "Octant web search" },
            { id: "provider-native", label: "Provider-native" },
          ]}
          value={draft.defaultResearchRouting}
        />
      </SettingRow>
      {/* The same field as Your instructions and Orchestration on Instructions:
            the text under its label at the row's width, its count and Save on
            one line beneath. */}
      <div className="octant-instructions-row">
        <SettingRow
          htmlFor={personalityId}
          label="Instructions for text conversations"
          scope="host"
          focused={props.focusedSetting === "text-personality"}
          settingId="text-personality"
        >
          <div className="octant-instructions-field">
            <OctantTextarea
              aria-describedby={`text-personality-description ${personalityCountId}`}
              disabled={busy}
              id={personalityId}
              onChange={(event) => {
                const defaultPersonalityInstructions = event.currentTarget.value;
                setDraft((current) => ({
                  ...current,
                  defaultPersonalityInstructions,
                }));
              }}
              rows={6}
              value={draft.defaultPersonalityInstructions}
            />
            <div className="octant-instructions-field__foot">
              <span className="octant-instructions-field__count" id={personalityCountId}>
                {characterCount.format(draft.defaultPersonalityInstructions.length)} characters
              </span>
              <OctantButton
                disabled={
                  busy ||
                  draft.defaultPersonalityInstructions.trim() === "" ||
                  draft.defaultPersonalityInstructions ===
                    props.settings.defaultPersonalityInstructions
                }
                onClick={() => void commit({})}
                type="button"
                variant="secondary"
              >
                Save
              </OctantButton>
            </div>
          </div>
        </SettingRow>
      </div>
      <SettingRow
        description="Picks up an interrupted reply after a crash, quit or restart."
        more="You can turn it off for one conversation in its own menu."
        label="Continue text conversations after restart"
        scope="mode"
        focused={props.focusedSetting === "text-restart-continuation"}
        settingId="text-restart-continuation"
      >
        <OctantSwitch
          checked={draft.restartContinuation}
          disabled={busy}
          label="Continue text conversations after restart"
          onCheckedChange={(restartContinuation) => {
            setDraft((current) => ({ ...current, restartContinuation }));
            void commit({ restartContinuation });
          }}
        />
      </SettingRow>
      <div aria-live="polite" className="settings-group-message">
        {props.message === undefined ? null : (
          <OctantAlert className="provider-settings__alert" tone="warning">
            {props.message}
          </OctantAlert>
        )}
        {formError === undefined ? null : (
          <OctantAlert className="provider-settings__alert" tone="warning">
            {formError}
          </OctantAlert>
        )}
      </div>
    </form>
  );
}

function draftFrom(settings: FolderlessSettings) {
  return {
    defaultProviderInstanceId:
      settings.defaultProviderInstanceId === undefined
        ? ""
        : String(settings.defaultProviderInstanceId),
    defaultModelId: settings.defaultModelId === undefined ? "" : String(settings.defaultModelId),
    defaultResearchEnabled: settings.defaultResearchEnabled,
    defaultResearchRouting: settings.defaultResearchRouting,
    searxngBaseUrl: settings.searxngBaseUrl ?? "",
    defaultPersonalityInstructions: settings.defaultPersonalityInstructions,
    fallbackProviderInstanceId:
      settings.providerFallback === undefined
        ? ""
        : String(settings.providerFallback.providerInstanceId),
    fallbackModelId:
      settings.providerFallback === undefined ? "" : String(settings.providerFallback.modelId),
    restartContinuation: settings.restartContinuation !== false,
  };
}
