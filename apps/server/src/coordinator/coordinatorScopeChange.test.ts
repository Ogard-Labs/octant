import type {
  CheckoutSettings,
  CodePlannerWorkProposal,
  CoordinatorChangeEffect,
} from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { approvedWorkingFolderId } from "../approvedWorkingFolders";
import { readThreadWithCheckout } from "../persistence/checkoutThreadProjection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { rebuildProjections } from "../persistence/projection";
import {
  acrossProjectsWithPlanner,
  AWAY,
  AWAY_SCOPE,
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
const DEVICE = "00000000-0000-4000-8000-000000000940";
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
    scopeOrigin: {},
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
/** The worker made for an approved proposal, whose id is new on a second try. */
const workerOf = (h: Host, id: string) => {
  const proposal = held(h, id);
  return proposal?.status === "confirmed"
    ? h.base.threads.get(String(proposal.createdThreadId))
    : undefined;
};
const kinds = (effects: ReadonlyArray<{ readonly kind: string }>) =>
  effects.map(({ kind }) => kind).sort();

describe("saving where a coordinator works", () => {
  describe("from a device the person paired at Full", () => {
    /** Sends as that device, which sees no more than its own reach. */
    const send = (h: Host, command: Record<string, unknown>) =>
      h.threadService.execute(
        windowId,
        {
          threadId: COORDINATOR,
          expectedVersion: h.reload().version,
          ...command,
        } as never,
        undefined,
        { actor: { kind: "remote-device", actorId: DEVICE, deviceId: DEVICE } } as never,
      );
    const save = (h: Host, places: object) =>
      send(h, { kind: THREAD_COMMAND.checkout.setCoordinatorScope, places });
    const reasonOf = (sent: Promise<unknown>) =>
      sent.then(
        () => undefined,
        (error: { failure?: { message?: string } }) => error.failure?.message,
      );
    const withDocs = codeProject(AWAY, {
      name: "Hidden work",
      extraFolders: [{ canonicalRoot: "/repos/2/docs", addedAt: NOW }],
    });
    const docs = {
      projectId: AWAY,
      folderId: String(approvedWorkingFolderId(withDocs as never, "/repos/2/docs")),
    };

    it("saves it as a local window does", async () => {
      const h = host(null);
      await save(h, places([AWAY]));
      expect(scopeOf(h)?.projects.map(({ projectId }) => String(projectId))).toEqual([AWAY]);
    });

    it("hears nothing of a Project it cannot see, whether that Project exists or not", async () => {
      const unknown = "10000000-0000-4000-8000-0000000000ff";
      for (const closed of [{}, { crossProjectThreadReads: "disabled" }]) {
        const h = host(null);
        h.base.projects.set(AWAY, codeProject(AWAY, { name: "Hidden work", ...closed }));
        h.shown.delete(AWAY);
        const said = await reasonOf(save(h, places([AWAY])));
        expect(said).toBe("Choose an active checkout Project on this computer.");
        expect(await reasonOf(save(h, places([unknown])))).toBe(said);
        const change = { kind: "scope", places: places([AWAY], [docs]) };
        expect(
          await reasonOf(
            send(h, { kind: THREAD_COMMAND.checkout.previewCoordinatorChange, change }),
          ),
        ).toBe(said);
        expect(scopeOf(h)).toBeUndefined();
      }
    });

    it("adds no folder of a Project it cannot see, though the scope holds that Project", async () => {
      const h = host();
      h.base.projects.set(AWAY, withDocs);
      const add = () => reasonOf(save(h, places([AWAY], [docs])));
      h.shown.delete(AWAY);
      const said = await add();
      expect(said).toBe("That folder is not approved in its Project.");
      expect(
        await reasonOf(
          save(h, places([AWAY], [{ ...docs, folderId: `folder_${"e".repeat(64)}` }])),
        ),
      ).toBe(said);
      expect(scopeOf(h)?.folders ?? []).toEqual([]);
      h.shown.add(AWAY);
      expect(await add()).toBeUndefined();
      expect(scopeOf(h)?.folders).toHaveLength(1);
    });

    it("hears no name of a Project it cannot see whose rule refuses a model", async () => {
      const h = host();
      h.base.projects.set(AWAY, codeProject(AWAY, { name: "Hidden work" }));
      h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`);
      const add = () => reasonOf(save(h, places([AWAY, ELSEWHERE])));
      expect(await add()).toContain("The provider rule of Hidden work does not allow");
      h.shown.delete(AWAY);
      expect(await add()).toContain(
        "The provider rule of a Project this coordinator works in does not allow Model A,",
      );
      // Nor the model of a worker it cannot see.
      h.base.refusedModels.clear();
      h.base.refusedModels.add(`${ELSEWHERE} ${PROVIDER}:model-hidden`);
      change(h, AWAY_WORKER, { modelId: "model-hidden" });
      const said = await add();
      expect(said).toContain("a model that one of this coordinator's threads uses");
      expect(said).not.toMatch(/hidden/i);
    });
  });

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
      "active checkout Project",
    ],
    [
      "a scratch Project",
      (h: Host) => h.base.projects.set(AWAY, codeProject(AWAY, { origin: "scratch" })),
      [AWAY],
      "active checkout Project",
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
      "does not allow Model B,",
    ],
    [
      "a Project that refuses a model the host has a name for",
      (h: Host) => {
        Object.assign(h.base.ports, { candidateFacts: () => ({ label: "Builder Large" }) });
        h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`);
      },
      [AWAY],
      "does not allow Builder Large,",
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
    const rows = () =>
      h.connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number };
    const before = rows();
    const { effects } = await h.preview(removal);
    expect(rows()).toEqual(before);
    expect(effects.map(({ kind, subjectId, title }) => [kind, String(subjectId), title])).toEqual([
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
    // The save itself holds the work; no sweep has run.
    expect(held(h, approved)).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining("You removed this place") },
    });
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
    expect(held(h, approved)?.status).toBe("confirmed");
    expect(workerOf(h, approved)?.projectId).toBe(AWAY);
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
    expect(h.queued().find(({ assignmentId }) => assignmentId === next)?.status).toBe("queued");
    expect(creations(h)).toEqual([]);
    await decide(h, "decline-planner-work-proposal", approved);
    await h.coordinator().sweep();
    expect(held(h, next)).toMatchObject({
      status: "pending",
      held: { reason: expect.stringMatching(/declined/iu) },
    });
  });
});

