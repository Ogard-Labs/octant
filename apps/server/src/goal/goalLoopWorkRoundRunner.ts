import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type {
  WindowId,
  FolderThreadAccess,
  ThreadId,
  FolderTurnLookupResult,
  FolderTurnStreamFrame,
} from "@octant/contracts";
import { decodeThreadId, decodeFolderTurnRequestId } from "@octant/contracts";
import type { GoalLoopRoundOutcome } from "./goalLoopService";
import type { FolderTurnUsageStore } from "../folder/folderTurnUsageStore";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";

/** The folder turn surface the runner drives, narrowed to what a round needs. */
export interface GoalLoopFolderTurnPort {
  readonly startFirstTurn: (
    windowId: WindowId,
    command: unknown,
    options?: {
      readonly accessCeiling?: FolderThreadAccess;
      readonly admissionCurrent?: () => boolean;
    },
  ) => Promise<FolderTurnLookupResult>;
  readonly subscribe: (
    windowId: WindowId,
    threadId: ThreadId,
    afterSequence: number,
    signal: AbortSignal,
  ) => AsyncGenerator<FolderTurnStreamFrame>;
  /** The live feed cursor for a thread, so the runner subscribes from now. */
  readonly liveCursor: (threadId: ThreadId) => number;
}

/** Everything the runner needs to build the one turn a round is. */
export interface GoalLoopWorkRoundInput {
  readonly threadId: string;
  readonly objective: string;
  /** The round's effective authority: the loop's ceiling met with the thread's own. */
  readonly authority?: { readonly executionPolicy: string };
  /** Told what the turn has charged so far whenever the figure grows. */
  readonly onSpend?: (tokensSpent: number) => void;
}

export interface CreateGoalLoopWorkRoundRunnerOptions {
  readonly turns: GoalLoopFolderTurnPort;
  readonly usage: FolderTurnUsageStore;
  /** Builds the ordinary folder turn command for this thread and objective. */
  readonly command: (input: GoalLoopWorkRoundInput) => {
    readonly kind: typeof THREAD_COMMAND.folder.startTurn;
    readonly requestId: string;
    readonly threadId: string;
    readonly turnId: string;
    readonly prompt: string;
    readonly authority: Record<string, unknown>;
  };
  /**
   * Whether Work is still on. A round runs as the host, so no window stands
   * in for the mode switch; it is rechecked at the turn's admission so Work
   * turned off while the round was being prepared still refuses the turn.
   */
  readonly folderThreadsEnabled: () => boolean;
  readonly uuid: () => string;
  readonly now?: () => number;
}

const TERMINAL_TURN_STATUSES = new Set(["completed", "cancelled", "failed", "waiting"]);

/**
 * One goal-loop round is one ordinary folder turn, reported only once the turn
 * itself has settled.
 *
 * The previous wiring resolved when startFirstTurn accepted the turn, so the
 * round was journaled while the provider was still running and its spend was
 * recorded as zero. This runner waits for the same turn-settled frame the
 * renderer sees, so the round it reports is the round that happened: real
 * elapsed time, provider-reported tokens when the provider reported any, and
 * a failed round — never a silent success — when the turn never settles.
 */
