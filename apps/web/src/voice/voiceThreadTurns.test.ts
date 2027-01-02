import {
  decodeThreadMessageQueueSnapshot,
  type ThreadMessageQueueSnapshot,
} from "@octant/contracts/thread-message-queue";
import { describe, expect, it } from "vitest";
import {
  checkoutVoiceTurns,
  folderlessVoiceTurns,
  folderVoiceTurns,
  type VoiceThreadTurns,
} from "./voiceThreadTurns";

const first = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
const operation = "20000000-0000-4000-8000-000000000001";
const answer = "All 42 tests passed.";
const digest = "a".repeat(64);

interface Turn {
  /** In Code the turn's operation, elsewhere the message it began with. */
  readonly id: string;
  readonly ends: "answered" | "failed" | "stopped" | "running" | "asks";
  readonly steered?: ReadonlyArray<string>;
}
type Queue = ThreadMessageQueueSnapshot["items"];

const steeredMessages = ({ steered = [] }: Turn) =>
  steered.map((messageId) => ({ messageId, body: "And this.", steeredAt: "" }));

const modes: Record<string, (turns: ReadonlyArray<Turn>, queue?: Queue) => VoiceThreadTurns> = {
  Chat: (turns, queue) =>
    folderlessVoiceTurns(
      {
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
                running: "streaming",
                asks: "waiting",
              }[turn.ends],
              responseRefs: turn.ends === "answered" ? [{ contentId: "answer", digest }] : [],
              ...(turn.ends === "asks" ? { pendingQuestion: {} } : {}),
            },
          ],
        })),
      } as never,
      queue,
    ),
  Work: (turns, queue) =>
    folderVoiceTurns(
      turns.map((turn) => ({
        requestId: turn.id,
        turnId: turn.id,
        steeredMessages: steeredMessages(turn),
        status: {
          answered: "completed",
          failed: "failed",
          stopped: "cancelled",
          running: "running",
          asks: "waiting",
        }[turn.ends],
        transcript: [{ role: "user", text: "Run the tests." }],
        ...(turn.ends === "answered" ? { response: answer } : {}),
      })) as never,
      queue,
    ),
  Code: (turns, queue) =>
    checkoutVoiceTurns(
      turns.flatMap((turn) => [
        { id: `${turn.id}:user`, role: "user", text: "Run the tests.", operationId: turn.id },
        {
          id: `${turn.id}:assistant`,
          role: "assistant",
          operationId: turn.id,
          steeredMessages: steeredMessages(turn),
          text: turn.ends === "answered" ? answer : "",
          status: {
            answered: "completed",
            failed: "failed",
            stopped: "interrupted",
            running: "incomplete",
            asks: "waiting",
          }[turn.ends],
        },
      ]) as never,
      queue,
    ),
};

function queued(item: { readonly status?: "accepted"; readonly operationId?: string } = {}): Queue {
  return decodeThreadMessageQueueSnapshot({
    scope: { mode: "code", threadId: "30000000-0000-4000-8000-000000000001" },
    version: 1,
    paused: false,
    items: [
      {
        messageId: second,
        status: "queued",
        revision: 0,
        createdAt: "2026-10-03T10:00:00.000Z",
        ...item,
      },
    ],
  }).items;
}

describe.each(Object.entries(modes))("what a call knows of a %s thread's turns", (mode, read) => {
  const typed: Turn = { id: first, ends: "answered" };

  it("tells the newest ended turn's answer, or that it gave none", () => {
    expect(read([]).latestEndedTurn).toBeUndefined();
    expect(read([typed]).latestEndedTurn).toEqual({ key: first, reply: answer });
    expect(read([typed, { id: second, ends: "failed" }]).latestEndedTurn).toEqual({
      key: second,
      failed: true,
    });
    expect(read([typed, { id: second, ends: "stopped" }]).latestEndedTurn).toEqual({
      key: second,
      failed: false,
    });
    // One that runs, or asks something, has not ended.
    expect(read([typed, { id: second, ends: "running" }]).latestEndedTurn?.key).toBe(first);
    expect(read([typed, { id: second, ends: "asks" }]).latestEndedTurn?.key).toBe(first);
  });

  it("counts a queued message as waiting until the turn that took it has ended", () => {
    const own = mode === "Code" ? operation : second;
    const taken = queued({
      status: "accepted",
      ...(mode === "Code" ? { operationId: operation } : {}),
    });
    expect(read([typed], queued()).waitingMessageIds).toEqual([second]);
    // The queue may be heard to go on before the thread shows that the turn before it ended.
    expect(read([typed], taken).waitingMessageIds).toEqual([second]);
    expect(read([typed, { id: own, ends: "running" }], taken).waitingMessageIds).toEqual([second]);
    expect(read([typed, { id: own, ends: "failed" }], taken).waitingMessageIds).toEqual([]);
    expect(read([typed]).waitingMessageIds).toEqual([]);
  });

  it("counts a message that joined a turn as taken by it, even while the queue still lists it", () => {
    const joined = { ...typed, steered: [second] };
    expect(read([joined], queued()).waitingMessageIds).toEqual([]);
    expect(read([{ ...joined, ends: "running" }], queued()).waitingMessageIds).toEqual([second]);
  });
});

it("knows a Code turn again once its reply is read back under another id", () => {
  const reply = { role: "assistant", text: answer, status: "completed", operationId: operation };
  const key = (id: string) => checkoutVoiceTurns([{ id, ...reply } as never], undefined);
  expect(key("shown-while-streaming")).toEqual(key(`${operation}:assistant`));
});

it("goes by the queue alone where an older host does not name the Code turn", () => {
  const conversation = [
    { id: "reply", role: "assistant", text: answer, status: "completed", operationId: operation },
  ] as never;
  const waiting = (queue: Queue) => checkoutVoiceTurns(conversation, queue).waitingMessageIds;
  expect(waiting(queued())).toEqual([second]);
  expect(waiting(queued({ status: "accepted" }))).toEqual([]);
});

it("takes a Chat reply that waits for nothing as the failure it is, and a missing answer as unread", () => {
  const attempt = { id: first, responseRefs: [{ contentId: "answer", digest }] };
  const ended = (outcome: string) =>
    folderlessVoiceTurns(
      { contents: [], turns: [{ attempts: [{ ...attempt, outcome }] }] } as never,
      undefined,
    ).latestEndedTurn;
  expect(ended("waiting")).toEqual({ key: first, failed: true });
  expect(ended("completed")).toBeUndefined();
});

it("reads a Work answer from the transcript where the turn kept none of its own", () => {
  const turn = { requestId: first, turnId: first, status: "completed" };
  const reply = (...transcript: ReadonlyArray<object>) =>
    folderVoiceTurns([{ ...turn, transcript } as never], undefined).latestEndedTurn;
  const asked = { role: "user", text: "Run the tests." };
  expect(reply(asked, { role: "assistant", text: answer })).toEqual({ key: first, reply: answer });
  // The person's own words are no answer.
  expect(reply(asked)).toEqual({ key: first });
});
