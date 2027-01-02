import { randomUUID } from "node:crypto";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import type { CheckoutSettings } from "@octant/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  loseCoordinatorScopeOrigin,
  readCoordinatorScopeOrigin,
} from "../checkout/codeProviderTurnRecordedState";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import {
  acrossProjectsWithPlanner,
  AWAY,
  COORDINATOR,
  endTurn,
  HOME_WORKER,
  NOW,
  PROVIDER,
  windowId,
} from "./coordinatorAcrossProjects.test-support";
import { SIBLING_THREADS_TOOL_NAME } from "@octant/contracts";
import { checkoutSiblingThreadSource } from "../siblingThreads/checkoutSiblingThreadSource";
import { createThreadsTools } from "../siblingThreads/siblingThreadTools";
import {
  COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE,
  createCoordinatorScopeOrigins,
} from "./coordinatorScopeOrigins";
import { createScopedSteering } from "./scopedSteering";

type Host = ReturnType<typeof acrossProjectsWithPlanner>;
const closing: Array<() => void> = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/**
 * A coordinator in one Project whose turns stand in the journal as the host
 * records them, with the host's own answer for words that join one.
 */
function onRecord(threadId: string, origin: CoordinatorScopeOrigin | null = {}) {
  let host: Host | undefined;
  const h = acrossProjectsWithPlanner(null, {
    scopeOriginOfTurn: (id) =>
      host === undefined ? undefined : readCoordinatorScopeOrigin(host.journal, id),
  });
  host = h;
  closing.push(h.close);
  h.base.settings = { coordinatorStarting: "start-without-asking" } as CheckoutSettings;
  const turnId = randomUUID();
  h.journal.append({
    aggregate: { aggregateType: "code-operation", aggregateId: turnId },
    expectedVersion: 0,
    events: [
      {
        eventId: randomUUID(),
        eventName: "thread.checkout.operation-event-recorded@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "local-user", actorId: randomUUID() },
        occurredAt: NOW,
        payload: {
          threadId,
          operationId: turnId,
          cursor: 1,
          occurredAt: NOW,
          event: {
            kind: "conversation-turn-started",
            providerInstanceId: PROVIDER,
            modelId: "model-a",
            sessionId: randomUUID(),
            prompt: { contentId: randomUUID(), digest: "a".repeat(64), byteLength: 11 },
            ...(origin === null ? {} : { coordinatorScopeOrigin: origin }),
          },
        },
      },
    ],
  } as never);
  const join = (words: CoordinatorScopeOrigin | undefined) =>
    createScopedSteering({
      runningTurn: () => ({ operationId: turnId }),
      originOfTurn: (id) => readCoordinatorScopeOrigin(h.journal, id),
      loseOrigin: (id) =>
        loseCoordinatorScopeOrigin(h.journal, createCoordinatorScopeOrigins(h), id),
      readThread: (id) => h.base.threads.get(id),
      originStands: (one) => one !== undefined,
    })(threadId, words);
  const present = () => readCoordinatorScopeOrigin(h.journal, turnId);
  const losses = () =>
    (
      h.connection
        .prepare(`SELECT count(*) AS n FROM event_journal WHERE aggregate_type = ?`)
        .get(COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE) as { readonly n: number }
    ).n;
  /** A start in the other Project, through the tool a turn with this origin has. */
  const startAway = async (scopeOrigin: () => CoordinatorScopeOrigin | undefined) =>
    createThreadsTools({
      mode: "code",
      windowId: ROUTINE_HOST_SCOPE_ID,
      service: { answer: async () => Promise.reject(new Error("unused")) },
      source: checkoutSiblingThreadSource(
        {
          threads: () => [...h.base.threads.values()],
          thread: (id: unknown) => h.base.threads.get(String(id)),
          runtimeWorks: () => [],
          turnAwaitsPerson: () => false,
          decisionPending: () => false,
        } as never,
        ROUTINE_HOST_SCOPE_ID,
      ),
      callerThreadId: COORDINATOR,
      toolConstraints: [],
      profileDisplayName: "the bound profile",
      coordinator: {
        levelOf: (id) => h.coordinator().levelOf(id),
        start: (input) => h.coordinator().start(input),
      },
      coordinatorScopeOrigin: scopeOrigin,
    }).execute({
      name: SIBLING_THREADS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "start",
        title: "Fix it",
        prompt: "Fix the build.",
        projectId: AWAY,
      }),
    });
  return { h, turnId, join, present, losses, startAway };
}

describe("a turn that took words with no standing origin before the scope grew", () => {
  it("may not use a Project the person adds later, and the next turn may", async () => {
    const { h, join, present, startAway } = onRecord(COORDINATOR);
    expect(present()).toEqual({});
    expect(join(undefined)).toBe(true);
    await h.saveScope([AWAY]);
    expect(present()).toBeUndefined();
    expect((await startAway(present)).isError).toBe(true);
    // The person's next turn.
    expect((await startAway(() => ({}))).isError).toBe(false);
  });

  it("uses it at once when only the person's words are in the turn", async () => {
    const { h, join, present, losses, startAway } = onRecord(COORDINATOR);
    expect(join({})).toBe(true);
    await h.saveScope([AWAY]);
    expect(present()).toEqual({});
    expect(losses()).toBe(0);
    expect((await startAway(present)).isError).toBe(false);
  });

  it("keeps its origin when the scope came first, and the words wait", async () => {
    const { h, join, present, losses } = onRecord(COORDINATOR);
    await h.saveScope([AWAY]);
    expect(join(undefined)).toBe(false);
    expect(present()).toEqual({});
    expect(losses()).toBe(0);
  });

  it("wakes the coordinator without the scope when the turn was a worker's", async () => {
    for (const [words, origin] of [
      [undefined, undefined],
      [{}, {}],
    ] as const) {
      const { h, turnId, join } = onRecord(HOME_WORKER);
      h.base.states.set(HOME_WORKER, "working");
      await h.coordinator().sweep();
      expect(join(words)).toBe(true);
      await h.saveScope([AWAY]);
      endTurn(h.base, HOME_WORKER);
      h.base.turns.set(HOME_WORKER, { id: turnId, failed: false } as never);
      await h.coordinator().sweep();
      expect(h.base.hostTurns).toHaveLength(1);
      expect(h.base.hostTurns[0]?.scopeOrigin).toEqual(origin);
    }
  });

  it("stays without it through a restart between the words and the scope", async () => {
    const { h, join, present, startAway } = onRecord(COORDINATOR);
    expect(join(undefined)).toBe(true);
    h.restart();
    await h.saveScope([AWAY]);
    expect(present()).toBeUndefined();
    expect((await startAway(present)).isError).toBe(true);
  });

  it("writes the loss once, and nothing for a turn that held no origin", () => {
    const held = onRecord(COORDINATOR);
    for (let words = 0; words < 3; words += 1) expect(held.join(undefined)).toBe(true);
    expect(held.losses()).toBe(1);
    const plain = onRecord(windowId, null);
    expect(plain.join(undefined)).toBe(true);
    expect(plain.losses()).toBe(0);
  });
});
