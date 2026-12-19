import type { ChatThreadId } from "@octant/contracts/chat";
import type { ProjectId } from "@octant/contracts/projects";
import type { ChatController } from "../chat/useChatController";
import type { CanvasGeneratorRequest } from "./CanvasGeneratorDialog";

/** What starting the generator's thread needs from the window. */
export interface CanvasGeneratorStartPort {
  readonly chat: Pick<ChatController, "execute" | "lastExecuteError" | "reportError">;
  /** The Chat Project on screen, when it is an active Chat Project. */
  readonly chatProjectId: ProjectId | undefined;
  readonly openThread: (threadId: ChatThreadId, title: string, prompt: string) => Promise<boolean>;
  readonly seedDraft: (threadId: string, prompt: string) => void;
  readonly closeDialog: () => void;
}

/**
 * Start the generator's thread: an ordinary Chat thread, in the Chat Project
 * on screen if there is one, with the chosen model and a first message that
 * sends the agent to the Canvas tool's guide. Resolves to why it could not
 * start, or undefined once the thread is open. The window loads this only
 * when the person starts one.
 */
export async function startCanvasGeneratorThread(
  request: CanvasGeneratorRequest,
  port: CanvasGeneratorStartPort,
): Promise<string | undefined> {
  const { chat, chatProjectId } = port;
  const { prompt } = request;
  const created = await chat.execute({
    kind: "create-chat-thread",
    title: request.title,
    ...(chatProjectId === undefined ? {} : { projectId: chatProjectId }),
  });
  if (created?.kind !== "thread-created") {
    return chat.lastExecuteError.current ?? "The thread could not be created.";
  }
  let thread = created.thread;
  const { providerInstanceId, modelId } = request.selection;
  if (thread.providerInstanceId !== providerInstanceId || thread.modelId !== modelId) {
    const changed = await chat.execute({
      kind: "change-chat-provider",
      threadId: thread.id,
      expectedVersion: thread.version,
      providerInstanceId,
      modelId,
    });
    if (changed?.kind !== "thread-updated") {
      // The thread exists; open it with the message ready, as a draft does.
      if (await port.openThread(thread.id, thread.title, prompt)) {
        chat.reportError(
          "The chosen model could not be applied. Choose it in the open thread and send.",
        );
        port.seedDraft(String(thread.id), prompt);
      }
      return undefined;
    }
    thread = changed.thread;
  }
  port.closeDialog();
  if (!(await port.openThread(thread.id, thread.title, prompt))) return undefined;
  const sent = await chat
    .execute({
      kind: "send-chat-turn",
      threadId: thread.id,
      expectedVersion: thread.version,
      prompt,
    })
    .catch(() => undefined);
  if (sent === undefined) {
    port.seedDraft(String(thread.id), prompt);
    chat.reportError("The first message could not be sent. Retry from the open thread.");
  }
  return undefined;
}
