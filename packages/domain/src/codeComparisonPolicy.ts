import type {
  ProjectProviderPolicy,
  ProviderInstance,
  ProviderInstanceId,
} from "@octant/contracts";
import type { ModelPickerSelection, PickerGroup } from "./modelPickerPolicy";
import { isProviderAllowedByProjectPolicy } from "./projectProviderPolicy";

export const MAX_COMPARISON_MODELS = 4;
export const MAX_COMPARISON_CHECK_LENGTH = 500;

export interface CodeComparisonChoice extends ModelPickerSelection {
  /** A replacement account configuration needs a fresh choice, even under the same ID. */
  readonly providerVersion: ProviderInstance["version"] | undefined;
  readonly label: string;
}

/** Only the Code catalog already visible to this window. No discovery or fallback. */
export function codeComparisonChoices(
  groups: ReadonlyArray<PickerGroup>,
  providerPolicy: ProjectProviderPolicy | undefined,
  limited: ReadonlySet<ProviderInstanceId>,
): ReadonlyArray<CodeComparisonChoice> {
  const choices: CodeComparisonChoice[] = [];
  for (const { instance, readiness, sections, unavailableNote } of groups) {
    if (
      !instance.enabled ||
      readiness !== "ready" ||
      unavailableNote !== undefined ||
      limited.has(instance.id)
    )
      continue;
    for (const section of sections) {
      for (const { model, toolCapable, unavailableReason } of section.models) {
        if (
          !toolCapable ||
          unavailableReason !== undefined ||
          !isProviderAllowedByProjectPolicy({ providerPolicy }, instance, model)
        )
          continue;
        choices.push({
          providerInstanceId: instance.id,
          providerVersion: instance.version,
          modelId: model.id,
          label: `${instance.displayName} — ${model.displayName}`,
        });
      }
    }
  }
  return choices;
}

export type CodeComparisonPreview =
  | { readonly kind: "valid"; readonly count: number; readonly hasCheck: boolean }
  | { readonly kind: "refused"; readonly reason: "count" | "multiline" | "too-long" }
  | {
      readonly kind: "refused";
      readonly reason: "duplicate" | "unavailable" | "stale";
      readonly index: number;
    };

function sameComparisonModel(left: ModelPickerSelection, right: ModelPickerSelection): boolean {
  return left.providerInstanceId === right.providerInstanceId && left.modelId === right.modelId;
}

/** Check the original choices against the current catalog. Never trim a selection to make it fit. */
export function previewCodeComparison(
  selected: ReadonlyArray<CodeComparisonChoice>,
  available: ReadonlyArray<CodeComparisonChoice>,
  check: string,
): CodeComparisonPreview {
  if (/[\r\n\v\f\u0085\u2028\u2029]/u.test(check)) return { kind: "refused", reason: "multiline" };
  // A non-BMP character occupies two UTF-16 code units. Bound the scan before
  // counting code points so a large paste cannot allocate an unbounded array.
  if (
    check.length > 2 * MAX_COMPARISON_CHECK_LENGTH ||
    [...check].length > MAX_COMPARISON_CHECK_LENGTH
  ) {
    return { kind: "refused", reason: "too-long" };
  }
  if (selected.length > MAX_COMPARISON_MODELS) return { kind: "refused", reason: "count" };
  for (const [index, choice] of selected.entries()) {
    if (selected.findIndex((entry) => sameComparisonModel(entry, choice)) !== index) {
      return { kind: "refused", reason: "duplicate", index };
    }
    const current = available.find((entry) => sameComparisonModel(entry, choice));
    if (!current) return { kind: "refused", reason: "unavailable", index };
    if (current.providerVersion !== choice.providerVersion) {
      return { kind: "refused", reason: "stale", index };
    }
  }
  if (selected.length < 2) return { kind: "refused", reason: "count" };
  return { kind: "valid", count: selected.length, hasCheck: check.trim() !== "" };
}
