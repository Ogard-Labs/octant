import {
  decodeUtcTimestamp,
  type AgentRunId,
  type MessageSender,
  type OctantMode,
  type SideTask,
  type SideTaskContext,
  type SideTaskOffer,
  type SideTaskResult,
} from "@octant/contracts";
import type { SideTaskStore } from "./sideTaskStore";

/** Where the offering turn stands: whether its reply has finished arriving. */
export type OfferingTurnStanding = "settled" | "running" | "not-found";

/** How "do it here" reached the offering thread, or why it did not. */
export type SideTaskHereOutcome =
  | { readonly kind: "sent" }
  | { readonly kind: "queued" }
  | { readonly kind: "unconfirmed" }
  | { readonly kind: "refused"; readonly message: string };

/** A prompt for a thread's next turn, sent on the confirming window. */
export interface SideTaskTurnInput {
  readonly windowId: string;
  readonly mode: OctantMode;
  readonly threadId: string;
  readonly prompt: string;
  /** The offering thread, whose agent wrote the prompt the person confirmed. */
  readonly sender?: MessageSender;
}

/** The agent an offer started, as the host's run records hold it. */
export interface SideTaskStartedAgent {
  readonly runId: AgentRunId;
  /** Whether the run was admitted with an excerpt of the offering conversation. */
  readonly startedWith: SideTaskContext;
}

/**
 * How starting an agent for an offer ended. `outside-content` is the one
 * refusal the person can lift from the card: its message is the question the
 * thread's own agent would have put to them. Every other refusal carries a
 * sentence the person can act on.
 */
export type SideTaskAgentStart =
  | { readonly kind: "started"; readonly runId: AgentRunId }
  | {
      readonly kind: "refused";
      readonly reason: "outside-content" | "unavailable";
      readonly message: string;
    };

export interface SideTaskStartDependencies {
  readonly store: Pick<SideTaskStore, "find" | "settle">;
  readonly offeringTurn: (input: {
    readonly mode: OctantMode;
    readonly threadId: string;
    readonly turnId: string;
  }) => OfferingTurnStanding;
  /**
   * The run this offer already started under the offering thread, if the host
   * holds one. A run's request id is the side task's id, so this finds a run
   * whose start was admitted before the host could journal it here.
   */
  readonly startedAgent: (input: {
    readonly threadId: string;
    readonly sideTaskId: string;
  }) => SideTaskStartedAgent | undefined;
  /**
   * Starts one agent of the offering thread on the confirming window, through
   * the same admission the thread's own agent meets when it delegates. The
   * run's request id is the side task's id. `allowOutsideContent` is the
   * person's yes to the outside-content question and is used only where that
   * question applies.
   */
  readonly startAgent: (input: {
    readonly windowId: string;
    readonly offer: SideTaskOffer;
    readonly task: string;
    readonly includeConversation: boolean;
    readonly allowOutsideContent: boolean;
  }) => Promise<SideTaskAgentStart>;
  /**
   * Gives the prompt to the offering thread itself: its next turn when it is
   * idle, or its message queue behind the turn that is running.
   */
  readonly continueHere: (input: SideTaskTurnInput) => Promise<SideTaskHereOutcome>;
  readonly clock: () => string;
}

/**
 * Offers being started or continued right now, so a second click is refused
 * rather than starting twice or sending twice.
 */
const settling = new Set<string>();

/** The longest task an agent run takes. */
const MAX_AGENT_TASK_LENGTH = 8_192;

/**
 * The agent's task: the offer's title, a blank line and its prompt, so every
 * surface that shows a run's task shows the title first. A prompt too long to
 * share the run's task bound with its title goes alone.
 */
export function sideTaskAgentTask(offer: Pick<SideTaskOffer, "title" | "prompt">): string {
  const titled = `${offer.title}\n\n${offer.prompt}`;
  return titled.length <= MAX_AGENT_TASK_LENGTH ? titled : offer.prompt;
}

type AgentSettlementPorts = Pick<SideTaskStartDependencies, "store" | "startedAgent" | "clock">;

/**
 * Journals that an offer started its agent. A journal that cannot be written
 * leaves the run as the record: the next start, "do it here" or dismissal
 * finds it by request id and journals it then.
 */
function recordAgentStarted(
  dependencies: Pick<SideTaskStartDependencies, "store" | "clock">,
  offer: SideTaskOffer,
  agent: SideTaskStartedAgent,
): void {
  try {
    dependencies.store.settle(String(offer.threadId), {
      kind: "agent-started",
      payload: {
        sideTaskId: offer.id,
        runId: agent.runId,
        startedWith: agent.startedWith,
        startedAt: decodeUtcTimestamp(dependencies.clock()),
      },
    });
  } catch {
    // The run exists either way; see above.
  }
}

