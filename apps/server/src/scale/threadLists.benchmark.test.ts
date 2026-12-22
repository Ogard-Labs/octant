import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { scaleReads, withScaleHost } from "./scaleHarness.test-support";
import { createStatementCounter } from "./statementCounter.test-support";

// Evidence, not a gate: wall time differs between runners, so this reports the
// median and 90th percentile of each host read over the seeded store and the
// longest event-loop stall while they ran, and asserts nothing about time. The
// gates are the byte, statement and plan budgets in threadLists.scale.smoke.test.ts.
// Skipped unless OCTANT_SCALE_BENCHMARK=1. OCTANT_SCALE_BENCHMARK_OUT names the
// folder that receives scale-benchmark.json and a copy of the seeded store
// (data/octant.sqlite3) for scripts/benchmark-server-start.ts --data-folder.
const enabled = process.env.OCTANT_SCALE_BENCHMARK === "1";
const WARM_UP_RUNS = 1;
const MEASURED_RUNS = 9;
const directory = mkdtempSync(join(tmpdir(), "octant-scale-benchmark-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function percentile(sorted: ReadonlyArray<number>, fraction: number): number {
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] ?? 0;
}

it.skipIf(!enabled)(
  "reports the time of each host read over the seeded 6,000-thread store without asserting it",
  { timeout: 1_800_000 },
  async () => {
    const out = process.env.OCTANT_SCALE_BENCHMARK_OUT ?? directory;
    const report = await withScaleHost({
      directory,
      counter: createStatementCounter(),
      body: async ({ persistence, summary, databasePath, get }) => {
        persistence.connection.pragma("wal_checkpoint(TRUNCATE)");
        mkdirSync(join(out, "data"), { recursive: true });
        copyFileSync(databasePath, join(out, "data", "octant.sqlite3"));
        const stalls = monitorEventLoopDelay({ resolution: 5 });
        stalls.enable();
        const reads: Record<string, { medianMs: number; p90Ms: number; runs: number }> = {};
        for (const read of scaleReads(summary)) {
          const times: Array<number> = [];
          for (let run = 0; run < WARM_UP_RUNS + MEASURED_RUNS; run += 1) {
            const started = performance.now();
            const response = await get(read.path);
            if (response.status !== 200)
              throw new Error(`${read.name} answered ${response.status}`);
            await response.arrayBuffer();
            if (run >= WARM_UP_RUNS) times.push(performance.now() - started);
          }
          times.sort((a, b) => a - b);
          reads[read.name] = {
            medianMs: percentile(times, 0.5),
            p90Ms: percentile(times, 0.9),
            runs: times.length,
          };
        }
        stalls.disable();
        return { reads, longestEventLoopStallMs: stalls.max / 1e6 };
      },
    });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "scale-benchmark.json"), `${JSON.stringify(report, null, 2)}\n`);
    expect(Object.keys(report.reads).length).toBeGreaterThan(0);
  },
);
