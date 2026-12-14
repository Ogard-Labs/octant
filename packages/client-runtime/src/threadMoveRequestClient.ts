import type { MovedThreadReference } from "@octant/contracts";
import {
  PERSONAL_MOVE_COMMAND_PATH,
  RECEIVED_MOVES_PATH,
  decodeReceivedMoves,
  type ReceivedMoves,
  decodePersonalMoveResult,
  type PersonalMoveCommand,
  type PersonalMoveResult,
  decodeThreadMoveRequestOutcome,
  decodeThreadMoveRequestsRead,
  type ThreadMoveRequestCommand,
  type ThreadMoveRequestOutcome,
  type ThreadMoveRequestsRead,
} from "@octant/contracts/thread-move-requests";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const READ_PATH = "/api/thread-move-requests";
const COMMANDS_PATH = "/api/thread-move-requests/commands";

export interface ThreadMoveRequestClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  /** A window's own host only; a paired session carries none. */
  readonly windowCapability?: string;
}

/**
 * A thread's move cards on its own host: the move its agent asks for, and
 * whether the thread moved in limited to another computer. `unavailable` is a
 * host that could not answer or does not know the read; the cards stay away.
 */
export interface ThreadMoveRequestClient {
  read(
    thread: MovedThreadReference,
    signal?: AbortSignal,
  ): Promise<ThreadMoveRequestsRead | "unavailable">;
  answer(command: ThreadMoveRequestCommand): Promise<ThreadMoveRequestOutcome | "unavailable">;
}

interface MoveCardRequest {
  readonly method: "GET" | "POST";
  readonly path: string;
  /** With its leading `?`, as the phone's session takes it. */
  readonly query?: string;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

/** A window on its own host. */
export function createThreadMoveRequestClient(
  options: ThreadMoveRequestClientOptions,
): ThreadMoveRequestClient {
  const headers = { "x-octant-window-capability": options.windowCapability ?? "" };
  return moveCardClient((request) =>
    options.fetch(new URL(`${request.path}${request.query ?? ""}`, options.baseUrl).toString(), {
      method: request.method,
      headers:
        request.body === undefined ? headers : { ...headers, "content-type": "application/json" },
      ...(request.body === undefined ? {} : { body: request.body }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    }),
  );
}

/** A phone over its paired session with the thread's host. */
export function createMobileThreadMoveRequestClient(
  transport: MobileRemoteTransport,
): ThreadMoveRequestClient {
  return moveCardClient((request) =>
    transport.authenticatedFetch({
      method: request.method,
      path: request.path,
      ...(request.query === undefined ? {} : { query: request.query }),
      ...(request.body === undefined
        ? {}
        : { body: request.body, contentType: "application/json" }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    }),
  );
}

function moveCardClient(
  send: (request: MoveCardRequest) => Promise<Response>,
): ThreadMoveRequestClient {
  const answered = async <T>(
    request: MoveCardRequest,
    decode: (body: unknown) => T,
  ): Promise<T | "unavailable"> => {
    try {
      const response = await send(request);
      if (!response.ok) return "unavailable";
      return decode(await response.json());
    } catch {
      return "unavailable";
    }
  };
  return {
    read: (thread, signal) =>
      answered(
        {
          method: "GET",
          path: READ_PATH,
          query: `?${new URLSearchParams({ mode: thread.mode, threadId: thread.threadId }).toString()}`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeThreadMoveRequestsRead,
      ),
    answer: (command) =>
      answered(
        { method: "POST", path: COMMANDS_PATH, body: JSON.stringify(command) },
        decodeThreadMoveRequestOutcome,
      ),
  };
}

export async function readReceivedMoves(
  options: Required<ThreadMoveRequestClientOptions>,
  signal: AbortSignal,
): Promise<ReceivedMoves | undefined> {
  try {
    const response = await options.fetch(new URL(RECEIVED_MOVES_PATH, options.baseUrl), {
      signal,
      redirect: "error",
      headers: { "x-octant-window-capability": options.windowCapability },
    });
    return response.ok ? decodeReceivedMoves(await response.json()) : undefined;
  } catch {
    return undefined;
  }
}

/** A personal move requires the desktop window's local authority. */
export async function requestPersonalMove(
  options: Required<ThreadMoveRequestClientOptions>,
  command: PersonalMoveCommand,
  signal: AbortSignal,
): Promise<PersonalMoveResult | undefined> {
  try {
    const response = await options.fetch(new URL(PERSONAL_MOVE_COMMAND_PATH, options.baseUrl), {
      method: "POST",
      signal,
      redirect: "error",
      headers: {
        "x-octant-window-capability": options.windowCapability,
        "content-type": "application/json",
      },
      body: JSON.stringify(command),
    });
    return response.ok ? decodePersonalMoveResult(await response.json()) : undefined;
  } catch {
    return undefined;
  }
}
