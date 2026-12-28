import { THREAD_HEADERS } from "@octant/contracts/thread-protocol";
import { createProjectHookClient, type ProjectHookClient } from "./projectHookClient";
import { sendWithTypedClaim } from "./typedClaim";
import {
  MAX_WORK_ATTACHMENT_BYTES,
  decodeCancelWorkTurnCommand,
  decodeWorkTurnFailure,
  type WorkTurnFailure,
  decodeRewindFolderThreadCommand,
  type RewindFolderThreadCommand,
  FolderThreadRewindResult,
  decodeWorkAttachmentId,
  decodeWorkAttachmentMediaType,
  decodeThreadId,
  type ThreadId,
  decodeFolderThreadTranscriptWindowRequest,
  decodeWorkTurnRequestId,
  decodeStartFolderThreadTurnCommand,
  type CancelWorkTurnCommand,
  type WorkAttachmentId,
  type WorkAttachmentMediaType,
  WorkAttachmentReference,
  FolderThreadTranscript,
  FolderThreadTranscriptWindow,
  type FolderThreadTranscriptWindowRequest,
  WorkTurnCancelResult,
  WorkTurnLookupResult,
  type WorkTurnRequestId,
  type WorkTurnStreamFrame,
  type StartFolderThreadTurnCommand,
  decodeHostAnswer,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";
import { iterateWorkTurnNdjson } from "./workTurnNdjsonStream";

export interface WorkTurnClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface WorkTurnClient extends Partial<ProjectHookClient> {
  startFirstTurn(command: StartFolderThreadTurnCommand): Promise<WorkTurnLookupResult>;
  lookupFirstTurn(requestId: WorkTurnRequestId): Promise<WorkTurnLookupResult>;
  cancelFirstTurn(command: CancelWorkTurnCommand): Promise<WorkTurnCancelResult>;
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
  ): AsyncGenerator<WorkTurnStreamFrame>;
  /**
   * Hand the host one image for a thread's next turn. The host answers with
   * the reference the next turn names by ID. Nothing about the
   * bytes is decided here.
   */
  putAttachment(input: {
    readonly threadId: ThreadId;
    readonly attachmentId: WorkAttachmentId;
    readonly displayName: string;
    readonly mediaType: WorkAttachmentMediaType;
    readonly bytes: Uint8Array;
  }): Promise<WorkAttachmentReference>;
  /** Drop a staged image the composer no longer carries. */
  discardAttachment(threadId: ThreadId, attachmentId: WorkAttachmentId): Promise<void>;
  /**
   * The host's picture of an image a turn was sent, made from its pixels
   * behind the thread's own check: `small` for a transcript's chip, `large`
   * for the viewer.
   */
  attachmentPicture(
    threadId: ThreadId,
    reference: WorkAttachmentReference,
    size: "small" | "large",
  ): Promise<Blob>;
  /**
   * The bytes of a file a turn was sent, behind the thread's own check, as
   * data: the host never names the file's own type, so the caller decides how
   * to show it (text as text) or offers it as a download.
   */
  attachmentFile(threadId: ThreadId, reference: WorkAttachmentReference): Promise<Blob>;
}

export class WorkTurnClientFailure extends Error {
  readonly status: number;
  readonly category: WorkTurnFailure["category"] | undefined;

  constructor(message: string, status: number, category?: WorkTurnFailure["category"]) {
    super(message);
    this.name = "WorkTurnClientFailure";
    this.status = status;
    this.category = category;
  }
}

