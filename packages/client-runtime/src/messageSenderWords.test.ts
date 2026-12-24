import type { MessageSender } from "@octant/contracts/message-sender";
import { describe, expect, it } from "vitest";
import {
  messageSenderFirstWords,
  messageSenderLabel,
  messageSenderMeta,
  messageSenderText,
  messageSenderThreadId,
  messageSenderTitle,
  sameMessageSender,
  SENDER_THREAD_UNAVAILABLE,
  sentMessageState,
  sentMessageTitle,
  steeredMessageSender,
  type SenderPlace,
} from "./messageSenderWords";

const threadId = "87000000-0000-4000-8000-000000000001";
const here: SenderPlace = {
  projectId: "web",
  thread: { title: "Budget numbers", projectId: "web", projectName: "Website" },
};
const elsewhere: SenderPlace = { ...here, projectId: "app" };

describe("who a message is from, in words", () => {
  it.each<readonly [MessageSender, string]>([
    [{ kind: "thread", threadId }, "Budget numbers"],
    [{ kind: "coordinator", threadId }, "Coordinator · Budget numbers"],
    [{ kind: "worker", threadId }, "Worker · Budget numbers"],
    [{ kind: "navigator" }, "Navigator"],
    [{ kind: "navigator", confirmedByPerson: true }, "Navigator · you confirmed this"],
    [{ kind: "automation", name: "Nightly checks" }, "Automation · Nightly checks"],
    // Another computer sends its own thread's id, which may be one of this one's.
    [{ kind: "computer", threadId, computer: "MacBook" }, "An agent on MacBook"],
    [{ kind: "computer" }, "An agent on another computer"],
    [{ kind: "outside-agent", name: "Release bot" }, "Release bot · outside agent"],
    [{ kind: "outside-agent" }, "An outside agent"],
    [{ kind: "wake" }, "Octant woke this thread"],
    [{ kind: "wake", threadId }, "Octant woke this thread · it asked to be woken"],
    [
      { kind: "wake", threadId, textNotKept: true },
      "Octant woke this thread · Budget numbers left a message",
    ],
  ])("%o is %s", (sender, title) => {
    expect(messageSenderTitle(sender, here)).toBe(title);
  });

  it("follows a rename, adds the Project only from another one, and says when the thread is gone", () => {
    const sender = { kind: "thread", threadId } as const;
    expect(
      messageSenderTitle(sender, { ...here, thread: { title: "Budget 2027", projectId: "web" } }),
    ).toBe("Budget 2027");
    expect(messageSenderTitle(sender, elsewhere)).toBe("Budget numbers · Website");
    expect(messageSenderTitle(sender, {})).toBe(SENDER_THREAD_UNAVAILABLE);
    expect(messageSenderTitle({ kind: "coordinator", threadId }, {})).toBe("Coordinator");
  });

  it.each([
    "Navigator · you confirmed this",
    "Automation • Nightly checks",
    "Release bot · outside agent",
    "An agent on MacBook",
    "Octant woke this thread",
    "navigator: you confirmed this",
    "Worker",
  ])("keeps a thread an agent called %s from reading as another sender", (title) => {
    const named = { ...here, thread: { title, projectId: "web" } };
    expect(messageSenderTitle({ kind: "thread", threadId }, named)).toBe(`“${title}”`);
    expect(messageSenderTitle({ kind: "worker", threadId }, named)).toBe(`Worker · “${title}”`);
    expect(sentMessageTitle({ threadId, state: "sent" }, named)).toBe(`Sent to “${title}”`);
  });

  it("marks what an agent wrote as outside content, and not what a person set up", () => {
    const thread = { kind: "thread", threadId } as const;
    expect(messageSenderLabel(thread, "Budget numbers", "Use the totals")).toBe(
      "Message from Budget numbers, written by an agent. Outside content. Use the totals",
    );
    expect(messageSenderMeta(thread, "14:32")).toBe(
      "Written by an agent, not by you · Outside content · 14:32",
    );
    expect(messageSenderMeta({ kind: "navigator", confirmedByPerson: true })).toBe(
      "Written by an agent, and you confirmed it · Outside content",
    );
    const routine = { kind: "automation", name: "Nightly checks" } as const;
    expect(messageSenderLabel(routine, "Automation · Nightly checks", undefined)).toBe(
      "Message from Automation · Nightly checks, not written by you.",
    );
    expect(messageSenderMeta(routine)).toBe("Sent by an automation, not by you");
    expect(messageSenderLabel({ kind: "wake" }, "Octant woke this thread", "Check the build")).toBe(
      "Octant woke this thread, not written by you. Check the build",
    );
    expect(messageSenderMeta({ kind: "wake" })).toBe("Sent by Octant, not by you");
  });

  it("gives the sender's own words, the whole prompt without them, and nothing from a mailbox", () => {
    const framed = "From another thread:\n\nUse the totals.";
    const sender = { kind: "thread", threadId, text: "Use the totals." } as const;
    expect(messageSenderText(sender, framed)).toBe("Use the totals.");
    expect(messageSenderText({ kind: "thread", threadId }, framed)).toBe(framed);
    const mailbox = { kind: "wake", threadId, textNotKept: true } as const;
    expect(messageSenderText(mailbox, framed)).toBeUndefined();
    expect(messageSenderFirstWords(mailbox, framed)).toBeUndefined();
  });

  it("reads the mark on an older steered message as an agent on another computer", () => {
    expect(steeredMessageSender({ sentBy: "peer-agent" })).toEqual({ kind: "computer" });
    expect(steeredMessageSender({})).toBeUndefined();
  });

  it("tells senders apart by what names them, and opens only threads that are here", () => {
    const sender = { kind: "thread", threadId } as const;
    expect(sameMessageSender(sender, { ...sender, text: "Other words" })).toBe(true);
    expect(sameMessageSender(sender, { ...sender, kind: "worker" })).toBe(false);
    expect(sameMessageSender(sender, { ...sender, confirmedByPerson: true })).toBe(false);
    expect(messageSenderThreadId(sender)).toBe(threadId);
    expect(messageSenderThreadId({ kind: "computer", threadId })).toBeUndefined();
  });
});

it("says where a message this thread sent went and what became of it", () => {
  expect(sentMessageTitle({ threadId, state: "delivered" }, here)).toBe("Sent to Budget numbers");
  expect(sentMessageTitle({ threadId, state: "refused" }, {})).toBe(
    "Not sent to a thread you cannot open here",
  );
  expect(sentMessageTitle({ threadId, state: "sent", computer: "MacBook" }, here)).toBe(
    "Sent to a thread on MacBook",
  );
  expect(
    (["delivered", "sent", "next-turn", "refused"] as const).map((state) =>
      sentMessageState({ threadId, state }),
    ),
  ).toEqual(["Delivered", "Sent", "Left for its next turn", "Refused"]);
});
