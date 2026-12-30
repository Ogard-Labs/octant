import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeAgentRunId,
  decodeAgentRunParentThreadId,
  decodeProjectId,
  type AgentRun,
  type AgentRunId,
  type AgentRunLifecycleStatus,
  type AgentRunResultDeliveryOutcome,
  type ThreadRoute,
  type ProjectId,
} from "@octant/contracts";
import {
  MARKED_DELEGATION_QUESTION,
  startAgentRunDelegation,
  type AgentRunDelegationOptions,
  type AgentRunDelegationResult,
} from "../agentRun/agentRunDelegation";
import type { AgentRunDelegationGates } from "../agentRun/agentRunDelegationScope";
import type { AgentRunPersistenceService } from "../agentRun/agentRunPersistenceService";
import type { SideTaskAgentStart, SideTaskStartDependencies } from "./sideTaskStart";

/** A started agent as its run reads now, for the card that started it. */
export interface SideTaskAgentState {
  readonly status: AgentRunLifecycleStatus;
  /** How its result reached the offering thread, once the host settled that. */
  readonly resultDelivery?: AgentRunResultDeliveryOutcome;
}

/** Where the offering thread stands now, for the window that asks. */
interface SideTaskThreadStanding {
  /** The Project the thread is in now, which an offer made before a move no longer names. */
  readonly projectId?: ProjectId | undefined;
  /**
   * Whether the thread's own agent could put the outside-content question to
   * its person at the thread's level. A folder or checkout thread in Plan asks
   * nobody, so a yes on the card would start what that agent could not.
   */
  readonly personAnswersOutsideContent: boolean;
}

export interface SideTaskAgentPorts {
  /**
   * Reads the offering thread as admission does for a window: its mode, the
   * level it runs at and the Project it is in now.
   */
  readonly admission: Pick<AgentRunDelegationOptions["admission"], "authorizeCreation">;
  /**
   * The gates the offering thread's own agent meets when it delegates, for
   * this window. `askOutsideContent` is present only when the person's start
   * carried their yes to the outside-content question and the thread's own
   * agent could have asked it.
   */
  readonly gatesFor: (scope: {
    readonly windowId: string;
    readonly parentThreadId: string;
    readonly mode: ThreadRoute;
    readonly projectId?: ProjectId | undefined;
    readonly askOutsideContent?: (question: string, signal?: AbortSignal) => Promise<boolean>;
  }) => AgentRunDelegationGates & Pick<AgentRunDelegationOptions, "coordinatorScopeOrigin">;
  readonly orchestration: AgentRunDelegationOptions["orchestration"];
  readonly runs: Pick<AgentRunPersistenceService, "getById" | "getByRequestId">;
}

export interface SideTaskAgents extends Pick<
  SideTaskStartDependencies,
  "startAgent" | "startedAgent"
> {
  /** The run a started task names, or nothing once the host no longer holds it. */
  readonly agentState: (input: {
    readonly threadId: string;
    readonly runId: AgentRunId;
  }) => SideTaskAgentState | undefined;
}

/**
 * Starts the one agent a person may start by hand: an agent of the thread
 * that made the offer, with the brief that thread's agent wrote, whose result
 * goes back to that agent. The delegation is the thread agent's own: no role,
 * provider, model or level is named, so the agent runs where and at the level
 * a helper that thread delegated without them would. The run's request id is
 * the side task's id, which makes a repeated start the same run and lets a
 * run be traced to its offer.
 */
