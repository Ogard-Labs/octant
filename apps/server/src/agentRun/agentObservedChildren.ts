import { recordProviderChildObservation } from "@octant/provider-sdk/child-observations";
import {
  type AgentObservedChild,
  type AgentRunId,
  type AgentRunParentThreadId,
  type ThreadRoute,
  type ProviderChildActivityEvent,
  type ProviderChildObservation,
  type ProviderChildObservationState,
} from "@octant/contracts";

/** Reads only reports already owned by an authorized turn or managed child. */
export function observedChildren(input: {
  readonly parentThreadId: AgentRunParentThreadId;
  readonly mode: ThreadRoute;
  readonly parentRunId?: AgentRunId;
  readonly states?: ReadonlyArray<ProviderChildObservationState>;
  readonly events?: ReadonlyArray<ProviderChildActivityEvent>;
  readonly truncated?: boolean;
  /**
   * Whether the thread's running turn can stop this child alone. Asked only
   * for a child that has not finished; absent, every child is read-only.
   */
  readonly stoppable?: (child: ProviderChildObservation) => boolean;
  /**
   * The further controls the running turn offers for this child (send it to
   * the background, message it). Asked only for a child that has not
   * finished; absent, none.
   */
  readonly steering?: (child: ProviderChildObservation) => ReadonlyArray<"background" | "message">;
}): {
  readonly observations: ReadonlyArray<AgentObservedChild>;
  readonly observationsTruncated: boolean;
} {
  let state: ProviderChildObservationState = { children: [], truncated: input.truncated ?? false };
  for (const snapshot of input.states ?? []) {
    if (snapshot.truncated) state = { ...state, truncated: true };
    for (const child of snapshot.children) {
      for (const entry of child.history) {
        state = recordProviderChildObservation(state, {
          ...entry,
          instanceId: child.providerInstanceId,
          sessionId: child.sessionId,
          childAgentId: child.childAgentId,
          ...(child.parentChildAgentId === undefined
            ? {}
            : { parentChildAgentId: child.parentChildAgentId }),
          ...(child.modelId === undefined ? {} : { modelId: child.modelId }),
          ...(child.task === undefined ? {} : { task: child.task }),
          // A snapshot keeps only the latest closing report and usage, so each
          // replayed entry carries them; the fold keeps the newest it sees.
          ...(child.finalSummary === undefined ? {} : { finalSummary: child.finalSummary }),
          ...(child.usage === undefined ? {} : { usage: child.usage }),
        });
      }
      if (child.historyStatus !== "partial") {
        state = {
          ...state,
          children: state.children.map((item) =>
            sameChild(item, child) && item.historyStatus !== "conflicted"
              ? {
                  ...item,
                  historyStatus: child.historyStatus,
                  ...(child.historyStatus === "conflicted"
                    ? { lifecycleStatus: "unknown" as const }
                    : {}),
                }
              : item,
          ),
        };
      }
    }
  }
  for (const event of input.events ?? []) state = recordProviderChildObservation(state, event);
  const observations: AgentObservedChild[] = [];
  for (const child of state.children) {
    const seen = new Set<string>([child.childAgentId]);
    let parent = child.parentChildAgentId;
    let lineageKnown = true;
    while (parent !== undefined) {
      if (seen.has(parent)) {
        lineageKnown = false;
        break;
      }
      seen.add(parent);
      const ancestor = state.children.find(
        (candidate) =>
          candidate.childAgentId === parent &&
          candidate.providerInstanceId === child.providerInstanceId &&
          candidate.sessionId === child.sessionId,
      );
      if (ancestor === undefined || ancestor.historyStatus === "conflicted") {
        lineageKnown = false;
        break;
      }
      parent = ancestor.parentChildAgentId;
    }
    if (!lineageKnown) continue;
    const running =
      child.lifecycleStatus !== "completed" &&
      child.lifecycleStatus !== "failed" &&
      child.historyStatus !== "conflicted";
    const steering = running ? (input.steering?.(child) ?? []) : [];
    observations.push({
      ...child,
      kind: "observed",
      control: running && input.stoppable?.(child) === true ? "stop" : "unavailable",
      ...(steering.length === 0 ? {} : { steering: [...steering] }),
      mode: input.mode,
      parentThreadId: input.parentThreadId,
      ...(input.parentRunId === undefined ? {} : { parentRunId: input.parentRunId }),
      observationId: JSON.stringify([
        input.mode,
        input.parentThreadId,
        input.parentRunId ?? null,
        child.providerInstanceId,
        child.sessionId,
        child.childAgentId,
      ]),
    });
  }
  return { observations, observationsTruncated: state.truncated };
}

function sameChild(a: ProviderChildObservation, b: ProviderChildObservation): boolean {
  return (
    a.providerInstanceId === b.providerInstanceId &&
    a.sessionId === b.sessionId &&
    a.childAgentId === b.childAgentId
  );
}
