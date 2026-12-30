import {
  MAX_COORDINATOR_DIRECTION_THREADS,
  type AggregateVersion,
  type CoordinatorDirection,
} from "@octant/contracts";
import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { couldNot, type WindowNotice } from "../shell/windowNotice";
import { threadRestUndoStore } from "./threadRestUndoStore";

/**
 * Coordinate and Hand back with their Undo
 * (docs/design/coordinator-threads.md, Directing an existing thread). An Undo
 * is a new act: the host checks everything again before it stands.
 */
export type ThreadDirectionClient = Pick<
  CheckoutThreadController,
  "previewThreadDirection" | "directThreads" | "handBackThread"
>;

interface Act {
  readonly client: ThreadDirectionClient;
  /** The person's change, counted when they made it. */
  readonly sequence: number;
  readonly titleOf: (threadId: string) => string | undefined;
  readonly say: (notice: WindowNotice) => void;
}

const COORDINATE = "coordinate";
const HAND_BACK = "hand back";

const count = (threads: ReadonlyArray<unknown>): string =>
  threads.length === 1 ? "the thread" : `${String(threads.length)} threads`;

const named = (act: Act, threadId: string): string => act.titleOf(threadId) ?? "A thread";

/** Puts the reviewed threads under the coordinator. Returns why the host refused, if it did. */
export async function coordinateThreads(
  act: Act,
  input: {
    readonly coordinator: Pick<ThreadWithCheckout, "id" | "version">;
    readonly threads: ReadonlyArray<{
      readonly threadId: ThreadId;
      readonly expectedVersion: AggregateVersion;
    }>;
    readonly wake: boolean;
  },
): Promise<string | undefined> {
  const outcome = await act.client.directThreads(input.coordinator, input.threads, input.wake);
  if (outcome.status === "refused") return outcome.message;
  const directed = outcome.threads.flatMap((thread) =>
    thread.coordinatorDirection === undefined
      ? []
      : [{ id: thread.id, directionId: String(thread.coordinatorDirection.directionId) }],
  );
  threadRestUndoStore.offer({
    sequence: act.sequence,
    title: `${act.titleOf(String(input.coordinator.id)) ?? "The coordinator"} now directs ${count(directed)}`,
    detail: directed.map(({ id }) => named(act, String(id))).join(", "),
    undo: () => {
      void (async () => {
        const refused: Array<string> = [];
        for (const { id, directionId } of directed) {
          if (threadRestUndoStore.retired(act.sequence)) return;
          const answer = await act.client.handBackThread(id, directionId);
          if (answer.status === "refused")
            refused.push(`${named(act, String(id))}: ${answer.message}`);
        }
        if (refused.length > 0) act.say(couldNot(`undo ${COORDINATE}`, refused.join(" ")));
      })();
    },
  });
  return undefined;
}

interface HandedBack {
  readonly threadId: ThreadId;
  readonly direction: CoordinatorDirection;
  readonly version: AggregateVersion;
}

/** Hands each thread back by itself, and says once what was done and what was refused. */
export async function handThreadsBack(act: Act, threadIds: ReadonlyArray<ThreadId>): Promise<void> {
  const done: Array<HandedBack> = [];
  const refused: Array<string> = [];
  for (const threadId of threadIds) {
    if (threadRestUndoStore.retired(act.sequence)) return;
    const answer = await act.client.handBackThread(threadId);
    if (answer.status === "ok") {
      done.push({ threadId, direction: answer.direction, version: answer.version });
    } else refused.push(`${named(act, String(threadId))}: ${answer.message}`);
  }
  if (done.length === 0) {
    if (refused.length > 0) act.say(couldNot(`${HAND_BACK} ${count(refused)}`, refused.join(" ")));
    return;
  }
  threadRestUndoStore.offer({
    sequence: act.sequence,
    title: `Handed back ${count(done)}${
      refused.length === 0 ? "" : ` · ${String(refused.length)} refused`
    }`,
    detail:
      refused.length > 0
        ? refused.join(" ")
        : done.map(({ threadId }) => named(act, String(threadId))).join(", "),
    undo: () => void directAgain(act, done),
  });
}

/**
 * Undo of Hand back: each thread goes back under its coordinator from the
 * version the handback left. A thread that changed since stays as it is. Waking
 * returns only where the host still allows it.
 */
async function directAgain(act: Act, handedBack: ReadonlyArray<HandedBack>): Promise<void> {
  const refused: Array<string> = [];
  const asleep: Array<string> = [];
  // One request takes a limited number, and Hand back takes any.
  const groups = new Map<string, Array<HandedBack>>();
  const sizes = new Map<string, number>();
  for (const entry of handedBack) {
    const same = `${String(entry.direction.coordinatorThreadId)}:${String(entry.direction.wake === true)}`;
    const before = sizes.get(same) ?? 0;
    sizes.set(same, before + 1);
    const key = `${same}:${String(Math.floor(before / MAX_COORDINATOR_DIRECTION_THREADS))}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  for (const entries of groups.values()) {
    const [first] = entries;
    if (first === undefined || threadRestUndoStore.retired(act.sequence)) return;
    const { coordinatorThreadId: coordinatorId } = first.direction;
    const refuse = (entry: HandedBack, why: string) =>
      refused.push(`${named(act, String(entry.threadId))}: ${why}`);
    const preview = await act.client.previewThreadDirection(
      coordinatorId,
      entries.map(({ threadId }) => threadId),
    );
    if (preview.status === "refused") {
      for (const entry of entries) refuse(entry, preview.message);
      continue;
    }
    const standing = entries.filter((entry) => {
      const found = preview.threads.find(({ threadId }) => threadId === entry.threadId);
      const same = found?.status === "eligible" && found.version === entry.version;
      if (!same) refuse(entry, "It changed since, so it stays as it is.");
      return same;
    });
    if (standing.length === 0) continue;
    if (threadRestUndoStore.retired(act.sequence)) return;
    const wake = first.direction.wake === true && preview.wake === "available";
    const outcome = await act.client.directThreads(
      { id: coordinatorId, version: preview.version },
      standing.map(({ threadId, version }) => ({ threadId, expectedVersion: version })),
      wake,
    );
    if (outcome.status === "refused") {
      for (const entry of standing) refuse(entry, outcome.message);
    } else if (first.direction.wake === true && !wake) {
      asleep.push(...standing.map(({ threadId }) => named(act, String(threadId))));
    }
  }
  if (refused.length > 0) act.say(couldNot(`undo ${HAND_BACK}`, refused.join(" ")));
  else if (asleep.length > 0) {
    act.say({
      title: "Directed again, without waking",
      detail: `${asleep.join(", ")}: the coordinator no longer wakes when a message arrives, so neither side wakes the other.`,
      leavesWithPage: true,
    });
  }
}
