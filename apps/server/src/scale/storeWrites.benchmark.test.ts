import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeCodeOperationId,
  decodeThreadId,
  decodeEventActor,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
} from "@octant/contracts";
import { Effect } from "effect";
import { afterAll, expect, it } from "vitest";
import { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import {
  makePersistenceLive,
  Persistence,
  type PersistenceService,
} from "../persistence/persistenceService";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { seedScaleStore, SCALE_FIXTURE } from "./scaleFixture";

// Evidence, not a gate: wall time differs between runners. Streams 28 Code
// turns at once over the seeded 6,000-thread store, one 600-character burst
// per stream every 100 ms for 40 rounds, as the host commits a streamed reply,
// and reports the time of each append and of its COMMIT: first with the store
// worker checkpointing, then with it stopped, so SQLite checkpoints inside
// the host's commits again. The search views' flushes run in transactions of
// their own and are reported apart: each chunk's time and events, and the
// chunks one flush takes to catch up. Asserts nothing about time.
// Skipped unless OCTANT_SCALE_BENCHMARK=1. OCTANT_SCALE_BENCHMARK_OUT names the
// folder that receives store-writes-benchmark.json.
const enabled = process.env.OCTANT_SCALE_BENCHMARK === "1";
const STREAMS = 28;
const ROUNDS = 40;
const ROUND_MS = 100;
const directory = mkdtempSync(join(tmpdir(), "octant-store-writes-benchmark-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

interface TransactionTimes {
  /** An append's time from BEGIN to the body's return, and from there to COMMIT's return. */
  readonly bodyMs: Array<number>;
  readonly commitMs: Array<number>;
  /** A flush chunk's whole transaction, and the events it applied. */
  readonly flushMs: Array<number>;
  readonly chunkEvents: Array<number>;
  /** Chunks each flush took until the search views reached the journal's head. */
  readonly chunksPerFlush: Array<number>;
  flushTotalMs: number;
  chunksInFlush: number;
  /** Set just before an append: its first outermost transaction is the append, any later one a flush. */
  appendStarting: boolean;
  /** The search views' checkpoint after the last flush chunk. */
  checkpoint: number;
}

function newTimes(): TransactionTimes {
  return {
    bodyMs: [],
    commitMs: [],
    flushMs: [],
    chunkEvents: [],
    chunksPerFlush: [],
    flushTotalMs: 0,
    chunksInFlush: 0,
    appendStarting: false,
    checkpoint: 0,
  };
}

function searchViewProgress(connection: SqliteConnection) {
  return connection
    .prepare(`
      SELECT
        (SELECT min(last_sequence) FROM projection_checkpoints
         WHERE projection_name IN ('thread-search', 'code-transcript-search')) AS checkpoint,
        (SELECT coalesce(max(global_sequence), 0) FROM event_journal) AS head
    `)
    .get() as { readonly checkpoint: number; readonly head: number };
}

/**
 * Times each outermost transaction's body and its COMMIT apart. A
 * transaction is an append's only when an append started it; every other one
 * is a flush chunk, including one that applies nothing.
 */
function timeTransactions(connection: SqliteConnection, times: TransactionTimes): SqliteConnection {
  let depth = 0;
  let flushing = false;
  return {
    exec: (sql) => connection.exec(sql),
    prepare: (sql) => connection.prepare(sql),
    pragma: (source, options) => connection.pragma(source, options),
    close: () => connection.close(),
    transaction: (body) => {
      const run = connection.transaction(() => {
        const started = performance.now();
        try {
          return body();
        } finally {
          bodyEnded = performance.now();
          bodyMs = bodyEnded - started;
        }
      });
      let bodyEnded = 0;
      let bodyMs = 0;
      return () => {
        depth += 1;
        if (depth === 1) {
          flushing = !times.appendStarting;
          times.appendStarting = false;
        }
        try {
          const result = run();
          if (depth === 1) {
            const commitMs = performance.now() - bodyEnded;
            if (flushing) {
              times.flushMs.push(bodyMs + commitMs);
              times.flushTotalMs += bodyMs + commitMs;
              const progress = searchViewProgress(connection);
              times.chunkEvents.push(progress.checkpoint - times.checkpoint);
              times.checkpoint = progress.checkpoint;
              times.chunksInFlush += 1;
              if (progress.checkpoint >= progress.head) {
                times.chunksPerFlush.push(times.chunksInFlush);
                times.chunksInFlush = 0;
              }
            } else {
              times.bodyMs.push(bodyMs);
              times.commitMs.push(commitMs);
            }
          }
          return result;
        } finally {
          depth -= 1;
        }
      };
    },
  };
}

function summarize(values: ReadonlyArray<number>) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (fraction: number) =>
    Number((sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] ?? 0).toFixed(3));
  return {
    count: sorted.length,
    medianMs: at(0.5),
    p95Ms: at(0.95),
    p99Ms: at(0.99),
    maxMs: at(1),
  };
}

/** The same figures for a count rather than a time. */
function summarizeCounts(values: ReadonlyArray<number>) {
  const { count, medianMs, p95Ms, p99Ms, maxMs } = summarize(values);
  return { count, median: medianMs, p95: p95Ms, p99: p99Ms, max: maxMs };
}

async function streamTurns(persistence: PersistenceService, times: TransactionTimes) {
  const actor = decodeEventActor({ kind: "system", actorId: randomUUID() });
  const evidence = new CodeEvidenceStore({ connection: persistence.connection });
  const events = new CodeOperationEventStore({
    journal: persistence.journal,
    actor,
    clock: () => new Date().toISOString(),
    uuid: randomUUID,
  });
  const threads = persistence.connection
    .prepare(
      "SELECT thread_id FROM thread_projection WHERE stream = 'thread.checkout' AND lifecycle = 'active' ORDER BY thread_id LIMIT ?",
    )
    .all(STREAMS) as ReadonlyArray<{ readonly thread_id: string }>;
  const streams = threads.map((row) => {
    const operation = {
      threadId: decodeThreadId(row.thread_id),
      operationId: decodeCodeOperationId(randomUUID()),
    };
    events.append({
      ...operation,
      expectedCursor: 0,
      event: {
        kind: "conversation-turn-started",
        providerInstanceId: decodeProviderInstanceId(randomUUID()),
        modelId: decodeProviderModelId("benchmark-model"),
        sessionId: decodeProviderSessionId(randomUUID()),
        prompt: evidence.put("Stream a long reply."),
      },
    });
    return { ...operation, cursor: 1 };
  });
  persistence.journal.flushDerivedViews();
  Object.assign(times, newTimes(), {
    checkpoint: searchViewProgress(persistence.connection).checkpoint,
  });
  const appendMs: Array<number> = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    const roundStarted = performance.now();
    for (const stream of streams) {
      const started = performance.now();
      const flushedBefore = times.flushTotalMs;
      times.appendStarting = true;
      events.append({
        threadId: stream.threadId,
        operationId: stream.operationId,
        expectedCursor: stream.cursor,
        event: {
          kind: "provider-content",
          channel: "message",
          content: evidence.put(`${"streamed reply text ".repeat(29)}round ${round} ends. `),
        },
      });
      // A flush that runs right after the append is reported with the flushes.
      appendMs.push(performance.now() - started - (times.flushTotalMs - flushedBefore));
      stream.cursor += 1;
    }
    const left = ROUND_MS - (performance.now() - roundStarted);
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
  }
  persistence.journal.flushDerivedViews();
  return {
    appends: {
      append: summarize(appendMs),
      body: summarize(times.bodyMs),
      commit: summarize(times.commitMs),
    },
    flushes: {
      chunk: summarize(times.flushMs),
      eventsPerChunk: summarizeCounts(times.chunkEvents),
      chunksPerFlush: summarizeCounts(times.chunksPerFlush),
    },
  };
}

