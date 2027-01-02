import { randomUUID } from "node:crypto";
import { AGENT_MESSAGE_EVENT_NAMES } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AWAY,
  AWAY_SCOPE,
  COORDINATOR,
  endTurn,
  HOME,
  HOME_WORKER,
  mailboxOf,
  NOW,
  PROVIDER,
} from "./coordinatorAcrossProjects.test-support";
import {
  direct,
  directionHost,
  FIRST,
  handBack,
  on,
  SECOND,
  threadOf,
  type DirectionHost,
} from "./coordinatorDirection.test-support";
import { createCoordinatorEscalationJournal } from "./coordinatorEscalationJournal";
import { createCoordinatorWakeJournal } from "./coordinatorWakeJournal";

const EARLIER = "2026-12-30T11:00:00.000Z";
const LATER = "2026-12-30T12:00:01.000Z";
const opened: DirectionHost[] = [];
const boxes: Array<ReturnType<typeof mailboxOf>> = [];
afterEach(() => {
  for (const { close } of [...opened.splice(0), ...boxes.splice(0)]) close();
});
const host = (...input: Parameters<typeof directionHost>) => {
  const h = directionHost(...input);
  opened.push(h);
  h.base.clock = Date.parse(LATER);
  return h;
};
/** A turn the thread runs now. */
const begin = (h: DirectionHost, id: string, at: string, byPerson: boolean) => {
  const turn = `turn-of-${id.slice(-2)}-${at}`;
  h.base.turnOrigins.set(turn, {});
  h.base.turnStarts.set(turn, { at, byPerson });
  h.base.turns.set(id, { id: turn, failed: false });
  h.base.states.set(id, "working");
};
const finish = (h: DirectionHost, id: string) => h.base.states.set(id, "idle");
/** What a turn that starts now carries, once a provider has it. */
const roster = (h: DirectionHost) => {
  const context = h.coordinator().turnContext(COORDINATOR, { holdsScope: true });
  context?.delivered();
  return context?.text ?? "";
};

