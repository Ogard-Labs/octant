import {
  BrowserAutomationClientFailure,
  type BrowserAutomationClient,
} from "@octant/client-runtime/browser-automation-client";
import type { ComputerUseClient } from "@octant/client-runtime/computer-use-client";
import type { BrowserAutomationSnapshot } from "@octant/contracts/browser-automation-rpc";
import type { ApprovalOutsideContent } from "@octant/contracts/content-provenance";
import type { ComputerUseSessionView } from "@octant/contracts/computer-use";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadActivityEnvironment } from "./ThreadActivityEnvironment";
import { within } from "@testing-library/react";
import { publishBrowserTabPage, resetBrowserTabPages } from "../browser/browserTabPages";
import { holdEnvironmentPictureSlot } from "../shell/environmentPictureSlot";
import { ThreadActivityPictureInPicture } from "./ThreadActivityPictureInPicture";
// The page cards load with a thread's first Browser card. Loaded here, a test
// waits for the cards and never for the module.
import "./ThreadBrowserCards";
import {
  agentBrowserCardContext,
  dismissLiveBrowserCard,
  resetBrowserCardActivityForTests,
  restoreBrowserCard,
} from "./browserCardActivity";

afterEach(resetBrowserCardActivityForTests);

const threadId = "20000000-0000-4000-8000-000000000001";
const otherThreadId = "20000000-0000-4000-8000-000000000002";
const contextId = "30000000-0000-4000-8000-000000000001";

