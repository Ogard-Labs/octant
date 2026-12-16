import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterAll, expect, it } from "vitest";
import {
  makePersistenceLive,
  Persistence,
  type PersistenceService,
} from "../persistence/persistenceService";
import { seedScaleStore, SCALE_FIXTURE } from "./scaleFixture";

// Evidence: a fresh status (the support bundle's) and a verified backup over
// the seeded 6,000-thread store, timed with the longest event-loop stall each
// caused, first with the store worker running their checks and `VACUUM INTO`,
// then with it stopped, so they run on the host thread as before. With the
// worker running, a fresh status is timed once more over a search backlog past
// the queue's cap, as a long flush failure leaves one, which it applies a
// chunk per turn of the event loop before its checks. Skipped
// unless OCTANT_SCALE_BENCHMARK=1. OCTANT_SCALE_BENCHMARK_OUT names the folder
// that receives store-checks-benchmark.json.
const enabled = process.env.OCTANT_SCALE_BENCHMARK === "1";
const directory = mkdtempSync(join(tmpdir(), "octant-store-checks-benchmark-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

async function measure(body: () => Promise<unknown>) {
  const stalls = monitorEventLoopDelay({ resolution: 5 });
  // Ticks keep arriving while the work is off the host thread, so a stall shows.
  const ticker = setInterval(() => undefined, 1);
  stalls.enable();
  // A stall counts only once the monitor has ticked at least once.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const started = performance.now();
  await body();
  const durationMs = performance.now() - started;
  // The histogram records a stall only when the late tick runs, so let it.
  await new Promise((resolve) => setTimeout(resolve, 50));
  stalls.disable();
  clearInterval(ticker);
  return {
    durationMs: Math.round(durationMs),
    longestStallMs: Math.round(stalls.max / 1e6),
  };
}

/** Commits `count` steered messages, which the batched thread-search view applies, in one transaction. */
function queueSearchBacklog(persistence: PersistenceService, count: number): void {
  const at = new Date().toISOString();
  persistence.journal.transaction(() => {
    for (let index = 0; index < count; index += 1) {
      persistence.journal.append({
        aggregate: { aggregateType: "thread-message-steering", aggregateId: randomUUID() },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: "thread.message-steered@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor: { kind: "system", actorId: randomUUID() },
            occurredAt: at,
            payload: {
              kind: "thread-message-steered",
              mode: "code",
              threadId: randomUUID(),
              turnKey: randomUUID(),
              messageId: randomUUID(),
              body: `steered backlog message ${index}`,
              steeredAt: at,
            },
          },
        ],
      });
    }
  });
}

async function run(persistence: PersistenceService, label: string) {
  return {
    freshStatus: await measure(() => persistence.inspectStatus()),
    verifiedBackup: await measure(() => persistence.createVerifiedBackup(label)),
  };
}

it.skipIf(!enabled)(
  "a fresh status and a verified backup keep the event loop's longest stall under 100 ms",
  { timeout: 1_800_000 },
  async () => {
    const report = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          seedScaleStore(persistence, SCALE_FIXTURE);
          // As a host start's catch-up would, so the status times its own
          // checks rather than the search views catching up on the seed.
          persistence.journal.flushDerivedViews();
          persistence.connection.pragma("wal_checkpoint(TRUNCATE)");
          return yield* Effect.promise(async () => {
            const workerReady = await persistence.storeWorker.ready;
            const onWorker = await run(persistence, "benchmark-worker");
            queueSearchBacklog(persistence, 12_000);
            const backlogEvents = persistence.journal.derivedViewLag().pendingEvents;
            const freshStatusOverBacklog = await measure(() => persistence.inspectStatus());
            const backlogLeft = persistence.journal.derivedViewLag().pendingEvents;
            await persistence.storeWorker.stop();
            const onHost = await run(persistence, "benchmark-host");
            return {
              runtime:
                process.versions.bun === undefined
                  ? `node ${process.version}`
                  : `bun ${process.versions.bun}`,
              workerReady,
              onWorker,
              backlog: {
                events: backlogEvents,
                freshStatus: freshStatusOverBacklog,
                left: backlogLeft,
              },
              onHost,
            };
          });
        }).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
      ),
    );
    const out = process.env.OCTANT_SCALE_BENCHMARK_OUT ?? directory;
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "store-checks-benchmark.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
    expect(report.workerReady).toBe(true);
    expect(report.onWorker.freshStatus.longestStallMs).toBeLessThan(100);
    expect(report.onWorker.verifiedBackup.longestStallMs).toBeLessThan(100);
    // Past the cap of 10,000 queued events, and every one applied.
    expect(report.backlog.events).toBeGreaterThan(10_000);
    expect(report.backlog.left).toBe(0);
    expect(report.backlog.freshStatus.longestStallMs).toBeLessThan(100);
  },
);
