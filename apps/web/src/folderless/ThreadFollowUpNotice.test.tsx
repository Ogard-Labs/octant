import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts/thread-id";
import type { ThreadFollowUp } from "@octant/contracts/folderless-threads";
import type { AggregateVersion } from "@octant/contracts/events";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThreadFollowUpNotice } from "./ThreadFollowUpNotice";

const threadId = decodeThreadId("00000000-0000-4000-8000-000000000611");
const version = 9 as AggregateVersion;
const openFollowUp: ThreadFollowUp = {
  threadId,
  state: "open",
  origin: "manual",
  reason: "Review the draft before delivery",
  triggerSequence: 8,
  acknowledgedThroughSequence: 0,
  createdAt: "2026-07-20T09:00:00.000Z" as ThreadFollowUp["createdAt"],
};

describe("ThreadFollowUpNotice", () => {
  it("says what an open follow-up is for, without an action the caller does not give", () => {
    render(<ThreadFollowUpNotice followUp={openFollowUp} version={version} />);

    expect(screen.getByRole("status", { name: "Follow-up required" })).toHaveTextContent(
      "Follow-up required: Review the draft before delivery",
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("draws nothing without an open follow-up", () => {
    const { container, rerender } = render(<ThreadFollowUpNotice version={version} />);
    expect(container).toBeEmptyDOMElement();

    rerender(
      <ThreadFollowUpNotice followUp={{ ...openFollowUp, state: "completed" }} version={version} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("completes the follow-up with the authoritative aggregate version", async () => {
    const onComplete = vi.fn();
    render(
      <ThreadFollowUpNotice followUp={openFollowUp} onComplete={onComplete} version={version} />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Complete follow-up" }));
    expect(onComplete).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.text.completeFollowUp,
      threadId,
      expectedVersion: 9,
      acknowledgedThroughSequence: 8,
    });
  });
});
