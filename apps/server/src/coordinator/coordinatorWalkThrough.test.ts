import { randomUUID } from "node:crypto";
import type { CheckoutSettings } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AWAY,
  AWAY_WORKER,
  codeProject,
  COORDINATOR,
  ELSEWHERE,
  endTurn,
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
import { createCoordinatorEscalationJournal } from "./coordinatorEscalationJournal";

/**
 * The two journeys of docs/design/coordinator-threads.md from end to end, each
 * over one store that a restart closes and opens again.
 *
 * Real: the journal and its projections, the thread service that saves the
 * person's commands, the coordinator service, the proposals and the queue.
 *
 * Set by hand: whether a thread works, asks or is idle, and the end of its
 * turn, because no provider runs here. So are the Projects with their settings
 * and provider rules, the Projects a window shows and the three threads the
 * harness lists without a record. A new worker is recorded by the harness, and
 * a turn the host starts is only noted.
 */
const LATER = "2026-12-30T12:00:01.000Z";
const opened: DirectionHost[] = [];
afterEach(() => {
  for (const host of opened.splice(0)) host.close();
});
const host = (...input: Parameters<typeof directionHost>) => {
  const h = directionHost(...input);
  opened.push(h);
  h.base.clock = Date.parse(LATER);
  return h;
};
const coordinatorOf = (h: DirectionHost) => h.reload();
const roster = (h: DirectionHost) =>
  h.coordinator().contextFor(COORDINATOR, { holdsScope: true }) ?? "";
const change = (h: DirectionHost, id: string, fields: Record<string, unknown>) =>
  h.base.threads.set(id, { ...threadOf(h, id), ...fields } as never);

const ask = (h: DirectionHost, title: string, fields: Record<string, unknown>, asks: boolean) => {
  h.base.settings = {
    coordinatorStarting: asks ? "propose-for-approval" : "start-without-asking",
  } as CheckoutSettings;
  return h.coordinator().start({
    callerThreadId: COORDINATOR,
    windowId,
    fields: { operation: "start", title, prompt: "Do it.", ...fields },
    profileAllowsStart: true,
    scopeOrigin: {},
  });
};
const propose = async (h: DirectionHost, title: string, fields: Record<string, unknown>) => {
  const answer = await ask(h, title, fields, true);
  expect(answer.isError).toBeFalsy();
  return (answer.result as { proposalId: string }).proposalId;
};
const decide = (h: DirectionHost, kind: string, proposalId: string) => {
  const entry = [HOME, AWAY]
    .flatMap((projectId) => h.planner().readView(windowId, projectId).proposals)
    .find(({ proposal }) => String(proposal.id) === proposalId);
  if (entry === undefined) throw new Error("No such proposal.");
  return h
    .planner()
    .resolveProposal(windowId, { kind, proposalId, expectedVersion: entry.proposalVersion });
};
const made = (h: DirectionHost) =>
  h.base.executed.flatMap(({ command }) =>
    command.kind === THREAD_COMMAND.checkout.createManaged ? [String(command.projectId)] : [],
  );
const places = (projectIds: ReadonlyArray<string>) => ({
  kind: "scope",
  places: { projectIds, folders: [] },
});
const kinds = (effects: ReadonlyArray<{ readonly kind: string }>) =>
  effects.map(({ kind }) => kind).sort();

