import { encodeThreadCommandAtPath } from "@octant/contracts/thread-protocol";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readBridgeSecretFile,
  readHostInfoFile,
  type BridgeSecretFileInput,
  type HostInfo,
} from "./bridgeSecretFile";

export interface LocalControlRequest {
  readonly path: string;
  readonly method: "GET" | "POST" | "PUT";
  readonly body?: unknown;
  /** Raw bytes instead of a JSON body, with their own content type. */
  readonly bytes?: Uint8Array;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface LocalControlResponse {
  readonly status: number;
  readonly body: unknown;
}

export interface OpenedLocalControlSession {
  readonly kind: "opened";
  /** The identity the server issued this session's authority for. */
  readonly windowId: string;
  /**
   * `none` for a session that is not a window: the host's own in-process
   * session for an outside agent, which reaches thread routes as a paired
   * device does and has no workspace to open Projects or threads in.
   */
  readonly workspace?: "none";
  readonly send: (request: LocalControlRequest) => Promise<LocalControlResponse>;
  /**
   * Opens a held-open NDJSON response and yields its lines as they arrive.
   * Optional so a session that cannot stream (a test double, an old host)
   * leaves its callers on their fallback timer.
   */
  readonly stream?: (path: string, signal: AbortSignal) => Promise<LocalControlStream>;
  readonly close: () => Promise<void>;
}

export type LocalControlStream =
  | { readonly kind: "open"; readonly lines: AsyncIterable<string> }
  | { readonly kind: "refused"; readonly status: number };

export type LocalControlSession =
  | OpenedLocalControlSession
  | { readonly kind: "refuses"; readonly reason: string; readonly missingEndpoint?: true };

export interface OpenLocalControlSessionInput {
  readonly host: BridgeSecretFileInput;
  readonly fetch?: typeof fetch;
}

/**
 * Open one short-lived local administration session against a running server.
 *
 * The CLI is an ordinary loopback client: it presents the host's local secret,
 * registers its own window authority, and sends every product request under
 * that capability so the server keeps deciding authority before any side
 * effect. The authority is revoked when the command finishes.
 */
export async function openLocalControlSession(
  input: OpenLocalControlSessionInput,
): Promise<LocalControlSession> {
  const call = input.fetch ?? fetch;
  const secret = await readBridgeSecretFile(input.host);
  const info = await readHostInfoFile(input.host);
  if (secret === undefined || info === undefined) {
    return {
      kind: "refuses",
      missingEndpoint: true,
      reason: "Octant is not running on this host. Start it with `octant server start`.",
    };
  }
  return registerLocalControlSession(info, secret, call);
}

/** Register only against the local endpoint authenticated by the platform adapter. */
export async function registerLocalControlSession(
  info: HostInfo,
  secret: string,
  call: typeof fetch = fetch,
): Promise<LocalControlSession> {
  const windowId = randomUUID();
  const capability = randomBytes(32).toString("base64url");
  // The same server-bound identity the desktop renderer registers. It is what
  // lets this window keep a workspace — bind a Project, open a thread — which
  // Code checkouts, goals, and harness approvals are authorized against.
  const rendererIdentity = randomBytes(32).toString("base64url");
  const authorityUrl = new URL("/api/desktop/window-authorities", info.url).toString();
  const registration = await call(authorityUrl, {
    method: "POST",
    headers: { "content-type": "application/json", "x-octant-desktop-secret": secret },
    body: JSON.stringify({ windowId, capability, rendererIdentity }),
  }).catch(() => undefined);
  if (registration === undefined || registration.status !== 204) {
    if (registration !== undefined && (await hostLacksRoute(registration))) {
      return {
        kind: "refuses",
        reason: await needsNewerOctant(call, info.url, "command-line sessions"),
      };
    }
    return { kind: "refuses", reason: "Octant refused this command's local authority." };
  }
  return {
    kind: "opened",
    windowId,
    send: async (request) => {
      // A server that stops answering mid-command is a refused request, not a
      // crash: the caller prints why the command did not run.
      const response = await call(new URL(request.path, info.url).toString(), {
        method: request.method,
        headers: {
          "content-type": "application/json",
          ...request.headers,
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
          "x-octant-renderer-identity": rendererIdentity,
        },
        ...(request.bytes !== undefined
          ? { body: new Blob([request.bytes as BlobPart]) }
          : request.body === undefined
            ? {}
            : {
                body: JSON.stringify(encodeThreadCommandAtPath(request.path, request.body)),
              }),
      }).catch(() => undefined);
      if (response === undefined) {
        return {
          status: 0,
          body: { message: "Octant stopped answering on this host before the command finished." },
        };
      }
      const text = await response.text().catch(() => "");
      if (isUnknownRoute(response.status, text)) {
        return {
          status: response.status,
          body: {
            message: await needsNewerOctant(
              call,
              info.url,
              `${request.method} ${new URL(request.path, info.url).pathname}`,
            ),
          },
        };
      }
      return { status: response.status, body: parseBody(text) };
    },
    stream: async (path, signal) => {
      const response = await call(new URL(path, info.url).toString(), {
        method: "GET",
        headers: {
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
          "x-octant-renderer-identity": rendererIdentity,
        },
        signal,
      }).catch(() => undefined);
      if (response === undefined) return { kind: "refused", status: 0 };
      if (response.status !== 200 || response.body === null) {
        await response.body?.cancel().catch(() => undefined);
        return { kind: "refused", status: response.status };
      }
      return { kind: "open", lines: ndjsonLines(response.body) };
    },
    close: async () => {
      try {
        await call(authorityUrl, {
          method: "DELETE",
          headers: { "content-type": "application/json", "x-octant-desktop-secret": secret },
          body: JSON.stringify({ windowId }),
        });
      } catch {
        // The authority expires on its own; a failed revocation is not a
        // reason to fail a command that already succeeded.
      }
    },
  };
}

/** The lines of an NDJSON body as they arrive; ends when the host closes the response. */
async function* ndjsonLines(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buffered = "";
  try {
    for await (const chunk of body) {
      buffered += decoder.decode(chunk, { stream: true });
      let newline = buffered.indexOf("\n");
      while (newline !== -1) {
        const line = buffered.slice(0, newline).trim();
        buffered = buffered.slice(newline + 1);
        if (line.length > 0) yield line;
        newline = buffered.indexOf("\n");
      }
    }
  } catch {
    // An aborted or dropped connection simply ends the lines; the caller
    // reopens from its own cursor.
  }
  const rest = (buffered + decoder.decode()).trim();
  if (rest.length > 0) yield rest;
}

/**
 * An older host answers a route it does not have with its catch-all plain
 * `Not Found`; every route it does have answers a missing resource with a JSON
 * refusal. That difference is how a newer command learns the host is older.
 */
function isUnknownRoute(status: number, text: string): boolean {
  return status === 404 && text === "Not Found";
}

async function hostLacksRoute(response: Response): Promise<boolean> {
  const text = await response.text().catch(() => "");
  return isUnknownRoute(response.status, text);
}

/** Names the host's advertised version when it gives one, so the person knows what to update. */
async function needsNewerOctant(
  call: typeof fetch,
  hostUrl: string,
  missing: string,
): Promise<string> {
  const health = await call(new URL("/health", hostUrl).toString())
    .then(async (response) => (response.ok ? ((await response.json()) as unknown) : undefined))
    .catch(() => undefined);
  const version =
    typeof health === "object" &&
    health !== null &&
    typeof (health as Record<string, unknown>).version === "string"
      ? String((health as Record<string, unknown>).version)
      : undefined;
  return `Needs a newer Octant: the running host${version === undefined ? "" : ` (${version})`} does not offer ${missing}. Update Octant, then try again.`;
}

function parseBody(text: string): unknown {
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function failureMessage(response: LocalControlResponse, fallback: string): string {
  const body = response.body;
  if (typeof body === "object" && body !== null && !Array.isArray(body)) {
    const message = (body as Record<string, unknown>).message;
    if (typeof message === "string" && message.trim() !== "") return message;
  }
  return fallback;
}
