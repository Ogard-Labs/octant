import { describe, expect, it } from "vitest";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import type { CodeApprovalId } from "@octant/contracts";
import {
  collectThreadAttention as resolveAttention,
  indexThreadAttention,
  type ThreadAttentionSources,
} from "./collectThreadAttention";

const collectThreadAttention = (sources: ThreadAttentionSources, now = Date.now()) =>
  resolveAttention(indexThreadAttention(sources), now);
const collectThreadAttentionSignals = (sources: ThreadAttentionSources) =>
  collectThreadAttention(sources).signals;
const collectThreadStops = (sources: ThreadAttentionSources, now: number) =>
  collectThreadAttention(sources, now).stops;
const collectFailedThreads = (sources: ThreadAttentionSources, now: number) =>
  collectThreadAttention(sources, now).failed;

const codeBase = {
  executionPolicy: "approval-gated" as const,
  lifecycle: "active" as const,
  providerInstanceId: "provider-one" as never,
  projectId: "project-1" as ThreadWithCheckout["projectId"],
};

describe("collecting thread attention", () => {
  it("reads a finished folderless turn as unread and a durable question as a follow-up", () => {
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [
          { threadId: "chat-a", title: "Unread thread", unread: true },
          { threadId: "chat-b", title: "Asked thread", followUp: true, unread: true },
          { threadId: "chat-c", title: "Quiet thread" },
        ],
        folderThreads: [],
        checkoutThreads: [],
      }),
    ).toEqual([
      { threadId: "chat-a", reason: "turn-finished", title: "Unread thread", source: "chat" },
      { threadId: "chat-b", reason: "question-asked", title: "Asked thread", source: "chat" },
    ]);
  });

  it("puts live requests ahead of an unread turn in every mode", () => {
    const row = { title: "Thread", unread: true, activity: "attention" as const };
    const { signals } = collectThreadAttention({
      folderlessThreads: [{ ...row, threadId: "chat", awaitingKind: "approval" }],
      folderThreads: [{ ...row, threadId: "work", awaitingKind: "user-input" }],
      checkoutThreads: [
        {
          ...codeBase,
          title: row.title,
          threadId: "code" as ThreadId,
          unread: true,
          awaitingInput: true,
        },
      ],
    });
    expect(signals.map(({ reason }) => reason)).toEqual([
      "approval-required",
      "question-asked",
      "approval-required",
    ]);
  });

  it("reads folder thread attention the same way as Chat", () => {
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [
          { threadId: "work-a", title: "Unread work", unread: true, projectId: "project-1" },
          { threadId: "work-b", title: "Asked work", followUp: true },
        ],
        checkoutThreads: [],
      }),
    ).toEqual([
      {
        threadId: "work-a",
        reason: "turn-finished",
        title: "Unread work",
        source: "work",
        projectId: "project-1",
      },
      { threadId: "work-b", reason: "question-asked", title: "Asked work", source: "work" },
    ]);
  });

  it("surfaces a due line in a folder Project's status as its own signal", () => {
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [
          {
            threadId: "work-a",
            title: "Renewal prep",
            projectId: "project-1",
            followUpDue: {
              date: "2026-07-20",
              text: "Offer v2 signature window closed",
              state: "overdue",
            },
          },
          {
            threadId: "work-b",
            title: "Kickoff notes",
            followUpDue: {
              date: "2026-07-28",
              text: "Procurement portal opens",
              state: "due-soon",
            },
          },
        ],
        checkoutThreads: [],
      }),
    ).toEqual([
      {
        threadId: "work-a",
        reason: "follow-up-due",
        title: "Renewal prep",
        detail: "Overdue 2026-07-20 — Offer v2 signature window closed",
        source: "work",
        projectId: "project-1",
      },
      {
        threadId: "work-b",
        reason: "follow-up-due",
        title: "Kickoff notes",
        detail: "Due 2026-07-28 — Procurement portal opens",
        source: "work",
      },
    ]);
  });

  it("surfaces Work attention while it waits for a decision or input", () => {
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [
          { threadId: "work-attention", title: "Approval", activity: "attention" },
          { threadId: "work-working", title: "Working", activity: "working" },
        ],
        checkoutThreads: [],
      }),
    ).toEqual([
      {
        threadId: "work-attention",
        reason: "approval-required",
        title: "Approval",
        detail: "Waiting for your decision or input.",
        source: "work",
      },
    ]);
  });

  it("reports a pending Work approval as waiting for approval", () => {
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [
          {
            threadId: "work-approval",
            title: "Approval",
            activity: "attention",
            awaitingKind: "approval",
          },
        ],
        checkoutThreads: [],
      }),
    ).toEqual([
      {
        threadId: "work-approval",
        reason: "approval-required",
        title: "Approval",
        detail: "Waiting for your approval.",
        source: "work",
      },
    ]);
  });

  it("reports a text or checkout thread whose agent waits on its own approval as waiting for approval", () => {
    const code = {
      executionPolicy: "approval-gated" as const,
      lifecycle: "active" as const,
      providerInstanceId: "provider-one" as never,
      projectId: "project-1" as ThreadWithCheckout["projectId"],
      threadId: "code-a" as ThreadId,
      title: "Fix the parser",
      awaitingInput: true,
    };
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [
          { threadId: "chat-a", title: "Plan", activity: "attention", awaitingKind: "approval" },
        ],
        folderThreads: [],
        checkoutThreads: [code],
      }),
    ).toEqual([
      {
        threadId: "chat-a",
        reason: "approval-required",
        title: "Plan",
        detail: "Waiting for your approval.",
        source: "chat",
      },
      {
        threadId: "code-a",
        reason: "approval-required",
        title: "Fix the parser",
        detail: "Waiting for your approval.",
        source: "code",
        projectId: "project-1",
      },
    ]);
  });

  it("reports a text thread whose turn waits on a question as waiting for an answer", () => {
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [
          { threadId: "chat-q", title: "Plan", activity: "attention", awaitingKind: "user-input" },
        ],
        folderThreads: [],
        checkoutThreads: [],
      }),
    ).toEqual([
      {
        threadId: "chat-q",
        reason: "question-asked",
        title: "Plan",
        detail: "Waiting for your answer.",
        source: "chat",
      },
    ]);
  });

  it("reports a pending Work question as a question", () => {
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [
          {
            threadId: "work-question",
            title: "Question",
            activity: "attention",
            awaitingKind: "user-input",
          },
        ],
        checkoutThreads: [],
      }),
    ).toEqual([
      {
        threadId: "work-question",
        reason: "question-asked",
        title: "Question",
        detail: "Waiting for your answer.",
        source: "work",
      },
    ]);
  });

  it("reports a checkout thread parked on a question as a question, once, never as an approval", () => {
    const asking = {
      threadId: "code-a",
      title: "Parser",
      awaitingInput: true,
      awaitingKind: "user-input",
    } as never;
    const signal = { threadId: "code-a", title: "Parser", source: "code" as const };
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [],
        checkoutThreads: [asking],
      }),
    ).toEqual([{ ...signal, reason: "question-asked", detail: "Waiting for your answer." }]);
    // An open thread already names the question itself.
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [],
        checkoutThreads: [asking],
        checkoutProviderRequestsByThreadId: {
          "code-a": [{ kind: "user-input", prompt: "Support the older format?" } as never],
        },
      }),
    ).toEqual([{ ...signal, reason: "question-asked", detail: "Support the older format?" }]);
  });

  it.each(["waiting", "interrupted"] as const)(
    "does not announce an unread %s Code thread as finished or invent an approval",
    (lifecycle) => {
      const thread = {
        ...codeBase,
        threadId: "held" as ThreadId,
        title: "Held",
        unread: true,
        lifecycle,
      };
      const signals = (row: typeof thread & { awaitingInput?: boolean }) =>
        collectThreadAttentionSignals({
          folderlessThreads: [],
          folderThreads: [],
          checkoutThreads: [row],
        });
      expect(signals(thread)).toEqual([]);
      expect(signals({ ...thread, awaitingInput: true })).toMatchObject([
        { reason: "approval-required", threadId: thread.threadId },
      ]);
    },
  );

  it("lists a checkout thread that finished a turn in the background, as Home counts it", () => {
    const base = {
      executionPolicy: "approval-gated" as const,
      lifecycle: "active" as const,
      providerInstanceId: "provider-one" as never,
      projectId: "project-1" as ThreadWithCheckout["projectId"],
    };
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [],
        checkoutThreads: [
          {
            ...base,
            threadId: "code-done" as ThreadId,
            title: "Finished",
            unread: true,
            coordinatorThreadId: "project-chat" as ThreadId,
          },
          {
            ...base,
            threadId: "project-chat" as ThreadId,
            title: "Project",
            unreadProjectReports: true,
            projectConversation: true,
          },
          {
            ...base,
            threadId: "project-inline" as ThreadId,
            title: "Project with a direct reply",
            projectConversation: true,
            unread: true,
          },
          {
            ...base,
            threadId: "code-running" as ThreadId,
            title: "Still running",
            unread: true,
            executing: true,
          },
          {
            ...base,
            threadId: "code-completed" as ThreadId,
            title: "Completed",
            unread: true,
            completedAt: "2026-10-01T10:00:00.000Z" as NonNullable<
              ThreadWithCheckout["completedAt"]
            >,
          },
        ],
      }),
    ).toEqual([
      {
        threadId: "code-done",
        reason: "turn-finished",
        title: "Finished",
        source: "code",
        projectId: "project-1",
      },
      {
        threadId: "project-inline",
        title: "Project with a direct reply",
        reason: "turn-finished",
        source: "code",
        projectId: "project-1",
      },
    ]);
  });

  it("raises a live Code approval with the summary the workspace shows", () => {
    const threadId = "code-a" as ThreadId;
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [],
        checkoutProviderRequestsByThreadId: {
          "code-a": [
            {
              kind: "approval",
              approvalId: "approval-1" as CodeApprovalId,
              summary: "Run bun run verify",
            },
            { kind: "input", requestId: "input-1", prompt: "Which branch?", options: [] },
          ],
        },
        checkoutThreads: [
          {
            executionPolicy: "approval-gated",
            lifecycle: "active",
            providerInstanceId: "provider-one" as never,
            projectId: "project-1" as ThreadWithCheckout["projectId"],
            threadId,
            title: "Diff pane",
          },
        ],
      }),
    ).toEqual([
      {
        threadId: "code-a",
        reason: "approval-required",
        title: "Diff pane",
        detail: "Run bun run verify",
        source: "code",
        projectId: "project-1",
      },
      {
        threadId: "code-a",
        reason: "question-asked",
        title: "Diff pane",
        detail: "Which branch?",
        source: "code",
        projectId: "project-1",
      },
    ]);
  });

  it("raises provider requests from a background checkout thread that is not active", () => {
    const activeThreadId = "code-active" as ThreadId;
    const backgroundThreadId = "code-background" as ThreadId;
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [],
        checkoutProviderRequestsByThreadId: {
          "code-background": [
            {
              kind: "approval",
              approvalId: "approval-bg" as CodeApprovalId,
              summary: "Delete node_modules",
            },
          ],
        },
        checkoutThreads: [
          {
            executionPolicy: "approval-gated",
            lifecycle: "active",
            providerInstanceId: "provider-one" as never,
            projectId: "project-1" as ThreadWithCheckout["projectId"],
            threadId: activeThreadId,
            title: "Active thread",
          },
          {
            executionPolicy: "approval-gated",
            lifecycle: "active",
            providerInstanceId: "provider-one" as never,
            projectId: "project-2" as ThreadWithCheckout["projectId"],
            threadId: backgroundThreadId,
            title: "Background thread",
          },
        ],
      }),
    ).toEqual([
      {
        threadId: "code-background",
        reason: "approval-required",
        title: "Background thread",
        detail: "Delete node_modules",
        source: "code",
        projectId: "project-2",
      },
    ]);
  });

  it("ignores empty provider-request entries", () => {
    expect(
      collectThreadAttentionSignals({
        folderlessThreads: [],
        folderThreads: [],
        checkoutProviderRequestsByThreadId: {
          "code-a": [],
        },
        checkoutThreads: [],
      }),
    ).toEqual([]);
  });
});

