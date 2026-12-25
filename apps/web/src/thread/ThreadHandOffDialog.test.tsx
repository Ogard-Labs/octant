import type { ThreadHandOffClient } from "@octant/client-runtime/thread-hand-off-client";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThreadHandOffDialog } from "./ThreadHandOffDialog";

describe("ThreadHandOffDialog", () => {
  it("tells a conversation outside a Project so before anything is written", async () => {
    const handOffThread = vi.fn<ThreadHandOffClient["handOffThread"]>();
    render(
      <ThreadHandOffDialog
        client={{ handOffThread }}
        inProject={false}
        mode="chat"
        threadId="thread-1"
        onCancel={vi.fn()}
        onHandedOff={vi.fn()}
      />,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Write a hand-off for this conversation?",
    });
    expect(dialog).toHaveTextContent("Move the conversation into a Project first.");
    expect(within(dialog).getByRole("button", { name: "Write hand-off" })).toBeDisabled();
    expect(handOffThread).not.toHaveBeenCalled();
  });

  it("offers Move to Project… in place of the hand-off where the window can move the thread", async () => {
    const user = userEvent.setup();
    const onMoveToProject = vi.fn();
    render(
      <ThreadHandOffDialog
        client={{ handOffThread: vi.fn<ThreadHandOffClient["handOffThread"]>() }}
        inProject={false}
        mode="chat"
        threadId="thread-1"
        onCancel={vi.fn()}
        onHandedOff={vi.fn()}
        onMoveToProject={onMoveToProject}
      />,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Write a hand-off for this conversation?",
    });
    expect(within(dialog).queryByRole("button", { name: "Write hand-off" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Move to Project…" }));
    expect(onMoveToProject).toHaveBeenCalledOnce();
  });
});
