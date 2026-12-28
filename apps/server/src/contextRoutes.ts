import { type ThreadStream } from "@octant/contracts/thread-route";
import type { EventActor } from "@octant/contracts";
import { Schema } from "effect";
import { boundPrincipalIsRestricted } from "./principalRouteContext";
import {
  decodeContextCommand,
  decodeContextInspectorRequest,
  decodeContextSubjectRef,
  type ContextCommand,
  type ContextCommandResult,
  type ContextCompactionState,
  type ContextFailure,
  type ContextInspectorSnapshot,
  type ContextSubjectRef,
  type WindowId,
  decodeTaskAccessQuery,
  decodeTaskAccessSnapshot,
  type TaskAccessSnapshot,
} from "@octant/contracts";
import { resolveLocalWindowPrincipal } from "./clientPrincipal";
import { ContextHarnessError } from "./context/contextHarnessService";
import type { ContextCompactionRefusal } from "./context/sessionCompaction";
import { HOST_DRAINING_REFUSAL } from "./hostDrain";
import { eventActorForPrincipal } from "./principalEventActor";
import { readPrincipalRouteContext } from "./principalRouteContext";
import { authenticateProjectRequest } from "./projectBindingRoutes";
import { isLoopbackHostname } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

const DEFAULT_BODY_LIMIT = 1_048_576;
const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";

/** Who is asking: a local window, or a paired device the dispatch boundary forwarded. */
export type ContextRoutePrincipal = "local-window" | "remote-device";

export interface ContextRouteService {
  readonly taskAccess?: (
    subject: ContextSubjectRef,
    principal: ContextRoutePrincipal,
    windowId: WindowId,
  ) => TaskAccessSnapshot | undefined;
  readonly inspect: (
    subject: ContextSubjectRef,
    afterSequence: number | undefined,
    principal: ContextRoutePrincipal,
  ) => ContextInspectorSnapshot;
  /**
   * `windowId` is the window that sent the command, already shown to be able
   * to open its subject's thread.
   */
  readonly execute: (
    command: ContextCommand,
    principal: ContextRoutePrincipal,
    windowId: WindowId,
    /** The paired device that sent the command, when one did. */
    deviceActor?: EventActor,
  ) => ContextCommandResult | ContextCompactionRefusal;
  /** Whether the caller may compact the thread now, and its latest compaction. */
  readonly compactionState: (
    subject: ContextSubjectRef,
    principal: ContextRoutePrincipal,
  ) => ContextCompactionState;
}

export interface ContextRouteDependencies {
  readonly service: ContextRouteService;
  /**
   * Whether this window can open the thread, archived or not: the same read
   * authority that lets it see the thread's kept images and captures.
   */
  readonly windowCanOpenThread: (
    windowId: WindowId,
    threadKind: ThreadStream,
    threadId: string,
  ) => Promise<boolean>;
  /**
   * Whether this window can open the Project, by the rule that decides which
   * of its threads it can open. Only inspect reads a Project's own subject.
   */
  readonly windowCanOpenProject: (windowId: WindowId, projectId: string) => Promise<boolean>;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly maxRequestBodySize?: number;
  readonly now?: () => number;
}