describe("collecting thread stops", () => {
  const now = Date.parse("2026-12-07T12:00:00.000Z");
  const at = (value: string) => value as NonNullable<ThreadWithCheckout["completedAt"]>;

  it("raises a failed turn for a Chat, a Work and a checkout thread whose row says so", () => {
    expect(
      collectThreadStops(
        {
          folderlessThreads: [
            {
              threadId: "chat-a",
              title: "Chat",
              latestTurnFailed: true,
              stopId: "attempt-1",
              unread: true,
            },
            { threadId: "chat-b", title: "Quiet", unread: true },
            // Read already: the person saw the failure, so it is not raised again.
            { threadId: "chat-c", title: "Read", latestTurnFailed: true },
          ],
          folderThreads: [
            {
              threadId: "work-a",
              title: "Work",
              latestTurnFailed: true,
              stopId: "turn-1",
              projectId: "project-1",
            },
          ],
          checkoutThreads: [
            {
              ...codeBase,
              threadId: "code-a" as ThreadId,
              title: "Code",
              latestTurnFailed: true,
              stopId: "work-1",
              unread: true,
            },
          ],
        },
        now,
      ),
    ).toEqual([
      {
        threadId: "chat-a",
        title: "Chat",
        source: "chat",
        reason: "turn-failed",
        stopId: "attempt-1",
      },
      {
        threadId: "work-a",
        title: "Work",
        source: "work",
        projectId: "project-1",
        reason: "turn-failed",
        stopId: "turn-1",
      },
      {
        threadId: "code-a",
        title: "Code",
        source: "code",
        projectId: "project-1",
        reason: "turn-failed",
        stopId: "work-1",
      },
    ]);
  });

  it("raises a usage-limit stop with the reset the host named", () => {
    expect(
      collectThreadStops(
        {
          folderlessThreads: [
            {
              threadId: "chat-a",
              title: "Reset named",
              limited: { resetsAt: at("2026-12-07T14:00:00.000Z") },
              latestTurnFailed: true,
              unread: true,
            },
            { threadId: "chat-b", title: "Billing stop", limited: {}, unread: true },
            {
              threadId: "chat-c",
              unread: true,
              title: "Reset passed",
              limited: { resetsAt: at("2026-12-07T11:00:00.000Z") },
            },
          ],
          folderThreads: [],
          checkoutThreads: [],
        },
        now,
      ),
    ).toEqual([
      {
        threadId: "chat-a",
        title: "Reset named",
        source: "chat",
        reason: "usage-limited",
        detail: "Resets in 2 hours",
      },
      { threadId: "chat-b", title: "Billing stop", source: "chat", reason: "usage-limited" },
    ]);
  });

  it("wakes early for the end of an active turn and never treats a limit reset as a reply", () => {
    const snooze = { until: at("2026-12-08T09:00:00.000Z"), at: at("2026-12-07T11:00:00.000Z") };
    const result = collectThreadAttention(
      {
        folderlessThreads: [
          {
            threadId: "ended",
            title: "Ended",
            unread: true,
            snooze: { ...snooze, duringTurn: true },
          },
          { threadId: "held", title: "Held", unread: true, snooze },
          { threadId: "limited", title: "Reset", unread: true, limited: { resetsAt: snooze.at } },
        ],
        folderThreads: [],
        checkoutThreads: [],
      },
      now,
    );
    expect(result.signals.map((signal) => signal.threadId)).toEqual(["ended"]);
    expect(result.stops).toEqual([]);
  });

  it("raises no stop for a snoozed or put-away thread", () => {
    const snooze = { until: at("2026-12-08T09:00:00.000Z"), at: at("2026-12-07T11:00:00.000Z") };
    expect(
      collectThreadStops(
        {
          folderlessThreads: [
            { threadId: "chat-a", title: "Snoozed", latestTurnFailed: true, snooze, unread: true },
            {
              threadId: "chat-b",
              title: "Put away",
              unread: true,
              limited: {},
              completedAt: "2026-12-07T10:00:00.000Z",
            },
          ],
          folderThreads: [{ threadId: "work-a", title: "Snoozed", limited: {}, snooze }],
          checkoutThreads: [
            {
              ...codeBase,
              threadId: "code-a" as ThreadId,
              title: "Put away",
              latestTurnFailed: true,
              unread: true,
              completedAt: "2026-12-07T10:00:00.000Z" as NonNullable<
                ThreadWithCheckout["completedAt"]
              >,
            },
            {
              ...codeBase,
              threadId: "code-b" as ThreadId,
              title: "Snoozed",
              latestTurnFailed: true,
              unread: true,
              snooze,
            },
          ],
        },
        now,
      ),
    ).toEqual([]);
  });

  it("keeps failed and limited turns out of Finished and only visits the failure in the jump", () => {
    const quiet = {
      folderlessThreads: [{ threadId: "chat-a", title: "Chat", unread: true }],
      folderThreads: [{ threadId: "work-a", title: "Work", unread: true }],
      checkoutThreads: [
        { ...codeBase, threadId: "code-a" as ThreadId, title: "Code", unread: true },
      ],
    };
    const stopped = {
      folderlessThreads: quiet.folderlessThreads.map((row) => ({
        ...row,
        latestTurnFailed: true as const,
      })),
      folderThreads: quiet.folderThreads.map((row) => ({ ...row, limited: {} })),
      checkoutThreads: quiet.checkoutThreads.map((row) => ({
        ...row,
        latestTurnFailed: true as const,
        limited: {},
      })),
    };
    expect(collectThreadAttentionSignals(quiet)).toHaveLength(3);
    const { signals, failed, stops } = collectThreadAttention(stopped, now);
    expect(signals).toEqual([]);
    expect(failed.map((row) => row.threadId)).toEqual(["chat-a"]);
    expect(stops.map((row) => row.reason)).toEqual([
      "turn-failed",
      "usage-limited",
      "usage-limited",
    ]);
  });
});

describe("collecting the threads whose row reads Failed", () => {
  const now = Date.parse("2026-12-07T12:00:00.000Z");

  it("lists a failed thread that is read, and leaves out one that is running, asking, limited or resting", () => {
    const failed = { latestTurnFailed: true as const };
    expect(
      collectFailedThreads(
        {
          folderlessThreads: [
            { threadId: "read", title: "Read", ...failed },
            { threadId: "running", title: "Running", activity: "working", ...failed },
            { threadId: "asking", title: "Asking", activity: "attention", ...failed },
            { threadId: "limited", title: "Limited", limited: {}, ...failed },
            {
              threadId: "settled",
              title: "Settled",
              completedAt: "2026-12-06T10:00:00.000Z",
              ...failed,
            },
            { threadId: "fine", title: "Fine" },
          ],
          folderThreads: [{ threadId: "work", title: "Work", projectId: "project-1", ...failed }],
          checkoutThreads: [],
        },
        now,
      ),
    ).toEqual([
      { threadId: "read", title: "Read", source: "chat" },
      { threadId: "work", title: "Work", source: "work", projectId: "project-1" },
    ]);
  });
});
