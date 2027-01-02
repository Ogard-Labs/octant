import {
  decodeThreadMessageQueueSnapshot,
  type ThreadMessageQueueSnapshot,
} from "@octant/contracts/thread-message-queue";
import type { VoiceCallThread } from "@octant/domain/voice-call-policy";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  checkoutVoiceThread,
  folderlessVoiceThread,
  folderVoiceThread,
  useVoiceCallThread,
} from "./voiceThreadTurns";

const first = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
const third = "10000000-0000-4000-8000-000000000003";
const operation = "20000000-0000-4000-8000-000000000001";
const answer = "All 42 tests passed.";
const digest = "a".repeat(64);

interface Turn {
  /** In Code the turn's operation, elsewhere also the message it began with. */
  readonly id: string;
  readonly is: "answered" | "failed" | "stopped" | "waiting" | "running";
  readonly steered?: ReadonlyArray<string>;
}
type Read = (
  turns: ReadonlyArray<Turn>,
  queue?: ThreadMessageQueueSnapshot,
  releasedStopId?: string,
) => VoiceCallThread;

const steeredMessages = ({ steered = [] }: Turn) =>
  steered.map((messageId) => ({ messageId, body: "And this.", steeredAt: "" }));

const modes: Record<"Chat" | "Work" | "Code", Read> = {
  Chat: (turns, queue, releasedStopId) =>
    folderlessVoiceThread(
      {
        thread: { releasedStopId },
        contents: [{ contentId: "answer", role: "assistant", body: answer, digest }],
        turns: turns.map((turn) => ({
          submissionId: turn.id,
          steeredMessages: steeredMessages(turn),
          attempts: [
            {
              id: turn.id,
              outcome: {
                answered: "completed",
                failed: "failed",
                stopped: "interrupted",
                waiting: "waiting",
                running: "streaming",
              }[turn.is],
              responseRefs: turn.is === "answered" ? [{ contentId: "answer", digest }] : [],
              ...(turn.is === "waiting" ? { usageLimit: {} } : {}),
            },
          ],
        })),
      } as never,
      queue,
    ),
  Work: (turns, queue, releasedStopId) =>
    folderVoiceThread(
      { providerHandoff: { releasedStopId } },
      turns.map((turn) => ({
        requestId: turn.id,
        turnId: turn.id,
        steeredMessages: steeredMessages(turn),
        status: {
          answered: "completed",
          failed: "failed",
          stopped: "cancelled",
          waiting: "waiting",
          running: "running",
        }[turn.is],
        transcript: [{ role: "user", text: "Run the tests." }],
        ...(turn.is === "answered" ? { response: answer } : {}),
      })) as never,
      queue,
    ),
  Code: (turns, queue, releasedStopId) =>
    checkoutVoiceThread(
      { providerHandoff: { releasedStopId } },
      turns.flatMap((turn) => [
        { id: `${turn.id}:user`, role: "user", text: "Run the tests.", operationId: turn.id },
        {
          id: `${turn.id}:assistant`,
          role: "assistant",
          operationId: turn.id,
          steeredMessages: steeredMessages(turn),
          text: turn.is === "answered" ? answer : "The turn's own notice.",
          status: {
            answered: "completed",
            failed: "failed",
            stopped: "interrupted",
            waiting: "waiting",
            running: "incomplete",
          }[turn.is],
        },
      ]) as never,
      queue,
    ),
};

function queueWith(held: {
  readonly items?: ReadonlyArray<string>;
  readonly taken?: ReadonlyArray<{ readonly messageId: string; readonly operationId?: string }>;
}): ThreadMessageQueueSnapshot {
  const { items = [], ...rest } = held;
  return decodeThreadMessageQueueSnapshot({
    scope: { mode: "code", threadId: "30000000-0000-4000-8000-000000000001" },
    version: 1,
    paused: false,
    items: items.map((messageId) => ({
      messageId,
      status: "queued",
      revision: 0,
      createdAt: "2026-10-03T10:00:00.000Z",
    })),
    ...rest,
  });
}

