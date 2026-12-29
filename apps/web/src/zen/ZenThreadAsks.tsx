import type { AgentRunClient, AutomationClient } from "@octant/client-runtime";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { ServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import { decodeImageGenerationScopeId, type ImageGenerationProfileView } from "@octant/contracts";
import type { ThreadId } from "@octant/contracts/thread-id";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_STREAM_BY_ROUTE, type ThreadRoute } from "@octant/contracts/thread-route";
import { useMemo } from "react";
import { ThreadChildRunRequests } from "../agents/ChildRunRequests";
import { ThreadSubagentsProvider } from "../agents/threadSubagents";
import { RoutineProposalPrompt } from "../automation/RoutineProposalPrompt";
import type { CoordinatorWorkerRequestSource } from "../checkout/CoordinatorWorkerRequests";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { WorkerEscalationCards } from "../checkout/WorkerEscalationCards";
import { ExtensionToolApprovalPrompt } from "../extensions/ExtensionToolApprovalPrompt";
import { ThreadHarnessAsks } from "../harness/ThreadHarnessAsks";
import { useShownThreadHarnessRead } from "../harness/ThreadHarnessCards";
import { ServiceOfferPrompt } from "../offers/ServiceOfferPrompt";
import type { SidebarPendingRequestSource } from "../projects/sidebarPendingRequests";
import {
  ProjectMemoryProposalPrompt,
  type ProjectMemoryProposalClient,
} from "../projects/ProjectMemoryProposalPrompt";

/** What a thread's requests are read and answered through; one the window lacks leaves its kind out. */
export interface ZenThreadAskClients {
  readonly agentRunClient?: AgentRunClient;
  readonly automationClient?: AutomationClient;
  readonly extensionClient?: ExtensionClient;
  readonly imageGenerationProfiles?: ReadonlyArray<ImageGenerationProfileView>;
  readonly memoryProposalClient?: ProjectMemoryProposalClient;
  readonly nativeHarnessClient?: NativeHarnessClient;
  readonly serviceOfferClient?: ServiceOfferClient;
  /** The window's own list of what waits, the clients it answers through and the notice of text threads. */
  readonly windowRequests?: Pick<
    SidebarPendingRequestSource,
    "answerClients" | "shared" | "textRevision"
  >;
}

export interface ZenThreadAsksProps {
  readonly clients: ZenThreadAskClients;
  readonly keptIn: "project" | "thread";
  readonly mode: ThreadRoute;
  readonly threadId: ThreadId;
  /** What the turn of a coordinator's worker asks by itself; left out for any other thread. */
  readonly workerTurnAsks?: CheckoutThreadController["providerRequests"];
}

/**
 * What a thread on the Zen desk waits with beyond the cards its own view draws
 * there: the cards a pane draws in the same stack, answered through the same
 * clients. The view is not lent those clients, so a card on the desk grows no
 * other part of a pane.
 */
export function ZenThreadAsks(props: ZenThreadAsksProps) {
  const { clients } = props;
  const { agentRunClient, nativeHarnessClient, windowRequests } = clients;
  const threadId = String(props.threadId);
  return (
    <>
      <ExtensionToolApprovalPrompt
        client={clients.extensionClient}
        threadId={threadId}
        turnActive={false}
      />
      <RoutineProposalPrompt
        client={clients.automationClient}
        threadId={threadId}
        turnActive={false}
      />
      <ProjectMemoryProposalPrompt
        client={clients.memoryProposalClient}
        threadId={threadId}
        turnActive={false}
      />
      <ServiceOfferPrompt
        client={clients.serviceOfferClient}
        keptIn={props.keptIn}
        profiles={clients.imageGenerationProfiles ?? []}
        scopeId={decodeImageGenerationScopeId(threadId)}
        threadKind={THREAD_STREAM_BY_ROUTE[props.mode]}
        turnActive={false}
      />
      {nativeHarnessClient === undefined ? null : <ThreadHarnessAsks />}
      {props.workerTurnAsks === undefined || windowRequests === undefined ? null : (
        <WorkerQuestions
          asked={props.workerTurnAsks}
          threadId={props.threadId}
          windowRequests={windowRequests}
        />
      )}
      {nativeHarnessClient === undefined || agentRunClient === undefined ? null : (
        <SubagentRequests
          agentRunClient={agentRunClient}
          nativeHarnessClient={nativeHarnessClient}
          threadId={threadId}
        />
      )}
    </>
  );
}

const CHECKOUT_ONLY = [THREAD_ROUTE.checkout] as const;

/** What a coordinator's worker asked, from the list the window has read already. */
function WorkerQuestions(props: {
  readonly asked: CheckoutThreadController["providerRequests"];
  readonly threadId: ThreadId;
  readonly windowRequests: NonNullable<ZenThreadAskClients["windowRequests"]>;
}) {
  const { answerClients, shared } = props.windowRequests;
  const source = useMemo<CoordinatorWorkerRequestSource>(
    () => ({
      answerClients,
      feedRevision: 0,
      modes: CHECKOUT_ONLY,
      pendingRequestClient: answerClients.pendingRequestClient,
      settings: undefined,
      shared,
      workspace: undefined,
    }),
    [answerClients, shared],
  );
  return <WorkerEscalationCards asked={props.asked} source={source} threadId={props.threadId} />;
}

/**
 * What the thread's subagents ask. A pane keeps the list of its subagents read;
 * here that is read only while the session read above holds what one of them asks.
 */
function SubagentRequests(props: {
  readonly agentRunClient: AgentRunClient;
  readonly nativeHarnessClient: NativeHarnessClient;
  readonly threadId: string;
}) {
  const view = useShownThreadHarnessRead()?.view;
  const asked = [...(view?.approvals ?? []), ...(view?.questions ?? [])].some(
    (item) => item.status === "pending" && item.source !== undefined,
  );
  if (!asked) return null;
  return (
    <ThreadSubagentsProvider client={props.agentRunClient} threadId={props.threadId}>
      <ThreadChildRunRequests client={props.nativeHarnessClient} threadId={props.threadId} />
    </ThreadSubagentsProvider>
  );
}
