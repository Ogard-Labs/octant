import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ThreadFollowUpSuggestions } from "@octant/contracts";
import {
  EnvironmentSuggestedTasks,
  FollowUpSuggestionChips,
  FollowUpSuggestionContext,
  useComposerSuggestion,
} from "./FollowUpSuggestionChips";
import { ComposerNotices } from "../composer/composerNotices.test-support";
import { ThreadActivityRevisionsContext } from "../polling/ThreadActivityRevisions";

function ComposerProbe() {
  useComposerSuggestion();
  return null;
}

function revisions(threadFollowUps: number) {
  return {
    browserCaptures: 0,
    toolApprovals: 0,
    threadFollowUps,
    threadMessageQueue: 0,
  };
}

function setVisible(visible: boolean) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: visible ? "visible" : "hidden",
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

const threadId = "00000000-0000-4000-8000-000000000020";
const suggestionId = "00000000-0000-4000-8000-000000000041";
const turnId = "00000000-0000-4000-8000-000000000031";

function suggestions(activated: ReadonlyArray<string> = []): ThreadFollowUpSuggestions {
  return {
    threadId,
    mode: "code",
    projectId: created.projectId,
    suggestedBy: {
      providerInstanceId: "00000000-0000-4000-8000-000000000001",
      modelId: "claude-sonnet",
    },
    followUps: {
      turnId,
      suggestions: [
        {
          id: suggestionId,
          title: "Add tests",
          prompt: "Write tests for nested lists in the parser.",
          target: "new-worktree",
        },
      ],
    },
    activatedFollowUpIds: activated,
  } as never;
}

const created = {
  kind: "new-worktree",
  mode: "code",
  projectId: "00000000-0000-4000-8000-0000000000bb",
  title: "Add tests",
  threadId: "00000000-0000-4000-8000-000000000099",
} as const;

