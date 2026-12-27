import type { MovedThreadReference } from "@octant/contracts";
import type { ThreadMoveRequestClient } from "@octant/client-runtime/thread-move-request-client";
import {
  decodeThreadMoveRequestsRead,
  type ThreadMoveRequestCommand,
  type ThreadMoveRequestsRead,
} from "@octant/contracts/thread-move-requests";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThreadMoveRequestCards } from "./ThreadMoveRequestCards";
import { movePromptFixture } from "./movePrompt.test-fixture";

const THREAD: MovedThreadReference = {
  mode: "work",
  threadId: "77777777-7777-4777-8777-777777777777",
};
const OFFICE = "11111111-1111-4111-8111-111111111111";

function fakeClient(initial: unknown) {
  let read: ThreadMoveRequestsRead = decodeThreadMoveRequestsRead(initial);
  const answered: ThreadMoveRequestCommand[] = [];
  const client: ThreadMoveRequestClient = {
    read: async () => read,
    answer: async (command) => {
      answered.push(command);
      read = decodeThreadMoveRequestsRead({ status: "read" });
      return { status: "answered" };
    },
  };
  return { client, answered };
}

describe("a thread's computer-link card", () => {
  it("takes the suggested computer to review only after the person asks", async () => {
    const { client, answered } = fakeClient({
      status: "read",
      move: {
        requestId: crypto.randomUUID(),
        name: "Studio",
        destination: OFFICE,
        reason: "Restarting the laptop.",
        suggestContinuation: true,
      },
    });
    const move = movePromptFixture(THREAD.threadId);
    render(
      <ThreadMoveRequestCards
        client={client}
        thread={THREAD}
        serverUrl=""
        onReviewMove={move.open}
      />,
      { wrapper: move.Scope },
    );
    expect(await screen.findByText("Move this thread to Studio and continue?")).toBeVisible();
    expect(move.run).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Review move" }));
    expect(move.open).toHaveBeenCalledOnce();
    expect(move.run).toHaveBeenCalledExactlyOnceWith({
      kind: "prompt",
      prompt: { target: { memberId: OFFICE }, continuing: true },
    });
    expect(answered).toEqual([]);
  });
  it("opens review without confirming a proposal and can keep the thread here", async () => {
    const requestId = crypto.randomUUID();
    const { client, answered } = fakeClient({
      status: "read",
      move: { requestId, name: "Studio", reason: "Run the build there." },
    });
    const review = vi.fn();
    render(
      <ThreadMoveRequestCards client={client} thread={THREAD} serverUrl="" onReviewMove={review} />,
    );
    expect(await screen.findByText("Move this thread to Studio?")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Review move" }));
    expect(review).toHaveBeenCalledOnce();
    expect(answered).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Keep here" }));
    expect(answered).toEqual([{ kind: "dismiss-move", requestId, thread: THREAD }]);
    expect(screen.queryByText("Move this thread to Studio?")).toBeNull();
  });
  it("asks the person to link a computer in Settings, then to say which computer they linked, or to decline", async () => {
    const link = {
      requestId: "88888888-8888-4888-8888-888888888888",
      name: "the build box",
      reason: "Its tests need Linux.",
      address: "100.64.0.9",
      level: "auto",
      joined: [],
      requestedAt: "2026-12-09T10:00:00.000Z",
    };
    const waiting = fakeClient({ status: "read", link });
    const { unmount } = render(
      <ThreadMoveRequestCards client={waiting.client} serverUrl="" thread={THREAD} />,
    );
    expect(await screen.findByText("The agent asks you to link the build box.")).toBeTruthy();
    expect(screen.getByText("Its tests need Linux.")).toBeTruthy();
    expect(
      screen.getByText(
        "In Settings › Computers & devices, pair the computer and review its link. Then confirm which computer you linked. The agent says it is at 100.64.0.9. It suggests Auto.",
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(waiting.answered).toEqual([
      { kind: "link-answer", thread: THREAD, requestId: link.requestId, answer: "declined" },
    ]);
    unmount();

    const joined = fakeClient({
      status: "read",
      link: { ...link, joined: [{ memberId: OFFICE, name: "Build box" }] },
    });
    render(<ThreadMoveRequestCards client={joined.client} serverUrl="" thread={THREAD} />);
    await userEvent.click(await screen.findByRole("button", { name: "Linked Build box" }));
    expect(joined.answered).toEqual([
      {
        kind: "link-answer",
        thread: THREAD,
        requestId: link.requestId,
        answer: "linked",
        memberId: OFFICE,
      },
    ]);
  });

  it("lets the person pick any of the computers that joined, not only the first three", async () => {
    const fourth = "44444444-4444-4444-8444-444444444444";
    const requestId = "88888888-8888-4888-8888-888888888888";
    const { client, answered } = fakeClient({
      status: "read",
      link: {
        requestId,
        name: "the build box",
        reason: "Its tests need Linux.",
        requestedAt: "2026-12-09T10:00:00.000Z",
        joined: [
          { memberId: OFFICE, name: "Build box 1" },
          { memberId: "11111111-1111-4111-8111-111111111112", name: "Build box 2" },
          { memberId: "11111111-1111-4111-8111-111111111113", name: "Build box 3" },
          { memberId: fourth, name: "Build box 4" },
        ],
      },
    });
    render(<ThreadMoveRequestCards client={client} serverUrl="" thread={THREAD} />);
    await userEvent.click(await screen.findByRole("button", { name: "Linked Build box 4" }));
    expect(answered).toEqual([
      {
        kind: "link-answer",
        thread: THREAD,
        requestId,
        answer: "linked",
        memberId: fourth,
      },
    ]);
  });

  it("shows nothing when nothing waits", async () => {
    const { client } = fakeClient({ status: "read" });
    const { container } = render(
      <ThreadMoveRequestCards client={client} serverUrl="" thread={THREAD} />,
    );
    await waitFor(() => expect(container.childElementCount).toBe(0));
  });
});
