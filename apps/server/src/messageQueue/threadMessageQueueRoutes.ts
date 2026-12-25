import {
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  type MessageSender,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueResult,
  type ThreadMessageQueueReadResult,
  type ThreadMessageQueueScope,
  type WindowId,
} from "@octant/contracts";
import {
  authenticateRouteWindowId,
  boundMessageSender,
  boundPrincipalIsAgent,
  boundPrincipalIsHubIntroduced,
  boundPrincipalIsThePerson,
  readPrincipalRouteContext,
} from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";

const MAX_BODY_BYTES = 1024 * 1024 + 4096;

export interface ThreadMessageQueueRouteDependencies {
  readonly service: {
    readonly read: (
      windowId: WindowId,
      scope: ThreadMessageQueueScope,
    ) => Promise<ThreadMessageQueueReadResult>;
    readonly execute: (
      windowId: WindowId,
      command: ThreadMessageQueueCommand,
      sender?: MessageSender,
    ) => Promise<ThreadMessageQueueResult>;
  };
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
  /**
   * A message was sent now, into the running turn or as the next one, by a
   * caller that is not an agent's grant. The listener decides what that
   * sender may close; it never changes the command's answer.
   */
  readonly onMessageSent?: (sent: ThreadMessageSentNow) => void;
  /** A person's message was taken into the thread, now or for a later turn. */
  readonly onPersonWrote?: (scope: ThreadMessageQueueScope) => void;
}

export interface ThreadMessageSentNow {
  readonly scope: ThreadMessageQueueScope;
  readonly windowId: WindowId;
  readonly hubIntroduced: boolean;
}

export function createThreadMessageQueueRouteHandler(deps: ThreadMessageQueueRouteDependencies) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (
      url.pathname !== "/api/thread-message-queue" &&
      url.pathname !== "/api/thread-message-queue/commands"
    )
      return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname) || !allowedOrigin(origin))
      return response({ error: "Queue request origin is not allowed." }, 400, null);
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: headers(origin) });
    const read = request.method === "GET" && url.pathname === "/api/thread-message-queue";
    const command =
      request.method === "POST" && url.pathname === "/api/thread-message-queue/commands";
    if (!read && !command)
      return response({ error: "Queue method is not supported." }, 405, origin);
    let windowId: WindowId;
    try {
      windowId = authenticateRouteWindowId({
        request,
        store: deps.windowAuthorityStore,
        now: (deps.now ?? Date.now)(),
      });
    } catch (error) {
      return response(
        { error: "Queue request is unauthorized." },
        error instanceof WindowAuthorityError ? 401 : 400,
        origin,
      );
    }
    if (read) {
      let scope: ThreadMessageQueueScope;
      try {
        if (url.searchParams.size !== 2)
          return response({ error: "Queue target is invalid." }, 400, origin);
        scope = decodeThreadMessageQueueScope({
          mode: url.searchParams.get("mode"),
          threadId: url.searchParams.get("threadId"),
        });
      } catch {
        return response({ error: "Queue target is invalid." }, 400, origin);
      }
      try {
        const result = await deps.service.read(windowId, scope);
        return response(visibleQueue(request, result), 200, origin);
      } catch {
        return response({ error: "Queue could not be read." }, 503, origin);
      }
    }
    if (url.search !== "")
      return response({ error: "Queue command target is invalid." }, 400, origin);
    const body = await readBoundedBody(request);
    if (body.status === "too-large")
      return response({ error: "Queue command is too large." }, 413, origin);
    if (body.status !== "ready")
      return response({ error: "Queue command is invalid." }, 400, origin);
    let decoded: ThreadMessageQueueCommand;
    try {
      decoded = decodeThreadMessageQueueCommand(body.value);
    } catch {
      return response({ error: "Queue command is invalid." }, 400, origin);
    }
    // The claim that the person typed a message is believed only from the
    // person's own window or paired device; from any other caller it is dropped.
    if (!boundPrincipalIsThePerson(request)) {
      if ("questionId" in decoded)
        return response(
          { error: "Only the person can answer or dismiss this question." },
          403,
          origin,
        );
      decoded = withoutTypedClaim(decoded);
    }
    let outcome: ThreadMessageQueueResult;
    try {
      outcome = await deps.service.execute(windowId, decoded, boundMessageSender(request).sender);
    } catch {
      return response({ error: "Queue could not be updated." }, 503, origin);
    }
    // Any message a person writes, now or for a later turn, cancels a move
    // the thread's agent asked for that still waits for the turn to end.
    if (personWrote(decoded, outcome) && !boundPrincipalIsAgent(request)) {
      try {
        deps.onPersonWrote?.(decoded.scope);
      } catch {
        // What a written message cancels never decides whether it was taken.
      }
    }
    if (sentNow(decoded, outcome) && !boundPrincipalIsAgent(request)) {
      try {
        deps.onMessageSent?.({
          scope: decoded.scope,
          windowId,
          hubIntroduced: boundPrincipalIsHubIntroduced(request),
        });
      } catch {
        // What a sent message closes never decides whether it was sent.
      }
    }
    return response(visibleQueue(request, refusalForCaller(request, outcome)), 200, origin);
  };
}

