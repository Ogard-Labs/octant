import type { MobileRemoteTransport } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import { READ_ALOUD_COPY } from "./readAloudCopy";
import { lockScreenTitle } from "./readAloudTitle";

const thread = {
  hostId: "studio",
  mode: "work",
  threadId: "40000000-0000-4000-8000-000000000002",
  title: "Harbour plan",
};

function name(input: { readonly names: boolean; readonly memory?: () => Response }) {
  return lockScreenTitle({
    thread,
    transport: {
      hostId: thread.hostId,
      authenticatedFetch: async () => {
        if (input.memory === undefined) throw new Error("not reached");
        return input.memory();
      },
    } as unknown as MobileRemoteTransport,
    preferences: { get: async (hostId) => ({ hostId, threadTitles: input.names }) },
  });
}

const memory = (untracedThreads: ReadonlyArray<unknown>) => () =>
  Response.json({ kind: "person-memory", untracedThreads });

describe("what the lock screen calls a reading", () => {
  it("is the thread's name where the person lets this computer's names show", async () => {
    expect(await name({ names: true, memory: memory([]) })).toBe("Harbour plan");
  });

  it("is generic while thread names are off", async () => {
    expect(await name({ names: false, memory: memory([]) })).toBe(READ_ALOUD_COPY.lockScreenReply);
  });

  it("is generic for a thread that leaves no trace, and where the computer does not say", async () => {
    const marked = memory([
      { mode: "work", threadId: thread.threadId, markedAt: "2026-12-01T00:00:00.000Z" },
    ]);
    expect(await name({ names: true, memory: marked })).toBe(READ_ALOUD_COPY.lockScreenReply);
    expect(await name({ names: true })).toBe(READ_ALOUD_COPY.lockScreenReply);
  });
});
