/**
 * The host's HTTPS call port and purpose-scoped credential handle broker for
 * cloud machine target plugins.
 *
 * A cloud machine target reaches its provider only through this port. Before
 * anything leaves the host, the port verifies the URL against the hosts the
 * target declares in code, verifies that any credential handle is currently
 * active for this exact target, reads the secret from the isolated
 * `cloud-machine-credential` broker namespace, refuses redirects, and bounds
 * every call in time and bytes. The secret never reaches the target, and
 * nothing here logs a URL, a header, or a body.
 */
import {
  cloudMachineHostDeclared,
  type CloudCredentialHandle,
  type CloudMachineHttpsPort,
  type CloudMachineHttpsResult,
} from "@octant/plugin-host/ports/cloud-machine-target";
import type { ProviderCredentialStore } from "../providers/credentialBrokerClient";
import type { CloudMachineAct } from "./cloudMachineService";

export type CloudMachineHttpsFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface CloudMachineHttpsPortOptions {
  /** The target plugin id this port serves; handles issued for another target are refused. */
  readonly targetId: string;
  /** The hosts the target declares in code (exact host or `*.domain`). */
  readonly hosts: () => ReadonlyArray<string>;
  readonly fetch?: CloudMachineHttpsFetch;
  readonly timeoutMs?: number;
  readonly maxRequestBytes?: number;
  readonly maxResponseBytes?: number;
}

export interface CloudMachineCredentialHandles {
  /** Issues an opaque handle valid only until `release` is called, or nothing if the credential is unavailable. */
  readonly issue: (input: {
    readonly reference: string;
    readonly targetId: string;
    readonly act: CloudMachineAct;
  }) => Promise<CloudCredentialHandle | undefined>;
  /** Revokes a previously issued handle immediately so later calls cannot reuse it. */
  readonly release: (handle: CloudCredentialHandle) => void;
  /** Builds a target-scoped HTTPS port backed by this handle table and broker store. */
  readonly createPort: (options: CloudMachineHttpsPortOptions) => CloudMachineHttpsPort;
}

/** One provider API call, start to last byte. */
const DEFAULT_TIMEOUT_MS = 45_000;
/** JSON payloads and setup scripts (up to 16 KiB) fit well inside 1 MiB. */
const DEFAULT_MAX_REQUEST_BYTES = 1_048_576;
/** Cloud machine API responses are small JSON documents. */
const DEFAULT_MAX_RESPONSE_BYTES = 4 * 1_048_576;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
/** Headers the host owns: transport framing and anything that could carry another identity. */
const HOST_OWNED_HEADERS = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "cookie",
  "proxy-authorization",
]);

const refused = (
  reason: Extract<CloudMachineHttpsResult, { readonly status: "refused" }>["reason"],
): CloudMachineHttpsResult => ({ status: "refused", reason });
const failed = (
  reason: Extract<CloudMachineHttpsResult, { readonly status: "failed" }>["reason"],
): CloudMachineHttpsResult => ({ status: "failed", reason });

