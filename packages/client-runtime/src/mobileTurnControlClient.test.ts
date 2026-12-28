import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { describe, expect, it } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  editMobileQueuedMessage,
  loadMobileMessageQueue,
  moveMobileQueuedMessage,
  pauseMobileMessageQueue,
  queueMobileMessage,
  removeMobileQueuedMessage,
  resumeMobileMessageQueue,
  sendMobileQueuedMessageNow,
  stopMobileCheckoutTurn,
  stopMobileFolderTurn,
} from "./mobileTurnControlClient";

const threadId = "60000000-0000-4000-8000-000000000001";
const turnId = "60000000-0000-4000-8000-000000000002";
const requestId = "60000000-0000-4000-8000-000000000003";
const checkoutId = "60000000-0000-4000-8000-000000000004";
const messageId = "60000000-0000-4000-8000-000000000005";
const scope = { mode: "code" as const, threadId };
const at = "2026-11-25T08:00:00.000Z";
const snapshot = (version: number, prompts: ReadonlyArray<string> = []) => ({
  scope,
  version,
  paused: false,
  items: prompts.map((prompt, index) => ({
    messageId: index === 0 ? messageId : `60000000-0000-4000-8000-0000000000${10 + index}`,
    status: "queued",
    revision: 0,
    createdAt: at,
    payload: { mode: "code", prompt },
  })),
});

type Sent = { readonly path: string; readonly body: Record<string, unknown> };
function host(answer: (sent: Sent) => Response) {
  const sent: Sent[] = [];
  const transport: MobileRemoteTransport = {
    hostId: "host",
    authenticatedFetch: async ({ path, body }) => {
      const entry = { path, body: body === undefined ? {} : JSON.parse(String(body)) } as Sent;
      sent.push(entry);
      return answer(entry);
    },
  };
  return { sent, transport };
}

describe("stopping a turn from the phone", () => {
  it("names the folder turn the person saw running", async () => {
    const { sent, transport } = host(() =>
      Response.json({ kind: "turn-cancelled", requestId, threadId, turnId, status: "cancelled" }),
    );
    expect(await stopMobileFolderTurn({ transport, threadId, turnId, requestId })).toEqual({
      status: "stopped",
    });
    expect(sent).toEqual([
      {
        path: "/api/work/turns/cancel",
        body: { kind: WIRE_THREAD_COMMAND.folder.cancelTurn, requestId, threadId, turnId },
      },
    ]);
  });

  it("names the checkout turn, so a late Stop cannot end the turn after it", async () => {
    const { sent, transport } = host((entry) =>
      Response.json({
        kind: "operation-accepted",
        operationId: entry.body.operationId,
        operation: "cancel-provider-turn",
      }),
    );
    await stopMobileCheckoutTurn({ transport, threadId, checkoutId, turnOperationId: turnId });
    expect(sent[0]?.body).toMatchObject({
      kind: "cancel-provider-turn",
      threadId,
      checkoutId,
      turnOperationId: turnId,
    });
  });

  it("does not call a stop that came too late a stop", async () => {
    const { transport } = host((entry) =>
      Response.json({
        kind: "provider-turn-state",
        operationId: entry.body.operationId,
        state: "failed",
        failure: { category: "failed", message: "That turn has already ended." },
      }),
    );
    expect(
      await stopMobileCheckoutTurn({ transport, threadId, checkoutId, turnOperationId: turnId }),
    ).toMatchObject({ status: "refused" });
  });

  it("gives the reason when the computer refuses", async () => {
    const { transport } = host(() =>
      Response.json({ message: "This device may not stop turns here." }, { status: 403 }),
    );
    expect(await stopMobileFolderTurn({ transport, threadId, turnId, requestId })).toEqual({
      status: "refused",
      message: "This device may not stop turns here.",
    });
  });
});

