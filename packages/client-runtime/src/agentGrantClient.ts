import {
  AgentAccessResult,
  AgentOAuthSignInAnswer,
  AgentThreadAttributions,
  decodeHostAnswer,
  type AgentAccessCommand,
  type AgentGrantRevokeRequest,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";

export interface AgentGrantClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export class AgentGrantClientFailure extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AgentGrantClientFailure";
    this.status = status;
  }
}

/**
 * What a local window and a paired device both ask about outside agents: the
 * grants, ending one, and which threads each agent started. A device the
 * host's own person paired also sends every grant command (make, change,
 * connection codes, keys) through `command`; a local window sends those
 * through the desktop bridge, and the host refuses `command` from it and from
 * every other device session.
 */
export interface AgentGrantClient {
  grants(signal?: AbortSignal): Promise<AgentAccessResult>;
  revoke(request: AgentGrantRevokeRequest): Promise<AgentAccessResult>;
  threads(signal?: AbortSignal): Promise<AgentThreadAttributions>;
  command(command: AgentAccessCommand): Promise<AgentAccessResult>;
}

export function createAgentGrantClient(options: AgentGrantClientOptions): AgentGrantClient {
  const fetch = bindFetchPort(options.fetch);
  const get = async (path: string, signal: AbortSignal | undefined): Promise<unknown> =>
    send(fetch, new URL(path, options.baseUrl).toString(), {
      method: "GET",
      redirect: "error",
      headers: { "x-octant-window-capability": options.windowCapability },
      ...(signal === undefined ? {} : { signal }),
    });
  return {
    async grants(signal) {
      return decodeHostAnswer(AgentAccessResult)(await get("/api/agent-grants", signal));
    },
    async threads(signal) {
      return decodeHostAnswer(AgentThreadAttributions)(
        await get("/api/agent-grants/threads", signal),
      );
    },
    async revoke(request) {
      const body = await send(
        fetch,
        new URL("/api/agent-grants/revoke", options.baseUrl).toString(),
        {
          method: "POST",
          redirect: "error",
          headers: {
            "x-octant-window-capability": options.windowCapability,
            "content-type": "application/json",
          },
          body: JSON.stringify(request),
        },
        // The host answers a refused revoke with 409 and the refusal, which
        // says why (the grant is gone or already revoked).
        true,
      );
      return decodeHostAnswer(AgentAccessResult)(body);
    },
    async command(command) {
      const body = await send(
        fetch,
        new URL("/api/agent-grants/commands", options.baseUrl).toString(),
        {
          method: "POST",
          redirect: "error",
          headers: {
            "x-octant-window-capability": options.windowCapability,
            "content-type": "application/json",
          },
          body: JSON.stringify(command),
        },
        // A refused command (stale, not found, invalid) is answered with 409
        // and the refusal, which says why.
        true,
      );
      return decodeHostAnswer(AgentAccessResult)(body);
    },
  };
}

/**
 * A paired browser's answers to an app's pending sign-in. Reading and denying
 * are open to any device the host's person paired; approving is for one at
 * Full, and the host refuses it from any other.
 */
export interface AgentSignInClient {
  read(requestId: string): Promise<AgentOAuthSignInAnswer>;
  deny(requestId: string): Promise<AgentOAuthSignInAnswer>;
  approve(requestId: string, grantId: string): Promise<AgentOAuthSignInAnswer>;
}

export function createAgentSignInClient(options: AgentGrantClientOptions): AgentSignInClient {
  const fetch = bindFetchPort(options.fetch);
  const post = async (path: string, request: unknown): Promise<AgentOAuthSignInAnswer> =>
    decodeHostAnswer(AgentOAuthSignInAnswer)(
      await send(
        fetch,
        new URL(path, options.baseUrl).toString(),
        {
          method: "POST",
          redirect: "error",
          headers: {
            "x-octant-window-capability": options.windowCapability,
            "content-type": "application/json",
          },
          body: JSON.stringify(request),
        },
        // An expired or unknown request is answered with 409 and the refusal.
        true,
      ),
    );
  return {
    read: (requestId) => post("/api/agent-grants/sign-in-requests/read", { requestId }),
    deny: (requestId) => post("/api/agent-grants/sign-in-requests/deny", { requestId }),
    approve: (requestId, grantId) =>
      post("/api/agent-grants/sign-in-requests/approve", { requestId, grantId }),
  };
}

async function send(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  refusalIsAnswer = false,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new AgentGrantClientFailure("Agent access is unavailable.", 0);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new AgentGrantClientFailure("Agent access is unavailable.", response.status);
  }
  if (response.ok || (refusalIsAnswer && response.status === 409)) return body;
  const message =
    typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
      ? body.error
      : "Agent access is unavailable.";
  throw new AgentGrantClientFailure(message, response.status);
}
