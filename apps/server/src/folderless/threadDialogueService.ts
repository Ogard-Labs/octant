import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  THREAD_DIALOGUE_TOOL_NAME,
  decodeThreadId,
  type ThreadId,
  decodeThreadDialogueMessageInput,
  decodeThreadDialogueResult,
  type FolderlessThreadView,
  type MentionableThreadId,
  type MessageSender,
  type ProviderToolDefinition,
  type ThreadDialogueResult,
  type WindowId,
} from "@octant/contracts";
import { decideThreadDialogueAsk } from "@octant/domain";
import { senderOfWords, sentMessageReceipt } from "../messageSender/messageSender";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

const THREAD_DIALOGUE_TOOL = THREAD_DIALOGUE_TOOL_NAME;
const MAX_THREAD_DIALOGUE_REPLY_LENGTH = 8_000;

export interface ThreadDialogueServiceOptions {
  readonly resolveFolderlessTargets: (
    windowId: WindowId,
    threadIds: ReadonlyArray<MentionableThreadId>,
  ) => Promise<ReadonlyArray<{ readonly threadId: MentionableThreadId; readonly title: string }>>;
  readonly readThreadWithoutFolder: (threadId: ThreadId) => FolderlessThreadView;
  /**
   * Whether a mentioned id names a text thread at all. A turn that mentions
   * only folder or checkout threads is not offered the ask, because every call would
   * refuse; the call still re-resolves its target on the window's authority.
   */
  readonly isThreadWithoutFolder: (threadId: string) => boolean;
  readonly executeFolderless: (
    command: unknown,
    context: {
      readonly windowId: WindowId;
      readonly coordinationDepth: number;
      readonly sender: MessageSender;
      /** Called once the other thread has the message, before its reply is written. */
      readonly onTurnAccepted: () => void;
    },
  ) => Promise<unknown>;
  /**
   * Whether a text thread is a Side Chat sidecar. A sidecar exists to read one
   * source thread, and its composer can `#`-mention that source like any other
   * thread; without this check the mention granted the dialogue tool and a
   * Side Chat could append a turn to the thread it promises never to change.
   * Absent means this host records no sidecars.
   */
  readonly isSideChat?: (threadId: string) => boolean;
  /** How many messages one turn may send under Strict, read from Settings; absent is three. */
  readonly messagesPerTurn?: () => number;
  /** Whether Strict is on for the source thread now; absent reads as Strict. */
  readonly strict?: (threadId: string) => boolean;
}

/** Provider-neutral, one-hop Chat coordination through explicit mention grants. */
export class ThreadDialogueService {
  readonly #options: ThreadDialogueServiceOptions;

  constructor(options: ThreadDialogueServiceOptions) {
    this.#options = options;
  }

  #isSideChat(threadId: string): boolean {
    return this.#options.isSideChat?.(threadId) === true;
  }

  forThread(input: {
    readonly windowId: WindowId;
    readonly sourceThreadId: ThreadId;
    readonly sourceTitle: string;
    readonly targetThreadIds: ReadonlyArray<MentionableThreadId>;
    readonly coordinationDepth?: number;
  }): AppManagedToolSet | undefined {
    if ((input.coordinationDepth ?? 0) > 0) return undefined;
    if (this.#isSideChat(String(input.sourceThreadId))) return undefined;
    const folderlessThreadTargetIds = input.targetThreadIds.filter(
      (threadId) =>
        String(threadId) !== String(input.sourceThreadId) &&
        this.#options.isThreadWithoutFolder(String(threadId)),
    );
    const firstTarget = folderlessThreadTargetIds[0];
    if (firstTarget === undefined) return undefined;
    let sends = 0;
    const ask = async (
      { name, inputJson, signal }: Parameters<AppManagedToolSet["execute"]>[0],
      asked: AskedOfThread,
    ): Promise<Awaited<ReturnType<AppManagedToolSet["execute"]>>> => {
      if (name !== THREAD_DIALOGUE_TOOL) {
        return {
          result: { status: "failed", message: "Thread dialogue tool is unknown." },
          isError: true,
        };
      }
      if (signal?.aborted) {
        return {
          result: failedResult(firstTarget, "Thread dialogue was interrupted."),
          isError: true,
        };
      }
      const askLimit = this.#options.messagesPerTurn?.();
      const decision = decideThreadDialogueAsk({
        asksThisTurn: sends,
        strict: this.#options.strict?.(String(input.sourceThreadId)) ?? true,
        ...(askLimit === undefined ? {} : { askLimit }),
      });
      if (decision.status === "refused") {
        return {
          result: failedResult(firstTarget, decision.message),
          isError: true,
        };
      }
      sends += 1;
      let requestedTargetId = firstTarget;
      let requestedTargetTitle = "Target thread";
      try {
        const request = decodeThreadDialogueMessageInput(JSON.parse(inputJson));
        requestedTargetId = request.targetThreadId;
        asked.threadId = String(request.targetThreadId);
        asked.message = request.message;
        // Checked again at call time, before anything reaches the target:
        // the tool set may outlive the turn that resolved it, and neither a
        // sidecar nor a message into one may ever start a turn.
        if (
          this.#isSideChat(String(input.sourceThreadId)) ||
          this.#isSideChat(String(request.targetThreadId))
        ) {
          return {
            result: refusedResult(
              request.targetThreadId,
              "A Side Chat can read threads but cannot send them messages.",
            ),
            isError: true,
          };
        }
        const target = (
          await this.#options.resolveFolderlessTargets(input.windowId, folderlessThreadTargetIds)
        ).find((candidate) => String(candidate.threadId) === String(request.targetThreadId));
        if (target === undefined || String(target.threadId) === String(input.sourceThreadId)) {
          return {
            result: refusedResult(
              request.targetThreadId,
              "The other thread is unavailable for this conversation.",
            ),
            isError: true,
          };
        }
        requestedTargetTitle = target.title;
        const targetThreadId = decodeThreadId(String(target.threadId));
        const targetView = this.#options.readThreadWithoutFolder(targetThreadId);
        const prompt = `Message from thread "${input.sourceTitle}":\n\n${request.message}`;
        const result = await this.#options.executeFolderless(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: targetThreadId,
            expectedVersion: targetView.thread.version,
            prompt,
          },
          {
            windowId: input.windowId,
            coordinationDepth: 1,
            onTurnAccepted: () => {
              asked.accepted = true;
            },
            sender: senderOfWords(
              { kind: "thread", threadId: String(input.sourceThreadId) },
              prompt,
              request.message,
            ),
          },
        );
        const turnId = turnIdFromResult(result);
        if (turnId === undefined) {
          return {
            result: failedResult(
              request.targetThreadId,
              "The other thread did not accept the message.",
            ),
            isError: true,
          };
        }
        const reply = extractReply(this.#options.readThreadWithoutFolder(targetThreadId), turnId);
        if (reply === undefined) {
          return {
            result: failedResult(
              request.targetThreadId,
              "The other thread finished without a readable reply.",
            ),
            isError: true,
          };
        }
        return {
          result: decodeThreadDialogueResult({
            status: "completed",
            targetThreadId: request.targetThreadId,
            targetTitle: target.title,
            response: reply.slice(0, MAX_THREAD_DIALOGUE_REPLY_LENGTH),
          }),
        };
      } catch (error) {
        if (isWaiting(error)) {
          return {
            result: waitingResult(requestedTargetId, requestedTargetTitle, error.message),
            isError: true,
          };
        }
        return { result: failedResult(requestedTargetId, errorMessage(error)), isError: true };
      }
    };
    return {
      definitions: [THREAD_DIALOGUE_TOOL_DEFINITION],
      execute: async (call) => {
        const asked: AskedOfThread = { accepted: false };
        const outcome = await ask(call, asked);
        // The call's own row says what this thread asked, refused asks too.
        return asked.threadId === undefined
          ? outcome
          : {
              ...outcome,
              sentMessages: [
                sentMessageReceipt({
                  threadId: asked.threadId,
                  state: asked.accepted || outcome.isError !== true ? "delivered" : "refused",
                  reason: refusalMessage(outcome.result),
                  message: asked.message,
                }),
              ],
            };
      },
    };
  }
}

