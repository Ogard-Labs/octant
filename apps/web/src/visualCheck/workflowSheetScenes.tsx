import type { ScriptedWorkflowRouteChoices } from "@octant/contracts/scripted-workflow-routes";
import { WorkflowReauthorizeSheet } from "../automation/workflows/WorkflowReauthorizeSheet";
import { WorkflowReviewSheet } from "../automation/workflows/WorkflowReviewSheet";
import type { WorkflowOfferedModel } from "../automation/workflows/workflowLoads";
import {
  workflowDefinitionFixture,
  workflowRevisionFixture,
} from "../automation/workflows/workflowTestFixtures";
import { drawn } from "./surfaceScenes";

/**
 * Scenes for the review sheet a definition file is enabled from, with and
 * without a change since the enabled revision, and the sheet that
 * reauthorizes a run, each drawn by the real component over fixed answers
 * with no host behind it.
 */

const PROJECT = "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";
const noop = (): void => undefined;

const OFFERED: ReadonlyArray<WorkflowOfferedModel> = [
  { projectId: PROJECT, providerInstanceId: "provider-1", modelId: "model-1", label: "Model One" },
  { projectId: PROJECT, providerInstanceId: "provider-2", modelId: "model-2", label: "Model Two" },
];

const CHOICES: ScriptedWorkflowRouteChoices = {
  level: "ask-first",
  defaultModel: { providerInstanceId: "provider-1", model: "model-1" },
  models: {},
};

function ReviewScene(props: { readonly state: "needs-review" | "changed-since-review" }) {
  return (
    <WorkflowReviewSheet
      agentTurnLimit={20}
      choices={CHOICES}
      offered={OFFERED}
      onChoicesChange={noop}
      onClose={noop}
      onEnable={async () => ({ status: "lost" })}
      open
      read={{
        status: "ready",
        value: {
          ...workflowDefinitionFixture(props.state),
          callSites: { agent: 2, ask: 1, wait: 0, start: 0 },
        },
      }}
    />
  );
}

export const WORKFLOW_SHEET_RENDERERS = [
  {
    id: "workflow-review-sheet",
    render: () => <ReviewScene state="needs-review" />,
    settled: drawn(".workflow-sheet__body"),
  },
  {
    id: "workflow-review-changed",
    render: () => <ReviewScene state="changed-since-review" />,
    settled: drawn(".workflow-sheet__code--added"),
  },
  {
    id: "workflow-reauthorize-sheet",
    render: () => (
      <WorkflowReauthorizeSheet
        offered={OFFERED}
        onClose={noop}
        onReauthorize={async () => ({ status: "lost" })}
        open
        read={{ status: "ready", value: workflowRevisionFixture() }}
      />
    ),
    settled: drawn(".workflow-sheet__body"),
  },
];
