import {
  THREAD_COMMAND_PATH,
  readThreadCommandKind,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import { createHash, randomUUID } from "node:crypto";
import {
  AGENT_GRANT_LEVELS,
  DeviceId,
  RemoteSessionId,
  StableHostId,
  THREAD_RESPONSE_MESSAGES,
  threadFailureWords,
  type AgentGrant,
  type AgentGrantLevel,
  type AgentGrantMode,
  type PermissionMode,
} from "@octant/contracts";
import { threadAccessOf, folderThreadAccessOfPermissionMode } from "@octant/domain";
import { agentThreadPort, isAgentSnapshotRunning } from "@octant/cli/agent-tools";
import type {
  AgentToolPolicy,
  LocalControlRequest,
  LocalControlResponse,
  OpenedLocalControlSession,
} from "@octant/cli/agent-tools";
import { Schema } from "effect";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { AuthenticatedProductDispatchHandoff } from "../authenticatedProductRoutes";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "../clientPrincipal";
import type { AgentAccessService } from "./agentAccessService";

const decodeHostId = Schema.decodeUnknownSync(StableHostId);
const decodeDeviceId = Schema.decodeUnknownSync(DeviceId);
const decodeSessionId = Schema.decodeUnknownSync(RemoteSessionId);

/** The origin a paired-device principal carries when it is an outside agent. */
export { AGENT_ACCESS_ORIGIN };

export interface AgentSessionDependencies {
  readonly service: Pick<
    AgentAccessService,
    | "threadOwner"
    | "recordThreadStarted"
    | "threadsOf"
    | "takeTurn"
    | "holdTurnStart"
    | "noteTurnThread"
    | "turnThreadsOf"
    | "recordTurnSent"
  > &
    Partial<
      Pick<
        AgentAccessService,
        | "readActive"
        | "projectIsActive"
        | "forgetTurnThread"
        | "pendingMutationThreadIds"
        | "serializeTurnAdmission"
        | "turnAdmissionEpoch"
      >
    >;
  readonly dispatch: (
    handoff: AuthenticatedProductDispatchHandoff,
  ) => Promise<Response | undefined>;
  readonly hostId: () => string;
  /**
   * The Project a thread belongs to: `{}` for a thread under no Project,
   * undefined for a thread the host does not have.
   */
  readonly threadProject: (threadId: string) => { readonly projectId?: string } | undefined;
  /**
   * The access a thread runs at now, so a turn the agent starts on it is held
   * to the grant as it reads now, not as it read when the thread was made.
   */
  readonly threadAccess: (threadId: string) => AgentThreadAccess | undefined;
  /**
   * Optional provider-level outside-agent refusal check used during pre-flight
   * before claiming a durable mutation receipt.
   */
  readonly outsideAgentProviderRefusal?: (providerInstanceId: string) => string | undefined;
  /**
   * Marks a thread as having taken in outside content. Throws when the mark
   * could not be recorded, and the agent's prompt is then not sent.
   */
  readonly markOutsideContent: (threadId: string, grant: AgentGrant) => void;
}

/**
 * Every provider a folderless turn an outside agent sends or answers could run on:
 * the thread's own, the running turn's (which a model pool or the Chat
 * provider fallback may have chosen), each of this host's pool candidates,
 * and the fallback. The grant's check runs before the thread is marked as
 * having read outside content, so it fails closed over all of them rather
 * than waiting for the route the turn would take.
 */
export function folderlessTurnProviders(input: {
  readonly selected: string;
  readonly live?: string;
  readonly pool?: ReadonlyArray<{ readonly hostId: string; readonly providerInstanceId: string }>;
  readonly fallback?: string;
  /**
   * Whether a provider is on. Routing never sends a turn to one that is off,
   * so a pool candidate or fallback that still names it is left out.
   */
  readonly isEnabled?: (providerInstanceId: string) => boolean;
}): ReadonlyArray<string> {
  const routable = (providerInstanceId: string) => input.isEnabled?.(providerInstanceId) ?? true;
  return [
    input.selected,
    ...(input.live === undefined ? [] : [input.live]),
    ...(input.pool ?? [])
      .filter((candidate) => candidate.hostId === String(LOCAL_HOST_ID))
      .map((candidate) => candidate.providerInstanceId)
      .filter(routable),
    ...(input.fallback === undefined || !routable(input.fallback) ? [] : [input.fallback]),
  ];
}

/** What a thread is and runs on now: its mode (`kind`), model, and access. */
export type AgentThreadAccess = (
  | {
      readonly kind: typeof THREAD_ROUTE.checkout;
      readonly modelId: string;
      readonly executionPolicy: string;
      readonly autoApprove: boolean;
      readonly fullAccessSandbox: boolean;
    }
  | {
      readonly kind: typeof THREAD_ROUTE.folder;
      readonly modelId: string;
      readonly access: string;
      readonly fullAccessSandbox: boolean;
    }
  | { readonly kind: typeof THREAD_ROUTE.text; readonly modelId: string }
) & {
  /**
   * Why the thread's provider takes no turn an outside agent sends, as its
   * profile declares for its personal sign-in; absent when it declares none.
   */
  readonly outsideAgentRefusal?: string;
  /** Thread lifecycle (`active`, `archived`, etc.) when available from persistence. */
  readonly lifecycle?: string;
  /** Set when the person marked the thread Done. */
  readonly completedAt?: string;
};

/**
 * The in-process session an outside agent's tool calls run in. Every request
 * passes the grant guard first; what passes is dispatched through the same
 * authenticated product dispatch paired devices use, as a paired-device
 * principal whose device id is the grant's own scope id, so every device clamp
 * applies after the grant's own.
 */
export function createAgentSession(input: {
  readonly grant: AgentGrant;
  readonly signal: AbortSignal;
  readonly deps: AgentSessionDependencies;
  /**
   * Set only when the person revoked the grant and asked to stop its running
   * turns: the session may read and cancel the grant's own threads, nothing else.
   */
  readonly stopOnly?: true;
}): OpenedLocalControlSession {
  const { grant, signal, deps } = input;
  const principal = createRemoteDevicePrincipal({
    hostId: decodeHostId(deps.hostId()),
    deviceId: decodeDeviceId(String(grant.scopeId)),
    credentialGeneration: grant.generation,
    origin: AGENT_ACCESS_ORIGIN,
    protocolVersion: 1,
    capabilityDigest: createHash("sha256")
      .update(`${String(grant.grantId)}:${grant.generation}`)
      .digest("hex"),
    sessionId: decodeSessionId(randomUUID()),
  });
  return {
    kind: "opened",
    windowId: String(grant.scopeId),
    workspace: "none",
    send: async (request) => {
      if (signal.aborted) return refusal(401, "This agent's grant was revoked or changed.");
      const body = request.body;
      const checked =
        input.stopOnly === true
          ? guardStopRequest({ grant, request, deps })
          : guardAgentRequest({ grant, request, deps });
      if (checked.kind === "refused") return refusal(403, checked.message);
      if (checked.marksThread !== undefined) {
        // Marked before the prompt is sent, so the thread is never shown it
        // unmarked; a mark that cannot be recorded stops the send.
        try {
          deps.markOutsideContent(checked.marksThread, grant);
        } catch {
          return outsideContentMarkRefusal();
        }
      }
      const product = new Request(new URL(request.path, "http://127.0.0.1"), {
        method: request.method,
        headers: {
          ...(request.bytes === undefined ? { "content-type": "application/json" } : {}),
          ...request.headers,
        },
        ...(request.bytes !== undefined
          ? { body: new Blob([request.bytes as BlobPart]) }
          : body === undefined
            ? {}
            : { body: JSON.stringify(body) }),
        signal,
      });
      let response: Response | undefined;
      try {
        response = await deps.dispatch({
          request: product,
          principal,
          agentName: grant.name,
          abortSignal: signal,
        });
      } catch {
        return {
          status: 503,
          body: {
            category: "unconfirmed",
            uncertainDispatch: true,
            message: "Octant could not confirm whether the request completed.",
          },
        };
      }
      if (response === undefined) return refusal(404, "Octant does not offer that here.");
      const text = await response.text().catch(() => "");
      const parsed = parseJson(text);
      if (response.ok && checked.marksThread !== undefined && checked.turnMode !== undefined) {
        deps.service.noteTurnThread(String(grant.grantId), checked.marksThread, checked.turnMode);
        if (
          checked.turnKey !== undefined &&
          startedTurn(checked.turnMode, checked.turnKey, parsed)
        ) {
          deps.service.recordTurnSent({
            grantId: String(grant.grantId),
            threadId: checked.marksThread,
            mode: checked.turnMode,
            turnKey: checked.turnKey,
          });
        }
      }
      if (response.ok && checked.recordsThread !== undefined) {
        const threadId = checked.recordsThread.threadId ?? createdThreadId(parsed);
        if (threadId !== undefined) {
          deps.service.recordThreadStarted({
            grantId: String(grant.grantId),
            threadId,
            mode: checked.recordsThread.mode,
            ...(checked.recordsThread.projectId === undefined
              ? {}
              : { projectId: checked.recordsThread.projectId }),
          });
          try {
            deps.markOutsideContent(threadId, grant);
          } catch {
            return outsideContentMarkRefusal();
          }
        }
      }
      return { status: response.status, body: parsed };
    },
    close: async () => undefined,
  };
}

/** The tool policy that matches the guard, so refusals come before any request. */
export function agentToolPolicy(
  grant: AgentGrant,
  deps: Pick<
    AgentSessionDependencies,
    "service" | "threadProject" | "threadAccess" | "outsideAgentProviderRefusal"
  > &
    Partial<Pick<AgentSessionDependencies, "dispatch" | "hostId">>,
): AgentToolPolicy {
  const grantId = String(grant.grantId);
  let fallbackAdmissionQueue: Promise<void> = Promise.resolve();
  const serializeAdmission = async <T>(work: () => Promise<T> | T): Promise<T> => {
    if (deps.service.serializeTurnAdmission !== undefined) {
      return await deps.service.serializeTurnAdmission(grantId, work);
    }
    const prior = fallbackAdmissionQueue;
    const current = Promise.withResolvers<void>();
    fallbackAdmissionQueue = prior.then(() => current.promise);
    await prior;
    try {
      return await work();
    } finally {
      current.resolve();
    }
  };
  const currentGrant = (): AgentGrant | undefined => {
    if (deps.service.readActive !== undefined) {
      return deps.service.readActive(grantId);
    }
    return grant.state === "active" ? grant : undefined;
  };
  type LiveRunningScanResult =
    | { readonly kind: "ok"; readonly running: ReadonlyArray<string> }
    | { readonly kind: "unavailable"; readonly message: string };
  type ThreadRunningProbe =
    | { readonly kind: "running" }
    | { readonly kind: "inactive"; readonly deleted: boolean }
    | { readonly kind: "unavailable"; readonly message: string };

  const isMissingThreadResponse = (status: number, body: unknown): boolean => {
    if (status === 404) return true;
    if (status !== 400 || typeof body !== "object" || body === null) return false;
    const message = (body as { readonly message?: unknown }).message;
    return (
      typeof message === "string" &&
      threadFailureWords(message) === THREAD_RESPONSE_MESSAGES.missing
    );
  };

  const probeThreadRunning = async (
    session: OpenedLocalControlSession,
    mode: AgentGrantMode,
    threadId: string,
  ): Promise<ThreadRunningProbe> => {
    let unavailableStatus: number | undefined;
    let sawForbidden = false;
    let sawNotFound = false;
    let threadViewFound = false;
    let transportFailed = false;
    const encodedId = encodeURIComponent(threadId);
    const isThreadViewPath = (rawPath: string): boolean => {
      const path = new URL(rawPath, "http://127.0.0.1").pathname;
      return (
        path === `/api/chat/threads/${encodedId}` ||
        path === `/api/work/threads/${encodedId}` ||
        path === `/api/code/threads/${encodedId}`
      );
    };
    // Probe owned and previously turned threads via a read-only stopOnly
    // session when product dispatch is available so narrowing a grant (e.g.
    // `project` -> `own` or removing a Project/mode) never hides a turn that is
    // still running or forgets it from revoke-and-stop.
    const probeBaseSession: OpenedLocalControlSession =
      deps.dispatch !== undefined && deps.hostId !== undefined
        ? createAgentSession({
            grant,
            signal: new AbortController().signal,
            deps: {
              service: deps.service,
              dispatch: deps.dispatch,
              hostId: deps.hostId,
              threadProject: deps.threadProject,
              threadAccess: deps.threadAccess,
              ...(deps.outsideAgentProviderRefusal === undefined
                ? {}
                : { outsideAgentProviderRefusal: deps.outsideAgentProviderRefusal }),
              markOutsideContent: () => {
                throw new Error("Running-turn status probes are read-only.");
              },
            },
            stopOnly: true,
          })
        : session;
    const observingSession: OpenedLocalControlSession = {
      ...probeBaseSession,
      send: async (request) => {
        try {
          const response = await probeBaseSession.send(request);
          const isWindowProbe = request.path.includes("/conversation/window");
          if (response.status === 200) {
            if (isThreadViewPath(request.path)) threadViewFound = true;
          } else if (isMissingThreadResponse(response.status, response.body)) {
            if (!isWindowProbe) sawNotFound = true;
          } else if (response.status === 403) {
            sawForbidden = true;
          } else {
            unavailableStatus = response.status;
          }
          return response;
        } catch {
          transportFailed = true;
          throw new Error("Thread status read failed.");
        }
      },
    };
    let snapshot: Awaited<ReturnType<ReturnType<typeof agentThreadPort>["read"]>>;
    try {
      snapshot = await agentThreadPort(observingSession, mode, threadId).read();
    } catch {
      return {
        kind: "unavailable",
        message:
          "Octant could not verify this agent's running turns because a thread status read failed.",
      };
    }
    if (snapshot !== undefined) {
      return isAgentSnapshotRunning(snapshot)
        ? { kind: "running" }
        : { kind: "inactive", deleted: false };
    }
    if (transportFailed || unavailableStatus !== undefined) {
      return {
        kind: "unavailable",
        message:
          "Octant could not verify this agent's running turns because a thread status read failed.",
      };
    }
    // Never classify 403 as inactive or deleted: a narrowed scope or a
    // persistence lookup failure converted to undefined must fail closed and
    // preserve tracked threads for runningTurns and revoke-and-stop.
    if (sawForbidden) {
      return {
        kind: "unavailable",
        message:
          "Octant could not verify this agent's running turns because a thread status read was refused.",
      };
    }
    if (sawNotFound && !threadViewFound) {
      return { kind: "inactive", deleted: true };
    }
    return {
      kind: "unavailable",
      message:
        "Octant could not verify this agent's running turns because a thread status read was incomplete.",
    };
  };

  const readLiveRunningThreads = async (
    session: OpenedLocalControlSession,
    limit: number,
  ): Promise<LiveRunningScanResult> => {
    const running: string[] = [];
    const pendingSet = new Set(deps.service.pendingMutationThreadIds?.(grantId) ?? []);
    // Scan every thread the grant started plus every non-owned thread it ran
    // a turn on until observed inactive (no 20-thread cap).
    const ownedIds = new Set<string>();
    const threads = new Map<string, AgentGrantMode>();
    for (const thread of deps.service.threadsOf(grantId)) {
      ownedIds.add(thread.threadId);
      threads.set(thread.threadId, thread.mode);
    }
    for (const thread of deps.service.turnThreadsOf(grantId)) {
      threads.set(thread.threadId, thread.mode);
    }
    for (const [threadId, mode] of threads) {
      if (running.length >= limit) break;
      const probe = await probeThreadRunning(session, mode, threadId);
      if (probe.kind === "unavailable") return probe;
      if (probe.kind === "running") {
        running.push(threadId);
      } else if (!ownedIds.has(threadId) && !pendingSet.has(threadId)) {
        deps.service.forgetTurnThread?.(grantId, threadId);
      }
    }
    return { kind: "ok", running };
  };
  return {
    tools: new Set(grant.scope.tools),
    projectAllowed: (projectId) => grant.scope.projects.some((id) => String(id) === projectId),
    threadAllowed: (threadId) => threadInScope(grant, threadId, deps),
    modelAllowed: (modelId) => modelAllowed(grant, modelId),
    ...(deps.outsideAgentProviderRefusal === undefined
      ? {}
      : { outsideAgentProviderRefusal: deps.outsideAgentProviderRefusal }),
    checkThreadForSend: (threadId) => {
      const current = currentGrant();
      if (current === undefined) {
        return {
          allowed: false,
          category: "forbidden",
          message: "This agent's grant is no longer active.",
        };
      }
      if (!threadInScope(current, threadId, deps)) {
        return {
          allowed: false,
          category: "forbidden",
          message: "That thread is not in this agent's grant.",
        };
      }
      const access = deps.threadAccess(threadId);
      if (access === undefined) {
        return {
          allowed: false,
          category: "not-found",
          message: "That thread is unavailable.",
        };
      }
      if (access.lifecycle === "archived") {
        return {
          allowed: false,
          category: "invalid-argument",
          message: "That thread is archived; restore it before sending a message.",
        };
      }
      if (access.completedAt !== undefined) {
        return {
          allowed: false,
          category: "invalid-argument",
          message: "That thread is marked Done; reopen it before sending a message.",
        };
      }
      if (!withinCeiling(current, access)) {
        return {
          allowed: false,
          category: "forbidden",
          message: `That thread runs above this agent's grant, which now allows at most ${current.scope.highestLevel}; the person can lower the thread's access in Octant.`,
        };
      }
      if (!modelAllowed(current, access.modelId)) {
        return {
          allowed: false,
          category: "forbidden",
          message: "That thread runs on a model this agent's grant does not include.",
        };
      }
      if (access.outsideAgentRefusal !== undefined) {
        return {
          allowed: false,
          category: "forbidden",
          message: access.outsideAgentRefusal,
        };
      }
      return { allowed: true };
    },
    recheckReceiptAccess: (receipt) => {
      const current = currentGrant();
      if (current === undefined) return "revoked";
      if (!current.scope.tools.includes(receipt.toolName)) return "forbidden";
      if (!current.scope.modes.includes(receipt.mode)) return "forbidden";
      if (
        receipt.projectId !== undefined &&
        (!projectAllowed(current, String(receipt.projectId)) ||
          deps.service.projectIsActive?.(String(receipt.projectId)) === false)
      ) {
        return "forbidden";
      }
      if (
        receipt.outcome === "accepted" ||
        receipt.outcome === "unconfirmed" ||
        receipt.outcome === "pending" ||
        receipt.toolName === "send_message"
      ) {
        const project = deps.threadProject(receipt.threadId);
        if (project === undefined) return "forbidden";
        if (
          project.projectId !== undefined &&
          (!projectAllowed(current, project.projectId) ||
            deps.service.projectIsActive?.(project.projectId) === false)
        ) {
          return "forbidden";
        }
        if (!threadInScope(current, receipt.threadId, deps)) return "forbidden";
        const access = deps.threadAccess(receipt.threadId);
        if (access === undefined) return "forbidden";
        if (access.lifecycle === "archived" || access.completedAt !== undefined) {
          return "forbidden";
        }
      }
      return "allowed";
    },
    liveRunningThreadIds: async (session) => {
      const scanned = await readLiveRunningThreads(
        session,
        currentGrant()?.scope.limits.runningTurns ?? grant.scope.limits.runningTurns,
      );
      return scanned.kind === "unavailable"
        ? scanned
        : { kind: "ok" as const, threadIds: scanned.running };
    },
    admitMutationClaim: async (session, runClaim) =>
      await serializeAdmission(async () => {
        const limit = currentGrant()?.scope.limits.runningTurns ?? grant.scope.limits.runningTurns;
        for (let attempt = 0; attempt < 16; attempt += 1) {
          const epochBefore = deps.service.turnAdmissionEpoch?.(grantId) ?? 0;
          const scanned = await readLiveRunningThreads(session, limit);
          if (scanned.kind === "unavailable") {
            return {
              kind: "refused" as const,
              category: "unavailable" as const,
              refusalCode: "thread-unavailable" as const,
              message: scanned.message,
            };
          }
          const epochAfter = deps.service.turnAdmissionEpoch?.(grantId) ?? 0;
          if (epochAfter !== epochBefore) continue;
          return await runClaim(scanned.running);
        }
        const scanned = await readLiveRunningThreads(session, limit);
        if (scanned.kind === "unavailable") {
          return {
            kind: "refused" as const,
            category: "unavailable" as const,
            refusalCode: "thread-unavailable" as const,
            message: scanned.message,
          };
        }
        return await runClaim(scanned.running);
      }),
    callerId: `grant:${grantId}`,
    modes: new Set(grant.scope.modes),
    allowedAccessLevels: levelsUpTo(grant.scope.highestLevel),
    defaultAccess: grant.scope.highestLevel,
    allowsFullAccess: grant.scope.highestLevel === "full-access",
    beforeTurn: async (session) =>
      await serializeAdmission(async () => {
        const current = currentGrant();
        if (current === undefined) {
          return {
            kind: "refused" as const,
            message: "This agent's grant is no longer active.",
            category: "forbidden" as const,
          };
        }
        const limit = current.scope.limits.runningTurns;
        // The place is held before anything is read, so a start checked at the
        // same moment counts this one. Running turns are counted from durable
        // pending claims, in-memory unkeyed holds, and live running threads;
        // the rolling 24-hour count is the service's.
        const hold = deps.service.holdTurnStart(grantId);
        const refuse = (
          message: string,
          category: "rate-limited" | "unavailable" = "rate-limited",
        ) => {
          hold.release();
          return { kind: "refused" as const, message, category };
        };
        let running = hold.startingAlready;
        let scannedCleanly = false;
        for (let attempt = 0; attempt < 16; attempt += 1) {
          const epochBefore = deps.service.turnAdmissionEpoch?.(grantId) ?? 0;
          const pendingThreads = deps.service.pendingMutationThreadIds?.(grantId) ?? [];
          if (pendingThreads.length + hold.startingAlready >= limit) {
            running = pendingThreads.length + hold.startingAlready;
            scannedCleanly = true;
            break;
          }
          const scanned = await readLiveRunningThreads(session, limit);
          if (scanned.kind === "unavailable") {
            return refuse(scanned.message, "unavailable");
          }
          const epochAfter = deps.service.turnAdmissionEpoch?.(grantId) ?? 0;
          if (epochAfter !== epochBefore) continue;
          const pendingSet = new Set(pendingThreads);
          const liveNotPending = new Set(scanned.running.filter((id) => !pendingSet.has(id)));
          running = pendingThreads.length + liveNotPending.size + hold.startingAlready;
          scannedCleanly = true;
          break;
        }
        if (!scannedCleanly) {
          const pendingThreads = deps.service.pendingMutationThreadIds?.(grantId) ?? [];
          const scanned = await readLiveRunningThreads(session, limit);
          if (scanned.kind === "unavailable") {
            return refuse(scanned.message, "unavailable");
          }
          const pendingSet = new Set(pendingThreads);
          const liveNotPending = new Set(scanned.running.filter((id) => !pendingSet.has(id)));
          running = pendingThreads.length + liveNotPending.size + hold.startingAlready;
        }
        if (running >= limit) {
          return refuse(
            `This agent already has ${running} turns running or starting, its limit; wait for one to end.`,
          );
        }
        return deps.service.takeTurn(grantId)
          ? { kind: "admitted" as const, release: hold.release }
          : refuse(`This agent has used its ${current.scope.limits.turnsPerDay} turns for today.`);
      }),
  };
}

type GuardResult =
  | {
      readonly kind: "allowed";
      /** A create command: record the new thread as this agent's once it exists. */
      readonly recordsThread?: {
        readonly mode: AgentGrantMode;
        readonly projectId?: string;
        readonly threadId?: string;
      };
      /** A prompt or answer for an existing thread: mark it before sending. */
      readonly marksThread?: string;
      /** The marked thread's mode, so a turn the agent starts there counts toward its limit. */
      readonly turnMode?: AgentGrantMode;
      /** The id the started turn's record keeps, so the agent is named as its sender. */
      readonly turnKey?: string;
    }
  | { readonly kind: "refused"; readonly message: string };

const READS: ReadonlyArray<RegExp> = [
  /^\/api\/projects\/bootstrap$/,
  /^\/api\/providers\/bootstrap$/,
  /^\/api\/chat\/bootstrap$/,
  /^\/api\/chat\/navigation$/,
  /^\/api\/code\/navigation$/,
  /^\/api\/code\/bootstrap$/,
  /^\/api\/code\/settings$/,
  /^\/api\/work\/settings$/,
  /^\/api\/work\/threads\/bootstrap$/,
  /^\/api\/pending-requests$/,
];
const THREAD_READS: ReadonlyArray<RegExp> = [
  /^\/api\/chat\/threads\/([^/]+)$/,
  /^\/api\/code\/threads\/([^/]+)(?:\/conversation(?:\/window)?)?$/,
  /^\/api\/work\/turns\/transcript\/([^/]+)$/,
  // One folder thread, archived or not: lists leave archived threads out, so an
  // agent restoring one reads its version here.
  /^\/api\/work\/threads\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
  /^\/api\/native-harness\/sessions\/([^/]+)$/,
];

/**
 * The grant's own rule for one request, before the product layer's. A closed
 * list: anything not named here is refused, including every approval route,
 * Project administration, and Full access.
 */
export function guardAgentRequest(input: {
  readonly grant: AgentGrant;
  readonly request: LocalControlRequest;
  readonly deps: Pick<AgentSessionDependencies, "service" | "threadProject" | "threadAccess">;
}): GuardResult {
  const { grant, request, deps } = input;
  if (grant.state !== "active") return refused("This agent's grant is revoked.");
  const url = new URL(request.path, "http://127.0.0.1");
  const path = url.pathname;
  const method = request.method;
  const scope = grant.scope;
  const inScope = (threadId: unknown) =>
    typeof threadId === "string" && threadInScope(grant, threadId, deps);
  const thread = (threadId: unknown): GuardResult =>
    inScope(threadId) ? { kind: "allowed" } : refused("That thread is not in this agent's grant.");
  // Text the agent sends a thread (a prompt or an answer) is outside content,
  // and starts work at the thread's own access, which must still be within the
  // grant: lowering a grant lowers what its agent can run on threads it made.
  // A turn start names the id its turn record will keep, so the agent can be
  // named as that turn's sender; an answer starts no turn and names none.
  const prompt = (threadId: unknown, turnKey?: unknown): GuardResult => {
    if (turnKey !== undefined && !isUuid(turnKey)) {
      return refused("That turn has no id Octant can record it by.");
    }
    if (typeof threadId !== "string" || !inScope(threadId)) {
      return refused("That thread is not in this agent's grant.");
    }
    const access = deps.threadAccess(threadId);
    if (!withinCeiling(grant, access)) {
      return refused(
        `That thread runs above this agent's grant, which now allows at most ${grant.scope.highestLevel}; the person can lower the thread's access in Octant.`,
      );
    }
    if (access === undefined || !modelAllowed(grant, access.modelId)) {
      return refused("That thread runs on a model this agent's grant does not include.");
    }
    if (access.outsideAgentRefusal !== undefined) return refused(access.outsideAgentRefusal);
    return {
      kind: "allowed",
      marksThread: threadId,
      turnMode: access.kind,
      ...(typeof turnKey === "string" ? { turnKey } : {}),
    };
  };
  const body = (request.body ?? {}) as Readonly<Record<string, unknown>>;
  // Archive and Restore are one lifecycle command, allowed exactly where the
  // other is: an agent whose grant includes archiving may restore a thread it
  // may manage, as the person may in Octant (maintainer decision, 2026-12-19).
  const archive = (command: Readonly<Record<string, unknown>>): GuardResult => {
    if (!scope.tools.includes("archive_thread")) {
      return refused("This agent's grant does not include archiving threads.");
    }
    if (command["lifecycle"] !== "archived" && command["lifecycle"] !== "active") {
      return refused("This agent may not do that.");
    }
    return thread(command["threadId"]);
  };
  const changeModel = (command: Readonly<Record<string, unknown>>): GuardResult => {
    if (!scope.tools.includes("set_thread_model")) {
      return refused("This agent's grant does not include changing a thread's model.");
    }
    if (!modelAllowed(grant, command["modelId"])) {
      return refused("That model is not in this agent's grant.");
    }
    return thread(command["threadId"]);
  };

  if (method === "GET") {
    if (READS.some((pattern) => pattern.test(path))) return { kind: "allowed" };
    for (const pattern of THREAD_READS) {
      const match = pattern.exec(path);
      if (match !== null) return thread(decodeURIComponent(match[1] ?? ""));
    }
    return refused("This agent may not read that.");
  }
  if (method === "PUT" && path === "/api/code/evidence") {
    return thread(request.headers?.[THREAD_HEADERS.checkout.threadId]);
  }
  if (method !== "POST") return refused("This agent may not do that.");

  if (path === "/api/code/evidence/batch") return thread(body["threadId"]);
  const question = /^\/api\/native-harness\/sessions\/([^/]+)\/questions$/.exec(path);
  if (question !== null) {
    if (!scope.tools.includes("answer_question")) {
      return refused("This agent's grant does not include answering questions.");
    }
    return prompt(decodeURIComponent(question[1] ?? ""));
  }
  const kind = typeof body["kind"] === "string" ? readThreadCommandKind(body["kind"]) : undefined;
  if (path === THREAD_COMMAND_PATH.text) {
    if (kind === THREAD_COMMAND.text.create) {
      if (body["helperModel"] !== undefined) return refused(HELPER_MODEL_STAYS_WITH_PERSON);
      if (!scope.modes.includes(THREAD_ROUTE.text))
        return refused("This agent cannot access text conversations.");
      const projectId = body["projectId"];
      if (projectId !== undefined && !projectAllowed(grant, projectId)) {
        return refused("That Project is not in this agent's grant.");
      }
      return {
        kind: "allowed",
        recordsThread: {
          mode: THREAD_ROUTE.text,
          ...(typeof projectId === "string" ? { projectId } : {}),
          ...(typeof body["threadId"] === "string" ? { threadId: body["threadId"] } : {}),
        },
      };
    }
    if (kind === THREAD_COMMAND.text.sendTurn) {
      return prompt(body["threadId"], body["submissionId"] ?? null);
    }
    if (kind === THREAD_COMMAND.text.interruptTurn) return thread(body["threadId"]);
    if (kind === THREAD_COMMAND.text.answerTurnQuestion) {
      if (!scope.tools.includes("answer_question")) {
        return refused("This agent's grant does not include answering questions.");
      }
      return prompt(body["threadId"]);
    }
    // Creating a text thread takes no model, so start_work with a model sets
    // it straight after. A thread this grant made still at its first version
    // (the create event alone; any turn moves it on, and the host refuses a
    // stale version) is part of that start, not a change to an existing thread.
    if (
      kind === THREAD_COMMAND.text.changeProvider &&
      body["expectedVersion"] === 1 &&
      typeof body["threadId"] === "string" &&
      deps.service.threadOwner(body["threadId"])?.grantId === String(grant.grantId)
    ) {
      return modelAllowed(grant, body["modelId"])
        ? thread(body["threadId"])
        : refused("That model is not in this agent's grant.");
    }
    if (kind === THREAD_COMMAND.text.changeProvider) return changeModel(body);
    if (kind === THREAD_COMMAND.text.changeLifecycle) return archive(body);
    return refused("This agent may not do that.");
  }
  if (path === THREAD_COMMAND_PATH.folder) {
    if (kind === THREAD_COMMAND.folder.create) {
      if (body["fullAccessRunFlag"] !== undefined)
        return refused("The per-run Full access flag stays with the person.");
      if (body["helperModel"] !== undefined) return refused(HELPER_MODEL_STAYS_WITH_PERSON);
      if (
        body["access"] !== undefined &&
        !folderThreadAccessAllowed(scope.highestLevel, body["access"])
      )
        return refused(`This agent's grant allows at most ${scope.highestLevel}.`);
      if (!scope.modes.includes(THREAD_ROUTE.folder))
        return refused("This agent cannot access folder threads.");
      if (!projectAllowed(grant, body["projectId"])) {
        return refused("That Project is not in this agent's grant.");
      }
      if (!modelAllowed(grant, body["modelId"]))
        return refused("That model is not in this agent's grant.");
      // Keeping or dropping the sandbox is a Full access choice, so it is the
      // agent's only when the person chose Full access for this grant.
      if (body["fullAccessSandbox"] !== undefined && scope.highestLevel !== "full-access")
        return refused("Full access stays with the person.");
      // Strict narrows a thread, so an agent may turn it on; turning it off
      // widens what the provider may do, which stays with the person.
      if (loosensStrict(body["strict"])) return refused(STRICT_STAYS_WITH_PERSON);
      return {
        kind: "allowed",
        recordsThread: {
          mode: THREAD_ROUTE.folder,
          projectId: String(body["projectId"]),
          ...(typeof body["threadId"] === "string" ? { threadId: body["threadId"] } : {}),
        },
      };
    }
    if (kind === THREAD_COMMAND.folder.changeProvider) return changeModel(body);
    if (kind === THREAD_COMMAND.folder.changeLifecycle) return archive(body);
    if (kind === THREAD_COMMAND.folder.changeAccess) {
      if (body["fullAccessRunFlag"] !== undefined)
        return refused("The per-run Full access flag stays with the person.");
      if (!folderThreadAccessAllowed(grant.scope.highestLevel, body["access"])) {
        return refused(`This agent's grant allows at most ${grant.scope.highestLevel}.`);
      }
      if (loosensStrict(body["strict"])) return refused(STRICT_STAYS_WITH_PERSON);
      return thread(body["threadId"]);
    }
    return refused("This agent may not do that.");
  }
  if (path === THREAD_COMMAND_PATH.startFolderTurn && kind === THREAD_COMMAND.folder.startTurn)
    return prompt(body["threadId"], body["turnId"] ?? null);
  if (path === THREAD_COMMAND_PATH.cancelFolderTurn && kind === THREAD_COMMAND.folder.cancelTurn)
    return thread(body["threadId"]);
  if (path === THREAD_COMMAND_PATH.checkout) {
    if (kind === "prepare-code-project-checkout") {
      if (!scope.modes.includes(THREAD_ROUTE.checkout))
        return refused("This agent cannot access general threads.");
      return projectAllowed(grant, body["projectId"])
        ? { kind: "allowed" }
        : refused("That Project is not in this agent's grant.");
    }
    if (kind === THREAD_COMMAND.checkout.create) {
      const created = (body["thread"] ?? {}) as Readonly<Record<string, unknown>>;
      if (created["fullAccessRunFlag"] !== undefined)
        return refused("The per-run Full access flag stays with the person.");
      if (created["helperModel"] !== undefined) return refused(HELPER_MODEL_STAYS_WITH_PERSON);
      if (!scope.modes.includes(THREAD_ROUTE.checkout))
        return refused("This agent cannot access general threads.");
      if (!projectAllowed(grant, created["projectId"])) {
        return refused("That Project is not in this agent's grant.");
      }
      if (!modelAllowed(grant, created["modelId"]))
        return refused("That model is not in this agent's grant.");
      if (loosensStrict(created["strict"])) return refused(STRICT_STAYS_WITH_PERSON);
      // Remembering a level on the Project is administration, which no grant
      // holds, whatever its level.
      if (
        (created["fullAccessSandbox"] !== undefined && scope.highestLevel !== "full-access") ||
        created["permissionPersistence"] === "project-default" ||
        !codeAccessAllowed(
          grant.scope.highestLevel,
          created["executionPolicy"],
          created["autoApprove"],
        )
      ) {
        return refused(`This agent's grant allows at most ${grant.scope.highestLevel}.`);
      }
      return {
        kind: "allowed",
        recordsThread: {
          mode: THREAD_ROUTE.checkout,
          projectId: String(created["projectId"]),
          ...(typeof created["id"] === "string" ? { threadId: created["id"] } : {}),
        },
      };
    }
    if (kind === THREAD_COMMAND.checkout.changeProvider) return changeModel(body);
    if (kind === THREAD_COMMAND.checkout.changeLifecycle) return archive(body);
    if (kind === "start-provider-turn")
      return prompt(body["threadId"], body["operationId"] ?? null);
    if (kind === "cancel-provider-turn") return thread(body["threadId"]);
    return refused("This agent may not do that.");
  }
  return refused("This agent may not do that.");
}

const STRICT_STAYS_WITH_PERSON = "Turning Strict off stays with the person.";
/** A thread's choice of the model its agents run on is the person's, so no grant carries it. */
const HELPER_MODEL_STAYS_WITH_PERSON = "The model a thread's agents run on stays with the person.";

/**
 * Whether a thread's Strict choice in a request could turn Strict off: an
 * explicit off, or null, which returns the thread to defaults that may be off.
 */
function loosensStrict(value: unknown): boolean {
  return value === false || value === null;
}

const CANCEL_KINDS: ReadonlyArray<string> = [
  THREAD_COMMAND.text.interruptTurn,
  THREAD_COMMAND.folder.cancelTurn,
  "cancel-provider-turn",
];

/** Reads and cancels on the grant's own threads, for stopping a revoked agent's turns. */
function guardStopRequest(input: {
  readonly grant: AgentGrant;
  readonly request: LocalControlRequest;
  readonly deps: Pick<AgentSessionDependencies, "service" | "threadProject">;
}): GuardResult {
  const { grant, request, deps } = input;
  // Its own threads and every thread it ran a turn on, so stopping a revoked
  // agent reaches the turns it started on threads the person made.
  const own = (threadId: unknown) =>
    typeof threadId === "string" &&
    (deps.service.threadOwner(threadId)?.grantId === String(grant.grantId) ||
      deps.service
        .turnThreadsOf(String(grant.grantId))
        .some((thread) => thread.threadId === threadId));
  const path = new URL(request.path, "http://127.0.0.1").pathname;
  if (request.method === "GET") {
    if (READS.some((pattern) => pattern.test(path))) return { kind: "allowed" };
    for (const pattern of THREAD_READS) {
      const match = pattern.exec(path);
      if (match !== null && own(decodeURIComponent(match[1] ?? ""))) return { kind: "allowed" };
    }
    return refused("Only reads and stops are allowed here.");
  }
  const body = (request.body ?? {}) as Readonly<Record<string, unknown>>;
  if (
    request.method === "POST" &&
    typeof body["kind"] === "string" &&
    CANCEL_KINDS.includes(readThreadCommandKind(body["kind"])) &&
    own(body["threadId"])
  ) {
    return { kind: "allowed" };
  }
  return refused("Only reads and stops are allowed here.");
}

function threadInScope(
  grant: AgentGrant,
  threadId: string,
  deps: Pick<AgentSessionDependencies, "service" | "threadProject" | "threadAccess">,
): boolean {
  const owner = deps.service.threadOwner(threadId);
  if (owner !== undefined && owner.grantId !== String(grant.grantId)) return false;
  if (owner === undefined && grant.scope.threads !== "project") return false;
  // Every thread is held to the grant as it reads now, the agent's own
  // included: its mode must be one the grant names, and taking a Project or a
  // mode out of the grant takes those threads out too.
  const mode = deps.threadAccess(threadId)?.kind ?? owner?.mode;
  if (mode === undefined || !grant.scope.modes.includes(mode)) return false;
  const project = deps.threadProject(threadId);
  if (project === undefined) return false;
  return project.projectId === undefined
    ? owner !== undefined && mode === THREAD_ROUTE.text
    : projectAllowed(grant, project.projectId);
}

function withinCeiling(grant: AgentGrant, access: AgentThreadAccess | undefined): boolean {
  if (access === undefined) return false;
  if (access.kind === THREAD_ROUTE.text) return true;
  if (access.fullAccessSandbox && grant.scope.highestLevel !== "full-access") return false;
  return access.kind === THREAD_ROUTE.checkout
    ? codeAccessAllowed(grant.scope.highestLevel, access.executionPolicy, access.autoApprove)
    : folderThreadAccessAllowed(grant.scope.highestLevel, access.access);
}

function projectAllowed(grant: AgentGrant, projectId: unknown): boolean {
  return (
    typeof projectId === "string" && grant.scope.projects.some((id) => String(id) === projectId)
  );
}

function modelAllowed(grant: AgentGrant, modelId: unknown): boolean {
  const models = grant.scope.models;
  if (models === undefined) return true;
  if (typeof modelId !== "string") return false;
  const wanted = modelId.toLowerCase();
  return models.some((entry) => {
    const value = entry.toLowerCase();
    return value === wanted || value.endsWith(`/${wanted}`);
  });
}

/** The levels at or below the grant's highest, safest first. */
function levelsUpTo(highest: AgentGrantLevel): ReadonlyArray<PermissionMode> {
  const order: ReadonlyArray<AgentGrantLevel> = [
    "plan",
    "ask-first",
    "accept-edits",
    "auto",
    "full-access",
  ];
  return order
    .slice(0, order.indexOf(highest) + 1)
    .filter((level) => (AGENT_GRANT_LEVELS as ReadonlyArray<string>).includes(level));
}

function codeAccessAllowed(
  highest: AgentGrantLevel,
  executionPolicy: unknown,
  autoApprove: unknown,
): boolean {
  return levelsUpTo(highest).some((level) => {
    const access = threadAccessOf(level);
    return (
      access.executionPolicy === executionPolicy && access.autoApprove === (autoApprove === true)
    );
  });
}

function folderThreadAccessAllowed(highest: AgentGrantLevel, access: unknown): boolean {
  return levelsUpTo(highest).some((level) => folderThreadAccessOfPermissionMode(level) === access);
}

function createdThreadId(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const thread = (body as { readonly thread?: { readonly id?: unknown } }).thread;
  return typeof thread?.id === "string" ? thread.id : undefined;
}

/**
 * Whether the product answer names the turn this request started. A Code
 * start that was refused or failed before launch still answers HTTP 200, as
 * does a replay that found an earlier operation's result, so the status alone
 * would record turns that never ran.
 */
function startedTurn(mode: AgentGrantMode, turnKey: string, body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const answer = body as Readonly<Record<string, unknown>>;
  if (mode === THREAD_ROUTE.checkout) {
    return (
      answer["operationId"] === turnKey &&
      (answer["kind"] === "operation-accepted" ||
        (answer["kind"] === "provider-turn-state" && answer["admission"] === undefined))
    );
  }
  // Work answers `accepted` with the turn it started, and `ambiguous` when it
  // cannot tell whether the turn started; only the first names a turn.
  // Chat answers `turn-created` with the turn, also when replaying one.
  const turn = answer["turn"];
  return (
    answer["kind"] === (mode === THREAD_ROUTE.folder ? "accepted" : "turn-created") &&
    typeof turn === "object" &&
    turn !== null &&
    (turn as Readonly<Record<string, unknown>>)[
      mode === THREAD_ROUTE.folder ? "turnId" : "submissionId"
    ] === turnKey
  );
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function refused(message: string): GuardResult {
  return { kind: "refused", message };
}

function refusal(status: number, message: string): LocalControlResponse {
  return { status, body: { message } };
}

function outsideContentMarkRefusal(): LocalControlResponse {
  return {
    status: 503,
    body: {
      category: "unavailable",
      refusalCode: "outside-content-mark-failed",
      preDispatchRefusal: true,
      message: "Octant could not mark that thread for outside content; nothing was sent.",
    },
  };
}

function parseJson(text: string): unknown {
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
