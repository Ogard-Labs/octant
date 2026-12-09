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

export interface PlaybookClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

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
 * may change what; this only carries the window capability and decodes what
 * the host answers.
 */
export function createPlaybookClient(options: PlaybookClientOptions): PlaybookClient {
  const base = new URL(options.baseUrl);
  if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(base.hostname)) {
    throw new PlaybookClientFailure("Playbook base URL must be loopback.", 0);
  }
  const fetch = bindFetchPort(options.fetch);
  const headers = { "x-octant-window-capability": options.windowCapability };

  async function send(path: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
    let response: Response;
    try {
      response = await fetch(new URL(path, options.baseUrl).toString(), init);
    } catch {
      throw new PlaybookClientFailure("Playbooks are unavailable.", 0);
    }
    const body: unknown = await response.json().catch(() => undefined);
    return { status: response.status, body };
  }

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
      throw new PlaybookClientFailure("The host's playbook answer is malformed.", reply.status);
    }
  }

  return {
    async read(threadId, signal) {
      const path = `/api/playbooks?threadId=${encodeURIComponent(threadId)}`;
      const reply = await send(path, {
        method: "GET",
        headers,
        ...(signal === undefined ? {} : { signal }),
      });
      return answer(reply, decodePlaybooksView);
    },
    async limits(signal) {
      const reply = await send("/api/playbooks/limits", {
        method: "GET",
        headers,
        ...(signal === undefined ? {} : { signal }),
      });
      return answer(reply, decodePlaybookLimitsView);
    },
    async execute(command) {
      const reply = await send("/api/playbooks/commands", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      try {
        return decodePlaybookCommandResult(reply.body);
      } catch {
        throw new PlaybookClientFailure(
          errorText(reply.body) ?? "The playbook change could not be made.",
          reply.status,
        );
      }
    },
  };
}

function errorText(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const value = (body as { readonly error?: unknown; readonly message?: unknown }).error;
  if (typeof value === "string" && value.length > 0) return value;
  const message = (body as { readonly message?: unknown }).message;
  return typeof message === "string" && message.length > 0 ? message : undefined;
}
