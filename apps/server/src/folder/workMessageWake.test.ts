import {
  AGENT_MESSAGE_EVENT_NAMES,
  type EventEnvelope,
  type MessageSender,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { CoordinatorHostTurn } from "../coordinator/coordinatorCountStore";
import { WorkMessageWake, type FolderMessageWakeThread } from "./workMessageWake";

const A = "71000000-0000-4000-8000-0000000000a1";
const B = "71000000-0000-4000-8000-0000000000b2";

function sent(sender: string, recipient: string): EventEnvelope {
  return {
    eventName: AGENT_MESSAGE_EVENT_NAMES.sent,
    payload: {
      kind: "message-sent",
      messageId: "71000000-0000-4000-8000-0000000000c3",
      correlationId: "71000000-0000-4000-8000-0000000000d4",
      senderThreadId: sender,
      recipientThreadId: recipient,
      bodyReference: { contentReference: "a".repeat(64), byteLength: 4 },
      expiresAt: "2026-11-14T12:00:00.000Z",
      occurredAt: "2026-11-13T12:00:00.000Z",
    },
  } as unknown as EventEnvelope;
}

function harness() {
  const threads = new Map<string, FolderMessageWakeThread>();
  const busy = new Set<string>();
  const latestTurn = new Map<string, string>();
  const wakes: Array<{ readonly threadId: string; readonly at: number }> = [];
  const hostTurns = new Map<string, CoordinatorHostTurn>();
  const started: Array<{
    readonly threadId: string;
    readonly prompt: string;
    readonly sender: MessageSender;
  }> = [];
  let now = Date.parse("2026-11-13T12:00:00.000Z");
  let turn = 0;
  const wake = new WorkMessageWake({
    readThread: (threadId) => threads.get(threadId),
    turnActive: (threadId) => busy.has(threadId),
    latestTurnId: (threadId) => latestTurn.get(threadId),
    startHostTurn: async (threadId, prompt, sender) => {
      turn += 1;
      const turnId = `turn-${String(turn)}`;
      started.push({ threadId, prompt, sender });
      latestTurn.set(threadId, turnId);
      return { status: "started", turnId };
    },
    counts: {
      recordWake: (threadId, at) => wakes.push({ threadId, at }),
      wakesSince: (threadId, since) =>
        wakes.filter((entry) => entry.threadId === threadId && entry.at >= since).length,
      recordHostTurn: (threadId, hostTurn) => hostTurns.set(threadId, hostTurn),
      hostTurn: (threadId) => hostTurns.get(threadId),
    },
    now: () => now,
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    wake,
    threads,
    busy,
    latestTurn,
    started,
    settle,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const idle = (overrides: Partial<FolderMessageWakeThread> = {}): FolderMessageWakeThread => ({
  lifecycle: "active",
  messageWake: true,
  completed: false,
  ...overrides,
});

describe("a message waking a folder thread", () => {
  it("starts a turn on an idle folder thread whose Wake when a message arrives switch is on", async () => {
    const h = harness();
    h.threads.set(B, idle());
    h.wake.onCommittedEvents([sent(A, B)]);
    await h.settle();
    expect(h.started).toHaveLength(1);
    expect(h.started[0]?.threadId).toBe(B);
    // The host's own words; the message is in the turn's context as data.
    expect(h.started[0]?.prompt).toContain(`thread ${A} left you a message`);
    expect(h.started[0]?.sender).toEqual({ kind: "wake", threadId: A, textNotKept: true });
  });

  it("leaves the message for the next turn when the switch is off, a turn is active, or the thread is done or archived", async () => {
    const h = harness();
    h.threads.set(B, idle({ messageWake: false }));
    h.wake.onCommittedEvents([sent(A, B)]);
    h.threads.set(B, idle());
    h.busy.add(B);
    h.wake.onCommittedEvents([sent(A, B)]);
    h.busy.delete(B);
    h.threads.set(B, idle({ completed: true }));
    h.wake.onCommittedEvents([sent(A, B)]);
    h.threads.set(B, idle({ lifecycle: "archived" }));
    h.wake.onCommittedEvents([sent(A, B)]);
    // A thread this host's Work does not hold (a checkout thread) is not woken here.
    h.wake.onCommittedEvents([sent(A, "71000000-0000-4000-8000-0000000000e5")]);
    await h.settle();
    expect(h.started).toEqual([]);
  });

  it("includes the observed worker outcome in the Work wake prompt", async () => {
    const h = harness();
    h.threads.set(B, idle());
    await h.wake.wakeForWorkerNotice({
      coordinatorThreadId: B,
      workerThreadId: A,
      state: "done",
      latestTurnFailed: true,
      doneReason: "person",
    });
    expect(h.started[0]?.prompt).toContain(
      `worker thread ${A} became done (last turn failed, reason: person)`,
    );
  });

  it("says whether a worker notice woke the coordinator, so one held back can be tried again", async () => {
    const h = harness();
    const notice = { coordinatorThreadId: B, workerThreadId: A, state: "idle" } as const;
    h.threads.set(B, idle({ messageWake: false }));
    expect(await h.wake.wakeForWorkerNotice(notice)).toBe(false);
    h.threads.set(B, idle());
    h.busy.add(B);
    expect(await h.wake.wakeForWorkerNotice(notice)).toBe(false);
    h.busy.delete(B);
    expect(await h.wake.wakeForWorkerNotice(notice)).toBe(true);
    expect(h.started).toHaveLength(1);
  });

  it("names the worker a coordinator was woken for, and how many more changed", async () => {
    const h = harness();
    h.threads.set(B, idle());
    const notice = { coordinatorThreadId: B, workerThreadId: A, state: "idle" } as const;
    await h.wake.wakeForWorkerNotice({ ...notice, latestTurnFailed: true });
    await h.wake.wakeForWorkerNotice({ ...notice, linked: { computer: "MacBook" }, others: 2 });
    // Its id names no thread here, and without the computer nothing says where it is.
    await h.wake.wakeForWorkerNotice({ ...notice, linked: {} });
    expect(h.started.map(({ sender }) => sender)).toEqual([
      { kind: "wake", worker: { threadId: A, change: "failed" } },
      {
        kind: "wake",
        worker: { threadId: A, change: "finished", computer: "MacBook", others: 2 },
      },
      { kind: "wake" },
    ]);
  });

  it("counts linked worker notices in the coordinator's rounds even when their ids change", async () => {
    const h = harness();
    h.threads.set(B, idle());
    for (let round = 0; round < 11; round += 1) {
      await h.wake.wakeForWorkerNotice({
        coordinatorThreadId: B,
        workerThreadId: String(round),
        state: "idle",
        linked: {},
      });
    }
    expect(h.started).toHaveLength(10);
  });

  it("stops two folder threads waking each other after ten rounds, until a person runs a turn", async () => {
    const h = harness();
    h.threads.set(A, idle());
    h.threads.set(B, idle());
    // Each reply comes from the turn the previous message woke.
    for (let round = 0; round < 11; round += 1) {
      const [sender, recipient] = round % 2 === 0 ? [A, B] : [B, A];
      h.wake.onCommittedEvents([sent(sender, recipient)]);
      await h.settle();
    }
    expect(h.started).toHaveLength(10);
    // A turn a person started is hop zero again.
    h.latestTurn.set(A, "a-person-turn");
    h.wake.onCommittedEvents([sent(A, B)]);
    await h.settle();
    expect(h.started).toHaveLength(11);
  });

  it("wakes a folder thread at most thirty times in an hour", async () => {
    const h = harness();
    h.threads.set(B, idle());
    for (let index = 0; index < 32; index += 1) {
      h.wake.onCommittedEvents([sent(A, B)]);
      await h.settle();
    }
    expect(h.started).toHaveLength(30);
    h.advance(61 * 60_000);
    h.wake.onCommittedEvents([sent(A, B)]);
    await h.settle();
    expect(h.started).toHaveLength(31);
  });

  it("wakes a Work worker for its own coordinator by default, skips when coordinatorWakeOff is set, and skips Plan threads", async () => {
    const h = harness();
    // Worker with messageWake off still wakes for its own coordinator.
    h.threads.set(B, idle({ messageWake: false, coordinatorThreadId: A }));
    h.wake.onCommittedEvents([sent(A, B)]);
    await h.settle();
    expect(h.started).toHaveLength(1);
    expect(h.started[0]?.threadId).toBe(B);

    // Turning off Wake for coordinator prevents the wake.
    h.threads.set(
      B,
      idle({ messageWake: false, coordinatorThreadId: A, coordinatorWakeOff: true }),
    );
    h.wake.onCommittedEvents([sent(A, B)]);
    await h.settle();
    expect(h.started).toHaveLength(1);

    // A Plan thread is never woken by a message or a worker notice.
    h.threads.set(B, idle({ messageWake: true, access: "plan" }));
    h.wake.onCommittedEvents([sent(A, B)]);
    await h.wake.wakeForWorkerNotice({
      coordinatorThreadId: B,
      workerThreadId: A,
      state: "idle",
    });
    await h.settle();
    expect(h.started).toHaveLength(1);
  });
});
