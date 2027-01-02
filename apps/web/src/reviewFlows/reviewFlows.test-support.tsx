import { vi } from "vitest";
import type {
  NativeHarnessRoutingConfiguration,
  NativeHarnessRoutingSettings,
  ProviderInstance,
  ProviderObservedState,
} from "@octant/contracts";
import type {
  ChangeReviewFlows,
  ReviewFlowsDocument,
  ReviewFlowsResult,
  ReviewFlowsView,
} from "@octant/contracts/review-flows";
import { buildModelPickerGroups } from "@octant/domain";
import { modelRoleNamesFor } from "@octant/domain/model-role-names";
import { checkReviewFlowsSave } from "@octant/domain/review-flows-policy";
import type { NativeHarnessProviderOption } from "../harness/NativeHarnessRoutingPanel";
import { useModelRoleRouting, type ModelRoleRoutingClient } from "../harness/useModelRoleRouting";
import { OctantButton } from "../ui/base/OctantButton";
import { ReviewFlowsSection } from "./ReviewFlowsSection";
import { EXAMPLE_REVIEW_FLOWS } from "./reviewFlowEdits";
import { useReviewFlowsRecord } from "./useReviewFlowsRecord";

export const hostId = "00000000-0000-0000-0000-000000000001";
const now = "2026-09-05T12:00:00.000Z";
export const endpointA = "10000000-0000-4000-8000-00000000000a";
export const endpointB = "10000000-0000-4000-8000-00000000000b";

export interface EndpointFixture {
  readonly id: string;
  readonly name: string;
  readonly driverKind?: "claude";
  /** An endpoint as the host reports it while Octant Harness is off. */
  readonly off?: true;
  readonly models: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly effort?: ReadonlyArray<string>;
  }>;
}

export const local: EndpointFixture = {
  id: endpointA,
  name: "Scribe Local",
  models: [
    { id: "scribe-2", name: "scribe-2" },
    { id: "scribe-2-mini", name: "scribe-2-mini" },
  ],
};

export const router: EndpointFixture = {
  id: endpointB,
  name: "Model router",
  models: [
    { id: "router-text", name: "router-text", effort: ["low", "high"] },
    { id: "router-vision", name: "router-vision" },
  ],
};