describe("ThreadActivityPictureInPicture", () => {
  it("defers Browser and Computer Use probes until the transcript is display-ready", async () => {
    const browser = { inspectThread: vi.fn() } as unknown as BrowserAutomationClient;
    const computerUse = { list: vi.fn() } as unknown as ComputerUseClient;
    const { rerender } = render(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        computerUseClient={computerUse}
        enabled={false}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    expect(screen.getByText("Conversation")).toBeVisible();
    expect(browser.inspectThread).not.toHaveBeenCalled();
    expect(computerUse.list).not.toHaveBeenCalled();

    vi.mocked(browser.inspectThread).mockResolvedValue({
      status: "ready",
      threadId,
      evidence: [],
    } as never);
    vi.mocked(computerUse.list).mockResolvedValue([]);
    rerender(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        computerUseClient={computerUse}
        enabled
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalledOnce());
    expect(computerUse.list).toHaveBeenCalledOnce();
  });

  it("reports a Computer Use session only while the PiP renders it", async () => {
    const session = computerSession(threadId, "running");
    const onComputerUseSessionChange = vi.fn();
    const computerUse = {
      list: vi.fn(async () => [session]),
    } as unknown as ComputerUseClient;
    const { unmount } = render(
      <ThreadActivityPictureInPicture
        computerUseClient={computerUse}
        onComputerUseSessionChange={onComputerUseSessionChange}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await waitFor(() =>
      expect(onComputerUseSessionChange).toHaveBeenCalledWith(
        threadId,
        String(session.sessionId),
        true,
      ),
    );
    unmount();
    expect(onComputerUseSessionChange).toHaveBeenLastCalledWith(
      threadId,
      String(session.sessionId),
      false,
    );
  });

  it("does not report a Computer Use exclusion while polling is pending or failed", async () => {
    const firstPoll = deferred<ReadonlyArray<ComputerUseSessionView>>();
    const session = computerSession(threadId, "running");
    const onComputerUseSessionChange = vi.fn();
    const list = vi
      .fn()
      .mockImplementationOnce(() => firstPoll.promise)
      .mockRejectedValue(new Error("host disconnected"));
    const computerUse = {
      list,
    } as unknown as ComputerUseClient;

    render(
      <ThreadActivityPictureInPicture
        computerUseClient={computerUse}
        onComputerUseSessionChange={onComputerUseSessionChange}
        pollIntervalMs={10}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await waitFor(() => expect(list).toHaveBeenCalledOnce());
    expect(onComputerUseSessionChange).not.toHaveBeenCalledWith(
      threadId,
      String(session.sessionId),
      true,
    );

    await act(async () => {
      firstPoll.resolve([session]);
      await firstPoll.promise;
    });
    await waitFor(() =>
      expect(onComputerUseSessionChange).toHaveBeenCalledWith(
        threadId,
        String(session.sessionId),
        true,
      ),
    );
    // The rejected poll settles immediately, and a short interval can
    // legitimately schedule more than one failed refresh before the next
    // assertion tick. The contract is that a subsequent poll occurred and the
    // resulting transition happened, never an unstable exact call count.
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() =>
      expect(onComputerUseSessionChange).toHaveBeenLastCalledWith(
        threadId,
        String(session.sessionId),
        false,
      ),
    );
  });

  it("lets Environment show and hide the Computer Use preview without stopping it", async () => {
    const user = userEvent.setup();
    const computerUse = {
      list: vi.fn(async () => [computerSession(threadId, "running")]),
      stop: vi.fn(),
    } as unknown as ComputerUseClient;
    render(
      <ThreadActivityPictureInPicture
        computerUseClient={computerUse}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <section aria-label="Environment">
          <ThreadActivityEnvironment />
        </section>
      </ThreadActivityPictureInPicture>,
    );
    const environment = screen.getByRole("region", { name: "Environment" });
    expect(
      await screen.findByRole("complementary", { name: "Thread activity preview" }),
    ).toBeVisible();
    await user.click(within(environment).getByRole("button", { name: "Hide Picture in Picture" }));
    expect(
      screen.queryByRole("complementary", { name: "Thread activity preview" }),
    ).not.toBeInTheDocument();
    expect(computerUse.stop).not.toHaveBeenCalled();
    await user.click(within(environment).getByRole("button", { name: "Show Picture in Picture" }));
    expect(
      await screen.findByRole("complementary", { name: "Thread activity preview" }),
    ).toBeVisible();
  });

  it("opens the Browser surface once when Browser activity first appears", async () => {
    const onOpenBrowser = vi.fn();
    const browser = {
      inspectThread: vi.fn(async () => browserSnapshot()),
    } as unknown as BrowserAutomationClient;

    render(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        onOpenBrowser={onOpenBrowser}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeDefined());
    await waitFor(() => expect(onOpenBrowser).toHaveBeenCalledOnce());
    expect(onOpenBrowser).toHaveBeenCalledWith({ sessionIds: [contextId] });
  });

  it("does not ask the shell to reopen while the same Browser session keeps polling", async () => {
    const onOpenBrowser = vi.fn();
    const browser = {
      inspectThread: vi.fn(async () => browserSnapshot()),
    } as unknown as BrowserAutomationClient;

    render(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        onOpenBrowser={onOpenBrowser}
        pollIntervalMs={10}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeDefined());
    await waitFor(() => expect(onOpenBrowser).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(vi.mocked(browser.inspectThread).mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    expect(onOpenBrowser).toHaveBeenCalledOnce();
    expect(onOpenBrowser).toHaveBeenCalledWith({ sessionIds: [contextId] });
  });

  it("notifies the shell again after remounting the same live Browser session", async () => {
    const onOpenBrowser = vi.fn();
    const browser = {
      inspectThread: vi.fn(async () => browserSnapshot()),
    } as unknown as BrowserAutomationClient;
    const ui = (
      <ThreadActivityPictureInPicture
        browserClient={browser}
        onOpenBrowser={onOpenBrowser}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>
    );

    const { unmount } = render(ui);
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeDefined());
    await waitFor(() => expect(onOpenBrowser).toHaveBeenCalledOnce());
    unmount();

    render(ui);
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeDefined());
    await waitFor(() => expect(onOpenBrowser).toHaveBeenCalledTimes(2));
    expect(onOpenBrowser).toHaveBeenNthCalledWith(2, { sessionIds: [contextId] });
  });

  it("asks the shell to surface a later Browser session after the previous one ends", async () => {
    const onOpenBrowser = vi.fn();
    const nextContextId = "31000000-0000-4000-8000-000000000002";
    const ready = {
      status: "ready",
      threadId,
      evidence: [],
    } as unknown as BrowserAutomationSnapshot;
    const nextSession = browserSnapshot(threadId, nextContextId);
    const first = deferred<BrowserAutomationSnapshot>();
    const idle = deferred<BrowserAutomationSnapshot>();
    const later = deferred<BrowserAutomationSnapshot>();
    const inspectThread = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => idle.promise)
      .mockImplementation(() => later.promise);
    const browser = { inspectThread } as unknown as BrowserAutomationClient;

    render(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        onOpenBrowser={onOpenBrowser}
        pollIntervalMs={10}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await waitFor(() => expect(inspectThread).toHaveBeenCalledOnce());
    await act(async () => {
      first.resolve(browserSnapshot());
      await first.promise;
    });
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeDefined());
    await waitFor(() => expect(onOpenBrowser).toHaveBeenCalledOnce());

    await waitFor(() => expect(inspectThread.mock.calls.length).toBeGreaterThanOrEqual(2));
    await act(async () => {
      idle.resolve(ready);
      await idle.promise;
    });
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeUndefined());

    await waitFor(() => expect(inspectThread.mock.calls.length).toBeGreaterThanOrEqual(3));
    await act(async () => {
      later.resolve(nextSession);
      await later.promise;
    });
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeDefined());
    await waitFor(() => expect(onOpenBrowser).toHaveBeenCalledTimes(2));
    expect(onOpenBrowser).toHaveBeenNthCalledWith(1, { sessionIds: [contextId] });
    expect(onOpenBrowser).toHaveBeenNthCalledWith(2, { sessionIds: [nextContextId] });
  });

  it("names each thread's Browser session without sharing one callback payload", async () => {
    const onOpenFirst = vi.fn();
    const onOpenSecond = vi.fn();
    const firstBrowser = {
      inspectThread: vi.fn(async () => browserSnapshot()),
    } as unknown as BrowserAutomationClient;
    const secondContextId = "32000000-0000-4000-8000-000000000003";
    const secondBrowser = {
      inspectThread: vi.fn(async () => browserSnapshot(otherThreadId, secondContextId)),
    } as unknown as BrowserAutomationClient;

    render(
      <>
        <ThreadActivityPictureInPicture
          browserClient={firstBrowser}
          onOpenBrowser={onOpenFirst}
          pollIntervalMs={60_000}
          threadId={threadId as never}
        >
          <div>First conversation</div>
        </ThreadActivityPictureInPicture>
        <ThreadActivityPictureInPicture
          browserClient={secondBrowser}
          onOpenBrowser={onOpenSecond}
          pollIntervalMs={60_000}
          threadId={otherThreadId as never}
        >
          <div>Second conversation</div>
        </ThreadActivityPictureInPicture>
      </>,
    );

    await waitFor(() => expect(onOpenFirst).toHaveBeenCalledWith({ sessionIds: [contextId] }));
    await waitFor(() =>
      expect(onOpenSecond).toHaveBeenCalledWith({ sessionIds: [secondContextId] }),
    );
    expect(onOpenFirst).toHaveBeenCalledOnce();
    expect(onOpenSecond).toHaveBeenCalledOnce();
  });

  it("renders a live Browser picture-in-picture card while out of sight and stops polling pictures when visible or dismissed", async () => {
    const hiddenSession = "33000000-0000-4000-8000-000000000009";
    const browser = {
      inspectThread: vi.fn(async () => browserSnapshot(threadId, hiddenSession)),
    } as unknown as BrowserAutomationClient;
    const ui = (visible: boolean) => (
      <ThreadActivityPictureInPicture
        browserClient={browser}
        browserVisible={visible}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>
    );

    const { rerender, unmount } = render(ui(false));
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBe(hiddenSession));
    expect(browser.inspectThread).toHaveBeenCalledWith({ threadId }, expect.any(AbortSignal));
    const preview = await screen.findByRole("group", { name: "Browser preview" });
    expect(preview).toBeVisible();
    expect(preview.querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,AQID");
    expect(within(preview).getByText("Example")).toBeVisible();
    expect(within(preview).getByText("example.com")).toBeVisible();

    rerender(ui(true));
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeUndefined());
    expect(screen.queryByRole("group", { name: "Browser preview" })).not.toBeInTheDocument();
    expect(browser.inspectThread).toHaveBeenLastCalledWith(
      { threadId, freshPicture: false },
      expect.any(AbortSignal),
    );

    rerender(ui(false));
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBe(hiddenSession));
    expect(await screen.findByRole("group", { name: "Browser preview" })).toBeVisible();

    // A preview the person dismissed stays dismissed after the pane remounts.
    dismissLiveBrowserCard(threadId);
    unmount();
    render(ui(false));
    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalled());
    expect(agentBrowserCardContext(threadId)).toBeUndefined();
    expect(screen.queryByRole("group", { name: "Browser preview" })).not.toBeInTheDocument();
  });

  it("filters Computer Use to the exact thread and keeps approval and stop visible", async () => {
    const user = userEvent.setup();
    const waiting = computerSession(threadId, "waiting-for-approval");
    const running = computerSession(threadId, "running");
    const stopped = computerSession(threadId, "stopped");
    const computerUse = {
      list: vi.fn(async () => [computerSession(otherThreadId, "running"), waiting]),
      decide: vi.fn(async () => running),
      stop: vi.fn(async () => stopped),
      inspect: vi.fn(async () => waiting),
    } as unknown as ComputerUseClient;
    const browser = {
      inspectThread: vi.fn(async () => ({
        status: "ready",
        threadId,
        evidence: [],
      })),
    } as unknown as BrowserAutomationClient;

    render(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        computerUseClient={computerUse}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    expect(await screen.findByText("Computer Use")).toBeVisible();
    expect(screen.getByText("click in Preview")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Allow computer access?" })).toBeVisible();
    expect(screen.queryByText("Approval needed")).not.toBeInTheDocument();
    expect(screen.queryByText(otherThreadId)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Approve once" }));
    await waitFor(() => expect(computerUse.decide).toHaveBeenCalledOnce());
    // The state reads once, on the card itself; there is no footer repeating it.
    expect(screen.getByText("Computer Use running")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Stop Computer Use" }));
    await waitFor(() => expect(computerUse.stop).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        screen.queryByRole("complementary", {
          name: "Thread activity preview",
        }),
      ).not.toBeInTheDocument(),
    );
  });

  it("describes an application-session approval in expanded and collapsed PiP", async () => {
    const user = userEvent.setup();
    const waiting = computerSession(threadId, "waiting-for-approval", "application-session");
    const computerUse = {
      list: vi.fn(async () => [waiting]),
      decide: vi.fn(async () => waiting),
      stop: vi.fn(async () => waiting),
      inspect: vi.fn(async () => waiting),
    } as unknown as ComputerUseClient;

    render(
      <ThreadActivityPictureInPicture
        computerUseClient={computerUse}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    expect(await screen.findByRole("button", { name: "Allow app for this thread" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Hide activity preview" }));
    expect(screen.getByRole("button", { name: "Allow app for this thread" })).toBeVisible();
  });

  it("keeps Computer Use approval and stop controls while the preview is collapsed", async () => {
    const user = userEvent.setup();
    const waiting = computerSession(threadId, "waiting-for-approval");
    const stopped = computerSession(threadId, "stopped");
    const computerUse = {
      list: vi.fn(async () => [waiting]),
      decide: vi.fn(async () => waiting),
      stop: vi.fn(async () => stopped),
      inspect: vi.fn(async () => waiting),
    } as unknown as ComputerUseClient;

    render(
      <ThreadActivityPictureInPicture
        computerUseClient={computerUse}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    expect(await screen.findByRole("button", { name: "Approve once" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Hide activity preview" }));

    expect(
      screen.getByRole("button", { name: "Show Computer Use activity preview" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Approve once" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Deny" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Stop Computer Use" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Stop Computer Use" }));
    await waitFor(() => expect(computerUse.stop).toHaveBeenCalledOnce());
  });

  it("offers Remember for this Project in the thread preview card when the host allows remembering", async () => {
    const user = userEvent.setup();
    const base = computerSession(threadId, "waiting-for-approval");
    const waiting = {
      ...base,
      pendingApproval: {
        ...base.pendingApproval!,
        scope: "application-session" as const,
        canRememberForProject: true,
      },
    };
    const running = computerSession(threadId, "running");
    const computerUse = {
      list: vi.fn(async () => [waiting]),
      decide: vi.fn(async () => running),
      stop: vi.fn(async () => running),
      inspect: vi.fn(async () => waiting),
    } as unknown as ComputerUseClient;

    render(
      <ThreadActivityPictureInPicture
        computerUseClient={computerUse}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    const remember = await screen.findByRole("button", { name: "Remember for this Project" });
    expect(remember).toBeVisible();
    await user.click(remember);
    await waitFor(() =>
      expect(computerUse.decide).toHaveBeenCalledWith({
        sessionId: waiting.sessionId,
        threadId: waiting.threadId,
        authority: waiting.authority,
        actionId: waiting.pendingApproval.actionId,
        approvalId: waiting.pendingApproval.approvalId,
        decision: "approved",
        rememberForProject: true,
      }),
    );
  });

  it("opens the full prompt, with its sources, before a marked approval can be given from the collapsed strip", async () => {
    const user = userEvent.setup();
    const waiting = computerSession(threadId, "waiting-for-approval", undefined, {
      sourceCount: 1,
      sources: [
        {
          sourceLabel: "web-fetch",
          ingestionCount: 2,
          firstIngestedAt: "2026-08-10T11:00:00.000Z" as never,
          lastIngestedAt: "2026-08-10T11:30:00.000Z" as never,
        },
      ],
    });
    const computerUse = {
      list: vi.fn(async () => [waiting]),
      decide: vi.fn(async () => waiting),
      stop: vi.fn(async () => waiting),
      inspect: vi.fn(async () => waiting),
    } as unknown as ComputerUseClient;

    render(
      <ThreadActivityPictureInPicture
        computerUseClient={computerUse}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    expect(await screen.findByText("Web pages")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Hide activity preview" }));

    expect(screen.queryByRole("button", { name: "Approve once" })).not.toBeInTheDocument();
    expect(screen.queryByText("Web pages")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review before approving" }));

    expect(screen.getByText("Web pages")).toBeVisible();
    expect(screen.getByRole("button", { name: "Approve once" })).toBeVisible();
    expect(computerUse.decide).not.toHaveBeenCalled();
  });

  it("answers nothing to the second press of a double click, on the card or its strip", async () => {
    const user = userEvent.setup();
    const waiting = computerSession(threadId, "waiting-for-approval");
    const computerUse = {
      list: vi.fn(async () => [waiting]),
      decide: vi.fn(async () => waiting),
      stop: vi.fn(async () => waiting),
      inspect: vi.fn(async () => waiting),
    } as unknown as ComputerUseClient;
    render(
      <ThreadActivityPictureInPicture
        computerUseClient={computerUse}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );
    const secondPress = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }), { detail: 2 });
    await screen.findByRole("button", { name: "Approve once" });
    secondPress("Approve once");
    secondPress("Deny");
    secondPress("Stop Computer Use");
    await user.click(screen.getByRole("button", { name: "Hide activity preview" }));
    secondPress("Approve once");
    secondPress("Deny");
    // Stop moves up to where Approve stood once that is answered.
    secondPress("Stop Computer Use");
    expect(computerUse.decide).not.toHaveBeenCalled();
    expect(computerUse.stop).not.toHaveBeenCalled();
  });

  it("fails closed for another thread's answer and reports nothing for it", async () => {
    const browser = {
      inspectThread: vi
        .fn()
        .mockResolvedValueOnce({ ...browserSnapshot(), threadId: otherThreadId })
        .mockResolvedValue(browserSnapshot()),
    } as unknown as BrowserAutomationClient;
    const { rerender } = render(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalledOnce());
    expect(agentBrowserCardContext(threadId)).toBeUndefined();
    expect(agentBrowserCardContext(otherThreadId)).toBeUndefined();

    rerender(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        pollIntervalMs={1}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBe(contextId));
  });

  it("withdraws the live session when a later authority poll fails", async () => {
    const failedPoll = deferred<BrowserAutomationSnapshot>();
    const browser = {
      inspectThread: vi
        .fn()
        .mockResolvedValueOnce(browserSnapshot())
        .mockImplementationOnce(() => failedPoll.promise)
        .mockRejectedValue(new Error("host disconnected")),
    } as unknown as BrowserAutomationClient;

    render(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        pollIntervalMs={10}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBe(contextId));
    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalledTimes(2));
    failedPoll.reject(new Error("host disconnected"));
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeUndefined());
  });

  it("never carries a session across a thread authority change", async () => {
    const nextThreadPoll = deferred<BrowserAutomationSnapshot>();
    const browser = {
      inspectThread: vi
        .fn()
        .mockResolvedValueOnce(browserSnapshot())
        .mockImplementationOnce(() => nextThreadPoll.promise),
    } as unknown as BrowserAutomationClient;
    const { rerender } = render(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBe(contextId));
    rerender(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        pollIntervalMs={60_000}
        threadId={otherThreadId as never}
      >
        <div>Other conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    expect(agentBrowserCardContext(otherThreadId)).toBeUndefined();
    await waitFor(() => expect(agentBrowserCardContext(threadId)).toBeUndefined());
  });
});

describe("Browser activity", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    try {
      window.localStorage.clear();
    } catch {
      // Storage may be unavailable.
    }
  });

  function renderPreview(
    browser: BrowserAutomationClient,
    extra: Partial<React.ComponentProps<typeof ThreadActivityPictureInPicture>> = {},
  ) {
    return render(
      <ThreadActivityPictureInPicture
        browserClient={browser}
        pollIntervalMs={60_000}
        threadId={threadId as never}
        {...extra}
      >
        <div>Conversation</div>
      </ThreadActivityPictureInPicture>,
    );
  }

  function liveBrowser(sessionId: string) {
    return {
      inspectThread: vi.fn(async () => browserSnapshot(threadId, sessionId)),
    } as unknown as BrowserAutomationClient;
  }

  it("polls no pictures and renders no Browser preview while the Browser tab is already on screen", async () => {
    const browser = liveBrowser("34000000-0000-4000-8000-000000000001");
    renderPreview(browser, { browserVisible: true });

    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalled());
    expect(screen.queryByRole("group", { name: "Browser preview" })).not.toBeInTheDocument();
    expect(browser.inspectThread).toHaveBeenCalledWith(
      { threadId, freshPicture: false },
      expect.any(AbortSignal),
    );
  });

  it.each([
    [
      "failed",
      (live: BrowserAutomationSnapshot) => ({
        ...live,
        status: "failed" as const,
        failure: { category: "failed" as const, message: "The browser action failed." },
      }),
    ],
    [
      "blank",
      (live: BrowserAutomationSnapshot) => ({
        ...live,
        observation:
          live.observation === undefined ? undefined : { ...live.observation, url: "about:blank" },
      }),
    ],
  ])("floats no Browser preview of a page that did not load (%s)", async (_name, read) => {
    const sessionId = "34000000-0000-4000-8000-000000000009";
    const live = browserSnapshot(threadId, sessionId);
    const browser = {
      inspectThread: vi.fn(async () => read(live)),
    } as unknown as BrowserAutomationClient;
    renderPreview(browser, { browserVisible: false });

    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalled());
    expect(screen.queryByRole("group", { name: "Browser preview" })).not.toBeInTheDocument();
  });

  it("opens the Browser in the side panel from the thumbnail or Open button", async () => {
    const user = userEvent.setup();
    const onShowBrowser = vi.fn();
    const browser = liveBrowser("34000000-0000-4000-8000-000000000002");
    renderPreview(browser, { browserVisible: false, onShowBrowser });

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    await user.click(
      within(preview).getByRole("button", { name: "Open Browser in side panel: Example" }),
    );
    expect(onShowBrowser).toHaveBeenCalledTimes(1);

    await user.click(within(preview).getByRole("button", { name: "Open in side panel" }));
    expect(onShowBrowser).toHaveBeenCalledTimes(2);
  });

  it("collapses to a compact floating pill without polling pictures, then expands again", async () => {
    const user = userEvent.setup();
    const browser = liveBrowser("34000000-0000-4000-8000-000000000003");
    renderPreview(browser, { browserVisible: false });

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    expect(preview).not.toHaveAttribute("data-collapsed");
    expect(browser.inspectThread).toHaveBeenLastCalledWith({ threadId }, expect.any(AbortSignal));

    await user.click(within(preview).getByRole("button", { name: "Collapse Browser preview" }));
    const pill = await screen.findByRole("group", { name: "Browser preview" });
    expect(pill).toHaveAttribute("data-collapsed", "true");
    expect(pill.querySelector("img")).toBeNull();
    expect(within(pill).getByText("Example")).toBeVisible();
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenLastCalledWith(
        { threadId, freshPicture: false },
        expect.any(AbortSignal),
      ),
    );

    await user.click(within(pill).getByRole("button", { name: "Expand Browser preview: Example" }));
    const expanded = await screen.findByRole("group", { name: "Browser preview" });
    expect(expanded).not.toHaveAttribute("data-collapsed");
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenLastCalledWith({ threadId }, expect.any(AbortSignal)),
    );
  });

  it("dismisses the Browser preview without stopping the session, and restores it expanded on minimize", async () => {
    const user = userEvent.setup();
    const stop = vi.fn();
    const browser = {
      inspectThread: vi.fn(async () =>
        browserSnapshot(threadId, "34000000-0000-4000-8000-000000000004"),
      ),
      stop,
    } as unknown as BrowserAutomationClient;
    renderPreview(browser, { browserVisible: false });

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    await user.click(within(preview).getByRole("button", { name: "Collapse Browser preview" }));
    await user.click(
      within(await screen.findByRole("group", { name: "Browser preview" })).getByRole("button", {
        name: "Dismiss Browser preview",
      }),
    );

    expect(screen.queryByRole("group", { name: "Browser preview" })).not.toBeInTheDocument();
    expect(stop).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenLastCalledWith(
        { threadId, freshPicture: false },
        expect.any(AbortSignal),
      ),
    );

    act(() => restoreBrowserCard(threadId));
    const restored = await screen.findByRole("group", { name: "Browser preview" });
    expect(restored).toBeVisible();
    expect(restored).not.toHaveAttribute("data-collapsed");
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenLastCalledWith({ threadId }, expect.any(AbortSignal)),
    );
  });

  it("stacks the live Browser preview cleanly alongside a Computer Use approval card", async () => {
    const user = userEvent.setup();
    const waiting = computerSession(threadId, "waiting-for-approval");
    const computerUse = {
      list: vi.fn(async () => [waiting]),
      decide: vi.fn(async () => waiting),
      stop: vi.fn(async () => waiting),
    } as unknown as ComputerUseClient;
    const browser = liveBrowser("34000000-0000-4000-8000-000000000005");

    renderPreview(browser, { browserVisible: false, computerUseClient: computerUse });

    const computerCard = await screen.findByRole("complementary", {
      name: "Thread activity preview",
    });
    const browserCard = await screen.findByRole("group", { name: "Browser preview" });
    expect(computerCard).toBeVisible();
    expect(browserCard).toBeVisible();
    expect(computerCard.parentElement).toBe(browserCard.parentElement);
    expect(computerCard.parentElement).toHaveClass("thread-activity-pip-stack");

    // Collapsing the Browser preview never hides the Computer Use approval card.
    await user.click(within(browserCard).getByRole("button", { name: "Collapse Browser preview" }));
    expect(screen.getByRole("heading", { name: "Allow computer access?" })).toBeVisible();
    expect(screen.getByRole("group", { name: "Browser preview" })).toHaveAttribute(
      "data-collapsed",
      "true",
    );
  });

  it("shows a calm placeholder when a live Browser session has no screenshot yet", async () => {
    const snapshot = browserSnapshot(threadId, "34000000-0000-4000-8000-000000000006");
    const withoutPicture: BrowserAutomationSnapshot = {
      ...snapshot,
      observation: {
        ...snapshot.observation!,
        screenshotDataUrl: undefined,
      },
    };
    const browser = {
      inspectThread: vi.fn(async () => withoutPicture),
    } as unknown as BrowserAutomationClient;

    renderPreview(browser, { browserVisible: false });

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    expect(preview.querySelector("img")).toBeNull();
    expect(within(preview).getByText("Live session active")).toBeVisible();
  });

  it("prefers the desktop native preview when available and pauses server screenshot polling", async () => {
    const sessionId = "34000000-0000-4000-8000-000000000007";
    const capture = vi.fn(async () => "data:image/png;base64,NATIVE");
    const browser = liveBrowser(sessionId);

    renderPreview(browser, {
      browserVisible: false,
      hostBridge: { captureBrowserSurfacePreview: capture },
      previewIntervalMs: 60_000,
    });

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    await waitFor(() => expect(capture).toHaveBeenCalledWith({ contextId: sessionId, threadId }));
    await waitFor(() =>
      expect(preview.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,NATIVE"),
    );
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenLastCalledWith(
        { threadId, freshPicture: false },
        expect.any(AbortSignal),
      ),
    );
  });

  it("clears the stale native preview and resumes server screenshot polling after repeated native capture failures", async () => {
    const sessionId = "34000000-0000-4000-8000-000000000008";
    const capture = vi
      .fn<() => Promise<string | undefined>>()
      .mockResolvedValueOnce("data:image/png;base64,NATIVE")
      .mockRejectedValue(new Error("capture unavailable"));
    const browser = liveBrowser(sessionId);

    renderPreview(browser, {
      browserVisible: false,
      hostBridge: { captureBrowserSurfacePreview: capture },
      previewIntervalMs: 15,
      pollIntervalMs: 25,
    });

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    await waitFor(() =>
      expect(preview.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,NATIVE"),
    );

    // After three consecutive native capture rejections, the native timer stops,
    // the stale native frame is cleared, and server screenshot polling resumes.
    await waitFor(() => expect(capture.mock.calls.length).toBeGreaterThanOrEqual(4));
    await waitFor(() =>
      expect(preview.querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,AQID"),
    );
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenLastCalledWith({ threadId }, expect.any(AbortSignal)),
    );
  });

  it("clears the stale native preview and resumes server screenshot polling after repeated empty native captures", async () => {
    const sessionId = "34000000-0000-4000-8000-000000000010";
    const capture = vi
      .fn<() => Promise<string | undefined>>()
      .mockResolvedValueOnce("data:image/png;base64,NATIVE")
      .mockResolvedValue(undefined);
    const browser = liveBrowser(sessionId);

    renderPreview(browser, {
      browserVisible: false,
      hostBridge: { captureBrowserSurfacePreview: capture },
      previewIntervalMs: 15,
      pollIntervalMs: 25,
    });

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    await waitFor(() =>
      expect(preview.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,NATIVE"),
    );

    // After three consecutive empty native captures, the stale native frame clears
    // and server screenshot polling resumes without requiring an IPC rejection.
    await waitFor(() => expect(capture.mock.calls.length).toBeGreaterThanOrEqual(4));
    await waitFor(() =>
      expect(preview.querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,AQID"),
    );
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenLastCalledWith({ threadId }, expect.any(AbortSignal)),
    );
  });

  it("brings the Browser forward once when the agent hands the page over to sign in", async () => {
    const onShowBrowser = vi.fn();
    const browser = {
      inspectThread: vi.fn(async () => ({
        ...browserSnapshot(threadId, "34000000-0000-4000-8000-000000000009"),
        waitingForPerson: "sign-in" as const,
      })),
    } as unknown as BrowserAutomationClient;
    renderPreview(browser, { onShowBrowser, pollIntervalMs: 20 });

    await waitFor(() => expect(onShowBrowser).toHaveBeenCalledOnce());
    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalledTimes(3));
    expect(onShowBrowser).toHaveBeenCalledOnce();
  });

  it("does not pull the Browser forward when the person took the page over themselves", async () => {
    const onShowBrowser = vi.fn();
    const browser = {
      inspectThread: vi.fn(async () => ({
        ...browserSnapshot(threadId, "34000000-0000-4000-8000-000000000010"),
        waitingForPerson: "take-over" as const,
      })),
    } as unknown as BrowserAutomationClient;
    renderPreview(browser, { onShowBrowser, pollIntervalMs: 20 });

    await waitFor(() => expect(browser.inspectThread).toHaveBeenCalledTimes(3));
    expect(onShowBrowser).not.toHaveBeenCalled();
  });
});

describe("Browser pages", () => {
  const pageA = "35000000-0000-4000-8000-000000000001";
  const pageB = "35000000-0000-4000-8000-000000000002";
  const twoPages = [
    { tabId: "browser" },
    { tabId: "tab-a", contextId: pageA },
    { tabId: "tab-new" },
    { tabId: "tab-b", contextId: pageB },
  ];
  const namedPages = {
    [pageA]: { title: "Page A", url: "https://a.example/" },
    [pageB]: { title: "Page B", url: "https://b.example/" },
  };

  afterEach(() => {
    vi.restoreAllMocks();
    resetBrowserTabPages();
  });

  /**
   * How a page's context ended: one of the record's three last states, a read
   * the host refuses this thread, or a context the host has since forgotten.
   */
  type EndedPage = "stopped" | "expired" | "failed" | "refused" | "forgotten";
  /** A page in a running context, and how the last action on it went where that was not well. */
  interface LivePage {
    readonly title: string;
    readonly url: string;
    readonly lastAction?: "failed" | "interrupted";
  }

  /**
   * A host whose thread has these pages, each in a context of its own, and the
   * thread's own session when one is named. A page named by how it ended is
   * read as gone; one whose last action failed is read with that failure, its
   * context still running.
   */
  function pagesBrowser(options: {
    readonly session?: string;
    readonly pages: Readonly<Record<string, LivePage | EndedPage>>;
  }) {
    const inspect = vi.fn(
      async (input: { readonly contextId: unknown; readonly freshPicture?: boolean }) => {
        const id = String(input.contextId);
        const page = options.pages[id] ?? "stopped";
        const snapshot = browserSnapshot(threadId, id);
        if (page === "forgotten") {
          throw new BrowserAutomationClientFailure(
            "stale",
            "Browser context is stale or no longer owned.",
          );
        }
        if (page === "refused") {
          return {
            status: "failed" as const,
            threadId: snapshot.threadId,
            evidence: [],
            failure: {
              category: "unauthorized" as const,
              message: "Browser context is not owned by this thread and window.",
            },
          };
        }
        if (typeof page === "string") {
          return { ...snapshot, context: { ...snapshot.context!, state: page } };
        }
        const { lastAction, ...observed } = page;
        return {
          ...snapshot,
          observation: { ...snapshot.observation!, ...observed },
          ...(lastAction === undefined
            ? {}
            : {
                status: lastAction,
                failure: { category: lastAction, message: "The browser action did not finish." },
              }),
        };
      },
    );
    const inspectThread = vi.fn(async () =>
      options.session === undefined
        ? ({ status: "ready", threadId, evidence: [] } as unknown as BrowserAutomationSnapshot)
        : browserSnapshot(threadId, options.session),
    );
    return {
      client: { inspect, inspectThread } as unknown as BrowserAutomationClient,
      inspect,
      inspectThread,
    };
  }

  function view(
    browser: BrowserAutomationClient,
    extra: Partial<React.ComponentProps<typeof ThreadActivityPictureInPicture>> = {},
  ) {
    return (
      <ThreadActivityPictureInPicture
        browserClient={browser}
        browserPages={twoPages}
        pollIntervalMs={60_000}
        threadId={threadId as never}
        {...extra}
      >
        <div className="thread-composer">Conversation</div>
      </ThreadActivityPictureInPicture>
    );
  }

  function cardNames(): ReadonlyArray<string | null> {
    return screen
      .queryAllByRole("group", { name: /^Browser preview/ })
      .map((card) => card.getAttribute("aria-label"));
  }

  const card = (title: string) => screen.findByRole("group", { name: `Browser preview: ${title}` });
  /** Presses the front card's button, which says how many pages there are, and brings the next. */
  async function nextPage(user: ReturnType<typeof userEvent.setup>, position: string) {
    await user.click(
      await screen.findByRole("button", { name: `Next page, ${position} is in front` }),
    );
  }

  it("keeps one card in front, the thread's own first, and brings the rest forward in the order of the page row", async () => {
    const user = userEvent.setup();
    const browser = pagesBrowser({ pages: namedPages, session: contextId });
    render(
      view(browser.client, {
        browserPages: [
          { tabId: "tab-a", contextId: pageA },
          { tabId: "tab-new" },
          { tabId: "browser" },
          { tabId: "tab-b", contextId: pageB },
        ],
      }),
    );

    await screen.findByRole("button", { name: "Next page, 1 of 3 is in front" });
    expect(cardNames()).toEqual(["Browser preview"]);
    await nextPage(user, "1 of 3");
    expect(cardNames()).toEqual(["Browser preview: Page A"]);
    // The keyboard goes along, so pressing on goes round.
    expect(screen.getByRole("button", { name: "Next page, 2 of 3 is in front" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(cardNames()).toEqual(["Browser preview: Page B"]);
    expect((await card("Page B")).parentElement).toHaveClass("thread-activity-pip-stack");
    await user.keyboard("{Enter}");
    expect(cardNames()).toEqual(["Browser preview"]);
    // A page still waiting for an address has nothing to show and is not read.
    expect(new Set(browser.inspect.mock.calls.map(([input]) => String(input.contextId)))).toEqual(
      new Set([pageA, pageB]),
    );
  });

  it("starts with the page the side panel showed last, and brings a later session of the agent's to the front", async () => {
    const lookedAt = [
      { tabId: "browser" },
      { tabId: "tab-a", contextId: pageA },
      { tabId: "tab-b", contextId: pageB, viewed: true as const },
    ];
    const browser = pagesBrowser({ pages: namedPages, session: contextId });
    const { rerender } = render(
      view(browser.client, { browserPages: lookedAt, pollIntervalMs: 20 }),
    );

    await screen.findByRole("button", { name: "Next page, 3 of 3 is in front" });
    expect(cardNames()).toEqual(["Browser preview: Page B"]);

    const later = pagesBrowser({ pages: namedPages, session: pageA });
    rerender(view(later.client, { browserPages: lookedAt, pollIntervalMs: 20 }));
    await waitFor(() => expect(cardNames()).toEqual(["Browser preview: Page A"]));
  });

  it("reads and draws no page while the window lists none, as when the side panel shows the Browser", async () => {
    const browser = pagesBrowser({ pages: namedPages, session: contextId });
    render(view(browser.client, { browserPages: [], browserVisible: true, pollIntervalMs: 20 }));

    // Several reads of the thread later, no page has been asked about.
    await waitFor(() => expect(browser.inspectThread.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(browser.inspect).not.toHaveBeenCalled();
    expect(cardNames()).toEqual([]);
  });

  it("leaves out the page that holds the session while that Browser is on screen", async () => {
    const browser = pagesBrowser({ pages: namedPages, session: pageA });
    render(view(browser.client, { browserVisible: true }));

    // The thread's own read names the page its session lives in; from then on
    // that page has no card.
    await waitFor(() => expect(cardNames()).toEqual(["Browser preview: Page B"]));
  });

  it("shows the thread's session once when one of the pages holds it", async () => {
    const browser = pagesBrowser({ pages: namedPages, session: pageA });
    render(
      view(browser.client, {
        browserPages: [{ tabId: "browser" }, { tabId: "tab-a", contextId: pageA }],
      }),
    );

    await waitFor(() => expect(cardNames()).toEqual(["Browser preview: Page A"]));
    // The page's card takes the pictures, so the thread's own read takes none.
    await waitFor(() =>
      expect(browser.inspectThread).toHaveBeenLastCalledWith(
        { threadId, freshPicture: false },
        expect.any(AbortSignal),
      ),
    );
    expect(cardNames()).toEqual(["Browser preview: Page A"]);
  });

  it("draws no card for a page that did not load, looks at it again, and brings the card with the page", async () => {
    const loaded = { title: "Page B", url: "https://b.example/" };
    const pages: Record<string, LivePage> = {
      [pageA]: { title: "Page A", url: "https://a.example/" },
      [pageB]: { title: "", url: "about:blank" },
    };
    const capture = vi.fn(async () => "data:image/png;base64,AAAA");
    const browser = pagesBrowser({ pages });
    render(
      view(browser.client, {
        hostBridge: { captureBrowserSurfacePreview: capture },
        pollIntervalMs: 20,
        previewIntervalMs: 60_000,
      }),
    );
    const readsOf = (context: string) =>
      browser.inspect.mock.calls.filter(([input]) => String(input.contextId) === context);

    await waitFor(() => expect(cardNames()).toEqual(["Browser preview: Page A"]));
    // The blank page is read on, and its reads ask the host to look again: a
    // page the person drives records no action, so only a look shows the host
    // where it went.
    await waitFor(() => {
      expect(readsOf(pageB).length).toBeGreaterThanOrEqual(3);
      expect(readsOf(pageB).at(-1)?.[0].freshPicture).toBe(true);
    });
    // The window is asked for no picture of a page with nothing to show.
    expect(capture).not.toHaveBeenCalledWith({ contextId: pageB, threadId });
    expect(cardNames()).toEqual(["Browser preview: Page A"]);

    pages[pageB] = loaded;
    await nextPage(userEvent.setup(), "1 of 2");
    expect(cardNames()).toEqual(["Browser preview: Page B"]);
  });

  it("opens a page's own tab from its card", async () => {
    const user = userEvent.setup();
    const onShowBrowser = vi.fn();
    const onShowBrowserPage = vi.fn();
    const browser = pagesBrowser({ pages: namedPages });
    render(view(browser.client, { onShowBrowser, onShowBrowserPage }));

    await nextPage(user, "1 of 2");
    const second = await card("Page B");
    await user.click(within(second).getByRole("button", { name: "Open in side panel" }));
    expect(onShowBrowserPage).toHaveBeenLastCalledWith("tab-b");
    await user.click(
      within(second).getByRole("button", { name: "Open Browser in side panel: Page B" }),
    );
    expect(onShowBrowserPage).toHaveBeenCalledTimes(2);
    expect(onShowBrowser).not.toHaveBeenCalled();
  });

  it("folds and dismisses the cards as one, and brings them back when the Browser is minimized", async () => {
    const user = userEvent.setup();
    const browser = pagesBrowser({ pages: namedPages });
    render(view(browser.client));

    await nextPage(user, "1 of 2");
    await user.click(screen.getByRole("button", { name: "Collapse Browser preview" }));
    const pill = await card("Page B");
    expect(pill).toHaveAttribute("data-collapsed", "true");
    // The pill stands for the page behind it too.
    expect(within(pill).getByText("+1")).toBeVisible();

    await user.click(within(pill).getByRole("button", { name: "Dismiss Browser preview" }));
    expect(cardNames()).toEqual([]);

    act(() => restoreBrowserCard(threadId));
    await screen.findByRole("button", { name: /^Next page/ });
    expect(cardNames()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Collapse Browser preview" })).toBeVisible();
  });

  it("names a page as its pane last reported it", async () => {
    publishBrowserTabPage(threadId, "tab-a", {
      title: "Fresh headline",
      url: "https://news.example/story",
    });
    const browser = pagesBrowser({ pages: namedPages });
    render(view(browser.client));

    expect(within(await card("Fresh headline")).getByText("news.example")).toBeVisible();
  });

  it("takes the desktop window's picture of the page in front alone, by its own context", async () => {
    const user = userEvent.setup();
    const capture = vi.fn(
      async (request: { readonly contextId: string }) =>
        `data:image/png;base64,${request.contextId === pageA ? "AAAA" : "BBBB"}`,
    );
    const browser = pagesBrowser({ pages: namedPages });
    render(
      view(browser.client, {
        hostBridge: { captureBrowserSurfacePreview: capture },
        previewIntervalMs: 60_000,
      }),
    );

    const pictureOf = async (title: string) => (await card(title)).querySelector("img");
    await waitFor(async () =>
      expect(await pictureOf("Page A")).toHaveAttribute("src", "data:image/png;base64,AAAA"),
    );
    expect(capture).toHaveBeenCalledWith({ contextId: pageA, threadId });
    expect(capture).not.toHaveBeenCalledWith({ contextId: pageB, threadId });
    await nextPage(user, "1 of 2");
    await waitFor(async () =>
      expect(await pictureOf("Page B")).toHaveAttribute("src", "data:image/png;base64,BBBB"),
    );
    // Back in front, a page shows its last picture at once.
    await nextPage(user, "2 of 2");
    expect(await pictureOf("Page A")).toHaveAttribute("src", "data:image/png;base64,AAAA");
    // The window answered, so every read told the host to take no picture of its own.
    expect(browser.inspect.mock.calls.every(([input]) => input.freshPicture === false)).toBe(true);
  });

  it.each([
    ["has stopped", "stopped"],
    ["has expired", "expired"],
    ["has failed", "failed"],
    ["is no longer this thread's to read", "refused"],
    ["has been forgotten by the host", "forgotten"],
  ] as const)(
    "draws no card for a page whose context %s, and stops asking about it",
    async (_case, ended) => {
      const browser = pagesBrowser({ pages: { ...namedPages, [pageA]: ended } });
      render(view(browser.client, { pollIntervalMs: 20 }));
      const reads = (context: string) =>
        browser.inspect.mock.calls.filter(([input]) => String(input.contextId) === context).length;

      await card("Page B");
      expect(cardNames()).toEqual(["Browser preview: Page B"]);
      // The live page is read again and again; the ended one was asked about once.
      await waitFor(() => expect(reads(pageB)).toBeGreaterThanOrEqual(3));
      expect(reads(pageA)).toBe(1);
    },
  );

  it("asks again about a page whose read could not be made, and draws its card when it can", async () => {
    const browser = pagesBrowser({ pages: namedPages });
    const read = browser.inspect.getMockImplementation()!;
    let failures = 2;
    browser.inspect.mockImplementation(async (input) => {
      if (String(input.contextId) === pageA && failures > 0) {
        failures -= 1;
        throw new BrowserAutomationClientFailure(
          "unavailable",
          "Octant browser automation is unavailable.",
        );
      }
      return read(input);
    });
    render(view(browser.client, { pollIntervalMs: 20 }));

    await screen.findByRole("button", { name: /^Next page, . of 2/ });
    expect(failures).toBe(0);
  });

  it("reads on a page whose last action failed, and brings its card back when the next one succeeds", async () => {
    const pages: Record<string, LivePage> = {
      [pageA]: { title: "Page A", url: "https://a.example/", lastAction: "interrupted" },
      [pageB]: { title: "Page B", url: "https://b.example/", lastAction: "failed" },
    };
    const browser = pagesBrowser({ pages });
    render(view(browser.client, { pollIntervalMs: 20 }));
    const reads = (context: string) =>
      browser.inspect.mock.calls.filter(([input]) => String(input.contextId) === context).length;

    // Both contexts are still running. An interrupted action leaves the page
    // its card; a failed one takes the card away, as it takes the thread's own.
    await waitFor(() => expect(cardNames()).toEqual(["Browser preview: Page A"]));
    await waitFor(() => expect(reads(pageB)).toBeGreaterThanOrEqual(3));
    expect(cardNames()).toEqual(["Browser preview: Page A"]);

    pages[pageB] = { title: "Page B", url: "https://b.example/" };
    await screen.findByRole("button", { name: "Next page, 1 of 2 is in front" });
  });

  it("docks the Browser cards in Environment's column of its own pane, folded as they were, and leaves Computer Use floating", async () => {
    const user = userEvent.setup();
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const panel = document.createElement("div");
    const slot = document.createElement("div");
    pane.append(panel, slot);
    const otherPane = document.createElement("section");
    otherPane.className = "workspace-pane";
    const otherSlot = document.createElement("div");
    otherPane.append(otherSlot);
    document.body.append(pane, otherPane);
    const releases: Array<(() => void) | undefined> = [];
    try {
      const browser = pagesBrowser({ pages: namedPages, session: contextId });
      const computerUse = {
        list: vi.fn(async () => [computerSession(threadId, "running")]),
      } as unknown as ComputerUseClient;
      render(view(browser.client, { computerUseClient: computerUse }), { container: panel });

      await nextPage(user, "1 of 3");
      const floating = await card("Page A");
      expect(floating.closest(".thread-activity-pip-stack")).not.toBeNull();
      await user.click(within(floating).getByRole("button", { name: "Collapse Browser preview" }));

      act(() => {
        releases.push(holdEnvironmentPictureSlot(slot));
      });
      const docked = await within(slot).findByRole("group", { name: "Browser preview: Page A" });
      // Still folded, still the page in front, and in one place only.
      expect(docked).toHaveAttribute("data-collapsed", "true");
      expect(cardNames()).toEqual(["Browser preview: Page A"]);
      expect(
        (await screen.findByRole("complementary", { name: "Thread activity preview" }))
          .parentElement,
      ).toHaveClass("thread-activity-pip-stack");

      // A column in another pane describes another thread.
      act(() => {
        releases.push(holdEnvironmentPictureSlot(otherSlot));
      });
      expect((await card("Page A")).closest(".thread-activity-pip-stack")).not.toBeNull();
      expect(otherSlot).toBeEmptyDOMElement();
      expect(slot).toBeEmptyDOMElement();
    } finally {
      act(() => {
        for (const release of releases) release?.();
      });
      pane.remove();
      otherPane.remove();
    }
  });

  it("keeps the cards in the corner, clear of the composer, where its margin cannot hold them", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.classList.contains("thread-activity-frame")) return new DOMRect(0, 0, 800, 600);
      if (this.classList.contains("thread-activity-pip-stack"))
        return new DOMRect(460, 0, 340, 300);
      if (this.classList.contains("thread-composer")) return new DOMRect(100, 500, 600, 80);
      return new DOMRect(0, 0, 0, 0);
    });
    const browser = pagesBrowser({ pages: namedPages });
    render(view(browser.client));

    await card("Page A");
    // 100px of composer under the stack's column, and the gap kept above it.
    await waitFor(() => expect(clearance()).toBe("108px"));
    expect(cardStack()).not.toHaveAttribute("data-at-foot");
    // One card for all the pages, and still held above the composer.
    expect(cardStack().children).toHaveLength(1);
    expect(cardStack().matches(boundedStack())).toBe(true);
  });

  it("stands the cards at the thread's foot where the margin beside the composer holds them, and Computer Use in the corner", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.classList.contains("thread-activity-frame")) return new DOMRect(0, 0, 1400, 600);
      if (this.classList.contains("thread-activity-pip-stack"))
        return new DOMRect(1060, 0, 340, 300);
      if (this.classList.contains("thread-composer")) return new DOMRect(400, 500, 600, 80);
      return new DOMRect(0, 0, 0, 0);
    });
    const browser = pagesBrowser({ pages: namedPages });
    const { rerender } = render(view(browser.client));
    await card("Page A");
    expect(cardStack()).toHaveAttribute("data-at-foot");
    expect(cardStack().matches(boundedStack())).toBe(false);

    // It asks for answers, so the stack it stands in stays in the corner.
    const computerUse = {
      list: vi.fn(async () => [computerSession(threadId, "running")]),
    } as unknown as ComputerUseClient;
    rerender(view(browser.client, { computerUseClient: computerUse }));
    await screen.findByRole("complementary", { name: "Thread activity preview" });
    await waitFor(() => expect(cardStack()).not.toHaveAttribute("data-at-foot"));
  });

  it("stops the stack above the cards that ask, which stand above the composer", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.classList.contains("thread-activity-frame")) return new DOMRect(0, 0, 800, 600);
      if (this.classList.contains("thread-activity-pip-stack"))
        return new DOMRect(460, 0, 340, 300);
      if (this.classList.contains("ask-stack")) return new DOMRect(100, 380, 600, 110);
      if (this.classList.contains("thread-composer")) return new DOMRect(100, 500, 600, 80);
      return new DOMRect(0, 0, 0, 0);
    });
    const browser = pagesBrowser({ pages: namedPages });
    render(
      <ThreadActivityPictureInPicture
        browserClient={browser.client}
        browserPages={twoPages}
        pollIntervalMs={60_000}
        threadId={threadId as never}
      >
        <div aria-label="Waiting on you" className="ask-stack" role="group">
          Run the composer tests?
        </div>
        <div className="thread-composer">Conversation</div>
      </ThreadActivityPictureInPicture>,
    );

    await card("Page A");
    // The permission reaches 220px up from the frame's foot under the stack's
    // column, so the stack keeps the gap above it, not above the composer.
    await waitFor(() => expect(clearance()).toBe("228px"));
  });
});

