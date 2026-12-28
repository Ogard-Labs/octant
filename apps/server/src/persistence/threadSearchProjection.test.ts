import type { ThreadRoute } from "@octant/contracts/thread-route";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts";
import { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import { writeFolderlessContent } from "./folderlessThreadProjection";
import { Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { rebuildProjection } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite } from "./sqlitePort";
import {
  MAX_THREAD_SEARCH_TOOL_TEXT,
  ThreadSearchProjection,
  searchThreads,
  type ThreadSearchVisibleThread,
} from "./threadSearchProjection";

const directories: Array<string> = [];
const now = "2026-11-14T10:00:00.000Z";
const later = "2026-11-14T11:00:00.000Z";
const latest = "2026-11-14T12:00:00.000Z";
const ids = {
  actor: "85000000-0000-4000-8000-000000000001",
  correlation: "85000000-0000-4000-8000-000000000002",
  thread: "85000000-0000-4000-8000-000000000003",
  otherThread: "85000000-0000-4000-8000-000000000004",
  project: "85000000-0000-4000-8000-000000000005",
  binding: "85000000-0000-4000-8000-000000000006",
  checkout: "85000000-0000-4000-8000-000000000007",
  provider: "85000000-0000-4000-8000-000000000008",
  session: "85000000-0000-4000-8000-000000000009",
  terminal: "85000000-0000-4000-8000-00000000000a",
  folderThread: "85000000-0000-4000-8000-00000000000b",
  workRequest: "85000000-0000-4000-8000-00000000000c",
  folderTurn: "85000000-0000-4000-8000-00000000000d",
  canvas: "85000000-0000-4000-8000-00000000000e",
} as const;
const operation = (index: number) =>
  `85000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`;
const repositoryId = `repo_${"a".repeat(64)}`;
const code = (threadId: string, updatedAt = now): ThreadSearchVisibleThread => ({
  mode: "code",
  threadId,
  updatedAt,
});

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("search across modes", () => {
  it("finds every word of a search in any order, and a quoted phrase only as written", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Release prep", now);
      store.turn(ids.thread, operation(1), "Why does the parser drop the last token?", []);
      store.turn(ids.thread, operation(2), "The token parser is fine", []);
      const visible = [code(ids.thread)];
      const anchors = (query: string) =>
        searchThreads(store.connection, query, visible, 50).matches.map((match) => match.anchorId);

      expect(anchors("token parser")).toEqual([operation(2), operation(1)]);
      expect(anchors('"token parser"')).toEqual([operation(2)]);
      expect(anchors("parser missing")).toEqual([]);
    } finally {
      store.connection.close();
    }
  });

  it("finds a word split across two streamed reply pieces, and a turn whose words sit in its prompt and its reply", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Lexer", now);
      store.turn(ids.thread, operation(1), "Why is the build red?", [
        "The tokeni",
        "zer was wrong",
      ]);
      const visible = [code(ids.thread)];
      const found = (query: string) =>
        searchThreads(store.connection, query, visible, 50).matches.map((match) => [
          match.field,
          match.snippet,
        ]);

      expect(found("tokenizer")).toEqual([["reply", "The tokenizer was wrong"]]);
      expect(found("build tokenizer")).toEqual([["prompt", "Why is the build red?"]]);
      expect(found("build lexer")).toEqual([]);
    } finally {
      store.connection.close();
    }
  });

  it("carries an excerpt on past the place where a streamed piece ends, and stops at the excerpt's own length", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Greeting", now);
      store.turn(ids.thread, operation(1), "Hi", [
        "Merry Christmas! 🎄 H",
        "ope the first day",
        " was kind to you.",
      ]);
      store.turn(ids.thread, operation(2), "Again", ["Snowfall begins. ", "word ".repeat(200)]);
      const visible = [code(ids.thread)];
      const excerpt = (query: string) =>
        searchThreads(store.connection, query, visible, 50).matches.map((match) => match.snippet);

      expect(excerpt("christmas")).toEqual([
        "Merry Christmas! 🎄 Hope the first day was kind to you.",
      ]);
      expect(excerpt("snowfall")[0]).toHaveLength(160);
    } finally {
      store.connection.close();
    }
  });

  it("matches thread titles first, then messages, then what tools did", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Flaky checkout test", now);
      store.thread(ids.otherThread, "Unrelated", later);
      store.turn(ids.otherThread, operation(1), "Look at the checkout page", []);
      store.turn(ids.otherThread, operation(2), "Run the suite", []);
      store.toolActivity(ids.otherThread, operation(2), 2, "Read", "src/checkout.ts");

      const result = searchThreads(
        store.connection,
        "checkout",
        [code(ids.thread, now), code(ids.otherThread, later)],
        50,
      );

      expect(result.matches.map((match) => [match.threadId, match.field, match.anchorId])).toEqual([
        [ids.thread, "title", ""],
        [ids.otherThread, "prompt", operation(1)],
        [ids.otherThread, "tool", operation(2)],
      ]);
      expect(result.matches[0]?.matchRanges).toEqual([{ start: 6, end: 14 }]);
    } finally {
      store.connection.close();
    }
  });

  it("lists one thread's matches from its first turn to its last when asked, whatever kind of text matched", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Notes", now);
      store.turn(ids.thread, operation(1), "First", []);
      store.toolActivity(ids.thread, operation(1), 2, "Read", "needle.ts");
      store.turn(ids.thread, operation(3), "Second", ["a needle in the reply"]);
      store.turn(ids.thread, operation(4), "Third", []);
      store.toolActivity(ids.thread, operation(4), 2, "Read", "needle.ts");
      const anchors = (order?: "turn") =>
        searchThreads(store.connection, "needle", [code(ids.thread)], 50, order).matches.map(
          (match) => match.anchorId,
        );

      // Message matches come before tool matches, so turn order is not the default.
      expect(anchors()).not.toEqual([operation(1), operation(3), operation(4)]);
      expect(anchors("turn")).toEqual([operation(1), operation(3), operation(4)]);
    } finally {
      store.connection.close();
    }
  });

  it("finds a command's terminal output, keeps only its newest text, and follows a redraw", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Build", now);
      store.turn(ids.thread, operation(1), "Run the build", []);
      store.terminal(ids.thread, operation(1), 2, "compiling...\n");
      store.terminal(ids.thread, operation(1), 3, "error TS2345: Argument of type");
      const visible = [code(ids.thread)];
      const fields = (query: string) =>
        searchThreads(store.connection, query, visible, 50).matches.map((match) => match.field);

      expect(fields("TS2345")).toEqual(["tool"]);
      store.terminal(ids.thread, operation(1), 4, "all clear", true);
      expect(fields("TS2345")).toEqual([]);
      expect(fields("all clear")).toEqual(["tool"]);

      store.terminal(
        ids.thread,
        operation(1),
        5,
        `oldest marker ${"x".repeat(MAX_THREAD_SEARCH_TOOL_TEXT)}`,
      );
      store.terminal(ids.thread, operation(1), 6, " newest marker");
      expect(fields("oldest marker")).toEqual([]);
      expect(fields("newest marker")).toEqual(["tool"]);
    } finally {
      store.connection.close();
    }
  });

  it("searches Work and Code together and names each hit's mode and turn", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Code side", now);
      store.turn(ids.thread, operation(1), "Ship the quarterly report", []);
      store.folderThread(ids.folderThread, "Work side", later);
      store.folderTurn(ids.folderThread, ids.workRequest, ids.folderTurn, "Draft it", {
        response: "The quarterly report is attached",
        wroteFiles: ["reports/q3.md"],
      });
      const visible: ReadonlyArray<ThreadSearchVisibleThread> = [
        code(ids.thread, now),
        { mode: "work", threadId: ids.folderThread, updatedAt: later },
      ];

      expect(
        searchThreads(store.connection, "quarterly report", visible, 50).matches.map((match) => [
          match.mode,
          match.field,
          match.anchorId,
        ]),
      ).toEqual([
        ["work", "reply", ids.folderTurn],
        ["code", "prompt", operation(1)],
      ]);
      expect(
        searchThreads(store.connection, "q3.md", visible, 50).matches.map((match) => match.field),
      ).toEqual(["tool"]);
    } finally {
      store.connection.close();
    }
  });

  it("returns only threads the caller may see, counts only those toward the cap, and reads short words", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Go mod tidy", latest);
      store.thread(ids.otherThread, "Go vet", later);
      store.turn(ids.thread, operation(1), "Reach 100% coverage on snake_case", []);

      const mine = [code(ids.thread, latest)];
      expect(searchThreads(store.connection, "go", mine, 50).matches).toHaveLength(1);
      expect(
        searchThreads(store.connection, "go", [...mine, code(ids.otherThread, later)], 1).truncated,
      ).toBe(true);
      expect(searchThreads(store.connection, "go", [], 50).matches).toEqual([]);
      expect(searchThreads(store.connection, "%", mine, 50).matches).toHaveLength(1);
      expect(searchThreads(store.connection, "_", mine, 50).matches).toHaveLength(1);
      expect(searchThreads(store.connection, '"', mine, 50).matches).toEqual([]);
    } finally {
      store.connection.close();
    }
  });

  it("finds a measured visual in its own turn after replay, ignoring markup and retired text", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Forecast", now);
      store.turn(ids.thread, operation(1), "Chart", []);
      store.thread(ids.otherThread, "Unrelated", now);
      store.turn(ids.otherThread, operation(2), "Interleaved", []);
      const blocks = [
        {
          blockId: "inline-visual",
          kind: "design",
          size: "document",
          title: "Growth",
          frames: [
            { frameId: "page", title: "Chart", html: "<p class='invisible-marker'>Chart</p>" },
          ],
        },
      ];
      store.canvas(1, "Growth", blocks, "Ninety percent increase", operation(1));
      store.turn(ids.thread, operation(3), "Next question", []);
      const visible = [code(ids.thread)];
      const find = (query: string) =>
        searchThreads(store.connection, query, visible, 50, "turn").matches;
      const expected = [
        expect.objectContaining({
          field: "canvas",
          anchorId: ids.canvas,
          visualTurnId: operation(1),
          snippet: expect.stringContaining("Ninety percent"),
        }),
      ];
      expect(find("ninety")).toEqual(expected);
      expect(find("invisible-marker")).toEqual([]);
      expect(
        searchThreads(store.connection, "ninety", [code(ids.otherThread)], 50).matches,
      ).toEqual([]);
      const projection = store.registries.projections.get("thread-search");
      if (projection === undefined) throw new Error("Thread search must be registered");
      rebuildProjection({
        connection: store.connection,
        journal: store.journal,
        projection,
        clock: () => now,
      });
      expect(find("ninety")).toEqual(expected);
      store.canvas(2, "Growth", blocks);
      expect(find("ninety")).toEqual([]);
      expect(find("growth")[0]?.visualTurnId).toBeUndefined();
    } finally {
      store.connection.close();
    }
  });

  it("keeps a visual as a standalone Artifact when its turn is rewound, including after replay", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Forecast", now);
      store.turn(ids.thread, operation(1), "Earlier question", []);
      store.turn(ids.thread, operation(2), "Chart this", []);
      store.canvas(1, "Sales", [], "Revenue outlook", operation(2));
      const find = () => searchThreads(store.connection, "revenue", [code(ids.thread)], 10).matches;
      const hit = { field: "canvas", anchorId: ids.canvas };
      expect(find()).toMatchObject([{ ...hit, visualTurnId: operation(2) }]);
      store.rewind(ids.thread, operation(3), operation(2), "files");
      expect(find()).toMatchObject([{ ...hit, visualTurnId: operation(2) }]);
      store.rewind(ids.thread, operation(4), operation(2), "conversation");
      expect(find()).toMatchObject([hit]);
      expect(find()[0]).not.toHaveProperty("visualTurnId");
      store.turn(ids.thread, operation(5), "Later question", []);
      const projection = store.registries.projections.get("thread-search");
      if (projection === undefined) throw new Error("Thread search must be registered");
      rebuildProjection({
        connection: store.connection,
        journal: store.journal,
        projection,
        clock: () => now,
      });
      expect(find()).toMatchObject([hit]);
      expect(find()[0]).not.toHaveProperty("visualTurnId");
    } finally {
      store.connection.close();
    }
  });

  it.each([
    ["the earlier turn that published a delayed visual", operation(1), operation(1)],
    ["a legacy visual without a recorded turn", undefined, undefined],
    ["a turn from a different thread", operation(3), undefined],
  ] as const)(
    "anchors only to the recorded prompt in the same thread for %s",
    (_, source, expected) => {
      const store = openStore();
      try {
        store.thread(ids.thread, "Forecast", now);
        store.thread(ids.otherThread, "Unrelated", now);
        store.turn(ids.thread, operation(1), "Chart this", []);
        store.turn(ids.thread, operation(2), "Later question", []);
        store.turn(ids.otherThread, operation(3), "Unrelated question", []);
        store.canvas(1, "Sales", [], source === undefined ? "Revenue" : undefined, source);
        const hits = searchThreads(store.connection, "sales", [code(ids.thread)], 10).matches;
        expect(hits).toMatchObject([{ field: "canvas", anchorId: ids.canvas }]);
        expect(hits[0]?.visualTurnId).toBe(expected);
      } finally {
        store.connection.close();
      }
    },
  );

  it("finds a Canvas by its title and block text under the thread that made it, and its newest version replaces its words", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Launch", now);
      store.canvas(1, "Launch plan", [
        { blockId: "intro", kind: "rich-text", text: "Ship the pricing page on Friday." },
      ]);
      const visible = [code(ids.thread)];
      const found = (query: string) =>
        searchThreads(store.connection, query, visible, 50).matches.map((match) => [
          match.field,
          match.anchorId,
        ]);

      expect(found("pricing friday")).toEqual([["canvas", ids.canvas]]);
      expect(searchThreads(store.connection, "pricing", visible, 50).matches[0]?.canvasTitle).toBe(
        "Launch plan",
      );
      expect(found("launch plan")).toEqual([["canvas", ids.canvas]]);
      // A block's kind is structure, not words the Canvas shows.
      expect(found("rich-text")).toEqual([]);

      store.canvas(2, "Launch plan", [
        { blockId: "intro", kind: "rich-text", text: "Ship the pricing page on Monday." },
      ]);
      expect(found("friday")).toEqual([]);
      expect(found("monday")).toEqual([["canvas", ids.canvas]]);
      expect(searchThreads(store.connection, "monday", [], 50).matches).toEqual([]);
    } finally {
      store.connection.close();
    }
  });

  it("finds a thread by the earlier conversation its adopted session imported, marks the hit imported, and survives a rewind and a rebuild", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Adopted", now);
      store.importedHistory(ids.thread, [
        { role: "person", text: "Migrate the billing tables" },
        { role: "agent", text: "Wrote the billing migration.", tools: ["apply_patch"] },
      ]);
      store.turn(ids.thread, operation(1), "carry on", []);
      store.rewind(ids.thread, operation(2), operation(1), "conversation");
      const visible = [code(ids.thread)];
      const answer = () =>
        searchThreads(store.connection, "billing migration", visible, 50).matches.map((match) => ({
          field: match.field,
          anchorId: match.anchorId,
          imported: match.imported,
        }));

      expect(answer()).toEqual([{ field: "reply", anchorId: "", imported: true }]);
      expect(
        searchThreads(store.connection, "apply_patch", visible, 50).matches.map((m) => m.field),
      ).toEqual(["tool"]);
      const projection = store.registries.projections.get("thread-search");
      if (projection === undefined) throw new Error("Thread search must be registered");
      rebuildProjection({
        connection: store.connection,
        journal: store.journal,
        projection,
        clock: () => now,
      });
      expect(answer()).toEqual([{ field: "reply", anchorId: "", imported: true }]);
    } finally {
      store.connection.close();
    }
  });

  it("finds a text thread by words the person steered into its running turn", () => {
    const store = openStore();
    try {
      const folderlessThread = "85000000-0000-4000-8000-0000000003b0";
      const folderlessTurn = "85000000-0000-4000-8000-0000000003c0";
      store.folderlessTurn(folderlessThread, folderlessTurn, "Plan the index");
      store.steered("chat", folderlessThread, folderlessTurn, 5, "Prefer a partial index");
      const visible: ReadonlyArray<ThreadSearchVisibleThread> = [
        { mode: "chat", threadId: folderlessThread, updatedAt: now },
      ];
      const found = (query: string) =>
        searchThreads(store.connection, query, visible, 50).matches.map((match) => [
          match.mode,
          match.field,
        ]);

      expect(found("partial")).toEqual([["chat", "prompt"]]);
      expect(found("Plan")).toEqual([["chat", "prompt"]]);
    } finally {
      store.connection.close();
    }
  });

  it("finds what the person sent into a running folder or checkout turn, until a rewind removes the turn, and rebuilds to the same index", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Migration", now);
      store.turn(ids.thread, operation(1), "Add the index", ["Added it."]);
      store.steered("code", ids.thread, operation(1), 1, "Skip the backfill please");
      // Two identical corrections are two messages, not one read again.
      store.steered("code", ids.thread, operation(1), 2, "Skip the backfill please");
      store.folderThread(ids.folderThread, "Report", later);
      store.folderTurn(ids.folderThread, ids.workRequest, ids.folderTurn, "Draft it", {
        response: "Drafted.",
        wroteFiles: [],
      });
      store.steered("work", ids.folderThread, ids.workRequest, 3, "Leave out the appendix");
      // A record naming a turn the index never saw is filed nowhere.
      store.steered("code", ids.thread, operation(9), 4, "Orphaned appendix note");
      const visible: ReadonlyArray<ThreadSearchVisibleThread> = [
        code(ids.thread),
        { mode: "work", threadId: ids.folderThread, updatedAt: later },
      ];
      const found = (query: string) =>
        searchThreads(store.connection, query, visible, 50).matches.map((match) => [
          match.mode,
          match.field,
          match.anchorId,
        ]);

      expect(found("backfill")).toEqual([["code", "prompt", operation(1)]]);
      expect(found("appendix")).toEqual([["work", "prompt", ids.folderTurn]]);
      const rows = () =>
        store.connection
          .prepare("SELECT doc_key, body FROM thread_search_document ORDER BY doc_key")
          .all();
      const before = rows();
      const projection = store.registries.projections.get("thread-search");
      if (projection === undefined) throw new Error("Thread search must be registered");
      rebuildProjection({
        connection: store.connection,
        journal: store.journal,
        projection,
        clock: () => now,
      });
      expect(rows()).toEqual(before);

      store.rewind(ids.thread, operation(2), operation(1), "conversation");
      expect(found("backfill")).toEqual([]);
    } finally {
      store.connection.close();
    }
  });

  it("drops turns a rewind removed and rebuilds to the same index", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Rewound", now);
      store.turn(ids.thread, operation(1), "first deploy step", ["deploy reply one"]);
      store.turn(ids.thread, operation(2), "second deploy step", ["deploy reply two"]);
      store.rewind(ids.thread, operation(3), operation(2), "conversation");
      store.turn(ids.thread, operation(4), "deploy again", []);
      const visible = [code(ids.thread)];
      const answer = () =>
        searchThreads(store.connection, "deploy", visible, 50).matches.map(
          (match) => match.anchorId,
        );

      expect(answer()).toEqual([operation(4), operation(1)]);
      const rows = () =>
        store.connection
          .prepare("SELECT doc_key, body FROM thread_search_document ORDER BY doc_key")
          .all();
      const before = rows();
      const projection = store.registries.projections.get("thread-search");
      if (projection === undefined) throw new Error("Thread search must be registered");
      rebuildProjection({
        connection: store.connection,
        journal: store.journal,
        projection,
        clock: () => now,
      });
      expect(rows()).toEqual(before);
      expect(answer()).toEqual([operation(4), operation(1)]);
    } finally {
      store.connection.close();
    }
  });

  it("a rebuild produces the same search rows as batched flushes", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Batched", now);
      const capped = Array.from({ length: 260 }, (_, index) => `part ${index} `);
      store.turn(ids.thread, operation(1), "a long deploy reply", capped);
      const visible = [code(ids.thread)];
      // One flush in the middle, so the bursts land in more than one batch;
      // it holds more of the turn's bursts than the 256 the index keeps.
      expect(searchThreads(store.connection, "deploy", visible, 50).matches).not.toEqual([]);
      store.turn(ids.thread, operation(2), "second deploy step", ["deploy reply two"]);
      store.terminal(ids.thread, operation(2), 3, "compiling...");
      store.terminal(ids.thread, operation(2), 4, "edited output", true);
      store.rewind(ids.thread, operation(3), operation(2), "conversation");
      store.folderlessTurn(ids.otherThread, operation(4), "chat about deploy");
      store.folderlessThreadDeleted(ids.otherThread, 2);
      // Two turns stream at once into one flush; each burst is led in by the
      // end of its own turn's burst before it.
      store.turn(ids.thread, operation(5), "first interleaved", []);
      store.turn(ids.thread, operation(6), "second interleaved", []);
      for (let part = 1; part <= 6; part += 1) {
        store.burst(ids.thread, operation(5), part, `first ${part} deploy `);
        store.burst(ids.thread, operation(6), part, `second ${part} deploy `);
      }
      // SQLite's substr from the end counts only the text before a NUL, so a
      // burst holding one leads the next in with what comes before it.
      store.turn(ids.thread, operation(7), "nul deploy", [
        `${"a".repeat(100)}\0${"b".repeat(10)}`,
        "after the nul deploy",
      ]);
      expect(searchThreads(store.connection, "deploy", visible, 50).matches).not.toEqual([]);
      const rows = () =>
        [
          "SELECT * FROM thread_search_document ORDER BY doc_key",
          "SELECT * FROM thread_search_part ORDER BY 1, 2",
          "SELECT * FROM checkout_transcript_search_projection ORDER BY operation_id, content_role",
          "SELECT * FROM checkout_transcript_reply_part_projection ORDER BY operation_id, sequence",
        ].map((sql) => store.connection.prepare(sql).all());
      const batched = rows();
      for (const name of ["thread-search", "code-transcript-search"]) {
        const projection = store.registries.projections.get(name);
        if (projection === undefined) throw new Error(`${name} must be registered`);
        rebuildProjection({
          connection: store.connection,
          journal: store.journal,
          projection,
          clock: () => now,
        });
      }
      expect(rows()).toEqual(batched);
    } finally {
      store.connection.close();
    }
  });

  it("indexes a persisted legacy checkout thread missing outcomeKind and preserves its Canvas across rewinds", () => {
    const store = openStore();
    try {
      const legacyThreadId = "84000000-0000-4000-8000-000000000999";
      const projection = new ThreadSearchProjection();
      const op1 = "84000000-0000-4000-8000-000000000901";
      const rewindOp = "84000000-0000-4000-8000-000000000902";

      // Simulate a historical checkout thread event written before deliveryTarget.outcomeKind existed.
      store.connection
        .prepare(`
          INSERT INTO event_journal (
            event_id, stream, aggregate_id, aggregate_version,
            event_name, event_version, correlation_id, causation_id,
            actor_kind, actor_id, occurred_at, payload_json
          ) VALUES (?, 'thread.checkout', ?, 1, 'thread.created@1', 1, ?, NULL, 'system', ?, ?, ?)
        `)
        .run(
          "84000000-0000-4000-8000-000000009001",
          legacyThreadId,
          ids.correlation,
          ids.actor,
          now,
          JSON.stringify({
            kind: "thread-created",
            thread: {
              id: legacyThreadId,
              projectId: ids.project,
              bindingRevisionId: ids.binding,
              repositoryId,
              checkoutId: ids.checkout,
              title: "Legacy checkout migration",
              lifecycle: "active",
              providerInstanceId: ids.provider,
              modelId: "model-a",
              executionPolicy: "approval-gated",
              permissionPersistence: "current-session",
              deliveryTarget: {
                branchIntent: "feature/legacy",
                remoteName: "origin",
                proposedBaseRepository: "octocat/octant",
                proposedBaseBranch: "main",
                confirmedAt: now,
              },
              version: 1,
              createdAt: now,
              updatedAt: now,
            },
          }),
        );

      store.thread(ids.thread, "Active thread", now);
      store.turn(ids.thread, op1, "Draft the chart", ["Chart created"]);
      store.canvas(1, "Quarterly architecture diagram", [
        { blockId: "intro", kind: "rich-text", text: "Keep this artifact searchable after rewind" },
      ]);
      store.rewind(ids.thread, rewindOp, op1, "conversation");

      rebuildProjection({
        connection: store.connection,
        journal: store.journal,
        projection,
        clock: () => now,
      });

      const visible = [code(legacyThreadId), code(ids.thread)];
      const legacyMatches = searchThreads(
        store.connection,
        "Legacy checkout migration",
        visible,
        10,
      );
      expect(legacyMatches.matches.map((match) => match.threadId)).toContain(legacyThreadId);

      const canvasMatches = searchThreads(
        store.connection,
        "Quarterly architecture diagram",
        visible,
        10,
      );
      expect(canvasMatches.matches.map((match) => match.threadId)).toContain(ids.thread);

      const rewoundTurnMatches = searchThreads(store.connection, "Draft the chart", visible, 10);
      expect(rewoundTurnMatches.matches).toEqual([]);
    } finally {
      store.connection.close();
    }
  });
});

