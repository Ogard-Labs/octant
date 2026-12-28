import { THREAD_COMMAND_PATH, THREAD_HEADERS } from "@octant/contracts/thread-protocol";
import {
  MAX_FOLDER_ATTACHMENT_BYTES,
  FolderTurnFailure as FolderTurnFailureSchema,
  decodeFolderAttachmentId,
  decodeFolderAttachmentMediaType,
  decodeFolderAttachmentReference,
  decodeThreadId,
  type ThreadId,
  decodeFolderThreadTranscript,
  decodeFolderThreadTranscriptWindow,
  decodeFolderThreadTranscriptWindowRequest,
  decodeFolderTurnStreamFrame,
  MAX_FOLDER_TURN_STREAM_FRAME_BYTES,
  decodeCancelFolderTurnCommand,
  decodeFolderTurnCancelResult,
  decodeFolderThreadRewindResult,
  decodeFolderTurnLookupResult,
  decodeFolderTurnRequestId,
  type FolderAttachmentId,
  type FolderAttachmentMediaType,
  type FolderAttachmentReference,
  type FolderThreadTranscript,
  type FolderThreadTranscriptWindow,
  type FolderThreadTranscriptWindowRequest,
  type FolderTurnCancelResult,
  type FolderThreadRewindResult,
  type FolderTurnFailure,
  type FolderTurnLookupResult,
  type FolderTurnStreamFrame,
  type WindowId,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  authenticateRoutePrincipal,
  boundMessageSender,
  boundPrincipalIsHubIntroduced,
  boundPrincipalIsThePerson,
  retainRouteAdmissionCurrent,
} from "./principalRouteContext";
import {
  HELD_STREAM_BLANK_LINE_MS,
  heldStreamAccepted,
  HeldStreamReaders,
  MAX_HELD_STREAM_BLANK_LINES,
  readsWithin,
  type HeldStreamPlace,
} from "./heldStream";
import { hubActRefusal, type HubActScopePort } from "./hub/hubActScope";
import {
  attachmentPictureResponse,
  decodeAttachmentPictureSize,
  type AttachmentPictures,
  type AttachmentPictureSize,
} from "./image/attachmentPicture";
import { isLoopbackHostname } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";
import { FolderTurnServiceError, type FolderTurnStartOptions } from "./folder/folderTurnService";

const JSON_BODY_LIMIT = 1_048_576;
const METHODS = "GET, POST, PUT, DELETE, OPTIONS";
const HEADERS = [
  "content-type",
  "x-octant-window-capability",
  THREAD_HEADERS.folder.threadId,
  THREAD_HEADERS.folder.attachmentId,
  THREAD_HEADERS.folder.displayName,
].join(", ");
const decodeFolderTurnFailure = Schema.decodeUnknownSync(FolderTurnFailureSchema);

export interface FolderTurnRouteService {
  readonly startFirstTurn: (
    windowId: WindowId,
    command: unknown,
    options?: Pick<FolderTurnStartOptions, "admissionCurrent" | "waitForDispatch">,
  ) => Promise<FolderTurnLookupResult>;
  readonly lookupFirstTurn: (
    windowId: WindowId,
    requestId: string,
  ) => Promise<FolderTurnLookupResult>;
  readonly cancelFirstTurn: (
    windowId: WindowId,
    command: unknown,
  ) => Promise<FolderTurnCancelResult>;
  readonly rewindThread: (
    windowId: WindowId,
    command: unknown,
  ) => Promise<FolderThreadRewindResult>;
  readonly transcript: (windowId: WindowId, threadId: ThreadId) => Promise<FolderThreadTranscript>;
  readonly transcriptWindow: (
    windowId: WindowId,
    threadId: ThreadId,
    request: FolderThreadTranscriptWindowRequest,
  ) => Promise<FolderThreadTranscriptWindow>;
  readonly subscribe: (
    windowId: WindowId,
    threadId: ThreadId,
    afterSequence: number,
    signal: AbortSignal,
  ) => AsyncIterable<FolderTurnStreamFrame>;
  readonly stageAttachment?: (
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly attachmentId: FolderAttachmentId;
      readonly displayName: string;
      readonly mediaType: FolderAttachmentMediaType;
      readonly bytes: Uint8Array;
      readonly signal?: AbortSignal;
    },
  ) => Promise<FolderAttachmentReference>;
  readonly discardAttachment?: (
    windowId: WindowId,
    threadId: ThreadId,
    attachmentId: FolderAttachmentId,
  ) => Promise<void>;
  readonly readAttachment?: (
    windowId: WindowId,
    threadId: ThreadId,
    reference: {
      readonly attachmentId: FolderAttachmentId;
      readonly byteLength: number;
      readonly digest: string;
    },
  ) => Promise<Uint8Array>;
}

