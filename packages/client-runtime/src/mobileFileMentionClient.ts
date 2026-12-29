import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  CodeFileListingResult,
  CodeSearchResult,
  WorkFileListingResult,
  decodeHostAnswer,
  type WorkFileListingPreview,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

export type MobileMentionFileScope =
  | {
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly threadId: string;
      readonly checkoutId: string;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly threadId: string;
      readonly projectId: string;
    };

export interface MobileMentionFileCandidate {
  readonly path: string;
  readonly kind: "file" | "directory";
  readonly byteLength?: number | undefined;
  readonly unavailable?: boolean;
  readonly preview?:
    | {
        readonly hostId: string;
        readonly targetId: string;
        readonly opaqueRef: string;
      }
    | undefined;
}

export type MobileMentionFilesResult =
  | {
      readonly status: "ready";
      readonly files: ReadonlyArray<MobileMentionFileCandidate>;
      readonly truncated: boolean;
    }
  | { readonly status: "refused" | "unavailable"; readonly message: string };

const MAX_MENTION_RESULTS = 20;

function comparePaths(a: MobileMentionFileCandidate, b: MobileMentionFileCandidate): number {
  if (a.kind !== b.kind) return a.kind === "file" ? -1 : 1;
  return a.path.localeCompare(b.path);
}

function sortByKindAndPath(
  entries: ReadonlyArray<MobileMentionFileCandidate>,
): ReadonlyArray<MobileMentionFileCandidate> {
  const copy = [...entries];
  copy.sort(comparePaths);
  return copy;
}

/**
 * Lists or searches files in a folder or checkout thread for `@` composer mentions
 * using only the host routes already forwarded to paired devices
 * (`/api/code/files/search`, `/api/code/files/listing`, and
 * `/api/work/files/listing`). Never adds host reach or reveals absolute roots.
 */
