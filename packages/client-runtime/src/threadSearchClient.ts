import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeHostAnswer,
  ThreadFind,
  ThreadSearch,
  type ThreadSearchScope,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";

export interface ThreadSearchClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability?: string;
}

/**
 * One search across modes. A refusal means this window may not read the host's
 * threads; `unavailable` covers a host that could not answer, so a caller can
 * say so instead of showing an empty result as if nothing matched.
 */
export type ThreadSearchRead =
  | { readonly status: "ready"; readonly search: ThreadSearch }
  | { readonly status: "refused" }
  | { readonly status: "unavailable" };

/**
 * Every match in one thread. `unavailable` includes a host that predates the
 * thread parameter, which refuses it, so a caller keeps searching the rows it
 * holds instead of reporting a failure.
 */
export type ThreadFindRead =
  | { readonly status: "ready"; readonly find: ThreadFind }
  | { readonly status: "refused" }
  | { readonly status: "unavailable" };

export interface ThreadSearchOptions {
  /**
   * Narrows the search to threads filed in these Projects, before the host's
   * hit cap. Absent searches every Project and threads filed in none.
   */
  readonly projectIds?: ReadonlyArray<string>;
  /** Cancels the request; a cancelled read answers `unavailable`. */
  readonly signal?: AbortSignal;
}

export interface ThreadSearchClient {
  search(
    query: string,
    scope: ThreadSearchScope,
    options?: ThreadSearchOptions,
  ): Promise<ThreadSearchRead>;
  /**
   * Every match of `query` in one thread the caller lists, up to the host's
   * cap. Absent on a client built before the read.
   */
  findInThread?(
    thread: { readonly mode: ThreadRoute; readonly threadId: string },
    query: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<ThreadFindRead>;
}

export function createThreadSearchClient(options: ThreadSearchClientOptions): ThreadSearchClient {
  const fetch = bindFetchPort(options.fetch);
  return {
    async findInThread(thread, query, findOptions = {}) {
      const url = new URL("/api/search", options.baseUrl);
      url.searchParams.set("q", query);
      url.searchParams.set("thread", `${thread.mode}:${thread.threadId}`);
      const headers: Record<string, string> = {};
      if (options.windowCapability !== undefined && options.windowCapability.length > 0) {
        headers["x-octant-window-capability"] = options.windowCapability;
      }
      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method: "GET",
          headers,
          ...(findOptions.signal === undefined ? {} : { signal: findOptions.signal }),
        });
      } catch {
        return { status: "unavailable" };
      }
      if (response.status === 401 || response.status === 403) return { status: "refused" };
      if (!response.ok) return { status: "unavailable" };
      try {
        return { status: "ready", find: decodeHostAnswer(ThreadFind)(await response.json()) };
      } catch {
        return { status: "unavailable" };
      }
    },
    async search(query, scope, searchOptions = {}) {
      const url = new URL("/api/search", options.baseUrl);
      url.searchParams.set("q", query);
      url.searchParams.set("scope", scope);
      for (const projectId of searchOptions.projectIds ?? []) {
        url.searchParams.append("project", projectId);
      }
      const signal = searchOptions.signal;
      const headers: Record<string, string> = {};
      if (options.windowCapability !== undefined && options.windowCapability.length > 0) {
        headers["x-octant-window-capability"] = options.windowCapability;
      }
      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method: "GET",
          headers,
          ...(signal === undefined ? {} : { signal }),
        });
      } catch {
        return { status: "unavailable" };
      }
      if (response.status === 401 || response.status === 403) return { status: "refused" };
      if (!response.ok) return { status: "unavailable" };
      try {
        return { status: "ready", search: decodeHostAnswer(ThreadSearch)(await response.json()) };
      } catch {
        return { status: "unavailable" };
      }
    },
  };
}
