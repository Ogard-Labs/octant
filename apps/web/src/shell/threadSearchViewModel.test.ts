import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { describe, expect, it } from "vitest";
import {
  buildSidebarSearchResults,
  buildThreadSearchResults,
  flattenThreadSearchHits,
  listedSearchThreads,
  type ThreadSearchContentHit,
  type ThreadSearchThread,
} from "./threadSearchViewModel";

const projects = [
  { id: "p1", name: "Octant" },
  { id: "p2", name: "Harness" },
];

function thread(overrides: Partial<ThreadSearchThread> & { threadId: string }): ThreadSearchThread {
  return {
    mode: "chat",
    title: "Untitled",
    lifecycle: "active",
    ...overrides,
  };
}

it("merges authorized search records by route and keeps the latest turn and archive state", () => {
  const id = decodeThreadId("70000000-0000-4000-8000-000000000001");
  const coordinatorThreadId = decodeThreadId("70000000-0000-4000-8000-000000000002");
  const updatedAt = decodeUtcTimestamp("2026-08-01T10:00:00.000Z");
  const latestTurn = "2026-08-01T11:00:00.000Z";
  const current = { id, title: "Review", lifecycle: "active", updatedAt } as const;
  const archived = [{ ...current, lifecycle: "archived", title: "Previous title" }] as const;
  const rows = [
    ...listedSearchThreads({ mode: "chat", current: [current], archived }),
    ...listedSearchThreads({ mode: "work", current: [current], archived: [] }),
    ...listedSearchThreads({
      mode: "code",
      current: [
        { ...current, id: coordinatorThreadId, title: "Parent" },
        { ...current, coordinatorThreadId, lifecycle: "interrupted" },
      ],
      archived: [],
      projectConversationIds: new Set([coordinatorThreadId]),
      lastTurns: new Map([[id, latestTurn]]),
    }),
  ];
  expect(rows).toEqual([
    { mode: "chat", threadId: id, title: "Previous title", lifecycle: "archived", updatedAt },
    { mode: "work", threadId: id, title: "Review", lifecycle: "active", updatedAt },
    {
      mode: "code",
      threadId: id,
      title: "Review",
      lifecycle: "active",
      workerOf: "Parent",
      updatedAt: latestTurn,
    },
  ]);
});

it("names who directs a thread and finds the thread by that name", () => {
  const lead = "lead" as never;
  const talk = "talk" as never;
  const updatedAt = decodeUtcTimestamp("2026-08-01T10:00:00.000Z");
  const record = (id: never, title: string, director?: string) => ({
    id,
    title,
    lifecycle: "active" as const,
    updatedAt,
    ...(director === undefined ? {} : { coordinatorDirection: { coordinatorThreadId: director } }),
  });
  const threads = listedSearchThreads({
    mode: "code",
    current: [
      record(lead, "Release train"),
      record("a" as never, "Login", "lead"),
      record("b" as never, "Docs", "talk"),
      record("c" as never, "Site", "gone"),
    ],
    archived: [],
    projectConversationIds: new Set([talk]),
  });
  expect(threads.map(({ directedBy }) => directedBy)).toEqual([
    undefined,
    "Release train",
    "Project conversation",
    "its coordinator",
  ]);
  const found = (query: string) =>
    flattenThreadSearchHits(buildThreadSearchResults({ query, threads, projects: [] }));
  expect(found("release").map(({ title }) => title)).toEqual(["Login", "Release train"]);
  expect(found("login")).toMatchObject([{ directedBy: "Release train" }]);
  expect(
    buildSidebarSearchResults({ query: "release train", threads, projects: [] }).live.map(
      (row) => row.opens.title,
    ),
  ).toEqual(["Login", "Release train"]);
});