/** What one call asked of which thread, and whether that thread's turn took it. */
interface AskedOfThread {
  threadId?: string;
  message?: string;
  accepted: boolean;
}

function refusalMessage(result: unknown): string | undefined {
  return isRecord(result) && typeof result.message === "string" ? result.message : undefined;
}

export const THREAD_DIALOGUE_TOOL_DEFINITION: ProviderToolDefinition = {
  name: THREAD_DIALOGUE_TOOL,
  description:
    "Send one bounded question or instruction to a thread without a folder mentioned in this message and wait for its reply. Use it only when the user asks you to coordinate with that thread, never to act on it otherwise; under Strict a turn is limited to the count set in Settings (three by default; the answer says when the limit is reached), and the thread you ask cannot ask onward. Waiting means that thread is busy: tell the user rather than retrying. Put the reply you get in your own answer.",
  inputSchema: {
    type: "object",
    properties: {
      targetThreadId: {
        type: "string",
        description: "The ID of a thread without a folder that the user mentioned in this message.",
      },
      message: {
        type: "string",
        maxLength: 8_000,
        description: "The instruction for the target thread.",
      },
    },
    required: ["targetThreadId", "message"],
    additionalProperties: false,
  },
};

function turnIdFromResult(value: unknown): string | undefined {
  if (!isRecord(value) || value.kind !== "turn-created" || !isRecord(value.turn)) return undefined;
  return typeof value.turn.id === "string" ? value.turn.id : undefined;
}

/**
 * The text a turn answered with: its completed attempts' assistant replies,
 * joined. Absent when the turn has no completed attempt or answered nothing.
 */
export function extractReply(view: FolderlessThreadView, turnId: string): string | undefined {
  const turn = view.turns.find((candidate) => String(candidate.id) === turnId);
  if (turn === undefined) return undefined;
  const contents = new Map(view.contents.map((content) => [String(content.contentId), content]));
  const reply = turn.attempts
    .filter((attempt) => attempt.outcome === "completed")
    .flatMap((attempt) => attempt.responseRefs)
    .map((reference) => contents.get(String(reference.contentId)))
    .flatMap((content) => (content?.role === "assistant" ? [content.body] : []))
    .join("")
    .trim();
  return reply.length === 0 ? undefined : reply;
}

function refusedResult(targetThreadId: MentionableThreadId, message: string): ThreadDialogueResult {
  return decodeThreadDialogueResult({ status: "refused", targetThreadId, message });
}

function waitingResult(
  targetThreadId: MentionableThreadId,
  targetTitle: string,
  message: string,
): ThreadDialogueResult {
  return decodeThreadDialogueResult({
    status: "waiting",
    targetThreadId,
    targetTitle,
    message,
  });
}

function failedResult(targetThreadId: MentionableThreadId, message: string): ThreadDialogueResult {
  return decodeThreadDialogueResult({ status: "failed", targetThreadId, message });
}

function isWaiting(
  error: unknown,
): error is Error & { readonly failure: { readonly category: string } } {
  return (
    error instanceof Error &&
    typeof error === "object" &&
    "failure" in error &&
    isRecord(error.failure) &&
    error.failure.category === "waiting"
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : "Thread dialogue failed.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