export async function listMobileThreadMentionFiles(input: {
  readonly transport: MobileRemoteTransport;
  readonly scope: MobileMentionFileScope;
  readonly query: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileMentionFilesResult> {
  const trimmed = input.query.trim();
  try {
    if (input.scope.mode === THREAD_ROUTE.checkout) {
      return trimmed.length > 0
        ? await searchCodeMentionFiles(input.transport, input.scope, trimmed, input.signal)
        : await listCodeDirectory(input.transport, input.scope, undefined, input.signal, true);
    }
    return await listWorkMentionFiles(input.transport, input.scope, trimmed, input.signal);
  } catch {
    return { status: "unavailable", message: "Files could not be read from this computer." };
  }
}

/**
 * Lists one directory of a folder or checkout thread for the read-only Files pane,
 * keeping directories first and files after them.
 */
export async function listMobileThreadDirectory(input: {
  readonly transport: MobileRemoteTransport;
  readonly scope: MobileMentionFileScope;
  readonly directory?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MobileMentionFilesResult> {
  try {
    if (input.scope.mode === THREAD_ROUTE.checkout) {
      return await listCodeDirectory(
        input.transport,
        input.scope,
        input.directory,
        input.signal,
        false,
      );
    }
    const params = new URLSearchParams({
      projectId: input.scope.projectId,
      threadId: input.scope.threadId,
    });
    if (input.directory !== undefined && input.directory.length > 0) {
      params.set("directory", input.directory);
    }
    const response = await input.transport.authenticatedFetch({
      method: "GET",
      path: "/api/work/files/listing",
      query: `?${params.toString()}`,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!response.ok) return failedRead(response.status, "Files could not be read.");
    const decoded = decodeHostAnswer(WorkFileListingResult)(await response.json());
    if (decoded.status === "failed") {
      return {
        status: decoded.failure.category === "unauthorized" ? "refused" : "unavailable",
        message: decoded.failure.message,
      };
    }
    const previewHostId = decoded.listing.previewHostId;
    const files: MobileMentionFileCandidate[] = decoded.listing.entries.map((entry) =>
      entry.kind === "directory"
        ? { kind: "directory", path: entry.path }
        : {
            kind: "file",
            path: entry.path,
            byteLength: entry.byteLength,
            ...workPreviewMeta(previewHostId, entry.preview),
          },
    );
    return {
      status: "ready",
      files: sortDirectoriesFirst(files),
      truncated: decoded.listing.truncated,
    };
  } catch {
    return { status: "unavailable", message: "Files could not be read from this computer." };
  }
}

function workPreviewMeta(
  previewHostId: string | undefined,
  preview: WorkFileListingPreview | undefined,
): { readonly preview?: MobileMentionFileCandidate["preview"] } {
  if (previewHostId === undefined || preview === undefined) return {};
  return {
    preview: {
      hostId: String(previewHostId),
      targetId: String(preview.targetId),
      opaqueRef: String(preview.opaqueRef),
    },
  };
}

function sortDirectoriesFirst(
  entries: ReadonlyArray<MobileMentionFileCandidate>,
): ReadonlyArray<MobileMentionFileCandidate> {
  const copy = [...entries];
  copy.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
    return a.path.localeCompare(b.path);
  });
  return copy;
}

async function searchCodeMentionFiles(
  transport: MobileRemoteTransport,
  scope: Extract<MobileMentionFileScope, { readonly mode: typeof THREAD_ROUTE.checkout }>,
  query: string,
  signal: AbortSignal | undefined,
): Promise<MobileMentionFilesResult> {
  const params = new URLSearchParams({
    threadId: scope.threadId,
    checkoutId: scope.checkoutId,
    scope: "path",
    query,
  });
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: "/api/code/files/search",
    query: `?${params.toString()}`,
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) return failedRead(response.status, "Files could not be searched.");
  const decoded = decodeHostAnswer(CodeSearchResult)(await response.json());
  if (decoded.status === "failed") {
    return {
      status: decoded.failure.category === "unauthorized" ? "refused" : "unavailable",
      message: decoded.failure.message,
    };
  }
  const seen = new Set<string>();
  const matches: MobileMentionFileCandidate[] = [];
  let capped = false;
  for (const match of decoded.search.matches) {
    // Only checkout-relative paths without an external folder root are offered.
    if (match.folder !== undefined) continue;
    const path = String(match.path);
    if (seen.has(path)) continue;
    seen.add(path);
    if (matches.length >= MAX_MENTION_RESULTS) {
      capped = true;
      break;
    }
    matches.push({ kind: "file", path });
  }
  return {
    status: "ready",
    files: matches,
    truncated: decoded.search.truncated || capped,
  };
}

async function listCodeDirectory(
  transport: MobileRemoteTransport,
  scope: Extract<MobileMentionFileScope, { readonly mode: typeof THREAD_ROUTE.checkout }>,
  directory: string | undefined,
  signal: AbortSignal | undefined,
  filesOnlyForMentions: boolean,
): Promise<MobileMentionFilesResult> {
  const params = new URLSearchParams({
    threadId: scope.threadId,
    checkoutId: scope.checkoutId,
  });
  if (directory !== undefined && directory.length > 0) {
    params.set("directory", directory);
  }
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: "/api/code/files/listing",
    query: `?${params.toString()}`,
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) return failedRead(response.status, "Files could not be read.");
  const decoded = decodeHostAnswer(CodeFileListingResult)(await response.json());
  if (decoded.status === "failed") {
    return {
      status: decoded.failure.category === "unauthorized" ? "refused" : "unavailable",
      message: decoded.failure.message,
    };
  }
  const entries: MobileMentionFileCandidate[] = decoded.listing.entries.map((entry) =>
    entry.kind === "directory"
      ? { kind: "directory", path: String(entry.path) }
      : {
          kind: "file",
          path: String(entry.path),
          byteLength: entry.byteLength,
          ...(entry.availability.status === "available" ? {} : { unavailable: true }),
        },
  );
  if (filesOnlyForMentions) {
    const sorted = sortByKindAndPath(entries.filter((entry) => entry.kind === "file"));
    return {
      status: "ready",
      files: sorted.slice(0, MAX_MENTION_RESULTS),
      truncated: decoded.listing.truncated || sorted.length > MAX_MENTION_RESULTS,
    };
  }
  return {
    status: "ready",
    files: sortDirectoriesFirst(entries),
    truncated: decoded.listing.truncated,
  };
}

async function listWorkMentionFiles(
  transport: MobileRemoteTransport,
  scope: Extract<MobileMentionFileScope, { readonly mode: typeof THREAD_ROUTE.folder }>,
  query: string,
  signal: AbortSignal | undefined,
): Promise<MobileMentionFilesResult> {
  const listed = await listMobileThreadDirectory({ transport, scope, signal });
  if (listed.status !== "ready") return listed;
  const lowered = query.toLowerCase();
  const matching = listed.files.filter(
    (entry) =>
      entry.kind === "file" && (lowered.length === 0 || entry.path.toLowerCase().includes(lowered)),
  );
  const sorted = sortByKindAndPath(matching);
  return {
    status: "ready",
    files: sorted.slice(0, MAX_MENTION_RESULTS),
    truncated: listed.truncated || sorted.length > MAX_MENTION_RESULTS,
  };
}

function failedRead(
  status: number,
  fallback: string,
): { readonly status: "refused" | "unavailable"; readonly message: string } {
  return {
    status: status === 401 || status === 403 ? "refused" : "unavailable",
    message:
      status === 401 || status === 403
        ? `${fallback} This computer does not share its files with this phone.`
        : fallback,
  };
}