export function createSideTaskAgents(ports: SideTaskAgentPorts): SideTaskAgents {
  const runOf = (threadId: string, sideTaskId: string): AgentRun | undefined => {
    let run: AgentRun | undefined;
    try {
      run = ports.runs.getByRequestId(sideTaskId);
    } catch {
      return undefined;
    }
    return run !== undefined && String(run.parentThreadId) === threadId ? run : undefined;
  };
  return {
    startedAgent: ({ threadId, sideTaskId }) => {
      const run = runOf(threadId, sideTaskId);
      if (run === undefined) return undefined;
      return {
        runId: run.id,
        // A run admitted with the conversation records the blocks it was given.
        startedWith: run.routingReceipt.admittedContextBlocks === undefined ? "fresh" : "fork",
      };
    },
    startAgent: async ({ windowId, offer, task, includeConversation, allowOutsideContent }) => {
      const parentThreadId = String(offer.threadId);
      const standing = threadStanding(ports.admission, windowId, parentThreadId);
      const gates = ports.gatesFor({
        windowId,
        parentThreadId,
        mode: offer.mode,
        projectId: standing === undefined ? offer.projectId : standing.projectId,
        ...(allowOutsideContent && standing?.personAnswersOutsideContent === true
          ? { askOutsideContent: async () => true }
          : {}),
      });
      const result = await startAgentRunDelegation(
        {
          ...gates,
          orchestration: ports.orchestration,
          persistence: ports.runs,
          uuid: () => String(offer.id),
        },
        { task, ...(includeConversation ? { includeParentContext: true } : {}) },
      );
      if (result.status === "accepted") {
        return { kind: "started", runId: decodeAgentRunId(result.runId) };
      }
      return sideTaskAgentRefusal(result, includeConversation, standing);
    },
    agentState: ({ threadId, runId }) => {
      let run: AgentRun | undefined;
      try {
        run = ports.runs.getById(runId);
      } catch {
        return undefined;
      }
      if (run === undefined || String(run.parentThreadId) !== threadId) return undefined;
      return {
        status: run.lifecycleStatus,
        ...(run.resultDelivery === undefined ? {} : { resultDelivery: run.resultDelivery.outcome }),
      };
    },
  };
}

/**
 * The offering thread as admission reads it for a window, or nothing when the
 * window may not start an agent for it.
 */
function threadStanding(
  admission: SideTaskAgentPorts["admission"],
  windowId: string,
  parentThreadId: string,
): SideTaskThreadStanding | undefined {
  let parent: ReturnType<SideTaskAgentPorts["admission"]["authorizeCreation"]>;
  try {
    parent = admission.authorizeCreation({
      parentThreadId: decodeAgentRunParentThreadId(parentThreadId),
      windowId,
    });
  } catch {
    return undefined;
  }
  if (parent === undefined) return undefined;
  return {
    projectId:
      parent.parentRoute.projectId === undefined
        ? undefined
        : decodeProjectId(parent.parentRoute.projectId),
    // A text thread's grant is fixed at Plan and its turns still ask their
    // person. A folder or checkout thread in Plan has no ask, so its agent is
    // refused there and a click is too.
    personAnswersOutsideContent:
      parent.parentMode === THREAD_ROUTE.text || parent.liveAuthority.executionPolicy !== "plan",
  };
}

/** Refusals whose sentence the host already wrote for a person. */
const HOST_WORDED = new Set(["helper-runs-refused", "unavailable"]);

const START_OR_HERE = "Try again, or do it here.";

/**
 * A refusal's sentence for the person at the card. The delegation's own
 * messages are written for the thread's agent, so each reason is worded here
 * for someone who can change a setting, resume the thread, or do the task in
 * the thread instead.
 */
