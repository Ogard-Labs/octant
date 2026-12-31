import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import {
  decodeCoordinatorChoices,
  decodeNativeHarnessProjectRoutingOverride,
  decodeNativeHarnessRoutingSettings,
  decodeNativeHarnessSlotCandidate,
  decodeProviderObservedState,
  decodePullRequestReviewProjectView,
  LOCAL_HOST_ID,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type NativeHarnessRoutingSettings,
  type ProviderInstance,
  type PullRequestReviewProjectView,
} from "@octant/contracts";
import type { ReviewFlowsView } from "@octant/contracts/review-flows";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import CoordinatorModelRoutingDialog, {
  type CoordinatorModelRoutingDialogProps,
} from "../checkout/CoordinatorModelRoutingDialog";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import type { FolderSettingsController } from "../folder/useFolderSettings";
import {
  modelRolePickerGroups,
  modelRoleProviderOptions,
  nativeHarnessReadinessById,
} from "../harness/modelRoleOptions";
import { AgentsModelSettingsContext } from "../providers/agentsModelSettings";
import type { ProviderController } from "../providers/useProviderController";
import { EXAMPLE_REVIEW_FLOWS } from "../reviewFlows/reviewFlowEdits";
import { OrchestrationRolesAndFlows } from "../reviewFlows/OrchestrationRolesAndFlows";
import type { ReviewFlowsRecordClient } from "../reviewFlows/useReviewFlowsRecord";
import { SettingsView } from "../shell/SettingsView";
import { pullRequestReviewClient, USAGE_LIMIT_ACCOUNTS, VISUAL_NOW } from "./fixtures";
import { ProjectPageScene } from "./projectPageScene";
import { drawn } from "./surfaceScenes";

/**
 * Settings › Orchestration with its review flows, drawn by the real page over
 * fixed data with no host behind it: the Coordinators settings, model roles
 * that have models, the four example flows with one stage opened, one check
 * outside the flows, and the Limits fold closed. A coordinator's Model routing
 * dialog, a paired browser's page and a Project's own Models are drawn over the
 * same roles and flows, and the Advisor over an endpoint of its own.
 */

const noop = (): void => undefined;
// A stand-in below holds only what the drawn page reads, as the scenes beside
// this one hand a part of a controller to a page that asks for the whole.
const { default: builder, slow: reviewer, quick, deep } = NATIVE_HARNESS_BUILT_IN_SLOTS;

const CAPABILITIES = {
  streaming: "supported",
  resume: "unavailable",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "supported",
  reasoning: "unavailable",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "unavailable",
  diffs: "unavailable",
  taskProgress: "supported",
  nativeChildAgents: "unavailable",
  harnessAutoReview: "unsupported",
  nativeAttachments: "unavailable",
  nativeWebResearch: "unavailable",
  appManagedTools: "supported",
  citations: "unavailable",
} as const;

const EFFORT = {
  kind: "selection",
  id: "effort",
  displayName: "Effort",
  values: ["low", "medium", "high"],
};

function model(id: string, displayName: string) {
  return {
    id,
    displayName,
    source: "discovered",
    verification: "verified",
    reasoning: "unavailable",
    inputModalities: ["text"],
    options: [EFFORT],
  };
}

function observed(instance: ProviderInstance, models: ReadonlyArray<object>) {
  return [
    instance.id,
    decodeProviderObservedState({
      instanceId: instance.id,
      readiness: "ready",
      processState: "running",
      models,
      capabilities: CAPABILITIES,
      observedAt: VISUAL_NOW,
      lastSuccessfulProbeAt: VISUAL_NOW,
    }),
  ] as const;
}

function providerController(): ProviderController {
  const [first, , second] = USAGE_LIMIT_ACCOUNTS;
  if (first === undefined || second === undefined) throw new Error("Missing a scene provider.");
  return {
    status: "ready",
    snapshot: undefined,
    instances: [first, second],
    defaults: { permissionPersistence: "current-session", version: 0 },
    observedByInstance: new Map([
      observed(first, [
        model("claude-opus-4", "Claude Opus 4"),
        model("claude-sonnet-4", "Claude Sonnet 4"),
        model("claude-haiku-4", "Claude Haiku 4"),
      ]),
      observed(second, [model("gpt-5", "GPT-5"), model("gpt-5-mini", "GPT-5 mini")]),
    ]),
    busy: false,
    probingIds: new Set(),
    updatingIds: new Set(),
    probeFailures: new Map(),
    credentialManagementAvailable: false,
    verifyModelTools: async () => ({ outcome: "supported" }),
  } as never;
}

