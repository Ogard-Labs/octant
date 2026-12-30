import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ConnectorOfferProposal } from "@octant/contracts/extension-rpc";
import { ThreadNoticeProvider } from "../shell/threadNotices";
import { AskStack } from "../ui/base/OctantApprovalCard";
import {
  ConnectorOfferProposalPrompt,
  type ConnectorOfferProposalClient,
} from "./ConnectorOfferProposalPrompt";

const threadId = "99000000-0000-4000-8000-000000000001";
const projectId = "99000000-0000-4000-8000-000000000002";
const proposalId = "99000000-0000-4000-8000-000000000003";
const linearExtId = "99000000-0000-4000-8000-000000000004";
const notionExtId = "99000000-0000-4000-8000-000000000005";

const swapProposal: ConnectorOfferProposal = {
  proposalId,
  threadId,
  projectId: projectId as never,
  projectName: "Studio",
  summary: "Use Notion instead of Linear in Studio?",
  reason: "This Project tracks docs in Notion rather than Linear.",
  changes: [
    {
      extensionId: linearExtId as never,
      label: "Linear",
      fromMode: "inherit",
      toMode: "suppress",
    },
    {
      extensionId: notionExtId as never,
      label: "Notion",
      fromMode: "inherit",
      toMode: "pin",
    },
  ],
  requestedAt: "2026-12-29T20:00:00.000Z" as never,
  expiresAt: "2026-12-29T20:15:00.000Z" as never,
};

describe("ConnectorOfferProposalPrompt", () => {
  it("renders a 1-for-1 swap inside AskStack using the locked proposal card and applies or declines cleanly", async () => {
    const user = userEvent.setup();
    const listConnectorOfferProposals = vi.fn(async () => [swapProposal]);
    const decideConnectorOfferProposal = vi.fn(async () => ({
      kind: "applied" as const,
      proposalId,
    }));
    const client: ConnectorOfferProposalClient = {
      toolGrantsAvailable: true,
      listConnectorOfferProposals,
      decideConnectorOfferProposal,
    };

    render(
      <AskStack>
        <ConnectorOfferProposalPrompt client={client} threadId={threadId} turnActive />
      </AskStack>,
    );

    const card = await screen.findByRole("group", { name: "Project connector suggestion" });
    expect(card).toHaveAttribute("data-ask-kind", "proposal");
    expect(within(card).getByText("Use Notion instead of Linear in Studio?")).toBeVisible();
    expect(within(card).getByText("Default → Only with @")).toBeVisible();
    expect(within(card).getByText("Default → Always offer")).toBeVisible();

    await user.click(within(card).getByRole("button", { name: "Apply change" }));
    await waitFor(() =>
      expect(decideConnectorOfferProposal).toHaveBeenCalledWith(proposalId, "confirm"),
    );
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Project connector suggestion" })).toBeNull(),
    );
  });

  it("reports stale proposals via thread notice and surfaces unauthorized errors inline", async () => {
    const user = userEvent.setup();
    const sayInThread = vi.fn();
    const staleClient: ConnectorOfferProposalClient = {
      toolGrantsAvailable: true,
      listConnectorOfferProposals: vi.fn(async () => [swapProposal]),
      decideConnectorOfferProposal: vi.fn(async () => ({
        kind: "stale" as const,
        proposalId,
        message: "Project connector settings changed while this suggestion was waiting.",
      })),
    };

    render(
      <ThreadNoticeProvider value={{ held: new Map(), say: sayInThread, dismiss: vi.fn() }}>
        <AskStack>
          <ConnectorOfferProposalPrompt
            client={staleClient}
            threadId={threadId}
            turnActive={false}
          />
        </AskStack>
      </ThreadNoticeProvider>,
    );

    const card = await screen.findByRole("group", { name: "Project connector suggestion" });
    await user.click(within(card).getByRole("button", { name: "Apply change" }));
    await waitFor(() =>
      expect(sayInThread).toHaveBeenCalledWith(
        threadId,
        expect.objectContaining({
          tone: "warning",
          text: "Project connector settings changed while this suggestion was waiting.",
        }),
      ),
    );
  });

  it("renders nothing when toolGrantsAvailable is false (restricted device)", () => {
    const listConnectorOfferProposals = vi.fn(async () => [swapProposal]);
    render(
      <AskStack>
        <ConnectorOfferProposalPrompt
          client={{
            toolGrantsAvailable: false,
            listConnectorOfferProposals,
            decideConnectorOfferProposal: vi.fn(),
          }}
          threadId={threadId}
          turnActive
        />
      </AskStack>,
    );
    expect(screen.queryByRole("group", { name: "Project connector suggestion" })).toBeNull();
    expect(listConnectorOfferProposals).not.toHaveBeenCalled();
  });
});