/**
 * The agent an offer already started, checked before anything else an action
 * does. The journal names it once the start was recorded. The run is admitted
 * before that, so a host that stopped in between holds a run its offer still
 * reads as open: finding that run by its request id settles the offer as
 * started.
 */
function agentAlreadyStarted(
  dependencies: AgentSettlementPorts,
  task: SideTask,
): SideTaskStartedAgent | undefined {
  if (task.status === "started") {
    return task.startedRunId === undefined
      ? undefined
      : { runId: task.startedRunId, startedWith: task.startedWith ?? "fresh" };
  }
  if (task.status !== "offered") return undefined;
  const agent = dependencies.startedAgent({
    threadId: String(task.offer.threadId),
    sideTaskId: String(task.offer.id),
  });
  if (agent !== undefined) recordAgentStarted(dependencies, task.offer, agent);
  return agent;
}

function agentStarted(offer: SideTaskOffer, agent: SideTaskStartedAgent): SideTaskResult {
  return {
    kind: "side-task-agent-started",
    sideTaskId: offer.id,
    threadId: offer.threadId,
    runId: agent.runId,
    title: offer.title,
    startedWith: agent.startedWith,
  };
}

/**
 * Starts an offered side task as one agent of the offering thread. The
 * person's click is the confirmation, and it starts nothing the thread's own
 * agent could not have started at that moment: the agent runs at the thread's
 * level and passes the same admission. No thread is created, and the agent's
 * result comes back to the offering thread.
 *
 * A refused start leaves the offer open. A repeated start answers with the run
 * the first one made.
 */
export async function startSideTask(
  dependencies: SideTaskStartDependencies,
  input: {
    readonly threadId: string;
    readonly windowId: string;
    readonly sideTaskId: string;
    /** The person's choice on the card; the model's suggestion otherwise. */
    readonly context?: SideTaskContext | undefined;
    readonly allowOutsideContent?: boolean | undefined;
  },
): Promise<SideTaskResult> {
  const task = dependencies.store.find(input.threadId, input.sideTaskId);
  if (task === undefined) return refused(input.sideTaskId, "not-found");
  const offer = task.offer;
  const existing = agentAlreadyStarted(dependencies, task);
  if (existing !== undefined) return agentStarted(offer, existing);
  const key = `${input.threadId}:${input.sideTaskId}`;
  if (task.status !== "offered" || settling.has(key)) {
    return refused(input.sideTaskId, "already-settled");
  }
  const context = input.context ?? offer.context ?? "fresh";
  // The excerpt is read now, so it waits for the offering reply to finish and
  // then holds it. An offer that names no turn, or one whose turn is gone,
  // has no reply to wait for.
  if (
    context === "fork" &&
    offer.turnId !== undefined &&
    dependencies.offeringTurn({
      mode: offer.mode,
      threadId: String(offer.threadId),
      turnId: offer.turnId,
    }) === "running"
  ) {
    return refused(input.sideTaskId, "turn-running");
  }
  settling.add(key);
  try {
    const started = await dependencies
      .startAgent({
        windowId: input.windowId,
        offer,
        task: sideTaskAgentTask(offer),
        includeConversation: context === "fork",
        allowOutsideContent: input.allowOutsideContent === true,
      })
      .catch(
        (): SideTaskAgentStart => ({
          kind: "refused",
          reason: "unavailable",
          message: REFUSAL_MESSAGES["target-unavailable"],
        }),
      );
    if (started.kind === "started") {
      const agent = { runId: started.runId, startedWith: context };
      recordAgentStarted(dependencies, offer, agent);
      return agentStarted(offer, agent);
    }
    // A start that failed after its run was admitted still made the agent:
    // it is in the thread's Agents with its own state, and the offer is spent.
    const admitted = agentAlreadyStarted(dependencies, task);
    if (admitted !== undefined) return agentStarted(offer, admitted);
    return refused(
      input.sideTaskId,
      started.reason === "outside-content" ? "outside-content" : "target-unavailable",
      started.message,
    );
  } finally {
    settling.delete(key);
  }
}

/** An offer's prompt is the offering agent's text, sent because the person said so. */
function offeredBy(threadId: string, offer: SideTaskOffer): MessageSender {
  return {
    kind: "thread",
    threadId,
    ...(offer.projectId === undefined ? {} : { projectId: String(offer.projectId) }),
    confirmedByPerson: true,
  };
}

/**
 * "Do it here": the offering thread takes the work on itself. The prompt goes
 * out as its next turn, or waits in its message queue behind the running
 * one. Its durable claim precedes dispatch: a lost response or failed receipt
 * must never leave the offer available to deliver twice, even after restart.
 */
