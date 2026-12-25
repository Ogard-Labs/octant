import type { MessageSender, MessageSenderKind } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  coordinatorSender,
  recordableSender,
  senderComputer,
  senderName,
  senderOfWords,
  sentMessageReceipt,
} from "./messageSender";

const threadId = "83000000-0000-4000-8000-000000000001";
const projectId = "83000000-0000-4000-8000-000000000002";

describe("the record of who sent a message", () => {
  it("is kept for every kind, without the words an answer carries beside it", () => {
    const kinds: ReadonlyArray<MessageSenderKind> = [
      "thread",
      "coordinator",
      "worker",
      "navigator",
      "automation",
      "computer",
      "outside-agent",
      "wake",
    ];
    for (const kind of kinds) {
      expect(recordableSender({ kind, threadId, projectId, text: "The words" })).toEqual({
        kind: "recordable",
        sender: { kind, threadId, projectId },
      });
    }
  });

  it("is absent for the person and refused when it cannot be written down", () => {
    expect(recordableSender(undefined)).toEqual({ kind: "recordable", sender: undefined });
    const unreadable: MessageSender = { kind: "thread", threadId: "no thread" };
    expect(recordableSender(unreadable)).toEqual({ kind: "unrecordable" });
  });

  it("says where the sender's words stand only when the host put something round them", () => {
    const sender = { kind: "thread" as const, threadId };
    expect(senderOfWords(sender, "Note:\n\nCheck the totals.", "Check the totals.")).toEqual({
      ...sender,
      textAt: { start: 7, end: 24 },
    });
    expect(senderOfWords(sender, "Check the totals.", "Check the totals.")).toEqual(sender);
  });

  it("names a coordinator, a computer and a client, and leaves out an empty name", () => {
    expect(coordinatorSender({ id: threadId, projectId })).toEqual({
      kind: "coordinator",
      threadId,
      projectId,
    });
    expect(senderComputer("  MacBook \n")).toEqual({ computer: "MacBook" });
    expect(senderComputer(undefined)).toEqual({});
    expect(senderName("   ")).toEqual({});
  });
});

describe("the receipt of a message a tool call sent", () => {
  it("gives the reason of a refusal only, and says when no text is kept", () => {
    expect(
      sentMessageReceipt({
        threadId,
        state: "refused",
        reason: "That thread\nis archived.",
        message: "Check the totals.",
      }),
    ).toEqual({
      threadId,
      state: "refused",
      reason: "That thread is archived.",
      firstWords: "Check the totals.",
    });
    expect(sentMessageReceipt({ threadId, state: "next-turn", reason: "Later" })).toEqual({
      threadId,
      state: "next-turn",
      textNotKept: true,
    });
  });
});