function candidate(account: ProviderInstance | undefined, modelId: string, reasoning?: string) {
  if (account === undefined) throw new Error("Missing a scene provider.");
  return {
    hostId: LOCAL_HOST_ID,
    providerInstanceId: account.id,
    modelId,
    ...(reasoning === undefined ? {} : { reasoning }),
  };
}

/** Four roles with a model each; the Reviewer has a fallback, and Scout has none of its own. */
function modelRoles(): NativeHarnessRoutingSettings {
  const [first, , second] = USAGE_LIMIT_ACCOUNTS;
  return decodeNativeHarnessRoutingSettings({
    configuration: {
      slots: [
        { id: builder, candidates: [candidate(first, "claude-sonnet-4", "medium")] },
        {
          id: reviewer,
          candidates: [candidate(second, "gpt-5", "high"), candidate(first, "claude-sonnet-4")],
        },
        { id: quick, candidates: [candidate(first, "claude-haiku-4")] },
        { id: deep, candidates: [candidate(first, "claude-opus-4", "high")] },
      ],
      jobSlots: [],
    },
    version: 1,
    updatedAt: VISUAL_NOW,
  });
}

const FLOWS: ReviewFlowsView = {
  kind: "review-flows",
  document: {
    flows: EXAMPLE_REVIEW_FLOWS,
    otherChecks: [
      {
        name: "Dependency check",
        when: "A dependency is added or its version changes.",
        modelRole: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
      },
    ],
  },
  version: 1,
  canChange: true,
};

const nativeHarnessClient: NativeHarnessClient = {
  routing: async () => modelRoles(),
  updateRouting: async () => ({ kind: "routing-settings", settings: modelRoles() }),
} as never;

const agentRunSettingsClient: AgentRunSettingsClient = {
  current: async () => ({ creationPosture: "automatic", version: 1, updatedAt: VISUAL_NOW }),
  update: async () => ({ creationPosture: "automatic", version: 1, updatedAt: VISUAL_NOW }),
} as never;

const reviewFlowsClient: ReviewFlowsRecordClient = {
  read: async () => FLOWS,
  change: async () => FLOWS,
};

const checkoutThreadController: CheckoutThreadController = {
  status: "ready",
  client: {},
  bootstrap: {
    settings: {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      version: 1,
      updatedAt: VISUAL_NOW,
    },
    threads: [],
    checkouts: [],
    activity: [],
  },
  updateSettings: async () => true,
} as never;

/**
 * UI's Live QA, the box the scene list presses: the last flow's last stage,
 * done by a role two other flows name, so the picture holds all four strips
 * with the opened stage under the last.
 */
const OPENED_STAGE = '[data-stage="flow-3-2-0"]';

/** Model roles with models is a long section; the picture starts at Review flows. */
async function reviewFlowsInView(): Promise<void> {
  await drawn(OPENED_STAGE)();
  // Scrolling every ancestor would also move the window under the toolbar.
  const options = { block: "start", container: "nearest" } as const;
  document.querySelector(".review-flows")?.scrollIntoView(options);
}

function ReviewFlowsScene(props: { readonly rolesClient?: NativeHarnessClient }) {
  return (
    <SettingsView
      agentRunSettingsClient={agentRunSettingsClient}
      checkoutThreadController={checkoutThreadController}
      initialDeepLink={{ section: "orchestration" }}
      nativeBoundsAvailable
      nativeHarnessClient={props.rolesClient ?? nativeHarnessClient}
      onResetLayout={noop}
      onResetNativeBounds={noop}
      onSearchChange={noop}
      onSettingsChange={noop}
      providerController={providerController()}
      reviewFlowsClient={reviewFlowsClient}
      search=""
      settings={defaultShellSettings()}
      sidebarVibrancySupported
    />
  );
}

