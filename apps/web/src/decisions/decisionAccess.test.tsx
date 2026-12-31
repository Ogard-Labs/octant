import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeThreadPendingRequest } from "@octant/contracts/pending-requests";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import DecisionsModule from "../dockModules/DecisionsModule";
import { inboxThreadKey, type ThreadAttentionSignal } from "../notifications/threadAttention";
import { homeDetail } from "../home/homeCounts";
import {
  folderlessQuestion,
  codeApproval,
  codeQuestion,
  decisionIds,
  pendingIds,
  workChildApproval,
  workLeadQuestion,
} from "../palette/pendingRequests.test-fixtures";
import { usePendingRequests } from "../pendingRequests/usePendingRequests";
import {
  createDecisionAccess,
  currentPendingRead,
  decisionWakeTimes,
  inboxWaitingThreads,
  waitingDecisions,
  windowWaitingThreads,
} from "./decisionAccess";
import { decision, decisionsFixture, suggestion } from "./decisions.test-fixtures";

const decisionCount = (...input: Parameters<typeof waitingDecisions>) =>
  waitingDecisions(...input).count;
const inboxWaitingThreadCount = (...input: Parameters<typeof inboxWaitingThreads>) =>
  inboxWaitingThreads(...input).inbox;

function setup() {
  const actions = {
    closeWorkspaceReaders: vi.fn(),
    openSubagentRequest: vi.fn(),
    openSearchResult: vi.fn(),
    closeDock: vi.fn(),
  };
  const { decisions } = decisionsFixture();
  return { actions, access: createDecisionAccess(decisions, actions, true) };
}

