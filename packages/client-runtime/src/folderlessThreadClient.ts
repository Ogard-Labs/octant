import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import { sendWithTypedClaim } from "./typedClaim";
import { threadFailureWords } from "@octant/contracts/thread-responses";
import {
  HARNESS_QUESTION_FILES_MEDIA_TYPE,
  decodeFolderlessCitedFileRequest,
  decodeFolderlessRouteCommand,
  decodeFolderlessThreadWindowRequest,
  MAX_FOLDERLESS_NDJSON_LINE_BYTES,
  FolderlessArchivedThreads,
  FolderlessAttachment,
  FolderlessThreadBootstrap,
  FolderlessCitedFileResultEnvelope,
  type FolderlessCitedFileResult,
  FolderlessThreadNavigation,
  FolderlessThreadCommandResult,
  type FolderlessThreadEventFrame,
  FolderlessThreadFailure,
  type ThreadId,
  FolderlessThreadView,
  FolderlessThreadWindow,
  type FolderlessThreadWindowRequest,
  FolderlessTranscriptSearch,
  ThreadWithoutFolder,
  decodeHostAnswer,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";
import { ListReader } from "./listReader";
import {
  FolderlessThreadNdjsonFailure,
  iterateFolderlessThreadEventNdjson,
} from "./folderlessThreadNdjsonStream";

export { MAX_FOLDERLESS_NDJSON_LINE_BYTES };

export interface FolderlessAttachmentUpload {
  readonly threadId: ThreadId;
  readonly attachmentId: FolderlessAttachment["id"];
  readonly displayName: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

export interface FolderlessAttachmentDiscard {
  readonly threadId: ThreadId;
  readonly attachmentId: FolderlessAttachment["id"];
}

export interface FolderlessThreadClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

/** Only the authenticated window route also accepts the two Tools off commands. */
export type FolderlessRouteCommand = ReturnType<typeof decodeFolderlessRouteCommand>;

export interface FolderlessThreadClient {
  /** A paired reader uses this transport without a local window capability. */
  readonly toolsOffReadOnly?: true;
  bootstrap(): Promise<FolderlessThreadBootstrap>;
  navigation(signal?: AbortSignal): Promise<FolderlessThreadNavigation>;
  /**
   * One page of archived threads, newest first, which bootstrap and navigation
   * leave out. A host without the route answers 404, which arrives as a failure.
   */
  archivedThreads?(page?: {
    readonly before?: string;
    readonly limit?: number;
    /** Only this Project's archived threads; a host that predates it refuses the query. */
    readonly projectId?: string;
  }): Promise<FolderlessArchivedThreads>;
  search(query: string): Promise<ReadonlyArray<FolderlessThreadBootstrap["threads"][number]>>;
  searchTranscript(query: string): Promise<FolderlessTranscriptSearch>;
  thread(threadId: ThreadId): Promise<FolderlessThreadView>;
  /**
   * One page of the thread's active turns: the newest, or the page before,
   * after, or ending with one turn. A host without the route answers 404,
   * which arrives as a failure whose `status` is 404; the caller then reads
   * `thread`.
   */
  threadWindow(
    threadId: ThreadId,
    request: FolderlessThreadWindowRequest,
    signal?: AbortSignal,
  ): Promise<FolderlessThreadWindow>;
  execute(command: FolderlessRouteCommand): Promise<FolderlessThreadCommandResult>;
  upload(input: FolderlessAttachmentUpload): Promise<FolderlessAttachment>;
  discard(input: FolderlessAttachmentDiscard): Promise<FolderlessAttachment>;
  /**
   * An attachment's bytes, from the thread that holds it. The host serves a
   * type a model does not take natively as a byte stream, never as itself.
   */
  attachment(input: FolderlessAttachmentDiscard): Promise<Blob>;
  /**
   * The host's small picture of an image attachment, made from its pixels
   * behind the attachment's own check. A transcript draws its chips from this,
   * so it does not fetch every original to show a thumbnail.
   */
  attachmentThumbnail(input: FolderlessAttachmentDiscard): Promise<Blob>;
  /** Resolves a file path cited in a Chat reply read-only through host policy. */
  openCitedFile?(threadId: ThreadId, path: string): Promise<FolderlessCitedFileResult>;
  /** Reads staged bytes for a read-only cited host file opened from Chat. */
  citedFileContent?(contentId: string): Promise<Uint8Array>;
  subscribe(
    threadId: ThreadId,
    afterSequence: number,
    signal: AbortSignal,
  ): AsyncIterable<FolderlessThreadEventFrame>;
}

export class FolderlessThreadClientFailure extends Error {
  readonly category: FolderlessThreadFailure["category"];
  /** The HTTP status the host answered with; absent when it gave no answer the client could read. */
  readonly status: number | undefined;

  constructor(failure: FolderlessThreadFailure, status?: number) {
    super(threadFailureWords(failure.message));
    this.name = "FolderlessThreadClientFailure";
    this.category = failure.category;
    this.status = status;
  }
}

export function createFolderlessThreadClient(
  options: FolderlessThreadClientOptions,
): FolderlessThreadClient {
  const fetch = bindFetchPort(options.fetch);
  const headers = { "x-octant-window-capability": options.windowCapability };
  const lists = new ListReader(FolderlessThreadNavigation, fetch);
  const questionHeaders = { ...headers, accept: HARNESS_QUESTION_FILES_MEDIA_TYPE };
  const toolsOffReadOnly = options.windowCapability.length === 0;
  return {
    ...(toolsOffReadOnly ? { toolsOffReadOnly: true } : {}),
    bootstrap() {
      return request(
        fetch,
        new URL("/api/chat/bootstrap", options.baseUrl).toString(),
        { method: "GET", headers },
        decodeHostAnswer(FolderlessThreadBootstrap),
      );
    },
    navigation(signal) {
      return lists.navigation(
        new URL("/api/chat/navigation", options.baseUrl),
        (url) =>
          requestRaw(fetch, url, {
            method: "GET",
            headers,
            ...(signal === undefined ? {} : { signal }),
          }),
        readResponse,
        unavailable,
        signal,
      );
    },
    archivedThreads(page) {
      const url = new URL("/api/chat/archived", options.baseUrl);
      if (page?.limit !== undefined) url.searchParams.set("limit", String(page.limit));
      if (page?.before !== undefined) url.searchParams.set("before", page.before);
      if (page?.projectId !== undefined) url.searchParams.set("projectId", page.projectId);
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(FolderlessArchivedThreads),
      );
    },
    search(query) {
      const url = new URL("/api/chat/search", options.baseUrl);
      url.searchParams.set("q", query);
      return request(fetch, url.toString(), { method: "GET", headers }, decodeThreadArray);
    },
    searchTranscript(query) {
      const url = new URL("/api/chat/transcript-search", options.baseUrl);
      url.searchParams.set("q", query);
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(FolderlessTranscriptSearch),
      );
    },
    thread(threadId) {
      return request(
        fetch,
        new URL(`/api/chat/threads/${encodeURIComponent(threadId)}`, options.baseUrl).toString(),
        { method: "GET", headers: questionHeaders },
        decodeHostAnswer(FolderlessThreadView),
      );
    },
    async threadWindow(threadId, windowRequest, signal) {
      let validated: FolderlessThreadWindowRequest;
      try {
        validated = decodeFolderlessThreadWindowRequest(windowRequest);
      } catch {
        throw new FolderlessThreadClientFailure({
          category: "invalid",
          message: "The request for this section of the conversation is invalid.",
        });
      }
      const url = new URL(
        `/api/chat/threads/${encodeURIComponent(threadId)}/window`,
        options.baseUrl,
      );
      url.searchParams.set("limit", String(validated.limit));
      for (const anchor of ["before", "after", "through"] as const) {
        const turnId = validated[anchor];
        if (turnId !== undefined) url.searchParams.set(anchor, turnId);
      }
      const response = await requestRaw(fetch, url.toString(), {
        method: "GET",
        headers: questionHeaders,
        ...(signal === undefined ? {} : { signal }),
      });
      // An older host has no window route and answers its plain 404 page.
      if (response.status === 404) {
        throw new FolderlessThreadClientFailure(
          {
            category: "unsupported",
            message: "This host cannot load a section of the conversation.",
          },
          404,
        );
      }
      return readResponse(response, decodeHostAnswer(FolderlessThreadWindow));
    },
    async execute(command) {
      let validated: FolderlessRouteCommand;
      try {
        validated = decodeFolderlessRouteCommand(command);
      } catch {
        throw invalidCommand();
      }
      if (
        toolsOffReadOnly &&
        (validated.kind === THREAD_COMMAND.text.createToolsOff ||
          validated.kind === THREAD_COMMAND.text.sendToolsOffTurn)
      ) {
        throw new FolderlessThreadClientFailure({
          category: "unauthorized",
          message: "Tools off requires a live local window.",
        });
      }
      return sendWithTypedClaim(
        validated,
        (sent) =>
          request(
            fetch,
            new URL(
              sent.kind === THREAD_COMMAND.text.answerTurnQuestion && sent.attachments !== undefined
                ? "/api/chat/question-files"
                : THREAD_COMMAND_PATH.text,
              options.baseUrl,
            ).toString(),
            {
              method: "POST",
              headers: { ...questionHeaders, "content-type": "application/json" },
              body: serializeThreadCommand(sent),
            },
            decodeHostAnswer(FolderlessThreadCommandResult),
          ),
        (error) => error instanceof FolderlessThreadClientFailure && error.category === "invalid",
      );
    },
    upload(input) {
      const bytes = new Uint8Array(input.bytes);
      return request(
        fetch,
        new URL("/api/chat/attachments", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            ...headers,
            "content-type": input.mediaType,
            [THREAD_HEADERS.text.threadId]: String(input.threadId),
            [THREAD_HEADERS.text.attachmentId]: String(input.attachmentId),
            [THREAD_HEADERS.text.displayName]: encodeURIComponent(input.displayName),
          },
          body: bytes,
        },
        decodeHostAnswer(FolderlessAttachment),
      );
    },
    discard(input) {
      return request(
        fetch,
        new URL(
          `/api/chat/attachments/${encodeURIComponent(input.attachmentId)}`,
          options.baseUrl,
        ).toString(),
        {
          method: "DELETE",
          headers: {
            ...headers,
            [THREAD_HEADERS.text.threadId]: String(input.threadId),
          },
        },
        decodeHostAnswer(FolderlessAttachment),
      );
    },
    async attachment(input) {
      const response = await requestRaw(
        fetch,
        new URL(
          `/api/chat/attachments/${encodeURIComponent(input.attachmentId)}`,
          options.baseUrl,
        ).toString(),
        {
          method: "GET",
          headers: { ...headers, [THREAD_HEADERS.text.threadId]: String(input.threadId) },
        },
      );
      if (!response.ok) await rejectFailure(response);
      return response.blob();
    },
    async attachmentThumbnail(input) {
      const response = await requestRaw(
        fetch,
        new URL(
          `/api/chat/attachments/${encodeURIComponent(input.attachmentId)}/picture?size=small`,
          options.baseUrl,
        ).toString(),
        {
          method: "GET",
          headers: { ...headers, [THREAD_HEADERS.text.threadId]: String(input.threadId) },
        },
      );
      if (!response.ok) await rejectFailure(response);
      return response.blob();
    },
    async openCitedFile(threadId, path) {
      let validated: ReturnType<typeof decodeFolderlessCitedFileRequest>;
      try {
        validated = decodeFolderlessCitedFileRequest({ threadId, path });
      } catch {
        throw invalidCommand();
      }
      const envelope = await request(
        fetch,
        new URL("/api/chat/cited-file", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(FolderlessCitedFileResultEnvelope),
      );
      return envelope.result;
    },
    async citedFileContent(contentId) {
      const response = await requestRaw(
        fetch,
        new URL(
          `/api/chat/cited-file/content/${encodeURIComponent(contentId)}`,
          options.baseUrl,
        ).toString(),
        { method: "GET", headers },
      );
      if (!response.ok) await rejectFailure(response);
      return new Uint8Array(await response.arrayBuffer());
    },
    subscribe(threadId, afterSequence, signal) {
      const url = new URL(
        `/api/chat/threads/${encodeURIComponent(threadId)}/events`,
        options.baseUrl,
      );
      url.searchParams.set("afterSequence", String(afterSequence));
      // Ask for the body behind each streamed delta so the thread view can
      // grow in place instead of re-reading the whole thread per frame.
      url.searchParams.set("contents", "1");
      // Ask for the receipt or failure of a compaction of the session as it ends.
      url.searchParams.set("compaction", "1");
      // Take streamed deltas as append-only frames; the client understands the kind.
      url.searchParams.set("appended", "1");
      // Take each tool event as the one step it changed, not the whole attempt.
      url.searchParams.set("toolSteps", "1");
      return parseNdjsonFrames(
        requestRaw(fetch, url.toString(), { method: "GET", headers: questionHeaders, signal }),
        threadId,
        afterSequence,
        signal,
      );
    },
  };
}

