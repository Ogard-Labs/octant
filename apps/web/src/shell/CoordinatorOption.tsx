import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type {
  CoordinatorBounds,
  CoordinatorPlaces,
  CoordinatorWorkerLevel,
} from "@octant/contracts";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import {
  effectiveWorkerRoleSlot,
  WORKER_ROLE_NAMES,
  WORKER_ROLE_ORDER,
  workerRolesConfigured,
  type PickerGroup,
  type WorkerRoles,
} from "@octant/domain";
import { Suspense, useEffect, useState } from "react";
import {
  COORDINATOR_BOUND_FIELDS,
  COORDINATOR_WORKER_LEVELS,
} from "../projects/coordinatorChoices";
import {
  coordinatorPlaceRows,
  NO_PLACES,
  placesFrom,
  placesSentence,
  samePlaces,
} from "../projects/coordinatorPlaces";
import { modelDisplayName } from "../providers/providerModelLabel";
import { OctantButton } from "../ui/base/OctantButton";
import { Network } from "../ui/icons";
import { CoordinatorBoundsDialog, CoordinatorPlacesDialog } from "./deferredSurfaces";
import { DockModuleBoundary } from "./DockModuleBoundary";

/** What the thread will be, under the page's question while the option is on. */
export const COORDINATOR_NOTE = "One thread plans the work and hands it to workers.";
/** What the prompt asks for then. */
export const COORDINATOR_PLACEHOLDER = "What should the workers get done?";

/**
 * What a person may set while creating a coordinator: the level fixed for
 * its workers, which the host accepts only while the thread is made a
 * coordinator, its wake, round and start bounds, and where the workers may
 * start beside the home Project.
 */
export interface CoordinatorDraftChoices {
  readonly workerLevel?: CoordinatorWorkerLevel;
  readonly bounds?: CoordinatorBounds;
  /** As the person ticked them. `placesFrom` keeps what fits the draft's Project. */
  readonly places?: CoordinatorPlaces;
}

/**
 * The line under the page's question: what a coordinator is, or where its
 * workers may start once that is more than the home Project.
 */
export function coordinatorNote(
  coordinator: CoordinatorDraft,
  projects: ReadonlyArray<ProjectSummary>,
): string {
  const places = placesFrom(coordinator.projectId, coordinator.choices?.places ?? NO_PLACES);
  return samePlaces(places, NO_PLACES)
    ? COORDINATOR_NOTE
    : placesSentence(
        coordinatorPlaceRows({ home: coordinator.projectId, projects, places }),
        places,
      );
}

/** A draft whose thread becomes a coordinator: its Project and the way back to an ordinary thread. */
export interface CoordinatorDraft {
  readonly projectId: ProjectId;
  readonly onCancel: () => void;
  readonly choices?: CoordinatorDraftChoices;
  readonly modelRouting?: CoordinatorModelRouting;
  readonly onChoicesChange?: (choices: CoordinatorDraftChoices) => void;
}

interface CoordinatorModelRouting {
  readonly client: Pick<NativeHarnessClient, "routing" | "projectRoutingState">;
  readonly settingsOpen: boolean;
  readonly onOpenSettings: () => void;
  readonly onOpenProject: (project: ProjectSummary) => void;
}

/**
 * Whether the thread about to start is a coordinator, as one option beside the
 * access level (docs/design/coordinator-threads.md). It is a choice about a
 * new thread and not a page of its own, so turning it on or off keeps the
 * words, the model and the place. On, it stands in the accent. Projects &
 * folders before it says where its workers may start, and Limits what they may
 * do and which models they run on.
 */
export function CoordinatorOption(props: {
  /** The draft's coordinator while the option is on. */
  readonly coordinator: CoordinatorDraft | undefined;
  readonly onStart: () => void;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly project: ProjectSummary;
  /** Every Project of this computer. */
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly disabled: boolean;
}) {
  const { coordinator } = props;
  return (
    <>
      {coordinator?.onChoicesChange === undefined ? null : (
        <>
          <CoordinatorPlacesOption
            choices={coordinator.choices ?? {}}
            disabled={props.disabled}
            onChoicesChange={coordinator.onChoicesChange}
            project={props.project}
            projects={props.projects}
          />
          <CoordinatorLimits
            choices={coordinator.choices ?? {}}
            disabled={props.disabled}
            groups={props.groups}
            modelRouting={coordinator.modelRouting}
            onChoicesChange={coordinator.onChoicesChange}
            project={props.project}
          />
        </>
      )}
      <OctantButton
        aria-pressed={coordinator !== undefined}
        className="composer-option"
        disabled={props.disabled}
        onClick={() => (coordinator === undefined ? props.onStart() : coordinator.onCancel())}
        size="sm"
        title={coordinator === undefined ? COORDINATOR_NOTE : "Start an ordinary thread instead"}
        type="button"
        variant="ghost"
      >
        <Network aria-hidden="true" size={16} />
        <span>Coordinator</span>
      </OctantButton>
    </>
  );
}

/** Where the new coordinator's workers may start. The host checks it once the thread exists. */
function CoordinatorPlacesOption(props: {
  readonly choices: CoordinatorDraftChoices;
  readonly disabled: boolean;
  readonly onChoicesChange: (choices: CoordinatorDraftChoices) => void;
  readonly project: ProjectSummary;
  readonly projects: ReadonlyArray<ProjectSummary>;
}) {
  const [open, setOpen] = useState(false);
  const { choices, project, projects } = props;
  const places = placesFrom(project.id, choices.places ?? NO_PLACES);
  return (
    <>
      <OctantButton
        className="composer-option"
        disabled={props.disabled}
        onClick={() => setOpen(true)}
        size="sm"
        title={placesSentence(coordinatorPlaceRows({ home: project.id, projects, places }), places)}
        type="button"
        variant="ghost"
      >
        <span>Projects &amp; folders</span>
      </OctantButton>
      {open ? (
        <DockModuleBoundary onClose={() => setOpen(false)}>
          <Suspense fallback={null}>
            <CoordinatorPlacesDialog
              home={project.id}
              onClose={() => setOpen(false)}
              onSave={async (choice) => {
                const { places: _replaced, ...others } = choices;
                props.onChoicesChange({
                  ...others,
                  ...(samePlaces(choice.places, NO_PLACES) ? {} : { places: choice.places }),
                });
                return undefined;
              }}
              places={places}
              projects={projects}
            />
          </Suspense>
        </DockModuleBoundary>
      ) : null}
    </>
  );
}