describe("sending a message through the thread's queue", () => {
  const ready = (version: number, prompts: ReadonlyArray<string> = []) =>
    Response.json({ status: "ready", snapshot: snapshot(version, prompts) });
  const isCommand = (sent: Sent) => sent.path.endsWith("/commands");
  const sendTo = (transport: MobileRemoteTransport) =>
    queueMobileMessage({ transport, scope, messageId, prompt: "And the docs" });

  it("queues on the version the computer is at, and returns what it holds", async () => {
    const { sent, transport } = host((entry) =>
      isCommand(entry)
        ? Response.json({
            status: "applied",
            requestId: entry.body.requestId,
            snapshot: snapshot(5, ["And the docs"]),
          })
        : ready(4),
    );
    expect((await sendTo(transport)).status).toBe("queued");
    expect(sent[1]).toMatchObject({
      path: "/api/thread-message-queue/commands",
      body: {
        kind: "enqueue",
        scope,
        messageId,
        expectedVersion: 4,
        payload: { mode: "code", prompt: "And the docs" },
      },
    });
  });

  it("queues once more on the computer's version when another client got there first", async () => {
    let commands = 0;
    const { sent, transport } = host((entry) => {
      if (!isCommand(entry)) return ready(4);
      commands += 1;
      return Response.json({
        status: commands === 1 ? "conflict" : "applied",
        requestId: entry.body.requestId,
        snapshot: snapshot(commands === 1 ? 7 : 8),
      });
    });
    expect((await sendTo(transport)).status).toBe("queued");
    expect(sent.filter(isCommand).map((entry) => entry.body.expectedVersion)).toEqual([4, 7]);
  });

  it("asks again with the same id when the answer is lost, and takes a repeat as sent", async () => {
    let commands = 0;
    const { sent, transport } = host((entry) => {
      if (!isCommand(entry)) return ready(4);
      commands += 1;
      if (commands === 1) throw new TypeError("Network request failed");
      // Accepted the first time, and already out of the queue.
      return Response.json({
        status: "duplicate",
        requestId: entry.body.requestId,
        snapshot: snapshot(6),
      });
    });
    expect((await sendTo(transport)).status).toBe("queued");
    expect(sent.filter(isCommand).map((entry) => entry.body.messageId)).toEqual([
      messageId,
      messageId,
    ]);
  });

  it("does not send a message the person took back while the queue was read", async () => {
    let wanted = true;
    const { sent, transport } = host((entry) => {
      wanted = false;
      return isCommand(entry) ? new Response("", { status: 500 }) : ready(4);
    });
    expect(
      await queueMobileMessage({
        transport,
        scope,
        messageId,
        prompt: "And the docs",
        stillWanted: () => wanted,
      }),
    ).toEqual({ status: "withdrawn" });
    expect(sent.filter(isCommand)).toEqual([]);
  });

  it("says nothing of a message while the computer cannot be reached", async () => {
    for (const answer of [
      () => {
        throw new TypeError("Network request failed");
      },
      () => new Response("", { status: 503 }),
    ])
      expect((await sendTo(host(answer).transport)).status).toBe("unreachable");
  });

  it("says why the computer refused, and refuses where it offers no queue", async () => {
    const refusing = host((entry) =>
      isCommand(entry)
        ? Response.json({
            status: "refused",
            requestId: entry.body.requestId,
            reason: "queue-full",
          })
        : ready(4),
    );
    expect(await sendTo(refusing.transport)).toEqual({
      status: "refused",
      reason: "queue-full",
      message: "The queue is full.",
    });
    expect((await sendTo(host(() => new Response("", { status: 403 })).transport)).status).toBe(
      "refused",
    );
  });

  it.each(["artifact-command", "invalid-payload"] as const)(
    "shows the computer's sentence when it refuses a bare artifact command as %s",
    async (reason) => {
      const message =
        "/deck opens this thread's slide deck, “Launch review”, in a window on this computer. Add words after /deck to ask for a new one.";
      const refusing = host((entry) =>
        isCommand(entry)
          ? Response.json({
              status: "refused",
              requestId: entry.body.requestId,
              reason,
              message,
            })
          : ready(4),
      );
      expect(
        await queueMobileMessage({
          transport: refusing.transport,
          scope,
          messageId,
          prompt: "/deck",
        }),
      ).toEqual({ status: "refused", reason, message });
      expect(
        await editMobileQueuedMessage({
          transport: refusing.transport,
          snapshot: snapshot(4, ["And the docs"]) as never,
          messageId,
          prompt: "/deck",
        }),
      ).toEqual({ status: "refused", reason, message });
    },
  );

  it("refuses an answer about another thread", async () => {
    const other = host(() =>
      Response.json({
        status: "ready",
        snapshot: { ...snapshot(1), scope: { mode: "code", threadId: turnId } },
      }),
    );
    await expect(loadMobileMessageQueue(other.transport, scope)).rejects.toThrow();
  });

  it("removes a message that still waits", async () => {
    const { sent, transport } = host((entry) =>
      Response.json({ status: "applied", requestId: entry.body.requestId, snapshot: snapshot(6) }),
    );
    const result = await removeMobileQueuedMessage({
      transport,
      snapshot: snapshot(5, ["x"]) as never,
      messageId,
    });
    expect(result).toMatchObject({ status: "queued", snapshot: { version: 6, items: [] } });
    expect(sent[0]?.body).toMatchObject({ kind: "remove", messageId, expectedVersion: 5 });
  });

  it("says the person typed a message, and sends it again without that to a computer that predates it", async () => {
    let commands = 0;
    const { sent, transport } = host((entry) => {
      if (!isCommand(entry)) return ready(4);
      commands += 1;
      return commands === 1
        ? new Response("{}", { status: 400 })
        : Response.json({
            status: "applied",
            requestId: entry.body.requestId,
            snapshot: snapshot(5, ["And the docs"]),
          });
    });
    const result = await queueMobileMessage({
      transport,
      scope,
      messageId,
      prompt: "And the docs",
      typedByPerson: true,
    });
    expect(result.status).toBe("queued");
    const posted = sent.filter(isCommand);
    expect(posted[0]?.body).toMatchObject({ payload: { typedByPerson: true } });
    expect(posted[1]?.body.payload).not.toHaveProperty("typedByPerson");
  });

  it("changes a waiting message's words, and moves one to the front to send it now", async () => {
    const { sent, transport } = host((entry) =>
      Response.json({ status: "applied", requestId: entry.body.requestId, snapshot: snapshot(6) }),
    );
    const held = snapshot(5, ["x"]) as never;
    await editMobileQueuedMessage({ transport, snapshot: held, messageId, prompt: " Docs too " });
    await sendMobileQueuedMessageNow({ transport, snapshot: held, messageId });
    expect(sent[0]?.body).toMatchObject({ kind: "edit", messageId, prompt: "Docs too" });
    expect(sent[1]?.body).toMatchObject({ kind: "send-now", messageId, expectedVersion: 5 });
  });

  it("carries the Side Chat replies in a message's words, and names none where it has none", async () => {
    const { sent, transport } = host((entry) =>
      isCommand(entry)
        ? Response.json({
            status: "applied",
            requestId: entry.body.requestId,
            snapshot: snapshot(5, ["And the docs"]),
          })
        : ready(4),
    );
    const reference = {
      sidecarThreadId: requestId,
      sourceThreadId: threadId,
      sourceMode: "code" as const,
      turnId,
      attemptId: checkoutId,
      answerDigest: "a".repeat(64),
    };
    await queueMobileMessage({
      transport,
      scope,
      messageId,
      prompt: "And the docs",
      sideChatReturns: [reference as never],
    });
    await sendTo(transport);
    const posted = sent.filter(isCommand);
    expect(posted[0]?.body).toMatchObject({ payload: { sideChatReturns: [reference] } });
    expect(posted[1]?.body.payload).not.toHaveProperty("sideChatReturns");
  });

  it("propagates fileMentionPaths on queued Work and Code messages and omits them on Chat", async () => {
    const { sent, transport } = host((entry) =>
      isCommand(entry)
        ? Response.json({
            status: "applied",
            requestId: entry.body.requestId,
            snapshot: snapshot(5, ["Check @src/app.ts"]),
          })
        : ready(4),
    );
    const result = await queueMobileMessage({
      transport,
      scope,
      messageId,
      prompt: "Check @src/app.ts",
      fileMentionPaths: ["src/app.ts"],
    });
    expect(result.status).toBe("queued");
    const command = sent.find(isCommand);
    expect(command?.body).toMatchObject({
      kind: "enqueue",
      payload: { mode: "code", fileMentionPaths: ["src/app.ts"] },
    });

    const chatSent: Array<{
      readonly method: string;
      readonly path: string;
      readonly body: Record<string, unknown>;
    }> = [];
    const chatTransport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ method, path, body }) => {
        const parsed =
          body === undefined ? {} : (JSON.parse(String(body)) as Record<string, unknown>);
        chatSent.push({ method, path, body: parsed });
        const chatScope = { mode: "chat", threadId };
        return method === "GET"
          ? Response.json({
              status: "ready",
              snapshot: { scope: chatScope, version: 1, paused: false, items: [] },
            })
          : Response.json({
              status: "applied",
              requestId: parsed.requestId,
              snapshot: { scope: chatScope, version: 2, paused: false, items: [] },
            });
      },
    };
    const chatResult = await queueMobileMessage({
      transport: chatTransport,
      scope: { mode: "chat", threadId },
      messageId,
      prompt: "Hello",
      fileMentionPaths: ["src/app.ts"],
    });
    expect(chatResult.status).toBe("queued");
    const folderlessThreadCommand = chatSent.find(
      (entry) => entry.path === "/api/thread-message-queue/commands",
    );
    expect(folderlessThreadCommand?.body.payload).not.toHaveProperty("fileMentionPaths");
  });
});

