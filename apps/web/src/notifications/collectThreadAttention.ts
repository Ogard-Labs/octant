import { hasTurnStop, threadLimitHolds } from "@octant/domain/sidebar-thread-status-policy";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import type { CodeProviderRequest, CodeThreadNavigationItem } from "../code/useCodeController";
import { limitResetsInWords } from "../projects/threadRowState";
import { codeThreadActivity, threadRest } from "../shell/shellModeRouting";
import { approvalAsk } from "../transcript/approvalAsk";
import type { FailedWaitingThread } from "./nextWaitingThread";
import {
  inboxThreadKey,
  type ThreadAttentionSignal,
  type ThreadStopSignal,
} from "./threadAttention";

export interface ThreadAttentionSources {
  readonly chatThreads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly workThreads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly codeThreads: ReadonlyArray<CodeThreadNavigationItem>;
  /** Live provider requests keyed by Code thread id for every open thread. */
  readonly codeProviderRequestsByThreadId?: Readonly<
    Record<string, ReadonlyArray<CodeProviderRequest>>
  >;
}

interface AttentionRow {
  readonly thread: ChatThreadNavigationItem | CodeThreadNavigationItem;
  readonly source: ThreadAttentionSignal["source"];
  readonly asking: boolean;
  readonly working: boolean;
}

/** Scan the lists once on delivery. A clock tick can then re-evaluate just
 * the rows that might need attention without another navigation read. */
export function indexThreadAttention(sources: ThreadAttentionSources) {
  const rows: AttentionRow[] = [];
  const activityTimes = new Map<string, number>();
  const wakeTimes: string[] = [];
  const requests = sources.codeProviderRequestsByThreadId;
  function collect(
    thread: ChatThreadNavigationItem | CodeThreadNavigationItem,
    source: ThreadAttentionSignal["source"],
    asking: boolean,
    working: boolean,
  ) {
    if (thread.snooze !== undefined) wakeTimes.push(thread.snooze.until);
    if (thread.limited?.resetsAt !== undefined) wakeTimes.push(thread.limited.resetsAt);
    const providerRequests = source === "code" ? requests?.[thread.threadId] : undefined;
    const due = source === "work" && "followUpDue" in thread ? thread.followUpDue : undefined;
    if (
      !asking &&
      !due &&
      !thread.followUp &&
      !thread.unread &&
      !hasTurnStop(thread) &&
      !providerRequests?.length
    )
      return;
    rows.push({ thread, source, asking, working });
    if (thread.updatedAt !== undefined) {
      const time = Date.parse(thread.updatedAt);
      if (Number.isFinite(time))
        activityTimes.set(inboxThreadKey({ source, threadId: thread.threadId }), time);
    }
  }

  for (const source of ["chat", "work"] as const) {
    for (const thread of source === "chat" ? sources.chatThreads : sources.workThreads) {
      collect(thread, source, thread.activity === "attention", thread.activity === "working");
    }
  }
  for (const thread of sources.codeThreads) {
    collect(thread, "code", thread.awaitingInput === true, thread.executing === true);
  }
  return { rows, requests, wakeTimes, activityTimes };
}

export function collectThreadAttention(
  { rows, requests }: ReturnType<typeof indexThreadAttention>,
  now: number,
) {
  const signals: ThreadAttentionSignal[] = [];
  const stops: ThreadStopSignal[] = [];
  const failed: FailedWaitingThread[] = [];
  const at = new Date(now);
  const namedThreads = new Map<
    string,
    Pick<ThreadAttentionSignal, "source" | "threadId" | "title" | "projectId">
  >();

  for (const { thread, source, asking, working } of rows) {
    const providerRequests = source === "code" ? requests?.[thread.threadId] : undefined;
    const due = source === "work" && "followUpDue" in thread ? thread.followUpDue : undefined;
    const shared = {
      threadId: thread.threadId,
      title: thread.title,
      source,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
    };
    if (providerRequests?.length) namedThreads.set(thread.threadId, shared);
    if (due !== undefined) {
      signals.push({
        ...shared,
        reason: "follow-up-due",
        detail: `${due.state === "overdue" ? "Overdue" : "Due"} ${due.date} — ${due.text}`,
      });
    }

    // A parked turn needs an answer even if a previous turn is unread.
    // Use the provider's own text below when it names this request.
    const question = thread.awaitingKind === "user-input";
    if (
      asking &&
      !(question && thread.followUp) &&
      !providerRequests?.some((request) => (request.kind === "approval") !== question)
    ) {
      if (question) {
        signals.push({ ...shared, reason: "question-asked", detail: "Waiting for your answer." });
      } else if (source !== "chat" || thread.awaitingKind === "approval") {
        signals.push({
          ...shared,
          reason: "approval-required",
          detail:
            source === "work" && !thread.awaitingKind
              ? "Waiting for your decision or input."
              : "Waiting for your approval.",
        });
      }
    }
    const stopped = hasTurnStop(thread);
    const limited =
      thread.limited !== undefined && threadLimitHolds({ limited: thread.limited }, now);
    const resting = threadRest(thread, { now: at, awaitingInput: asking }).shelf !== undefined;
    if (thread.followUp) {
      signals.push({ ...shared, reason: "question-asked" });
    } else if (
      thread.unread &&
      !stopped &&
      !working &&
      !asking &&
      !providerRequests?.length &&
      // A stored Code wait can outlive the live request. It still outranks
      // unread activity, but cannot supply an approval or wake a snooze.
      (!("lifecycle" in thread) || codeThreadActivity(thread) === "unread") &&
      !resting
    ) {
      signals.push({ ...shared, reason: "turn-finished" });
    }

    if (resting || !stopped) continue;
    if (thread.latestTurnFailed && !limited && !working && !asking && !providerRequests?.length)
      failed.push(shared);
    // Work has no read cursor. Chat and Code only announce unread stops.
    if (source !== "work" && !thread.unread) continue;
    const stop = { ...shared, ...(thread.stopId === undefined ? {} : { stopId: thread.stopId }) };
    if (limited) {
      const resetsIn = limitResetsInWords(thread.limited?.resetsAt, now);
      stops.push({
        ...stop,
        reason: "usage-limited",
        ...(resetsIn === undefined ? {} : { detail: `Resets in ${resetsIn}` }),
      });
    } else if (thread.latestTurnFailed) {
      stops.push({ ...stop, reason: "turn-failed" });
    }
  }

  // An open pane can report its requests before a row reaches navigation.
  for (const [threadId, pending] of Object.entries(requests ?? {})) {
    const shared = namedThreads.get(threadId) ?? {
      threadId,
      title: "Code thread",
      source: "code" as const,
    };
    for (const request of pending) {
      signals.push(
        request.kind === "approval"
          ? {
              ...shared,
              reason: "approval-required",
              detail: approvalAsk(request.summary, request.answers).summary,
            }
          : { ...shared, reason: "question-asked", detail: request.prompt },
      );
    }
  }
  return { signals, stops, failed };
}
