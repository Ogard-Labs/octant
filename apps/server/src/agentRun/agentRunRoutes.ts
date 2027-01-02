import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ConversationInputManifest } from "@octant/contracts/conversation-inputs";
import { Effect } from "effect";
import { observedChildren } from "./agentObservedChildren";
import type { LiveTurnConnection } from "../liveTurn/liveTurnRegistry";
import {
  decodeAgentRunResultsResponse,
  decodeAgentRunReviewResponse,
  decodeAgentObservedChildStopRequest,
  decodeAgentObservedChildBackgroundRequest,
  decodeAgentObservedChildMessageRequest,
  type AgentObservedChildBackgroundRequest,
  type AgentObservedChildBackgroundResponse,
  type AgentObservedChildMessageRequest,
  type AgentObservedChildMessageResponse,
  type AgentObservedChild,
  type AgentObservedChildStopRequest,
  type AgentObservedChildStopResponse,
} from "@octant/contracts";
import {
  decodeAgentRunCenterQuery,
  decodeAgentRunId,
  decodeAgentRunCanvasSnapshotRequest,
  decodeAgentRunCanvasSnapshotResult,
  decodeAgentRunParentThreadId,
  decodeAgentRunResumeRequest,
  decodeAgentRunRetryRequest,
  decodeAgentRunSteerRequest,
  decodeAgentRunConversationStreamFrame,
  decodeThreadId,
  type ThreadId,
  MAX_AGENT_RUN_CONVERSATION_NDJSON_LINE_BYTES,
  MAX_AGENT_RUN_CENTER_QUERY_LIMIT,
  MAX_AGENT_RUN_COORDINATOR_GRAPH_RUNS,
  type AgentRunConversationResponse,
  type AgentRunAuthority,
  type AgentRunCommandResult,
  type AgentRunCoordinatorGraph,
  type AgentRunGraphFact,
  type AgentRunConversationStreamFrame,
  type AgentRun,
  type AgentRunCanvasSnapshotResult,
  type CanvasBlock,
  type AgentRunCenterSummary,
  type AgentRunId,
  type AgentRunParentThreadId,
  type AggregateVersion,
  type ThreadRoute,
  type ProjectId,
  type ProviderInstanceId,
} from "@octant/contracts";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeProviderInstanceId } from "@octant/contracts/providers";
import {
  assertAgentRunResumeAllowed,
  assertAgentRunRetryAllowed,
  assertAgentRunSteerAllowed,
  AgentRunPolicyRejected,
} from "@octant/domain/agent-run-control-policy";
import { resolveAgentRunConversationDisclosure } from "@octant/domain/agent-run-conversation-policy";
import {
  AGENT_RUN_CAPACITY_WAITING_REASON,
  AGENT_RUN_DEPENDENCY_WAITING_REASON,
  agentRunForestCanvasTitle,
  agentRunHelperCeiling,
  buildAgentRunForest,
  buildAgentRunForestCanvasBlocks,
  effectiveAgentRunExecutionTarget,
} from "@octant/domain";
import { principalAnswererKind } from "../clientPrincipal";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import {
  agentRunReviewerUnavailable,
  isAgentRunTargetEligible,
  REVIEWER_UNAVAILABLE_MESSAGE,
  type AgentsToolTarget,
} from "./agentRunDelegation";
import type { AgentRunControlParentFacts } from "./agentRunControlService";
import type { AgentRunControlAdmissionDependencies } from "./agentRunControlAdmission";
import type { AgentRunOrchestrationService } from "./agentRunOrchestrationService";
import type { AgentRunPersistenceService } from "./agentRunPersistenceService";
import { latestAgentRunStep, type AgentRunLatestStep } from "./agentRunLatestStep";
import type { AgentRunLiveConversationStore } from "./agentRunLiveConversationStore";
import type { AgentRunParentSummaryEntry } from "./agentRunProjection";
import {
  clampCenterLimit,
  paginateCenterCandidates,
  workspaceKindForRun,
  type AgentRunCenterCandidate,
} from "./agentRunProjection";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";

export interface AgentRunRouteDependencies {
  readonly readObservations?: (input: {
    readonly parentThreadId: AgentRunParentThreadId;
    readonly windowId: string;
  }) => {
    readonly observations: ReadonlyArray<AgentObservedChild>;
    readonly observationsTruncated: boolean;
  };
  /** The connection of the thread's running turn, which stops one observed child. */
  readonly liveTurnConnection?: (threadId: string) => LiveTurnConnection | undefined;

