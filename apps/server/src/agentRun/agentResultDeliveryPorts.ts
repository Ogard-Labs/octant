import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeCodeOperationId,
  decodeThreadId,
  type ThreadId,
  decodeProviderSessionId,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  type AgentRun,
  type AgentRunId,
  type CodeEvidenceReference,
  type CodeOperationCommand,
  type CodeOperationResult,
  type ThreadWithCheckout,
  type WindowId,
  type ThreadWithFolderGrant,
  type FolderTurnLookupResult,
} from "@octant/contracts";
import { OCTANT_HARNESS_OFF_MESSAGE } from "@octant/domain/octant-harness-policy";
import { Effect } from "effect";
import { folderTurnAuthorityFor, staleFolderTurnDeferral } from "../folder/folderTurnAuthority";
import type { LiveTurnConnection } from "../liveTurn/liveTurnRegistry";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { CheckoutThreadServiceError } from "../checkout/checkoutThreadService";
import { FolderTurnServiceError } from "../folder/folderTurnService";
import { agentResultDeliveryReceipt } from "./agentResultDeliveryBatch";
import {
  agentResultDeliveryBatchPrompt,
  type AgentRunFromSideTask,
} from "./agentResultDeliveryPrompt";
import type { AgentResultDeliveryModePort } from "./agentResultDeliveryService";

/**
 * What a delivery asks of the host. A child's result is owed to its parent by
 * the host, so delivery runs under the host scope: it once borrowed whichever
 * local window was registered, deferring forever with none open and otherwise
 * acting under that window's identity and, for Code, its Project binding.
 */
export interface AgentResultDeliveryPortDependencies {
  readonly uuid: () => string;
  readonly resultText: (runId: AgentRunId) => string | undefined;
  /**
   * Whether the person started this run from a side task the parent offered,
   * so its result is not worded as one the parent's agent delegated. Absent
   * reads every run as delegated.
   */
  readonly startedFromSideTask?: AgentRunFromSideTask;
}

const deliveryMark = (runs: ReadonlyArray<AgentRun>, run: AgentRun) => ({
  kind: "agent-result" as const,
  runId: run.id,
  runIds: runs.map((child) => child.id),
  runGenerations: runs.map((child) => ({
    runId: child.id,
    generation: child.generation ?? 1,
  })),
});

const refusalDetail = (error: unknown): string =>
  error instanceof Error ? error.message : "The delivery could not be admitted.";

/**
 * Octant Harness being off is waited out: a refusal would settle the result as
 * failed, and turning the harness on again could no longer deliver it. A Work
 * or Code parent runs on its own account alone, so `accountRefusal` reads that
 * account first and nothing is staged for a turn that cannot start. Chat names
 * none, since its pool or fallback may take the turn on another account, and
 * goes by what the turn's own admission answers.
 */
export function holdWhileHarnessOff(
  port: AgentResultDeliveryModePort,
  accountRefusal?: (parentThreadId: string) => string | undefined,
): AgentResultDeliveryModePort {
  return {
    inspect: port.inspect,
    dispatch: async (runs) => {
      const parent = runs[0]?.parentThreadId;
      const refusal = parent === undefined ? undefined : accountRefusal?.(String(parent));
      if (refusal !== undefined) return { kind: "deferred", detail: refusal };
      const result = await port.dispatch(runs);
      return result.kind === "refused" && result.detail === OCTANT_HARNESS_OFF_MESSAGE
        ? { kind: "deferred", detail: result.detail }
        : result;
    },
  };
}

/**
 * A Work parent takes the result as one ordinary turn. The turn path rereads
 * the thread and its active Project; it does not read the mode switch, which
 * an open window used to stand in for, so the host asks the switch itself.
 * Work being off is waited out rather than failed: turning a mode off never
 * discards its data, and the result lands once Work is back on.
 */
