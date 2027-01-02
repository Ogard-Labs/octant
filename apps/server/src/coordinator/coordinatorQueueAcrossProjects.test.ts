import type { CheckoutSettings } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { approvedWorkingFolderId } from "../approvedWorkingFolders";
import {
  acrossProjectsWithPlanner,
  AWAY,
  AWAY_REMOVED,
  AWAY_SCOPE,
  AWAY_WORKER,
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
const host = (...input: Parameters<typeof acrossProjectsWithPlanner>) => {
  const made = acrossProjectsWithPlanner(...input);
  opened.push(made);
  return made;
};
const change = (h: Host, id: string, fields: Record<string, unknown>) =>
  h.base.threads.set(id, { ...h.base.threads.get(id), ...fields } as never);
const setScope = (h: Host, coordinatorScope: unknown) =>
  change(h, COORDINATOR, { coordinatorScope });
const settle = (h: Host, id: string) => change(h, id, { completedAt: NOW });
const creations = (h: Host) =>
  h.base.executed.flatMap(({ command }) =>
    command.kind === THREAD_COMMAND.checkout.createManaged ? [command] : [],
  );
const stagedNode = (h: Host) =>
  h
    .coordinator()
    .workspaceGraphSnapshot(COORDINATOR, { canViewProject: () => true })
    ?.nodes.find((node) => node.title === "Fix it");

/** Queues one start in a Project behind a worker, approved by a person or on the coordinator's own. */
async function queue(
  h: Host,
  approved: boolean,
  fields: Record<string, unknown> = {},
): Promise<string> {
  h.base.settings = {
    coordinatorStarting: approved ? "propose-for-approval" : "start-without-asking",
  } as CheckoutSettings;
  const answer = await h.coordinator().start({
    callerThreadId: COORDINATOR,
    windowId,
    fields: {
      operation: "start",
      title: "Fix it",
      prompt: "Fix the build.",
      projectId: AWAY,
      after: [HOME_WORKER],
      ...fields,
    },
    profileAllowsStart: true,
    scopeOrigin: {},
  });
  if (!approved) {
    expect(answer.result).toMatchObject({
      status: "queued",
      waitingFor: [expect.stringContaining("@")],
    });
    return (answer.result as { stagedStartId: string }).stagedStartId;
  }
  const { proposalId } = answer.result as { proposalId: string };
  await approve(h, proposalId);
  return proposalId;
}
async function approve(h: Host, proposalId: string) {
  const entry = [HOME, AWAY]
    .flatMap((projectId) => h.planner().readView(windowId, projectId).proposals)
    .find(({ proposal }) => String(proposal.id) === proposalId);
  const outcome = await h.planner().resolveProposal(windowId, {
    kind: "queue-planner-work-proposal",
    proposalId,
    expectedVersion: entry?.proposalVersion,
  });
  expect(outcome.status).toBe("queued");
}
const both = [
  ["the coordinator queued on its own", false],
  ["a person approved", true],
] as const;

describe("work queued for another Project", () => {
  it.each(both)(
    "starts there, after a restart, once its prerequisite at home settles: %s",
    async (_name, approved) => {
      const h = host();
      const id = await queue(h, approved);
      h.restart();
      await h.coordinator().sweep();
      expect(creations(h)).toEqual([]);
      settle(h, HOME_WORKER);
      h.restart();
      await h.coordinator().sweep();
      await h.coordinator().sweep();
      expect(creations(h)).toHaveLength(1);
      expect(creations(h)[0]).toMatchObject({ projectId: AWAY, sourceBranch: "trunk-2" });
      if (approved) {
        expect(h.base.threads.get(id)?.projectId).toBe(AWAY);
        expect(h.planner().assignmentProposal(id)).toMatchObject({
          status: "confirmed",
          createdThreadId: id,
        });
      }
    },
  );

  it.each(both)("waits and says why while that Project is closed: %s", async (_name, approved) => {
    for (const [close, open, reason] of [
      [
        (h: Host) => h.base.projects.set(AWAY, codeProject(AWAY, { lifecycle: "archived" })),
        (h: Host) => h.base.projects.set(AWAY, codeProject(AWAY)),
        "archived",
      ],
      [
        (h: Host) =>
          h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" })),
        (h: Host) => h.base.projects.set(AWAY, codeProject(AWAY)),
        "keeps agents in other Projects out",
      ],
      [
        (h: Host) => h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`),
        (h: Host) => h.base.refusedModels.clear(),
        "does not allow this model",
      ],
    ] as const) {
      const h = host();
      await queue(h, approved);
      settle(h, HOME_WORKER);
      close(h);
      await h.coordinator().sweep();
      expect(creations(h)).toEqual([]);
      expect(stagedNode(h)?.waitingReason?.message).toContain(reason);
      open(h);
      await h.coordinator().sweep();
      expect(creations(h)).toHaveLength(1);
    }
  });

  it.each(both)(
    "waits for a worker in a removed Project until it really finishes: %s",
    async (_name, approved) => {
      const h = host();
      await queue(h, approved, { projectId: HOME, after: [AWAY_WORKER] });
      setScope(h, AWAY_REMOVED);
      h.base.states.set(AWAY_WORKER, "idle");
      await h.coordinator().sweep();
      expect(creations(h)).toEqual([]);
      expect(stagedNode(h)).toMatchObject({ status: "queued" });
      settle(h, AWAY_WORKER);
      await h.coordinator().sweep();
      expect(creations(h)).toHaveLength(1);
    },
  );

  it("ends work the coordinator queued on its own once the person removes the Project", async () => {
    const h = host();
    await queue(h, false);
    settle(h, HOME_WORKER);
    setScope(h, AWAY_REMOVED);
    await h.coordinator().sweep();
    expect(stagedNode(h)).toMatchObject({ status: "cancelled" });
    setScope(h, AWAY_SCOPE);
    await h.coordinator().sweep();
    expect(creations(h)).toEqual([]);
  });

  it("hands approved work back once its Project left the scope, also after adding it again", async () => {
    for (const scope of [AWAY_REMOVED, { projects: [scopeEntry(AWAY, ELSEWHERE)] }]) {
      const h = host();
      const id = await queue(h, true);
      settle(h, HOME_WORKER);
      h.record({ coordinatorScope: scope });
      h.restart();
      await h.coordinator().sweep();
      await h.coordinator().sweep();
      expect(creations(h)).toEqual([]);
      expect(h.planner().assignmentProposal(id)).toMatchObject({
        status: "pending",
        held: { reason: expect.stringContaining("scope") },
      });
    }
  });

  it("hands approved work back when the scope changes as its worker is made", async () => {
    const h = host();
    const id = await queue(h, true);
    settle(h, HOME_WORKER);
    h.base.whileCreating = () => setScope(h, AWAY_REMOVED);
    await h.coordinator().sweep();
    await h.coordinator().sweep();
    expect(h.base.threads.has(id)).toBe(false);
    expect(h.planner().assignmentProposal(id)).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining("scope") },
    });
  });

  it.each([
    ["in another Project", {}],
    ["at home", { projectId: HOME }],
  ])("ends no approved work as failed when Stop overtakes its start %s", async (_name, fields) => {
    const h = host();
    const id = await queue(h, true, fields);
    settle(h, HOME_WORKER);
    h.base.whileCreating = () =>
      change(h, COORDINATOR, { coordinator: undefined, coordinatorScope: undefined });
    await h.coordinator().sweep();
    expect(h.base.threads.has(id)).toBe(false);
    expect(h.planner().assignmentProposal(id)).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining("stopped the coordinator") },
    });
  });

  it("cancels unasked work when Stop overtakes its start", async () => {
    const h = host();
    await queue(h, false);
    settle(h, HOME_WORKER);
    const before = h.base.threads.size;
    h.base.whileCreating = () =>
      change(h, COORDINATOR, { coordinator: undefined, coordinatorScope: undefined });
    await h.coordinator().sweep();
    expect(h.base.threads.size).toBe(before);
    change(h, COORDINATOR, { coordinator: true });
    expect(stagedNode(h)).toMatchObject({ status: "cancelled" });
  });

  it("hands approved work back when its folder was the last place taken out", async () => {
    const root = "/repos/shared-docs";
    const project = codeProject(HOME, { extraFolders: [{ canonicalRoot: root, addedAt: NOW }] });
    const folderId = String(approvedWorkingFolderId(project as never, root));
    const h = host({ projects: [], folders: [{ projectId: HOME, folderId }] });
    h.base.projects.set(HOME, project);
    const id = await queue(h, true, { projectId: HOME, workingFolderId: folderId });
    settle(h, HOME_WORKER);
    h.base.whileCreating = () => setScope(h, undefined);
    await h.coordinator().sweep();
    await h.coordinator().sweep();
    expect(h.base.threads.has(id)).toBe(false);
    expect(h.planner().assignmentProposal(id)).toMatchObject({ status: "pending", held: {} });
  });

  it("waits for room under the other Project's spend ceiling", async () => {
    let spent = true;
    const h = host(AWAY_SCOPE, {
      spendCeilingAvailable: ({ projectId }) =>
        spent && String(projectId) === AWAY ? { ok: false, message: "Spent." } : { ok: true },
    });
    spent = false;
    await queue(h, true);
    spent = true;
    settle(h, HOME_WORKER);
    await h.coordinator().sweep();
    expect(creations(h)).toEqual([]);
    expect(stagedNode(h)?.waitingReason?.message).toBe("Spent.");
    spent = false;
    await h.coordinator().sweep();
    expect(creations(h)).toHaveLength(1);
  });

  it.each(both)(
    "starts nothing at home on what happened in a closed Project: %s",
    async (_name, approved) => {
      const h = host();
      await queue(h, approved, { projectId: HOME, after: [AWAY_WORKER] });
      settle(h, AWAY_WORKER);
      h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
      await h.coordinator().sweep();
      expect(creations(h)).toEqual([]);
      expect(stagedNode(h)?.waitingReason?.message).toContain("closed to the coordinator");
      h.base.projects.set(AWAY, codeProject(AWAY));
      await h.coordinator().sweep();
      expect(creations(h)[0]).toMatchObject({ projectId: HOME, sourceBranch: "main" });
    },
  );
});
