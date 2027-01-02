import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeCodePlannerView, decodeThreadWithCheckout } from "@octant/contracts";
import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RemoteCoordinatorProposals } from "./RemoteCoordinatorProposals";

const now = "2026-11-10T12:00:00.000Z";
const PROJECT = "40000000-0000-4000-8000-000000000001";
const COORDINATOR = "20000000-0000-4000-8000-000000000001";

const coordinator = decodeThreadWithCheckout({
  id: COORDINATOR,
  projectId: PROJECT,
  bindingRevisionId: "70000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: "30000000-0000-4000-8000-000000000001",
  title: "Backlog",
  lifecycle: "active",
  coordinator: true,
  providerInstanceId: "60000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  executionPolicy: "auto-accept-edits",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/coordinate",
    remoteName: "origin",
    proposedBaseRepository: "octant/octant",
    proposedBaseBranch: "main",
    outcomeKind: "local-implementation",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: now,
});

function proposal(id: string, overrides: Record<string, unknown> = {}) {
  return {
    proposal: {
      id: `70000000-0000-4000-8000-0000000001${id}`,
      projectId: PROJECT,
      plannerThreadId: COORDINATOR,
      fromCoordinator: true,
      title: `Worker ${id}`,
      intent: `Intent of worker ${id}.`,
      status: "pending",
      proposedAt: now,
      ...overrides,
    },
    proposalVersion: 1,
  };
}

/** A Code client whose decisions a restricted session never reaches. */
function readOnly(readPlanner: () => Promise<unknown>) {
  return {
    readPlanner: readPlanner as never,
    execute: vi.fn(),
    executePlannerProposal: vi.fn(),
    putEvidence: vi.fn(),
    executeOperation: vi.fn(),
    bootstrap: vi.fn(),
  };
}

