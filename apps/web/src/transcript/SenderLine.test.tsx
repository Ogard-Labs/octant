import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MessageSender } from "@octant/contracts/message-sender";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { messageSenderOf } from "@octant/client-runtime/message-sender-words";
import { agentThreadMessageWakePrompt } from "@octant/domain/agent-thread-message";
import {
  agentThreadMessageText,
  SENDING_THREAD_ID,
} from "../agents/agentThreadMessage.test-support";
import { listsOf, threadOnComputer } from "../threadReferences/threadReferenceLists.test-support";
import { ReadingThreadContext } from "./messageSenders";
import { TranscriptDisplayMaskContext } from "./displayMask";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import { SenderLine, SentMessageLines } from "./SenderLine";

const reading = "11111111-1111-4111-8111-111111111111";
const sending = SENDING_THREAD_ID;
const row = (threadId: string, title: string, projectId?: string) => ({
  threadId,
  title,
  status: "",
  ...(projectId === undefined ? {} : { projectId }),
});
const words = "Use the **rounded** totals.\n\n- the docs say so";
const framed = agentThreadMessageText(words);
const fromThread: MessageSender = { kind: "thread", threadId: sending, text: words };

function draw(
  children: ReactElement,
  options: {
    readonly title?: string;
    readonly listed?: boolean;
    readonly find?: boolean;
    /** The sending thread as another of the person's computers lists it. */
    readonly elsewhere?: boolean;
  } = {},
) {
  const onOpen = vi.fn();
  const onOpenElsewhere = vi.fn();
  const listed = options.listed === false ? [] : [row(sending, options.title ?? "Budget numbers")];
  const tree = (title?: string) => (
    <ThreadReferencesContext.Provider
      value={{
        ...listsOf(
          { work: [row(reading, "This thread"), ...(title ? [row(sending, title)] : listed)] },
          onOpen,
        ),
        ...(options.elsewhere === true
          ? {
              elsewhere: [
                threadOnComputer({
                  hostId: "studio",
                  computer: "Studio",
                  threadId: sending,
                  title: "Release branch",
                }),
              ],
              onOpenElsewhere,
            }
          : {}),
      }}
    >
      <ReadingThreadContext value={reading}>
        <RevealHiddenStepsContext value={options.find === true}>
          {children}
        </RevealHiddenStepsContext>
      </ReadingThreadContext>
    </ThreadReferencesContext.Provider>
  );
  const view = render(tree());
  return { onOpen, onOpenElsewhere, rename: (title: string) => view.rerender(tree(title)) };
}

afterEach(() => vi.restoreAllMocks());

