import { type CheckoutSettings, type CodePlannerProposalOutcome } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { approvedWorkingFolderId } from "../approvedWorkingFolders";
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
const NEW_THREAD = "20000000-0000-4000-8000-0000000000aa";
/** What a client sends: the coordinator's own base and remote, copied onto the other Project. */
const approve = (
  h: Host,
  id: string,
  creation: Record<string, unknown> = {},
): Promise<CodePlannerProposalOutcome> => {
  const { proposal, proposalVersion } = entryOf(h, id);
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
    expect(creations(h)[0]).toMatchObject({ sourceBranch: "main", remoteName: "elsewhere" });
  });

  it("needs a window that shows that Project", async () => {
    const h = host();
    const id = await propose(h);
    const { proposalVersion } = entryOf(h, id);
    h.shown.delete(AWAY);
    await expect(
      h.planner().resolveProposal(windowId, {
        kind: "decline-planner-work-proposal",
        proposalId: id,
        expectedVersion: proposalVersion,
      }),
    ).rejects.toThrow("This window cannot manage");
  });

  it.each([
    ["the person removed the Project", (h: Host) => setScope(h, AWAY_REMOVED)],
    ["the coordinator lost its scope", (h: Host) => setScope(h, undefined)],
    [
      "the Project was archived",
      (h: Host) => h.base.projects.set(AWAY, codeProject(AWAY, { lifecycle: "archived" })),
    ],
    [
      "the Project shut other Projects' agents out",
      (h: Host) =>
        h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" })),
    ],
    [
      "a Project in scope refuses the model",
      (h: Host) => h.base.refusedModels.add(`${HOME} ${PROVIDER}:model-a`),
    ],
  ])("is not approved once %s, and stays undecided", async (_name, change) => {
    const h = host();
    const id = await propose(h);
    change(h);
    expect(await approve(h, id)).toMatchObject({ status: "refused" });
    expect(creations(h)).toEqual([]);
    expect(entryOf(h, id).proposal.status).toBe("pending");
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
    ["stopped the coordinator", { coordinator: undefined, coordinatorScope: undefined }],
    ["removed the Project", { coordinatorScope: AWAY_REMOVED }],
    [
      "removed the Project and added it again",
      { coordinatorScope: { projects: [scopeEntry(AWAY, HOME)] } },
    ],
  ])("is not made when the person %s as its checkout was read", async (_name, fields) => {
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
    expect(answer.isError).toBe(true);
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
