import { randomUUID } from "node:crypto";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { readThreadWithCheckout } from "../persistence/checkoutThreadProjection";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { ThreadRetentionService } from "../threadRetentionService";
import {
  AWAY,
  AWAY_SCOPE,
  AWAY_WORKER,
  COORDINATOR,
  HOME,
  HOME_WORKER,
  NOW,
  PROVIDER,
  windowId,
} from "./coordinatorAcrossProjects.test-support";
import {
  direct,
  directionHost,
  directionOf,
  FIRST,
  handBack,
  on,
  SECOND,
  threadOf,
  type DirectionHost,
} from "./coordinatorDirection.test-support";

const OTHER_COORDINATOR = "20000000-0000-4000-8000-000000000013";

type Host = DirectionHost;
const thread = threadOf;
const opened: Host[] = [];
afterEach(() => {
  for (const host of opened.splice(0)) host.close();
});
const host = (...input: Parameters<typeof directionHost>) => {
  const h = directionHost(...input);
  opened.push(h);
  return h;
};
const review = async (h: Host, threadIds: ReadonlyArray<string>) => {
  const answer = await h.person({ kind: THREAD_COMMAND.checkout.previewDirection, threadIds });
  if (answer.kind !== "thread-direction-previewed") throw new Error("No review.");
  return answer;
};

