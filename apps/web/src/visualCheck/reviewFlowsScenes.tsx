import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import {
  decodeProviderObservedState,
  LOCAL_HOST_ID,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type NativeHarnessRoutingSettings,
  type ProviderInstance,
} from "@octant/contracts";
import type { ReviewFlowsView } from "@octant/contracts/review-flows";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { CodeController } from "../code/useCodeController";
import type { ProviderController } from "../providers/useProviderController";
import { EXAMPLE_REVIEW_FLOWS } from "../reviewFlows/reviewFlowEdits";
import type { ReviewFlowsRecordClient } from "../reviewFlows/useReviewFlowsRecord";
import { SettingsView } from "../shell/SettingsView";
import { USAGE_LIMIT_ACCOUNTS, VISUAL_NOW } from "./fixtures";
import { drawn } from "./surfaceScenes";

/**
 * Settings › Orchestration with its review flows, drawn by the real page over
 * fixed data with no host behind it: the Coordinators settings, model roles
 * that have models, the four example flows with one stage opened, one check
 * outside the flows, and the Limits fold closed.
 */

const noop = (): void => undefined;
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
  } as unknown as ProviderController;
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
  return {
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
  } as unknown as NativeHarnessRoutingSettings;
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

const nativeHarnessClient = {
  routing: async () => modelRoles(),
  updateRouting: async () => ({ kind: "routing-settings", settings: modelRoles() }),
} as unknown as NativeHarnessClient;

const agentRunSettingsClient = {
  current: async () => ({ creationPosture: "automatic", version: 1, updatedAt: VISUAL_NOW }),
  update: async () => ({ creationPosture: "automatic", version: 1, updatedAt: VISUAL_NOW }),
} as unknown as AgentRunSettingsClient;

const reviewFlowsClient: ReviewFlowsRecordClient = {
  read: async () => FLOWS,
  change: async () => FLOWS,
};

const codeController = {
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
} as unknown as CodeController;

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

function ReviewFlowsScene() {
  return (
    <SettingsView
      agentRunSettingsClient={agentRunSettingsClient}
      codeController={codeController}
      initialDeepLink={{ section: "orchestration" }}
      nativeBoundsAvailable
      nativeHarnessClient={nativeHarnessClient}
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

export const REVIEW_FLOWS_RENDERERS = [
  {
    id: "settings-review-flows",
    render: () => <ReviewFlowsScene />,
    settled: reviewFlowsInView,
  },
];