  /**
   * The targets a helper may run on under this parent, judged at
   * `executionPolicy` when given (never above the parent's live level).
   */
  readonly listTargets: (
    parent: AgentRunControlParentFacts,
    executionPolicy?: AgentRunAuthority["executionPolicy"],
  ) => ReadonlyArray<AgentsToolTarget>;
  readonly onExecutionAccepted?: AgentRunControlAdmissionDependencies["onExecutionAccepted"];
  /** What the person or device behind this window holds of a coordinator's scope. */
  readonly scopeOriginOfWindow?: (windowId: string) => CoordinatorScopeOrigin | undefined;
  /** Returns the update-drain refusal while this host is draining; absent admits. */
  readonly drainRefusal?: () => string | undefined;
  /** Whether Shield would review a helper of this parent on its runtime now. */
  readonly shieldReviewsHelper?: (
    parentThreadId: AgentRunParentThreadId,
    target: ReturnType<typeof effectiveAgentRunExecutionTarget>,
  ) => boolean;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly persistence: AgentRunPersistenceService;
  readonly liveConversations: AgentRunLiveConversationStore;
  readonly readInputManifest?: (run: AgentRun) => ConversationInputManifest | undefined;
  readonly orchestration: AgentRunOrchestrationService;
  /**
   * Resolves the actual parent thread/window authority a retried or resumed
   * child runs under; client body fields are never authority.
   */
  readonly authorizeCreation: (input: {
    readonly parentThreadId: AgentRunParentThreadId;
    readonly windowId: string;
  }) => AgentRunControlParentFacts | undefined;
  readonly authorizeCancellation: (input: {
    readonly run: AgentRun;
    readonly windowId: string;
  }) => boolean;
  /**
   * Whether a run belongs to a thread the host's own person has, whichever
   * threads a window shows. It answers the `host` scope of the center list,
   * once the route knows that person asks, and nothing else: results, reviews,
   * steering and stopping keep the checks around it.
   */
  readonly hostPersonReachesRun: (run: AgentRun) => boolean;
  /**
   * Resolve and authorize a parent thread for the authenticated window.
   *
   * A window capability proves the caller is a live renderer of this host; it
   * says nothing about which parent thread's runs that renderer may read. The
   * parent summary carries each completed child's full reply, so without this
   * any renderer that knows or guesses a parent id could read another thread's
   * child answers, and acknowledge could mutate runs the window never owned.
   * Required rather than optional: a host that cannot authorize must not serve
   * AgentRun reads at all.
   */
  readonly authorizeParentThread: (input: {
    readonly parentThreadId: AgentRunParentThreadId;
    readonly windowId: string;
  }) => boolean | Promise<boolean>;
  /** Why a finished run's result has not reached its parent thread, once a retry met the same refusal. */
  readonly resultHeldBecause?: (run: AgentRun) => string | undefined;
  /**
   * The workers a coordinator thread started, or `undefined` when the thread
   * does not read as a coordinator. Absent on a host without coordinators,
   * which then serves no coordinator graph.
   */
  readonly coordinatorWorkers?: (coordinatorThreadId: string) =>
    | {
        readonly workers: ReadonlyArray<ThreadId>;
        readonly truncated: boolean;
      }
    | undefined;
  /**
   * Whether the window may read this worker of the coordinator it holds. A
   * worker can stand in another Project than its coordinator, so holding the
   * coordinator does not answer it.
   */
  readonly coordinatorWorkerReadable?: (input: {
    readonly coordinatorThreadId: string;
    readonly workerThreadId: string;
    readonly windowId: string;
  }) => boolean;
  /**
   * Resolves display facts for one center row after authorization. Parent
   * titles come from this host's thread stores; child thread ids are derived
   * for Code children without inventing filesystem paths.
   */
  readonly resolveCenterContext: (input: {
    readonly parentThreadId: AgentRunParentThreadId;
    readonly mode: ThreadRoute;
    readonly requestId: AgentRun["requestId"];
    readonly workspaceReceipt: AgentRun["workspaceReceipt"];
  }) => {
    readonly parentThreadTitle: string;
    readonly childThreadId?: ThreadId;
  };
  /**
   * Persist the parent thread's AgentRun forest as a Canvas document. Absent
   * means this host cannot snapshot graphs, so the route fails closed.
   */
  readonly snapshotCanvas?: (input: {
    readonly parentThreadId: AgentRunParentThreadId;
    readonly mode: ThreadRoute;
    readonly title: string;
    readonly blocks: ReadonlyArray<CanvasBlock>;
  }) => AgentRunCanvasSnapshotResult | Promise<AgentRunCanvasSnapshotResult>;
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

function failure(message: string, status: number, origin: string | null): Response {
  return json({ error: message }, status, origin);
}

/**
 * Authenticated AgentRun query/command routes for the shared renderer.
 * Authority and lifecycle remain server-owned; the client reads summaries and
 * controls runs that already exist (acknowledge, cancel, steer, retry, resume)
 * with expected versions. Nothing here starts a subagent, and no route
 * creates a run in general. The thread's own agent starts one through
 * `octant_agents`, so the child's result returns to the agent that asked for
 * it. A person starts one only from an open side-task offer of the thread, on
 * the side-task route: one click, one agent, whose result returns to the
 * agent that wrote the offer.
 */
export function createAgentRunRouteHandler(dependencies: AgentRunRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/agent-runs")) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return failure("AgentRun API requests must use loopback.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    let authenticatedWindowId: string;
    let askedByHostPerson: boolean;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
      authenticatedWindowId = String(context.scopeId);
      askedByHostPerson = principalAnswererKind(context.principal) === "host-person";
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failure("AgentRun request is unauthorized.", 401, origin);
      }
      return failure("AgentRun request is invalid.", 400, origin);
    }

    if (request.method === "GET" && url.pathname === "/api/agent-runs/center") {
      return handleCenter(dependencies, authenticatedWindowId, askedByHostPerson, url, origin);
    }

    if (request.method === "POST" && url.pathname === "/api/agent-runs/canvas-snapshot") {
      return handleCanvasSnapshot(dependencies, authenticatedWindowId, request, origin);
    }

    if (request.method === "GET" && url.pathname === "/api/agent-runs/parent-summary") {
      let parentThreadId: AgentRunParentThreadId;
      try {
        parentThreadId = decodeAgentRunParentThreadId(url.searchParams.get("parentThreadId") ?? "");
      } catch {
        return failure("parentThreadId is invalid.", 400, origin);
      }
      if (
        !(await dependencies.authorizeParentThread({
          parentThreadId,
          windowId: authenticatedWindowId,
        }))
      ) {
        return failure("AgentRun parent summary is not authorized for this thread.", 403, origin);
      }
      const entries = dependencies.persistence.parentSummary(parentThreadId, (run) =>
        dependencies.authorizeCancellation({ run, windowId: authenticatedWindowId }),
      );
      const root = dependencies.readObservations?.({
        parentThreadId,
        windowId: authenticatedWindowId,
      });
      const observations = [...(root?.observations ?? [])];
      let observationsTruncated = root?.observationsTruncated ?? false;
      const latestSteps = new Map<AgentRunId, AgentRunLatestStep>();
      const startsWithoutPerson = dependencies.orchestration.waitsOnItsOwn();
      for (const entry of entries) {
        const run = dependencies.persistence.getById(entry.runId);
        if (run === undefined) continue;
        const conversation = dependencies.liveConversations.read({ runId: run.id });
        // Only a run at work has a current step, and a provider-native run's
        // live transcript is never disclosed, so neither are its steps.
        if (
          run.lifecycleStatus === "running" &&
          run.executionKind !== "provider-native" &&
          conversation?.status === "live"
        ) {
          const step = latestAgentRunStep(conversation.entries);
          if (step !== undefined) latestSteps.set(run.id, step);
        }
        const nested = observedChildren({
          parentThreadId,
          mode: run.routingReceipt.mode,
          parentRunId: run.id,
          events:
            conversation?.entries.flatMap((item) =>
              item.childActivity === undefined ? [] : [item.childActivity],
            ) ?? [],
          truncated: conversation?.truncated ?? false,
        });
        observations.push(...nested.observations);
        observationsTruncated ||= nested.observationsTruncated;
      }
      return json(
        {
          parentThreadId,
          entries: serializeEntries(entries).map((entry) => {
            const results = dependencies.persistence.resultPackets(entry.runId);
            const run = dependencies.persistence.getById(entry.runId);
            const latestStep = latestSteps.get(entry.runId);
            const heldBecause =
              run === undefined ? undefined : dependencies.resultHeldBecause?.(run);
            return {
              ...entry,
              ...(latestStep === undefined ? {} : { latestStep }),
              resultPackets: results.packets,
              resultsTruncated: results.truncated,
              // The host's own verdict that the run has not started: it waits
              // for another run, for room under the subagent limit, or for a
              // provider slot. Its tab takes no message until it runs, since a
              // Resume there only releases the hold. The provider-slot wait is
              // read from the host's record, never from the reason text.
              ...(run === undefined
                ? {}
                : waitFacts(run, dependencies.orchestration, startsWithoutPerson)),
              ...(heldBecause === undefined ? {} : { resultHeldBecause: heldBecause }),
            };
          }),
          observations: observations.slice(0, 64),
          observationsTruncated: observationsTruncated || observations.length > 64,
        },
        200,
        origin,
      );
    }

    if (request.method === "POST" && url.pathname === "/api/agent-runs/observed/stop") {
      return handleObservedStop(dependencies, authenticatedWindowId, request, origin);
    }

    if (request.method === "POST" && url.pathname === "/api/agent-runs/observed/background") {
      return handleObservedBackground(dependencies, authenticatedWindowId, request, origin);
    }

    if (request.method === "POST" && url.pathname === "/api/agent-runs/observed/message") {
      return handleObservedMessage(dependencies, authenticatedWindowId, request, origin);
    }

    if (request.method === "GET" && url.pathname === "/api/agent-runs/coordinator-graph") {
      let coordinatorThreadId: AgentRunParentThreadId;
      try {
        coordinatorThreadId = decodeAgentRunParentThreadId(
          url.searchParams.get("coordinatorThreadId") ?? "",
        );
      } catch {
        return failure("coordinatorThreadId is invalid.", 400, origin);
      }
      // The window must hold the coordinator itself, by the rule every other
      // read of a thread's runs takes, and the thread must still read as a
      // coordinator. Both refusals say the same thing, so a window learns
      // nothing about a thread it does not hold.
      const refusal = "The coordinator graph is not authorized for this thread.";
      if (
        !(await dependencies.authorizeParentThread({
          parentThreadId: coordinatorThreadId,
          windowId: authenticatedWindowId,
        }))
      ) {
        return failure(refusal, 403, origin);
      }
      const roster = dependencies.coordinatorWorkers?.(String(coordinatorThreadId));
      if (roster === undefined) return failure(refusal, 403, origin);
      const graph: AgentRunCoordinatorGraph = {
        coordinatorThreadId: decodeThreadId(String(coordinatorThreadId)),
        workers: roster.workers.flatMap((threadId) => {
          if (
            dependencies.coordinatorWorkerReadable?.({
              coordinatorThreadId: String(coordinatorThreadId),
              workerThreadId: String(threadId),
              windowId: authenticatedWindowId,
            }) === false
          ) {
            return [];
          }
          const runs = dependencies.persistence
            .parentRunFacts(decodeAgentRunParentThreadId(String(threadId)))
            .toSorted((left, right) =>
              left.createdAt === right.createdAt
                ? String(left.runId).localeCompare(String(right.runId))
                : left.createdAt < right.createdAt
                  ? -1
                  : 1,
            );
          if (runs.length === 0) return [];
          const kept = runs.slice(-MAX_AGENT_RUN_COORDINATOR_GRAPH_RUNS);
          const listed = new Set(kept.map((run) => String(run.runId)));
          return [
            {
              threadId,
              runs: kept.map((run) => graphFact(run, listed)),
              runsTruncated: kept.length < runs.length,
            },
          ];
        }),
        workersTruncated: roster.truncated,
      };
      return json(graph, 200, origin);
    }

    if (request.method === "GET" && url.pathname === "/api/agent-runs/review") {
      let runId: AgentRunId;
      const generation = Number(url.searchParams.get("generation"));
      try {
        runId = decodeAgentRunId(url.searchParams.get("runId") ?? "");
        if (!Number.isSafeInteger(generation) || generation < 1)
          throw new Error("Invalid generation");
      } catch {
        return failure("AgentRun review identity is invalid.", 400, origin);
      }
      const run = dependencies.persistence.getById(runId);
      if (
        run === undefined ||
        !(await dependencies.authorizeParentThread({
          parentThreadId: run.parentThreadId,
          windowId: authenticatedWindowId,
        })) ||
        !dependencies.authorizeCancellation({ run, windowId: authenticatedWindowId })
      ) {
        return failure("AgentRun review is not authorized for this run.", 403, origin);
      }
      const snapshot = dependencies.persistence.reviewSnapshot(runId, generation);
      return json(
        decodeAgentRunReviewResponse({
          runId,
          parentThreadId: run.parentThreadId,
          generation,
          ...(snapshot === undefined
            ? { status: "unavailable" }
            : { status: "available", snapshot }),
        }),
        200,
        origin,
      );
    }

    if (request.method === "GET" && url.pathname === "/api/agent-runs/results") {
      let runId: AgentRunId;
      try {
        runId = decodeAgentRunId(url.searchParams.get("runId") ?? "");
      } catch {
        return failure("AgentRun result runId is invalid.", 400, origin);
      }
      const run = dependencies.persistence.getById(runId);
      if (
        run === undefined ||
        !dependencies.authorizeCancellation({ run, windowId: authenticatedWindowId }) ||
        !(await dependencies.authorizeParentThread({
          parentThreadId: run.parentThreadId,
          windowId: authenticatedWindowId,
        }))
      ) {
        return failure("AgentRun results are not authorized for this run.", 403, origin);
      }
      return json(
        decodeAgentRunResultsResponse(dependencies.persistence.resultPackets(runId)),
        200,
        origin,
      );
    }

    if (request.method === "GET" && url.pathname === "/api/agent-runs/conversation") {
      return handleConversation(dependencies, authenticatedWindowId, url, origin);
    }

    if (request.method === "GET" && url.pathname === "/api/agent-runs/conversation/stream") {
      return handleConversationStream(
        dependencies,
        authenticatedWindowId,
        url,
        origin,
        request.signal,
      );
    }

    if (request.method === "POST" && url.pathname === "/api/agent-runs/acknowledge") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return failure("AgentRun acknowledge body is invalid.", 400, origin);
      }
      if (!isRecord(body)) return failure("AgentRun acknowledge body is invalid.", 400, origin);
      let runId: AgentRunId;
      let expectedVersion: number;
      try {
        runId = decodeAgentRunId(body.runId);
        expectedVersion = Number(body.expectedVersion);
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
          throw new Error("bad version");
        }
      } catch {
        return failure("AgentRun acknowledge fields are invalid.", 400, origin);
      }
      // Authorization derives from the run's own recorded parent thread, never
      // from anything the client claims. An unknown run is refused with the
      // same response, so run ids cannot be probed for existence.
      const acknowledgedRun = dependencies.persistence.getById(runId);
      if (
        acknowledgedRun === undefined ||
        !(await dependencies.authorizeParentThread({
          parentThreadId: acknowledgedRun.parentThreadId,
          windowId: authenticatedWindowId,
        }))
      ) {
        return failure("AgentRun acknowledgement is not authorized for this run.", 403, origin);
      }
      const result = dependencies.persistence.applyCommand({
        kind: "acknowledge-agent-run-result",
        runId,
        expectedVersion: expectedVersion as never,
      });
      return json(result, result.kind === "run-updated" ? 200 : 409, origin);
    }

    if (request.method === "POST" && url.pathname === "/api/agent-runs/cancel") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return failure("AgentRun cancel body is invalid.", 400, origin);
      }
      if (!isRecord(body)) return failure("AgentRun cancel body is invalid.", 400, origin);
      let runId: AgentRunId;
      try {
        runId = decodeAgentRunId(body.runId);
      } catch {
        return failure("AgentRun cancel runId is invalid.", 400, origin);
      }
      const scope = body.scope;
      if (scope !== "self" && scope !== "subtree" && scope !== "hierarchy") {
        return failure("AgentRun cancel scope is invalid.", 400, origin);
      }
      const targets = dependencies.orchestration.cancellationTargets({ runId, scope });
      if (
        targets.length === 0 ||
        targets.some(
          (run) => !dependencies.authorizeCancellation({ run, windowId: authenticatedWindowId }),
        )
      ) {
        return failure("AgentRun cancellation is unauthorized.", 403, origin);
      }
      const results = await dependencies.orchestration.cancelLeafFirst({ runId, scope });
      const status = results.some((result) => result.kind === "run-command-failed") ? 409 : 200;
      return json({ results }, status, origin);
    }

    if (request.method === "POST" && url.pathname === "/api/agent-runs/usage-resume") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return failure("AgentRun usage-resume body is invalid.", 400, origin);
      }
      if (!isRecord(body)) return failure("AgentRun usage-resume body is invalid.", 400, origin);
      const action = body.action;
      if (action !== "schedule" && action !== "cancel") {
        return failure("AgentRun usage-resume action is invalid.", 400, origin);
      }
      let runId: AgentRunId;
      let expectedVersion: number;
      try {
        runId = decodeAgentRunId(body.runId);
        expectedVersion = Number(body.expectedVersion);
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
          throw new Error("bad version");
        }
      } catch {
        return failure("AgentRun usage-resume fields are invalid.", 400, origin);
      }
      // The opt-in derives only from facts the run journaled; the body names
      // the run and the intended action, never the reset or provider claims.
      const run = dependencies.persistence.getById(runId);
      if (
        run === undefined ||
        !(await dependencies.authorizeParentThread({
          parentThreadId: run.parentThreadId,
          windowId: authenticatedWindowId,
        }))
      ) {
        return failure("AgentRun usage-resume is not authorized for this run.", 403, origin);
      }
      const result = dependencies.persistence.applyCommand({
        kind:
          action === "schedule"
            ? "schedule-agent-run-usage-resume"
            : "cancel-agent-run-usage-resume",
        runId,
        expectedVersion: expectedVersion as never,
      });
      return json(result, result.kind === "run-updated" ? 200 : 409, origin);
    }

    if (request.method === "POST" && url.pathname === "/api/agent-runs/steer") {
      return mutateLiveRun(request, origin, authenticatedWindowId, dependencies, "steer");
    }
    if (request.method === "POST" && url.pathname === "/api/agent-runs/retry") {
      return mutateLiveRun(request, origin, authenticatedWindowId, dependencies, "retry");
    }
    if (request.method === "POST" && url.pathname === "/api/agent-runs/resume") {
      return mutateLiveRun(request, origin, authenticatedWindowId, dependencies, "resume");
    }

    return failure("AgentRun route not found.", 404, origin);
  };
}

