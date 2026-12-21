import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { DecisionSuggestion, ThreadPendingRequest } from "@octant/contracts/pending-requests";
import type { ThreadUtilityDockSubject } from "../shell/dockModuleContext";
import { needsThePerson, type ThreadAttentionSignal } from "../notifications/threadAttention";
import type { ShellActions } from "../app/shellActions";
import type { OtherComputerAsk } from "../home/board/reads/sources";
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
export function inboxNeedsYouCount(
  read: PendingRequestRead,
  signals: readonly ThreadAttentionSignal[],
  now: number,
  paired: readonly OtherComputerAsk[] = [],
  watched?: Pick<ThreadUtilityDockSubject, "mode" | "threadId">,
) {
  const watchedKey = watched && inboxThreadKey(watched);
  const threads = new Set<string>();
  const snoozedQuestions = new Set<string>();
  if (read.status === "ready" && !read.unavailable) {
    for (const row of read.requests) {
      const key = inboxThreadKey(row);
      if (row.kind !== "decision" && key === watchedKey) continue;
      if (due(row, now)) threads.add(key);
      else if (row.kind === "question" || isLeadQuestionPendingRequest(row))
        snoozedQuestions.add(key);
    }
    for (const ask of read.asks) {
      const key = inboxThreadKey(ask);
      if (key !== watchedKey) threads.add(key);
    }
    for (const suggestion of read.suggestions ?? []) {
      if (due(suggestion, now)) threads.add(inboxThreadKey(suggestion));
    }
  }
  for (const signal of signals) {
    const key = inboxThreadKey(signal);
    if (signal.reason === "question-asked" && snoozedQuestions.has(key)) continue;
    if (key !== watchedKey && needsThePerson(signal)) threads.add(key);
  }
  for (const item of paired) {
    if (!item.readOnly && due(item.request, now))
      threads.add(item.hostId + ":" + inboxThreadKey(item.request));
  }
  // Workflow questions belong to runs, outside any thread.
  return threads.size + (read.status === "ready" ? read.workflowQuestions.length : 0);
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

export function createDecisionAccess(
  source: Omit<InboxDecisionSource, "modes" | "onOpenThread" | "onOpenAsk">,
  actions: Pick<
    ShellActions,
    "closeWorkspaceReaders" | "openSubagentRequest" | "openSearchResult" | "closeDock"
  >,
  dockCoversThread: boolean,
  paired?: PairedDecisions,
): DecisionAccess {
  const open: DecisionAccess["onOpenSource"] = (row) => {
    actions.closeWorkspaceReaders();
    if (dockCoversThread) actions.closeDock();
    if ("kind" in row && isChildPendingRequest(row)) {
      actions.openSubagentRequest(row);
      return;
    }
    const turnId =
      "sourceTurnId" in row
        ? row.sourceTurnId
        : row.kind === "decision"
          ? row.mode === "code"
            ? row.answer.operationId
            : row.answer.turnId
          : row.kind === "question" && row.mode === "chat"
            ? row.answer.turnId
            : undefined;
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
      "sourceTurnId" in row ? row.text : undefined,
    );
  };
  return {
    decisions: {
      ...source,
      modes: ["chat", "work", "code"],
      onOpenThread: open,
      onOpenAsk(ask) {
        actions.closeWorkspaceReaders();
        if (dockCoversThread) actions.closeDock();
        actions.openSearchResult({
          mode: ask.mode,
          threadId: ask.threadId,
          title: ask.threadTitle,
          ...(ask.projectId === undefined ? {} : { projectId: ask.projectId }),
          folderLabel: "",
          archived: false,
        });
      },
    },
    onOpenSource: open,
    ...(paired === undefined ? {} : { paired }),
  };
}
