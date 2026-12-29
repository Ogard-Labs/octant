import { randomBytes } from "node:crypto";
import { AGENT_OAUTH_ROUTES, AGENT_OAUTH_SCOPE, AGENT_PROOF_HEADER } from "@octant/contracts";
import {
  AGENT_MCP_TOOLS,
  agentToolList,
  callAgentTool,
  formatAgentToolResponse,
  initializeResult,
  type ToolAnswer,
} from "@octant/cli/agent-tools";
import { remoteAccessPausedResponse } from "../remote/remoteHttpAuthentication";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import type { AgentAccessService } from "./agentAccessService";
import type { AgentMutationReceiptService } from "./agentMutationReceiptService";
import {
  agentToolPolicy,
  createAgentSession,
  type AgentSessionDependencies,
} from "./agentAccessSession";

import {
  eventFailure,
  modernAgentMcp,
  validateEventHeaders,
  type AgentEventRoutes,
} from "./agentEventRoutes";

export const AGENT_ACCESS_LISTENER_ROUTES = {
  claim: "/api/agent-access/claim",
  mcp: "/api/agent-access/mcp",
} as const;

export const MAX_AGENT_MCP_BODY_BYTES = 262_144;
export const MAX_AGENT_MCP_RESPONSE_BYTES = 1_048_576;
const KEEPALIVE_MS = 5_000;

type JsonObject = Readonly<Record<string, unknown>>;

export interface AgentAccessListenerRouteOptions {
  readonly service: AgentAccessService;
  readonly session: AgentSessionDependencies;
  readonly mutationReceipts?: AgentMutationReceiptService;
  readonly version: string;
  readonly pollIntervalMs?: number;
  readonly events?: AgentEventRoutes;
  /** Optional secret key for authenticating `list_threads` continuation cursors. */
  readonly cursorKey?: Uint8Array;
  /**
   * Whether remote access is paused, read again once a request's body has
   * arrived: the pause may have been made while it was still uploading,
   * after the gateway read it. The loopback server never passes this; an
   * MCP client on this computer is not remote access.
   */
  readonly remoteAccessPaused?: () => boolean;
}

/**
 * The agent-access routes: `claim`, where an agent's machine offers its new
 * key against a one-time ticket, and `mcp`, the one endpoint an outside agent
 * reaches. The private listener serves both to the LAN-private and Tailscale
 * source classes. The loopback server serves `mcp` alone, to an MCP client on
 * this computer that joined as a bridge does: its key was still claimed over
 * the listener and confirmed by the person, and loopback adds nothing to what
 * the grant allows. Every credential failure is the same 401.
 */
