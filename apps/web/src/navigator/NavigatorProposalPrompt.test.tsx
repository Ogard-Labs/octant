import {
  decodeNavigatorProposal,
  type NavigatorProposal,
  type NavigatorProposalDecisionResult,
} from "@octant/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NavigatorProposalPrompt, type NavigatorProposalClient } from "./NavigatorProposalPrompt";

const navigatorThread = "cc000000-0000-4000-8000-000000000001";

function proposal(action: unknown, overrides: Record<string, unknown> = {}): NavigatorProposal {
  return decodeNavigatorProposal({
    proposalId: "cc000000-0000-4000-8000-000000000010",
    threadId: navigatorThread,
    action,
    requestedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  });
}

const message = {
  kind: "message-thread",
  threadId: "cc000000-0000-4000-8000-000000000002",
  mode: "code",
  threadTitle: "Fix the flaky upload test",
  projectTitle: "Octant",
  message: "Rebase onto main and rerun the suite.",
};

function client(
  proposals: ReadonlyArray<NavigatorProposal>,
  result: NavigatorProposalDecisionResult = { kind: "navigator-proposal-confirmed" },
) {
  return {
    listProposals: vi.fn(async () => proposals),
    decideProposal: vi.fn(async () => result),
  } satisfies NavigatorProposalClient;
}

function prompt(navigator: NavigatorProposalClient) {
  return render(
    <NavigatorProposalPrompt
      className="prompt"
      client={navigator}
      threadId={navigatorThread}
      turnActive
    />,
  );
}

describe("what Navigator asks to do", () => {
  it("shows the thread and the exact message, and sends the person's confirm", async () => {
    const navigator = client([proposal(message)]);
    prompt(navigator);

    expect(await screen.findByText("Send this message to a thread?")).toBeInTheDocument();
    expect(screen.getByText("Fix the flaky upload test · Octant")).toBeInTheDocument();
    expect(screen.getByText("Rebase onto main and rerun the suite.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(navigator.decideProposal).toHaveBeenCalledWith({
      proposalId: "cc000000-0000-4000-8000-000000000010",
      decision: "confirm",
    });
    await waitFor(() =>
      expect(screen.queryByText("Send this message to a thread?")).not.toBeInTheDocument(),
    );
  });

  it("shows a setting's value now and the value asked for, and declines on Decline", async () => {
    const navigator = client(
      [
        proposal({
          kind: "change-setting",
          setting: "streamReplies",
          before: "true",
          after: "false",
        }),
      ],
      { kind: "navigator-proposal-declined" },
    );
    prompt(navigator);

    expect(await screen.findByText("Change the setting streamReplies?")).toBeInTheDocument();
    expect(screen.getByText("Now: true")).toBeInTheDocument();
    expect(screen.getByText("New: false")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Decline" }));

    expect(navigator.decideProposal).toHaveBeenCalledWith(
      expect.objectContaining({ decision: "decline" }),
    );
  });

  it("says why where the card was when the host could not do what was confirmed", async () => {
    const navigator = client(
      [
        proposal({
          kind: "stop-thread",
          threadId: message.threadId,
          mode: "code",
          threadTitle: message.threadTitle,
        }),
      ],
      {
        kind: "navigator-proposal-not-applied",
        message: "The thread could not be stopped.",
      },
    );
    prompt(navigator);

    await userEvent.click(await screen.findByRole("button", { name: "Stop thread" }));

    expect(await screen.findByText("The thread could not be stopped.")).toBeInTheDocument();
  });

  it("shows the Project, the title and the first message of a thread Navigator asks to start", async () => {
    const navigator = client([
      proposal({
        kind: "start-thread",
        projectId: "cc000000-0000-4000-8000-000000000003",
        projectTitle: "Octant",
        mode: "code",
        title: "Flaky upload test",
        message: "Find out why the upload test is flaky.",
      }),
    ]);
    prompt(navigator);

    expect(await screen.findByText("Start a thread in this Project?")).toBeInTheDocument();
    expect(screen.getByText("Flaky upload test · Octant")).toBeInTheDocument();
    expect(screen.getByText("Find out why the upload test is flaky.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start thread" })).toBeInTheDocument();
  });

  it("shows nothing for an ask raised in another conversation", async () => {
    const navigator = client([
      proposal(message, { threadId: "cc000000-0000-4000-8000-000000000099" }),
    ]);
    prompt(navigator);

    await waitFor(() => expect(navigator.listProposals).toHaveBeenCalled());
    expect(screen.queryByText("Send this message to a thread?")).not.toBeInTheDocument();
  });
});