describe("putting an existing thread under a coordinator", () => {
  it("records who directs it and changes nothing else about the thread", async () => {
    const h = host(null);
    const before = thread(h, FIRST);
    const answer = await direct(h, [FIRST]);
    expect(answer).toMatchObject({ kind: "threads-directed", threads: [{ id: FIRST }] });
    const { coordinatorDirection, version, updatedAt: _at, ...rest } = thread(h, FIRST);
    expect(coordinatorDirection).toEqual({
      directionId: expect.any(String),
      coordinatorThreadId: COORDINATOR,
      since: NOW,
    });
    expect(version).toBe(before.version + 1);
    expect({ ...before, ...rest }).toEqual(before);
    expect(rest).not.toHaveProperty("coordinatorThreadId");
    expect(h.base.hostTurns).toEqual([]);
  });

  it("reviews each thread and changes none of them", async () => {
    const h = host(null);
    h.addThread(OTHER_COORDINATOR, { coordinator: true });
    const answer = await review(h, [
      FIRST,
      HOME_WORKER,
      AWAY_WORKER,
      OTHER_COORDINATOR,
      COORDINATOR,
    ]);
    expect(answer).toEqual({
      kind: "thread-direction-previewed",
      version: h.reload().version,
      wake: "available",
      threads: [
        { status: "eligible", threadId: FIRST, version: 1, state: "idle" },
        { status: "refused", threadId: HOME_WORKER, reason: "worker" },
        { status: "refused", threadId: AWAY_WORKER, reason: "other-project" },
        { status: "refused", threadId: OTHER_COORDINATOR, reason: "coordinator" },
        { status: "refused", threadId: COORDINATOR, reason: "coordinator" },
      ],
    });
    expect(directionOf(h, FIRST)).toBeUndefined();
    h.shown.delete(AWAY);
    expect((await review(h, [AWAY_WORKER, randomUUID()])).threads).toMatchObject([
      { reason: "unavailable" },
      { reason: "unavailable" },
    ]);
  });

  it("puts all of them under it or none", async () => {
    const h = host(null);
    await expect(direct(h, [FIRST, HOME_WORKER])).rejects.toMatchObject({
      failure: { category: "stale", threadIds: [HOME_WORKER] },
    });
    expect(directionOf(h, FIRST)).toBeUndefined();
    await direct(h, [FIRST, SECOND]);
    expect(directionOf(h, FIRST)?.directionId).not.toBe(directionOf(h, SECOND)?.directionId);
  });

  it("refuses the second of two saves, at the old version and at the new one", async () => {
    const h = host(null);
    h.addThread(OTHER_COORDINATOR, { coordinator: true, messageWake: true });
    const seen = thread(h, FIRST).version;
    await direct(h, [FIRST]);
    const first = directionOf(h, FIRST);
    for (const expectedVersion of [seen, thread(h, FIRST).version]) {
      await expect(
        on(h, OTHER_COORDINATOR, {
          kind: THREAD_COMMAND.checkout.directThreads,
          threads: [{ threadId: FIRST, expectedVersion }],
          wake: false,
        }),
      ).rejects.toMatchObject({ failure: { category: "stale" } });
    }
    expect(directionOf(h, FIRST)).toEqual(first);
  });

  it.each([
    ["archived", { lifecycle: "archived" }],
    ["done", { completedAt: NOW, settledBy: "marked-done", markedDoneAt: NOW }],
    ["other-project", { projectId: AWAY }],
  ])("refuses a thread that is %s", async (reason, fields) => {
    const h = host(null);
    const id = "20000000-0000-4000-8000-000000000014";
    h.addThread(id, fields);
    expect((await review(h, [id])).threads).toMatchObject([{ status: "refused", reason }]);
    await expect(direct(h, [id])).rejects.toMatchObject({ failure: { category: "stale" } });
  });

  it("refuses the Project conversation and the planner", async () => {
    const h = host(null, {
      isProjectConversation: ({ id }) => String(id) === FIRST,
      isDesignatedPlanner: (id) => id === SECOND,
    });
    expect((await review(h, [FIRST, SECOND])).threads).toMatchObject([
      { reason: "project-conversation" },
      { reason: "planner" },
    ]);
  });

  it("refuses a model one of the coordinator's Projects does not allow", async () => {
    const h = host(AWAY_SCOPE);
    h.addThread("20000000-0000-4000-8000-000000000015", { modelId: "model-b" });
    h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-b`);
    expect(
      (await review(h, [FIRST, "20000000-0000-4000-8000-000000000015"])).threads,
    ).toMatchObject([{ status: "eligible" }, { reason: "provider-rule" }]);
  });

  it("takes only a coordinator that is at work as its destination", async () => {
    const h = host(null);
    await expect(
      on(h, SECOND, {
        kind: THREAD_COMMAND.checkout.directThreads,
        threads: [{ threadId: FIRST, expectedVersion: 1 }],
        wake: false,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    h.record({ completedAt: NOW, settledBy: "marked-done", markedDoneAt: NOW });
    await expect(direct(h, [FIRST])).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("is a person's choice alone", async () => {
    const h = host(null);
    const send = (kind: string, id: string, caller: typeof windowId, actor?: unknown) =>
      h.threadService.execute(
        caller,
        {
          kind,
          threadId: id,
          expectedVersion: thread(h, id).version,
          ...(kind === THREAD_COMMAND.checkout.directThreads
            ? { threads: [{ threadId: SECOND, expectedVersion: 1 }], wake: true }
            : kind === THREAD_COMMAND.checkout.previewDirection
              ? { threadIds: [SECOND] }
              : kind === THREAD_COMMAND.checkout.setCoordinatorWake
                ? { wake: true }
                : {}),
        } as never,
        undefined,
        { ...(actor === undefined ? {} : { actor }) } as never,
      );
    await direct(h, [FIRST]);
    for (const [kind, id] of [
      [THREAD_COMMAND.checkout.directThreads, COORDINATOR],
      [THREAD_COMMAND.checkout.previewDirection, COORDINATOR],
      [THREAD_COMMAND.checkout.handBack, FIRST],
      [THREAD_COMMAND.checkout.setCoordinatorWake, FIRST],
    ] as const) {
      const refused = { failure: { category: "unauthorized" } };
      await expect(send(kind, id, ROUTINE_HOST_SCOPE_ID)).rejects.toMatchObject(refused);
      for (const acting of ["agent", "system"]) {
        await expect(
          send(kind, id, windowId, { kind: acting, actorId: randomUUID() }),
        ).rejects.toMatchObject(refused);
      }
    }
    h.shown.delete(HOME);
    await expect(direct(h, [SECOND])).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    expect(directionOf(h, SECOND)).toBeUndefined();
  });
});

describe("a wake the person grants with it", () => {
  it("is off unless chosen and goes with the direction", async () => {
    const h = host(null);
    await direct(h, [FIRST], true);
    expect(directionOf(h, FIRST)?.wake).toBe(true);
    const set = (wake: boolean) =>
      on(h, FIRST, { kind: THREAD_COMMAND.checkout.setCoordinatorWake, wake });
    const { directionId } = directionOf(h, FIRST) ?? {};
    await set(false);
    expect(directionOf(h, FIRST)).toMatchObject({ directionId });
    expect(directionOf(h, FIRST)).not.toHaveProperty("wake");
    await set(true);
    expect(directionOf(h, FIRST)?.wake).toBe(true);
    await handBack(h, FIRST);
    expect(directionOf(h, FIRST)).toBeUndefined();
    await direct(h, [FIRST]);
    expect(directionOf(h, FIRST)).not.toHaveProperty("wake");
    expect(thread(h, FIRST)).not.toHaveProperty("messageWake");
  });

  it("is refused while the coordinator's own switch is off", async () => {
    const h = host(null);
    await h.person({ kind: THREAD_COMMAND.checkout.setMessageWake, wake: false });
    expect((await review(h, [FIRST])).wake).toBe("switched-off");
    await expect(direct(h, [FIRST], true)).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    await direct(h, [FIRST]);
    await expect(
      on(h, FIRST, { kind: THREAD_COMMAND.checkout.setCoordinatorWake, wake: true }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(directionOf(h, FIRST)).not.toHaveProperty("wake");
  });
});

describe("taking a thread back", () => {
  it("hands back one thread and leaves the other", async () => {
    const h = host(null);
    await direct(h, [FIRST, SECOND]);
    const kept = directionOf(h, FIRST);
    await handBack(h, SECOND);
    expect(directionOf(h, SECOND)).toBeUndefined();
    expect(directionOf(h, FIRST)).toEqual(kept);
    await expect(handBack(h, SECOND)).rejects.toMatchObject({ failure: { category: "invalid" } });
    await direct(h, [SECOND]);
    expect(directionOf(h, SECOND)).toBeDefined();
  });

  it.each([
    [
      "Stop coordinating",
      (h: Host) => h.person({ kind: THREAD_COMMAND.checkout.setCoordinator, coordinator: false }),
    ],
    [
      "archive",
      (h: Host) =>
        h.person({ kind: THREAD_COMMAND.checkout.changeLifecycle, lifecycle: "archived" }),
    ],
    ["Done", (h: Host) => h.person({ kind: THREAD_COMMAND.checkout.markDone })],
  ])("releases every thread with %s, in the same write", async (_name, end) => {
    const h = host(null);
    await direct(h, [FIRST, SECOND], true);
    const before = Number(h.journal.headSequence());
    let published = 0;
    h.journal.subscribeCommitted(({ events }) => {
      for (const { eventName } of events) {
        if (eventName !== "thread.updated@1") continue;
        // Every one is published once all are on record.
        expect([directionOf(h, FIRST), directionOf(h, SECOND)]).toEqual([undefined, undefined]);
        published += 1;
      }
    });
    await end(h);
    expect(published).toBe(3);
    expect(Number(h.journal.headSequence())).toBeGreaterThan(before);
    expect(directionOf(h, FIRST)).toBeUndefined();
    expect(thread(h, FIRST).lifecycle).toBe("active");
  });

  it("restores nothing when the thread is made a coordinator again", async () => {
    const h = host(null);
    await direct(h, [FIRST]);
    const set = (coordinator: boolean) =>
      h.person({ kind: THREAD_COMMAND.checkout.setCoordinator, coordinator });
    await set(false);
    await set(true);
    expect(directionOf(h, FIRST)).toBeUndefined();
  });

  it("names the threads Stop coordinating releases, and stops at a review that is old", async () => {
    const h = host(null);
    await direct(h, [FIRST]);
    const { digest, effects } = await h.preview({ kind: "stop" });
    expect(effects.filter(({ kind }) => kind === "thread-released")).toEqual([
      { kind: "thread-released", projectId: HOME, subjectId: FIRST, title: "First" },
    ]);
    await direct(h, [SECOND]);
    await expect(
      h.person({
        kind: THREAD_COMMAND.checkout.setCoordinator,
        coordinator: false,
        previewDigest: digest,
      }),
    ).rejects.toMatchObject({ failure: { category: "stale" } });
  });

  it.each(["active", "done", "archived"])(
    "holds the whole assignment, %s threads too, to the rule of a Project the scope gains",
    async (state) => {
      const h = host(null);
      const id = "20000000-0000-4000-8000-000000000015";
      h.addThread(id, { modelId: "model-b" });
      await direct(h, [id]);
      if (state === "done") await on(h, id, { kind: THREAD_COMMAND.checkout.markDone });
      if (state === "archived") {
        await on(h, id, { kind: THREAD_COMMAND.checkout.changeLifecycle, lifecycle: "archived" });
      }
      h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-b`);
      await expect(h.saveScope([AWAY])).rejects.toMatchObject({ failure: { category: "invalid" } });
      await handBack(h, id);
      await h.saveScope([AWAY]);
    },
  );
});