export interface FolderTurnRouteDependencies {
  readonly service: FolderTurnRouteService;
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** Makes the smaller pictures of image attachments; absent, the route answers unavailable. */
  readonly attachmentPictures?: AttachmentPictures;
  readonly maxJsonBodySize?: number;
  readonly maxFileBodySize?: number;
  readonly now?: () => number;
  /** The member's Act item for its hub, which bounds where a device only the hub introduced may send, rewind, attach to, or Stop a folder turn. */
  readonly hubActScope?: () => HubActScopePort | undefined;
  /** The Project a folder thread belongs to; undefined for a thread this host does not hold. */
  readonly threadProjectId?: (threadId: ThreadId) => string | undefined;
}

export function createFolderTurnRouteHandler(dependencies: FolderTurnRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const heldStreams = new HeldStreamReaders();
  const jsonLimit = dependencies.maxJsonBodySize ?? JSON_BODY_LIMIT;
  const fileLimit = dependencies.maxFileBodySize ?? MAX_FOLDER_ATTACHMENT_BYTES;

  const hubActTurnRefusal = (
    request: Request,
    threadId: ThreadId | undefined,
    action: "turn" | "stop",
    origin: string | null,
  ): Response | undefined => {
    if (!boundPrincipalIsHubIntroduced(request)) return undefined;
    const projectId = threadId === undefined ? undefined : dependencies.threadProjectId?.(threadId);
    const refusal = hubActRefusal(dependencies.hubActScope?.(), projectId, action);
    return refusal === undefined
      ? undefined
      : failureResponse({ category: "unauthorized", message: refusal }, 403, origin);
  };

  async function handleAttachment(
    request: Request,
    url: URL,
    authenticatedWindowId: WindowId,
    origin: string | null,
  ): Promise<Response> {
    const service = dependencies.service;
    if (service.stageAttachment === undefined || service.discardAttachment === undefined) {
      return failureResponse(
        { category: "unavailable", message: "Attachments are unavailable." },
        503,
        origin,
      );
    }
    if (request.method === "PUT") {
      if (url.search !== "") {
        throw new FolderTurnRouteRejected("Turn request is invalid.", 400);
      }
      const upload = readAttachmentUpload(request);
      const refused = hubActTurnRefusal(request, upload.threadId, "turn", origin);
      if (refused !== undefined) return refused;
      const bytes = await readBoundedBytes(request, fileLimit);
      return jsonResponse(
        decodeFolderAttachmentReference(
          await service.stageAttachment(authenticatedWindowId, {
            ...upload,
            bytes,
            signal: request.signal,
          }),
        ),
        200,
        origin,
      );
    }
    if (request.method === "DELETE") {
      const target = readAttachmentTarget(url);
      const refused = hubActTurnRefusal(request, target.threadId, "turn", origin);
      if (refused !== undefined) return refused;
      await service.discardAttachment(authenticatedWindowId, target.threadId, target.attachmentId);
      return jsonResponse({ status: "discarded" }, 200, origin);
    }
    throw new FolderTurnRouteRejected("Turn request is invalid.", 400);
  }

  async function handleAttachmentPicture(
    request: Request,
    url: URL,
    authenticatedWindowId: WindowId,
    origin: string | null,
  ): Promise<Response> {
    const service = dependencies.service;
    if (service.readAttachment === undefined || dependencies.attachmentPictures === undefined) {
      return failureResponse(
        { category: "unavailable", message: "Attachments are unavailable." },
        503,
        origin,
      );
    }
    if (request.method !== "GET") {
      throw new FolderTurnRouteRejected("Turn request is invalid.", 400);
    }
    const identity = readAttachmentIdentity(url);
    // The thread's own check, then the stored bytes against the digest.
    const bytes = await service.readAttachment(authenticatedWindowId, identity.threadId, {
      attachmentId: identity.attachmentId,
      byteLength: identity.byteLength,
      digest: identity.digest,
    });
    return attachmentPictureResponse(
      await dependencies.attachmentPictures.read({
        bytes,
        digest: identity.digest,
        mediaType: identity.mediaType,
        size: identity.size,
      }),
      corsHeaders(origin),
    );
  }

  async function handleAttachmentFile(
    request: Request,
    url: URL,
    authenticatedWindowId: WindowId,
    origin: string | null,
  ): Promise<Response> {
    const service = dependencies.service;
    if (service.readAttachment === undefined) {
      return failureResponse(
        { category: "unavailable", message: "Attachments are unavailable." },
        503,
        origin,
      );
    }
    if (request.method !== "GET") {
      throw new FolderTurnRouteRejected("Turn request is invalid.", 400);
    }
    const reference = readAttachmentFileReference(url);
    // The same read the picture route makes: the thread's own check, then the
    // stored bytes against the size and digest the thread's journal recorded.
    const bytes = await service.readAttachment(authenticatedWindowId, reference.threadId, {
      attachmentId: reference.attachmentId,
      byteLength: reference.byteLength,
      digest: reference.digest,
    });
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        ...corsHeaders(origin),
        ...ATTACHMENT_FILE_HEADERS,
        "content-length": String(bytes.byteLength),
      },
    });
  }

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (
      !url.pathname.startsWith(THREAD_COMMAND_PATH.startFolderTurn) &&
      url.pathname !== "/api/work/attachments" &&
      url.pathname !== "/api/work/attachments/picture" &&
      url.pathname !== "/api/work/attachments/file"
    ) {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failureResponse(
        { category: "unsupported", message: "Turn API requests must use loopback." },
        400,
        null,
      );
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failureResponse(
        { category: "unsupported", message: "Renderer origin is not allowed." },
        400,
        null,
      );
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const isAttachment = url.pathname === "/api/work/attachments";
    const isAttachmentPicture = url.pathname === "/api/work/attachments/picture";
    const isAttachmentFile = url.pathname === "/api/work/attachments/file";
    const isStart =
      url.pathname === THREAD_COMMAND_PATH.startFolderTurn && request.method === "POST";
    const isCancel =
      url.pathname === THREAD_COMMAND_PATH.cancelFolderTurn && request.method === "POST";
    const isRewind =
      url.pathname === THREAD_COMMAND_PATH.rewindFolderTurn && request.method === "POST";
    const lookupMatch = url.pathname.match(/^\/api\/work\/turns\/([^/]+)$/);
    const isLookup = lookupMatch !== null && request.method === "GET";
    const transcriptMatch = url.pathname.match(/^\/api\/work\/turns\/transcript\/([^/]+)$/);
    const isTranscript = transcriptMatch !== null && request.method === "GET";
    const windowMatch = url.pathname.match(/^\/api\/work\/turns\/window\/([^/]+)$/);
    const isWindow = windowMatch !== null && request.method === "GET";
    const streamMatch = url.pathname.match(/^\/api\/work\/turns\/stream\/([^/]+)$/);
    const isStream = streamMatch !== null && request.method === "GET";
    if (
      !isAttachment &&
      !isAttachmentPicture &&
      !isAttachmentFile &&
      !isStart &&
      !isCancel &&
      !isRewind &&
      !isLookup &&
      !isTranscript &&
      !isWindow &&
      !isStream
    )
      return undefined;

    let authenticatedWindowId: WindowId;
    let waitForDispatch: boolean;
    let admissionCurrent: () => boolean;
    try {
      if (url.searchParams.has("windowId")) {
        throw new FolderTurnRouteRejected("Turn requests cannot supply window identity.", 400);
      }
      const principalContext = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
      authenticatedWindowId = principalContext.scopeId;
      waitForDispatch =
        principalContext.principal.kind === "local-window" &&
        request.headers.get("x-octant-wait-for-dispatch") === "1";
      admissionCurrent = retainRouteAdmissionCurrent({
        request,
        context: principalContext,
        store: dependencies.windowAuthorityStore,
        now,
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failureResponse(
          { category: "unauthorized", message: "Turn request is unauthorized." },
          401,
          origin,
        );
      }
      return failureResponse(
        { category: "invalid", message: "Turn request is invalid." },
        400,
        origin,
      );
    }

    try {
      if (isAttachment) {
        return await handleAttachment(request, url, authenticatedWindowId, origin);
      }
      if (isAttachmentPicture) {
        return await handleAttachmentPicture(request, url, authenticatedWindowId, origin);
      }
      if (isAttachmentFile) {
        return await handleAttachmentFile(request, url, authenticatedWindowId, origin);
      }
      if (isLookup) {
        if (url.search !== "") {
          throw new FolderTurnRouteRejected("Turn request is invalid.", 400);
        }
        const requestId = decodeFolderTurnRequestId(decodeURIComponent(lookupMatch![1]!));
        return jsonResponse(
          decodeFolderTurnLookupResult(
            await dependencies.service.lookupFirstTurn(authenticatedWindowId, requestId),
          ),
          200,
          origin,
        );
      }
      if (isTranscript) {
        if (url.search !== "") {
          throw new FolderTurnRouteRejected("Turn request is invalid.", 400);
        }
        const threadId = decodeThreadId(decodeURIComponent(transcriptMatch![1]!));
        return jsonResponse(
          decodeFolderThreadTranscript(
            await dependencies.service.transcript(authenticatedWindowId, threadId),
          ),
          200,
          origin,
          { "cache-control": "no-store" },
        );
      }
      if (isWindow) {
        const encodedThreadId = windowMatch?.[1];
        if (encodedThreadId === undefined) {
          throw new FolderTurnRouteRejected("Thread transcript window path is invalid.", 400);
        }
        const threadId = decodeThreadId(decodeURIComponent(encodedThreadId));
        const windowRequest = readTranscriptWindowRequest(url);
        return jsonResponse(
          decodeFolderThreadTranscriptWindow(
            await dependencies.service.transcriptWindow(
              authenticatedWindowId,
              threadId,
              windowRequest,
            ),
          ),
          200,
          origin,
          { "cache-control": "no-store" },
        );
      }
      if (isStream) {
        const encodedThreadId = streamMatch?.[1];
        if (encodedThreadId === undefined) {
          throw new FolderTurnRouteRejected("Turn stream path is invalid.", 400);
        }
        const threadId = decodeThreadId(decodeURIComponent(encodedThreadId));
        const afterSequence = Number(url.searchParams.get("afterSequence"));
        if (
          !url.searchParams.has("afterSequence") ||
          url.searchParams.size !== 1 ||
          !Number.isSafeInteger(afterSequence) ||
          afterSequence < 0
        ) {
          throw new FolderTurnRouteRejected("Turn stream cursor is invalid.", 400);
        }
        return folderTurnStreamResponse({
          subscribe: (signal) =>
            dependencies.service.subscribe(authenticatedWindowId, threadId, afterSequence, signal),
          signal: request.signal,
          origin,
          held: heldStreamAccepted(request.headers.get("accept"))
            ? heldStreams.join(`${authenticatedWindowId}:${threadId}`)
            : undefined,
        });
      }
      if (url.search !== "") {
        throw new FolderTurnRouteRejected("Turn request is invalid.", 400);
      }
      requireJsonContentType(request);
      const body = await readBoundedBytes(request, jsonLimit);
      const value = parseJson(body);
      if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
        throw new FolderTurnRouteRejected("Turn requests cannot supply window identity.", 400);
      }
      if (isRewind) {
        if (boundPrincipalIsHubIntroduced(request)) {
          let threadId: ThreadId | undefined;
          try {
            threadId = isRecord(value) ? decodeThreadId(value["threadId"]) : undefined;
          } catch {
            threadId = undefined;
          }
          const refused = hubActTurnRefusal(request, threadId, "turn", origin);
          if (refused !== undefined) return refused;
        }
        return jsonResponse(
          decodeFolderThreadRewindResult(
            await dependencies.service.rewindThread(authenticatedWindowId, value),
          ),
          200,
          origin,
        );
      }
      if (isCancel) {
        // A device only the hub introduced stops a turn only in a Project the
        // member's Act item names, read at this Stop. A body that names no
        // thread names no Project, so it is refused while this host is in a
        // hub; the service decodes and judges it as before otherwise.
        if (boundPrincipalIsHubIntroduced(request)) {
          let threadId: ThreadId | undefined;
          try {
            threadId = decodeCancelFolderTurnCommand(value).threadId;
          } catch {
            threadId = undefined;
          }
          const refused = hubActTurnRefusal(request, threadId, "stop", origin);
          if (refused !== undefined) return refused;
        }
        return jsonResponse(
          decodeFolderTurnCancelResult(
            await dependencies.service.cancelFirstTurn(authenticatedWindowId, value),
          ),
          200,
          origin,
        );
      }
      if (boundPrincipalIsHubIntroduced(request)) {
        let threadId: ThreadId | undefined;
        try {
          threadId = isRecord(value) ? decodeThreadId(value["threadId"]) : undefined;
        } catch {
          threadId = undefined;
        }
        const refused = hubActTurnRefusal(request, threadId, "turn", origin);
        if (refused !== undefined) return refused;
      }
      return jsonResponse(
        decodeFolderTurnLookupResult(
          await dependencies.service.startFirstTurn(authenticatedWindowId, value, {
            admissionCurrent,
            ...boundMessageSender(request),
            ...(waitForDispatch ? { waitForDispatch: true } : {}),
            // Believed only from the person's own window or paired device.
            ...(isRecord(value) &&
            value["typedByPerson"] === true &&
            boundPrincipalIsThePerson(request)
              ? { typedByPerson: true as const, connectorTransferSignal: request.signal }
              : {}),
          }),
        ),
        200,
        origin,
      );
    } catch (error) {
      if (error instanceof FolderTurnRouteRejected) {
        return failureResponse(
          {
            category:
              error.status === 409 ? "stale" : error.status === 503 ? "unavailable" : "invalid",
            message: error.message,
          },
          error.status,
          origin,
        );
      }
      if (error instanceof FolderTurnServiceError) {
        return failureResponse(error.failure, statusFor(error.failure.category), origin);
      }
      return failureResponse(
        { category: "unavailable", message: "The turn service is unavailable." },
        503,
        origin,
      );
    }
  };
}

