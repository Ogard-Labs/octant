import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MessageSender } from "@octant/contracts/message-sender";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { listsOf } from "../threadReferences/threadReferenceLists.test-support";
import { ReadingThreadContext } from "./messageSenders";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import { SenderLine, SentMessageLines } from "./SenderLine";

const reading = "11111111-1111-4111-8111-111111111111";
const sending = "22222222-2222-4222-8222-222222222222";
const row = (threadId: string, title: string, projectId?: string) => ({
  threadId,
  title,
  status: "",
  ...(projectId === undefined ? {} : { projectId }),
});
const words = "Use the **rounded** totals.\n\n- the docs say so";
const framed = `Message from another thread:\n<<<\n${words}\n>>>`;
const fromThread: MessageSender = { kind: "thread", threadId: sending, text: words };

function draw(
  children: ReactElement,
  options: { readonly title?: string; readonly listed?: boolean; readonly find?: boolean } = {},
) {
  const onOpen = vi.fn();
  const listed = options.listed === false ? [] : [row(sending, options.title ?? "Budget numbers")];
  const tree = (title?: string) => (
    <ThreadReferencesContext.Provider
      value={listsOf(
        { work: [row(reading, "This thread"), ...(title ? [row(sending, title)] : listed)] },
        onOpen,
      )}
    >
      <ReadingThreadContext value={reading}>
        <RevealHiddenStepsContext value={options.find === true}>
          {children}
        </RevealHiddenStepsContext>
      </ReadingThreadContext>
    </ThreadReferencesContext.Provider>
  );
  const view = render(tree());
  return { onOpen, rename: (title: string) => view.rerender(tree(title)) };
}

afterEach(() => vi.restoreAllMocks());

describe("a message somebody else wrote", () => {
  it("is one button that says who, that an agent wrote it, and how it begins", () => {
    draw(<SenderLine at={undefined} prompt={framed} sender={fromThread} />);
    const line = screen.getByRole("button", {
      name: "Message from Budget numbers, written by an agent. Outside content. Use the **rounded** totals. - the docs say so",
    });
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTitle("Outside content: written by an agent, not by you")).toBeVisible();
    expect(document.body).not.toHaveTextContent("Message from another thread:");
  });

  it("opens to the text as it was written, who wrote it, Copy and Open thread, and keeps focus as it closes", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const { onOpen } = draw(<SenderLine prompt={framed} sender={fromThread} />);
    const line = screen.getByRole("button", { name: /^Message from Budget numbers/ });
    line.focus();
    await user.keyboard("{Enter}");
    expect(line).toHaveAttribute("aria-expanded", "true");
    // Never read as Markdown: the marks stand as the agent typed them.
    expect(document.querySelector(".sender-line__text")?.textContent).toBe(words);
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

  it("goes by the thread's title now, and says so when the thread is gone or not open here", async () => {
    const { rename } = draw(<SenderLine prompt={framed} sender={fromThread} />);
    rename("Budget 2027");
    expect(screen.getByRole("button", { name: /^Message from Budget 2027,/ })).toBeVisible();
  });

  it("keeps the words of a thread that was purged, and offers no way to open it", async () => {
    draw(<SenderLine prompt={framed} sender={fromThread} />, { listed: false });
    await userEvent.click(
      screen.getByRole("button", { name: /^Message from A thread you cannot open here,/ }),
    );
    expect(document.querySelector(".sender-line__text")?.textContent).toBe(words);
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
        name: /^Message from An agent on MacBook, written by an agent/,
      }),
    );
    expect(document.body).not.toHaveTextContent("Budget numbers");
    expect(screen.queryByRole("button", { name: "Open thread" })).toBeNull();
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
    expect(document.querySelector(".sender-line__text")?.textContent).toBe(words);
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
