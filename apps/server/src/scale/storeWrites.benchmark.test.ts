import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeCodeOperationId,
  decodeCodeThreadId,
  decodeEventActor,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
} from "@octant/contracts";
import { Effect } from "effect";
import { afterAll, expect, it } from "vitest";
import { CodeEvidenceStore } from "../code/codeEvidenceStore";
import { CodeOperationEventStore } from "../code/codeOperationEventStore";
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
// the host's commits again. Asserts nothing about time.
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
  /** From BEGIN to the body's return, and from there to COMMIT's return. */
  readonly bodyMs: Array<number>;
  readonly commitMs: Array<number>;
}

/** Times each outermost transaction's body and its COMMIT apart. */
function timeTransactions(connection: SqliteConnection, times: TransactionTimes): SqliteConnection {
  let depth = 0;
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
          if (depth === 1) times.bodyMs.push(bodyEnded - started);
        }
      });
      let bodyEnded = 0;
      return () => {
        depth += 1;
        try {
          const result = run();
          if (depth === 1) times.commitMs.push(performance.now() - bodyEnded);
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
      "SELECT thread_id FROM code_thread_projection WHERE lifecycle = 'active' ORDER BY thread_id LIMIT ?",
    )
    .all(STREAMS) as ReadonlyArray<{ readonly thread_id: string }>;
  const streams = threads.map((row) => {
    const operation = {
      threadId: decodeCodeThreadId(row.thread_id),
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
  times.bodyMs.length = 0;
  times.commitMs.length = 0;
  const appendMs: Array<number> = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    const roundStarted = performance.now();
    for (const stream of streams) {
      const started = performance.now();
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
      appendMs.push(performance.now() - started);
      stream.cursor += 1;
    }
    const left = ROUND_MS - (performance.now() - roundStarted);
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
  }
  return {
    append: summarize(appendMs),
    commit: summarize(times.commitMs),
    body: summarize(times.bodyMs),
  };
}

it.skipIf(!enabled)(
  "reports append and COMMIT times for 28 streamed Code turns with and without the store worker",
  { timeout: 1_800_000 },
  async () => {
    const times: TransactionTimes = { bodyMs: [], commitMs: [] };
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
    expect(report.withWorker.append.count).toBe(STREAMS * ROUNDS);
  },
);
