import { decodeMovedThreadReference } from "@octant/contracts/thread-move-requests";
import { describe, expect, it, vi } from "vitest";
import { ComputerLinkRequests } from "./computerLinkRequests";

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