describe("a coordinator's proposals on a paired browser", () => {
  it("shows this coordinator's pending workers with the requested level and no decision", async () => {
    const readPlanner = vi.fn(async () =>
      decodeCodePlannerView({
        designation: { kind: "none", projectId: PROJECT, updatedAt: now },
        designationVersion: 0,
        proposals: [
          proposal("01", {
            workerOptions: { modelId: "model-b", executionPolicy: "approval-gated" },
          }),
          proposal("02", { plannerThreadId: "20000000-0000-4000-8000-000000000009" }),
          proposal("03", { status: "declined", resolvedAt: now }),
        ],
      }),
    );
    render(<RemoteCoordinatorProposals client={readOnly(readPlanner)} thread={coordinator} />);

    const card = await screen.findByRole("article", { name: "Proposed worker: Worker 01" });
    expect(readPlanner).toHaveBeenCalledWith(PROJECT);
    expect(within(card).getByText("Intent of worker 01.")).toBeVisible();
    expect(
      within(card).getByText(
        "The coordinator asked for this worker on model-b at Ask first or lower.",
      ),
    ).toBeVisible();
    expect(within(card).getByText("Approve at a window on this computer.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Worker 02")).toBeNull();
    expect(screen.queryByText("Worker 03")).toBeNull();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lets a person read a request the card cut off, and offers nothing for one that fits", async () => {
    // jsdom lays nothing out, so report a request taller than its two lines.
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.textContent?.startsWith("A long request") === true ? 120 : 40;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
    const readPlanner = vi.fn(async () =>
      decodeCodePlannerView({
        designation: { kind: "none", projectId: PROJECT, updatedAt: now },
        designationVersion: 0,
        proposals: [
          proposal("01", { intent: "A long request that runs past the card's two lines." }),
          proposal("02"),
        ],
      }),
    );
    render(<RemoteCoordinatorProposals client={readOnly(readPlanner)} thread={coordinator} />);

    const long = await screen.findByRole("article", { name: "Proposed worker: Worker 01" });
    const toggle = within(long).getByRole("button", { name: "Show the full request" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(within(long).getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(long).getByText(/A long request/)).toHaveClass(
      "remote-workspace__proposal-intent--expanded",
    );

    const short = screen.getByRole("article", { name: "Proposed worker: Worker 02" });
    expect(within(short).queryByRole("button")).toBeNull();
  });

  it("shows nothing when the planner read is refused", async () => {
    const readPlanner = vi.fn(async () => {
      throw new Error("unavailable");
    });
    const { container } = render(
      <RemoteCoordinatorProposals client={readOnly(readPlanner)} thread={coordinator} />,
    );
    await vi.waitFor(() => expect(readPlanner).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("approves a worker as it was asked for from a browser the person paired, then sends its request", async () => {
    const pending = proposal("01", {
      workerOptions: {
        providerInstanceId: "60000000-0000-4000-8000-000000000002",
        modelId: "model-b",
        executionPolicy: "approval-gated",
      },
    });
    const readPlanner = vi.fn(async () =>
      decodeCodePlannerView({
        designation: { kind: "none", projectId: PROJECT, updatedAt: now },
        designationVersion: 0,
        proposals: [pending],
      }),
    );
    const execute = vi.fn(async () => ({
      kind: "checkout-prepared",
      bindingRevisionId: "70000000-0000-4000-8000-000000000002",
      checkout: {
        id: coordinator.checkoutId,
        repositoryId: coordinator.repositoryId,
        kind: "existing-worktree",
        availability: "available",
        head: { kind: "branch", name: "main", oid: "a".repeat(40) },
        observedAt: now,
      },
    }));
    const executePlannerProposal = vi.fn(async (command: { creation?: { threadId: string } }) => ({
      status: "confirmed",
      proposal: { ...pending.proposal, status: "confirmed" },
      creation: {
        kind: "managed-thread-created",
        thread: { ...coordinator, id: command.creation?.threadId, coordinator: undefined },
      },
    }));
    const putEvidence = vi.fn(async () => ({
      contentId: "60000000-0000-4000-8000-000000000001",
      digest: "a".repeat(64),
      byteLength: 20,
    }));
    const executeOperation = vi.fn(async (command: { operationId: string }) => ({
      kind: "provider-turn-state",
      operationId: command.operationId,
      state: "running",
    }));
    render(
      <RemoteCoordinatorProposals
        actsAsHostPerson
        client={
          {
            readPlanner,
            execute,
            executePlannerProposal,
            putEvidence,
            executeOperation,
            bootstrap: async () => ({ settings: { worktrees: { branchPrefix: "henrik/" } } }),
          } as never
        }
        thread={coordinator}
      />,
    );

    const card = await screen.findByRole("article", { name: "Proposed worker: Worker 01" });
    expect(within(card).queryByText("Approve at a window on this computer.")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Approve and start" }));

    await screen.findByText("Worker approved and started.");
    expect(execute).toHaveBeenCalledWith({
      kind: "prepare-code-project-checkout",
      projectId: PROJECT,
    });
    expect(executePlannerProposal).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "confirm-planner-work-proposal",
        proposalId: pending.proposal.id,
        expectedVersion: 1,
        creation: expect.objectContaining({
          kind: THREAD_COMMAND.checkout.createManaged,
          projectId: PROJECT,
          providerInstanceId: "60000000-0000-4000-8000-000000000002",
          modelId: "model-b",
          executionPolicy: "approval-gated",
          sourceBranch: "main",
          startFromOrigin: false,
          // The prefix the person chose in Settings, not the default.
          deliveryTarget: expect.objectContaining({
            branchIntent: expect.stringMatching(/^henrik\/[a-z0-9]+$/),
          }),
        }),
      }),
    );
    const workerId = executePlannerProposal.mock.calls[0]?.[0].creation?.threadId;
    expect(putEvidence).toHaveBeenCalledWith(workerId, "Intent of worker 01.");
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "start-provider-turn", threadId: workerId }),
    );
  });

  it("answers nothing to the second press of a double click, which lands on the next worker", async () => {
    const readPlanner = vi.fn(async () =>
      decodeCodePlannerView({
        designation: { kind: "none", projectId: PROJECT, updatedAt: now },
        designationVersion: 0,
        proposals: [proposal("01"), proposal("02")],
      }),
    );
    const execute = vi.fn();
    const executePlannerProposal = vi.fn(async () => ({ status: "declined" }));
    render(
      <RemoteCoordinatorProposals
        actsAsHostPerson
        client={{ readPlanner, execute, executePlannerProposal } as never}
        thread={coordinator}
      />,
    );
    const card = await screen.findByRole("article", { name: "Proposed worker: Worker 02" });
    for (const name of ["Decline", "Approve and start"])
      fireEvent.click(within(card).getByRole("button", { name }), { detail: 2 });
    expect(executePlannerProposal).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("declines a worker from a browser the person paired and creates nothing", async () => {
    const readPlanner = vi.fn(async () =>
      decodeCodePlannerView({
        designation: { kind: "none", projectId: PROJECT, updatedAt: now },
        designationVersion: 0,
        proposals: [proposal("01")],
      }),
    );
    const execute = vi.fn();
    const executePlannerProposal = vi.fn(async () => ({ status: "declined" }));
    render(
      <RemoteCoordinatorProposals
        actsAsHostPerson
        client={{ readPlanner, execute, executePlannerProposal } as never}
        thread={coordinator}
      />,
    );

    const card = await screen.findByRole("article", { name: "Proposed worker: Worker 01" });
    fireEvent.click(within(card).getByRole("button", { name: "Decline" }));

    await screen.findByText("Worker declined.");
    expect(executePlannerProposal).toHaveBeenCalledWith({
      kind: "decline-planner-work-proposal",
      proposalId: "70000000-0000-4000-8000-000000000101",
      expectedVersion: 1,
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("declines multiple pending proposals in one batch from a paired browser", async () => {
    const readPlanner = vi.fn(async () =>
      decodeCodePlannerView({
        designation: { kind: "none", projectId: PROJECT, updatedAt: now },
        designationVersion: 0,
        proposals: [proposal("01"), proposal("02")],
      }),
    );
    const execute = vi.fn();
    const executePlannerProposal = vi.fn(async () => ({ status: "declined" }));
    render(
      <RemoteCoordinatorProposals
        actsAsHostPerson
        client={{ readPlanner, execute, executePlannerProposal } as never}
        thread={coordinator}
      />,
    );

    const declineAll = await screen.findByRole("button", { name: "Decline all" });
    fireEvent.click(declineAll);

    await screen.findByText("Declined 2 proposed workers.");
    expect(executePlannerProposal).toHaveBeenCalledTimes(2);
    expect(execute).not.toHaveBeenCalled();
  });

  it("queues a worker that waits for earlier work and does not call it started", async () => {
    const waiting = proposal("02", {
      workerOptions: {
        executionPolicy: "approval-gated",
        after: ["20000000-0000-4000-8000-000000000090"],
      },
    });
    const readPlanner = vi.fn(async () =>
      decodeCodePlannerView({
        designation: { kind: "none", projectId: PROJECT, updatedAt: now },
        designationVersion: 0,
        proposals: [waiting],
      }),
    );
    const execute = vi.fn();
    const executePlannerProposal = vi.fn(async () => ({
      status: "queued",
      proposal: {
        ...waiting.proposal,
        status: "queued",
        resolvedAt: now,
        stagedStartId: "90000000-0000-4000-8000-000000000002",
        waitingFor: ["20000000-0000-4000-8000-000000000090"],
      },
      stagedStartId: "90000000-0000-4000-8000-000000000002",
      waitingFor: ["20000000-0000-4000-8000-000000000090"],
    }));
    render(
      <RemoteCoordinatorProposals
        actsAsHostPerson
        client={{ readPlanner, execute, executePlannerProposal } as never}
        thread={coordinator}
      />,
    );

    const card = await screen.findByRole("article", { name: "Proposed worker: Worker 02" });
    // It will not start now, so the button does not promise a start.
    expect(within(card).queryByRole("button", { name: "Approve and start" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Approve" }));

    await screen.findByText("Worker approved. It starts when the work it waits for is done.");
    expect(executePlannerProposal).toHaveBeenCalledWith({
      kind: "queue-planner-work-proposal",
      proposalId: waiting.proposal.id,
      expectedVersion: 1,
    });
    // The host holds it. This browser creates no thread for it.
    expect(execute).not.toHaveBeenCalled();
  });

  it("says how many approved workers started and how many wait after Approve all", async () => {
    const first = proposal("01", { workerOptions: { executionPolicy: "approval-gated" } });
    const second = proposal("02", {
      workerOptions: { executionPolicy: "approval-gated", after: [first.proposal.id] },
    });
    const readPlanner = vi.fn(async () =>
      decodeCodePlannerView({
        designation: { kind: "none", projectId: PROJECT, updatedAt: now },
        designationVersion: 0,
        proposals: [first, second],
      }),
    );
    const execute = vi.fn(async () => ({
      kind: "checkout-prepared",
      bindingRevisionId: "70000000-0000-4000-8000-000000000002",
      checkout: {
        id: coordinator.checkoutId,
        repositoryId: coordinator.repositoryId,
        kind: "existing-worktree",
        availability: "available",
        head: { kind: "branch", name: "main", oid: "a".repeat(40) },
        observedAt: now,
      },
    }));
    const executePlannerProposal = vi.fn(
      async (command: { kind: string; creation?: { threadId: string } }) =>
        command.kind === "queue-planner-work-proposal"
          ? {
              status: "queued",
              proposal: {
                ...second.proposal,
                status: "queued",
                resolvedAt: now,
                stagedStartId: "90000000-0000-4000-8000-000000000002",
                waitingFor: [first.proposal.id],
              },
              stagedStartId: "90000000-0000-4000-8000-000000000002",
              waitingFor: [first.proposal.id],
            }
          : {
              status: "confirmed",
              proposal: { ...first.proposal, status: "confirmed" },
              creation: {
                kind: "managed-thread-created",
                thread: { ...coordinator, id: command.creation?.threadId, coordinator: undefined },
              },
            },
    );
    const putEvidence = vi.fn(async () => ({
      contentId: "60000000-0000-4000-8000-000000000001",
      digest: "a".repeat(64),
      byteLength: 20,
    }));
    const executeOperation = vi.fn(async (command: { operationId: string }) => ({
      kind: "provider-turn-state",
      operationId: command.operationId,
      state: "running",
    }));
    render(
      <RemoteCoordinatorProposals
        actsAsHostPerson
        client={
          {
            readPlanner,
            execute,
            executePlannerProposal,
            putEvidence,
            executeOperation,
            bootstrap: async () => ({ settings: {} }),
          } as never
        }
        thread={coordinator}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Approve all (2)" }));

    await screen.findByText("Approved 2 workers (1 started, 1 waiting for earlier work).");
    expect(executePlannerProposal.mock.calls.map(([command]) => command.kind)).toEqual([
      "confirm-planner-work-proposal",
      "queue-planner-work-proposal",
    ]);
  });

  describe("for work in another Project", () => {
    const AWAY = "40000000-0000-4000-8000-000000000002";
    const HELD = { held: { heldAt: now, reason: "The disk is full." } };
    const ended = "The thread that proposed this is no longer a coordinator.";
    const away = (id = "01", overrides: Record<string, unknown> = {}) =>
      proposal(id, {
        projectId: AWAY,
        workerOptions: { executionPolicy: "approval-gated", branchBase: "trunk" },
        ...overrides,
      });
    const shown = (
      entries: ReadonlyArray<unknown>,
      answer: (command: { kind: string; creation?: { threadId: string } }) => unknown,
      person = true,
    ) => {
      const execute = vi.fn(async (_command: { kind: string }) => ({
        kind: "worktree-branch-names-listed",
        names: [],
      }));
      const executePlannerProposal = vi.fn(
        async (command: { kind: string; creation?: { threadId: string } }) => answer(command),
      );
      const putEvidence = vi.fn(async () => ({
        contentId: "60000000-0000-4000-8000-000000000001",
        digest: "a".repeat(64),
        byteLength: 20,
      }));
      const executeOperation = vi.fn(async () => ({
        kind: "provider-turn-state",
        state: "running",
      }));
      const readProjects = vi.fn(async () => ({ active: [{ id: AWAY, name: "Website" }] }));
      render(
        <RemoteCoordinatorProposals
          actsAsHostPerson={person}
          client={
            {
              readPlanner: async () =>
                decodeCodePlannerView({
                  designation: { kind: "none", projectId: PROJECT, updatedAt: now },
                  designationVersion: 0,
                  proposals: entries,
                }),
              execute,
              executePlannerProposal,
              putEvidence,
              executeOperation,
              bootstrap: async () => ({ settings: {} }),
            } as never
          }
          projects={{ bootstrap: readProjects as never }}
          thread={coordinator}
        />,
      );
      return { execute, executePlannerProposal, putEvidence, executeOperation, readProjects };
    };
    const cardOf = (id: string) =>
      screen.findByRole("article", { name: `Proposed worker: Worker ${id}` });

    it.each([
      ["sends no first message when the host sent it", "sent", 0],
      ["sends the first message once when the host did not", "not-sent", 1],
    ] as const)("%s, and prepares nothing there", async (_name, firstMessage, times) => {
      const host = shown([away()], (command) => ({
        status: "confirmed",
        proposal: away().proposal,
        creation: {
          kind: "managed-thread-created",
          thread: {
            ...coordinator,
            id: command.creation?.threadId,
            projectId: AWAY,
            coordinator: undefined,
          },
        },
        firstMessage,
      }));
      const card = await cardOf("01");
      expect(await within(card).findByText("Works in Website · Base: trunk")).toBeVisible();
      fireEvent.click(within(card).getByRole("button", { name: "Approve and start" }));
      await screen.findByText("Worker approved and started.");
      expect(host.execute.mock.calls.map(([command]) => command.kind)).not.toContain(
        "prepare-code-project-checkout",
      );
      expect(host.executePlannerProposal).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          kind: "confirm-planner-work-proposal",
          creation: expect.objectContaining({ projectId: AWAY }),
        }),
      );
      expect(host.putEvidence).toHaveBeenCalledTimes(times);
      expect(host.executeOperation).toHaveBeenCalledTimes(times);
    });

    it.each([
      [403, "This browser can't decide here."],
      [500, "The decision reply was lost. Refresh before deciding again."],
      ["timeout", "The decision reply was lost. Refresh before deciding again."],
    ] as const)("says what a %s answer means and keeps the buttons", async (status, said) => {
      const host = shown([away()], () => {
        if (status === "timeout")
          throw new DOMException("The operation timed out.", "TimeoutError");
        throw new CheckoutThreadClientFailure(
          { category: "unauthorized", message: "This browser can't decide here." },
          status,
        );
      });
      const card = await cardOf("01");
      for (const name of ["Approve and start", "Decline"]) {
        fireEvent.click(within(card).getByRole("button", { name }));
        expect(await screen.findByText(said)).toBeVisible();
        await waitFor(() => expect(within(card).getByRole("button", { name })).toBeEnabled());
      }
      expect(host.executePlannerProposal.mock.calls.map(([command]) => command.kind)).toEqual([
        "confirm-planner-work-proposal",
        "decline-planner-work-proposal",
      ]);
    });

    it("says why a held one cannot be approved, and takes it off hold", async () => {
      const host = shown([away("01", HELD)], () => ({
        status: "updated",
        proposal: away().proposal,
      }));
      const card = await cardOf("01");
      const approve = within(card).getByRole("button", { name: "Approve and start" });
      expect(approve).toBeDisabled();
      expect(approve).toHaveAccessibleDescription(
        "On hold. The disk is full. Resume it before you approve it.",
      );
      fireEvent.click(within(card).getByRole("button", { name: "Resume" }));
      await screen.findByText("Resumed. The worker waits for your approval.");
      expect(host.executePlannerProposal).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: "resume-planner-work-proposal", expectedVersion: 1 }),
      );
    });

    it("offers only Decline for one a stopped coordinator left", async () => {
      const host = shown([{ ...away("01", HELD), approvalBlocked: ended }], () => ({
        status: "declined",
      }));
      const card = await cardOf("01");
      expect(
        within(card).getByText(`${ended} It can't be approved now, only declined.`),
      ).toBeVisible();
      expect(within(card).getByRole("button", { name: "Approve and start" })).toBeDisabled();
      expect(within(card).queryByRole("button", { name: "Resume" })).toBeNull();
      fireEvent.click(within(card).getByRole("button", { name: "Decline" }));
      await screen.findByText("Worker declined.");
      expect(host.executePlannerProposal).toHaveBeenCalledTimes(1);
    });

    it("counts only what can be approved in Approve all", async () => {
      shown([away("01"), away("02", HELD), away("03")], () => ({ status: "declined" }));
      expect(await screen.findByRole("button", { name: "Approve all (2)" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Decline all" })).toBeVisible();
    });

    it("says why to a session that decides nothing, with no button", async () => {
      shown([away("01", HELD)], () => undefined, false);
      const card = await cardOf("01");
      expect(within(card).getByText(/On hold\. The disk is full\./u)).toBeVisible();
      expect(within(card).queryByRole("button", { name: /Approve|Resume|Decline/u })).toBeNull();
    });

    it("reads no Project names while all work stays at home", async () => {
      const { readProjects } = shown([proposal("01")], () => undefined);
      const card = await cardOf("01");
      expect(within(card).queryByText(/Works in/u)).toBeNull();
      expect(readProjects).not.toHaveBeenCalled();
    });
  });
});
