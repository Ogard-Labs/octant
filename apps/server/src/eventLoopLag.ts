import {
  observeGarbageCollection,
  stallAttribution,
  type StallAttribution,
} from "./stallAttribution";

/** Lag above this is logged unless `OCTANT_EVENT_LOOP_LAG_MS` says otherwise. */
export const DEFAULT_EVENT_LOOP_LAG_MS = 100;
const SAMPLE_INTERVAL_MS = 50;

export interface EventLoopLagCounters {
  readonly count: number;
  readonly worstMs: number;
}

let lagCount = 0;
let worstLagMs = 0;
// The same tally since the last host-health sample took it.
let windowLagCount = 0;
let windowWorstLagMs = 0;

/** Process-wide tally since start; carries no route names. */
export function readEventLoopLagCounters(): EventLoopLagCounters {
  return { count: lagCount, worstMs: Math.round(worstLagMs) };
}

/**
 * Lag since the previous call, then starts a new window. Only the host-health
 * recorder calls it; the lifetime tally above is unaffected.
 */
export function takeEventLoopLagWindow(): EventLoopLagCounters {
  const window = { count: windowLagCount, worstMs: Math.round(windowWorstLagMs) };
  windowLagCount = 0;
  windowWorstLagMs = 0;
  return window;
}

export function eventLoopLagThresholdFromEnvironment(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const raw = environment.OCTANT_EVENT_LOOP_LAG_MS;
  const parsed = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_EVENT_LOOP_LAG_MS;
}

interface RepeatingTimer {
  unref(): unknown;
}

export interface EventLoopLagDetectorOptions {
  readonly thresholdMs?: number;
  readonly intervalMs?: number;
  readonly now?: () => number;
  readonly log?: (line: string) => void;
  readonly setTimer?: (tick: () => void, intervalMs: number) => RepeatingTimer;
  /** Runs a stall's attribution once the runtime has reported its collection pauses. */
  readonly afterCollectionReports?: (attribute: () => void) => void;
  /** Where spans are read from; defaults to the host's own ring. */
  readonly attribution?: StallAttribution;
}

/**
 * Node reports a collection pause to its observer two check phases after the
 * pause (one to make the entry, one to deliver it), so a late tick in the same
 * timers phase as the stalling callback runs before the pause is recorded.
 * Measured under Node 24: attributed at the tick, a GC-heavy stall showed no
 * collection time, and every report had arrived before a second immediate.
 */
function afterTwoChecks(run: () => void): void {
  setImmediate(() => setImmediate(run));
}

/**
 * Measures how late a repeating timer fires. `monitorEventLoopDelay` is not
 * used because Bun's implementation reported 2 ms of delay for a 200 ms
 * synchronous block in this runtime. Under Node, which is what the packaged
 * host runs on, it is usable, so a later change may read it there. The timer is
 * unref'd so it never keeps the process alive. Returns a stop function. A lag
 * line names the slowest statement shape and projection recorded during the
 * stall; routes are listed as in flight only, because a route is asynchronous
 * and overlapping a stall does not make it the cause.
 */
export function startEventLoopLagDetector(options: EventLoopLagDetectorOptions = {}): () => void {
  const thresholdMs = options.thresholdMs ?? eventLoopLagThresholdFromEnvironment();
  const intervalMs = options.intervalMs ?? SAMPLE_INTERVAL_MS;
  const now = options.now ?? (() => performance.now());
  const underTest = process.env.VITEST !== undefined || process.env.NODE_ENV === "test";
  const log =
    options.log ??
    (underTest && process.env.OCTANT_EVENT_LOOP_LAG_MS === undefined
      ? undefined
      : (line: string) => console.warn(line));
  const attribution = options.attribution ?? stallAttribution;
  const afterCollectionReports = options.afterCollectionReports ?? afterTwoChecks;
  // An injected clock means a test, whose time is not the performance timeline
  // the runtime stamps collection pauses with.
  const stopObservingGc =
    options.now === undefined ? observeGarbageCollection(attribution) : () => undefined;
  let expected = now() + intervalMs;
  const startTimer = options.setTimer ?? ((tick, ms) => setInterval(tick, ms));
  const timer = startTimer(() => {
    const current = now();
    const lagMs = current - expected;
    const stalledFrom = expected;
    expected = current + intervalMs;
    if (lagMs > thresholdMs) {
      lagCount += 1;
      if (lagMs > worstLagMs) worstLagMs = lagMs;
      windowLagCount += 1;
      if (lagMs > windowWorstLagMs) windowWorstLagMs = lagMs;
      afterCollectionReports(() => {
        const split = attribution.attribute(stalledFrom, current);
        const parts = [
          `sql ${Math.round(split.sqlMs)} ms${split.topStatement === undefined ? "" : ` (${split.topStatement})`}`,
          `projection ${Math.round(split.projectionMs)} ms${split.topProjection === undefined ? "" : ` (${split.topProjection})`}`,
          `gc ${Math.round(split.gcMs)} ms`,
          `unattributed ${Math.round(split.unattributedMs)} ms`,
        ];
        const routes =
          split.routesInFlight.length === 0
            ? ""
            : `; in flight: ${split.routesInFlight.join(", ")}`;
        log?.(
          `[event-loop-lag] ${Math.round(lagMs)} ms over ${thresholdMs} ms: ${parts.join(", ")}${routes}`,
        );
      });
    }
  }, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer as ReturnType<typeof setInterval>);
    stopObservingGc();
  };
}
