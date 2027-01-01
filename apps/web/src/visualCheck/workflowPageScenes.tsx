import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ScriptedWorkflowClient } from "@octant/client-runtime/scripted-workflow-client";
import type { ReactNode } from "react";
import { AutomationCenter } from "../automation/AutomationCenter";
import { WorkflowsView } from "../automation/workflows/WorkflowsView";
import {
  WORKFLOW_FIXTURE_NOW,
  workflowDefinitionFixture,
  workflowDefinitionsPageFixture,
  workflowPausedRunFixture,
  workflowRevisionFixture,
  workflowRunFixture,
} from "../automation/workflows/workflowTestFixtures";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { automationCatalog, automationClient } from "./fixtures";

/**
 * Scenes for the Workflows page: with nothing yet, with Workflows off, where
 * workflows are not supported, and inside the Automation Center. The real
 * page draws each over a client that answers fixed data.
 */

const PROJECT = "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";
const NOW = Date.parse(WORKFLOW_FIXTURE_NOW);
const noop = (): void => undefined;
const none: ReadonlySet<string> = new Set();

type SceneRun = ReturnType<typeof workflowRunFixture>;

function sceneClient(runs: ReadonlyArray<SceneRun>, empty = false): ScriptedWorkflowClient {
  return {
    definitions: async () =>
      empty ? { status: "page", items: [] } : workflowDefinitionsPageFixture(),
    definition: async () => workflowDefinitionFixture("needs-review"),
    runs: async () => ({ status: "page", items: runs.map((answer) => answer.run) }),
    run: async (input) =>
      runs.find((answer) => answer.run.runId === input.runId) ??
      runs[0] ?? { status: "refused", reason: "not-found" },
    step: async () => ({ status: "found", step: {} }),
    revision: async () => workflowRevisionFixture(),
    turnOwner: async () => ({ status: "not-owned" }),
    command: async () => ({ status: "refused", reason: "not-available" }),
  };
}

function withProject(answer: SceneRun, projectId: string, runId: string): SceneRun {
  return { ...answer, run: { ...answer.run, projectId, runId } };
}

const SETTINGS_ON = { workflowsEnabled: true, workflowAgentTurnsPerRunLimit: 50 } as const;
const SETTINGS_OFF = { workflowsEnabled: false, workflowAgentTurnsPerRunLimit: 50 } as const;

function page(props: {
  readonly client: ScriptedWorkflowClient;
  readonly settings: typeof SETTINGS_ON | typeof SETTINGS_OFF;
  readonly platform?: "darwin" | "win32";
}): ReactNode {
  return (
    <Surface
      ariaLabel="Workflows"
      className="visual-check__pane"
      header={<SurfaceHeader title="Workflows" />}
    >
      <WorkflowsView
        client={props.client}
        now={() => NOW}
        offered={[]}
        onOpenSettings={noop}
        onOpenThread={noop}
        onStartThread={noop}
        platform={props.platform ?? "darwin"}
        projects={[{ projectId: PROJECT, name: "Docs Project", mode: THREAD_ROUTE.folder }]}
        settings={props.settings}
        threadsAwaitingPerson={none}
      />
    </Surface>
  );
}

const RUN_IDS = [
  "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6e",
  "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6f",
  "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d70",
] as const;

function center(): ReactNode {
  const catalog = automationCatalog();
  const projectId = String(catalog.projects[0]?.projectId ?? PROJECT);
  const runs = [
    withProject(workflowRunFixture("needs-you"), projectId, RUN_IDS[0]),
    withProject(
      workflowPausedRunFixture("usage-limited", { validReset: true }),
      projectId,
      RUN_IDS[1],
    ),
    withProject(workflowRunFixture("running"), projectId, RUN_IDS[2]),
  ];
  return (
    <div className="visual-check__pane">
      <AutomationCenter
        catalog={catalog}
        client={automationClient()}
        displayTimeZone="UTC"
        initialSection="workflows"
        localHostId="local"
        now={() => WORKFLOW_FIXTURE_NOW}
        workflows={{
          client: sceneClient(runs),
          settings: SETTINGS_ON,
          platform: "darwin",
          threadsAwaitingPerson: none,
          onOpenSettings: noop,
          onStartThread: noop,
        }}
      />
    </div>
  );
}

export const WORKFLOW_PAGE_RENDERERS: ReadonlyArray<{
  readonly id: string;
  readonly render: () => ReactNode;
}> = [
  {
    id: "workflows-empty",
    render: () => page({ client: sceneClient([], true), settings: SETTINGS_ON }),
  },
  {
    id: "workflows-off",
    render: () =>
      page({
        client: sceneClient([
          withProject(workflowRunFixture("suspended"), PROJECT, RUN_IDS[0]),
          withProject(workflowRunFixture("revoked"), PROJECT, RUN_IDS[1]),
        ]),
        settings: SETTINGS_OFF,
      }),
  },
  {
    id: "workflows-unsupported",
    render: () => page({ client: sceneClient([]), settings: SETTINGS_ON, platform: "win32" }),
  },
  { id: "automation-center-workflows", render: center },
];
