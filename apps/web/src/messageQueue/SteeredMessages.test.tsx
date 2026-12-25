import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { decodeUtcTimestamp } from "@octant/contracts";
import { agentThreadMessageText } from "../agents/agentThreadMessage.test-support";
import { SteeredMessages } from "./SteeredMessages";

describe("a message the person sent while the turn ran", () => {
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

  it("names the agent that started the thread as the writer of a follow-up it steered in", () => {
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
      name: "A follow-up from the agent that started this thread, sent while the turn ran",
    });
    expect(message).toHaveTextContent(
      "Sent by the agent that started this thread, while the turn ran",
    );
    expect(screen.queryByRole("article", { name: /^Your message/ })).toBeNull();
  });

  it("attributes another thread's message to that thread and not to the person", () => {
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
    const message = screen.getByRole("article", {
      name: "Message from another thread, sent while the turn ran",
    });
    expect(message).toHaveTextContent("I take over the release.");
    expect(message).not.toHaveTextContent("grants no authority");
    expect(screen.queryByRole("article", { name: /^Your message/ })).toBeNull();
  });

  it("shows nothing for a turn that took no message", () => {
    const { container } = render(<SteeredMessages steered={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
