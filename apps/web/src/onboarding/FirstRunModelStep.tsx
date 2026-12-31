import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { useState } from "react";
import { ModelPicker } from "../providers/ModelPicker";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { OctantButton } from "../ui/base/OctantButton";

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

/**
 * Shown only when this mode has a selectable model. Providers stand at the
 * left and the chosen one's models at the right, as in the message box.
 */
export function FirstRunModelStep(props: FirstRunModelStepProps) {
  const [opened, setOpened] = useState<ProviderInstanceId>();
  const chosen =
    props.selectedProviderInstanceId !== undefined && props.selectedModelId !== undefined;
  const shown =
    props.groups.find((group) => group.instance.id === opened) ??
    props.groups.find((group) => group.instance.id === props.selectedProviderInstanceId) ??
    props.groups[0];

  return (
    <div className="first-run__step">
      <div className="first-run__intro">
        <p>{props.intro}</p>
      </div>

      <div className="first-run__models" data-single={props.groups.length < 2 || undefined}>
        {props.groups.length < 2 ? null : (
          <div aria-label="Providers" className="first-run__model-providers" role="group">
            {props.groups.map((group) => {
              const { displayName, driverKind, id } = group.instance;
              return (
                <OctantButton
                  aria-pressed={group === shown}
                  key={String(id)}
                  onClick={() => setOpened(id)}
                  type="button"
                  variant={group === shown ? "secondary" : "ghost"}
                >
                  <ProviderGlyph displayName={displayName} driverKind={driverKind} size={16} />
                  <span>{displayName}</span>
                </OctantButton>
              );
            })}
          </div>
        )}
        {shown === undefined ? null : (
          <ModelPicker
            ariaLabel={props.ariaLabel}
            groups={[shown]}
            key={String(shown.instance.id)}
            onOpenProviderSettings={props.onOpenProviderSettings}
            onSelect={props.onSelect}
            searchPlaceholder="Search models"
            {...(props.selectedModelId === undefined
              ? {}
              : { selectedModelId: props.selectedModelId })}
            {...(props.selectedProviderInstanceId === undefined
              ? {}
              : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
          />
        )}
      </div>

      {chosen ? null : (
        <div className="first-run__notes">
          <p role="note">{props.unsetNote}</p>
        </div>
      )}
    </div>
  );
}
