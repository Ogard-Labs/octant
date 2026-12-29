import { useId, useState } from "react";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantSelectField } from "../ui/base/OctantSelect";
import "../harness/model-roles.css";

const USE_SETTINGS = "settings";
const OFF = "off";

export interface ProjectReviewFlowsChoiceProps {
  /** The Project's choice is Off. Otherwise it uses Settings. */
  readonly off: boolean;
  /** Saves the choice and answers whether the host accepted it. */
  readonly onChange: (off: boolean) => Promise<boolean>;
  readonly disabled?: boolean;
}

/**
 * A checkout Project's own Review flows choice, under Models on its page and drawn
 * as the roles above it are: the name, what it does, and the choice. Off sends
 * no review flows to any thread of the Project and keeps a coordinator there
 * from naming one. Model roles are not affected.
 */
export function ProjectReviewFlowsChoice(props: ProjectReviewFlowsChoiceProps) {
  const headingId = useId();
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState(false);

  async function choose(off: boolean) {
    if (off === props.off) return;
    setSaving(true);
    setRefused(false);
    let saved = false;
    try {
      saved = await props.onChange(off);
    } catch {
      saved = false;
    }
    setSaving(false);
    setRefused(!saved);
  }

  return (
    <div className="project-model-roles__role">
      <div aria-labelledby={headingId} className="model-role" role="group">
        <div className="model-role__head">
          <div className="model-role__words">
            <span className="model-role__name" id={headingId}>
              Review flows
            </span>
            <span className="model-role__meaning">
              Settings says which threads use review flows. Choose Off to leave this Project out.
            </span>
          </div>
          <div className="model-role__head-action">
            <OctantSelectField
              aria-label="Review flows for this Project"
              className="project-model-roles__choice"
              disabled={props.disabled === true || saving}
              onValueChange={(value) => {
                void choose(value === OFF);
              }}
              options={[
                { id: USE_SETTINGS, label: "Use Settings" },
                { id: OFF, label: "Off" },
              ]}
              value={props.off ? OFF : USE_SETTINGS}
            />
          </div>
        </div>
        {refused ? <OctantFieldError>This choice could not be saved.</OctantFieldError> : null}
      </div>
    </div>
  );
}