describe("buildThreadSearchResults", () => {
  it("shows the most recent authorized threads before the query has content", () => {
    const results = buildThreadSearchResults({
      query: "   ",
      threads: [
        thread({
          threadId: "t1",
          title: "Release checklist",
          updatedAt: "2026-08-03T00:00:00.000Z",
        }),
        thread({
          threadId: "t2",
          mode: "work",
          title: "Older notes",
          updatedAt: "2026-08-01T00:00:00.000Z",
        }),
      ],
      projects,
    });

    expect(flattenThreadSearchHits(results).map((hit) => hit.threadId)).toEqual(["t1", "t2"]);
    expect(results.truncated).toBe(false);
  });

  it("labels Project and Recents threads", () => {
    const results = buildThreadSearchResults({
      query: "release",
      unfiledLabel: "Recents",
      threads: [
        thread({ threadId: "t1", mode: "work", title: "Release checklist", projectId: "p1" }),
        thread({ threadId: "t2", mode: "work", title: "Release notes" }),
        thread({ threadId: "t3", mode: "work", title: "Unrelated" }),
      ],
      projects,
    });

    expect(results.hitCount).toBe(2);
    expect(flattenThreadSearchHits(results).map((hit) => hit.folderLabel)).toEqual([
      "Octant",
      "Recents",
    ]);
  });

  it("keeps the source thread's Project identity on the hit", () => {
    // Opening a hit must carry the thread's own Project, or a cross-Project
    // open dispatches a plain open-tab the workspace policy rightly rejects.
    const results = buildThreadSearchResults({
      query: "release",
      threads: [
        thread({ threadId: "t1", mode: "work", title: "Release checklist", projectId: "p2" }),
        thread({ threadId: "t2", mode: "work", title: "Release notes" }),
      ],
      projects,
    });

    expect(flattenThreadSearchHits(results).map((hit) => hit.projectId)).toEqual(["p2", undefined]);
  });

  it("labels a text thread with no Project No Project by default", () => {
    const results = buildThreadSearchResults({
      query: "notes",
      threads: [thread({ threadId: "t1", title: "Release notes" })],
      projects,
    });

    expect(flattenThreadSearchHits(results)[0]?.folderLabel).toBe("No Project");
  });

  it("groups archived matches after live ones instead of dropping them", () => {
    const results = buildThreadSearchResults({
      query: "release",
      threads: [
        thread({ threadId: "t1", title: "Release archive", lifecycle: "archived" }),
        thread({ threadId: "t2", title: "Release checklist" }),
      ],
      projects,
    });

    expect(results.groups.map((group) => group.id)).toEqual(["threads", "archived"]);
    expect(flattenThreadSearchHits(results).map((hit) => hit.threadId)).toEqual(["t2", "t1"]);
    expect(flattenThreadSearchHits(results)[1]?.archived).toBe(true);
  });

  it("keeps listed and host titles distinct by kind even when thread IDs coincide", () => {
    const results = buildThreadSearchResults({
      query: "release",
      threads: [
        thread({ threadId: "t1", mode: "chat", title: "Release checklist" }),
        thread({ threadId: "t1", mode: "work", title: "Release notes", projectId: "p1" }),
      ],
      contentHits: [
        {
          mode: "work",
          threadId: "t1",
          title: "Release notes",
          projectId: "p1",
          lifecycle: "active",
          field: "title",
          snippet: "Release notes",
        },
        {
          mode: "code",
          threadId: "t1",
          title: "Release branch",
          projectId: "p2",
          lifecycle: "active",
          field: "title",
          snippet: "Release branch",
        },
      ],
      projects,
    });

    expect(flattenThreadSearchHits(results)).toMatchObject([
      { mode: "chat", threadId: "t1", title: "Release checklist" },
      { mode: "work", threadId: "t1", projectId: "p1", title: "Release notes" },
      { mode: "code", threadId: "t1", projectId: "p2", title: "Release branch" },
    ]);
    expect(results.truncated).toBe(false);
  });

  it("keeps hits from Projects a named view does not show", () => {
    const results = buildThreadSearchResults({
      query: "release",
      unfiledLabel: "Recents",
      threads: [
        thread({ threadId: "t1", mode: "code", title: "Release branch", projectId: "p1" }),
        thread({ threadId: "t2", mode: "code", title: "Release hotfix", projectId: "p9" }),
      ],
      projects: [{ id: "p1", name: "Octant" }],
    });

    expect(flattenThreadSearchHits(results).map((hit) => hit.threadId)).toEqual(["t1", "t2"]);
    expect(flattenThreadSearchHits(results)[1]?.folderLabel).toBe("Recents");
  });

  it("omits threads the host has retired", () => {
    const results = buildThreadSearchResults({
      query: "release",
      threads: [
        thread({ threadId: "t1", title: "Release checklist", lifecycle: "deleting" }),
        thread({ threadId: "t2", title: "Release notes", lifecycle: "deleted" }),
      ],
      projects,
    });

    expect(results.hitCount).toBe(0);
  });

  it("orders hits by recency and reports truncation", () => {
    const results = buildThreadSearchResults({
      limit: 2,
      query: "release",
      threads: [
        thread({ threadId: "t1", title: "Release one", updatedAt: "2026-08-01T00:00:00.000Z" }),
        thread({ threadId: "t2", title: "Release two", updatedAt: "2026-08-03T00:00:00.000Z" }),
        thread({ threadId: "t3", title: "Release three", updatedAt: "2026-08-02T00:00:00.000Z" }),
      ],
      projects,
    });

    expect(flattenThreadSearchHits(results).map((hit) => hit.threadId)).toEqual(["t2", "t3"]);
    expect(results.truncated).toBe(true);
  });

  it("ignores case and collapsed whitespace in the query", () => {
    const results = buildThreadSearchResults({
      query: "  RELEASE   Check ",
      threads: [thread({ threadId: "t1", title: "Release check for August" })],
      projects,
    });

    expect(results.hitCount).toBe(1);
  });

  it("merges Chat message-body hits with snippets after title matches", () => {
    const contentHits: ReadonlyArray<ThreadSearchContentHit> = [
      {
        mode: "chat",
        threadId: "t9",
        title: "Quiet title",
        lifecycle: "archived",
        turnId: "turn-1",
        snippet: "explained that migration",
        matchRanges: [{ start: 14, end: 23 }],
      },
    ];
    const results = buildThreadSearchResults({
      query: "migration",
      threads: [thread({ threadId: "t1", title: "Migration plan" })],
      projects,
      contentHits,
    });

    const hits = flattenThreadSearchHits(results);
    expect(hits.map((hit) => hit.threadId)).toEqual(["t1", "t9"]);
    expect(hits[1]).toMatchObject({
      turnId: "turn-1",
      snippet: "explained that migration",
      archived: true,
    });
  });

  it.each(["work", "code"] as const)(
    "lists %s message-body hits as rows of that mode that open at their turn",
    (mode) => {
      const results = buildThreadSearchResults({
        query: "migration",
        threads: [],
        projects,
        contentHits: [
          {
            mode,
            threadId: "t9",
            title: "Quiet title",
            lifecycle: "active",
            turnId: "turn-1",
            snippet: "migration",
          },
        ],
      });
      expect(flattenThreadSearchHits(results)).toEqual([
        expect.objectContaining({ mode, threadId: "t9", turnId: "turn-1", snippet: "migration" }),
      ]);
    },
  );
});