async function* parseNdjsonFrames(
  responsePromise: Promise<Response>,
  threadId: ThreadId,
  afterSequence: number,
  signal: AbortSignal,
): AsyncGenerator<FolderlessThreadEventFrame> {
  const response = await responsePromise;
  if (!response.ok) {
    await rejectFailure(response);
  }
  try {
    yield* iterateFolderlessThreadEventNdjson(response, threadId, afterSequence, signal);
  } catch (error) {
    if (error instanceof FolderlessThreadNdjsonFailure) {
      throw malformedResponse();
    }
    throw error;
  }
}

async function request<T>(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  decode: (value: unknown) => T,
): Promise<T> {
  return readResponse(await requestRaw(fetch, url, init), decode);
}

async function readResponse<T>(response: Response, decode: (value: unknown) => T): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw malformedResponse();
  }
  if (!response.ok) {
    try {
      throw new FolderlessThreadClientFailure(
        decodeHostAnswer(FolderlessThreadFailure)(body),
        response.status,
      );
    } catch (error) {
      if (error instanceof FolderlessThreadClientFailure) throw error;
      throw malformedResponse();
    }
  }
  try {
    return decode(body);
  } catch {
    throw malformedResponse();
  }
}

async function requestRaw(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw unavailable();
  }
}

async function rejectFailure(response: Response): Promise<never> {
  let body: unknown;
  try {
    body = await response.json();
    throw new FolderlessThreadClientFailure(
      decodeHostAnswer(FolderlessThreadFailure)(body),
      response.status,
    );
  } catch (error) {
    if (error instanceof FolderlessThreadClientFailure) throw error;
    throw malformedResponse();
  }
}

function decodeThreadArray(
  value: unknown,
): ReadonlyArray<FolderlessThreadBootstrap["threads"][number]> {
  if (!Array.isArray(value)) throw new Error("invalid");
  return value.map((item) => decodeHostAnswer(ThreadWithoutFolder)(item));
}

function unavailable(): FolderlessThreadClientFailure {
  return new FolderlessThreadClientFailure({
    category: "unavailable",
    message: "The thread service is unavailable.",
  });
}

function invalidCommand(): FolderlessThreadClientFailure {
  return new FolderlessThreadClientFailure({
    category: "invalid",
    message: "Thread command is invalid.",
  });
}

function malformedResponse(): FolderlessThreadClientFailure {
  return new FolderlessThreadClientFailure({
    category: "unavailable",
    message: "The thread service returned an invalid response.",
  });
}
