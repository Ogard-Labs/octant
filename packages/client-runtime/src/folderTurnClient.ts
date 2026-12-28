import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import { createProjectHookClient, type ProjectHookClient } from "./projectHookClient";
import { sendWithTypedClaim } from "./typedClaim";
import {
  MAX_FOLDER_ATTACHMENT_BYTES,
  decodeCancelFolderTurnCommand,
  decodeFolderTurnFailure,
  type FolderTurnFailure,
  decodeRewindFolderThreadCommand,
  type RewindFolderThreadCommand,
  FolderThreadRewindResult,
  decodeFolderAttachmentId,
  decodeFolderAttachmentMediaType,
  decodeThreadId,
  type ThreadId,
  decodeFolderThreadTranscriptWindowRequest,
  decodeFolderTurnRequestId,
  decodeStartFolderThreadTurnCommand,
  type CancelFolderTurnCommand,
  type FolderAttachmentId,
  type FolderAttachmentMediaType,
  FolderAttachmentReference,
  FolderThreadTranscript,
  FolderThreadTranscriptWindow,
  type FolderThreadTranscriptWindowRequest,
  FolderTurnCancelResult,
  FolderTurnLookupResult,
  type FolderTurnRequestId,
  type FolderTurnStreamFrame,
  type StartFolderThreadTurnCommand,
  decodeHostAnswer,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";
import { iterateFolderTurnNdjson } from "./folderTurnNdjsonStream";

export interface FolderTurnClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface FolderTurnClient extends Partial<ProjectHookClient> {
  startFirstTurn(command: StartFolderThreadTurnCommand): Promise<FolderTurnLookupResult>;
  lookupFirstTurn(requestId: FolderTurnRequestId): Promise<FolderTurnLookupResult>;
  cancelFirstTurn(command: CancelFolderTurnCommand): Promise<FolderTurnCancelResult>;
  /**
   * Rewind the thread in place to just before one of its turns. Optional so a
   * client built without it simply offers no rewind.
   */
  rewindThread?(command: RewindFolderThreadCommand): Promise<FolderThreadRewindResult>;
  transcript(threadId: ThreadId, signal?: AbortSignal): Promise<FolderThreadTranscript>;
  /**
   * One page of the thread: the newest turns, or those just before `before`.
   * A host without the route answers 404; the caller then reads `transcript`.
   */
  transcriptWindow(
    threadId: ThreadId,
    request: FolderThreadTranscriptWindowRequest,
    signal?: AbortSignal,
  ): Promise<FolderThreadTranscriptWindow>;
  subscribe(
    threadId: ThreadId,
    afterSequence: number,
    signal: AbortSignal,
  ): AsyncGenerator<FolderTurnStreamFrame>;
  /**
   * Hand the host one image for a thread's next turn. The host answers with
   * the reference the next turn names by ID. Nothing about the
   * bytes is decided here.
   */
  putAttachment(input: {
    readonly threadId: ThreadId;
    readonly attachmentId: FolderAttachmentId;
    readonly displayName: string;
    readonly mediaType: FolderAttachmentMediaType;
    readonly bytes: Uint8Array;
  }): Promise<FolderAttachmentReference>;
  /** Drop a staged image the composer no longer carries. */
  discardAttachment(threadId: ThreadId, attachmentId: FolderAttachmentId): Promise<void>;
  /**
   * The host's picture of an image a turn was sent, made from its pixels
   * behind the thread's own check: `small` for a transcript's chip, `large`
   * for the viewer.
   */
  attachmentPicture(
    threadId: ThreadId,
    reference: FolderAttachmentReference,
    size: "small" | "large",
  ): Promise<Blob>;
  /**
   * The bytes of a file a turn was sent, behind the thread's own check, as
   * data: the host never names the file's own type, so the caller decides how
   * to show it (text as text) or offers it as a download.
   */
  attachmentFile(threadId: ThreadId, reference: FolderAttachmentReference): Promise<Blob>;
}

export class FolderTurnClientFailure extends Error {
  readonly status: number;
  readonly category: FolderTurnFailure["category"] | undefined;

  constructor(message: string, status: number, category?: FolderTurnFailure["category"]) {
    super(message);
    this.name = "FolderTurnClientFailure";
    this.status = status;
    this.category = category;
  }
}

export function createFolderTurnClient(options: FolderTurnClientOptions): FolderTurnClient {
  validateLoopbackBaseUrl(options.baseUrl);
  const fetch = bindFetchPort(options.fetch);
  return {
    ...createProjectHookClient(options),
    async startFirstTurn(command) {
      let validated: StartFolderThreadTurnCommand;
      try {
        validated = decodeStartFolderThreadTurnCommand(command);
      } catch {
        throw new FolderTurnClientFailure("Turn command is invalid.", 0);
      }
      return sendWithTypedClaim(
        validated,
        (sent) =>
          postJson(
            fetch,
            options,
            THREAD_COMMAND_PATH.startFolderTurn,
            sent,
            decodeHostAnswer(FolderTurnLookupResult),
            "Turn start failed.",
          ),
        (error) => error instanceof FolderTurnClientFailure && error.status === 400,
      );
    },
    async lookupFirstTurn(requestId) {
      let validated: FolderTurnRequestId;
      try {
        validated = decodeFolderTurnRequestId(requestId);
      } catch {
        throw new FolderTurnClientFailure("Turn request id is invalid.", 0);
      }
      return getJson(
        fetch,
        options,
        `/api/work/turns/${validated}`,
        decodeHostAnswer(FolderTurnLookupResult),
        "Turn lookup failed.",
      );
    },
    async cancelFirstTurn(command) {
      let validated: CancelFolderTurnCommand;
      try {
        validated = decodeCancelFolderTurnCommand(command);
      } catch {
        throw new FolderTurnClientFailure("Turn cancel command is invalid.", 0);
      }
      return postJson(
        fetch,
        options,
        THREAD_COMMAND_PATH.cancelFolderTurn,
        validated,
        decodeHostAnswer(FolderTurnCancelResult),
        "Turn cancel failed.",
      );
    },
    async rewindThread(command) {
      let validated: RewindFolderThreadCommand;
      try {
        validated = decodeRewindFolderThreadCommand(command);
      } catch {
        throw new FolderTurnClientFailure("Thread rewind command is invalid.", 0);
      }
      return postJson(
        fetch,
        options,
        THREAD_COMMAND_PATH.rewindFolderTurn,
        validated,
        decodeHostAnswer(FolderThreadRewindResult),
        "Rewind failed.",
      );
    },
    async transcript(threadId, signal) {
      return getJson(
        fetch,
        options,
        `/api/work/turns/transcript/${threadId}`,
        decodeHostAnswer(FolderThreadTranscript),
        "Transcript lookup failed.",
        signal,
      );
    },
    async transcriptWindow(threadId, request, signal) {
      let validated: FolderThreadTranscriptWindowRequest;
      try {
        decodeThreadId(threadId);
        validated = decodeFolderThreadTranscriptWindowRequest(request);
      } catch {
        throw new FolderTurnClientFailure("Thread transcript window request is invalid.", 0);
      }
      const query = new URLSearchParams({ limit: String(validated.limit) });
      if (validated.before !== undefined) query.set("before", validated.before);
      return getJson(
        fetch,
        options,
        `/api/work/turns/window/${encodeURIComponent(threadId)}?${query.toString()}`,
        decodeHostAnswer(FolderThreadTranscriptWindow),
        "Transcript lookup failed.",
        signal,
      );
    },
    subscribe(threadId, afterSequence, signal) {
      try {
        decodeThreadId(threadId);
        if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) throw new Error("cursor");
      } catch {
        return rejectedWorkStream(new FolderTurnClientFailure("Turn stream is invalid.", 0));
      }
      const url = new URL(
        `/api/work/turns/stream/${encodeURIComponent(threadId)}`,
        options.baseUrl,
      );
      url.searchParams.set("afterSequence", String(afterSequence));
      return parseFolderTurnStream(
        fetch(url.toString(), {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          signal,
        }),
        threadId,
        afterSequence,
        signal,
      );
    },
    async putAttachment(input) {
      try {
        decodeThreadId(input.threadId);
        decodeFolderAttachmentId(input.attachmentId);
        decodeFolderAttachmentMediaType(input.mediaType);
      } catch {
        throw new FolderTurnClientFailure("Thread attachment is invalid.", 0);
      }
      if (input.bytes.byteLength === 0 || input.bytes.byteLength > MAX_FOLDER_ATTACHMENT_BYTES) {
        throw new FolderTurnClientFailure("Thread attachment is invalid.", 0);
      }
      if (input.displayName.trim().length === 0) {
        throw new FolderTurnClientFailure("Thread attachment is invalid.", 0);
      }
      let response: Response;
      try {
        response = await fetch(new URL("/api/work/attachments", options.baseUrl).toString(), {
          method: "PUT",
          headers: {
            "content-type": input.mediaType,
            "x-octant-window-capability": options.windowCapability,
            [THREAD_HEADERS.folder.threadId]: String(input.threadId),
            [THREAD_HEADERS.folder.attachmentId]: String(input.attachmentId),
            [THREAD_HEADERS.folder.displayName]: encodeURIComponent(input.displayName),
          },
          body: input.bytes as unknown as BodyInit,
        });
      } catch {
        throw new FolderTurnClientFailure("Turn service is unavailable.", 0);
      }
      const payload: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new FolderTurnClientFailure(
          responseMessage(payload, "Attachment upload failed."),
          response.status,
        );
      }
      try {
        return decodeHostAnswer(FolderAttachmentReference)(payload);
      } catch {
        throw new FolderTurnClientFailure("Turn service returned an invalid response.", 0);
      }
    },
    async attachmentPicture(threadId, reference, size) {
      const url = new URL("/api/work/attachments/picture", options.baseUrl);
      url.searchParams.set("thread", String(threadId));
      url.searchParams.set("attachment", String(reference.attachmentId));
      url.searchParams.set("mediaType", reference.mediaType);
      url.searchParams.set("byteLength", String(reference.byteLength));
      url.searchParams.set("digest", reference.digest);
      url.searchParams.set("size", size);
      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
        });
      } catch {
        throw new FolderTurnClientFailure("Attachment picture is unavailable.", 0);
      }
      if (!response.ok) {
        throw new FolderTurnClientFailure("Attachment picture is unavailable.", response.status);
      }
      return response.blob();
    },
    async attachmentFile(threadId, reference) {
      const url = new URL("/api/work/attachments/file", options.baseUrl);
      url.searchParams.set("thread", String(threadId));
      url.searchParams.set("attachment", String(reference.attachmentId));
      url.searchParams.set("byteLength", String(reference.byteLength));
      url.searchParams.set("digest", reference.digest);
      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
        });
      } catch {
        throw new FolderTurnClientFailure("Attachment is unavailable.", 0);
      }
      if (!response.ok) {
        throw new FolderTurnClientFailure("Attachment is unavailable.", response.status);
      }
      return response.blob();
    },
    async discardAttachment(threadId, attachmentId) {
      try {
        decodeThreadId(threadId);
        decodeFolderAttachmentId(attachmentId);
      } catch {
        throw new FolderTurnClientFailure("Thread attachment is invalid.", 0);
      }
      const url = new URL("/api/work/attachments", options.baseUrl);
      url.searchParams.set("thread", String(threadId));
      url.searchParams.set("attachment", String(attachmentId));
      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method: "DELETE",
          headers: { "x-octant-window-capability": options.windowCapability },
        });
      } catch {
        throw new FolderTurnClientFailure("Turn service is unavailable.", 0);
      }
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => ({}));
        throw new FolderTurnClientFailure(
          responseMessage(payload, "Attachment discard failed."),
          response.status,
        );
      }
    },
  };
}

