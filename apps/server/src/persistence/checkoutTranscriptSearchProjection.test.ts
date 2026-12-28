import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decodeProjectId, decodeThreadRetentionThreadId } from "@octant/contracts";
import { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import { projectReportsReader } from "../checkout/projectReports";
import { createStatementCounter } from "../scale/statementCounter.test-support";
import { visitorThreadSource } from "../hub/visitorThreadSources";
import { searchCheckoutTranscript } from "./checkoutTranscriptSearchProjection";
import { Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { rebuildProjection } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import { erasePurgedThread } from "./threadPurge";
import { searchThreads } from "./threadSearchProjection";

const directories: Array<string> = [];
const now = "2026-11-14T10:00:00.000Z";
const later = "2026-11-14T11:00:00.000Z";
const ids = {
  actor: "84000000-0000-4000-8000-000000000001",
  correlation: "84000000-0000-4000-8000-000000000002",
  thread: "84000000-0000-4000-8000-000000000003",
  otherThread: "84000000-0000-4000-8000-000000000004",
  project: "84000000-0000-4000-8000-000000000005",
  binding: "84000000-0000-4000-8000-000000000006",
  checkout: "84000000-0000-4000-8000-000000000007",
  provider: "84000000-0000-4000-8000-000000000008",
  session: "84000000-0000-4000-8000-000000000009",
} as const;
const operation = (index: number) =>
  `84000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`;
const repositoryId = `repo_${"a".repeat(64)}`;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("Code message search", () => {
  it("a search matches a word that straddles two bursts", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Parser fix", now);
      store.turn(ids.thread, operation(1), "Fix the parser", ["The tokeni", "zer was wrong"]);

      const result = searchCheckoutTranscript(store.connection, "Tokenizer", new Set([ids.thread]));

      expect(result.truncated).toBe(false);
      expect(result.matches).toEqual([
        {
          threadId: ids.thread,
          operationId: operation(1),
          snippet: "The tokenizer was wrong",
          matchRanges: [{ start: 4, end: 13 }],
        },
      ]);
    } finally {
      store.connection.close();
    }
  });

  it("matches each turn once, leaves out threads the caller may not list, and counts only listed matches toward the cap", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Parser fix", later);
      store.thread(ids.otherThread, "Other", now);
      store.turn(ids.thread, operation(1), "Look at the parser", ["The parser is fixed"]);
      store.turn(ids.thread, operation(2), "And the parser tests", []);
      store.turn(ids.otherThread, operation(3), "parser elsewhere", []);

      const visible = new Set([ids.thread]);
      const all = searchCheckoutTranscript(store.connection, "parser", visible);
      expect(all.matches.map((match) => [String(match.operationId), match.snippet])).toEqual([
        [operation(1), "Look at the parser"],
        [operation(2), "And the parser tests"],
      ]);
      expect(all.truncated).toBe(false);
      expect(searchCheckoutTranscript(store.connection, "parser", visible, 1).truncated).toBe(true);
      expect(searchCheckoutTranscript(store.connection, "parser", new Set()).matches).toEqual([]);
    } finally {
      store.connection.close();
    }
  });

  it("gives a visitor a Code reply whole only once its turn's work record says completed", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Shared", now);
      store.turn(ids.thread, operation(1), "First", ["Stopped halfway"]);
      store.turn(ids.thread, operation(2), "Second", ["Finished entirely"]);
      store.turn(ids.thread, operation(3), "Third", ["Parked mid"]);
      const record = store.connection.prepare(`
        INSERT INTO checkout_runtime_projection (
          runtime_work_id, thread_id, work_kind, state, schema_version, work_json,
          aggregate_version, updated_at, last_sequence
        ) VALUES (?, ?, 'provider-turn', ?, 1, '{}', 1, ?, 1)
      `);
      record.run(operation(1), ids.thread, "interrupted", now);
      record.run(operation(2), ids.thread, "completed", now);
      record.run(operation(3), ids.thread, "waiting", now);
      const read = visitorThreadSource(
        () => store.connection,
        () => ({}),
      ).read("code", ids.thread);

      expect(
        read.status === "found" &&
          read.messages.filter((message) => message.role === "agent").map(({ text }) => text),
      ).toEqual(["Stopped ", "Finished entirely", "Parked "]);
    } finally {
      store.connection.close();
    }
  });

  it("gives a visitor another thread's message as that thread's, in its own words", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Shared", now);
      store.turn(ids.thread, operation(1), "Fix the parser", []);
      store.turn(ids.thread, operation(2), "From thread 8f2c: Run the tests", [], {
        kind: "thread",
        threadId: ids.otherThread,
        textAt: { start: 18, end: 31 },
      });
      const read = visitorThreadSource(
        () => store.connection,
        () => ({}),
      ).read("code", ids.thread);

      expect(read.status === "found" && read.messages).toEqual([
        { role: "person", text: "Fix the parser" },
        { role: "agent", text: "Another thread:\nRun the tests" },
      ]);
    } finally {
      store.connection.close();
    }
  });

  it("gives a visitor each message sent into a running turn as its own sender's", () => {
    const store = openStore();
    try {
      const framed = `Message from thread ${ids.otherThread} on "Office laptop":\nRun the tests`;
      const agent = {
        kind: "computer",
        threadId: ids.otherThread,
        computer: "Office laptop",
        textAt: { start: framed.length - "Run the tests".length, end: framed.length },
      };
      store.thread(ids.thread, "Shared", now);
      store.turn(ids.thread, operation(1), "Fix the parser", ["On it."]);
      store.steered("code", ids.thread, operation(1), 1, framed, agent);
      store.steered("code", ids.thread, operation(1), 2, "Then stop.");
      store.turn(ids.thread, operation(2), framed, [], agent);
      store.steered("code", ids.thread, operation(2), 3, "No, wait for me.");
      store.turn(ids.thread, operation(3), "Continued on Client account.", [], { kind: "wake" });
      const read = visitorThreadSource(
        () => store.connection,
        () => ({}),
      ).read("code", ids.thread);

      expect(read.status === "found" && read.messages).toEqual([
        { role: "person", text: "Fix the parser" },
        { role: "agent", text: "An agent on another computer:\nRun the tests" },
        { role: "person", text: "Then stop." },
        { role: "agent", text: "On it." },
        { role: "agent", text: "An agent on another computer:\nRun the tests" },
        { role: "person", text: "No, wait for me." },
        { role: "agent", text: "Octant:\nCarried this thread on." },
      ]);
    } finally {
      store.connection.close();
    }
  });

  it("WAL frames written per burst at part 200 are within 1.5× of part 2", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Long reply", now);
      store.turn(ids.thread, operation(1), "Write a long answer", []);
      // Automatic checkpoints off: the WAL then holds exactly what was
      // written since the last explicit checkpoint, so its frame count is the
      // burst's own write and does not depend on when SQLite chose to
      // checkpoint.
      store.connection.pragma("wal_autocheckpoint = 0");
      const framesWritten = (part: number) => {
        store.connection.pragma("wal_checkpoint(TRUNCATE)");
        store.burst(ids.thread, operation(1), part, burstText(part));
        const [result] = store.connection.pragma("wal_checkpoint(PASSIVE)") as ReadonlyArray<{
          readonly log: number;
        }>;
        if (result === undefined) throw new Error("wal_checkpoint must report the WAL size");
        return result.log;
      };
      const frames = new Map<number, number>();
      for (let part = 1; part <= 200; part += 1) frames.set(part, framesWritten(part));
      // A B-tree page split adds a few frames to whichever burst triggers
      // it, so each point is the median of ten bursts: parts 2–11 and 191–200.
      const early = medianFrames(frames, 2);
      const late = medianFrames(frames, 191);

      expect(early).toBeGreaterThan(0);
      expect(late).toBeLessThanOrEqual(early * 1.5);
      expect(
        searchCheckoutTranscript(store.connection, "burst 199 ends", new Set([ids.thread])).matches,
      ).toHaveLength(1);
    } finally {
      store.connection.close();
    }
  });

  it("treats LIKE wildcards in the query as text", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Coverage", now);
      store.turn(ids.thread, operation(1), "Reach 100% coverage", []);
      store.turn(ids.thread, operation(2), "Rename the snake_case field", []);
      store.turn(ids.thread, operation(3), "Nothing special here", []);
      const visible = new Set([ids.thread]);

      expect(searchCheckoutTranscript(store.connection, "%", visible).matches).toHaveLength(1);
      expect(searchCheckoutTranscript(store.connection, "_", visible).matches).toHaveLength(1);
      expect(searchCheckoutTranscript(store.connection, "\\", visible).matches).toHaveLength(0);
    } finally {
      store.connection.close();
    }
  });

  it("finds what the person sent into a running turn and rebuilds to the same rows", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Migration", now);
      store.turn(ids.thread, operation(1), "Add the index", ["Added it."]);
      store.steered("code", ids.thread, operation(1), 1, "Skip the Backfill please");
      // A folder thread's record is not this view's, whatever turn it names.
      store.steered("work", ids.thread, operation(1), 2, "Leave out the appendix");
      const visible = new Set([ids.thread]);
      expect(searchCheckoutTranscript(store.connection, "backfill", visible).matches).toMatchObject(
        [
          {
            operationId: operation(1),
            snippet: expect.stringContaining("Skip the Backfill please"),
          },
        ],
      );
      expect(searchCheckoutTranscript(store.connection, "appendix", visible).matches).toEqual([]);
      const rows = () => [
        store.connection
          .prepare(
            "SELECT * FROM checkout_transcript_search_projection ORDER BY operation_id, content_role",
          )
          .all(),
        store.connection
          .prepare(
            "SELECT * FROM checkout_transcript_reply_part_projection ORDER BY operation_id, sequence",
          )
          .all(),
      ];
      const before = rows();
      const projection = store.registries.projections.get("code-transcript-search");
      if (projection === undefined) throw new Error("Code transcript search must be registered");
      rebuildProjection({
        connection: store.connection,
        journal: store.journal,
        projection,
        clock: () => now,
      });
      expect(rows()).toEqual(before);

      store.rewind(ids.thread, operation(2), operation(1), "conversation");
      expect(searchCheckoutTranscript(store.connection, "backfill", visible).matches).toEqual([]);
    } finally {
      store.connection.close();
    }
  });

  it("drops turns a conversation rewind removed, keeps turns sent after it, and rebuilds to the same answer", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Rewound", now);
      store.turn(ids.thread, operation(1), "first deploy step", []);
      store.turn(ids.thread, operation(2), "second deploy step", []);
      store.rewind(ids.thread, operation(3), operation(2), "files");
      store.rewind(ids.thread, operation(4), operation(2), "conversation");
      store.turn(ids.thread, operation(5), "deploy again", []);
      const visible = new Set([ids.thread]);
      const answer = () =>
        searchCheckoutTranscript(store.connection, "deploy", visible).matches.map((match) =>
          String(match.operationId),
        );

      expect(answer()).toEqual([operation(1), operation(5)]);
      const rows = () => [
        store.connection
          .prepare(
            "SELECT * FROM checkout_transcript_search_projection ORDER BY operation_id, content_role",
          )
          .all(),
        store.connection
          .prepare(
            "SELECT * FROM checkout_transcript_reply_part_projection ORDER BY operation_id, sequence",
          )
          .all(),
      ];
      const before = rows();
      const projection = store.registries.projections.get("code-transcript-search");
      if (projection === undefined) throw new Error("Code transcript search must be registered");
      rebuildProjection({
        connection: store.connection,
        journal: store.journal,
        projection,
        clock: () => now,
      });
      expect(rows()).toEqual(before);
      expect(answer()).toEqual([operation(1), operation(5)]);
    } finally {
      store.connection.close();
    }
  });
  it("a search issued right after a streamed burst finds its text", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Streaming", now);
      store.turn(ids.thread, operation(1), "Explain the planner", []);
      store.burst(ids.thread, operation(1), 1, "The quixotic planner reorders joins");
      // Committed, and the search views have not applied it yet.
      expect(pendingReplyParts(store)).toBe(0);

      expect(
        searchCheckoutTranscript(store.connection, "quixotic", new Set([ids.thread])).matches,
      ).toHaveLength(1);
      expect(
        searchThreads(
          store.connection,
          "quixotic",
          [{ mode: "code", threadId: ids.thread, updatedAt: now }],
          50,
        ).matches,
      ).toHaveLength(1);
    } finally {
      store.connection.close();
    }
  });

  it("a purge leaves no searchable text from pending work", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Secret", now);
      store.turn(ids.thread, operation(1), "Keep this private", []);
      store.burst(ids.thread, operation(1), 1, "the zanzibar passphrase");
      expect(pendingReplyParts(store)).toBe(0);

      erasePurgedThread({
        connection: store.connection,
        mode: "code",
        threadId: decodeThreadRetentionThreadId(ids.thread),
      });

      expect(
        searchCheckoutTranscript(store.connection, "zanzibar", new Set([ids.thread])).matches,
      ).toEqual([]);
      expect(
        searchThreads(
          store.connection,
          "zanzibar",
          [{ mode: "code", threadId: ids.thread, updatedAt: now }],
          50,
        ).matches,
      ).toEqual([]);
      expect(pendingReplyParts(store)).toBe(0);
    } finally {
      store.connection.close();
    }
  });

  it("a Code project report and a visitor read show a reply right after its turn ends", () => {
    const store = openStore();
    try {
      store.thread(ids.thread, "Coordinator", now);
      store.thread(ids.otherThread, "Worker", now, { coordinatorThreadId: ids.thread });
      store.turn(ids.otherThread, operation(1), "Check the build", []);
      store.burst(ids.otherThread, operation(1), 1, "The build is green");
      store.connection
        .prepare(`
          INSERT INTO checkout_runtime_projection (
            runtime_work_id, thread_id, work_kind, state, schema_version, work_json,
            aggregate_version, updated_at, last_sequence
          ) VALUES (?, ?, 'provider-turn', 'completed', 1, '{}', 1, ?, 1)
        `)
        .run(operation(1), ids.otherThread, now);
      expect(pendingReplyParts(store)).toBe(0);

      const reports = projectReportsReader(store.connection);
      expect(reports.projectReportPage(decodeProjectId(ids.project)).reports).toMatchObject([
        { operationId: operation(1), summary: "The build is green" },
      ]);
      const read = visitorThreadSource(
        () => store.connection,
        () => ({}),
      ).read("code", ids.otherThread);
      expect(
        read.status === "found" &&
          read.messages.filter((message) => message.role === "agent").map(({ text }) => text),
      ).toEqual(["The build is green"]);
    } finally {
      store.connection.close();
    }
  });
  it("a flush writes one turn's consecutive bursts with one statement per table", async () => {
    const counter = createStatementCounter();
    const store = openStore(counter.wrap);
    try {
      store.thread(ids.thread, "Bursts", now);
      store.turn(ids.thread, operation(1), "Stream a reply", []);
      // The turn's own rows are applied first.
      searchCheckoutTranscript(store.connection, "stream", new Set([ids.thread]));
      for (let part = 1; part <= 12; part += 1) {
        store.burst(ids.thread, operation(1), part, `burst ${part} `);
      }

      const measured = await counter.measure(async () =>
        searchCheckoutTranscript(store.connection, "burst 12", new Set([ids.thread])),
      );
      expect(measured.result.matches).toHaveLength(1);
      const runs = (pattern: RegExp) =>
        [...measured.runs].reduce((sum, [sql, times]) => sum + (pattern.test(sql) ? times : 0), 0);
      expect(runs(/INSERT INTO checkout_transcript_reply_part_projection/)).toBe(1);
      expect(runs(/UPDATE checkout_transcript_search_projection/)).toBe(1);
      expect(runs(/INSERT INTO thread_search_document/)).toBe(1);
      // The evidence, the turn's row, and the index's own reads, once per view.
      expect(runs(/FROM checkout_evidence_content_store/)).toBe(2);
      expect(runs(/FROM checkout_transcript_search_projection/)).toBeLessThanOrEqual(2);
      expect(runs(/FROM thread_search_document/)).toBeLessThanOrEqual(4);
    } finally {
      store.connection.close();
    }
  });
});

