import { decodeMovedThreadReference } from "@octant/contracts/thread-move-requests";
import { describe, expect, it, vi } from "vitest";
import { ComputerLinkRequests, forgetComputer } from "./computerLinkRequests";

const thread = decodeMovedThreadReference({
  mode: "code",
  threadId: "67000000-0000-4000-8000-000000000001",
});

describe("a thread's card to link a computer", () => {
  it("is told of as it appears, is answered or is cancelled, and not each time it is read", () => {
    const onChanged = vi.fn();
    const links = new ComputerLinkRequests({
      record: { linkRequested: () => undefined, linkAnswered: () => undefined },
      computers: () => [],
      levelOf: () => undefined,
      threadOpen: () => true,
      deliver: async () => ({ status: "started" }),
      now: () => Date.parse("2026-12-09T10:00:00.000Z"),
      onChanged,
    });
    const asked = links.request({ thread, name: "Laptop", reason: "The files are there." });
    if (asked.status !== "pending") throw new Error("Expected a card");
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(links.shown(thread)?.name).toBe("Laptop");
    expect(onChanged).toHaveBeenCalledTimes(1);

    expect(links.answer({ thread, requestId: String(asked.requestId), answer: "declined" })).toBe(
      "answered",
    );
    expect(onChanged).toHaveBeenCalledTimes(2);
    links.cancel(thread);
    expect(onChanged).toHaveBeenCalledTimes(2);

    links.request({ thread, name: "Laptop", reason: "The files are there." });
    links.close();
    expect(onChanged).toHaveBeenCalledTimes(4);
  });
});

describe("an agent forgetting a computer", () => {
  const computer = "67000000-0000-4000-8000-000000000002";
  const setup = () => {
    const computerForgotten = vi.fn();
    const revokeDirect = vi.fn(async () => true);
    let working = false;
    const forget = forgetComputer({
      record: { computerForgotten },
      revokeDirect,
      actsForAnotherComputer: async () => working,
    });
    return {
      computerForgotten,
      revokeDirect,
      forget,
      workFor: (value: boolean) => (working = value),
    };
  };

  it("ends the direct link and records which thread's agent did it", async () => {
    const { computerForgotten, revokeDirect, forget } = setup();
    expect(await forget(thread, computer)).toEqual({ status: "forgotten", memberId: computer });
    expect(revokeDirect).toHaveBeenCalledWith(computer);
    expect(computerForgotten).toHaveBeenCalledExactlyOnceWith({
      thread,
      memberId: computer,
      how: "grants-ended",
    });
  });

  it("records nothing for a computer that is not linked or is no computer's id", async () => {
    const { computerForgotten, revokeDirect, forget } = setup();
    revokeDirect.mockResolvedValue(false);
    expect(await forget(thread, computer)).toMatchObject({ error: "no-such-computer" });
    expect(await forget(thread, "Laptop")).toMatchObject({ error: "no-such-computer" });
    expect(computerForgotten).not.toHaveBeenCalled();
  });

  it("refuses a thread that works for another computer and lets the person's own thread forget one", async () => {
    const { computerForgotten, revokeDirect, forget, workFor } = setup();
    workFor(true);
    expect(await forget(thread, computer)).toMatchObject({ error: "acting-for-another-computer" });
    expect(revokeDirect).not.toHaveBeenCalled();
    expect(computerForgotten).not.toHaveBeenCalled();
    workFor(false);
    expect(await forget(thread, computer)).toMatchObject({ status: "forgotten" });
  });
});
