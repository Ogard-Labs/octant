import { describe, expect, it } from "vitest";
import {
  decodeProjectId,
  decodeUtcTimestamp,
  decodeWorkCoordinatorProposalId,
  decodeWorkThreadId,
  type WorkCoordinatorDesignation,
  type WorkCoordinatorProposal,
} from "@octant/contracts";
import {
  decideWorkCoordinatorDesignation,
  decideWorkCoordinatorProposalResolution,
  decideWorkCoordinatorStart,
  decideWorkCoordinatorUndesignation,
  readsAsWorkCoordinator,
  workCoordinatorTurnAccess,
  type WorkCoordinatorProjectFacts,
  type WorkCoordinatorThreadFacts,
} from "./workCoordinatorPolicy";

const projectA = decodeProjectId("a1000000-0000-4000-8000-000000000001");
const projectB = decodeProjectId("a1000000-0000-4000-8000-000000000002");
const threadA = decodeWorkThreadId("b1000000-0000-4000-8000-000000000001");
const threadB = decodeWorkThreadId("b1000000-0000-4000-8000-000000000002");
const workerThread = decodeWorkThreadId("b1000000-0000-4000-8000-000000000003");
const proposalId = decodeWorkCoordinatorProposalId("c1000000-0000-4000-8000-000000000001");
const now = decodeUtcTimestamp("2026-12-11T12:00:00.000Z");

const workProject: WorkCoordinatorProjectFacts = {
  id: projectA,
  type: "work",
  lifecycle: "active",
};

const activeThread: WorkCoordinatorThreadFacts = {
  id: threadA,
  projectId: projectA,
  lifecycle: "active",
};

const unassigned: WorkCoordinatorDesignation = {
  kind: "none",
  projectId: projectA,
  updatedAt: now,
};

function designated(threadId = threadA): WorkCoordinatorDesignation {
  return {
    kind: "designated",
    projectId: projectA,
    coordinatorThreadId: threadId,
    designatedAt: now,
  };
}

function pendingProposal(
  overrides: Partial<Extract<WorkCoordinatorProposal, { readonly status: "pending" }>> = {},
): Extract<WorkCoordinatorProposal, { readonly status: "pending" }> {
  return {
    id: proposalId,
    projectId: projectA,
    coordinatorThreadId: threadA,
    title: "Draft quarterly memo",
    intent: "Draft the Q4 memo from the notes folder.",
    workerOptions: { access: "auto-accept-edits" },
    status: "pending",
    proposedAt: now,
    ...overrides,
  };
}

