import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { unavailable } from "./moduleState";
import { AgentRunHierarchy } from "../agents/AgentRunHierarchy";
import { NativeHarnessSessionCard } from "../harness/NativeHarnessSessionCard";
import { decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { AgentsNetworkAccess } from "./AgentsNetworkAccess";

type Props = Pick<
  ThreadUtilityDockContentProps,
  | "agentRunClient"
  | "agentRunSettingsClient"
  | "coordinatorWorkers"
  | "nativeHarnessClient"
  | "onAgentViewRequestHandled"
  | "onOpenCoordinatorWorker"
  | "requestedAgentView"
  | "onReviewAgentChanges"
  | "subject"
>;

export default function AgentsModule(props: Props) {
  if (props.agentRunClient === undefined) {
    return unavailable("Agents", "Agents are not available in this thread.");
  }
  const networkAccess = (form: "row" | "alone") =>
    props.nativeHarnessClient === undefined || props.subject.mode !== "code" ? undefined : (
      <AgentsNetworkAccess
        client={props.nativeHarnessClient}
        form={form}
        threadId={props.subject.threadId}
      />
    );
  return (
    <>
      {props.nativeHarnessClient === undefined ? null : (
        <NativeHarnessSessionCard
          client={props.nativeHarnessClient}
          facts={networkAccess("row")}
          threadId={props.subject.threadId}
          withoutSession={networkAccess("alone")}
        />
      )}
      <AgentRunHierarchy
        client={props.agentRunClient}
        parentThreadId={decodeAgentRunParentThreadId(props.subject.threadId)}
        {...(props.subject.mode !== "code" || props.onReviewAgentChanges === undefined
          ? {}
          : { onReviewChanges: props.onReviewAgentChanges })}
        {...(props.requestedAgentView === undefined
          ? {}
          : { requestedView: props.requestedAgentView })}
        {...(props.onAgentViewRequestHandled === undefined
          ? {}
          : { onRequestedViewHandled: props.onAgentViewRequestHandled })}
        {...(props.coordinatorWorkers === undefined ? {} : { workers: props.coordinatorWorkers })}
        {...(props.onOpenCoordinatorWorker === undefined
          ? {}
          : { onOpenWorker: props.onOpenCoordinatorWorker })}
        {...(props.agentRunSettingsClient === undefined
          ? {}
          : { settingsClient: props.agentRunSettingsClient })}
      />
    </>
  );
}