describe("work whose worker is being made as the person changes something", () => {
  const stopNow = async (h: Host) => stop(h, (await h.preview({ kind: "stop" })).digest);
  /** Runs once, while the first worker's worktree is made. */
  const during = (h: Host, act: () => Promise<unknown>) => {
    h.base.whileCreating = () => {
      h.base.whileCreating = undefined;
      return act();
    };
  };
  const settled = (h: Host, id: string) =>
    h.queued().find(({ stagedStartId }) => stagedStartId === id);
  const ready = (h: Host) => change(h, HOME_WORKER, { completedAt: NOW });
  const isQueued = async (h: Host, id: string) => {
    expect((await decide(h, "queue-planner-work-proposal", id)).status).toBe("queued");
    const proposal = held(h, id);
    if (proposal?.status !== "queued") throw new Error("The proposal is not queued.");
    return String(proposal.stagedStartId);
  };

  it("starts nothing the person cancelled, though the sweep already had it in hand", async () => {
    const h = host();
    const behind = { projectId: HOME, after: [HOME_WORKER] };
    const first = (await start(h, false, "First", behind)).stagedStartId;
    const second = (await start(h, false, "Second", behind)).stagedStartId;
    ready(h);
    const before = h.base.threads.size;
    during(h, async () => {
      await stopNow(h);
      await make(h);
    });
    await h.coordinator().sweep();
    await h.coordinator().sweep();
    expect(h.base.threads.size).toBe(before);
    expect(creations(h)).toEqual([HOME]);
    for (const id of [first, second]) {
      expect(settled(h, id)).toMatchObject({
        status: "cancelled",
        reason: expect.stringContaining("You stopped the coordinator"),
      });
    }
  });

  it("keeps the recorded reason of a start a removal cancelled", async () => {
    const h = host();
    const first = { projectId: HOME, after: [HOME_WORKER] };
    await start(h, false, "First", first);
    const away = (await start(h, false, "Second", { ...first, projectId: AWAY })).stagedStartId;
    ready(h);
    during(h, () => h.saveScope([]));
    await h.coordinator().sweep();
    expect(settled(h, away)).toMatchObject({
      status: "cancelled",
      reason: expect.stringContaining("You removed this place"),
    });
  });

  it("waits for the new approval of work it follows, by the queued start's id too", async () => {
    const h = host();
    const away = (await start(h, true, "Away", { projectId: AWAY, after: [HOME_WORKER] }))
      .proposalId;
    const queueId = await isQueued(h, away);
    const next = (await start(h, true, "Next", { after: [queueId] })).proposalId;
    await isQueued(h, next);
    await h.saveScope([]);
    ready(h);
    await h.coordinator().sweep();
    expect(held(h, away)?.held).toBeDefined();
    expect(held(h, next)?.status).toBe("queued");
    expect(settled(h, (held(h, next) as { stagedStartId: string }).stagedStartId)?.status).toBe(
      "queued",
    );
    await h.saveScope([AWAY]);
    await decide(h, "resume-planner-work-proposal", away);
    await isQueued(h, away);
    await h.coordinator().sweep();
    expect(creations(h)).toEqual([AWAY]);
    await h.coordinator().sweep();
    expect(creations(h)).toEqual([AWAY]);
    change(h, String(workerOf(h, away)?.id), { completedAt: NOW });
    await h.coordinator().sweep();
    expect(creations(h)).toEqual([AWAY, HOME]);
    expect(held(h, next)?.status).toBe("confirmed");
  });

  it.each([
    ["while its worker is made", true],
    ["before its worker is made", false],
  ])("hands approved work back when the coordinator is marked Done %s", async (_name, making) => {
    const h = host();
    const id = (await start(h, true, "Away", { projectId: AWAY, after: [HOME_WORKER] })).proposalId;
    await isQueued(h, id);
    ready(h);
    const done = async () => change(h, COORDINATOR, { completedAt: NOW, markedDoneAt: NOW });
    if (making) during(h, done);
    else await done();
    await h.coordinator().sweep();
    expect(h.base.threads.has(id)).toBe(false);
    expect(held(h, id)).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining("Done") },
    });
    change(h, COORDINATOR, { completedAt: undefined, markedDoneAt: undefined });
    await decide(h, "resume-planner-work-proposal", id);
    await isQueued(h, id);
    await h.coordinator().sweep();
    expect(workerOf(h, id)?.projectId).toBe(AWAY);
  });

  it.each([
    ["while its worker is made", AWAY_SCOPE, true],
    ["before its worker is made", AWAY_SCOPE, false],
    ["in one Project", null, false],
  ])(
    "hands approved work back when the coordinator is archived %s",
    async (_name, scope, making) => {
      const h = host(scope);
      const projectId = scope === null ? HOME : AWAY;
      const id = (await start(h, true, "Work", { projectId, after: [HOME_WORKER] })).proposalId;
      const queued = await isQueued(h, id);
      const own = (await start(h, false, "Unasked", { projectId, after: [HOME_WORKER] }))
        .stagedStartId;
      const archive = async () => change(h, COORDINATOR, { lifecycle: "archived" });
      ready(h);
      if (making) during(h, archive);
      else await archive();
      await h.coordinator().sweep();
      expect(h.base.threads.has(id)).toBe(false);
      expect(held(h, id)).toMatchObject({
        status: "pending",
        held: { reason: expect.stringContaining("archived") },
      });
      for (const entryId of [queued, own]) expect(settled(h, entryId)?.status).toBe("cancelled");
      change(h, COORDINATOR, { lifecycle: "active" });
      await decide(h, "resume-planner-work-proposal", id);
      await isQueued(h, id);
      await h.coordinator().sweep();
      expect(String(workerOf(h, id)?.projectId)).toBe(projectId);
    },
  );

  it.each([
    ["the removal", { kind: "scope", places: places([]) }, "removed this place"],
    ["Stop", { kind: "stop" }, "stopped the coordinator"],
  ])("lists an approved start under way in the preview of %s", async (_name, asked, reason) => {
    const h = host();
    const id = (await start(h, true, "Away", { projectId: AWAY, after: [HOME_WORKER] })).proposalId;
    await isQueued(h, id);
    ready(h);
    const save = (digest?: string) =>
      asked.kind === "stop" ? stop(h, digest) : saveAs(h, [], digest);
    during(h, async () => {
      const { digest, effects } = await h.preview(asked);
      expect(effects).toContainEqual({
        kind: "approval-held",
        projectId: AWAY,
        subjectId: id,
        title: "Away",
      });
      await expect(save()).rejects.toMatchObject({ failure: { category: "stale" } });
      await save(digest);
    });
    await h.coordinator().sweep();
    expect(h.base.threads.has(id)).toBe(false);
    expect(held(h, id)).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining(reason) },
    });
  });

  it("lists a start the coordinator is making on its own, and that start makes no worker", async () => {
    const h = host();
    const before = h.base.threads.size;
    let effects: ReadonlyArray<{ readonly kind: string; readonly title?: string }> = [];
    during(h, async () => {
      const shown = await h.preview({ kind: "scope", places: places([]) });
      effects = shown.effects as typeof effects;
      await saveAs(h, [], shown.digest);
    });
    h.base.settings = { coordinatorStarting: "start-without-asking" } as CheckoutSettings;
    const answer = await h.coordinator().start({
      callerThreadId: COORDINATOR,
      windowId,
      fields: { operation: "start", title: "New", prompt: "New.", projectId: AWAY },
      profileAllowsStart: true,
    });
    expect(effects.map(({ kind, title }) => [kind, title])).toEqual([
      ["worker-goes-on", "Thread"],
      ["start-cancelled", "New"],
    ]);
    expect(scopeOf(h)?.projects).toEqual([]);
    expect(answer.isError).toBe(true);
    expect(h.base.threads.size).toBe(before);
    await h.coordinator().sweep();
    expect(h.base.threads.size).toBe(before);
  });

  it.each([
    ["asks a worker for itself", "own"],
    ["has a queued start", "queued"],
    ["has an approved start", "approved"],
  ])(
    "lists the worker a coordinator in one Project gets though it is stopped, when it %s",
    async (_name, way) => {
      const h = host(null);
      const before = h.base.threads.size;
      const behind = { projectId: HOME, after: [HOME_WORKER] };
      if (way === "queued") await start(h, false, "New", behind);
      if (way === "approved") await isQueued(h, (await start(h, true, "New", behind)).proposalId);
      const shown: Array<{ readonly digest: string; readonly listed: ReadonlyArray<unknown> }> = [];
      const listed = (effects: ReadonlyArray<CoordinatorChangeEffect>) =>
        effects.map(({ kind, subjectId, title }) => [kind, String(subjectId), title]);
      during(h, async () => {
        const { digest, effects } = await h.preview({ kind: "stop" });
        shown.push({ digest, listed: listed(effects) });
        // The digest covers the start, so a Stop previewed without it is refused.
        await stop(h, digest);
      });
      if (way === "own") await start(h, false, "New", { projectId: HOME });
      else {
        ready(h);
        await h.coordinator().sweep();
      }
      expect(h.reload().coordinator).toBeUndefined();
      expect(h.base.threads.size).toBe(before + 1);
      const made = [...h.base.threads.keys()].at(-1);
      expect(shown[0]?.listed).toContainEqual(["worker-goes-on", made, "New"]);
      expect(shown[0]?.listed.filter((line) => (line as unknown[])[2] === "New")).toHaveLength(1);
    },
  );

  it("refuses a Stop previewed before a coordinator in one Project began a start", async () => {
    const h = host(null);
    const { digest } = await h.preview({ kind: "stop" });
    let refusal: unknown;
    during(h, async () => {
      refusal = await stop(h, digest).catch((error: unknown) => error);
    });
    await start(h, false, "New", { projectId: HOME });
    expect(refusal).toMatchObject({ failure: { category: "stale" } });
    expect(h.reload().coordinator).toBe(true);
  });

  it("holds approved work at home when Stop overtakes it, also once it coordinates again", async () => {
    const h = host();
    const id = (await start(h, true, "Home", { projectId: HOME, after: [HOME_WORKER] })).proposalId;
    await isQueued(h, id);
    ready(h);
    during(h, async () => {
      await stopNow(h);
      await make(h);
    });
    await h.coordinator().sweep();
    expect(h.base.threads.has(id)).toBe(false);
    expect(held(h, id)).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining("stopped the coordinator") },
    });
  });

  it("starts nothing for a folder taken out and added back while its worker is made", async () => {
    const root = "/repos/2/docs";
    const project = codeProject(AWAY, { extraFolders: [{ canonicalRoot: root, addedAt: NOW }] });
    const folderId = String(approvedWorkingFolderId(project as never, root));
    const folders = [{ projectId: AWAY, folderId }];
    const h = host();
    h.base.projects.set(AWAY, project);
    await h.saveScope([AWAY], folders);
    const fields = { projectId: AWAY, workingFolderId: folderId, after: [HOME_WORKER] };
    const id = (await start(h, true, "Docs", fields)).proposalId;
    await isQueued(h, id);
    ready(h);
    h.base.whileCreating = () => {
      h.base.whileCreating = undefined;
      // The scope alone is written, as a second host process would have left it.
      const { coordinatorScope } = h.base.threads.get(COORDINATOR) ?? {};
      change(h, COORDINATOR, {
        coordinatorScope: {
          ...coordinatorScope,
          folders: [{ ...folders[0], entryId: "90000000-0000-4000-8000-0000000000ff" }],
        },
      });
    };
    await h.coordinator().sweep();
    await h.coordinator().sweep();
    expect(h.base.threads.has(id)).toBe(false);
    expect(held(h, id)).toMatchObject({ status: "pending", held: {} });
  });

  it("gives a folder a new entry when it is added again, and keeps it while it stays", async () => {
    const root = "/repos/2/docs";
    const project = codeProject(AWAY, { extraFolders: [{ canonicalRoot: root, addedAt: NOW }] });
    const folderId = String(approvedWorkingFolderId(project as never, root));
    const folders = [{ projectId: AWAY, folderId }];
    const h = host(null);
    h.base.projects.set(AWAY, project);
    const entryId = () => scopeOf(h)?.folders?.[0]?.entryId;
    await h.saveScope([AWAY], folders);
    const first = entryId();
    expect(first).toBeDefined();
    await h.saveScope([AWAY, ELSEWHERE], folders);
    expect(entryId()).toBe(first);
    await h.saveScope([AWAY]);
    await h.saveScope([AWAY], folders);
    expect(entryId()).toBeDefined();
    expect(entryId()).not.toBe(first);
  });

  it("records the worker an unasked start already made, though its place left the scope", async () => {
    const h = host();
    const id = (await start(h, false, "Away", { projectId: AWAY, after: [HOME_WORKER] }))
      .stagedStartId;
    // The host stopped after it made the worker and before it settled the start.
    h.base.threads.set(id, {
      ...h.base.threads.get(AWAY_WORKER),
      id,
      title: "Away",
    } as never);
    const { effects } = await h.preview({ kind: "scope", places: places([]) });
    expect(kinds(effects)).toEqual(["worker-goes-on", "worker-goes-on"]);
    await h.saveScope([]);
    h.restart();
    await h.coordinator().sweep();
    expect(settled(h, id)).toMatchObject({ workerThreadId: id });
    expect(settled(h, id)?.status).not.toBe("cancelled");
  });
});

