import type { ThreadRoute } from "@octant/contracts/thread-route";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ThreadFollowUpSuggestions } from "@octant/contracts";
import {
  FollowUpSuggestionContext,
  NextMessageSuggestionsContext,
} from "../followUps/FollowUpSuggestionChips";
import { useComposerSuggestionInput } from "./useComposerSuggestionInput";

const threadId = "00000000-0000-4000-8000-000000000120";
const suggestionId = "00000000-0000-4000-8000-000000000141";
const turnId = "00000000-0000-4000-8000-000000000131";

function suggestions(
  target: "same-thread" | "new-thread",
  activated: ReadonlyArray<string> = [],
  nextMessage?: string,
): ThreadFollowUpSuggestions {
  return {
    threadId,
    mode: "chat",
    suggestedBy: {
      providerInstanceId: "00000000-0000-4000-8000-000000000001",
      modelId: "claude-sonnet",
    },
    followUps: {
      turnId,
      suggestions: [
        {
          id: suggestionId,
          title: "Shorter",
          prompt: "Make the summary half as long.",
          target,
        },
      ],
    },
    ...(nextMessage === undefined ? {} : { nextMessage }),
    activatedFollowUpIds: activated,
  } as never;
}

function Composer() {
  const [draft, setDraft] = useState("");
  const input = useComposerSuggestionInput(draft, setDraft);
  return (
    <textarea
      aria-label="Message"
      className="composer-input"
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={(event) => {
        input.handleSuggestionKey(event);
      }}
      aria-description={input.hint}
      data-position={input.offer?.position}
      placeholder={input.placeholder}
      value={draft}
    />
  );
}

function renderComposer(
  target: "same-thread" | "new-thread",
  nextMessage?: string,
  setting?: { enabled: boolean; modes: ReadonlyArray<ThreadRoute> },
  nextMessageAlternatives?: readonly string[],
) {
  let activated: ReadonlyArray<string> = [];
  const client = {
    suggestions: vi.fn(async () => ({
      ...suggestions(target, activated, nextMessage),
      nextMessageAlternatives,
    })),
    preview: vi.fn(),
    activate: vi.fn(async () => {
      activated = [suggestionId];
      return { kind: "follow-up-activated", suggestionId, created: { kind: "same-thread" } };
    }),
  };
  render(
    <NextMessageSuggestionsContext value={setting}>
      <FollowUpSuggestionContext
        value={{ client: client as never, threadId, mode: "chat", onCreated: vi.fn() }}
      >
        <Composer />
      </FollowUpSuggestionContext>
    </NextMessageSuggestionsContext>,
  );
  return client;
}