describe("buildSidebarSearchResults", () => {
  const hit = (
    threadId: string,
    turnId: string,
    snippet: string,
    overrides: Partial<ThreadSearchContentHit> = {},
  ): ThreadSearchContentHit => ({
    mode: "work",
    threadId,
    title: `Thread ${threadId}`,
    projectId: "p1",
    lifecycle: "active",
    turnId,
    field: "reply",
    snippet,
    matchRanges: [{ start: snippet.indexOf("backup"), end: snippet.indexOf("backup") + 6 }],
    ...overrides,
  });

  it("opens a visual at its turn with Find seeded from the rendered words", () => {
    const results = buildSidebarSearchResults({
      query: "backup",
      threads: [],
      projects,
      contentHits: [hit("t2", "u1", "Daily backup", { field: "canvas", canvasId: "chart" })],
    });
    expect(results.live[0]).toMatchObject({
      opens: { turnId: "u1", canvasId: "chart" },
      findText: "backup",
    });
  });

  it("lists one row a thread with at most two matching lines and counts the rest", () => {
    const results = buildSidebarSearchResults({
      query: "backup",
      threads: [
        thread({ mode: "work", threadId: "t1", title: "Plan the backup", projectId: "p2" }),
        thread({ mode: "work", threadId: "t9", title: "Unrelated" }),
      ],
      projects,
      contentHits: [
        hit("t2", "u1", "Restore from the nightly backup first"),
        hit("t3", "u2", "A full backup takes 40 minutes"),
        hit("t2", "u3", "The backup job runs after the build", { field: "tool" }),
        hit("t3", "u4", "Keep one weekly backup off the machine"),
        hit("t3", "u5", "backup again"),
        hit("t1", "u6", "the backup in CI"),
        hit("t4", "u7", "old backup", { lifecycle: "archived" }),
      ],
      contentTruncated: false,
    });

    expect(
      results.live.map((row) => ({
        threadId: row.threadId,
        lines: row.lines.map((line) => [line.text, line.source]),
        more: row.moreMatches,
      })),
    ).toEqual([
      // A title the list already holds leads, and gains the line the host found in it.
      { threadId: "t1", lines: [["the backup in CI", undefined]], more: 0 },
      {
        threadId: "t2",
        lines: [
          ["Restore from the nightly backup first", undefined],
          ["The backup job runs after the build", "Tool output"],
        ],
        more: 0,
      },
      {
        threadId: "t3",
        lines: [
          ["A full backup takes 40 minutes", undefined],
          ["Keep one weekly backup off the machine", undefined],
        ],
        more: 1,
      },
    ]);
    expect(results.archived.map((row) => row.threadId)).toEqual(["t4"]);
    expect(results).toMatchObject({ threadCount: 4, matchCount: 8, truncated: false });
    // Opening a row lands on its first line's turn and finds the marked words there.
    expect(results.live[1]?.opens).toMatchObject({ threadId: "t2", turnId: "u1", field: "reply" });
    expect(results.live[1]?.findText).toBe("backup");
  });

  it("begins a line near a match the sidebar's one line would cut off", () => {
    const snippet = "Yes. The invoice email reads the stored total and the order date";
    const line = (text: string, word: string) =>
      buildSidebarSearchResults({
        query: word,
        threads: [],
        projects,
        contentHits: [
          hit("t1", "u1", text, {
            matchRanges: [{ start: text.indexOf(word), end: text.indexOf(word) + word.length }],
          }),
        ],
        contentTruncated: false,
      }).live[0]?.lines[0];

    const order = line(snippet, "order");
    expect(order?.text).toBe("…total and the order date");
    const range = order?.matchRanges[0];
    expect(order?.text.slice(range?.start, range?.end)).toBe("order");
    // A match the line already shows leaves the host's words as they are.
    expect(line(snippet, "invoice")?.text).toBe(snippet);
    // Nothing to begin after: the line starts at the match.
    expect(line(`${"x".repeat(60)}order`, "order")?.text).toBe("…order");
  });

  it("marks literal title matches locally and keeps separate words from a clipped host match", () => {
    const local = buildSidebarSearchResults({
      query: "a+b",
      threads: [thread({ threadId: "t1", title: "A+B and a+b" })],
      projects,
    });
    expect(local.live[0]?.titleMatches).toEqual([
      { start: 0, end: 3 },
      { start: 8, end: 11 },
    ]);

    const refreshed = buildSidebarSearchResults({
      query: "plan release",
      threads: [],
      projects,
      contentHits: [
        {
          mode: "chat",
          threadId: "t2",
          title: "New release candidate plan",
          lifecycle: "active",
          field: "title",
          snippet: "release candidate plan",
          matchRanges: [
            { start: 0, end: 7 },
            { start: 18, end: 22 },
          ],
        },
      ],
    });
    expect(refreshed.live[0]?.titleMatches).toEqual([
      { start: 4, end: 11 },
      { start: 22, end: 26 },
    ]);
  });

  it("opens a thread matched by title alone without a line or a Find", () => {
    const results = buildSidebarSearchResults({
      query: "octant",
      threads: [thread({ mode: "code", threadId: "t1", title: "Tidy notes", projectId: "p1" })],
      projects,
      contentHits: [
        {
          mode: "code",
          threadId: "t2",
          title: "Octant release",
          lifecycle: "active",
          field: "title",
          snippet: "Octant release",
          matchRanges: [{ start: 0, end: 6 }],
        },
      ],
      contentTruncated: true,
    });

    // The first matched on its Project's name, the second on its title.
    expect(results.live.map((row) => [row.threadId, row.lines.length, row.findText])).toEqual([
      ["t1", 0, undefined],
      ["t2", 0, undefined],
    ]);
    expect(results.live[1]?.opens).not.toHaveProperty("turnId");
    expect(results).toMatchObject({ threadCount: 2, matchCount: 2, truncated: true });
  });
});
