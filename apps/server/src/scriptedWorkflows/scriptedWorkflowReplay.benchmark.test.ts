import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_SCRIPTED_WORKFLOW_VALUE_BYTES,
  scriptedWorkflowJsonBytes,
} from "@octant/contracts/scripted-workflows";
import { afterAll, describe, expect, it } from "vitest";
import { ScriptedTestHarness, digestOfArgs } from "./scriptedTestScript.test-support";
import type { ScriptedWorkflowRunEventDraft } from "./scriptedWorkflowEventStore";
import {
  WORKER_PLATFORM,
  buildTestWorker,
  makeTestWorkers,
  resolveTestElectron,
  type FrameTap,
} from "./scriptedWorkflowWorker.test-support";

/*
 * Criterion: the last activation of a run, with an activation after every
 * step and the largest values, replays its journal in under two seconds
 * without reaching the worker's 256 MiB old-space limit. The step limit's
 * maximum follows from the largest prefix that passes. One run grows through
 * 50, 100, ... steps of 64 KiB each; every prefix gets a fresh process.
 */

const REPLAY_BUDGET_MS = 2_000;
const FIRST_RESULT_TIMEOUT_MS = 60_000;
const PREFIX_MINIMUM = 50;
// The step limit's maximum is at most 1,000, so the benchmark samples every 50 up to there.
const PREFIXES = Array.from({ length: 20 }, (_, index) => (index + 1) * 50);
const SCRIPT_STEPS = 1_100;
const OLD_SPACE_BYTES = 256 * 1_024 * 1_024;
const SKIPPED_STEP_BATCH = 50;

// Units that JSON encodes in 4, 3, 2, 2, 2 and 1 bytes, so the value mixes multibyte text.
const UNITS = ["\u{1F600}", "漢", "é", '"', "\\", "a"] as const;

/** A string whose JSON encoding is exactly `jsonBytes` bytes. */
function mixedText(jsonBytes: number): string {
  let remaining = jsonBytes - 2;
  let result = "";
  for (let index = 0; remaining > 0; index += 1) {
    const unit = UNITS[index % UNITS.length] ?? "a";
    const width = scriptedWorkflowJsonBytes(unit) - 2;
    if (width > remaining) {
      result += "a";
      remaining -= 1;
    } else {
      result += unit;
      remaining -= width;
    }
  }
  return result;
}

const BIG = mixedText(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES);

// `console.log.constructor` is the host realm's Function; the first log line of an
// activation comes from the first callback, which runs only after the journal replayed.
const SOURCE = `
workflow({
  async run(input, w) {
    const BIG = ${JSON.stringify(BIG)};
    const report = () => {
      const p = console.log.constructor("return process")();
      console.log("usage:" + p.resourceUsage().maxRSS + ":" + p.memoryUsage().heapUsed);
    };
    for (let i = 0; i < ${SCRIPT_STEPS}; i++) {
      await w.step("s-" + i, () => { report(); return BIG; });
    }
    return null;
  },
});`;

interface Row {
  readonly prefix: number;
  readonly startMs: number | null;
  readonly replayMs: number | null;
  readonly peakRssMiB: number | null;
  readonly heapMiB: number | null;
  readonly passed: boolean;
  readonly note: string;
}

type Phase = "block" | "measure";

