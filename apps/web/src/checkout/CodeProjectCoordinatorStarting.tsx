import type { CoordinatorStartingChoice, ProjectId } from "@octant/contracts";
import { useState, type ReactNode } from "react";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantSelectField, type OctantSelectOption } from "../ui/base/OctantSelect";
import { Info } from "../ui/icons";
import { ChooseBuilderFirst, type ProjectRolesClient } from "./ChooseBuilderFirst";
import { COORDINATOR_STARTING_OPTIONS } from "./CheckoutSettingsView";
import type { CheckoutThreadController } from "./useCheckoutThreadController";

const STARTING_RULE =
  "How coordinators start workers in this Project. The one that surveys the board always needs your approval.";

const REVIEW_RULE =
  "With On, a Reviewer on another provider checks a worker's changes once the worker finishes. This runs only where workers start without asking, and only when Model roles has a Builder and a model on another provider to use.";

type ProjectStartingChoice = CoordinatorStartingChoice | "use-settings";
type ProjectReviewChoice = "use-settings" | "on" | "off";
type ProjectChoice = "starting" | "review";

/** The overrides with this Project's entry set, or taken out where Settings applies again. */
function projectOverrides<Value>(
  overrides: Readonly<Record<string, Value>>,
  projectId: ProjectId,
  value: Value | undefined,
): Readonly<Record<string, Value>> {
  const others = Object.fromEntries(
    Object.entries(overrides).filter(([id]) => id !== String(projectId)),
  );
  return value === undefined ? others : { ...others, [projectId]: value };
}

/**
 * A checkout Project's own Starting workers and Automatic worker review choices,
 * beside its board survey (docs/design/coordinator-threads.md#the-start-setting).
 * Use Settings removes the Project's entry, so the Settings choice applies
 * again; any other value wins over Settings. The whole override map is sent
 * because the host replaces the stored one with what it receives.
 */
export function CodeProjectCoordinatorStarting(props: {
  readonly controller: Pick<CheckoutThreadController, "bootstrap" | "status" | "updateSettings">;
  readonly projectId: ProjectId;
  /** Under the Project page's Coordinator and workers row, a level 4. */
  readonly headingLevel?: 4;
  /** Opens Model roles in Settings, for a review that waits on a Builder. */
  readonly onOpenModelRoles?: (() => void) | undefined;
  /** Reads whether the Project has a Builder of its own, which starts the review too. */
  readonly projectRolesClient?: ProjectRolesClient | undefined;
}) {
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<ProjectChoice>();
  const settings = props.controller.bootstrap?.settings;
  if (settings === undefined) return null;
  const starting: ProjectStartingChoice =
    settings.coordinatorStartingByProject?.[props.projectId] ?? "use-settings";
  const settingsStarting =
    COORDINATOR_STARTING_OPTIONS.find(
      (option) => option.id === (settings.coordinatorStarting ?? "start-without-asking"),
    )?.label ?? "Start without asking";
  const storedReview = settings.coordinatorAutoReviewByProject?.[props.projectId];
  const review: ProjectReviewChoice =
    storedReview === undefined ? "use-settings" : storedReview ? "on" : "off";

  async function save(
    choice: ProjectChoice,
    change: Pick<
      Parameters<CheckoutThreadController["updateSettings"]>[0],
      "coordinatorStartingByProject" | "coordinatorAutoReviewByProject"
    >,
  ) {
    if (settings === undefined) return;
    setSaving(true);
    setRefused(undefined);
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
        ...change,
      });
    } catch {
      saved = false;
    }
    setSaving(false);
    setRefused(saved ? undefined : choice);
  }

  const shared = {
    disabled: saving || props.controller.status !== "ready",
    headingLevel: props.headingLevel,
  };
  return (
    <>
      <ProjectChoiceSection<ProjectStartingChoice>
        {...shared}
        help="The coordinator that surveys the board always needs your approval."
        label="Starting workers"
        onChoose={(next) =>
          void save("starting", {
            coordinatorStartingByProject: projectOverrides(
              settings.coordinatorStartingByProject ?? {},
              props.projectId,
              next === "use-settings" ? undefined : next,
            ),
          })
        }
        options={[
          { id: "use-settings", label: `Use Settings (${settingsStarting})` },
          ...COORDINATOR_STARTING_OPTIONS,
        ]}
        refused={refused === "starting"}
        rule={STARTING_RULE}
        value={starting}
      />
      <ProjectChoiceSection<ProjectReviewChoice>
        {...shared}
        help="Runs only where workers start without asking, and only with a Builder in Model roles."
        label="Automatic worker review"
        beside={
          <ChooseBuilderFirst
            key={String(props.projectId)}
            onOpenModelRoles={props.onOpenModelRoles}
            {...(props.projectRolesClient === undefined
              ? {}
              : { project: { client: props.projectRolesClient, projectId: props.projectId } })}
          />
        }
        onChoose={(next) =>
          void save("review", {
            coordinatorAutoReviewByProject: projectOverrides(
              settings.coordinatorAutoReviewByProject ?? {},
              props.projectId,
              next === "use-settings" ? undefined : next === "on",
            ),
          })
        }
        options={[
          {
            id: "use-settings",
            label: `Use Settings (${settings.coordinatorAutoReview === true ? "On" : "Off"})`,
          },
          { id: "on", label: "On" },
          { id: "off", label: "Off" },
        ]}
        refused={refused === "review"}
        rule={REVIEW_RULE}
        value={review}
      />
    </>
  );
}

/** One of the Project's choices: its name, one line of help and the select. */
function ProjectChoiceSection<Value extends string>(props: {
  readonly disabled: boolean;
  readonly headingLevel: 4 | undefined;
  readonly help?: string;
  readonly label: string;
  /** What the choice waits on, beside its select. */
  readonly beside?: ReactNode;
  readonly onChoose: (next: Value) => void;
  readonly options: ReadonlyArray<OctantSelectOption & { readonly id: Value }>;
  readonly refused: boolean;
  readonly rule: string;
  readonly value: Value;
}) {
  const Heading = props.headingLevel === 4 ? "h4" : "h2";
  return (
    <section aria-label={props.label} className="code-project-planner">
      <header className="code-project-overview__section-header">
        <div className="setrow-head">
          <Heading className="setrow-label">{props.label}</Heading>
          {"\u00a0"}
          <OctantCollapsible
            chevron="none"
            className="setrow-more"
            summary={<Info aria-hidden="true" size={16} />}
            summaryClassName="setrow-more__summary"
            summaryProps={{ "aria-label": `More about ${props.label}` }}
          >
            <div className="setrow-more__body">{props.rule}</div>
          </OctantCollapsible>
        </div>
      </header>
      {props.refused ? <OctantFieldError>This choice could not be saved.</OctantFieldError> : null}
      {props.help === undefined || props.refused ? null : (
        <p className="oct-row-detail code-project-planner__help">{props.help}</p>
      )}
      <div className="code-project-planner__controls">
        <OctantSelectField
          aria-label={`${props.label} in this Project`}
          disabled={props.disabled}
          onValueChange={(next) => {
            const option = props.options.find((candidate) => candidate.id === next);
            if (option !== undefined && option.id !== props.value) props.onChoose(option.id);
          }}
          options={props.options}
          value={props.value}
        />
        {props.beside}
      </div>
    </section>
  );
}
