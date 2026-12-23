import {
  decodeHostUpdateCapabilitiesAnswer,
  decodeHostUpdateManagementSnapshotAnswer,
  decodeHostUpdateStatusAnswer,
  type HostUpdateCapabilities,
  type HostUpdateManagementSnapshot,
  type HostUpdatePolicyPatch,
  type HostUpdateRequest,
  type HostUpdateStatus,
} from "@octant/contracts/host-update";
import { UNKNOWN_HOST_PROTOCOL_MESSAGE } from "@octant/domain";
import { bindFetchPort } from "./bindFetchPort";
import {
  productFetchSession,
  registerProductFetch,
  renewProductSessionIfSpent,
} from "./productFetchSession";
import type { RemoteSessionBridge } from "./remoteSessionBridge";

/**
 * Dedicated client for `/api/host-control/update`. Kept on its own subpath
 * (`@octant/client-runtime/host-update-client`) so Settings fleet-update code
 * and host-update schemas stay out of the initial renderer chunk.
 */

export interface HostUpdateClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
  /** The terminal supplies its own fetch port over the paired bridge. */
  readonly bridge?: RemoteSessionBridge;
}

export interface HostUpdateClient {
  update(request: HostUpdateRequest): Promise<HostUpdateStatus>;
  capabilities(): Promise<HostUpdateCapabilities>;
  /** A confirmation rechecks an existing offer and cannot adopt a different session. */
  inspect(options?: { readonly forConfirmation: true }): Promise<HostUpdateManagementSnapshot>;
  setPolicy(patch: HostUpdatePolicyPatch): Promise<HostUpdateManagementSnapshot>;
  clearQuarantine(version?: string): Promise<HostUpdateManagementSnapshot>;
  rollback(
    input: Omit<Extract<HostUpdateRequest, { readonly action: "rollback" }>, "action">,
  ): Promise<HostUpdateStatus>;
}

export class HostUpdateClientError extends Error {
  override readonly name = "HostUpdateClientError";
  readonly statusCode?: number;
  constructor(message: string, statusCode?: number) {
    super(message);
    if (statusCode !== undefined) this.statusCode = statusCode;
  }
}

export class HostUpdateProtocolError extends HostUpdateClientError {
  constructor() {
    super(UNKNOWN_HOST_PROTOCOL_MESSAGE);
  }
}

const REQUEST_TIMEOUT_MS = 30_000;

export function createHostUpdateClient(options: HostUpdateClientOptions): HostUpdateClient {
  if (options.bridge !== undefined) registerProductFetch(options.fetch, options.bridge);
  const resolvedFetch = bindFetchPort(options.fetch);
  let reviewedSession = productFetchSession(options.fetch);

  const post = async <T>(
    request: HostUpdateRequest,
    decode: (body: unknown) => T,
    forConfirmation = false,
  ): Promise<T> => {
    // Renew before comparing the reviewed session. The transport also renews
    // on first use after sleep, which would otherwise move a start to a new session.
    const renewal = renewProductSessionIfSpent(options.fetch);
    if (renewal !== undefined) {
      try {
        await renewal;
      } catch (error) {
        if (options.bridge?.getState().kind === "unauthorized") {
          throw new HostUpdateClientError("The paired session was refused.", 401);
        }
        throw error;
      }
    }
    const session = productFetchSession(options.fetch);
    const inspect = request.action === "inspect" && !forConfirmation;
    if (
      !inspect &&
      request.action !== "status" &&
      request.action !== "capabilities" &&
      reviewedSession !== session
    ) {
      throw new HostUpdateClientError(
        "The paired session changed. Reconnect before updating.",
        401,
      );
    }
    let response: Response;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      response = await resolvedFetch(
        new URL("/api/host-control/update", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            "x-octant-window-capability": options.windowCapability,
            "content-type": "application/json",
          },
          body: JSON.stringify(request),
          signal: controller.signal,
        },
      );
    } catch {
      throw new HostUpdateClientError("The host control service is unreachable.");
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      let detail = `Host update request failed with status ${response.status}.`;
      try {
        const parsed: unknown = await response.json();
        if (
          typeof parsed === "object" &&
          parsed !== null &&
          "error" in parsed &&
          typeof (parsed as { readonly error?: unknown }).error === "string"
        ) {
          detail = (parsed as { readonly error: string }).error;
        }
      } catch {
        // Keep status message when the error body is not JSON.
      }
      throw new HostUpdateClientError(detail, response.status);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new HostUpdateClientError("Host control returned an invalid response.");
    }

    if (request.action === "inspect" && session !== productFetchSession(options.fetch)) {
      throw new HostUpdateClientError(
        "The paired session changed. Reconnect before updating.",
        401,
      );
    }
    try {
      const result = decode(body);
      if (inspect) reviewedSession = session;
      return result;
    } catch {
      if (request.action === "inspect" || request.action === "capabilities") {
        throw new HostUpdateProtocolError();
      }
      throw new HostUpdateClientError("Host control returned an invalid response.");
    }
  };

  return {
    update: (request) => post(request, decodeHostUpdateStatusAnswer),
    capabilities: () => post({ action: "capabilities" }, decodeHostUpdateCapabilitiesAnswer),
    inspect: (input) =>
      post({ action: "inspect" }, decodeHostUpdateManagementSnapshotAnswer, input?.forConfirmation),
    setPolicy: (policy) =>
      post({ action: "set-policy", policy }, decodeHostUpdateManagementSnapshotAnswer),
    clearQuarantine: (version) =>
      post(
        version === undefined
          ? { action: "clear-quarantine" }
          : { action: "clear-quarantine", version },
        decodeHostUpdateManagementSnapshotAnswer,
      ),
    rollback: (input) =>
      post(
        {
          action: "rollback",
          requestId: input.requestId,
          expectedCurrentVersion: input.expectedCurrentVersion,
          targetVersion: input.targetVersion,
          drain: input.drain,
        },
        decodeHostUpdateStatusAnswer,
      ),
  };
}
