import type { AgentThreadMessage } from "@octant/domain/agent-thread-message";
import { MOBILE_COPY } from "../../copy";
import type { ThreadLinks } from "../../ui/threadLinks";

/** The sending thread as this phone knows it, or in plain words when it lists none. */
export function agentMessageSender(
  message: AgentThreadMessage,
  threads: Pick<ThreadLinks, "titleOf"> | undefined,
): string {
  const title = threads?.titleOf(message.senderThreadId);
  const computer = message.kind === "message" ? message.fromComputer : undefined;
  if (computer === undefined) return title ?? MOBILE_COPY.messageFromAnotherThread;
  return title === undefined
    ? MOBILE_COPY.messageFromComputer(computer)
    : MOBILE_COPY.messageThreadOnComputer(title, computer);
}
