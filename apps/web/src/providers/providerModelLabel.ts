import type { PickerGroup } from "@octant/domain";
import { readableModelId } from "@octant/domain/readable-model-id";

export { readableModelId };

/** Check both the original label and the words formed by splitting an id. */
export function displayModelName(id: string, label: (text: string) => string): string {
  return label(readableModelId(label(id)));
}

/**
 * What a model is called wherever a person meets it: the name its provider
 * gives it, and for a model nobody named (or one that carries its own id as
 * its name) that id as words. One rule, so the line under a reply and the
 * composer never call one model two things.
 */
export function modelName(id: unknown, displayName: string | undefined): string {
  return displayName === undefined || displayName === String(id)
    ? readableModelId(String(id))
    : displayName;
}

/**
 * The model behind a provider's default entry, for the composer's button:
 * "Default (Opus 5.5)" is "Opus 5.5". The level's own button beside it says
 * "Default" too, and the pair read as one word said twice. The list still
 * names the entry in full, since there it is a choice of its own.
 */
export function resolvedModelName(name: string): string {
  return /^Default \((.+)\)$/.exec(name)?.[1] ?? name;
}

/**
 * "Provider — Model" as the picker names them, falling back to the provider's
 * raw id when the picker has never described the pair. Shared by every
 * transcript header so a turn is attributed the same way in Chat, Work, and
 * Code.
 */
export function providerModelLabel(
  groups: ReadonlyArray<PickerGroup>,
  turn: { readonly providerInstanceId: unknown; readonly modelId: unknown },
): string {
  const group = groups.find(
    (candidate) => String(candidate.instance.id) === String(turn.providerInstanceId),
  );
  const providerLabel = group?.instance.displayName ?? String(turn.providerInstanceId);
  return `${providerLabel} — ${modelDisplayName(groups, turn)}`;
}

/** The model alone, for a divider that must not read as a provider change. */
export function modelDisplayName(
  groups: ReadonlyArray<PickerGroup>,
  turn: { readonly providerInstanceId: unknown; readonly modelId: unknown },
): string {
  const model = groups
    .find((candidate) => String(candidate.instance.id) === String(turn.providerInstanceId))
    ?.sections.flatMap((section) => section.models)
    .find((candidate) => String(candidate.model.id) === String(turn.modelId));
  return modelName(turn.modelId, model?.model.displayName);
}
