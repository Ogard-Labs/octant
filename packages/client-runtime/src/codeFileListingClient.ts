import {
  type CodeCheckoutId,
  CodeFileChangeNotice,
  CodeFileListingResult,
  CodeProjectFilePath,
  CodeSearchResult,
  type CodeSearchScope,
  type CodeRelativePath,
  type ThreadId,
  decodeHostAnswer,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";
import { followCodeFileChanges } from "./codeFileWatchConnection";
import { iterateNdjsonLines } from "./ndjsonStream";

export interface CodeFileListingClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface CodeFileListingQuery {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  /** Subdirectory relative to the checkout root. Absent lists the root. */
  readonly directory?: CodeRelativePath | undefined;
  /** Request only immediate children of the checkout root. */
  readonly rootOnly?: boolean | undefined;
}

export interface CodeSearchRequestQuery {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly scope: CodeSearchScope;
  readonly query: string;
}

export interface CodeFileWatchQuery {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  /** One of the Project's extra folders, by absolute path, in place of the checkout. */
  readonly folder?: string | undefined;
  readonly rootOnly?: boolean | undefined;
}

export interface CodeFileListingClient {
  list(query: CodeFileListingQuery, signal?: AbortSignal): Promise<CodeFileListingResult>;
  /**
   * Notices that files under the checkout changed, for as long as the caller
   * keeps the signal open. A watch the host drops ends the stream, so a caller
   * treats its end as "no longer live" and may open another one; it never
   * means the checkout is empty. A watch the host refuses or cannot open
   * throws instead, because reopening it would only fail the same way. So does
   * one the host is not ready for, which may open later: see
   * `isRefusedCodeFileWatch`.
   */
  watch(query: CodeFileWatchQuery, signal: AbortSignal): AsyncGenerator<CodeFileChangeNotice>;
  /** Bounded search of the checkout by path or by content. */
  search(query: CodeSearchRequestQuery, signal?: AbortSignal): Promise<CodeSearchResult>;
}

/** Statuses that mean the host refused the watch rather than dropping it. */
const REFUSED_WATCH_STATUSES: ReadonlySet<number> = new Set([401, 403, 503]);

/**
 * Whether a failure from `watch` means the host refused it or cannot open it,
 * so reopening the watch would only fail the same way. A host that has not
 * looked at the checkout since it started, or cannot read its folder just now,
 * says it is waiting, with the status of one that can never watch.
 */
export function isRefusedCodeFileWatch(error: unknown): boolean {
  return (
    error instanceof CodeFileListingClientFailure &&
    REFUSED_WATCH_STATUSES.has(error.status) &&
    error.category !== "waiting"
  );
}

export class CodeFileListingClientFailure extends Error {
  readonly status: number;
  /** The host's own word for why, where its answer had one. */
  readonly category: string | undefined;

  constructor(message: string, status: number, category?: string) {
    super(message);
    this.name = "CodeFileListingClientFailure";
    this.status = status;
    this.category = category;
  }
}

/**
 * Client for the confined Code file listing surface.
 *
 * The host owns confinement and availability; this client only carries the
 * window capability and decodes the server's typed result, so a listing that
 * the host marked truncated or read-only keeps that meaning instead of
 * arriving as an untyped body the renderer would have to re-interpret.
 */
export function createCodeFileListingClient(
  options: CodeFileListingClientOptions,
): CodeFileListingClient {
  validateLoopbackBaseUrl(options.baseUrl);
  const fetch = bindFetchPort(options.fetch);

  async function read(url: URL, rootOnly: boolean, signal?: AbortSignal): Promise<Response> {
    const get = () =>
      fetch(url.toString(), {
        method: "GET",
        headers: { "x-octant-window-capability": options.windowCapability },
        ...(signal === undefined ? {} : { signal }),
      });
    if (rootOnly) url.searchParams.set("rootOnly", "1");
    const response = await get();
    // Older hosts reject unknown query parameters. Retry once for the same
    // checkout and authority, never on an authorization or transport failure.
    if (!rootOnly || response.status !== 400 || signal?.aborted) return response;
    await response.body?.cancel();
    signal?.throwIfAborted();
    url.searchParams.delete("rootOnly");
    return get();
  }

  return {
    async list(query, signal) {
      const url = new URL("/api/code/files/listing", options.baseUrl);
      url.searchParams.set("threadId", String(query.threadId));
      url.searchParams.set("checkoutId", String(query.checkoutId));
      if (query.directory !== undefined) {
        url.searchParams.set("directory", String(query.directory));
      }
      const rootOnly = query.rootOnly === true && query.directory === undefined;
      let response: Response;
      try {
        response = await read(url, rootOnly, signal);
      } catch {
        throw new CodeFileListingClientFailure("File listing is unavailable.", 0);
      }
      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new CodeFileListingClientFailure(
          messageFrom(body, "File listing is unavailable."),
          response.status,
        );
      }
      return decodeHostAnswer(CodeFileListingResult)(body);
    },

    async search(query, signal) {
      const url = new URL("/api/code/files/search", options.baseUrl);
      url.searchParams.set("threadId", String(query.threadId));
      url.searchParams.set("checkoutId", String(query.checkoutId));
      url.searchParams.set("scope", query.scope);
      url.searchParams.set("query", query.query);
      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        });
      } catch {
        throw new CodeFileListingClientFailure("Search is unavailable.", 0);
      }
      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new CodeFileListingClientFailure(
          messageFrom(body, "Search is unavailable."),
          response.status,
        );
      }
      return decodeHostAnswer(CodeSearchResult)(body);
    },

    watch(query, signal) {
      const rootOnly = query.rootOnly === true && query.folder === undefined;
      return followCodeFileChanges({
        fetch: options.fetch,
        key: JSON.stringify([
          options.baseUrl,
          options.windowCapability,
          query.threadId,
          query.checkoutId,
          rootOnly,
        ]),
        query,
        signal,
        open: (target, folders, active, ready) => {
          const url = new URL("/api/code/files/watch", options.baseUrl);
          url.searchParams.set("threadId", String(target.threadId));
          url.searchParams.set("checkoutId", String(target.checkoutId));
          if (folders.length === 1) {
            if (folders[0] !== ".") url.searchParams.set("folder", folders[0] ?? ".");
          } else url.searchParams.set("folders", JSON.stringify(folders));
          return readNoticeStream(
            read(url, rootOnly, active),
            active,
            ready,
            folders.length === 1 ? folders[0] : undefined,
          );
        },
      });
    },
  };
}

