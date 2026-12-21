import type { ShellActions } from "../app/shellActions";
import type { OtherComputerAsk } from "../home/board/reads/sources";
import type { InboxDecisionSource } from "../inbox/InboxView";
import { isChildPendingRequest } from "../pendingRequests/pendingRequests";
import type {
  PendingRequestRead,
  SharedPendingRequestRead,
} from "../pendingRequests/usePendingRequests";
import type { DecisionsViewProps } from "./DecisionsView";

export interface PairedDecisions {
  readonly asks: readonly OtherComputerAsk[];
  readonly onOpen: (hostId: string, threadId: string) => void;
}

export type DecisionAccess = Pick<DecisionsViewProps, "decisions" | "onOpenSource" | "paired">;

/** Older questions belong to Decisions. Keep the existing Inbox and Needs you lists current-turn only. */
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

export function decisionCount(
  read: PendingRequestRead,
  now: number,
  paired: readonly OtherComputerAsk[] = [],
) {
  const connected = paired.filter(
    (item) =>
      !item.readOnly &&
      (!("deferredUntil" in item.request) ||
        item.request.deferredUntil === undefined ||
        Date.parse(item.request.deferredUntil) <= now),
  ).length;
  if (read.status !== "ready") return connected;
  const due = (item: { readonly deferredUntil?: string | undefined }) =>
    item.deferredUntil === undefined || Date.parse(item.deferredUntil) <= now;
  return (
    connected +
    read.requests.filter(due).length +
    read.workflowQuestions.length +
    read.asks.length +
    (read.suggestions?.filter(due).length ?? 0)
  );
}

export function decisionWakeTimes(read: PendingRequestRead): readonly string[] {
  if (read.status !== "ready") return [];
  return [...read.requests, ...(read.suggestions ?? [])].flatMap((row) =>
    row.deferredUntil === undefined ? [] : [row.deferredUntil],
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
