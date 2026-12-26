import { describe, expect, it } from "vitest";
import { decodeThreadMessageQueueSnapshot } from "@octant/contracts";
import { messageTiming, queueOffersNextMessage, queueOrderAfterMove } from "./threadQueueRules";

const id = (index: number) => `60000000-0000-4000-8000-0000000000${String(10 + index)}`;
type Wait = "waits" | "next-turn" | "steering" | "accepted";
const queue = (waits: ReadonlyArray<Wait>, held: object = {}) =>
  decodeThreadMessageQueueSnapshot({
    scope: { mode: "work", threadId: "60000000-0000-4000-8000-000000000001" },
    version: 1,
    paused: false,
    ...held,
    items: waits.map((wait, index) => ({
      messageId: id(index),
      status: wait === "accepted" ? "accepted" : "queued",
      revision: 1,
      createdAt: "2026-12-26T09:00:00.000Z",
      payload: { mode: "work", prompt: `Message ${String(index)}` },
      ...(wait === "steering" ? { steering: true } : {}),
      ...(wait === "next-turn" ? { waitsForNextTurn: true } : {}),
    })),
  });

describe("a message sent while a turn runs", () => {
  it("goes as the setting says, and the other way when the person asks for it", () => {
    expect(messageTiming("steer", false)).toBeUndefined();
    expect(messageTiming("steer", true)).toBe("next-turn");
    expect(messageTiming("queue", false)).toBe("next-turn");
    expect(messageTiming("queue", true)).toBeUndefined();
  });

  it("is offered to the turn unless an earlier one was not taken or the queue is held", () => {
    expect(queueOffersNextMessage(queue([]))).toBe(true);
    expect(queueOffersNextMessage(queue(["accepted", "steering", "next-turn"]))).toBe(true);
    expect(queueOffersNextMessage(queue(["waits"]))).toBe(false);
    expect(queueOffersNextMessage(queue([], { paused: true }))).toBe(false);
    expect(queueOffersNextMessage(queue([], { holdReason: "failed" }))).toBe(false);
  });
});

describe("moving a waiting message", () => {
  it("swaps it with the next one that can move and leaves the others where they are", () => {
    const { items } = queue(["accepted", "waits", "steering", "waits"]);
    expect(queueOrderAfterMove(items, id(3), -1)).toEqual([id(0), id(3), id(2), id(1)]);
    expect(queueOrderAfterMove(items, id(1), 1)).toEqual([id(0), id(3), id(2), id(1)]);
  });

  it("goes nowhere past an end, and not at all on its way to the turn or once it has left", () => {
    const { items } = queue(["steering", "waits", "waits"]);
    expect(queueOrderAfterMove(items, id(1), -1)).toBeUndefined();
    expect(queueOrderAfterMove(items, id(2), 1)).toBeUndefined();
    expect(queueOrderAfterMove(items, id(0), 1)).toBeUndefined();
    expect(queueOrderAfterMove(items, id(9), 1)).toBeUndefined();
  });
});
