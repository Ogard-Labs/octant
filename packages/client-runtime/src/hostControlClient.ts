import {
  HostBackupOutcome,
  HostControlStatus,
  type HostLifecycleAction,
  HostLifecycleOutcome,
  HostRestoreOutcome,
  SetHostMemoryLimitsOutcome,
  type SetHostMemoryLimitsRequest,
} from "@octant/contracts/host-control";
import { HostDataMap } from "@octant/contracts/host-data-map";
import {
  SetWebSearchKeyOutcome,
  type SetWebSearchKeyRequest,
  SetWebSearchSettingsOutcome,
  type SetWebSearchSettingsRequest,
  WebSearchSettingsView,
} from "@octant/contracts/web-search";
import {
  PurgeThreadsOutcome,
  type PurgeThreadsRequest,
  SetThreadRetentionOutcome,
  type SetThreadRetentionRequest,
  ThreadRetentionState,
} from "@octant/contracts/thread-retention";
import type { HostExportBundle } from "@octant/contracts/host-export";
import { decodeHostAnswer } from "@octant/contracts";
import { threadExportContainsForbiddenKey } from "@octant/domain";
import { bindFetchPort } from "./bindFetchPort";

/**
 * Local-principal client for the authenticated `/api/host-control` surface.
 * Every call carries the window capability; the server refuses
 * anything else, so this client is only useful to an authorized local window.
 */

export interface HostControlClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface HostControlClient {
  status(): Promise<HostControlStatus>;
  readDataMap(): Promise<HostDataMap>;
  lifecycle(action: HostLifecycleAction): Promise<HostLifecycleOutcome>;
  backup(label?: string): Promise<HostBackupOutcome>;
  restore(): Promise<HostRestoreOutcome>;
  setMemoryLimits(request: SetHostMemoryLimitsRequest): Promise<SetHostMemoryLimitsOutcome>;
  readThreadRetention(): Promise<ThreadRetentionState>;
  setThreadRetention(request: SetThreadRetentionRequest): Promise<SetThreadRetentionOutcome>;
  purgeThreads(request: PurgeThreadsRequest): Promise<PurgeThreadsOutcome>;
  exportHost(): Promise<HostExportClientResult>;
  readWebSearch(): Promise<WebSearchSettingsView>;
  setWebSearch(request: SetWebSearchSettingsRequest): Promise<SetWebSearchSettingsOutcome>;
  setWebSearchKey(request: SetWebSearchKeyRequest): Promise<SetWebSearchKeyOutcome>;
}

export class HostControlClientError extends Error {
  override readonly name = "HostControlClientError";
}

export type HostExportClientResult =
  | { readonly kind: "exported"; readonly bundle: HostExportBundle; readonly payload: string }
  | {
      readonly kind: "refused";
      readonly reason: "local-owner-only" | "unrepresentable" | "incomplete";
    };

const REQUEST_TIMEOUT_MS = 30_000;
const EXPORT_TIMEOUT_MS = 120_000;

