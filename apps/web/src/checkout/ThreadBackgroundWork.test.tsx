import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { MachineChangeClient } from "@octant/client-runtime/machine-change-client";
import { decodeThreadId, type CodeLiveTask } from "@octant/contracts";
import {
  decodeMachineChangeFrame,
  type MachineChangeFrame,
  type MachineChangeTopic,
} from "@octant/contracts/machine-changes";
import {
  decodeThreadPullRequestWaits,
  type ThreadPullRequestWait,
} from "@octant/contracts/code-project-pull-request-switches";
import { decodeThreadWaits, type ThreadWaits } from "@octant/contracts/thread-waits";
import { buildChildRunStatusSummary } from "../agents/buildChildRunStatusSummary";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import type { ChildRunStatusController } from "../agents/useChildRunStatus";
import { ThreadActivityRevisionsContext } from "../polling/ThreadActivityRevisions";
import { useMachineChangeFeed } from "../polling/useMachineChangeFeed";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { ThreadBackgroundWork } from "./ThreadBackgroundWork";
import type { CodeSessionClient } from "./codeSessionClient";
import {
  createThreadWaitClient,
  createUnifiedThreadWaitsClient,
  type ThreadWaitClient,
  type UnifiedThreadWaitsClient,
} from "./threadWaitClient";

const threadId = decodeThreadId("22222222-2222-4222-8222-222222222223");
const otherThreadId = decodeThreadId("22222222-2222-4222-8222-222222222224");
const target = {
  projectId: "10000000-0000-4000-8000-000000000001",
  repositoryOwner: "octant",
  repositoryName: "octant",
  number: 372,
};

function wait(over: Record<string, unknown> = {}): ThreadPullRequestWait {
  const [decoded] = decodeThreadPullRequestWaits({
    threadId,
    waits: [{ kind: "watch", target, since: "2026-11-25T10:00:00.000Z", paused: false, ...over }],
  }).waits;
  if (decoded === undefined) throw new Error("The wait did not decode.");
  return decoded;
}

function client(initial: ReadonlyArray<CodeLiveTask>, turnRunning = false) {
  let tasks = initial;
  const stopLiveTasks = vi.fn<CodeSessionClient["stopLiveTasks"]>(async () => {
    tasks = [];
    return { kind: "code-live-tasks-stopped", stopped: true };
  });
  const value: CodeSessionClient = {
    liveTasks: async () => ({ threadId, tasks, turnRunning }),
    stopLiveTasks,
  };
  return { value, stopLiveTasks };
}

function waiting(initial: ReadonlyArray<ThreadPullRequestWait>, turnRunning = false) {
  let waits = initial;
  const stop = vi.fn<ThreadWaitClient["stop"]>(async (_thread, stopped) => {
    waits = waits.filter((entry) => entry !== stopped);
    return true;
  });
  const value: ThreadWaitClient = { waits: vi.fn(async () => waits), stop };
  return {
    pullRequests: { threadId, client: value, turnRunning, resting: false },
    stop,
    client: value,
  };
}

