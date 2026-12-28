/**
 * "And continue there": after a usage-limit handoff moved a thread to the
 * account the person named, the host sends the stopped message once on that
 * account. It sends as the host, through the mode's ordinary turn admission
 * (the path Resume at reset takes), and records on the thread whether it
 * continued or why not. It never retries and never continues on any other
 * account: a crash between the handoff and this send loses the continuation,
 * and the thread then waits on the new account as a plain handoff does.
 */
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import {
  decodeThreadId,
  type ThreadUsageLimitContinuation,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  resendFolderlessStoppedAttempt,
  resendCheckoutStoppedTurn,
  resendFolderStoppedTurn,
  type StoppedTurnResend,
  type UsageResumePortDependencies,
} from "./usageResumePorts";

export type HandedOffStop = {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  /** The stopped turn's own id: the folderless attempt, the folder turn, the Code operation. */
  readonly stopId: string;
  /** The folderless turn the stopped attempt belongs to; the stop itself in Work and Code. */
  readonly turnId: string;
  readonly toProviderInstanceId: string;
};

/**
 * Filled by the continuation wiring once every mode's turn path exists, so
 * the services that finish a stopped turn can hand the stop over without
 * importing it.
 */
export interface UsageLimitHandoffContinuationHolder {
  continueAfter: ((stop: HandedOffStop) => void) | undefined;
}

export interface UsageLimitHandoffContinuationOptions {
  readonly ports: UsageResumePortDependencies;
  readonly refusesNewTurns: () => boolean;
  /** The host sentence when the account's own sign-in refuses unattended runs. */
  readonly refusesUnattendedRuns: (providerInstanceId: string) => string | undefined;
  /** Writes the outcome on the thread; called once per stop. */
  readonly record: (stop: HandedOffStop, continuation: ThreadUsageLimitContinuation) => void;
  readonly clock: () => Date;
  /** Runs the continuation after the stopped turn's own path has returned. */
  readonly defer?: (task: () => void) => void;
  readonly onError?: (message: string, error: unknown) => void;
}

type Verdict =
  | { readonly kind: "continued" }
  | { readonly kind: "not-continued"; readonly detail: string };

const notContinued = (detail: string): Verdict => ({ kind: "not-continued", detail });

export class UsageLimitHandoffContinuation {
  readonly #options: UsageLimitHandoffContinuationOptions;

  constructor(options: UsageLimitHandoffContinuationOptions) {
    this.#options = options;
  }

  /** Never awaited by the turn that stopped; the outcome lands on the thread. */
  continueAfter(stop: HandedOffStop): void {
    const defer = this.#options.defer ?? queueMicrotask;
    defer(() => {
      void this.#settle(stop);
    });
  }