describe("one coordinator across Projects, from its creation to its stop", () => {
  it("adds, waits, runs in parallel, loses a Project, gets it back and stops", async () => {
    const h = host(null);

    // An ordinary thread becomes a coordinator and is the same thread after it.
    await h.person({ kind: THREAD_COMMAND.checkout.setCoordinator, coordinator: false });
    const before = coordinatorOf(h);
    await h.person({ kind: THREAD_COMMAND.checkout.setCoordinator, coordinator: true });
    const promoted = coordinatorOf(h);
    expect(promoted).toMatchObject({ id: before.id, title: before.title, coordinator: true });
    expect(promoted.checkoutId).toBe(before.checkoutId);

    // With one Project it starts nothing in another.
    expect(await ask(h, "Too early", { projectId: AWAY }, false)).toMatchObject({ isError: true });

    // A Project that refuses its model stays out, and saving is all or nothing.
    h.base.refusedModels.add(`${ELSEWHERE} ${PROVIDER}:model-a`);
    await expect(h.saveScope([AWAY, ELSEWHERE])).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    expect(coordinatorOf(h).coordinatorScope).toBeUndefined();
    await h.saveScope([AWAY]);
    const entry = coordinatorOf(h).coordinatorScope?.projects[0]?.entryId;

    // One start waits for a worker at home, and another runs beside it.
    h.base.states.set(HOME_WORKER, "working");
    h.base.states.set(AWAY_WORKER, "working");
    await h.coordinator().sweep();
    const waiting = await propose(h, "Write the page", { projectId: AWAY, after: [HOME_WORKER] });
    expect((await decide(h, "queue-planner-work-proposal", waiting)).status).toBe("queued");
    expect(await ask(h, "Check the links", { projectId: AWAY }, false)).toMatchObject({
      isError: false,
    });
    expect(made(h)).toEqual([AWAY]);
    h.restart();
    await h.coordinator().sweep();
    expect(made(h)).toEqual([AWAY]);

    // Taking the Project out lists what it reaches. Cancel is not saving.
    const { effects } = await h.preview(places([]));
    expect(kinds(effects)).toEqual(["approval-held", "worker-goes-on", "worker-goes-on"]);
    expect(coordinatorOf(h).coordinatorScope?.projects).toHaveLength(1);
    expect(h.planner().assignmentProposal(waiting)?.status).toBe("queued");

    await h.saveScope([]);
    h.restart();
    expect(await ask(h, "One more", { projectId: AWAY }, false)).toMatchObject({ isError: true });
    // The running work there goes on, can still be steered and still reports.
    expect(threadOf(h, AWAY_WORKER).lifecycle).toBe("active");
    expect(h.coordinator().coordinatorReach(COORDINATOR, AWAY_WORKER)).toBe("directs");
    await h.coordinator().sweep();
    h.base.hostTurns.length = 0;
    endTurn(h.base, AWAY_WORKER);
    await h.coordinator().sweep();
    expect(h.base.hostTurns.map(({ threadId }) => threadId)).toEqual([COORDINATOR]);
    expect(roster(h)).toContain(`- ${AWAY_WORKER}@${AWAY} became idle`);

    // The home worker finishes: the held start still waits for the person.
    change(h, HOME_WORKER, { completedAt: NOW });
    await h.coordinator().sweep();
    expect(made(h)).toEqual([AWAY]);

    // The same coordinator gets the Project back as a new entry, and only a
    // fresh decision starts what was held.
    await h.saveScope([AWAY]);
    expect(coordinatorOf(h).id).toBe(before.id);
    expect(coordinatorOf(h).coordinatorScope?.projects[0]?.entryId).not.toBe(entry);
    h.restart();
    await h.coordinator().sweep();
    expect(made(h)).toEqual([AWAY]);
    expect((await decide(h, "resume-planner-work-proposal", waiting)).status).toBe("updated");
    expect((await decide(h, "queue-planner-work-proposal", waiting)).status).toBe("queued");
    await h.coordinator().sweep();
    await h.coordinator().sweep();
    expect(made(h)).toEqual([AWAY, AWAY]);
    const finished = h.planner().assignmentProposal(waiting);
    if (finished?.status !== "confirmed") throw new Error("The worker was not made.");
    const second = String(finished.createdThreadId);
    expect(threadOf(h, second)).toMatchObject({
      projectId: AWAY,
      coordinatorThreadId: COORDINATOR,
    });

    h.base.states.set(second, "working");
    await h.coordinator().sweep();

    // Stop coordinating with that one still running.
    await h.person({
      kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen,
      doneWhen: { items: [{ kind: "thread-done", threadId: AWAY_WORKER }] },
    });
    const stop = await h.preview({ kind: "stop" });
    expect(kinds(stop.effects)).toContain("done-when-cleared");
    h.base.hostTurns.length = 0;
    await h.person({
      kind: THREAD_COMMAND.checkout.setCoordinator,
      coordinator: false,
      previewDigest: stop.digest,
    });
    h.restart();
    await h.coordinator().sweep();
    const stopped = coordinatorOf(h);
    expect(stopped.lifecycle).toBe("active");
    for (const field of ["coordinator", "coordinatorScope", "coordinatorDoneWhen"] as const) {
      expect(stopped[field]).toBeUndefined();
    }
    // Who started each worker is history. It wakes nobody any more.
    for (const id of [HOME_WORKER, AWAY_WORKER, second]) {
      expect(threadOf(h, id).coordinatorThreadId).toBe(COORDINATOR);
    }
    expect(h.base.states.get(second)).toBe("working");
    endTurn(h.base, second);
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
    // The conversation is an ordinary thread the person can go on with.
    await h.person({ kind: THREAD_COMMAND.checkout.setMessageWake, wake: false });
    expect(coordinatorOf(h).version).toBe(stopped.version + 1);
  });

  it("hides work in a Project that closes and assumes nothing of how it went", async () => {
    const h = host(null);
    await h.saveScope([AWAY]);
    h.base.states.set(AWAY_WORKER, "working");
    await h.coordinator().sweep();
    const pending = await propose(h, "Write the page", { projectId: AWAY });
    const seen = () =>
      h
        .coordinator()
        .workspaceGraphSnapshot(COORDINATOR, {
          canViewProject: (projectId) => String(projectId) === HOME || h.shown.has(AWAY),
        })
        ?.nodes.find(({ assignmentId }) => assignmentId === AWAY_WORKER);
    expect(seen()?.restricted).toBeUndefined();

    // The person keeps agents of other Projects out while the proposal is on
    // screen. The coordinator loses the worker, and this window still shows it.
    h.base.projects.set(AWAY, codeProject(AWAY, { crossProjectThreadReads: "disabled" }));
    expect(h.coordinator().coordinatorReach(COORDINATOR, AWAY_WORKER)).toBe("closed");
    expect(roster(h)).not.toContain(AWAY_WORKER);
    expect(seen()?.restricted).toBeUndefined();
    // Then the window stops showing that Project.
    h.shown.delete(AWAY);
    expect(seen()).toMatchObject({ restricted: true, title: "Restricted assignment" });
    const proposal = h.planner().assignmentProposal(pending);
    expect(proposal?.status).toBe("pending");
    h.restart();
    endTurn(h.base, AWAY_WORKER);
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
    expect(roster(h)).not.toContain(AWAY_WORKER);
    // Nothing was sent to a home worker or another Project in its place.
    expect(made(h)).toEqual([]);
    expect(threadOf(h, AWAY_WORKER)).toMatchObject({
      projectId: AWAY,
      coordinatorThreadId: COORDINATOR,
    });
    expect(threadOf(h, AWAY_WORKER).completedAt).toBeUndefined();
  });
});