/** What a window reads of the roles on a new computer, where none is chosen. */
const NO_ROLES = {
  perThread: false,
  settings: "thread-model",
  rolesSetUp: false,
  builderSetUp: false,
} as const;

/** The same page there: Automatic worker review asks for a Builder first. */
function CoordinatorsScene() {
  const none = { ...modelRoles(), configuration: { slots: [], jobSlots: [] } };
  return (
    <AgentsModelSettingsContext value={NO_ROLES}>
      <ReviewFlowsScene rolesClient={{ ...nativeHarnessClient, routing: async () => none }} />
    </AgentsModelSettingsContext>
  );
}

const PROJECT = "33333333-3333-4333-8333-333333333333";

/** The roles above, with a second model Settings lists for Hard problems. */
function routingRoles(): NativeHarnessRoutingSettings {
  const roles = modelRoles();
  const second = decodeNativeHarnessSlotCandidate(
    candidate(USAGE_LIMIT_ACCOUNTS[2], "gpt-5", "high"),
  );
  return {
    ...roles,
    configuration: {
      ...roles.configuration,
      slots: roles.configuration.slots.map((slot) =>
        slot.id === deep ? { ...slot, candidates: [...slot.candidates, second] } : slot,
      ),
    },
  };
}

/** The Project chose Hard problems for itself; every other role is Settings'. */
const routingClient: CoordinatorModelRoutingDialogProps["client"] = {
  routing: async () => routingRoles(),
  updateRouting: async () => ({ kind: "routing-settings", settings: routingRoles() }),
  projectRoutingState: async () => ({
    override: decodeNativeHarnessProjectRoutingOverride({
      projectId: PROJECT,
      configuration: {
        slots: [{ id: deep, candidates: [candidate(USAGE_LIMIT_ACCOUNTS[2], "gpt-5", "high")] }],
        jobSlots: [],
      },
      version: 1,
      updatedAt: VISUAL_NOW,
    }),
    version: 1,
  }),
};

/** The dialog's roles are a long list; the picture ends on the flows. */
async function modelRoutingEndInView(): Promise<void> {
  await drawn(".coordinator-model-routing__row")();
  const body = document.querySelector(".coordinator-model-routing__body");
  body?.scrollTo({ top: body.scrollHeight });
}

/**
 * A coordinator's Model routing dialog: Hard problems on the list the Project
 * chose, the Reviewer on a list of the coordinator's own, then Review flows
 * and a Default flow the coordinator named. The Project conversation keeps no
 * choices, so its own dialog reads the Project's and offers no change.
 */
function ModelRoutingScene(props: Pick<CoordinatorModelRoutingDialogProps, "keepsNone">) {
  const [first, , second] = USAGE_LIMIT_ACCOUNTS;
  const controller = providerController();
  const choices = decodeCoordinatorChoices({
    modelRoles: [
      {
        id: reviewer,
        candidates: [candidate(first, "claude-sonnet-4"), candidate(second, "gpt-5", "high")],
      },
    ],
    defaultFlow: "Security",
  });
  return (
    <CoordinatorModelRoutingDialog
      {...props}
      choices={props.keepsNone === undefined ? choices : undefined}
      client={routingClient}
      groups={modelRolePickerGroups(controller)}
      hostId={LOCAL_HOST_ID}
      onClose={noop}
      onEditInSettings={noop}
      onSave={async () => ({ status: "ok" })}
      projectId={PROJECT}
      projectReviewFlowsOff={false}
      readiness={nativeHarnessReadinessById(modelRoleProviderOptions(controller))}
      reviewFlowsClient={reviewFlowsClient}
      serverUrl="http://127.0.0.1:1"
      title="Backlog"
      windowCapability="visual-check"
    />
  );
}