function openStore() {
  const directory = mkdtempSync(join(tmpdir(), "octant-thread-search-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock: () => now,
  });
  const evidence = new CodeEvidenceStore({ connection, clock: () => now });
  let eventIndex = 0;
  const append = (
    aggregate: { readonly aggregateType: string; readonly aggregateId: string },
    expectedVersion: number,
    eventName: string,
    payload: unknown,
  ) => {
    eventIndex += 1;
    journal.append({
      aggregate,
      expectedVersion,
      events: [
        {
          eventId: `84000000-0000-4000-8000-${String(eventIndex).padStart(12, "0")}`,
          eventName,
          eventVersion: 1,
          correlationId: ids.correlation,
          actor: { kind: "system", actorId: ids.actor },
          occurredAt: now,
          payload,
        },
      ],
    });
  };
  const frame = (threadId: string, operationId: string, cursor: number, event: unknown) =>
    append(
      { aggregateType: "code-operation", aggregateId: operationId },
      cursor - 1,
      "thread.checkout.operation-event-recorded@1",
      { threadId, operationId, cursor, occurredAt: now, event },
    );
  return {
    connection,
    journal,
    registries,
    thread(threadId: string, title: string, updatedAt: string) {
      append({ aggregateType: "thread.checkout", aggregateId: threadId }, 0, "thread.created@1", {
        kind: "thread-created",
        thread: {
          id: threadId,
          projectId: ids.project,
          bindingRevisionId: ids.binding,
          repositoryId,
          checkoutId: ids.checkout,
          title,
          lifecycle: "active",
          providerInstanceId: ids.provider,
          modelId: "model-a",
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
          deliveryTarget: {
            branchIntent: "feature/search",
            remoteName: "origin",
            proposedBaseRepository: "octocat/octant",
            proposedBaseBranch: "main",
            outcomeKind: "opened-pr",
            confirmedAt: now,
          },
          version: 1,
          createdAt: now,
          updatedAt,
        },
      });
    },
    importedHistory(
      threadId: string,
      messages: ReadonlyArray<{
        readonly role: "person" | "agent";
        readonly text: string;
        readonly tools?: ReadonlyArray<string>;
      }>,
    ) {
      append(
        { aggregateType: "native-session-history", aggregateId: threadId },
        0,
        "native-session.history-imported@1",
        {
          threadId,
          mode: "code",
          providerInstanceId: ids.provider,
          nativeSessionId: "outside-session",
          history: { status: "imported", messages },
        },
      );
    },
    turn(threadId: string, operationId: string, prompt: string, reply: ReadonlyArray<string>) {
      frame(threadId, operationId, 1, {
        kind: "conversation-turn-started",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        sessionId: ids.session,
        prompt: evidence.put(prompt),
      });
      reply.forEach((part, index) => this.burst(threadId, operationId, index + 1, part));
    },
    /** The reply's `part`-th streamed burst (counted from 1), as one journal append. */
    burst(threadId: string, operationId: string, part: number, text: string) {
      frame(threadId, operationId, part + 1, {
        kind: "provider-content",
        channel: "message",
        content: evidence.put(text),
      });
    },
    rewind(
      threadId: string,
      operationId: string,
      fromOperationId: string,
      scope: "files" | "conversation",
    ) {
      frame(threadId, operationId, 1, {
        kind: "operation-result",
        result: {
          kind: "thread-rewound",
          operationId,
          fromOperationId,
          scope,
          removedTurns: scope === "files" ? 0 : 1,
          files: "not-requested",
        },
      });
    },
    canvas(
      sequence: number,
      title: string,
      blocks: ReadonlyArray<Record<string, unknown>>,
      renderedText?: string,
      visualTurnId?: string,
    ) {
      const version = {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        canvasId: ids.canvas,
        versionId: `85000000-0000-4000-8000-0000000002${String(sequence).padStart(2, "0")}`,
        sequence,
        definition: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          title,
          provenance: {
            mode: "code",
            hostId: "local",
            projectId: ids.project,
            threadId: ids.thread,
            actor: { kind: "system", actorId: ids.actor },
            providerInstanceId: ids.provider,
            modelId: "model-a",
            createdAt: now,
          },
          sourceManifest: [],
          blocks: blocks.map((block) => ({ schemaVersion: CANVAS_SCHEMA_VERSION, ...block })),
        },
        createdBy: { kind: "system", actorId: ids.actor },
        createdAt: now,
      };
      append(
        { aggregateType: "canvas", aggregateId: ids.canvas },
        sequence - 1,
        sequence === 1 ? "canvas.created@1" : "canvas.version-appended@1",
        {
          canvasId: ids.canvas,
          version,
          ...(renderedText === undefined ? {} : { renderedText }),
          ...(visualTurnId === undefined ? {} : { visualTurnId }),
        },
      );
    },
    toolActivity(
      threadId: string,
      operationId: string,
      cursor: number,
      name: string,
      summary: string,
    ) {
      frame(threadId, operationId, cursor, {
        kind: "tool-activity",
        toolCallId: `call-${cursor}`,
        toolName: name,
        state: "completed",
        summary,
      });
    },
    terminal(
      threadId: string,
      operationId: string,
      cursor: number,
      output: string,
      replace = false,
    ) {
      frame(threadId, operationId, cursor, {
        kind: "terminal-output",
        terminalId: ids.terminal,
        content: evidence.put(output),
        replace,
      });
    },
    folderlessTurn(threadId: string, turnId: string, prompt: string) {
      const contentId = "85000000-0000-4000-8000-0000000003a0";
      const digest = createHash("sha256").update(prompt).digest("hex");
      append({ aggregateType: "thread.text", aggregateId: threadId }, 0, "thread.created@1", {
        kind: "thread-created",
        thread: {
          id: threadId,
          title: "Chat about indexes",
          lifecycle: "active",
          providerInstanceId: ids.provider,
          modelId: "model-a",
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Be calm.",
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
      });
      eventIndex += 1;
      journal.append(
        {
          aggregate: { aggregateType: "thread.text", aggregateId: threadId },
          expectedVersion: 1,
          events: [
            {
              eventId: `84000000-0000-4000-8000-${String(eventIndex).padStart(12, "0")}`,
              eventName: "thread.text.turn-created@1",
              eventVersion: 1,
              correlationId: ids.correlation,
              actor: { kind: "system", actorId: ids.actor },
              occurredAt: now,
              payload: {
                kind: "turn-created",
                turn: {
                  id: turnId,
                  threadId,
                  sequence: 1,
                  userMessageRef: { contentId, digest, byteLength: prompt.length },
                  attachmentIds: [],
                  attempts: [],
                  createdAt: now,
                },
              },
            },
          ],
        },
        {
          beforeEvents(inner) {
            writeFolderlessContent(inner, {
              contentId,
              threadId,
              role: "user",
              body: prompt,
              digest,
              byteLength: prompt.length,
            });
          },
        },
      );
    },
    folderlessThreadDeleted(threadId: string, expectedVersion: number) {
      append(
        { aggregateType: "thread.text", aggregateId: threadId },
        expectedVersion,
        "thread.text.deleted@1",
        {
          kind: "deleted",
          threadId,
          deletedAt: now,
        },
      );
    },
    steered(mode: ThreadRoute, threadId: string, turnKey: string, index: number, body: string) {
      append(
        {
          aggregateType: "thread-message-steering",
          aggregateId: `86000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
        },
        0,
        "thread.message-steered@1",
        {
          kind: "thread-message-steered",
          mode,
          threadId,
          turnKey,
          messageId: `86000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`,
          body,
          steeredAt: now,
        },
      );
    },
    folderThread(threadId: string, title: string, updatedAt: string) {
      append({ aggregateType: "thread.folder", aggregateId: threadId }, 0, "thread.created@1", {
        kind: "thread-created",
        thread: {
          id: threadId,
          projectId: ids.project,
          title,
          lifecycle: "active",
          providerInstanceId: ids.provider,
          modelId: "model-a",
          version: 1,
          createdAt: now,
          updatedAt,
        },
      });
    },
    folderTurn(
      threadId: string,
      requestId: string,
      turnId: string,
      prompt: string,
      update: { readonly response?: string; readonly wroteFiles?: ReadonlyArray<string> },
    ) {
      append(
        { aggregateType: "work-turn", aggregateId: requestId },
        0,
        "thread.folder.turn-accepted@1",
        {
          kind: "turn-accepted",
          requestId,
          threadId,
          turnId,
          projectId: ids.project,
          authority: {
            hostId: "local",
            projectId: ids.project,
            bindingRevisionId: ids.binding,
            workingDirectory: ".",
            confinementPosture: "project-root-confined",
            providerInstanceId: ids.provider,
            modelId: "model-a",
          },
          providerSessionId: ids.session,
          prompt,
          capabilities: {
            workspace: "project-backed",
            confinement: "project-root-confined",
            shell: "denied",
            git: "denied",
            worktree: "denied",
            pullRequest: "denied",
            code: "denied",
          },
          acceptedAt: now,
        },
      );
      append(
        { aggregateType: "work-turn", aggregateId: requestId },
        1,
        "thread.folder.turn-updated@1",
        {
          kind: "turn-updated",
          requestId,
          threadId,
          turnId,
          status: "completed",
          ...(update.response === undefined ? {} : { response: update.response }),
          ...(update.wroteFiles === undefined
            ? {}
            : { wroteFiles: { paths: update.wroteFiles, truncated: false } }),
          updatedAt: now,
        },
      );
    },
  };
}
