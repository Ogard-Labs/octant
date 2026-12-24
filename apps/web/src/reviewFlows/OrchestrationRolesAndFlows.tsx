import { useCallback, useState } from "react";
import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { AgentRunSettingsPanel } from "../agents/AgentRunSettingsPanel";
import {
  NativeHarnessRoutingPanel,
  type NativeHarnessProviderOption,
} from "../harness/NativeHarnessRoutingPanel";
import { nativeHarnessReadinessById } from "../harness/modelRoleOptions";
import { useModelRoleRouting, type ModelRoleRoutingClient } from "../harness/useModelRoleRouting";
import type { ModelToolVerification } from "../providers/useProviderController";
import { ReviewFlowsSection } from "./ReviewFlowsSection";
import { roleUse } from "./reviewFlowEdits";
import { useReviewFlowsRecord, type ReviewFlowsRecordClient } from "./useReviewFlowsRecord";

/**
 * Settings › Orchestration: Model roles, Review flows and Agents, in that
 * order, on this computer or on a paired one. A flow's stage names a model
 * role and edits its models, so the two sections share one reading of the
 * roles' record, and Model roles is told which flows name a role before the
 * person removes it. Review flows is told whether threads may start agents,
 * since a check by a role is one.
 */
export function OrchestrationRolesAndFlows(props: {
  readonly routingClient: ModelRoleRoutingClient;
  /** Absent where the page has no way to read this computer's flows. */
  readonly reviewFlowsClient: ReviewFlowsRecordClient | undefined;
  readonly agentRunSettingsClient: AgentRunSettingsClient | undefined;
  readonly hostId: string;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly providers: ReadonlyArray<NativeHarnessProviderOption>;
  readonly onOpenModelEndpoints?: () => void;
  readonly onVerifyTools?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => Promise<ModelToolVerification>;
  readonly focusedSetting: string | undefined;
}) {
  const routing = useModelRoleRouting(props.routingClient);
  const flows = useReviewFlowsRecord(props.reviewFlowsClient);
  const [agentsOn, setAgentsOn] = useState<boolean>();
  const document = flows.document;
  const flowsUsingRole = useCallback(
    (roleId: string) => {
      const use = roleUse(document, roleId);
      return [...use.flows, ...(use.otherChecks ? ["Outside the flows"] : [])];
    },
    [document],
  );
  const onPosture = useCallback(
    (posture: "automatic" | "off") => setAgentsOn(posture === "automatic"),
    [],
  );
  const shared = {
    groups: props.groups,
    hostId: props.hostId,
    ...(props.onVerifyTools === undefined ? {} : { onVerifyTools: props.onVerifyTools }),
  };
  return (
    <>
      <NativeHarnessRoutingPanel
        {...shared}
        flowsUsingRole={flowsUsingRole}
        focused={props.focusedSetting === "model-roles"}
        focusedHelpers={props.focusedSetting === "helpers-of-started-threads"}
        focusedAgentModels={props.focusedSetting === "agent-models-per-thread"}
        providers={props.providers}
        routing={routing}
        {...(props.onOpenModelEndpoints === undefined
          ? {}
          : { onOpenModelEndpoints: props.onOpenModelEndpoints })}
      />
      <ReviewFlowsSection
        {...shared}
        agentsOn={props.agentRunSettingsClient === undefined ? undefined : agentsOn}
        flows={flows}
        focusedSetting={props.focusedSetting}
        readiness={nativeHarnessReadinessById(props.providers)}
        routing={routing}
      />
      {props.agentRunSettingsClient === undefined ? null : (
        <AgentRunSettingsPanel
          client={props.agentRunSettingsClient}
          focused={props.focusedSetting === "subagent-creation-posture"}
          onCreationPostureChange={onPosture}
        />
      )}
    </>
  );
}