describe("an ending that is not the person's act", () => {
  const archive = { kind: THREAD_COMMAND.checkout.changeLifecycle, lifecycle: "archived" };

  it.each([
    ["archive", archive],
    ["Done", { kind: THREAD_COMMAND.checkout.markDone }],
  ])("refuses an agent's %s of a coordinator that directs threads", async (_name, command) => {
    const h = host(null);
    await direct(h, [FIRST], true);
    const saved = directionOf(h, FIRST);
    await expect(h.agentUnasked(command)).rejects.toMatchObject({
      failure: {
        category: "invalid",
        message: expect.stringContaining("Only a person can end this coordinator."),
      },
    });
    expect(directionOf(h, FIRST)).toEqual(saved);
    expect(h.reload().lifecycle).toBe("active");
  });

  // Under Strict the person approved the act and was not told what it ends.
  it.each([
    ["archive", archive, { archivedBy: "agent" }],
    ["Done", { kind: THREAD_COMMAND.checkout.markDone }, { settledBy: "agent" }],
  ])("refuses an agent's %s the person approved under Strict too", async (_name, command, by) => {
    const h = host(null);
    await direct(h, [FIRST], true);
    const told = h.threadService.agentEndingRefusal(COORDINATOR as never);
    expect(told).toContain("Ask them to hand those threads back first.");
    await expect(h.agentUnasked(command, by)).rejects.toMatchObject({
      failure: { category: "invalid", message: told },
    });
    expect(directionOf(h, FIRST)).toBeDefined();
    await handBack(h, FIRST);
    expect(h.threadService.agentEndingRefusal(COORDINATOR as never)).toBeUndefined();
    await h.agentUnasked(command, by);
  });

  it("lets an agent archive a coordinator the person took every thread back from", async () => {
    const h = host(null);
    await direct(h, [FIRST]);
    await handBack(h, FIRST);
    await h.agentUnasked(archive);
    expect(h.reload().lifecycle).toBe("archived");
  });

  it.each([
    [ROUTINE_HOST_SCOPE_ID, undefined],
    [windowId, "agent"],
    [windowId, "system"],
  ])("refuses to stop it for the caller %s %s", async (caller, kind) => {
    const h = host(null);
    await direct(h, [FIRST]);
    await expect(
      h.threadService.execute(
        caller,
        {
          kind: THREAD_COMMAND.checkout.setCoordinator,
          threadId: COORDINATOR,
          expectedVersion: thread(h, COORDINATOR).version,
          coordinator: false,
        } as never,
        undefined,
        (kind === undefined ? {} : { actor: { kind, actorId: randomUUID() } }) as never,
      ),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(directionOf(h, FIRST)).toBeDefined();
  });

  it("keeps the host's own archive away while it directs a thread", async () => {
    const h = host(null);
    h.record({ completedAt: NOW, settledBy: "person" });
    const pass = () =>
      h.threadService.archiveCompletedThread(COORDINATOR as never, {
        afterDays: 1,
        now: "2027-02-01T00:00:00.000Z" as never,
      });
    await direct(h, [FIRST]);
    expect(pass()).toEqual({ status: "skipped", reason: "directs-threads" });
    expect(directionOf(h, FIRST)).toBeDefined();
    await handBack(h, FIRST);
    expect(pass()).toEqual({ status: "archived" });
  });
});

it("releases every thread when the coordinator is purged", async () => {
  const h = host(null);
  await direct(h, [FIRST, SECOND], true);
  const retention = new ThreadRetentionService({
    connection: h.connection,
    journal: h.journal,
    clock: () => NOW,
    uuid: randomUUID,
  });
  await retention.purge(
    { scope: { kind: "thread", mode: "code", threadId: COORDINATOR as never }, confirm: true },
    "local-window",
  );
  expect(readThreadWithCheckout(h.connection, COORDINATOR as never)).toBeUndefined();
  expect([directionOf(h, FIRST), directionOf(h, SECOND)]).toEqual([undefined, undefined]);
});

describe("a save that meets another change of the coordinator", () => {
  it.each([
    ["Stop", { kind: THREAD_COMMAND.checkout.setCoordinator, coordinator: false }],
    ["archive", { kind: THREAD_COMMAND.checkout.changeLifecycle, lifecycle: "archived" }],
    ["Done", { kind: THREAD_COMMAND.checkout.markDone }],
    ["the wake switch", { kind: THREAD_COMMAND.checkout.setMessageWake, wake: false }],
  ])("directs nothing when %s lands while it is under way", async (_name, change) => {
    const h = host(null);
    const [ended, saved] = await Promise.allSettled([h.person(change), direct(h, [FIRST], true)]);
    expect(ended.status).toBe("fulfilled");
    expect(saved).toMatchObject({
      status: "rejected",
      reason: { failure: { category: "stale" } },
    });
    expect(directionOf(h, FIRST)).toBeUndefined();
  });

  it("wakes for no coordinator that has stopped directing", async () => {
    const h = host(null);
    const id = "20000000-0000-4000-8000-000000000016";
    h.addThread(OTHER_COORDINATOR, { messageWake: true });
    h.addThread(id, {
      coordinatorDirection: {
        directionId: randomUUID(),
        coordinatorThreadId: OTHER_COORDINATOR,
        since: NOW,
      },
    });
    await expect(
      on(h, id, { kind: THREAD_COMMAND.checkout.setCoordinatorWake, wake: true }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(directionOf(h, id)).not.toHaveProperty("wake");
  });
});

describe("the roles a directed thread may not take", () => {
  it("cannot become a coordinator or the planner until it is handed back", async () => {
    const h = host(null);
    await direct(h, [FIRST]);
    const make = () =>
      on(h, FIRST, { kind: THREAD_COMMAND.checkout.setCoordinator, coordinator: true });
    await expect(make()).rejects.toMatchObject({ failure: { category: "invalid" } });
    const { designationVersion } = h.planner().readView(windowId, HOME);
    const designate = () =>
      h.planner().execute(windowId, {
        kind: "designate-code-planner-thread",
        projectId: HOME,
        threadId: FIRST,
        expectedVersion: designationVersion,
      } as never);
    expect(await designate()).toMatchObject({ status: "refused", reason: "thread-is-worker" });
    await handBack(h, FIRST);
    await make();
    expect(thread(h, FIRST).coordinator).toBe(true);
  });
});

it("keeps the direction through a restart", async () => {
  const h = host(null);
  await direct(h, [FIRST], true);
  const saved = directionOf(h, FIRST);
  h.restart();
  expect(directionOf(h, FIRST)).toEqual(saved);
  expect(threadOf(h, FIRST).coordinatorDirection).toEqual(saved);
  expect(h.coordinator().isWorkerOfCoordinator(FIRST)).toBe(true);
  expect(h.coordinator().contextFor(COORDINATOR)).toContain(FIRST);
});
