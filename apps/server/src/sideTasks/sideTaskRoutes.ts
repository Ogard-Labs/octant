import {
  decodeContinueSideTaskHere,
  decodeDismissSideTask,
  decodeSetSideTaskReporting,
  decodeSideTaskId,
  decodeStartSideTask,
  type AgentRunId,
  type ThreadRoute,
  type SideTask,
  type SideTaskChildState,
  type SideTaskResult,
} from "@octant/contracts";
import { authenticateRouteWindowId } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import {
  continueSideTaskHere,
  dismissSideTask,
  startSideTask,
  type SideTaskStartDependencies,
} from "./sideTaskStart";
import type { SideTaskAgentState } from "./sideTaskAgents";
import type { SideTaskReportStore } from "./sideTaskReportStore";
import type { SideTaskStore } from "./sideTaskStore";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const PREFIX = "/api/side-tasks/";

export type SideTaskChildStateReader = (child: {
  readonly mode: ThreadRoute;
  readonly threadId: string;
}) => Promise<SideTaskChildState | undefined>;

export interface SideTaskRouteDependencies extends SideTaskStartDependencies {
  readonly store: Pick<SideTaskStore, "read" | "find" | "startedChildOf" | "settle">;
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** Whether this window may read the thread and act on it; never a body field. */
  readonly authorizeThread: (input: {
    readonly threadId: string;
    readonly windowId: string;
  }) => boolean | Promise<boolean>;
  /**
   * What a started agent's run reads now. Absent on a host without agent
   * runs, and it answers nothing for a run the host no longer holds; the
   * receipt then says only that the agent was started.
   */
  readonly agentState?: (input: {
    readonly threadId: string;
    readonly runId: AgentRunId;
  }) => SideTaskAgentState | undefined;
  /**
   * Opens a reader of what started child threads are doing, in the sidebar
   * row vocabulary, as this window may read it. Only a start made while a
   * start created a thread has one. One reader serves one request, so
   * children of one mode answer from the same navigation read. A child that
   * cannot be read answers `undefined`: the receipt then says nothing rather
   * than guessing. Absent on a host that cannot read thread activity.
   */
  readonly childStates?: (windowId: string) => SideTaskChildStateReader;
  /**
   * The report journal a started child thread's reporting switch writes to.
   * Absent on a host without report-back, where the action refuses and reads
   * omit the field.
   */
  readonly reports?: Pick<SideTaskReportStore, "setReporting" | "reportingOn">;
  readonly now?: () => number;
}

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

/**
 * A refusal the card shows is a conflict with what the thread holds now, not
 * a denial of the window: the client reads a 401 or 403 as "this window may
 * not act here" and shows no card message, so the outside-content question
 * must not travel as one.
 */
const REFUSAL_STATUS = {
  "not-found": 404,
  "already-settled": 409,
  "target-unavailable": 409,
  "turn-running": 409,
  "outside-content": 409,
} as const satisfies Record<
  Extract<SideTaskResult, { readonly kind: "side-task-refused" }>["reason"],
  number
>;

function statusFor(result: SideTaskResult): number {
  return result.kind === "side-task-refused" ? REFUSAL_STATUS[result.reason] : 200;
}

/**
 * A thread's side-task offers: read them, start one as an agent of this
 * thread or continue it in this thread with an explicit confirmation, or
 * dismiss it. The thread the offer came from is what the window must be
 * allowed to act on, checked before anything is started or sent. Starting is
 * the one request by which a person starts an agent: one agent, from one open
 * offer of this thread, through the admission that thread's own agent meets.
 */
