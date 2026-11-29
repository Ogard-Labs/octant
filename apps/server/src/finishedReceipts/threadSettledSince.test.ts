import type { EventEnvelope } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { threadSettledSince } from "./threadSettledSince";

/** A journal holding one thread's updates, each settled at the instant named or not at all. */
function journalOf(completedAts: ReadonlyArray<string | undefined>) {
  const events = completedAts.map(
    (completedAt, index) =>
      ({
        aggregateVersion: index + 1,
        payload: { thread: completedAt === undefined ? {} : { completedAt } },
      }) as unknown as EventEnvelope,
  );
  return {
    replayAggregate: (cursor: { afterVersion: number; limit: number }) =>
      events.slice(cursor.afterVersion, cursor.afterVersion + cursor.limit),
  };
}

const reported = "2026-11-29T10:00:00.000Z";
const asked = (completedAts: ReadonlyArray<string | undefined>) =>
  threadSettledSince(journalOf(completedAts) as never, {
    aggregateType: "code-thread",
    threadId: "00000000-0000-4000-8000-000000000020",
    since: reported,
  });

describe("whether a thread was settled since an instant", () => {
  it("remembers a settle the person has since undone", () => {
    expect(asked([undefined, "2026-11-29T11:00:00.000Z", undefined])).toBe(true);
  });

  it("does not count a settle from before, or a thread never settled", () => {
    expect(asked([undefined, "2026-11-29T09:00:00.000Z", undefined])).toBe(false);
    expect(asked([undefined, undefined])).toBe(false);
  });

  it("reads past one page of a long thread", () => {
    const many = Array.from({ length: 250 }, () => undefined);
    expect(asked([...many, "2026-11-29T11:00:00.000Z"])).toBe(true);
  });
});