export async function continueSideTaskHere(
  dependencies: Pick<
    SideTaskStartDependencies,
    "store" | "startedAgent" | "continueHere" | "clock"
  >,
  input: { readonly threadId: string; readonly windowId: string; readonly sideTaskId: string },
): Promise<SideTaskResult> {
  const task = dependencies.store.find(input.threadId, input.sideTaskId);
  if (task === undefined) return refused(input.sideTaskId, "not-found");
  // An agent already runs this task; doing it here too would do it twice.
  if (agentAlreadyStarted(dependencies, task) !== undefined) {
    return refused(input.sideTaskId, "already-settled");
  }
  const key = `${input.threadId}:${input.sideTaskId}`;
  const unconfirmed = (): SideTaskResult => ({
    kind: "side-task-continued-here",
    sideTaskId: task.offer.id,
    threadId: task.offer.threadId,
    delivery: "unconfirmed",
  });
  if (task.status === "continued-here" && task.continuedDelivery === "unconfirmed")
    return unconfirmed();
  if (task.status !== "offered" || settling.has(key)) {
    return refused(input.sideTaskId, "already-settled");
  }
  const offer = task.offer;
  settling.add(key);
  try {
    try {
      const claimed = dependencies.store.settle(input.threadId, {
        kind: "continued-here",
        payload: {
          sideTaskId: offer.id,
          delivery: "unconfirmed",
          continuedAt: decodeUtcTimestamp(dependencies.clock()),
        },
      });
      if (claimed !== "settled") return refused(input.sideTaskId, "already-settled");
    } catch {
      return refused(
        input.sideTaskId,
        "target-unavailable",
        "The host could not record this action. Nothing was sent. Try again when storage is available.",
      );
    }
    const delivered = await dependencies
      .continueHere({
        windowId: input.windowId,
        mode: offer.mode,
        threadId: String(offer.threadId),
        prompt: offer.prompt,
        sender: offeredBy(input.threadId, offer),
      })
      .catch((): SideTaskHereOutcome => ({ kind: "unconfirmed" }));
    if (delivered.kind === "unconfirmed") return unconfirmed();
    if (delivered.kind === "refused") {
      try {
        const released = dependencies.store.settle(input.threadId, {
          kind: "continuation-refused",
          payload: { sideTaskId: offer.id, refusedAt: decodeUtcTimestamp(dependencies.clock()) },
        });
        if (released !== "settled") return unconfirmed();
      } catch {
        return unconfirmed();
      }
      return refused(input.sideTaskId, "target-unavailable", delivered.message);
    }
    try {
      const settled = dependencies.store.settle(input.threadId, {
        kind: "continued-here",
        payload: {
          sideTaskId: offer.id,
          delivery: delivered.kind,
          continuedAt: decodeUtcTimestamp(dependencies.clock()),
        },
      });
      if (settled !== "settled") return unconfirmed();
    } catch {
      return unconfirmed();
    }
    return {
      kind: "side-task-continued-here",
      sideTaskId: offer.id,
      threadId: offer.threadId,
      delivery: delivered.kind,
    };
  } finally {
    settling.delete(key);
  }
}

export function dismissSideTask(
  dependencies: Pick<SideTaskStartDependencies, "store" | "startedAgent" | "clock">,
  input: { readonly threadId: string; readonly sideTaskId: string },
): SideTaskResult {
  const task = dependencies.store.find(input.threadId, input.sideTaskId);
  if (task === undefined) return refused(input.sideTaskId, "not-found");
  // An agent already runs this task, so there is no offer left to dismiss.
  if (agentAlreadyStarted(dependencies, task) !== undefined) {
    return refused(input.sideTaskId, "already-settled");
  }
  // A start in flight owns the offer; dismissing under it would journal a
  // dismissal for an agent that is about to exist.
  if (settling.has(`${input.threadId}:${input.sideTaskId}`)) {
    return refused(input.sideTaskId, "already-settled");
  }
  const outcome = dependencies.store.settle(input.threadId, {
    kind: "dismissed",
    payload: { sideTaskId: task.offer.id, dismissedAt: decodeUtcTimestamp(dependencies.clock()) },
  });
  return outcome === "settled"
    ? { kind: "side-task-dismissed", sideTaskId: task.offer.id }
    : refused(input.sideTaskId, outcome === "not-found" ? "not-found" : "already-settled");
}

const REFUSAL_MESSAGES = {
  "not-found": "That side task is no longer offered on this thread.",
  "already-settled": "That side task was already started, continued here, or dismissed.",
  "target-unavailable":
    "An agent could not be started for this side task. Try again, or do it here.",
  "turn-running":
    "The reply this offer came from is still running. Include this conversation once the reply ends.",
  "outside-content":
    "This thread has read outside content, and its person has not yet allowed it to start agents.",
} as const;

function refused(
  sideTaskId: string,
  reason: keyof typeof REFUSAL_MESSAGES,
  message: string = REFUSAL_MESSAGES[reason],
): SideTaskResult {
  const trimmed = message.trim();
  return {
    kind: "side-task-refused",
    sideTaskId,
    reason,
    message: trimmed.length > 0 && trimmed.length <= 512 ? trimmed : REFUSAL_MESSAGES[reason],
  };
}
