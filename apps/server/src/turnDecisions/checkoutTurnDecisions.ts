import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeCodeOperationId,
  type CodeEvidenceReference,
  type CodeOperationEventFrame,
  type CodeOperationId,
  type ThreadWithCheckout,
  type ThreadId,
  type PendingRequest,
  type TurnDecisionAskedBy,
  type WindowId,
} from "@octant/contracts";
import { parseTurnDecision, turnDecisionIsOpen, type TurnDecision } from "@octant/domain";
import { MAX_CODE_OPERATION_REPLAY_LIMIT } from "../checkout/codeOperationEventStore";
import type { DecisionHistoryRead } from "./decisionHistory";
import type { ProjectedCheckoutRuntimeWork } from "../persistence/checkoutThreadProjection";

export interface CheckoutTurnDecisionSources {
  /**
   * The checkout threads this window's thread list holds, which is the reach the
   * Code send command checks before it starts a turn.
   */
  readonly threads: (windowId: WindowId) => Promise<ReadonlyArray<ThreadWithCheckout>>;
  /**
   * Whether the window's Code send command would start a turn on this thread
   * now. The thread list is read with browse reach, which is wider, so a
   * decision is offered only where its answer could land.
   */
  readonly admitsTurn: (windowId: WindowId, thread: ThreadWithCheckout) => Promise<boolean>;
  /** Whether it would, once the window opens the thread. */
  readonly admitsTurnOnceOpened?: (
    windowId: WindowId,
    thread: ThreadWithCheckout,
  ) => Promise<boolean>;
  readonly rewoundTurnIds?: (threadId: ThreadId) => ReadonlySet<string>;
  readonly runtimeWorks: (threadId: ThreadId) => ReadonlyArray<ProjectedCheckoutRuntimeWork>;
  /**
   * One page of an operation's journaled frames after `afterCursor`, at most
   * {@link MAX_CODE_OPERATION_REPLAY_LIMIT} long; undefined when it cannot be
   * replayed whole.
   */
  readonly replay: (input: {
    readonly threadId: ThreadId;
    readonly operationId: CodeOperationId;
    readonly afterCursor: number;
  }) => ReadonlyArray<CodeOperationEventFrame> | undefined;
  readonly readEvidence: (reference: CodeEvidenceReference) => string | undefined;
}

/** A finished turn's reply never changes, so its parse is kept; the bound keeps a long-lived host small. */
const MAX_REMEMBERED_TURNS = 512;

/**
 * The decision a checkout thread's latest finished turn closed with, read from
 * the journal so a restart lists exactly what it listed before. The reply is
 * the turn's message content in journal order, the same normalized text its
 * transcript shows; nothing a provider adapter emits outside that content can
 * raise a decision. Only the latest provider turn speaks: a newer turn that
 * started, or one that was interrupted or failed (a turn that died with the
 * process is settled interrupted), closes the decision.
 */
export class CheckoutTurnDecisions {
  readonly #sources: CheckoutTurnDecisionSources;
  readonly #parsed = new Map<
    string,
    { readonly decision: TurnDecision; readonly askedBy: TurnDecisionAskedBy | undefined } | null
  >();

  constructor(sources: CheckoutTurnDecisionSources) {
    this.#sources = sources;
  }

