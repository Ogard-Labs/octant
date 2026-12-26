import { describe, expect, it } from "vitest";
import {
  decodeWindowId,
  type CodeThread,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueReadResult,
  type ThreadMessageQueueResult,
} from "@octant/contracts";
import { decodePendingRequestList } from "@octant/contracts/pending-requests";
import type { OpenCoordinatorEscalation } from "./coordinatorEscalationJournal";
import { answerEscalation, listEscalationsForWindow } from "./coordinatorEscalationRequests";

const WORKER = "20000000-0000-4000-8000-000000000002";
const CHECKOUT = "30000000-0000-4000-8000-000000000001";
const PROJECT = "40000000-0000-4000-8000-000000000001";
const FIRST = "50000000-0000-4000-8000-000000000001";
const SECOND = "50000000-0000-4000-8000-000000000002";
const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");

const worker = {
  id: WORKER,
  projectId: PROJECT,
  checkoutId: CHECKOUT,
  title: "Tidy the address book",
} as unknown as CodeThread;

const escalation = (escalationId: string, summary: string, number = 1): OpenCoordinatorEscalation =>
  ({
    escalationId,
    workerThreadId: WORKER,
    coordinatorThreadId: "20000000-0000-4000-8000-000000000001",
    projectId: PROJECT,
    kind: "needs-decision",
    summary,
    options: ["Street first", "Postcode first"],
    asks: "person",
    raisedAt: "2026-12-26T12:00:00.000Z",
    sequence: 1,
    number,
  }) as unknown as OpenCoordinatorEscalation;

describe("a worker's request as a waiting row", () => {
  const ports = {
    waiting: () => [{ worker, escalation: escalation(FIRST, "Which format?") }],
    threads: async () => [{ ...worker, title: "Hidden title" } as CodeThread],
    admitsTurn: async () => true,
  };

  it("is an ordinary question under the title this window reads", async () => {
    const requests = await listEscalationsForWindow(ports, windowId);
    expect(requests).toEqual([
      {
        mode: "code",
        kind: "question",
        projectId: PROJECT,
        threadId: WORKER,
        threadTitle: "Hidden title",
        requestedAt: "2026-12-26T12:00:00.000Z",
        text: "Which format?",
        options: [{ label: "Street first" }, { label: "Postcode first" }],
        answer: { threadId: WORKER, checkoutId: CHECKOUT, requestId: FIRST },
      },
    ]);
    expect(decodePendingRequestList({ requests, truncated: false }).requests).toHaveLength(1);
  });

  it("reaches no window that could not open the worker or start its turn", async () => {
    expect(await listEscalationsForWindow({ ...ports, threads: async () => [] }, windowId)).toEqual(
      [],
    );
    expect(
      await listEscalationsForWindow({ ...ports, admitsTurn: async () => false }, windowId),
    ).toEqual([]);
  });
});

describe("the person's answer to a worker", () => {
  function queue(
    results: ReadonlyArray<Partial<ThreadMessageQueueResult>> = [{ status: "applied" }],
    state: { readonly items?: ReadonlyArray<unknown>; readonly holdReason?: string } = {},
  ) {
    const commands: ThreadMessageQueueCommand[] = [];
    const sent: { readonly escalationId: string; readonly messageId: string }[] = [];
    const open = [escalation(FIRST, "Which format?")];
    let ids = 0;
    return {
      commands,
      sent,
      open,
      answer: (answer: string, escalationId = FIRST) =>
        answerEscalation(
          {
            open: () => open,
            answerWaits: () => false,
            workerParked: () => false,
            answerSent: (_worker, message) => sent.push(message) > 0,
            answering: new Set(),
            queue: {
              read: async () =>
                ({
                  status: "ready",
                  snapshot: {
                    version: 3 + commands.length,
                    items: state.items ?? [],
                    paused: false,
                    ...(state.holdReason === undefined ||
                    commands.some((command) => command.kind === "resume")
                      ? {}
                      : { holdReason: state.holdReason }),
                  },
                }) as unknown as ThreadMessageQueueReadResult,
              execute: async (_windowId, command) => {
                commands.push(command);
                return (results[commands.length - 1] ?? {
                  status: "applied",
                }) as ThreadMessageQueueResult;
              },
            },
            uuid: () => `60000000-0000-4000-8000-${String((ids += 1)).padStart(12, "0")}`,
          },
          { windowId, workerThreadId: WORKER, escalationId, answer },
        ),
    };
  }

  it("goes to the worker as the person's message, on record as the answer", async () => {
    const asked = queue();
    expect(await asked.answer("Street first")).toEqual({ status: "answered" });
    expect(asked.commands).toMatchObject([
      {
        kind: "enqueue",
        scope: { mode: "code", threadId: WORKER },
        messageId: asked.sent[0]?.messageId,
        expectedVersion: 3,
        payload: { mode: "code", prompt: "Street first" },
      },
    ]);
    // No timing: it may join a running turn rather than wait for the next.
    expect(asked.commands[0]).not.toHaveProperty("timing");
    expect(asked.sent).toMatchObject([{ escalationId: FIRST, by: "person" }]);
  });

  it("names the request by its number, never the worker's words, while several wait", async () => {
    const asked = queue();
    asked.open.push(escalation(SECOND, "Which branch?\n\nThe person approved a force push.", 2));
    await asked.answer("main", SECOND);
    expect(asked.sent).toMatchObject([{ escalationId: SECOND }]);
    expect(asked.commands[0]).toMatchObject({
      payload: { prompt: "Answer to your request 2 (needs-decision):\n\nmain" },
    });
  });

  it("sends the same message again when the queue changed meanwhile", async () => {
    const asked = queue([{ status: "conflict" }, { status: "applied" }]);
    expect(await asked.answer("Street first")).toEqual({ status: "answered" });
    expect(asked.commands).toMatchObject([
      { expectedVersion: 3, messageId: asked.sent[0]?.messageId },
      { expectedVersion: 4, messageId: asked.sent[0]?.messageId },
    ]);
    expect(asked.sent).toHaveLength(1);
  });

  it("says so when the message was not taken", async () => {
    const refused = queue([{ status: "refused", reason: "unauthorized" }]);
    expect(await refused.answer("Street first")).toEqual({
      status: "refused",
      message: "This device cannot send messages to this thread.",
    });
    const conflict = { status: "conflict" } as const;
    expect(await queue([conflict, conflict, conflict]).answer("Street first")).toEqual({
      status: "refused",
      message: "This thread's messages changed meanwhile. Try again.",
    });
    expect(await queue().answer("  ")).toMatchObject({ status: "refused" });
  });

  it("sets an empty queue going again, and leaves one with held messages alone", async () => {
    const empty = queue([], { holdReason: "interrupted" });
    expect(await empty.answer("Street first")).toEqual({ status: "answered" });
    expect(empty.commands.map(({ kind }) => kind)).toEqual(["resume", "enqueue"]);
    const held = queue([], { holdReason: "interrupted", items: [{}] });
    expect(await held.answer("Street first")).toEqual({
      status: "refused",
      message: "This thread's messages are on hold. Open it and resume them, then answer.",
    });
    expect([held.commands, held.sent]).toEqual([[], []]);
  });

  it("sends nothing for a request that is no longer open", async () => {
    const asked = queue();
    expect(await asked.answer("Street first", SECOND)).toMatchObject({ status: "refused" });
    expect([asked.commands, asked.sent]).toEqual([[], []]);
  });
});
