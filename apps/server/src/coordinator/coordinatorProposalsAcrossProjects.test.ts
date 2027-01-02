import {
  PROPOSAL_ONLY_DECLINED,
  type CheckoutSettings,
  type CodePlannerProposalOutcome,
  type CodePlannerWorkProposal,
} from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvedWorkingFolderId } from "../approvedWorkingFolders";
import {
  readOpenCoordinatorProposerIds,
  readThreadWithCheckout,
} from "../persistence/checkoutThreadProjection";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { ASSIGNMENT_MODEL_REFUSAL } from "../threadModelRule";
import {
  acrossProjectsWithPlanner,
  AWAY,
  AWAY_REMOVED,
  AWAY_SCOPE,
  AWAY_WORKER,
  checkoutThread,
  codeProject,
  COORDINATOR,
  ELSEWHERE,
  HOME,
  HOME_WORKER,
  NOW,
  PROVIDER,
  scopeEntry,
  windowId,
} from "./coordinatorAcrossProjects.test-support";

type Host = ReturnType<typeof acrossProjectsWithPlanner>;
const opened: Host[] = [];
afterEach(() => {
  for (const host of opened.splice(0)) host.close();
});
const asks = { coordinatorStarting: "propose-for-approval" } as CheckoutSettings;
const host = (...input: Parameters<typeof acrossProjectsWithPlanner>) => {
  const made = acrossProjectsWithPlanner(...input);
  made.base.settings = asks;
  opened.push(made);
  return made;
};
const setScope = (h: Host, coordinatorScope: unknown) =>
  h.base.threads.set(COORDINATOR, {
    ...h.base.threads.get(COORDINATOR),
    coordinatorScope,
  } as never);

const change = (h: Host, threadId: string, fields: Record<string, unknown>) =>
  void h.base.threads.set(threadId, { ...h.base.threads.get(threadId), ...fields } as never);

async function propose(h: Host, fields: Record<string, unknown> = {}) {
  const answer = await h.coordinator().start({
    callerThreadId: COORDINATOR,
    windowId,
    fields: {
      operation: "start",
      title: "Fix it",
      prompt: "Fix the build.",
      projectId: AWAY,
      ...fields,
    },
    profileAllowsStart: true,
    scopeOrigin: {},
  });
  expect(answer).toMatchObject({ isError: false, result: { status: "proposed" } });
  return (answer.result as { proposalId: string }).proposalId;
}
const STOP = { kind: THREAD_COMMAND.checkout.setCoordinator, coordinator: false };
const entryOf = (h: Host, id: string) => {
  const entry = [HOME, AWAY]
    .flatMap((projectId) => h.planner().readView(windowId, projectId).proposals)
    .find(({ proposal }) => String(proposal.id) === id);
  if (entry === undefined) throw new Error("The proposal is gone.");
  return entry;
};
/** The same, where the window may no longer read the other Project. */
const proposalOf = (h: Host, id: string) => {
  const hidden = [HOME, AWAY].filter((projectId) => !h.shown.has(projectId));
  for (const projectId of hidden) h.shown.add(projectId);
  try {
    return entryOf(h, id);
  } finally {
    for (const projectId of hidden) h.shown.delete(projectId);
  }
};
const NEW_THREAD = "20000000-0000-4000-8000-0000000000aa";
const ANOTHER_THREAD = "20000000-0000-4000-8000-0000000000ab";
const draft = { title: "Fix it", intent: "Fix the build." };
const never = () => new Promise<never>(() => undefined);
const settle = (h: Host, id: string) => change(h, id, { completedAt: NOW });
/** What a client sends: the coordinator's own base and remote, copied onto the other Project. */
const approve = (
  h: Host,
  id: string,
  creation: Record<string, unknown> = {},
  expectedVersion = proposalOf(h, id).proposalVersion,
): Promise<CodePlannerProposalOutcome> => {
  const { proposal } = proposalOf(h, id);
  const coordinator = checkoutThread(COORDINATOR);
  return h.planner().resolveProposal(windowId, {
    kind: "confirm-planner-work-proposal",
    proposalId: id,
    expectedVersion,
    creation: {
      kind: THREAD_COMMAND.checkout.createManaged,
      threadId: NEW_THREAD,
      projectId: proposal.projectId,
      bindingRevisionId: coordinator.bindingRevisionId,
      title: proposal.title,
      providerInstanceId: PROVIDER,
      modelId: "model-a",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: { ...coordinator.deliveryTarget, branchIntent: "octant/fix-it" },
      sourceBranch: "main",
      startFromOrigin: true,
      remoteName: "elsewhere",
      ...creation,
    },
  });
};
/** What a client sends for work elsewhere: nothing about where it runs. */
const approvePlaced = (h: Host, id: string, creation: Record<string, unknown> = {}) => {
  const { proposal, proposalVersion } = proposalOf(h, id);
  return h.planner().resolveProposal(windowId, {
    kind: "confirm-planner-work-proposal",
    proposalId: id,
    expectedVersion: proposalVersion,
    creation: {
      kind: "create-host-placed-worker",
      threadId: NEW_THREAD,
      projectId: proposal.projectId,
      title: proposal.title,
      providerInstanceId: PROVIDER,
      modelId: "model-a",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      ...creation,
    },
  });
};
const creations = (h: Host) =>
  h.base.executed.flatMap(({ command }) =>
    command.kind === THREAD_COMMAND.checkout.createManaged ? [command] : [],
  );

/** The checkout the coordinator's own Project has, where a worker may start too. */
const checkout = {
  id: "30000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"a".repeat(64)}`,
  kind: "existing-worktree",
  availability: "available",
  head: { kind: "branch", name: "main", oid: "a".repeat(40) },
  observedAt: NOW,
};
const inCheckout = (act: (h: Host) => void) => {
  const h: Host = host(
    AWAY_SCOPE,
    {},
    {},
    {
      checkout,
      observe: async () => {
        act(h);
        return { bindingRevisionId: checkoutThread(COORDINATOR).bindingRevisionId, checkout };
      },
    },
  );
  return h;
};
const approveInCheckout = (h: Host, id: string) =>
  h.planner().resolveProposal(windowId, {
    kind: "confirm-planner-work-proposal",
    proposalId: id,
    expectedVersion: entryOf(h, id).proposalVersion,
    creation: {
      kind: THREAD_COMMAND.checkout.create,
      thread: checkoutThread(NEW_THREAD, {
        title: entryOf(h, id).proposal.title,
        executionPolicy: "approval-gated",
      }),
    },
  });

