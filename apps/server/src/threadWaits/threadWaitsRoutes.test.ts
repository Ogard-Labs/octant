import { describe, expect, it, vi } from "vitest";
import {
  decodeAgentRunId,
  decodeAgentRunParentThreadId,
  decodeThreadId,
  decodeSideTaskOffer,
  decodeThreadWakeup,
  decodeThreadWakeupId,
  decodeUtcTimestamp,
  decodeWindowId,
  type AgentObservedChild,
  type AgentRun,
  type ThreadWakeup,
} from "@octant/contracts";
import {
  decodeCodeProjectPullRequestSwitchTarget,
  decodeThreadPullRequestWaits,
} from "@octant/contracts/code-project-pull-request-switches";
import { createRemoteDevicePrincipal } from "../clientPrincipal";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import type { AgentRunParentSummaryEntry } from "../agentRun/agentRunProjection";
import { agentRunNameForPerson } from "../sideTasks/threadUnfinishedWork";
import { createThreadWaitsRouteHandler } from "./threadWaitsRoutes";
import { ThreadWaitsService } from "./threadWaitsService";

const windowId = decodeWindowId("95000000-0000-4000-8000-000000000002");
const checkoutThreadId = decodeThreadId("95000000-0000-4000-8000-000000000001");
const folderThreadId = "95000000-0000-4000-8000-000000000011";
const otherThreadId = "95000000-0000-4000-8000-000000000009";
const wakeupId = decodeThreadWakeupId("95000000-0000-4000-8000-000000000021");
const otherWakeupId = decodeThreadWakeupId("95000000-0000-4000-8000-000000000022");
const runId = decodeAgentRunId("95000000-0000-4000-8000-000000000031");
const otherRunId = decodeAgentRunId("95000000-0000-4000-8000-000000000032");
const providerRunId = decodeAgentRunId("95000000-0000-4000-8000-000000000033");
const sideTaskThreadId = "95000000-0000-4000-8000-000000000041";
const capability = `${"C".repeat(42)}A`;
const authorized = { "x-octant-window-capability": capability };

const prTarget = decodeCodeProjectPullRequestSwitchTarget({
  projectId: "10000000-0000-4000-8000-000000000001",
  repositoryOwner: "octant",
  repositoryName: "octant",
  number: 372,
});
const { waits: prWaits } = decodeThreadPullRequestWaits({
  threadId: checkoutThreadId,
  waits: [{ kind: "watch", target: prTarget, since: "2026-11-26T09:55:00.000Z", paused: false }],
});

const pendingWakeup: ThreadWakeup = decodeThreadWakeup({
  id: wakeupId,
  mode: "work",
  threadId: folderThreadId,
  providerToolName: "ScheduleWakeup",
  prompt: "Check the draft",
  schedule: { kind: "delay" },
  humanSchedule: "in 10m",
  createdAt: "2026-11-26T09:50:00.000Z",
  nextFireAt: "2026-11-26T10:10:00.000Z",
  status: "pending",
});
const otherThreadWakeup: ThreadWakeup = decodeThreadWakeup({
  ...pendingWakeup,
  id: otherWakeupId,
  threadId: otherThreadId,
});

const managedRun: AgentRun = {
  id: runId,
  workspaceReceipt: { kind: "code-worktree", mode: "code" },
  parentThreadId: decodeAgentRunParentThreadId(String(checkoutThreadId)),
  executionKind: "octant-managed",
  lifecycleStatus: "running",
  task: "Verify the build",
  createdAt: decodeUtcTimestamp("2026-11-26T09:52:00.000Z"),
  updatedAt: decodeUtcTimestamp("2026-11-26T09:52:00.000Z"),
} as never;

const otherThreadRun: AgentRun = {
  ...managedRun,
  id: otherRunId,
  parentThreadId: decodeAgentRunParentThreadId(otherThreadId),
};

const providerExecutionRun: AgentRun = {
  ...managedRun,
  id: providerRunId,
  executionKind: "provider-native",
};

const sideTaskOffer = decodeSideTaskOffer({
  id: "95000000-0000-4000-8000-000000000042",
  mode: "code",
  threadId: String(checkoutThreadId),
  suggestedBy: {
    providerInstanceId: "95000000-0000-4000-8000-000000000099",
    modelId: "sonnet",
  },
  title: "Investigate test flake",
  reason: "Separate from main work",
  prompt: "Find the flake",
  target: "new-thread",
  offeredAt: "2026-11-26T09:53:00.000Z",
});

const longObservationId = `obs-live-${"a".repeat(700)}`;

