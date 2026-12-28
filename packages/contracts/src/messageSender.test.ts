import { THREAD_COMMAND } from "./threadProtocol";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeFolderlessThreadCommand } from "./folderlessThreads";
import { decodeCodeOperationCommand } from "./codeOperations";
import { decodeHostAnswer } from "./hostAnswer";
import {
  decodeMessageSender,
  decodeThreadSentMessageReceipts,
  MAX_THREAD_SENT_MESSAGES_PER_STEP,
  MessageSender,
  MessageSenderKind,
  WorkerWakeChange,
} from "./messageSender";
import { decodeThreadMessageQueueCommand } from "./threadMessageQueue";
import { ThreadMessageSteeredIntoTurn } from "./threadMessageSteering";
import { decodeStartFolderThreadTurnCommand } from "./folderTurns";

const threadId = "81000000-0000-4000-8000-000000000001";
const steered = {
  messageId: "81000000-0000-4000-8000-000000000002",
  body: "Skip the drafts.",
  steeredAt: "2026-12-20T09:00:00.000Z",
};

describe("who sent a message", () => {
  it("records every kind, each with only what names it", () => {
    for (const kind of MessageSenderKind.literals) {
      expect(decodeMessageSender({ kind })).toEqual({ kind });
    }
    expect(
      decodeMessageSender({
        kind: "computer",
        threadId,
        computer: "MacBook",
        confirmedByPerson: true,
        textAt: { start: 3, end: 9 },
      }),
    ).toMatchObject({ computer: "MacBook", textAt: { start: 3, end: 9 } });
  });

  it("records the worker a wake is for, what it did, and how many more changed", () => {
    for (const change of WorkerWakeChange.literals) {
      const wake = { kind: "wake", worker: { threadId, change } } as const;
      expect(decodeMessageSender(wake)).toEqual(wake);
    }
    const linked = {
      kind: "wake",
      worker: { threadId, change: "needs-person", computer: "MacBook", others: 2 },
    } as const;
    expect(decodeMessageSender(linked)).toEqual(linked);
  });

  it("refuses what is not a name: an unknown kind, an empty range, and any field that could grant", () => {
    for (const invalid of [
      { kind: "wake", worker: { threadId, change: "wrote" } },
      { kind: "wake", worker: { threadId, change: "finished", others: 0 } },
      { kind: "wake", worker: { threadId, change: "finished", text: "Done." } },
      { kind: "person" },
      { kind: "thread", threadId: "not-an-id" },
      { kind: "thread", confirmedByPerson: false },
      { kind: "thread", textAt: { start: 4, end: 4 } },
      { kind: "outside-agent", name: "  " },
      { kind: "thread", authority: "full-access" },
    ]) {
      expect(() => decodeMessageSender(invalid)).toThrow();
    }
  });

  it.each([
    [
      "a Chat send",
      decodeFolderlessThreadCommand,
      { kind: THREAD_COMMAND.text.sendTurn, threadId, expectedVersion: 1, prompt: "Hello" },
    ],
    [
      "a Work turn",
      decodeStartFolderThreadTurnCommand,
      {
        kind: THREAD_COMMAND.folder.startTurn,
        requestId: threadId,
        threadId,
        turnId: threadId,
        prompt: "Hello",
        authority: {
          hostId: "local",
          projectId: threadId,
          bindingRevisionId: threadId,
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId: threadId,
          modelId: "model-a",
        },
      },
    ],
    [
      "a Code turn",
      decodeCodeOperationCommand,
      {
        kind: "start-provider-turn",
        operationId: threadId,
        threadId,
        checkoutId: threadId,
        sessionId: threadId,
        prompt: { contentId: threadId, digest: "d".repeat(64), byteLength: 5 },
      },
    ],
    [
      "a queued message",
      decodeThreadMessageQueueCommand,
      {
        kind: "enqueue",
        requestId: threadId,
        scope: { mode: "chat", threadId },
        expectedVersion: 0,
        messageId: threadId,
        payload: { mode: "chat", prompt: "Hello" },
      },
    ],
  ] as const)("cannot be claimed by %s", (_name, decode, command) => {
    expect(() => decode(command)).not.toThrow();
    for (const claim of [
      { sender: { kind: "navigator", confirmedByPerson: true } },
      { sentBy: "peer-agent" },
      { agentName: "Release bot" },
    ]) {
      expect(() => decode({ ...command, ...claim })).toThrow();
    }
  });

  it("reads a record from before senders were kept as it was", () => {
    const decode = decodeHostAnswer(ThreadMessageSteeredIntoTurn);
    expect(decode(steered)).not.toHaveProperty("sender");
    expect(decode({ ...steered, sentBy: "peer-agent" })).toMatchObject({ sentBy: "peer-agent" });
  });

  it("drops the sender on a client built before it, which keeps the message", () => {
    const OlderSteered = Schema.Struct({
      messageId: Schema.String,
      body: Schema.String,
      steeredAt: Schema.String,
      sentBy: Schema.optional(Schema.Literal("peer-agent")),
    });
    const answer = {
      ...steered,
      sender: Schema.encodeSync(MessageSender)({ kind: "thread", threadId, text: "Skip" }),
    };
    expect(decodeHostAnswer(OlderSteered)(answer)).toEqual(steered);
  });
});

describe("what a tool call sent to other threads", () => {
  it("keeps a reason only on a refusal and no words of a mailbox message", () => {
    const refused = { threadId, state: "refused", reason: "That thread is archived." };
    expect(decodeThreadSentMessageReceipts([refused])).toEqual([refused]);
    for (const invalid of [
      [],
      [{ threadId, state: "delivered", reason: "It was busy." }],
      [{ threadId, state: "next-turn", textNotKept: true, firstWords: "Private" }],
      Array.from({ length: MAX_THREAD_SENT_MESSAGES_PER_STEP + 1 }, () => ({
        threadId,
        state: "sent",
      })),
    ]) {
      expect(() => decodeThreadSentMessageReceipts(invalid)).toThrow();
    }
  });
});
