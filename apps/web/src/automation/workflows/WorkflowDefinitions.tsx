import "../../styles/surface-table.css";
import "../../styles/workflow-runs.css";
import type { ScriptedWorkflowRouteDefinitionsAnswer } from "@octant/contracts/scripted-workflow-routes";
import {
  ASK_PRESENTATION,
  CHECK_PRESENTATION,
  type StatusPresentation,
} from "@octant/theme/status-presentation";
import { RUN_STATUS_PRESENTATION } from "@octant/theme/work-presentation";
import { useState } from "react";
import { AgeCell, EmptyCell, StateCell } from "../../surface/SurfaceTableCells";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton, octantButtonClassName } from "../../ui/base/OctantButton";
import { OctantConfirmDialog } from "../../ui/base/OctantConfirmDialog";
import { OctantEmpty } from "../../ui/base/OctantEmpty";
import { OctantMenu, type OctantMenuAction } from "../../ui/base/OctantMenu";
import { Ellipsis } from "../../ui/icons";
import type { WorkflowsRunPage } from "./useWorkflowsController";
import type { WorkflowCommandOutcome } from "./workflowLoads";
import { workflowRefusalWords } from "./workflowPresentation";

export interface WorkflowDefinitionsProps {
  readonly answer: ScriptedWorkflowRouteDefinitionsAnswer;
  readonly now: number;
  /** Lists only the workflows whose name holds these words. */
  readonly query?: string;
  /** The Project's newest runs, unfiltered, which say when each workflow last ran. */
  readonly recentRuns: WorkflowsRunPage;
  readonly hasMore: boolean;
  readonly onLoadMore: () => void;
  /** True from a Show more until the read it started settles. */
  readonly loadingMore?: boolean;
  /** Why the last Show more could not read further. */
  readonly loadMoreFailure?: string | undefined;
  /** Says how many workflow files are left out as too large to show. */
  readonly leftOut?: string | undefined;
  readonly onTriggers?: (name: string) => void;
  readonly onReview: (name: string) => void;
  readonly onStart: (name: string) => void;
  readonly onDisable: (name: string) => Promise<WorkflowCommandOutcome>;
}

type DefinitionItem = Extract<
  ScriptedWorkflowRouteDefinitionsAnswer,
  { status: "page" }
>["items"][number];

const NEEDS_REVIEW: StatusPresentation = { ...ASK_PRESENTATION.approval, label: "Needs review" };

const DEFINITION_STATE: Readonly<Record<string, StatusPresentation>> = {
  "needs-review": NEEDS_REVIEW,
  enabled: { ...CHECK_PRESENTATION.passing, label: "Enabled" },
  "changed-since-review": { ...ASK_PRESENTATION.approval, label: "Changed since review" },
  disabled: { ...RUN_STATUS_PRESENTATION.stopped, label: "Disabled" },
};

const INVALID: StatusPresentation = { ...RUN_STATUS_PRESENTATION.failed, label: "Invalid" };

const INVALID_WORDS = {
  missing: "File missing",
  link: "File is a link",
  "too-large": "File too large",
  unreadable: "File unreadable",
  "invalid-text": "File is not text",
} as const;

const FOLDER_WORDS = {
  "project-unavailable": "This Project is not available on this computer.",
  "no-folder":
    "This Project has no workflows yet. Put a workflow file in .octant/workflows/ in the Project's folder and it will be listed here.",
  "folder-link": "The workflows folder is a link, which Octant does not follow.",
  "folder-unreadable": "The workflows folder cannot be read.",
} as const;

/** What the person can do with the file, and in the note what stands in its way. */
function definitionState(item: DefinitionItem): {
  readonly state: StatusPresentation;
  readonly note?: string;
} {
  if (item.file.status !== "present") {
    return { state: INVALID, note: INVALID_WORDS[item.file.status] };
  }
  const state = DEFINITION_STATE[item.state ?? ""] ?? NEEDS_REVIEW;
  return item.triggersIncomplete ? { state, note: "Triggers incomplete" } : { state };
}

