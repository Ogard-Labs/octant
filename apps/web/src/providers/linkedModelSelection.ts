import type { ModelPickerSelection, PickerGroup } from "@octant/domain";

/**
 * The model a link asked for, matched against the draft's own provider
 * groups. A link names a provider by its kind (as `driverKind` spells it),
 * which holds on another computer where an instance id does not.
 *
 * - `exact`: the provider and model (or the model alone) were found.
 * - `provider-first-model`: the provider is here but not that model; its
 *   first selectable model is used.
 * - `no-provider`: no usable group of that kind.
 * - `no-model`: a model alone that no group offers.
 */
export type LinkedModelMatch =
  | { readonly status: "exact"; readonly selection: ModelPickerSelection }
  | { readonly status: "provider-first-model"; readonly selection: ModelPickerSelection }
  | { readonly status: "no-provider" }
  | { readonly status: "no-model" };

export function matchLinkedModel(
  groups: ReadonlyArray<PickerGroup>,
  provider: string | undefined,
  model: string | undefined,
): LinkedModelMatch | undefined {
  if (provider === undefined && model === undefined) return undefined;
  const candidates =
    provider === undefined
      ? groups
      : groups.filter((group) => String(group.instance.driverKind) === provider);
  if (model !== undefined) {
    const found = firstSelectable(candidates, model);
    if (found !== undefined) return { status: "exact", selection: found };
  }
  if (provider === undefined) return { status: "no-model" };
  const first = firstSelectable(candidates, undefined);
  return first === undefined
    ? { status: "no-provider" }
    : { status: "provider-first-model", selection: first };
}

function firstSelectable(
  groups: ReadonlyArray<PickerGroup>,
  modelId: string | undefined,
): ModelPickerSelection | undefined {
  for (const group of groups) {
    for (const section of group.sections) {
      for (const picker of section.models) {
        if (picker.unavailableReason !== undefined) continue;
        if (modelId !== undefined && String(picker.model.id) !== modelId) continue;
        return { providerInstanceId: group.instance.id, modelId: picker.model.id };
      }
    }
  }
  return undefined;
}
