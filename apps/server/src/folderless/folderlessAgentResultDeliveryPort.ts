import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeThreadId, type ThreadWithoutFolder } from "@octant/contracts";

import { agentResultDeliveryReceipt } from "../agentRun/agentResultDeliveryBatch";
import type { AgentResultDeliveryModePort } from "../agentRun/agentResultDeliveryService";
import {
  FolderlessThreadServiceError,
  type FolderlessThreadService,
} from "./folderlessThreadService";

/**
 * How a finished child's result reaches a Chat parent: one host-composed turn,
 * admitted through the ordinary Chat command path.
 *
 * The delivery names the parent at the version Chat checks against, the
 * thread aggregate's head, which every turn advances. The projected thread
 * row keeps the version of the last thread update instead, so once the parent
 * had taken a turn a delivery addressed with it was refused as "text thread
 * changed" and journaled as a failed delivery. A refusal that only says the
 * parent is busy or moved on is waited out, as Work does; the parent's next
 * commit or the retry cadence tries again.
 */
export function createFolderlessAgentResultDeliveryPort(input: {
  readonly readThread: (
    threadId: ReturnType<typeof decodeThreadId>,
  ) => ThreadWithoutFolder | undefined;
  readonly [THREAD_ROUTE.text]: Pick<FolderlessThreadService, "read" | "execute" | "isTurnActive">;
}): AgentResultDeliveryModePort {
  return {
    inspect: async (run) =>
      input.readThread(decodeThreadId(String(run.parentThreadId))) === undefined
        ? { kind: "invalid", detail: "The parent thread is gone." }
        : { kind: "ready" },
    dispatch: async (runs) => {
      const run = runs[0];
      if (run === undefined) return { kind: "refused", detail: "No child results were supplied." };
      const delivery = {
        kind: "agent-result" as const,
        runId: run.id,
        runIds: runs.map((child) => child.id),
        runGenerations: runs.map((child) => ({
          runId: child.id,
          generation: child.generation ?? 1,
        })),
      };
      const threadId = decodeThreadId(String(run.parentThreadId));
      if (input.readThread(threadId) === undefined) {
        return { kind: "refused", detail: "The parent thread is gone." };
      }
      try {
        const thread = input[THREAD_ROUTE.text].read(threadId).thread;
        const result = await input[THREAD_ROUTE.text].execute({
          kind: THREAD_COMMAND.text.deliverAgentResult,
          threadId: thread.id,
          expectedVersion: thread.version,
          runId: delivery.runId,
          runIds: delivery.runIds,
          runGenerations: delivery.runGenerations,
        });
        return agentResultDeliveryReceipt(
          delivery,
          result.kind === "turn-created" && result.turn.delivery?.kind === "agent-result"
            ? result.turn.delivery
            : undefined,
        );
      } catch (error) {
        if (
          error instanceof FolderlessThreadServiceError &&
          (error.failure.category === "waiting" || error.failure.category === "stale")
        ) {
          // `waiting` also covers a paused thread, which only the person can
          // change, so whether a turn is running is asked of the thread itself.
          return error.failure.category === "stale" ||
            input[THREAD_ROUTE.text].isTurnActive(threadId)
            ? { kind: "deferred", detail: "The parent thread is mid-turn.", parentRunning: true }
            : { kind: "deferred", detail: error.failure.message };
        }
        return {
          kind: "refused",
          detail: error instanceof Error ? error.message : "The delivery could not be admitted.",
        };
      }
    },
  };
}