/**
 * A folder thread's live frames as newline-delimited JSON for as long as the
 * reader listens. One that asked for a held stream also gets a blank line at
 * once and whenever nothing was said for a while. The headers leave with the
 * first bytes, so without that first line it could not tell a quiet thread
 * from a computer that does not answer.
 *
 * Nobody else gets the lines: a desktop app that reads another computer's
 * stream in batches takes the first one it is sent for the end of its batch.
 */
function folderTurnStreamResponse(input: {
  readonly subscribe: (signal: AbortSignal) => AsyncIterable<FolderTurnStreamFrame>;
  readonly signal: AbortSignal;
  readonly origin: string | null;
  readonly held: HeldStreamPlace | undefined;
}): Response {
  const { held } = input;
  const encoder = new TextEncoder();
  // A subscription waiting for its next frame ends only through its signal, so
  // a reader that lets go of the body ends it the same way a lost request does.
  const ended = new AbortController();
  const signal = AbortSignal.any([
    input.signal,
    ended.signal,
    ...(held === undefined ? [] : [held.replaced]),
  ]);
  const iterator = input.subscribe(signal)[Symbol.asyncIterator]();
  const letGo = (): void => {
    held?.leave();
    void Promise.resolve(iterator.return?.(undefined)).catch(() => undefined);
  };
  if (signal.aborted) letGo();
  else signal.addEventListener("abort", letGo, { once: true });
  const read = readsWithin(iterator, signal);
  let blankLines = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (held !== undefined) controller.enqueue(encoder.encode("\n"));
    },
    async pull(controller) {
      const close = () => {
        // A cancelled body is closed already, and closing it again throws.
        if (ended.signal.aborted) return;
        controller.close();
        ended.abort();
      };
      try {
        if (signal.aborted) return close();
        const next = await read(held === undefined ? undefined : HELD_STREAM_BLANK_LINE_MS);
        if (signal.aborted) return close();
        if (next === undefined) {
          controller.enqueue(encoder.encode("\n"));
          blankLines += 1;
          if (blankLines >= MAX_HELD_STREAM_BLANK_LINES) close();
          return;
        }
        blankLines = 0;
        if (next.done === true) return close();
        const frame = decodeFolderTurnStreamFrame(next.value);
        const line = encoder.encode(JSON.stringify(frame));
        if (line.byteLength > MAX_FOLDER_TURN_STREAM_FRAME_BYTES) {
          // A client refuses a heavier line and would ask for the same one at
          // every reconnect. A settled turn that kept thousands of tool steps
          // weighs this much, so the view reads the transcript instead and
          // subscribes again from the cursor that read gives it.
          controller.enqueue(
            encoder.encode(
              `${JSON.stringify(
                decodeFolderTurnStreamFrame({
                  kind: "snapshot-required",
                  sequence: frame.sequence,
                  threadId: frame.threadId,
                }),
              )}\n`,
            ),
          );
          return close();
        }
        controller.enqueue(line);
        controller.enqueue(encoder.encode("\n"));
      } catch {
        close();
      }
    },
    cancel() {
      ended.abort();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...corsHeaders(input.origin),
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
    },
  });
}