async function handleConversation(
  dependencies: AgentRunRouteDependencies,
  windowId: string,
  url: URL,
  origin: string | null,
): Promise<Response> {
  if (
    ![...url.searchParams.keys()].every((key) => key === "runId" || key === "afterSequence") ||
    !url.searchParams.has("runId")
  ) {
    return failure("AgentRun conversation query is invalid.", 400, origin);
  }
  let runId: AgentRunId;
  try {
    runId = decodeAgentRunId(url.searchParams.get("runId") ?? "");
  } catch {
    return failure("AgentRun conversation runId is invalid.", 400, origin);
  }
  const afterRaw = url.searchParams.get("afterSequence");
  let afterSequence: number | undefined;
  if (afterRaw !== null) {
    const parsed = Number(afterRaw);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      return failure("AgentRun conversation cursor is invalid.", 400, origin);
    }
    afterSequence = parsed;
  }
  const run = dependencies.persistence.getById(runId);
  if (
    run === undefined ||
    !dependencies.authorizeCancellation({ run, windowId }) ||
    !(await dependencies.authorizeParentThread({
      parentThreadId: run.parentThreadId,
      windowId,
    }))
  ) {
    return failure("AgentRun conversation is not authorized for this run.", 403, origin);
  }

  const live = dependencies.liveConversations.read({
    runId,
    ...(afterSequence === undefined ? {} : { afterSequence }),
  });
  return json(
    {
      ...conversationIdentity(run, dependencies),
      ...agentRunConversationDisclosure(dependencies, run, {
        surface: "snapshot",
        ...(afterSequence === undefined ? {} : { afterSequence }),
        ...(live === undefined ? {} : { live }),
      }),
    } satisfies AgentRunConversationResponse,
    200,
    origin,
  );
}