export function createWorkTurnClient(options: WorkTurnClientOptions): WorkTurnClient {
  validateLoopbackBaseUrl(options.baseUrl);
  const fetch = bindFetchPort(options.fetch);
  return {
    ...createProjectHookClient(options),
    async startFirstTurn(command) {
      let validated: StartFolderThreadTurnCommand;
      try {
        validated = decodeStartFolderThreadTurnCommand(command);
      } catch {
        throw new WorkTurnClientFailure("Work turn command is invalid.", 0);
      }
      return sendWithTypedClaim(
        validated,
        (sent) =>
          postJson(
            fetch,
            options,
            "/api/work/turns",
            sent,
            decodeHostAnswer(WorkTurnLookupResult),
            "Turn start failed.",
          ),
        (error) => error instanceof WorkTurnClientFailure && error.status === 400,
      );
    },
    async lookupFirstTurn(requestId) {
      let validated: WorkTurnRequestId;
      try {
        validated = decodeWorkTurnRequestId(requestId);
      } catch {
        throw new WorkTurnClientFailure("Work turn request id is invalid.", 0);
      }
      return getJson(
        fetch,
        options,
        `/api/work/turns/${validated}`,
        decodeHostAnswer(WorkTurnLookupResult),
        "Turn lookup failed.",
      );
    },
    async cancelFirstTurn(command) {
      let validated: CancelWorkTurnCommand;
      try {
        validated = decodeCancelWorkTurnCommand(command);
      } catch {
        throw new WorkTurnClientFailure("Work turn cancel command is invalid.", 0);
      }
      return postJson(
        fetch,
        options,
        "/api/work/turns/cancel",
        validated,
        decodeHostAnswer(WorkTurnCancelResult),
        "Turn cancel failed.",
      );
    },
    async rewindThread(command) {
      let validated: RewindFolderThreadCommand;
      try {
        validated = decodeRewindFolderThreadCommand(command);
      } catch {
        throw new WorkTurnClientFailure("Work rewind command is invalid.", 0);
      }
      return postJson(
        fetch,
        options,
        "/api/work/turns/rewind",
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
        throw new WorkTurnClientFailure("Work transcript window request is invalid.", 0);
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
        return rejectedWorkStream(new WorkTurnClientFailure("Turn stream is invalid.", 0));
      }
      const url = new URL(
        `/api/work/turns/stream/${encodeURIComponent(threadId)}`,
        options.baseUrl,
      );
      url.searchParams.set("afterSequence", String(afterSequence));
      return parseWorkTurnStream(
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
        decodeWorkAttachmentId(input.attachmentId);
        decodeWorkAttachmentMediaType(input.mediaType);
      } catch {
        throw new WorkTurnClientFailure("Work attachment is invalid.", 0);
      }
      if (input.bytes.byteLength === 0 || input.bytes.byteLength > MAX_WORK_ATTACHMENT_BYTES) {
        throw new WorkTurnClientFailure("Work attachment is invalid.", 0);
      }
      if (input.displayName.trim().length === 0) {
        throw new WorkTurnClientFailure("Work attachment is invalid.", 0);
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
        throw new WorkTurnClientFailure("Turn service is unavailable.", 0);
      }
      const payload: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkTurnClientFailure(
          responseMessage(payload, "Attachment upload failed."),
          response.status,
        );
      }
      try {
        return decodeHostAnswer(WorkAttachmentReference)(payload);
      } catch {
        throw new WorkTurnClientFailure("Turn service returned an invalid response.", 0);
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
        throw new WorkTurnClientFailure("Attachment picture is unavailable.", 0);
      }
      if (!response.ok) {
        throw new WorkTurnClientFailure("Attachment picture is unavailable.", response.status);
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
        throw new WorkTurnClientFailure("Attachment is unavailable.", 0);
      }
      if (!response.ok) {
        throw new WorkTurnClientFailure("Attachment is unavailable.", response.status);
      }
      return response.blob();
    },
    async discardAttachment(threadId, attachmentId) {
      try {
        decodeThreadId(threadId);
        decodeWorkAttachmentId(attachmentId);
      } catch {
        throw new WorkTurnClientFailure("Work attachment is invalid.", 0);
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
        throw new WorkTurnClientFailure("Turn service is unavailable.", 0);
      }
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => ({}));
        throw new WorkTurnClientFailure(
          responseMessage(payload, "Attachment discard failed."),
          response.status,
        );
      }
    },
  };
}

async function* parseWorkTurnStream(
  responsePromise: Promise<Response>,
  threadId: ThreadId,
  afterSequence: number,
  signal: AbortSignal,
): AsyncGenerator<WorkTurnStreamFrame> {
  let response: Response;
  try {
    response = await responsePromise;
  } catch {
    if (signal.aborted) return;
    throw new WorkTurnClientFailure("Turn stream is unavailable.", 0);
  }
  if (!response.ok) throw new WorkTurnClientFailure("Turn stream is unavailable.", response.status);
  for await (const frames of iterateWorkTurnNdjson(response, {
    threadId: String(threadId),
    afterSequence,
    signal,
    invalid: (message) => new WorkTurnClientFailure(message, 0),
  })) {
    for (const frame of frames) yield frame;
  }
}

// oxlint-disable-next-line require-yield -- the stream fails on first pull and never yields.
async function* rejectedWorkStream(error: Error): AsyncGenerator<WorkTurnStreamFrame> {
  throw error;
}

async function postJson<T>(
  fetch: typeof globalThis.fetch,
  options: WorkTurnClientOptions,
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
      body: JSON.stringify(body),
    });
  } catch {
    throw new WorkTurnClientFailure("Turn service is unavailable.", 0);
  }
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new WorkTurnClientFailure(
      responseMessage(payload, failureMessage),
      response.status,
      responseCategory(payload),
    );
  }
  try {
    return decode(payload);
  } catch {
    throw new WorkTurnClientFailure("Turn service returned an invalid response.", 0);
  }
}

async function getJson<T>(
  fetch: typeof globalThis.fetch,
  options: WorkTurnClientOptions,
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
    throw new WorkTurnClientFailure("Turn service is unavailable.", 0);
  }
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new WorkTurnClientFailure(
      responseMessage(payload, failureMessage),
      response.status,
      responseCategory(payload),
    );
  }
  try {
    return decode(payload);
  } catch {
    throw new WorkTurnClientFailure("Turn service returned an invalid response.", 0);
  }
}

function responseCategory(body: unknown): WorkTurnFailure["category"] | undefined {
  try {
    return decodeWorkTurnFailure(body).category;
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
    throw new WorkTurnClientFailure("Work turn base URL is invalid.", 0);
  }
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && url.hostname !== "::1") {
    throw new WorkTurnClientFailure("Work turn base URL must be loopback.", 0);
  }
}
