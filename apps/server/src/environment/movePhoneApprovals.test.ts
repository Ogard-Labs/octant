import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { MovePhoneApprovals } from "./movePhoneApprovals";

type PhoneRequest = Parameters<MovePhoneApprovals["check"]>[0];

function setup() {
  let now = Date.parse("2026-12-09T10:00:00.000Z");
  const onChanged = vi.fn();
  const phones = new MovePhoneApprovals({
    selected: () => "phone",
    registration: () => "registered",
    sourceName: () => "Laptop",
    destinationName: () => "Desktop",
    version: () => 1,
    now: () => now,
    onChanged,
  });
  const move = {
    source: "laptop",
    moveId: randomUUID(),
    threadId: randomUUID(),
    receiveVersion: 1,
  };
  const request = { kind: "phone", ask: true, review: "review", title: "Trip", move };
  return {
    phones,
    onChanged,
    move: move as unknown as PhoneRequest["move"],
    check: () => phones.check(request as unknown as PhoneRequest, "selection"),
    pass: (ms: number) => {
      now += ms;
    },
  };
}

describe("a phone's card for a move that needs its approval", () => {
  it("is told of as it appears and as it is answered, and not each time it is read", () => {
    const h = setup();
    expect(h.check()).toBe("waiting");
    expect(h.onChanged).toHaveBeenCalledTimes(1);
    h.check();
    const [card] = h.phones.list("phone");
    expect(h.onChanged).toHaveBeenCalledTimes(1);

    expect(h.phones.answer("phone", card?.requestId ?? "missing", true)).toBe(true);
    expect(h.onChanged).toHaveBeenCalledTimes(2);
    // The answered card already left the phone.
    h.phones.finish(h.move);
    expect(h.onChanged).toHaveBeenCalledTimes(2);
  });

  it("is told of as it goes away unanswered", () => {
    const h = setup();
    h.check();
    h.pass(300_001);
    expect(h.phones.list("phone")).toEqual([]);
    expect(h.onChanged).toHaveBeenCalledTimes(2);
  });
});
