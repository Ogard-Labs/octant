import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type {
  FolderlessThreadCommand,
  FolderlessSettings,
} from "@octant/contracts/folderless-threads";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { UNSENT_TEXT_INSTRUCTIONS } from "@octant/domain/folderless-thread-policy";

type UpdateFolderlessSettingsCommand = Extract<
  FolderlessThreadCommand,
  { kind: typeof THREAD_COMMAND.text.updateSettings }
>;

/**
 * The command that changes only the default model, carrying every other Chat
 * setting through unchanged.
 *
 * The update command replaces the whole settings record, so anything omitted
 * here would be silently reset. Building it in one place is what keeps a model
 * choice from clearing a research endpoint or fallback route the user
 * configured elsewhere.
 */
export function folderlessDefaultModelCommand(
  settings: FolderlessSettings,
  selection: ModelPickerSelection,
): UpdateFolderlessSettingsCommand {
  return {
    ...unchangedSettingsCommand(settings),
    defaultProviderInstanceId: selection.providerInstanceId,
    defaultModelId: selection.modelId,
  };
}

/** The command that removes the instructions once saved for text threads, which none is sent. */
export function removeTextInstructionsCommand(
  settings: FolderlessSettings,
): UpdateFolderlessSettingsCommand {
  return {
    ...unchangedSettingsCommand(settings),
    defaultPersonalityInstructions: UNSENT_TEXT_INSTRUCTIONS,
  };
}

function unchangedSettingsCommand(settings: FolderlessSettings): UpdateFolderlessSettingsCommand {
  return {
    kind: THREAD_COMMAND.text.updateSettings,
    expectedVersion: settings.version,
    ...(settings.defaultProviderInstanceId === undefined
      ? {}
      : { defaultProviderInstanceId: settings.defaultProviderInstanceId }),
    ...(settings.defaultModelId === undefined ? {} : { defaultModelId: settings.defaultModelId }),
    defaultResearchEnabled: settings.defaultResearchEnabled,
    defaultResearchRouting: settings.defaultResearchRouting,
    defaultPersonalityInstructions: settings.defaultPersonalityInstructions,
    ...(settings.searxngBaseUrl === undefined ? {} : { searxngBaseUrl: settings.searxngBaseUrl }),
    ...(settings.providerFallback === undefined
      ? {}
      : { providerFallback: settings.providerFallback }),
  };
}

/**
 * Resolves a fresh Chat profile from the already eligible provider picker pool.
 * Explicit defaults always win; provider discovery and enablement remain the
 * boundary that decides which groups can appear here.
 */
export function autoConfigureFolderlessDefaults(
  settings: FolderlessSettings,
  groups: ReadonlyArray<PickerGroup>,
): UpdateFolderlessSettingsCommand | undefined {
  if (settings.defaultProviderInstanceId !== undefined && settings.defaultModelId !== undefined) {
    return undefined;
  }
  for (const group of groups) {
    const model = group.sections.flatMap((section) => section.models)[0]?.model;
    if (model === undefined) continue;
    return folderlessDefaultModelCommand(settings, {
      providerInstanceId: group.instance.id,
      modelId: model.id,
    });
  }
  return undefined;
}
