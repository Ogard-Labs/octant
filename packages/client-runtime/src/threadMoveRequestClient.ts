import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import {
  MOVE_FIELD,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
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
  PersonalMoveResult,
  decodeThreadMoveRequestOutcome,
  decodeThreadMoveRequestsRead,
  type ThreadMoveRequestCommand,
  type ThreadMoveRequestOutcome,
  type ThreadMoveRequestsRead,
} from "@octant/contracts/thread-move-requests";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  moveReviewDestination,
  resolveMoveComputer,
  type MoveComputer,
  type ThreadMovePrompt,
} from "@octant/domain/thread-move-prompt";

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

/**
 * A failed selection change must retire the previous preview in both the
 * thread and shutdown reviews. A lost confirmation stays uncertain.
 */
const MOVE_FILES_REFUSED = {
  status: "refused" as const,
  message: "Couldn’t check the selected files. Review the move again.",
};
const retiresPreview = (command: PersonalMoveCommand) =>
  command.kind === "preview" && command.selectedUntracked !== undefined;

/** A reply the host gave to another selection than the one asked for is refused. */
function checkedMoveReply(
  command: PersonalMoveCommand,
  reply: PersonalMoveResult,
): PersonalMoveResult {
  const reviewing = moveReviewDestination(reply);
  if (command.kind === "preview" && reviewing !== undefined && command.destination !== reviewing)
    return { status: "refused", message: "Check the destination and review the move again." };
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
      ((candidates.size || reply.excludedUntracked) && (!reply.code || !reply.selectedUntracked)) ||
      selected.length !== requested.length ||
      selected.some((path, index) => requested[index] !== path || !candidates.has(path)) ||
      (command.selectedUntracked &&
        (command.destination !== reply.destination ||
          command.projectChoice?.projectId !== reply.code?.project.projectId ||
          command.projectChoice?.bindingRevisionId !== reply.code?.project.bindingRevisionId ||
          command.projectChoice?.projectId !== reply.projectChoice?.projectId ||
          command.projectChoice?.bindingRevisionId !== reply.projectChoice?.bindingRevisionId))
    )
      return MOVE_FILES_REFUSED;
  }
  return reply;
}

/** A window's own host, which runs the move for the person at it. */
export async function requestPersonalMove(
  options: Required<ThreadMoveRequestClientOptions>,
  command: PersonalMoveCommand,
  signal: AbortSignal,
): Promise<PersonalMoveResult | undefined> {
  const unavailable = retiresPreview(command) ? MOVE_FILES_REFUSED : undefined;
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
    return checkedMoveReply(command, decodePersonalMoveResult(await response.json()));
  } catch {
    return unavailable;
  }
}

/**
 * What a thread's host said to a move command from a phone. `update-host` is
 * a host that does not know the command yet, `not-allowed` one that does not
 * take it from this device, and `unconfirmed` a lost or unreadable reply: the
 * command may have been carried out, so only a new inspection settles it.
 */
export type MobilePersonalMoveAnswer =
  | { readonly kind: "result"; readonly result: PersonalMoveResult }
  | { readonly kind: "update-host" | "not-allowed" | "unconfirmed" };

/** A composer request never goes on the wire. Resolve it against this thread's
 * current move grants and ask only for the same review the picker would show. */
export async function previewPromptedMove(
  threadId: string,
  target: ThreadMovePrompt["target"],
  read: (
    command: Extract<PersonalMoveCommand, { kind: "inspect" | "preview" }>,
  ) => Promise<MobilePersonalMoveAnswer>,
): Promise<MobilePersonalMoveAnswer & { readonly refusedAt?: MoveComputer }> {
  const refused = (message: string): MobilePersonalMoveAnswer => ({
    kind: "result",
    result: { status: "refused", message },
  });
  const current = await read({ kind: "inspect", threadId });
  if (current.kind !== "result" || current.result.status !== "available") return current;
  const computer = resolveMoveComputer(current.result.computers, target);
  if (!computer)
    return refused(
      "Choose one computer from the @ list or check its move permissions in Computers & devices.",
    );
  const command = { kind: "preview", threadId, destination: computer.memberId } as const;
  let answer = await read(command);
  // An existing @computer chip names a particular Project. Never substitute
  // another one, even if the receiver offers only one match.
  if ("projectId" in target && answer.kind === "result") {
    const mismatch =
      "That Project can't take this thread. Check the Project on the other computer.";
    if (answer.result.status === "projects") {
      const found = answer.result.projects.find((item) => item.projectId === target.projectId);
      if (!found) return refused(mismatch);
      const { projectId, bindingRevisionId } = found;
      answer = await read({ ...command, projectChoice: { projectId, bindingRevisionId } });
    }
    if (answer.kind === "result") {
      const { result } = answer;
      if (
        result.status === "projects" ||
        result.status === "scratch" ||
        (result.status === "preview" &&
          (result.code ?? result.work)?.project.projectId !== target.projectId) ||
        (result.status === "refused" && result.setup)
      )
        return refused(mismatch);
    }
  }
  // A separate Git handover is available only after a real destination
  // refused a preview. Failed lookups and Project mismatches have no target.
  return answer.kind === "result" && answer.result.status === "refused"
    ? { ...answer, refusedAt: computer }
    : answer;
}

