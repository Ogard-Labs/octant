import type { LinkedThreadAggregate } from "@octant/contracts";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LinkedThreadAggregateView } from "./LinkedThreadAggregateView";
import { reviewedAttempts } from "./parallelRunComparison.test-support";

const aggregate = {
  aggregateId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  requestId: "33333333-3333-4333-8333-333333333333",
  receiptId: "55555555-5555-4555-8555-555555555555",
  previewId: "66666666-6666-4666-8666-666666666666",
  sourceThreadId: "11111111-1111-4111-8111-111111111111",
  skillName: "review-in-parallel",
  requestedCount: 2,
  status: "partial",
  results: [
    {
      targetIndex: 1,
      label: "Reviewer 1",
      status: "created",
      threadId: "22222222-2222-4222-8222-222222222222",
      resultRefId: "linked-thread:22222222-2222-4222-8222-222222222222",
    },
    {
      targetIndex: 2,
      label: "Reviewer 2",
      status: "rejected",
      reason: "Provider capacity unavailable.",
    },
  ],
  createdAt: "2026-08-02T12:00:00.000Z",
  updatedAt: "2026-08-02T12:00:05.000Z",
} as unknown as LinkedThreadAggregate;

describe("LinkedThreadAggregateView", () => {
  it("says how many threads started, opens each one, and says why one did not", () => {
    const open = vi.fn();
    render(<LinkedThreadAggregateView aggregate={aggregate} onOpenThread={open} />);
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2 started");
    fireEvent.click(screen.getByRole("button", { name: "Reviewer 1" }));
    expect(open).toHaveBeenCalledWith("22222222-2222-4222-8222-222222222222", "Reviewer 1");
    expect(screen.queryByRole("button", { name: "Reviewer 2" })).toBeNull();
    expect(screen.getByText("Provider capacity unavailable.").closest("li")).toHaveTextContent(
      "Not started",
    );
    // The host's own id for a result says nothing to a person.
    expect(screen.queryByText(/linked-thread:/)).toBeNull();
  });

  it("gives a thread whose work is compared one row, which opens it", () => {
    const open = vi.fn();
    const compared = {
      ...aggregate,
      requestedCount: 4,
      results: [
        ...reviewedAttempts.entries.map(({ label, threadId }, index) => ({
          targetIndex: index + 1,
          label,
          status: "created",
          threadId,
        })),
        { targetIndex: 4, label: "Attempt D", status: "failed" },
      ],
    } as unknown as LinkedThreadAggregate;
    render(
      <LinkedThreadAggregateView
        aggregate={compared}
        onOpenThread={open}
        runs={{
          comparison: reviewedAttempts,
          busy: false,
          onBringHome: () => {},
          onRefresh: () => {},
        }}
      />,
    );
    expect(screen.getAllByText("Attempt A")).toHaveLength(1);
    expect(
      within(screen.getByRole("list", { name: "Its threads" })).getAllByRole("listitem"),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Attempt B" }));
    expect(open).toHaveBeenCalledWith("thread-b", "Attempt B");
  });
});
