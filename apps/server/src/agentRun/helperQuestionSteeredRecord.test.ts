import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  ReplayCursor,
  FOLDER_TURN_CAPABILITIES,
  decodeFolderTurnRequestId,
  type AgentRunId,
  type AgentRunParentThreadId,
} from "@octant/contracts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  hydrateFolderTurnProjectionFromJournal,
  FolderTurnProjection,
} from "../folder/folderTurnProjection";
import {
  helperQuestionsSteeredInto,
  journalHelperQuestionSteered,
  readHelperQuestionsSteered,
  steeredRecordTurnKey,
} from "./helperQuestionSteeredRecord";

const now = "2026-12-08T12:00:00.000Z";
const ids = {
  thread: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  request: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  turn: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  project: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  binding: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  provider: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  session: "11111111-1111-4111-8111-111111111111",
  run: "22222222-2222-4222-8222-222222222222",
  question: "33333333-3333-4333-8333-333333333333",
  actor: "44444444-4444-4444-8444-444444444444",
} as const;

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

/** A journal on the host's own event registry, as the running server opens it. */
function hostJournal() {
  const directory = mkdtempSync(join(tmpdir(), "octant-question-steered-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  return { connection, journal };
}

describe("a helper's question steered into its parent's running turn", () => {
  it("is journaled through the host's own event registry and read back on the folder and checkout turn it entered", () => {
    const { connection, journal } = hostJournal();
    let next = 0;
    const uuid = () => `55555555-5555-4555-8555-${String(next++).padStart(12, "0")}`;
    // A folder turn for the record to attach to.
    journal.append({
      aggregate: { aggregateType: "work-turn", aggregateId: ids.request },
      expectedVersion: 0 as never,
      events: [
        {
          eventId: uuid() as never,
          eventName: "thread.folder.turn-accepted@1",
          eventVersion: 1,
          correlationId: uuid() as never,
          actor: { kind: "system", actorId: ids.actor },
          occurredAt: now,
          payload: {
            kind: "turn-accepted",
            requestId: ids.request,
            threadId: ids.thread,
            turnId: ids.turn,
            projectId: ids.project,
            authority: {
              hostId: "local",
              projectId: ids.project,
              bindingRevisionId: ids.binding,
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: ids.provider,
              modelId: "gpt-5",
            },
            providerSessionId: ids.session,
            prompt: "Delegate the review",
            capabilities: FOLDER_TURN_CAPABILITIES,
            acceptedAt: now,
          },
        },
      ],
    });

    journalHelperQuestionSteered(journal, {
      threadId: ids.thread as AgentRunParentThreadId,
      turnKey: ids.request,
      runId: ids.run as AgentRunId,
      requestId: ids.question,
      steeredAt: now,
      uuid,
      actorId: ids.actor,
    });

    const expected = [{ runId: ids.run, requestId: ids.question, steeredAt: now }];
    // Code reads the thread's records beside the turn they name.
    expect(
      helperQuestionsSteeredInto(readHelperQuestionsSteered(journal, ids.thread), ids.request),
    ).toEqual(expected);
    // Work rebuilds its turn projection from the journal, as the host does at start.
    const projection = new FolderTurnProjection();
    expect(
      hydrateFolderTurnProjectionFromJournal({
        replay: (cursor) =>
          journal.replayAggregateType({
            ...Schema.decodeUnknownSync(ReplayCursor)({
              afterSequence: cursor.afterSequence,
              limit: cursor.limit,
            }),
            aggregateType: cursor.aggregateType ?? "work-turn",
          }),
        projection,
      }),
    ).toBe("ok");
    expect(projection.lookup(decodeFolderTurnRequestId(ids.request))?.steeredQuestions).toEqual(
      expected,
    );
    connection.close();
  });

  it("keeps the newest steered questions of a thread steered into more often than it reads", () => {
    const { connection, journal } = hostJournal();
    let next = 0;
    const uuid = () => `55555555-5555-4555-8555-${String(next++).padStart(12, "0")}`;
    const question = (index: number) =>
      `66666666-6666-4666-8666-${String(index).padStart(12, "0")}`;
    for (let index = 0; index < 1_001; index += 1)
      journalHelperQuestionSteered(journal, {
        threadId: ids.thread as AgentRunParentThreadId,
        turnKey: ids.request,
        runId: ids.run as AgentRunId,
        requestId: question(index),
        steeredAt: now,
        uuid,
        actorId: ids.actor,
      });

    const read = readHelperQuestionsSteered(journal, ids.thread).map((record) => record.requestId);

    expect(read).toHaveLength(1_000);
    expect(read[0]).toBe(question(1));
    expect(read.at(-1)).toBe(question(1_000));
    connection.close();
  });
});

describe("the turn a steered question is filed under", () => {
  const turns = [
    { turnId: "turn-1", requestId: "request-1" },
    { turnId: "turn-2", requestId: "request-2" },
  ];

  it("files a note under the turn it was steered into, though a newer turn started meanwhile", () => {
    expect(steeredRecordTurnKey("work", "turn-1", turns)).toBe("request-1");
    expect(steeredRecordTurnKey("code", "operation-1", turns)).toBe("operation-1");
    expect(steeredRecordTurnKey("chat", "chat-turn-1", turns)).toBe("chat-turn-1");
  });

  it("files nothing for a folder turn it no longer finds", () => {
    expect(steeredRecordTurnKey("work", "turn-9", turns)).toBeUndefined();
  });
});