function messageType(frame: string): string | undefined {
  return /^[+=]\{"type":"([a-z-]+)"/.exec(frame.slice(0, 64))?.[1];
}

const electron = resolveTestElectron();

describe.skipIf(electron === undefined || !WORKER_PLATFORM)(
  "the largest run a worker can replay in two seconds",
  () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-replay-benchmark-"));
    let harness: ScriptedTestHarness | undefined;

    afterAll(async () => {
      try {
        await harness?.host.workers?.stopAll();
      } finally {
        harness?.close();
        rmSync(directory, { recursive: true, force: true });
      }
    });

    it("replays the last activation of a growing run under two seconds", async () => {
      if (electron === undefined) throw new Error("expected the Electron binary");
      const workerEntryPoint = buildTestWorker(directory);

      let phase: Phase = "block";
      let times: { load?: number; begin?: number; callback?: number } = {};
      let resultHeld: (() => void) | undefined;
      let resultSeen = new Promise<void>(() => undefined);
      const holds: Array<() => void> = [];
      const hold = (): Promise<void> => new Promise<void>((resolve) => holds.push(resolve));
      const releaseHolds = () => {
        for (const release of holds.splice(0)) release();
      };
      const armResultSeen = () => {
        resultSeen = new Promise<void>((resolve) => {
          resultHeld = resolve;
        });
      };

      let continuing = false;
      let blocked = false;
      const tap: FrameTap = {
        toWorker: (text) => {
          const now = performance.now();
          for (const frame of text.split("\n")) {
            if (frame === "") continue;
            const type = continuing ? undefined : messageType(frame);
            continuing = frame.startsWith("+");
            if (type === undefined) continue;
            if (phase === "block") {
              if (!blocked) {
                blocked = true;
                return hold();
              }
              continue;
            }
            if (type === "load") times.load = now;
            else if (type === "begin") times.begin = now;
            else if (type === "run-callback" && times.callback === undefined) times.callback = now;
            else if (type === "result" && times.callback !== undefined) {
              resultHeld?.();
              return hold();
            }
          }
        },
      };

      const h = new ScriptedTestHarness({
        workers: makeTestWorkers({ electron, workerEntryPoint, tap }).workers,
      });
      harness = h;
      h.policy.stepsPerRun = SCRIPT_STEPS + 100;
      const definitionId = h.enable("replay", "auto", { source: SOURCE, declaration: {} });
      // The first activation is held at its first write, then ended, so the run starts empty.
      const runId = await h.start(definitionId, "start-1", {});
      await h.host.workers?.stopAll();
      releaseHolds();

      const argsDigest = digestOfArgs(null);
      const appendSteps = (upTo: number) => {
        for (let from = h.run(runId).steps.length; from < upTo; from += SKIPPED_STEP_BATCH) {
          const drafts: ScriptedWorkflowRunEventDraft[] = [];
          for (let index = from; index < Math.min(upTo, from + SKIPPED_STEP_BATCH); index += 1) {
            drafts.push(
              {
                name: "step-requested",
                payload: {
                  seq: index + 1,
                  attempt: 1,
                  kind: "step",
                  form: "call",
                  name: `s-${index}`,
                  argsDigest,
                  request: null,
                },
              },
              {
                name: "step-settled",
                payload: { seq: index + 1, attempt: 1, outcome: "done", value: BIG },
              },
            );
          }
          h.store.appendRun(h.run(runId), drafts);
        }
      };

      const rows: Row[] = [];
      for (const prefix of PREFIXES) {
        appendSteps(prefix);
        // The journal holds the prefix; `restart` ends the old host's worker and opens a new host.
        await h.host.workers?.stopAll();
        releaseHolds();
        h.restart();
        phase = "measure";
        times = {};
        continuing = false;
        armResultSeen();

        const began = performance.now();
        await h.driver.recoverAll();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timedOut = await Promise.race([
          resultSeen.then(() => false),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(true), FIRST_RESULT_TIMEOUT_MS);
          }),
        ]);
        clearTimeout(timer);

        const usage = /^usage:(\d+):(\d+)$/.exec(h.host.workers?.log(runId).at(-1) ?? "");
        const peakRssMiB = usage === null ? null : Number(usage[1]) / 1_024;
        const heapBytes = usage === null ? null : Number(usage[2]);
        const { load, begin, callback } = times;
        const replayMs = begin === undefined || callback === undefined ? null : callback - begin;
        const startMs = load === undefined ? null : load - began;
        const pause = h.run(runId).pause;
        const crashed = timedOut || replayMs === null;
        const passed =
          !crashed &&
          replayMs < REPLAY_BUDGET_MS &&
          (heapBytes === null || heapBytes < OLD_SPACE_BYTES);
        rows.push({
          prefix,
          startMs: startMs === null ? null : Math.round(startMs),
          replayMs: replayMs === null ? null : Math.round(replayMs),
          peakRssMiB: peakRssMiB === null ? null : Math.round(peakRssMiB),
          heapMiB: heapBytes === null ? null : Math.round(heapBytes / 1_048_576),
          passed,
          note: crashed
            ? `no first callback in ${FIRST_RESULT_TIMEOUT_MS / 1_000} s${
                pause === undefined ? "" : ` (paused: ${pause.payload.reason})`
              }`
            : passed
              ? ""
              : "over the replay budget",
        });
        await h.host.workers?.stopAll();
        releaseHolds();
        if (!passed) break;
      }

      const table = [
        "prefix | start ms | replay ms | peak RSS MiB | heap MiB | passed",
        ...rows.map(
          (row) =>
            `${row.prefix} | ${row.startMs} | ${row.replayMs} | ${row.peakRssMiB} | ${row.heapMiB} | ${row.passed}${
              row.note === "" ? "" : ` (${row.note})`
            }`,
        ),
      ].join("\n");
      console.log(
        `\nReplay benchmark (last activation, ${BIG.length} chars per step):\n${table}\n`,
      );
      const out = process.env.OCTANT_BENCHMARK_OUT;
      if (out !== undefined && out !== "") {
        writeFileSync(out, `${JSON.stringify({ budgetMs: REPLAY_BUDGET_MS, rows }, null, 2)}\n`);
      }

      const passing = rows.filter((row) => row.passed).map((row) => row.prefix);
      const maximum = passing.length === 0 ? 0 : Math.max(...passing);
      expect(
        maximum,
        "Not even 50 steps replay within the budget: stop and ask before choosing a step limit.",
      ).toBeGreaterThanOrEqual(PREFIX_MINIMUM);
    }, 1_800_000);
  },
);