/** Reply burst rows the Code search view holds, read without flushing it. */
function pendingReplyParts(store: ReturnType<typeof openStore>): number {
  return (
    store.connection
      .prepare("SELECT count(*) AS count FROM checkout_transcript_reply_part_projection")
      .get() as { readonly count: number }
  ).count;
}

function medianFrames(frames: ReadonlyMap<number, number>, firstPart: number): number {
  const window = Array.from({ length: 10 }, (_, index) => frames.get(firstPart + index) ?? 0)
    .filter((count) => count > 0)
    .toSorted((left, right) => left - right);
  return window[Math.floor(window.length / 2)] ?? 0;
}

/** About 600 characters, the size of a streamed Code burst in the write benchmark. */
function burstText(part: number): string {
  return `${"streamed reply text ".repeat(29)}burst ${part} ends. `;
}

function openStore(wrap: (connection: SqliteConnection) => SqliteConnection = (opened) => opened) {
  const directory = mkdtempSync(join(tmpdir(), "octant-code-transcript-search-"));
  directories.push(directory);
  const connection = wrap(openSqlite(join(directory, "octant.sqlite3")));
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
    thread(
      threadId: string,
      title: string,
      updatedAt: string,
      extra: Readonly<Record<string, unknown>> = {},
    ) {
      append({ aggregateType: "thread.checkout", aggregateId: threadId }, 0, "thread.created@1", {
        kind: "thread-created",
        thread: {
          ...extra,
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
    turn(
      threadId: string,
      operationId: string,
      prompt: string,
      reply: ReadonlyArray<string>,
      sender?: unknown,
    ) {
      frame(threadId, operationId, 1, {
        kind: "conversation-turn-started",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        sessionId: ids.session,
        prompt: evidence.put(prompt),
        ...(sender === undefined ? {} : { sender }),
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
    steered(
      mode: "work" | "code",
      threadId: string,
      turnKey: string,
      index: number,
      body: string,
      sender?: unknown,
    ) {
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
          ...(sender === undefined ? {} : { sender }),
        },
      );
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
  };
}