async function handleConversationStream(
  dependencies: AgentRunRouteDependencies,
  windowId: string,
  url: URL,
  origin: string | null,
  signal: AbortSignal,
): Promise<Response> {
  if (
    ![...url.searchParams.keys()].every((key) => key === "runId" || key === "afterSequence") ||
    !url.searchParams.has("runId")
  ) {
    return failure("AgentRun conversation stream query is invalid.", 400, origin);
  }
  let runId: AgentRunId;
  try {
    runId = decodeAgentRunId(url.searchParams.get("runId") ?? "");
  } catch {
    return failure("AgentRun conversation stream runId is invalid.", 400, origin);
  }
  const afterRaw = url.searchParams.get("afterSequence");
  let afterSequence = 0;
  if (afterRaw !== null) {
    const parsed = Number(afterRaw);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      return failure("AgentRun conversation stream cursor is invalid.", 400, origin);
    }
    afterSequence = parsed;
  }
  const run = dependencies.persistence.getById(runId);
  if (
    run === undefined ||
    !dependencies.authorizeCancellation({ run, windowId }) ||
    !(await dependencies.authorizeParentThread({
      parentThreadId: run.parentThreadId,
      windowId,
    }))
  ) {
    return failure("AgentRun conversation stream is not authorized for this run.", 403, origin);
  }

  const frames = conversationStreamFrames(dependencies, run, afterSequence, signal, windowId);
  return conversationStreamResponse(frames, signal, origin);
}

async function* conversationStreamFrames(
  dependencies: AgentRunRouteDependencies,
  run: AgentRun,
  afterSequence: number,
  signal: AbortSignal,
  windowId: string,
): AsyncGenerator<AgentRunConversationStreamFrame> {
  const nativeLivePermitted = run.executionKind !== "provider-native";
  if (nativeLivePermitted) {
    const liveSnapshot = dependencies.liveConversations.read({
      runId: run.id,
      afterSequence,
    });
    if (liveSnapshot !== undefined) {
      let first = true;
      for await (const snapshot of dependencies.liveConversations.subscribe({
        runId: run.id,
        afterSequence,
        signal,
      })) {
        const latestRun = dependencies.persistence.getById(run.id);
        if (
          latestRun === undefined ||
          !dependencies.authorizeCancellation({ run: latestRun, windowId }) ||
          !(await dependencies.authorizeParentThread({
            parentThreadId: latestRun.parentThreadId,
            windowId,
          }))
        )
          return;
        const lastSequence = snapshot.entries.at(-1)?.sequence;
        yield {
          kind: first ? "snapshot" : "delta",
          ...conversationIdentity(latestRun, dependencies),
          ...snapshot,
          ...(lastSequence === undefined ? {} : { nextCursor: String(lastSequence) }),
        };
        first = false;
      }
      return;
    }
  }

  const latestRun = dependencies.persistence.getById(run.id) ?? run;
  const disclosure = agentRunConversationDisclosure(dependencies, latestRun, {
    surface: "stream",
    afterSequence,
    live: dependencies.liveConversations.read({ runId: latestRun.id, afterSequence }),
  });
  const lastSequence = disclosure.entries.at(-1)?.sequence;
  yield {
    kind: "snapshot",
    ...conversationIdentity(latestRun, dependencies),
    ...disclosure,
    ...(lastSequence === undefined ? {} : { nextCursor: String(lastSequence) }),
  };
}

function conversationIdentity(
  run: AgentRun,
  dependencies: AgentRunRouteDependencies,
): Omit<
  AgentRunConversationResponse,
  "status" | "entries" | "truncated" | "nextCursor" | "staleReason"
