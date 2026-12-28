import { decodeCheckoutConversationTurn, type CheckoutConversationTurn } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { turnsWithReadableSenders } from "./checkoutTurnSenders";

const id = (n: number) => `86000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const words = "Check the totals.";
const framed = `Message from another thread:\n\n${words}`;

function turn(n: number, sender?: CheckoutConversationTurn["sender"]): CheckoutConversationTurn {
  return decodeCheckoutConversationTurn({
    operationId: id(n),
    providerInstanceId: id(90),
    modelId: "model-one",
    sessionId: id(91),
    prompt: { contentId: id(100 + n), digest: "a".repeat(64), byteLength: 5 },
    assistant: [],
    status: "completed",
    startedAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:01:00.000Z",
    ...(sender === undefined ? {} : { sender }),
  });
}

const fromThread = {
  kind: "thread",
  threadId: id(1),
  textAt: { start: framed.length - words.length, end: framed.length },
} as const;

describe("a page of checkout turns", () => {
  it("carries each sender's own words, and leaves the person's turns as they are", () => {
    const own = turn(1);
    const page = turnsWithReadableSenders(
      [own, turn(2, fromThread)],
      { readNow: () => framed },
      undefined,
    );
    expect(page[0]).toBe(own);
    expect(page[1]?.sender).toEqual({ kind: "thread", threadId: id(1), text: words });
  });

  it("names the sender of a turn whose prompt the host no longer holds", () => {
    const [read] = turnsWithReadableSenders(
      [turn(1, fromThread)],
      { readNow: () => undefined },
      undefined,
    );
    expect(read?.sender).toEqual({ kind: "thread", threadId: id(1) });
  });

  it("keeps every sender and stops adding text where the page would grow too large", () => {
    const long = "x".repeat(200_000);
    const page = turnsWithReadableSenders(
      [1, 2, 3, 4, 5, 6].map((n) => turn(n, { kind: "outside-agent" })),
      { readNow: () => long },
      undefined,
    );
    expect(page.filter((entry) => entry.sender?.text === long)).toHaveLength(5);
    expect(page[5]?.sender).toEqual({ kind: "outside-agent" });
  });

  it("names the routine of an older follow-up, by the turn's own identity", () => {
    const [, followUp] = turnsWithReadableSenders(
      [turn(1), turn(2)],
      { readNow: () => framed },
      (turnKey) => (turnKey === id(2) ? { kind: "automation", name: "Weekly" } : undefined),
    );
    expect(followUp?.sender).toEqual({ kind: "automation", name: "Weekly" });
  });
});
