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
    expect(first.more).toBe(true);
    expect(first.sessions.map((session) => session.nativeSessionId)).toEqual(ids.slice(0, 50));
    const last = first.sessions.at(-1)!;
    const second = await list({
      lastModified: last.lastModified,
      nativeSessionId: last.nativeSessionId,
    });
    expect(second.more).toBe(true);
    expect(second.sessions.map((session) => session.nativeSessionId)).toEqual(ids.slice(50, 100));
  });

  it("reaches a folder's sessions behind many pages of other folders', and says when the list ended", async () => {
    const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000c01");
    const threads: ReadonlyArray<CodexStoredThread> = Array.from({ length: 703 }, (_, index) => ({
      id: `t${String(index).padStart(3, "0")}`,
      cwd: index < 700 ? "/work/other" : "/work/app",
      updatedAt: 10_000 - index,
    }));
    const native = makeCodexNativeSessions({
      instanceId,
      heldSessions: () => new Set(),
      catalog: (use) =>
        Effect.promise(() =>
          use({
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
    const page = await Effect.runPromise(native.list({ instanceId, projectRoot: "/work/app" }));
    expect(page).toEqual({
      sessions: ["t700", "t701", "t702"].map((id, index) => ({
        nativeSessionId: id,
        lastModified: (10_000 - 700 - index) * 1000,
      })),
      more: false,
    });
  });
});
