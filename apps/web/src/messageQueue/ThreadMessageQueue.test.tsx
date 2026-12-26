import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueSnapshot,
} from "@octant/contracts";
import { agentThreadMessageText } from "../agents/agentThreadMessage.test-support";
import { ThreadMessageQueue } from "./ThreadMessageQueue";
import { useQueueComposerKeys } from "./useQueueComposerKeys";
import { useThreadMessageQueue } from "./useThreadMessageQueue";
import { CardFootProvider } from "../composer/cardFoot";
import { queueTestHost } from "./queueTestHost.test-fixture";

const threadId = "11111111-1111-4111-8111-111111111111";

/** Opens the pill above the composer, where every waiting message stands in full. */
async function openQueue(): Promise<void> {
  await userEvent.click(await screen.findByRole("button", { name: "Show queued messages" }));
}

describe("message queue controls", () => {
  it.each(["answer", "dismiss"])(
    "shows an optional question above an empty queue and can %s it",
    async (action) => {
      const user = userEvent.setup();
      const host = queueTestHost();
      const questionId = crypto.randomUUID();
      host.publish(
        decodeThreadMessageQueueSnapshot({
          scope: { mode: "chat", threadId },
          version: 0,
          items: [],
          paused: false,
          question: {
            id: questionId,
            questions: [
              { prompt: "Which day?", options: ["Tuesday", "Friday"] },
              { prompt: "What time?", options: [] },
            ],
          },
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
      expect(await screen.findByText("Which day?")).toBeVisible();
      expect(host.execute).not.toHaveBeenCalled();
      if (action === "dismiss") {
        await user.click(screen.getByRole("button", { name: "Dismiss" }));
        await waitFor(() =>
          expect(host.execute).toHaveBeenCalledWith(
            expect.objectContaining({ kind: "dismiss-question", questionId }),
          ),
        );
      } else {
        await user.click(screen.getByRole("radio", { name: /Tuesday/ }));
        await user.click(screen.getByRole("button", { name: "Next" }));
        expect(host.execute).not.toHaveBeenCalled();
        await user.click(screen.getByRole("radio", { name: /Type your own answer/ }));
        await user.type(screen.getByLabelText("Your answer"), "Noon");
        await user.click(screen.getByRole("button", { name: "Submit" }));
        await waitFor(() =>
          expect(host.execute).toHaveBeenCalledWith(
            expect.objectContaining({
              kind: "enqueue",
              questionId,
              payload: { mode: "chat", prompt: "1. Tuesday\n2. Noon" },
            }),
          ),
        );
      }
      expect(host.execute).toHaveBeenCalledOnce();
      await waitFor(() =>
        expect(screen.queryByRole("region", { name: "Provider question" })).not.toBeInTheDocument(),
      );
    },
  );

  it("says which thread a waiting message came from, without the host's words around it", async () => {
    const host = queueTestHost();
    host.apply(
      decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope: { mode: "chat", threadId },
        requestId: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
        expectedVersion: 0,
        payload: { mode: "chat", prompt: agentThreadMessageText("Stop after the commit.") },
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
    // The pill counts it; the message is the line it is in the transcript, and
    // says the thread's own words.
    expect(await screen.findByRole("status")).toHaveTextContent("1 message in queue");
    await openQueue();
    expect(await screen.findByText("Stop after the commit.")).toBeVisible();
    expect(document.body).not.toHaveTextContent("grants no authority");
  });

  it("is one pill above the composer, and holds every message with its edits, ordering, removal and pause", async () => {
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
    // Closed, the pill says how many wait.
    const pill = (await screen.findByRole("region", { name: "Message queue" })).querySelector(
      ".thread-pill.composer-notice",
    );
    expect(pill).toHaveTextContent("2 queued");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    screen.getByRole("button", { name: "Show queued messages" }).focus();
    await user.keyboard("{Enter}");
    screen.getByRole("button", { name: "Move queued message 2 up" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    await user.click(screen.getByRole("button", { name: "Edit queued message 1" }));
    const editor = screen.getByRole("textbox", { name: "Edit queued message 1" });
    // The keyboard is in the field, and Escape leaves the edit, not the messages.
    expect(editor).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Edit queued message 1" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit queued message 1" }));
    await user.clear(screen.getByRole("textbox", { name: "Edit queued message 1" }));
    await user.type(screen.getByRole("textbox", { name: "Edit queued message 1" }), "Changed");
    await user.click(screen.getByRole("button", { name: "Save message" }));
    expect(await screen.findByText("Changed", { selector: "li *" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Pause queue" }));
    // A paused queue says so, on the pill and above its messages, and has one Resume.
    await waitFor(() => expect(pill).toHaveTextContent("2 messages held Paused"));
    expect(screen.getByText(/The queue is paused/, { selector: "p" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Pause queue" })).not.toBeInTheDocument();
    // Resume stands on the pill, outside the popover, so its press closes that.
    await user.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(pill).toHaveTextContent("2 queued"));
    await openQueue();
    expect(await screen.findByRole("button", { name: "Pause queue" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove queued message 2" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    // One waiting message still has a count, but no order to change.
    expect(screen.getByRole("status")).toHaveTextContent("1 message in queue");
    expect(screen.queryByRole("button", { name: /^Move queued message/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause queue" })).not.toBeInTheDocument();
    expect(host.execute.mock.calls.map(([command]) => command.kind)).toEqual([
      "reorder",
      "edit",
      "pause",
      "resume",
      "remove",
    ]);
    // The person typed the new text into the editor, so the edit claims it.
    expect(host.execute.mock.calls[1]?.[0]).toMatchObject({
      kind: "edit",
      prompt: "Changed",
      typedByPerson: true,
    });
  });

  it("opens the messages from the whole pill, and says when a press puts them away", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    host.apply(
      decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope: { mode: "chat", threadId },
        requestId: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
        expectedVersion: 0,
        payload: { mode: "chat", prompt: "First" },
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
    const pill = await screen.findByRole("button", { name: "Show queued messages" });
    expect(pill).toHaveTextContent("1 queued");
    await user.click(pill);
    expect(pill).toHaveAccessibleName("Hide queued messages");
    expect(screen.getByRole("listitem", { name: "Queued message 1" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(pill).toHaveAccessibleName("Show queued messages");
  });

  it("steps back without repeating a lost connection the thread already reported", async () => {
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
    expect(screen.getByRole("status")).toHaveTextContent(/message queue is unavailable/i);
    expect(screen.getByRole("button", { name: "Check queue" })).toBeVisible();

    rerender(<ThreadMessageQueue connectionLost queue={lost} showUnavailable />);
    expect(screen.queryByText(/unavailable/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check queue" })).not.toBeInTheDocument();
    await openQueue();
    expect(screen.getByRole("button", { name: "Remove queued message 1" })).toBeDisabled();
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
    await openQueue();
    expect(await screen.findByText("Accepted on this computer")).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit queued message 1" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Move queued message 3 up" }));
    expect(host.execute.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ kind: "reorder", messageIds: [ids[0], ids[2], ids[1]] }),
    );
  });

  it("names who a waiting message is from and shows their words, not the frame round them", async () => {
    const host = queueTestHost();
    const item = {
      status: "queued",
      revision: 0,
      createdAt: "2026-10-03T10:00:00.000Z",
      payload: { mode: "work", prompt: "Message from another agent:\n\nCheck the notes." },
    };
    host.publish(
      decodeThreadMessageQueueSnapshot({
        scope: { mode: "work", threadId },
        version: 2,
        paused: false,
        items: [
          {
            ...item,
            messageId: crypto.randomUUID(),
            sender: { kind: "outside-agent", name: "Release bot", text: "Check the notes." },
          },
          { ...item, messageId: crypto.randomUUID() },
        ],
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
    await openQueue();
    // The one line a message from somebody else is everywhere in the app.
    const [received, typed] = await screen.findAllByRole("listitem");
    expect(
      await within(received!).findByRole("button", { name: /^Message from Release bot · outside/ }),
    ).toHaveTextContent("Check the notes.");
    expect(received).not.toHaveTextContent("Message from another agent:");
    // The person can type the same frame; what they typed is shown as they typed it.
    expect(within(typed!).getByText(/^Message from another agent:/)).toBeVisible();
    expect(typed!.querySelector(".sender-line")).toBeNull();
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
    await openQueue();
    expect(await screen.findByText("Sending into the running turn")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send queued message 1 now" })).toBeNull();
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
    await openQueue();
    await user.click(await screen.findByRole("button", { name: "Edit queued message 1" }));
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

  it("saves an edit when only another queued message changed meanwhile", async () => {
    const host = queueTestHost();
    const user = userEvent.setup();
    const first = decodeThreadMessageQueueCommand({
      kind: "enqueue",
      scope: { mode: "chat", threadId },
      requestId: crypto.randomUUID(),
      messageId: crypto.randomUUID(),
      expectedVersion: 0,
      payload: { mode: "chat", prompt: "First" },
    });
    if (first.kind !== "enqueue") throw new Error("Expected enqueue");
    host.apply(first);
    function Harness() {
      return (
        <ThreadMessageQueue
          queue={useThreadMessageQueue({ mode: "chat", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    await openQueue();
    await user.click(await screen.findByRole("button", { name: "Edit queued message 1" }));
    await user.type(screen.getByRole("textbox", { name: "Edit queued message 1" }), " updated");
    host.apply(
      decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope: first.scope,
        expectedVersion: 1,
        requestId: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
        payload: { mode: "chat", prompt: "Second" },
      }),
    );
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.queryByText(/queue changed while you were editing/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save message" }));
    expect(host.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "edit",
        messageId: first.messageId,
        prompt: "First updated",
        expectedVersion: 2,
      }),
    );
  });

  it("says why a held queue waits and resumes it from its one control", async () => {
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
    expect(await screen.findByRole("status")).toHaveTextContent(/The queue is paused/);
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(host.execute.mock.calls.map(([command]) => command.kind)).toEqual(["resume"]);
    await waitFor(() => expect(screen.queryByText(/The queue is paused/)).not.toBeInTheDocument());
  });

  it("says a message waits after a stop, offers one Resume and never calls the stop a failure", async () => {
    const host = queueTestHost();
    const snapshot = decodeThreadMessageQueueSnapshot({
      scope: { mode: "chat", threadId },
      version: 2,
      paused: false,
      holdReason: "failed",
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
          stopped
          queue={useThreadMessageQueue({ mode: "chat", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "1 message in queue Nothing is sent until you resume.",
    );
    expect(screen.queryByText(/failed/)).not.toBeInTheDocument();
    // The pill itself says why the message stands still, in one quiet word.
    expect(screen.getByText("1 queued").parentElement).toHaveTextContent("1 queued Stopped");
    expect(document.querySelector(".thread-message-queue__pill")).toHaveAttribute(
      "data-tone",
      "info",
    );
    expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
    await openQueue();
    expect(screen.getByText("Waiting")).toBeVisible();
  });

  it("explains a stopped queue and offers recovery before its messages without repeating blocked actions", async () => {
    const host = queueTestHost();
    host.publish(
      decodeThreadMessageQueueSnapshot({
        scope: { mode: "code", threadId },
        version: 2,
        paused: false,
        holdReason: "binding-changed",
        items: ["First", "Second"].map((prompt) => ({
          messageId: crypto.randomUUID(),
          status: "queued",
          revision: 0,
          createdAt: "2026-10-03T10:00:00.000Z",
          payload: { mode: "code", prompt },
        })),
      }),
    );
    function Harness() {
      return (
        <ThreadMessageQueue
          interrupted
          queue={useThreadMessageQueue({ mode: "code", threadId, client: host })}
        />
      );
    }
    render(<Harness />);
    const reason = await screen.findByRole("status");
    expect(reason).toHaveTextContent(
      /^2 messages held.*Interrupted.*Settings changed since these were written\. Change them back and choose Resume, or remove/i,
    );
    const resume = screen.getByRole("button", { name: "Resume" });
    expect(reason.compareDocumentPosition(resume) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The line can cut the reason, so the popover leads with the whole of it.
    await openQueue();
    const list = screen.getByRole("list");
    const whole = screen.getAllByText(/Settings changed since these were written/).at(-1)!;
    expect(whole.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Send queued message/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Move queued message 2 up" })).toBeEnabled();
    const second = within(screen.getByRole("listitem", { name: "Queued message 2" }));
    expect(second.getByRole("button", { name: "Edit queued message 2" })).toBeEnabled();
    expect(second.getByRole("button", { name: "Remove queued message 2" })).toBeEnabled();
  });

  it("keeps removal available before resuming a hold for unreadable content", async () => {
    const host = queueTestHost();
    host.publish(
      decodeThreadMessageQueueSnapshot({
        scope: { mode: "work", threadId },
        version: 1,
        paused: false,
        holdReason: "content-unavailable",
        items: [
          {
            messageId: crypto.randomUUID(),
            status: "queued",
            revision: 0,
            createdAt: "2026-10-03T10:00:00.000Z",
          },
        ],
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
    expect(await screen.findByRole("status")).toHaveTextContent(/A queued message cannot be read/);
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    await openQueue();
    await userEvent.click(screen.getByRole("button", { name: "Remove queued message 1" }));
    expect(await screen.findByRole("button", { name: "Resume" })).toBeEnabled();
    expect(screen.queryByText(/Remove it and write it again/)).toBeNull();
  });

  it("checks an unconfirmed delivery before offering to resume", async () => {
    const host = queueTestHost();
    host.publish(
      decodeThreadMessageQueueSnapshot({
        scope: { mode: "work", threadId },
        version: 1,
        paused: false,
        holdReason: "delivery-unknown",
        items: [
          {
            messageId: crypto.randomUUID(),
            status: "dispatching",
            revision: 0,
            createdAt: "2026-10-03T10:00:00.000Z",
            payload: { mode: "work", prompt: "Waiting" },
          },
        ],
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
    expect(await screen.findByRole("status")).toHaveTextContent(/It will not be sent twice/);
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    host.read.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Check queue" }));
    expect(host.read).toHaveBeenCalled();
    expect(host.execute).not.toHaveBeenCalled();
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
  });

  it("keeps a restart hold visible when no message waits", async () => {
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
    expect(await screen.findByRole("status")).toHaveTextContent(/Octant restarted/);
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeVisible();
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
    await openQueue();
    expect(await screen.findByText("Waits for the next turn")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Send queued message 1 now" }));
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    expect(host.execute.mock.calls[0]?.[0]).toMatchObject({ kind: "send-now", messageId });
    await waitFor(() => expect(screen.queryByText("Waits for the next turn")).toBeNull());
  });

  it("offers Send now in Chat when the queue is free", async () => {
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
    await openQueue();
    expect(await screen.findByRole("button", { name: "Edit queued message 1" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Send queued message 1 now" })).toBeVisible();
  });

  it("folds in the card that asks behind one 28px disclosure whose list keeps a height of its own", async () => {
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
    const slots = { note: document.createElement("div"), queue: document.createElement("div") };
    document.body.append(slots.queue);
    onTestFinished(() => slots.queue.remove());
    function Harness() {
      return (
        <CardFootProvider value={slots}>
          <ThreadMessageQueue
            foldUnderCard
            queue={useThreadMessageQueue({ mode: "chat", threadId, client: host })}
          />
        </CardFootProvider>
      );
    }
    render(<Harness />);
    const show = await screen.findByRole("button", { name: "Show queued messages" });
    expect(show).toHaveAttribute("aria-expanded", "false");
    expect(show).toHaveTextContent("Show");
    // The answers' height, not the 24px of a caption, with the chevron that turns.
    expect(show.className).toContain("h-(--octant-button-h,round(2rem,2px))");
    expect(show.querySelector("svg")?.getAttribute("class")).toContain(
      "[[aria-expanded=true]>&]:rotate-90",
    );
    expect(screen.getByText("First")).not.toBeVisible();
    expect(screen.getByText("2 messages in queue")).toBeVisible();
    // Pause queue shares the line, so it shares the height.
    expect(screen.getByRole("button", { name: "Pause queue" }).className).toContain(
      "h-(--octant-button-h,round(2rem,2px))",
    );

    await user.click(show);
    const hide = screen.getByRole("button", { name: "Hide queued messages" });
    expect(hide).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("First")).toBeVisible();
    // Every waiting message's Send now is reached from the keyboard.
    hide.focus();
    const reached: string[] = [];
    for (let step = 0; step < 12; step += 1) {
      await user.tab();
      const name = document.activeElement?.getAttribute("aria-label");
      if (name != null) reached.push(name);
    }
    expect(reached).toEqual(
      expect.arrayContaining(["Send queued message 1 now", "Send queued message 2 now"]),
    );

    // In the card the open list scrolls inside a few messages' height and
    // fades at the edge it scrolls past, instead of growing the card.
    const css = readFileSync(
      resolve(process.cwd(), "src/messageQueue/thread-message-queue.css"),
      "utf8",
    );
    const rule = /\.ask-card__tail \.thread-message-queue ol \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("max-height: max(5rem, min(17rem, 60vh - 23rem));");
    expect(rule).toContain("mask-image: linear-gradient(");
    expect(rule).toContain("animation-timeline: scroll(self block), scroll(self block);");
    // Without scroll timelines the 0s fade would rest on its end frame and
    // mask the top at rest, so there the list scrolls with no fade.
    const guard = css.split("@supports not (animation-timeline: scroll())")[1] ?? "";
    expect(guard).toMatch(
      /^\s*\{\s*\.ask-card__tail \.thread-message-queue ol \{\s*mask-image: none;/,
    );
  });

  it("Alt+Up with the caret at the start of the prompt edits the last queued message", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    for (const [index, prompt] of ["First", "Second"].entries())
      host.apply(
        decodeThreadMessageQueueCommand({
          kind: "enqueue",
          scope: { mode: "work", threadId },
          requestId: crypto.randomUUID(),
          messageId: crypto.randomUUID(),
          expectedVersion: index,
          payload: { mode: "work", prompt },
        }),
      );
    function Harness() {
      const queue = useThreadMessageQueue({ mode: "work", threadId, client: host });
      const keys = useQueueComposerKeys(queue);
      return (
        <>
          <textarea
            aria-label="Follow-up message"
            defaultValue="Draft"
            onKeyDown={(event) => void keys.takeKey(event, false)}
          />
          <ThreadMessageQueue queue={queue} onRegisterEditLast={keys.registerEditLast} />
        </>
      );
    }
    render(<Harness />);
    await screen.findByText("2 messages in queue");
    const composer = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Follow-up message",
    });

    // With the caret inside the draft, Alt+Up keeps moving the caret.
    await user.click(composer);
    composer.setSelectionRange(3, 3);
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(screen.queryByRole("textbox", { name: /^Edit queued message/ })).toBeNull();

    composer.setSelectionRange(0, 0);
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    const editor = await screen.findByRole("textbox", { name: "Edit queued message 2" });
    expect(editor).toHaveValue("Second");
    expect(screen.queryByRole("textbox", { name: "Edit queued message 1" })).toBeNull();
    // The keyboard follows into the editor.
    expect(editor).toHaveFocus();
  });
});
