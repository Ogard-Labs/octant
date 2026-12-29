import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeAggregateVersion,
  decodeBindingRevisionId,
  decodeHostId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeUtcTimestamp,
  decodeWorkCoordinatorProposalId,
  decodeThreadWithFolderGrant,
  decodeThreadId,
  type WorkCoordinatorView,
  type ThreadWithFolderGrant,
  type ThreadId,
} from "@octant/contracts";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import {
  finishWorkCoordinatorAttempt,
  reserveWorkCoordinatorAttempt,
  type WorkCoordinatorProposalEntry,
} from "./workCoordinatorProposalAttempt";
import { WorkCoordinatorProposalCards } from "./WorkCoordinatorProposalCards";
import { WorkProjectCoordinator } from "./WorkProjectCoordinator";

const now = decodeUtcTimestamp("2026-12-11T12:00:00.000Z");
const projectId = decodeProjectId("11000000-0000-4000-8000-000000000001");
const coordinatorId = decodeThreadId("22000000-0000-4000-8000-000000000001");
const workerId = decodeThreadId("22000000-0000-4000-8000-000000000002");
const proposalId = decodeWorkCoordinatorProposalId("33000000-0000-4000-8000-000000000001");
const providerId = decodeProviderInstanceId("44000000-0000-4000-8000-000000000001");
const modelId = decodeProviderModelId("model-a");
const bindingId = decodeBindingRevisionId("55000000-0000-4000-8000-000000000001");
const hostId = decodeHostId("local");

function makeThread(
  id: ThreadId,
  title: string,
  extra: Partial<Parameters<typeof decodeThreadWithFolderGrant>[0]> = {},
): ThreadWithFolderGrant {
  return decodeThreadWithFolderGrant({
    id,
    projectId,
    title,
    lifecycle: "active",
    providerInstanceId: providerId,
    modelId,
    bindingRevisionId: bindingId,
    workingDirectory: ".",
    access: "auto-accept-edits",
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...extra,
  });
}

function pendingProposalEntry(): WorkCoordinatorProposalEntry {
  return {
    proposal: {
      id: proposalId,
      projectId,
      coordinatorThreadId: coordinatorId,
      title: "Draft launch FAQ",
      intent: "Summarize the release notes into a concise FAQ.",
      rationale: "Keeps the coordinator thread focused on overall tracking.",
      workerOptions: { access: "auto-accept-edits" },
      status: "pending",
      proposedAt: now,
    },
    proposalVersion: decodeAggregateVersion(1),
  };
}

afterEach(() => {
  cleanup();
  try {
    globalThis.sessionStorage.clear();
  } catch {
    // Ignore when storage is absent.
  }
});

