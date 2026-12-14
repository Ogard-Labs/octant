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
vi.mock("./foregroundWaits", () => ({
  waitForForeground: async () => true,
  waitForDelayOrWake: async () => true,
}));

import { runCodeOperationFollow } from "./codeOperationFollow";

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
