import { decodeProviderInstanceId } from "@octant/contracts";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { codexThreadMessages, makeCodexNativeSessions } from "./codexNativeSessions";
import type { CodexStoredThread } from "./codexProtocol";

describe("Codex native session history", () => {
  it("imports each turn's request and replies, naming the tool items before each reply and after the last", () => {
    expect(
      codexThreadMessages([
        {
          items: [
            { type: "userMessage", id: "u1", content: [{ type: "text", text: "Bump the SDK" }] },
            { type: "reasoning", id: "r1", summary: [] },
            { type: "commandExecution", id: "c1", command: "npm install" },
            { type: "agentMessage", id: "a1", text: "Bumped." },
            { type: "fileChange", id: "f1", changes: [] },
          ],
        },
      ]),
    ).toEqual([
      { role: "person", text: "Bump the SDK" },
      { role: "agent", text: "Bumped.", tools: ["Ran npm install"] },
      { role: "agent", text: "", tools: ["Changed files"] },
    ]);
  });

  it("offers the sessions older than the last one listed", async () => {
    // Codex times a thread in whole seconds; threads 49 and 50 share one, so the
    // first page ends between two tied threads.
    const ids = Array.from({ length: 120 }, (_, index) => `t${String(index).padStart(3, "0")}`);
    const threads: ReadonlyArray<CodexStoredThread> = ids.map((id, index) => ({
      id,
      cwd: "/work/app",
      updatedAt: 10_000 - Math.floor((index + 1) / 2),
    }));
    const native = makeCodexNativeSessions({
      instanceId: decodeProviderInstanceId("80000000-0000-4000-8000-000000000c01"),
      heldSessions: () => new Set(),
      catalog: (use) =>
        Effect.promise(() =>
          use({
            // Pages of 100, as the driver asks, read from the offset the cursor names.
            threadList: async ({ cursor, limit }) => {
              const start = cursor === undefined ? 0 : Number(cursor);
              const end = start + limit;
              return {
                data: threads.slice(start, end),
                nextCursor: end < threads.length ? String(end) : null,
              };
            },
          }),
        ),
    });
    const list = (before?: { lastModified: number; nativeSessionId: string }) =>
      Effect.runPromise(
        native.list({
          instanceId: decodeProviderInstanceId("80000000-0000-4000-8000-000000000c01"),
          projectRoot: "/work/app",
          ...(before ? { before } : {}),
        }),
      );
    const first = await list();
    expect(first.map((session) => session.nativeSessionId)).toEqual(ids.slice(0, 50));
    const last = first.at(-1)!;
    const second = await list({
      lastModified: last.lastModified,
      nativeSessionId: last.nativeSessionId,
    });
    expect(second.map((session) => session.nativeSessionId)).toEqual(ids.slice(50, 100));
  });
});
