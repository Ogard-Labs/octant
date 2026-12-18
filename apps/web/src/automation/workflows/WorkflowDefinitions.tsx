import "../../styles/surface-table.css";
import "../../styles/workflow-runs.css";
import type { ScriptedWorkflowRouteDefinitionsAnswer } from "@octant/contracts/scripted-workflow-routes";
import { useState } from "react";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantConfirmDialog } from "../../ui/base/OctantConfirmDialog";
import { OctantEmpty } from "../../ui/base/OctantEmpty";
import { OctantStatusDot } from "../../ui/base/OctantStatusDot";
import type { WorkflowCommandOutcome } from "./workflowLoads";
import { workflowRefusalWords } from "./workflowPresentation";

export interface WorkflowDefinitionsProps {
  readonly answer: ScriptedWorkflowRouteDefinitionsAnswer;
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

const STATE_WORDS: Readonly<Record<string, string>> = {
  "needs-review": "Needs review",
  enabled: "Enabled",
  "changed-since-review": "Changed since review",
  disabled: "Disabled",
};

const INVALID_WORDS = {
  missing: "file missing",
  link: "file is a link",
  "too-large": "file too large",
  unreadable: "file unreadable",
  "invalid-text": "file is not text",
} as const;

const FOLDER_WORDS = {
  "project-unavailable": "This Project is not available on this computer.",
  "no-folder":
    "This Project has no workflows yet. Put a workflow file in .octant/workflows/ in the Project's folder and it will be listed here.",
  "folder-link": "The workflows folder is a link, which Octant does not follow.",
  "folder-unreadable": "The workflows folder cannot be read.",
} as const;

function statusOf(item: DefinitionItem): {
  readonly words: string;
  readonly tone: "success" | "warning" | "danger" | "neutral";
} {
  if (item.file.status !== "present") {
    return { words: `Invalid: ${INVALID_WORDS[item.file.status]}`, tone: "danger" };
  }
  const words = STATE_WORDS[item.state ?? ""] ?? "Needs review";
  return {
    words,
    tone: item.state === "enabled" ? "success" : item.state === "disabled" ? "neutral" : "warning",
  };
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

  return (
    <div className="workflow-definitions">
      <ul aria-label="Workflow files" className="surface-table__rows workflow-definitions__rows">
        {answer.items.map((item) => {
          const status = statusOf(item);
          return (
            <li
              aria-label={item.name}
              className="surface-table__row workflow-definitions__row"
              key={item.name}
            >
              <span className="oct-row-label surface-table__label">{item.name}</span>
              <span className="workflow-runs__status">
                <OctantStatusDot small tone={status.tone} />
                <span>{status.words}</span>
                {item.triggersIncomplete ? <span>Triggers incomplete</span> : null}
              </span>
              <span className="workflow-definitions__actions">
                {item.state === "enabled" ? (
                  <OctantButton onClick={() => props.onStart(item.name)} size="sm" type="button">
                    Start
                  </OctantButton>
                ) : null}
                {item.state === "needs-review" ||
                item.state === "changed-since-review" ||
                item.state === "enabled" ? (
                  <OctantButton
                    onClick={() => props.onReview(item.name)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {item.state === "changed-since-review" && props.onTriggers !== undefined
                      ? "Review and enable"
                      : "Review"}
                  </OctantButton>
                ) : null}
                {item.enabled?.active === true &&
                item.state === "enabled" &&
                props.onTriggers !== undefined ? (
                  <OctantButton
                    onClick={() => props.onTriggers?.(item.name)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Triggers
                  </OctantButton>
                ) : null}
                {item.enabled?.active === true ? (
                  <OctantButton
                    onClick={() => setDisabling(item.name)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Disable
                  </OctantButton>
                ) : null}
                {item.state === "disabled" ? (
                  <OctantButton
                    onClick={() => props.onReview(item.name)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Review again
                  </OctantButton>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {notice === undefined ? null : <OctantAlert tone="warning">{notice}</OctantAlert>}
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
          confirmLabel="Disable"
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
