import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventActor,
  EventId,
  MAX_REPLAYABLE_RUN_CASES,
  TOOL_EFFECT_AGGREGATE_TYPE,
  TOOL_EFFECT_EVENT_NAMES,
  decodeFinishedReceiptId,
  decodeMentionableThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeThreadRetentionThreadId,
  decodeUtcTimestamp,
  type FinishedReceiptRecorded,
} from "@octant/contracts";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { MIGRATIONS, applyMigrations } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { erasePurgedThread } from "../persistence/threadPurge";
import { PersonMemoryStore, registerPersonMemoryEvents } from "../personMemory/personMemoryStore";
import { ThreadFinishedReceiptStore, registerFinishedReceiptEvents } from "./finishedReceiptStore";
import {
  ReplayableRunCaseStore,
  readLatestFinishedReceiptFromDatabase,
  readReplayableRunCasesFromDatabase,
} from "./replayableRunCaseStore";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

const ACTOR = decodeActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000001",
});
const WORK_PROJECT_ID = decodeProjectId("11111111-1111-4111-8111-111111111111");
const CODE_PROJECT_ID = decodeProjectId("22222222-2222-4222-8222-222222222222");
const PROVIDER_A = decodeProviderInstanceId("33333333-3333-4333-8333-333333333333");
const PROVIDER_B = decodeProviderInstanceId("44444444-4444-4444-8444-444444444444");
const MODEL_SONNET = decodeProviderModelId("claude-sonnet-4-5");
const MODEL_OPUS = decodeProviderModelId("claude-opus-4-1");
const MODEL_GPT = decodeProviderModelId("gpt-5.2");

const tempDirs: string[] = [];
const openConnections: Array<{ close(): void }> = [];

