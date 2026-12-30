import type { NativeHarnessSlot, ProviderReadiness } from "@octant/contracts";
import { nativeHarnessSlotCandidateKey } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { emptyRoleLabel, type ModelRolePresentation } from "./modelRoles";
import { useModelRoleFacts } from "./useModelRoleFacts";
import "./model-roles.css";

/**
 * A role that follows someone else's list, said in words: the main model, what
 * takes over after it, and only the facts that differ from the usual. Held
 * selects and ticked boxes repeated the same form for every role.
 */
export function ModelRoleSummary(props: {
  readonly role: ModelRolePresentation;
  readonly slot: NativeHarnessSlot | undefined;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly readiness?: ReadonlyMap<string, ProviderReadiness>;
  /** Whose list this is ("From Settings"), where the choice beside it does not say so. */
  readonly source?: string;
}) {
  const { nameOf, tagsOf } = useModelRoleFacts(props);
  const candidates = props.slot?.candidates ?? [];
  const facts = [
    props.source,
    candidates.length === 1 ? "no fallback" : undefined,
    props.slot?.askBeforeUsing === true ? "asks before using" : undefined,
    props.slot?.continueOnFallback === false ? "pauses if the model stops" : undefined,
  ].filter((fact) => fact !== undefined);
  const note = facts.join(" · ");
  return (
    <div className="model-role__summary">
      {candidates.length === 0 ? (
        <span className="model-role__summary-model">
          {/* The empty Builder's own label is the picker's, an action; here it is a fact. */}
          {props.role.id === "default" ? "No model chosen" : emptyRoleLabel(props.role.id)}
        </span>
      ) : (
        <ol aria-label={`${props.role.label} models`} className="model-role__summary-models">
          {candidates.map((candidate, index) => (
            <li
              className="model-role__summary-model"
              data-fallback={index > 0 || undefined}
              key={nativeHarnessSlotCandidateKey(candidate)}
            >
              {index === 0 ? null : <span>then </span>}
              <span>{nameOf(candidate)}</span>
              {candidate.reasoning === undefined ? null : (
                <span className="model-role__summary-fact"> · {candidate.reasoning}</span>
              )}
              {tagsOf(candidate)
                .filter((tag) => tag.key !== "images")
                .map((tag) => (
                  <span className="model-role__summary-problem" key={tag.key}>
                    {tag.text}
                  </span>
                ))}
            </li>
          ))}
        </ol>
      )}
      {note === "" ? null : (
        <span className="model-role__source">
          {note.slice(0, 1).toUpperCase()}
          {note.slice(1)}
        </span>
      )}
    </div>
  );
}