describe("threads a person puts under a coordinator, from the review to Undo", () => {
  it("directs a running thread and one that asks, hands back the second and keeps the first", async () => {
    const sent = vi.fn(async () => ({ status: "sent" }) as const);
    const h = host(null, { sendEscalationMessage: sent as never });
    h.addStore((store) => ({
      escalations: createCoordinatorEscalationJournal({ ...store, clock: () => LATER }),
    }));
    h.base.states.set(FIRST, "working");
    h.base.states.set(SECOND, "waiting-for-person");
    vi.spyOn(h.threadService, "threadActivity").mockImplementation((id) => {
      const state = h.base.states.get(String(id));
      return { executing: state === "working", awaitingInput: state === "waiting-for-person" };
    });
    const own = [threadOf(h, FIRST), threadOf(h, SECOND)];

    // The drop opens this review. It grants nothing.
    const review = await h.person({
      kind: THREAD_COMMAND.checkout.previewDirection,
      threadIds: [FIRST, SECOND, AWAY_WORKER],
    });
    expect(review).toMatchObject({
      wake: "available",
      threads: [
        { status: "eligible", threadId: FIRST, state: "working" },
        { status: "eligible", threadId: SECOND, state: "waiting-for-person" },
        { status: "refused", threadId: AWAY_WORKER },
      ],
    });
    expect([directionOf(h, FIRST), directionOf(h, SECOND)]).toEqual([undefined, undefined]);
    expect(roster(h)).not.toContain(FIRST);

    await direct(h, [FIRST, SECOND], true);
    const kept = directionOf(h, FIRST);
    expect(roster(h)).toContain(`- ${FIRST}@${HOME}: working; the person put it under you`);
    expect(roster(h)).toContain(`- ${SECOND}@${HOME}: `);
    expect(h.base.hostTurns).toEqual([]);

    // Another coordinator cannot take either of them over.
    const rival = "20000000-0000-4000-8000-000000000013";
    h.addThread(rival, { coordinator: true, messageWake: true });
    await expect(
      on(h, rival, {
        kind: THREAD_COMMAND.checkout.directThreads,
        threads: [{ threadId: FIRST, expectedVersion: threadOf(h, FIRST).version }],
        wake: false,
      }),
    ).rejects.toMatchObject({ failure: { category: "stale" } });

    // The second asks its coordinator, and is taken back before the answer.
    const turn = `turn-${randomUUID()}`;
    h.base.turnOrigins.set(turn, {});
    h.base.turnStarts.set(turn, { at: LATER, byPerson: true });
    h.base.turns.set(SECOND, { id: turn, failed: false });
    h.base.turns.set(COORDINATOR, { id: "busy", failed: false, running: true, sequence: 0 });
    const asked = await h.coordinator().escalate({
      callerThreadId: SECOND,
      fields: { operation: "escalate", kind: "scope-change", summary: "May I?" },
      scopeOrigin: {},
    });
    expect(asked).toMatchObject({ isError: false, result: { asked: "coordinator" } });
    await handBack(h, SECOND);
    expect(h.base.ports.escalations?.openFor(SECOND)).toMatchObject([{ asks: "person" }]);
    expect(h.base.states.get(SECOND)).toBe("waiting-for-person");

    h.restart();
    expect(directionOf(h, FIRST)).toEqual(kept);
    expect(directionOf(h, SECOND)).toBeUndefined();
    expect(h.coordinator().isWorkerOfCoordinator(FIRST)).toBe(true);
    expect(h.coordinator().isWorkerOfCoordinator(SECOND)).toBe(false);
    expect(h.coordinator().isWorkerOfCoordinator(HOME_WORKER)).toBe(true);
    expect(h.coordinator().coordinatorReach(COORDINATOR, AWAY_WORKER)).not.toBe("directs");

    // Undo asks again. The switch went off meanwhile, so the wake stays off.
    await h.person({ kind: THREAD_COMMAND.checkout.setMessageWake, wake: false });
    await expect(direct(h, [SECOND], true)).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    await direct(h, [SECOND]);
    const again = directionOf(h, SECOND);
    expect(again).toMatchObject({ coordinatorThreadId: COORDINATOR });
    expect(again).not.toHaveProperty("wake");

    // Stopping releases both. Nothing else about either thread ever changed.
    await h.person({ kind: THREAD_COMMAND.checkout.setCoordinator, coordinator: false });
    h.restart();
    for (const thread of own) {
      const { version: _v, updatedAt: _u, ...now } = threadOf(h, String(thread.id));
      const { version: _was, updatedAt: _at, ...was } = thread;
      expect(now).toEqual(was);
    }
    expect(h.base.states.get(FIRST)).toBe("working");
    expect(threadOf(h, HOME_WORKER).coordinatorThreadId).toBe(COORDINATOR);
  });

  it("refuses the Undo of a Hand back once the thread or the coordinator changed", async () => {
    const h = host(null);
    await direct(h, [FIRST, SECOND]);
    await handBack(h, FIRST);
    const { version } = threadOf(h, FIRST);
    await on(h, FIRST, { kind: THREAD_COMMAND.checkout.rename, title: "Renamed" });
    const undo = (expectedVersion: number) =>
      h.person({
        kind: THREAD_COMMAND.checkout.directThreads,
        threads: [{ threadId: FIRST, expectedVersion }],
        wake: false,
      });
    await expect(undo(version)).rejects.toMatchObject({ failure: { category: "stale" } });
    await h.person({ kind: THREAD_COMMAND.checkout.changeLifecycle, lifecycle: "archived" });
    await expect(undo(threadOf(h, FIRST).version)).rejects.toBeDefined();
    expect([directionOf(h, FIRST), directionOf(h, SECOND)]).toEqual([undefined, undefined]);
  });
});
