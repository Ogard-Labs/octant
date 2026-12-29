import type { ScriptedWorkflowRouteChoices } from "@octant/contracts/scripted-workflow-routes";
import { ScriptedWorkflowTriggerView } from "@octant/contracts/scripted-workflow-triggers";
import { Schema } from "effect";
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

const EVENT_START = {
  kind: "integration-event",
  integrationId: "github",
  sourceId: "checks",
  sourceLabel: "Failing checks",
  filters: {},
  pollMinutes: 5,
  automaticStartLimit: 8,
};
const FOLDER_START = {
  kind: "file-arrival",
  directory: "Inbox/Invoices",
  includeExtensions: ["pdf"],
  excludeDirectories: [],
  settleSeconds: 5,
  automaticStartLimit: 8,
};
const WATCHED = {
  targetThreadId: "5abe8fa7-a253-40d3-82a3-6e7f80910203",
  targetProjectId: PROJECT,
  targetMode: "code",
  condition: "turn-finished",
};
const WAIT_TIMES = { armedAt: "2026-08-17T09:00:00.000Z", expiresAt: "2026-08-24T09:00:00.000Z" };

/**
 * A workflow's three kinds of start, each at the point where it waits for the
 * person: an event source that has stopped, a folder with held files and a
 * wait whose thread finished while Octant was closed.
 */
const STOPPED_TRIGGERS = Schema.decodeUnknownSync(ScriptedWorkflowTriggerView)({
  generation: 2,
  timeZone: "UTC",
  items: [EVENT_START, FOLDER_START, { kind: "thread-finished", ...WATCHED }].map((trigger) => ({
    trigger,
  })),
  incomplete: false,
  bindings: [
    {
      id: "4fad7e96-9142-4fc2-b192-5d6e7f809102",
      version: 3,
      lifecycle: "enabled",
      trigger: EVENT_START,
      eventSource: {
        phase: "needs-rearm",
        reason: "automatic-start-limit",
        observationRevision: 4,
        sourceIdentity: "a".repeat(64),
        pendingCount: 2,
      },
    },
    {
      id: "4fad7e96-9142-4fc2-b192-5d6e7f809103",
      version: 5,
      lifecycle: "enabled",
      trigger: FOLDER_START,
      fileSource: {
        phase: "held",
        reason: "input-changed-while-running",
        observationRevision: 7,
        remainingStarts: 5,
        coverageGap: false,
        heldFiles: ["Inbox/Invoices/august-104.pdf"],
        reviewDigest: "b".repeat(64),
        sourceIdentity: "c".repeat(64),
      },
    },
    {
      id: "4fad7e96-9142-4fc2-b192-5d6e7f809104",
      version: 2,
      lifecycle: "enabled",
      trigger: { kind: "thread-finished", ...WATCHED, ...WAIT_TIMES },
      finishWait: {
        ...WATCHED,
        ...WAIT_TIMES,
        waitId: "6bcf90b8-b364-41e4-93b4-7f8091020304",
        updatedAt: "2026-08-17T18:00:00.000Z",
        state: "missed",
      },
    },
  ],
});

function TriggersScene() {
  return (
    <WorkflowReviewSheet
      agentTurnLimit={20}
      choices={CHOICES}
      offered={OFFERED}
      onChangeTriggers={async () => ({ status: "lost" })}
      onChoicesChange={noop}
      onClose={noop}
      onControlTrigger={async () => ({ status: "lost" })}
      onEnable={async () => ({ status: "lost" })}
      open
      read={{
        status: "ready",
        value: { ...workflowDefinitionFixture("needs-review"), triggers: STOPPED_TRIGGERS },
      }}
    />
  );
}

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
    id: "workflow-review-triggers",
    render: () => <TriggersScene />,
    settled: drawn("[aria-label='Workflow triggers']"),
  },
  {
    id: "workflow-reauthorize-sheet",
    render: () => (
      <WorkflowReauthorizeSheet
        offered={OFFERED}
        onClose={noop}
        onReauthorize={async () => ({ status: "lost" })}
        open
        read={{
          status: "ready",
          value: { ...workflowRevisionFixture(), definitionActive: false },
        }}
      />
    ),
    settled: drawn(".workflow-sheet__body"),
  },
];