describe("useComposerSuggestionInput", () => {
  it("shows the suggested next message in an empty composer and takes it on Tab", async () => {
    const client = renderComposer("same-thread");
    const message = screen.getByRole("textbox", { name: "Message" });
    await waitFor(() =>
      expect(message).toHaveAttribute("placeholder", "Make the summary half as long."),
    );
    expect(message).toHaveAttribute("aria-description", "Suggested message. Tab to accept.");
    expect(message).not.toHaveAttribute("data-position");

    message.focus();
    await userEvent.keyboard("{Tab}");

    expect(message).toHaveValue("Make the summary half as long.");
    expect(message).not.toHaveAttribute("aria-description");
    expect(message).toHaveFocus();
    await waitFor(() =>
      expect(client.activate).toHaveBeenCalledWith(threadId, {
        turnId,
        suggestionId,
        confirmed: true,
        target: "same-thread",
        send: false,
      }),
    );
  });

  it("cycles ranked predictions only in an empty draft and takes the selected text without the hint", async () => {
    const client = renderComposer("same-thread", "Run tests", undefined, [
      "Review the diff",
      "Check CI",
    ]);
    const input = screen.getByRole("textbox", { name: "Message" });
    await waitFor(() => expect(input).toHaveAttribute("data-position", "1/3"));
    // The position stands in the key hint, so the suggestion reads as the message itself.
    expect(input).toHaveAttribute("placeholder", "Run tests");
    expect(input).toHaveAttribute(
      "aria-description",
      "Suggested message 1 of 3. Tab to accept, Alt or Option with Up or Down for another.",
    );
    input.focus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(input).toHaveAttribute("placeholder", "Check CI");
    await userEvent.keyboard("{Alt>}{ArrowDown}{ArrowDown}{/Alt}");
    expect(input).toHaveAttribute("data-position", "2/3");
    expect(input).toHaveAttribute("placeholder", "Review the diff");
    expect(input).toHaveValue("");
    await userEvent.keyboard("{Tab}{Alt>}{ArrowUp}{/Alt}");
    expect(input).toHaveValue("Review the diff");
    expect(client.activate).not.toHaveBeenCalled();
  });

  it("accepts the whole prediction with Right Arrow without activating a task", async () => {
    const client = renderComposer("same-thread", "yes, and drop the intro");
    const message = screen.getByRole("textbox", { name: "Message" });
    await waitFor(() => expect(message).toHaveAttribute("placeholder", "yes, and drop the intro"));
    message.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(message).toHaveValue("yes, and drop the intro");
    expect(message).toHaveFocus();
    expect(client.activate).not.toHaveBeenCalled();
  });

  it.each([undefined, "drop the intro"])(
    "dismisses only the composer offer for this reply on Escape (%s)",
    async (prediction) => {
      const client = renderComposer("same-thread", prediction);
      const message = screen.getByRole("textbox", { name: "Message" });
      await waitFor(() =>
        expect(message).toHaveAttribute(
          "placeholder",
          prediction ?? "Make the summary half as long.",
        ),
      );
      message.focus();
      expect(fireEvent.keyDown(message, { key: "Escape" })).toBe(false);
      expect(message).toHaveAttribute("placeholder", "Reply…");
      expect(message).toHaveFocus();
      expect(fireEvent.keyDown(message, { key: "Escape" })).toBe(true);
      await userEvent.keyboard("{ArrowRight}");
      expect(message).toHaveValue("");
      expect(client.activate).not.toHaveBeenCalled();
    },
  );

  it("leaves modified, composing and already handled shortcuts alone", async () => {
    const client = renderComposer("same-thread", "yes, please");
    const message = screen.getByRole("textbox", { name: "Message" });
    await waitFor(() => expect(message).toHaveAttribute("placeholder", "yes, please"));
    for (const key of ["ArrowRight", "Escape", "Tab"]) {
      expect(fireEvent.keyDown(message, { key, shiftKey: true })).toBe(true);
      expect(fireEvent.keyDown(message, { key, isComposing: true })).toBe(true);
      const handled = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      handled.preventDefault();
      fireEvent(message, handled);
    }
    expect(message).toHaveAttribute("placeholder", "yes, please");
    expect(message).toHaveValue("");
    expect(client.activate).not.toHaveBeenCalled();
  });

  it("keeps Tab's ordinary meaning once the person has typed", async () => {
    const client = renderComposer("same-thread");
    const message = screen.getByRole("textbox", { name: "Message" });
    await waitFor(() =>
      expect(message).toHaveAttribute("placeholder", "Make the summary half as long."),
    );

    await userEvent.type(message, "Thanks");
    expect(message).toHaveAttribute("placeholder", "Reply…");
    await userEvent.keyboard("{Tab}");

    expect(message).toHaveValue("Thanks");
    expect(client.activate).not.toHaveBeenCalled();
  });

  it("offers the reply's predicted next message ahead of a next-step card, without activating the card", async () => {
    const client = renderComposer("same-thread", "yes, and drop the intro");
    const message = screen.getByRole("textbox", { name: "Message" });
    await waitFor(() => expect(message).toHaveAttribute("placeholder", "yes, and drop the intro"));

    message.focus();
    await userEvent.keyboard("{Tab}");

    expect(message).toHaveValue("yes, and drop the intro");
    expect(client.activate).not.toHaveBeenCalled();
  });

  it("offers nothing here for a suggestion that starts another thread", async () => {
    const client = renderComposer("new-thread");
    const message = screen.getByRole("textbox", { name: "Message" });
    await waitFor(() => expect(client.suggestions).toHaveBeenCalled());

    expect(message).toHaveAttribute("placeholder", "Reply…");
  });

  it("offers nothing on Tab in a mode the person turned suggestions off for", async () => {
    for (const setting of [
      { enabled: false, modes: ["chat", "work", "code"] as const },
      { enabled: true, modes: ["work", "code"] as const },
    ]) {
      const client = renderComposer("same-thread", "yes, and drop the intro", setting);
      const message = screen.getByRole("textbox", { name: "Message" });
      await waitFor(() => expect(client.suggestions).toHaveBeenCalled());
      expect(message).toHaveAttribute("placeholder", "Reply…");
      message.focus();
      await userEvent.keyboard("{Tab}");
      expect(message).toHaveValue("");
      cleanup();
    }
  });
});
