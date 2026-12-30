import { randomUUID } from "node:crypto";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { readThreadWithCheckout } from "../persistence/checkoutThreadProjection";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import {
  acrossProjectsWithPlanner,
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

const FIRST = "20000000-0000-4000-8000-000000000011";
const SECOND = "20000000-0000-4000-8000-000000000012";
const OTHER_COORDINATOR = "20000000-0000-4000-8000-000000000013";

type Host = ReturnType<typeof acrossProjectsWithPlanner>;
const opened: Host[] = [];
afterEach(() => {
  for (const host of opened.splice(0)) host.close();
});
const host = (...input: Parameters<typeof acrossProjectsWithPlanner>) => {
  const h = acrossProjectsWithPlanner(...input);
  opened.push(h);
  h.addThread(FIRST, { title: "First" });
  h.addThread(SECOND, { title: "Second" });
  return h;
};
const thread = (h: Host, id: string) => {
  const found = h.base.threads.get(id);
  if (found === undefined) throw new Error("No such thread.");
  return found;
};
const direct = (
  h: Host,
  ids: ReadonlyArray<string>,
  wake = false,
  fields: Record<string, unknown> = {},
) =>
  h.person({
    kind: THREAD_COMMAND.checkout.directThreads,
    threads: ids.map((threadId) => ({ threadId, expectedVersion: thread(h, threadId).version })),
    wake,
    ...fields,
  });
const on = (h: Host, id: string, command: Record<string, unknown>) =>
  h.person({ threadId: id, expectedVersion: thread(h, id).version, ...command });
const handBack = (h: Host, id: string) => on(h, id, { kind: THREAD_COMMAND.checkout.handBack });
const review = async (h: Host, threadIds: ReadonlyArray<string>) => {
  const answer = await h.person({ kind: THREAD_COMMAND.checkout.previewDirection, threadIds });
  if (answer.kind !== "thread-direction-previewed") throw new Error("No review.");
  return answer;
};
const directionOf = (h: Host, id: string) =>
  readThreadWithCheckout(h.connection, id as never)?.coordinatorDirection;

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
      failure: { category: "stale" },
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

  it("holds the whole assignment to the rule of a Project the scope gains", async () => {
    const h = host(null);
    const id = "20000000-0000-4000-8000-000000000015";
    h.addThread(id, { modelId: "model-b" });
    await direct(h, [id]);
    h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-b`);
    await expect(h.saveScope([AWAY])).rejects.toMatchObject({ failure: { category: "invalid" } });
    await handBack(h, id);
    await h.saveScope([AWAY]);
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
});
