import { type ReactNode, type Ref } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { ModelRoleModels, type ModelRoleModelsProps } from "./ModelRoleModels";
import { ModelRoleSummary } from "./ModelRoleSummary";

export interface ModelRoleEditorProps extends Omit<
  ModelRoleModelsProps,
  "headingId" | "noFallbackNote" | "choices"
> {
  /** Sits at the trailing edge of the role's head: a Project's Use Settings choice. */
  readonly headAction?: ReactNode;
  /** Whose list a read-only role shows, said beside its models. */
  readonly source?: string;
  /** Previews a suggestion for this role only; absent hides the button. */
  readonly onSuggest?: () => void;
  /**
   * Settings draws the roles as one table: set, the role is a table row of
   * Role, Model and where the choice came from, and the row is where a deep
   * link lands.
   */
  readonly row?: {
    readonly ref?: Ref<HTMLTableRowElement>;
    readonly settingId?: string;
    readonly focused?: boolean;
  };
}

/**
 * One role: its main model, the fallbacks behind it, and the two choices that
 * ride with the role. Used for Settings and for a Project or a coordinator that
 * chose its own. A role that follows another list is one line of words.
 */
export function ModelRoleEditor(props: ModelRoleEditorProps) {
  const { role, slot, headAction, source: from, onSuggest, row, ...list } = props;
  const candidates = slot?.candidates ?? [];
  const readOnly = props.readOnly === true;
  const busy = props.disabled === true;
  const headingId = `model-role-${role.id}`;
  const models = <ModelRoleModels {...list} headingId={headingId} role={role} slot={slot} />;
  if (row !== undefined) {
    const fallbacks = candidates.length - 1;
    // Where the choice came from, quietly. An empty role's chooser already
    // reads "Same as Builder" or "Off", so the note says nothing more there:
    // saying it twice in one row read as two facts (review, 2026-12-18).
    const source =
      candidates.length > 0
        ? `Chosen here · ${fallbacks === 0 ? "no fallback" : `${fallbacks} ${fallbacks === 1 ? "fallback" : "fallbacks"}`}`
        : role.id === "default"
          ? "Not chosen yet"
          : undefined;
    return (
      <tr
        className="model-role-row"
        data-chosen={candidates.length > 0 ? "true" : undefined}
        data-focused={row.focused === true ? "true" : "false"}
        data-setting-id={row.settingId}
        ref={row.ref}
      >
        <th scope="row">
          <span className="model-role__name" id={headingId}>
            {role.label}
          </span>
          <span className="model-role__meaning">{role.meaning}</span>
        </th>
        <td>
          <div aria-labelledby={headingId} className="model-role" role="group">
            {models}
          </div>
          {source === undefined ? null : <p className="model-role__source">{source}</p>}
        </td>
      </tr>
    );
  }
  return (
    <div aria-labelledby={headingId} className="model-role" role="group">
      <div className="model-role__head">
        <div className="model-role__words">
          <span className="model-role__name" id={headingId}>
            {role.label}
          </span>
          <span className="model-role__meaning">{role.meaning}</span>
        </div>
        {readOnly ? (
          <ModelRoleSummary
            groups={props.groups}
            {...(props.readiness === undefined ? {} : { readiness: props.readiness })}
            role={role}
            slot={slot}
            {...(from === undefined ? {} : { source: from })}
          />
        ) : null}
        <div className="model-role__head-action">
          {onSuggest === undefined || readOnly ? null : (
            <OctantButton
              aria-label={`Suggest a model for ${role.label}`}
              disabled={busy}
              onClick={onSuggest}
              size="sm"
              variant="ghost"
            >
              Suggest
            </OctantButton>
          )}
          {headAction}
        </div>
      </div>
      {readOnly ? null : models}
    </div>
  );
}