/** The roles and flows as a paired browser's Orchestration draws them, with its own field sizes. */
function RemoteReviewFlowsScene() {
  const controller = providerController();
  return (
    <div className="visual-check__pane">
      <main className="remote-shell">
        <section aria-label="Computer settings" className="remote-shell__device-panel min-w-0">
          <div className="settings-section-stack" id="settings-remote-orchestration">
            <OrchestrationRolesAndFlows
              agentRunSettingsClient={agentRunSettingsClient}
              focusedSetting={undefined}
              groups={modelRolePickerGroups(controller)}
              hostId={LOCAL_HOST_ID}
              onOpenModelEndpoints={noop}
              onVerifyTools={controller.verifyModelTools}
              providers={modelRoleProviderOptions(controller)}
              reviewFlowsClient={reviewFlowsClient}
              routingClient={nativeHarnessClient}
            />
          </div>
        </section>
      </main>
    </div>
  );
}

/** What new folder threads start with on that computer: a level whose sentence is a long one. */
const folderSettings: FolderSettingsController = {
  status: "ready",
  settings: { defaultAccess: "auto-accept-edits", version: 1, updatedAt: VISUAL_NOW } as never,
  message: undefined,
  busy: false,
  update: async () => true,
};

/** Folder threads stand in a closed fold: it is opened, and the page stays at its start. */
async function threadAccessDrawn(): Promise<void> {
  await drawn('[data-setting-id="checkout-default-access"]')();
  const row = document.querySelector('[data-setting-id="folder-default-access"]');
  const fold = row?.closest("details");
  if (fold != null) fold.open = true;
}

/** Settings › Threads on a computer that answers, whose Access rows no other scene draws. */
function ThreadAccessScene() {
  return (
    <SettingsView
      checkoutThreadController={checkoutThreadController}
      folderSettings={folderSettings}
      initialDeepLink={{ section: "threads" }}
      nativeBoundsAvailable
      onResetLayout={noop}
      onResetNativeBounds={noop}
      onSearchChange={noop}
      onSettingsChange={noop}
      search=""
      settings={defaultShellSettings()}
      sidebarVibrancySupported
    />
  );
}

/** Providers & Models with one model endpoint, which is what the Advisor waits for. */
function AdvisorScene() {
  const controller = providerController();
  const [account] = USAGE_LIMIT_ACCOUNTS;
  const endpoint = {
    ...account,
    id: "44444444-4444-4444-8444-444444444444",
    displayName: "Local models",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "http://localhost:1234/v1",
      models: [],
    },
  } as never;
  return (
    <SettingsView
      checkoutThreadController={checkoutThreadController}
      initialDeepLink={{ section: "providers" }}
      nativeBoundsAvailable
      nativeHarnessClient={nativeHarnessClient}
      onResetLayout={noop}
      onResetNativeBounds={noop}
      onSearchChange={noop}
      onSettingsChange={noop}
      providerController={{ ...controller, instances: [...controller.instances, endpoint] }}
      search=""
      settings={defaultShellSettings()}
      sidebarVibrancySupported
    />
  );
}

/** Models is shut until its row is pressed, and is far down the page. */
/** Opens one of the Project page's tabs, as a person does. */
async function projectPageTab(name: string): Promise<void> {
  await drawn('.project-overview__parts [role="tab"]')();
  for (const tab of document.querySelectorAll<HTMLElement>(
    '.project-overview__parts [role="tab"]',
  )) {
    if (tab.textContent === name && tab.getAttribute("aria-selected") !== "true") tab.click();
  }
}

async function projectMemoryInView(): Promise<void> {
  await projectPageTab("Memory");
  await drawn(".project-overview__memory .memory-row")();
}

/** Opens one of the rows on the page's Settings tab. */
async function projectPageRow(label: string): Promise<void> {
  await projectPageTab("Settings");
  const row = `button[aria-label="Manage ${label}"]`;
  await drawn(row)();
  const toggle = document.querySelector<HTMLElement>(row);
  // The scene settles twice under StrictMode, and a second press would shut it.
  if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
}

async function projectModelsInView(): Promise<void> {
  await projectPageRow("Models");
  await drawn(".project-model-roles__choice")();
  document.querySelector(".project-model-roles")?.scrollIntoView({ block: "start" });
}

