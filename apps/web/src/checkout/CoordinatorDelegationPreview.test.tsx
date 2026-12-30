// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import type {
  CodePlannerView,
  ProjectId,
  ProviderInstanceId,
  ProviderModelId,
  ThreadId,
  ThreadWithCheckout,
  UtcTimestamp,
} from "@octant/contracts";
import type { CoordinatorWorkspaceGraphSnapshot } from "@octant/contracts/coordinator-delegation-graph";
import type { PickerGroup } from "@octant/domain";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { batchApprovalResult } from "./approveAsProposed";
import { CoordinatorDelegationPreview } from "./CoordinatorDelegationPreview";

afterEach(() => {
  cleanup();
});

const NOW = "2026-12-29T12:00:00.000Z" as UtcTimestamp;
const PROJECT_ID = "10000000-0000-4000-8000-000000000001" as ProjectId;
const COORD_ID = "20000000-0000-4000-8000-000000000001" as ThreadId;
const BUILD_ID = "20000000-0000-4000-8000-000000000010" as ThreadId;
const SITE_PROPOSAL_ID = "30000000-0000-4000-8000-000000000001";
const NOTES_PROPOSAL_ID = "30000000-0000-4000-8000-000000000002";
const REVIEW_PROPOSAL_ID = "30000000-0000-4000-8000-000000000003";
const PROVIDER_ANTHROPIC = "50000000-0000-4000-8000-000000000001" as ProviderInstanceId;
const PROVIDER_OPENAI = "50000000-0000-4000-8000-000000000002" as ProviderInstanceId;
const PROVIDER_LOCAL = "50000000-0000-4000-8000-000000000003" as ProviderInstanceId;

const coordinatorThread = {
  id: COORD_ID,
  projectId: PROJECT_ID,
  bindingRevisionId: "70000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: "40000000-0000-4000-8000-000000000001",
  title: "Release 2.0",
  lifecycle: "active",
  providerInstanceId: PROVIDER_ANTHROPIC,
  modelId: "claude-sonnet-4-6" as ProviderModelId,
  executionPolicy: "auto-accept-edits",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "octant/release-2",
    remoteName: "origin",
    proposedBaseRepository: "octo/release",
    proposedBaseBranch: "main",
    outcomeKind: "local-implementation",
    confirmedAt: NOW,
  },
  coordinator: true,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
} as unknown as ThreadWithCheckout;

const buildWorker = {
  ...coordinatorThread,
  id: BUILD_ID,
  title: "Build release candidate",
  coordinator: undefined,
  coordinatorThreadId: COORD_ID,
  markedDoneAt: NOW,
} as unknown as ThreadWithCheckout;

const providerGroups: ReadonlyArray<PickerGroup> = [
  {
    instance: {
      id: PROVIDER_ANTHROPIC,
      displayName: "Anthropic",
      driverKind: "anthropic",
    } as never,
    runtime: "provider",
    readiness: "ready",
    driverLabel: "Anthropic",
    endpointHost: undefined,
    executionHost: "local",
    sections: [
      {
        id: "tool-capable",
        label: "Models",
        models: [
          {
            model: {
              id: "claude-opus-4-6" as ProviderModelId,
              displayName: "Claude Opus 4.6",
            } as never,
            badges: [],
            toolCapable: true,
          },
          {
            model: {
              id: "claude-sonnet-4-6" as ProviderModelId,
              displayName: "Claude Sonnet 4.6",
            } as never,
            badges: [],
            toolCapable: true,
          },
        ],
      },
    ],
  },
  {
    instance: {
      id: PROVIDER_OPENAI,
      displayName: "OpenAI",
      driverKind: "openai",
    } as never,
    runtime: "provider",
    readiness: "ready",
    driverLabel: "OpenAI",
    endpointHost: undefined,
    executionHost: "local",
    sections: [
      {
        id: "tool-capable",
        label: "Models",
        models: [
          {
            model: {
              id: "gpt-5" as ProviderModelId,
              displayName: "GPT-5",
            } as never,
            badges: [],
            toolCapable: true,
          },
        ],
      },
    ],
  },
  {
    instance: {
      id: PROVIDER_LOCAL,
      displayName: "Ollama",
      driverKind: "ollama",
    } as never,
    runtime: "octant-harness",
    readiness: "ready",
    driverLabel: "Ollama",
    endpointHost: undefined,
    executionHost: "local",
    sections: [
      {
        id: "tool-capable",
        label: "Local",
        models: [
          {
            model: {
              id: "qwen2.5-coder:32b" as ProviderModelId,
              displayName: "Qwen 2.5 Coder 32B",
            } as never,
            badges: [],
            toolCapable: true,
          },
        ],
      },
    ],
  },
];

