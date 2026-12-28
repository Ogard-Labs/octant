import { expect, it } from "vitest";
import type { MobileCheckoutConversationTurn } from "@octant/client-runtime";
import {
  insertAtSelection,
  recentPrompts,
  threadReferences,
  visiblePulls,
} from "./composerInserts";

const secret = "use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD";

it("keeps the person's most recent visible prompts once, without replies, empty words or secrets", () => {
  const turns = ["First", "Second", "Third", secret, " ", "First"].map(
    (prompt, index): MobileCheckoutConversationTurn => ({
      operationId: String(index),
      status: "completed",
      prompt,
      ...(prompt === "Third" ? { sender: { kind: "thread" } } : {}),
      reply: "Answer",
      steps: [],
      stepsTruncated: false,
      routines: [],
      startedAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:05:00.000Z",
    }),
  );
  expect(
    recentPrompts({
      mode: "code",
      conversation: { turns, hasEarlier: true, hasLater: false, text: new Map() },
    }),
  ).toEqual(["First", "Second"]);
});

it("keeps thread links on this computer and excludes Leave no trace and the open thread", () => {
  const row = {
    hostId: "a",
    mode: "work" as const,
    threadId: "other",
    title: "Other",
    status: "active",
    freshness: "",
  };
  const rows = [
    row,
    { ...row, hostId: "b" },
    { ...row, threadId: "here" },
    { ...row, threadId: "private" },
  ];
  expect(threadReferences(rows, "a", "work:here", new Set(["work:private"]))).toEqual([
    { label: "Other", text: "octant://hosts/a/threads/work/other" },
  ]);
});

it("limits pull references to exact links in Focus on the selected computer", () => {
  const pull = {
    projectId: "p",
    repositoryOwner: "a",
    repositoryName: "tools",
    number: 3,
    linkedThreads: [],
  };
  const row = {
    hostId: "mac",
    mode: "code" as const,
    threadId: "one",
    title: "Visible",
    status: "active",
    freshness: "",
    pullRequests: { ...pull, count: 1, state: "open" as const },
  };
  const scope = visiblePulls(
    [
      row,
      { ...row, hostId: "other", pullRequests: { ...row.pullRequests, number: 4 } },
      { ...row, threadId: "hidden", pullRequests: { ...row.pullRequests, number: 5 } },
    ],
    "mac",
    new Set(["code:hidden"]),
    true,
  );
  expect(
    [
      pull,
      { ...pull, number: 4 },
      { ...pull, number: 5 },
      { ...pull, projectId: "other" },
      { ...pull, repositoryName: "different" },
    ].filter(scope),
  ).toEqual([pull]);
  expect(visiblePulls([], "mac", new Set(), true)(pull)).toBe(false);
});

it("excludes private-only pull requests even when Focus allows all projects", () => {
  const pull = { projectId: "p", repositoryOwner: "a", repositoryName: "tools", number: 3 };
  const visible = visiblePulls([], "mac", new Set(["code:hidden"]), false);
  const hidden = { threadId: "hidden" };
  expect(visible({ ...pull, linkedThreads: [hidden] })).toBe(false);
  expect(visible({ ...pull, linkedThreads: [hidden, { threadId: "other" }] })).toBe(true);
  expect(visible({ ...pull, linkedThreads: [] })).toBe(true);
});

it("keeps both sides of a caret, including Unicode, and separates references from surrounding words", () => {
  expect(insertAtSelection("🛠now", { start: 2, end: 2 }, "@readme.md")).toEqual({
    value: "🛠 @readme.md now",
    caret: 14,
  });
  expect(insertAtSelection("Check ", undefined, "again")).toEqual({
    value: "Check again",
    caret: 11,
  });
});