describe("Stop coordinating with work in other Projects", () => {
  it("holds approved work and cancels unasked work of a coordinator in one Project too", async () => {
    const h = host(null);
    const work = await busy(h, HOME);
    const { digest, effects } = await h.preview({ kind: "stop" });
    expect(kinds(effects)).toEqual(["approval-held", "start-cancelled", "worker-goes-on"]);
    await stop(h, digest);
    expect(held(h, work.approved)).toMatchObject({
      status: "pending",
      held: { reason: expect.stringContaining("You stopped the coordinator") },
    });
    expect(h.queued().find(({ stagedStartId }) => stagedStartId === work.own)).toMatchObject({
      status: "cancelled",
      reason: expect.stringContaining("You stopped the coordinator"),
    });
  });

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
    // No scope joins them any more, so the ordinary rule between Projects decides.
    expect(h.coordinator().coordinatorReach(COORDINATOR, AWAY_WORKER)).toBeUndefined();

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

  it.each([
    ["wakes for its home worker while it still coordinates", false],
    ["brings back no wake it still owed once the thread coordinates again", true],
  ])("%s", async (_name, stopped) => {
    const h = host();
    h.base.states.set(COORDINATOR, "working");
    h.base.states.set(HOME_WORKER, "working");
    await h.coordinator().sweep();
    h.base.states.set(HOME_WORKER, "idle");
    await h.coordinator().sweep();
    if (stopped) {
      await stop(h);
      await make(h);
    }
    h.base.states.set(COORDINATOR, "idle");
    await h.coordinator().sweep();
    expect(h.base.hostTurns.map(({ threadId }) => threadId)).toEqual(stopped ? [] : [COORDINATOR]);
  });
});

