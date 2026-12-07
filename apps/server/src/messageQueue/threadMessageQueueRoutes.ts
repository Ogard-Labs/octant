import {
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueResult,
  type ThreadMessageQueueReadResult,
  type ThreadMessageQueueScope,
  type WindowId,
} from "@octant/contracts";
import { authenticateRouteWindowId, boundPrincipalIsThePerson } from "../principalRouteContext";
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
      context?: { readonly byPerson?: true },
    ) => Promise<ThreadMessageQueueResult>;
  };
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
  /**
   * Marks a message the person queued, so the turn it is admitted as counts
   * as theirs for the usage-limit defaults.
   */
  readonly noteQueuedByPerson?: (messageId: string, threadId: string) => void;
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
        return response(await deps.service.read(windowId, scope), 200, origin);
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
    const person = boundPrincipalIsThePerson(request);
    if (!person) decoded = withoutTypedClaim(decoded);
    // Before the enqueue, which may admit the message at once: a local
    // window or a device the person paired, never an outside agent's grant,
    // a device only the hub introduced, or the host.
    if (person && decoded.kind === "enqueue")
      deps.noteQueuedByPerson?.(String(decoded.messageId), String(decoded.scope.threadId));
    try {
      const outcome = person
        ? await deps.service.execute(windowId, decoded, { byPerson: true })
        : await deps.service.execute(windowId, decoded);
      return response(outcome, 200, origin);
    } catch {
      return response({ error: "Queue could not be updated." }, 503, origin);
    }
  };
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
