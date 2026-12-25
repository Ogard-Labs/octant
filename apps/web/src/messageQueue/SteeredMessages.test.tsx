import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { decodeUtcTimestamp } from "@octant/contracts";
import { agentThreadMessageText } from "../agents/agentThreadMessage.test-support";
import { SteeredMessages } from "./SteeredMessages";

describe("a message sent while the turn ran", () => {
  it("shows as the person's message inside that turn, labelled as sent while it ran", () => {
    render(
      <SteeredMessages
        steered={[
          {
            messageId: "92000000-0000-4000-8000-000000000041",
            body: "Use the staging database instead.",
            steeredAt: decodeUtcTimestamp("2026-11-21T12:00:00.000Z"),
          },
        ]}
      />,
    );
    const message = screen.getByRole("article", { name: "Your message, sent while the turn ran" });
    expect(message).toHaveTextContent("Sent while the turn ran");
    expect(message).toHaveTextContent("Use the staging database instead.");
  });

  it("names an agent on another computer for a message from before senders were kept", async () => {
    render(
      <SteeredMessages
        steered={[
          {
            messageId: "92000000-0000-4000-8000-000000000042",
            body: "Skip the drafts.",
            steeredAt: decodeUtcTimestamp("2026-11-21T12:00:00.000Z"),
            sentBy: "peer-agent",
          },
        ]}
      />,
    );
    const message = screen.getByRole("article", {
      name: "Message from an agent on another computer",
    });
    expect(
      await within(message).findByRole("button", {
        name: "Message from an agent on another computer, written by an agent. Outside content. Skip the drafts. Sent while the turn ran.",
      }),
    ).toBeVisible();
    expect(screen.queryByRole("article", { name: /^Your message/ })).toBeNull();
  });

  it("folds more than three in a row from one sender under how many there are, and none across the person's", async () => {
    const entry = (n: number, own = false) => ({
      messageId: `92000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`,
      body: `Note ${String(n)}`,
      steeredAt: decodeUtcTimestamp("2026-11-21T12:00:00.000Z"),
      ...(own ? {} : { sender: { kind: "outside-agent" as const, name: "Release bot" } }),
    });
    render(
      <SteeredMessages
        steered={[entry(1), entry(2), entry(3), entry(4), entry(5, true), entry(6)]}
      />,
    );
    const run = await screen.findByRole("button", {
      name: "4 messages from Release bot · outside agent, written by an agent. Outside content.",
    });
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getByRole("article", { name: /^Your message/ })).toHaveTextContent("Note 5");
    expect(screen.queryByText("Note 2")).toBeNull();
    await userEvent.click(run);
    expect(screen.getAllByRole("button", { name: /Note [1-4]/ })).toHaveLength(4);
  });

  it("attributes another thread's message to that thread and not to the person", async () => {
    render(
      <SteeredMessages
        steered={[
          {
            messageId: "92000000-0000-4000-8000-000000000043",
            body: agentThreadMessageText("I take over the release."),
            steeredAt: decodeUtcTimestamp("2026-11-21T12:00:00.000Z"),
          },
        ]}
      />,
    );
    const message = screen.getByRole("article", { name: "Message from another thread" });
    expect(
      await within(message).findByRole("button", {
        name: "Message from another thread, written by an agent. Outside content. I take over the release. Sent while the turn ran.",
      }),
    ).toBeVisible();
    expect(message).not.toHaveTextContent("grants no authority");
    expect(screen.queryByRole("article", { name: /^Your message/ })).toBeNull();
  });

  it("shows nothing for a turn that took no message", () => {
    const { container } = render(<SteeredMessages steered={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