class FolderTurnRouteRejected extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "FolderTurnRouteRejected";
  }
}

function statusFor(category: FolderTurnFailure["category"]): number {
  switch (category) {
    case "unauthorized":
      return 401;
    case "stale":
      return 409;
    case "unavailable":
      return 503;
    case "unsupported":
      return 422;
    default:
      return 400;
  }
}

function failureResponse(
  failure: FolderTurnFailure,
  status: number,
  origin: string | null,
): Response {
  return jsonResponse(decodeFolderTurnFailure(failure), status, origin);
}

function jsonResponse(
  body: unknown,
  status: number,
  origin: string | null,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...corsHeaders(origin),
      ...extraHeaders,
    },
  });
}

/**
 * `limit` once, and `before` at most once; nothing else. A malformed query is
 * refused here rather than read as the newest page, because a client that
 * asked for an earlier page must never be handed the newest one in its place.
 */
function readTranscriptWindowRequest(url: URL): FolderThreadTranscriptWindowRequest {
  const keys = [...url.searchParams.keys()];
  const limit = url.searchParams.getAll("limit");
  const before = url.searchParams.getAll("before");
  if (
    keys.some((key) => key !== "limit" && key !== "before") ||
    limit.length !== 1 ||
    before.length > 1 ||
    !/^[0-9]{1,3}$/.test(limit[0] ?? "")
  ) {
    throw new FolderTurnRouteRejected("Thread transcript window query is invalid.", 400);
  }
  try {
    return decodeFolderThreadTranscriptWindowRequest({
      limit: Number(limit[0]),
      ...(before[0] === undefined ? {} : { before: before[0] }),
    });
  } catch {
    throw new FolderTurnRouteRejected("Thread transcript window query is invalid.", 400);
  }
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    ...(origin === null ? {} : { "access-control-allow-origin": origin }),
  };
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && isLoopbackHostname(url.hostname);
  } catch {
    return false;
  }
}