export function createSideTaskRouteHandler(dependencies: SideTaskRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return json({ error: "Side task requests must use loopback." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    let windowId: string;
    try {
      windowId = authenticateRouteWindowId({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return json({ error: "Side task request is unauthorized." }, 401, origin);
      }
      return json({ error: "Side task request is invalid." }, 400, origin);
    }
    const [threadId = "", action = ""] = url.pathname.slice(PREFIX.length).split("/");
    if (threadId.length === 0) return json({ error: "Thread id is required." }, 400, origin);
    if (!(await dependencies.authorizeThread({ threadId, windowId }))) {
      return json({ error: "Side task request is unauthorized." }, 403, origin);
    }
    if (request.method === "GET" && action === "") {
      const sideTasks = dependencies.store.read(threadId);
      const reports = dependencies.reports;
      const childState = dependencies.childStates?.(windowId);
      // What a start made is read now and rides on the task view: an agent's
      // run state and result delivery, or an older start's thread state and
      // reporting switch. None of it is journaled here, and each is simply
      // absent when the host cannot answer it.
      const tasks = await Promise.all(
        sideTasks.tasks.map(async (task): Promise<SideTask> => {
          if (task.status !== "started") return task;
          if (task.startedRunId !== undefined) {
            const agent = dependencies.agentState?.({ threadId, runId: task.startedRunId });
            if (agent === undefined) return task;
            return {
              ...task,
              agentStatus: agent.status,
              ...(agent.resultDelivery === undefined
                ? {}
                : { agentResultDelivery: agent.resultDelivery }),
            };
          }
          if (task.startedThreadId === undefined) return task;
          const state = await childState?.({
            mode: task.offer.mode,
            threadId: task.startedThreadId,
          });
          const reporting =
            reports === undefined
              ? undefined
              : reports.reportingOn(task.startedThreadId)
                ? ("on" as const)
                : ("stopped" as const);
          return {
            ...task,
            ...(state === undefined ? {} : { childState: state }),
            ...(reporting === undefined ? {} : { reporting }),
          };
        }),
      );
      return json({ sideTasks: { ...sideTasks, tasks } }, 200, origin);
    }
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Side task body must be valid JSON." }, 400, origin);
    }
    if (action === "start") {
      let command;
      try {
        command = decodeStartSideTask(body);
      } catch {
        return json(
          { error: "Starting a side task requires an explicit confirmation." },
          400,
          origin,
        );
      }
      const result = await startSideTask(dependencies, {
        threadId,
        windowId,
        sideTaskId: String(command.sideTaskId),
        context: command.context,
        allowOutsideContent: command.allowOutsideContent,
      });
      return json(result, statusFor(result), origin);
    }
    if (action === "continue") {
      let command;
      try {
        command = decodeContinueSideTaskHere(body);
      } catch {
        return json(
          { error: "Continuing a side task here requires an explicit confirmation." },
          400,
          origin,
        );
      }
      const result = await continueSideTaskHere(dependencies, {
        threadId,
        windowId,
        sideTaskId: String(command.sideTaskId),
      });
      return json(result, statusFor(result), origin);
    }
    if (action === "reporting") {
      let command;
      try {
        command = decodeSetSideTaskReporting(body);
      } catch {
        return json({ error: "Side task reporting change is invalid." }, 400, origin);
      }
      const result = setSideTaskReporting(dependencies, {
        threadId,
        sideTaskId: String(command.sideTaskId),
        on: command.on,
      });
      return json(result, statusFor(result), origin);
    }
    if (action === "dismiss") {
      let command;
      try {
        command = decodeDismissSideTask(body);
      } catch {
        return json({ error: "Side task dismissal is invalid." }, 400, origin);
      }
      const result = dismissSideTask(dependencies, {
        threadId,
        sideTaskId: String(command.sideTaskId),
      });
      return json(result, statusFor(result), origin);
    }
    return json({ error: "Unknown side task action." }, 404, origin);
  };
}

/**
 * The person stops or resumes the reports a started child thread owes this
 * thread. Only a start that created a thread has one to switch: an agent's
 * result comes back as an agent result, with no report to stop. Anything else
 * is the same refusal a dismissal of it would give.
 */
function setSideTaskReporting(
  dependencies: SideTaskRouteDependencies,
  input: { readonly threadId: string; readonly sideTaskId: string; readonly on: boolean },
): SideTaskResult {
  const refused = (
    reason: "not-found" | "already-settled" | "target-unavailable",
  ): SideTaskResult => ({
    kind: "side-task-refused",
    sideTaskId: input.sideTaskId,
    reason,
    message:
      reason === "not-found"
        ? "That side task is no longer offered on this thread."
        : reason === "already-settled"
          ? "That side task was already started, continued here, or dismissed."
          : "That side task cannot report back here.",
  });
  const reports = dependencies.reports;
  if (reports === undefined) return refused("target-unavailable");
  const child = dependencies.store.startedChildOf(input.threadId, input.sideTaskId);
  if (child === undefined) {
    return refused(
      dependencies.store.find(input.threadId, input.sideTaskId) === undefined
        ? "not-found"
        : "already-settled",
    );
  }
  if (reports.setReporting(child, input.on) === "purged") return refused("target-unavailable");
  return {
    kind: "side-task-reporting",
    sideTaskId: decodeSideTaskId(input.sideTaskId),
    reporting: input.on ? "on" : "stopped",
  };
}
