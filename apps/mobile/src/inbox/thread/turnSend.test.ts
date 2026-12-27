import { describe, expect, it } from "vitest";
import { decodeThreadMessageQueueSnapshot } from "@octant/contracts";
import { queueSummaryWords, turnSend } from "./turnSend";

const queue = (fields: object = {}, items: ReadonlyArray<object> = []) =>
  decodeThreadMessageQueueSnapshot({
    scope: { mode: "work", threadId: "60000000-0000-4000-8000-000000000001" },
    version: 1,
    paused: false,
    ...fields,
    items: items.map((item, index) => ({
      messageId: `60000000-0000-4000-8000-00000000001${String(index)}`,
      status: "queued",
      revision: 1,
      createdAt: "2026-12-26T09:00:00.000Z",
      payload: { mode: "work", prompt: "Earlier" },
      ...item,
    })),
  });
const draft = {
  preference: "steer",
  prompt: "Use the short form",
  carriesMore: false,
  actsAsHostPerson: true,
  queue: queue(),
} as const;

describe("what Send does while a turn runs", () => {
  it("follows the setting and offers the other way", () => {
    expect(turnSend(draft)).toMatchObject({
      does: "steer",
      label: "Send into the running turn",
      other: { label: "Queue for the next turn" },
    });
    expect(turnSend({ ...draft, preference: "queue" })).toMatchObject({
      does: "queue",
      label: "Queue for the next turn",
      other: { label: "Send into the running turn" },
    });
  });

  it.each([
    ["a command", { prompt: " /compact" }],
    ["files", { carriesMore: true }],
    ["a phone that is not the computer's person", { actsAsHostPerson: false }],
    ["a held queue", { queue: queue({ paused: true, holdReason: "paused" }) }],
    ["a message the turn did not take", { queue: queue({}, [{}]) }],
  ])("only says it waits for %s", (_case, fields) => {
    const send = turnSend({ ...draft, ...fields });
    expect(send).toMatchObject({ does: "queue", label: "Queue for the next turn" });
    expect(send.other).toBeUndefined();
  });

  it("still steers past a message the person kept for the next turn", () => {
    expect(turnSend({ ...draft, queue: queue({}, [{ waitsForNextTurn: true }]) }).does).toBe(
      "steer",
    );
  });
});

it("names in the queue's few words what is happening, not only how many wait", () => {
  const words = (value: Parameters<typeof queueSummaryWords>[0]) =>
    queueSummaryWords(value, "Sending into the running turn");
  expect(words(undefined)).toBeUndefined();
  expect(words(queue())).toBeUndefined();
  expect(words(queue({}, [{}, {}]))).toBe("Queue · 2");
  expect(words(queue({}, [{ steering: true }, {}]))).toBe("Sending into the running turn");
  expect(words(queue({ paused: true }, [{}]))).toBe("Queue held · 1");
});