/** A host's change feed, one frame per publish. */
function machineChanges() {
  const queued: MachineChangeFrame[] = [];
  let wake: () => void = () => undefined;
  let sequence = 0;
  const client: MachineChangeClient = {
    async *subscribe(_afterSequence, signal) {
      while (!signal.aborted) {
        const next = queued.shift();
        if (next !== undefined) yield next;
        else
          await new Promise<void>((resolve) => {
            wake = resolve;
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
      }
    },
  };
  return {
    client,
    publish: (topics: ReadonlyArray<MachineChangeTopic>) => {
      queued.push(decodeMachineChangeFrame({ kind: "changed", sequence: ++sequence, topics }));
      wake();
    },
  };
}

describe("a thread's background work", () => {
  it("shows the background tasks a finished turn left running and stops them with the session", async () => {
    const user = userEvent.setup();
    const { value, stopLiveTasks } = client([
      { taskId: "bash-1", description: "bun run dev" },
      { taskId: "bash-2", description: "tail -f server.log" },
    ]);
    render(<ThreadBackgroundWork threadId={threadId} client={value} />);

    // Several are counted on the pill; Details names each.
    expect(await screen.findByText("Running 2 tasks")).toBeTruthy();
    expect(screen.queryByText("bun run dev")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Stop the live tasks" }));
    expect(stopLiveTasks).toHaveBeenCalledWith(threadId);
    await waitFor(() => expect(screen.queryByLabelText("Background work")).toBeNull());
  });

  it("shows nothing while a turn holds the session, which shows its own tasks", async () => {
    const { value } = client([{ taskId: "bash-1", description: "bun run dev" }], true);
    const liveTasks = vi.spyOn(value, "liveTasks");
    const { container } = render(<ThreadBackgroundWork threadId={threadId} client={value} />);
    await waitFor(() => expect(liveTasks).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });

  it("says which pull request an idle thread waits on, and stops that watch", async () => {
    const user = userEvent.setup();
    const { pullRequests, stop } = waiting([wait()]);
    render(
      <ThreadBackgroundWork
        threadId={threadId}
        client={client([]).value}
        pullRequests={pullRequests}
      />,
    );

    expect(await screen.findByText("Watching pull request #372")).toBeTruthy();
    expect(screen.getByText("Waiting")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Stop: Watching pull request #372" }));
    expect(stop).toHaveBeenCalledWith(threadId, expect.objectContaining({ kind: "watch" }));
    await waitFor(() => expect(screen.queryByLabelText("Background work")).toBeNull());
  });

  it("counts two pull requests on the pill, which then offers no Stop of its own", async () => {
    const { pullRequests } = waiting([
      wait({ kind: "babysit" }),
      wait({ kind: "auto-fix", target: { ...target, number: 373 } }),
    ]);
    render(
      <ThreadBackgroundWork threadId={threadId} client={undefined} pullRequests={pullRequests} />,
    );
    expect(await screen.findByText("Waiting on 2 pull requests")).toBeTruthy();
    // Its Stop could mean either, so each is stopped in Details, by name.
    expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Show background work details$/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "Background work" }));
    expect(dialog.getByText("Babysitting pull request #372")).toBeTruthy();
    expect(dialog.getByText("Auto-fixing pull request #373")).toBeTruthy();
  });

  it("shows no wait while a turn runs in the thread", async () => {
    const { pullRequests, client: waits } = waiting([wait()], true);
    const { container } = render(
      <ThreadBackgroundWork threadId={threadId} client={undefined} pullRequests={pullRequests} />,
    );
    await waitFor(() => expect(waits.waits).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });

  it("reads a watch nobody vouches for as paused, and says how it resumes", async () => {
    const user = userEvent.setup();
    const { pullRequests } = waiting([wait({ paused: true })]);
    render(
      <ThreadBackgroundWork threadId={threadId} client={undefined} pullRequests={pullRequests} />,
    );
    expect(await screen.findByText("Paused")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Show background work details$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Background work" });
    expect(within(dialog).getByText(/Open the pull request to resume/)).toBeTruthy();
  });

  it("says in Details that a paused wait is held by the GitHub disconnect or an unreachable pull request", async () => {
    const user = userEvent.setup();
    const { pullRequests } = waiting([
      wait({ paused: true, pausedBy: "github-disconnected" }),
      wait({
        kind: "auto-fix",
        paused: true,
        pausedBy: "unreachable",
        target: { ...target, number: 373 },
      }),
    ]);
    render(
      <ThreadBackgroundWork threadId={threadId} client={undefined} pullRequests={pullRequests} />,
    );
    await screen.findByText("Paused on 2 pull requests");
    await user.click(screen.getByRole("button", { name: /Show background work details$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Background work" });
    expect(within(dialog).getByText(/GitHub is disconnected/)).toBeTruthy();
    expect(within(dialog).getByText(/Octant can’t reach this pull request/)).toBeTruthy();
    expect(within(dialog).queryByText(/Open the pull request to resume/)).toBeNull();
  });

  it("reads waits again for a switch change, not for a running turn's steps elsewhere", async () => {
    let waits: ReadonlyArray<ThreadPullRequestWait> = [];
    const read = vi.fn(async () => waits);
    const pullRequests = {
      threadId,
      client: { waits: read, stop: async () => true },
      turnRunning: false,
      resting: false,
    };
    const host = machineChanges();
    function Window() {
      const changes = useMachineChangeFeed(host.client);
      return (
        <ThreadActivityRevisionsContext.Provider
          value={{
            browserCaptures: changes.browserCaptures,
            toolApprovals: changes.toolApprovals,
            threadFollowUps: changes.threadFollowUps,
            threadMessageQueue: changes.threadMessageQueue,
          }}
        >
          <ThreadBackgroundWork
            threadId={threadId}
            client={undefined}
            pullRequests={pullRequests}
          />
          <output aria-label="Checkout navigation notices">
            {changes.navigation[THREAD_ROUTE.checkout]}
          </output>
        </ThreadActivityRevisionsContext.Provider>
      );
    }
    render(<Window />);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    // A live step in any checkout thread raises only the Code navigation notice.
    host.publish(["code-navigation"]);
    await waitFor(() =>
      expect(screen.getByLabelText("Checkout navigation notices").textContent).toBe("1"),
    );
    expect(read).toHaveBeenCalledTimes(1);

    // Auto-fix turned on from the pull request's controls.
    waits = [wait({ kind: "auto-fix" })];
    host.publish(["thread-follow-ups", "code-navigation"]);
    expect(await screen.findByText("Auto-fixing pull request #372")).toBeTruthy();
  });

  it("reads waits again when the thread's turn ends or the thread is settled", async () => {
    const read = vi.fn(async () => [wait()]);
    const waitsClient = { waits: read, stop: async () => true };
    const stable = (turnRunning: boolean, resting: boolean) => (
      <ThreadBackgroundWork
        threadId={threadId}
        client={undefined}
        pullRequests={{ threadId, client: waitsClient, turnRunning, resting }}
      />
    );
    const view = render(stable(true, false));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    view.rerender(stable(false, false));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    view.rerender(stable(false, true));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  });

  it("lists every task and pull request in Details with its state, and stops one by name", async () => {
    const user = userEvent.setup();
    const { pullRequests, stop } = waiting([
      wait({ wakes: 2, wakeLimit: 10, endsAt: "2026-11-28T10:00:00.000Z" }),
      wait({ kind: "auto-fix", target: { ...target, number: 373 } }),
    ]);
    const session = client([
      { taskId: "bash-1", description: "bun run dev" },
      { taskId: "bash-2", description: "tail -f server.log" },
    ]);
    render(
      <ThreadBackgroundWork
        threadId={threadId}
        client={session.value}
        pullRequests={pullRequests}
      />,
    );
    await user.click(await screen.findByRole("button", { name: /Show background work details$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Background work" });
    expect(within(dialog).getByText("bun run dev")).toBeTruthy();
    expect(within(dialog).getAllByText("Running")).toHaveLength(2);
    expect(within(dialog).getAllByText("Waiting")).toHaveLength(2);
    expect(within(dialog).getByText(/octant\/octant · 2 of 10 turns used · Ends /)).toBeTruthy();

    await user.click(
      within(dialog).getByRole("button", { name: "Stop: Auto-fixing pull request #373" }),
    );
    expect(stop).toHaveBeenCalledWith(threadId, expect.objectContaining({ kind: "auto-fix" }));
    await waitFor(() =>
      expect(within(dialog).queryByText("Auto-fixing pull request #373")).toBeNull(),
    );
    await user.click(within(dialog).getByRole("button", { name: "Stop tasks" }));
    expect(session.stopLiveTasks).toHaveBeenCalledWith(threadId);
    expect(within(dialog).getByText("Watching pull request #372")).toBeTruthy();
  });

  it("says in Details when the host could not stop a wait, and keeps it listed", async () => {
    const user = userEvent.setup();
    const { pullRequests, stop } = waiting([wait()]);
    stop.mockRejectedValueOnce(new Error("offline"));
    render(
      <ThreadBackgroundWork threadId={threadId} client={undefined} pullRequests={pullRequests} />,
    );
    await user.click(await screen.findByRole("button", { name: /Show background work details$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Background work" });
    await user.click(
      within(dialog).getByRole("button", { name: "Stop: Watching pull request #372" }),
    );
    expect(await within(dialog).findByRole("status")).toHaveProperty(
      "textContent",
      "This computer could not stop this. Try again.",
    );
    expect(within(dialog).getByText("Watching pull request #372")).toBeTruthy();
  });

  it("hands focus to the composer when Details closes after the last wait was stopped", async () => {
    const user = userEvent.setup();
    const { pullRequests } = waiting([wait()]);
    render(
      <div className="composer-frame">
        <ThreadBackgroundWork threadId={threadId} client={undefined} pullRequests={pullRequests} />
        <textarea aria-label="Message" />
      </div>,
    );
    await user.click(await screen.findByRole("button", { name: /Show background work details$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Background work" });
    await user.click(
      within(dialog).getByRole("button", { name: "Stop: Watching pull request #372" }),
    );
    await within(dialog).findByText("Nothing is running or waiting in this thread.");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus());
  });

  it("says nothing on the next thread when a stop on the last one fails after the switch", async () => {
    const user = userEvent.setup();
    const { pullRequests, stop } = waiting([wait()]);
    let fail: (error: Error) => void = () => undefined;
    stop.mockImplementationOnce(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const { rerender } = render(
      <ThreadBackgroundWork threadId={threadId} client={undefined} pullRequests={pullRequests} />,
    );
    await user.click(
      await screen.findByRole("button", { name: "Stop: Watching pull request #372" }),
    );
    const next = waiting([]);
    rerender(
      <ThreadBackgroundWork
        threadId={otherThreadId}
        client={undefined}
        pullRequests={{ ...next.pullRequests, threadId: otherThreadId }}
      />,
    );
    fail(new Error("offline"));
    await waitFor(() => expect(next.client.waits).toHaveBeenCalled());
    expect(screen.queryByText("The host could not stop this. Try again.")).toBeNull();
  });

  it("keeps showing live tasks when the pull-request read fails", async () => {
    const { pullRequests, client: waits } = waiting([]);
    vi.mocked(waits.waits).mockRejectedValue(new Error("unavailable"));
    render(
      <ThreadBackgroundWork
        threadId={threadId}
        client={client([{ taskId: "bash-1", description: "bun run dev" }]).value}
        pullRequests={pullRequests}
      />,
    );
    expect(await screen.findByText("bun run dev")).toBeTruthy();
  });
});

describe("the thread wait client", () => {
  it("stops babysitting as Auto-fix, naming the wait the person saw", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ kind: THREAD_PROTOCOL.pullRequestWaitStopped, stopped: true }),
    );
    const stopped = await createThreadWaitClient({
      serverUrl: "http://127.0.0.1:1/",
      windowCapability: "capability",
      fetch,
    }).stop(threadId, wait({ kind: "babysit" }));
    expect(stopped).toBe(true);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("http://127.0.0.1:1/api/code-thread-waits/stop");
    expect(JSON.parse(String(init?.body))).toEqual({
      kind: WIRE_THREAD_COMMAND.checkout.stopPullRequestWait,
      threadId,
      wait: "auto-fix",
      target,
      since: "2026-11-25T10:00:00.000Z",
    });
  });

  it("refuses an answer about another thread", async () => {
    const waits = createThreadWaitClient({
      serverUrl: "http://127.0.0.1:1",
      windowCapability: "capability",
      fetch: async () => Response.json({ threadId: otherThreadId, waits: [] }),
    }).waits(threadId);
    await expect(waits).rejects.toThrow("another thread");
  });
});

function unifiedWaits(over: Record<string, unknown> = {}): ThreadWaits {
  return decodeThreadWaits({
    mode: "work",
    threadId,
    turnRunning: false,
    tasks: [],
    pullRequests: [],
    wakeups: [],
    subagents: [],
    ...over,
  });
}

describe("the unified waiting row", () => {
  it("names a disconnected GitLab wait and stops only that merge request", async () => {
    const user = userEvent.setup();
    const gitlab = wait({
      target: { ...target, forge: "gitlab" },
      paused: true,
      pausedBy: "gitlab-disconnected",
    });
    const client: UnifiedThreadWaitsClient = {
      read: vi.fn(async () => unifiedWaits({ mode: "code", pullRequests: [wait(), gitlab] })),
      execute: vi.fn(async () => ({ kind: "thread-wait-updated" as const, changed: true })),
    };
    render(
      <ThreadBackgroundWork
        threadId={threadId}
        unified={{ mode: "code", client, turnRunning: false, resting: false }}
      />,
    );
    expect(await screen.findByText("Waiting on 1 pull request, 1 merge request")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Show background work details$/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "Background work" }));
    expect(dialog.getByText(/GitLab is disconnected/)).toBeVisible();
    expect(dialog.getByText("Watching pull request #372")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Stop: Watching merge request !372" }));
    await waitFor(() =>
      expect(client.execute).toHaveBeenCalledExactlyOnceWith({
        kind: "stop-pull-request-wait",
        mode: "code",
        threadId,
        wait: "watch",
        target: gitlab.target,
        since: gitlab.since,
      }),
    );
  });

  it("shows the pull request and lets the person stop its merge continuation", async () => {
    const user = userEvent.setup();
    const prompt = "Pull main and repeat the assessment.";
    const wakeupId = "11111111-1111-4111-8111-111111111111";
    const condition = "When octant/example#42 merges into main";
    const client: UnifiedThreadWaitsClient = {
      read: vi.fn(async () =>
        unifiedWaits({
          wakeups: [
            {
              id: wakeupId,
              threadId,
              mode: "work",
              providerToolName: "octant_routines",
              prompt,
              humanSchedule: condition,
              status: "pending",
              createdAt: "2026-12-05T09:00:00.000Z",
              nextFireAt: "2026-12-05T09:01:00.000Z",
              schedule: {
                kind: "pull-request-merged",
                repository: "octant/example",
                number: 42,
                pullRequestId: "PR_example",
                bindingKey: "project-binding",
                baseBranch: "main",
              },
            },
          ],
        }),
      ),
      execute: vi.fn(async () => ({ kind: "thread-wait-updated" as const, changed: true })),
    };
    render(
      <ThreadBackgroundWork
        threadId={threadId}
        unified={{ mode: "work", client, turnRunning: false, resting: false }}
      />,
    );
    const region = await screen.findByRole("region", { name: "Background work" });
    expect(within(region).getByText(condition)).toBeTruthy();
    await user.click(within(region).getByRole("button", { name: /Show background work details$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Background work" });
    expect(within(dialog).getByText(condition)).toBeTruthy();
    expect(within(dialog).getByText(prompt)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: /^Stop merge watch/ }));
    expect(client.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "cancel-wakeup", wakeupId }),
    );
  });

  it("counts a working agent and a wake-up on one pill, in the clock's mark", async () => {
    const client: UnifiedThreadWaitsClient = {
      read: vi.fn(async () =>
        unifiedWaits({
          wakeups: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              mode: "work",
              threadId,
              providerToolName: "ScheduleWakeup",
              prompt: "Check the deploy log",
              schedule: { kind: "delay" },
              humanSchedule: "in 10m",
              createdAt: "2026-11-26T09:00:00.000Z",
              nextFireAt: "2026-11-26T10:30:00.000Z",
              status: "pending",
            },
          ],
          subagents: [
            {
              kind: "managed",
              id: "33333333-3333-4333-8333-333333333333",
              task: "Verify migration scripts",
              status: "running",
              startedAt: "2026-11-26T09:05:00.000Z",
              stoppable: true,
            },
          ],
        }),
      ),
      execute: vi.fn<UnifiedThreadWaitsClient["execute"]>(async () => ({
        kind: "thread-wait-updated",
        changed: true,
      })),
    };

    render(
      <ThreadBackgroundWork
        threadId={threadId}
        unified={{ mode: "work", client, turnRunning: false, resting: false }}
      />,
    );

    const region = await screen.findByRole("region", { name: "Background work" });
    expect(within(region).getByText("Waiting on 1 wake-up, 1 agent")).toBeTruthy();
    expect(within(region).queryByText("Verify migration scripts")).toBeNull();
  });

  const agentIds = [
    "33333333-3333-4333-8333-333333333331",
    "33333333-3333-4333-8333-333333333332",
    "33333333-3333-4333-8333-333333333333",
  ] as const;

  function workingAgent(id: string, task: string, status = "running") {
    return {
      kind: "managed",
      id,
      task,
      status,
      startedAt: "2026-11-26T09:05:00.000Z",
      stoppable: true,
    };
  }

  function waitsClient(read: () => ThreadWaits): UnifiedThreadWaitsClient {
    return {
      read: vi.fn(async () => read()),
      execute: vi.fn(async () => ({ kind: "thread-wait-updated" as const, changed: true })),
    };
  }

  /** The pane's read of its agents, with these statuses by run id. */
  function paneAgents(
    statuses: Readonly<Record<string, string>>,
    stopAll: ChildRunStatusController["stopAll"],
  ): ChildRunStatusController {
    const entries = Object.entries(statuses).map(([runId, lifecycleStatus]) => ({
      runId,
      role: "research",
      task: `Task ${runId}`,
      lifecycleStatus,
      ...(lifecycleStatus === "waiting"
        ? {
            recoveryReason: "provider-capacity-saturated",
            heldBeforeStart: true as const,
            startsByItself: true as const,
          }
        : {}),
      executionKind: "octant-managed",
      usageQuality: "provider-reported",
      resultAcknowledgement: { required: false, acknowledged: false },
      version: 1,
      updatedAt: "2026-11-26T09:05:00.000Z",
    }));
    return {
      status: "ready",
      entries,
      observations: [],
      observationsTruncated: false,
      summary: buildChildRunStatusSummary(entries),
      reconnecting: false,
      busy: false,
      errorMessage: undefined,
      stopAll,
      cancelRun: async () => true,
      acknowledge: async () => undefined,
      refresh: () => undefined,
    };
  }

  function rowWithAgents(waits: UnifiedThreadWaitsClient, agents: ChildRunStatusController) {
    return (
      <ThreadSubagentsContext value={agents}>
        <ThreadBackgroundWork
          threadId={threadId}
          unified={{ mode: "work", client: waits, turnRunning: false, resting: false }}
        />
      </ThreadSubagentsContext>
    );
  }

  it("wears the Agents mark only while it waits on agents alone", async () => {
    const task = { taskId: "dev", description: "bun run dev" };
    const markOf = async (over: Record<string, unknown>) => {
      const view = render(
        <ThreadBackgroundWork
          threadId={threadId}
          unified={{
            mode: "work",
            client: waitsClient(() => unifiedWaits(over)),
            turnRunning: false,
            resting: false,
          }}
        />,
      );
      const region = await screen.findByRole("region", { name: "Background work" });
      const mark = region.querySelector(".work-pill__open > svg")?.innerHTML;
      view.unmount();
      return mark;
    };
    const agents = [workingAgent(agentIds[0], "Audit"), workingAgent(agentIds[1], "Migrate")];
    const agentsAlone = await markOf({ subagents: agents });
    const command = await markOf({ tasks: [task] });
    const both = await markOf({ subagents: agents, tasks: [task] });
    expect(agentsAlone).toBeTruthy();
    expect(agentsAlone).not.toBe(command);
    expect(both).toBe(command);
  });

  it("says of a waiting agent that it waits, and why, in the pill and the dialog", async () => {
    const user = userEvent.setup();
    const waits = waitsClient(() =>
      unifiedWaits({
        subagents: [
          workingAgent(agentIds[0], "Audit"),
          workingAgent(agentIds[1], "Migrate", "waiting"),
        ],
      }),
    );
    const agents = paneAgents(
      { [agentIds[0]]: "running", [agentIds[1]]: "waiting" },
      async () => true,
    );
    render(rowWithAgents(waits, agents));
    const region = await screen.findByRole("region", { name: "Background work" });
    expect(region).toHaveTextContent("Waiting on 2 agents 1 working, 1 waiting");
    await user.click(within(region).getByRole("button", { name: /Show background work details$/ }));
    const details = await screen.findByRole("dialog", { name: "Background work" });
    const [working, waitingRow] = within(details).getAllByRole("listitem");
    expect(working).toHaveTextContent("AuditManaged agentWorking");
    expect(waitingRow).toHaveTextContent(
      "MigrateWaiting for a free place. It starts by itself.Waiting",
    );
  });

  it("counts a listed waiting agent as listed when it asks to stop them all", async () => {
    const user = userEvent.setup();
    const waits = waitsClient(() =>
      unifiedWaits({
        subagents: [
          workingAgent(agentIds[0], "Audit", "waiting"),
          workingAgent(agentIds[1], "Migrate", "waiting"),
        ],
      }),
    );
    const confirmWith = async (statuses: Readonly<Record<string, string>>, count: number) => {
      const view = render(
        rowWithAgents(
          waits,
          paneAgents(statuses, async () => true),
        ),
      );
      await user.click(
        await screen.findByRole("button", { name: /Show background work details$/ }),
      );
      const details = await screen.findByRole("dialog", { name: "Background work" });
      await user.click(within(details).getByRole("button", { name: "Stop all agents" }));
      const confirm = await screen.findByRole("dialog", {
        name: `Stop ${String(count)} agents?`,
      });
      const words = confirm.textContent;
      view.unmount();
      return words;
    };
    const listed = { [agentIds[0]]: "waiting", [agentIds[1]]: "waiting" };
    expect(await confirmWith(listed, 2)).not.toContain("not listed here");
    expect(await confirmWith({ ...listed, [agentIds[2]]: "waiting" }, 3)).toContain(
      "That includes 1 that is waiting and not listed here.",
    );
  });

  it("asks once before it stops every agent, the waiting one the list leaves out included", async () => {
    const user = userEvent.setup();
    let subagents = [workingAgent(agentIds[0], "Audit"), workingAgent(agentIds[1], "Migrate")];
    const waits = waitsClient(() => unifiedWaits({ subagents }));
    const stopAll = vi.fn(async () => {
      subagents = [];
      return true;
    });
    const agents = paneAgents(
      { [agentIds[0]]: "running", [agentIds[1]]: "running", [agentIds[2]]: "waiting" },
      stopAll,
    );
    render(rowWithAgents(waits, agents));

    const region = await screen.findByRole("region", { name: "Background work" });
    expect(within(region).queryByRole("button", { name: /^Stop/ })).toBeNull();
    await user.click(within(region).getByRole("button", { name: /Show background work details$/ }));
    const details = await screen.findByRole("dialog", { name: "Background work" });
    await user.click(within(details).getByRole("button", { name: "Stop all agents" }));

    const confirm = await screen.findByRole("dialog", { name: "Stop 3 agents?" });
    expect(confirm).toHaveTextContent("That includes 1 that is waiting and not listed here.");
    expect(stopAll).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Stop 3 agents?" })).toBeNull(),
    );
    expect(stopAll).not.toHaveBeenCalled();

    await user.click(within(details).getByRole("button", { name: "Stop all agents" }));
    const again = await screen.findByRole("dialog", { name: "Stop 3 agents?" });
    await user.click(within(again).getByRole("button", { name: "Stop all agents" }));
    expect(stopAll).toHaveBeenCalledTimes(1);
    expect(
      await within(details).findByText("Nothing is running or waiting in this thread."),
    ).toBeVisible();
  });

  it("says when some agents could not be stopped", async () => {
    const user = userEvent.setup();
    const waits = waitsClient(() =>
      unifiedWaits({
        subagents: [workingAgent(agentIds[0], "Audit"), workingAgent(agentIds[1], "Migrate")],
      }),
    );
    const agents = paneAgents(
      { [agentIds[0]]: "running", [agentIds[1]]: "running" },
      async () => false,
    );
    render(rowWithAgents(waits, agents));
    await user.click(await screen.findByRole("button", { name: /Show background work details$/ }));
    const details = await screen.findByRole("dialog", { name: "Background work" });
    await user.click(within(details).getByRole("button", { name: "Stop all agents" }));
    const confirm = await screen.findByRole("dialog", { name: "Stop 2 agents?" });
    expect(confirm).not.toHaveTextContent("not listed here");
    await user.click(within(confirm).getByRole("button", { name: "Stop all agents" }));
    expect(
      await within(details).findByText("Some agents could not be stopped. Try again."),
    ).toBeVisible();
  });

  it("offers no stop for all beside a single agent, whose own Stop is enough", async () => {
    const user = userEvent.setup();
    const waits = waitsClient(() =>
      unifiedWaits({ subagents: [workingAgent(agentIds[0], "Audit")] }),
    );
    render(
      rowWithAgents(
        waits,
        paneAgents({ [agentIds[0]]: "running" }, async () => true),
      ),
    );
    await user.click(await screen.findByRole("button", { name: /Show background work details$/ }));
    const details = await screen.findByRole("dialog", { name: "Background work" });
    expect(within(details).getByRole("button", { name: "Stop agent: Audit" })).toBeVisible();
    expect(within(details).queryByRole("button", { name: "Stop all agents" })).toBeNull();
  });

  it("cancels a wake-up, runs a missed wake-up, and only offers Stop on managed agents and stoppable tasks", async () => {
    const user = userEvent.setup();
    const openSubagent = vi.fn();
    const openSideTask = vi.fn();
    const openPullRequest = vi.fn();
    const longObservationId = `provider-agent-${"x".repeat(600)}`;
    let current = unifiedWaits({
      mode: "code",
      tasks: [
        { taskId: "dev", description: "bun run dev", stoppable: true },
        { taskId: "watch", description: "bun run watch" },
      ],
      pullRequests: [wait()],
      wakeups: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          mode: "code",
          threadId,
          providerToolName: "ScheduleWakeup",
          prompt: "Check CI",
          schedule: { kind: "delay" },
          humanSchedule: "in 10m",
          createdAt: "2026-11-26T09:00:00.000Z",
          nextFireAt: "2026-11-26T10:30:00.000Z",
          status: "pending",
        },
        {
          id: "11111111-1111-4111-8111-111111111112",
          mode: "code",
          threadId,
          providerToolName: "ScheduleWakeup",
          prompt: "Retry staging check",
          schedule: { kind: "delay" },
          humanSchedule: "in 5m",
          createdAt: "2026-11-26T08:00:00.000Z",
          nextFireAt: "2026-11-26T08:30:00.000Z",
          status: "missed",
        },
      ],
      subagents: [
        {
          kind: "managed",
          id: "33333333-3333-4333-8333-333333333333",
          task: "Managed audit",
          status: "running",
          startedAt: "2026-11-26T09:05:00.000Z",
          stoppable: true,
        },
        {
          kind: "provider",
          id: longObservationId,
          task: "Provider exploration",
          status: "running",
          startedAt: "2026-11-26T09:06:00.000Z",
          stoppable: false,
        },
        {
          kind: "side-task",
          id: "44444444-4444-4444-8444-444444444444",
          childMode: "code",
          task: "Side review",
          status: "running",
          startedAt: "2026-11-26T09:07:00.000Z",
          stoppable: false,
        },
      ],
    });
    const execute = vi.fn<UnifiedThreadWaitsClient["execute"]>(async (command) => {
      if (command.kind === "cancel-wakeup" || command.kind === "run-missed-wakeup") {
        current = {
          ...current,
          wakeups: current.wakeups.filter((entry) => String(entry.id) !== String(command.wakeupId)),
        };
      } else if (command.kind === "stop-subagent") {
        current = {
          ...current,
          subagents: current.subagents.filter((entry) => entry.id !== String(command.runId)),
        };
      } else if (command.kind === "stop-live-task") {
        current = {
          ...current,
          tasks: current.tasks.filter((entry) => entry.taskId !== command.taskId),
        };
      }
      return { kind: "thread-wait-updated", changed: true };
    });
    const client: UnifiedThreadWaitsClient = {
      read: vi.fn(async () => current),
      execute,
    };

    render(
      <ThreadReferencesContext.Provider
        value={{
          chat: [],
          work: [],
          code: [],
          projects: [],
          withProviderMark: (thread) => thread,
          onOpenPullRequest: openPullRequest,
          onOpen: openSideTask,
        }}
      >
        <ThreadSubagentOpenContext.Provider value={openSubagent}>
          <ThreadBackgroundWork
            threadId={threadId}
            unified={{ mode: "code", client, turnRunning: false, resting: false }}
          />
        </ThreadSubagentOpenContext.Provider>
      </ThreadReferencesContext.Provider>,
    );

    await user.click(await screen.findByRole("button", { name: /Show background work details$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Background work" });

    // Per-task Stop only for stoppable live tasks, plus group Stop for non-stoppable ones.
    expect(within(dialog).getByRole("button", { name: "Stop: bun run dev" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Stop: bun run watch" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Stop tasks" })).toBeTruthy();

    // Stop only for managed agents, never for provider or side-task agents.
    expect(within(dialog).getByRole("button", { name: "Stop agent: Managed audit" })).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: "Stop agent: Provider exploration" }),
    ).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Stop agent: Side review" })).toBeNull();

    // Opening a managed agent passes its raw run id.
    await user.click(within(dialog).getByRole("button", { name: "Open agent: Managed audit" }));
    expect(openSubagent).toHaveBeenCalledWith("33333333-3333-4333-8333-333333333333");
    await user.click(screen.getByRole("button", { name: /Show background work details$/ }));
    const dialogAfterManagedOpen = await screen.findByRole("dialog", { name: "Background work" });

    // Cancel pending wake-up, run missed wake-up, stop managed agent, and stop one live task.
    await user.click(
      within(dialogAfterManagedOpen).getByRole("button", { name: "Cancel the wake-up: Check CI" }),
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "cancel-wakeup",
        mode: "code",
        threadId,
        wakeupId: "11111111-1111-4111-8111-111111111111",
      }),
    );

    await user.click(
      within(dialogAfterManagedOpen).getByRole("button", {
        name: "Run wake-up now: Retry staging check",
      }),
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "run-missed-wakeup",
        mode: "code",
        threadId,
        wakeupId: "11111111-1111-4111-8111-111111111112",
      }),
    );

    await user.click(
      within(dialogAfterManagedOpen).getByRole("button", { name: "Stop agent: Managed audit" }),
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "stop-subagent",
        mode: "code",
        threadId,
        runId: "33333333-3333-4333-8333-333333333333",
      }),
    );

    await user.click(
      within(dialogAfterManagedOpen).getByRole("button", { name: "Stop: bun run dev" }),
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "stop-live-task",
        mode: "code",
        threadId,
        taskId: "dev",
      }),
    );

    await waitFor(() =>
      expect(within(dialogAfterManagedOpen).queryByText("Managed audit")).toBeNull(),
    );

    // Open buttons close Details and call the respective opener.
    await user.click(
      within(dialogAfterManagedOpen).getByRole("button", {
        name: "Open: Watching pull request #372",
      }),
    );
    expect(openPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ number: 372, repositoryOwner: "octant" }),
    );

    await user.click(screen.getByRole("button", { name: /Show background work details$/ }));
    const dialog2 = await screen.findByRole("dialog", { name: "Background work" });
    await user.click(
      within(dialog2).getByRole("button", { name: "Open agent: Provider exploration" }),
    );
    expect(openSubagent).toHaveBeenCalledWith(`observation:${longObservationId}`);

    await user.click(screen.getByRole("button", { name: /Show background work details$/ }));
    const dialog3 = await screen.findByRole("dialog", { name: "Background work" });
    await user.click(within(dialog3).getByRole("button", { name: "Open agent: Side review" }));
    expect(openSideTask).toHaveBeenCalledWith({
      mode: "code",
      threadId: "44444444-4444-4444-8444-444444444444",
      title: "Side review",
    });
  });

  it("reads and executes via /api/thread-waits and refuses an answer about another thread", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/api/thread-waits/commands")) {
        return Response.json({ kind: "thread-wait-updated", changed: true });
      }
      return Response.json({
        mode: "work",
        threadId: otherThreadId,
        turnRunning: false,
        tasks: [],
        pullRequests: [],
        wakeups: [],
        subagents: [],
      });
    });
    const client = createUnifiedThreadWaitsClient({
      serverUrl: "http://127.0.0.1:1",
      windowCapability: "capability",
      fetch,
    });
    await expect(client.read("work", threadId)).rejects.toThrow("another thread");
    const result = await client.execute({
      kind: "stop-live-tasks",
      mode: "work",
      threadId,
    });
    expect(result).toEqual({ kind: "thread-wait-updated", changed: true });
  });
});