export function createGoalLoopWorkRoundRunner(
  options: CreateGoalLoopWorkRoundRunnerOptions,
): (input: GoalLoopWorkRoundInput) => Promise<GoalLoopRoundOutcome> {
  const now = options.now ?? Date.now;
  return async (input) => {
    // A goal loop is the host's own background work, so its round runs as
    // the host, as a routine's run does. It used to borrow whichever local
    // window was registered: with none open the round failed, and with one
    // open it took that window's identity. The ordinary turn path still
    // rechecks the thread, its folder Project, and the round's authority.
    const scopeId = ROUTINE_HOST_SCOPE_ID;
    const controller = new AbortController();
    const startedAt = now();
    let settled: Extract<FolderTurnLookupResult, { kind: "accepted" }> | undefined;
    let requestId: ReturnType<typeof decodeFolderTurnRequestId> | undefined;
    let charged: { readonly tokens: number } | undefined;
    // Whether the host took the round's turn. One it refused ran nothing.
    let accepted: FolderTurnLookupResult | undefined;
    try {
      const command = options.command(input);
      requestId = decodeFolderTurnRequestId(command.requestId);
      // Subscribe before the turn starts: a subscription created after the
      // provider's first event would see a frame gap and be sent home with a
      // snapshot-required instead of the settlement this runner waits for.
      const threadId = decodeThreadId(input.threadId);
      const frames = options.turns.subscribe(
        scopeId,
        threadId,
        options.turns.liveCursor(threadId),
        controller.signal,
      );
      // A round runs under the loop's effective authority. The thread's
      // auto-accept reaches it only when the loop's ceiling allows it too;
      // otherwise the round asks first, as every Work round did before.
      accepted = await options.turns.startFirstTurn(scopeId, command, {
        accessCeiling:
          input.authority?.executionPolicy === "auto-accept-edits"
            ? "auto-accept-edits"
            : "ask-first",
        admissionCurrent: options.folderThreadsEnabled,
      });
      if (accepted.kind !== "accepted") {
        return {
          outcome: "failed",
          tokensSpent: 0,
          elapsedMs: now() - startedAt,
          detail:
            accepted.kind === "not-created" || accepted.kind === "ambiguous"
              ? accepted.message
              : "Turn was not accepted.",
          ...(accepted.kind === "not-created"
            ? { notStarted: true as const }
            : { usageReported: false }),
        };
      }
      if (TERMINAL_TURN_STATUSES.has(accepted.turn.status)) {
        charged = takeUsage(requestId, options.usage);
        settled = accepted;
      } else {
        let reported = 0;
        for await (const frame of frames) {
          const sofar = options.usage.peek(requestId);
          const tokens = sofar === undefined ? 0 : sofar.inputTokens + sofar.outputTokens;
          if (tokens > reported) {
            reported = tokens;
            input.onSpend?.(tokens);
          }
          if (frame.kind !== "turn-settled") continue;
          if (String(frame.turn.requestId) !== String(requestId)) continue;
          charged = takeUsage(requestId, options.usage);
          settled = { kind: "accepted", turn: frame.turn };
          break;
        }
      }
    } catch (error) {
      // The turn may have charged before it threw; consume whatever the
      // provider reported so the failed round still pays for the work done.
      charged = takeUsage(requestId, options.usage);
      return {
        outcome: "failed",
        tokensSpent: charged?.tokens ?? 0,
        elapsedMs: now() - startedAt,
        detail: error instanceof Error ? error.message : "The goal-loop round failed.",
        ...(accepted === undefined && charged === undefined
          ? { notStarted: true as const }
          : { usageReported: charged !== undefined }),
      };
    } finally {
      controller.abort();
    }
    if (settled === undefined) {
      // The stream ended without a settlement the runner could read. The
      // turn's spend is still real if the provider reported it.
      charged = takeUsage(requestId, options.usage);
      return {
        outcome: "failed",
        tokensSpent: charged?.tokens ?? 0,
        elapsedMs: now() - startedAt,
        detail: "Turn ended without a settled state the loop could read.",
        usageReported: charged !== undefined,
      };
    }
    const turn = settled.turn;
    const elapsedMs = now() - startedAt;
    // A provider that reported no usage is honest about a limitation, not a
    // free round; the caller pauses a token-budgeted loop on this fact.
    const tokensSpent = charged?.tokens ?? 0;
    const usageReported = charged !== undefined;
    if (turn.status === "completed") {
      return {
        outcome: "ran",
        tokensSpent,
        elapsedMs,
        usageReported,
      };
    }
    if (turn.status === "waiting" && turn.failure?.usageLimit === undefined) {
      return {
        outcome: "failed",
        tokensSpent,
        elapsedMs,
        detail: "Turn is waiting for a person to continue it.",
        usageReported,
      };
    }
    return {
      outcome: "failed",
      tokensSpent,
      elapsedMs,
      detail: turn.failure === undefined ? `Turn ${turn.status}.` : turn.failure.message,
      usageReported,
    };
  };
}

/** Consume the round's reported usage once, so no second reader double-charges. */
function takeUsage(
  requestId: ReturnType<typeof decodeFolderTurnRequestId> | undefined,
  usage: FolderTurnUsageStore,
): { readonly tokens: number } | undefined {
  if (requestId === undefined) return undefined;
  const observed = usage.take(requestId);
  return observed === undefined
    ? undefined
    : { tokens: observed.inputTokens + observed.outputTokens };
}
