import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { ModelPicker } from "../providers/ModelPicker";

export interface FirstRunModelStepProps {
  readonly ariaLabel: string;
  readonly intro: string;
  /** What is true when nothing is chosen. Said plainly, never as an error. */
  readonly unsetNote: string;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly selectedProviderInstanceId?: ProviderInstanceId | undefined;
  readonly selectedModelId?: ProviderModelId | undefined;
  readonly onSelect: (selection: ModelPickerSelection) => void;
  readonly onOpenProviderSettings: () => void;
}

/** Shown only when this mode has a selectable model. */
export function FirstRunModelStep(props: FirstRunModelStepProps) {
  const chosen =
    props.selectedProviderInstanceId !== undefined && props.selectedModelId !== undefined;

  return (
    <div className="first-run__step">
      <p className="first-run__intro">{props.intro}</p>

      <ModelPicker
        ariaLabel={props.ariaLabel}
        groups={props.groups}
        onSelect={props.onSelect}
        onOpenProviderSettings={props.onOpenProviderSettings}
        {...(props.selectedModelId === undefined ? {} : { selectedModelId: props.selectedModelId })}
        {...(props.selectedProviderInstanceId === undefined
          ? {}
          : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
      />

      {chosen ? null : (
        <p className="first-run__caveat" role="note">
          {props.unsetNote}
        </p>
      )}
    </div>
  );
}
