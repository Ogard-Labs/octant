import {
  parseAutomationFollowUpTurnPrompt,
  type AutomationThreadRun,
  type MessageSender,
} from "@octant/contracts";
import { readableMessageSender } from "@octant/domain/message-sender-policy";
import { senderName, senderOfWords } from "../messageSender/messageSender";
import type { AutomationProjection } from "./automationProjection";
import {
  automationFolderlessSubmissionId,
  automationCodeOperationId,
} from "./automationRunIdentity";

/**
 * Who a routine's turn says sent it: the routine, by the name it had for this
 * run, with the task the person set up apart from the host's heading and from
 * any outside data the turn carries beside it.
 */
export function automationMessageSender(
  run: AutomationThreadRun,
  prompt: string,
  task: string,
): MessageSender {
  return senderOfWords(
    { kind: "automation", ...senderName(run.definitionSnapshot.displayName) },
    prompt,
    task,
  );
}

/**
 * Who sent one of a thread's follow-up turns that was journaled before a turn
 * kept its sender, as a reader gets it. `turnKey` is the turn's own identity:
 * a Work request, a Code operation or a Chat submission.
 */
export type OlderFollowUpSender = (
  turnKey: string,
  readPrompt: () => string | undefined,
) => MessageSender | undefined;

/**
 * Reads the senders of a thread's older follow-ups from the routine runs that
 * started them. A run gives its turn an identity derived from the run, so the
 * match is a record the host wrote: the heading alone, which anyone can type,
 * never makes a turn a follow-up. The run also says what it was called.
 */
export function olderFollowUpSenders(
  projection: Pick<AutomationProjection, "runsForThread">,
): (threadId: string) => OlderFollowUpSender {
  return (threadId) => {
    const runs = new Map<string, AutomationThreadRun>();
    for (const run of projection.runsForThread(threadId)) {
      runs.set(String(run.firstTurnRequestId), run);
      runs.set(String(automationCodeOperationId(run)), run);
      runs.set(String(automationFolderlessSubmissionId(run)), run);
    }
    return (turnKey, readPrompt) => {
      const run = runs.get(turnKey);
      const prompt = run === undefined ? undefined : readPrompt();
      if (run === undefined || prompt === undefined) return undefined;
      const task = parseAutomationFollowUpTurnPrompt(prompt);
      return task === undefined
        ? undefined
        : readableMessageSender(automationMessageSender(run, prompt, task), prompt);
    };
  };
}