> {
  const inputManifest = dependencies.readInputManifest?.(run);
  return {
    ...(inputManifest === undefined ? {} : { inputManifest }),
    runId: run.id,
    parentThreadId: run.parentThreadId,
    executionKind: run.executionKind,
    modelId: effectiveAgentRunExecutionTarget(run.routingReceipt).modelId,
    lifecycleStatus: run.lifecycleStatus,
  };
}

function agentRunConversationDisclosure(
  dependencies: AgentRunRouteDependencies,
  run: AgentRun,
  options: {
    readonly surface: "snapshot" | "stream";
    readonly afterSequence?: number;
    readonly live?: ReturnType<AgentRunLiveConversationStore["read"]>;
  },
) {
  const result = run.result;
  const resultText = result === undefined ? undefined : dependencies.persistence.resultText(run.id);
  return resolveAgentRunConversationDisclosure({
    executionKind: run.executionKind,
    lifecycleStatus: run.lifecycleStatus,
    surface: options.surface,
    ...(run.recoveryReason === undefined ? {} : { recoveryReason: run.recoveryReason }),
    ...(run.executionKind === "provider-native"
      ? { nativeLiveTranscriptSupport: "unavailable" as const }
      : {}),
    ...(options.afterSequence === undefined ? {} : { afterSequence: options.afterSequence }),
    ...(options.live === undefined ? {} : { live: options.live }),
    ...(result === undefined || resultText === undefined
      ? {}
      : {
          retained: {
            text: resultText,
            truncated: result.truncated,
            occurredAt: run.updatedAt,
          },
        }),
  });
}

function conversationStreamResponse(
  frames: AsyncIterable<AgentRunConversationStreamFrame>,
  signal: AbortSignal,
  origin: string | null,
): Response {
  const encoder = new TextEncoder();
  const iterator = frames[Symbol.asyncIterator]();
  const abort = (): void => {
    void iterator.return?.(undefined);
  };
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (signal.aborted) {
          controller.close();
          return;
        }
        const next = await iterator.next();
        if (next.done === true) {
          controller.close();
          return;
        }
        const decoded = decodeAgentRunConversationStreamFrame(next.value);
        const line = `${JSON.stringify(decoded)}\n`;
        if (encoder.encode(line).byteLength > MAX_AGENT_RUN_CONVERSATION_NDJSON_LINE_BYTES) {
          controller.error(new Error("AgentRun conversation stream frame is too large."));
          return;
        }
        controller.enqueue(encoder.encode(line));
      } catch {
        controller.close();
      }
    },
    async cancel() {
      signal.removeEventListener("abort", abort);
      await iterator.return?.(undefined);
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...corsHeaders(origin),
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
    },
  });
}

async function handleCanvasSnapshot(
  dependencies: AgentRunRouteDependencies,
  windowId: string,
  request: Request,
  origin: string | null,
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return failure("AgentRun artifact snapshot body is invalid.", 400, origin);
  }
  let parentThreadId: AgentRunParentThreadId;
  try {
    parentThreadId = decodeAgentRunCanvasSnapshotRequest(body).parentThreadId;
  } catch {
    return failure("parentThreadId is invalid.", 400, origin);
  }
  if (
    !(await dependencies.authorizeParentThread({
      parentThreadId,
      windowId,
    }))
  ) {
    return failure("AgentRun artifact snapshot is not authorized for this thread.", 403, origin);
  }

  const candidates = dependencies.persistence.listCenterCandidates({
    status: "all",
    mode: "all",
    parentThreadId,
  });
  const items = candidates
    .filter((candidate) => dependencies.authorizeCancellation({ run: candidate.run, windowId }))
    .map((candidate) => serializeCenterSummary(candidate, dependencies.resolveCenterContext));
  const forest = buildAgentRunForest(items);
  const thread = forest.threads[0];
  if (thread === undefined || items.length === 0) {
    return json(
      decodeAgentRunCanvasSnapshotResult({
        kind: "denied",
        message: "This thread has no agent runs to save.",
      }),
      200,
      origin,
    );
  }
  const blocks = buildAgentRunForestCanvasBlocks({ threads: [thread] });
  if (blocks.length === 0) {
    return json(
      decodeAgentRunCanvasSnapshotResult({
        kind: "denied",
        message: "This thread has no agent runs to save.",
      }),
      200,
      origin,
    );
  }
  const snapshotCanvas = dependencies.snapshotCanvas;
  if (snapshotCanvas === undefined) {
    return json(
      decodeAgentRunCanvasSnapshotResult({
        kind: "denied",
        message: "Artifact is unavailable on this host.",
      }),
      200,
      origin,
    );
  }
  const result = await snapshotCanvas({
    parentThreadId,
    mode: thread.mode,
    title: agentRunForestCanvasTitle(thread.title),
    blocks,
  });
  return json(decodeAgentRunCanvasSnapshotResult(result), 200, origin);
}

async function handleCenter(
  dependencies: AgentRunRouteDependencies,
  windowId: string,
  askedByHostPerson: boolean,
  url: URL,
  origin: string | null,
): Promise<Response> {
  const allowed = new Set([
    "status",
    "mode",
    "projectId",
    "providerInstanceId",
    "parentThreadId",
    "search",
    "limit",
    "cursor",
    "scope",
  ]);
  if (![...url.searchParams.keys()].every((key) => allowed.has(key))) {
    return failure("AgentRun center query is invalid.", 400, origin);
  }
  const status = url.searchParams.get("status") ?? "all";
  if (status !== "all" && status !== "active" && status !== "history") {
    return failure("AgentRun center status filter is invalid.", 400, origin);
  }
  const mode = url.searchParams.get("mode") ?? "all";
  if (
    mode !== "all" &&
    mode !== THREAD_ROUTE.text &&
    mode !== THREAD_ROUTE.folder &&
    mode !== THREAD_ROUTE.checkout
  ) {
    return failure("AgentRun center mode filter is invalid.", 400, origin);
  }
  let projectId: ProjectId | undefined;
  if (url.searchParams.has("projectId")) {
    try {
      projectId = decodeProjectId(url.searchParams.get("projectId") ?? "");
    } catch {
      return failure("AgentRun center Project ID is invalid.", 400, origin);
    }
  }
  let providerInstanceId: ProviderInstanceId | undefined;
  if (url.searchParams.has("providerInstanceId")) {
    try {
      providerInstanceId = decodeProviderInstanceId(
        url.searchParams.get("providerInstanceId") ?? "",
      );
    } catch {
      return failure("AgentRun center provider instance ID is invalid.", 400, origin);
    }
  }
  let parentThreadId: AgentRunParentThreadId | undefined;
  if (url.searchParams.has("parentThreadId")) {
    try {
      parentThreadId = decodeAgentRunParentThreadId(url.searchParams.get("parentThreadId") ?? "");
    } catch {
      return failure("AgentRun center parent thread ID is invalid.", 400, origin);
    }
  }
  const rawLimit = url.searchParams.get("limit");
  const limit = clampCenterLimit(
    rawLimit === null ? MAX_AGENT_RUN_CENTER_QUERY_LIMIT : Number(rawLimit),
    MAX_AGENT_RUN_CENTER_QUERY_LIMIT,
  );
  if (rawLimit !== null && !Number.isSafeInteger(Number(rawLimit))) {
    return failure("AgentRun center limit is invalid.", 400, origin);
  }
  const cursor = url.searchParams.get("cursor") ?? undefined;
  const search = url.searchParams.get("search") ?? undefined;
  const scope = url.searchParams.get("scope") ?? undefined;
  let query;
  try {
    query = decodeAgentRunCenterQuery({
      status,
      mode,
      ...(projectId === undefined ? {} : { projectId }),
      ...(providerInstanceId === undefined ? {} : { providerInstanceId }),
      ...(parentThreadId === undefined ? {} : { parentThreadId }),
      ...(search === undefined || search.trim().length === 0 ? {} : { search: search.trim() }),
      limit,
      ...(cursor === undefined ? {} : { cursor }),
      ...(scope === undefined ? {} : { scope }),
    });
  } catch {
    return failure("AgentRun center query is invalid.", 400, origin);
  }
  if (query.scope === "host" && !askedByHostPerson) {
    return failure("AgentRun center is not authorized for this whole computer.", 403, origin);
  }

  const candidates = dependencies.persistence.listCenterCandidates({
    status: query.status,
    mode: query.mode,
    ...(query.projectId === undefined ? {} : { projectId: query.projectId }),
    ...(query.providerInstanceId === undefined
      ? {}
      : { providerInstanceId: query.providerInstanceId }),
    ...(query.parentThreadId === undefined ? {} : { parentThreadId: query.parentThreadId }),
    ...(query.search === undefined ? {} : { search: query.search }),
  });
  const authorized: AgentRunCenterCandidate[] = [];
  for (const candidate of candidates) {
    const listed =
      query.scope === "host"
        ? dependencies.hostPersonReachesRun(candidate.run)
        : dependencies.authorizeCancellation({ run: candidate.run, windowId }) &&
          (await dependencies.authorizeParentThread({
            parentThreadId: candidate.run.parentThreadId,
            windowId,
          }));
    if (listed) authorized.push(candidate);
  }
  const page = paginateCenterCandidates(authorized, query.limit, query.cursor);
  const startsWithoutPerson = dependencies.orchestration.waitsOnItsOwn();
  const items = page.items.map((candidate) => ({
    ...serializeCenterSummary(candidate, dependencies.resolveCenterContext),
    ...waitFacts(candidate.run, dependencies.orchestration, startsWithoutPerson),
  }));
  return json(
    {
      items,
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
    },
    200,
    origin,
  );
}

