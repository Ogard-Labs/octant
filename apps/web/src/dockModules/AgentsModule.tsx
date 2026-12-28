import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import type { ReactNode } from "react";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { unavailable } from "./moduleState";
import { AgentRunHierarchy } from "../agents/AgentRunHierarchy";
import { NativeHarnessSessionCard } from "../harness/NativeHarnessSessionCard";
import { decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { AgentsNetworkAccess } from "./AgentsNetworkAccess";
import { ThreadUsedFact } from "../usage/threadUsageReading";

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
    return unavailable("agents", "This window can't read the thread's agents.");
  }
  const networkAccess = (form: "row" | "alone") =>
    props.nativeHarnessClient === undefined ||
    props.subject.mode !== THREAD_ROUTE.checkout ? undefined : (
      <AgentsNetworkAccess
        client={props.nativeHarnessClient}
        form={form}
        threadId={props.subject.threadId}
      />
    );
  const { nativeHarnessClient, subject } = props;
  const frame = (content: ReactNode, shows: "list" | "agent") => (
    <div className="tool-pane agents-tool">
      {nativeHarnessClient === undefined ? (
        content
      ) : (
        <NativeHarnessSessionCard
          asksOnly={shows === "agent"}
          client={nativeHarnessClient}
          facts={
            <>
              {/* The thread's figure under the name the composer's popover and
                  the Environment panel give it, not the session's own count. */}
              <ThreadUsedFact
                subjectId={subject.threadId}
                subjectType={THREAD_STREAM_BY_ROUTE[subject.mode]}
              />
              {networkAccess("row")}
            </>
          }
          threadId={subject.threadId}
          withoutSession={networkAccess("alone")}
        >
          {content}
        </NativeHarnessSessionCard>
      )}
    </div>
  );
  return (
    <AgentRunHierarchy
      client={props.agentRunClient}
      frame={frame}
      parentThreadId={decodeAgentRunParentThreadId(props.subject.threadId)}
      {...(props.subject.mode !== THREAD_ROUTE.checkout || props.onReviewAgentChanges === undefined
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
  );
}