const liveObservation: AgentObservedChild = {
  kind: "observed",
  observationId: longObservationId,
  providerInstanceId: "provider-1",
  sessionId: "session-1",
  childAgentId: "child-1",
  mode: "code",
  parentThreadId: decodeAgentRunParentThreadId(String(checkoutThreadId)),
  lifecycleStatus: "running",
  historyStatus: "complete",
  control: "unavailable",
  task: "Search references",
  firstObservedAt: "2026-11-26T09:54:00.000Z",
  updatedAt: "2026-11-26T09:54:30.000Z",
  history: [],
} as never;

const preRestartObservation: AgentObservedChild = {
  ...liveObservation,
  observationId: "obs-stale",
  childAgentId: "child-old",
  task: "Stale before restart",
  firstObservedAt: decodeUtcTimestamp("2026-11-26T08:00:00.000Z"),
  updatedAt: decodeUtcTimestamp("2026-11-26T08:05:00.000Z"),
};

function setup(options?: {
  readonly isPerson?: boolean;
  readonly active?: boolean;
  readonly runName?: (entry: AgentRunParentSummaryEntry) => string;
  /** The managed run waits, and the host does or does not start it by itself. */
  readonly waitingRun?: { readonly startsByItself: boolean };
}) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const stopAll = vi.fn(async () => true);
  const stopOne = vi.fn(async (_mode: string, _threadId: string, taskId: string) =>
    taskId === "bash-1" ? ("stopped" as const) : ("unsupported" as const),
  );
  const stopThreadWait = vi.fn(() => true);
  const cancelWakeup = vi.fn(() => ({
    kind: "thread-wakeup-updated" as const,
    wakeup: {
      ...pendingWakeup,
      status: "ended" as const,
      endedReason: "cancelled-by-person" as const,
    },
  }));
  const runMissedWakeup = vi.fn(async () => ({
    kind: "thread-wakeup-updated" as const,
    wakeup: pendingWakeup,
  }));
  const stopRun = vi.fn(async () => ({ status: "stopped" as const }));

  const service = new ThreadWaitsService({
    hostStartedAt: "2026-11-26T09:00:00.000Z",
    isThreadActive: () => options?.active ?? true,
    isTurnRunning: () => false,
    liveTasks: {
      read: (_mode, threadId) =>
        threadId === String(checkoutThreadId)
          ? {
              turnRunning: false,
              tasks: [
                {
                  taskId: "bash-1",
                  description: "bun run dev",
                  startedAt: "2026-11-26T09:56:00.000Z",
                  stoppable: true,
                },
                {
                  taskId: "bash-2",
                  description: "tail -f app.log",
                  startedAt: "2026-11-26T09:57:00.000Z",
                },
              ],
            }
          : undefined,
      stopAll,
      stopOne,
      threadsWaitingSince: (mode) =>
        mode === "code"
          ? new Map([[String(checkoutThreadId), "2026-11-26T09:56:00.000Z"]])
          : new Map(),
    },
    pullRequests: {
      threadWaits: (threadId) => (String(threadId) === String(checkoutThreadId) ? prWaits : []),
      stopThreadWait,
      threadsWaitingSince: () => new Map([[String(checkoutThreadId), "2026-11-26T09:55:00.000Z"]]),
    },
    wakeups: () => ({
      list: (mode, threadId) =>
        mode === "work" && threadId === folderThreadId ? [pendingWakeup] : [],
      read: (id) =>
        id === String(wakeupId)
          ? pendingWakeup
          : id === String(otherWakeupId)
            ? otherThreadWakeup
            : undefined,
      cancel: cancelWakeup,
      runMissed: runMissedWakeup,
      threadsWaitingSince: (mode) =>
        mode === "work" ? new Map([[folderThreadId, "2026-11-26T09:50:00.000Z"]]) : new Map(),
    }),
    subagents: {
      managedSummary: (threadId) =>
        threadId === String(checkoutThreadId)
          ? [
              {
                runId,
                requestId: "req-1" as never,
                parentThreadId: decodeAgentRunParentThreadId(String(checkoutThreadId)),
                role: "worker" as never,
                task: "Verify the build",
                lifecycleStatus: options?.waitingRun === undefined ? "running" : "waiting",
                executionKind: "octant-managed",
                usageQuality: "unknown" as never,
                route: {
                  requestedProviderInstanceId: "provider-1" as never,
                  requestedModelId: "model-1" as never,
                  executionProviderInstanceId: "provider-1" as never,
                  executionModelId: "model-1" as never,
                  poolDerived: false,
                },
                resultAcknowledgement: { required: false, acknowledged: false },
                version: 1 as never,
                createdAt: decodeUtcTimestamp("2026-11-26T09:52:00.000Z"),
                updatedAt: decodeUtcTimestamp("2026-11-26T09:52:00.000Z"),
              },
            ]
          : [],
      getRun: (id) =>
        String(id) === String(runId)
          ? managedRun
          : String(id) === String(otherRunId)
            ? otherThreadRun
            : String(id) === String(providerRunId)
              ? providerExecutionRun
              : undefined,
      canStopRun: () => true,
      waitsOnItsOwn: () => () => options?.waitingRun?.startsByItself === true,
      stopRun,
      workingManagedSinceByParent: (mode) =>
        mode === "code"
          ? new Map([[String(checkoutThreadId), "2026-11-26T09:52:00.000Z"]])
          : new Map(),
      readObservations: (threadId) =>
        threadId === String(checkoutThreadId) ? [liveObservation, preRestartObservation] : [],
      startedSideTasksOf: (parentThreadId) =>
        parentThreadId === String(checkoutThreadId)
          ? [
              {
                childThreadId: sideTaskThreadId,
                offer: sideTaskOffer,
                startedAt: "2026-11-26T09:53:00.000Z",
              },
            ]
          : [],
      allStartedSideTasks: () => [
        {
          parentThreadId: String(checkoutThreadId),
          childThreadId: sideTaskThreadId,
          offer: sideTaskOffer,
          startedAt: "2026-11-26T09:53:00.000Z",
        },
      ],
      sideTaskStanding: () => "working",
      ...(options?.runName === undefined ? {} : { runName: options.runName }),
    },
  });

  const handle = createThreadWaitsRouteHandler({
    windowAuthorityStore: store,
    service: () => service,
    canOpenThread: (_window, mode, threadId) =>
      (mode === "code" && threadId === String(checkoutThreadId)) ||
      (mode === "work" && threadId === folderThreadId),
    isPerson: () => options?.isPerson ?? true,
    now: () => 1,
  });

  return {
    handle,
    service,
    stopAll,
    stopOne,
    stopThreadWait,
    cancelWakeup,
    runMissedWakeup,
    stopRun,
  };
}