describe("choosing whether a message steers", () => {
  const applied = (entry: Sent, prompts: ReadonlyArray<string> = ["And the docs"]) =>
    Response.json({
      status: "applied",
      requestId: entry.body.requestId,
      snapshot: snapshot(5, prompts),
    });
  const isCommand = (sent: Sent) => sent.path.endsWith("/commands");
  const ready = () => Response.json({ status: "ready", snapshot: snapshot(4) });
  const message = { scope, messageId, prompt: "And the docs", typedByPerson: true };

  it("says so only for a message kept for the next turn", async () => {
    const { sent, transport } = host((entry) => (isCommand(entry) ? applied(entry) : ready()));
    await queueMobileMessage({ transport, ...message });
    await queueMobileMessage({ transport, ...message, timing: "next-turn" });
    const [steers, waits] = sent.filter(isCommand);
    expect(steers?.body).not.toHaveProperty("timing");
    expect(waits?.body).toMatchObject({ timing: "next-turn" });
  });

  it("still delivers one to a computer that does not know the choice, as typed", async () => {
    const { sent, transport } = host((entry) =>
      !isCommand(entry)
        ? ready()
        : "timing" in entry.body
          ? new Response("{}", { status: 400 })
          : applied(entry),
    );
    const result = await queueMobileMessage({ transport, ...message, timing: "next-turn" });
    expect(result.status).toBe("queued");
    const last = sent.filter(isCommand).at(-1);
    expect(last?.body).toMatchObject({ kind: "enqueue", payload: { typedByPerson: true } });
    expect(last?.body).not.toHaveProperty("timing");
  });
});

