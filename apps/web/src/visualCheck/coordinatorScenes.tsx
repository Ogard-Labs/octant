import { decodePlaybooksView } from "@octant/contracts/playbook";
import CoordinatorPlaybooksPanel from "../checkout/CoordinatorPlaybooksPanel";
import { CoordinatorMenu, CoordinatorWorkersToggle } from "../checkout/CoordinatorWorkersPanel";
import CoordinatorWorkersPanel from "../checkout/CoordinatorWorkersSidePanel";
import type { CoordinatorWorkerRow } from "../checkout/coordinatorWorkerPanel";
import { VISUAL_NOW } from "./fixtures";
import { drawn } from "./surfaceScenes";
import "../checkout/coordinator-workers.css";

/**
 * Scenes for a coordinator thread's pane header with its Workers panel, and the
 * Playbooks dialog its header opens, drawn by the real components over fixed
 * data with no host behind them.
 */

const THREAD = "11111111-1111-4111-8111-111111111111";
const PROJECT = "33333333-3333-4333-8333-333333333333";
const AT = "2026-12-08T10:00:00.000Z";

const RUN_STEPS = [
  { title: "Triage", instructions: "Sort the failures.", kind: "work" as const },
  {
    title: "Pick a fix",
    instructions: "Which fix should land first?",
    kind: "ask" as const,
    question: { choices: ["Retry", "Revert"] },
  },
  { title: "Ship", instructions: "Open the pull request.", kind: "work" as const },
];

/** One run waiting for the person at its second step, and one saved playbook. */
const PLAYBOOKS_VIEW = decodePlaybooksView({
  runs: [
    {
      playbookRunId: "22222222-2222-4222-8222-222222222222",
      threadId: THREAD,
      projectId: PROJECT,
      playbookId: "44444444-4444-4444-8444-444444444444",
      revisionId: "55555555-5555-4555-8555-555555555555",
      name: "Fix the build",
      steps: RUN_STEPS,
      startedAt: AT,
      stepStates: [
        { step: 1, status: "done", attempt: 1, resultSource: "helper", at: AT },
        { step: 2, status: "waiting-for-person", attempt: 0, at: AT },
        { step: 3, status: "pending", attempt: 0 },
      ],
    },
  ],
  playbooks: [
    {
      id: "44444444-4444-4444-8444-444444444444",
      projectId: PROJECT,
      name: "Fix the build",
      revisionId: "55555555-5555-4555-8555-555555555555",
      steps: RUN_STEPS,
      savedBy: "agent",
      savedAt: AT,
    },
  ],
});

const playbookClient = {
  read: async () => PLAYBOOKS_VIEW,
  execute: async () => ({ status: "ok" as const }),
};

function PlaybooksScene() {
  return (
    <CoordinatorPlaybooksPanel
      client={playbookClient}
      coordinatorThreadId={THREAD}
      onClose={() => undefined}
      serverUrl="http://127.0.0.1:1"
      windowCapability="visual-check"
    />
  );
}

function workerRow(
  id: string,
  title: string,
  state: CoordinatorWorkerRow["state"],
  flow?: string,
): CoordinatorWorkerRow {
  return {
    threadId: id,
    title,
    projectId: PROJECT as never,
    state,
    modelLabel: "Sonnet 5.5",
    ...(flow === undefined ? {} : { flow }),
    updatedAt: new Date(Date.parse(VISUAL_NOW) - 12 * 60_000).toISOString(),
  };
}

function HeaderAndWorkersScene() {
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <span className="coordinator-header-controls">
        <CoordinatorWorkersToggle coordinatorThreadId={THREAD} needsYouCount={1} workerCount={2} />
        <CoordinatorMenu
          thread={{ threadId: THREAD, title: "Backlog", coordinator: true, messageWake: true }}
          actions={{ onEditCoordinatorBounds: () => undefined, onSetMessageWake: () => undefined }}
          doneWhenCount={2}
          modelRouting={() => {
            throw new Error("The scene never opens Model routing.");
          }}
          serverUrl="http://127.0.0.1:1"
          windowCapability="visual-check"
        />
      </span>
      <div style={{ display: "flex", flex: 1, justifyContent: "flex-end", minHeight: 0 }}>
        {/* The real slot loads this body on first open; the scene draws it directly. */}
        <CoordinatorWorkersPanel
          coordinatorThreadId={THREAD}
          coordinatorTitle="Backlog"
          now={Date.parse(VISUAL_NOW)}
          source={{
            rows: [
              workerRow("w1", "Pick a fix for the build", "needs-you", "Security"),
              workerRow("w2", "Sort the failures", "working"),
            ],
            onOpenWorker: () => undefined,
          }}
        />
      </div>
    </div>
  );
}

export const COORDINATOR_RENDERERS = [
  {
    id: "coordinator-playbooks",
    render: () => <PlaybooksScene />,
    settled: drawn(".coordinator-playbooks__run"),
  },
  { id: "coordinator-header-workers", render: () => <HeaderAndWorkersScene /> },
];