it.skipIf(!enabled)(
  "reports append and COMMIT times for 28 streamed Code turns with and without the store worker",
  { timeout: 1_800_000 },
  async () => {
    const times = newTimes();
    const report = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          seedScaleStore(persistence, SCALE_FIXTURE);
          persistence.connection.pragma("wal_checkpoint(TRUNCATE)");
          return yield* Effect.promise(async () => {
            const workerReady = await persistence.storeWorker.ready;
            const withWorker = await streamTurns(persistence, times);
            const checkpoints = persistence.storeWorker.counters();
            await persistence.storeWorker.stop();
            persistence.connection.pragma("wal_checkpoint(TRUNCATE)");
            const withoutWorker = await streamTurns(persistence, times);
            return {
              streams: STREAMS,
              rounds: ROUNDS,
              runtime:
                process.versions.bun === undefined
                  ? `node ${process.version}`
                  : `bun ${process.versions.bun}`,
              workerReady,
              withWorker: { ...withWorker, checkpoints },
              withoutWorker,
            };
          });
        }).pipe(
          Effect.provide(
            makePersistenceLive({
              dataDirectory: directory,
              openConnection: (path) => timeTransactions(openSqlite(path), times),
            }),
          ),
        ),
      ),
    );
    const out = process.env.OCTANT_SCALE_BENCHMARK_OUT ?? directory;
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "store-writes-benchmark.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
    expect(report.withWorker.appends.append.count).toBe(STREAMS * ROUNDS);
  },
);
