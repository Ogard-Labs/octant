import { describe, expect, it } from "vitest";
import { projectWork } from "./projectThreadCounts";

describe("projectWork", () => {
  it("counts the threads the Chat sidebar lists under a memory Project", () => {
    const counts = projectWork({
      modeThreads: [],
      navigationRows: [],
      textThreadRows: [
        { projectId: "chat-project" },
        { projectId: "chat-project" },
        { projectId: "chat-project" },
        {},
      ],
    });

    expect(counts.get("chat-project")?.threads).toBe(3);
    expect([...counts.keys()]).toEqual(["chat-project"]);
  });

  it("counts folder and checkout threads that are not archived, and not a Project's own conversation", () => {
    const counts = projectWork({
      modeThreads: [
        { id: "work-a", lifecycle: "active", projectId: "work-project" },
        { id: "work-b", lifecycle: "archived", projectId: "work-project" },
        { id: "work-conversation", lifecycle: "active", projectId: "work-project" },
        { id: "code-a", lifecycle: "active", projectId: "code-project" },
        { id: "code-conversation", lifecycle: "active", projectId: "code-project" },
        { id: "loose", lifecycle: "active" },
      ],
      navigationRows: [
        { threadId: "work-a" },
        { threadId: "work-conversation", projectConversation: true },
        { threadId: "code-a" },
        { threadId: "code-conversation", projectConversation: true },
      ],
      textThreadRows: [{ projectId: "chat-project" }],
    });

    expect(Object.fromEntries([...counts].map(([id, { threads }]) => [id, threads]))).toEqual({
      "work-project": 1,
      "code-project": 1,
      "chat-project": 1,
    });
  });

  it("says how many threads work or ask, and when one last moved", () => {
    const work = projectWork({
      modeThreads: [
        { id: "a", lifecycle: "active", projectId: "code" },
        { id: "b", lifecycle: "active", projectId: "code" },
        { id: "c", lifecycle: "active", projectId: "code" },
      ],
      navigationRows: [
        { threadId: "a", activity: "working", updatedAt: "2026-08-01T10:00:00.000Z" },
        { threadId: "b", activity: "attention", updatedAt: "2026-08-01T12:00:00.000Z" },
        { threadId: "c", updatedAt: "2026-08-01T11:00:00.000Z" },
      ],
      textThreadRows: [],
    });
    expect(work.get("code")).toEqual({
      threads: 3,
      working: 1,
      needsYou: 1,
      lastActiveAt: "2026-08-01T12:00:00.000Z",
    });
  });

  it("counts a Code row that carries the host's own facts, as its sidebar row says them", () => {
    const work = projectWork({
      modeThreads: ["a", "b", "c", "d"].map((id) => ({
        id,
        lifecycle: "active",
        projectId: "code",
      })),
      navigationRows: [
        { threadId: "a", executing: true },
        { threadId: "b", executing: true, awaitingInput: true },
        { threadId: "c", followUp: true },
        { threadId: "d", executing: false },
      ],
      textThreadRows: [],
    });
    expect(work.get("code")).toEqual({ threads: 4, working: 1, needsYou: 2 });
  });
});
