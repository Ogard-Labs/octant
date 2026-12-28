/**
 * Which journaled Code operation events are the thread's conversation moving.
 *
 * A checkout thread's turns are journaled beside the thread, on the operation
 * aggregate, together with everything the tools around the thread record: a
 * Git or Review read when a window opens it, terminal output, usage arriving
 * after a turn, the host marking a turn interrupted at a restart. Lists age
 * and order a thread by when it last moved and the inactivity rule counts from
 * the same time, so only a turn counts: the message that starts it, what the
 * agent writes, does and asks in it, the answer to an ask, a Stop, and the
 * turn's own result.
 */

import type { CodeOperationEvent } from "@octant/contracts/code-operation-events";

export function codeOperationEventIsTurnActivity(event: CodeOperationEvent): boolean {
  switch (event.kind) {
    case "conversation-turn-started":
    case "runtime-turn-started":
    case "provider-content":
    case "tool-activity":
    case "task-progress":
    case "task-list":
    case "child-activity":
    case "approval-requested":
    case "approval-reviewed":
    case "approval-answered":
    case "owner-approval-settled":
    case "input-requested":
    case "conversation-turn-stop-requested":
      return true;
    // An answer. The host settles an ask nobody answered when its turn ends
    // or a restart cuts it off, sometimes long after, and that moves nothing.
    case "input-settled":
      return event.resolution === "answered";
    // Only a turn's own result. Every other result answers a tool beside the
    // thread, and most of those are reads a window repeats while it is open.
    // The host also writes a turn's result itself, when it starts again and
    // finds a turn it never sent: that is the restart, not the thread moving.
    case "operation-result":
      return (
        event.result.kind === "provider-turn-state" && event.result.failure?.cause !== "restart"
      );
    // A terminal command, a test run and a Git operation report through this
    // state too, and the host writes it for a turn that a restart cut off.
    case "operation-state":
    // What the host records beside a turn, not the turn itself.
    case "conversation-turn-changed-files":
    case "conversation-turn-review-preview":
    case "conversation-turn-file-reviewed":
    case "file-change":
    case "diff":
    case "usage":
    case "reasoning-time":
    case "provider-limit":
    case "provider-retry":
    case "provider-session-ready":
    case "native-session-adopted":
    case "context-handoff-attached":
    case "fork-context-merged":
    case "fork-context-delivered":
    case "turn-loop-noticed":
    case "turn-loop-stopped":
    case "turn-stall-noticed":
    // The thread's terminal is the person's own shell beside the conversation.
    case "terminal-output":
    case "terminal-state-changed":
      return false;
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}

/**
 * When the last of these events was a turn moving, or `undefined` when none
 * was. Times are the host's canonical UTC stamps, which order as text.
 */
export function latestCheckoutTurnActivity<T extends string>(
  frames: Iterable<{ readonly occurredAt: T; readonly event: CodeOperationEvent }>,
): T | undefined {
  let latest: T | undefined;
  for (const frame of frames) {
    if (!codeOperationEventIsTurnActivity(frame.event)) continue;
    if (latest === undefined || frame.occurredAt > latest) latest = frame.occurredAt;
  }
  return latest;
}