const REFUSAL_SENTENCES: ReadonlyMap<string, string> = new Map([
  [
    "creation-posture-off",
    "Agents are turned off. Turn them on in Settings → Orchestration → Agents, or do it here.",
  ],
  [
    "posture-rejected",
    "Agents are turned off. Turn them on in Settings → Orchestration → Agents, or do it here.",
  ],
  ["session-paused", "This thread is paused, so it starts no agent. Resume it, then start again."],
  ["helper-runs-refused", "This thread's provider or profile does not start agents. Do it here."],
  [
    "unauthorized",
    "This window cannot start an agent for this thread. Open the thread in this window, then start again.",
  ],
  ["unsupported", "This thread cannot run an agent for this task. Do it here."],
  ["unavailable", `An agent has nowhere to work for this thread right now. ${START_OR_HERE}`],
  ["stale", `The agent's workspace for this thread is out of date. ${START_OR_HERE}`],
  ["expired", `The agent's workspace for this thread expired. ${START_OR_HERE}`],
  ["unconfirmed", `The agent's workspace could not be confirmed. ${START_OR_HERE}`],
  ["foreign-thread", "The agent's workspace belongs to another thread. Do it here."],
  ["foreign-project", "The agent's workspace belongs to another Project. Do it here."],
  [
    "parent-checkout",
    "An agent needs its own worktree, and one could not be made for this thread. Do it here.",
  ],
  ["wider-than-parent", "An agent cannot be given more access than this thread has. Do it here."],
  [
    "delegate-routing-unavailable",
    "No model is set up to run an agent for this thread. Choose one in Settings, or do it here.",
  ],
  [
    "delegate-route-no-eligible-candidate",
    "No ready model can run an agent for this thread at its level. Check the provider in Settings, or do it here.",
  ],
  [
    "delegate-route-slot-empty",
    "No model is chosen for this thread's agents. Choose one in Settings, or do it here.",
  ],
  [
    "delegate-route-circuit-open",
    `The model for this thread's agents keeps failing and is held back for now. ${START_OR_HERE}`,
  ],
  [
    "delegate-route-approval-required",
    "The model for this thread's agents needs your approval in Settings first. Approve it, or do it here.",
  ],
  [
    "delegate-route-fallback-disabled",
    "The model for this thread's agents is not ready, and its fallback is turned off. Check Settings, or do it here.",
  ],
  [
    "delegate-target-unavailable",
    "The model for this thread's agents is not available at this thread's level. Check the provider in Settings, or do it here.",
  ],
  [
    "delegate-picked-model-unavailable",
    "The model you picked for this thread's agents cannot run one right now. Pick another in the model picker, or do it here.",
  ],
  [
    "limit-reached",
    "This thread cannot start another agent right now. Wait for one to finish, or do it here.",
  ],
]);

const OUTSIDE_CONTENT_UNANSWERABLE =
  "This thread has read outside content, and in Plan it cannot be allowed to start agents. Clear it from the Outside content row in Environment, or do it here.";

const CONVERSATION_NOT_INCLUDED =
  "This conversation could not be included for the agent. Start it without the conversation, or do it here.";

const FALLBACK_SENTENCE = `An agent could not be started for this side task. ${START_OR_HERE}`;

/**
 * Maps a refused delegation to what the card shows. Outside content is the
 * one refusal the person lifts from the card, so it carries the question the
 * thread's own agent would have asked, but only where that agent could have
 * asked it: the card never offers a yes the host would not take. Everything
 * else leaves the offer open with a sentence.
 */
export function sideTaskAgentRefusal(
  refusal: Extract<AgentRunDelegationResult, { readonly status: "refused" }>,
  includeConversation: boolean,
  standing: { readonly personAnswersOutsideContent: boolean } | undefined,
): Extract<SideTaskAgentStart, { readonly kind: "refused" }> {
  if (refusal.reason === "delegate-tainted") {
    if (standing === undefined) {
      return {
        kind: "refused",
        reason: "unavailable",
        message: REFUSAL_SENTENCES.get("unauthorized") ?? FALLBACK_SENTENCE,
      };
    }
    if (!standing.personAnswersOutsideContent) {
      return { kind: "refused", reason: "unavailable", message: OUTSIDE_CONTENT_UNANSWERABLE };
    }
    return { kind: "refused", reason: "outside-content", message: MARKED_DELEGATION_QUESTION };
  }
  const hostMessage = refusal.message?.trim();
  const message =
    HOST_WORDED.has(refusal.reason) && hostMessage !== undefined && hostMessage.length > 0
      ? hostMessage
      : refusal.reason === "invalid-delegation"
        ? includeConversation
          ? CONVERSATION_NOT_INCLUDED
          : FALLBACK_SENTENCE
        : (REFUSAL_SENTENCES.get(refusal.reason) ?? FALLBACK_SENTENCE);
  return { kind: "refused", reason: "unavailable", message };
}