function release2Proposals(
  overrides?: Partial<Record<"site" | "notes" | "review", Record<string, unknown>>>,
): CodePlannerView["proposals"] {
  return [
    {
      proposalVersion: 1 as never,
      proposal: {
        id: SITE_PROPOSAL_ID as never,
        projectId: PROJECT_ID,
        plannerThreadId: COORD_ID,
        fromCoordinator: true,
        title: "Update site",
        intent: "Update Release 2.0 marketing copy.",
        status: "pending",
        proposedAt: NOW,
        workerOptions: {
          task: "feature",
          size: "normal",
          providerInstanceId: PROVIDER_ANTHROPIC,
          modelId: "claude-opus-4-6" as ProviderModelId,
          modelName: "Claude Opus 4.6",
          executionPolicy: "approval-gated",
          branchBase: "main",
          destinationFolder: "/repo/site",
          after: [BUILD_ID],
          choice: { role: "deep", rank: "main", why: "marketing copy rewrite" },
        },
        ...overrides?.site,
      },
    },
    {
      proposalVersion: 1 as never,
      proposal: {
        id: NOTES_PROPOSAL_ID as never,
        projectId: PROJECT_ID,
        plannerThreadId: COORD_ID,
        fromCoordinator: true,
        title: "Draft release notes",
        intent: "Write Release 2.0 changelog notes.",
        status: "pending",
        proposedAt: NOW,
        workerOptions: {
          task: "docs",
          size: "quick",
          providerInstanceId: PROVIDER_ANTHROPIC,
          modelId: "claude-sonnet-4-6" as ProviderModelId,
          modelName: "Claude Sonnet 4.6",
          executionPolicy: "approval-gated",
          branchBase: "main",
          after: [BUILD_ID],
          choice: { role: "default", rank: "main" },
        },
        ...overrides?.notes,
      },
    },
    {
      proposalVersion: 1 as never,
      proposal: {
        id: REVIEW_PROPOSAL_ID as never,
        projectId: PROJECT_ID,
        plannerThreadId: COORD_ID,
        fromCoordinator: true,
        title: "Independent release review",
        intent: "Review site and notes read-only.",
        status: "pending",
        proposedAt: NOW,
        workerOptions: {
          task: "review",
          size: "normal",
          providerInstanceId: PROVIDER_OPENAI,
          modelId: "gpt-5" as ProviderModelId,
          modelName: "GPT-5",
          executionPolicy: "plan",
          branchBase: "main",
          after: [SITE_PROPOSAL_ID as never, NOTES_PROPOSAL_ID as never],
          choice: { role: "slow", rank: "main", why: "independent provider review" },
        },
        ...overrides?.review,
      },
    },
  ];
}

function makeSnapshot(
  overrides: Partial<CoordinatorWorkspaceGraphSnapshot> = {},
): CoordinatorWorkspaceGraphSnapshot {
  return {
    coordinatorThreadId: COORD_ID,
    projectId: PROJECT_ID,
    startingMode: "propose-for-approval",
    observedAt: NOW,
    earlierSpend: {
      reportedUsd: 0.44,
      reportedWorkerCount: 1,
      apiEquivalentUsd: 0.12,
      apiEquivalentWorkerCount: 1,
      unpricedWorkerCount: 0,
      currency: "USD",
      pricingRevision: "2026-12",
    },
    nodes: [
      {
        assignmentId: String(BUILD_ID),
        kind: "worker",
        status: "settled",
        title: "Build release candidate",
        threadId: BUILD_ID,
        destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
        modelName: "Claude Sonnet 4.6",
        accessLevel: "approval-gated",
      },
    ],
    edges: [],
    fallbackReviews: [],
    doneWhen: [],
    automaticRecords: [],
    ...overrides,
  };
}

