import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { decodeThreadId, decodeWorkspaceTabId } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { afterAll, expect, it } from "vitest";
import { SCALE_FIXTURE } from "./scaleFixture";
import { measureRenderedSwitches } from "./renderedSwitches.test-support";
import { scaleReads, withScaleHost } from "./scaleHarness.test-support";
import { createStatementCounter } from "./statementCounter.test-support";
import { startStreamingTurns } from "./streamingTurns.test-support";

// Evidence, not a gate: wall time differs between runners, so this reports the
// median and 90th percentile of each host read over the seeded store and the
// longest event-loop stall while they ran, and asserts nothing about time. The
// gates are the byte, statement and plan budgets in threadLists.scale.smoke.test.ts.
// Skipped unless OCTANT_SCALE_BENCHMARK=1. OCTANT_SCALE_BENCHMARK_OUT names the
// folder that receives scale-benchmark.json and a copy of the seeded store
// (data/octant.sqlite3) for scripts/benchmark-server-start.ts --data-folder.
const enabled = process.env.OCTANT_SCALE_BENCHMARK === "1";
// Use exactly the same transcript distribution and Projects at both sizes.
// The smaller store also has a live turn to switch back to.
const fixture =
  process.env.OCTANT_SCALE_SMALL === "1"
    ? { ...SCALE_FIXTURE, threadsPerMode: 40, liveRunsPerMode: 1 }
    : SCALE_FIXTURE;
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
  "reports the time of each host read over a seeded store without asserting it",
  { timeout: 1_800_000 },
  async () => {
    const out = process.env.OCTANT_SCALE_BENCHMARK_OUT ?? directory;
    const report = await withScaleHost({
      directory,
      counter: createStatementCounter(),
      fixture,
      body: async ({
        persistence,
        summary,
        databasePath,
        get,
        windowGet,
        windowShell,
        renderer,
      }) => {
        persistence.connection.pragma("wal_checkpoint(TRUNCATE)");
        mkdirSync(join(out, "data"), { recursive: true });
        copyFileSync(databasePath, join(out, "data", "octant.sqlite3"));
        const stalls = monitorEventLoopDelay({ resolution: 5 });
        stalls.enable();
        const reads: Record<
          string,
          { medianMs: number; p90Ms: number; runs: number; meanBytes: number }
        > = {};
        for (const read of scaleReads(summary)) {
          const times: Array<number> = [];
          let totalBytes = 0;
          for (let run = 0; run < WARM_UP_RUNS + MEASURED_RUNS; run += 1) {
            const started = performance.now();
            const response = await get(read.path);
            if (response.status !== 200)
              throw new Error(`${read.name} answered ${response.status}`);
            const body = await response.arrayBuffer();
            if (run >= WARM_UP_RUNS) {
              times.push(performance.now() - started);
              totalBytes += body.byteLength;
            }
          }
          times.sort((a, b) => a - b);
          reads[read.name] = {
            medianMs: percentile(times, 0.5),
            p90Ms: percentile(times, 0.9),
            runs: times.length,
            meanBytes: Math.round(totalBytes / Math.max(1, times.length)),
          };
        }
        // Alternate targets so a repeat read of the current thread cannot stand
        // in for a switch. The local window and paired session each fetch the
        // thread and last page through their own authority, including body delivery.
        const targets = [summary.liveCode.threadId, summary.sampledCode.threadId];
        expect(targets[0]).not.toEqual(targets[1]);
        async function switches(
          read: typeof get,
          options?: {
            readonly open?: (threadId: string) => Promise<void>;
            readonly beforeRound?: (round: number) => void;
          },
        ) {
          const times: number[] = [];
          let totalBytes = 0;
          for (let round = 0; round < WARM_UP_RUNS + MEASURED_RUNS; round += 1) {
            options?.beforeRound?.(round);
            for (const id of targets) {
              const started = performance.now();
              if (options?.open) await options.open(id);
              const thread = `/api/code/threads/${id}`;
              let bytes = 0;
              for (const path of [thread, `${thread}/conversation/window?limit=30`]) {
                const response = await read(path);
                if (response.status !== 200) throw new Error(`${path} answered ${response.status}`);
                bytes += (await response.arrayBuffer()).byteLength;
              }
              if (round >= WARM_UP_RUNS) {
                times.push(performance.now() - started);
                totalBytes += bytes;
              }
            }
          }
          times.sort((a, b) => a - b);
          return {
            medianMs: percentile(times, 0.5),
            p90Ms: percentile(times, 0.9),
            runs: times.length,
            meanBytes: Math.round(totalBytes / Math.max(1, times.length)),
          };
        }
        const pairedCodeSwitch = await switches(get);
        // Only an open pane gives a local window authority for that Project.
        // Include the normal shell switch in the local measurement. The paired
        // session already has access and has no local workspace to persist.
        const { workspace, workspaceVersion } = await windowShell.bootstrap();
        let version = workspaceVersion;
        const openLocalThread = async (threadId: string) => {
          const opened = await windowShell.execute({
            kind: "apply-workspace-operation",
            windowId: workspace.windowId,
            expectedVersion: version,
            operation: {
              kind: "switch-project-surface",
              mode: "code",
              surface: {
                kind: "thread",
                mode: "code",
                threadId: decodeThreadId(threadId),
                id: decodeWorkspaceTabId(randomUUID()),
                title: "Measured thread",
              },
            },
          });
          if (opened.kind !== "workspace-replaced") throw new Error("Thread did not open");
          version = opened.version;
        };
        const localCodeSwitch = await switches(windowGet, { open: openLocalThread });

        // Measure the same alternating local and paired host switches while
        // other agents stream scripted replies through the host.
        const streaming = await startStreamingTurns({ windowGet, summary, persistence });
        let burstRound = 0;
        let pairedCodeSwitchDuringStreaming: Awaited<ReturnType<typeof switches>>;
        let localCodeSwitchDuringStreaming: Awaited<ReturnType<typeof switches>>;
        let renderedSwitches:
          | Awaited<ReturnType<typeof measureRenderedSwitches>>["attempts"]
          | undefined;
        let renderedChangeStream:
          | Awaited<ReturnType<typeof measureRenderedSwitches>>["changeStream"]
          | undefined;
        try {
          pairedCodeSwitchDuringStreaming = await switches(get, {
            beforeRound: () => streaming.burst(burstRound++),
          });
          localCodeSwitchDuringStreaming = await switches(windowGet, {
            open: openLocalThread,
            beforeRound: () => streaming.burst(burstRound++),
          });
          stalls.disable();
          if (process.env.OCTANT_SCALE_RENDERER === "1") {
            // The large sidebar initially renders only part of the history. Pin the
            // same pair used by the host series through the normal window client, after
            // those samples and the startup store copy, before Chromium opens.
            const client = createCheckoutThreadClient({
              baseUrl: renderer.origin,
              windowCapability: renderer.capability,
              fetch: renderer.fetch,
            });
            for (const id of targets) {
              // Each target can belong to a different Project. Its open
              // pane grants this window access to the corresponding thread.
              await openLocalThread(id);
              const threadId = decodeThreadId(id);
              const { thread } = await client.thread(threadId);
              const pinned = await client.execute({
                kind: THREAD_COMMAND.checkout.pin,
                threadId,
                expectedVersion: thread.version,
                pinned: true,
              });
              if (pinned.kind !== "thread-updated" || !pinned.thread.pinned)
                throw new Error("Could not pin the rendered switch target");
            }
            const rendered = await measureRenderedSwitches({
              ...renderer,
              targets,
              warmupRuns: WARM_UP_RUNS,
              measuredRuns: MEASURED_RUNS,
              burst: () => streaming.burst(burstRound++),
            });
            renderedSwitches = rendered.attempts;
            renderedChangeStream = rendered.changeStream;
          }
        } finally {
          streaming.stop();
        }
        return {
          renderedSwitches,
          renderedChangeStream,
          warmupRuns: WARM_UP_RUNS,
          measuredRuns: MEASURED_RUNS,
          transport: {
            local: "in-process-local-http",
            paired: "in-process-simulated-paired-session",
          },
          threads: summary.threads,
          reads,
          pairedCodeSwitch,
          localCodeSwitch,
          pairedCodeSwitchDuringStreaming,
          localCodeSwitchDuringStreaming,
          streamingTurns: { code: streaming.code, work: streaming.work },
          longestEventLoopStallMs: stalls.max / 1e6,
        };
      },
    });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "scale-benchmark.json"), `${JSON.stringify(report, null, 2)}\n`);
    expect(Object.keys(report.reads).length).toBeGreaterThan(0);
    if (process.env.OCTANT_SCALE_RENDERER === "1") {
      for (const phase of ["idle", "streaming"]) {
        expect(report.renderedSwitches?.filter((entry) => entry.phase === phase)).toHaveLength(
          2 * MEASURED_RUNS,
        );
      }
      expect(report.renderedChangeStream?.opened).toBe(true);
      expect(report.renderedChangeStream?.streamingNotices).toBeGreaterThan(0);
      expect(report.renderedChangeStream?.streamingNavigationRefreshes).toBeGreaterThan(0);
    }
  },
);
