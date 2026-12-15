import { threadLimitHolds, type ChatThreadNavigationItem } from "../shell/navigationModel";
import type { CodeProviderRequest, CodeThreadNavigationItem } from "../code/useCodeController";
import { limitResetsInWords } from "../projects/threadRowState";
import { threadRest } from "../shell/shellModeRouting";
import type { FailedWaitingThread } from "./nextWaitingThread";
import type { ThreadAttentionSignal, ThreadStopSignal } from "./threadAttention";

export interface ThreadAttentionSources {
  readonly chatThreads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly workThreads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly codeThreads: ReadonlyArray<CodeThreadNavigationItem>;
  /** Live provider requests keyed by Code thread id for every open thread. */
  readonly codeProviderRequestsByThreadId?: Readonly<
    Record<string, ReadonlyArray<CodeProviderRequest>>
  >;
}

/**
 * Collects every thread state the user is expected to act on. Chat and Work
 * surface a finished turn as unread and a durable question as a follow-up;
 * Code surfaces both the same way, and a live blocked turn through the
 * provider requests the workspace is already rendering.
 */
export function collectThreadAttentionSignals(
  sources: ThreadAttentionSources,
): ReadonlyArray<ThreadAttentionSignal> {
  const signals: ThreadAttentionSignal[] = [];
  for (const thread of sources.chatThreads) {
    const shared = {
      threadId: thread.threadId,
      title: thread.title,
      source: "chat" as const,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
    };
    if (thread.followUp === true) {
      signals.push({ ...shared, reason: "question-asked" });
    } else if (thread.unread === true) {
      signals.push({ ...shared, reason: "turn-finished" });
    } else if (thread.activity === "attention" && thread.awaitingKind === "approval") {
      // The agent's own harness approval: the turn is parked until a person decides.
      signals.push({
        ...shared,
        reason: "approval-required",
        detail: "Waiting for your approval.",
      });
    } else if (thread.activity === "attention" && thread.awaitingKind === "user-input") {
      // A question the turn asked, a provider's or the harness lead's own:
      // the turn is parked until a person answers.
      signals.push({ ...shared, reason: "question-asked", detail: "Waiting for your answer." });
    }
  }
  for (const thread of sources.workThreads) {
    const shared = {
      threadId: thread.threadId,
      title: thread.title,
      source: "work" as const,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
    };
    // A due date in the Project's STATUS.md is the host's reminder, carried
    // beside whatever the thread itself is asking for.
    if (thread.followUpDue !== undefined) {
      signals.push({
        ...shared,
        reason: "follow-up-due",
        detail:
          thread.followUpDue.state === "overdue"
            ? `Overdue ${thread.followUpDue.date} — ${thread.followUpDue.text}`
            : `Due ${thread.followUpDue.date} — ${thread.followUpDue.text}`,
      });
    }
    if (thread.followUp === true) {
      signals.push({ ...shared, reason: "question-asked" });
    } else if (thread.unread === true) {
      signals.push({ ...shared, reason: "turn-finished" });
    } else if (thread.activity === "attention") {
      signals.push(
        thread.awaitingKind === "user-input"
          ? { ...shared, reason: "question-asked", detail: "Waiting for your answer." }
          : thread.awaitingKind === "approval"
            ? { ...shared, reason: "approval-required", detail: "Waiting for your approval." }
            : {
                ...shared,
                reason: "approval-required",
                detail: "Waiting for your decision or input.",
              },
      );
    }
  }
  for (const thread of sources.codeThreads) {
    const shared = {
      threadId: String(thread.threadId),
      title: thread.title,
      source: "code" as const,
      ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    };
    if (thread.awaitingInput === true) {
      // The turn is parked until a person decides or answers. A provider's own
      // request in an open thread is listed below with its text, so only a
      // request nothing else names is listed here.
      const question = thread.awaitingKind === "user-input";
      const named = sources.codeProviderRequestsByThreadId?.[String(thread.threadId)]?.some(
        (request) => (request.kind === "approval") !== question,
      );
      if (named !== true)
        signals.push(
          question
            ? { ...shared, reason: "question-asked", detail: "Waiting for your answer." }
            : { ...shared, reason: "approval-required", detail: "Waiting for your approval." },
        );
    }
    if (thread.followUp === true) {
      signals.push({ ...shared, reason: "question-asked" });
    } else if (
      thread.unread === true &&
      thread.executing !== true &&
      thread.completedAt === undefined &&
      thread.snooze === undefined
    ) {
      // Code Home said "1 waiting for your review" for a thread whose turn
      // finished unseen, and the Inbox it links to listed nothing. A running,
      // completed, or snoozed thread is not waiting on the person yet.
      signals.push({ ...shared, reason: "turn-finished" });
    }
  }
  for (const [threadId, requests] of Object.entries(sources.codeProviderRequestsByThreadId ?? {})) {
    if (requests.length === 0) continue;
    const thread = sources.codeThreads.find((entry) => String(entry.threadId) === threadId);
    const title = thread?.title ?? "Code thread";
    const shared = {
      threadId,
      title,
      source: "code" as const,
      ...(thread?.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    };
    for (const request of requests) {
      signals.push(
        request.kind === "approval"
          ? { ...shared, reason: "approval-required", detail: request.summary }
          : { ...shared, reason: "question-asked", detail: request.prompt },
      );
    }
  }
  return signals;
}

/**
 * Every thread whose latest turn stopped without finishing, from the same rows:
 * a usage limit the row still says holds, otherwise a failure the host
 * reported. A thread resting on a shelf, snoozed or put away, raises neither.
 * The renderer never infers a stop; it reads the host's facts.
 *
 * A Chat or Code stop raises only while the row is unread, as the "Turn
 * finished" it replaces does: the host keeps reporting a failure until a
 * retry, so without it a failure the person already read was announced again
 * on every launch. Work rows carry no read state, so a Work stop raises while
 * the host reports it.
 */
export function collectThreadStops(
  sources: Pick<ThreadAttentionSources, "chatThreads" | "workThreads" | "codeThreads">,
  now: number = Date.now(),
): ReadonlyArray<ThreadStopSignal> {
  const at = new Date(now);
  const stops: ThreadStopSignal[] = [];
  const consider = (
    row: {
      readonly threadId: string;
      readonly title: string;
      readonly projectId?: string | undefined;
      readonly limited?: ChatThreadNavigationItem["limited"] | undefined;
      readonly latestTurnFailed?: true | undefined;
      readonly stopId?: string | undefined;
      readonly completedAt?: string | undefined;
      readonly snooze?: ChatThreadNavigationItem["snooze"] | undefined;
      readonly executing?: boolean | undefined;
      readonly activity?: ChatThreadNavigationItem["activity"] | undefined;
      readonly unread?: boolean | undefined;
    },
    source: ThreadStopSignal["source"],
    awaitingInput: boolean,
  ) => {
    if (row.limited === undefined && row.latestTurnFailed !== true) return;
    if (source !== "work" && row.unread !== true) return;
    const { shelf } = threadRest(row, { now: at, awaitingInput });
    if (shelf !== undefined) return;
    const shared = {
      threadId: row.threadId,
      title: row.title,
      source,
      ...(row.projectId === undefined ? {} : { projectId: row.projectId }),
      ...(row.stopId === undefined ? {} : { stopId: row.stopId }),
    };
    if (threadLimitHolds({ limited: row.limited }, now)) {
      const resetsIn = limitResetsInWords(row.limited?.resetsAt, now);
      stops.push({
        ...shared,
        reason: "usage-limited",
        ...(resetsIn === undefined ? {} : { detail: `Resets in ${resetsIn}` }),
      });
    } else if (row.latestTurnFailed === true) {
      stops.push({ ...shared, reason: "turn-failed" });
    }
  };
  for (const thread of sources.chatThreads) {
    consider(thread, "chat", thread.activity === "attention");
  }
  for (const thread of sources.workThreads) {
    consider(thread, "work", thread.activity === "attention");
  }
  for (const thread of sources.codeThreads) {
    consider(
      {
        ...thread,
        threadId: String(thread.threadId),
        projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
      },
      "code",
      thread.awaitingInput === true,
    );
  }
  return stops;
}

/**
 * Every thread whose row reads Failed: the host reports the latest turn failed
 * and nothing stronger or resting holds the row. Unlike a stop, which is raised
 * once while unread, this is the standing state the row shows until a later
 * turn replaces it, so the jump visits it after the threads with questions.
 */
export function collectFailedThreads(
  sources: Pick<ThreadAttentionSources, "chatThreads" | "workThreads" | "codeThreads">,
  now: number = Date.now(),
): ReadonlyArray<FailedWaitingThread> {
  const at = new Date(now);
  const failed: FailedWaitingThread[] = [];
  const consider = (
    row: {
      readonly threadId: string;
      readonly title: string;
      readonly projectId?: string | undefined;
      readonly limited?: ChatThreadNavigationItem["limited"] | undefined;
      readonly latestTurnFailed?: true | undefined;
      readonly completedAt?: string | undefined;
      readonly snooze?: ChatThreadNavigationItem["snooze"] | undefined;
      readonly executing?: boolean | undefined;
      readonly activity?: ChatThreadNavigationItem["activity"] | undefined;
    },
    source: FailedWaitingThread["source"],
    awaitingInput: boolean,
  ) => {
    if (row.latestTurnFailed !== true || threadLimitHolds({ limited: row.limited }, now)) return;
    // A running or asking thread reads Working or Needs you, not Failed.
    if (awaitingInput || row.executing === true || row.activity === "working") return;
    if (threadRest(row, { now: at, awaitingInput }).shelf !== undefined) return;
    failed.push({
      threadId: row.threadId,
      title: row.title,
      source,
      ...(row.projectId === undefined ? {} : { projectId: row.projectId }),
    });
  };
  for (const thread of sources.chatThreads) {
    consider(thread, "chat", thread.activity === "attention");
  }
  for (const thread of sources.workThreads) {
    consider(thread, "work", thread.activity === "attention");
  }
  for (const thread of sources.codeThreads) {
    consider(
      {
        ...thread,
        threadId: String(thread.threadId),
        projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
      },
      "code",
      thread.awaitingInput === true,
    );
  }
  return failed;
}
