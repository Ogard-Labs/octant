import type { NativeHarnessRoutingConfiguration } from "@octant/contracts";
import type { ReviewFlowStage } from "@octant/contracts/review-flows";
import { findPickerModel, type PickerGroup } from "@octant/domain";
import { modelRoleNamesFor } from "@octant/domain/model-role-names";
import { emptyRoleLabel } from "../harness/modelRoles";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { readableModelId } from "../providers/providerModelLabel";
import { OctantButton } from "../ui/base/OctantButton";

/** The words a box and a select show for a stage whose role is no longer among the roles. */
export const ROLE_GONE_LABEL = "Choose a role";
export const LEAD_THREAD_BOX_LABEL = "By the lead thread";

/** What does a stage, as its box says it under the stage's name. */
export type StageRunner =
  | { readonly kind: "lead" }
  /** The stage names a role that was removed. */
  | { readonly kind: "gone" }
  /** The role has no model of its own; `text` is what its chooser says in Model roles. */
  | { readonly kind: "empty"; readonly role: string; readonly text: string }
  | {
      readonly kind: "model";
      readonly role: string;
      readonly model: string;
      readonly reasoning: string | undefined;
      readonly provider: { readonly driverKind: string; readonly displayName: string } | undefined;
    };

export function stageRunner(
  stage: ReviewFlowStage,
  configuration: Pick<NativeHarnessRoutingConfiguration, "slots">,
  groups: ReadonlyArray<PickerGroup>,
): StageRunner {
  if (stage.kind === "lead-check") return { kind: "lead" };
  const id = String(stage.modelRole);
  const role = modelRoleNamesFor(configuration)(id);
  if (role === undefined) return { kind: "gone" };
  const main = configuration.slots.find((slot) => String(slot.id) === id)?.candidates[0];
  if (main === undefined) return { kind: "empty", role, text: emptyRoleLabel(id) };
  const picker = findPickerModel(groups, {
    providerInstanceId: main.providerInstanceId,
    modelId: main.modelId,
  });
  const group = groups.find(
    (entry) => String(entry.instance.id) === String(main.providerInstanceId),
  );
  return {
    kind: "model",
    role,
    model: readableModelId(picker?.model.displayName ?? String(main.modelId)),
    reasoning: main.reasoning,
    provider:
      group === undefined
        ? undefined
        : { driverKind: group.instance.driverKind, displayName: group.instance.displayName },
  };
}

export function stageName(stage: ReviewFlowStage): string {
  return stage.kind === "build" ? "Build" : stage.name;
}

/** What a screen reader hears for a box: the stage, then the role and model the box draws. */
function spokenRunner(runner: StageRunner): string {
  if (runner.kind === "lead") return LEAD_THREAD_BOX_LABEL;
  if (runner.kind === "gone") return ROLE_GONE_LABEL;
  if (runner.kind === "empty") return `${runner.role}, ${runner.text}`;
  return [runner.role, runner.model, runner.reasoning].filter(Boolean).join(", ");
}

/**
 * One stage of a review flow as a box in its strip: the stage's name and,
 * under it, what does it. The box is a button that opens the stage under the
 * strip.
 */
export function ReviewFlowStageBox(props: {
  readonly stage: ReviewFlowStage;
  readonly configuration: Pick<NativeHarnessRoutingConfiguration, "slots">;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly selected: boolean;
  /** The id of the opened stage this box controls. */
  readonly controls: string;
  /** Finds this box again when its stage closes and focus returns to it. */
  readonly placeKey: string;
  readonly onPress: () => void;
}) {
  const runner = stageRunner(props.stage, props.configuration, props.groups);
  const name = stageName(props.stage);
  return (
    <OctantButton
      aria-controls={props.selected ? props.controls : undefined}
      aria-expanded={props.selected}
      aria-label={`${name}: ${spokenRunner(runner)}`}
      className="review-stage"
      data-by={runner.kind}
      data-kind={props.stage.kind}
      data-selected={props.selected ? "true" : "false"}
      data-stage={props.placeKey}
      onClick={props.onPress}
      variant="bare"
    >
      <span className="review-stage__name">{name}</span>
      <span className="review-stage__by">
        {runner.kind === "model" ? (
          <>
            {runner.provider === undefined ? null : (
              <ProviderGlyph
                displayName={runner.provider.displayName}
                driverKind={runner.provider.driverKind}
                size={12}
              />
            )}
            <span className="review-stage__model">{runner.model}</span>
            {runner.reasoning === undefined ? null : (
              <span className="review-stage__level">{runner.reasoning}</span>
            )}
          </>
        ) : (
          <span className="review-stage__model">
            {runner.kind === "lead"
              ? LEAD_THREAD_BOX_LABEL
              : runner.kind === "gone"
                ? ROLE_GONE_LABEL
                : runner.text}
          </span>
        )}
      </span>
    </OctantButton>
  );
}