/** The workers' part of the Project's row, down to the review that waits on a Builder. */
async function projectWorkersInView(): Promise<void> {
  await projectPageRow("Coordinator and workers");
  await drawn('[aria-label="Automatic worker review"] .code-project-planner__controls > button')();
}

async function projectReviewerInView(): Promise<void> {
  await projectPageRow("Pull request reviewer");
  await drawn(".pr-reviewer-settings__rows .callout")();
  document.querySelector(".pr-reviewer-settings__rows")?.scrollIntoView({ block: "center" });
}

/** What the host answers for a Project whose pull requests live on GitLab, beside what is saved. */
function reviewerOnGitlab(saved?: PullRequestReviewProjectView) {
  return {
    ...pullRequestReviewClient(),
    queryProject: () =>
      Promise.reject(
        Object.assign(new Error("The reviewer does not run on GitLab merge requests yet."), {
          reason: "unsupported",
          saved,
        }),
      ),
  };
}

const REVIEWER_ON_GITLAB = reviewerOnGitlab();

/** The same Project, whose reviewer was turned on before it moved there. */
const REVIEWER_LEFT_ON_GITLAB = reviewerOnGitlab(
  decodePullRequestReviewProjectView({
    settings: {
      projectId: PROJECT,
      enabled: true,
      route: { providerInstanceId: USAGE_LIMIT_ACCOUNTS[2]?.id, modelId: "gpt-5" },
      postSummaryComment: true,
      version: 1,
    },
    offeredReviewers: [],
  }),
);

/** The Project page on a computer with no model roles. */
function ProjectWorkersScene() {
  return (
    <AgentsModelSettingsContext value={NO_ROLES}>
      <ProjectPageScene />
    </AgentsModelSettingsContext>
  );
}

/** A Project's page over the same providers, for its Models. */
function ProjectModelsScene() {
  const controller = providerController();
  return (
    <ProjectPageScene
      modelRoles={{
        client: { ...routingClient, setProjectRouting: async () => await new Promise(() => {}) },
        hostId: LOCAL_HOST_ID,
        groups: modelRolePickerGroups(controller),
        readiness: nativeHarnessReadinessById(modelRoleProviderOptions(controller)),
      }}
      reviewFlowsSettings={checkoutThreadController}
    />
  );
}

export const REVIEW_FLOWS_RENDERERS = [
  {
    id: "settings-review-flows",
    render: () => <ReviewFlowsScene />,
    settled: reviewFlowsInView,
  },
  {
    id: "settings-coordinators",
    render: () => <CoordinatorsScene />,
    settled: drawn(
      '[data-setting-id="code-coordinator-auto-review"] .setrow-control .row > button',
    ),
  },
  {
    id: "settings-threads-access",
    render: () => <ThreadAccessScene />,
    settled: threadAccessDrawn,
  },
  {
    id: "coordinator-model-routing",
    render: () => <ModelRoutingScene />,
    settled: modelRoutingEndInView,
  },
  {
    id: "coordinator-model-routing-read-only",
    render: () => <ModelRoutingScene keepsNone="project-conversation" />,
    settled: drawn(".coordinator-model-routing__row"),
  },
  {
    id: "remote-review-flows",
    render: () => <RemoteReviewFlowsScene />,
    settled: reviewFlowsInView,
  },
  {
    id: "settings-advisor",
    render: () => <AdvisorScene />,
    settled: drawn('[data-setting-id="advisor"]'),
  },
  {
    id: "project-page-models",
    render: () => <ProjectModelsScene />,
    settled: projectModelsInView,
  },
  {
    id: "project-page-memory",
    render: () => <ProjectModelsScene />,
    settled: projectMemoryInView,
  },
  {
    id: "project-page-workers",
    render: () => <ProjectWorkersScene />,
    settled: projectWorkersInView,
  },
  {
    id: "project-page-reviewer-gitlab",
    render: () => <ProjectPageScene pullRequestReviewClient={REVIEWER_ON_GITLAB} />,
    settled: projectReviewerInView,
  },
  {
    id: "project-page-reviewer-gitlab-on",
    render: () => <ProjectPageScene pullRequestReviewClient={REVIEWER_LEFT_ON_GITLAB} />,
    settled: projectReviewerInView,
  },
];