function requireJsonContentType(request: Request): void {
  const contentType = request.headers.get("content-type");
  if (contentType === null || !contentType.toLowerCase().startsWith("application/json")) {
    throw new FolderTurnRouteRejected("Turn request must be application/json.", 400);
  }
}

async function readBoundedBytes(request: Request, limit: number): Promise<Uint8Array> {
  const buffer = new Uint8Array(await request.arrayBuffer());
  if (buffer.byteLength > limit) {
    throw new FolderTurnRouteRejected("Turn request body is too large.", 400);
  }
  return buffer;
}

function parseJson(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    throw new FolderTurnRouteRejected("Turn request body is invalid JSON.", 400);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readAttachmentUpload(request: Request): {
  readonly threadId: ThreadId;
  readonly attachmentId: FolderAttachmentId;
  readonly displayName: string;
  readonly mediaType: FolderAttachmentMediaType;
} {
  const threadHeader = request.headers.get(THREAD_HEADERS.folder.threadId);
  const attachmentHeader = request.headers.get(THREAD_HEADERS.folder.attachmentId);
  const encodedDisplayName = request.headers.get(THREAD_HEADERS.folder.displayName);
  if (threadHeader === null || threadHeader.trim() === "") {
    throw new FolderTurnRouteRejected("Thread attachment requires a thread identity.", 400);
  }
  if (attachmentHeader === null || attachmentHeader.trim() === "") {
    throw new FolderTurnRouteRejected("Thread attachment requires an attachment identity.", 400);
  }
  if (encodedDisplayName === null || encodedDisplayName.trim() === "") {
    throw new FolderTurnRouteRejected("Thread attachment requires a display name.", 400);
  }
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  let displayName: string;
  try {
    displayName = decodeURIComponent(encodedDisplayName);
  } catch {
    throw new FolderTurnRouteRejected("Thread attachment display name is invalid.", 400);
  }
  try {
    return {
      threadId: decodeThreadId(threadHeader),
      attachmentId: decodeFolderAttachmentId(attachmentHeader),
      displayName,
      mediaType: decodeFolderAttachmentMediaType(mediaType),
    };
  } catch {
    throw new FolderTurnRouteRejected("Thread attachment metadata is invalid.", 400);
  }
}

function readAttachmentIdentity(url: URL): {
  readonly threadId: ThreadId;
  readonly attachmentId: FolderAttachmentId;
  readonly mediaType: FolderAttachmentMediaType;
  readonly byteLength: number;
  readonly digest: string;
  readonly size: AttachmentPictureSize;
} {
  const byteLength = Number(url.searchParams.get("byteLength") ?? "");
  const digest = url.searchParams.get("digest") ?? "";
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength <= 0 ||
    byteLength > MAX_FOLDER_ATTACHMENT_BYTES ||
    !/^[a-f0-9]{64}$/.test(digest)
  ) {
    throw new FolderTurnRouteRejected("Thread attachment reference is invalid.", 400);
  }
  const target = readAttachmentTarget(url);
  try {
    return {
      ...target,
      mediaType: decodeFolderAttachmentMediaType(url.searchParams.get("mediaType") ?? ""),
      byteLength,
      digest,
      size: decodeAttachmentPictureSize(url.searchParams.get("size")),
    };
  } catch {
    throw new FolderTurnRouteRejected("Thread attachment reference is invalid.", 400);
  }
}

