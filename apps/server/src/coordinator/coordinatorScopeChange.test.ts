import type { CheckoutSettings, CodePlannerWorkProposal } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { approvedWorkingFolderId } from "../approvedWorkingFolders";
import { readThreadWithCheckout } from "../persistence/checkoutThreadProjection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { rebuildProjections } from "../persistence/projection";
import {
  acrossProjectsWithPlanner,
  AWAY,
  AWAY_WORKER,
  codeProject,
  COORDINATOR,
  ELSEWHERE,
  HOME,
  HOME_WORKER,
  NOW,
  PROVIDER,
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
const scopeOf = (h: Host) => h.reload().coordinatorScope;
const creations = (h: Host) =>
  h.base.executed.flatMap(({ command }) =>
    command.kind === THREAD_COMMAND.checkout.createManaged ? [String(command.projectId)] : [],
  );
const places = (projectIds: ReadonlyArray<string>, folders: ReadonlyArray<unknown> = []) => ({
  projectIds,
  folders,
});
const saveAs = (h: Host, projectIds: ReadonlyArray<string>, previewDigest?: string) =>
  h.person({
    kind: THREAD_COMMAND.checkout.setCoordinatorScope,
    places: places(projectIds),
    ...(previewDigest === undefined ? {} : { previewDigest }),
  });
const stop = (h: Host, previewDigest?: string) =>
  h.person({
    kind: THREAD_COMMAND.checkout.setCoordinator,
    coordinator: false,
    ...(previewDigest === undefined ? {} : { previewDigest }),
  });
const make = (h: Host) =>
  h.person({ kind: THREAD_COMMAND.checkout.setCoordinator, coordinator: true });
const entry = (h: Host, id: string) => {
  const found = [HOME, AWAY]
    .flatMap((projectId) => h.planner().readView(windowId, projectId).proposals)
    .find(({ proposal }) => String(proposal.id) === id);
  if (found === undefined) throw new Error("No such proposal.");
  return found;
};
const decide = (h: Host, kind: string, proposalId: string) =>
  h.planner().resolveProposal(windowId, {
    kind,
    proposalId,
    expectedVersion: entry(h, proposalId).proposalVersion,
  });
const start = async (h: Host, asking: boolean, title: string, fields: Record<string, unknown>) => {
  h.base.settings = {
    coordinatorStarting: asking ? "propose-for-approval" : "start-without-asking",
  } as CheckoutSettings;
  const answer = await h.coordinator().start({
    callerThreadId: COORDINATOR,
    windowId,
    fields: { operation: "start", title, prompt: "Do it.", ...fields },
    profileAllowsStart: true,
  });
  expect(answer.isError).toBeFalsy();
  return answer.result as { proposalId: string; stagedStartId: string };
};

/** A worker running in each Project, one start approved, one queued unasked, one proposal open. */
async function busy(h: Host, projectId = AWAY) {
  const behind = { projectId, after: [HOME_WORKER] };
  const approved = (await start(h, true, "Approved work", behind)).proposalId;
  expect((await decide(h, "queue-planner-work-proposal", approved)).status).toBe("queued");
  const pending = (await start(h, true, "Open proposal", { projectId })).proposalId;
  const own = (await start(h, false, "Unasked work", behind)).stagedStartId;
  return { approved, pending, own };
}
const held = (h: Host, id: string): CodePlannerWorkProposal | undefined =>
  h.planner().assignmentProposal(id);
const kinds = (effects: ReadonlyArray<{ readonly kind: string }>) =>
  effects.map(({ kind }) => kind).sort();

describe("saving where a coordinator works", () => {
  it("keeps the scope through a restart and a rebuild of the thread list", async () => {
    const h = host(null);
    await h.saveScope([AWAY]);
    const saved = scopeOf(h);
    expect(saved?.projects).toMatchObject([{ projectId: AWAY, addedAt: NOW }]);
    h.restart();
    expect(scopeOf(h)).toEqual(saved);
    await h.saveScope([]);
    const removed = scopeOf(h);
    expect(removed).toMatchObject({
      projects: [],
      removed: [{ projectId: AWAY, entryId: saved?.projects[0]?.entryId, removedAt: NOW }],
    });
    const { projections } = createPhase1RuntimeRegistries();
    const before = readThreadWithCheckout(h.connection, COORDINATOR as never);
    const { connection, journal } = h;
    connection.exec("DELETE FROM thread_projection");
    rebuildProjections({
      connection,
      journal,
      projections: projections.all(),
      clock: () => NOW,
    });
    expect(readThreadWithCheckout(h.connection, COORDINATOR as never)).toEqual(before);
    expect(scopeOf(h)).toEqual(removed);
  });

  it("changes nothing when the same places are saved again", async () => {
    const h = host(null);
    await h.saveScope([AWAY]);
    const { version } = h.reload();
    await h.saveScope([AWAY]);
    expect(h.reload().version).toBe(version);
  });

  it("gives a Project a new entry when it is added again", async () => {
    const h = host(null);
    await h.saveScope([AWAY]);
    const first = scopeOf(h)?.projects[0]?.entryId;
    await h.saveScope([]);
    await h.saveScope([AWAY]);
    expect(scopeOf(h)?.projects[0]?.entryId).not.toBe(first);
    expect(scopeOf(h)?.removed).toBeUndefined();
  });

  it.each([
    ["the home Project", () => undefined, [HOME], "home Project"],
    [
      "an archived Project",
      (h: Host) => h.base.projects.set(AWAY, codeProject(AWAY, { lifecycle: "archived" })),
      [AWAY],
      "active Code Project",
    ],
    [
      "a scratch Project",
      (h: Host) => h.base.projects.set(AWAY, codeProject(AWAY, { origin: "scratch" })),
      [AWAY],
      "active Code Project",
    ],
    [
      "a Project that keeps agents out",
      (h: Host) =>
        h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" })),
      [AWAY],
      "keeps agents in other Projects out",
    ],
    [
      "a Project that refuses the coordinator's model",
      (h: Host) => h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`),
      [AWAY],
      "provider rule",
    ],
    [
      "a Project that refuses the model of a worker at home",
      (h: Host) => {
        change(h, HOME_WORKER, { modelId: "model-b" });
        h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-b`);
      },
      [AWAY],
      "model-b",
    ],
    [
      "a Project beside one it already has that refuses another worker's model",
      (h: Host) => {
        change(h, HOME_WORKER, { modelId: "model-b" });
        h.base.refusedModels.add(`${HOME} ${PROVIDER}:model-a`);
      },
      [AWAY],
      "provider rule",
    ],
  ])("refuses to add %s", async (_name, arrange, projectIds, message) => {
    const h = host(null);
    arrange(h);
    await expect(saveAs(h, projectIds)).rejects.toMatchObject({
      failure: { message: expect.stringContaining(message) },
    });
    expect(scopeOf(h)).toBeUndefined();
  });

  it("refuses a folder that is not approved, and one without its Project", async () => {
    const h = host(null);
    const folderId = `folder_${"a".repeat(64)}`;
    for (const [projectIds, message] of [
      [[AWAY], "not approved"],
      [[], "only with its Project"],
    ] as const) {
      await expect(
        h.person({
          kind: THREAD_COMMAND.checkout.setCoordinatorScope,
          places: places(projectIds, [{ projectId: AWAY, folderId }]),
        }),
      ).rejects.toMatchObject({ failure: { message: expect.stringContaining(message) } });
    }
  });

  it("adds no Project while a worker is starting, and still lets the person take one out", async () => {
    const h = host();
    let during: Promise<unknown> | undefined;
    h.base.whileCreating = () => {
      h.base.whileCreating = undefined;
      during = Promise.allSettled([saveAs(h, [AWAY, ELSEWHERE]), h.saveScope([])]);
    };
    await start(h, false, "At home", {});
    expect(await during).toMatchObject([
      { status: "rejected", reason: { failure: { message: expect.stringContaining("starting") } } },
      { status: "fulfilled" },
    ]);
    expect(scopeOf(h)?.projects).toEqual([]);
  });

  it("lets the person take a Project out while it is closed or refuses the model", async () => {
    const h = host();
    h.base.projects.set(AWAY, codeProject(AWAY, { lifecycle: "archived" }));
    h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`);
    const { effects } = await h.preview({ kind: "scope", places: places([]) });
    expect(effects).toEqual([{ kind: "worker-goes-on", projectId: AWAY, subjectId: AWAY_WORKER }]);
    await h.saveScope([]);
    expect(scopeOf(h)?.projects).toEqual([]);
  });
});

describe("taking a Project out of the scope", () => {
  it("shows what it reaches first, and changes nothing until the person saves", async () => {
    const h = host();
    const work = await busy(h);
    change(h, COORDINATOR, {
      coordinatorDoneWhen: { items: [{ kind: "thread-done", threadId: AWAY_WORKER }] },
    });
    const { version } = h.base.threads.get(COORDINATOR) ?? {};
    const removal = { kind: "scope", places: places([]) };
    const plan = h.coordinator().planChange({
      coordinator: h.base.threads.get(COORDINATOR) as never,
      change: removal as never,
      canRead: () => true,
    });
    if (plan.status !== "ready") throw new Error(plan.message);
    expect(
      plan.preview.effects.map(({ kind, subjectId, title }) => [kind, String(subjectId), title]),
    ).toEqual([
      ["worker-goes-on", AWAY_WORKER, "Thread"],
      ["approval-held", work.approved, "Approved work"],
      ["start-cancelled", work.own, "Unasked work"],
      ["proposal-held", work.pending, "Open proposal"],
      ["done-when-unmet", AWAY_WORKER, "Thread"],
    ]);
    expect(held(h, work.approved)?.status).toBe("queued");
    expect(held(h, work.pending)?.held).toBeUndefined();
    expect(h.reload().version).toBe(version);
  });

  it("refuses a save the person did not preview, and one whose work changed since", async () => {
    const h = host();
    const work = await busy(h);
    const { digest } = await h.preview({ kind: "scope", places: places([]) });
    const stale = { failure: { category: "stale" } };
    await expect(saveAs(h, [])).rejects.toMatchObject(stale);
    await decide(h, "decline-planner-work-proposal", work.pending);
    await expect(saveAs(h, [], digest)).rejects.toMatchObject(stale);
    expect(scopeOf(h)?.projects).toHaveLength(1);
    expect(held(h, work.approved)?.status).toBe("queued");
  });

  it("holds approved work, cancels unasked work and lets the running worker go on", async () => {
    const h = host();
    const work = await busy(h);
    await h.saveScope([]);
    h.restart();
    change(h, HOME_WORKER, { completedAt: NOW });
    await h.coordinator().sweep();
    expect(creations(h)).toEqual([]);
    for (const id of [work.approved, work.pending]) {
      expect(held(h, id)).toMatchObject({
        status: "pending",
        held: { reason: expect.stringContaining("removed") },
      });
    }
    expect(h.base.threads.get(AWAY_WORKER)?.lifecycle).toBe("active");
    expect(h.coordinator().coordinatorReach(COORDINATOR, AWAY_WORKER)).not.toBe("closed");
    await expect(
      h.coordinator().start({
        callerThreadId: COORDINATOR,
        windowId,
        fields: { operation: "start", title: "More", prompt: "More.", projectId: AWAY },
        profileAllowsStart: true,
      }),
    ).resolves.toMatchObject({ isError: true });
  });

  it("saves the scope and the queue together or not at all", async () => {
    let broken = true;
    const h = host();
    const work = await busy(h);
    const { ports } = h.base;
    const hold = ports.holdProposal;
    Object.assign(ports, {
      holdProposal: (...input: Parameters<NonNullable<typeof hold>>) => {
        if (broken) throw new Error("disk");
        return hold?.(...input) ?? false;
      },
    });
    h.restart();
    await expect(h.saveScope([])).rejects.toBeDefined();
    expect(scopeOf(h)?.projects).toHaveLength(1);
    expect(held(h, work.approved)?.status).toBe("queued");
    broken = false;
    await h.saveScope([]);
    expect(held(h, work.approved)?.status).toBe("pending");
  });

  it("holds work bound for a folder the person takes out, and leaves the rest queued", async () => {
    const root = "/repos/2/docs";
    const project = codeProject(AWAY, { extraFolders: [{ canonicalRoot: root, addedAt: NOW }] });
    const folderId = String(approvedWorkingFolderId(project as never, root));
    const h = host();
    h.base.projects.set(AWAY, project);
    await h.saveScope([AWAY], [{ projectId: AWAY, folderId }]);
    const behind = { projectId: AWAY, after: [HOME_WORKER] };
    const ids: string[] = [];
    for (const fields of [{ ...behind, workingFolderId: folderId }, behind]) {
      const { proposalId } = await start(h, true, "Work", fields);
      expect((await decide(h, "queue-planner-work-proposal", proposalId)).status).toBe("queued");
      ids.push(proposalId);
    }
    await h.saveScope([AWAY]);
    expect(ids.map((id) => held(h, id)?.status)).toEqual(["pending", "queued"]);
  });

  it("starts held work once after the Project is back, and only on a fresh decision", async () => {
    const h = host();
    const { approved } = await busy(h);
    await h.saveScope([]);
    const refused = await decide(h, "queue-planner-work-proposal", approved);
    expect(refused.status).toBe("refused");
    await h.saveScope([AWAY]);
    change(h, HOME_WORKER, { completedAt: NOW });
    h.restart();
    await h.coordinator().sweep();
    expect(creations(h)).toEqual([]);
    expect(await decide(h, "queue-planner-work-proposal", approved)).toMatchObject({
      reason: "proposal-held",
    });
    expect((await decide(h, "resume-planner-work-proposal", approved)).status).toBe("updated");
    await h.coordinator().sweep();
    expect(creations(h)).toEqual([]);
    expect((await decide(h, "queue-planner-work-proposal", approved)).status).toBe("queued");
    const node = h
      .coordinator()
      .workspaceGraphSnapshot(COORDINATOR, { canViewProject: () => true })
      ?.nodes.find(({ assignmentId }) => assignmentId === approved);
    expect(node?.status).toBe("queued");
    for (let round = 0; round < 3; round += 1) {
      await h.coordinator().sweep();
      h.restart();
    }
    expect(creations(h)).toEqual([AWAY]);
    expect(h.base.threads.get(approved)?.projectId).toBe(AWAY);
    expect(held(h, approved)).toMatchObject({ status: "confirmed", createdThreadId: approved });
  });

  it("keeps work queued behind a held proposal waiting for it", async () => {
    const h = host();
    const { approved } = await busy(h);
    const next = (await start(h, true, "Behind it", { after: [approved] })).proposalId;
    expect((await decide(h, "queue-planner-work-proposal", next)).status).toBe("queued");
    await h.saveScope([]);
    change(h, HOME_WORKER, { completedAt: NOW });
    await h.coordinator().sweep();
    await h.coordinator().sweep();
    expect(held(h, next)?.status).toBe("queued");
    expect(creations(h)).toEqual([]);
  });

  it("records no worker for a start the removal overtakes", async () => {
    const h = host();
    let saving: Promise<unknown> | undefined;
    h.base.whileCreating = () => {
      saving = h.saveScope([]);
    };
    h.base.settings = { coordinatorStarting: "start-without-asking" } as CheckoutSettings;
    const before = h.base.threads.size;
    const answer = h.coordinator().start({
      callerThreadId: COORDINATOR,
      windowId,
      fields: { operation: "start", title: "New", prompt: "New.", projectId: AWAY },
      profileAllowsStart: true,
    });
    await answer;
    await saving;
    // The save and the record of the worker are each one step, so one of them
    // came first. A worker on record was made before the Project left.
    expect(h.base.threads.size - before).toBeLessThanOrEqual(1);
    expect(scopeOf(h)?.projects).toEqual([]);
    const after = h.base.threads.size;
    await h.coordinator().sweep();
    expect(h.base.threads.size).toBe(after);
  });
});

describe("Stop coordinating with work in other Projects", () => {
  it("shows what ends, clears it together and leaves the workers running", async () => {
    const h = host();
    const work = await busy(h);
    await h.person({
      kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen,
      doneWhen: { items: [{ kind: "thread-done", threadId: AWAY_WORKER }] },
    });
    const { digest, effects } = await h.preview({ kind: "stop" });
    expect(kinds(effects)).toEqual([
      "approval-held",
      "done-when-cleared",
      "proposal-held",
      "start-cancelled",
      "worker-goes-on",
      "worker-goes-on",
    ]);
    await stop(h, digest);
    const stopped = h.reload();
    expect(stopped.messageWake).toBe(true);
    for (const field of ["coordinator", "coordinatorScope", "coordinatorDoneWhen"] as const) {
      expect(stopped[field]).toBeUndefined();
    }
    expect(held(h, work.approved)).toMatchObject({ status: "pending", held: {} });
    expect(h.base.threads.get(AWAY_WORKER)?.lifecycle).toBe("active");
    expect(h.coordinator().coordinatorReach(COORDINATOR, AWAY_WORKER)).toBe("closed");

    // Making it a coordinator again brings nothing back.
    await make(h);
    h.restart();
    change(h, HOME_WORKER, { completedAt: NOW });
    await h.coordinator().sweep();
    expect(scopeOf(h)).toBeUndefined();
    expect(creations(h)).toEqual([]);
    expect(held(h, work.approved)?.status).toBe("pending");
  });

  it("refuses a Stop whose work changed since the preview", async () => {
    const h = host();
    const { digest } = await h.preview({ kind: "stop" });
    await busy(h);
    await expect(stop(h, digest)).rejects.toMatchObject({ failure: { category: "stale" } });
    expect(h.reload().coordinator).toBe(true);
  });

  it("brings back no wake it still owed once the thread coordinates again", async () => {
    const h = host();
    h.base.states.set(COORDINATOR, "working");
    h.base.states.set(AWAY_WORKER, "working");
    await h.coordinator().sweep();
    h.base.states.set(AWAY_WORKER, "idle");
    await h.coordinator().sweep();
    await stop(h);
    await make(h);
    h.base.states.set(COORDINATOR, "idle");
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
  });
});