export function createCloudMachineCredentialHandles(options: {
  readonly store: Pick<ProviderCredentialStore, "has" | "resolve">;
  readonly uuid: () => string;
}): CloudMachineCredentialHandles {
  const active = new Map<
    string,
    { readonly reference: string; readonly targetId: string; readonly act: CloudMachineAct }
  >();

  return {
    issue: async ({ reference, targetId, act }) => {
      let present: boolean;
      try {
        present = await options.store.has(reference);
      } catch {
        return undefined;
      }
      if (!present) return undefined;
      const handleId = options.uuid();
      active.set(handleId, { reference, targetId, act });
      return { handleId };
    },
    release: (handle) => {
      active.delete(handle.handleId);
    },
    createPort: (portOptions) => {
      const fetch: CloudMachineHttpsFetch =
        portOptions.fetch ?? ((input, init) => globalThis.fetch(input, init));
      const timeoutMs = portOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const maxRequestBytes = portOptions.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES;
      const maxResponseBytes = portOptions.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;

      return {
        request: async (request) => {
          if (request.signal?.aborted === true) return { status: "cancelled" };
          // Checked before any handle or credential is read: the target chooses
          // the URL, so the host decides where anything may go.
          if (!cloudMachineHostDeclared(request.url, portOptions.hosts())) {
            return refused("host-not-declared");
          }
          const bodyBytes =
            request.body === undefined
              ? 0
              : typeof request.body === "string"
                ? Buffer.byteLength(request.body, "utf8")
                : request.body.byteLength;
          if (bodyBytes > maxRequestBytes) return refused("request-too-large");
          if (request.body !== undefined && request.method === "GET") {
            return refused("request-invalid");
          }
          const headers = new Headers();
          for (const [name, value] of Object.entries(request.headers ?? {})) {
            if (!HEADER_NAME.test(name) || HOST_OWNED_HEADERS.has(name.toLowerCase())) {
              return refused("request-invalid");
            }
            try {
              headers.set(name, value);
            } catch {
              return refused("request-invalid");
            }
          }
          if (request.credential !== undefined) {
            const { handle, header, scheme } = request.credential;
            if (!HEADER_NAME.test(header) || HOST_OWNED_HEADERS.has(header.toLowerCase())) {
              return refused("request-invalid");
            }
            const entry = active.get(handle.handleId);
            if (entry === undefined || entry.targetId !== portOptions.targetId) {
              return refused("credential-not-permitted");
            }
            const key = await options.store.resolve(entry.reference).catch(() => undefined);
            if (key === undefined || key.length === 0) return refused("credential-missing");
            try {
              headers.set(header, scheme === undefined ? key : `${scheme} ${key}`);
            } catch {
              return refused("credential-missing");
            }
          }

          const controller = new AbortController();
          let timedOut = false;
          const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs);
          const cancel = () => controller.abort();
          request.signal?.addEventListener("abort", cancel, { once: true });
          const interrupted = (): CloudMachineHttpsResult =>
            timedOut ? failed("timed-out") : { status: "cancelled" };
          try {
            let response: Response;
            try {
              response = await fetch(request.url, {
                method: request.method,
                headers,
                redirect: "manual",
                signal: controller.signal,
                ...(request.body === undefined
                  ? {}
                  : {
                      body:
                        typeof request.body === "string"
                          ? request.body
                          : new Uint8Array(request.body),
                    }),
              });
            } catch {
              return controller.signal.aborted ? interrupted() : failed("unreachable");
            }
            if (response.status >= 300 && response.status < 400) {
              await response.body?.cancel().catch(() => undefined);
              return failed("redirected");
            }
            const limit = Math.min(Math.max(0, request.maxResponseBytes), maxResponseBytes);
            const body = await readBounded(response, limit);
            if (body === "too-large") return failed("response-too-large");
            if (body === "interrupted") {
              return controller.signal.aborted ? interrupted() : failed("unreachable");
            }
            const answeredHeaders: Record<string, string> = {};
            response.headers.forEach((value, name) => {
              answeredHeaders[name.toLowerCase()] = value;
            });
            return {
              status: "answered",
              httpStatus: response.status,
              headers: answeredHeaders,
              body,
            };
          } finally {
            clearTimeout(timer);
            request.signal?.removeEventListener("abort", cancel);
          }
        },
      };
    },
  };
}

/** Reads a response body whole, stopping at `limit` bytes. */
async function readBounded(
  response: Response,
  limit: number,
): Promise<Uint8Array | "too-large" | "interrupted"> {
  const declared = response.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > limit) {
    await response.body?.cancel().catch(() => undefined);
    return "too-large";
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        return "too-large";
      }
      chunks.push(value);
    }
  } catch {
    return "interrupted";
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