/**
 * A sent file's bytes are handed back as data and nothing else. The renderer
 * reads them with `fetch` and decodes text itself, so the type never names
 * what the file says it is: an attached HTML page or script opened directly
 * at this address is a download in a sandbox with no origin, never a page that
 * runs with the app's. Raw files are not kept in the HTTP cache, unlike the
 * pictures the host makes of them.
 */
const ATTACHMENT_FILE_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "application/octet-stream",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
  "content-disposition": "attachment",
  "cache-control": "private, no-store",
};

function readAttachmentFileReference(url: URL): {
  readonly threadId: ThreadId;
  readonly attachmentId: FolderAttachmentId;
  readonly byteLength: number;
  readonly digest: string;
} {
  const keys = [...url.searchParams.keys()].toSorted().join();
  const byteLength = Number(url.searchParams.get("byteLength") ?? "");
  const digest = url.searchParams.get("digest") ?? "";
  if (
    keys !== "attachment,byteLength,digest,thread" ||
    !Number.isSafeInteger(byteLength) ||
    byteLength <= 0 ||
    byteLength > MAX_FOLDER_ATTACHMENT_BYTES ||
    !/^[a-f0-9]{64}$/.test(digest)
  ) {
    throw new FolderTurnRouteRejected("Thread attachment reference is invalid.", 400);
  }
  return { ...readAttachmentTarget(url), byteLength, digest };
}

function readAttachmentTarget(url: URL): {
  readonly threadId: ThreadId;
  readonly attachmentId: FolderAttachmentId;
} {
  try {
    return {
      threadId: decodeThreadId(url.searchParams.get("thread") ?? ""),
      attachmentId: decodeFolderAttachmentId(url.searchParams.get("attachment") ?? ""),
    };
  } catch {
    throw new FolderTurnRouteRejected("Thread attachment reference is invalid.", 400);
  }
}
