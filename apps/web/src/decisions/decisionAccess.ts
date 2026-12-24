import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type {
  DecisionSuggestion,
  ThreadPendingRequest,
  WaitingAsk,
} from "@octant/contracts/pending-requests";
import type { ThreadUtilityDockSubject } from "../shell/dockModuleContext";
import { needsThePerson, type ThreadAttentionSignal } from "../notifications/threadAttention";
import { type PairedWaitingThread, waitingThreadKey } from "../notifications/nextWaitingThread";
import type { ShellActions } from "../app/shellActions";
import type { OtherComputerAsk } from "../home/sections/reads/sources";
import { inboxThreadKey } from "../inbox/inboxModel";
import type { InboxDecisionSource } from "../inbox/InboxView";
import {
  isChildPendingRequest,
  isLeadQuestionPendingRequest,
} from "../pendingRequests/pendingRequests";
import type {
  PendingRequestRead,
  SharedPendingRequestRead,
} from "../pendingRequests/usePendingRequests";

export interface PairedDecisions {
  readonly asks: readonly OtherComputerAsk[];
  readonly onOpen: (hostId: string, threadId: string) => void;
}

export interface DecisionAccess {
  readonly decisions: InboxDecisionSource;
  readonly paired?: PairedDecisions;
  readonly onOpenSource: (source: ThreadPendingRequest | DecisionSuggestion) => void;
}

/** Home and Review keep their current-turn read. Inbox and the side panel include earlier decisions. */
export function currentPendingRead(shared: SharedPendingRequestRead): SharedPendingRequestRead {
  const { read } = shared;
  if (
    read.status !== "ready" ||
    !read.requests.some((row) => row.kind === "decision" && row.historical)
  )
    return shared;
  return {
    ...shared,
    read: {
      ...read,
      requests: read.requests.filter((row) => row.kind !== "decision" || !row.historical),
    },
  };
}

function due(item: object, now: number) {
  return (
    !("deferredUntil" in item) ||
    typeof item.deferredUntil !== "string" ||
    Date.parse(item.deferredUntil) <= now
  );
}

export function decisionCount(
  read: PendingRequestRead,
  now: number,
  subject: ThreadUtilityDockSubject,
  paired: readonly OtherComputerAsk[] = [],
) {
  const matches = (item: { readonly threadId: string; readonly mode: string }) =>
    item.threadId === subject.threadId && item.mode === subject.mode && due(item, now);
  if (subject.hostId !== undefined && subject.hostId !== String(LOCAL_HOST_ID)) {
    return paired.filter(
      (item) => item.hostId === subject.hostId && !item.readOnly && matches(item.request),
    ).length;
  }
  if (read.status !== "ready" || read.unavailable) return 0;
  return (
    read.requests.filter(matches).length +
    read.asks.filter(matches).length +
    (read.suggestions?.filter(matches).length ?? 0)
  );
}