  /** Legacy readers ask only for the latest turn. Decisions opts into the full open set. */
  async listForWindow(
    windowId: WindowId,
    history?: DecisionHistoryRead,
  ): Promise<ReadonlyArray<PendingRequest>> {
    const pending: PendingRequest[] = [];
    for (const thread of await this.#sources.threads(windowId)) {
      if (history?.threadId !== undefined && history.threadId !== String(thread.id)) continue;
      if (history === undefined) {
        const open = this.forThread(thread);
        if (open !== undefined && (await this.#sources.admitsTurn(windowId, thread))) {
          pending.push(
            codeDecisionRow(thread, open.operationId, open.endedAt, open.decision, open.askedBy),
          );
        }
        continue;
      }
      if (
        thread.lifecycle !== "active" ||
        thread.completedAt !== undefined ||
        thread.markedDoneAt !== undefined ||
        thread.snooze !== undefined
      )
        continue;
      if (!(await this.#sources.admitsTurn(windowId, thread))) {
        // Only what waits now, from the reply the sidebar already read; earlier
        // choices are read once the window opens the Project.
        const open = history.onUnopened === undefined ? undefined : this.forThread(thread);
        if (
          open === undefined ||
          (await this.#sources.admitsTurnOnceOpened?.(windowId, thread)) !== true
        )
          continue;
        const row = codeDecisionRow(
          thread,
          open.operationId,
          open.endedAt,
          open.decision,
          open.askedBy,
        );
        pending.push(row);
        history.onUnopened?.(row);
        continue;
      }
      const rows = this.historyForThread(thread, history);
      for (const row of rows) pending.push(row);
    }
    return pending;
  }

  /** Replay only active provider turns, so a rewind also removes its decisions. */
  historyForThread(thread: ThreadWithCheckout, history: DecisionHistoryRead) {
    const turns = this.#activeWorks(thread.id, this.#sources.runtimeWorks(thread.id))
      .filter(({ work }) => work.kind === "provider-turn")
      .toSorted((a, b) => a.firstSequence - b.firstSequence)
      .flatMap(({ work }) => {
        let id: CodeOperationId;
        try {
          id = decodeCodeOperationId(String(work.id));
        } catch {
          history.onUnreadable?.();
          return [];
        }
        const completed = work.state === "completed";
        return [
          {
            id,
            requestedAt: work.updatedAt,
            completed,
            read: () => this.#read(thread.id, id, completed ? "history" : "prompt"),
          },
        ];
      });
    return history.history.collect(
      { ...thread, mode: THREAD_ROUTE.checkout },
      turns,
      history,
      (turn, decision, askedBy) =>
        codeDecisionRow(thread, turn.id, turn.requestedAt, decision, askedBy),
    );
  }

  /** The thread's open decision and the turn that asked it, if one is open. */
  forThread(
    thread: ThreadWithCheckout,
    works = this.#sources.runtimeWorks(thread.id),
  ):
    | {
        readonly decision: TurnDecision;
        readonly operationId: CodeOperationId;
        readonly endedAt: PendingRequest["requestedAt"];
        /** The model the turn ran on; absent when the turn's journal does not say. */
        readonly askedBy: TurnDecisionAskedBy | undefined;
      }
    | undefined {
    const latest = latestProviderTurn(this.#activeWorks(thread.id, works));
    if (
      latest === undefined ||
      !turnDecisionIsOpen({
        latestTurnCompleted: latest.work.state === "completed",
        archived: thread.lifecycle === "archived",
        completed: thread.completedAt !== undefined || thread.markedDoneAt !== undefined,
        snoozed: thread.snooze !== undefined,
      })
    ) {
      return undefined;
    }
    let operationId: CodeOperationId;
    try {
      operationId = decodeCodeOperationId(String(latest.work.id));
    } catch {
      return undefined;
    }
    const read = this.#decisionOf(thread.id, operationId);
    return read === undefined
      ? undefined
      : {
          decision: read.decision,
          operationId,
          endedAt: latest.work.updatedAt,
          askedBy: read.askedBy,
        };
  }

  #activeWorks(
    threadId: ThreadId,
    works: ReadonlyArray<ProjectedCheckoutRuntimeWork>,
  ): ReadonlyArray<ProjectedCheckoutRuntimeWork> {
    // Only a completed provider turn can raise an ask. Avoid a journal lookup
    // for every thread without one when the board reads its batched work.
    if (!works.some(({ work }) => work.kind === "provider-turn" && work.state === "completed"))
      return [];
    const removed = this.#sources.rewoundTurnIds?.(threadId);
    return removed === undefined || removed.size === 0
      ? works
      : works.filter(({ work }) => !removed.has(String(work.id)));
  }

  /** The turn's reply as its transcript shows it, or undefined when it cannot be replayed whole. */
  replyOf(threadId: ThreadId, operationId: CodeOperationId): string | undefined {
    return this.#read(threadId, operationId)?.reply;
  }

  #decisionOf(
    threadId: ThreadId,
    operationId: CodeOperationId,
  ):
    | { readonly decision: TurnDecision; readonly askedBy: TurnDecisionAskedBy | undefined }
    | undefined {
    const key = `${String(threadId)}:${String(operationId)}`;
    const remembered = this.#parsed.get(key);
    if (remembered !== undefined) return remembered ?? undefined;
    const read = this.#read(threadId, operationId);
    // An unreadable reply is not remembered: the next read tries again.
    if (read === undefined) return undefined;
    const parsed = parseTurnDecision(read.reply);
    const decision = parsed === undefined ? null : { decision: parsed, askedBy: read.askedBy };
    if (this.#parsed.size >= MAX_REMEMBERED_TURNS) {
      const oldest = this.#parsed.keys().next().value;
      if (oldest !== undefined) this.#parsed.delete(oldest);
    }
    this.#parsed.set(key, decision);
    return decision ?? undefined;
  }

  #read(
    threadId: ThreadId,
    operationId: CodeOperationId,
    purpose: "latest" | "history" | "prompt" = "latest",
  ):
    | {
        readonly prompt?: string | undefined;
        readonly reply: string;
        readonly askedBy: TurnDecisionAskedBy | undefined;
      }
    | undefined {
    const parts: string[] = [];
    let askedBy: TurnDecisionAskedBy | undefined;
    let prompt: string | undefined;
    let afterCursor = 0;
    for (;;) {
      const frames = this.#sources.replay({ threadId, operationId, afterCursor });
      if (
        frames === undefined ||
        (purpose === "history" && afterCursor === 0 && frames.length === 0)
      )
        return undefined;
      for (const frame of frames) {
        // The turn's own start record names what it ran on; the thread's
        // current model may have changed since.
        if (frame.event.kind === "conversation-turn-started") {
          if (purpose !== "latest") prompt = this.#sources.readEvidence(frame.event.prompt);
          if (purpose === "prompt") return { reply: "", prompt, askedBy };
          askedBy = {
            providerInstanceId: frame.event.providerInstanceId,
            modelId: frame.event.modelId,
          };
        }
        if (frame.event.kind !== "provider-content" || frame.event.channel !== "message") continue;
        const text = this.#sources.readEvidence(frame.event.content);
        if (text === undefined) return undefined;
        parts.push(text);
      }
      const last = frames.at(-1);
      if (last === undefined || frames.length < MAX_CODE_OPERATION_REPLAY_LIMIT) break;
      afterCursor = last.cursor;
    }
    return { reply: parts.join(""), askedBy, prompt };
  }
}

/**
 * The provider turn that started last, by the chronology the projection
 * assigns each record; `updatedAt` cannot order turns that a restart rewrote.
 */
export function latestProviderTurn(
  works: ReadonlyArray<ProjectedCheckoutRuntimeWork>,
): ProjectedCheckoutRuntimeWork | undefined {
  let latest: ProjectedCheckoutRuntimeWork | undefined;
  for (const entry of works) {
    if (entry.work.kind !== "provider-turn") continue;
    if (latest === undefined || entry.firstSequence > latest.firstSequence) latest = entry;
  }
  return latest;
}

function codeDecisionRow(
  thread: ThreadWithCheckout,
  operationId: CodeOperationId,
  requestedAt: PendingRequest["requestedAt"],
  decision: TurnDecision,
  askedBy: TurnDecisionAskedBy | undefined,
): Extract<PendingRequest, { mode: typeof THREAD_ROUTE.checkout; kind: "decision" }> {
  return {
    mode: THREAD_ROUTE.checkout,
    kind: "decision",
    projectId: thread.projectId,
    threadId: thread.id,
    threadTitle: thread.title,
    requestedAt,
    text: decision.ask,
    ...(decision.why === undefined ? {} : { why: decision.why }),
    ...(decision.urgent === true ? { urgent: true } : {}),
    options: decision.options,
    ...(askedBy === undefined ? {} : { askedBy }),
    answer: { threadId: thread.id, checkoutId: thread.checkoutId, operationId },
  };
}
