import {
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_PROTOCOL,
} from "@octant/contracts/thread-protocol";
import { decodeHostAnswer, type ThreadWakeupMode } from "@octant/contracts";
import {
  ThreadPullRequestWaits,
  StopThreadPullRequestWaitResult,
} from "@octant/contracts/code-project-pull-request-switches";
import {
  ThreadWaitCommandResult,
  ThreadWaits,
  type ThreadWaitCommand,
} from "@octant/contracts/thread-waits";
import { ThreadWakeupCommandResult, ThreadWakeupList } from "@octant/contracts/thread-wakeups";
import type { MobileRemoteTransport } from "./mobileInboxClient";

export type { ThreadWaitCommand, ThreadWaitCommandResult, ThreadWaits };

/**
 * Reads the waits of an idle thread with a folder or checkout, including PR watches /
 * auto-fix / babysit, scheduled or missed wake-ups (including `pull-request-merged`),
 * background live tasks, and working subagents. Uses separate pull request
 * and wake-up endpoints on hosts that predate `/api/thread-waits`.
 */
export async function readMobileThreadWaits(input: {
  readonly transport: MobileRemoteTransport;
  readonly mode: ThreadWakeupMode;
  readonly threadId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<ThreadWaits | undefined> {
  const query = `?mode=${encodeURIComponent(input.mode)}&threadId=${encodeURIComponent(input.threadId)}`;
  try {
    const response = await input.transport.authenticatedFetch({
      method: "GET",
      path: "/api/thread-waits",
      query,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (response.status === 404) {
      return await readLegacyWaits(input);
    }
    if (!response.ok) return undefined;
    const decoded = decodeHostAnswer(ThreadWaits)(await response.json());
    if (decoded.mode !== input.mode || decoded.threadId !== input.threadId) {
      return undefined;
    }
    return decoded;
  } catch {
    return undefined;
  }
}

async function readLegacyWaits(input: {
  readonly transport: MobileRemoteTransport;
  readonly mode: ThreadWakeupMode;
  readonly threadId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<ThreadWaits | undefined> {
  const signalOpt = input.signal === undefined ? {} : { signal: input.signal };
  const [wakeupsRes, prRes] = await Promise.allSettled([
    input.transport.authenticatedFetch({
      method: "GET",
      path: "/api/thread-wakeups",
      query: `?mode=${encodeURIComponent(input.mode)}&threadId=${encodeURIComponent(input.threadId)}`,
      ...signalOpt,
    }),
    input.mode === THREAD_ROUTE.checkout
      ? input.transport.authenticatedFetch({
          method: "GET",
          path: THREAD_PROTOCOL.waits,
          query: `?threadId=${encodeURIComponent(input.threadId)}`,
          ...signalOpt,
        })
      : Promise.resolve(undefined),
  ]);
  const wakeups =
    wakeupsRes.status === "fulfilled" && wakeupsRes.value.ok
      ? decodeHostAnswer(ThreadWakeupList)(await wakeupsRes.value.json()).wakeups
      : [];
  const pullRequests =
    prRes.status === "fulfilled" && prRes.value !== undefined && prRes.value.ok
      ? (() => {
          const parsed = prRes.value.json();
          return parsed.then((raw) => {
            const listed = decodeHostAnswer(ThreadPullRequestWaits)(raw);
            return String(listed.threadId) === input.threadId ? listed.waits : [];
          });
        })()
      : [];
  return {
    mode: input.mode,
    threadId: input.threadId,
    turnRunning: false,
    tasks: [],
    pullRequests: await pullRequests,
    wakeups,
    subagents: [],
  };
}

/**
 * Stops or acts on one wait (PR watch, auto-fix, wake-up, or live task) via
 * `POST /api/thread-waits/commands`, falling back to legacy endpoints on 404.
 */
export async function executeMobileThreadWaitCommand(
  transport: MobileRemoteTransport,
  command: ThreadWaitCommand,
): Promise<ThreadWaitCommandResult> {
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/thread-waits/commands",
      contentType: "application/json",
      body: JSON.stringify(command),
    });
    if (response.status === 404) {
      return await executeLegacyWaitCommand(transport, command);
    }
    if (response.status === 401 || response.status === 403) {
      return {
        kind: "thread-wait-refused",
        message: "This phone cannot change what this thread waits on.",
      };
    }
    if (!response.ok) {
      return {
        kind: "thread-wait-refused",
        message: "This computer could not change what this thread waits on.",
      };
    }
    return decodeHostAnswer(ThreadWaitCommandResult)(await response.json());
  } catch {
    return {
      kind: "thread-wait-refused",
      message: "This computer could not be reached.",
    };
  }
}

async function executeLegacyWaitCommand(
  transport: MobileRemoteTransport,
  command: ThreadWaitCommand,
): Promise<ThreadWaitCommandResult> {
  if (command.kind === "stop-pull-request-wait") {
    const res = await transport.authenticatedFetch({
      method: "POST",
      path: THREAD_PROTOCOL.stopWait,
      contentType: "application/json",
      body: serializeThreadCommand({
        kind: THREAD_COMMAND.checkout.stopPullRequestWait,
        threadId: command.threadId,
        wait: command.wait,
        target: command.target,
        since: command.since,
      }),
    });
    if (!res.ok) {
      return { kind: "thread-wait-refused", message: "Could not stop this pull request wait." };
    }
    const answer = decodeHostAnswer(StopThreadPullRequestWaitResult)(await res.json());
    return { kind: "thread-wait-updated", changed: answer.stopped };
  }
  if (command.kind === "cancel-wakeup" || command.kind === "run-missed-wakeup") {
    const res = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/thread-wakeups/commands",
      contentType: "application/json",
      body: JSON.stringify({
        kind:
          command.kind === "cancel-wakeup" ? "cancel-thread-wakeup" : "run-missed-thread-wakeup",
        wakeupId: command.wakeupId,
      }),
    });
    if (!res.ok) {
      return { kind: "thread-wait-refused", message: "Could not change this wake-up." };
    }
    const answer = decodeHostAnswer(ThreadWakeupCommandResult)(await res.json());
    return answer.kind === "thread-wakeup-refused"
      ? { kind: "thread-wait-refused", message: answer.message }
      : { kind: "thread-wait-updated", changed: true };
  }
  return { kind: "thread-wait-refused", message: "Update Octant on this computer to do that." };
}
