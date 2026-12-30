import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  decodeThreadMessageQueueScope,
  decodeAggregateVersion,
  decodeNativeHarnessSteeringTaken,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueResult,
  type NativeHarnessSessionView,
} from "@octant/contracts";
import { NativeHarnessClientFailure } from "@octant/client-runtime/native-harness-client";
import { CardFootProvider } from "../composer/cardFoot";
import { ThreadHarnessCards } from "./ThreadHarnessCards.test-support";

const threadId = "00000000-0000-4000-8000-000000000020";
const queued = {
  id: "00000000-0000-4000-8000-0000000000a1",
  text: "Prefer the smaller change",
  status: "queued",
  at: "2026-10-16T12:06:00.000Z",
};

function view(
  status:
    | "idle"
    | "running"
    | "paused-by-user"
    | "budget-limited"
    | "recovery-required"
    | "failed" = "running",
  steering: ReadonlyArray<unknown> = [],
  steerable = true,
): NativeHarnessSessionView {
  return {
    session: {
      id: "00000000-0000-4000-8000-000000000010",
      threadId,
      mode: "chat",
      leadSlotId: "default",
      lead: {
        hostId: "00000000-0000-4000-8000-0000000000aa",
        providerInstanceId: "00000000-0000-4000-8000-000000000001",
        modelId: "frontier-large",
      },
      status,
      turnsRun: 1,
      cutovers: 0,
      startedAt: "2026-10-16T12:00:00.000Z",
      updatedAt: "2026-10-16T12:05:00.000Z",
      version: 4,
    },
    routes: [],
    turns: [],
    reductions: [],
    interventions: [],
    activatedFollowUpIds: [],
    questions: [],
    steering,
    steerable,
  } as never;
}

/** The composer's pill slot with nothing to say, and nothing else beside it. */
const EMPTY_SLOT = '<div class="composer-notices" data-holds="nothing"></div>';