describe("the roster of a turn that does not hold the scope", () => {
  const rosterOf = (h: Host, holdsScope: boolean) =>
    h.coordinator().contextFor(COORDINATOR, { holdsScope }) ?? "";
  const busyCoordinator = (h: Host) => h.base.states.set(COORDINATOR, "working");

  it("names a queued start at home and none that touches another Project", async () => {
    const h = host();
    const queued = (projectId: string, after: string) =>
      start(h, false, "Work", { projectId, after: [after] });
    const home = await queued(HOME, HOME_WORKER);
    const behindAway = await queued(HOME, AWAY_WORKER);
    const away = await queued(AWAY, HOME_WORKER);

    const outside = rosterOf(h, false);
    expect(outside).toContain(`- ${home.stagedStartId}: waiting on ${HOME_WORKER}@${HOME}`);
    for (const hidden of [behindAway.stagedStartId, away.stagedStartId, AWAY, AWAY_WORKER]) {
      expect(outside).not.toContain(hidden);
      expect(rosterOf(h, true)).toContain(hidden);
    }
  });

  it("says nothing of queued starts, workers or closed Projects when all of them are elsewhere", async () => {
    const h = host();
    h.base.threads.delete(HOME_WORKER);
    await start(h, false, "Work", { projectId: AWAY, after: [AWAY_WORKER] });
    const outside = rosterOf(h, false);
    // The same words as a coordinator that has nothing elsewhere gets.
    const alone = host(null);
    alone.base.threads.delete(HOME_WORKER);
    alone.base.threads.delete(AWAY_WORKER);
    expect(outside).toBe(rosterOf(alone, false));
    expect(outside).toContain("You have no workers yet.");
  });

  it("keeps the news of a start in another Project for the person's next turn", async () => {
    const h = host();
    const home = await start(h, false, "Work", { projectId: HOME, after: [HOME_WORKER] });
    const away = await start(h, false, "Work", { projectId: AWAY, after: [HOME_WORKER] });
    busyCoordinator(h);
    change(h, HOME_WORKER, { completedAt: NOW });
    await h.coordinator().sweep();
    expect(creations(h).toSorted()).toEqual([HOME, AWAY].toSorted());

    const outside = rosterOf(h, false);
    expect(outside).toContain(`staged start ${home.stagedStartId} dispatched`);
    expect(outside).not.toContain(away.stagedStartId);
    expect(outside).not.toContain(AWAY);
    const person = rosterOf(h, true);
    expect(person).toContain(`staged start ${away.stagedStartId} dispatched`);
    expect(person).not.toContain(`staged start ${home.stagedStartId} dispatched`);
    expect(rosterOf(h, true)).not.toContain("dispatched");
  });

  it("keeps why a start at home failed, which may name another Project, for the person's next turn", async () => {
    const h = host();
    const { stagedStartId } = await start(h, false, "Work", {
      projectId: HOME,
      after: [HOME_WORKER],
    });
    busyCoordinator(h);
    h.base.whileCreating = () => {
      throw new Error("The provider rule of Project 2 does not allow this model.");
    };
    change(h, HOME_WORKER, { completedAt: NOW });
    await h.coordinator().sweep();
    expect(rosterOf(h, false)).not.toContain(stagedStartId);
    expect(rosterOf(h, true)).toContain(`staged start ${stagedStartId} refused on dispatch`);
  });

  it("names a Done when item at home and none in another Project", async () => {
    const h = host();
    await h.person({
      kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen,
      doneWhen: {
        items: [
          { kind: "thread-done", threadId: AWAY_WORKER },
          { kind: "thread-done", threadId: HOME_WORKER },
          {
            kind: "pull-request-merged",
            repositoryOwner: "octant",
            repositoryName: "elsewhere",
            number: 7,
          },
        ],
      },
    });
    busyCoordinator(h);
    await h.coordinator().sweep();
    const outside = rosterOf(h, false);
    expect(outside).toContain(`thread ${HOME_WORKER} is not settled`);
    expect(outside).not.toContain(AWAY_WORKER);
    // Whose pull request it is, is not on record, so it is not named either.
    expect(outside).not.toContain("elsewhere");
    const person = rosterOf(h, true);
    for (const named of [HOME_WORKER, AWAY_WORKER, "octant/elsewhere#7"])
      expect(person).toContain(named);
    change(h, HOME_WORKER, { projectId: AWAY });
    expect(rosterOf(h, false)).not.toContain("Done-when items");
  });

  it("names no coordinator of another Project whose worker is in this one", () => {
    const h = host(undefined, { isProjectConversation: () => true });
    const directed = "20000000-0000-4000-8000-0000000000aa";
    h.base.threads.set(directed, {
      ...h.base.threads.get(HOME_WORKER),
      id: directed,
      coordinatorThreadId: AWAY_WORKER,
    } as never);
    change(h, AWAY_WORKER, { coordinatorThreadId: undefined, coordinator: true });
    const outside = rosterOf(h, false);
    expect(outside).toContain(directed);
    expect(outside).not.toContain(AWAY_WORKER);
  });
});