describe("Work coordinator policy", () => {
  it("designates an active Work thread and refuses Code Projects, cross-Project threads, workers, and duplicate coordinators", () => {
    expect(
      decideWorkCoordinatorDesignation({
        project: workProject,
        thread: activeThread,
        currentDesignation: unassigned,
      }),
    ).toEqual({ status: "designate" });

    expect(
      decideWorkCoordinatorDesignation({
        project: { ...workProject, type: "code" },
        thread: activeThread,
        currentDesignation: unassigned,
      }),
    ).toMatchObject({ status: "refused", reason: "project-unavailable" });

    expect(
      decideWorkCoordinatorDesignation({
        project: workProject,
        thread: { ...activeThread, projectId: projectB },
        currentDesignation: unassigned,
      }),
    ).toMatchObject({ status: "refused", reason: "thread-in-another-project" });

    expect(
      decideWorkCoordinatorDesignation({
        project: workProject,
        thread: {
          id: workerThread,
          projectId: projectA,
          lifecycle: "active",
          coordinatorThreadId: threadA,
        },
        currentDesignation: unassigned,
      }),
    ).toMatchObject({ status: "refused", reason: "thread-is-worker" });

    expect(
      decideWorkCoordinatorDesignation({
        project: workProject,
        thread: { ...activeThread, id: threadB },
        currentDesignation: designated(threadA),
        currentCoordinatorActive: true,
      }),
    ).toMatchObject({ status: "refused", reason: "coordinator-already-designated" });

    // Replacing a coordinator whose thread was archived or moved is allowed.
    expect(
      decideWorkCoordinatorDesignation({
        project: workProject,
        thread: { ...activeThread, id: threadB },
        currentDesignation: designated(threadA),
        currentCoordinatorActive: false,
      }),
    ).toEqual({ status: "designate" });
  });

  // The Project page and the phone show a refusal as it stands, where a person
  // never met the word designate.
  it("says every refusal without the word designate", () => {
    const designate = (input: Partial<Parameters<typeof decideWorkCoordinatorDesignation>[0]>) =>
      decideWorkCoordinatorDesignation({
        project: workProject,
        thread: activeThread,
        currentDesignation: unassigned,
        ...input,
      });
    const refusals = [
      designate({ project: undefined }),
      designate({ project: { ...workProject, type: "code" } }),
      designate({ project: { ...workProject, lifecycle: "archived" } }),
      designate({ thread: undefined }),
      designate({ thread: { ...activeThread, projectId: projectB } }),
      designate({ thread: { ...activeThread, lifecycle: "archived" } }),
      designate({ thread: { ...activeThread, coordinatorThreadId: threadB } }),
      designate({ currentDesignation: designated(threadA) }),
      decideWorkCoordinatorUndesignation({ project: workProject, currentDesignation: unassigned }),
    ];
    for (const refused of refusals) {
      expect(refused).toMatchObject({
        status: "refused",
        message: expect.not.stringMatching(/designat/i),
      });
    }
  });

  it("clears a designated coordinator and recognizes only active matching threads as coordinator", () => {
    expect(
      decideWorkCoordinatorUndesignation({
        project: workProject,
        currentDesignation: designated(threadA),
      }),
    ).toEqual({ status: "undesignate" });

    expect(
      readsAsWorkCoordinator({
        thread: activeThread,
        designation: designated(threadA),
      }),
    ).toBe(true);
    expect(
      readsAsWorkCoordinator({
        thread: { ...activeThread, coordinatorThreadId: threadB },
        designation: designated(threadA),
      }),
    ).toBe(false);
  });

  it("proposes below Full access, auto-starts at Full access unless propose-for-approval, and enforces Plan, ceiling, bounds, and Strict taint", () => {
    const baseCaller = {
      designatedCoordinator: true,
      lifecycle: "active" as const,
      access: "auto-accept-edits" as const,
      marked: false,
      strict: false,
      startedByCoordinator: false,
    };
    const base = {
      caller: baseCaller,
      profileAllowsStart: true,
      starting: "start-without-asking" as const,
      openWorkers: 0,
      openWorkerLimit: 6,
      startsInLastHour: 0,
      requestedLevel: undefined,
    };

    // Below Full access always proposes, capped at the coordinator's level.
    expect(decideWorkCoordinatorStart(base)).toEqual({
      status: "propose",
      level: "auto-accept-edits",
    });
    expect(decideWorkCoordinatorStart({ ...base, requestedLevel: "auto" })).toMatchObject({
      status: "refused",
      reason: "policy",
    });

    // Plan refuses start completely.
    expect(
      decideWorkCoordinatorStart({
        ...base,
        caller: { ...baseCaller, access: "plan" },
      }),
    ).toMatchObject({ status: "refused", reason: "policy" });

    // Non-coordinator and worker threads are refused.
    expect(
      decideWorkCoordinatorStart({
        ...base,
        caller: { ...baseCaller, designatedCoordinator: false },
      }),
    ).toMatchObject({ status: "refused", reason: "unauthorized" });
    expect(
      decideWorkCoordinatorStart({
        ...base,
        caller: { ...baseCaller, startedByCoordinator: true },
      }),
    ).toMatchObject({ status: "refused", reason: "unauthorized" });

    // At Full access, follows start-without-asking vs propose-for-approval.
    expect(
      decideWorkCoordinatorStart({
        ...base,
        caller: { ...baseCaller, access: "full-access" },
        starting: "start-without-asking",
      }),
    ).toEqual({ status: "start", level: "full-access" });
    expect(
      decideWorkCoordinatorStart({
        ...base,
        caller: { ...baseCaller, access: "full-access" },
        starting: "propose-for-approval",
      }),
    ).toEqual({ status: "propose", level: "full-access" });

    // Open-worker limit and hourly bound.
    expect(
      decideWorkCoordinatorStart({
        ...base,
        caller: { ...baseCaller, access: "full-access" },
        openWorkers: 6,
      }),
    ).toMatchObject({ status: "refused", reason: "limit-reached" });
    expect(
      decideWorkCoordinatorStart({
        ...base,
        caller: { ...baseCaller, access: "full-access" },
        startsInLastHour: 60,
      }),
    ).toMatchObject({ status: "refused", reason: "rate-limited" });

    // Under Strict, a marked coordinator cannot start a worker at Full access.
    expect(
      decideWorkCoordinatorStart({
        ...base,
        caller: { ...baseCaller, access: "full-access", strict: true, marked: true },
      }),
    ).toEqual({ status: "start", level: "auto-accept-edits" });
    expect(
      decideWorkCoordinatorStart({
        ...base,
        caller: { ...baseCaller, access: "full-access", strict: true, marked: true },
        requestedLevel: "full-access",
      }),
    ).toMatchObject({ status: "refused", reason: "policy" });
  });

  it("caps proposal confirmation at the proposed level and refuses cross-Project or settled proposals", () => {
    const proposal = pendingProposal();
    expect(
      decideWorkCoordinatorProposalResolution({
        action: "confirm",
        proposal,
        creationProjectId: projectA,
        creationAccess: "ask-first",
      }),
    ).toMatchObject({ status: "allowed", effectiveAccess: "ask-first" });

    expect(
      decideWorkCoordinatorProposalResolution({
        action: "confirm",
        proposal,
        creationProjectId: projectA,
      }),
    ).toMatchObject({ status: "allowed", effectiveAccess: "auto-accept-edits" });

    expect(
      decideWorkCoordinatorProposalResolution({
        action: "confirm",
        proposal,
        creationProjectId: projectA,
        creationAccess: "full-access",
      }),
    ).toMatchObject({ status: "refused", reason: "creation-above-proposed-level" });

    expect(
      decideWorkCoordinatorProposalResolution({
        action: "confirm",
        proposal,
        creationProjectId: projectB,
        creationAccess: "ask-first",
      }),
    ).toMatchObject({ status: "refused", reason: "creation-project-mismatch" });

    expect(
      decideWorkCoordinatorProposalResolution({
        action: "decline",
        proposal: { ...proposal, status: "declined", resolvedAt: now },
      }),
    ).toMatchObject({ status: "refused", reason: "proposal-not-pending" });
  });

  it("applies Plan's read-only gate to a coordinator's own turn only when Strict is on", () => {
    expect(workCoordinatorTurnAccess("full-access", true)).toBe("plan");
    expect(workCoordinatorTurnAccess("full-access", false)).toBe("full-access");
  });
});
