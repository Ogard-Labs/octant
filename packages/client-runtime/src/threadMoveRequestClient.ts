import {
  CodeEvidenceReference,
  CodeOperationResult,
  decodeCodeOperationCommand,
  decodeHostAnswer,
  MAX_CODE_OPERATION_TEXT_BYTES,
  type MovedThreadReference,
} from "@octant/contracts";
import type { FederatedRemoteTransport } from "./hostFederationTransports";
import { hex, sha256 } from "./hubLinkSigning";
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
  // A failed selection change must retire the previous preview in both
  // the thread and shutdown reviews. A lost confirmation stays uncertain.
  const refused = {
    status: "refused" as const,
    message: "Couldn’t check the selected files. Review the move again.",
  };
  const unavailable = command.kind === "preview" && command.selectedUntracked ? refused : undefined;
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
    if (!response.ok) return unavailable;
    const reply = decodePersonalMoveResult(await response.json());
    if (
      reply.status === "refused" &&
      reply.setup &&
      (command.kind !== "preview" ||
        command.destination !== reply.setup.destination ||
        command.projectChoice ||
        command.selectedUntracked)
    )
      return { status: "refused", message: "Check the destination and review the move again." };
    if (command.kind === "preview" && reply.status === "preview") {
      const requested = command.selectedUntracked ?? [];
      const selected = reply.selectedUntracked ?? [];
      const candidates = new Set(reply.untracked);
      if (
        ((candidates.size || reply.excludedUntracked) &&
          (!reply.code || !reply.selectedUntracked)) ||
        selected.length !== requested.length ||
        selected.some((path, index) => requested[index] !== path || !candidates.has(path)) ||
        (command.selectedUntracked &&
          (command.destination !== reply.destination ||
            command.projectChoice?.projectId !== reply.code?.project.projectId ||
            command.projectChoice?.bindingRevisionId !== reply.code?.project.bindingRevisionId ||
            command.projectChoice?.projectId !== reply.projectChoice?.projectId ||
            command.projectChoice?.bindingRevisionId !== reply.projectChoice?.bindingRevisionId))
      )
        return refused;
    }
    return reply;
  } catch {
    return unavailable;
  }
}

// Staging the person's message and starting the turn are separate direct
// requests. A disconnected pairing or an ambiguous reply must never trigger
// a resend, including a retry with a different command shape.
export async function submitMovedCodeMessage(input: {
  readonly transport: () => FederatedRemoteTransport | undefined;
  readonly destination: string;
  readonly threadId: string;
  readonly next: NonNullable<Extract<PersonalMoveResult, { status: "complete" }>["nextCode"]>;
  readonly instruction: string;
  readonly signal: AbortSignal;
}) {
  const { destination, threadId, next, instruction, signal } = input;
  const bytes = new TextEncoder().encode(instruction);
  if (!instruction.trim() || bytes.byteLength > MAX_CODE_OPERATION_TEXT_BYTES) return false;
  const target = input.transport();
  if (signal.aborted || target?.hostId !== destination) return false;
  const staged = await target.authenticatedFetch({
    method: "PUT",
    path: "/api/code/evidence",
    headers: { "x-octant-code-thread-id": threadId },
    contentType: "text/plain; charset=utf-8",
    body: instruction,
    signal,
  });
  if (!staged.ok) return false;
  const prompt = decodeHostAnswer(CodeEvidenceReference)(await staged.json());
  if (
    prompt.truncated ||
    prompt.byteLength !== bytes.byteLength ||
    prompt.digest !== hex(await sha256(bytes))
  )
    return false;
  const command = decodeCodeOperationCommand({
    kind: "start-provider-turn",
    threadId,
    checkoutId: next.checkoutId,
    operationId: next.submissionId,
    sessionId: next.submissionId,
    prompt,
    typedByPerson: true,
    expectedFirstTurn: { threadVersion: next.expectedVersion },
  });
  const current = input.transport();
  if (signal.aborted || current?.hostId !== destination) return false;
  const response = await current.authenticatedFetch({
    method: "POST",
    path: "/api/code/commands",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(command),
    signal,
  });
  if (!response.ok) return false;
  const started = decodeHostAnswer(CodeOperationResult)(await response.json());
  return (
    started.kind === "provider-turn-state" &&
    started.operationId === next.submissionId &&
    started.admission !== "refused" &&
    !started.failure &&
    (started.state === "running" || started.state === "waiting" || started.state === "completed")
  );
}

// Use the same owner-authorized Project command as a new No project
// thread. Even a cancelled review must not disclose its title.
export async function createMoveScratchFolder(transport: FederatedRemoteTransport) {
  const { createMobileScratchProject } = await import("./mobileWorkClient");
  const projectId = globalThis.crypto.randomUUID();
  const result = await createMobileScratchProject(transport, {
    projectId,
    title: "Moved conversation",
  });
  if (
    result.status !== "created" ||
    result.warning ||
    result.project.origin !== "scratch" ||
    result.project.projectId !== projectId
  )
    return;
  return { projectId, bindingRevisionId: result.project.bindingRevisionId };
}
