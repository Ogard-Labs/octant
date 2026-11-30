import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueSnapshot,
} from "@octant/contracts";
import { ThreadMessageQueue } from "./ThreadMessageQueue";
import { useThreadMessageQueue } from "./useThreadMessageQueue";
import { queueTestHost } from "./queueTestHost.test-fixture";

const threadId = "11111111-1111-4111-8111-111111111111";
describe("compact message queue controls", () => {
  it("keeps messages collapsed, then exposes keyboard-operable edits, ordering, removal and pause", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    for (const [index, prompt] of ["First", "Second"].entries())
      host.apply(
        decodeThreadMessageQueueCommand({
          kind: "enqueue",
          scope: { mode: "chat", threadId },
          requestId: crypto.randomUUID(),
          messageId: crypto.randomUUID(),
          expectedVersion: index,
          payload: { mode: "chat", prompt },
        }),
      );
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "chat", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    const toggle = await screen.findByRole("button", { name: "2 queued" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("First")).not.toBeVisible();
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("First")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Move queued message 2 up" }));
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    await user.click(screen.getByRole("button", { name: "Edit queued message 1" }));
    const editor = screen.getByRole("textbox", { name: "Edit queued message 1" });
    await user.clear(editor);
    await user.type(editor, "Changed");
    await user.click(screen.getByRole("button", { name: "Save message" }));
    expect(await screen.findByText("Changed")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove queued message 2" }));
    expect(await screen.findByRole("button", { name: "1 queued" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Pause queue" }));
    expect(await screen.findByRole("button", { name: "Resume queue" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Resume queue" }));
    expect(await screen.findByRole("button", { name: "Pause queue" })).toBeVisible();
    expect(host.execute.mock.calls.map(([command]) => command.kind)).toEqual([
      "reorder",
      "edit",
      "remove",
      "pause",
      "resume",
    ]);
    // The person typed the new text into the editor, so the edit claims it.
    expect(host.execute.mock.calls[1]?.[0]).toMatchObject({
      kind: "edit",
      prompt: "Changed",
      typedByPerson: true,
    });
  });

  it("steps back without repeating a lost connection the thread already reported", () => {
    const snapshot = decodeThreadMessageQueueSnapshot({
      scope: { mode: "chat", threadId },
      version: 1,
      paused: false,
      items: [
        {
          messageId: crypto.randomUUID(),
          status: "queued",
          revision: 0,
          createdAt: "2026-10-03T10:00:00.000Z",
          payload: { mode: "chat", prompt: "Waiting message" },
        },
      ],
    });
    const lost = {
      snapshot,
      available: false,
      busy: false,
      uncertain: false,
      message: undefined,
      enqueue: async () => "refused" as const,
      change: async () => "refused" as const,
      refresh: async () => {},
      retry: async () => {},
    };
    const { rerender } = render(<ThreadMessageQueue queue={lost} showUnavailable />);
    expect(screen.getByText(/message queue is unavailable/i)).toBeVisible();
    expect(screen.getByRole("button", { name: "Check queue" })).toBeVisible();

    rerender(<ThreadMessageQueue connectionLost queue={lost} showUnavailable />);
    expect(screen.queryByText(/unavailable/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check queue" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause queue" })).toBeDisabled();
    expect(screen.getByRole("region", { name: "Message queue" })).toHaveAttribute(
      "data-connection",
      "lost",
    );

    rerender(
      <ThreadMessageQueue
        connectionLost
        queue={{ ...lost, snapshot: { ...snapshot, items: [] } }}
        showUnavailable
      />,
    );
    expect(screen.queryByRole("region", { name: "Message queue" })).not.toBeInTheDocument();
  });

  it("reorders queued messages without moving an accepted item", async () => {
    const host = queueTestHost();
    const user = userEvent.setup();
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const snapshot = decodeThreadMessageQueueSnapshot({
      scope: { mode: "chat", threadId },
      version: 3,
      paused: false,
      items: ids.map((messageId, index) => ({
        messageId,
        status: index === 0 ? "accepted" : "queued",
        revision: 0,
        createdAt: "2026-10-03T10:00:00.000Z",
        payload: { mode: "chat", prompt: `Message ${index}` },
      })),
    });
    host.publish(snapshot);
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "chat", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    await user.click(await screen.findByRole("button", { name: "2 queued · 1 active" }));
    expect(screen.getByRole("button", { name: "Edit queued message 1" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Move queued message 3 up" }));
    expect(host.execute.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ kind: "reorder", messageIds: [ids[0], ids[2], ids[1]] }),
    );
  });

  it("offers no edit, move or removal for a message the running turn is still taking", async () => {
    const host = queueTestHost();
    const user = userEvent.setup();
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    host.publish(
      decodeThreadMessageQueueSnapshot({
        scope: { mode: "work", threadId },
        version: 3,
        paused: false,
        items: ids.map((messageId, index) => ({
          messageId,
          status: "queued",
          revision: 0,
          createdAt: "2026-10-03T10:00:00.000Z",
          payload: { mode: "work", prompt: `Message ${index}` },
          ...(index === 0 ? { steering: true } : {}),
        })),
      }),
    );
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "work", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    await user.click(await screen.findByRole("button", { name: /3 queued/ }));
    expect(screen.getByText("Sending into the running turn")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit queued message 1" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove queued message 1" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move queued message 1 down" })).toBeDisabled();
    // The next message cannot be moved ahead of it, only behind the others.
    expect(screen.getByRole("button", { name: "Move queued message 2 up" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Move queued message 3 up" }));
    expect(host.execute.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ kind: "reorder", messageIds: [ids[0], ids[2], ids[1]] }),
    );
  });

  it("keeps unsaved text without overwriting a concurrent edit", async () => {
    const host = queueTestHost();
    const user = userEvent.setup();
    const initial = decodeThreadMessageQueueCommand({
      kind: "enqueue",
      scope: { mode: "chat", threadId },
      requestId: crypto.randomUUID(),
      messageId: crypto.randomUUID(),
      expectedVersion: 0,
      payload: { mode: "chat", prompt: "Original" },
    });
    if (initial.kind !== "enqueue") throw new Error("Expected enqueue");
    host.apply(initial);
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "chat", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    await user.click(await screen.findByRole("button", { name: "1 queued" }));
    await user.click(screen.getByRole("button", { name: "Edit queued message 1" }));
    await user.type(screen.getByRole("textbox", { name: "Edit queued message 1" }), " locally");
    host.apply(
      decodeThreadMessageQueueCommand({
        kind: "edit",
        scope: initial.scope,
        expectedVersion: 1,
        requestId: crypto.randomUUID(),
        messageId: initial.messageId,
        prompt: "Changed elsewhere",
      }),
    );
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(await screen.findByText(/queue changed while you were editing/)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Edit queued message 1" })).toHaveValue(
      "Original locally",
    );
    expect(screen.getByRole("button", { name: "Save message" })).toBeDisabled();
    expect(host.execute).not.toHaveBeenCalled();
  });

  it("shows Follow-up paused and one Resume control on a held queue without opening the disclosure", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    host.apply(
      decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope: { mode: "chat", threadId },
        requestId: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
        expectedVersion: 0,
        payload: { mode: "chat", prompt: "Waiting" },
      }),
    );
    host.apply(
      decodeThreadMessageQueueCommand({
        kind: "pause",
        scope: { mode: "chat", threadId },
        requestId: crypto.randomUUID(),
        expectedVersion: 1,
      }),
    );
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "chat", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    expect(await screen.findByText("Follow-up paused")).toBeVisible();
    const toggle = screen.getByRole("button", { name: /queued/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Waiting")).not.toBeVisible();
    // One control answers the held queue; a chip with its own Resume once
    // stood above a second "Resume queue" button.
    expect(screen.getAllByRole("button", { name: /resume/i })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Resume queue" }));
    expect(host.execute.mock.calls.map(([command]) => command.kind)).toEqual(["resume"]);
    await waitFor(() => expect(screen.queryByText("Follow-up paused")).not.toBeInTheDocument());
  });

  it("keeps the hold sentence in the disclosure after Stop", async () => {
    const host = queueTestHost();
    const snapshot = decodeThreadMessageQueueSnapshot({
      scope: { mode: "chat", threadId },
      version: 2,
      paused: false,
      holdReason: "cancelled",
      items: [
        {
          messageId: crypto.randomUUID(),
          status: "queued",
          revision: 0,
          createdAt: "2026-10-03T10:00:00.000Z",
          payload: { mode: "chat", prompt: "Waiting" },
        },
      ],
    });
    host.publish(snapshot);
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "chat", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    expect(await screen.findByText("Follow-up paused")).toBeVisible();
    expect(screen.getByText(/The last turn was stopped/)).toBeVisible();
    expect(screen.getByRole("button", { name: /queued/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("renders nothing for an empty unheld queue", () => {
    const snapshot = decodeThreadMessageQueueSnapshot({
      scope: { mode: "chat", threadId },
      version: 1,
      paused: false,
      items: [],
    });
    render(
      <ThreadMessageQueue
        queue={{
          snapshot,
          available: true,
          busy: false,
          uncertain: false,
          message: undefined,
          enqueue: async () => "accepted" as const,
          change: async () => "accepted" as const,
          refresh: async () => {},
          retry: async () => {},
        }}
      />,
    );
    expect(screen.queryByRole("region", { name: "Message queue" })).not.toBeInTheDocument();
    expect(screen.queryByText("Follow-up paused")).not.toBeInTheDocument();
  });

  it("keeps a restart hold visible while the messages are collapsed", async () => {
    const host = queueTestHost();
    host.read.mockImplementation(async (scope) => ({
      ...host.snapshot(scope),
      holdReason: "host-restart",
    }));
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "code", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    expect(await screen.findByText(/Octant restarted/)).toBeVisible();
    expect(screen.getByRole("button", { name: "0 queued" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
  it("Send now on a waiting Work message asks the host to send it into the running turn", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    const messageId = crypto.randomUUID();
    host.apply(
      decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope: { mode: "work", threadId },
        requestId: crypto.randomUUID(),
        messageId,
        expectedVersion: 0,
        payload: { mode: "work", prompt: "Also check the docs" },
        timing: "next-turn",
      }),
    );
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "work", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    await user.click(await screen.findByRole("button", { name: "1 queued" }));
    expect(screen.getByText("Waits for the next turn")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Send queued message 1 now" }));
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    expect(host.execute.mock.calls[0]?.[0]).toMatchObject({ kind: "send-now", messageId });
    await waitFor(() => expect(screen.queryByText("Waits for the next turn")).toBeNull());
  });

  it("offers no Send now in Chat, which never steers", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    host.apply(
      decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope: { mode: "chat", threadId },
        requestId: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
        expectedVersion: 0,
        payload: { mode: "chat", prompt: "Later" },
      }),
    );
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "chat", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    await user.click(await screen.findByRole("button", { name: "1 queued" }));
    expect(screen.queryByRole("button", { name: "Send queued message 1 now" })).toBeNull();
  });
});
