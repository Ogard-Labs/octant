import {
  MAX_COORDINATOR_DIRECTION_THREADS,
  type AggregateVersion,
  type CoordinatorDirection,
} from "@octant/contracts";
import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CheckoutThreadController,
  ThreadsDirectedRefusal,
} from "../checkout/useCheckoutThreadController";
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
  /** The direction a thread read as having when the person pressed. */
  readonly directionOf?: (threadId: string) => string | undefined;
  readonly say: (notice: WindowNotice) => void;
}

const COORDINATE = "coordinate";
const HAND_BACK = "hand back";

const count = (threads: ReadonlyArray<unknown>): string =>
  threads.length === 1 ? "the thread" : `${String(threads.length)} threads`;

const named = (act: Act, threadId: string): string => act.titleOf(threadId) ?? "A thread";

interface Refused {
  readonly threadId: ThreadId;
  readonly why: string;
}

/** Each reason once, with the threads it was given for. */
function refusals(act: Act, refused: ReadonlyArray<Refused>): string {
  const byReason = new Map<string, Array<string>>();
  for (const { threadId, why } of refused) {
    byReason.set(why, [...(byReason.get(why) ?? []), named(act, String(threadId))]);
  }
  return [...byReason].map(([why, titles]) => `${titles.join(", ")}: ${why}`).join(" ");
}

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
): Promise<ThreadsDirectedRefusal | undefined> {
  const outcome = await act.client.directThreads(input.coordinator, input.threads, input.wake);
  if (outcome.status === "refused") {
    return {
      message: outcome.message,
      ...(outcome.threadIds === undefined ? {} : { threadIds: outcome.threadIds }),
    };
  }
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
        const refused: Array<Refused> = [];
        for (const { id, directionId } of directed) {
          if (threadRestUndoStore.retired(act.sequence)) return;
          const answer = await act.client.handBackThread(id, directionId);
          if (answer.status === "refused") refused.push({ threadId: id, why: answer.message });
        }
        if (refused.length > 0) act.say(couldNot(`undo ${COORDINATE}`, refusals(act, refused)));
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

/** The handback whose Undo is on screen, so the next one keeps it. */
let shown: { readonly sequence: number; readonly done: ReadonlyArray<HandedBack> } | undefined;
let queue: Promise<void> = Promise.resolve();

/**
 * Hands each thread back by itself, one request of the person after another,
 * and says once what was done. One Undo shows at a time, so the Undo of a
 * handback that follows another covers both. What was refused stays on screen
 * until the person closes it.
 */
export function handThreadsBack(act: Act, threadIds: ReadonlyArray<ThreadId>): Promise<void> {
  const next = queue.then(() => handBackNow(act, threadIds));
  queue = next.catch(() => undefined);
  return next;
}

async function handBackNow(act: Act, threadIds: ReadonlyArray<ThreadId>): Promise<void> {
  const undoable = () =>
    shown !== undefined && threadRestUndoStore.current()?.sequence === shown.sequence
      ? shown.done
      : [];
  const before = undoable();
  // A second press on the same button came after the first one did it. A thread
  // that reads as directed again since then is handed back like any other.
  const asked = threadIds.filter((id) => {
    const handed = before.find(({ threadId }) => threadId === id);
    const reads = act.directionOf?.(String(id));
    return (
      handed === undefined ||
      (reads !== undefined && reads !== String(handed.direction.directionId))
    );
  });
  const done: Array<HandedBack> = [];
  const refused: Array<Refused> = [];
  for (const threadId of asked) {
    if (threadRestUndoStore.retired(act.sequence)) return;
    const answer = await act.client.handBackThread(threadId);
    if (answer.status === "ok") {
      done.push({ threadId, direction: answer.direction, version: answer.version });
    } else refused.push({ threadId, why: answer.message });
  }
  if (refused.length > 0) {
    act.say({
      title: `Couldn't ${HAND_BACK} ${count(refused)}`,
      detail: refusals(act, refused),
      tone: "danger",
    });
  }
  if (done.length === 0) return;
  const again = new Set(done.map(({ threadId }) => threadId));
  const all = [...undoable().filter(({ threadId }) => !again.has(threadId)), ...done];
  shown = { sequence: act.sequence, done: all };
  threadRestUndoStore.offer({
    sequence: act.sequence,
    title: `Handed back ${count(all)}`,
    detail: all.map(({ threadId }) => named(act, String(threadId))).join(", "),
    undo: () => void directAgain(act, all),
  });
}

/**
 * Undo of Hand back: each thread goes back under its coordinator from the
 * version the handback left. A thread that changed since stays as it is. Waking
 * returns only where the host still allows it.
 */
async function directAgain(act: Act, handedBack: ReadonlyArray<HandedBack>): Promise<void> {
  const refused: Array<Refused> = [];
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
    const refuse = ({ threadId }: HandedBack, why: string) => refused.push({ threadId, why });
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
  const without = "Directed again, without waking";
  const why = `${asleep.join(", ")}: the coordinator no longer wakes when a message arrives, so neither side wakes the other.`;
  if (refused.length > 0) {
    act.say(
      couldNot(
        `undo ${HAND_BACK}`,
        `${refusals(act, refused)}${asleep.length === 0 ? "" : ` ${without}. ${why}`}`,
      ),
    );
  } else if (asleep.length > 0) {
    act.say({ title: without, detail: why, leavesWithPage: true });
  }
}