/** A phone the host's person paired directly at Full; the host decides. */
export async function requestMobilePersonalMove(
  transport: MobileRemoteTransport,
  command: PersonalMoveCommand,
  signal?: AbortSignal,
): Promise<MobilePersonalMoveAnswer> {
  const lost = (): MobilePersonalMoveAnswer =>
    retiresPreview(command)
      ? { kind: "result", result: MOVE_FILES_REFUSED }
      : { kind: "unconfirmed" };
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: PERSONAL_MOVE_COMMAND_PATH,
      body: JSON.stringify(command),
      contentType: "application/json",
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.status === 404) return { kind: "update-host" };
    if (response.status === 401 || response.status === 403) return { kind: "not-allowed" };
    if (!response.ok) return lost();
    const reply = decodeHostAnswer(PersonalMoveResult)(await response.json());
    return { kind: "result", result: checkedMoveReply(command, reply) };
  } catch {
    return lost();
  }
}

type MovePreview = Extract<PersonalMoveResult, { status: "preview" }>;
type MoveComplete = Extract<PersonalMoveResult, { status: "complete" }>;

/** The reviewed resource binding determines where the first message can run. */
export const movedThreadRoute = (
  preview: Pick<MovePreview, FolderBoundRoute>,
): MovedThreadReference["mode"] =>
  preview[THREAD_ROUTE.checkout]
    ? THREAD_ROUTE.checkout
    : preview[THREAD_ROUTE.folder]
      ? THREAD_ROUTE.folder
      : THREAD_ROUTE.text;

const CONTINUE_MOVE = {
  [THREAD_ROUTE.text]: { [MOVE_FIELD.continueText]: true },
  [THREAD_ROUTE.folder]: { [MOVE_FIELD.continueFolder]: true },
  [THREAD_ROUTE.checkout]: { [MOVE_FIELD.continueCheckout]: true },
} as const;

/** The confirmer asks for exactly one first message on the reviewed route. */
export function moveContinuation(route: MovedThreadReference["mode"]) {
  return CONTINUE_MOVE[route];
}

export type MovedFirstMessage = NonNullable<
  MoveComplete[
    | typeof MOVE_FIELD.nextText
    | typeof MOVE_FIELD.nextFolder
    | typeof MOVE_FIELD.nextCheckout]
>;

/** A conflicting or mismatched reply cannot authorize another submission. */
export function movedFirstMessage(
  route: MovedThreadReference["mode"],
  reply: MoveComplete,
): MovedFirstMessage | undefined {
  const messages = {
    [THREAD_ROUTE.text]: reply[MOVE_FIELD.nextText],
    [THREAD_ROUTE.folder]: reply[MOVE_FIELD.nextFolder],
    [THREAD_ROUTE.checkout]: reply[MOVE_FIELD.nextCheckout],
  };
  if (Object.values(messages).filter(Boolean).length !== 1) return undefined;
  return messages[route];
}

/**
 * Sends the person's one message to a thread that just moved, over the
 * pairing with its new computer. False when that computer did not confirm it;
 * the message may still have arrived, so nothing sends it again.
 */
export async function sendMovedMessage(input: {
  readonly transport: () => FederatedRemoteTransport | undefined;
  readonly preview: MovePreview;
  readonly threadId: string;
  readonly next: NonNullable<ReturnType<typeof movedFirstMessage>>;
  readonly instruction: string;
  readonly signal: AbortSignal;
}): Promise<boolean> {
  const { preview, threadId, next, instruction, signal } = input;
  const { destination } = preview;
  if (preview.code)
    return (
      "checkoutId" in next &&
      submitMovedCheckoutMessage({
        transport: input.transport,
        destination,
        threadId,
        next,
        instruction,
        signal,
      })
    );
  const transport = input.transport();
  if (transport?.hostId !== destination || signal.aborted) return false;
  const { work } = preview;
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: work ? "/api/work/turns" : "/api/chat/commands",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      work
        ? {
            kind: THREAD_COMMAND.folder.startTurn,
            threadId,
            requestId: next.submissionId,
            turnId: next.submissionId,
            prompt: instruction,
            expectedFirstTurn: {
              threadVersion: next.expectedVersion,
              projectVersion: work.project.version,
              providerVersion: work.project.providerVersion,
            },
            authority: {
              hostId: "local",
              projectId: work.project.projectId,
              bindingRevisionId: work.project.bindingRevisionId,
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: preview.provider,
              modelId: preview.model,
            },
          }
        : { kind: THREAD_COMMAND.text.sendTurn, threadId, ...next, prompt: instruction },
    ),
  });
  if (!response.ok || !work) return response.ok;
  const receipt: unknown = await response.json();
  if (
    !receipt ||
    typeof receipt !== "object" ||
    !("kind" in receipt) ||
    receipt.kind !== "accepted" ||
    !("turn" in receipt)
  )
    return false;
  const { turn } = receipt;
  return (
    !!turn &&
    typeof turn === "object" &&
    "threadId" in turn &&
    turn.threadId === threadId &&
    "requestId" in turn &&
    turn.requestId === next.submissionId &&
    "turnId" in turn &&
    turn.turnId === next.submissionId
  );
}

// Staging the person's message and starting the turn are separate direct
// requests. A disconnected pairing or an ambiguous reply must never trigger
// a resend, including a retry with a different command shape.
export async function submitMovedCheckoutMessage(input: {
  readonly transport: () => FederatedRemoteTransport | undefined;
  readonly destination: string;
  readonly threadId: string;
  readonly next: NonNullable<MoveComplete[typeof MOVE_FIELD.nextCheckout]>;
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
    headers: { [THREAD_HEADERS.checkout.threadId]: threadId },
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
  const { createMobileScratchProject } = await import("./mobileFolderThreadClient");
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