describe("CoordinatorDelegationPreview", () => {
  it("runs the Release 2.0 scenario: zero work on inspect, separate earlier spend, no cost stated for proposed work, Plan blocks editing, hold/resume, and mixed batch start+queue", async () => {
    const execute = vi.fn(async (cmd: { readonly kind: string; readonly projectId?: string }) =>
      cmd.kind === "prepare-code-project-checkout"
        ? ({
            kind: "checkout-prepared",
            projectId: cmd.projectId ?? PROJECT_ID,
            bindingRevisionId: coordinatorThread.bindingRevisionId,
            branches: ["main"],
          } as never)
        : ({ kind: "branches-listed", branches: ["main"] } as never),
    );
    const proposalCommands: Array<Record<string, unknown>> = [];
    const executePlannerProposal = vi.fn(async (command: Record<string, unknown>) => {
      proposalCommands.push(command);
      if (command.kind === "edit-planner-work-proposal") {
        if (command.executionPolicy === "plan") {
          return {
            status: "refused",
            reason: "incompatible-access",
            message: "Plan is read-only and cannot edit files for this assignment.",
          } as never;
        }
        return { status: "updated", proposal: {} } as never;
      }
      if (
        command.kind === "hold-planner-work-proposal" ||
        command.kind === "resume-planner-work-proposal"
      ) {
        return { status: "updated", proposal: {} } as never;
      }
      if (command.kind === "queue-planner-work-proposal") {
        return {
          status: "queued",
          proposal: {},
          stagedStartId: "90000000-0000-4000-8000-000000000003",
          waitingFor: [SITE_PROPOSAL_ID, NOTES_PROPOSAL_ID],
        } as never;
      }
      if (command.kind === "confirm-planner-work-proposal") {
        const creation = command.creation as { readonly threadId: string; readonly title: string };
        return {
          status: "confirmed",
          proposal: {},
          creation: {
            kind: "managed-thread-created",
            thread: { ...coordinatorThread, id: creation.threadId, title: creation.title },
          },
        } as never;
      }
      return { status: "declined" } as never;
    });
    const putEvidence = vi.fn(async () => ({
      contentId: "80000000-0000-4000-8000-000000000001",
      digest: "a".repeat(64),
      byteLength: 10,
    })) as never;
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state",
      state: "running",
    })) as never;

    const client = {
      execute,
      executePlannerProposal,
      putEvidence,
      executeOperation,
    };

    const { rerender } = render(
      <CoordinatorDelegationPreview
        client={client}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        defaultOpen
        disabled={false}
        graphSnapshot={makeSnapshot()}
        onBatchNotStarted={vi.fn()}
        onDecide={(action) => void action()}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        projectRoot="/repo"
        proposals={release2Proposals()}
        providerGroups={providerGroups}
        threads={[coordinatorThread, buildWorker]}
      />,
    );

    // Hard line: inspecting/expanding preview launches ZERO workers, checkouts, or models.
    expect(execute).not.toHaveBeenCalled();
    expect(executePlannerProposal).not.toHaveBeenCalled();
    expect(executeOperation).not.toHaveBeenCalled();

    // What earlier workers recorded keeps reported vs API-equivalent distinct.
    const earlier = screen.getByLabelText("Earlier work and spend");
    expect(within(earlier).getByText(/Provider-reported: \$0\.44/i)).toBeVisible();
    expect(within(earlier).getByText(/API-equivalent usage: \$0\.12/i)).toBeVisible();

    // Proposed work states no cost. A figure built from an assumed conversation
    // size was the same for every task of that size.
    expect(screen.queryByLabelText("Proposed extra cost")).toBeNull();
    expect(screen.queryByText(/Est\./)).toBeNull();

    // Parallel starts vs dependent review clearly distinguished.
    expect(
      screen.getByRole("button", { name: "Approve 3 assignments (2 now, 1 queued)" }),
    ).toBeEnabled();

    // Switching Update site to Plan, the read-only level, blocks approval and
    // says why. The choice is named for the level. Strict is a separate
    // protection, so no level is called Strict and choosing one never sends it.
    const user = userEvent.setup();
    const accessTrigger = screen.getByRole("combobox", { name: "Access for Update site" });
    await user.click(accessTrigger);
    const levels = await screen.findAllByRole("option");
    expect(levels.map((option) => option.textContent)).not.toContainEqual(
      expect.stringMatching(/strict/i),
    );
    await user.click(await screen.findByRole("option", { name: "Plan · read-only" }));

    await waitFor(() => {
      expect(
        screen.getAllByText(/Plan is read-only and cannot edit files/i).length,
      ).toBeGreaterThan(0);
    });
    const accessEdits = proposalCommands.filter(
      (command) => command.kind === "edit-planner-work-proposal",
    );
    expect(accessEdits).toHaveLength(1);
    expect(accessEdits[0]).toMatchObject({ executionPolicy: "plan" });
    expect(accessEdits[0]).not.toHaveProperty("strict");
    const approveBtn = screen.getByRole("button", {
      name: /Approve 3 assignments/,
    });
    expect(approveBtn).toHaveAttribute("aria-disabled", "true");

    // Returning to Ask first re-enables approval.
    await user.click(accessTrigger);
    await user.click(await screen.findByRole("option", { name: "Ask first" }));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Approve 3 assignments (2 now, 1 queued)" }),
      ).not.toHaveAttribute("aria-disabled", "true");
    });

    // Another model on Update site changes no stated cost: there is none.
    const updatedProposals = release2Proposals({
      site: {
        workerOptions: {
          task: "feature",
          size: "normal",
          providerInstanceId: PROVIDER_ANTHROPIC,
          modelId: "claude-sonnet-4-6" as ProviderModelId,
          modelName: "Claude Sonnet 4.6",
          executionPolicy: "approval-gated",
          branchBase: "main",
          destinationFolder: "/repo/site",
          after: [BUILD_ID],
        },
      },
    });
    rerender(
      <CoordinatorDelegationPreview
        client={client}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        defaultOpen
        disabled={false}
        graphSnapshot={makeSnapshot()}
        onBatchNotStarted={vi.fn()}
        onDecide={(action) => void action()}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        projectRoot="/repo"
        proposals={updatedProposals}
        providerGroups={providerGroups}
        threads={[coordinatorThread, buildWorker]}
      />,
    );
    expect(screen.queryByLabelText("Proposed extra cost")).toBeNull();

    // Hold plan for review disables approval; Resume re-enables it.
    fireEvent.click(screen.getByRole("button", { name: "Hold plan for review" }));
    await waitFor(() => {
      expect(proposalCommands.filter((c) => c.kind === "hold-planner-work-proposal")).toHaveLength(
        3,
      );
    });

    rerender(
      <CoordinatorDelegationPreview
        client={client}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        defaultOpen
        disabled={false}
        graphSnapshot={makeSnapshot()}
        onBatchNotStarted={vi.fn()}
        onDecide={(action) => void action()}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        projectRoot="/repo"
        proposals={release2Proposals({
          site: { held: { heldAt: NOW } },
          notes: { held: { heldAt: NOW } },
          review: { held: { heldAt: NOW } },
        })}
        providerGroups={providerGroups}
        threads={[coordinatorThread, buildWorker]}
      />,
    );
    expect(screen.getByText(/Plan held for review/i)).toBeVisible();
    expect(screen.getByRole("button", { name: /Approve 3 assignments/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume plan" }));
    await waitFor(() => {
      expect(
        proposalCommands.filter((c) => c.kind === "resume-planner-work-proposal"),
      ).toHaveLength(3);
    });

    // Holding the rest leaves the one already on hold with the reason it had.
    proposalCommands.length = 0;
    rerender(
      <CoordinatorDelegationPreview
        client={client}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        defaultOpen
        disabled={false}
        graphSnapshot={makeSnapshot()}
        onBatchNotStarted={vi.fn()}
        onDecide={(action) => void action()}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        projectRoot="/repo"
        proposals={release2Proposals({
          site: { held: { heldAt: NOW, reason: "The branch name is taken." } },
        })}
        providerGroups={providerGroups}
        threads={[coordinatorThread, buildWorker]}
      />,
    );
    expect(screen.getByText("On hold. The branch name is taken.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Hold plan for review" }));
    await waitFor(() => expect(proposalCommands).toHaveLength(2));

    // Approving starts the 2 parallel assignments and queues the 1 dependent review.
    rerender(
      <CoordinatorDelegationPreview
        client={client}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        defaultOpen
        disabled={false}
        graphSnapshot={makeSnapshot()}
        onBatchNotStarted={vi.fn()}
        onDecide={(action) => void action()}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        projectRoot="/repo"
        proposals={updatedProposals}
        providerGroups={providerGroups}
        threads={[coordinatorThread, buildWorker]}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Approve 3 assignments (2 now, 1 queued)" }),
    );
    await waitFor(() => {
      expect(
        proposalCommands.filter((c) => c.kind === "confirm-planner-work-proposal"),
      ).toHaveLength(2);
      expect(proposalCommands.filter((c) => c.kind === "queue-planner-work-proposal")).toHaveLength(
        1,
      );
    });
  });

  it("states no cost and no missing-price note for a proposed assignment on a local model", () => {
    const localOnly = [
      {
        proposalVersion: 1 as never,
        proposal: {
          id: SITE_PROPOSAL_ID as never,
          projectId: PROJECT_ID,
          plannerThreadId: COORD_ID,
          fromCoordinator: true as const,
          title: "Local refactor",
          intent: "Refactor locally.",
          status: "pending" as const,
          proposedAt: NOW,
          workerOptions: {
            task: "feature" as const,
            providerInstanceId: PROVIDER_LOCAL,
            modelId: "qwen2.5-coder:32b" as ProviderModelId,
            modelName: "Qwen 2.5 Coder 32B",
            executionPolicy: "approval-gated" as const,
          },
        },
      },
    ];
    render(
      <CoordinatorDelegationPreview
        client={{
          execute: vi.fn(),
          executePlannerProposal: vi.fn(),
          putEvidence: vi.fn(),
          executeOperation: vi.fn(),
        }}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        defaultOpen
        disabled={false}
        onBatchNotStarted={vi.fn()}
        onDecide={vi.fn()}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        proposals={localOnly}
        providerGroups={providerGroups}
      />,
    );
    expect(screen.queryByLabelText("Proposed extra cost")).toBeNull();
    expect(screen.getByText("Local refactor")).toBeVisible();
    expect(document.body.textContent).not.toMatch(/\$\d|estimate/i);
  });

  it("offers Decline on a queued assignment and sends one decline for its proposal", async () => {
    const queuedEntry = {
      proposalVersion: 3 as never,
      proposal: {
        id: NOTES_PROPOSAL_ID as never,
        projectId: PROJECT_ID,
        plannerThreadId: COORD_ID,
        fromCoordinator: true as const,
        title: "Draft release notes",
        intent: "Write Release 2.0 changelog notes.",
        status: "queued" as const,
        proposedAt: NOW,
        resolvedAt: NOW,
        stagedStartId: "90000000-0000-4000-8000-000000000031",
        waitingFor: [String(BUILD_ID)],
        workerOptions: {
          task: "docs" as const,
          executionPolicy: "approval-gated" as const,
          after: [BUILD_ID],
        },
      },
    };
    const queuedNode = (assignmentId: string, title: string, proposalId?: string) => ({
      assignmentId,
      kind: "queued" as const,
      status: "queued" as const,
      title,
      ...(proposalId === undefined ? {} : { proposalId }),
      stagedStartId: "90000000-0000-4000-8000-000000000031",
      destination: { projectId: PROJECT_ID, projectName: "Release 2.0", branchBase: "main" },
      accessLevel: "approval-gated" as const,
      waitingReason: {
        kind: "missing-prerequisites" as const,
        message: "Waiting on prerequisites.",
        prerequisiteIds: [String(BUILD_ID)],
      },
    });
    const executePlannerProposal = vi.fn(async () => ({
      status: "declined" as const,
      proposal: { ...queuedEntry.proposal, status: "declined" as const },
    }));
    const decided: Array<{ readonly status: string }> = [];
    render(
      <CoordinatorDelegationPreview
        client={{
          execute: vi.fn(),
          executePlannerProposal: executePlannerProposal as never,
          putEvidence: vi.fn(),
          executeOperation: vi.fn(),
        }}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        defaultOpen
        disabled={false}
        graphSnapshot={makeSnapshot({
          nodes: [
            queuedNode(NOTES_PROPOSAL_ID, "Draft release notes", NOTES_PROPOSAL_ID),
            // Queued by the coordinator on its own. No proposal a person
            // approved, so there is nothing for a person to decline here.
            queuedNode("90000000-0000-4000-8000-000000000032", "Tag the release"),
          ],
        })}
        onBatchNotStarted={vi.fn()}
        onDecide={(action) => {
          void action().then((outcome) => decided.push(outcome));
        }}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        proposals={[]}
        providerGroups={providerGroups}
        queuedProposals={[queuedEntry]}
      />,
    );

    const list = screen.getByRole("list", { name: "Queued and blocked assignments" });
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(list).getByRole("button", { name: "Decline Draft release notes" }));

    await waitFor(() => expect(decided).toEqual([{ status: "declined" }]));
    expect(executePlannerProposal).toHaveBeenCalledTimes(1);
    expect(executePlannerProposal).toHaveBeenCalledWith({
      kind: "decline-planner-work-proposal",
      proposalId: NOTES_PROPOSAL_ID,
      expectedVersion: 3,
    });
  });

  it("renders read-only automatic-start delegation records and first-turn fallback reviews with duplicate suppression", async () => {
    const executeCoordinatorFallback = vi.fn(async () => ({
      status: "started" as const,
      review: {
        fallbackId: "90000000-0000-4000-8000-000000000011",
        coordinatorThreadId: COORD_ID,
        projectId: PROJECT_ID,
        workerThreadId: BUILD_ID,
        workerTitle: "Update site",
        failedOperationId: "op-1",
        failedProviderInstanceId: PROVIDER_OPENAI,
        failedModelId: "gpt-5" as ProviderModelId,
        failedModelName: "GPT-5",
        proposedProviderInstanceId: PROVIDER_ANTHROPIC,
        proposedModelId: "claude-opus-4-6" as ProviderModelId,
        proposedModelName: "Claude Opus 4.6",
        role: "deep" as const,
        choice: { role: "deep" as const, rank: "chosen" as const },
        reasonForConsent: "Hard problems asks before using Claude Opus 4.6.",
        requiresApproval: true,
        status: "running" as const,
        version: 2 as never,
        createdAt: NOW,
        updatedAt: NOW,
      },
    }));

    const snapshot = makeSnapshot({
      startingMode: "start-without-asking",
      automaticRecords: [
        {
          assignmentId: String(BUILD_ID),
          workerThreadId: BUILD_ID,
          title: "Build release candidate",
          destinationProjectId: PROJECT_ID,
          destinationProjectName: "Release 2.0",
          branchBase: "main",
          providerInstanceId: PROVIDER_ANTHROPIC,
          providerName: "Anthropic",
          modelId: "claude-sonnet-4-6" as ProviderModelId,
          modelName: "Claude Sonnet 4.6",
          role: "default",
          selectionReason: "Builder main model",
          accessLevel: "approval-gated",
          prerequisites: [],
          recordedAt: NOW,
        },
      ],
      fallbackReviews: [
        {
          fallbackId: "90000000-0000-4000-8000-000000000011",
          coordinatorThreadId: COORD_ID,
          projectId: PROJECT_ID,
          workerThreadId: BUILD_ID,
          workerTitle: "Update site",
          failedOperationId: "op-1",
          failedProviderInstanceId: PROVIDER_OPENAI,
          failedModelId: "gpt-5" as ProviderModelId,
          failedModelName: "GPT-5",
          proposedProviderInstanceId: PROVIDER_ANTHROPIC,
          proposedModelId: "claude-opus-4-6" as ProviderModelId,
          proposedModelName: "Claude Opus 4.6",
          role: "deep",
          choice: { role: "deep", rank: "chosen" },
          reasonForConsent: "Hard problems asks before using Claude Opus 4.6.",
          requiresApproval: true,
          status: "pending",
          version: 1 as never,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          fallbackId: "90000000-0000-4000-8000-000000000012",
          coordinatorThreadId: COORD_ID,
          projectId: PROJECT_ID,
          workerThreadId: BUILD_ID,
          workerTitle: "Draft release notes",
          failedOperationId: "op-2",
          failedProviderInstanceId: PROVIDER_OPENAI,
          failedModelId: "gpt-5" as ProviderModelId,
          failedModelName: "GPT-5",
          proposedProviderInstanceId: PROVIDER_ANTHROPIC,
          proposedModelId: "claude-sonnet-4-6" as ProviderModelId,
          proposedModelName: "Claude Sonnet 4.6",
          role: "default",
          choice: { role: "default", rank: "chosen" },
          reasonForConsent: "Already approved.",
          requiresApproval: true,
          status: "running",
          version: 2 as never,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          fallbackId: "90000000-0000-4000-8000-000000000013",
          coordinatorThreadId: COORD_ID,
          projectId: PROJECT_ID,
          workerThreadId: BUILD_ID,
          workerTitle: "Tag the release",
          failedOperationId: "op-3",
          failedProviderInstanceId: PROVIDER_OPENAI,
          failedModelId: "gpt-5" as ProviderModelId,
          failedModelName: "GPT-5",
          proposedProviderInstanceId: PROVIDER_ANTHROPIC,
          proposedModelId: "claude-haiku-4-5" as ProviderModelId,
          proposedModelName: "Claude Haiku 4.5",
          role: "default",
          choice: { role: "default", rank: "chosen" },
          reasonForConsent: "Approved earlier.",
          requiresApproval: true,
          status: "superseded",
          version: 3 as never,
          createdAt: NOW,
          updatedAt: NOW,
          startedOperationId: "op-4",
          resultNote: "The turn on Claude Haiku 4.5 failed. Open the worker to see why.",
        },
      ],
    });

    render(
      <CoordinatorDelegationPreview
        client={{
          execute: vi.fn(),
          executePlannerProposal: vi.fn(),
          putEvidence: vi.fn(),
          executeOperation: vi.fn(),
          executeCoordinatorFallback,
        }}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        disabled={false}
        graphSnapshot={snapshot}
        onBatchNotStarted={vi.fn()}
        onDecide={vi.fn()}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        proposals={[]}
        providerGroups={providerGroups}
      />,
    );

    // Read-only automatic-start record has NO edit/pause controls.
    const autoSection = screen.getByLabelText("Automatic delegation record");
    expect(
      within(autoSection).getByText(/Delegation record · 1 started automatically/i),
    ).toBeVisible();
    expect(within(autoSection).queryByRole("combobox")).toBeNull();
    expect(within(autoSection).queryByRole("button", { name: /Hold/i })).toBeNull();

    // Pending fallback review approves with expectedVersion; running fallback suppresses approve/retry.
    const fallbackSection = screen.getByLabelText("Replacement model review");
    expect(
      within(fallbackSection).getByText(
        /Replacement turn is already running on Claude Sonnet 4\.6/i,
      ),
    ).toBeVisible();
    expect(
      within(fallbackSection).queryByRole("button", { name: "Approve Claude Sonnet 4.6" }),
    ).toBeNull();

    // An offer that ended says what became of it and offers no decision.
    const ended = within(fallbackSection).getByText("Tag the release").closest("li");
    if (ended === null) throw new Error("expected the ended offer's row");
    expect(within(ended).getByText("Ended")).toBeVisible();
    expect(
      within(ended).getByText("The turn on Claude Haiku 4.5 failed. Open the worker to see why."),
    ).toBeVisible();
    expect(within(ended).queryByRole("button")).toBeNull();

    fireEvent.click(
      within(fallbackSection).getByRole("button", { name: "Approve Claude Opus 4.6" }),
    );
    await waitFor(() => {
      expect(executeCoordinatorFallback).toHaveBeenCalledWith({
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: "90000000-0000-4000-8000-000000000011",
        expectedVersion: 1,
      });
    });
  });

  it("offers the worker itself when this window cannot decide its replacement model", async () => {
    const review = {
      fallbackId: "90000000-0000-4000-8000-000000000011",
      coordinatorThreadId: COORD_ID,
      projectId: "10000000-0000-4000-8000-000000000002" as ProjectId,
      workerThreadId: BUILD_ID,
      workerTitle: "Update site",
      failedOperationId: "op-1",
      failedProviderInstanceId: PROVIDER_OPENAI,
      failedModelId: "gpt-5" as ProviderModelId,
      failedModelName: "GPT-5",
      proposedProviderInstanceId: PROVIDER_ANTHROPIC,
      proposedModelId: "claude-opus-4-6" as ProviderModelId,
      proposedModelName: "Claude Opus 4.6",
      role: "deep" as const,
      choice: { role: "deep" as const, rank: "chosen" as const },
      reasonForConsent: "Hard problems asks first.",
      requiresApproval: true,
      status: "pending" as const,
      version: 1 as never,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const onOpenThread = vi.fn();
    render(
      <CoordinatorDelegationPreview
        client={{
          execute: vi.fn(),
          executePlannerProposal: vi.fn(),
          putEvidence: vi.fn(),
          executeOperation: vi.fn(),
          executeCoordinatorFallback: vi.fn(async () => ({
            status: "refused" as const,
            reason: "fallback-not-eligible" as const,
            message: "Open the worker to decide this.",
          })),
        }}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        disabled={false}
        graphSnapshot={makeSnapshot({ fallbackReviews: [review] })}
        onBatchNotStarted={vi.fn()}
        onDecide={vi.fn()}
        onOpenThread={onOpenThread}
        projectName="Release 2.0"
        proposals={[]}
        providerGroups={providerGroups}
      />,
    );
    const section = screen.getByLabelText("Replacement model review");
    const before = within(section).queryAllByRole("button", { name: "Open worker" }).length;
    fireEvent.click(within(section).getByRole("button", { name: "Approve Claude Opus 4.6" }));
    expect(await within(section).findByText("Open the worker to decide this.")).toBeVisible();
    const opens = within(section).getAllByRole("button", { name: "Open worker" });
    expect(opens).toHaveLength(before + 1);
    for (const open of opens.slice(0, 1)) fireEvent.click(open);
    expect(onOpenThread).toHaveBeenCalledWith(BUILD_ID);
  });

  it("treats only host-settled prerequisites as ready (not finished or in-review) and shows automatic records regardless of current startingMode", async () => {
    const execute = vi.fn(async (cmd: { readonly kind: string; readonly projectId?: string }) =>
      cmd.kind === "prepare-code-project-checkout"
        ? {
            kind: "checkout-prepared" as const,
            projectId: cmd.projectId as ProjectId,
            bindingRevisionId: "00000000-0000-4000-8000-0000000000bb" as never,
            branches: ["main"],
          }
        : undefined,
    );
    const finishedPrereqId = "10000000-0000-4000-8000-000000000077" as ThreadId;
    const inReviewPrereqId = "10000000-0000-4000-8000-000000000078" as ThreadId;
    const reviewEntry: CodePlannerView["proposals"][number] = {
      proposalVersion: 1 as never,
      proposal: {
        id: "50000000-0000-4000-8000-000000000077" as never,
        projectId: PROJECT_ID,
        plannerThreadId: COORD_ID,
        fromCoordinator: true,
        title: "Dependent release check",
        intent: "Verify after finished and in-review workers actually settle.",
        status: "pending",
        proposedAt: NOW,
        workerOptions: {
          task: "review",
          size: "normal",
          providerInstanceId: PROVIDER_OPENAI,
          modelId: "gpt-5" as ProviderModelId,
          modelName: "GPT-5",
          executionPolicy: "plan",
          branchBase: "main",
          after: [finishedPrereqId, inReviewPrereqId],
        },
      },
    };
    const executePlannerProposal = vi.fn(
      async (command: { readonly kind: string; readonly proposalId: string }) => {
        if (command.kind === "queue-planner-work-proposal") {
          return {
            status: "queued" as const,
            proposal: {
              ...reviewEntry.proposal,
              status: "queued" as const,
              resolvedAt: NOW,
              stagedStartId: "90000000-0000-4000-8000-000000000044",
              waitingFor: [String(finishedPrereqId), String(inReviewPrereqId)],
            },
            stagedStartId: "90000000-0000-4000-8000-000000000044",
            waitingFor: [String(finishedPrereqId), String(inReviewPrereqId)],
          };
        }
        return {
          status: "refused" as const,
          reason: "prerequisite-blocked" as const,
          message: "unexpected confirm",
        };
      },
    );

    const snapshot = makeSnapshot({
      startingMode: "propose-for-approval",
      nodes: [
        {
          assignmentId: String(finishedPrereqId),
          kind: "worker",
          status: "finished",
          title: "Finished build",
          threadId: finishedPrereqId,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
        },
        {
          assignmentId: String(inReviewPrereqId),
          kind: "worker",
          status: "in-review",
          title: "In-review docs",
          threadId: inReviewPrereqId,
          destination: { projectId: PROJECT_ID, projectName: "Release 2.0" },
        },
      ],
      automaticRecords: [
        {
          dispatchMode: "automatic",
          assignmentId: String(BUILD_ID),
          workerThreadId: BUILD_ID,
          title: "Earlier automatic run",
          destinationProjectId: PROJECT_ID,
          destinationProjectName: "Release 2.0",
          providerInstanceId: PROVIDER_ANTHROPIC,
          providerName: "Anthropic",
          modelId: "claude-sonnet-4-6" as ProviderModelId,
          modelName: "Claude Sonnet 4.6",
          accessLevel: "approval-gated",
          prerequisites: [],
          recordedAt: NOW,
        },
      ],
    });

    render(
      <CoordinatorDelegationPreview
        client={{
          execute: execute as never,
          executePlannerProposal: executePlannerProposal as never,
          putEvidence: vi.fn(),
          executeOperation: vi.fn(),
        }}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        defaultOpen
        disabled={false}
        graphSnapshot={snapshot}
        onBatchNotStarted={vi.fn()}
        onDecide={(action) => {
          void action();
        }}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        proposals={[reviewEntry]}
        providerGroups={providerGroups}
      />,
    );

    // Neither `finished` nor `in-review` counts as host-settled -> stays prerequisite-gated!
    const preview = screen.getByLabelText("Delegation preview");
    expect(within(preview).getAllByText(/Waits for prerequisites/i).length).toBeGreaterThan(0);
    expect(within(preview).queryByText(/Starts now/i)).toBeNull();

    fireEvent.click(within(preview).getByRole("button", { name: /Approve 1 assignment/i }));
    await waitFor(() => {
      expect(executePlannerProposal).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "queue-planner-work-proposal",
          proposalId: reviewEntry.proposal.id,
        }),
      );
    });

    // Durable automatic routing record stays visible even when startingMode is propose-for-approval!
    const autoSection = screen.getByLabelText("Automatic delegation record");
    fireEvent.click(within(autoSection).getByText(/Delegation record · 1 started automatically/i));
    expect(within(autoSection).getByText(/Earlier automatic run/i)).toBeVisible();
  });

  it("displays provider-reported, API-equivalent, and unpriced earlier spend separately for a mixed worker", () => {
    const entry: CodePlannerView["proposals"][number] = {
      proposalVersion: 1 as never,
      proposal: {
        id: "40000000-0000-4000-8000-000000000099" as never,
        projectId: PROJECT_ID,
        plannerThreadId: COORD_ID,
        fromCoordinator: true,
        title: "Next step",
        intent: "Continue after mixed earlier worker.",
        status: "pending",
        proposedAt: NOW,
        workerOptions: {
          task: "feature",
          size: "normal",
          providerInstanceId: PROVIDER_ANTHROPIC,
          modelId: "claude-sonnet-4-6" as ProviderModelId,
          modelName: "Claude Sonnet 4.6",
          executionPolicy: "approval-gated",
          branchBase: "main",
        },
      },
    };
    const snapshot = makeSnapshot({
      earlierSpend: {
        reportedUsd: 1,
        reportedWorkerCount: 1,
        apiEquivalentUsd: 2,
        apiEquivalentWorkerCount: 1,
        unpricedWorkerCount: 1,
        currency: "USD",
        pricingRevision: "2026-04-06",
      },
    });
    render(
      <CoordinatorDelegationPreview
        client={{
          execute: vi.fn(),
          executePlannerProposal: vi.fn(),
          putEvidence: vi.fn(),
          executeOperation: vi.fn(),
        }}
        coordinatorThread={coordinatorThread}
        coordinatorThreadId={COORD_ID}
        defaultOpen
        disabled={false}
        graphSnapshot={snapshot}
        onBatchNotStarted={vi.fn()}
        onDecide={vi.fn()}
        onOpenThread={vi.fn()}
        projectName="Release 2.0"
        proposals={[entry]}
        providerGroups={providerGroups}
      />,
    );
    const earlier = screen.getByLabelText("Earlier work and spend");
    expect(within(earlier).getByText(/Provider-reported: \$1\.00 \(1 worker\)/i)).toBeVisible();
    expect(
      within(earlier).getByText(/API-equivalent usage: \$2\.00 \(1 worker, 2026-04-06\)/i),
    ).toBeVisible();
    expect(
      within(earlier).getByText(
        /Unpriced earlier work: 1 worker \(unknown cost, not counted as \$0\)/i,
      ),
    ).toBeVisible();
  });
});

describe("what an Approve all did", () => {
  const none = { approved: 0, notStarted: 0, declined: 0, remaining: 0 };

  it("counts queued workers and never reports them as none started", () => {
    expect(batchApprovalResult({ ...none, queued: 2 })).toEqual({
      status: "confirmed",
      message: "2 queued for prerequisites.",
    });
    expect(batchApprovalResult({ ...none, approved: 1, queued: 1 })).toEqual({
      status: "confirmed",
      message: "1 started, 1 queued for prerequisites.",
    });
  });

  it("keeps queued workers in the count when a later approval fails", () => {
    expect(
      batchApprovalResult({ ...none, queued: 1, remaining: 2, failure: "The proposal changed." }),
    ).toEqual({
      status: "refused",
      message: "1 queued for prerequisites; 2 remaining: The proposal changed.",
    });
  });
});
