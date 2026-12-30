import type { ThreadId } from "@octant/contracts/thread-id";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  coordinateThreads,
  handThreadsBack,
  type ThreadDirectionClient,
} from "./threadDirectionRun";
import { nextThreadRestChange } from "./threadRestRowActions";
import { threadRestUndoStore } from "./threadRestUndoStore";

const LEAD = "lead" as ThreadId;
const REVIEWED = { id: LEAD, version: 7 as never };
const TITLES: Readonly<Record<string, string>> = { lead: "Release train", a: "Login", b: "Docs" };
type HandedBack = Awaited<ReturnType<ThreadDirectionClient["handBackThread"]>>;

const direction = (id: string, wake = false) =>
  ({
    directionId: `direction-${id}`,
    coordinatorThreadId: LEAD,
    since: "2026-12-01T00:00:00.000Z",
    ...(wake ? { wake: true } : {}),
  }) as never;

function setup(overrides: Partial<ThreadDirectionClient> = {}) {
  const standing = {
    previewThreadDirection: vi.fn(async (_lead: ThreadId, ids: ReadonlyArray<ThreadId>) => ({
      status: "ready" as const,
      version: 7 as never,
      wake: "available" as const,
      threads: ids.map((threadId) => ({
        status: "eligible" as const,
        threadId,
        version: 8 as never,
        state: "idle" as const,
      })),
    })),
    directThreads: vi.fn(
      async (_lead: { id: ThreadId }, threads: ReadonlyArray<{ threadId: ThreadId }>) => ({
        status: "ok" as const,
        threads: threads.map(
          ({ threadId }) =>
            ({ id: threadId, coordinatorDirection: direction(String(threadId)) }) as never,
        ),
      }),
    ),
    handBackThread: vi.fn(async (threadId: ThreadId): Promise<HandedBack> => ({
      status: "ok",
      direction: direction(String(threadId), true),
      version: 8 as never,
    })),
  } satisfies ThreadDirectionClient;
  const client = { ...standing, ...overrides } as typeof standing;
  const say = vi.fn();
  const act = {
    client,
    say,
    sequence: nextThreadRestChange(),
    titleOf: (id: string) => TITLES[id],
  };
  return { act, client, say };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const threads = [
  { threadId: "a" as ThreadId, expectedVersion: 3 as never },
  { threadId: "b" as ThreadId, expectedVersion: 4 as never },
];

beforeEach(() => threadRestUndoStore.dismiss());

describe("Coordinate and its Undo", () => {
  it("directs the reviewed threads once, and Undo hands back those directions alone", async () => {
    const { act, client } = setup();
    expect(await coordinateThreads(act, { coordinator: REVIEWED, threads, wake: true })).toBe(
      undefined,
    );
    expect(client.directThreads).toHaveBeenCalledExactlyOnceWith(REVIEWED, threads, true);
    expect(threadRestUndoStore.current()).toMatchObject({
      title: "Release train now directs 2 threads",
      detail: "Login, Docs",
    });
    threadRestUndoStore.current()?.undo();
    await settled();
    expect(client.handBackThread.mock.calls).toEqual([
      ["a", "direction-a"],
      ["b", "direction-b"],
    ]);
  });

  it("says why the host refused and offers no Undo", async () => {
    const { act } = setup({
      directThreads: async () => ({
        status: "refused",
        message: "Review them again.",
        threadIds: ["b" as ThreadId],
      }),
    });
    expect(await coordinateThreads(act, { coordinator: REVIEWED, threads, wake: false })).toEqual({
      message: "Review them again.",
      threadIds: ["b"],
    });
    expect(threadRestUndoStore.current()).toBe(undefined);
  });
});

describe("Hand back and its Undo", () => {
  it("hands back each thread, names the refused one and puts back the rest with a new review", async () => {
    const { act, client, say } = setup();
    client.handBackThread.mockResolvedValueOnce({ status: "refused", message: "Not directed." });
    await handThreadsBack(act, ["b", "a"] as unknown as ReadonlyArray<ThreadId>);
    expect(threadRestUndoStore.current()).toMatchObject({
      title: "Handed back the thread",
      detail: "Login",
    });
    // The Undo passes in seconds; what was refused stays until it is closed.
    expect(say).toHaveBeenCalledExactlyOnceWith({
      title: "Couldn't hand back the thread",
      detail: "Docs: Not directed.",
      tone: "danger",
    });
    say.mockClear();
    threadRestUndoStore.current()?.undo();
    await settled();
    expect(client.previewThreadDirection).toHaveBeenCalledExactlyOnceWith(LEAD, ["a"]);
    expect(client.directThreads).toHaveBeenCalledExactlyOnceWith(
      REVIEWED,
      [{ threadId: "a", expectedVersion: 8 }],
      true,
    );
    expect(say).not.toHaveBeenCalled();
  });

  it("puts back more threads than one request takes", async () => {
    const { act, client, say } = setup();
    const many = Array.from({ length: 51 }, (_, index) => `t${String(index)}` as ThreadId);
    await handThreadsBack(act, many);
    threadRestUndoStore.current()?.undo();
    await settled();
    expect(client.directThreads.mock.calls.map(([, threads]) => threads.length)).toEqual([50, 1]);
    expect(client.previewThreadDirection.mock.calls.map(([, ids]) => ids.length)).toEqual([50, 1]);
    expect(say).not.toHaveBeenCalled();
  });

  it("restores no waking the coordinator no longer allows, and says so", async () => {
    const { act, client, say } = setup();
    client.previewThreadDirection.mockImplementationOnce(async (_lead, ids) => ({
      status: "ready",
      version: 7 as never,
      wake: "switched-off" as never,
      threads: ids.map((threadId) => ({
        status: "eligible",
        threadId,
        version: 8 as never,
        state: "idle",
      })),
    }));
    await handThreadsBack(act, ["a" as ThreadId]);
    threadRestUndoStore.current()?.undo();
    await settled();
    expect(client.directThreads).toHaveBeenCalledExactlyOnceWith(
      REVIEWED,
      [expect.anything()],
      false,
    );
    expect(say).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "Directed again, without waking" }),
    );
  });

  it("covers a handback that follows another with the one Undo, and a second press with none", async () => {
    const { act, client, say } = setup();
    await Promise.all([
      handThreadsBack(act, ["a" as ThreadId]),
      handThreadsBack({ ...act, sequence: nextThreadRestChange() }, ["b" as ThreadId]),
      handThreadsBack({ ...act, sequence: nextThreadRestChange() }, ["b" as ThreadId]),
    ]);
    expect(client.handBackThread.mock.calls).toEqual([["a"], ["b"]]);
    expect(threadRestUndoStore.current()).toMatchObject({
      title: "Handed back 2 threads",
      detail: "Login, Docs",
    });
    threadRestUndoStore.current()?.undo();
    await settled();
    expect(client.previewThreadDirection).toHaveBeenCalledExactlyOnceWith(LEAD, ["a", "b"]);
    expect(say).not.toHaveBeenCalled();
  });

  it("hands back a thread that was put under a coordinator again while the Undo shows", async () => {
    const { act, client, say } = setup();
    const reads = (directionId: string) => ({
      ...act,
      sequence: nextThreadRestChange(),
      directionOf: () => directionId,
    });
    await handThreadsBack(reads("direction-a"), ["a" as ThreadId]);
    // The list still reads as it did before the first press.
    await handThreadsBack(reads("direction-a"), ["a" as ThreadId]);
    expect(client.handBackThread).toHaveBeenCalledOnce();

    client.handBackThread.mockResolvedValueOnce({
      status: "ok",
      direction: direction("again"),
      version: 10 as never,
    });
    client.previewThreadDirection.mockImplementationOnce(async (_lead, ids) => ({
      status: "ready",
      version: 7 as never,
      wake: "available",
      threads: ids.map((threadId) => ({
        status: "eligible",
        threadId,
        version: 10 as never,
        state: "idle",
      })),
    }));
    await handThreadsBack(reads("direction-again"), ["a" as ThreadId]);
    expect(client.handBackThread).toHaveBeenCalledTimes(2);
    // The Undo puts it back from the last handback, once.
    expect(threadRestUndoStore.current()).toMatchObject({
      title: "Handed back the thread",
      detail: "Login",
    });
    threadRestUndoStore.current()?.undo();
    await settled();
    expect(client.directThreads).toHaveBeenCalledExactlyOnceWith(
      REVIEWED,
      [{ threadId: "a", expectedVersion: 10 }],
      false,
    );
    expect(say).not.toHaveBeenCalled();
  });

  it("gives a reason once for all the threads of a group, and says who no longer wakes", async () => {
    const { act, client, say } = setup();
    const many = Array.from({ length: 51 }, (_, index) => `t${String(index)}` as ThreadId);
    client.previewThreadDirection
      .mockImplementationOnce(async () => ({ status: "refused", message: "Not now." }) as never)
      .mockImplementationOnce(async (_lead, ids) => ({
        status: "ready",
        version: 7 as never,
        wake: "switched-off" as never,
        threads: ids.map((threadId) => ({
          status: "eligible",
          threadId,
          version: 8 as never,
          state: "idle",
        })),
      }));
    await handThreadsBack(act, many);
    threadRestUndoStore.current()?.undo();
    await settled();
    const { detail } = say.mock.calls[0]?.[0] as { detail: string };
    expect(say).toHaveBeenCalledOnce();
    expect(detail.match(/Not now\./g)).toHaveLength(1);
    expect(detail).toMatch(/Directed again, without waking\. A thread: /);
  });

  it("leaves a thread that changed since the handback as it is", async () => {
    const { act, client, say } = setup();
    client.previewThreadDirection.mockImplementationOnce(async (_lead, ids) => ({
      status: "ready",
      version: 7 as never,
      wake: "available",
      threads: ids.map((threadId) => ({
        status: "eligible",
        threadId,
        version: 9 as never,
        state: "idle",
      })),
    }));
    await handThreadsBack(act, ["a" as ThreadId]);
    threadRestUndoStore.current()?.undo();
    await settled();
    expect(client.directThreads).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: "Couldn't undo hand back",
        detail: "Login: It changed since, so it stays as it is.",
      }),
    );
  });

  it("offers nothing when every thread was refused", async () => {
    const { act, say } = setup({
      handBackThread: async () => ({ status: "refused", message: "Not directed." }),
    });
    await handThreadsBack(act, ["a" as ThreadId]);
    expect(threadRestUndoStore.current()).toBe(undefined);
    expect(say).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ detail: "Login: Not directed." }),
    );
  });
});
