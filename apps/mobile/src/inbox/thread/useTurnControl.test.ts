// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileRemoteTransport, WaitingApprovalsDeclined } from "@octant/client-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnansweredMessage } from "../threadDrafts";
import { declineThreadApprovalsForMessage } from "../../approvals/declineForMessage";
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
let live: boolean;
let declineApprovals:
  | ((reason: string | undefined) => Promise<WaitingApprovalsDeclined>)
  | undefined;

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
    live,
    ...(declineApprovals === undefined ? {} : { declineApprovals }),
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
  live = true;
  declineApprovals = undefined;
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
});

describe("a message sent now while approvals wait", () => {
  const checkoutId = "60000000-0000-4000-8000-000000000002";
  const approval = (approvalId: string, requestedAt: string, reason: boolean) => ({
    mode: "code",
    kind: "approval",
    projectId: "60000000-0000-4000-8000-000000000003",
    threadId,
    threadTitle: "Fix parser",
    requestedAt,
    text: "Run `bun test`?",
    approves: "tool-call",
    ...(reason ? { answers: { reason: true } } : {}),
    answer: { threadId, checkoutId, approvalId },
  });
  const plain = approval("60000000-0000-4000-8000-000000000011", "2026-12-07T10:00:00.000Z", false);
  const withReason = approval(
    "60000000-0000-4000-8000-000000000012",
    "2026-12-07T10:01:00.000Z",
    true,
  );

  /** A computer with these approvals waiting, recording every answer and queued message. */
  function computer(options: {
    readonly waiting: () => ReadonlyArray<unknown>;
    readonly answer?: (command: Record<string, unknown>) => Record<string, unknown>;
    readonly paused?: boolean;
  }) {
    const answers: Array<Record<string, unknown>> = [];
    const queued: Array<Record<string, unknown>> = [];
    const transport: MobileRemoteTransport = {
      hostId: "host",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "GET" && path.startsWith("/api/pending-requests"))
          return Response.json({ requests: options.waiting(), truncated: false });
        if (path === "/api/code/commands") {
          const command = JSON.parse(String(body)) as Record<string, unknown>;
          answers.push(command);
          return Response.json(
            options.answer?.(command) ?? {
              kind: "provider-turn-state",
              operationId: command.operationId,
              state: "running",
            },
          );
        }
        if (path === "/api/thread-message-queue/commands") {
          const command = JSON.parse(String(body)) as Record<string, unknown>;
          queued.push(command);
          return Response.json({
            status: "applied",
            requestId: command.requestId,
            snapshot: { ...snapshot, version: 2 },
          });
        }
        return Response.json({
          status: "ready",
          snapshot: { ...snapshot, paused: options.paused ?? false },
        });
      },
    };
    declineApprovals = (reason) =>
      declineThreadApprovalsForMessage({ transport, mode: "code", threadId, reason });
    return { transport, answers, queued };
  }
  const delivered = (command: Record<string, unknown>) => ({
    kind: "provider-turn-state",
    operationId: command.operationId,
    state: "running",
    ...(command.reason === undefined ? {} : { declineReason: "delivered" }),
  });

  it("declines every waiting approval when a message is sent now, with the message as the first one's reason", async () => {
    const host = computer({ waiting: () => [withReason, plain], answer: delivered });
    await render(host.transport);
    await act(async () => control.queueMessage(true));
    // Oldest first, each through its own Deny; the first that takes a reason gets the words.
    expect(host.answers).toEqual([
      expect.objectContaining({ approvalId: plain.answer.approvalId, decision: "denied" }),
      expect.objectContaining({
        approvalId: withReason.answer.approvalId,
        decision: "denied",
        reason: "And the docs",
      }),
    ]);
    expect(host.answers[0]).not.toHaveProperty("reason");
    expect(host.queued).toEqual([]);
    expect(prompts).toEqual([""]);
  });

  it("sends the message after the declines when its reason was not delivered, and not again when it was", async () => {
    for (const taken of [false, true]) {
      prompts = [];
      const host = computer({
        waiting: () => [withReason],
        ...(taken ? { answer: delivered } : {}),
      });
      await render(host.transport);
      await act(async () => control.queueMessage(true));
      expect(host.answers).toHaveLength(1);
      expect(host.queued).toHaveLength(taken ? 0 : 1);
      expect(prompts).toEqual([""]);
    }
  });

  it("declines nothing for a message kept for the next turn", async () => {
    // With no turn running the message waits for the next one, and no
    // approval waits on a turn.
    live = false;
    const host = computer({ waiting: () => [withReason] });
    await render(host.transport);
    await act(async () => control.queueMessage(true));
    expect(host.answers).toEqual([]);
  });

  it("declines nothing for a message that goes into a paused queue", async () => {
    // The paused queue keeps the message, so it is not sent now.
    const host = computer({ waiting: () => [withReason], paused: true });
    await render(host.transport);
    await act(async () => control.queueMessage(true));
    expect(host.answers).toEqual([]);
    expect(host.queued).toHaveLength(1);
  });

  it("takes back why a message was not sent once a second try delivers it", async () => {
    let refuses = true;
    const host = computer({
      waiting: () => [withReason],
      answer: (command) =>
        refuses
          ? {
              kind: "operation-failed",
              failure: { category: "stale", message: "The approval changed." },
            }
          : delivered(command),
    });
    await render(host.transport);
    await act(async () => control.queueMessage(true));
    expect(errors.at(-1)).toMatch(/was not sent/);
    refuses = false;
    await act(async () => control.queueMessage(true));
    expect(prompts).toEqual([""]);
    expect(errors.at(-1)).toBeUndefined();
  });

  it("keeps the message in the composer when a decline fails or a new approval arrives", async () => {
    const refused = computer({
      waiting: () => [plain],
      answer: () => ({
        kind: "operation-failed",
        failure: { category: "stale", message: "The approval changed." },
      }),
    });
    await render(refused.transport);
    await act(async () => control.queueMessage(true));
    expect(refused.queued).toEqual([]);
    expect(prompts).toEqual([]);
    expect(errors.at(-1)).toMatch(/could not be declined/);

    const arrived = approval(
      "60000000-0000-4000-8000-000000000013",
      "2026-12-07T10:02:00.000Z",
      false,
    );
    let waiting: ReadonlyArray<unknown> = [plain];
    const changed = computer({
      waiting: () => waiting,
      answer: (command) => {
        waiting = [arrived];
        return { kind: "provider-turn-state", operationId: command.operationId, state: "running" };
      },
    });
    await render(changed.transport);
    await act(async () => control.queueMessage(true));
    expect(changed.answers).toHaveLength(1);
    expect(changed.queued).toEqual([]);
    expect(prompts).toEqual([]);
  });
});