/**
 * What the host itself knows of a waiting run: whether it has started, and
 * whether anyone has to do something before it goes on.
 */
function waitFacts(
  run: AgentRun,
  orchestration: Pick<AgentRunOrchestrationService, "waitsForProviderSlot">,
  startsWithoutPerson: (run: AgentRun) => boolean,
): { readonly heldBeforeStart?: true; readonly startsByItself?: true } {
  if (run.lifecycleStatus !== "waiting") return {};
  const held =
    run.recoveryReason === AGENT_RUN_DEPENDENCY_WAITING_REASON ||
    run.recoveryReason === AGENT_RUN_CAPACITY_WAITING_REASON ||
    orchestration.waitsForProviderSlot(run);
  return {
    ...(held ? { heldBeforeStart: true as const } : {}),
    ...(startsWithoutPerson(run) ? { startsByItself: true as const } : {}),
  };
}

function serializeCenterSummary(
  candidate: AgentRunCenterCandidate,
  resolveCenterContext: AgentRunRouteDependencies["resolveCenterContext"],
): AgentRunCenterSummary {
  const { run, route } = candidate;
  const context = resolveCenterContext({
    parentThreadId: run.parentThreadId,
    mode: run.routingReceipt.mode,
    requestId: run.requestId,
    workspaceReceipt: run.workspaceReceipt,
  });
  return {
    runId: run.id,
    requestId: run.requestId,
    parentThreadId: run.parentThreadId,
    parentThreadTitle: context.parentThreadTitle,
    ...(run.parentRunId === undefined ? {} : { parentRunId: run.parentRunId }),
    ...(context.childThreadId === undefined ? {} : { childThreadId: context.childThreadId }),
    mode: run.routingReceipt.mode,
    ...(run.routingReceipt.projectId === undefined
      ? {}
      : { projectId: run.routingReceipt.projectId }),
    role: run.role,
    task: run.task,
    lifecycleStatus: run.lifecycleStatus,
    executionKind: run.executionKind,
    authority: run.authority,
    workspaceKind: workspaceKindForRun(run),
    ...(run.workspaceReceipt.kind !== THREAD_WORKSPACE.checkout ||
    run.workspaceReceipt.source === undefined
      ? {}
      : { source: run.workspaceReceipt.source }),
    usageQuality: run.routingReceipt.usageQuality,
    route,
    resultAcknowledgement: run.resultAcknowledgement,
    ...(run.recoveryReason === undefined ? {} : { recoveryReason: run.recoveryReason }),
    ...(run.routingReceipt.normalizedReasoning === undefined
      ? {}
      : { normalizedReasoning: run.routingReceipt.normalizedReasoning }),
    ...(run.usage === undefined ? {} : { usage: run.usage }),
    ...(run.usageLimit === undefined ? {} : { usageLimit: run.usageLimit }),
    ...(run.usageResume === undefined ? {} : { usageResume: run.usageResume }),
    version: run.version,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}

async function mutateLiveRun(
  request: Request,
  origin: string | null,
  windowId: string,
  dependencies: AgentRunRouteDependencies,
  action: "steer" | "retry" | "resume",
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return failure(`AgentRun ${action} body is invalid.`, 400, origin);
  }
  let runId: AgentRunId;
  let expectedVersion: number;
  let message: string | undefined;
  try {
    if (action === "steer") {
      const decoded = decodeAgentRunSteerRequest(body);
      runId = decoded.runId;
      expectedVersion = decoded.expectedVersion;
      message = decoded.message;
    } else if (action === "retry") {
      const decoded = decodeAgentRunRetryRequest(body);
      runId = decoded.runId;
      expectedVersion = decoded.expectedVersion;
    } else {
      const decoded = decodeAgentRunResumeRequest(body);
      runId = decoded.runId;
      expectedVersion = decoded.expectedVersion;
      message = decoded.message;
    }
  } catch {
    return failure(`AgentRun ${action} fields are invalid.`, 400, origin);
  }
  const run = dependencies.persistence.getById(runId);
  if (
    run === undefined ||
    !dependencies.authorizeCancellation({ run, windowId }) ||
    !(await dependencies.authorizeParentThread({
      parentThreadId: run.parentThreadId,
      windowId,
    }))
  ) {
    return failure(`AgentRun ${action} is not authorized for this run.`, 403, origin);
  }
  try {
    if (action === "steer") {
      assertAgentRunSteerAllowed(run, expectedVersion as AggregateVersion);
    } else if (action === "retry") {
      assertAgentRunRetryAllowed(run, expectedVersion as AggregateVersion);
    } else {
      assertAgentRunResumeAllowed(run, expectedVersion as AggregateVersion, message);
    }
  } catch (error) {
    if (error instanceof AgentRunPolicyRejected) {
      return json(
        {
          kind: "run-command-failed",
          reason: error.code === "stale-version" ? "stale-version" : "unsupported-transition",
          message: error.message,
        },
        error.code === "stale-version" ? 409 : 400,
        origin,
      );
    }
    throw error;
  }
  const parent = dependencies.authorizeCreation({
    parentThreadId: run.parentThreadId,
    windowId,
  });
  if (parent === undefined) {
    return failure(`AgentRun ${action} is not authorized for this run.`, 403, origin);
  }
  // Whoever sends words here or sets the helper off again counts as its
  // sender, so the helper's result is held to
  // what they hold, as `holdHelperToCallingTurn` does for an agent's words.
  const holdToSender = () => {
    if (dependencies.scopeOriginOfWindow === undefined) return;
    dependencies.persistence.lowerScopeOrigin(runId, dependencies.scopeOriginOfWindow(windowId));
  };
  if (action === "steer") {
    holdToSender();
    const result = await dependencies.orchestration.steer({
      runId,
      expectedVersion,
      message: message ?? "",
    });
    return json(result, result.kind === "run-command-failed" ? 409 : 200, origin);
  }
  // A retry or resume runs the helper again, which this host refuses while
  // draining before an update or when this parent's provider disallows helpers.
  const drainRefusal = dependencies.drainRefusal?.();
  if (drainRefusal !== undefined) {
    return json(
      {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: drainRefusal,
      },
      409,
      origin,
    );
  }
  if (parent.helperRunRefusal !== undefined) {
    return json(
      {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: parent.helperRunRefusal,
      },
      409,
      origin,
    );
  }
  if (
    agentRunReviewerUnavailable(
      run,
      (target) => dependencies.shieldReviewsHelper?.(run.parentThreadId, target) === true,
    )
  ) {
    return json(
      {
        kind: "run-command-failed",
        reason: "reviewer-unavailable",
        message: REVIEWER_UNAVAILABLE_MESSAGE,
      },
      409,
      origin,
    );
  }
  if (
    action === "resume" &&
    !isAgentRunTargetEligible(run, dependencies.listTargets(parent, run.authority.executionPolicy))
  ) {
    return json(
      {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message:
          "This agent's provider, model or reasoning choice is no longer available to its thread.",
      },
      409,
      origin,
    );
  }
  // The run is held to its parent's grant narrowed to its own level, so a
  // helper at Accept edits under an Auto parent, or at Auto with its reviewer,
  // still passes while the parent ranks there.
  const ceilingFor = (facts: AgentRunControlParentFacts) =>
    agentRunHelperCeiling({
      grant: facts.liveAuthority,
      parentReviewed: facts.parentReviewed === true,
      helper: run.authority,
    });
  holdToSender();
  const result: AgentRunCommandResult =
    action === "retry"
      ? dependencies.orchestration.retry(runId, expectedVersion, ceilingFor(parent), {
          ownerWindowId: windowId,
        })
      : await dependencies.orchestration.resume(runId, expectedVersion, ceilingFor(parent), {
          ...(message === undefined ? {} : { message }),
          ownerWindowId: windowId,
          resolveLiveAuthority: () => {
            const currentParent = dependencies.authorizeCreation({
              parentThreadId: run.parentThreadId,
              windowId,
            });
            if (
              currentParent === undefined ||
              currentParent.parentMode !== run.routingReceipt.mode ||
              currentParent.parentRoute.projectId !== run.routingReceipt.projectId ||
              !isAgentRunTargetEligible(
                run,
                dependencies.listTargets(currentParent, run.authority.executionPolicy),
              )
            )
              return undefined;
            return ceilingFor(currentParent);
          },
          onExecutionAccepted: (accepted) =>
            dependencies.onExecutionAccepted?.({ run: accepted, windowId, operation: "resume" }),
        });
  if (
    action === "retry" &&
    result.kind === "run-updated" &&
    result.run.lifecycleStatus === "starting"
  ) {
    // The runtime awaits workspace verification before acquiring a provider.
    // Bind synchronously after acceptance, before that asynchronous boundary resumes.
    dependencies.onExecutionAccepted?.({ run: result.run, windowId, operation: action });
  }
  return json(result, result.kind === "run-command-failed" ? 409 : 200, origin);
}

