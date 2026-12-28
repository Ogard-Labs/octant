import { SCRIPTED_WORKFLOW_PAUSE_REASONS } from "@octant/contracts/scripted-workflows";
import { Fragment, type ReactNode } from "react";
import { WorkflowDefinitions } from "../automation/workflows/WorkflowDefinitions";
import { WorkflowRunDetail } from "../automation/workflows/WorkflowRunDetail";
import { WorkflowRunList } from "../automation/workflows/WorkflowRunList";
import type { WorkflowFoundRun } from "../automation/workflows/workflowLoads";
import {
  WORKFLOW_FIXTURE_NOW,
  workflowDefinitionsPageFixture,
  workflowPausedRunFixture,
  workflowRunFixture,
  workflowRunSummaryFixture,
} from "../automation/workflows/workflowTestFixtures";

/**
 * Scenes for the Workflows page's parts, each drawn by its real component at
 * a fixed clock. Nothing answers a button: the callbacks do nothing.
 */

const NOW = Date.parse(WORKFLOW_FIXTURE_NOW);
const noop = (): void => undefined;
const done = (): Promise<{ readonly status: "done" }> => Promise.resolve({ status: "done" });
const none: ReadonlySet<string> = new Set();

function detail(answer: WorkflowFoundRun, awaiting: ReadonlySet<string> = none): ReactNode {
  return (
    <WorkflowRunDetail
      answer={answer}
      hasMoreSteps={false}
      now={NOW}
      onAnswer={done}
      onButton={done}
      onExpandStep={noop}
      onLoadMoreSteps={noop}
      onOpenLimits={noop}
      onOpenSwitch={noop}
      onOpenThread={noop}
      onSignal={done}
      steps={new Map()}
      threadsAwaitingPerson={awaiting}
    />
  );
}

/** The same run while Workflows is off, when the host says of no run what it waits on. */
function whileOff(answer: WorkflowFoundRun): WorkflowFoundRun {
  const { waiting: _waiting, ...run } = answer.run;
  return { ...answer, run: { ...run, overlay: "suspended" } };
}

/** While Workflows is off: a signal to send, nothing to answer, and a limit to raise later. */
function suspendedGallery(): ReactNode {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--oct-space-4)" }}>
      {detail(whileOff(workflowRunFixture("signal-open")))}
      {detail(whileOff(workflowRunFixture("running")))}
      {detail(whileOff(workflowPausedRunFixture("limit")))}
    </div>
  );
}

function pauseGallery(reasons: ReadonlyArray<(typeof SCRIPTED_WORKFLOW_PAUSE_REASONS)[number]>) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--oct-space-4)" }}>
      {reasons.map((reason) => (
        <Fragment key={reason}>
          {detail(workflowPausedRunFixture(reason, { validReset: reason === "usage-limited" }))}
        </Fragment>
      ))}
    </div>
  );
}

const RUN_IDS = [
  "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6e",
  "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6f",
  "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d70",
  "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d71",
  "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d72",
] as const;

function runList(): ReactNode {
  return (
    <WorkflowRunList
      hasMore
      now={NOW}
      onLoadMore={noop}
      onSelect={noop}
      runs={[
        workflowRunSummaryFixture({
          runId: RUN_IDS[0],
          label: { title: "Triage the inbox", subject: "https://example.com/issues/4" },
        }),
        { ...workflowPausedRunFixture("usage-limited").run, runId: RUN_IDS[1] },
        { ...workflowRunFixture("needs-you").run, runId: RUN_IDS[2] },
        workflowRunSummaryFixture({
          runId: RUN_IDS[3],
          status: "ended",
          outcome: "completed",
          endedAt: new Date(NOW - 60_000).toISOString(),
          origin: "agent",
          admits: [],
        }),
        workflowRunSummaryFixture({ runId: RUN_IDS[4], overlay: "revoked" }),
      ]}
      selectedRunId={RUN_IDS[0]}
      threadsAwaitingPerson={none}
    />
  );
}

interface Renderer {
  readonly id: string;
  readonly render: () => ReactNode;
}

const PARTS: ReadonlyArray<Renderer> = [
  { id: "workflow-runs-list", render: runList },
  { id: "workflow-run-running", render: () => detail(workflowRunFixture("running")) },
  {
    id: "workflow-run-waiting-turn",
    render: () => detail(workflowRunFixture("waiting-turn"), new Set(["work:thread-fixture-1"])),
  },
  { id: "workflow-run-needs-you", render: () => detail(workflowRunFixture("needs-you")) },
  { id: "workflow-run-suspended", render: () => detail(workflowRunFixture("suspended")) },
  { id: "workflow-run-suspended-waits", render: suspendedGallery },
  { id: "workflow-run-revoked", render: () => detail(workflowRunFixture("revoked")) },
  { id: "workflow-run-signal", render: () => detail(workflowRunFixture("signal-open")) },
  {
    id: "workflow-run-pauses-1",
    render: () => pauseGallery(SCRIPTED_WORKFLOW_PAUSE_REASONS.slice(0, 2)),
  },
  {
    id: "workflow-run-pauses-2",
    render: () => pauseGallery(SCRIPTED_WORKFLOW_PAUSE_REASONS.slice(2, 4)),
  },
  {
    id: "workflow-run-pauses-3",
    render: () => pauseGallery(SCRIPTED_WORKFLOW_PAUSE_REASONS.slice(4, 6)),
  },
  {
    id: "workflow-run-pauses-4",
    render: () => pauseGallery(SCRIPTED_WORKFLOW_PAUSE_REASONS.slice(6, 8)),
  },
  {
    id: "workflow-run-pauses-5",
    render: () => pauseGallery(SCRIPTED_WORKFLOW_PAUSE_REASONS.slice(8, 10)),
  },
  {
    id: "workflow-run-pauses-6",
    render: () => pauseGallery(SCRIPTED_WORKFLOW_PAUSE_REASONS.slice(10, 12)),
  },
  {
    id: "workflow-run-pauses-7",
    render: () => pauseGallery(SCRIPTED_WORKFLOW_PAUSE_REASONS.slice(12, 14)),
  },
  {
    id: "workflow-run-pauses-8",
    render: () => pauseGallery(SCRIPTED_WORKFLOW_PAUSE_REASONS.slice(14, 16)),
  },
  {
    id: "workflow-definitions",
    render: () => {
      const page = workflowDefinitionsPageFixture();
      return (
        <WorkflowDefinitions
          answer={
            page.status === "page"
              ? {
                  ...page,
                  items: [
                    ...page.items,
                    {
                      name: "retired",
                      file: page.items[0]?.file ?? { status: "missing" },
                      state: "disabled",
                    },
                  ],
                }
              : page
          }
          hasMore={false}
          now={NOW}
          onDisable={done}
          onLoadMore={noop}
          onReview={noop}
          onStart={noop}
          recentRuns={{ items: [workflowRunSummaryFixture({ runId: RUN_IDS[0] })] }}
        />
      );
    },
  },
];

/**
 * Each part in the page's column and gutter, as the page draws it: a table's
 * row lines and wash reach into the gutter, and nothing runs to the window's
 * edges.
 */
export const WORKFLOW_RUN_RENDERERS: ReadonlyArray<Renderer> = PARTS.map(({ id, render }) => ({
  id,
  render: () => (
    <div
      className="visual-check__pane visual-check__pane--padded"
      style={{ paddingBlock: "var(--oct-space-4)" }}
    >
      <div style={{ marginInline: "auto", maxInlineSize: "var(--oct-surface-measure)" }}>
        {render()}
      </div>
    </div>
  ),
}));