/**
 * Read one NDJSON notice per line until the host or the caller stops.
 *
 * A malformed line ends the stream instead of being skipped: the notice is the
 * only signal that the surface is stale, so a body this client cannot parse is
 * a reason to stop trusting the connection, not to keep reading it.
 *
 * A refused or unavailable watch is told apart from a dropped one, because
 * they call for opposite responses: a drop is reopened, a refusal never
 * becomes allowed by asking again. The host's reason goes along, since one
 * that is only waiting is neither.
 */
async function* readNoticeStream(
  responsePromise: Promise<Response>,
  signal: AbortSignal,
  ready: () => void,
  folder?: string,
): AsyncGenerator<CodeFileChangeNotice> {
  let response: Response;
  try {
    response = await responsePromise;
  } catch {
    return;
  }
  if (!response.ok) {
    if (REFUSED_WATCH_STATUSES.has(response.status)) {
      throw new CodeFileListingClientFailure(
        "File watching is unauthorized or unavailable.",
        response.status,
        categoryFrom(await response.json().catch(() => undefined)),
      );
    }
    return;
  }
  if (response.body === null) return;
  const decodeNotice = decodeHostAnswer(CodeFileChangeNotice);
  let validatedFolder: CodeProjectFilePath | undefined;
  if (folder !== undefined && folder !== ".") {
    try {
      validatedFolder = decodeHostAnswer(CodeProjectFilePath)(folder);
    } catch {
      await response.body.cancel().catch(() => undefined);
      return;
    }
  }
  try {
    for await (const line of iterateNdjsonLines(response.body, {
      signal,
      includeTrailing: false,
      onReady: ready,
    })) {
      if (line.trim().length === 0) continue;
      let notice: CodeFileChangeNotice;
      try {
        const decoded = decodeNotice(JSON.parse(line));
        notice = validatedFolder === undefined ? decoded : { ...decoded, folder: validatedFolder };
      } catch {
        return;
      }
      yield notice;
    }
  } catch {
    // A dropped connection is an ordinary end of a live stream.
  }
}

function categoryFrom(body: unknown): string | undefined {
  return typeof body === "object" &&
    body !== null &&
    "category" in body &&
    typeof body.category === "string"
    ? body.category
    : undefined;
}

function messageFrom(body: unknown, fallback: string): string {
  return typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof body.message === "string"
    ? body.message
    : fallback;
}

function validateLoopbackBaseUrl(baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new CodeFileListingClientFailure("Code file listing base URL is invalid.", 0);
  }
  const host = url.hostname;
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new CodeFileListingClientFailure("Code file listing base URL must be loopback.", 0);
  }
}