const readReq = (mode: string, threadId: string, headers: Record<string, string> = authorized) =>
  new Request(`http://localhost/api/thread-waits?mode=${mode}&threadId=${threadId}`, { headers });

const commandReq = (body: Record<string, unknown>, headers: Record<string, string> = authorized) =>
  new Request("http://localhost/api/thread-waits/commands", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("unified thread waits routes and service", () => {
  it("lists tasks, pull requests, wake-ups, and working children (excluding pre-restart provider children) for Work and Code", async () => {
    const { handle } = setup();
    const codeRes = await handle(readReq("code", String(checkoutThreadId)));
    expect(codeRes?.status).toBe(200);
    const codeBody = (await codeRes?.json()) as {
      readonly tasks: ReadonlyArray<{ readonly taskId: string; readonly stoppable?: boolean }>;
      readonly pullRequests: ReadonlyArray<unknown>;
      readonly subagents: ReadonlyArray<{
        readonly kind: string;
        readonly id: string;
        readonly stoppable: boolean;
      }>;
    };
    expect(codeBody.tasks.map((t) => [t.taskId, t.stoppable])).toEqual([
      ["bash-1", true],
      ["bash-2", undefined],
    ]);
    expect(codeBody.pullRequests).toHaveLength(1);
    expect(codeBody.subagents.map((s) => [s.kind, s.id, s.stoppable])).toEqual([
      ["managed", String(runId), true],
      ["side-task", sideTaskThreadId, false],
      ["provider", longObservationId, false],
    ]);

    const workRes = await handle(readReq("work", folderThreadId));
    expect(workRes?.status).toBe(200);
    const workBody = (await workRes?.json()) as {
      readonly wakeups: ReadonlyArray<{ readonly id: string }>;
      readonly pullRequests: ReadonlyArray<unknown>;
    };
    expect(workBody.pullRequests).toEqual([]);
    expect(workBody.wakeups.map((w) => w.id)).toEqual([String(wakeupId)]);
  });

  it("counts an agent that waits for a free place, and no other waiting agent", async () => {
    for (const startsByItself of [true, false]) {
      const { handle } = setup({ waitingRun: { startsByItself } });
      const response = await handle(readReq("code", String(checkoutThreadId)));
      if (response === undefined) throw new Error("The route did not answer.");
      const body = (await response.json()) as {
        readonly subagents: ReadonlyArray<{ readonly kind: string; readonly status: string }>;
      };
      expect(
        body.subagents.filter((row) => row.kind === "managed").map((row) => row.status),
      ).toEqual(startsByItself ? ["waiting"] : []);
    }
  });

  it("names a managed agent started from a side task by the offer's title, and any other by its task", async () => {
    const managedRowTask = async (runName?: (entry: AgentRunParentSummaryEntry) => string) => {
      const { handle } = setup(runName === undefined ? {} : { runName });
      const response = await handle(readReq("code", String(checkoutThreadId)));
      if (response === undefined) throw new Error("The route did not answer.");
      const body = (await response.json()) as {
        readonly subagents: ReadonlyArray<{ readonly kind: string; readonly task: string }>;
      };
      return body.subagents.find((row) => row.kind === "managed")?.task;
    };
    const startedFrom = (offer: typeof sideTaskOffer | undefined) => ({
      offerOfAgentRun: (run: { readonly id: unknown }) =>
        String(run.id) === String(runId) ? offer : undefined,
    });

    expect(await managedRowTask()).toBe("Verify the build");
    expect(
      await managedRowTask((entry) => agentRunNameForPerson(startedFrom(undefined), entry)),
    ).toBe("Verify the build");
    expect(
      await managedRowTask((entry) => agentRunNameForPerson(startedFrom(sideTaskOffer), entry)),
    ).toBe("Investigate test flake");
  });

  it("computes earliest waitingSince across tasks, pull requests, wake-ups, and working children in Work and Code", () => {
    const { service } = setup();
    expect(service.threadsWaitingSince("code", [String(checkoutThreadId)])).toEqual(
      new Map([[String(checkoutThreadId), "2026-11-26T09:52:00.000Z"]]),
    );
    expect(service.threadsWaitingSince("work", [folderThreadId])).toEqual(
      new Map([[folderThreadId, "2026-11-26T09:50:00.000Z"]]),
    );
  });

  it("reports waitingSince for a wake-up-only thread and a working-subagent-only thread in both Work and Code", async () => {
    const { resolveSidebarThreadStatus } =
      await import("@octant/domain/sidebar-thread-status-policy");
    for (const mode of ["work", "code"] as const) {
      const wakeupOnlyThread = "95000000-0000-4000-8000-000000000071";
      const subagentOnlyThread = "95000000-0000-4000-8000-000000000072";
      const service = new ThreadWaitsService({
        hostStartedAt: "2026-11-26T09:00:00.000Z",
        isThreadActive: () => true,
        isTurnRunning: () => false,
        liveTasks: {
          read: () => undefined,
          threadsWaitingSince: () => new Map(),
          stopAll: async () => false,
          stopOne: async () => "not-found",
        },
        wakeups: () => ({
          list: () => [],
          read: () => undefined,
          threadsWaitingSince: (asked) =>
            asked === mode ? new Map([[wakeupOnlyThread, "2026-11-26T09:40:00.000Z"]]) : new Map(),
          cancel: () => ({ kind: "thread-wakeup-refused", reason: "not-found", message: "None." }),
          runMissed: async () => ({
            kind: "thread-wakeup-refused",
            reason: "not-found",
            message: "None.",
          }),
        }),
        subagents: {
          managedSummary: () => [],
          workingManagedSinceByParent: (asked) =>
            asked === mode
              ? new Map([[subagentOnlyThread, "2026-11-26T09:45:00.000Z"]])
              : new Map(),
          getRun: () => undefined,
          canStopRun: () => false,
          stopRun: async () => ({ status: "refused", message: "None." }),
          readObservations: () => [],
          startedSideTasksOf: () => [],
          allStartedSideTasks: () => [],
          sideTaskStanding: () => "quiet",
        },
      });
      const waiting = service.threadsWaitingSince(mode, [wakeupOnlyThread, subagentOnlyThread]);
      expect(waiting.get(wakeupOnlyThread)).toBe("2026-11-26T09:40:00.000Z");
      expect(waiting.get(subagentOnlyThread)).toBe("2026-11-26T09:45:00.000Z");
      // Only the agent holds its thread back from Finished; a wake-up does not.
      expect(service.threadsWithAgentsAtWork(mode, [wakeupOnlyThread, subagentOnlyThread])).toEqual(
        new Set([subagentOnlyThread]),
      );
      for (const id of [wakeupOnlyThread, subagentOnlyThread]) {
        expect(
          resolveSidebarThreadStatus({
            working: false,
            attention: false,
            limited: false,
            waiting: waiting.get(id) !== undefined,
            woke: false,
            unread: false,
          }),
        ).toBe("waiting");
      }
    }
  });

  it("returns empty waits for a settled or archived thread", async () => {
    const { handle } = setup({ active: false });
    const res = await handle(readReq("code", String(checkoutThreadId)));
    expect(await res?.json()).toEqual({
      mode: "code",
      threadId: String(checkoutThreadId),
      turnRunning: false,
      tasks: [],
      pullRequests: [],
      wakeups: [],
      subagents: [],
    });
  });

  it("refuses unauthorized windows, non-person callers, and cross-thread targets", async () => {
    const { handle, cancelWakeup, stopRun, stopOne } = setup();
    // Missing capability
    expect((await handle(readReq("code", String(checkoutThreadId), {})))?.status).toBe(401);
    // Window cannot open thread
    expect((await handle(readReq("code", otherThreadId)))?.status).toBe(403);
    expect(
      (await handle(commandReq({ kind: "stop-live-tasks", mode: "code", threadId: otherThreadId })))
        ?.status,
    ).toBe(403);
    // Cross-thread wake-up cancel
    expect(
      (
        await handle(
          commandReq({
            kind: "cancel-wakeup",
            mode: "work",
            threadId: folderThreadId,
            wakeupId: otherWakeupId,
          }),
        )
      )?.status,
    ).toBe(403);
    // Cross-thread subagent stop
    expect(
      (
        await handle(
          commandReq({
            kind: "stop-subagent",
            mode: "code",
            threadId: String(checkoutThreadId),
            runId: otherRunId,
          }),
        )
      )?.status,
    ).toBe(403);
    // Non-managed subagent stop refused
    expect(
      (
        await handle(
          commandReq({
            kind: "stop-subagent",
            mode: "code",
            threadId: String(checkoutThreadId),
            runId: providerRunId,
          }),
        )
      )?.status,
    ).toBe(403);
    // Unproved remote device refused on commands
    const hubIntroduced = commandReq(
      { kind: "cancel-wakeup", mode: "work", threadId: folderThreadId, wakeupId },
      {},
    );
    bindPrincipalRouteContext(hubIntroduced, {
      principal: createRemoteDevicePrincipal({
        hostId: "11111111-1111-4111-8111-111111111111" as never,
        deviceId: "22222222-2222-4222-8222-222222222222" as never,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "33333333-3333-4333-8333-333333333333" as never,
        admittedBy: "hub-roster",
      }),
      scopeId: windowId,
    });
    expect((await handle(hubIntroduced))?.status).toBe(403);
    expect(cancelWakeup).not.toHaveBeenCalled();
    expect(stopRun).not.toHaveBeenCalled();
    expect(stopOne).not.toHaveBeenCalled();

    // Non-person local scope (routine/agent) refused
    const nonPerson = setup({ isPerson: false });
    expect(
      (
        await nonPerson.handle(
          commandReq({ kind: "cancel-wakeup", mode: "work", threadId: folderThreadId, wakeupId }),
        )
      )?.status,
    ).toBe(403);
    expect(nonPerson.cancelWakeup).not.toHaveBeenCalled();
  });

  it("stops one stoppable live task, refuses an un-stoppable one, cancels a wake-up, and stops a managed subagent", async () => {
    const { handle, stopOne, cancelWakeup, stopRun } = setup();
    const stoppedOne = await handle(
      commandReq({
        kind: "stop-live-task",
        mode: "code",
        threadId: String(checkoutThreadId),
        taskId: "bash-1",
      }),
    );
    expect(await stoppedOne?.json()).toEqual({ kind: "thread-wait-updated", changed: true });
    expect(stopOne).toHaveBeenCalledWith("code", String(checkoutThreadId), "bash-1");

    const unsupported = await handle(
      commandReq({
        kind: "stop-live-task",
        mode: "code",
        threadId: String(checkoutThreadId),
        taskId: "bash-2",
      }),
    );
    expect(await unsupported?.json()).toEqual({
      kind: "thread-wait-refused",
      message: "This provider cannot stop one task on its own.",
    });

    const cancelled = await handle(
      commandReq({ kind: "cancel-wakeup", mode: "work", threadId: folderThreadId, wakeupId }),
    );
    expect(await cancelled?.json()).toEqual({ kind: "thread-wait-updated", changed: true });
    expect(cancelWakeup).toHaveBeenCalledTimes(1);

    const stoppedAgent = await handle(
      commandReq({
        kind: "stop-subagent",
        mode: "code",
        threadId: String(checkoutThreadId),
        runId,
      }),
    );
    expect(await stoppedAgent?.json()).toEqual({ kind: "thread-wait-updated", changed: true });
    expect(stopRun).toHaveBeenCalledWith(runId);
  });
});