/**
 * A retried request ID must carry the exact pool (or absence of one) that the
 * stored immutable route was decided from; otherwise the receipt would claim
 * a decision the caller never requested.
 */
/**
 * One run as a coordinator's window may see it: what it is, where it stands,
 * and what orders it. Built field by field so a new summary field never
 * reaches this read by default; the reply, the recovery text and the version a
 * control needs are left out on purpose.
 */
function graphFact(
  run: AgentRunParentSummaryEntry,
  listed: ReadonlySet<string>,
): AgentRunGraphFact {
  const dependsOn = (run.dependsOn ?? []).filter((runId) => listed.has(String(runId)));
  return {
    runId: run.runId,
    ...(run.parentRunId === undefined || !listed.has(String(run.parentRunId))
      ? {}
      : { parentRunId: run.parentRunId }),
    ...(dependsOn.length === 0 ? {} : { dependsOn }),
    role: run.role,
    task: run.task,
    lifecycleStatus: run.lifecycleStatus,
    executionKind: run.executionKind,
    route: {
      requestedProviderInstanceId: run.route.requestedProviderInstanceId,
      requestedModelId: run.route.requestedModelId,
      executionProviderInstanceId: run.route.executionProviderInstanceId,
      executionModelId: run.route.executionModelId,
      poolDerived: run.route.poolDerived,
      ...(run.route.selectionKind === undefined ? {} : { selectionKind: run.route.selectionKind }),
    },
    ...(run.normalizedReasoning === undefined
      ? {}
      : { normalizedReasoning: run.normalizedReasoning }),
    ...(run.lifecycleStatus === "waiting" &&
    run.recoveryReason === AGENT_RUN_DEPENDENCY_WAITING_REASON
      ? { heldForDependencies: true as const }
      : {}),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}

function serializeEntries(entries: ReadonlyArray<AgentRunParentSummaryEntry>) {
  // A dependency is named only when the same response carries it: the caller
  // already filtered out the runs this window may not read, and a run that
  // waits for one of them must not disclose it.
  const listed = new Set(entries.map((entry) => String(entry.runId)));
  return entries.map((entry) => {
    const dependsOn = (entry.dependsOn ?? []).filter((runId) => listed.has(String(runId)));
    return serializeEntry(entry, dependsOn);
  });
}

function serializeEntry(
  entry: AgentRunParentSummaryEntry,
  dependsOn: ReadonlyArray<AgentRunParentSummaryEntry["runId"]>,
) {
  return {
    runId: entry.runId,
    requestId: entry.requestId,
    parentThreadId: entry.parentThreadId,
    ...(entry.parentRunId === undefined ? {} : { parentRunId: entry.parentRunId }),
    ...(dependsOn.length === 0 ? {} : { dependsOn }),
    ...(entry.compareGroup === undefined ? {} : { compareGroup: entry.compareGroup }),
    role: entry.role,
    task: entry.task,
    lifecycleStatus: entry.lifecycleStatus,
    executionKind: entry.executionKind,
    usageQuality: entry.usageQuality,
    route: entry.route,
    ...(entry.normalizedReasoning === undefined
      ? {}
      : { normalizedReasoning: entry.normalizedReasoning }),
    resultAcknowledgement: entry.resultAcknowledgement,
    // The completed child's reply travels with the run it belongs to, and the
    // route refuses the summary before this serializer runs unless the window
    // is authorized for the parent thread — so the reply is readable by
    // exactly what may read this parent thread's runs. A reply purged with a
    // deleted parent thread leaves its identity here without text, so a reader
    // is told it is gone rather than handed an empty one.
    ...(entry.result === undefined
      ? {}
      : {
          result: {
            ...entry.result,
            ...(entry.resultText === undefined ? {} : { text: entry.resultText }),
          },
        }),
    ...(entry.recoveryReason === undefined ? {} : { recoveryReason: entry.recoveryReason }),
    ...(entry.resultDeliveryOutcome === undefined
      ? {}
      : { resultDeliveryOutcome: entry.resultDeliveryOutcome }),
    ...(entry.usageLimit === undefined ? {} : { usageLimit: entry.usageLimit }),
    ...(entry.usageResume === undefined ? {} : { usageResume: entry.usageResume }),
    version: entry.version,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ObservedChildRefusal = Extract<
  AgentObservedChildStopResponse,
  { status: "refused" }
>["reason"];

function observedChildRefused(reason: ObservedChildRefusal, origin: string | null): Response {
  return json(
    { status: "refused", reason } satisfies AgentObservedChildStopResponse,
    reason === "unauthorized" ? 403 : 409,
    origin,
  );
}

/**
 * The running child a control names, and the thread's live turn that may act
 * on it. The child is found among the observations this window may read for
 * the thread, never from what the request claims about it, and a control goes
 * only to the turn's own session; anything else is a named refusal.
 */
async function liveObservedChild(
  dependencies: AgentRunRouteDependencies,
  windowId: string,
  parentThreadId: AgentObservedChildStopRequest["parentThreadId"],
  observationId: string,
): Promise<
  | {
      readonly kind: "live";
      readonly live: NonNullable<
        ReturnType<NonNullable<AgentRunRouteDependencies["liveTurnConnection"]>>
      >;
      readonly childAgentId: string;
    }
  | { readonly kind: "refused"; readonly reason: ObservedChildRefusal }
> {
  if (!(await dependencies.authorizeParentThread({ parentThreadId, windowId }))) {
    return { kind: "refused", reason: "unauthorized" };
  }
  const child = dependencies
    .readObservations?.({ parentThreadId, windowId })
    .observations.find((observation) => observation.observationId === observationId);
  if (
    child === undefined ||
    child.lifecycleStatus === "completed" ||
    child.lifecycleStatus === "failed"
  ) {
    return { kind: "refused", reason: "not-found" };
  }
  const live = dependencies.liveTurnConnection?.(String(parentThreadId));
  if (
    live === undefined ||
    String(live.providerInstanceId) !== String(child.providerInstanceId) ||
    String(live.sessionId) !== String(child.sessionId)
  ) {
    return { kind: "refused", reason: "not-live" };
  }
  return { kind: "live", live, childAgentId: child.childAgentId };
}

/** Stops one subagent a provider runtime started, through the thread's running turn. */
async function handleObservedStop(
  dependencies: AgentRunRouteDependencies,
  windowId: string,
  request: Request,
  origin: string | null,
): Promise<Response> {
  let stopRequest: AgentObservedChildStopRequest;
  try {
    stopRequest = decodeAgentObservedChildStopRequest(await request.json());
  } catch {
    return failure("The stop request is invalid.", 400, origin);
  }
  const found = await liveObservedChild(
    dependencies,
    windowId,
    stopRequest.parentThreadId,
    stopRequest.observationId,
  );
  if (found.kind === "refused") return observedChildRefused(found.reason, origin);
  const stopChild = found.live.connection.stopChildAgent;
  if (stopChild === undefined) return observedChildRefused("unsupported", origin);
  const outcome = await Effect.runPromise(
    stopChild({ sessionId: found.live.sessionId, childAgentId: found.childAgentId }).pipe(
      Effect.map((value) => ({ kind: "settled" as const, value })),
      Effect.catch(() => Effect.succeed({ kind: "failed" as const })),
    ),
  );
  if (outcome.kind === "failed") {
    return failure("The provider could not stop the subagent.", 502, origin);
  }
  if (outcome.value !== "stopped") return observedChildRefused(outcome.value, origin);
  return json({ status: "stop-requested" } satisfies AgentObservedChildStopResponse, 200, origin);
}

/**
 * Sends one running subagent a provider runtime started to the background,
 * through the thread's running turn, under the stop's authority.
 */
async function handleObservedBackground(
  dependencies: AgentRunRouteDependencies,
  windowId: string,
  request: Request,
  origin: string | null,
): Promise<Response> {
  let backgroundRequest: AgentObservedChildBackgroundRequest;
  try {
    backgroundRequest = decodeAgentObservedChildBackgroundRequest(await request.json());
  } catch {
    return failure("The background request is invalid.", 400, origin);
  }
  const found = await liveObservedChild(
    dependencies,
    windowId,
    backgroundRequest.parentThreadId,
    backgroundRequest.observationId,
  );
  if (found.kind === "refused") return observedChildRefused(found.reason, origin);
  const backgroundChild = found.live.connection.backgroundChildAgent;
  if (backgroundChild === undefined) return observedChildRefused("unsupported", origin);
  const outcome = await Effect.runPromise(
    backgroundChild({ sessionId: found.live.sessionId, childAgentId: found.childAgentId }).pipe(
      Effect.map((value) => ({ kind: "settled" as const, value })),
      Effect.catch(() => Effect.succeed({ kind: "failed" as const })),
    ),
  );
  if (outcome.kind === "failed") {
    return failure("The provider could not send the subagent to the background.", 502, origin);
  }
  if (outcome.value !== "backgrounded") return observedChildRefused(outcome.value, origin);
  return json(
    { status: "backgrounded" } satisfies AgentObservedChildBackgroundResponse,
    200,
    origin,
  );
}

/**
 * Queues a person's message for one running subagent a provider runtime
 * started, through the thread's running turn, under the stop's authority.
 */
async function handleObservedMessage(
  dependencies: AgentRunRouteDependencies,
  windowId: string,
  request: Request,
  origin: string | null,
): Promise<Response> {
  let messageRequest: AgentObservedChildMessageRequest;
  try {
    messageRequest = decodeAgentObservedChildMessageRequest(await request.json());
  } catch {
    return failure("The message request is invalid.", 400, origin);
  }
  const found = await liveObservedChild(
    dependencies,
    windowId,
    messageRequest.parentThreadId,
    messageRequest.observationId,
  );
  if (found.kind === "refused") return observedChildRefused(found.reason, origin);
  const messageChild = found.live.connection.messageChildAgent;
  if (messageChild === undefined) return observedChildRefused("unsupported", origin);
  const outcome = await Effect.runPromise(
    messageChild({
      sessionId: found.live.sessionId,
      childAgentId: found.childAgentId,
      message: messageRequest.message.trim(),
    }).pipe(
      Effect.map((value) => ({ kind: "settled" as const, value })),
      Effect.catch(() => Effect.succeed({ kind: "failed" as const })),
    ),
  );
  if (outcome.kind === "failed") {
    return failure("The provider could not take the message for the subagent.", 502, origin);
  }
  if (outcome.value !== "queued") return observedChildRefused(outcome.value, origin);
  return json({ status: "queued" } satisfies AgentObservedChildMessageResponse, 200, origin);
}
