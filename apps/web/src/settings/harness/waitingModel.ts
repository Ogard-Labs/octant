import type { ProviderInstanceId } from "@octant/contracts/providers";
import { chosenModelWaits, type PickerGroup } from "@octant/domain";

/**
 * What a row that keeps a default model says while Octant Harness is off and
 * the model is one it runs: the button still names the model, and nothing else
 * in the row would tell that it isn't used. `groups` are the picker's own, built
 * with the choice.
 */
export function waitingModelProblem(
  groups: ReadonlyArray<PickerGroup>,
  providerInstanceId: ProviderInstanceId | undefined,
): string | undefined {
  return chosenModelWaits(groups, providerInstanceId)
    ? "Octant Harness is off, so this model waits."
    : undefined;
}