/** The workflow files of one Project, each with the action its state allows. */
export function WorkflowDefinitions(props: WorkflowDefinitionsProps) {
  const [disabling, setDisabling] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const { answer } = props;

  if (answer.status === "item-too-large") {
    return (
      <OctantEmpty
        layout="line"
        title="A workflow cannot be listed"
        detail={`${answer.item} is too large to list here.`}
      />
    );
  }
  if (answer.status !== "page") {
    return <OctantEmpty detail={FOLDER_WORDS[answer.status]} layout="line" title="No workflows" />;
  }

  /** What the file's state allows, its next step first: that one is the row's button. */
  const definitionActions = (item: DefinitionItem): ReadonlyArray<OctantMenuAction> => {
    const active = item.enabled?.active === true;
    const review = {
      "needs-review": "Review",
      "changed-since-review": props.onTriggers === undefined ? "Review" : "Review and enable",
      enabled: "Review",
      disabled: "Review again",
    }[item.state ?? ""];
    return [
      ...(item.state === "enabled"
        ? [{ label: "Start", onSelect: () => props.onStart(item.name) }]
        : []),
      ...(review === undefined
        ? []
        : [{ label: review, onSelect: () => props.onReview(item.name) }]),
      ...(active && item.state === "enabled" && props.onTriggers !== undefined
        ? [{ label: "Triggers", onSelect: () => props.onTriggers?.(item.name) }]
        : []),
      ...(active
        ? [{ label: "Disable…", startsGroup: true, onSelect: () => setDisabling(item.name) }]
        : []),
    ];
  };

  const query = props.query?.trim().toLowerCase() ?? "";
  const items = answer.items.filter((item) => item.name.toLowerCase().includes(query));
  // The host lists runs newest first, so the first of a name is its last run.
  const lastRun = new Map<string, string>();
  for (const run of props.recentRuns.items) {
    if (!lastRun.has(run.workflow)) lastRun.set(run.workflow, run.startedAt);
  }

  return (
    <div className="workflow-definitions">
      {items.length > 0 ? (
        <div aria-hidden="true" className="surface-table__head">
          <span>Workflow</span>
          <span>State</span>
          <span>Last run</span>
          <span />
        </div>
      ) : query === "" ? null : (
        <OctantEmpty
          layout="line"
          title="No matching workflows"
          detail={
            props.hasMore
              ? "Only the workflows loaded so far were searched. Show more to look further."
              : "Try other words."
          }
        />
      )}
      <ul aria-label="Workflow files" className="surface-table__rows workflow-definitions__rows">
        {items.map((item) => {
          const { state, note } = definitionState(item);
          const lastRunAt = lastRun.get(item.name);
          const [next, ...rest] = definitionActions(item);
          return (
            <li
              aria-label={item.name}
              className="surface-table__row workflow-definitions__row"
              key={item.name}
            >
              <span className="oct-row-label surface-table__label">{item.name}</span>
              <StateCell note={note} state={state} />
              {lastRunAt === undefined ? (
                <span className="surface-table__figure workflow-definitions__last-run">
                  <EmptyCell
                    spoken={props.recentRuns.next === undefined ? "No runs yet" : "No recent runs"}
                  />
                </span>
              ) : (
                <AgeCell
                  at={lastRunAt}
                  className="workflow-definitions__last-run"
                  now={props.now}
                  spoken="Last run"
                />
              )}
              <span className="workflow-definitions__actions">
                {next === undefined ? null : (
                  <OctantButton
                    onClick={() => next.onSelect()}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {next.label}
                  </OctantButton>
                )}
                {rest.length === 0 ? (
                  <span className="workflow-definitions__no-menu" />
                ) : (
                  <OctantMenu
                    actions={rest}
                    align="end"
                    items={[]}
                    onValueChange={() => undefined}
                    selectionMode="action"
                    trigger={<Ellipsis aria-hidden="true" size={16} />}
                    triggerClassName={octantButtonClassName({ variant: "ghost", size: "icon-sm" })}
                    triggerLabel={`More actions for ${item.name}`}
                    triggerTooltip="More actions"
                    value=""
                  />
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {notice === undefined ? null : <OctantAlert tone="warning">{notice}</OctantAlert>}
      <p className="oct-meta workflow-definitions__folder">
        Workflow files live in .octant/workflows in the Project's folder.
      </p>
      {props.leftOut === undefined ? null : <OctantAlert>{props.leftOut}</OctantAlert>}
      {props.loadMoreFailure === undefined ? null : (
        <OctantAlert tone="warning">{props.loadMoreFailure}</OctantAlert>
      )}
      {props.hasMore ? (
        <OctantButton
          className="workflow-list__more"
          disabled={props.loadingMore === true}
          onClick={props.onLoadMore}
          type="button"
          variant="outline"
        >
          {props.loadingMore === true ? "Loading more…" : "Show more"}
        </OctantButton>
      ) : null}
      {disabling === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Disable workflow"
          destructive
          onCancel={() => setDisabling(undefined)}
          onConfirm={() => {
            const name = disabling;
            setDisabling(undefined);
            void props.onDisable(name).then((outcome) => {
              setNotice(
                outcome.status === "refused"
                  ? workflowRefusalWords(outcome.reason, outcome.message)
                  : outcome.status === "lost"
                    ? "Disabling may not have gone through. Reload the list to see."
                    : undefined,
              );
            });
          }}
          title={`Disable ${disabling}?`}
        >
          Disabling {disabling} means no new run can start, and its active runs become Revoked until
          they are reauthorized.
        </OctantConfirmDialog>
      )}
    </div>
  );
}
