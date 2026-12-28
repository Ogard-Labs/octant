import {
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_PROTOCOL,
} from "@octant/contracts/thread-protocol";
import { decodeHostAnswer, type ThreadId, type ThreadWakeupMode } from "@octant/contracts";
import type { ThreadPullRequestWait } from "@octant/contracts/code-project-pull-request-switches";
import type {
  ThreadWaitCommand,
  ThreadWaitCommandResult,
  ThreadWaits,
} from "@octant/contracts/thread-waits";

/** Reads and stops the pull requests a checkout thread waits on between turns. */
export interface ThreadWaitClient {
  readonly waits: (threadId: ThreadId) => Promise<ReadonlyArray<ThreadPullRequestWait>>;
  readonly stop: (threadId: ThreadId, wait: ThreadPullRequestWait) => Promise<boolean>;
}

/** Reads and acts on everything an idle folder or checkout thread waits on. */
export interface UnifiedThreadWaitsClient {
  readonly read: (mode: ThreadWakeupMode, threadId: string) => Promise<ThreadWaits>;
  readonly execute: (command: ThreadWaitCommand) => Promise<ThreadWaitCommandResult>;
}

// Only a thread that is open reads these schemas, so a window's first load never carries them.
const loadPullRequestContracts = () =>
  import("@octant/contracts/code-project-pull-request-switches");
const loadUnifiedContracts = () => import("@octant/contracts/thread-waits");
const loadWakeupContracts = () => import("@octant/contracts/thread-wakeups");
const loadCodeSessionContracts = () => import("@octant/contracts/code-sessions");
const loadWorkSessionContracts = () => import("@octant/contracts/work-sessions");

export function createThreadWaitClient(options: {
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly fetch?: typeof fetch;
}): ThreadWaitClient {
  const request = options.fetch ?? globalThis.fetch;
  const base = options.serverUrl.replace(/\/$/, "");
  const headers = { "x-octant-window-capability": options.windowCapability };
  async function json(path: string, init: RequestInit): Promise<unknown> {
    const response = await request(`${base}${path}`, {
      signal: AbortSignal.timeout(15_000),
      ...init,
    });
    if (!response.ok) throw new Error("What this thread waits on is unavailable.");
    return await response.json();
  }
  return {
    waits: async (threadId) => {
      const { ThreadPullRequestWaits } = await loadPullRequestContracts();
      const query = new URLSearchParams({ threadId: String(threadId) });
      const listed = decodeHostAnswer(ThreadPullRequestWaits)(
        await json(`${THREAD_PROTOCOL.waits}?${query}`, { headers, cache: "no-store" }),
      );
      if (String(listed.threadId) !== String(threadId)) {
        throw new Error("This computer returned what another thread waits on.");
      }
      return listed.waits;
    },
    stop: async (threadId, wait) => {
      const { StopThreadPullRequestWaitResult } = await loadPullRequestContracts();
      const answer = decodeHostAnswer(StopThreadPullRequestWaitResult)(
        await json(THREAD_PROTOCOL.stopWait, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: serializeThreadCommand({
            kind: THREAD_COMMAND.checkout.stopPullRequestWait,
            threadId,
            wait: wait.kind === "watch" ? "watch" : "auto-fix",
            target: wait.target,
            since: wait.since,
          }),
        }),
      );
      return answer.stopped;
    },
  };
}

