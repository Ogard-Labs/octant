import {
  automationFollowUpTurnPrompt,
  automationThreadFinishedTargetReference,
  automationThreadFinishedTurnPrompt,
  type AggregateVersion,
  type AutomationThreadRun,
  type ChatThreadId,
  type MessageSender,
  type ProviderInstanceId,
  type ProviderModelId,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { ChatServiceError } from "../chat/chatService";
import { automationMessageSender } from "./automationMessageSender";
import { automationChatSubmissionId } from "./automationRunIdentity";
import type {
  AutomationChatDispatchPort,
  AutomationFirstTurnLaunchOutcome,
  AutomationThreadCreationOutcome,
} from "./automationModeDispatchPorts";
import { automationThreadTitle } from "./automationDispatchService";

/** What the adapter needs of the Chat service: the ordinary read and command path. */
export interface AutomationChatService {
  /** A restricted id is occupied. Never recover it or try to create its replacement. */
  readonly toolsOff: (threadId: ChatThreadId) => boolean;
  readonly read: (threadId: ChatThreadId) => {
    readonly thread: {
      readonly id: ChatThreadId;
      readonly version: AggregateVersion;
      readonly providerInstanceId: ProviderInstanceId;
      readonly modelId: ProviderModelId;
    };
    readonly turns: ReadonlyArray<unknown>;
  };
  /**
   * `hostRun` marks a turn the host sends itself with no window, which takes
   * Chat's host-run tools (the Canvas, bound to the thread's own Project).
   */
  readonly execute: (
    command: unknown,
    context?: {
      readonly hostRun: true;
      readonly windowId?: WindowId;
      readonly sender?: MessageSender;
    },
  ) => Promise<{ readonly kind: string }>;
}

export interface CreateAutomationChatDispatchPortOptions {
  readonly chat: AutomationChatService;
  readonly clock: () => UtcTimestamp;
}

/**
 * Production Chat adapter. Creates the thread inside the routine's Chat
 * Project through `create-chat-thread`, then sends the task as one turn under
 * a submission identity derived from the occurrence, so a retry after a crash
 * finds the turn it already sent. The thread takes the routine's provider and
 * model, not the Chat defaults. Chat has no folder, shell, or Git, so there is
 * no level to carry. A follow-up creates no thread: its one turn goes into the
 * thread it was set up from, under the scheduled heading, on that thread's
 * own model, which its fire-time check already matched.
 */
export function createAutomationChatDispatchPort(
  options: CreateAutomationChatDispatchPortOptions,
): AutomationChatDispatchPort {
  return {
    async createThread(input) {
      return createChatThread(options, input);
    },
    async startOrRecoverFirstTurn(input) {
      return startOrRecover(options, input);
    },
  };
}

async function createChatThread(
  options: CreateAutomationChatDispatchPortOptions,
  input: {
    readonly run: AutomationThreadRun;
    readonly threadId: ChatThreadId;
    readonly title: string;
  },
): Promise<AutomationThreadCreationOutcome> {
  if (options.chat.toolsOff(input.threadId)) {
    return {
      kind: "failed",
      reason: "thread-creation-failed",
      message: "The Chat thread is unavailable.",
    };
  }
  if (readThread(options.chat, input.threadId) !== undefined) {
    return { kind: "existing", threadId: input.threadId as never };
  }
  const snapshot = input.run.definitionSnapshot;
  if (snapshot.binding.kind !== "chat") {
    return {
      kind: "failed",
      reason: "thread-creation-failed",
      message: "Chat Automation binding is missing.",
    };
  }
  try {
    const created = await options.chat.execute({
      kind: "create-chat-thread",
      threadId: input.threadId,
      title: input.title.length > 0 ? input.title : automationThreadTitle(snapshot.displayName),
      projectId: snapshot.projectId,
    });
    if (created.kind === "thread-created") {
      return { kind: "created", threadId: input.threadId as never, createdAt: options.clock() };
    }
    return {
      kind: "failed",
      reason: "thread-creation-failed",
      message: "Chat thread creation did not return a thread receipt.",
    };
  } catch (error) {
    if (readThread(options.chat, input.threadId) !== undefined) {
      return { kind: "existing", threadId: input.threadId as never };
    }
    return {
      kind: "failed",
      reason: "thread-creation-failed",
      message: error instanceof Error ? error.message : "Chat thread creation failed.",
    };
  }
}

async function startOrRecover(
  options: CreateAutomationChatDispatchPortOptions,
  input: {
    readonly run: AutomationThreadRun;
    readonly threadId: ChatThreadId;
    readonly windowId?: WindowId;
  },
): Promise<AutomationFirstTurnLaunchOutcome> {
  const snapshot = input.run.definitionSnapshot;
  try {
    let thread = readThread(options.chat, input.threadId);
    if (thread === undefined) {
      return {
        kind: "failed",
        reason: "recovery-failed",
        message: "The Chat thread for this run is gone.",
      };
    }
    const { providerInstanceId, modelId } = snapshot.executionProfile;
    const inItsThread = snapshot.targetPolicy === "same-thread";
    // Only a thread with no turn yet is put on the routine's model, so a
    // retry never undoes a model the person chose after the first send. The
    // thread of a follow-up or an in-thread routine is the person's own and
    // keeps its model.
    if (
      !inItsThread &&
      thread.turns.length === 0 &&
      (String(thread.providerInstanceId) !== String(providerInstanceId) ||
        String(thread.modelId) !== String(modelId))
    ) {
      await options.chat.execute({
        kind: "change-chat-provider",
        threadId: input.threadId,
        expectedVersion: thread.version,
        providerInstanceId,
        modelId,
      });
      thread = readThread(options.chat, input.threadId);
      if (thread === undefined) {
        return {
          kind: "failed",
          reason: "recovery-failed",
          message: "The Chat thread for this run is gone.",
        };
      }
    }
    const prompt =
      input.run.occurrence.kind === "thread-finished"
        ? automationThreadFinishedTurnPrompt(
            snapshot.taskPrompt,
            automationThreadFinishedTargetReference(input.run.occurrence),
          )
        : inItsThread
          ? automationFollowUpTurnPrompt(snapshot.taskPrompt)
          : snapshot.taskPrompt;
    const sender = automationMessageSender(input.run, prompt, snapshot.taskPrompt);
    await options.chat.execute(
      {
        kind: "send-chat-turn",
        threadId: input.threadId,
        expectedVersion: thread.version,
        prompt,
        submissionId: automationChatSubmissionId(input.run),
        // A routine that starts each run fresh asks for a clean session in
        // its thread, with none of the thread's earlier conversation.
        ...(snapshot.sessionPolicy === "fresh-each-run" ? { freshContext: true } : {}),
      },
      // A run a person explicitly confirmed carries their window alongside
      // `hostRun` so turn admission sees the person while Chat still restricts
      // the routine to its host-run tool set (no window/proposal tools).
      input.windowId === undefined
        ? { hostRun: true, sender }
        : { hostRun: true, sender, windowId: input.windowId },
    );
    return {
      kind: "accepted",
      runtimeReceipt: `chat-turn:${String(input.run.firstTurnRequestId)}`,
      acceptedAt: options.clock(),
    };
  } catch (error) {
    if (error instanceof ChatServiceError) {
      if (error.failure.category === "waiting") {
        return { kind: "waiting-capacity", message: error.failure.message };
      }
      return { kind: "failed", reason: "provider-launch-failed", message: error.failure.message };
    }
    return {
      kind: "failed",
      reason: "recovery-failed",
      message: error instanceof Error ? error.message : "Chat provider turn recovery failed.",
    };
  }
}

type ChatThreadFacts = ReturnType<AutomationChatService["read"]>["thread"] & {
  readonly turns: ReadonlyArray<unknown>;
};

function readThread(
  chat: AutomationChatService,
  threadId: ChatThreadId,
): ChatThreadFacts | undefined {
  try {
    if (chat.toolsOff(threadId)) return undefined;
    const view = chat.read(threadId);
    return { ...view.thread, turns: view.turns };
  } catch {
    return undefined;
  }
}