/** The rail counts waiting threads once, even when several decisions and a signal overlap. */
export function inboxWaitingThreads(
  read: PendingRequestRead,
  signals: readonly ThreadAttentionSignal[],
  now: number,
  paired: readonly OtherComputerAsk[] = [],
  watched?: Pick<ThreadUtilityDockSubject, "mode" | "threadId">,
) {
  const watchedKey = watched && inboxThreadKey(watched);
  const threads = new Set<string>();
  // Only a due request of the same kind can date a thread's jump target.
  // A much older question must not move a new approval ahead in the queue.
  const requestTimes = new Map<string, number>();
  function recordRequest(key: string, request: ThreadPendingRequest | WaitingAsk) {
    const reason =
      request.kind === "question" ||
      request.kind === "child-question" ||
      request.kind === "lead-question" ||
      request.kind === "decision"
        ? "question-asked"
        : "approval-required";
    const id = key + ":" + reason;
    const time = Date.parse(request.requestedAt);
    if (time < (requestTimes.get(id) ?? Infinity)) requestTimes.set(id, time);
    return reason;
  }
  // Opening a thread answers ordinary attention. Explicit decisions and
  // suggestions remain in the Inbox until the person acts on them.
  let watchedDecision = false;
  const snoozedQuestions = new Set<string>();
  const dueQuestions = new Set<string>();
  if (read.status === "ready" && !read.unavailable) {
    for (const row of read.requests) {
      const key = inboxThreadKey(row);
      if (due(row, now)) {
        threads.add(key);
        if (row.kind !== "decision" || !row.historical) recordRequest(key, row);
        if (row.kind === "decision" && key === watchedKey) watchedDecision = true;
        if (row.kind === "question" || isLeadQuestionPendingRequest(row)) dueQuestions.add(key);
      } else if (row.kind === "question" || isLeadQuestionPendingRequest(row))
        snoozedQuestions.add(key);
    }
    for (const ask of read.asks) {
      const key = inboxThreadKey(ask);
      threads.add(key);
      recordRequest(key, ask);
    }
    for (const suggestion of read.suggestions ?? []) {
      if (!due(suggestion, now)) continue;
      const key = inboxThreadKey(suggestion);
      threads.add(key);
      if (key === watchedKey) watchedDecision = true;
    }
  }
  // A deferred question can still appear in the navigation feed. Suppress
  // that signal for the jump and notices too, until there is a due question.
  for (const key of dueQuestions) snoozedQuestions.delete(key);
  const current =
    snoozedQuestions.size === 0
      ? signals
      : signals.filter(
          (signal) =>
            signal.reason !== "question-asked" || !snoozedQuestions.has(inboxThreadKey(signal)),
        );
  for (const signal of current) {
    if (needsThePerson(signal)) threads.add(inboxThreadKey(signal));
  }
  const pairedTargets: PairedWaitingThread[] = [];
  for (const { hostId, request, readOnly } of paired) {
    if (readOnly || !due(request, now)) continue;
    const key = waitingThreadKey({ hostId, source: request.mode, threadId: request.threadId });
    threads.add(key);
    // Paired computers expose Code threads through the desktop's Code surface.
    if (request.mode !== "code") continue;
    pairedTargets.push({
      hostId,
      source: "code",
      threadId: request.threadId,
      reason: recordRequest(key, request),
    });
  }
  const watching = watchedKey !== undefined && threads.has(watchedKey) && !watchedDecision;
  return {
    signals: current,
    pairedTargets,
    requestTimes,
    inbox: threads.size - (watching ? 1 : 0),
    unfocused: threads.size,
  };
}

export function decisionWakeTimes(
  read: PendingRequestRead,
  paired: readonly OtherComputerAsk[] = [],
): readonly string[] {
  const local = read.status === "ready" ? [...read.requests, ...(read.suggestions ?? [])] : [];
  return [...local, ...paired.map((item) => item.request)].flatMap((row) =>
    !("deferredUntil" in row) || row.deferredUntil === undefined ? [] : [row.deferredUntil],
  );
}

function sourceTurnId(row: ThreadPendingRequest | DecisionSuggestion) {
  if ("sourceTurnId" in row) return row.sourceTurnId;
  if (row.kind === "decision")
    return row.mode === "code" ? row.answer.operationId : row.answer.turnId;
  return row.kind === "question" && row.mode === "chat" ? row.answer.turnId : undefined;
}

export function createDecisionAccess(
  source: Omit<InboxDecisionSource, "modes" | "onOpenThread" | "onOpenAsk">,
  actions: Pick<
    ShellActions,
    "closeWorkspaceReaders" | "openSubagentRequest" | "openSearchResult" | "closeDock"
  >,
  dockCoversThread: boolean,
  paired?: PairedDecisions,
): DecisionAccess {
  function open(
    row: ThreadPendingRequest | DecisionSuggestion | WaitingAsk,
    turnId?: ReturnType<typeof sourceTurnId>,
  ) {
    actions.closeWorkspaceReaders();
    if (dockCoversThread) actions.closeDock();
    if ("kind" in row && !("askId" in row) && isChildPendingRequest(row)) {
      actions.openSubagentRequest(row);
      return;
    }
    actions.openSearchResult(
      {
        mode: row.mode,
        threadId: row.threadId,
        title: row.threadTitle,
        ...(row.projectId === undefined ? {} : { projectId: row.projectId }),
        folderLabel: "",
        archived: false,
        ...(turnId === undefined ? {} : { field: "reply", turnId }),
      },
      turnId !== undefined && "sourceTurnId" in row ? row.text : undefined,
    );
  }
  return {
    decisions: {
      ...source,
      modes: ["chat", "work", "code"],
      onOpenThread: open,
      onOpenAsk: open,
    },
    onOpenSource: (row) => open(row, sourceTurnId(row)),
    ...(paired === undefined ? {} : { paired }),
  };
}
