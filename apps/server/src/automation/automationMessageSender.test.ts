import {
  automationFollowUpTurnPrompt,
  decodeAutomationThreadRun,
  type AutomationOccurrence,
  type AutomationThreadRun,
  type UtcTimestamp,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { automationMessageSender, olderFollowUpSenders } from "./automationMessageSender";
import {
  automationFolderlessSubmissionId,
  automationCodeOperationId,
  buildAutomationRunForOccurrence,
} from "./automationRunIdentity";
import {
  AUTOMATION_TEST_IDS,
  AUTOMATION_TEST_NOW,
  automationDefinitionFixture,
} from "./automationTestFixtures";

const threadId = "85000000-0000-4000-8000-000000000001";
const task = "Check whether the release is out.";
const prompt = automationFollowUpTurnPrompt(task);

function run(): AutomationThreadRun {
  const definition = automationDefinitionFixture();
  return decodeAutomationThreadRun(
    buildAutomationRunForOccurrence({
      definition,
      occurrence: {
        kind: "manual",
        automationId: definition.id,
        definitionRevision: definition.definitionRevision,
        runNowRequestId: AUTOMATION_TEST_IDS.runNowRequest,
      } as AutomationOccurrence,
      now: AUTOMATION_TEST_NOW as UtcTimestamp,
    }),
  );
}

describe("a routine as the sender of its turn", () => {
  it("is named as it was for that run, with the task apart from the heading", () => {
    const sender = automationMessageSender(run(), prompt, task);
    expect(sender).toMatchObject({ kind: "automation", name: "Weekly summary" });
    expect(prompt.slice(sender.textAt?.start, sender.textAt?.end)).toBe(task);
  });

  it("is found for a turn from before senders were kept, by the identity its run gave it", () => {
    const started = run();
    const senderOf = olderFollowUpSenders({
      runsForThread: (id) => (id === threadId ? [started] : []),
    })(threadId);
    for (const turnKey of [
      String(started.firstTurnRequestId),
      String(automationCodeOperationId(started)),
      String(automationFolderlessSubmissionId(started)),
    ]) {
      expect(senderOf(turnKey, () => prompt)).toEqual({
        kind: "automation",
        name: "Weekly summary",
        text: task,
      });
    }
  });

  it("is never read off a heading somebody typed", () => {
    const senderOf = olderFollowUpSenders({ runsForThread: () => [run()] })(threadId);
    expect(senderOf("85000000-0000-4000-8000-0000000000ff", () => prompt)).toBeUndefined();
  });
});