export function createFolderAgentResultDeliveryPort(
  input: AgentResultDeliveryPortDependencies & {
    readonly isEnabled: () => boolean;
    readonly readThread: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
    /** Whether a turn, or anything else that ends by itself, holds the thread now. */
    readonly busy: (threadId: ThreadId) => boolean;
    readonly startFirstTurn: (
      windowId: WindowId,
      input: unknown,
    ) => Promise<FolderTurnLookupResult>;
  },
): AgentResultDeliveryModePort {
  return {
    inspect: async (run) =>
      input.readThread(decodeThreadId(String(run.parentThreadId))) === undefined
        ? { kind: "invalid", detail: "The parent thread is gone." }
        : { kind: "ready" },
    dispatch: async (runs) => {
      const run = runs[0];
      if (run === undefined) return { kind: "refused", detail: "No child results were supplied." };
      const delivery = deliveryMark(runs, run);
      if (!input.isEnabled()) {
        return { kind: "deferred", detail: "Folder threads are turned off on this host." };
      }
      const thread = input.readThread(decodeThreadId(String(run.parentThreadId)));
      if (thread === undefined || thread.bindingRevisionId === undefined) {
        return { kind: "refused", detail: "The parent thread is gone." };
      }
      // A parent a person marked Done takes no turn, but the result is still
      // owed: it waits, readable on the child's run, and lands as a turn once
      // the thread is reopened, whose commit wakes this delivery.
      if (thread.completionConfirmed === true) {
        return { kind: "deferred", detail: "The parent thread is marked Done." };
      }
      try {
        const result = await input.startFirstTurn(ROUTINE_HOST_SCOPE_ID, {
          kind: THREAD_COMMAND.folder.startTurn,
          requestId: decodeFolderTurnRequestId(input.uuid()),
          threadId: thread.id,
          turnId: decodeFolderTurnId(input.uuid()),
          prompt: agentResultDeliveryBatchPrompt(runs, input.resultText, input.startedFromSideTask),
          authority: folderTurnAuthorityFor(thread),
          delivery,
        });
        return result.kind === "accepted"
          ? agentResultDeliveryReceipt(
              delivery,
              result.turn.delivery?.kind === "agent-result" ? result.turn.delivery : undefined,
            )
          : {
              kind: "refused",
              detail:
                "message" in result && typeof result.message === "string"
                  ? result.message
                  : "The delivery was not admitted.",
            };
      } catch (error) {
        if (error instanceof FolderTurnServiceError && error.failure.category === "stale") {
          return staleFolderTurnDeferral({
            refusal: error.failure.message,
            offeredTo: thread,
            now: input.readThread(thread.id),
            busy: input.busy(thread.id),
          });
        }
        // Marked Done while the turn was prepared: a refusal here would settle
        // the result as failed, and reopening could no longer deliver it.
        if (input.readThread(thread.id)?.completionConfirmed === true) {
          return { kind: "deferred", detail: "The parent thread is marked Done." };
        }
        return { kind: "refused", detail: refusalDetail(error) };
      }
    },
  };
}

/**
 * A Code parent takes the result as one provider turn. Staging and admission
 * both authorize the host scope through checkout Project access, which reaches
 * only an active checkout Project, so an inactive one refuses the delivery.
 */