export function createHostControlClient(options: HostControlClientOptions): HostControlClient {
  const resolvedFetch = bindFetchPort(options.fetch);

  async function call(input: {
    readonly path: string;
    readonly method: "GET" | "POST";
    readonly body?: unknown;
    /** Statuses whose bodies still carry a decodable outcome (e.g. failed backup). */
    readonly decodableStatuses?: readonly number[];
  }): Promise<unknown> {
    let response: Response;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      response = await resolvedFetch(new URL(input.path, options.baseUrl).toString(), {
        method: input.method,
        headers: {
          "x-octant-window-capability": options.windowCapability,
          ...(input.method === "POST" ? { "content-type": "application/json" } : {}),
        },
        ...(input.method === "POST" ? { body: JSON.stringify(input.body ?? {}) } : {}),
        signal: controller.signal,
      });
    } catch {
      throw new HostControlClientError("The host control service is unreachable.");
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok && !(input.decodableStatuses ?? []).includes(response.status)) {
      // The host's failure body names what went wrong in words the person can
      // act on (a purge that an unreadable state file stopped names the file).
      const said = await response
        .json()
        .then((body: unknown) =>
          typeof body === "object" &&
          body !== null &&
          "error" in body &&
          typeof body.error === "string" &&
          body.error.length > 0
            ? body.error
            : undefined,
        )
        .catch(() => undefined);
      throw new HostControlClientError(
        said ?? `Host control request failed with status ${response.status}.`,
      );
    }

    try {
      return await response.json();
    } catch {
      throw new HostControlClientError("Host control returned an invalid response.");
    }
  }

  function decodeOrThrow<A>(decode: (value: unknown) => A, value: unknown): A {
    try {
      return decode(value);
    } catch {
      throw new HostControlClientError("Host control returned an invalid response.");
    }
  }

  return {
    async status() {
      const body = await call({ path: "/api/host-control/status", method: "GET" });
      return decodeOrThrow(decodeHostAnswer(HostControlStatus), body);
    },
    async readDataMap() {
      const body = await call({ path: "/api/host-control/data-map", method: "GET" });
      return decodeOrThrow(decodeHostAnswer(HostDataMap), body);
    },
    async lifecycle(action) {
      const body = await call({
        path: "/api/host-control/lifecycle",
        method: "POST",
        body: { action },
      });
      return decodeOrThrow(decodeHostAnswer(HostLifecycleOutcome), body);
    },
    async backup(label) {
      const body = await call({
        path: "/api/host-control/backup",
        method: "POST",
        body: label === undefined ? {} : { label },
        decodableStatuses: [503],
      });
      return decodeOrThrow(decodeHostAnswer(HostBackupOutcome), body);
    },
    async restore() {
      const body = await call({ path: "/api/host-control/restore", method: "POST", body: {} });
      return decodeOrThrow(decodeHostAnswer(HostRestoreOutcome), body);
    },
    async setMemoryLimits(request) {
      const body = await call({
        path: "/api/host-control/memory-limits",
        method: "POST",
        body: request,
        decodableStatuses: [403],
      });
      return decodeOrThrow(decodeHostAnswer(SetHostMemoryLimitsOutcome), body);
    },
    async readWebSearch() {
      const body = await call({ path: "/api/host-control/web-search", method: "GET" });
      return decodeOrThrow(decodeHostAnswer(WebSearchSettingsView), body);
    },
    async setWebSearch(request) {
      const body = await call({
        path: "/api/host-control/web-search",
        method: "POST",
        body: request,
        decodableStatuses: [403],
      });
      return decodeOrThrow(decodeHostAnswer(SetWebSearchSettingsOutcome), body);
    },
    async setWebSearchKey(request) {
      const body = await call({
        path: "/api/host-control/web-search/key",
        method: "POST",
        body: request,
        decodableStatuses: [403],
      });
      return decodeOrThrow(decodeHostAnswer(SetWebSearchKeyOutcome), body);
    },
    async readThreadRetention() {
      const body = await call({ path: "/api/host-control/thread-retention", method: "GET" });
      return decodeOrThrow(decodeHostAnswer(ThreadRetentionState), body);
    },
    async setThreadRetention(request) {
      const body = await call({
        path: "/api/host-control/thread-retention",
        method: "POST",
        body: request,
        decodableStatuses: [403],
      });
      return decodeOrThrow(decodeHostAnswer(SetThreadRetentionOutcome), body);
    },
    async purgeThreads(request) {
      const body = await call({
        path: "/api/host-control/thread-purge",
        method: "POST",
        body: request,
        decodableStatuses: [403],
      });
      return decodeOrThrow(decodeHostAnswer(PurgeThreadsOutcome), body);
    },
    async exportHost() {
      let response: Response;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), EXPORT_TIMEOUT_MS);
      try {
        response = await resolvedFetch(
          new URL("/api/host-control/export", options.baseUrl).toString(),
          {
            method: "GET",
            headers: { "x-octant-window-capability": options.windowCapability },
            signal: controller.signal,
          },
        );
      } catch {
        throw new HostControlClientError("The host control service is unreachable.");
      } finally {
        clearTimeout(timer);
      }
      if (response.status === 403) {
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          throw new HostControlClientError("Host control returned an invalid response.");
        }
        if (isHostExportRefusal(body)) return body;
        throw new HostControlClientError("Host export was refused.");
      }
      if (!response.ok) {
        throw new HostControlClientError(
          `Host control request failed with status ${response.status}.`,
        );
      }
      let text: string;
      try {
        text = await response.text();
      } catch {
        throw new HostControlClientError("Host control returned an invalid response.");
      }
      const pages: unknown[] = [];
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.length === 0) continue;
        try {
          pages.push(JSON.parse(trimmed));
        } catch {
          throw new HostControlClientError("Host control returned an invalid response.");
        }
      }
      // The export's pages carry whole Canvas definitions, so their schemas
      // load with the first export rather than with the window.
      const { assembleHostExportBundle } = await import("@octant/domain/host-export-policy").catch(
        () => {
          throw new HostControlClientError("The export could not be prepared in this window.");
        },
      );
      const assembled = assembleHostExportBundle(pages);
      if (assembled.kind === "refused") return assembled;
      if (threadExportContainsForbiddenKey(assembled.bundle)) {
        return { kind: "refused", reason: "unrepresentable" };
      }
      return { ...assembled, payload: text };
    },
  };
}

function isHostExportRefusal(
  value: unknown,
): value is { readonly kind: "refused"; readonly reason: "local-owner-only" | "unrepresentable" } {
  if (typeof value !== "object" || value === null) return false;
  if (!("kind" in value) || !("reason" in value)) return false;
  return (
    value.kind === "refused" &&
    (value.reason === "local-owner-only" || value.reason === "unrepresentable")
  );
}
