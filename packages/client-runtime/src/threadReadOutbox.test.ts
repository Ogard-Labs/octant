import { describe, expect, it, vi } from "vitest";
import {
  createThreadReadOutbox,
  type ThreadReadSendOutcome,
  type ThreadReadSendRequest,
} from "./threadReadOutbox";

const THREAD = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function setup(outcome: () => ThreadReadSendOutcome = () => ({ kind: "recorded" })) {
  const sent: Array<ThreadReadSendRequest> = [];
  const timers: Array<{ run: () => void; cleared: boolean }> = [];
  let clock = 0;
  const outbox = createThreadReadOutbox({
    send: async (request) => {
      sent.push(request);
      return outcome();
    },
    setTimer: (run) => {
      const timer = { run, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      (handle as { cleared: boolean }).cleared = true;
    },
    now: () => clock,
  });
  const fire = async (): Promise<void> => {
    for (const timer of timers.splice(0)) if (!timer.cleared) timer.run();
    await outbox.flush();
  };
  return {
    outbox,
    sent,
    fire,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("thread read outbox", () => {
  it("sends the moves of one thread within the delay as one, at its furthest position", async () => {
    const { outbox, sent, fire } = setup();
    outbox.setShared(true);
    outbox.moved("code", THREAD, 4);
    outbox.moved("code", THREAD, 19);
    outbox.moved("code", THREAD, 11);
    outbox.moved("chat", OTHER, 3);
    expect(sent).toHaveLength(0);
    await fire();
    expect(sent).toEqual([
      {
        kind: "read-through",
        positions: [
          { mode: "code", threadId: THREAD, sequence: 19 },
          { mode: "chat", threadId: OTHER, sequence: 3 },
        ],
      },
    ]);
  });

  it("sends a mark unread at once and drops the move queued for that thread", async () => {
    const { outbox, sent } = setup();
    outbox.setShared(true);
    outbox.moved("code", THREAD, 19);
    outbox.markedUnread("code", THREAD);
    await outbox.flush();
    expect(sent[0]).toEqual({ kind: "mark-unread", mode: "code", threadId: THREAD });
    expect(sent.filter((request) => request.kind === "read-through")).toHaveLength(0);
  });

  it("holds a mark unread as pending until a read of the thread or ten seconds after it", async () => {
    const { outbox, advance } = setup();
    outbox.setShared(true);
    outbox.markedUnread("code", THREAD);
    await outbox.flush();
    expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(true);
    advance(9_000);
    expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(true);
    advance(2_000);
    expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(false);
    outbox.markedUnread("code", THREAD);
    outbox.moved("code", THREAD, 5);
    expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(false);
  });

  it("remembers a read for ten seconds so a thread just opened does not read unread from a stale list", async () => {
    const { outbox, advance } = setup();
    outbox.setShared(true);
    outbox.moved("code", THREAD, 5);
    expect(outbox.readSinceHostMark("code", THREAD)).toBe(true);
    advance(11_000);
    expect(outbox.readSinceHostMark("code", THREAD)).toBe(false);
    outbox.moved("code", THREAD, 6);
    outbox.markedUnread("code", THREAD);
    expect(outbox.readSinceHostMark("code", THREAD)).toBe(false);
  });

  it("says when a Mark unread stops standing in for the host, so a read on a phone meanwhile shows", async () => {
    vi.useFakeTimers();
    try {
      const outbox = createThreadReadOutbox({ send: async () => ({ kind: "recorded" }) });
      const ended = vi.fn();
      const stop = outbox.subscribe(ended);
      outbox.setShared(true);
      outbox.markedUnread("code", THREAD);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(ended).not.toHaveBeenCalled();
      expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(true);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(ended).toHaveBeenCalledTimes(1);
      expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(false);
      stop();
      outbox.moved("code", THREAD, 5);
      expect(vi.getTimerCount()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not bring a Mark unread back when the thread was read while the mark was being sent", async () => {
    let answer: (outcome: ThreadReadSendOutcome) => void = () => undefined;
    const outbox = createThreadReadOutbox({
      send: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    outbox.setShared(true);
    outbox.markedUnread("code", THREAD);
    await Promise.resolve();
    outbox.moved("code", THREAD, 5);
    answer({ kind: "recorded" });
    await Promise.resolve();
    await Promise.resolve();
    expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(false);
    outbox.setShared(false);
  });

  it("sends nothing to a host that has not shown read state", async () => {
    const { outbox, sent, fire } = setup();
    outbox.moved("code", THREAD, 19);
    outbox.markedUnread("code", OTHER);
    await fire();
    expect(sent).toHaveLength(0);
  });

  it("stops sending to an older host that answers 404 until its rows carry read state", async () => {
    let answer: ThreadReadSendOutcome = { kind: "unsupported" };
    const { outbox, sent, fire } = setup(() => answer);
    outbox.setShared(true);
    outbox.moved("code", THREAD, 19);
    await fire();
    expect(sent).toHaveLength(1);
    outbox.moved("code", THREAD, 30);
    await fire();
    expect(sent).toHaveLength(1);
    answer = { kind: "recorded" };
    outbox.setShared(true);
    outbox.moved("code", THREAD, 31);
    await fire();
    expect(sent).toHaveLength(2);
  });

  it("keeps a move for the next send when the host could not be reached", async () => {
    let answer: ThreadReadSendOutcome = { kind: "failed" };
    const { outbox, sent, fire } = setup(() => answer);
    outbox.setShared(true);
    outbox.moved("code", THREAD, 19);
    await fire();
    answer = { kind: "recorded" };
    await outbox.flush();
    expect(sent.at(-1)).toEqual(sent[0]);
    const delivered = sent.length;
    await outbox.flush();
    expect(sent).toHaveLength(delivered);
  });

  it("tries a Mark unread again after a failed send and keeps the thread unread meanwhile", async () => {
    let answer: ThreadReadSendOutcome = { kind: "failed" };
    const { outbox, sent, fire, advance } = setup(() => answer);
    outbox.setShared(true);
    outbox.markedUnread("code", THREAD);
    await outbox.flush();
    const failedSends = sent.length;
    advance(60_000);
    expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(true);
    answer = { kind: "recorded" };
    await fire();
    expect(sent).toHaveLength(failedSends + 1);
    expect(sent.at(-1)).toEqual({ kind: "mark-unread", mode: "code", threadId: THREAD });
    expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(true);
    advance(10_001);
    expect(outbox.pendingMarkedUnread("code", THREAD)).toBe(false);
  });

  it("does not send a failed read again after the person marked the thread unread while it was out", async () => {
    const sent: Array<ThreadReadSendRequest> = [];
    let failFirstRead: (outcome: ThreadReadSendOutcome) => void = () => undefined;
    const outbox = createThreadReadOutbox({
      send: (request) => {
        sent.push(request);
        if (sent.length === 1) {
          return new Promise((resolve) => {
            failFirstRead = resolve;
          });
        }
        return Promise.resolve({ kind: "recorded" });
      },
      setTimer: () => undefined,
      clearTimer: () => undefined,
    });
    outbox.setShared(true);
    outbox.moved("code", THREAD, 19);
    const firstRead = outbox.flush();
    while (sent.length === 0) await Promise.resolve();
    outbox.markedUnread("code", THREAD);
    failFirstRead({ kind: "failed" });
    await firstRead;
    await outbox.flush();

    expect(sent.at(-1)).toEqual({ kind: "mark-unread", mode: "code", threadId: THREAD });
    expect(sent.filter((request) => request.kind === "read-through")).toHaveLength(1);
  });

  it("splits more than two hundred positions into several requests", async () => {
    const { outbox, sent, fire } = setup();
    outbox.setShared(true);
    for (let index = 0; index < 250; index += 1) {
      outbox.moved("code", `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, index + 1);
    }
    await fire();
    expect(
      sent.map((request) => (request.kind === "read-through" ? request.positions.length : 0)),
    ).toEqual([200, 50]);
  });
});
