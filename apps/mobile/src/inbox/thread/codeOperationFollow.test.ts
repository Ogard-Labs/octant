import type { MobileRemoteTransport } from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";

const { followMobileCodeOperation, foldOperationFrames } = vi.hoisted(() => ({
  followMobileCodeOperation: vi.fn(),
  foldOperationFrames: vi.fn(),
}));

vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));
vi.mock("@octant/client-runtime", () => ({
  followMobileCodeOperation: (...args: ReadonlyArray<unknown>) =>
    followMobileCodeOperation(...args),
}));
vi.mock("./codeLiveTurn", () => ({
  foldOperationFrames: (...args: ReadonlyArray<unknown>) => foldOperationFrames(...args),
}));
const waits = vi.hoisted((): number[] => []);
vi.mock("./foregroundWaits", () => ({
  waitForForeground: async () => true,
  waitForDelayOrWake: async (_signal: AbortSignal, delayMs: number) => {
    waits.push(delayMs);
    return true;
  },
}));

import { runCodeOperationFollow } from "./codeOperationFollow";
import { SILENT_THREAD_READ_MS } from "./silence";

describe("following a running Code turn", () => {
  it("hands reads back to the window once the turn ends", async () => {
    followMobileCodeOperation.mockResolvedValue({ status: "frames", frames: [{}], cursor: 4 });
    foldOperationFrames.mockReturnValue({ text: "done", needsRead: false, ended: true });
    const following: boolean[] = [];
    const onNeedsRead = vi.fn();

    await runCodeOperationFollow({
      transport: {} as MobileRemoteTransport,
      threadId: "thread-1",
      operationId: "operation-1",
      signal: new AbortController().signal,
      onText: () => undefined,
      onNeedsRead,
      onEnded: () => undefined,
      onUnsupported: () => undefined,
      onFollowing: (value) => following.push(value),
    });

    expect(onNeedsRead).toHaveBeenCalledTimes(1);
    expect(following.at(-1)).toBe(false);
  });
});

describe("how soon a running Code turn is read again", () => {
  it("asks again soon after a read that brought frames, and backs off when nothing arrives", async () => {
    const frames = { status: "frames", frames: [{}], cursor: 1 };
    const empty = { ...frames, frames: [] };
    followMobileCodeOperation
      .mockReset()
      .mockResolvedValueOnce(frames)
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(empty)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(frames)
      .mockResolvedValueOnce({ status: "unsupported" });
    foldOperationFrames.mockReturnValue({ text: "more", needsRead: false, ended: false });
    waits.length = 0;

    await runCodeOperationFollow({
      transport: {} as MobileRemoteTransport,
      threadId: "thread-1",
      operationId: "operation-1",
      signal: new AbortController().signal,
      onText: () => undefined,
      onNeedsRead: () => undefined,
      onEnded: () => undefined,
      onUnsupported: () => undefined,
      onFollowing: () => undefined,
    });

    expect(waits).toEqual([100, 1_500, 3_000, 6_000, 100]);
  });
});

describe("a read of a running Code turn that hears nothing", () => {
  it("is given up and asked again from the same place", async () => {
    vi.useFakeTimers();
    try {
      followMobileCodeOperation
        .mockReset()
        .mockImplementationOnce(
          (...args: ReadonlyArray<unknown>) =>
            new Promise((_resolve, reject) => {
              (args[4] as AbortSignal).addEventListener("abort", () =>
                reject(new Error("aborted")),
              );
            }),
        )
        .mockResolvedValueOnce({ status: "unsupported" });
      const following = runCodeOperationFollow({
        transport: {} as MobileRemoteTransport,
        threadId: "thread-1",
        operationId: "operation-1",
        signal: new AbortController().signal,
        onText: () => undefined,
        onNeedsRead: () => undefined,
        onEnded: () => undefined,
        onUnsupported: () => undefined,
        onFollowing: () => undefined,
      });
      await vi.advanceTimersByTimeAsync(SILENT_THREAD_READ_MS - 1);
      expect(followMobileCodeOperation).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await following;
      expect(followMobileCodeOperation).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a Code read that is long on its way", () => {
  it("is not given up while more of it keeps arriving", async () => {
    vi.useFakeTimers();
    try {
      let read: AbortSignal | undefined;
      followMobileCodeOperation
        .mockReset()
        .mockImplementationOnce(async (...args: ReadonlyArray<unknown>) => {
          read = args[4] as AbortSignal;
          const heard = args[5] as () => void;
          for (let piece = 0; piece < 4; piece += 1) {
            await new Promise((resolve) => setTimeout(resolve, SILENT_THREAD_READ_MS - 1_000));
            heard();
          }
          return { status: "unsupported" };
        });
      const following = runCodeOperationFollow({
        transport: {} as MobileRemoteTransport,
        threadId: "thread-1",
        operationId: "operation-1",
        signal: new AbortController().signal,
        onText: () => undefined,
        onNeedsRead: () => undefined,
        onEnded: () => undefined,
        onUnsupported: () => undefined,
        onFollowing: () => undefined,
      });
      await vi.advanceTimersByTimeAsync(4 * SILENT_THREAD_READ_MS);
      await following;
      expect(read?.aborted).toBe(false);
      expect(followMobileCodeOperation).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("growing a followed Code reply from its frames", () => {
  it("stops growing the reply after a frame arrives without its text, so the reread reply is not overwritten by a reply missing that text", async () => {
    const actual = await vi.importActual<typeof import("./codeLiveTurn")>("./codeLiveTurn");
    foldOperationFrames.mockImplementation(actual.foldOperationFrames);
    const message = (displayText?: string) => ({
      event: { kind: "provider-content", channel: "message" },
      ...(displayText === undefined ? {} : { displayText }),
    });
    followMobileCodeOperation
      .mockResolvedValueOnce({ status: "frames", frames: [message("A")], cursor: 1 })
      .mockResolvedValueOnce({ status: "frames", frames: [message()], cursor: 2 })
      .mockResolvedValueOnce({ status: "frames", frames: [message("CCC")], cursor: 3 })
      .mockResolvedValueOnce({
        status: "frames",
        frames: [{ event: { kind: "operation-result" } }],
        cursor: 4,
      });
    const texts: string[] = [];
    const onNeedsRead = vi.fn();

    await runCodeOperationFollow({
      transport: {} as MobileRemoteTransport,
      threadId: "thread-1",
      operationId: "operation-1",
      signal: new AbortController().signal,
      onText: (text) => texts.push(text),
      onNeedsRead,
      onEnded: () => undefined,
      onUnsupported: () => undefined,
      onFollowing: () => undefined,
    });

    expect(texts).toEqual(["A"]);
    // The missing frame, the text the reply could not grow by, and the end.
    expect(onNeedsRead).toHaveBeenCalledTimes(3);
  });
});
