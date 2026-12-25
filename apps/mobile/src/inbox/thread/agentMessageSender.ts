import type { AgentThreadMessage } from "@octant/domain/agent-thread-message";
import { MOBILE_COPY } from "../../copy";
import type { ThreadLinks } from "../../ui/threadLinks";

/** The sending thread as this phone knows it, or in plain words when it lists none. */
export function agentMessageSender(
  message: AgentThreadMessage,
  threads: Pick<ThreadLinks, "titleOf"> | undefined,
): string {
  return message.kind === "message" && message.fromComputer !== undefined
    ? MOBILE_COPY.messageFromComputer(message.fromComputer)
    : (threads?.titleOf(message.senderThreadId) ?? MOBILE_COPY.messageFromAnotherThread);
}
