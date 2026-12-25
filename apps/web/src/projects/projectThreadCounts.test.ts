import { describe, expect, it } from "vitest";
import { countProjectThreads } from "./projectThreadCounts";

describe("countProjectThreads", () => {
  it("counts the threads the Chat sidebar lists under a Chat Project", () => {
    const counts = countProjectThreads({
      modeThreads: [],
      navigationRows: [],
      chatRows: [
        { projectId: "chat-project" },
        { projectId: "chat-project" },
        { projectId: "chat-project" },
        {},
      ],
    });

    expect(counts.get("chat-project")).toBe(3);
    expect([...counts.keys()]).toEqual(["chat-project"]);
  });

  it("counts Work and Code threads that are not archived, and not a Project's own conversation", () => {
    const counts = countProjectThreads({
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
      chatRows: [{ projectId: "chat-project" }],
    });

    expect(Object.fromEntries(counts)).toEqual({
      "work-project": 1,
      "code-project": 1,
      "chat-project": 1,
    });
  });
});