/**
 * A refusal as its caller can read it. This computer's windows ship with the
 * host and read `artifact-command`; a paired device's app may predate that
 * reason, which it could not decode, so it gets the nearest one every app
 * knows, `invalid-payload`, with the same message naming the artifact.
 */
function refusalForCaller(
  request: Request,
  result: ThreadMessageQueueResult,
): ThreadMessageQueueResult {
  if (result.status !== "refused" || result.reason !== "artifact-command") return result;
  const principal = readPrincipalRouteContext(request)?.principal;
  if (principal === undefined || principal.kind === "local-window") return result;
  return { ...result, reason: "invalid-payload" };
}

/** Other readers can see the ordinary transcript without a reply control. */
function visibleQueue(
  request: Request,
  result: ThreadMessageQueueResult | ThreadMessageQueueReadResult,
) {
  if (
    result.status === "refused" ||
    result.snapshot.question === undefined ||
    boundPrincipalIsThePerson(request)
  )
    return result;
  const { question: _question, ...snapshot } = result.snapshot;
  return { ...result, snapshot };
}

/**
 * A message that goes now: offered to the running turn or sent as the next
 * one, into a queue that is neither paused nor held. A message kept for the
 * next turn waits behind whatever the turn still asks.
 */
function sentNow(command: ThreadMessageQueueCommand, outcome: ThreadMessageQueueResult): boolean {
  if (outcome.status !== "applied") return false;
  if (outcome.snapshot.paused || outcome.snapshot.holdReason !== undefined) return false;
  return (
    (command.kind === "enqueue" && command.timing === undefined) || command.kind === "send-now"
  );
}

/** A message the person wrote into the thread was taken, whenever it is sent. */
function personWrote(
  command: ThreadMessageQueueCommand,
  outcome: ThreadMessageQueueResult,
): boolean {
  return (
    outcome.status === "applied" && (command.kind === "enqueue" || command.kind === "send-now")
  );
}

/** The command as it stood with no claim that a person typed the message. */
export function withoutTypedClaim(command: ThreadMessageQueueCommand): ThreadMessageQueueCommand {
  if (command.kind === "enqueue") {
    const { typedByPerson: _typed, ...payload } = command.payload;
    return { ...command, payload } as ThreadMessageQueueCommand;
  }
  if (command.kind === "edit") {
    const { typedByPerson: _typed, ...rest } = command;
    return rest as ThreadMessageQueueCommand;
  }
  return command;
}

async function readBoundedBody(
  request: Request,
): Promise<
  | { readonly status: "ready"; readonly value: unknown }
  | { readonly status: "invalid" | "too-large" }
> {
  if (request.body === null) return { status: "invalid" };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        return { status: "too-large" };
      }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return { status: "ready", value };
  } catch {
    return { status: "invalid" };
  } finally {
    reader.releaseLock();
  }
}

function allowedOrigin(origin: string | null): boolean {
  return origin === null || isAllowedRendererOrigin(origin);
}
function headers(origin: string | null): Record<string, string> {
  return {
    "content-type": "application/json",
    "cache-control": "no-store",
    ...loopbackCorsHeaders(
      origin,
      "GET, POST, OPTIONS",
      "content-type, x-octant-window-capability",
    ),
  };
}
function response(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}
