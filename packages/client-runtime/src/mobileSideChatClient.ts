import {
  decodeHostAnswer,
  decodeThreadMentionCommand,
  type SideChatDraftPrepared,
  type SideChatSidecar,
  type ThreadMentionCommand,
  ThreadMentionCommandResult,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/*
 * Side Chat from a paired phone. The computer takes two commands here, and
 * only from a device that acts as its own person: opening a thread's one Side
 * Chat, and preparing a chosen reply for the source thread's draft. Neither
 * sends, steers or approves anything in the source.
 */

const SIDE_CHAT_COMMANDS_PATH = "/api/side-chats/commands";

/** A prepared reply is read from the thread, so a silent computer is given up on. */
const PREPARE_WITHIN_MS = 20_000;

/** The two commands the route takes, before the request names itself. */
type SideChatCommand = ThreadMentionCommand extends infer Command
  ? Command extends { readonly kind: "open-side-chat" | "prepare-side-chat-return" }
    ? Omit<Command, "requestId">
    : never
  : never;

type Answer =
  | { readonly status: "answered"; readonly result: ThreadMentionCommandResult }
  /** The computer has no such route: it runs an older Octant. */
  | { readonly status: "unsupported" }
  | { readonly status: "unavailable" };

async function send(
  transport: MobileRemoteTransport,
  command: SideChatCommand,
  signal?: AbortSignal,
): Promise<Answer> {
  try {
    const asked = decodeThreadMentionCommand({
      ...command,
      requestId: globalThis.crypto.randomUUID(),
    });
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: SIDE_CHAT_COMMANDS_PATH,
      body: JSON.stringify(asked),
      contentType: "application/json",
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.status === 404) return { status: "unsupported" };
    if (!response.ok) return { status: "unavailable" };
    const result = decodeHostAnswer(ThreadMentionCommandResult)(await response.json());
    return result.requestId === asked.requestId
      ? { status: "answered", result }
      : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

export type MobileSideChatOpening =
  | { readonly status: "opened"; readonly sidecar: SideChatSidecar }
  | { readonly status: "unsupported" }
  | { readonly status: "unavailable" };

/** Gets the thread's Side Chat, which the computer makes the first time it is asked for. */
export async function openMobileSideChat(
  transport: MobileRemoteTransport,
  sourceThreadId: string,
): Promise<MobileSideChatOpening> {
  const answer = await send(transport, {
    kind: "open-side-chat",
    sourceThreadId: sourceThreadId as SideChatSidecar["sourceThreadId"],
  });
  if (answer.status !== "answered") return answer;
  const { result } = answer;
  return result.kind === "side-chat-opened" &&
    String(result.sidecar.sourceThreadId) === sourceThreadId
    ? { status: "opened", sidecar: result.sidecar }
    : { status: "unavailable" };
}

export type MobileSideChatReply =
  | { readonly status: "prepared"; readonly prepared: SideChatDraftPrepared }
  | { readonly status: "unavailable" };

/** Prepares one reply for the source thread's draft. Nothing is sent or queued. */
export async function prepareMobileSideChatReply(
  transport: MobileRemoteTransport,
  input: {
    readonly sidecarThreadId: string;
    readonly sourceThreadId: string;
    readonly turnId: string;
    readonly attemptId: string;
  },
): Promise<MobileSideChatReply> {
  const abort = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  // A transport may not heed the signal, so the wait itself ends too.
  const late = new Promise<Answer>((resolve) => {
    deadline = setTimeout(() => {
      abort.abort();
      resolve({ status: "unavailable" });
    }, PREPARE_WITHIN_MS);
  });
  const answer = await Promise.race([
    send(
      transport,
      {
        kind: "prepare-side-chat-return",
        sidecarThreadId: input.sidecarThreadId as SideChatSidecar["sourceThreadId"],
        expectedSourceThreadId: input.sourceThreadId as SideChatSidecar["sourceThreadId"],
        turnId: input.turnId,
        attemptId: input.attemptId,
      },
      abort.signal,
    ),
    late,
  ]);
  clearTimeout(deadline);
  if (answer.status !== "answered" || answer.result.kind !== "side-chat-draft-prepared")
    return { status: "unavailable" };
  const { requestId: _requestId, ...prepared } = answer.result;
  const { destination, reference } = prepared;
  return String(reference.sidecarThreadId) === input.sidecarThreadId &&
    String(reference.sourceThreadId) === input.sourceThreadId &&
    String(reference.turnId) === input.turnId &&
    String(reference.attemptId) === input.attemptId &&
    destination.threadId === reference.sourceThreadId &&
    destination.mode === reference.sourceMode
    ? { status: "prepared", prepared }
    : { status: "unavailable" };
}