async function* parseFolderTurnStream(
  responsePromise: Promise<Response>,
  threadId: ThreadId,
  afterSequence: number,
  signal: AbortSignal,
): AsyncGenerator<FolderTurnStreamFrame> {
  let response: Response;
  try {
    response = await responsePromise;
  } catch {
    if (signal.aborted) return;
    throw new FolderTurnClientFailure("Turn stream is unavailable.", 0);
  }
  if (!response.ok)
    throw new FolderTurnClientFailure("Turn stream is unavailable.", response.status);
  for await (const frames of iterateFolderTurnNdjson(response, {
    threadId: String(threadId),
    afterSequence,
    signal,
    invalid: (message) => new FolderTurnClientFailure(message, 0),
  })) {
    for (const frame of frames) yield frame;
  }
}

// oxlint-disable-next-line require-yield -- the stream fails on first pull and never yields.
async function* rejectedWorkStream(error: Error): AsyncGenerator<FolderTurnStreamFrame> {
  throw error;
}

async function postJson<T>(
  fetch: typeof globalThis.fetch,
  options: FolderTurnClientOptions,
  path: string,
  body: unknown,
  decode: (value: unknown) => T,
  failureMessage: string,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(new URL(path, options.baseUrl).toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": options.windowCapability,
      },
      body: serializeThreadCommand(body),
    });
  } catch {
    throw new FolderTurnClientFailure("Turn service is unavailable.", 0);
  }
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new FolderTurnClientFailure(
      responseMessage(payload, failureMessage),
      response.status,
      responseCategory(payload),
    );
  }
  try {
    return decode(payload);
  } catch {
    throw new FolderTurnClientFailure("Turn service returned an invalid response.", 0);
  }
}

async function getJson<T>(
  fetch: typeof globalThis.fetch,
  options: FolderTurnClientOptions,
  path: string,
  decode: (value: unknown) => T,
  failureMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(new URL(path, options.baseUrl).toString(), {
      method: "GET",
      headers: { "x-octant-window-capability": options.windowCapability },
      ...(signal === undefined ? {} : { signal }),
    });
  } catch {
    throw new FolderTurnClientFailure("Turn service is unavailable.", 0);
  }
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new FolderTurnClientFailure(
      responseMessage(payload, failureMessage),
      response.status,
      responseCategory(payload),
    );
  }
  try {
    return decode(payload);
  } catch {
    throw new FolderTurnClientFailure("Turn service returned an invalid response.", 0);
  }
}

function responseCategory(body: unknown): FolderTurnFailure["category"] | undefined {
  try {
    return decodeFolderTurnFailure(body).category;
  } catch {
    return undefined;
  }
}

function responseMessage(body: unknown, fallback: string): string {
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
    throw new FolderTurnClientFailure("Turn base URL is invalid.", 0);
  }
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && url.hostname !== "::1") {
    throw new FolderTurnClientFailure("Turn base URL must be loopback.", 0);
  }
}