describe("FollowUpSuggestionChips", () => {
  it("starts a suggested task in a new worktree without requiring the person to send the prompt again", async () => {
    let activated: ReadonlyArray<string> = [];
    const client = {
      suggestions: vi.fn(async () => suggestions(activated)),
      preview: vi.fn(),
      activate: vi.fn(async () => {
        activated = [suggestionId];
        return { kind: "follow-up-activated", suggestionId, created, sent: true };
      }),
      dismiss: vi.fn(),
    };
    const onCreated = vi.fn();
    render(
      <FollowUpSuggestionChips
        client={client as never}
        mode="code"
        onCreated={onCreated}
        threadId={threadId}
      />,
    );

    const card = await screen.findByRole("article", { name: "Add tests" });
    // The answers name what happens; where the new thread runs is the heading's.
    expect(within(card).getByText("New thread · own worktree")).toBeVisible();
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["New thread", "Do it here", "Skip"]);
    await userEvent.click(within(card).getByRole("button", { name: "New thread" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(client.preview).not.toHaveBeenCalled();
    expect(client.activate.mock.calls[0]).toEqual([
      threadId,
      { turnId, suggestionId, confirmed: true, target: "new-worktree" },
    ]);
    // The host already sent the prompt on the child thread, so the composer stays empty.
    expect(onCreated).toHaveBeenCalledWith({
      mode: "code",
      created,
      prompt: "",
    });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Suggested follow-ups" })).toBeNull(),
    );
  });

  it("seeds the new thread composer only as a fallback when the host did not send the prompt", async () => {
    const otherThread = "00000000-0000-4000-8000-000000000025";
    let activated: ReadonlyArray<string> = [];
    const client = {
      suggestions: vi.fn(async () => ({ ...suggestions(activated), threadId: otherThread })),
      preview: vi.fn(),
      activate: vi.fn(async () => {
        activated = [suggestionId];
        return { kind: "follow-up-activated", suggestionId, created, sent: false };
      }),
      dismiss: vi.fn(),
    };
    const onCreated = vi.fn();
    render(
      <FollowUpSuggestionChips
        client={client as never}
        mode="code"
        onCreated={onCreated}
        threadId={otherThread}
      />,
    );

    await userEvent.click(await screen.findByRole("button", { name: "New thread" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(onCreated).toHaveBeenCalledWith({
      mode: "code",
      created,
      prompt: "Write tests for nested lists in the parser.",
    });
  });

  it("runs a suggested task directly in the current thread on Do it here", async () => {
    const otherThread = "00000000-0000-4000-8000-000000000026";
    let activated: ReadonlyArray<string> = [];
    const client = {
      suggestions: vi.fn(async () => ({ ...suggestions(activated), threadId: otherThread })),
      preview: vi.fn(),
      activate: vi.fn(async () => {
        activated = [suggestionId];
        return {
          kind: "follow-up-activated",
          suggestionId,
          created: { kind: "same-thread", threadId: otherThread },
          sent: true,
          delivery: "sent",
        };
      }),
      dismiss: vi.fn(),
    };
    const onCreated = vi.fn();
    render(
      <FollowUpSuggestionChips
        client={client as never}
        mode="code"
        onCreated={onCreated}
        threadId={otherThread}
      />,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Do it here" }));
    await waitFor(() => expect(client.activate).toHaveBeenCalledTimes(1));
    expect(client.activate).toHaveBeenCalledWith(otherThread, {
      turnId,
      suggestionId,
      confirmed: true,
      target: "same-thread",
    });
    expect(onCreated).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("article", { name: "Add tests" })).toBeNull());
  });

  it("surfaces an unconfirmed Do it here warning even after the card leaves the open list", async () => {
    const otherThread = "00000000-0000-4000-8000-000000000027";
    let activated: ReadonlyArray<string> = [];
    const client = {
      suggestions: vi.fn(async () => ({ ...suggestions(activated), threadId: otherThread })),
      preview: vi.fn(),
      activate: vi.fn(async () => {
        activated = [suggestionId];
        return {
          kind: "follow-up-activated",
          suggestionId,
          created: { kind: "same-thread", threadId: otherThread },
          sent: true,
          delivery: "unconfirmed",
        };
      }),
      dismiss: vi.fn(),
    };
    render(
      <ComposerNotices>
        <FollowUpSuggestionChips
          client={client as never}
          mode="code"
          onCreated={vi.fn()}
          threadId={otherThread}
        />
      </ComposerNotices>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Do it here" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Not sure it was delivered/);
  });

  it("says why the host refused a suggestion and keeps its card", async () => {
    const otherThread = "00000000-0000-4000-8000-000000000028";
    const client = {
      suggestions: vi.fn(async () => ({ ...suggestions(), threadId: otherThread })),
      preview: vi.fn(),
      activate: vi.fn(async () => ({
        kind: "follow-up-refused",
        suggestionId,
        reason: "target-unavailable",
        message: "The follow-up was refused: target-unavailable.",
      })),
      dismiss: vi.fn(),
    };
    render(
      <ComposerNotices>
        <FollowUpSuggestionChips
          client={client as never}
          mode="code"
          onCreated={vi.fn()}
          threadId={otherThread}
        />
      </ComposerNotices>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "New thread" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("target-unavailable");
    expect(screen.getByRole("button", { name: "New thread" })).toBeVisible();
  });

  it("keeps open suggestions in Environment's Suggested tasks card, and shows no card without them", async () => {
    const offered = {
      suggestions: vi.fn(async () => suggestions()),
      preview: vi.fn(),
      activate: vi.fn(),
      dismiss: vi.fn(),
    };
    const { unmount } = render(
      <FollowUpSuggestionContext
        value={{ client: offered as never, mode: "code", onCreated: vi.fn(), threadId }}
      >
        <EnvironmentSuggestedTasks />
      </FollowUpSuggestionContext>,
    );
    const card = await screen.findByRole("group", { name: "Suggested threads" });
    expect(card).toHaveTextContent("Add tests");
    unmount();

    const none = {
      suggestions: vi.fn(async () => null),
      preview: vi.fn(),
      activate: vi.fn(),
      dismiss: vi.fn(),
    };
    render(
      <FollowUpSuggestionContext
        value={{ client: none as never, mode: "code", onCreated: vi.fn(), threadId }}
      >
        <EnvironmentSuggestedTasks />
      </FollowUpSuggestionContext>,
    );
    await waitFor(() => expect(none.suggestions).toHaveBeenCalled());
    expect(screen.queryByRole("group", { name: "Suggested threads" })).toBeNull();
  });

  it("hides only the skipped suggestion in both the thread and Environment when multiple are offered", async () => {
    const otherThread = "00000000-0000-4000-8000-000000000021";
    const secondId = "00000000-0000-4000-8000-000000000042";
    const skipped: string[] = [];
    const client = {
      suggestions: vi.fn(async () => ({
        ...suggestions(),
        threadId: otherThread,
        followUps: {
          turnId,
          suggestions: [
            suggestions().followUps.suggestions[0]!,
            {
              id: secondId,
              title: "Update docs",
              prompt: "Document nested lists.",
              target: "new-thread",
            },
          ],
        },
        dismissedFollowUpIds: [...skipped],
      })),
      preview: vi.fn(),
      activate: vi.fn(),
      dismiss: vi.fn(async (_id, body: { readonly suggestionId?: string }) => {
        if (body.suggestionId !== undefined) skipped.push(body.suggestionId);
        return "dismissed" as const;
      }),
    };
    const value = {
      client: client as never,
      mode: "code" as const,
      onCreated: vi.fn(),
      threadId: otherThread,
    };
    render(
      <FollowUpSuggestionContext value={value}>
        <FollowUpSuggestionChips {...value} />
        <EnvironmentSuggestedTasks />
      </FollowUpSuggestionContext>,
    );
    expect(await screen.findByRole("group", { name: "Suggested threads" })).toBeVisible();
    const firstCard = (await screen.findAllByRole("article", { name: "Add tests" }))[0]!;
    await userEvent.click(within(firstCard).getByRole("button", { name: "Skip" }));

    expect(screen.queryByRole("article", { name: "Add tests" })).toBeNull();
    expect(screen.getAllByRole("article", { name: "Update docs" })).toHaveLength(2);
    expect(client.dismiss).toHaveBeenCalledExactlyOnceWith(otherThread, { turnId, suggestionId });
  });

  it("brings the card back, saying why, when the host does not take the skip", async () => {
    const otherThread = "00000000-0000-4000-8000-000000000022";
    const client = {
      suggestions: vi.fn(async () => ({ ...suggestions(), threadId: otherThread })),
      preview: vi.fn(),
      activate: vi.fn(),
      dismiss: vi.fn(async () => {
        throw new Error("offline");
      }),
    };
    render(
      <ComposerNotices>
        <FollowUpSuggestionChips
          client={client as never}
          mode="code"
          onCreated={vi.fn()}
          threadId={otherThread}
        />
      </ComposerNotices>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    expect(await screen.findByText("This suggestion could not be skipped.")).toBeVisible();
    expect(screen.getByRole("article", { name: "Add tests" })).toBeVisible();
  });

  it("shows no cards for a set the host says was dismissed", async () => {
    const otherThread = "00000000-0000-4000-8000-000000000023";
    const offered = { ...suggestions(), threadId: otherThread };
    const shown = {
      suggestions: vi.fn(async () => offered),
      preview: vi.fn(),
      activate: vi.fn(),
    };
    const first = render(
      <FollowUpSuggestionChips
        client={shown as never}
        mode="code"
        onCreated={vi.fn()}
        threadId={otherThread}
      />,
    );
    // The same set, not dismissed, does draw a card.
    expect(await screen.findByRole("article", { name: "Add tests" })).toBeVisible();
    first.unmount();

    const client = { suggestions: vi.fn(async () => ({ ...offered, dismissed: true })) };
    const { container } = render(
      <FollowUpSuggestionChips
        client={client as never}
        mode="code"
        onCreated={vi.fn()}
        threadId={otherThread}
      />,
    );
    await waitFor(() => expect(client.suggestions).toHaveBeenCalled());
    await act(async () => {
      await client.suggestions.mock.results[0]?.value;
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the card hidden here, without an error, when the host no longer offers it", async () => {
    const otherThread = "00000000-0000-4000-8000-000000000024";
    const client = {
      suggestions: vi.fn(async () => ({ ...suggestions(), threadId: otherThread })),
      preview: vi.fn(),
      activate: vi.fn(),
      dismiss: vi.fn(async () => "not-offered" as const),
    };
    render(
      <FollowUpSuggestionChips
        client={client as never}
        mode="code"
        onCreated={vi.fn()}
        threadId={otherThread}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    await waitFor(() => expect(client.suggestions.mock.calls.length).toBeGreaterThan(1));
    expect(screen.queryByRole("article", { name: "Add tests" })).not.toBeInTheDocument();
    expect(screen.queryByText("This suggestion could not be skipped.")).not.toBeInTheDocument();
  });

  it("stays out of the composer when the latest reply suggested nothing", async () => {
    const client = {
      suggestions: vi.fn(async () => null),
      preview: vi.fn(),
      activate: vi.fn(),
    };
    const { container } = render(
      <FollowUpSuggestionChips
        client={client as never}
        mode="chat"
        onCreated={vi.fn()}
        threadId={threadId}
      />,
    );
    await waitFor(() => expect(client.suggestions).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("reads once per follow-up notice, shared by the cards and the composer", async () => {
    const client = { suggestions: vi.fn(async () => null), preview: vi.fn(), activate: vi.fn() };
    const offers = {
      client: client as never,
      mode: "chat" as const,
      threadId,
      onCreated: vi.fn(),
    };
    const view = render(
      <ThreadActivityRevisionsContext.Provider value={revisions(1)}>
        <FollowUpSuggestionContext value={offers}>
          <FollowUpSuggestionChips {...offers} />
          <ComposerProbe />
        </FollowUpSuggestionContext>
      </ThreadActivityRevisionsContext.Provider>,
    );
    await waitFor(() => expect(client.suggestions).toHaveBeenCalledTimes(1));

    view.rerender(
      <ThreadActivityRevisionsContext.Provider value={revisions(2)}>
        <FollowUpSuggestionContext value={offers}>
          <FollowUpSuggestionChips {...offers} />
          <ComposerProbe />
        </FollowUpSuggestionContext>
      </ThreadActivityRevisionsContext.Provider>,
    );
    await waitFor(() => expect(client.suggestions).toHaveBeenCalledTimes(2));
  });

  it("earns exactly one trailing read when a notice lands during a read", async () => {
    let release!: (value: null) => void;
    const blocked = new Promise<null>((resolve) => {
      release = resolve;
    });
    const client = {
      suggestions: vi
        .fn()
        .mockImplementationOnce(() => blocked)
        .mockResolvedValue(null),
      preview: vi.fn(),
      activate: vi.fn(),
    };
    const offers = {
      client: client as never,
      mode: "chat" as const,
      threadId: "00000000-0000-4000-8000-000000000021",
      onCreated: vi.fn(),
    };
    const view = render(
      <ThreadActivityRevisionsContext.Provider value={revisions(1)}>
        <FollowUpSuggestionContext value={offers}>
          <FollowUpSuggestionChips {...offers} />
          <ComposerProbe />
        </FollowUpSuggestionContext>
      </ThreadActivityRevisionsContext.Provider>,
    );
    await waitFor(() => expect(client.suggestions).toHaveBeenCalledTimes(1));

    view.rerender(
      <ThreadActivityRevisionsContext.Provider value={revisions(2)}>
        <FollowUpSuggestionContext value={offers}>
          <FollowUpSuggestionChips {...offers} />
          <ComposerProbe />
        </FollowUpSuggestionContext>
      </ThreadActivityRevisionsContext.Provider>,
    );
    await waitFor(() => expect(client.suggestions).toHaveBeenCalledTimes(1));
    release(null);
    await waitFor(() => expect(client.suggestions).toHaveBeenCalledTimes(2));
  });

  it("makes no reads for notices or reconnects while hidden, then one when visible", async () => {
    const client = { suggestions: vi.fn(async () => null), preview: vi.fn(), activate: vi.fn() };
    const offers = {
      client: client as never,
      mode: "chat" as const,
      threadId: "00000000-0000-4000-8000-000000000022",
      onCreated: vi.fn(),
    };
    const view = render(
      <ThreadActivityRevisionsContext.Provider value={revisions(1)}>
        <FollowUpSuggestionContext value={offers}>
          <FollowUpSuggestionChips {...offers} />
          <ComposerProbe />
        </FollowUpSuggestionContext>
      </ThreadActivityRevisionsContext.Provider>,
    );
    await waitFor(() => expect(client.suggestions).toHaveBeenCalledTimes(1));

    setVisible(false);
    try {
      view.rerender(
        <ThreadActivityRevisionsContext.Provider value={revisions(2)}>
          <FollowUpSuggestionContext value={offers}>
            <FollowUpSuggestionChips {...offers} />
            <ComposerProbe />
          </FollowUpSuggestionContext>
        </ThreadActivityRevisionsContext.Provider>,
      );
      window.dispatchEvent(new Event("online"));
      await new Promise((settle) => setTimeout(settle, 50));
      expect(client.suggestions).toHaveBeenCalledTimes(1);

      setVisible(true);
      await waitFor(() => expect(client.suggestions).toHaveBeenCalledTimes(2));
    } finally {
      setVisible(true);
    }
  });

  it("drops a queued trailing read when its last surface goes away mid-read", async () => {
    let release!: (value: null) => void;
    const blocked = new Promise<null>((resolve) => {
      release = resolve;
    });
    const client = {
      suggestions: vi
        .fn()
        .mockImplementationOnce(() => blocked)
        .mockResolvedValue(null),
      preview: vi.fn(),
      activate: vi.fn(),
    };
    const offers = {
      client: client as never,
      mode: "chat" as const,
      threadId: "00000000-0000-4000-8000-000000000023",
      onCreated: vi.fn(),
    };
    const view = render(
      <ThreadActivityRevisionsContext.Provider value={revisions(1)}>
        <FollowUpSuggestionContext value={offers}>
          <FollowUpSuggestionChips {...offers} />
        </FollowUpSuggestionContext>
      </ThreadActivityRevisionsContext.Provider>,
    );
    await waitFor(() => expect(client.suggestions).toHaveBeenCalledTimes(1));

    view.rerender(
      <ThreadActivityRevisionsContext.Provider value={revisions(2)}>
        <FollowUpSuggestionContext value={offers}>
          <FollowUpSuggestionChips {...offers} />
        </FollowUpSuggestionContext>
      </ThreadActivityRevisionsContext.Provider>,
    );
    view.unmount();
    release(null);
    await new Promise((settle) => setTimeout(settle, 50));
    expect(client.suggestions).toHaveBeenCalledTimes(1);
  });

  it("starts a plain new thread when a Chat reply suggests a worktree target", async () => {
    const folderlessThread = "00000000-0000-4000-8000-000000000029";
    const onCreated = vi.fn();
    const client = {
      suggestions: vi.fn(async () => ({
        ...suggestions(),
        threadId: folderlessThread,
        mode: "chat" as const,
        projectId: undefined,
      })),
      preview: vi.fn(),
      activate: vi.fn(async () => ({
        kind: "follow-up-activated" as const,
        suggestionId,
        created: {
          kind: "new-thread" as const,
          mode: "chat" as const,
          title: "Add tests",
          threadId: "00000000-0000-4000-8000-000000000099",
        },
        sent: true,
      })),
      dismiss: vi.fn(),
    };
    render(
      <FollowUpSuggestionChips
        client={client as never}
        mode="chat"
        onCreated={onCreated}
        threadId={folderlessThread}
      />,
    );
    const card = await screen.findByRole("article", { name: "Add tests" });
    expect(card).not.toHaveTextContent(/worktree/);
    const button = within(card).getByRole("button", { name: "New thread" });
    await userEvent.click(button);
    expect(client.activate).toHaveBeenCalledWith(folderlessThread, {
      turnId,
      suggestionId,
      confirmed: true,
      target: "new-thread",
    });
    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith({
        mode: "chat",
        created: expect.objectContaining({ threadId: "00000000-0000-4000-8000-000000000099" }),
        prompt: "",
      }),
    );
  });

  it("restores a skipped card when the host reports an in-flight activation blocked dismissal", async () => {
    const otherThread = "00000000-0000-4000-8000-00000000002a";
    const client = {
      suggestions: vi.fn(async () => ({ ...suggestions(), threadId: otherThread })),
      preview: vi.fn(),
      activate: vi.fn(),
      dismiss: vi.fn(async () => "already-activated" as const),
    };
    render(
      <FollowUpSuggestionChips
        client={client as never}
        mode="code"
        onCreated={vi.fn()}
        threadId={otherThread}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
    await waitFor(() => expect(client.dismiss).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("article", { name: "Add tests" })).toBeVisible();
  });

  it("warns on an unconfirmed new-thread delivery and lets the person recover the prompt into the composer", async () => {
    const parentThread = "00000000-0000-4000-8000-00000000002b";
    const childThread = "00000000-0000-4000-8000-00000000009b";
    let activated: ReadonlyArray<string> = [];
    const onCreated = vi.fn();
    const client = {
      suggestions: vi.fn(async (id: string) =>
        id === parentThread ? { ...suggestions(activated), threadId: parentThread } : null,
      ),
      preview: vi.fn(),
      activate: vi.fn(async () => {
        activated = [suggestionId];
        return {
          kind: "follow-up-activated" as const,
          suggestionId,
          created: { ...created, threadId: childThread },
          sent: true,
          delivery: "unconfirmed" as const,
        };
      }),
      dismiss: vi.fn(),
    };
    const view = render(
      <ComposerNotices>
        <FollowUpSuggestionChips
          client={client as never}
          mode="code"
          onCreated={onCreated}
          threadId={parentThread}
        />
      </ComposerNotices>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "New thread" }));
    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith({
        mode: "code",
        created: { ...created, threadId: childThread },
        prompt: "",
      }),
    );

    // Navigating into the new thread surfaces the warning and lets the person recover the prompt.
    view.rerender(
      <ComposerNotices>
        <FollowUpSuggestionChips
          client={client as never}
          mode="code"
          onCreated={onCreated}
          threadId={childThread}
        />
      </ComposerNotices>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Not sure this follow-up prompt was sent/,
    );
    await userEvent.click(screen.getByRole("button", { name: "Put prompt in composer" }));
    expect(onCreated).toHaveBeenLastCalledWith({
      mode: "code",
      created: { kind: "same-thread", threadId: childThread },
      prompt: "Write tests for nested lists in the parser.",
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