describe("managing the queue from the phone", () => {
  const second = "60000000-0000-4000-8000-000000000011";
  const held = snapshot(5, ["x", "y"]) as never;
  const answer = (entry: Sent, status: string, at: object) =>
    Response.json({ status, requestId: entry.body.requestId, snapshot: at });

  it("moves a message in the order the person saw, pauses and resumes", async () => {
    const { sent, transport } = host((entry) => answer(entry, "applied", snapshot(6)));
    await moveMobileQueuedMessage({ transport, snapshot: held, messageId: second, step: -1 });
    await pauseMobileMessageQueue({ transport, snapshot: held });
    await resumeMobileMessageQueue({ transport, snapshot: held });
    expect(sent.map(({ body }) => body)).toMatchObject([
      { kind: "reorder", messageIds: [second, messageId], expectedVersion: 5 },
      { kind: "pause", expectedVersion: 5 },
      { kind: "resume", expectedVersion: 5 },
    ]);
  });

  it("shows the queue as it is, and changes nothing, when what the person acted on has moved", async () => {
    const elsewhere = snapshot(8, ["x"]);
    const changed = { status: "changed", snapshot: { version: 8, items: [{ messageId }] } };
    const move = host((entry) => answer(entry, "conflict", elsewhere));
    expect(
      await moveMobileQueuedMessage({
        transport: move.transport,
        snapshot: held,
        messageId: second,
        step: -1,
      }),
    ).toMatchObject(changed);
    expect(move.sent).toHaveLength(1);

    const rewritten = {
      ...elsewhere,
      items: elsewhere.items.map((item) => ({ ...item, revision: 3 })),
    };
    for (const act of [
      (transport: MobileRemoteTransport) =>
        editMobileQueuedMessage({ transport, snapshot: held, messageId, prompt: "Mine" }),
      (transport: MobileRemoteTransport) => resumeMobileMessageQueue({ transport, snapshot: held }),
    ]) {
      const { sent, transport } = host((entry) => answer(entry, "conflict", rewritten));
      expect(await act(transport)).toMatchObject(changed);
      expect(sent).toHaveLength(1);
    }
  });

  it("makes the change again when only something else in the queue moved", async () => {
    const { sent, transport } = host((entry) =>
      entry.body.expectedVersion === 5
        ? answer(entry, "conflict", snapshot(8, ["x", "y", "z"]))
        : answer(entry, "applied", snapshot(9)),
    );
    const edited = await editMobileQueuedMessage({
      transport,
      snapshot: held,
      messageId,
      prompt: "Mine",
    });
    expect(edited.status).toBe("queued");
    expect(sent.map(({ body }) => body.expectedVersion)).toEqual([5, 8]);
  });

  it("says that an older computer needs an update, and passes on its reason for a refusal", async () => {
    const older = host(() => new Response("{}", { status: 400 }));
    expect(
      await pauseMobileMessageQueue({ transport: older.transport, snapshot: held }),
    ).toMatchObject({ status: "refused", message: expect.stringContaining("needs an update") });

    const refusing = host((entry) =>
      Response.json({
        status: "refused",
        requestId: entry.body.requestId,
        reason: "binding-changed",
      }),
    );
    expect(
      await resumeMobileMessageQueue({ transport: refusing.transport, snapshot: held }),
    ).toMatchObject({ status: "refused", reason: "binding-changed" });
  });
});
