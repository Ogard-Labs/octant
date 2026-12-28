import type { CheckoutConversationTurn } from "@octant/contracts";
import { readableMessageSender } from "@octant/domain/message-sender-policy";
import type { OlderFollowUpSender } from "../automation/automationMessageSender";
import type { CodeOperationEvidencePort } from "./codeOperationService";

/**
 * How much sent text one page of turns may carry beside its references, so a
 * page of long messages stays well under the size a paired device's response
 * is cut at. Past it a message keeps its sender, and its text is read from the
 * turn's prompt like any other.
 */
const MAX_SENDER_TEXT_CHARACTERS_PER_PAGE = 1024 * 1024;

/** The page's turns, each with its sender's own words apart from the prompt they stand in. */
export function turnsWithReadableSenders(
  turns: ReadonlyArray<CheckoutConversationTurn>,
  evidence: Pick<CodeOperationEvidencePort, "readNow">,
  olderFollowUp: OlderFollowUpSender | undefined,
): ReadonlyArray<CheckoutConversationTurn> {
  let left = MAX_SENDER_TEXT_CHARACTERS_PER_PAGE;
  return turns.map((turn) => {
    const readPrompt = () => evidence.readNow?.(turn.prompt);
    const sender =
      turn.sender === undefined
        ? olderFollowUp?.(String(turn.operationId), readPrompt)
        : readableMessageSender(turn.sender, readPrompt());
    if (sender === undefined) return turn;
    const length = sender.text?.length ?? 0;
    if (length <= left) {
      left -= length;
      return { ...turn, sender };
    }
    const { text: _text, ...named } = sender;
    return { ...turn, sender: named };
  });
}