afterEach(() => {
  while (openConnections.length > 0) openConnections.pop()?.close();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function openTestJournal() {
  const dir = mkdtempSync(join(tmpdir(), "octant-replayable-cases-"));
  tempDirs.push(dir);
  const databasePath = join(dir, "octant.sqlite3");
  const connection = openSqlite(databasePath);
  openConnections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => "2026-11-19T12:00:00.000Z");

  let tick = 0;
  const clock = () => {
    tick += 1;
    const minutes = Math.floor(tick / 60);
    const seconds = tick % 60;
    return decodeUtcTimestamp(
      `2026-11-19T12:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.000Z`,
    );
  };

  const registry = registerPersonMemoryEvents(registerFinishedReceiptEvents(new EventRegistry()))
    .register("project.created@1", 1, Schema.Unknown)
    .register("project.renamed@1", 1, Schema.Unknown)
    .register("thread.created@1", 1, Schema.Unknown)
    .register("thread.updated@1", 1, Schema.Unknown)
    .register("thread.folder.turn-accepted@1", 1, Schema.Unknown)
    .register("thread.folder.turn-updated@1", 1, Schema.Unknown)
    .register("thread.folder-rewound@1", 1, Schema.Unknown)
    .register("thread.checkout.operation-event-recorded@1", 1, Schema.Unknown)
    .register(TOOL_EFFECT_EVENT_NAMES.intended, 1, Schema.Unknown)
    .register(TOOL_EFFECT_EVENT_NAMES.settled, 1, Schema.Unknown);

  const journal = new Journal({
    connection,
    registry,
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock,
  });

  const receipts = new ThreadFinishedReceiptStore({
    journal,
    uuid: randomUUID,
    actor: ACTOR,
    clock,
  });

  const personMemory = new PersonMemoryStore({
    connection,
    journal,
    uuid: randomUUID,
    actor: ACTOR,
    clock,
  });

  return { databasePath, connection, journal, receipts, personMemory, clock };
}

function appendEvent(
  journal: Journal,
  input: {
    readonly aggregateType: string;
    readonly aggregateId: string;
    readonly expectedVersion: number;
    readonly eventName: string;
    readonly payload: unknown;
    readonly occurredAt?: string;
  },
) {
  journal.append({
    aggregate: {
      aggregateType: input.aggregateType,
      aggregateId: decodeAggregateId(input.aggregateId),
    },
    expectedVersion: decodeAggregateVersion(input.expectedVersion),
    events: [
      {
        eventId: decodeEventId(randomUUID()),
        eventName: input.eventName,
        eventVersion: 1,
        correlationId: decodeCorrelationId(randomUUID()),
        actor: ACTOR,
        occurredAt: input.occurredAt ?? "2026-11-19T12:00:00.000Z",
        payload: input.payload,
      },
    ],
  });
}

function insertCodeEvidence(
  connection: SqliteConnection,
  contentId: string,
  bodyText: string,
): { readonly contentId: string; readonly digest: string; readonly byteLength: number } {
  const digest = createHash("sha256").update(bodyText, "utf8").digest("hex");
  const byteLength = Buffer.byteLength(bodyText, "utf8");
  connection
    .prepare(
      `INSERT INTO checkout_evidence_content_store (content_id, body_text, digest, byte_length, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(contentId, bodyText, digest, byteLength, "2026-11-19T12:00:00.000Z");
  return { contentId, digest, byteLength };
}

function makeReceipt(input: {
  readonly receiptId?: string;
  readonly threadId: string;
  readonly mode: "work" | "code";
  readonly projectId: typeof WORK_PROJECT_ID;
  readonly turnId?: string;
  readonly summary: string;
  readonly items?: FinishedReceiptRecorded["items"];
  readonly diff?: FinishedReceiptRecorded["diff"];
  readonly recordedAt?: string;
}): FinishedReceiptRecorded {
  return {
    receiptId: decodeFinishedReceiptId(input.receiptId ?? randomUUID()),
    threadId: input.threadId,
    mode: input.mode,
    projectId: input.projectId,
    ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
    summary: input.summary,
    items: input.items ?? [
      {
        kind: "check",
        label: "bun run test",
        command: "bun run test",
        status: "proven",
        exitCode: 0,
      },
    ],
    diff: input.diff ?? {
      status: "observed",
      changedFiles: 3,
      insertions: 25,
      deletions: 4,
    },
    recordedAt: decodeUtcTimestamp(input.recordedAt ?? "2026-11-19T12:10:00.000Z"),
  };
}

describe("replayable run case journal projection", () => {
  it("rebuilds cases across folder and checkout threads with request, Project, mode, model, receipt, and changed-file count", () => {
    const { databasePath, connection, journal, receipts, personMemory } = openTestJournal();
    try {
      // Seed Projects (including a rename to verify latest Project name is used).
      appendEvent(journal, {
        aggregateType: "project",
        aggregateId: String(WORK_PROJECT_ID),
        expectedVersion: 0,
        eventName: "project.created@1",
        payload: { project: { id: String(WORK_PROJECT_ID), name: "Draft Ops" } },
      });
      appendEvent(journal, {
        aggregateType: "project",
        aggregateId: String(WORK_PROJECT_ID),
        expectedVersion: 1,
        eventName: "project.renamed@1",
        payload: { project: { id: String(WORK_PROJECT_ID), name: "Operations" } },
      });
      appendEvent(journal, {
        aggregateType: "project",
        aggregateId: String(CODE_PROJECT_ID),
        expectedVersion: 0,
        eventName: "project.created@1",
        payload: { project: { id: String(CODE_PROJECT_ID), name: "Octant Repo" } },
      });

      // Folder thread with initial prompt + follow-up turn on a different model.
      const folderThreadId = randomUUID();
      const folderTurn1 = randomUUID();
      const folderTurn2 = randomUUID();
      appendEvent(journal, {
        aggregateType: "thread.folder",
        aggregateId: folderThreadId,
        expectedVersion: 0,
        eventName: "thread.created@1",
        payload: {
          thread: {
            id: folderThreadId,
            version: 1,
            access: "ask-first",
            projectId: String(WORK_PROJECT_ID),
            title: "Quarterly report",
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
          },
        },
      });
      appendEvent(journal, {
        aggregateType: "work-turn",
        aggregateId: randomUUID(),
        expectedVersion: 0,
        eventName: "thread.folder.turn-accepted@1",
        payload: {
          kind: "turn-accepted",
          requestId: randomUUID(),
          threadId: folderThreadId,
          turnId: folderTurn1,
          projectId: String(WORK_PROJECT_ID),
          prompt: "Draft the Q4 status summary from the metrics folder.",
          authority: {
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
          },
        },
      });
      appendEvent(journal, {
        aggregateType: "work-turn",
        aggregateId: randomUUID(),
        expectedVersion: 0,
        eventName: "thread.folder.turn-accepted@1",
        payload: {
          kind: "turn-accepted",
          requestId: randomUUID(),
          threadId: folderThreadId,
          turnId: folderTurn2,
          projectId: String(WORK_PROJECT_ID),
          prompt: "Tighten the executive summary.",
          authority: {
            providerInstanceId: String(PROVIDER_B),
            modelId: String(MODEL_OPUS),
          },
        },
      });
      const workReceipt = makeReceipt({
        threadId: folderThreadId,
        mode: "work",
        projectId: WORK_PROJECT_ID,
        turnId: folderTurn2,
        summary: "Drafted and tightened the Q4 status summary.",
        diff: { status: "unavailable", reason: "No Git diff is available for this folder." },
        recordedAt: "2026-11-19T12:05:00.000Z",
      });
      receipts.record(workReceipt);

      // Checkout thread whose initial prompt lives in checkout_evidence_content_store.
      const checkoutThreadId = randomUUID();
      const codeOp1 = randomUUID();
      const codeOp2 = randomUUID();
      appendEvent(journal, {
        aggregateType: "thread.checkout",
        aggregateId: checkoutThreadId,
        expectedVersion: 0,
        eventName: "thread.created@1",
        payload: {
          thread: {
            id: checkoutThreadId,
            version: 1,
            checkoutId: randomUUID(),
            projectId: String(CODE_PROJECT_ID),
            title: "Parser fix",
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
          },
        },
      });
      const promptRef1 = insertCodeEvidence(
        connection,
        randomUUID(),
        "Fix the parser crash on empty brackets and add a regression test.",
      );
      const promptRef2 = insertCodeEvidence(connection, randomUUID(), "Run the full test suite.");
      appendEvent(journal, {
        aggregateType: "code-operation",
        aggregateId: codeOp1,
        expectedVersion: 0,
        eventName: "thread.checkout.operation-event-recorded@1",
        payload: {
          operationId: codeOp1,
          threadId: checkoutThreadId,
          event: {
            kind: "conversation-turn-started",
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
            prompt: promptRef1,
          },
        },
      });
      appendEvent(journal, {
        aggregateType: "code-operation",
        aggregateId: codeOp2,
        expectedVersion: 0,
        eventName: "thread.checkout.operation-event-recorded@1",
        payload: {
          operationId: codeOp2,
          threadId: checkoutThreadId,
          event: {
            kind: "conversation-turn-started",
            providerInstanceId: String(PROVIDER_B),
            modelId: String(MODEL_GPT),
            prompt: promptRef2,
          },
        },
      });
      const codeReceipt = makeReceipt({
        threadId: checkoutThreadId,
        mode: "code",
        projectId: CODE_PROJECT_ID,
        turnId: codeOp2,
        summary: "Fixed the parser crash and verified unit tests.",
        diff: { status: "observed", changedFiles: 2, insertions: 19, deletions: 3 },
        recordedAt: "2026-11-19T12:08:00.000Z",
      });
      receipts.record(codeReceipt);

      const store = new ReplayableRunCaseStore({ journal, connection });
      const projected = store.list();
      expect(projected).toHaveLength(2);

      // Newest first: Code case then Work case.
      expect(projected[0]).toEqual({
        receiptId: codeReceipt.receiptId,
        threadId: checkoutThreadId,
        mode: "code",
        request: "Fix the parser crash on empty brackets and add a regression test.",
        project: { id: CODE_PROJECT_ID, name: "Octant Repo" },
        model: { providerInstanceId: PROVIDER_B, modelId: MODEL_GPT },
        receipt: codeReceipt,
        changedFileCount: 2,
        recordedAt: codeReceipt.recordedAt,
      });

      expect(projected[1]).toEqual({
        receiptId: workReceipt.receiptId,
        threadId: folderThreadId,
        mode: "work",
        request: "Draft the Q4 status summary from the metrics folder.",
        project: { id: WORK_PROJECT_ID, name: "Operations" },
        model: { providerInstanceId: PROVIDER_B, modelId: MODEL_OPUS },
        receipt: workReceipt,
        recordedAt: workReceipt.recordedAt,
      });
      expect("changedFileCount" in (projected[1] ?? {})).toBe(false);

      // Read-only database helper produces the exact same projection and receipt lookup.
      expect(readReplayableRunCasesFromDatabase(databasePath)).toEqual(projected);
      expect(readLatestFinishedReceiptFromDatabase(databasePath, checkoutThreadId)).toEqual({
        receipt: codeReceipt,
        stale: false,
      });
    } finally {
      personMemory.close();
    }
  });

  it("never produces a case for a Leave no trace thread and omits a thread marked Leave no trace on rebuild", () => {
    const { databasePath, connection, journal, receipts, personMemory } = openTestJournal();
    try {
      const untracedBeforeId = randomUUID();
      const markedAfterId = randomUUID();
      const normalId = randomUUID();

      // Mark first thread Leave no trace BEFORE it finishes.
      personMemory.change({
        kind: "set-thread-leaves-no-trace",
        mode: "work",
        threadId: decodeMentionableThreadId(untracedBeforeId),
        leavesNoTrace: true,
      });

      for (const [threadId, prompt] of [
        [untracedBeforeId, "Confidential HR review"],
        [markedAfterId, "Sensitive customer contract"],
        [normalId, "Prepare weekly engineering digest"],
      ] as const) {
        const turnId = randomUUID();
        appendEvent(journal, {
          aggregateType: "work-turn",
          aggregateId: randomUUID(),
          expectedVersion: 0,
          eventName: "thread.folder.turn-accepted@1",
          payload: {
            kind: "turn-accepted",
            requestId: randomUUID(),
            threadId,
            turnId,
            projectId: String(WORK_PROJECT_ID),
            prompt,
            authority: {
              providerInstanceId: String(PROVIDER_A),
              modelId: String(MODEL_SONNET),
            },
          },
        });
        receipts.record(
          makeReceipt({
            threadId,
            mode: "work",
            projectId: WORK_PROJECT_ID,
            turnId,
            summary: `Done: ${prompt}`,
          }),
        );
      }

      // Even if the first thread is later unmarked, the receipt recorded while
      // Leave no trace was active never becomes a case.
      personMemory.change({
        kind: "set-thread-leaves-no-trace",
        mode: "work",
        threadId: decodeMentionableThreadId(untracedBeforeId),
        leavesNoTrace: false,
      });

      // Before marking the second thread Leave no trace, only normal + markedAfter appear.
      const store = new ReplayableRunCaseStore({ journal, connection });
      expect(store.list().map((entry) => entry.threadId)).toEqual([normalId, markedAfterId]);

      // Mark the second thread Leave no trace AFTER its receipt was recorded.
      personMemory.change({
        kind: "set-thread-leaves-no-trace",
        mode: "work",
        threadId: decodeMentionableThreadId(markedAfterId),
        leavesNoTrace: true,
      });

      // Rebuilding from the journal omits it cleanly.
      const rebuilt = new ReplayableRunCaseStore({ journal, connection });
      expect(rebuilt.list().map((entry) => entry.threadId)).toEqual([normalId]);
      expect(
        readReplayableRunCasesFromDatabase(databasePath).map((entry) => entry.threadId),
      ).toEqual([normalId]);
    } finally {
      personMemory.close();
    }
  });

  it("removes a purged thread's case automatically on rebuild while preserving surviving threads", () => {
    const { databasePath, connection, journal, receipts, personMemory } = openTestJournal();
    try {
      const purgedThreadId = randomUUID();
      const survivingThreadId = randomUUID();

      for (const [threadId, prompt] of [
        [purgedThreadId, "Temporary scratch investigation"],
        [survivingThreadId, "Keep this reproducible fix"],
      ] as const) {
        const turnId = randomUUID();
        appendEvent(journal, {
          aggregateType: "thread.folder",
          aggregateId: threadId,
          expectedVersion: 0,
          eventName: "thread.created@1",
          payload: {
            thread: {
              id: threadId,
              version: 1,
              access: "ask-first",
              projectId: String(WORK_PROJECT_ID),
              title: prompt,
              providerInstanceId: String(PROVIDER_A),
              modelId: String(MODEL_SONNET),
            },
          },
        });
        appendEvent(journal, {
          aggregateType: "work-turn",
          aggregateId: randomUUID(),
          expectedVersion: 0,
          eventName: "thread.folder.turn-accepted@1",
          payload: {
            kind: "turn-accepted",
            requestId: randomUUID(),
            threadId,
            turnId,
            projectId: String(WORK_PROJECT_ID),
            prompt,
            authority: {
              providerInstanceId: String(PROVIDER_A),
              modelId: String(MODEL_SONNET),
            },
          },
        });
        receipts.record(
          makeReceipt({
            threadId,
            mode: "work",
            projectId: WORK_PROJECT_ID,
            turnId,
            summary: `Done: ${prompt}`,
          }),
        );
      }

      expect(new ReplayableRunCaseStore({ journal, connection }).list()).toHaveLength(2);

      erasePurgedThread({
        connection,
        mode: "work",
        threadId: decodeThreadRetentionThreadId(purgedThreadId),
      });

      const afterPurge = new ReplayableRunCaseStore({ journal, connection }).list();
      expect(afterPurge.map((entry) => entry.threadId)).toEqual([survivingThreadId]);
      expect(
        readReplayableRunCasesFromDatabase(databasePath).map((entry) => entry.threadId),
      ).toEqual([survivingThreadId]);
    } finally {
      personMemory.close();
    }
  });

  it("retains only the newest 200 cases across journal replay", () => {
    const { databasePath, connection, journal, receipts, personMemory } = openTestJournal();
    try {
      const total = MAX_REPLAYABLE_RUN_CASES + 10;
      const recordedReceiptIds: string[] = [];

      for (let i = 1; i <= total; i += 1) {
        const threadId = randomUUID();
        const turnId = randomUUID();
        appendEvent(journal, {
          aggregateType: "work-turn",
          aggregateId: randomUUID(),
          expectedVersion: 0,
          eventName: "thread.folder.turn-accepted@1",
          payload: {
            kind: "turn-accepted",
            requestId: randomUUID(),
            threadId,
            turnId,
            projectId: String(WORK_PROJECT_ID),
            prompt: `Run task ${String(i)}`,
            authority: {
              providerInstanceId: String(PROVIDER_A),
              modelId: String(MODEL_SONNET),
            },
          },
        });
        const receipt = makeReceipt({
          threadId,
          mode: "work",
          projectId: WORK_PROJECT_ID,
          turnId,
          summary: `Completed task ${String(i)}`,
        });
        receipts.record(receipt);
        recordedReceiptIds.push(String(receipt.receiptId));
      }

      const rebuilt = new ReplayableRunCaseStore({ journal, connection }).list();
      expect(rebuilt).toHaveLength(MAX_REPLAYABLE_RUN_CASES);
      expect(String(rebuilt[0]?.receiptId)).toBe(recordedReceiptIds.at(-1));
      expect(String(rebuilt.at(-1)?.receiptId)).toBe(recordedReceiptIds[10]);
      // Oldest 10 receipts were evicted.
      const kept = new Set(rebuilt.map((entry) => String(entry.receiptId)));
      for (let i = 0; i < 10; i += 1) {
        expect(kept.has(recordedReceiptIds[i] ?? "")).toBe(false);
      }

      expect(readReplayableRunCasesFromDatabase(databasePath)).toEqual(rebuilt);
    } finally {
      personMemory.close();
    }
  });

  it("marks a folder thread's latest receipt stale in read-only database inspection when a file-writing tool effect settles afterwards", () => {
    const { databasePath, journal, receipts, personMemory } = openTestJournal();
    try {
      const folderThreadId = randomUUID();
      const turnId = randomUUID();
      appendEvent(journal, {
        aggregateType: "thread.folder",
        aggregateId: folderThreadId,
        expectedVersion: 0,
        eventName: "thread.created@1",
        payload: {
          thread: {
            id: folderThreadId,
            version: 1,
            access: "ask-first",
            projectId: String(WORK_PROJECT_ID),
            title: "Folder edit test",
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
          },
        },
      });
      appendEvent(journal, {
        aggregateType: "work-turn",
        aggregateId: randomUUID(),
        expectedVersion: 0,
        eventName: "thread.folder.turn-accepted@1",
        payload: {
          kind: "turn-accepted",
          requestId: randomUUID(),
          threadId: folderThreadId,
          turnId,
          projectId: String(WORK_PROJECT_ID),
          prompt: "Update the release checklist.",
          authority: {
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
          },
        },
      });
      const receipt = makeReceipt({
        threadId: folderThreadId,
        mode: "work",
        projectId: WORK_PROJECT_ID,
        turnId,
        summary: "Updated the release checklist.",
      });
      receipts.record(receipt);

      expect(readLatestFinishedReceiptFromDatabase(databasePath, folderThreadId)).toEqual({
        receipt,
        stale: false,
      });

      const toolEffectId = randomUUID();
      const toolCallId = randomUUID();
      appendEvent(journal, {
        aggregateType: TOOL_EFFECT_AGGREGATE_TYPE,
        aggregateId: toolEffectId,
        expectedVersion: 0,
        eventName: TOOL_EFFECT_EVENT_NAMES.intended,
        payload: {
          threadId: folderThreadId,
          toolCallId,
          toolName: "Write",
        },
      });
      appendEvent(journal, {
        aggregateType: TOOL_EFFECT_AGGREGATE_TYPE,
        aggregateId: toolEffectId,
        expectedVersion: 1,
        eventName: TOOL_EFFECT_EVENT_NAMES.settled,
        payload: {
          threadId: folderThreadId,
          toolCallId,
          outcome: "succeeded",
        },
      });

      expect(readLatestFinishedReceiptFromDatabase(databasePath, folderThreadId)).toEqual({
        receipt,
        stale: true,
      });
    } finally {
      personMemory.close();
    }
  });

  it("preserves a pre-rewind receipt's original request instead of pairing it with a post-rewind replacement turn in both Work and Code", () => {
    const { databasePath, connection, journal, receipts, personMemory } = openTestJournal();
    try {
      // Work: Turn 1 -> Receipt 1 -> Rewind Turn 1 -> Replacement Turn 2 -> Receipt 2.
      const folderThreadId = randomUUID();
      const workReq1 = randomUUID();
      const folderTurn1 = randomUUID();
      const folderTurn2 = randomUUID();
      appendEvent(journal, {
        aggregateType: "work-turn",
        aggregateId: workReq1,
        expectedVersion: 0,
        eventName: "thread.folder.turn-accepted@1",
        payload: {
          kind: "turn-accepted",
          requestId: workReq1,
          threadId: folderThreadId,
          turnId: folderTurn1,
          projectId: String(WORK_PROJECT_ID),
          prompt: "Original Work request before rewind",
          authority: {
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
          },
        },
      });
      const workReceipt1 = makeReceipt({
        threadId: folderThreadId,
        mode: "work",
        projectId: WORK_PROJECT_ID,
        turnId: folderTurn1,
        summary: "Finished original Work request",
        recordedAt: "2026-11-19T12:01:00.000Z",
      });
      receipts.record(workReceipt1);
      appendEvent(journal, {
        aggregateType: "work-turn",
        aggregateId: randomUUID(),
        expectedVersion: 0,
        eventName: "thread.folder-rewound@1",
        payload: {
          kind: "thread-rewound",
          rewindId: randomUUID(),
          threadId: folderThreadId,
          removedRequestIds: [workReq1],
        },
      });
      appendEvent(journal, {
        aggregateType: "work-turn",
        aggregateId: randomUUID(),
        expectedVersion: 0,
        eventName: "thread.folder.turn-accepted@1",
        payload: {
          kind: "turn-accepted",
          requestId: randomUUID(),
          threadId: folderThreadId,
          turnId: folderTurn2,
          projectId: String(WORK_PROJECT_ID),
          prompt: "Replacement Work request after rewind",
          authority: {
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
          },
        },
      });
      const workReceipt2 = makeReceipt({
        threadId: folderThreadId,
        mode: "work",
        projectId: WORK_PROJECT_ID,
        turnId: folderTurn2,
        summary: "Finished replacement Work request",
        recordedAt: "2026-11-19T12:02:00.000Z",
      });
      receipts.record(workReceipt2);

      // Code: Turn 1 -> Receipt 1 -> Rewind Turn 1 -> Replacement Turn 2 -> Receipt 2.
      const checkoutThreadId = randomUUID();
      const codeOp1 = randomUUID();
      const codeOpRewind = randomUUID();
      const codeOp2 = randomUUID();
      const codePrompt1 = insertCodeEvidence(
        connection,
        randomUUID(),
        "Original Code request before rewind",
      );
      const codePrompt2 = insertCodeEvidence(
        connection,
        randomUUID(),
        "Replacement Code request after rewind",
      );
      appendEvent(journal, {
        aggregateType: "code-operation",
        aggregateId: codeOp1,
        expectedVersion: 0,
        eventName: "thread.checkout.operation-event-recorded@1",
        payload: {
          operationId: codeOp1,
          threadId: checkoutThreadId,
          event: {
            kind: "conversation-turn-started",
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
            prompt: codePrompt1,
          },
        },
      });
      const codeReceipt1 = makeReceipt({
        threadId: checkoutThreadId,
        mode: "code",
        projectId: CODE_PROJECT_ID,
        turnId: codeOp1,
        summary: "Finished original Code request",
        recordedAt: "2026-11-19T12:03:00.000Z",
      });
      receipts.record(codeReceipt1);
      appendEvent(journal, {
        aggregateType: "code-operation",
        aggregateId: codeOpRewind,
        expectedVersion: 0,
        eventName: "thread.checkout.operation-event-recorded@1",
        payload: {
          operationId: codeOpRewind,
          threadId: checkoutThreadId,
          event: {
            kind: "operation-result",
            result: {
              kind: "thread-rewound",
              fromOperationId: codeOp1,
              scope: "conversation",
            },
          },
        },
      });
      appendEvent(journal, {
        aggregateType: "code-operation",
        aggregateId: codeOp2,
        expectedVersion: 0,
        eventName: "thread.checkout.operation-event-recorded@1",
        payload: {
          operationId: codeOp2,
          threadId: checkoutThreadId,
          event: {
            kind: "conversation-turn-started",
            providerInstanceId: String(PROVIDER_A),
            modelId: String(MODEL_SONNET),
            prompt: codePrompt2,
          },
        },
      });
      const codeReceipt2 = makeReceipt({
        threadId: checkoutThreadId,
        mode: "code",
        projectId: CODE_PROJECT_ID,
        turnId: codeOp2,
        summary: "Finished replacement Code request",
        recordedAt: "2026-11-19T12:04:00.000Z",
      });
      receipts.record(codeReceipt2);

      const projected = new ReplayableRunCaseStore({ journal, connection }).list();
      const byReceiptId = new Map(
        projected.map((entry) => [String(entry.receiptId), entry.request]),
      );
      expect(byReceiptId.get(String(workReceipt1.receiptId))).toBe(
        "Original Work request before rewind",
      );
      expect(byReceiptId.get(String(workReceipt2.receiptId))).toBe(
        "Replacement Work request after rewind",
      );
      expect(byReceiptId.get(String(codeReceipt1.receiptId))).toBe(
        "Original Code request before rewind",
      );
      expect(byReceiptId.get(String(codeReceipt2.receiptId))).toBe(
        "Replacement Code request after rewind",
      );
      expect(readReplayableRunCasesFromDatabase(databasePath)).toEqual(projected);
    } finally {
      personMemory.close();
    }
  });
});