describe("WorkProjectCoordinator", () => {
  it("designates a folder thread as coordinator, lists active workers, and opens a worker in one click", async () => {
    const user = userEvent.setup();
    const coordinatorThread = makeThread(coordinatorId, "Launch hub");
    const workerThread = makeThread(workerId, "Pricing summary", {
      coordinatorThreadId: coordinatorId,
    });
    let currentView: WorkCoordinatorView = {
      designation: { kind: "none", projectId, updatedAt: now },
      designationVersion: decodeAggregateVersion(0),
      proposals: [],
    };
    const readCoordinator = vi.fn(async () => currentView);
    const executeCoordinator = vi.fn(async (command) => {
      if (command.kind === "designate-work-coordinator-thread") {
        currentView = {
          designation: {
            kind: "designated",
            projectId,
            coordinatorThreadId: command.threadId,
            designatedAt: now,
          },
          designationVersion: decodeAggregateVersion(1),
          proposals: [],
        };
        return {
          status: "designated" as const,
          designation: currentView.designation,
          designationVersion: decodeAggregateVersion(1),
        };
      }
      currentView = {
        designation: { kind: "none", projectId, updatedAt: now },
        designationVersion: decodeAggregateVersion(2),
        proposals: [],
      };
      return {
        status: "undesignated" as const,
        designation: currentView.designation,
        designationVersion: decodeAggregateVersion(2),
      };
    });
    const onOpenThread = vi.fn();
    const navigationRows: ReadonlyArray<ThreadNavigationItem> = [
      {
        threadId: String(coordinatorId),
        title: coordinatorThread.title,
        projectId: String(projectId),
        providerInstanceId: String(providerId),
        modelId: String(modelId),
        coordinator: true,
        updatedAt: now,
      },
      {
        threadId: String(workerId),
        title: workerThread.title,
        projectId: String(projectId),
        providerInstanceId: String(providerId),
        modelId: String(modelId),
        coordinatorThreadId: String(coordinatorId),
        activity: "working",
        updatedAt: now,
      },
    ];

    render(
      <WorkProjectCoordinator
        client={{
          readCoordinator,
          executeCoordinator,
          executeCoordinatorProposal: vi.fn(),
        }}
        hostId={hostId}
        navigationRows={navigationRows}
        onOpenThread={onOpenThread}
        projectId={projectId}
        threads={[coordinatorThread, workerThread]}
      />,
    );

    // Expand the calm inspector row.
    const toggle = await screen.findByRole("button", { name: /Coordinator and workers/i });
    await user.click(toggle);

    // Choose Launch hub as the coordinator.
    expect(toggle).toHaveAccessibleDescription(
      "Choose a thread to coordinate workers in this Project",
    );
    await user.click(await screen.findByRole("button", { name: "Use this thread" }));

    expect(executeCoordinator).toHaveBeenCalledWith({
      kind: "designate-work-coordinator-thread",
      projectId,
      threadId: coordinatorId,
      expectedVersion: 0,
    });

    // Workers section shows the running worker and opens it in one click.
    const workerButton = await screen.findByRole("button", { name: /Worker Pricing summary/i });
    await user.click(workerButton);
    expect(onOpenThread).toHaveBeenCalledWith(workerId, "Pricing summary");

    // The coordinator stops being one as cleanly.
    const stop = screen.getByRole("button", { name: "Stop using it as the coordinator" });
    expect(stop).toHaveTextContent("Stop using it");
    await user.click(stop);
    expect(executeCoordinator).toHaveBeenLastCalledWith({
      kind: "undesignate-work-coordinator-thread",
      projectId,
      expectedVersion: 1,
    });
  });

  it("auto-opens for pending proposals, approves and starts the worker, and declines cleanly", async () => {
    const user = userEvent.setup();
    const coordinatorThread = makeThread(coordinatorId, "Launch hub");
    const proposedProviderId = decodeProviderInstanceId("44000000-0000-4000-8000-000000000099");
    const proposedModelId = decodeProviderModelId("model-proposed");
    const baseEntry = pendingProposalEntry();
    const entry: WorkCoordinatorProposalEntry = {
      ...baseEntry,
      proposal: {
        ...baseEntry.proposal,
        workerOptions: {
          access: "auto-accept-edits",
          providerInstanceId: proposedProviderId,
          modelId: proposedModelId,
        },
      },
    };
    let currentView: WorkCoordinatorView = {
      designation: {
        kind: "designated",
        projectId,
        coordinatorThreadId: coordinatorId,
        designatedAt: now,
      },
      designationVersion: decodeAggregateVersion(1),
      proposals: [entry],
    };

    const executeCoordinatorProposal = vi.fn(async (command) => {
      if (command.kind === "confirm-work-coordinator-proposal") {
        const created = makeThread(command.creation.threadId, command.creation.title, {
          coordinatorThreadId: coordinatorId,
          access: command.creation.access ?? "ask-first",
        });
        const confirmedProposal = {
          ...entry.proposal,
          status: "confirmed" as const,
          resolvedAt: now,
          createdThreadId: created.id,
        };
        currentView = {
          ...currentView,
          proposals: [
            {
              proposal: confirmedProposal,
              proposalVersion: decodeAggregateVersion(3),
            },
          ],
        };
        return {
          status: "confirmed" as const,
          proposal: confirmedProposal,
          creation: { kind: "thread-created" as const, thread: created },
        };
      }
      const declinedProposal = {
        ...entry.proposal,
        status: "declined" as const,
        resolvedAt: now,
      };
      currentView = {
        ...currentView,
        proposals: [
          {
            proposal: declinedProposal,
            proposalVersion: decodeAggregateVersion(2),
          },
        ],
      };
      return {
        status: "declined" as const,
        proposal: declinedProposal,
      };
    });

    const startFirstTurn = vi.fn(async () => ({ kind: "accepted" as const }) as never);
    const onOpenThread = vi.fn();

    render(
      <WorkProjectCoordinator
        client={{
          readCoordinator: vi.fn(async () => currentView),
          executeCoordinator: vi.fn(),
          executeCoordinatorProposal,
        }}
        hostId={hostId}
        onOpenThread={onOpenThread}
        projectId={projectId}
        threads={[coordinatorThread]}
        turnClient={{ startFirstTurn }}
      />,
    );

    // Inspector opens automatically while a proposal awaits decision.
    const approveBtn = await screen.findByRole("button", { name: "Approve and start" });
    await user.click(approveBtn);

    await waitFor(() => expect(executeCoordinatorProposal).toHaveBeenCalledOnce());
    expect(executeCoordinatorProposal).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "confirm-work-coordinator-proposal",
        proposalId,
        expectedVersion: 1,
        creation: expect.objectContaining({
          providerInstanceId: proposedProviderId,
          modelId: proposedModelId,
        }),
      }),
    );
    await waitFor(() => expect(startFirstTurn).toHaveBeenCalledOnce());
    expect(startFirstTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.folder.startTurn,
        prompt: entry.proposal.intent,
      }),
    );

    const openWorkerBtn = await screen.findByRole("button", { name: "Open worker" });
    await user.click(openWorkerBtn);
    expect(onOpenThread).toHaveBeenCalledOnce();
  });
});

