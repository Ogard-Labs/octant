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

const escalation = (escalationId: string, summary: string): OpenCoordinatorEscalation =>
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
  ) {
    const commands: ThreadMessageQueueCommand[] = [];
    const answered: string[] = [];
    const open = [escalation(FIRST, "Which format?")];
    return {
      commands,
      answered,
      open,
      answer: (answer: string, escalationId = FIRST) =>
        answerEscalation(
          {
            open: () => open,
            answered: (_worker, id) => answered.push(id),
            queue: {
              read: async () =>
                ({
                  status: "ready",
                  snapshot: { version: 3 + commands.length },
                }) as unknown as ThreadMessageQueueReadResult,
              execute: async (_windowId, command) => {
                commands.push(command);
                return results[commands.length - 1] as ThreadMessageQueueResult;
              },
            },
            uuid: () => "60000000-0000-4000-8000-000000000001",
          },
          { windowId, workerThreadId: WORKER, escalationId, answer },
        ),
    };
  }

  it("goes to the worker as the person's message, under the request's own id", async () => {
    const sent = queue();
    expect(await sent.answer("Street first")).toEqual({ status: "answered" });
    expect(sent.commands).toMatchObject([
      {
        kind: "enqueue",
        scope: { mode: "code", threadId: WORKER },
        messageId: FIRST,
        expectedVersion: 3,
        payload: { mode: "code", prompt: "Street first" },
      },
    ]);
    // No timing: it may join a running turn rather than wait for the next.
    expect(sent.commands[0]).not.toHaveProperty("timing");
    expect(sent.answered).toEqual([FIRST]);
  });

  it("names the request it answers while the worker waits on several", async () => {
    const sent = queue();
    sent.open.push(escalation(SECOND, "Which branch?"));
    await sent.answer("main", SECOND);
    expect(sent.commands[0]).toMatchObject({
      messageId: SECOND,
      payload: { prompt: "Regarding “Which branch?”\n\nmain" },
    });
  });

  it("tries again once when the queue changed meanwhile", async () => {
    const sent = queue([{ status: "conflict" }, { status: "applied" }]);
    expect(await sent.answer("Street first")).toEqual({ status: "answered" });
    expect(
      sent.commands.map((command) => "expectedVersion" in command && command.expectedVersion),
    ).toEqual([3, 4]);
  });

  it("keeps the request open when the message was not taken", async () => {
    const refused = queue([{ status: "refused", reason: "unauthorized" }]);
    expect(await refused.answer("Street first")).toEqual({
      status: "refused",
      message: "This device cannot send messages to this thread.",
    });
    const busy = queue([{ status: "conflict" }, { status: "conflict" }]);
    expect(await busy.answer("Street first")).toMatchObject({ status: "refused" });
    expect(await queue().answer("  ")).toMatchObject({ status: "refused" });
    expect([...refused.answered, ...busy.answered]).toEqual([]);
  });

  it("sends nothing for a request that is no longer open", async () => {
    const sent = queue();
    expect(await sent.answer("Street first", SECOND)).toMatchObject({ status: "refused" });
    expect(sent.commands).toEqual([]);
  });
});
