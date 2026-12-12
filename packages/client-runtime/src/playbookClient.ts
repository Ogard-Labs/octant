import {
  decodePlaybookCommandResult,
  decodePlaybookLimitsView,
  decodePlaybooksView,
  type PlaybookCommandResult,
  type PlaybookLimitsView,
  type PlaybookPersonCommand,
  type PlaybooksView,
} from "@octant/contracts/playbook";
import { bindFetchPort } from "./bindFetchPort";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * A window on this host reaches the loopback listener with its capability; a
 * device the host's person paired goes through its authenticated remote
 * transport, and the host journals what it changes as that device.
 */
export type PlaybookClientOptions =
  | {
      readonly baseUrl: string;
      readonly fetch: typeof globalThis.fetch;
      readonly windowCapability: string;
    }
  | { readonly transport: MobileRemoteTransport };

export interface PlaybookClient {
  /** A coordinator's runs and its Project's playbooks. */
  read(threadId: string, signal?: AbortSignal): Promise<PlaybooksView>;
  /** The person's playbook limits, with the version a change must name. */
  limits(signal?: AbortSignal): Promise<PlaybookLimitsView>;
  /** A refusal comes back as a value with the host's reason, never as a throw. */
  execute(command: PlaybookPersonCommand): Promise<PlaybookCommandResult>;
}

/** The host could not be reached, or answered with something that is not a playbook answer. */
export class PlaybookClientFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "PlaybookClientFailure";
  }
}

/**
 * Client for the person's side of coordinator playbooks. The host decides who
 * may change what; this only carries the caller's credential and decodes what
 * the host answers.
 */
export function createPlaybookClient(options: PlaybookClientOptions): PlaybookClient {
  const send = "transport" in options ? remoteSend(options.transport) : loopbackSend(options);

  function answer<T>(reply: { status: number; body: unknown }, decode: (value: unknown) => T): T {
    if (reply.status < 200 || reply.status >= 300) {
      throw new PlaybookClientFailure(
        errorText(reply.body) ?? "Playbooks are unavailable.",
        reply.status,
      );
    }
    try {
      return decode(reply.body);
    } catch {
      throw new PlaybookClientFailure("Octant's playbook answer could not be read.", reply.status);
    }
  }

  return {
    async read(threadId, signal) {
      const reply = await send({
        method: "GET",
        path: "/api/playbooks",
        query: `threadId=${encodeURIComponent(threadId)}`,
        ...(signal === undefined ? {} : { signal }),
      });
      return answer(reply, decodePlaybooksView);
    },
    async limits(signal) {
      const reply = await send({
        method: "GET",
        path: "/api/playbooks/limits",
        ...(signal === undefined ? {} : { signal }),
      });
      return answer(reply, decodePlaybookLimitsView);
    },
    async execute(command) {
      let reply: { status: number; body: unknown };
      try {
        reply = await send({
          method: "POST",
          path: "/api/playbooks/commands",
          body: JSON.stringify(command),
        });
      } catch (error) {
        return {
          status: "refused",
          error: "unreachable",
          message: error instanceof Error ? error.message : "Playbooks are unavailable.",
        };
      }
      try {
        return decodePlaybookCommandResult(reply.body);
      } catch {
        // Every refusal is a value: one the host did not word as a playbook
        // answer still says what it said, or that it could not be made.
        return {
          status: "refused",
          error: reply.status === 0 ? "unreachable" : `http-${String(reply.status)}`,
          message: errorText(reply.body) ?? "The playbook change could not be made.",
        };
      }
    },
  };
}

interface PlaybookRequest {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly query?: string;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

type PlaybookSend = (request: PlaybookRequest) => Promise<{ status: number; body: unknown }>;

function loopbackSend(options: {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}): PlaybookSend {
  const base = new URL(options.baseUrl);
  if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(base.hostname)) {
    throw new PlaybookClientFailure("Playbook base URL must be loopback.", 0);
  }
  const fetch = bindFetchPort(options.fetch);
  return async (request) => {
    const url = new URL(request.path, options.baseUrl);
    if (request.query !== undefined) url.search = request.query;
    return reply(() =>
      fetch(url.toString(), {
        method: request.method,
        headers: {
          "x-octant-window-capability": options.windowCapability,
          ...(request.body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(request.body === undefined ? {} : { body: request.body }),
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      }),
    );
  };
}

function remoteSend(transport: MobileRemoteTransport): PlaybookSend {
  return async (request) =>
    reply(() =>
      transport.authenticatedFetch({
        method: request.method,
        path: request.path,
        ...(request.query === undefined ? {} : { query: request.query }),
        ...(request.body === undefined
          ? {}
          : { body: request.body, contentType: "application/json" }),
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      }),
    );
}

async function reply(fetchIt: () => Promise<Response>): Promise<{ status: number; body: unknown }> {
  let response: Response;
  try {
    response = await fetchIt();
  } catch {
    throw new PlaybookClientFailure("Playbooks are unavailable.", 0);
  }
  const body: unknown = await response.json().catch(() => undefined);
  return { status: response.status, body };
}

/** The host's own words: its message, or an older answer's bare `error` text. */
function errorText(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { message, error } = body as { readonly message?: unknown; readonly error?: unknown };
  if (typeof message === "string" && message.length > 0) return message;
  return typeof error === "string" && error.length > 0 ? error : undefined;
}