export function createAgentAccessListenerRouteHandler(
  options: AgentAccessListenerRouteOptions,
): (
  request: Request,
  facts?: Pick<RemoteRouteFacts, "sourceClass">,
  pauseSignal?: AbortSignal,
) => Promise<Response | undefined> {
  const cursorKey = options.cursorKey ?? randomBytes(32);
  return async (request, facts, pauseSignal) => {
    const url = new URL(request.url);
    if (
      url.pathname !== AGENT_ACCESS_LISTENER_ROUTES.claim &&
      url.pathname !== AGENT_ACCESS_LISTENER_ROUTES.mcp
    ) {
      return undefined;
    }
    const sourceClass = facts?.sourceClass;
    if (sourceClass === undefined || sourceClass === "unknown") return unauthorized();
    if (sourceClass === "loopback" && url.pathname !== AGENT_ACCESS_LISTENER_ROUTES.mcp) {
      return unauthorized();
    }
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { allow: "POST" } });
    }
    const bytes = await readBody(request, MAX_AGENT_MCP_BODY_BYTES);
    if (bytes === undefined) return Response.json({ error: "too-large" }, { status: 413 });
    // Judged again now the upload has arrived, before the request's grant is
    // read and any tool runs: a pause made while this body streamed refuses
    // it here, the same answer the gateway would have given.
    if (
      sourceClass !== "loopback" &&
      (options.remoteAccessPaused?.() === true || pauseSignal?.aborted === true)
    ) {
      return remoteAccessPausedResponse();
    }

    if (url.pathname === AGENT_ACCESS_LISTENER_ROUTES.claim) {
      const claimed = options.service.claim(parseJson(new TextDecoder().decode(bytes)));
      return claimed.kind === "pending"
        ? Response.json(
            {
              kind: "pending",
              message:
                "Octant holds this key until the person confirms its fingerprint in Settings › Computers & devices › Agent access or with octant agent-access confirm.",
            },
            { status: 202 },
          )
        : unauthorized();
    }

    const proof = request.headers.get(AGENT_PROOF_HEADER);
    const authorization = request.headers.get("authorization");
    // A client with no credential at all is told where to sign in (RFC 9728).
    // Every failed credential still gets the same bare `unauthorized`.
    if (proof === null && authorization === null) {
      return unauthorized({
        "www-authenticate": `Bearer resource_metadata="${url.origin}${AGENT_OAUTH_ROUTES.protectedResource}", scope="${AGENT_OAUTH_SCOPE}"`,
      });
    }
    const authenticated = options.service.authenticate({
      method: request.method,
      pathWithQuery: `${url.pathname}${url.search}`,
      body: bytes,
      proof,
      authorization,
      sourceClass,
      origin: url.origin,
    });
    if (authenticated.kind === "limited") {
      return Response.json(
        { error: "rate-limited" },
        { status: 429, headers: { "retry-after": String(authenticated.retryAfterSeconds) } },
      );
    }
    if (authenticated.kind !== "authenticated") return unauthorized();

    const message = asObject(parseJson(new TextDecoder().decode(bytes)));
    if (message === undefined) return rpc(failure(null, -32700, "Parse error"));
    const id = message["id"];
    const method = message["method"];
    const params = asObject(message["params"]);
    if (typeof id !== "string" && typeof id !== "number") {
      // A notification or a response from the client: nothing to answer.
      return new Response(null, { status: 202 });
    }
    const grant = authenticated.grant;
    const requestSignal =
      pauseSignal === undefined || sourceClass === "loopback"
        ? request.signal
        : AbortSignal.any([request.signal, pauseSignal]);
    const policy = agentToolPolicy(grant, options.session);
    const modern = modernAgentMcp(request, params);
    const events = options.events;
    const access = {
      grantId: String(grant.grantId),
      grantSignal: authenticated.signal,
      allowed: grant.scope.tools.includes("read_thread"),
      readsThreads: () =>
        options.service.readActive(String(grant.grantId))?.scope.tools.includes("read_thread") ===
        true,
      canRead: (threadId: string) => {
        const current = options.service.readActive(String(grant.grantId));
        if (current === undefined || !current.scope.tools.includes("read_thread")) return false;
        const project = options.session.threadProject(threadId);
        return (
          project !== undefined &&
          (project.projectId === undefined || options.service.projectIsActive(project.projectId)) &&
          agentToolPolicy(current, options.session).threadAllowed(threadId)
        );
      },
    };
    const compatibility = events?.compatibility(access) ?? false;
    if (typeof method === "string" && method.startsWith("events/") && events !== undefined) {
      try {
        return await events.handle({
          request,
          requestSignal,
          id,
          method,
          params,
          access,
          compatibility,
        });
      } catch {
        return eventFailure(id, -32603, "Octant could not read thread milestones");
      }
    }
    if (modern && typeof method === "string") {
      const invalid = validateEventHeaders(
        request,
        id,
        method,
        params,
        method === "server/discover" && compatibility,
        method === "tools/call",
      );
      if (invalid !== undefined) return invalid;
    }
    if (method === "server/discover" && events !== undefined) {
      if (!modern && !compatibility) return eventFailure(id, -32020, "HeaderMismatch", 400);
      return events.discover(id, access, options.version);
    }
    if (method === "initialize" && !modern) {
      const initialized = initializeResult(params, options.version);
      return rpc(
        result(
          id,
          compatibility ? { ...initialized, capabilities: { tools: {}, events: {} } } : initialized,
        ),
      );
    }
    const complete = (value: JsonObject) =>
      result(id, modern ? { resultType: "complete", ...value } : value);
    if (method === "ping") return rpc(complete({}));
    if (method === "tools/list") return rpc(complete({ tools: agentToolList(policy) }));
    if (method !== "tools/call") {
      return modern
        ? eventFailure(id, -32601, "Method not found", 404)
        : rpc(failure(id, -32601, "Method not found"));
    }

    const name = params?.["name"];
    if (typeof name !== "string" || !AGENT_MCP_TOOLS.some((tool) => tool["name"] === name)) {
      return rpc(failure(id, -32602, `Unknown tool: ${String(name)}`));
    }
    // A grant revoked while the body uploaded, or since it was read, aborts
    // the signal the tool run binds to; refuse before the tool runs.
    if (authenticated.signal.aborted) return unauthorized();
    const answer = (value: ToolAnswer) => complete(formatAgentToolResponse(value));
    if (!agentToolList(policy).some((tool) => tool["name"] === name)) {
      const denied: ToolAnswer = {
        value:
          name === "add_project"
            ? "Adding a Project stays with the person, at the host."
            : `This agent's grant does not include ${name === "restore_thread" ? "archive_thread" : name}.`,
        isError: true,
        errorCategory: "forbidden",
      };
      return rpc(answer(denied));
    }
    const toolArgs = asObject(params?.["arguments"]) ?? {};
    const deferSseHeaders = typeof toolArgs["idempotencyKey"] === "string";
    const readyToStream = Promise.withResolvers<void>();
    const streamAbort = new AbortController();
    const signal = AbortSignal.any([authenticated.signal, requestSignal, streamAbort.signal]);
    const call = callAgentTool(name, toolArgs, {
      openSession: async () => createAgentSession({ grant, signal, deps: options.session }),
      signal,
      policy,
      ...(options.mutationReceipts === undefined
        ? {}
        : { mutationReceipts: options.mutationReceipts.portForGrant(grant) }),
      ...(deferSseHeaders ? { onReadyToStream: () => readyToStream.resolve() } : {}),
      cursorKey,
      includeLocalDeepLinks: sourceClass === "loopback",
      ...(options.pollIntervalMs === undefined ? {} : { pollIntervalMs: options.pollIntervalMs }),
    }).catch((error: unknown): ToolAnswer => ({
      value: `Octant could not finish this call: ${error instanceof Error ? error.message : String(error)}`,
      isError: true,
      errorCategory: "failed",
    }));
    if (!(request.headers.get("accept") ?? "").includes("text/event-stream")) {
      const resolved = await call;
      if (resolved.unauthorized === true || authenticated.signal.aborted) return unauthorized();
      return rpc(answer(resolved));
    }
    // For idempotent calls over SSE (including signed bridge coalescing), do not
    // commit HTTP 200 SSE headers until authorization and coalescing resolve so
    // a grant revoked in flight returns HTTP 401 unauthorized instead of 200 SSE.
    if (deferSseHeaders) {
      const gate = await Promise.race([
        call.then((resolved) => ({ kind: "done" as const, resolved })),
        readyToStream.promise.then(() => ({ kind: "stream" as const })),
      ]);
      if (gate.kind === "done") {
        if (gate.resolved.unauthorized === true || authenticated.signal.aborted) {
          return unauthorized();
        }
        return new Response(`event: message\ndata: ${JSON.stringify(answer(gate.resolved))}\n\n`, {
          status: 200,
          headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
        });
      }
      if (authenticated.signal.aborted) return unauthorized();
    }
    // A waiting call can outlast the server's idle limit, so the answer comes
    // as one server-sent event after comment frames that keep the line open.
    const encoder = new TextEncoder();
    let closed = false;
    let keepalive: ReturnType<typeof setInterval> | undefined;
    let onRevoked: (() => void) | undefined;
    const stopKeepalive = () => {
      if (keepalive !== undefined) {
        clearInterval(keepalive);
        keepalive = undefined;
      }
    };
    const cleanup = () => {
      stopKeepalive();
      if (onRevoked !== undefined) {
        authenticated.signal.removeEventListener("abort", onRevoked);
        onRevoked = undefined;
      }
    };
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const finish = (payload: JsonObject) => {
          cleanup();
          if (closed) return;
          closed = true;
          try {
            controller.enqueue(
              encoder.encode(`event: message\ndata: ${JSON.stringify(payload)}\n\n`),
            );
            controller.close();
          } catch {
            // The client disconnected before the final frame was written.
          }
        };
        onRevoked = () => {
          finish(failure(id, -32001, "unauthorized"));
        };
        if (authenticated.signal.aborted) {
          onRevoked();
          return;
        }
        authenticated.signal.addEventListener("abort", onRevoked, { once: true });
        keepalive = setInterval(() => {
          if (closed) {
            cleanup();
            return;
          }
          try {
            controller.enqueue(encoder.encode(": keepalive\n\n"));
          } catch {
            closed = true;
            cleanup();
            streamAbort.abort();
          }
        }, KEEPALIVE_MS);
        keepalive.unref?.();
        void call
          .then((value) => {
            finish(
              value.unauthorized === true || authenticated.signal.aborted
                ? failure(id, -32001, "unauthorized")
                : answer(value),
            );
          })
          .catch(() => {
            cleanup();
            if (closed) return;
            closed = true;
            try {
              controller.close();
            } catch {
              // Stream already closed or errored.
            }
          });
      },
      cancel() {
        closed = true;
        cleanup();
        streamAbort.abort();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
    });
  };
}

async function readBody(request: Request, limit: number): Promise<Uint8Array | undefined> {
  const buffer = new Uint8Array(
    await request.arrayBuffer().catch(() => new ArrayBuffer(limit + 1)),
  );
  return buffer.byteLength > limit ? undefined : buffer;
}

function rpc(message: JsonObject): Response {
  return Response.json(message, { status: 200, headers: { "cache-control": "no-store" } });
}

function unauthorized(headers: Readonly<Record<string, string>> = {}): Response {
  return Response.json({ error: "unauthorized" }, { status: 401, headers });
}

function result(id: string | number, value: JsonObject): JsonObject {
  return { jsonrpc: "2.0", id, result: value };
}

function failure(id: string | number | null, code: number, message: string): JsonObject {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function asObject(value: unknown): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}