export function createCheckoutAgentResultDeliveryPort(
  input: AgentResultDeliveryPortDependencies & {
    readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
    /** Whether the thread's session is being compacted, which holds every new turn. */
    readonly compacting?: (threadId: ThreadId) => boolean;
    readonly stageEvidence?: (
      windowId: WindowId,
      threadId: ThreadId,
      text: string,
    ) => Promise<CodeEvidenceReference> | CodeEvidenceReference;
    readonly executeOperation?: (
      windowId: WindowId,
      command: CodeOperationCommand,
    ) => Promise<CodeOperationResult> | CodeOperationResult;
  },
): AgentResultDeliveryModePort {
  return {
    inspect: async (run) =>
      input.readThread(decodeThreadId(String(run.parentThreadId))) === undefined
        ? { kind: "invalid", detail: "The parent thread is gone." }
        : { kind: "ready" },
    dispatch: async (runs) => {
      const run = runs[0];
      if (run === undefined) return { kind: "refused", detail: "No child results were supplied." };
      const delivery = deliveryMark(runs, run);
      const thread = input.readThread(decodeThreadId(String(run.parentThreadId)));
      if (
        thread === undefined ||
        input.stageEvidence === undefined ||
        input.executeOperation === undefined
      ) {
        return { kind: "refused", detail: "The parent thread is gone." };
      }
      // The result waits the compaction out rather than being spent on a
      // refused turn; it is offered again when the compaction ends.
      if (input.compacting?.(thread.id) === true) {
        return {
          kind: "deferred",
          detail: "The parent thread's session is being compacted.",
          parentRunning: true,
        };
      }
      try {
        const prompt = await input.stageEvidence(
          ROUTINE_HOST_SCOPE_ID,
          thread.id,
          agentResultDeliveryBatchPrompt(runs, input.resultText, input.startedFromSideTask),
        );
        const result = await input.executeOperation(ROUTINE_HOST_SCOPE_ID, {
          kind: "start-provider-turn",
          operationId: decodeCodeOperationId(input.uuid()),
          threadId: thread.id,
          checkoutId: thread.checkoutId,
          sessionId: decodeProviderSessionId(input.uuid()),
          prompt,
          delivery,
        });
        return result.kind === "provider-turn-state" &&
          (result.state === "running" || result.state === "waiting" || result.state === "completed")
          ? agentResultDeliveryReceipt(
              delivery,
              result.delivery?.kind === "agent-result" ? result.delivery : undefined,
            )
          : {
              kind: "refused",
              detail:
                result.kind === "provider-turn-state" && result.failure !== undefined
                  ? result.failure.message
                  : "The delivery was not admitted.",
            };
      } catch (error) {
        // A compaction that began while the result was being staged refuses
        // the turn as `waiting`, and the result waits it out. The refusal
        // says so itself: by now the compaction may already have ended.
        if (error instanceof CheckoutThreadServiceError && error.failure.category === "waiting") {
          return { kind: "deferred", detail: error.failure.message, parentRunning: true };
        }
        return { kind: "refused", detail: refusalDetail(error) };
      }
    },
  };
}

/**
 * Steers finished children's results into their parent's running turn, so
 * the parent's agent reads them now rather than after its turn ends. The
 * results are the same framed prompt a delivery turn would carry, and the
 * parent's taint is already recorded: every approval gate reads that mark
 * when it decides, so the rest of the turn acts as having read outside
 * content. A turn that marked itself as not covered by that mark alone, or a
 * runtime that takes no note or not one this long, leaves the delivery to
 * wait for a turn of its own.
 */
export function createAgentResultSteering(input: {
  readonly liveTurn: (threadId: string) => LiveTurnConnection | undefined;
  readonly resultText: (runId: AgentRunId) => string | undefined;
  /** Whether a run's words may join its parent's running turn (`createScopedSteering`). */
  readonly joins?: (run: AgentRun) => boolean;
  /** As the delivery ports read it: a steered result is worded the same way. */
  readonly startedFromSideTask?: AgentRunFromSideTask;
  /**
   * Records the steered results on the parent's running turn, so its
   * transcript shows them. Called only once the runtime took them; a record
   * that cannot be written leaves the results steered all the same.
   */
  readonly recordSteered?: (runs: ReadonlyArray<AgentRun>, message: string) => void;
}): (runs: ReadonlyArray<AgentRun>) => Promise<"steered" | "not-steered"> {
  return async (runs) => {
    const run = runs[0];
    if (run === undefined) return "not-steered";
    const live = input.liveTurn(String(run.parentThreadId));
    const steer = live?.connection.steer;
    if (live === undefined || steer === undefined || !live.takesSteeredResults) {
      return "not-steered";
    }
    const message = agentResultDeliveryBatchPrompt(
      runs,
      input.resultText,
      input.startedFromSideTask,
    );
    if (input.joins !== undefined && !runs.every(input.joins)) return "not-steered";
    const outcome = await Effect.runPromise(
      steer({ sessionId: live.sessionId, message, source: "agent-result" }).pipe(
        Effect.catch(() => Effect.succeed("unsupported" as const)),
      ),
    );
    if (outcome !== "steered") return "not-steered";
    try {
      input.recordSteered?.(runs, message);
    } catch {
      // The runtime already took the results; refusing now would deliver
      // them a second time as a turn of their own.
    }
    return "steered";
  };
}
