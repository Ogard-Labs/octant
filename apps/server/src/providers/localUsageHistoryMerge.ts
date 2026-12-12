import {
  decodeLocalUsageHistoryCoverage,
  type LocalUsageHistoryCoverage,
  type LocalUsageHistoryRecord,
  type LocalUsageHistorySourceKind,
} from "@octant/contracts";

export interface LocalUsageHistoryRead {
  readonly records: ReadonlyArray<LocalUsageHistoryRecord>;
  readonly coverage: LocalUsageHistoryCoverage;
}

/**
 * One source's reads of several places (folders or databases) as one read.
 * A runtime that copies an entry into a new session on fork, rewind or
 * adoption keeps the entry's own identity, so a record whose `sourceEventId`
 * was already read is the same usage and is dropped: summing the places
 * would count it twice. Coverage is partial when any place is, so a bad
 * place never turns the whole source to zero.
 */
export function mergeLocalUsageHistoryReads(
  sourceKind: LocalUsageHistorySourceKind,
  sourceInstallationId: string,
  reads: ReadonlyArray<LocalUsageHistoryRead>,
): LocalUsageHistoryRead {
  const seen = new Set<string>();
  const records: LocalUsageHistoryRecord[] = [];
  for (const read of reads)
    for (const record of read.records) {
      if (seen.has(record.sourceEventId)) continue;
      seen.add(record.sourceEventId);
      records.push(record);
    }
  const coverages = reads.map((read) => read.coverage);
  const available = coverages.filter((coverage) => coverage.status !== "unavailable");
  const anyFailed = available.some((coverage) => coverage.status === "failed");
  const status: LocalUsageHistoryCoverage["status"] =
    available.length === 0
      ? "unavailable"
      : anyFailed && records.length === 0
        ? "failed"
        : anyFailed || available.some((coverage) => coverage.status === "partial")
          ? "partial"
          : "ready";
  const sum = (field: "scannedFileCount" | "omittedRecordCount") =>
    coverages.reduce((total, coverage) => total + coverage[field], 0);
  const range = records.reduce<{ from?: string; to?: string }>(
    (current, record) => ({
      from:
        current.from === undefined || record.observedAt < current.from
          ? record.observedAt
          : current.from,
      to:
        current.to === undefined || record.observedAt > current.to ? record.observedAt : current.to,
    }),
    {},
  );
  const detail =
    available.find((coverage) => coverage.status !== "ready")?.detail ??
    available[0]?.detail ??
    coverages[0]?.detail ??
    "The provider history directory is unavailable.";
  return {
    records,
    coverage: decodeLocalUsageHistoryCoverage({
      sourceKind,
      sourceInstallationId,
      status,
      scannedFileCount: sum("scannedFileCount"),
      acceptedRecordCount: records.length,
      omittedRecordCount: sum("omittedRecordCount"),
      ...(range.from === undefined ? {} : { coveredFrom: range.from }),
      ...(range.to === undefined ? {} : { coveredTo: range.to }),
      truncated: coverages.some((coverage) => coverage.truncated),
      hasMore: coverages.some((coverage) => coverage.hasMore),
      detail,
    }),
  };
}