/**
 * The new coordinator's settings, with the defaults filled in: the dialog a
 * running coordinator's limits use, plus the workers' level and their models.
 * The button says what is set in its tooltip, so the line stays one word.
 */
function CoordinatorLimits(props: {
  readonly choices: CoordinatorDraftChoices;
  readonly disabled: boolean;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly modelRouting: CoordinatorModelRouting | undefined;
  readonly onChoicesChange: (choices: CoordinatorDraftChoices) => void;
  readonly project: ProjectSummary;
}) {
  const [open, setOpen] = useState(false);
  const { choices, modelRouting } = props;
  const level =
    COORDINATOR_WORKER_LEVELS.find((entry) => entry.level === choices.workerLevel) ??
    COORDINATOR_WORKER_LEVELS[0];
  const summary = [
    ...(level === undefined ? [] : [level.summary]),
    ...COORDINATOR_BOUND_FIELDS.map((field) =>
      field.summary(choices.bounds?.[field.bound] ?? field.default),
    ),
  ].join(" · ");
  return (
    <>
      <OctantButton
        className="composer-option"
        disabled={props.disabled}
        onClick={() => setOpen(true)}
        size="sm"
        title={summary}
        type="button"
        variant="ghost"
      >
        <span>Limits</span>
      </OctantButton>
      {open ? (
        <DockModuleBoundary onClose={() => setOpen(false)}>
          <Suspense fallback={null}>
            <CoordinatorBoundsDialog
              bounds={choices.bounds}
              onClose={() => setOpen(false)}
              onSave={(bounds, workerLevel) => {
                props.onChoicesChange({
                  ...(choices.places === undefined ? {} : { places: choices.places }),
                  ...(workerLevel?.level === undefined ? {} : { workerLevel: workerLevel.level }),
                  ...(Object.keys(bounds).length === 0 ? {} : { bounds }),
                });
                setOpen(false);
              }}
              title="New coordinator"
              workerLevel={{ level: choices.workerLevel }}
              {...(modelRouting === undefined
                ? {}
                : {
                    more: (leaveFor: (go: () => void) => void) => (
                      <CoordinatorRouting
                        {...modelRouting}
                        groups={props.groups}
                        leaveFor={leaveFor}
                        project={props.project}
                      />
                    ),
                  })}
            />
          </Suspense>
        </DockModuleBoundary>
      ) : null}
    </>
  );
}

/** Which models the workers run on, and the two places that is changed. */
function CoordinatorRouting(
  props: CoordinatorModelRouting & {
    readonly groups: ReadonlyArray<PickerGroup>;
    readonly project: ProjectSummary;
    /** Keeps what was set in the dialog, closes it and goes. */
    readonly leaveFor: (go: () => void) => void;
  },
) {
  const { client, settingsOpen, project } = props;
  const [roles, setRoles] = useState<WorkerRoles | null>();
  useEffect(() => {
    // Settings leaves the draft mounted. Read again when it closes.
    if (settingsOpen) return;
    const controller = new AbortController();
    const { signal } = controller;
    setRoles(undefined);
    void Promise.all([client.routing(signal), client.projectRoutingState(project.id, signal)])
      .then(([host, state]) => {
        if (!signal.aborted)
          setRoles({ host: host.configuration, project: state.override?.configuration });
      })
      .catch(() => {
        if (!signal.aborted) setRoles(null);
      });
    return () => controller.abort();
  }, [client, project.id, settingsOpen]);

  // The host checks availability and chooses a model only when a worker starts.
  const builder =
    roles && workerRolesConfigured(roles)
      ? effectiveWorkerRoleSlot(roles, "default")?.candidates[0]
      : undefined;
  const overrides = WORKER_ROLE_ORDER.filter((role) =>
    roles?.project?.slots.some((slot) => String(slot.id) === role),
  ).map((role) => WORKER_ROLE_NAMES[role]);
  const source =
    overrides.length === 0 ? "Settings" : `Project overrides Settings for ${overrides.join(", ")}`;
  const summary =
    roles === undefined
      ? "Loading worker model routing…"
      : roles === null
        ? "Worker model routing is unavailable."
        : builder === undefined
          ? "Workers use the coordinator’s model by default."
          : `Worker models vary by role · Builder prefers ${modelDisplayName(props.groups, builder)} · ${source}`;
  return (
    <div className="coordinator-bounds-dialog__more">
      <span aria-live="polite" className="oct-row-detail">
        {summary}
      </span>
      <span className="coordinator-bounds-dialog__more-actions">
        <OctantButton
          onClick={() => props.leaveFor(props.onOpenSettings)}
          size="sm"
          type="button"
          variant="link"
        >
          Edit model routing
        </OctantButton>
        {builder !== undefined && overrides.length > 0 ? (
          <OctantButton
            onClick={() => props.leaveFor(() => props.onOpenProject(project))}
            size="sm"
            type="button"
            variant="link"
          >
            Project overview → Models
          </OctantButton>
        ) : null}
      </span>
    </div>
  );
}