function cardStack(): HTMLElement {
  const stack = document.querySelector<HTMLElement>(".thread-activity-pip-stack");
  if (stack === null) throw new Error("The floating stack is not drawn.");
  return stack;
}

/** What the stylesheet stops above the composer: the selector of the rule that reads the clearance. */
function boundedStack(): string {
  const css = readFileSync(resolve(import.meta.dirname, "thread-browser-cards.css"), "utf8");
  const rule = /([^{}]+)\{[^{}]*max-height: calc\(100% - var\(--thread-activity-pip-clearance/.exec(
    css.replace(/\/\*[\s\S]*?\*\//g, ""),
  );
  if (rule?.[1] === undefined) throw new Error("No rule reads the clearance.");
  return rule[1].trim();
}

function clearance(): string {
  return cardStack().style.getPropertyValue("--thread-activity-pip-clearance");
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((next, fail) => {
    resolve = next;
    reject = fail;
  });
  return { promise, reject, resolve };
}

function browserSnapshot(
  ownedThreadId: string = threadId,
  ownedContextId: string = contextId,
): BrowserAutomationSnapshot {
  return {
    status: "running",
    threadId: ownedThreadId as never,
    context: {
      contextId: ownedContextId as never,
      threadId: ownedThreadId as never,
      actionId: "40000000-0000-4000-8000-000000000001" as never,
      correlationId: "50000000-0000-4000-8000-000000000001" as never,
      authority: {
        hostId: "local" as never,
        mode: "code",
        projectId: "60000000-0000-4000-8000-000000000001" as never,
        rootId: "70000000-0000-4000-8000-000000000001" as never,
        providerInstanceId: "80000000-0000-4000-8000-000000000001" as never,
        extension: { kind: "core" },
      },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
      state: "active",
      createdAt: "2026-08-10T12:00:00.000Z" as never,
    },
    observation: {
      contextId: ownedContextId as never,
      actionId: "40000000-0000-4000-8000-000000000001" as never,
      correlationId: "50000000-0000-4000-8000-000000000001" as never,
      authority: {
        hostId: "local" as never,
        mode: "code",
        projectId: "60000000-0000-4000-8000-000000000001" as never,
        rootId: "70000000-0000-4000-8000-000000000001" as never,
        providerInstanceId: "80000000-0000-4000-8000-000000000001" as never,
        extension: { kind: "core" },
      },
      url: "https://example.com",
      title: "Example",
      screenshotDataUrl: "data:image/jpeg;base64,AQID",
      observedAt: "2026-08-10T12:00:01.000Z" as never,
      stale: false,
    },
    evidence: [],
  };
}

function computerSession(
  ownedThreadId: string,
  state: ComputerUseSessionView["state"],
  approvalScope?: "application-session",
  outsideContent?: ApprovalOutsideContent,
): ComputerUseSessionView {
  const waiting = state === "waiting-for-approval";
  return {
    sessionId: "90000000-0000-4000-8000-000000000001" as never,
    threadId: ownedThreadId,
    requestedBy: {
      kind: "local-user",
      actorId: "91000000-0000-4000-8000-000000000001" as never,
    },
    authority: {
      hostId: "local" as never,
      mode: "code",
      projectId: "60000000-0000-4000-8000-000000000001" as never,
      rootId: "70000000-0000-4000-8000-000000000001" as never,
      providerInstanceId: "80000000-0000-4000-8000-000000000001" as never,
      extension: { kind: "core" },
    },
    state,
    sequence: 1,
    ...(waiting
      ? {
          pendingApproval: {
            approvalId: "92000000-0000-4000-8000-000000000001" as never,
            actionId: "93000000-0000-4000-8000-000000000001" as never,
            expiresAt: "2026-08-10T12:05:00.000Z" as never,
            summary: "click in Preview",
            ...(approvalScope === undefined ? {} : { scope: approvalScope }),
            ...(outsideContent === undefined ? {} : { outsideContent }),
          },
        }
      : {}),
    events: [
      {
        sequence: 1,
        kind: waiting ? "approval-requested" : "action-started",
        occurredAt: "2026-08-10T12:00:01.000Z" as never,
        detail: waiting ? "One-time approval is required." : "Computer Use running",
      },
    ],
  };
}
