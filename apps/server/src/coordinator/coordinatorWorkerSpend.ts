import type { WorkerSpendInput } from "@octant/domain";
import type { SqliteConnection } from "../persistence/sqlitePort";

interface WorkerSpendRow {
  readonly subject_id: string | null;
  readonly recorded_micros: number | null;
  readonly recorded_count: number | null;
  readonly estimate_micros: number | null;
  readonly estimate_count: number | null;
  readonly unpriced_count: number | null;
}

/**
 * Reads recorded spend per checkout worker thread from `usage_record_projection`,
 * keeping provider-reported charges, API-equivalent estimates, and unpriced turns
 * strictly separate even when a single worker mixes multiple categories.
 */
export function readCoordinatorWorkerSpend(
  connection: SqliteConnection,
  workerIds: ReadonlyArray<string>,
): ReadonlyMap<string, WorkerSpendInput> {
  const result = new Map<string, WorkerSpendInput>();
  if (workerIds.length === 0) return result;
  try {
    const placeholders = workerIds.map(() => "?").join(", ");
    const rows = connection
      .prepare(
        `SELECT subject_id,
                SUM(CASE WHEN cost_kind = 'provider-recorded' AND cost_usd_micros IS NOT NULL THEN cost_usd_micros ELSE 0 END) AS recorded_micros,
                SUM(CASE WHEN cost_kind = 'provider-recorded' AND cost_usd_micros IS NOT NULL THEN 1 ELSE 0 END) AS recorded_count,
                SUM(CASE WHEN cost_kind = 'api-estimate' AND cost_usd_micros IS NOT NULL THEN cost_usd_micros ELSE 0 END) AS estimate_micros,
                SUM(CASE WHEN cost_kind = 'api-estimate' AND cost_usd_micros IS NOT NULL THEN 1 ELSE 0 END) AS estimate_count,
                SUM(CASE WHEN cost_usd_micros IS NULL OR cost_kind IS NULL THEN 1 ELSE 0 END) AS unpriced_count
         FROM usage_record_projection
         WHERE subject_type = 'thread.checkout' AND subject_id IN (${placeholders})
         GROUP BY subject_id`,
      )
      .all(...workerIds) as ReadonlyArray<WorkerSpendRow>;
    for (const row of rows) {
      if (row.subject_id === null) continue;
      const recordedCount = Number(row.recorded_count ?? 0);
      const estimateCount = Number(row.estimate_count ?? 0);
      const unpricedCount = Number(row.unpriced_count ?? 0);
      const recordedUsd = Number(row.recorded_micros ?? 0) / 1_000_000;
      const estimateUsd = Number(row.estimate_micros ?? 0) / 1_000_000;
      if (recordedCount > 0 && estimateCount === 0 && unpricedCount === 0) {
        result.set(row.subject_id, { kind: "provider-recorded", amountUsd: recordedUsd });
      } else if (estimateCount > 0 && recordedCount === 0 && unpricedCount === 0) {
        result.set(row.subject_id, { kind: "api-estimate", amountUsd: estimateUsd });
      } else if (recordedCount === 0 && estimateCount === 0) {
        result.set(row.subject_id, { kind: "unavailable" });
      } else {
        result.set(row.subject_id, {
          kind: "mixed",
          ...(recordedCount > 0
            ? { reportedUsd: recordedUsd, reportedTurnCount: recordedCount }
            : {}),
          ...(estimateCount > 0
            ? { apiEquivalentUsd: estimateUsd, apiEquivalentTurnCount: estimateCount }
            : {}),
          ...(unpricedCount > 0 ? { unpricedTurnCount: unpricedCount } : {}),
        });
      }
    }
  } catch {
    return result;
  }
  return result;
}