describe("the window's decisions", () => {
  it("shares one thread count across pending requests, notifications and paired hosts", () => {
    const child = workChildApproval();
    const { decisions } = decisionsFixture({ requests: [child, child], suggestions: [] });
    const read = decisions.shared?.read;
    if (!read) throw new Error("Expected a loaded read.");
    const approval = {
      source: "work",
      threadId: child.threadId,
      title: "Work",
      reason: "approval-required",
    } as const;
    const seen = inboxThreadKey(child);
    const paired = { hostId: "other", computer: "Paired", request: child, readOnly: false };
    expect(inboxWaitingThreads(read, [], decisions.now, [], seen)).toMatchObject({
      inbox: 0,
      unfocused: 1,
    });
    expect(
      inboxWaitingThreads(
        read,
        [approval, approval, { ...approval, reason: "turn-finished", threadId: "finished" }],
        decisions.now,
        [paired, paired],
        seen,
      ),
    ).toMatchObject({ inbox: 1, unfocused: 2 });
    expect(inboxWaitingThreads(read, [approval], decisions.now, [paired])).toMatchObject({
      inbox: 2,
      unfocused: 2,
    });
  });

  it("defers the same question for the jump, notices and badge until it is due", () => {
    const deferredUntil = "2026-10-06T12:00:00.000Z";
    const deferred = decodeThreadPendingRequest({
      ...folderlessQuestion(),
      deferredUntil,
      deferralKey: "8".repeat(64),
    });
    const { decisions } = decisionsFixture({ requests: [deferred], suggestions: [] });
    const read = decisions.shared?.read;
    if (read?.status !== "ready") throw new Error("Expected a loaded read.");
    const signal = {
      source: "chat",
      threadId: deferred.threadId,
      title: "Chat",
      reason: "question-asked",
    } as const;
    expect(inboxWaitingThreads(read, [signal], decisions.now)).toEqual({
      signals: [],
      pairedTargets: [],
      pairedWaiting: [],
      unlistedWaiting: [],
      requestTimes: new Map(),
      inbox: 0,
      unfocused: 0,
    });
    const due = {
      signals: [signal],
      pairedTargets: [],
      pairedWaiting: [],
      unlistedWaiting: [],
      inbox: 1,
      unfocused: 1,
      requestTimes: new Map([
        ["chat:" + deferred.threadId + ":question-asked", Date.parse(deferred.requestedAt)],
      ]),
    };
    expect(inboxWaitingThreads(read, [signal], Date.parse(deferredUntil))).toEqual(due);
    expect(
      inboxWaitingThreads(
        { ...read, requests: [deferred, folderlessQuestion()] },
        [signal],
        decisions.now,
      ),
    ).toEqual(due);
  });

  it("routes a Work lead's question while keeping inferred suggestions in Inbox only", () => {
    const question = workLeadQuestion();
    const { decisions } = decisionsFixture({ requests: [question], suggestions: [suggestion] });
    const read = decisions.shared?.read;
    if (!read) throw new Error("Expected a loaded read.");
    const waiting = windowWaitingThreads(read, [], decisions.now, []);
    expect(waiting.inbox).toBe(2);
    expect(waiting.signals).toEqual([
      {
        source: "work",
        threadId: question.threadId,
        title: question.threadTitle,
        projectId: question.projectId,
        reason: "question-asked",
      },
    ]);
  });

  it("names one row for every counted thread the list holds no current request for", () => {
    const listed = workChildApproval();
    const earlier = decodeThreadPendingRequest({
      ...decision,
      historical: true,
      deferralKey: "9".repeat(64),
    });
    const { decisions } = decisionsFixture({ requests: [listed, earlier], suggestions: [] });
    const read = decisions.shared?.read;
    if (!read) throw new Error("Expected a loaded read.");
    const signal = (
      source: "work" | "code",
      threadId: string,
      reason: ThreadAttentionSignal["reason"],
    ) => ({ source, threadId, title: threadId, reason }) as const;
    const { inbox, unlistedWaiting } = inboxWaitingThreads(
      read,
      [
        signal("work", String(listed.threadId), "approval-required"),
        signal("code", "elsewhere", "follow-up-due"),
        signal("code", "elsewhere", "approval-required"),
        signal("code", "finished", "turn-finished"),
      ],
      decisions.now,
    );
    expect(unlistedWaiting).toEqual([
      expect.objectContaining({ threadId: earlier.threadId, asks: earlier.text }),
      signal("code", "elsewhere", "approval-required"),
    ]);
    // The listed thread, and one row for each of the others.
    expect(inbox).toBe(1 + unlistedWaiting.length);
  });

  it("says what a thread's cards ask for only when they all ask for the same", () => {
    const kinds = (...requests: ReturnType<typeof codeQuestion>[]) => {
      const { decisions } = decisionsFixture({ requests, suggestions: [] });
      const read = decisions.shared?.read;
      if (!read) throw new Error("Expected a loaded read.");
      return waitingDecisions(read, decisions.now, {
        mode: "code",
        threadId: pendingIds.checkoutThread,
      });
    };
    expect(kinds(codeApproval())).toEqual({ count: 1, asks: "approval" });
    expect(kinds(codeQuestion())).toEqual({ count: 1, asks: "user-input" });
    expect(kinds(codeApproval(), codeQuestion())).toEqual({ count: 2 });
    expect(kinds()).toEqual({ count: 0 });
  });

  it("tells what a finished reply suggests from what a turn waits for", () => {
    const thread = { mode: "code", threadId: pendingIds.checkoutThread } as const;
    const of = (...requests: ReturnType<typeof codeQuestion>[]) => {
      const { decisions } = decisionsFixture({ requests, suggestions: [suggestion] });
      const read = decisions.shared?.read;
      if (!read) throw new Error("Expected a loaded read.");
      return waitingDecisions(read, decisions.now, thread);
    };
    expect(of()).toEqual({ count: 1, suggested: true });
    expect(of(codeQuestion())).toEqual({ count: 2, asks: "user-input" });
  });

  it("counts cards in the active thread and distinct waiting threads across Inbox", () => {
    const earlier = decodeThreadPendingRequest({
      ...decision,
      historical: true,
      deferralKey: "9".repeat(64),
    });
    const { decisions } = decisionsFixture();
    const shared = decisions.shared;
    if (shared?.read.status !== "ready") throw new Error("Expected a loaded read.");
    const historical = { ...shared.read, requests: [earlier], asks: [], suggestions: [] };
    expect(windowWaitingThreads(historical, [], decisions.now, [])).toMatchObject({
      inbox: 1,
      signals: [],
    });
    const read = { ...shared.read, requests: [...shared.read.requests, earlier] };
    const code = { mode: "code", threadId: pendingIds.checkoutThread } as const;
    const work = { mode: "work", threadId: pendingIds.folderThread } as const;
    expect(decisionCount(read, decisions.now, code)).toBe(3);
    expect(decisionCount(read, decisions.now, { ...code, mode: "work" })).toBe(0);
    expect(decisionCount(read, decisions.now, work)).toBe(1);
    expect(
      inboxWaitingThreadCount(
        read,
        [{ ...code, title: "Parser", reason: "question-asked", source: "code" }],
        decisions.now,
      ),
    ).toBe(2);
    // The watched thread suppresses ordinary attention but its decisions stay in Inbox.
    expect(inboxWaitingThreadCount(read, [], decisions.now, [], inboxThreadKey(work))).toBe(1);
    expect(inboxWaitingThreadCount(read, [], decisions.now, [], inboxThreadKey(code))).toBe(2);
    expect(
      inboxWaitingThreadCount(
        read,
        [{ threadId: code.threadId, title: "Other", reason: "approval-required", source: "work" }],
        decisions.now,
      ),
    ).toBe(3);
    expect(decisionWakeTimes(read)).toEqual(["2026-10-06T12:00:00.000Z"]);
    expect(decisionCount(read, Date.parse("2026-10-06T12:00:00.000Z"), work)).toBe(2);
    expect(currentPendingRead({ ...shared, read }).read).toEqual(shared.read);
  });

  it("counts a paired request once on Home even when the local list is empty", () => {
    const { decisions } = decisionsFixture({ requests: [], suggestions: [] });
    const read = decisions.shared?.read;
    if (!read) throw new Error("Expected a loaded read.");
    const host = { hostId: "paired", computer: "Office", request: decision, readOnly: false };
    const needYou = inboxWaitingThreadCount(read, [], decisions.now, [
      host,
      host,
      { ...host, hostId: "offline", readOnly: true },
    ]);
    const counts = { needYou, working: 0 };
    const home = (includesNonThreads: boolean) =>
      homeDetail(decisions.now, { ...counts, finished: 0, includesNonThreads }, 0);
    expect(home(false)).toContain("One thread needs you.");
    expect(home(true)).toContain("One item is in Inbox.");
  });

  it("opens a title in its own thread and Project without jumping to a reply or opening Find", () => {
    const { actions, access } = setup();
    for (const row of [decision, suggestion, folderlessQuestion()]) {
      access.decisions.onOpenThread(row);
      expect(actions.openSearchResult).toHaveBeenLastCalledWith(
        {
          mode: row.mode,
          threadId: row.threadId,
          title: row.threadTitle,
          ...(row.projectId === undefined ? {} : { projectId: row.projectId }),
          folderLabel: "",
          archived: false,
        },
        undefined,
      );
    }
    expect(actions.closeWorkspaceReaders).toHaveBeenCalledTimes(3);
    expect(actions.closeDock).toHaveBeenCalledTimes(3);
  });

  it("opens the source turn in its own Project and routes child asks through Agents", () => {
    const { actions, access } = setup();
    access.onOpenSource(suggestion);
    expect(actions.closeDock).toHaveBeenCalledOnce();
    expect(actions.openSearchResult).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "code",
        threadId: pendingIds.checkoutThread,
        projectId: pendingIds.project,
        turnId: suggestion.sourceTurnId,
        field: "reply",
      }),
      suggestion.text,
    );
    access.onOpenSource(decision);
    expect(actions.openSearchResult).toHaveBeenLastCalledWith(
      expect.objectContaining({ turnId: decisionIds.operation }),
      undefined,
    );
    access.onOpenSource(folderlessQuestion());
    expect(actions.openSearchResult).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "chat", turnId: pendingIds.turn }),
      undefined,
    );
    const child = workChildApproval();
    access.decisions.onOpenThread(child);
    access.onOpenSource(child);
    expect(actions.openSubagentRequest).toHaveBeenCalledTimes(2);
    expect(actions.openSubagentRequest).toHaveBeenCalledWith(child);
    expect(actions.openSearchResult).toHaveBeenCalledTimes(3);
  });

  it("reuses a complete read, narrows before the limit, and never lends local cards to another host", async () => {
    const { access } = setup();
    const listDecisions = vi.fn(async () => ({
      requests: [decision],
      suggestions: [],
      truncated: false,
    }));
    const decisions = {
      ...access.decisions,
      pendingRequestClient: { list: vi.fn(), listDecisions },
    };
    const subject = {
      threadId: pendingIds.checkoutThread,
      mode: "code",
      hostId: String(LOCAL_HOST_ID),
    } as const;
    const { rerender } = render(
      <DecisionsModule subject={subject} decisionAccess={{ ...access, decisions }} />,
    );
    expect(screen.getByText(suggestion.text)).toBeVisible();
    expect(listDecisions).not.toHaveBeenCalled();
    const { shared } = decisionsFixture({
      truncated: true,
      requests: [],
      suggestions: [],
    }).decisions;
    if (shared === undefined) throw new Error("Expected a shared read.");
    const truncated = { ...access, decisions: { ...decisions, shared } };
    rerender(<DecisionsModule subject={subject} decisionAccess={truncated} />);
    expect(await screen.findByText(decision.text)).toBeVisible();
    expect(listDecisions).toHaveBeenCalledWith(pendingIds.checkoutThread, expect.any(AbortSignal));
    rerender(
      <DecisionsModule subject={{ ...subject, hostId: "paired" }} decisionAccess={truncated} />,
    );
    expect(screen.getByText("Decisions can't open here")).toBeVisible();
    expect(screen.queryByText(decision.text)).toBeNull();
    expect(listDecisions).toHaveBeenCalledOnce();
  });

  it("keeps matching thread IDs on paired computers separate and sends no answers locally", async () => {
    const { access } = setup();
    const user = userEvent.setup();
    const host = { hostId: "paired", computer: "Office", request: decision, readOnly: false };
    const paired = {
      asks: [host, { ...host, hostId: "offline", computer: "Laptop", readOnly: true }],
      onOpen: vi.fn(),
    };
    const subject = {
      threadId: pendingIds.checkoutThread,
      mode: "code",
      hostId: "paired",
    } as const;
    const shared = access.decisions.shared;
    if (!shared) throw new Error("Expected a shared read.");
    expect(decisionCount(shared.read, access.decisions.now, subject, paired.asks)).toBe(1);
    expect(
      decisionCount(
        shared.read,
        access.decisions.now,
        { ...subject, hostId: "offline" },
        paired.asks,
      ),
    ).toBe(0);
    expect(
      inboxWaitingThreadCount(shared.read, [], access.decisions.now, [...paired.asks, host]),
    ).toBe(3);
    const { rerender } = render(
      <DecisionsModule subject={subject} decisionAccess={{ ...access, paired }} />,
    );
    expect(screen.getByText("Office")).toBeVisible();
    expect(screen.getByText(decision.threadTitle)).toBeVisible();
    expect(screen.queryByText("Reply")).toBeNull();
    expect(screen.queryByText(suggestion.text)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open thread" }));
    expect(paired.onOpen).toHaveBeenCalledWith("paired", pendingIds.checkoutThread);
    rerender(
      <DecisionsModule
        subject={{ ...subject, hostId: "offline" }}
        decisionAccess={{ ...access, paired }}
      />,
    );
    expect(screen.getByText("Not connected")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open thread" })).toBeNull();
    expect(screen.queryByText(decision.text)).toBeNull();
  });

  it("clears stale results on scope change and distinguishes refusal from an empty queue", async () => {
    const client = {
      list: vi.fn(),
      listDecisions: vi
        .fn()
        .mockResolvedValueOnce({
          requests: [decision],
          suggestions: [suggestion],
          truncated: false,
        })
        .mockRejectedValueOnce(new Error("Unavailable")),
    };
    const { result, rerender } = renderHook(
      (workspace: string) =>
        usePendingRequests(client, { feedRevision: 0, settings: "code", workspace }, "window"),
      { initialProps: "one" },
    );
    await waitFor(() =>
      expect(result.current.read).toMatchObject({ status: "ready", suggestions: [suggestion] }),
    );
    rerender("two");
    await waitFor(() =>
      expect(result.current.read).toMatchObject({
        status: "ready",
        unavailable: true,
        requests: [],
      }),
    );
    expect(client.list).not.toHaveBeenCalled();
  });
});