  async #settle(stop: HandedOffStop): Promise<void> {
    let verdict: Verdict;
    try {
      verdict = await this.#decide(stop);
    } catch (error) {
      this.#options.onError?.("Continuing after a usage-limit handoff failed.", error);
      verdict = notContinued("The thread could not continue on the new account.");
    }
    const at = this.#options.clock().toISOString() as UtcTimestamp;
    // The thread schema refuses a blank or padded reason, which would drop the whole outcome.
    const reason = verdict.kind === "continued" ? "" : verdict.detail.trim().slice(0, 512).trim();
    try {
      this.#options.record(
        stop,
        verdict.kind === "continued"
          ? { kind: "continued", at }
          : {
              kind: "not-continued",
              at,
              detail: reason === "" ? "The thread could not continue on the new account." : reason,
            },
      );
    } catch (error) {
      this.#options.onError?.("Recording a usage-limit continuation failed.", error);
    }
  }

  async #decide(stop: HandedOffStop): Promise<Verdict> {
    if (this.#options.refusesNewTurns()) {
      return notContinued("Octant was shutting down, so the thread did not continue.");
    }
    const moved = this.#movedOrReplaced(stop);
    if (moved !== undefined) return moved;
    const refusal = this.#options.refusesUnattendedRuns(stop.toProviderInstanceId);
    if (refusal !== undefined) return notContinued(refusal);
    const deps = this.#options.ports;
    const resend =
      stop.mode === THREAD_ROUTE.text
        ? await this.#resendFolderlessTurn(stop)
        : stop.mode === THREAD_ROUTE.folder
          ? await resendFolderStoppedTurn(deps, { threadId: stop.threadId, turnId: stop.turnId })
          : await resendCheckoutStoppedTurn(deps, { threadId: stop.threadId, turnId: stop.turnId });
    return resend.kind === "dispatched" ? { kind: "continued" } : notContinued(resend.detail);
  }

  /** The thread's own state says the stopped turn is no longer the one to send. */
  #movedOrReplaced(stop: HandedOffStop): Verdict | undefined {
    const deps = this.#options.ports;
    const movedAgain = (providerInstanceId: string) =>
      providerInstanceId !== stop.toProviderInstanceId
        ? notContinued("The thread moved to another account before it could continue.")
        : undefined;
    const replaced = notContinued("A newer message took the thread's next turn.");
    if (stop.mode === THREAD_ROUTE.text) {
      const threadId = decodeThreadId(stop.threadId);
      const thread = deps[THREAD_ROUTE.text].readThread(threadId);
      if (thread === undefined || thread.lifecycle !== "active") {
        return notContinued("The thread is no longer active.");
      }
      const moved = movedAgain(String(thread.providerInstanceId));
      if (moved !== undefined) return moved;
      const tail = activeFolderlessTurns(
        deps[THREAD_ROUTE.text].readThreadView(threadId)?.turns ?? [],
      ).at(-1);
      return String(tail?.attempts.at(-1)?.id) === stop.stopId ? undefined : replaced;
    }
    if (stop.mode === THREAD_ROUTE.folder) {
      const threadId = decodeThreadId(stop.threadId);
      const thread = deps[THREAD_ROUTE.folder].readThread(threadId);
      if (thread === undefined || thread.lifecycle !== "active") {
        return notContinued("The thread is no longer active.");
      }
      if (thread.completionConfirmed === true) return notContinued("The thread was marked Done.");
      const moved = movedAgain(String(thread.providerInstanceId));
      if (moved !== undefined) return moved;
      return String(deps[THREAD_ROUTE.folder].listTurns(threadId).at(-1)?.turnId) === stop.stopId
        ? undefined
        : replaced;
    }
    const threadId = decodeThreadId(stop.threadId);
    const thread = deps[THREAD_ROUTE.checkout].readThread(threadId);
    if (thread === undefined || thread.lifecycle !== "active") {
      return notContinued("The thread is no longer active.");
    }
    const moved = movedAgain(String(thread.providerInstanceId));
    if (moved !== undefined) return moved;
    const latest = deps[THREAD_ROUTE.checkout]
      .readRuntimeWorks(threadId)
      .filter(({ work }) => work.kind === "provider-turn")
      .at(-1);
    return String(latest?.work.id) === stop.stopId ? undefined : replaced;
  }

  /**
   * A Chat retry answers as soon as the host journaled the new attempt, not
   * when the reply ends, so the outcome lands on the thread while it runs.
   */
  #resendFolderlessTurn(stop: HandedOffStop): Promise<StoppedTurnResend> {
    return new Promise((resolve) => {
      resendFolderlessStoppedAttempt(
        this.#options.ports,
        { threadId: stop.threadId, turnId: stop.turnId, attemptId: stop.stopId },
        {
          limitRecovery: true,
          continuesOnThreadAccount: true,
          onTurnAccepted: () => resolve({ kind: "dispatched" }),
        },
      ).then(resolve, (error: unknown) => {
        this.#options.onError?.("Continuing a thread failed.", error);
        resolve({ kind: "refused", detail: "The thread could not continue on the new account." });
      });
    });
  }
}