describe("a proposal for work in another Project", () => {
  it("stands in that Project and shows its base branch", async () => {
    const h = host();
    const id = await propose(h);
    expect(creations(h)).toEqual([]);
    expect(entryOf(h, id).proposal).toMatchObject({
      projectId: AWAY,
      plannerThreadId: COORDINATOR,
      workerOptions: { branchBase: "trunk-2" },
    });
    const graph = h.coordinator().workspaceGraphSnapshot(COORDINATOR, {
      canViewProject: () => true,
    });
    expect(graph?.nodes.find((node) => node.assignmentId === id)?.destination).toMatchObject({
      projectId: AWAY,
      projectName: "Project 2",
    });
  });

  it("starts from that Project's own branch and remote, whatever the client sent", async () => {
    const h = host();
    const outcome = await approve(h, await propose(h));
    expect(outcome.status).toBe("confirmed");
    const [made] = creations(h);
    expect(made).toMatchObject({
      projectId: AWAY,
      bindingRevisionId: `7${AWAY.slice(1)}`,
      sourceBranch: "trunk-2",
      startFromOrigin: false,
      deliveryTarget: {
        proposedBaseBranch: "trunk-2",
        proposedBaseRepository: "local/Project 2",
        remoteName: "origin",
      },
    });
    expect(made).not.toHaveProperty("remoteName");
  });

  it.each([
    ["approved now", async (h: Host, id: string) => (await approve(h, id)).status],
    [
      "approved to start later",
      async (h: Host, id: string) => {
        const queued = await decideAs(h, id, "queue-planner-work-proposal");
        settle(h, HOME_WORKER);
        await h.coordinator().sweep();
        return queued.status;
      },
    ],
  ] as const)(
    "starts from the base the person read, also when that Project moved since: %s",
    async (name, act) => {
      const h = host();
      const id = await propose(h, name === "approved now" ? {} : { after: [HOME_WORKER] });
      expect(entryOf(h, id).proposal.workerOptions?.branchBase).toBe("trunk-2");
      const { executeCode } = h.base.ports;
      Object.assign(h.base.ports, {
        executeCode: async (...input: Parameters<typeof executeCode>) => {
          const answer = await executeCode(...input);
          return input[1].kind === "prepare-code-project-checkout"
            ? {
                ...answer,
                checkout: { head: { kind: "branch", name: "someone-else", oid: "b".repeat(40) } },
              }
            : answer;
        },
      });
      h.restart();
      await act(h, id);
      expect(creations(h)).toMatchObject([
        { sourceBranch: "trunk-2", deliveryTarget: { proposedBaseBranch: "trunk-2" } },
      ]);
    },
  );

  it("names the branch by that Project's prefix, past the names taken there", async () => {
    const h = host();
    h.base.settings = {
      ...asks,
      worktrees: { branchPrefix: "mine/", byProject: { [AWAY]: { branchPrefix: "theirs/" } } },
    } as never;
    const { executeCode } = h.base.ports;
    const asked: unknown[] = [];
    let names: ReadonlyArray<string> = [];
    Object.assign(h.base.ports, {
      executeCode: async (...input: Parameters<typeof executeCode>) => {
        if (input[1].kind !== "list-code-worktree-branch-names") return executeCode(...input);
        asked.push([input[0], input[1].projectId]);
        return { kind: "worktree-branch-names-listed", names };
      },
    });
    h.restart();
    // The approving window shows the coordinator's Project alone.
    h.shown.delete(AWAY);
    for (const [threadId, taken, name] of [
      [NEW_THREAD, [], /^theirs\//u],
      [ANOTHER_THREAD, ["theirs"], /^theirs-/u],
    ] as const) {
      names = taken;
      expect((await approve(h, await propose(h), { threadId })).status).toBe("confirmed");
      expect(creations(h).at(-1)?.deliveryTarget.branchIntent).toMatch(name);
    }
    expect(asked).toEqual([
      [ROUTINE_HOST_SCOPE_ID, AWAY],
      [ROUTINE_HOST_SCOPE_ID, AWAY],
    ]);
  });

  it("takes no folder a client names and the proposal does not", async () => {
    const root = "/repos/shared-docs";
    const folderIn = (projectId: string) => {
      const project = codeProject(projectId, {
        extraFolders: [{ canonicalRoot: root, addedAt: NOW }],
      });
      return { project, workingFolderId: String(approvedWorkingFolderId(project as never, root)) };
    };
    const h = host();
    const away = folderIn(AWAY);
    h.base.projects.set(AWAY, away.project);
    const { workingFolderId } = away;
    expect((await approve(h, await propose(h), { workingFolderId })).status).toBe("confirmed");
    expect(creations(h)[0]).not.toHaveProperty("workingFolderId");
    // At home the person's review offers the Project's folders. One outside the
    // scope is refused, so nothing starts in a place they did not choose.
    const home = folderIn(HOME);
    h.base.projects.set(HOME, home.project);
    const id = await propose(h, { projectId: HOME });
    const inFolder = { threadId: ANOTHER_THREAD, workingFolderId: home.workingFolderId };
    expect(await approve(h, id, inFolder)).toMatchObject({
      status: "refused",
      message: expect.stringContaining("not in this coordinator's scope"),
    });
    const folders = [{ projectId: HOME, folderId: home.workingFolderId }];
    setScope(h, { ...AWAY_SCOPE, folders });
    expect((await approve(h, id, inFolder)).status).toBe("confirmed");
    expect(creations(h)[1]).toMatchObject({ workingFolderId: home.workingFolderId });
  });

  it("says when an approval certainly made nothing, and not when that is unknown", async () => {
    const h = host();
    const id = await propose(h);
    const refusedBy = async (creation?: Record<string, unknown>) => approve(h, id, creation);
    // The limit, a prerequisite, a closed Project and an old version make nothing.
    h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    expect(await refusedBy()).toMatchObject({ status: "refused", nothingMade: true });
    h.base.projects.set(AWAY, codeProject(AWAY));
    const waits = await propose(h, { after: [HOME_WORKER] });
    expect(await approve(h, waits, { threadId: ANOTHER_THREAD })).toMatchObject({
      reason: "creation-not-started",
      nothingMade: true,
    });
    const { proposalVersion } = entryOf(h, id);
    await decideAs(h, id, "hold-planner-work-proposal");
    expect(await approve(h, id, {}, proposalVersion)).toMatchObject({
      reason: "proposal-changed",
      nothingMade: true,
    });
    await decideAs(h, id, "resume-planner-work-proposal");
    // A worker with the submitted id exists, or one approval is on its way.
    expect(await refusedBy({ threadId: HOME_WORKER })).not.toHaveProperty("nothingMade");
    let second: CodePlannerProposalOutcome | undefined;
    whileReadingCheckout(h, async () => (second = await refusedBy()), true);
    h.base.whileCreating = never;
    void approve(h, id);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(second).toMatchObject({ status: "refused" });
    expect(second).not.toHaveProperty("nothingMade");
    const third = await refusedBy();
    expect(third).toMatchObject({ status: "refused" });
    expect(third).not.toHaveProperty("nothingMade");
  });

  it("makes the same worker for a request that names no place, checked as any other", async () => {
    const h = host();
    expect((await approve(h, await propose(h))).status).toBe("confirmed");
    const lean = host();
    const id = await propose(lean);
    // A level above the proposed one is refused before the host places anything.
    expect(await approvePlaced(lean, id, { executionPolicy: "full-access" })).toMatchObject({
      status: "refused",
      reason: "creation-above-proposed-level",
    });
    expect(creations(lean)).toEqual([]);
    expect((await approvePlaced(lean, id)).status).toBe("confirmed");
    expect(creations(lean)).toEqual(creations(h));
  });

  it("places no work at home, where the person reviews the branch and folder", async () => {
    const h = host();
    const id = await propose(h, { projectId: HOME });
    expect(await approvePlaced(h, id)).toMatchObject({
      status: "refused",
      message: expect.stringContaining("only work for another Project"),
      nothingMade: true,
    });
    expect(creations(h)).toEqual([]);
    expect((await approve(h, id)).status).toBe("confirmed");
  });

  it("takes nothing more from a client that names a place all the same", async () => {
    const h = host();
    const id = await propose(h);
    const sent = {
      startFromOrigin: false,
      sourceRevision: "c".repeat(40),
      workingDirectory: "elsewhere",
      forkedFrom: {
        threadId: HOME_WORKER,
        throughOperationId: "20000000-0000-4000-8000-0000000000ac",
      },
      profileId: "20000000-0000-4000-8000-0000000000ad",
    };
    expect((await approve(h, id, sent)).status).toBe("confirmed");
    const { startFromOrigin: _start, ...copied } = sent;
    for (const field of Object.keys(copied)) expect(creations(h)[0]).not.toHaveProperty(field);
  });

  it("leaves an approval at home as the client sent it", async () => {
    const h = host();
    const outcome = await approve(h, await propose(h, { projectId: HOME }));
    expect(outcome.status).toBe("confirmed");
    const { bindingRevisionId, deliveryTarget } = checkoutThread(COORDINATOR);
    expect(creations(h)[0]).toMatchObject({
      projectId: HOME,
      bindingRevisionId,
      sourceBranch: "main",
      startFromOrigin: true,
      remoteName: "elsewhere",
      deliveryTarget: { ...deliveryTarget, branchIntent: "octant/fix-it" },
    });
    // The same request for the other Project is placed there by the host.
    const away = "20000000-0000-4000-8000-0000000000ab";
    expect((await approve(h, await propose(h), { threadId: away })).status).toBe("confirmed");
    expect(creations(h)[1]).toMatchObject({ projectId: AWAY, sourceBranch: "trunk-2" });
  });

  /** One decision about a proposal, from a window that does not show the other Project. */
  const decideAs = (
    h: Host,
    id: string,
    kind: string,
    actor?: unknown,
    fields: Record<string, unknown> = {},
  ) =>
    h
      .planner()
      .resolveProposal(
        windowId,
        { kind, proposalId: id, expectedVersion: proposalOf(h, id).proposalVersion, ...fields },
        undefined,
        actor as never,
      );
  const refusedHere = "This window cannot manage";

  it("can be decided from a window that shows the coordinator's home Project alone", async () => {
    const h = host();
    const id = await propose(h);
    const declined = await propose(h);
    h.shown.delete(AWAY);
    expect((await decideAs(h, id, "hold-planner-work-proposal")).status).toBe("updated");
    expect((await decideAs(h, id, "resume-planner-work-proposal")).status).toBe("updated");
    const edited = await decideAs(h, id, "edit-planner-work-proposal", undefined, {
      executionPolicy: "approval-gated",
    });
    expect(edited.status).toBe("updated");
    expect((await decideAs(h, declined, "decline-planner-work-proposal")).status).toBe("declined");
    // The window cannot send the worker its first message there, so the host does.
    expect(await approve(h, id)).toMatchObject({ status: "confirmed", firstMessage: "sent" });
    expect(h.base.threads.get(NEW_THREAD)?.projectId).toBe(AWAY);
    expect(h.base.hostTurns).toEqual([
      { threadId: NEW_THREAD, prompt: "Fix the build.", scopeOrigin: {} },
    ]);
  });

  it("can be queued from that window too", async () => {
    const h = host();
    const id = await propose(h, { after: [HOME_WORKER] });
    h.shown.delete(AWAY);
    expect((await decideAs(h, id, "queue-planner-work-proposal")).status).toBe("queued");
    // It is still to be declined there once the thread stops coordinating.
    expect(readOpenCoordinatorProposerIds(h.connection)).toEqual([COORDINATOR]);
  });

  describe("whose worker never got its first message", () => {
    const noticeOf = (h: Host) => {
      const node = h
        .coordinator()
        .workspaceGraphSnapshot(COORDINATOR, { canViewProject: () => true })
        ?.nodes.find(({ status }) => status === "blocked");
      return node?.waitingReason?.message;
    };
    const fromHome = async (h: Host) => {
      const id = await propose(h);
      h.shown.delete(AWAY);
      return id;
    };
    /** The approval begins, and the host stops at the point where it hangs. */
    const cutOff = async (h: Host, id: string) => {
      void approve(h, id);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.base.threads.has(NEW_THREAD)).toBe(true);
      h.restart();
    };

    it("tells the person after a crash between the confirmation and the message, and sends nothing", async () => {
      let hangs = true;
      const h: Host = host(AWAY_SCOPE, {
        startHostTurn: async (threadId, prompt, _sender, scopeOrigin) => {
          if (hangs) return never();
          h.base.hostTurns.push({ threadId: String(threadId), prompt, scopeOrigin });
          return { status: "started", operationId: "turn" };
        },
      });
      const id = await fromHome(h);
      await cutOff(h, id);
      expect(proposalOf(h, id).proposal.status).toBe("confirmed");
      hangs = false;
      await h.coordinator().sweep();
      await h.coordinator().sweep();
      expect(noticeOf(h)).toContain("first turn did not start");
      expect(h.base.hostTurns.map(({ threadId }) => threadId)).toEqual([COORDINATOR]);
      // Once the person's own message starts a turn, there is nothing left to say.
      h.base.turns.set(NEW_THREAD, { id: "turn", failed: false });
      expect(noticeOf(h)).toBeUndefined();
    });

    it("tells the person after a crash before the confirmation of work away", async () => {
      const h = host();
      const id = await propose(h);
      const { executeCode } = h.base.ports;
      Object.assign(h.base.ports, {
        executeCode: async (...input: Parameters<typeof executeCode>) => {
          const made = await executeCode(...input);
          return input[1].kind === THREAD_COMMAND.checkout.createManaged ? never() : made;
        },
      });
      await cutOff(h, id);
      expect(h.planner().assignmentProposal(id)?.status).toBe("pending");
      await h.coordinator().sweep();
      expect(proposalOf(h, id).proposal.status).toBe("confirmed");
      expect(noticeOf(h)).toContain("first turn did not start");
      expect(h.base.hostTurns.map(({ threadId }) => threadId)).toEqual([COORDINATOR]);
    });

    it("tells the person after a crash at home in the checkout the Project has, until a turn runs", async () => {
      const h = inCheckout(() => undefined);
      const id = await propose(h, { projectId: HOME });
      h.base.afterRecording = never;
      void approveInCheckout(h, id);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.base.threads.has(NEW_THREAD)).toBe(true);
      h.restart();
      await h.coordinator().sweep();
      expect(entryOf(h, id).proposal.status).toBe("confirmed");
      expect(noticeOf(h)).toContain("first turn did not start");
      h.base.turns.set(NEW_THREAD, { id: "turn", failed: false });
      expect(noticeOf(h)).toBeUndefined();
    });

    it("keeps the notice when the host could not send it, also with no client left to read the answer", async () => {
      const h = host(AWAY_SCOPE, {
        startHostTurn: async () => ({ status: "refused", message: "The provider is off." }),
      });
      expect(await approve(h, await fromHome(h))).toMatchObject({
        status: "confirmed",
        firstMessage: "not-sent",
      });
      expect(noticeOf(h)).toBe("The provider is off.");
      h.restart();
      expect(noticeOf(h)).toBe("The provider is off.");
    });

    it("says it was sent when the turn began and a later write failed", async () => {
      const h = host();
      const id = await fromHome(h);
      Object.assign(h.base.ports.counts, {
        recordHostTurn: () => {
          throw new Error("disk");
        },
      });
      h.restart();
      expect(await approve(h, id)).toMatchObject({ firstMessage: "sent" });
      await h.coordinator().sweep();
      expect(noticeOf(h)).toBeUndefined();
    });

    it.each([
      ["refused", async () => ({ status: "refused" as const, message: "It failed." })],
      [
        "thrown",
        async () => {
          throw new Error("lost");
        },
      ],
    ])(
      "says it was sent when the turn is on record though the answer was %s",
      async (_n, answer) => {
        const h: Host = host(AWAY_SCOPE, {
          startHostTurn: async (threadId) => {
            h.base.turns.set(String(threadId), { id: "turn", failed: true });
            return answer();
          },
        });
        expect(await approve(h, await fromHome(h))).toMatchObject({ firstMessage: "sent" });
        expect(noticeOf(h)).toBeUndefined();
      },
    );

    it("is not sent twice when its turn is on record and failed before it ran", async () => {
      const h: Host = host(AWAY_SCOPE, {
        startHostTurn: async () => ({ status: "refused", message: "The provider is gone." }),
        turnOnRecord: (threadId) => threadId === NEW_THREAD,
      });
      // The client sends the message itself when it hears that none was sent.
      expect(await approve(h, await fromHome(h))).toMatchObject({ firstMessage: "sent" });
      expect(h.queued()).toMatchObject([{ status: "dispatched", workerThreadId: NEW_THREAD }]);
    });

    it("leaves no open start behind once the message went out", async () => {
      const h: Host = host(AWAY_SCOPE, {
        startHostTurn: async (threadId, prompt, _sender, scopeOrigin) => {
          h.base.hostTurns.push({ threadId: String(threadId), prompt, scopeOrigin });
          await h.coordinator().sweep();
          return { status: "started", operationId: "turn" };
        },
      });
      expect(await approve(h, await fromHome(h))).toMatchObject({ firstMessage: "sent" });
      expect(h.queued()).toMatchObject([{ status: "dispatched", workerThreadId: NEW_THREAD }]);
      await h.coordinator().sweep();
      expect(h.base.hostTurns).toEqual([
        { threadId: NEW_THREAD, prompt: "Fix the build.", scopeOrigin: {} },
      ]);
    });
  });

  it("leaves the first message to a window that shows the Project", async () => {
    const h = host();
    const outcome = await approve(h, await propose(h));
    expect(outcome.status).toBe("confirmed");
    expect(outcome).not.toHaveProperty("firstMessage");
    expect(h.base.hostTurns).toEqual([]);
  });

  it.each([
    ["the window does not show the home Project", false, (h: Host) => void h.shown.delete(HOME)],
    ["the Project left the scope", true, (h: Host) => setScope(h, AWAY_REMOVED)],
    [
      "the coordinator stopped",
      true,
      (h: Host) =>
        h.base.threads.set(COORDINATOR, {
          ...h.base.threads.get(COORDINATOR),
          coordinator: undefined,
          coordinatorScope: undefined,
        } as never),
    ],
  ])(
    "can at most be declined from another window once %s",
    async (_name, declinedFromHome, arrange) => {
      const h = host();
      const id = await propose(h);
      h.shown.delete(AWAY);
      arrange(h);
      for (const kind of [
        "hold-planner-work-proposal",
        "resume-planner-work-proposal",
        "queue-planner-work-proposal",
        "use-builder-for-planner-work-proposal",
      ]) {
        await expect(decideAs(h, id, kind)).rejects.toThrow(refusedHere);
      }
      await expect(
        decideAs(h, id, "edit-planner-work-proposal", undefined, {
          executionPolicy: "approval-gated",
        }),
      ).rejects.toThrow(refusedHere);
      await expect(approve(h, id)).rejects.toThrow(refusedHere);
      expect(proposalOf(h, id).proposal.status).toBe("pending");
      if (declinedFromHome) {
        for (const kind of ["agent", "system"]) {
          await expect(
            decideAs(h, id, "decline-planner-work-proposal", { kind, actorId: COORDINATOR }),
          ).rejects.toThrow(refusedHere);
        }
      }
      const decline = decideAs(h, id, "decline-planner-work-proposal");
      if (declinedFromHome) expect((await decline).status).toBe("declined");
      else await expect(decline).rejects.toThrow(refusedHere);
      expect(creations(h)).toEqual([]);
      expect(h.base.hostTurns).toEqual([]);
    },
  );

  describe("read from the coordinator's home Project", () => {
    const homeView = (h: Host) =>
      h
        .planner()
        .readView(windowId, HOME)
        .proposals.map(({ proposal }) => [String(proposal.id), String(proposal.projectId)]);

    it.each([
      ["the window shows only that Project", (h: Host) => void h.shown.delete(AWAY)],
      ["the coordinator stopped", (h: Host) => h.person(STOP)],
      [
        "the coordinator is archived",
        (h: Host) =>
          h.base.threads.set(COORDINATOR, {
            ...h.base.threads.get(COORDINATOR),
            lifecycle: "archived",
          } as never),
      ],
      [
        "the other Project is archived",
        (h: Host) => {
          h.shown.delete(AWAY);
          h.base.projects.set(AWAY, {
            ...h.base.projects.get(AWAY),
            lifecycle: "archived",
          } as never);
        },
      ],
    ])("lists what waits for another Project when %s", async (_name, arrange) => {
      const h = host();
      const id = await propose(h);
      await arrange(h);
      expect(homeView(h)).toEqual([[id, AWAY]]);
      expect((await decideAs(h, id, "decline-planner-work-proposal")).status).toBe("declined");
      expect(homeView(h)).toEqual([]);
    });

    it.each([
      ["stands", () => undefined, undefined],
      ["stopped", (h: Host) => h.person(STOP), /no longer a coordinator/],
      [
        "is archived",
        (h: Host) => change(h, COORDINATOR, { lifecycle: "archived" }),
        /is archived/,
      ],
      ["is marked Done", (h: Host) => change(h, COORDINATOR, { markedDoneAt: NOW }), /marked Done/],
      ["lost the place", (h: Host) => setScope(h, AWAY_REMOVED), /removed this place/],
      [
        "finds the Project closed",
        (h: Host) =>
          void h.base.projects.set(AWAY, {
            ...h.base.projects.get(AWAY),
            crossProjectThreadReads: "disabled",
          } as never),
        /closed to this coordinator/,
      ],
    ])("says why no approval goes through when the coordinator %s", async (_name, arrange, why) => {
      const h = host();
      const id = await propose(h);
      await arrange(h);
      const [entry] = h.planner().readView(windowId, HOME).proposals;
      if (why === undefined) expect(entry?.approvalBlocked).toBeUndefined();
      else {
        expect(entry?.approvalBlocked).toMatch(why);
        expect(entry?.approvalBlocked).not.toContain(codeProject(AWAY).name);
        const refusal = await approve(h, id).catch((error: unknown) => ({
          status: "refused",
          error,
        }));
        expect(refusal.status).toBe("refused");
      }
    });

    it("gives a reader who may not see both Projects one sentence, whatever the reason", async () => {
      for (const arrange of [
        (h: Host) => h.person(STOP),
        async (h: Host) => void change(h, COORDINATOR, { markedDoneAt: NOW }),
        async (h: Host) => setScope(h, AWAY_REMOVED),
      ]) {
        const h = host();
        const id = await propose(h);
        await arrange(h);
        const read = (projectId: string) =>
          h
            .planner()
            .readView(windowId, projectId)
            .proposals.find(({ proposal }) => String(proposal.id) === id)?.approvalBlocked;
        expect(read(HOME)).toBe(read(AWAY));
        expect(read(HOME)).not.toBe(PROPOSAL_ONLY_DECLINED);
        h.shown.delete(AWAY);
        expect(read(HOME)).toBe(PROPOSAL_ONLY_DECLINED);
        h.shown.add(AWAY).delete(HOME);
        expect(read(AWAY)).toBe(PROPOSAL_ONLY_DECLINED);
      }
    });

    it.each([
      ["before the worker is made", (h: Host, close: () => void) => void close(), undefined],
      [
        "while the worker is made",
        (h: Host, close: () => void) => void (h.base.whileCreating = async () => close()),
        ASSIGNMENT_MODEL_REFUSAL,
      ],
    ])("tells a refusal %s to who may see that Project", async (_n, when, saved) => {
      const h = host();
      const id = await propose(h);
      when(h, () => h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`));
      const { name } = codeProject(AWAY);
      const refused = await approve(h, id);
      expect(refused).toMatchObject({ status: "refused", nothingMade: true });
      expect("message" in refused && refused.message).toContain(`provider rule of ${name}`);
      expect(h.planner().assignmentProposal(id)?.creationAttempt?.message).toBe(saved);
      const read = () => {
        const [entry] = h.planner().readView(windowId, HOME).proposals;
        return entry?.proposal.creationAttempt?.message;
      };
      if (saved !== undefined) expect(read()).toContain(`provider rule of ${name}`);
      h.shown.delete(AWAY);
      expect(read()).toBe(saved);
      const again = await approve(h, id);
      expect("message" in again && again.message).toBe(ASSIGNMENT_MODEL_REFUSAL);
    });

    it("says in both Projects' lists that the host places it, and not for work at home", async () => {
      const h = host();
      const away = await propose(h);
      const home = await propose(h, { projectId: HOME });
      const placed = (projectId: string) =>
        h
          .planner()
          .readView(windowId, projectId)
          .proposals.map(({ proposal, placedByHost }) => [String(proposal.id), placedByHost]);
      expect(placed(AWAY)).toEqual([[away, true]]);
      expect(Object.fromEntries(placed(HOME))).toEqual({ [away]: true, [home]: undefined });
      await decideAs(h, away, "decline-planner-work-proposal");
      expect(placed(AWAY)).toEqual([[away, undefined]]);
    });

    it("keeps the reason of work on hold when a client holds it again", async () => {
      const h = host();
      const id = await propose(h);
      await decideAs(h, id, "hold-planner-work-proposal", undefined, { reason: "Wait for Ada." });
      const before = entryOf(h, id);
      const again = await decideAs(h, id, "hold-planner-work-proposal", undefined, {
        reason: "Held from the preview.",
      });
      expect(again).toMatchObject({
        status: "updated",
        proposal: { held: { reason: "Wait for Ada." } },
      });
      expect(entryOf(h, id)).toEqual(before);
    });

    it("lists nothing of another coordinator or of a window without that Project", async () => {
      const h = host();
      await propose(h);
      expect(h.planner().readView(windowId, ELSEWHERE).proposals).toEqual([]);
      h.shown.delete(HOME);
      expect(() => homeView(h)).toThrow(refusedHere);
    });
  });

  it("gives an agent and the host's own timer nothing", async () => {
    const h = host();
    const id = await propose(h);
    h.shown.delete(AWAY);
    for (const kind of ["agent", "system"]) {
      await expect(
        decideAs(h, id, "decline-planner-work-proposal", { kind, actorId: COORDINATOR }),
      ).rejects.toThrow(refusedHere);
    }
    expect(proposalOf(h, id).proposal.status).toBe("pending");
  });

  it("is approved once when two windows approve it together", async () => {
    let waiting: (() => void) | undefined;
    const h = host(AWAY_SCOPE);
    const id = await propose(h);
    const second = "20000000-0000-4000-8000-0000000000ab";
    const third: CodePlannerProposalOutcome[] = [];
    h.base.whileCreating = () => new Promise<void>((resolve) => (waiting = resolve));
    const approvals = [approve(h, id), approve(h, id, { threadId: second })];
    const lost = await Promise.race(approvals);
    expect(lost).toMatchObject({ status: "refused", reason: "proposal-changed" });
    third.push(await decideAs(h, id, "decline-planner-work-proposal"));
    expect(third[0]).toMatchObject({
      status: "refused",
      message: expect.stringContaining("already creating its thread"),
    });
    while (waiting === undefined) await new Promise((resolve) => setImmediate(resolve));
    waiting();
    const outcomes = await Promise.all(approvals);
    expect(outcomes.map(({ status }) => status).toSorted()).toEqual(["confirmed", "refused"]);
    expect(creations(h)).toHaveLength(1);
  });

  it("is listed while a direct approval makes its worker, and waits on hold when overtaken", async () => {
    const h = host();
    const id = await propose(h);
    h.base.whileCreating = async () => {
      h.base.whileCreating = undefined;
      const { effects } = await h.preview({
        kind: "scope",
        places: { projectIds: [], folders: [] },
      });
      expect(effects.map(({ kind, subjectId }) => [kind, String(subjectId)])).toEqual([
        ["worker-goes-on", AWAY_WORKER],
        ["approval-held", id],
      ]);
      await h.saveScope([]);
    };
    expect((await approve(h, id)).status).toBe("refused");
    expect(h.base.threads.has(NEW_THREAD)).toBe(false);
    expect(entryOf(h, id).proposal).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining("removed this place") },
    });
  });

  /** Runs once, as the host reads the other Project's checkout for an approval. */
  const whileReadingCheckout = (h: Host, act: () => Promise<unknown>, readable: boolean) => {
    const { executeCode } = h.base.ports;
    let ran = false;
    Object.assign(h.base.ports, {
      executeCode: async (...input: Parameters<typeof executeCode>) => {
        if (input[1].kind !== "prepare-code-project-checkout" || ran) return executeCode(...input);
        ran = true;
        await act();
        if (!readable) throw new Error("The checkout cannot be read.");
        return executeCode(...input);
      },
    });
    h.restart();
  };

  it.each([
    ["the place is taken out", true, { kind: "scope", places: { projectIds: [], folders: [] } }],
    ["the place is taken out", false, { kind: "scope", places: { projectIds: [], folders: [] } }],
    ["the coordinator is stopped", true, { kind: "stop" }],
    ["the coordinator is stopped", false, { kind: "stop" }],
  ])(
    "is listed once and waits on hold when %s while an approval reads the checkout (readable: %s)",
    async (_name, readable, asked) => {
      const h = host();
      const id = await propose(h);
      whileReadingCheckout(
        h,
        async () => {
          const { effects, digest } = await h.preview(asked);
          expect(
            effects.flatMap(({ kind, subjectId }) => (String(subjectId) === id ? [kind] : [])),
          ).toEqual(["approval-held"]);
          await (asked.kind === "stop"
            ? h.person({
                kind: THREAD_COMMAND.checkout.setCoordinator,
                coordinator: false,
                previewDigest: digest,
              })
            : h.saveScope([]));
        },
        readable,
      );
      expect((await approve(h, id)).status).toBe("refused");
      expect(creations(h)).toEqual([]);
      const { proposal, proposalVersion } = proposalOf(h, id);
      // The window that approved keeps its marker until the host says, at a
      // newer version, that the attempt it sent made nothing.
      expect(proposalVersion).toBeGreaterThan(1);
      expect(proposal).toMatchObject({
        status: "pending",
        held: {},
        creationAttempt: { status: "failed", threadId: NEW_THREAD },
      });
      if (asked.kind === "stop") return;
      // Adding the place back approves nothing. The person resumes it first.
      await h.saveScope([AWAY]);
      expect(await approve(h, id)).toMatchObject({ status: "refused", reason: "proposal-held" });
    },
  );

  it.each([
    ["marked Done", { completedAt: NOW, markedDoneAt: NOW }],
    ["archived", { lifecycle: "archived" }],
    [undefined, {}],
  ] as const)(
    "waits on hold when the coordinator is %s while an approval fails to read the checkout",
    async (reason, fields) => {
      const h = host();
      const id = await propose(h);
      // An ending from before the approval, since undone, holds nothing.
      h.record({ completedAt: NOW, markedDoneAt: NOW });
      h.record({ completedAt: undefined, markedDoneAt: undefined });
      whileReadingCheckout(h, async () => h.record(fields), false);
      expect((await approve(h, id)).status).toBe("refused");
      const { proposal } = proposalOf(h, id);
      expect(proposal).toMatchObject({ status: "pending", creationAttempt: { status: "failed" } });
      if (reason === undefined) expect(proposal.held).toBeUndefined();
      else expect(proposal.held?.reason).toContain(reason);
    },
  );

  it.each([
    ["archive", { kind: THREAD_COMMAND.checkout.changeLifecycle, lifecycle: "archived" }],
    ["settle", { kind: THREAD_COMMAND.checkout.complete }],
  ])(
    "is not dropped by an agent that asks to %s while its worker is made",
    async (act, command) => {
      const h = host();
      const id = await propose(h);
      let refusal: unknown;
      h.base.whileCreating = async () => {
        h.base.whileCreating = undefined;
        refusal = await h.agentUnasked(command).catch((error: unknown) => error);
      };
      expect((await approve(h, id)).status).toBe("confirmed");
      expect(refusal).toMatchObject({
        failure: { message: expect.stringContaining(`Only a person can ${act} it`) },
      });
    },
  );

  it("counts a worker once while its first message is sent", async () => {
    let during: CodePlannerProposalOutcome | undefined;
    let started: unknown;
    let next = "";
    const h: Host = host(AWAY_SCOPE, {
      startHostTurn: async (threadId) => {
        if (String(threadId) === NEW_THREAD) {
          h.shown.add(AWAY);
          during = await approve(h, next, { threadId: ANOTHER_THREAD });
          h.base.settings = { coordinatorOpenWorkerLimit: 5 } as CheckoutSettings;
          started = await h.coordinator().start({
            callerThreadId: COORDINATOR,
            windowId,
            fields: { operation: "start", title: "More", prompt: "More." },
            profileAllowsStart: true,
            scopeOrigin: {},
          });
        }
        return { status: "started", operationId: `turn-${String(threadId)}` };
      },
    });
    const id = await propose(h);
    next = await propose(h);
    // Two workers, the one being told, and one more make four.
    h.base.settings = { ...asks, coordinatorOpenWorkerLimit: 4 } as CheckoutSettings;
    h.shown.delete(AWAY);
    expect(await approve(h, id)).toMatchObject({ firstMessage: "sent" });
    expect(during?.status).toBe("confirmed");
    expect(started).toMatchObject({ isError: false });
  });

  it("keeps the first other Project out while an approved worker at home is made", async () => {
    const h = host(null);
    const id = await propose(h, { projectId: HOME });
    let refusal: unknown;
    h.base.whileCreating = async () => {
      h.base.whileCreating = undefined;
      refusal = await h.saveScope([AWAY]).catch((error: unknown) => error);
    };
    expect((await approve(h, id)).status).toBe("confirmed");
    expect(refusal).toMatchObject({ failure: { message: expect.stringContaining("starting") } });
    expect(h.reload().coordinatorScope).toBeUndefined();
    await h.saveScope([AWAY]);
    expect(h.reload().coordinatorScope?.projects).toHaveLength(1);
  });

  it.each([
    ["stopped the coordinator", { coordinator: undefined, coordinatorScope: undefined }],
    ["removed this place", { coordinatorScope: AWAY_REMOVED }],
  ])(
    "waits on hold when the person %s before the worktree step, through the host's own creation",
    async (reason, fields) => {
      const prepared: string[] = [];
      const commit = async () => {
        throw new Error("No worktree may be made.");
      };
      const h: Host = host(
        AWAY_SCOPE,
        {},
        {
          prepare: async () => {
            prepared.push("prepared");
            h.base.threads.set(COORDINATOR, {
              ...h.base.threads.get(COORDINATOR),
              ...fields,
            } as never);
            return {
              status: "prepared",
              preparation: {
                checkoutKind: "managed-worktree",
                branchIntent: "octant/fix-it",
                resolvedHead: "a".repeat(40),
                repositoryId: `repo_${"a".repeat(64)}`,
                checkoutId: "30000000-0000-4000-8000-0000000000aa",
              },
            };
          },
          commit,
        },
      );
      const id = await propose(h);
      expect(await approve(h, id)).toMatchObject({
        status: "refused",
        reason: "creation-not-started",
      });
      expect(prepared).toEqual(["prepared"]);
      expect(entryOf(h, id).proposal).toMatchObject({
        status: "pending",
        creationAttempt: { status: "failed" },
        held: { reason: expect.stringContaining(reason) },
      });
    },
  );

  describe("that starts in the checkout the Project already has", () => {
    const approvePlain = async (h: Host) => {
      const id = await propose(h, { projectId: HOME });
      const outcome = await approveInCheckout(h, id);
      return { id, outcome };
    };
    const recorded = (h: Host) => readThreadWithCheckout(h.connection, NEW_THREAD as never);

    it("starts there while nothing changed", async () => {
      const h = inCheckout(() => undefined);
      expect((await approvePlain(h)).outcome.status).toBe("confirmed");
      expect(recorded(h)?.id).toBe(NEW_THREAD);
    });

    it("belongs to its coordinator, with what the host chose for it, and a client names none of it", async () => {
      const h = inCheckout(() => undefined);
      h.base.threads.set(HOME_WORKER, {
        ...h.base.threads.get(HOME_WORKER),
        completedAt: NOW,
      } as never);
      const choice = { role: "deep", rank: "main" } as const;
      const proposed = h.planner().proposeForCoordinator(COORDINATOR as never, draft, {
        executionPolicy: "approval-gated",
        providerInstanceId: PROVIDER,
        modelId: "model-a",
        choice,
        flow: "Careful",
        after: [HOME_WORKER],
      });
      if (proposed.status !== "proposed") throw new Error(proposed.message);
      const id = String(proposed.proposal.id);
      const creation = (fields: Record<string, unknown> = {}) => ({
        kind: THREAD_COMMAND.checkout.create,
        thread: checkoutThread(NEW_THREAD, { executionPolicy: "approval-gated", ...fields }),
      });
      const confirm = (fields: Record<string, unknown> = {}) =>
        h.planner().resolveProposal(windowId, {
          kind: "confirm-planner-work-proposal",
          proposalId: id,
          expectedVersion: entryOf(h, id).proposalVersion,
          creation: creation(fields),
        });
      expect(await confirm({ coordinatorThreadId: AWAY_WORKER })).toMatchObject({
        status: "refused",
      });
      expect(recorded(h)).toBeUndefined();
      expect((await confirm()).status).toBe("confirmed");
      expect(recorded(h)).toMatchObject({
        coordinatorThreadId: COORDINATOR,
        coordinatorChoice: choice,
        coordinatorFlow: "Careful",
        coordinatorAfter: [HOME_WORKER],
      });
    });

    it("stands in the Workers list, the open-worker limit and the preview of a Stop", async () => {
      const h = inCheckout(() => undefined);
      expect((await approvePlain(h)).outcome.status).toBe("confirmed");
      expect(
        h
          .coordinator()
          .workspaceGraphSnapshot(COORDINATOR, { canViewProject: () => true })
          ?.nodes.some(({ threadId }) => String(threadId) === NEW_THREAD),
      ).toBe(true);
      const { effects } = await h.preview({ kind: "stop" });
      expect(effects).toContainEqual(
        expect.objectContaining({ kind: "worker-goes-on", subjectId: NEW_THREAD }),
      );
      const next = await propose(h);
      h.base.settings = { ...asks, coordinatorOpenWorkerLimit: 3 } as CheckoutSettings;
      expect(await approve(h, next, { threadId: ANOTHER_THREAD })).toMatchObject({
        status: "refused",
        reason: "capacity-unavailable",
      });
    });

    it("waits on hold when Stop overtakes it, as a worktree's start does", async () => {
      const h = inCheckout(() =>
        h.base.threads.set(COORDINATOR, {
          ...h.base.threads.get(COORDINATOR),
          coordinator: undefined,
          coordinatorScope: undefined,
        } as never),
      );
      const { id, outcome } = await approvePlain(h);
      expect(outcome).toMatchObject({ status: "refused", reason: "creation-not-started" });
      expect(recorded(h)).toBeUndefined();
      expect(entryOf(h, id).proposal).toMatchObject({
        status: "pending",
        held: { reason: expect.stringContaining("stopped the coordinator") },
      });
    });

    it("asks once more in the step that records the thread", async () => {
      const h = inCheckout(() => undefined);
      let asked = 0;
      const id = await propose(h, { projectId: HOME });
      const approvedCreation = h.coordinator().approvedCreation.bind(h.coordinator());
      h.coordinator().approvedCreation = async (input) => {
        const placed = await approvedCreation(input);
        return placed.status !== "ok"
          ? placed
          : {
              ...placed,
              // The first look finds nothing. The person stops it before the second.
              creationRefusal: () =>
                (asked += 1) === 1 ? undefined : "You stopped the coordinator.",
            };
      };
      const outcome = await h.planner().resolveProposal(windowId, {
        kind: "confirm-planner-work-proposal",
        proposalId: id,
        expectedVersion: entryOf(h, id).proposalVersion,
        creation: {
          kind: THREAD_COMMAND.checkout.create,
          thread: checkoutThread(NEW_THREAD, { executionPolicy: "approval-gated" }),
        },
      });
      expect(asked).toBe(2);
      expect(outcome.status).toBe("refused");
      expect(recorded(h)).toBeUndefined();
      expect(entryOf(h, id).proposal).toMatchObject({
        status: "pending",
        creationAttempt: { status: "failed" },
      });
    });
  });

  it.each([
    ["the person removed the Project", (h: Host) => setScope(h, AWAY_REMOVED), "scope"],
    ["the coordinator lost its scope", (h: Host) => setScope(h, undefined), "scope"],
    [
      "the Project was archived",
      (h: Host) => h.base.projects.set(AWAY, codeProject(AWAY, { lifecycle: "archived" })),
      "no longer active",
    ],
    [
      "the Project shut other Projects' agents out",
      (h: Host) =>
        h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" })),
      "keeps agents in other Projects out",
    ],
    [
      "a Project in scope refuses the model",
      (h: Host) => h.base.refusedModels.add(`${HOME} ${PROVIDER}:model-a`),
      "Project 1",
    ],
  ])("is not approved once %s, and stays undecided", async (_name, change, message) => {
    const h = host();
    const id = await propose(h);
    change(h);
    expect(await approve(h, id)).toMatchObject({
      status: "refused",
      message: expect.stringContaining(message),
    });
    expect(creations(h)).toEqual([]);
    expect(entryOf(h, id).proposal.status).toBe("pending");
    setScope(h, AWAY_SCOPE);
    h.base.projects.set(AWAY, codeProject(AWAY));
    h.base.refusedModels.clear();
    expect((await approve(h, id)).status).toBe("confirmed");
  });

  describe("that was approved to start later and cannot start", () => {
    /** A queued start whose prerequisite is done, on a host that refuses worktrees. */
    const queued = async (refuse: (threadId: string) => string | undefined) => {
      const h = host();
      const { executeCode } = h.base.ports;
      Object.assign(h.base.ports, {
        executeCode: async (...input: Parameters<typeof executeCode>) => {
          const command = input[1];
          const refusal =
            command.kind === THREAD_COMMAND.checkout.createManaged
              ? refuse(String(command.threadId))
              : undefined;
          if (refusal !== undefined) throw new Error(refusal);
          return executeCode(...input);
        },
      });
      h.restart();
      const id = await propose(h, { after: [HOME_WORKER] });
      expect((await decideAs(h, id, "queue-planner-work-proposal")).status).toBe("queued");
      h.base.threads.set(HOME_WORKER, {
        ...h.base.threads.get(HOME_WORKER),
        completedAt: NOW,
      } as never);
      return { h, id };
    };
    const queueAgain = async (h: Host, id: string) => {
      expect((await decideAs(h, id, "resume-planner-work-proposal")).status).toBe("updated");
      expect((await decideAs(h, id, "queue-planner-work-proposal")).status).toBe("queued");
    };

    it("goes on hold with the reason, and starts once the person resumes it", async () => {
      const left = new Set<string>();
      const { h, id } = await queued((threadId) => {
        if (left.has(threadId)) return "A managed worktree already exists for this thread.";
        if (left.size > 0) return undefined;
        left.add(threadId);
        return "The checkout cannot be read.";
      });
      await h.coordinator().sweep();
      expect(proposalOf(h, id).proposal).toMatchObject({
        status: "pending",
        held: { reason: expect.stringContaining("cannot be read") },
      });
      expect(h.queued().map(({ status }) => status)).toEqual(["cancelled"]);
      await queueAgain(h, id);
      await h.coordinator().sweep();
      const { proposal } = proposalOf(h, id);
      expect(proposal).toMatchObject({ status: "confirmed" });
      if (proposal.status !== "confirmed") return;
      expect(left.has(String(proposal.createdThreadId))).toBe(false);
      expect(h.base.threads.get(String(proposal.createdThreadId))?.coordinatorThreadId).toBe(
        COORDINATOR,
      );
    });

    it("knows the worker of a later try after a crash, and makes no second one", async () => {
      let tries = 0;
      const { h, id } = await queued(() => ((tries += 1) === 1 ? "The disk is full." : undefined));
      await h.coordinator().sweep();
      await queueAgain(h, id);
      const { executeCode } = h.base.ports;
      Object.assign(h.base.ports, {
        executeCode: async (...input: Parameters<typeof executeCode>) => {
          const made = await executeCode(...input);
          return input[1].kind === THREAD_COMMAND.checkout.createManaged ? never() : made;
        },
      });
      h.restart();
      void h.coordinator().sweep();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const made = [...h.base.threads.keys()].length;
      h.restart();
      expect((await decideAs(h, id, "decline-planner-work-proposal")).status).toBe("refused");
      expect(proposalOf(h, id).proposal.status).toBe("confirmed");
      await h.coordinator().sweep();
      expect(h.base.threads.size).toBe(made);
      expect(tries).toBe(2);
    });

    it("goes on hold with a long title in the reason, cut where a word ends", async () => {
      const h = host();
      // Long enough that a plain cut leaves a space at the end of the reason.
      for (let length = 160; length <= 200; length += 1) {
        const title = "x".repeat(length);
        const made = h
          .planner()
          .proposeForCoordinator(COORDINATOR as never, { title, intent: "Go." });
        if (made.status !== "proposed") throw new Error(made.message);
        const first = String(made.proposal.id);
        const id = await propose(h, { after: [first] });
        expect((await decideAs(h, id, "queue-planner-work-proposal")).status).toBe("queued");
        await decideAs(h, first, "decline-planner-work-proposal");
        await h.coordinator().sweep();
        expect(proposalOf(h, id).proposal, String(length)).toMatchObject({ status: "pending" });
        expect(proposalOf(h, id).proposal.held?.reason).toMatch(/^"x+/u);
        await decideAs(h, id, "decline-planner-work-proposal");
      }
    });

    it("lets one start that cannot be saved stop no other work", async () => {
      const problems: unknown[] = [];
      const h = host(AWAY_SCOPE, { onError: (_what, error) => void problems.push(error) });
      const { holdProposal } = h.base.ports;
      const prerequisite = await propose(h);
      const stuck = await propose(h, { after: [prerequisite] });
      const fine = await propose(h, { after: [HOME_WORKER], title: "Another" });
      for (const id of [stuck, fine]) {
        expect((await decideAs(h, id, "queue-planner-work-proposal")).status).toBe("queued");
      }
      await decideAs(h, prerequisite, "decline-planner-work-proposal");
      Object.assign(h.base.ports, {
        holdProposal: (id: string, ...rest: [string, never]) => {
          if (id === stuck) throw new Error("This one cannot be saved.");
          return holdProposal?.(id, ...rest);
        },
      });
      h.restart();
      change(h, HOME_WORKER, { completedAt: NOW });
      await h.coordinator().sweep();
      expect(proposalOf(h, fine).proposal.status).toBe("confirmed");
      expect(problems).toHaveLength(1);
      // Every sweep tries again, and says so once.
      await h.coordinator().sweep();
      expect(problems).toHaveLength(1);
      Object.assign(h.base.ports, { holdProposal });
      h.restart();
      await h.coordinator().sweep();
      expect(proposalOf(h, stuck).proposal.held?.reason).toMatch(/declined/iu);
    });

    it("goes on hold when what it waits for can never settle", async () => {
      const h = host();
      const first = await propose(h);
      const id = await propose(h, { after: [first] });
      expect((await decideAs(h, id, "queue-planner-work-proposal")).status).toBe("queued");
      expect((await decideAs(h, first, "decline-planner-work-proposal")).status).toBe("declined");
      await h.coordinator().sweep();
      expect(proposalOf(h, id).proposal).toMatchObject({
        status: "pending",
        held: { reason: expect.stringMatching(/declined/iu) },
      });
    });
  });

  describe("whose worker could not be made", () => {
    type Step = "prepare" | "commit";
    /** An approval through the host's own creation. `during` answers in place of one step. */
    const making = (during: (h: Host) => Partial<Record<Step, () => Promise<unknown>>>) => {
      const steps: Partial<Record<Step, () => Promise<unknown>>> = {};
      const h: Host = host(
        AWAY_SCOPE,
        {},
        {
          prepare: () =>
            steps.prepare?.() ??
            Promise.resolve({
              status: "prepared",
              preparation: {
                checkoutKind: "managed-worktree",
                mode: "local",
                branchIntent: "octant/fix-it",
                sourceBranch: "trunk-2",
                resolvedHead: "a".repeat(40),
                repositoryId: `repo_${"a".repeat(64)}`,
                checkoutId: "30000000-0000-4000-8000-0000000000aa",
              },
            }),
          commit: () => steps.commit?.() ?? Promise.reject(new Error("The disk is full.")),
        },
      );
      Object.assign(steps, during(h));
      return h;
    };
    const stop = async (h: Host) => {
      const { digest, effects } = await h.preview({ kind: "stop" });
      expect(effects.map(({ kind }) => kind)).toContain("approval-held");
      await h.person({ ...STOP, previewDigest: digest });
    };
    const gitFails = { status: "refused", reason: "ref-ambiguous" };
    const endings: ReadonlyArray<
      readonly [string, (h: Host) => Promise<unknown> | undefined, string | undefined]
    > = [
      ["nothing else changed, as it always did", () => undefined, undefined],
      ["the person stopped the coordinator", stop, "stopped the coordinator"],
      ["the person took the place out", (h) => h.saveScope([]), "removed this place"],
      [
        "the coordinator was marked Done",
        async (h) => h.record({ completedAt: NOW, markedDoneAt: NOW }),
        "marked Done",
      ],
      [
        "the coordinator was archived",
        async (h) => h.record({ lifecycle: "archived" }),
        "archived",
      ],
    ];
    const expectReturned = (
      h: Host,
      id: string,
      reason: string | undefined,
      proposal: CodePlannerWorkProposal | undefined = proposalOf(h, id).proposal,
    ) => {
      expect(proposal).toMatchObject({
        status: "pending",
        creationAttempt: { status: "failed", threadId: NEW_THREAD },
      });
      if (reason === undefined) expect(proposal?.held).toBeUndefined();
      else expect(proposal?.held?.reason).toContain(reason);
    };

    it.each(
      endings.flatMap(([name, act, reason]) =>
        (["prepare", "commit"] as const).map((step) => [step, name, act, reason] as const),
      ),
    )("returns to the person when Git fails in %s and %s", async (step, _name, act, reason) => {
      const h = making((self) => ({
        [step]: async () => {
          await act(self);
          return gitFails;
        },
      }));
      const id = await propose(h);
      expect(await approve(h, id)).toMatchObject({
        status: "refused",
        reason: "creation-not-started",
      });
      expectReturned(h, id, reason);
      expect((await decideAs(h, id, "decline-planner-work-proposal")).status).toBe("declined");
    });

    it("returns to the person when the creation fails with an error nobody expected", async () => {
      const h = making(() => ({}));
      const id = await propose(h);
      expect((await approve(h, id)).status).toBe("refused");
      expectReturned(h, id, undefined);
    });

    it.each(endings)(
      "returns to the person after a crash with no thread, when %s",
      async (_name, act, reason) => {
        const h = making((self) => ({
          commit: async () => {
            await act(self);
            return never();
          },
        }));
        const id = await propose(h);
        void approve(h, id);
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(proposalOf(h, id).proposal.creationAttempt?.status).toBe("creating");
        h.restart();
        await h.coordinator().sweep();
        // Read as saved. Opening the list would make the repair itself.
        expectReturned(h, id, reason, h.planner().assignmentProposal(id));
        expect((await decideAs(h, id, "decline-planner-work-proposal")).status).toBe("declined");
      },
    );

    it("records the repair as the host's own act, whoever reads the list", async () => {
      const h = making(() => ({ commit: never }));
      const id = await propose(h);
      void approve(h, id);
      await new Promise((resolve) => setTimeout(resolve, 40));
      h.restart();
      expect(entryOf(h, id).proposal.creationAttempt?.status).toBe("failed");
      const last = h.connection
        .prepare(
          "SELECT actor_kind AS actor FROM event_journal WHERE aggregate_id = ? ORDER BY global_sequence DESC LIMIT 1",
        )
        .get(id) as { readonly actor: string };
      expect(last.actor).toBe("system");
    });

    it("tries the repair again on the next sweep when one could not be read", async () => {
      const h = making(() => ({ commit: never }));
      const id = await propose(h);
      void approve(h, id);
      await new Promise((resolve) => setTimeout(resolve, 40));
      const { unsettledApprovals } = h.base.ports;
      let asked = 0;
      Object.assign(h.base.ports, {
        unsettledApprovals: () => {
          asked += 1;
          if (asked === 1) throw new Error("The store is busy.");
          return unsettledApprovals?.() ?? [];
        },
      });
      h.restart();
      await h.coordinator().sweep();
      expect(h.planner().assignmentProposal(id)?.creationAttempt?.status).toBe("creating");
      await h.coordinator().sweep();
      expectReturned(h, id, undefined, h.planner().assignmentProposal(id));
      await h.coordinator().sweep();
      expect(asked).toBe(2);
    });

    it.each([
      ["the worker was made", true],
      ["no worker was made", false],
    ])("tries the repair again when its write failed and %s", async (_name, made) => {
      const onError = vi.fn();
      const h = making(() => ({ commit: never }));
      Object.assign(h.base.ports, { onError });
      const id = await propose(h);
      void approve(h, id);
      await new Promise((resolve) => setTimeout(resolve, 40));
      const attempt = h.planner().assignmentProposal(id)?.creationAttempt;
      if (made) h.addThread(String(attempt?.threadId), { projectId: AWAY });
      h.restart();
      const append = vi.spyOn(h.journal, "append").mockImplementation(() => {
        throw new Error("The disk is full.");
      });
      await h.coordinator().sweep();
      await h.coordinator().sweep();
      expect(h.planner().assignmentProposal(id)?.creationAttempt?.status).toBe("creating");
      const told = onError.mock.calls.filter(([, error]) => /disk is full/.test(String(error)));
      expect(told).toHaveLength(1);
      append.mockRestore();
      await h.coordinator().sweep();
      expect(h.planner().assignmentProposal(id)).toMatchObject(
        made
          ? { status: "confirmed" }
          : { status: "pending", creationAttempt: { status: "failed" } },
      );
    });

    const again: typeof endings = [
      [
        "stopped the coordinator and made it one again",
        async (h) => {
          await stop(h);
          await h.person({ ...STOP, coordinator: true });
        },
        "stopped the coordinator",
      ],
      [
        "marked it Done and opened it again",
        async (h) => {
          h.record({ completedAt: NOW, markedDoneAt: NOW });
          h.record({ completedAt: undefined, markedDoneAt: undefined });
        },
        "marked Done",
      ],
    ];
    it.each(again.flatMap((entry) => [[HOME, ...entry] as const, [AWAY, ...entry] as const]))(
      "keeps the hold after a crash for work in %s when the person %s",
      async (projectId, _name, act, reason) => {
        const h = making((self) => ({
          commit: async () => {
            await act(self);
            return never();
          },
        }));
        const id = await propose(h, { projectId });
        void approve(h, id);
        await new Promise((resolve) => setTimeout(resolve, 80));
        expect(h.planner().assignmentProposal(id)?.creationAttempt?.status).toBe("creating");
        h.restart();
        h.coordinator().startSweeping();
        h.coordinator().stop();
        expectReturned(h, id, reason, h.planner().assignmentProposal(id));
      },
    );

    it("returns to the person as the host starts, for a coordinator in one Project too", async () => {
      const h = host(null);
      h.base.whileCreating = never;
      const id = await propose(h, { projectId: HOME });
      void approve(h, id);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.planner().assignmentProposal(id)?.creationAttempt?.status).toBe("creating");
      h.restart();
      h.coordinator().startSweeping();
      h.coordinator().stop();
      expectReturned(h, id, undefined, h.planner().assignmentProposal(id));
    });
  });

  it("waits on hold after a crash when the person took the place out and put it back since", async () => {
    const h = host();
    h.base.whileCreating = never;
    const id = await propose(h);
    void approve(h, id);
    await new Promise((resolve) => setTimeout(resolve, 20));
    h.restart();
    h.base.clock += 1_000;
    await h.saveScope([]);
    await h.saveScope([AWAY]);
    await h.coordinator().sweep();
    expect(proposalOf(h, id).proposal).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining("removed this place") },
    });
  });

  it("can be decided again when the worktree of a stopped start could not be taken back", async () => {
    const cleaned: string[] = [];
    const h: Host = host(
      AWAY_SCOPE,
      {},
      {
        prepare: async () => ({
          status: "prepared",
          preparation: {
            checkoutKind: "managed-worktree",
            mode: "local",
            branchIntent: "octant/fix-it",
            sourceBranch: "trunk-2",
            resolvedHead: "a".repeat(40),
            repositoryId: `repo_${"a".repeat(64)}`,
            checkoutId: "30000000-0000-4000-8000-0000000000aa",
          },
        }),
        commit: async () => {
          h.base.threads.set(COORDINATOR, {
            ...h.base.threads.get(COORDINATOR),
            coordinator: undefined,
            coordinatorScope: undefined,
          } as never);
          return {
            status: "created",
            receiptId: "80000000-0000-4000-8000-0000000000aa",
            expectedHead: "a".repeat(40),
          };
        },
        cleanup: async () => {
          cleaned.push("asked");
          return { status: "failed" };
        },
      },
    );
    const id = await propose(h);
    expect(await approve(h, id)).toMatchObject({
      status: "refused",
      reason: "creation-not-started",
      message: expect.stringContaining("Recovery is pending"),
    });
    expect(cleaned).toEqual(["asked"]);
    expect(proposalOf(h, id).proposal).toMatchObject({
      status: "pending",
      creationAttempt: {
        status: "failed",
        message: expect.stringMatching(/The coordinator stopped before.*Recovery is pending/u),
      },
      held: { reason: expect.stringContaining("stopped the coordinator") },
    });
    expect((await decideAs(h, id, "decline-planner-work-proposal")).status).toBe("declined");
  });

  it("can be decided again when the scope changed while its worker was made", async () => {
    const h = host();
    const id = await propose(h);
    h.base.whileCreating = () => setScope(h, AWAY_REMOVED);
    expect(await approve(h, id)).toMatchObject({
      status: "refused",
      message: expect.stringContaining("not in this coordinator's scope"),
    });
    expect(h.base.threads.has(NEW_THREAD)).toBe(false);
    expect(entryOf(h, id).proposal).toMatchObject({
      status: "pending",
      creationAttempt: { status: "failed" },
      held: { reason: expect.stringContaining("removed this place") },
    });
    h.base.whileCreating = undefined;
    setScope(h, AWAY_SCOPE);
    expect(await approve(h, id)).toMatchObject({ reason: "proposal-held" });
    await h.planner().resolveProposal(windowId, {
      kind: "resume-planner-work-proposal",
      proposalId: id,
      expectedVersion: entryOf(h, id).proposalVersion,
    });
    expect((await approve(h, id)).status).toBe("confirmed");
  });

  it.each([AWAY, HOME])(
    "waits on hold when Stop overtakes the start a person approved in %s",
    async (projectId) => {
      const h = host();
      const id = await propose(h, { projectId });
      h.base.whileCreating = () =>
        h.base.threads.set(COORDINATOR, {
          ...h.base.threads.get(COORDINATOR),
          coordinator: undefined,
          coordinatorScope: undefined,
        } as never);
      expect((await approve(h, id)).status).toBe("refused");
      expect(h.base.threads.has(NEW_THREAD)).toBe(false);
      expect(entryOf(h, id).proposal).toMatchObject({
        status: "pending",
        held: { reason: expect.stringContaining("stopped the coordinator") },
      });
    },
  );

  it.each(
    [AWAY, HOME].flatMap((projectId) => [
      [projectId, "marked Done", { completedAt: NOW, markedDoneAt: NOW }] as const,
      [projectId, "archived", { lifecycle: "archived" }] as const,
    ]),
  )(
    "waits on hold when a direct approval in %s is overtaken by a coordinator %s",
    async (projectId, reason, fields) => {
      const h = host();
      const id = await propose(h, { projectId });
      h.base.whileCreating = () =>
        h.base.threads.set(COORDINATOR, { ...h.base.threads.get(COORDINATOR), ...fields } as never);
      expect((await approve(h, id)).status).toBe("refused");
      expect(h.base.threads.has(NEW_THREAD)).toBe(false);
      expect(entryOf(h, id).proposal).toMatchObject({
        status: "pending",
        held: { reason: expect.stringContaining(reason) },
      });
    },
  );

  it("is not held when its Project only closed while its worker was made", async () => {
    const h = host();
    const id = await propose(h);
    h.base.whileCreating = () =>
      h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    expect((await approve(h, id)).status).toBe("refused");
    expect(entryOf(h, id).proposal.held).toBeUndefined();
  });

  it("keeps the folder the person chose, and refuses it once it is gone", async () => {
    const root = "/repos/shared-docs";
    const project = codeProject(AWAY, { extraFolders: [{ canonicalRoot: root, addedAt: NOW }] });
    const folderId = String(approvedWorkingFolderId(project as never, root));
    const h = host({ projects: [scopeEntry(AWAY)], folders: [{ projectId: AWAY, folderId }] });
    h.base.projects.set(AWAY, project);
    const id = await propose(h, { workingFolderId: folderId });
    expect(entryOf(h, id).proposal.workerOptions?.destinationFolder).toBe(root);
    h.base.projects.set(AWAY, codeProject(AWAY));
    expect(await approve(h, id)).toMatchObject({
      status: "refused",
      message: expect.stringContaining("no longer approved"),
    });
    h.base.projects.set(AWAY, project);
    expect((await approve(h, id)).status).toBe("confirmed");
    expect(creations(h)[0]).toMatchObject({ workingFolderId: folderId });
  });

  it.each([
    [
      "stopped the coordinator",
      { coordinator: undefined, coordinatorScope: undefined },
      "stopped before the work was proposed",
    ],
    ["removed the Project", { coordinatorScope: AWAY_REMOVED }, "not in this coordinator's scope"],
    [
      "removed the Project and added it again",
      { coordinatorScope: { projects: [scopeEntry(AWAY, HOME)] } },
      "removed that place from the scope before the work was proposed",
    ],
  ])("is not made when the person %s as its checkout was read", async (_name, fields, message) => {
    let h: Host;
    const ports: Host["base"]["ports"][] = [];
    h = host(AWAY_SCOPE, {
      executeCode: async (...input) => {
        h.base.threads.set(COORDINATOR, { ...h.base.threads.get(COORDINATOR), ...fields } as never);
        return ports[0]?.executeCode(...input) as never;
      },
    });
    const plain = host();
    ports.push(plain.base.ports);
    const answer = await h.coordinator().start({
      callerThreadId: COORDINATOR,
      windowId,
      fields: { operation: "start", title: "Fix it", prompt: "Fix.", projectId: AWAY },
      profileAllowsStart: true,
      scopeOrigin: {},
    });
    expect(answer).toMatchObject({
      isError: true,
      result: { message: expect.stringContaining(message) },
    });
    expect(h.planner().readView(windowId, AWAY).proposals).toEqual([]);
  });

  it("does not start on a worker whose Project closed, though it settled", async () => {
    const h = host();
    const id = await propose(h, { projectId: HOME, after: [AWAY_WORKER] });
    h.base.threads.set(AWAY_WORKER, {
      ...h.base.threads.get(AWAY_WORKER),
      completedAt: NOW,
    } as never);
    h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    expect(await approve(h, id)).toMatchObject({
      status: "refused",
      message: expect.stringContaining("closed to the coordinator"),
    });
    expect(creations(h)).toEqual([]);
    h.base.projects.set(AWAY, codeProject(AWAY));
    expect((await approve(h, id)).status).toBe("confirmed");
  });

  it("takes no branch from work in another Project, named by its proposal too", async () => {
    const h = host();
    const first = await propose(h);
    const from = (projectId: string) =>
      h.coordinator().start({
        callerThreadId: COORDINATOR,
        windowId,
        fields: {
          operation: "start",
          title: "Next",
          prompt: "Next.",
          projectId,
          after: [first],
          baseFromDependency: true,
        },
        profileAllowsStart: true,
        scopeOrigin: {},
      });
    expect(await from(HOME)).toMatchObject({ result: { reason: "policy" } });
    const same = await from(AWAY);
    expect(same).toMatchObject({ result: { status: "proposed" } });
    // The prerequisite's worker ends up in another Project than the proposal's own.
    const id = (same.result as { proposalId: string }).proposalId;
    expect((await approve(h, first)).status).toBe("confirmed");
    h.base.threads.set(NEW_THREAD, {
      ...h.base.threads.get(NEW_THREAD),
      projectId: HOME,
      completedAt: NOW,
    } as never);
    expect(
      await approve(h, id, { threadId: "20000000-0000-4000-8000-0000000000ab" }),
    ).toMatchObject({ status: "refused", message: expect.stringContaining("another Project") });
  });

  it("waits for workers in any of its coordinator's Projects", async () => {
    for (const [projectId, prerequisite] of [
      [AWAY, HOME_WORKER],
      [HOME, AWAY_WORKER],
    ] as const) {
      const h = host();
      const id = await propose(h, { projectId, after: [prerequisite] });
      expect(await approve(h, id)).toMatchObject({
        status: "refused",
        message: expect.stringContaining("have not settled"),
      });
      const worker = h.base.threads.get(prerequisite);
      h.base.threads.set(prerequisite, { ...worker, completedAt: NOW } as never);
      expect((await approve(h, id)).status).toBe("confirmed");
    }
  });
});