describe("WorkCoordinatorProposalCards", () => {
  it("declines a pending proposal from the coordinator composer stack and blocks duplicate decisions while an attempt is unresolved", async () => {
    const user = userEvent.setup();
    const coordinatorThread = makeThread(coordinatorId, "Launch hub");
    const entry = pendingProposalEntry();
    let currentView: WorkCoordinatorView = {
      designation: {
        kind: "designated",
        projectId,
        coordinatorThreadId: coordinatorId,
        designatedAt: now,
      },
      designationVersion: decodeAggregateVersion(1),
      proposals: [entry],
    };

    const executeCoordinatorProposal = vi.fn(async () => {
      const declinedProposal = {
        ...entry.proposal,
        status: "declined" as const,
        resolvedAt: now,
      };
      currentView = {
        ...currentView,
        proposals: [
          {
            proposal: declinedProposal,
            proposalVersion: decodeAggregateVersion(2),
          },
        ],
      };
      return {
        status: "declined" as const,
        proposal: declinedProposal,
      };
    });

    // First verify an unresolved stored attempt blocks Approve and Decline.
    reserveWorkCoordinatorAttempt(entry, workerId);
    const { unmount } = render(
      <WorkCoordinatorProposalCards
        client={{
          readCoordinator: vi.fn(async () => currentView),
          executeCoordinator: vi.fn(),
          executeCoordinatorProposal,
        }}
        coordinatorThread={coordinatorThread}
        hostId={hostId}
        onOpenThread={vi.fn()}
        projectId={projectId}
      />,
    );

    const blockedApprove = await screen.findByRole("button", { name: "Approve and start" });
    expect(blockedApprove).toBeDisabled();
    expect(screen.getByRole("button", { name: "Inspect submitted thread" })).toBeEnabled();
    unmount();
    finishWorkCoordinatorAttempt(entry);

    // Without a blocked attempt, Decline settles the proposal cleanly.
    render(
      <WorkCoordinatorProposalCards
        client={{
          readCoordinator: vi.fn(async () => currentView),
          executeCoordinator: vi.fn(),
          executeCoordinatorProposal,
        }}
        coordinatorThread={coordinatorThread}
        hostId={hostId}
        onOpenThread={vi.fn()}
        projectId={projectId}
      />,
    );

    const declineBtn = await screen.findByRole("button", { name: "Decline" });
    await user.click(declineBtn);
    await waitFor(() =>
      expect(executeCoordinatorProposal).toHaveBeenCalledWith({
        kind: "decline-work-coordinator-proposal",
        proposalId,
        expectedVersion: 1,
      }),
    );
  });
});