describe("ThreadHarnessSteering", () => {
  it("offers no note control while a runtime provider's session runs, since it never reads notes", async () => {
    const client = {
      session: vi.fn(async () => view("running", [], false)),
      steer: vi.fn(),
      takeSteering: vi.fn(async () => ({ taken: [] })),
    };
    render(<ThreadHarnessCards client={client as never} running threadId={threadId} />);
    await waitFor(() => expect(client.session).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Send note" })).toBeNull();
  });

  it("offers the note control while a native harness session runs", async () => {
    const client = {
      session: vi.fn(async () => view("running")),
      steer: vi.fn(),
      takeSteering: vi.fn(async () => ({ taken: [] })),
    };
    render(<ThreadHarnessCards client={client as never} running threadId={threadId} />);
    expect(await screen.findByRole("textbox", { name: "Note for the agent" })).toBeInTheDocument();
  });

  it("is one line in the pill's shape, whose button comes with the words and leaves the keyboard in the field", async () => {
    const user = userEvent.setup();
    let release: (value: null) => void = () => undefined;
    const steer = vi.fn(() => new Promise<null>((done) => (release = done)));
    const client = {
      takeSteering: vi.fn(async () => ({ taken: [] })),
      session: vi.fn(async () => view()),
      steer,
    };
    render(<ThreadHarnessCards client={client as never} running threadId={threadId} />);
    const input = await screen.findByRole("textbox", { name: "Note for the agent" });
    const pill = input.closest<HTMLElement>(".thread-pill.composer-notice");
    expect(pill).toBe(screen.getByRole("form", { name: "Steer the running turn" }));
    // The pill is the field's frame, so the input draws none.
    expect(input).not.toHaveClass("oct-field");
    const button = () => screen.queryByRole("button", { name: "Send note" });
    expect(button()).toBeNull();
    await user.type(input, "  ");
    expect(button()).toBeNull();
    await user.type(input, "Use the smaller change");
    expect(pill).toContainElement(button());
    await user.tab();
    expect(button()).toHaveFocus();
    await user.keyboard("{Enter}");
    // It stays while the note is on its way, held.
    await waitFor(() => expect(button()).toBeDisabled());
    release(null);
    await waitFor(() => expect(button()).toBeNull());
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveValue("");
    // Enter sends as the button does.
    await user.keyboard("And run the tests{Enter}");
    expect(steer).toHaveBeenCalledTimes(2);
    expect(steer).toHaveBeenLastCalledWith(
      threadId,
      expect.objectContaining({ kind: "queue", text: "And run the tests" }),
    );
    release(null);
    await waitFor(() => expect(button()).toBeNull());
    // A press with the pointer too, for the next note.
    await user.type(input, "Then stop");
    await user.click(screen.getByRole("button", { name: "Send note" }));
    expect(steer).toHaveBeenCalledTimes(3);
    expect(input).toHaveFocus();
  });

  it("keeps the framed field and its button, always there, as a row of the card that asks", async () => {
    const note = document.createElement("div");
    note.className = "ask-card__tail";
    document.body.append(note);
    onTestFinished(() => note.remove());
    const client = {
      takeSteering: vi.fn(async () => ({ taken: [] })),
      session: vi.fn(async () => view()),
      steer: vi.fn(),
    };
    render(
      <CardFootProvider value={{ note }}>
        <ThreadHarnessCards client={client as never} running threadId={threadId} />
      </CardFootProvider>,
    );
    const input = await within(note).findByRole("textbox", { name: "Note for the agent" });
    expect(input).toHaveClass("oct-field");
    expect(input.closest(".thread-pill")).toBeNull();
    expect(input.parentElement).toHaveClass("native-harness-panel__actions", { exact: true });
    expect(within(note).getByRole("button", { name: "Send note" })).toBeDisabled();
  });

  it("stands 8px over what follows, as wide as its words until the person writes, with its focus on the pill", () => {
    const css = readFileSync(resolve("src/harness/native-harness.css"), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    // 4px here and the composer's 4px gap, as the queue's pill.
    expect(css).toMatch(/\.thread-harness-steering \{[^}]*margin-bottom: var\(--oct-space-1\);/);
    expect(css).toMatch(
      /\.thread-harness-steering__pill:is\(:focus-within, :has\(input:not\(:placeholder-shown\)\)\) \{\s*width: var\(--oct-foot-width\);\s*\}/,
    );
    expect(css).toMatch(/__field > input \{[^}]*font: inherit;[^}]*field-sizing: content;/);
    expect(css).toMatch(
      /__pill:has\(input:focus\) \{\s*outline: 1px solid var\(--oct-focus-edge\);\s*outline-offset: -1px;/,
    );
    expect(css).toMatch(
      /@media \(forced-colors: active\) \{\s*\.thread-harness-steering__pill:has\(input:focus\) \{\s*outline: 2px solid Highlight;/,
    );
    // The composer's passing progress stood on the field: it goes above the pill.
    expect(css).toMatch(
      /\.composer:has\(> \.thread-harness-steering > \.thread-pill\) \.composer-progress \{\s*bottom: calc\(100% \+ 36px \+ var\(--oct-space-2\)\);/,
    );
    // Answered questions stay for the life of the thread: over them the line is
    // drawn, or a held Send would never say on screen why.
    const composer = readFileSync(resolve("src/styles/octant.css"), "utf8");
    expect(css).toMatch(/\.thread-harness-answers \{[^}]*margin-bottom: var\(--oct-space-3\);/);
    expect(composer).toContain(
      ".composer:has(> .composer-subagents, > .thread-harness-steering > :not(.thread-pill))",
    );
    // The field reaches into the pill's ends, and Send note stands over that.
    expect(css).toMatch(/__pill > button \{\s*position: relative;\s*\}/);
    // 34px inside the pill's line and 5px on each side: a finger's 44px.
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*\.thread-harness-steering__field::before \{\s*inset-block: -5px;/,
    );
  });

  it.each(["idle", "failed"] as const)(
    "hands unreached notes to the next-message control after a %s turn",
    async (status) => {
      const takeSteering = vi.fn(async () => ({ taken: [] }));
      const client = {
        session: vi.fn(async () => view(status, [queued])),
        steer: vi.fn(),
        takeSteering,
      };
      const queue = {
        read: vi.fn(async () => ({
          scope: decodeThreadMessageQueueScope({ mode: "chat", threadId }),
          version: decodeAggregateVersion(0),
          paused: false,
          items: [],
        })),
        execute: vi.fn(),
      };
      render(
        <ThreadHarnessCards
          client={client as never}
          queueClient={queue}
          running={false}
          threadId={threadId}
        />,
      );
      await waitFor(() => expect(takeSteering).toHaveBeenCalledWith(threadId));
    },
  );

  it("disables discard while the follow-up claim is in flight and retains an uncertain claim after refresh", async () => {
    let reject: (reason: Error) => void = () => undefined;
    let current = view("idle", [queued]);
    const client = {
      session: vi.fn(async () => current),
      steer: vi.fn(),
      takeSteering: vi.fn(
        () =>
          new Promise<{ taken: [] }>((_, fail) => {
            reject = fail;
          }),
      ),
    };
    const queue = {
      read: vi.fn(async () => ({
        scope: decodeThreadMessageQueueScope({ mode: "chat", threadId }),
        version: decodeAggregateVersion(0),
        paused: false,
        items: [],
      })),
      execute: vi.fn(),
    };
    render(
      <ThreadHarnessCards
        client={client as never}
        queueClient={queue}
        running={false}
        threadId={threadId}
      />,
    );
    await waitFor(() => expect(client.takeSteering).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Discard unsent notes" })).toBeDisabled();
    current = view("idle", []);
    reject(new Error("lost response"));
    await screen.findByText(/Another client may have them/);
    expect(
      screen.getByRole("list", { name: "Notes awaiting follow-up confirmation" }),
    ).toHaveTextContent(queued.text);
    expect(client.steer).not.toHaveBeenCalled();
  });

  it("queues the typed note once under its own id, even when the first send fails", async () => {
    const steer = vi
      .fn()
      .mockRejectedValueOnce(new NativeHarnessClientFailure("The steering queue is full.", 409))
      .mockResolvedValue(null);
    const client = {
      takeSteering: vi.fn(async () => ({ taken: [] })),
      session: vi.fn(async () => view()),
      steer,
    };
    render(<ThreadHarnessCards client={client as never} running threadId={threadId} />);
    const input = await screen.findByRole("textbox", { name: "Note for the agent" });
    await userEvent.type(input, "Use the smaller change");
    await userEvent.click(screen.getByRole("button", { name: "Send note" }));
    expect(await screen.findByText("The steering queue is full.")).toBeVisible();
    expect(input).toHaveValue("Use the smaller change");
    await userEvent.click(screen.getByRole("button", { name: "Send note" }));
    await waitFor(() => expect(steer).toHaveBeenCalledTimes(2));
    expect(steer.mock.calls[1]?.[1]).toEqual(steer.mock.calls[0]?.[1]);
    expect(steer.mock.calls[0]?.[1]).toMatchObject({
      kind: "queue",
      text: "Use the smaller change",
      noteId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    await waitFor(() => expect(input).toHaveValue(""));
  });

  it("keeps text typed while a note is being sent and queues it as the next note", async () => {
    let release: (value: null) => void = () => undefined;
    const steer = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          release = resolve;
        }),
    );
    const client = {
      takeSteering: vi.fn(async () => ({ taken: [] })),
      session: vi.fn(async () => view()),
      steer,
    };
    render(<ThreadHarnessCards client={client as never} running threadId={threadId} />);
    const input = await screen.findByRole("textbox", { name: "Note for the agent" });
    await userEvent.type(input, "First note");
    await userEvent.click(screen.getByRole("button", { name: "Send note" }));
    await waitFor(() => expect(steer).toHaveBeenCalledTimes(1));
    await userEvent.type(input, "Second");
    release(null);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send note" })).toBeEnabled());
    expect(input).toHaveValue("First noteSecond");
  });

  it("gives an edited draft a new note id after a send whose answer was lost", async () => {
    const steer = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValue(null);
    const client = {
      takeSteering: vi.fn(async () => ({ taken: [] })),
      session: vi.fn(async () => view()),
      steer,
    };
    render(<ThreadHarnessCards client={client as never} running threadId={threadId} />);
    const input = await screen.findByRole("textbox", { name: "Note for the agent" });
    await userEvent.type(input, "Use sqlite");
    await userEvent.click(screen.getByRole("button", { name: "Send note" }));
    expect(await screen.findByText("The note was not queued. Try again.")).toBeVisible();
    await userEvent.type(input, " instead");
    await userEvent.click(screen.getByRole("button", { name: "Send note" }));
    await waitFor(() => expect(steer).toHaveBeenCalledTimes(2));
    expect(steer.mock.calls[1]?.[1]).toMatchObject({ text: "Use sqlite instead" });
    expect(steer.mock.calls[1]?.[1].noteId).not.toEqual(steer.mock.calls[0]?.[1].noteId);
  });

  it.each(["paused-by-user", "budget-limited", "recovery-required"] as const)(
    "observes a %s session resuming elsewhere before forwarding its unreached notes",
    async (heldStatus) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        let current = view(heldStatus, [queued]);
        const client = {
          session: vi.fn(async () => current),
          steer: vi.fn(),
          takeSteering: vi.fn(async () => {
            current = view("idle", []);
            return { taken: [] };
          }),
        };
        const queue = {
          read: vi.fn(async () => ({
            scope: decodeThreadMessageQueueScope({ mode: "chat", threadId }),
            version: decodeAggregateVersion(0),
            paused: false,
            items: [],
          })),
          execute: vi.fn(),
        };
        render(
          <ThreadHarnessCards
            client={client as never}
            queueClient={queue}
            threadId={threadId}
            running={false}
            refreshIntervalMs={50}
          />,
        );
        await screen.findByText("not reached");
        await vi.advanceTimersByTimeAsync(100);
        expect(client.takeSteering).not.toHaveBeenCalled();
        // The independent session control resumes the host; no component prop changes.
        current = view("idle", [queued]);
        await vi.advanceTimersByTimeAsync(100);
        await waitFor(() => expect(client.takeSteering).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(screen.queryByText("not reached")).toBeNull());
        const reads = client.session.mock.calls.length;
        await vi.advanceTimersByTimeAsync(200);
        expect(client.session).toHaveBeenCalledTimes(reads);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("observes external resume for locally retained notes after the host queue is empty", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let current = view("idle", [queued]);
      const client = {
        session: vi.fn(async () => current),
        steer: vi.fn(),
        takeSteering: vi.fn(async () => {
          current = view("paused-by-user", []);
          return decodeNativeHarnessSteeringTaken({ taken: [queued] });
        }),
      };
      const snapshot = {
        scope: decodeThreadMessageQueueScope({ mode: "chat", threadId }),
        version: decodeAggregateVersion(0),
        paused: false,
        items: [],
      };
      const queue = {
        read: vi.fn(async () => snapshot),
        execute: vi.fn(
          async (command: ThreadMessageQueueCommand): Promise<ThreadMessageQueueResult> => ({
            status: "refused",
            reason: "queue-full",
            requestId: command.requestId,
          }),
        ),
      };
      render(
        <ThreadHarnessCards
          client={client as never}
          queueClient={queue}
          threadId={threadId}
          running={false}
          refreshIntervalMs={50}
        />,
      );
      const retry = await screen.findByRole("button", { name: "Retry next message" });
      await waitFor(() => expect(retry).toBeDisabled());
      expect(screen.getByText(queued.text)).toBeVisible();
      current = view("idle", []);
      await vi.advanceTimersByTimeAsync(100);
      await waitFor(() => expect(retry).toBeEnabled());
      queue.execute.mockImplementationOnce(async (command) => ({
        status: "applied",
        requestId: command.requestId,
        snapshot,
      }));
      await userEvent.click(retry);
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Retry next message" })).toBeNull(),
      );
      const reads = client.session.mock.calls.length;
      await vi.advanceTimersByTimeAsync(200);
      expect(client.session).toHaveBeenCalledTimes(reads);
      expect(client.takeSteering).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps reading while the session runs even when the thread list says the turn is parked", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let status: "running" | "idle" = "running";
      const client = {
        takeSteering: vi.fn(async () => ({ taken: [] })),
        session: vi.fn(async () => view(status)),
        steer: vi.fn(),
      };
      render(
        <ThreadHarnessCards
          client={client as never}
          refreshIntervalMs={50}
          running={false}
          threadId={threadId}
        />,
      );
      expect(await screen.findByRole("textbox", { name: "Note for the agent" })).toBeVisible();
      await vi.advanceTimersByTimeAsync(200);
      expect(client.session.mock.calls.length).toBeGreaterThan(1);
      status = "idle";
      await vi.advanceTimersByTimeAsync(200);
      await waitFor(() =>
        expect(screen.queryByRole("textbox", { name: "Note for the agent" })).toBeNull(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a queued note as queued and a delivered one as delivered while the turn runs", async () => {
    const delivered = {
      ...queued,
      id: "00000000-0000-4000-8000-0000000000a2",
      status: "delivered",
    };
    const client = {
      takeSteering: vi.fn(async () => ({ taken: [] })),
      session: vi.fn(async () => view("running", [queued, delivered])),
      steer: vi.fn(),
    };
    render(<ThreadHarnessCards client={client as never} running threadId={threadId} />);
    const list = await screen.findByRole("list", { name: "Notes for the running turn" });
    expect(within(list).getByText("queued")).toBeVisible();
    expect(within(list).getByText("delivered")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard unsent notes" })).toBeNull();
  });

  it("offers no note input between turns and lets the person drop notes the lead never reached", async () => {
    const steer = vi.fn(async () => null);
    const client = {
      takeSteering: vi.fn(async () => ({ taken: [] })),
      session: vi.fn(async () => view("idle", [queued])),
      steer,
    };
    render(<ThreadHarnessCards client={client as never} running={false} threadId={threadId} />);
    const list = await screen.findByRole("list", { name: "Notes for the running turn" });
    expect(within(list).getByText("not reached")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Note for the agent" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Discard unsent notes" }));
    await waitFor(() => expect(steer).toHaveBeenCalledWith(threadId, { kind: "clear" }));
  });

  it("offers nothing to an idle or paused session with no notes", async () => {
    const client = {
      takeSteering: vi.fn(async () => ({ taken: [] })),
      session: vi.fn(async () => view("paused-by-user")),
      steer: vi.fn(),
    };
    const { container } = render(
      <ThreadHarnessCards client={client as never} running={false} threadId={threadId} />,
    );
    await waitFor(() => expect(client.session).toHaveBeenCalled());
    expect(container.innerHTML).toBe(EMPTY_SLOT);
  });

  it("renders nothing, and stops polling, for a thread whose lead is not the harness", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const client = {
        takeSteering: vi.fn(async () => ({ taken: [] })),
        session: vi.fn(async () => null),
        steer: vi.fn(),
      };
      const { container } = render(
        <ThreadHarnessCards
          client={client as never}
          refreshIntervalMs={50}
          running
          threadId={threadId}
        />,
      );
      await waitFor(() => expect(client.session).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(400);
      expect(client.session).toHaveBeenCalledTimes(1);
      expect(container.innerHTML).toBe(EMPTY_SLOT);
    } finally {
      vi.useRealTimers();
    }
  });
});
