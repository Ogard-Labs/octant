import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueSnapshot,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueItem,
  type ThreadMessageQueueSnapshot,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { isMovableQueueItem, isQueueHeld } from "@octant/client-runtime/thread-queue-rules";
import type { SampleClock } from "./sampleClock";

type SampleRequest = Parameters<MobileRemoteTransport["authenticatedFetch"]>[0];

/** How long the sample turn takes to accept a message, so the phone can be seen saying so. */
const STEER_MS = 2_500;

const answer = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

/**
 * The sample computer's message queue for one thread whose turn is running: two
 * messages wait, and one sent into the turn is on its way for a moment and then
 * shows inside that turn. It answers every queue command as a computer does, so
 * the phone's own controls work against it.
 */
export function createMockMessageQueue(input: {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly clock: SampleClock;
  /** The running turn took this message. */
  readonly onSteered: (message: { readonly messageId: string; readonly body: string }) => void;
  readonly later?: (run: () => void, ms: number) => void;
}): (request: SampleRequest) => Response | undefined {
  const later = input.later ?? ((run, ms) => void setTimeout(run, ms));
  let queue = decodeThreadMessageQueueSnapshot({
    scope: { mode: input.mode, threadId: input.threadId },
    version: 1,
    paused: false,
    items: [
      "Then add the visa dates to the checklist.",
      "Write a short summary I can send to the team.",
    ].map((prompt, index) => ({
      messageId: `88000000-0000-4000-8000-00000000000${String(index + 1)}`,
      status: "queued",
      revision: 1,
      createdAt: input.clock.ago(2 - index),
      payload: { mode: input.mode, prompt },
      waitsForNextTurn: true,
    })),
  });
  const hold = (change: Partial<ThreadMessageQueueSnapshot>) => {
    const { holdReason: _hold, ...rest } = queue;
    queue = decodeThreadMessageQueueSnapshot({
      ...rest,
      ...(change.paused === false || queue.holdReason === undefined
        ? {}
        : { holdReason: queue.holdReason }),
      ...change,
      version: queue.version + 1,
    });
  };
  const offer = (item: ThreadMessageQueueItem) => {
    later(() => {
      if (!queue.items.some(({ messageId }) => messageId === item.messageId)) return;
      hold({ items: queue.items.filter(({ messageId }) => messageId !== item.messageId) });
      input.onSteered({
        messageId: String(item.messageId),
        body: item.payload?.prompt ?? "",
      });
    }, STEER_MS);
  };
  /** Why the sample computer refuses a command, or nothing once it is done. */
  const act = (command: ThreadMessageQueueCommand): string | undefined => {
    const { items } = queue;
    const named = "messageId" in command ? String(command.messageId) : undefined;
    const item = items.find(({ messageId }) => String(messageId) === named);
    const plain = (prompt: string) => !prompt.trimStart().startsWith("/");
    switch (command.kind) {
      case "enqueue": {
        if (item !== undefined) return undefined;
        const steers =
          command.timing === undefined && !isQueueHeld(queue) && plain(command.payload.prompt);
        const added = {
          messageId: command.messageId,
          status: "queued",
          revision: queue.version,
          createdAt: input.clock.stamp(),
          payload: command.payload,
          ...(steers ? { steering: true } : {}),
          ...(command.timing === undefined ? {} : { waitsForNextTurn: true }),
        } as ThreadMessageQueueItem;
        hold({ items: [...items, added] });
        if (steers) offer(added);
        return undefined;
      }
      case "edit":
      case "remove":
      case "send-now": {
        if (item === undefined) return "not-found";
        if (!isMovableQueueItem(item)) return "not-editable";
        const others = items.filter((other) => other !== item);
        if (command.kind === "remove") hold({ items: others });
        else if (command.kind === "edit") {
          const { payload } = item;
          if (payload === undefined) return "content-unavailable";
          const edited = {
            ...item,
            revision: item.revision + 1,
            payload: { ...payload, prompt: command.prompt },
          } as ThreadMessageQueueItem;
          hold({ items: items.map((other) => (other === item ? edited : other)) });
        } else {
          if (isQueueHeld(queue)) return queue.holdReason ?? "paused";
          const { waitsForNextTurn: _waits, ...rest } = item;
          const steers = plain(item.payload?.prompt ?? "");
          const sent: ThreadMessageQueueItem = steers ? { ...rest, steering: true } : rest;
          hold({ items: [sent, ...others] });
          if (steers) offer(sent);
        }
        return undefined;
      }
      case "reorder": {
        const ordered = command.messageIds.flatMap((id) =>
          items.filter(({ messageId }) => messageId === id),
        );
        if (ordered.length !== items.length) return "invalid-order";
        hold({ items: ordered });
        return undefined;
      }
      case "pause":
        hold({ paused: true, holdReason: "paused" });
        return undefined;
      case "resume":
        hold({ paused: false });
        return undefined;
      case "dismiss-question":
        return "not-found";
    }
  };
  return (request) => {
    if (!request.path.startsWith("/api/thread-message-queue")) return undefined;
    if (request.method === "GET") {
      const asked = new URLSearchParams(request.query ?? "").get("threadId");
      return asked === input.threadId
        ? answer({ status: "ready", snapshot: queue })
        : answer({}, 404);
    }
    let command: ThreadMessageQueueCommand;
    try {
      command = decodeThreadMessageQueueCommand(JSON.parse(String(request.body ?? "{}")));
    } catch {
      return answer({}, 400);
    }
    if (String(command.scope.threadId) !== input.threadId) return answer({}, 404);
    const { requestId } = command;
    if (command.expectedVersion !== queue.version)
      return answer({ status: "conflict", requestId, snapshot: queue });
    const reason = act(command);
    return answer(
      reason === undefined
        ? { status: "applied", requestId, snapshot: queue }
        : { status: "refused", requestId, reason },
    );
  };
}
