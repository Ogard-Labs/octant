import type { SqliteConnection } from "./sqlitePort";

/**
 * One pass reads at most this many rows of each index. Without the bound, the
 * first pass over a store that was never analysed scans every table; with it
 * a pass stays short enough to run on the host's event loop.
 */
export const PLANNER_ANALYSIS_LIMIT = 400;

/** Statistics older than this are refreshed while no turn streams. */
export const PLANNER_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1_000;

/** A tick that finds a turn streaming looks again after this long. */
export const PLANNER_REFRESH_RETRY_MS = 10 * 60 * 1_000;

/**
 * Gathers the statistics the query planner chooses indexes by. SQLite only
 * writes them when asked, and the host asked only as a connection closed, so
 * a long-lived host kept the statistics of the day its store was small: Chat
 * navigation over 6,000 threads took a median 4.6 s on them and 30 ms on fresh
 * ones. The first pass of a start checks every index (`0x10002`, which needs
 * SQLite 3.46); later passes analyse only what SQLite judges stale.
 * Both run through the connection's statement timing, so a slow pass reaches
 * the slow-statement log.
 */
export function refreshPlannerStatistics(
  connection: SqliteConnection,
  options: { readonly initial: boolean },
): void {
  connection.exec(
    options.initial
      ? `PRAGMA analysis_limit = ${PLANNER_ANALYSIS_LIMIT}; PRAGMA optimize = 0x10002;`
      : `PRAGMA analysis_limit = ${PLANNER_ANALYSIS_LIMIT}; PRAGMA optimize;`,
  );
}

export interface PlannerStatisticsSchedule {
  readonly connection: SqliteConnection;
  /** True while a turn streams; a pass waits for the host to be quiet. */
  readonly busy: () => boolean;
  readonly intervalMs?: number;
  readonly retryMs?: number;
  readonly setTimer?: (tick: () => void, delayMs: number) => { unref(): unknown };
  readonly clearTimer?: (timer: unknown) => void;
}

/** Refreshes every six hours while idle. The returned function stops it. */
export function startPlannerStatisticsRefresh(schedule: PlannerStatisticsSchedule): () => void {
  const setTimer = schedule.setTimer ?? ((tick, delayMs) => setTimeout(tick, delayMs));
  const clearTimer = schedule.clearTimer ?? ((timer) => clearTimeout(timer as NodeJS.Timeout));
  const intervalMs = schedule.intervalMs ?? PLANNER_REFRESH_INTERVAL_MS;
  const retryMs = schedule.retryMs ?? PLANNER_REFRESH_RETRY_MS;
  let stopped = false;
  let timer: { unref(): unknown } | undefined;
  const arm = (delayMs: number) => {
    timer = setTimer(tick, delayMs);
    timer.unref();
  };
  const tick = () => {
    if (stopped) return;
    if (schedule.busy()) return arm(retryMs);
    try {
      refreshPlannerStatistics(schedule.connection, { initial: false });
    } catch {
      // Statistics only steer the planner; a pass that fails changes no answer.
    }
    arm(intervalMs);
  };
  arm(intervalMs);
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimer(timer);
  };
}