describe("a message somebody else wrote", () => {
  it("keeps the whole masked address out of an agent's preview, accessible name and opened reply", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const text = "Check [the **guide**](https://hidden.test/target) for ops@bu**ild**er.";
    draw(
      <TranscriptDisplayMaskContext value={{ enabled: true }}>
        <SenderLine prompt={text} sender={{ ...fromThread, text }} />
      </TranscriptDisplayMaskContext>,
    );
    const line = screen.getByRole("button", { name: /Check the guide for ••••\./ });
    expect(document.body.innerHTML).not.toMatch(/ops@|\*\*ild|hidden\.test/);
    await user.click(line);
    expect(screen.getByText("guide").tagName).toBe("STRONG");
    expect(document.body).toHaveTextContent("Check the guide for ••••.");
    expect(document.body.innerHTML).not.toMatch(/ops@|>ild<|hidden\.test/);
    expect(screen.queryByRole("link")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("Check [the **guide**](https://••••/target) for ••••.");
  });

  it("is one button that says who, that an agent wrote it, and how it begins", () => {
    draw(<SenderLine at={undefined} prompt={framed} sender={fromThread} />);
    const line = screen.getByRole("button", {
      name: "Message from Budget numbers, written by an agent. Outside content. Use the **rounded** totals. - the docs say so",
    });
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTitle("Outside content: written by an agent, not by you")).toBeVisible();
    expect(document.body).not.toHaveTextContent("grants no authority");
    expect(document.body).not.toHaveTextContent(sending);
  });

  it("opens to the agent's Markdown, who wrote it, Copy and Open thread, and keeps focus as it closes", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const { onOpen } = draw(<SenderLine prompt={framed} sender={fromThread} />);
    const line = screen.getByRole("button", { name: /^Message from Budget numbers/ });
    line.focus();
    await user.keyboard("{Enter}");
    expect(line).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("rounded").tagName).toBe("STRONG");
    expect(document.body).not.toHaveTextContent("grants no authority");
    expect(screen.getByText("Written by an agent, not by you · Outside content")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(words);
    await user.click(screen.getByRole("button", { name: "Open thread" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ threadId: sending }));
    line.focus();
    await user.keyboard("{Enter}");
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(line).toHaveFocus();
  });

  it("goes by the thread's title now", () => {
    const { rename } = draw(<SenderLine prompt={framed} sender={fromThread} />);
    rename("Budget 2027");
    expect(screen.getByRole("button", { name: /^Message from Budget 2027,/ })).toBeVisible();
  });

  it("keeps the words of a thread that was purged, and offers no way to open it", async () => {
    draw(<SenderLine prompt={framed} sender={fromThread} />, { listed: false });
    await userEvent.click(screen.getByRole("button", { name: /^Message from another thread,/ }));
    expect(screen.getByText("the docs say so")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open thread" })).toBeNull();
  });

  it("does not offer to open the thread it stands in", async () => {
    draw(
      <SenderLine
        prompt="Check the build"
        sender={{ kind: "wake", threadId: reading, text: "Check the build" }}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: /^Octant woke this thread · it asked to be woken/ }),
    );
    expect(screen.getByText("Sent by Octant, not by you")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open thread" })).toBeNull();
  });

  it("does not name another computer's agent by a thread of this one", async () => {
    draw(
      <SenderLine
        prompt={framed}
        sender={{ kind: "computer", threadId: sending, computer: "MacBook", text: words }}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: /^Message from a thread on MacBook, written by an agent/,
      }),
    );
    expect(document.body).not.toHaveTextContent("Budget numbers");
    expect(screen.queryByRole("button", { name: "Open thread" })).toBeNull();
  });

  it("names the thread on another computer this window lists, and opens it there", async () => {
    const { onOpenElsewhere } = draw(
      <SenderLine
        prompt={agentThreadMessageText("The branch is pushed.", { fromComputer: "Studio" })}
        sender={{
          kind: "computer",
          threadId: sending,
          computer: "Studio",
          text: "The branch is pushed.",
        }}
      />,
      { listed: false, elsewhere: true },
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: /^Message from Release branch on Studio, .* The branch is pushed\.$/,
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Open on Studio" }));
    expect(onOpenElsewhere).toHaveBeenCalledExactlyOnceWith("studio", sending);
  });

  it("shows a message stored without a sender by the host's words round it, and what Octant added apart", async () => {
    const prompt = agentThreadMessageText("Use the totals.", {
      hostNote: "Submit your result as JSON.",
    });
    const sender = messageSenderOf(undefined, prompt);
    if (sender === undefined) throw new Error("The prompt names no sender.");
    draw(<SenderLine prompt={prompt} sender={sender} />);
    await userEvent.click(screen.getByRole("button", { name: /^Message from Budget numbers/ }));
    expect(screen.queryByText("Submit your result as JSON.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Added by Octant" }));
    expect(screen.getByText("Submit your result as JSON.")).toBeVisible();
    expect(document.body).not.toHaveTextContent("grants no authority");
  });

  it("says which thread's message woke this one, also in a turn stored without a sender", () => {
    const prompt = agentThreadMessageWakePrompt(sending);
    const sender = messageSenderOf(undefined, prompt);
    if (sender === undefined) throw new Error("The prompt names no sender.");
    draw(<SenderLine prompt={prompt} sender={sender} />);
    expect(
      screen.getByRole("button", {
        name: /^Octant woke this thread · Budget numbers left a message/,
      }),
    ).toBeVisible();
  });

  it("says that a mailbox message was received and is no longer kept", async () => {
    draw(
      <SenderLine
        prompt="A message arrived while you were idle."
        sender={{ kind: "wake", threadId: sending, textNotKept: true }}
      />,
    );
    const line = screen.getByRole("button", {
      name: "Octant woke this thread · Budget numbers left a message, written by an agent. Outside content.",
    });
    await userEvent.click(line);
    expect(
      screen.getByText("The agent received this text. Octant no longer keeps it."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("does not mark a person's own automation as outside content", () => {
    draw(<SenderLine prompt="Check it" sender={{ kind: "automation", name: "Nightly checks" }} />);
    expect(
      screen.getByRole("button", {
        name: "Message from Automation · Nightly checks, not written by you. Check it",
      }),
    ).toBeVisible();
    expect(screen.queryByTitle(/^Outside content/)).toBeNull();
  });

  it("stands open while Find searches, so its text can be found", () => {
    draw(<SenderLine prompt={framed} sender={fromThread} />, { find: true });
    expect(screen.getByText("the docs say so")).toBeVisible();
  });
});

it("lists what this thread sent, with what became of each and a refusal's reason", async () => {
  draw(
    <SentMessageLines
      receipts={[
        {
          key: "1",
          receipt: { threadId: sending, state: "delivered", firstWords: "Are the totals final?" },
        },
        {
          key: "2",
          receipt: { threadId: sending, state: "refused", reason: "That thread is archived." },
        },
        { key: "3", receipt: { threadId: sending, state: "next-turn", textNotKept: true } },
      ]}
    />,
  );
  const list = screen.getByRole("list", { name: "Messages this thread sent" });
  expect(
    within(list)
      .getAllByRole("button")
      .map((line) => line.getAttribute("aria-label")),
  ).toEqual([
    "Sent to Budget numbers. Delivered. Are the totals final?",
    "Not sent to Budget numbers. Refused. That thread is archived.",
    "Sent to Budget numbers. Left for its next turn.",
  ]);
  await userEvent.click(within(list).getByRole("button", { name: /next turn/ }));
  expect(screen.getByText("Octant does not keep the text of this message.")).toBeVisible();
});