export function createUnifiedThreadWaitsClient(options: {
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly fetch?: typeof fetch;
}): UnifiedThreadWaitsClient {
  const request = options.fetch ?? globalThis.fetch;
  const base = options.serverUrl.replace(/\/$/, "");
  const headers = { "x-octant-window-capability": options.windowCapability };
  const legacyPullRequests = createThreadWaitClient(options);

  async function call(path: string, init: RequestInit): Promise<Response> {
    return await request(`${base}${path}`, {
      signal: AbortSignal.timeout(15_000),
      ...init,
    });
  }

  async function readLegacy(mode: ThreadWakeupMode, threadId: string): Promise<ThreadWaits> {
    const [{ ThreadWakeupList }, liveContracts] = await Promise.all([
      loadWakeupContracts(),
      mode === THREAD_ROUTE.checkout ? loadCodeSessionContracts() : loadWorkSessionContracts(),
    ]);
    const tasksPath =
      mode === THREAD_ROUTE.checkout ? "/api/code-live-tasks" : "/api/work-live-tasks";
    const taskQuery = new URLSearchParams({ threadId });
    const wakeupQuery = new URLSearchParams({ mode, threadId });
    const [liveRes, wakeupRes, prRes] = await Promise.allSettled([
      call(`${tasksPath}?${taskQuery}`, { headers, cache: "no-store" }).then(async (res) => {
        if (!res.ok) return undefined;
        const raw: unknown = await res.json();
        return "CodeLiveTasks" in liveContracts
          ? decodeHostAnswer(liveContracts.CodeLiveTasks)(raw)
          : decodeHostAnswer(liveContracts.WorkLiveTasks)(raw);
      }),
      call(`/api/thread-wakeups?${wakeupQuery}`, { headers, cache: "no-store" }).then(async (res) =>
        res.ok ? decodeHostAnswer(ThreadWakeupList)(await res.json()).wakeups : [],
      ),
      mode === THREAD_ROUTE.checkout
        ? legacyPullRequests.waits(threadId as ThreadId)
        : Promise.resolve([]),
    ]);
    const live = liveRes.status === "fulfilled" ? liveRes.value : undefined;
    return {
      mode,
      threadId,
      turnRunning: live?.turnRunning ?? false,
      tasks: live?.turnRunning ? [] : (live?.tasks ?? []),
      pullRequests: prRes.status === "fulfilled" ? prRes.value : [],
      wakeups: wakeupRes.status === "fulfilled" ? wakeupRes.value : [],
      subagents: [],
    };
  }

  async function executeLegacy(command: ThreadWaitCommand): Promise<ThreadWaitCommandResult> {
    if (command.kind === "stop-pull-request-wait") {
      const { StopThreadPullRequestWaitResult } = await loadPullRequestContracts();
      const res = await call(THREAD_PROTOCOL.stopWait, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: serializeThreadCommand({
          kind: THREAD_COMMAND.checkout.stopPullRequestWait,
          threadId: command.threadId,
          wait: command.wait,
          target: command.target,
          since: command.since,
        }),
      });
      if (!res.ok) throw new Error("This computer could not stop this. Try again.");
      const answer = decodeHostAnswer(StopThreadPullRequestWaitResult)(await res.json());
      return { kind: "thread-wait-updated", changed: answer.stopped };
    }
    if (command.kind === "cancel-wakeup" || command.kind === "run-missed-wakeup") {
      const { ThreadWakeupCommandResult } = await loadWakeupContracts();
      const res = await call("/api/thread-wakeups/commands", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          kind:
            command.kind === "cancel-wakeup" ? "cancel-thread-wakeup" : "run-missed-thread-wakeup",
          wakeupId: command.wakeupId,
        }),
      });
      if (!res.ok) throw new Error("This computer could not change this wake-up. Try again.");
      const answer = decodeHostAnswer(ThreadWakeupCommandResult)(await res.json());
      return answer.kind === "thread-wakeup-refused"
        ? { kind: "thread-wait-refused", message: answer.message }
        : { kind: "thread-wait-updated", changed: true };
    }
    if (command.kind === "stop-live-tasks") {
      const path =
        command.mode === THREAD_ROUTE.checkout
          ? "/api/code-live-tasks/stop"
          : "/api/work-live-tasks/stop";
      const res = await call(path, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          kind:
            command.mode === THREAD_ROUTE.checkout
              ? "stop-code-live-tasks"
              : "stop-work-live-tasks",
          threadId: command.threadId,
        }),
      });
      if (!res.ok) throw new Error("This computer could not stop this. Try again.");
      return { kind: "thread-wait-updated", changed: true };
    }
    return { kind: "thread-wait-refused", message: "Update Octant on this computer to do that." };
  }

  return {
    read: async (mode, threadId) => {
      const query = new URLSearchParams({ mode, threadId });
      const res = await call(`/api/thread-waits?${query}`, { headers, cache: "no-store" });
      if (res.status === 404) return await readLegacy(mode, threadId);
      if (!res.ok) throw new Error("What this thread waits on is unavailable.");
      const { ThreadWaits } = await loadUnifiedContracts();
      const listed = decodeHostAnswer(ThreadWaits)(await res.json());
      if (listed.mode !== mode || listed.threadId !== threadId) {
        throw new Error("This computer returned what another thread waits on.");
      }
      return listed;
    },
    execute: async (command) => {
      const res = await call("/api/thread-waits/commands", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      if (res.status === 404) return await executeLegacy(command);
      if (!res.ok) throw new Error("This computer could not change what this thread waits on.");
      const { ThreadWaitCommandResult } = await loadUnifiedContracts();
      return decodeHostAnswer(ThreadWaitCommandResult)(await res.json());
    },
  };
}
