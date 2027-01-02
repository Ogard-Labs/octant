import {
  decodeProjectId,
  decodeSiblingThreadId,
  decodeThreadSentMessageReceipts,
} from "@octant/contracts";
import { siblingThreadReference } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { sentMessagesOfThreadsCall } from "./sentMessages";
import { withoutMessageRecords } from "./streamFrameRecords";

const projectId = decodeProjectId("84000000-0000-4000-8000-000000000001");
const first = decodeSiblingThreadId("84000000-0000-4000-8000-000000000002");
const second = decodeSiblingThreadId("84000000-0000-4000-8000-000000000003");
const reference = (threadId: typeof first) => siblingThreadReference({ threadId, projectId });

const receipts = (fields: Readonly<Record<string, unknown>>, result: unknown, isError = false) => {
  const read = sentMessagesOfThreadsCall({
    fields,
    result,
    isError,
    computerName: () => undefined,
  });
  return read === undefined ? undefined : decodeThreadSentMessageReceipts(read);
};

describe("what a call of the threads tool sent", () => {
  it("is one line for a message, in the state the host answered with", () => {
    const send = { operation: "send", reference: reference(first), message: "Check the totals." };
    expect(receipts(send, { status: "sent" })).toEqual([
      { threadId: first, state: "delivered", firstWords: "Check the totals." },
    ]);
    expect(receipts(send, { status: "queued" })?.[0]?.state).toBe("next-turn");
    expect(receipts(send, { message: "That thread is archived." }, true)).toEqual([
      {
        threadId: first,
        state: "refused",
        reason: "That thread is archived.",
        firstWords: "Check the totals.",
      },
    ]);
  });

  it("is one line per mailbox recipient, none of which carries the text", () => {
    const send = {
      operation: "send",
      recipients: [reference(first), reference(second)],
      message: "A note for later.",
    };
    const sent = receipts(send, [
      { recipient: reference(first), status: "stored" },
      { recipient: reference(second), status: "refused", message: "Its mailbox is full." },
    ]);
    expect(sent).toEqual([
      { threadId: first, state: "next-turn", textNotKept: true },
      { threadId: second, state: "refused", reason: "Its mailbox is full.", textNotKept: true },
    ]);
    expect(JSON.stringify(sent)).not.toContain("A note for later");
    expect(receipts(send, { message: "Try again later." }, true)).toHaveLength(2);
  });

  it("is a line for each thread a launch gave its first message", () => {
    expect(
      receipts(
        {
          operation: "launch",
          threads: [{ message: "Draft it." }, { message: "Review it." }],
        },
        {
          threads: [
            { reference: reference(first), status: "started" },
            { reference: reference(second), status: "failed", message: "No model is ready." },
          ],
        },
      )?.map(({ state, firstWords }) => [state, firstWords]),
    ).toEqual([
      ["delivered", "Draft it."],
      ["refused", "Review it."],
    ]);
  });

  it("is nothing for a call that sent no message or named no thread", () => {
    expect(receipts({ operation: "list" }, [])).toBeUndefined();
    expect(
      receipts({ operation: "send", reference: reference(first), message: "  " }, {}),
    ).toBeUndefined();
    expect(
      receipts({ operation: "send", reference: "elsewhere", message: "Hello" }, {}, true),
    ).toBeUndefined();
  });
});

describe("an operation frame as the stream sends it", () => {
  it("names neither who sent a turn nor where it came from, to any reader", () => {
    const frame = {
      cursor: 1,
      event: { kind: "conversation-turn-started", modelId: "model-a", coordinatorScopeOrigin: {} },
    } as never;
    for (const sentMessages of [true, false])
      expect(withoutMessageRecords(frame, { sentMessages })).toEqual({
        cursor: 1,
        event: { kind: "conversation-turn-started", modelId: "model-a" },
      });
  });
});
