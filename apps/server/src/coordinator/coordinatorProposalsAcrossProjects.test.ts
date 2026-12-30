import { type CheckoutSettings, type CodePlannerProposalOutcome } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { approvedWorkingFolderId } from "../approvedWorkingFolders";
import { readThreadWithCheckout } from "../persistence/checkoutThreadProjection";
import {
  acrossProjectsWithPlanner,
  AWAY,
  AWAY_REMOVED,
  AWAY_SCOPE,
  AWAY_WORKER,
  checkoutThread,
  codeProject,
  COORDINATOR,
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
  });
  expect(answer).toMatchObject({ isError: false, result: { status: "proposed" } });
  return (answer.result as { proposalId: string }).proposalId;
}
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
/** What a client sends: the coordinator's own base and remote, copied onto the other Project. */
const approve = (
  h: Host,
  id: string,
  creation: Record<string, unknown> = {},
): Promise<CodePlannerProposalOutcome> => {
  const { proposal, proposalVersion } = proposalOf(h, id);
  const coordinator = checkoutThread(COORDINATOR);
  return h.planner().resolveProposal(windowId, {
    kind: "confirm-planner-work-proposal",
    proposalId: id,
    expectedVersion: proposalVersion,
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
const creations = (h: Host) =>
  h.base.executed.flatMap(({ command }) =>
    command.kind === THREAD_COMMAND.checkout.createManaged ? [command] : [],
  );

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
        branchIntent: "octant/fix-it",
        proposedBaseBranch: "trunk-2",
        proposedBaseRepository: "local/Project 2",
        remoteName: "origin",
      },
    });
    expect(made).not.toHaveProperty("remoteName");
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
    expect(h.base.hostTurns).toEqual([{ threadId: NEW_THREAD, prompt: "Fix the build." }]);
  });

  it("can be queued from that window too", async () => {
    const h = host();
    const id = await propose(h, { after: [HOME_WORKER] });
    h.shown.delete(AWAY);
    expect((await decideAs(h, id, "queue-planner-work-proposal")).status).toBe("queued");
  });

  describe("whose worker never got its first message", () => {
    const noticeOf = (h: Host) => {
      const node = h
        .coordinator()
        .workspaceGraphSnapshot(COORDINATOR, { canViewProject: () => true })
        ?.nodes.find(({ status }) => status === "blocked");
      return node?.waitingReason?.message;
    };
    const never = () => new Promise<never>(() => undefined);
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
        startHostTurn: async (threadId, prompt) => {
          if (hangs) return never();
          h.base.hostTurns.push({ threadId: String(threadId), prompt });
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

    it.each([
      ["away", AWAY],
      ["at home in the checkout the Project has", HOME],
    ])(
      "tells the person after a crash before the confirmation of work %s",
      async (_n, projectId) => {
        const h = host();
        const id = await propose(h, { projectId });
        const { executeCode } = h.base.ports;
        Object.assign(h.base.ports, {
          executeCode: async (...input: Parameters<typeof executeCode>) => {
            const made = await executeCode(...input);
            const worker = h.base.threads.get(NEW_THREAD);
            // Such a worker does not name its coordinator.
            if (worker !== undefined && projectId === HOME)
              h.base.threads.set(NEW_THREAD, {
                ...worker,
                coordinatorThreadId: undefined,
              } as never);
            return input[1].kind === THREAD_COMMAND.checkout.createManaged ? never() : made;
          },
        });
        await cutOff(h, id);
        expect(h.planner().assignmentProposal(id)?.status).toBe("pending");
        await h.coordinator().sweep();
        expect(proposalOf(h, id).proposal.status).toBe("confirmed");
        expect(noticeOf(h)).toContain("first turn did not start");
        expect(h.base.hostTurns.map(({ threadId }) => threadId)).toEqual([COORDINATOR]);
      },
    );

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

    it("leaves no open start behind once the message went out, and lists none while it does", async () => {
      let during: ReadonlyArray<{ readonly kind: string }> = [];
      const h: Host = host(AWAY_SCOPE, {
        startHostTurn: async (threadId, prompt) => {
          h.base.hostTurns.push({ threadId: String(threadId), prompt });
          during = (await h.preview({ kind: "stop" })).effects;
          await h.coordinator().sweep();
          return { status: "started", operationId: "turn" };
        },
      });
      expect(await approve(h, await fromHome(h))).toMatchObject({ firstMessage: "sent" });
      expect(during.map(({ kind }) => kind)).not.toContain("approval-held");
      expect(during.map(({ kind }) => kind)).not.toContain("start-cancelled");
      expect(h.queued()).toMatchObject([{ status: "dispatched", workerThreadId: NEW_THREAD }]);
      await h.coordinator().sweep();
      expect(h.base.hostTurns).toEqual([{ threadId: NEW_THREAD, prompt: "Fix the build." }]);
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
      const { proposal } = proposalOf(h, id);
      expect(proposal).toMatchObject({ status: "pending", held: {} });
      expect(proposal.creationAttempt).toBeUndefined();
      if (asked.kind === "stop") return;
      // Adding the place back approves nothing. The person resumes it first.
      await h.saveScope([AWAY]);
      expect(await approve(h, id)).toMatchObject({ status: "refused", reason: "proposal-held" });
    },
  );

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
    const approvePlain = async (h: Host) => {
      const id = await propose(h, { projectId: HOME });
      const outcome = await h.planner().resolveProposal(windowId, {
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
      return { id, outcome };
    };
    const recorded = (h: Host) => readThreadWithCheckout(h.connection, NEW_THREAD as never);

    it("starts there while nothing changed", async () => {
      const h = inCheckout(() => undefined);
      expect((await approvePlain(h)).outcome.status).toBe("confirmed");
      expect(recorded(h)?.id).toBe(NEW_THREAD);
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