describe.each(Object.entries(modes))("what a call follows of a %s thread", (_mode, read) => {
  it("tells how each turn ended and which messages it took", () => {
    const turns: ReadonlyArray<Turn> = [
      { id: first, is: "answered", steered: [second] },
      { id: third, is: "failed" },
      { id: "stopped", is: "stopped" },
      { id: "running", is: "running" },
    ];
    expect(read(turns).turns).toEqual([
      { messageIds: [first, second], ended: { key: first, reply: answer } },
      { messageIds: [third], ended: { key: third, failed: true } },
      { messageIds: ["stopped"], ended: { key: "stopped" } },
      { messageIds: ["running"] },
    ]);
  });

  it("takes a turn that waits as over once the thread has gone on without it", () => {
    const waits: Turn = { id: first, is: "waiting" };
    const failed = { key: first, failed: true };
    expect(read([waits]).turns[0]?.ended).toBeUndefined();
    expect(read([waits, { id: second, is: "running" }]).turns[0]?.ended).toEqual(failed);
    // The thread has moved off the account whose usage limit stopped it.
    expect(read([waits], undefined, first).turns[0]?.ended).toEqual(failed);
    expect(read([waits], undefined, second).turns[0]?.ended).toBeUndefined();
  });

  it("awaits what the queue holds and what turns have taken from it, once it has been read", () => {
    const queue = queueWith({ items: [second], taken: [{ messageId: first }] });
    expect(read([]).awaitedMessageIds).toBeUndefined();
    expect(read([], queue).awaitedMessageIds).toEqual([second, first]);
    expect(read([], queueWith({})).awaitedMessageIds).toEqual([]);
  });
});

it("learns from the queue which of its messages began a Code turn", () => {
  const queue = queueWith({
    taken: [{ messageId: first, operationId: operation }, { messageId: second }],
  });
  const { turns } = modes.Code([{ id: operation, is: "running" }], queue);
  expect(turns).toEqual([{ messageIds: [operation, first] }]);
});

it("knows a Code turn again once its reply is read back under another id", () => {
  const reply = { role: "assistant", text: answer, status: "completed", operationId: operation };
  const turns = (id: string) =>
    checkoutVoiceThread(undefined, [{ id, ...reply } as never], undefined).turns;
  expect(turns("shown-while-streaming")).toEqual(turns(`${operation}:assistant`));
});

it("counts a Chat turn that is tried again as going on until that attempt ends", () => {
  const end = (...outcomes: ReadonlyArray<string>) => {
    const attempts = outcomes.map((outcome, index) => ({ id: index, outcome, responseRefs: [] }));
    const view = { thread: {}, contents: [], turns: [{ submissionId: first, attempts }] } as never;
    return folderlessVoiceThread(view, undefined).turns[0]?.ended;
  };
  expect(end()).toBeUndefined();
  expect(end("failed")).toEqual({ key: "0", failed: true });
  expect(end("failed", "streaming")).toBeUndefined();
  expect(end("failed", "interrupted")).toEqual({ key: "1" });
  // Recorded as waiting, but for nothing: it failed.
  expect(end("waiting")).toEqual({ key: "0", failed: true });
});

it("reads a Work answer from the transcript where the turn kept none of its own", () => {
  const turn = { requestId: first, turnId: first, status: "completed" };
  const reply = (...transcript: ReadonlyArray<object>) => {
    const { turns } = folderVoiceThread(undefined, [{ ...turn, transcript } as never], undefined);
    return turns[0]?.ended?.reply;
  };
  const asked = { role: "user", text: "Run the tests." };
  expect(reply(asked, { role: "assistant", text: answer })).toBe(answer);
  // The person's own words are no answer.
  expect(reply(asked)).toBeUndefined();
});

it("gives a call a new thread only once something has changed that the call goes by", () => {
  const typed: Turn = { id: first, is: "answered" };
  const read = (is: Turn["is"], queue?: ThreadMessageQueueSnapshot) =>
    modes.Code([typed, { id: second, is }], queue);
  const running = read("running");
  const { result, rerender } = renderHook(useVoiceCallThread, { initialProps: running });
  rerender(read("running"));
  expect(result.current).toBe(running);
  for (const changed of [
    read("running", queueWith({})),
    read("running", queueWith({ items: [third] })),
    read("answered", queueWith({ items: [third] })),
  ]) {
    rerender(changed);
    expect(result.current).toBe(changed);
  }
});
