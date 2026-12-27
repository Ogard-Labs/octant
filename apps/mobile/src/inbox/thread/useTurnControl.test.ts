// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnansweredMessage } from "../threadDrafts";
import { createSelectedThreadGuard } from "./selectedThreadGuard";
import { useTurnControl, type TurnControl } from "./useTurnControl";

vi.mock("../../ui/haptics", () => ({ hapticFailure: () => {}, hapticSuccess: () => {} }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "60000000-0000-4000-8000-000000000001";
const scope = { mode: "code", threadId };
const snapshot = { scope, version: 1, paused: false, items: [] };

let root: Root;
let control: TurnControl;
let prompts: string[];
let errors: Array<string | undefined>;
let keeps: boolean;
let noted: UnansweredMessage | undefined;
let unanswered: Array<{ readonly id: string; readonly text: string }>;

function Harness(props: { readonly transport: MobileRemoteTransport }) {
  control = useTurnControl({
    transport: props.transport,
    target: { identity: "host:thread", hostId: "host", threadId, mode: "code" },
    guard,
    ui,
    typedScope: "thread:host:thread",
    gate: { allowProductMutations: true, message: "" },
    prompt: "And the docs",
    setPrompt: (next) => prompts.push(next),
    live: true,
    stopTurn: undefined,
    attachmentIds: [],
    onQueued: () => {},
    unanswered: noted,
    noteUnanswered: (message) => {
      noted = message;
    },
    onUnanswered: (message) => {
      unanswered.push(message);
      return keeps;
    },
    onStopped: () => {},
  });
  return null;
}
const guard = createSelectedThreadGuard();
const ui = { setBusy: () => {}, setError: (message: string | undefined) => errors.push(message) };

let last: MobileRemoteTransport;
async function render(transport: MobileRemoteTransport): Promise<void> {
  last = transport;
  guard.select("host:thread");
  await act(async () => root.render(createElement(Harness, { transport })));
}

beforeEach(() => {
  vi.useFakeTimers();
  prompts = [];
  errors = [];
  unanswered = [];
  keeps = true;
  noted = undefined;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("queueing behind a running turn", () => {
  it("queues the words once however often Send is pressed", async () => {
    const queued: string[] = [];
    const transport: MobileRemoteTransport = {
      hostId: "host",
      authenticatedFetch: async ({ path, body }) => {
        if (path !== "/api/thread-message-queue/commands")
          return Response.json({ status: "ready", snapshot });
        const command = JSON.parse(String(body)) as { requestId: string };
        queued.push(command.requestId);
        return Response.json({
          status: "applied",
          requestId: command.requestId,
          snapshot: { ...snapshot, version: 2 },
        });
      },
    };
    await render(transport);
    await act(async () => {
      await Promise.all([control.queueMessage(false), control.queueMessage(false)]);
    });
    expect(queued).toHaveLength(1);
    expect(prompts).toEqual([""]);
    expect(control.pending).toBe(false);
  });

  it("keeps the queue it read when a later read is lost", async () => {
    let lost = false;
    await render({
      hostId: "host",
      authenticatedFetch: async () => {
        if (lost) throw new TypeError("Network request failed");
        return Response.json({ status: "ready", snapshot });
      },
    });
    expect(control.queue?.version).toBe(1);
    lost = true;
    await act(async () => vi.advanceTimersByTimeAsync(9_000));
    expect(control.queue?.version).toBe(1);
  });

  it("tells a queue not read yet from one this phone may not use", async () => {
    const answer = Promise.withResolvers<Response>();
    let lost = true;
    const transport = (read: () => Promise<Response>): MobileRemoteTransport => ({
      hostId: "host",
      authenticatedFetch: read,
    });
    await render(
      transport(async () => {
        if (lost) throw new TypeError("Network request failed");
        return answer.promise;
      }),
    );
    // A lost read is no answer either.
    expect(control).toMatchObject({ queue: undefined, queueUnread: true });
    lost = false;
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(control).toMatchObject({ queue: undefined, queueUnread: true });
    await act(async () => answer.resolve(Response.json({ status: "ready", snapshot })));
    expect(control).toMatchObject({ queue: { version: 1 }, queueUnread: false });

    // Another connection asks again, and this one is told no.
    const refusal = Promise.withResolvers<Response>();
    await render(transport(() => refusal.promise));
    expect(control).toMatchObject({ queue: undefined, queueUnread: true });
    await act(async () => refusal.resolve(new Response("{}", { status: 403 })));
    expect(control).toMatchObject({ queue: undefined, queueUnread: false });
  });

  it("hands a message that got no answer on under its id, and does not offer it for a second send", async () => {
    const sent: string[] = [];
    await render({
      hostId: "host",
      authenticatedFetch: async ({ path, body }) => {
        if (path !== "/api/thread-message-queue/commands")
          return Response.json({ status: "ready", snapshot });
        sent.push((JSON.parse(String(body)) as { messageId: string }).messageId);
        throw new TypeError("Network request failed");
      },
    });
    await act(async () => control.queueMessage(false));
    expect(new Set(sent)).toEqual(new Set([unanswered[0]?.id]));
    expect(unanswered).toEqual([{ id: sent[0], text: "And the docs", typedByPerson: false }]);
    expect(prompts).toEqual([""]);
  });

  it("keeps the draft when the phone cannot hold the message, and sends it again as the same one", async () => {
    keeps = false;
    const sent: string[] = [];
    await render({
      hostId: "host",
      authenticatedFetch: async ({ path, body }) => {
        if (path !== "/api/thread-message-queue/commands")
          return Response.json({ status: "ready", snapshot });
        sent.push((JSON.parse(String(body)) as { messageId: string }).messageId);
        throw new TypeError("Network request failed");
      },
    });
    await act(async () => control.queueMessage(false));
    expect(prompts).toEqual([]);
    await act(async () => root.render(createElement(Harness, { transport: last })));
    await act(async () => control.queueMessage(false));
    expect(new Set(sent).size).toBe(1);
  });

  it("offers no queue where the computer refuses one", async () => {
    await render({
      hostId: "host",
      authenticatedFetch: async () => new Response("no", { status: 403 }),
    });
    expect(control.queue).toBeUndefined();
    await act(async () => control.queueMessage(false));
    expect(prompts).toEqual([]);
  });

  it("keeps the draft and says why when the computer takes no message", async () => {
    await render({
      hostId: "host",
      authenticatedFetch: async ({ path, body }) =>
        path === "/api/thread-message-queue/commands"
          ? Response.json({
              status: "refused",
              requestId: (JSON.parse(String(body)) as { requestId: string }).requestId,
              reason: "queue-full",
            })
          : Response.json({ status: "ready", snapshot }),
    });
    await act(async () => control.queueMessage(false));
    expect(prompts).toEqual([]);
    expect(errors.at(-1)).toBe("The queue is full.");
  });

  it("sends a queued Code message once by id without sending its text separately", async () => {
    const messageId = "60000000-0000-4000-8000-000000000005";
    const held = {
      ...snapshot,
      items: [
        {
          messageId,
          status: "queued",
          revision: 0,
          createdAt: "2026-12-07T10:00:00.000Z",
          payload: { mode: "code", prompt: "Keep the tests" },
        },
      ],
    };
    const commands: Array<unknown> = [];
    await render({
      hostId: "host",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "GET" && path === "/api/thread-message-queue")
          return Response.json({ status: "ready", snapshot: held });
        const command = JSON.parse(String(body)) as { requestId: string };
        commands.push(command);
        return Response.json({
          status: "applied",
          requestId: command.requestId,
          snapshot: { ...held, version: 2 },
        });
      },
    });
    await act(async () => {
      await Promise.all([control.sendQueuedNow(messageId), control.sendQueuedNow(messageId)]);
    });
    expect(commands).toEqual([
      { kind: "send-now", scope, requestId: expect.any(String), expectedVersion: 1, messageId },
    ]);
    expect(control.queue?.items).toEqual(held.items);
    expect(prompts).toEqual([]);
  });

  it("says what became of a sent message only once the queue has shown it", async () => {
    let held: Record<string, unknown> = snapshot;
    const commands: Array<Record<string, unknown>> = [];
    await render({
      hostId: "host",
      authenticatedFetch: async ({ method, body }) => {
        if (method === "GET") return Response.json({ status: "ready", snapshot: held });
        const command = JSON.parse(String(body)) as Record<string, unknown>;
        commands.push(command);
        const item = {
          messageId: command.messageId,
          status: "queued",
          revision: 1,
          createdAt: "2026-12-26T10:00:00.000Z",
          payload: command.payload,
        };
        // The answer comes before the running turn is asked.
        const answer = { ...snapshot, version: 2, items: [item] };
        held = {
          ...answer,
          items: [
            command.timing === undefined
              ? { ...item, steering: true }
              : { ...item, waitsForNextTurn: true },
          ],
        };
        return Response.json({
          status: "applied",
          requestId: command.requestId,
          snapshot: answer,
        });
      },
    });
    await act(async () => control.queueMessage(true));
    expect(control.settling).toBe(commands[0]?.messageId);
    expect(control.sentWords).toBeUndefined();
    await act(async () => vi.advanceTimersByTimeAsync(1_100));
    expect(control.settling).toBeUndefined();
    expect(control.sentWords).toBe("Sending into the running turn");

    held = { ...snapshot, version: 3 };
    await act(async () => vi.advanceTimersByTimeAsync(4_100));
    expect(control.sentWords).toBeUndefined();

    await act(async () => control.queueMessage(true, "next-turn"));
    expect(commands[1]).toMatchObject({ kind: "enqueue", timing: "next-turn" });
    await act(async () => vi.advanceTimersByTimeAsync(1_100));
    expect(control.sentWords).toBe("Waits for the next turn");
  });

  it("shows the queue as the computer has it when a move no longer fits, and says so", async () => {
    const item = (id: number) => ({
      messageId: `60000000-0000-4000-8000-00000000000${String(id)}`,
      status: "queued",
      revision: 1,
      createdAt: "2026-12-26T10:00:00.000Z",
      payload: { mode: "code", prompt: `Message ${String(id)}` },
    });
    const now = { ...snapshot, version: 9, items: [item(7)] };
    await render({
      hostId: "host",
      authenticatedFetch: async ({ method, body }) =>
        method === "GET"
          ? Response.json({
              status: "ready",
              snapshot: { ...snapshot, items: [item(6), item(7)] },
            })
          : Response.json({
              status: "conflict",
              requestId: (JSON.parse(String(body)) as { requestId: string }).requestId,
              snapshot: now,
            }),
    });
    await act(async () => control.moveQueued(item(7).messageId, -1));
    expect(errors.at(-1)).toContain("The queue changed.");
    expect(control.queue?.items).toHaveLength(1);
  });

  it("gives the reason in the queue's words when the computer will not resume it", async () => {
    await render({
      hostId: "host",
      authenticatedFetch: async ({ method, body }) =>
        method === "GET"
          ? Response.json({
              status: "ready",
              snapshot: { ...snapshot, paused: true, holdReason: "paused" },
            })
          : Response.json({
              status: "refused",
              requestId: (JSON.parse(String(body)) as { requestId: string }).requestId,
              reason: "binding-changed",
            }),
    });
    await act(async () => control.resumeQueue());
    expect(errors.at(-1)).toContain("Settings changed since these were written.");
  });
});