describe("what the coordinator is told of a thread put under it", () => {
  it("lists its work under way at once, and starts nothing", async () => {
    const h = host();
    begin(h, FIRST, EARLIER, true);
    await direct(h, [FIRST, SECOND]);
    await h.coordinator().sweep();
    const text = roster(h);
    expect(text).toContain(
      `- ${FIRST}@${HOME}: working; the person put it under you at ${NOW}, with its own work under way, and it does not wake you`,
    );
    expect(text).toContain(`- ${SECOND}@${HOME}: idle; the person put it under you`);
    expect(text).toMatch(new RegExp(`- ${HOME_WORKER}@${HOME}: idle \\(updated`));
    expect(text).not.toContain("First");
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
    expect(h.coordinator().workersOf(COORDINATOR)?.workers).toContain(FIRST);
  });

  it("stops telling of it once it is handed back, and says so once", async () => {
    const h = host();
    await direct(h, [FIRST, SECOND]);
    begin(h, FIRST, LATER, true);
    await h.coordinator().sweep();
    finish(h, FIRST);
    await h.coordinator().sweep();
    await handBack(h, FIRST);
    const text = roster(h);
    expect(text.split(`- ${FIRST}@${HOME} was taken back by the person`)).toHaveLength(2);
    expect(text).not.toContain(`${FIRST}@${HOME} became`);
    expect(text).not.toContain(`${FIRST}@${HOME}: `);
    expect(text).toContain(`${SECOND}@${HOME}: `);
    expect(roster(h)).not.toContain(FIRST);
  });

  describe("across a restart", () => {
    const withWakes = () => {
      const h = host();
      h.addStore((store) => ({
        wakes: createCoordinatorWakeJournal({ ...store, clock: () => LATER }),
      }));
      return h;
    };
    const taken = (id: string) => `- ${id}@${HOME} was taken back by the person`;
    const handBackAll = async (h: DirectionHost) => {
      await direct(h, [FIRST]);
      await handBack(h, FIRST);
    };
    const times = (text: string, line: string) => text.split(line).length - 1;
    /** The notes on record, so a second one is seen also where the text shows it once. */
    const notes = (h: DirectionHost) =>
      h.connection
        .prepare("SELECT COUNT(*) AS count FROM event_journal WHERE event_name = ?")
        .get("coordinator.worker-taken-back@1") as { readonly count: number };

    it("still says a thread was taken back, and says so once", async () => {
      const h = withWakes();
      await direct(h, [FIRST, SECOND]);
      await handBack(h, FIRST);
      expect(notes(h).count).toBe(1);
      h.restart();
      expect(times(roster(h), taken(FIRST))).toBe(1);
      expect(roster(h)).not.toContain(FIRST);
      await h.coordinator().sweep();
      await handBack(h, SECOND);
      expect(notes(h).count).toBe(2);
      h.restart();
      h.restart();
      const text = roster(h);
      expect(times(text, taken(SECOND))).toBe(1);
      expect(text).not.toContain(FIRST);
      h.restart();
      expect(roster(h)).not.toContain(SECOND);
    });

    it("hears each change once in this harness, as on a host", async () => {
      const h = withWakes();
      const heard = vi.spyOn(h.coordinator(), "onCommittedEvents");
      await handBackAll(h);
      const ids = heard.mock.calls.flatMap(([events]) => events.map(({ eventId }) => eventId));
      expect(ids).not.toEqual([]);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("says it again after a turn that never started, also across a restart", async () => {
      const h = withWakes();
      await direct(h, [FIRST]);
      await handBack(h, FIRST);
      const refused = () => h.coordinator().turnContext(COORDINATOR, { holdsScope: true })?.text;
      expect(refused()).toContain(taken(FIRST));
      expect(refused()).toContain(taken(FIRST));
      h.restart();
      expect(roster(h)).toContain(taken(FIRST));
      expect(roster(h)).not.toContain(FIRST);
      h.restart();
      expect(roster(h)).not.toContain(FIRST);
    });

    it("keeps a later handback when an earlier turn reaches its provider", async () => {
      const h = withWakes();
      await direct(h, [FIRST]);
      await handBack(h, FIRST);
      const earlier = h.coordinator().turnContext(COORDINATOR, { holdsScope: true });
      await direct(h, [FIRST]);
      await handBack(h, FIRST);
      earlier?.delivered();
      h.restart();
      expect(roster(h)).toContain(taken(FIRST));
    });

    it("says it of a thread handed back before the first sweep", async () => {
      const h = withWakes();
      await direct(h, [FIRST]);
      h.restart();
      h.coordinator().startSweeping(60_000);
      try {
        await handBack(h, FIRST);
        expect(roster(h)).toContain(taken(FIRST));
      } finally {
        h.coordinator().stop();
      }
    });

    it("does not say it of a thread the person put back under it since", async () => {
      const h = withWakes();
      await direct(h, [FIRST]);
      await handBack(h, FIRST);
      await direct(h, [FIRST]);
      expect(roster(h)).not.toContain(taken(FIRST));
      await handBack(h, FIRST);
      await direct(h, [FIRST]);
      h.restart();
      expect(roster(h)).not.toContain(taken(FIRST));
    });
  });

  it("tells the Project conversation who directs it", async () => {
    const conversation = "20000000-0000-4000-8000-000000000021";
    const h = host(null, {
      isProjectConversation: (thread) => String(thread.id) === conversation,
    });
    h.addThread(conversation, { coordinator: true });
    await direct(h, [FIRST]);
    const read = () => h.coordinator().contextFor(conversation) ?? "";
    expect(read()).toContain(`${FIRST}@${HOME}: idle, coordinator ${COORDINATOR}@${HOME}`);
    await handBack(h, FIRST);
    expect(read()).not.toContain(FIRST);
  });

  it("holds its model to the rule of every Project in the scope while it is directed", async () => {
    const h = host();
    await direct(h, [FIRST]);
    h.base.refusedModels.add(`${AWAY} ${PROVIDER}:model-a`);
    expect(h.coordinator().assignmentModelRefusal(FIRST)).toMatchObject({ projectId: AWAY });
    expect(h.coordinator().coordinatorReach(COORDINATOR, FIRST)).toBe("closed");
    await handBack(h, FIRST);
    expect(h.coordinator().assignmentModelRefusal(FIRST)).toBeUndefined();
    expect(h.coordinator().coordinatorReach(COORDINATOR, FIRST)).toBeUndefined();
  });
});

describe("what a thread put under a coordinator wakes it for", () => {
  /** A turn ends under a direction, and the sweeps on either side of it run. */
  const reports = async (
    wake: boolean,
    turn: { readonly at: string; readonly byPerson: boolean },
  ) => {
    const h = host();
    if (turn.at === EARLIER) begin(h, FIRST, turn.at, turn.byPerson);
    await direct(h, [FIRST], wake);
    if (turn.at !== EARLIER) begin(h, FIRST, turn.at, turn.byPerson);
    await h.coordinator().sweep();
    finish(h, FIRST);
    await h.coordinator().sweep();
    return h;
  };

  it("wakes it with the turn's own origin for a turn begun since, where the person chose that", async () => {
    const h = await reports(true, { at: LATER, byPerson: false });
    expect(h.base.hostTurns).toMatchObject([{ threadId: COORDINATOR, scopeOrigin: {} }]);
  });

  it("only tells it where the person did not", async () => {
    const h = await reports(false, { at: LATER, byPerson: true });
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
    expect(roster(h)).toContain(`- ${FIRST}@${HOME} became idle`);
  });

  it("wakes it without the origin for a turn the person began before", async () => {
    const h = await reports(true, { at: EARLIER, byPerson: true });
    expect(h.base.hostTurns).toHaveLength(1);
    expect(h.base.hostTurns[0]?.scopeOrigin).toBeUndefined();
  });

  it("only tells it of a turn someone else began before", async () => {
    const h = await reports(true, { at: EARLIER, byPerson: false });
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
    expect(roster(h)).toContain(`- ${FIRST}@${HOME} became idle`);
  });

  it("says nothing of what ended before", async () => {
    const h = host();
    begin(h, FIRST, EARLIER, true);
    await h.coordinator().sweep();
    finish(h, FIRST);
    await direct(h, [FIRST], true);
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
    expect(roster(h)).not.toContain(`${FIRST}@${HOME} became`);
  });

  it("says nothing of what ended between two directions", async () => {
    const h = host();
    await direct(h, [FIRST], true);
    begin(h, FIRST, LATER, true);
    await h.coordinator().sweep();
    await handBack(h, FIRST);
    finish(h, FIRST);
    await direct(h, [FIRST], true);
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
    expect(roster(h)).not.toContain(`${FIRST}@${HOME} became`);
  });

  it("owes no wake once the person takes the thread or the choice back", async () => {
    for (const change of [
      handBack,
      (h: DirectionHost, id: string) =>
        on(h, id, { kind: THREAD_COMMAND.checkout.setCoordinatorWake, wake: false }),
    ]) {
      const h = host();
      await direct(h, [FIRST], true);
      h.base.states.set(COORDINATOR, "working");
      begin(h, FIRST, LATER, true);
      await h.coordinator().sweep();
      finish(h, FIRST);
      await h.coordinator().sweep();
      await change(h, FIRST);
      h.base.states.set(COORDINATOR, "idle");
      await h.coordinator().sweep();
      expect(h.base.hostTurns).toEqual([]);
    }
  });

  it("keeps waking it for its own workers", async () => {
    const h = host();
    await direct(h, [FIRST]);
    h.base.states.set(HOME_WORKER, "working");
    await h.coordinator().sweep();
    endTurn(h.base, HOME_WORKER);
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toMatchObject([{ threadId: COORDINATOR, scopeOrigin: {} }]);
  });

  it.each([
    ["still holds", true, "dispatched"],
    ["ended", false, "superseded"],
  ] as const)("continues a wake after a restart only while it %s", async (_n, holds, kind) => {
    const h = host();
    await direct(h, [FIRST], true);
    if (!holds) await handBack(h, FIRST);
    h.restart();
    const wake = {
      wakeId: randomUUID(),
      threadId: COORDINATOR,
      cause: "notice",
      senderThreadId: FIRST,
      hop: 0,
      notice: { workerThreadId: FIRST, state: "idle", at: LATER },
      coordinatorScopeOrigin: {},
    } as never;
    expect(await h.coordinator().continueWakeAfterRestart(wake)).toMatchObject({ kind });
    expect(h.base.hostTurns).toHaveLength(holds ? 1 : 0);
  });

  it("drops a wake from an earlier direction after a restart", async () => {
    const h = host();
    await direct(h, [FIRST], true);
    h.restart();
    const wake = {
      wakeId: randomUUID(),
      threadId: COORDINATOR,
      cause: "notice",
      senderThreadId: FIRST,
      hop: 0,
      notice: { workerThreadId: FIRST, state: "idle", at: EARLIER },
    } as never;
    expect(await h.coordinator().continueWakeAfterRestart(wake)).toEqual({ kind: "superseded" });
  });
});

describe("a message between a coordinator and a thread put under it", () => {
  const message = (h: DirectionHost, from: string, to: string) => {
    h.coordinator().onCommittedEvents([
      {
        eventName: AGENT_MESSAGE_EVENT_NAMES.sent,
        aggregateType: "agent-message",
        payload: {
          kind: "message-sent",
          messageId: randomUUID(),
          correlationId: randomUUID(),
          senderThreadId: from,
          recipientThreadId: to,
          bodyReference: { contentReference: `sha256:${"a".repeat(64)}`, byteLength: 2 },
          coordinatorScopeOrigin: {},
          occurredAt: LATER,
        },
      },
    ] as never);
    // What the message owes is settled by a sweep, or by the answer before it.
    return h.coordinator().sweep();
  };

  it.each([
    [true, 1],
    [false, 0],
  ])("wakes the thread only where the person chose that: %s", async (wake, turns) => {
    const h = host();
    await direct(h, [FIRST], wake);
    await message(h, COORDINATOR, FIRST);
    expect(h.base.hostTurns).toHaveLength(turns);
    await handBack(h, FIRST);
    h.base.hostTurns.length = 0;
    await message(h, COORDINATOR, FIRST);
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
  });

  it("reaches the coordinator with the origin of a turn begun since, and none from before", async () => {
    for (const [at, byPerson, expected] of [
      [LATER, false, [{ scopeOrigin: {} }]],
      [EARLIER, true, [{ scopeOrigin: undefined }]],
      [EARLIER, false, []],
    ] as const) {
      const h = host();
      await direct(h, [FIRST], true);
      begin(h, FIRST, at, byPerson);
      await message(h, FIRST, COORDINATOR);
      expect(h.base.hostTurns.map(({ scopeOrigin }) => ({ scopeOrigin }))).toEqual(expected);
    }
  });

  /** Both threads with their own switch on, and a mailbox that wakes as on the host. */
  const bothSwitchesOn = async () => {
    const h = host();
    const box = mailboxOf(h);
    boxes.push(box);
    await on(h, FIRST, { kind: THREAD_COMMAND.checkout.setMessageWake, wake: true });
    expect([COORDINATOR, FIRST].map((id) => threadOf(h, id).messageWake)).toEqual([true, true]);
    const send = async (from: string, to: string) => {
      const [answer] = await box.mail.send({
        senderThreadId: from,
        recipients: [{ threadId: to }],
        body: "The parser is ready.",
        coordinatorScopeOrigin: {},
      } as never);
      expect(answer?.status).toBe("sent");
      await h.coordinator().sweep();
    };
    return { h, send, mail: box.mail };
  };
  const BOTH_WAYS = [
    ["the thread to the coordinator", FIRST, COORDINATOR],
    ["the coordinator to the thread", COORDINATOR, FIRST],
  ] as const;

  it.each(BOTH_WAYS)(
    "from %s waits for the next turn without the person's choice, whatever the switch there says",
    async (_n, from, to) => {
      const { h, send, mail } = await bothSwitchesOn();
      await direct(h, [FIRST]);
      begin(h, from, LATER, true);
      await send(from, to);
      expect(h.base.hostTurns).toEqual([]);
      expect(await mail.carryIntoTurn(to)).toMatchObject([
        { text: expect.stringContaining("The parser is ready.") },
      ]);
    },
  );

  it.each(BOTH_WAYS)("from %s wakes it with the person's choice", async (_n, from, to) => {
    const { h, send } = await bothSwitchesOn();
    await direct(h, [FIRST], true);
    begin(h, from, LATER, true);
    await send(from, to);
    expect(h.base.hostTurns).toMatchObject([{ threadId: to }]);
  });

  it.each(BOTH_WAYS)("from %s follows the switch there with no direction", async (_n, from, to) => {
    const { h, send } = await bothSwitchesOn();
    await send(from, to);
    expect(h.base.hostTurns).toMatchObject([{ threadId: to }]);
  });

  it("from another thread still follows the switch of one put under a coordinator", async () => {
    const { h, send } = await bothSwitchesOn();
    await direct(h, [FIRST]);
    await send(SECOND, FIRST);
    expect(h.base.hostTurns).toMatchObject([{ threadId: FIRST }]);
  });

  it.each(
    BOTH_WAYS.flatMap(([name, from, to]) => [
      [name, "drops", false, from, to] as const,
      [name, "continues", true, from, to] as const,
    ]),
  )("from %s: a restart %s its wake where the choice is %s", async (_n, _k, wake, from, to) => {
    const { h } = await bothSwitchesOn();
    await direct(h, [FIRST], wake);
    h.restart();
    const open = { wakeId: randomUUID(), threadId: to, cause: "message", senderThreadId: from };
    expect(
      await h.coordinator().continueWakeAfterRestart({ ...open, hop: 0 } as never),
    ).toMatchObject({ kind: wake ? "dispatched" : "superseded" });
    expect(h.base.hostTurns).toHaveLength(wake ? 1 : 0);
  });
});

describe("a request from a thread put under a coordinator", () => {
  const asking = async (wake: boolean, at = LATER, byPerson = true) => {
    const sent = vi.fn(async () => ({ status: "sent" }) as const);
    const h = host(AWAY_SCOPE, { sendEscalationMessage: sent as never });
    h.addStore((store) => ({
      escalations: createCoordinatorEscalationJournal({ ...store, clock: () => LATER }),
    }));
    const openFor = (id: string) => h.base.ports.escalations?.openFor(id);
    begin(h, FIRST, at, byPerson);
    await direct(h, [FIRST], wake);
    expect(h.coordinator().isWorkerOfCoordinator(FIRST)).toBe(true);
    const ask = () =>
      h.coordinator().escalate({
        callerThreadId: FIRST,
        fields: { operation: "escalate", kind: "scope-change", summary: "May I?" },
        scopeOrigin: {},
      });
    return { h, sent, openFor, ask };
  };

  it("wakes the coordinator where the person chose that", async () => {
    const { h, ask } = await asking(true);
    h.base.turns.set(COORDINATOR, { id: "running", failed: false, running: true, sequence: 9_999 });
    await ask();
    expect(h.base.hostTurns).toMatchObject([{ threadId: COORDINATOR, scopeOrigin: {} }]);
  });

  it("asks the person at once where they did not, and starts no turn", async () => {
    const { h, ask, sent, openFor } = await asking(false);
    expect(await ask()).toMatchObject({ isError: false, result: { asked: "person" } });
    expect(sent).toHaveBeenCalledOnce();
    expect(openFor(FIRST)).toMatchObject([{ asks: "person" }]);
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
    expect(h.coordinator().escalationsForPerson()).toHaveLength(1);
  });

  it("lends no origin from a turn begun before the direction", async () => {
    const { sent, ask } = await asking(true, EARLIER);
    await ask();
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ scopeOrigin: undefined }));
  });

  it("asks the person at once from a turn someone else began before", async () => {
    const { h, ask } = await asking(true, EARLIER, false);
    expect(await ask()).toMatchObject({ result: { asked: "person" } });
    await h.coordinator().sweep();
    expect(h.base.hostTurns).toEqual([]);
  });

  it("stays with its thread and asks the person once the thread is handed back", async () => {
    const { h, ask, openFor } = await asking(true);
    h.base.turns.set(COORDINATOR, { id: "running", failed: false, running: true, sequence: 0 });
    await ask();
    expect(openFor(FIRST)).toMatchObject([{ asks: "coordinator" }]);
    await handBack(h, FIRST);
    expect(openFor(FIRST)).toMatchObject([{ asks: "person" }]);
    expect(h.coordinator().isWorkerOfCoordinator(FIRST)).toBe(false);
    expect(await ask()).toMatchObject({ isError: true });
    h.restart();
    await h.coordinator().sweep();
    expect(openFor(FIRST)).toMatchObject([{ asks: "person" }]);
    expect(threadOf(h, FIRST).lifecycle).toBe("active");
  });

  it("asks the person once the person archives the coordinator it waited for", async () => {
    const { h, ask, openFor } = await asking(true);
    h.base.turns.set(COORDINATOR, { id: "running", failed: false, running: true, sequence: 0 });
    await ask();
    expect(openFor(FIRST)).toMatchObject([{ asks: "coordinator" }]);
    await h.person({ kind: THREAD_COMMAND.checkout.changeLifecycle, lifecycle: "archived" });
    await h.coordinator().sweep();
    expect(openFor(FIRST)).toMatchObject([{ asks: "person" }]);
  });
});