export function createContextRouteHandler(dependencies: ContextRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const bodyLimit = dependencies.maxRequestBodySize ?? DEFAULT_BODY_LIMIT;
  const windowCanOpenSubject = async (
    windowId: WindowId,
    subject: ContextSubjectRef,
  ): Promise<boolean> => {
    const threadKind = String(subject.aggregateType);
    return threadKind === "thread.text" ||
      threadKind === "thread.folder" ||
      threadKind === "thread.checkout"
      ? dependencies.windowCanOpenThread(windowId, threadKind, String(subject.aggregateId))
      : false;
  };
  /**
   * Inspect reads what a window could read by opening the subject: a thread
   * it can open, or a Project it can open. A paired device is judged the same
   * way under its own scope, which reaches only what its overview reads do.
   */
  const windowCanInspectSubject = (
    windowId: WindowId,
    subject: ContextSubjectRef,
  ): Promise<boolean> =>
    String(subject.aggregateType) === "project"
      ? dependencies.windowCanOpenProject(windowId, String(subject.aggregateId))
      : windowCanOpenSubject(windowId, subject);
  /**
   * A read, so it is a GET naming its thread in the query. It answers only a
   * window that can open the thread, the rule a compaction command passes, and
   * passes a paired device through so the service refuses it `remote-client`.
   */
  const compactionState = async (
    request: Request,
    url: URL,
    origin: string | null,
  ): Promise<Response> => {
    if (request.method !== "GET") {
      return failure("invalid", "HTTP method is not supported for this route.", 400, origin);
    }
    const subject = readSubjectQuery(url);
    if (subject === undefined) {
      return failure("invalid", "Context request is invalid.", 400, origin);
    }
    let windowId: WindowId;
    try {
      windowId = authenticateProjectRequest({
        request,
        body: undefined,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failure("unauthorized", "Context request is unauthorized.", 401, origin);
      }
      return failure("invalid", "Context request is invalid.", 400, origin);
    }
    if (!(await windowCanOpenSubject(windowId, subject))) {
      return failure(
        "unauthorized",
        "Context subject is not available to this window.",
        403,
        origin,
      );
    }
    try {
      const answer = response(
        dependencies.service.compactionState(subject, requestPrincipal(request)),
        200,
        origin,
      );
      // A GET may otherwise be kept by a cache, and this answer changes with
      // every turn and compaction.
      answer.headers.set("cache-control", "no-store");
      return answer;
    } catch (error) {
      if (error instanceof ContextHarnessError) return harnessFailure(error, origin);
      return failure("unavailable", "Octant Context service is unavailable.", 503, origin);
    }
  };
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const isInspect = url.pathname === "/api/context/inspect";
    const isCommand = url.pathname === "/api/context/commands";
    const isCompaction = url.pathname === "/api/context/compaction";
    if (!isInspect && !isCommand && !isCompaction) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failure("invalid", "Context API requests must use loopback.", 400, null);
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failure("invalid", "Renderer origin is not allowed.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (isCompaction) {
      return compactionState(request, url, origin);
    }
    if (url.search !== "") {
      return failure("invalid", "Context request is invalid.", 400, origin);
    }
    if (request.method !== "POST") {
      return failure("invalid", "HTTP method is not supported for this route.", 400, origin);
    }

    const decoded = await readJson(request, bodyLimit);
    if (decoded.kind === "too-large") {
      return failure("invalid", "Request body is too large.", 413, origin);
    }
    if (decoded.kind === "invalid") {
      return failure("invalid", "Request body must be valid JSON.", 400, origin);
    }
    let windowId: WindowId;
    try {
      windowId = authenticateProjectRequest({
        request,
        body: decoded.value,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failure("unauthorized", "Context request is unauthorized.", 401, origin);
      }
      return failure("invalid", "Context request is invalid.", 400, origin);
    }
    const principal = requestPrincipal(request);

    try {
      if (isInspect) {
        if (
          typeof decoded.value === "object" &&
          decoded.value !== null &&
          "view" in decoded.value &&
          decoded.value.view === "task-access"
        ) {
          const input = decodeTaskAccessQuery(decoded.value);
          if (!(await windowCanInspectSubject(windowId, input.subject)))
            return failure(
              "unauthorized",
              "Context subject is not available to this window.",
              403,
              origin,
            );
          // This read may wait on Project admission. A prior bound transport
          // context does not keep a revoked local capability alive afterward.
          if (principal === "local-window") {
            try {
              const fresh = resolveLocalWindowPrincipal({
                request,
                store: dependencies.windowAuthorityStore,
                now: now(),
                body: decoded.value,
              });
              if (fresh.windowId !== windowId) throw new Error("changed");
            } catch {
              return failure("unauthorized", "Context request is unauthorized.", 401, origin);
            }
          }
          if (readPrincipalRouteContext(request)?.abortSignal?.aborted || request.signal.aborted)
            return failure("unauthorized", "Context request is unauthorized.", 401, origin);
          const facts = dependencies.service.taskAccess?.(input.subject, principal, windowId);
          if (facts === undefined)
            return failure("unavailable", "Task access facts are unavailable.", 503, origin);
          if (
            facts.subject.aggregateType !== input.subject.aggregateType ||
            String(facts.subject.aggregateId) !== String(input.subject.aggregateId)
          )
            return failure("unavailable", "Task access facts are unavailable.", 503, origin);
          const answer = response(decodeTaskAccessSnapshot(facts), 200, origin);
          answer.headers.set("cache-control", "no-store");
          return answer;
        }
        const input = decodeContextInspectorRequest(decoded.value);
        // Refused in the same words whether the subject is unknown or only
        // out of reach, so a refusal says nothing about what exists.
        if (!(await windowCanInspectSubject(windowId, input.subject))) {
          return failure(
            "unauthorized",
            "Context subject is not available to this window.",
            403,
            origin,
          );
        }
        try {
          return response(
            dependencies.service.inspect(input.subject, input.afterSequence, principal),
            200,
            origin,
          );
        } catch (error) {
          if (error instanceof ContextHarnessError && error.category === "not-planned") {
            return response({ kind: "not-planned", subject: input.subject }, 200, origin);
          }
          throw error;
        }
      }
      const command = decodeContextCommand(decoded.value);
      // A command changes what a thread sends to its model, so it is the
      // thread's own window that issues it. A subject that is not a thread
      // this window can open, or not a thread at all, is refused before it can
      // have any effect.
      if (!(await windowCanOpenSubject(windowId, command.subject))) {
        return failure(
          "unauthorized",
          "Context subject is not available to this window.",
          403,
          origin,
        );
      }
      // The ledger journals its own actor for a local window. A device the
      // host's own person paired is judged as one, so it is named here and the
      // journal still tells the two apart; any other device is refused.
      const sender = readPrincipalRouteContext(request)?.principal;
      const result =
        principal === "local-window" && sender?.kind === "remote-device"
          ? dependencies.service.execute(
              command,
              principal,
              windowId,
              eventActorForPrincipal(sender),
            )
          : dependencies.service.execute(command, principal, windowId);
      if (result.kind === "compaction-refused") {
        return response(
          {
            category: "compaction-refused",
            message:
              result.reason === "host-draining"
                ? HOST_DRAINING_REFUSAL
                : "Octant cannot compact this session now.",
            reason: result.reason,
          } satisfies ContextFailure,
          409,
          origin,
        );
      }
      return response(result, 200, origin);
    } catch (error) {
      if (error instanceof ContextHarnessError) return harnessFailure(error, origin);
      if (isDecodeError(error)) {
        return failure("invalid", "Context request is invalid.", 400, origin);
      }
      return failure("unavailable", "Octant Context service is unavailable.", 503, origin);
    }
  };
}

function requestPrincipal(request: Request): ContextRoutePrincipal {
  // A device the host's own person paired is judged as a local window is.
  return boundPrincipalIsRestricted(request) ? "remote-device" : "local-window";
}

/** The thread a compaction read names, from exactly two query parameters. */
function readSubjectQuery(url: URL): ContextSubjectRef | undefined {
  const keys = [...url.searchParams.keys()];
  if (
    keys.length !== 2 ||
    url.searchParams.getAll("aggregateType").length !== 1 ||
    url.searchParams.getAll("aggregateId").length !== 1
  ) {
    return undefined;
  }
  try {
    return decodeContextSubjectRef({
      aggregateType: url.searchParams.get("aggregateType"),
      aggregateId: url.searchParams.get("aggregateId"),
    });
  } catch {
    return undefined;
  }
}

function harnessFailure(error: ContextHarnessError, origin: string | null): Response {
  switch (error.category) {
    case "stale":
      return failure("stale", "Reload context before retrying.", 409, origin);
    case "blocked":
      return failure("blocked", "Context update is blocked by the safe budget.", 409, origin);
    case "invalid":
      return failure("invalid", "Context request is invalid.", 400, origin);
    case "not-planned":
      return failure("not-planned", "This thread has no context plan yet.", 404, origin);
    case "unavailable":
      return failure("unavailable", "Octant Context service is unavailable.", 503, origin);
  }
}

async function readJson(
  request: Request,
  maxBytes: number,
): Promise<{ kind: "ok"; value: unknown } | { kind: "invalid" } | { kind: "too-large" }> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { kind: "too-large" };
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) return { kind: "too-large" };
  try {
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid" };
  }
}

function isDecodeError(error: unknown): boolean {
  return Schema.isSchemaError(error);
}

function response(body: unknown, status: number, origin: string | null): Response {
  return Response.json(body, { status, headers: corsHeaders(origin) });
}

function failure(
  category: ContextFailure["category"],
  message: string,
  status: number,
  origin: string | null,
): Response {
  return response({ category, message }, status, origin);
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    vary: "Origin",
  });
  if (origin !== null && isAllowedOrigin(origin)) {
    headers.set("access-control-allow-origin", origin);
  }
  return headers;
}

function isAllowedOrigin(origin: string): boolean {
  if (origin === "file://") return true;
  try {
    const url = new URL(origin);
    return (
      origin === url.origin &&
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}