function instance(fixture: EndpointFixture): ProviderInstance {
  return {
    id: fixture.id,
    displayName: fixture.name,
    driverKind: fixture.driverKind ?? "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "http://127.0.0.1:11434/v1/",
      authentication: "none",
      protocol: "responses",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as unknown as ProviderInstance;
}

function observed(fixture: EndpointFixture): ProviderObservedState {
  return {
    instanceId: fixture.id,
    readiness: "ready",
    processState: "running",
    ...(fixture.off === true ? { threadsOff: "octant-harness-off" } : {}),
    models: fixture.models.map((model) => ({
      id: model.id,
      displayName: model.name,
      reasoning: "unsupported",
      inputModalities: ["text"],
      options:
        model.effort === undefined
          ? []
          : [{ id: "effort", displayName: "Effort", kind: "selection", values: model.effort }],
      source: "discovered",
      verification: "verified",
    })),
    capabilities: {
      streaming: "supported",
      resume: "unsupported",
      interruption: "supported",
      approvals: "unsupported",
      userQuestions: "unsupported",
      reasoning: "unsupported",
      usage: "supported",
      toolActivity: "supported",
      fileChanges: "unsupported",
      diffs: "unsupported",
      taskProgress: "unsupported",
      nativeChildAgents: "unsupported",
      harnessAutoReview: "unsupported",
      nativeAttachments: "unsupported",
      nativeWebResearch: "unsupported",
      appManagedTools: "supported",
      citations: "unsupported",
    },
    observedAt: now,
  } as unknown as ProviderObservedState;
}

export function endpoints(fixtures: ReadonlyArray<EndpointFixture>) {
  const groups = buildModelPickerGroups({
    instances: fixtures.map(instance),
    observedByInstance: new Map(
      fixtures.map((fixture) => [fixture.id as never, observed(fixture)] as const),
    ),
    mode: "chat",
    withThreadsOff: true,
  });
  const providers: ReadonlyArray<NativeHarnessProviderOption> = fixtures.map((fixture) => ({
    instanceId: fixture.id,
    label: fixture.name,
    modelCount: fixture.models.length,
    readiness: "ready",
  }));
  return { groups, providers };
}

export const candidate = (providerInstanceId: string, modelId: string, reasoning?: string) => ({
  hostId: hostId as never,
  providerInstanceId: providerInstanceId as never,
  modelId: modelId as never,
  ...(reasoning === undefined ? {} : { reasoning }),
});

export const routingSettings = (
  configuration: NativeHarnessRoutingConfiguration = { slots: [], jobSlots: [] },
  version = 1,
): NativeHarnessRoutingSettings => ({
  configuration,
  version: version as never,
  updatedAt: now as never,
});

/** Model roles with a Builder, a Reviewer that reasons high, and nothing else. */
export const someRoles = routingSettings({
  slots: [
    { id: "default" as never, candidates: [candidate(endpointA, "scribe-2")] },
    { id: "slow" as never, candidates: [candidate(endpointB, "router-text", "high")] },
  ],
  jobSlots: [],
});

type RoutingUpdate = Parameters<ModelRoleRoutingClient["updateRouting"]>[0];

/** A host's model roles as the page's client reads and saves them. */
export function routingClient(initial: NativeHarnessRoutingSettings = someRoles) {
  let current = initial;
  const updateRouting = vi.fn(async (input: RoutingUpdate) => {
    current = routingSettings(input.configuration, Number(current.version) + 1);
    return { kind: "routing-settings" as const, settings: current };
  });
  return { routing: vi.fn(async () => current), updateRouting };
}

export const exampleFlows: ReviewFlowsDocument = { flows: EXAMPLE_REVIEW_FLOWS, otherChecks: [] };

/**
 * A host's flows: it applies the rules the real host applies, so a refusal in
 * a test is one a person would meet.
 */
export function flowsClient(
  initial: ReviewFlowsDocument = exampleFlows,
  options: { readonly canChange?: boolean } = {},
) {
  let view: ReviewFlowsView = {
    kind: "review-flows",
    document: initial,
    version: 1,
    canChange: options.canChange ?? true,
  };
  const change = vi.fn(async (command: ChangeReviewFlows): Promise<ReviewFlowsResult> => {
    if (command.expectedVersion !== view.version) {
      return {
        kind: "review-flows-refused",
        reason: "stale-version",
        message: "The flows changed.",
      };
    }
    const verdict = checkReviewFlowsSave({
      stored: view.document,
      next: command.document as ReviewFlowsDocument,
      roleNames: modelRoleNamesFor({ slots: [] }),
    });
    if (verdict.kind === "refused") {
      const { kind: _kind, ...refusal } = verdict;
      return { kind: "review-flows-refused", ...refusal };
    }
    view = { ...view, document: verdict.document, version: view.version + 1 };
    return view;
  });
  return {
    read: vi.fn(async () => view),
    change,
    /** Another window saved first. */
    changeElsewhere(document: ReviewFlowsDocument) {
      view = { ...view, document, version: view.version + 1 };
    },
    saved: () => view.document,
  };
}

/** The section over its two records, with the Agents row its alert links to. */
export function ReviewFlowsHarness(props: {
  readonly flows: ReturnType<typeof flowsClient>;
  readonly routing: ReturnType<typeof routingClient>;
  readonly fixtures?: ReadonlyArray<EndpointFixture>;
  readonly agentsOn?: boolean;
  readonly focusedSetting?: string;
}) {
  const { groups } = endpoints(props.fixtures ?? [local, router]);
  const routing = useModelRoleRouting(props.routing);
  const flows = useReviewFlowsRecord(props.flows);
  return (
    <div>
      <ReviewFlowsSection
        agentsOn={props.agentsOn}
        flows={flows}
        focusedSetting={props.focusedSetting}
        groups={groups}
        hostId={hostId}
        routing={routing}
      />
      <div data-setting-id="subagent-creation-posture">
        <OctantButton>Let threads start agents</OctantButton>
      </div>
    </div>
  );
}
