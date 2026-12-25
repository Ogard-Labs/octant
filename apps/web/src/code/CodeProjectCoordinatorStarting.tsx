import type { CoordinatorStartingChoice, ProjectId } from "@octant/contracts";
import { useState } from "react";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { COORDINATOR_STARTING_OPTIONS } from "./CodeSettingsView";
import type { CodeController } from "./useCodeController";

const STARTING_RULE =
  "How coordinators start workers in this Project. A coordinator designated to survey the board always needs your approval.";

type ProjectStartingChoice = CoordinatorStartingChoice | "use-settings";

/**
 * A Code Project's own Starting workers choice, beside its board survey
 * (docs/design/coordinator-threads.md#the-start-setting). Use Settings removes
 * the Project's entry, so the Settings choice applies again; any other value
 * wins over Settings. The whole override map is sent because the host replaces
 * the stored one with what it receives.
 */
export function CodeProjectCoordinatorStarting(props: {
  readonly controller: Pick<CodeController, "bootstrap" | "status" | "updateSettings">;
  readonly projectId: ProjectId;
  /** Under the Project page's Coordinator and workers row, a level 4. */
  readonly headingLevel?: 4;
}) {
  const Heading = props.headingLevel === 4 ? "h4" : "h2";
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState(false);
  const settings = props.controller.bootstrap?.settings;
  if (settings === undefined) return null;
  const overrides = settings.coordinatorStartingByProject ?? {};
  const stored = overrides[props.projectId];
  const value: ProjectStartingChoice = stored ?? "use-settings";
  const settingsLabel =
    COORDINATOR_STARTING_OPTIONS.find(
      (option) => option.id === (settings.coordinatorStarting ?? "start-without-asking"),
    )?.label ?? "Start without asking";
  const autoReviewOverrides = settings.coordinatorAutoReviewByProject ?? {};
  const storedAutoReview = autoReviewOverrides[props.projectId];
  const autoReviewValue: "use-settings" | "on" | "off" =
    storedAutoReview === undefined ? "use-settings" : storedAutoReview ? "on" : "off";
  const autoReviewSettingsLabel = settings.coordinatorAutoReview === true ? "On" : "Off";

  async function chooseAutoReview(next: "use-settings" | "on" | "off") {
    if (settings === undefined || next === autoReviewValue) return;
    const others = Object.fromEntries(
      Object.entries(autoReviewOverrides).filter(
        ([projectId]) => projectId !== String(props.projectId),
      ),
    );
    setSaving(true);
    setRefused(false);
    let saved = false;
    try {
      saved = await props.controller.updateSettings({
        defaultExecutionPolicy: settings.defaultExecutionPolicy,
        defaultPermissionPersistence: settings.defaultPermissionPersistence,
        ...(settings.externalEditor === undefined
          ? {}
          : { externalEditor: settings.externalEditor }),
        coordinatorAutoReviewByProject:
          next === "use-settings" ? others : { ...others, [props.projectId]: next === "on" },
      });
    } catch {
      saved = false;
    }
    setSaving(false);
    setRefused(!saved);
  }

  async function choose(next: ProjectStartingChoice) {
    if (settings === undefined || next === value) return;
    const others = Object.fromEntries(
      Object.entries(overrides).filter(([projectId]) => projectId !== String(props.projectId)),
    );
    setSaving(true);
    setRefused(false);
    let saved = false;
    try {
      saved = await props.controller.updateSettings({
        defaultExecutionPolicy: settings.defaultExecutionPolicy,
        defaultPermissionPersistence: settings.defaultPermissionPersistence,
        // The host replaces the external editor with whatever a settings
        // update carries, so leaving it out would erase the person's editor.
        ...(settings.externalEditor === undefined
          ? {}
          : { externalEditor: settings.externalEditor }),
        coordinatorStartingByProject:
          next === "use-settings" ? others : { ...others, [props.projectId]: next },
      });
    } catch {
      saved = false;
    }
    setSaving(false);
    setRefused(!saved);
  }

  return (
    <section aria-label="Starting workers" className="code-project-planner">
      <header className="code-project-overview__section-header">
        <Heading>Starting workers</Heading>
      </header>
      {/* A refusal takes the help line's place, so the card never grows; a
          blank line kept for it sat under the select as a gap. */}
      <p
        aria-live="polite"
        className="oct-row-detail code-project-planner__help"
        data-refused={refused ? "true" : undefined}
        title={STARTING_RULE}
      >
        {refused ? (
          "This choice could not be saved."
        ) : (
          <>
            Choose whether coordinators ask before starting workers.
            <span className="sr-only"> {STARTING_RULE}</span>
          </>
        )}
      </p>
      <div className="code-project-planner__controls">
        <OctantSelectField
          aria-label="Starting workers in this Project"
          disabled={saving || props.controller.status !== "ready"}
          onValueChange={(next) => {
            if (next === "use-settings") {
              void choose(next);
              return;
            }
            const option = COORDINATOR_STARTING_OPTIONS.find((candidate) => candidate.id === next);
            if (option !== undefined) void choose(option.id);
          }}
          options={[
            { id: "use-settings", label: `Use Settings (${settingsLabel})` },
            ...COORDINATOR_STARTING_OPTIONS,
          ]}
          value={value}
        />
        <OctantSelectField
          aria-label="Automatic worker review in this Project"
          disabled={saving || props.controller.status !== "ready"}
          onValueChange={(next) => {
            if (next === "use-settings" || next === "on" || next === "off") {
              void chooseAutoReview(next);
            }
          }}
          options={[
            { id: "use-settings", label: `Auto-review: Use Settings (${autoReviewSettingsLabel})` },
            { id: "on", label: "Auto-review: On (cross-provider Reviewer)" },
            { id: "off", label: "Auto-review: Off" },
          ]}
          value={autoReviewValue}
        />
      </div>
    </section>
  );
}
