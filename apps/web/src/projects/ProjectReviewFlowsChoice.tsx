import { useId, useState } from "react";
import { OctantSelectField } from "../ui/base/OctantSelect";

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
 * A Code Project's own Review flows choice, under Models on its page and drawn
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
          <span className="model-role__name" id={headingId}>
            Review flows
          </span>
          {/* A refusal takes the help line's place, so the row never grows. */}
          <span aria-live="polite" className="oct-meta">
            {refused
              ? "This choice could not be saved."
              : "Off sends this Project's threads no review flows."}
          </span>
          <span className="model-role__head-action">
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
          </span>
        </div>
      </div>
    </div>
  );
}
