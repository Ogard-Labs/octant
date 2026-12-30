import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  decodeWorkPromotionProposal,
  decodeWorkPromotionProposalId,
  decodeProjectId,
  type WorkPromotionProposal,
} from "@octant/contracts";
import { WorkPromotionFlow } from "./WorkPromotionFlow";
import type { WorkPromotionController } from "./useWorkPromotionController";

const originProjectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const targetProjectId = decodeProjectId("00000000-0000-4000-8000-000000000903");
const proposalId = decodeWorkPromotionProposalId("00000000-0000-4000-8000-000000000902");

const pendingProposal = decodeWorkPromotionProposal({
  proposalId,
  originProjectId,
  targetCodeProjectId: targetProjectId,
  selectedContext: {
    summary: "Promote the report generator into a CLI",
    artifactRefs: ["artifact-token-a"],
  },
  status: "proposed",
  proposedCodeExecutionPolicy: "approval-gated",
  proposedCodePermissionPersistence: "current-session",
  proposedBy: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000001" },
  proposedAt: "2026-07-22T08:00:00.000Z",
  version: 1,
});

describe("WorkPromotionFlow", () => {
  it("requires explicit approve or dismiss and never switches mode silently", async () => {
    const user = userEvent.setup();
    const propose = vi.fn(async () => pendingProposal);
    const approve = vi.fn(async (): Promise<WorkPromotionProposal> =>
      decodeWorkPromotionProposal({
        ...pendingProposal,
        status: "approved",
        decidedAt: "2026-07-22T08:05:00.000Z",
        linkedCheckoutThreadId: "00000000-0000-4000-8000-000000000910",
        version: 2,
      }),
    );
    const dismiss = vi.fn(async () => true);
    const onOpenLinkedCheckoutThread = vi.fn();
    const deliveryTarget = {
      branchIntent: "feature/authoritative",
      remoteName: "origin",
      proposedBaseRepository: "octocat/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr" as const,
      confirmedAt: "2026-07-22T08:00:00.000Z" as never,
    };
    const controller: WorkPromotionController = {
      pendingProposals: [pendingProposal],
      availableArtifactRefs: ["artifact-token-a"],
      deliveryTargetsByProject: new Map([[String(targetProjectId), deliveryTarget]]),
      proposing: false,
      reload: vi.fn(async () => undefined),
      propose,
      approve,
      dismiss,
    };

    render(
      <WorkPromotionFlow
        controller={controller}
        originProjectName="Workspace"
        targetCodeProjectLabels={[{ id: targetProjectId, name: "Repository" }]}
        providerChoices={[
          {
            instanceId: "10000000-0000-4000-8000-000000000001" as never,
            modelId: "model-a" as never,
            label: "Provider A",
          },
        ]}
        onOpenLinkedCheckoutThread={onOpenLinkedCheckoutThread}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Continue in another Project/ }));
    expect(screen.getByText(/You can approve or dismiss the proposed thread/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Propose a linked thread" }));
    expect(propose).toHaveBeenCalled();
    expect(onOpenLinkedCheckoutThread).not.toHaveBeenCalled();

    // The second press of a double click may land on another proposal's answer.
    for (const name of ["Approve", "Dismiss"])
      fireEvent.click(screen.getByRole("button", { name }), { detail: 2 });
    expect(approve).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(approve).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryTarget,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Open linked thread" }));
    expect(onOpenLinkedCheckoutThread).toHaveBeenCalledWith(
      pendingProposal.linkedCheckoutThreadId ?? "00000000-0000-4000-8000-000000000910",
      pendingProposal.selectedContext.summary,
      targetProjectId,
    );

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(dismiss).toHaveBeenCalled();
  });

  it.each(["artifact", "project"] as const)(
    "explains a missing %s and disables proposal submission",
    async (missing) => {
      const propose = vi.fn(async () => pendingProposal);
      const controller: WorkPromotionController = {
        pendingProposals: [],
        availableArtifactRefs: missing === "artifact" ? [] : ["artifact-token-a"],
        deliveryTargetsByProject: new Map(),
        proposing: false,
        reload: vi.fn(async () => undefined),
        propose,
        approve: vi.fn(async () => undefined),
        dismiss: vi.fn(async () => true),
      };

      render(
        <WorkPromotionFlow
          controller={controller}
          originProjectName="Workspace"
          targetCodeProjectLabels={
            missing === "project" ? [] : [{ id: targetProjectId, name: "Repository" }]
          }
          providerChoices={[]}
        />,
      );

      expect(screen.queryByRole("button", { name: "Propose a linked thread" })).toBeNull();
      expect(propose).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: /Continue in another Project/ }));
      const proposal = document.body;
      expect(within(proposal).getByRole("status")).toHaveTextContent(
        missing === "artifact"
          ? "No artifact to hand over yetAsk a thread in this Project to write one, then propose."
          : "No active destination ProjectAdd a destination Project from the sidebar, then propose.",
      );
      expect(
        screen.queryByRole("combobox", {
          name: missing === "artifact" ? "Selected artifact" : "Destination Project",
        }),
      ).toBeNull();
      expect(
        screen.getByRole("combobox", {
          name: missing === "artifact" ? "Destination Project" : "Selected artifact",
        }),
      ).toBeEnabled();
      expect(propose).not.toHaveBeenCalled();
    },
  );

  it("fails closed when the target checkout Project has no Git binding", async () => {
    const user = userEvent.setup();
    const approve = vi.fn(async () => undefined);
    const controller: WorkPromotionController = {
      pendingProposals: [pendingProposal],
      availableArtifactRefs: ["artifact-token-a"],
      deliveryTargetsByProject: new Map(),
      proposing: false,
      reload: vi.fn(async () => undefined),
      propose: vi.fn(async () => undefined),
      approve,
      dismiss: vi.fn(async () => false),
    };

    render(
      <WorkPromotionFlow
        controller={controller}
        originProjectName="Workspace"
        targetCodeProjectLabels={[{ id: targetProjectId, name: "Repository" }]}
        providerChoices={[
          {
            instanceId: "10000000-0000-4000-8000-000000000001" as never,
            modelId: "model-a" as never,
            label: "Provider A",
          },
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(approve).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Git branch and remote/i);
  });

  /**
   * Every Code model the host reports may be unusable for Code (chat-only or
   * unverified tools). Approval must say so rather than present an empty
   * provider list whose Approve button silently does nothing.
   */
  it("says no usable Code model is available instead of approving with none", async () => {
    const user = userEvent.setup();
    const approve = vi.fn(async () => undefined);
    const controller: WorkPromotionController = {
      pendingProposals: [pendingProposal],
      availableArtifactRefs: ["artifact-token-a"],
      deliveryTargetsByProject: new Map([
        [
          String(targetProjectId),
          {
            branchIntent: "feature/authoritative",
            remoteName: "origin",
            proposedBaseRepository: "octocat/octant",
            proposedBaseBranch: "development",
            outcomeKind: "opened-pr" as const,
            confirmedAt: "2026-07-22T08:00:00.000Z" as never,
          },
        ],
      ]),
      proposing: false,
      reload: vi.fn(async () => undefined),
      propose: vi.fn(async () => undefined),
      approve,
      dismiss: vi.fn(async () => false),
    };

    render(
      <WorkPromotionFlow
        controller={controller}
        originProjectName="Workspace"
        targetCodeProjectLabels={[{ id: targetProjectId, name: "Repository" }]}
        providerChoices={[]}
      />,
    );

    expect(screen.getByText(/Choose a provider with a model that can use tools/i)).toBeVisible();
    const approveButton = screen.getByRole("button", { name: "Approve" });
    expect(approveButton).toBeDisabled();
    await user.click(approveButton);
    expect(approve).not.toHaveBeenCalled();
  });
});
