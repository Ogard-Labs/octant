import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { CanvasHtmlImportResult, CanvasHtmlImportDrop } from "@octant/contracts";

interface ImportReport {
  readonly versionId: string;
  readonly removed: readonly CanvasHtmlImportDrop[];
}

// The host returns this detail only once. Neither source markup nor the example addresses
// belong in the reader's memory after import. Counts are scoped to one paired connection.
const reports = new WeakMap<MobileRemoteTransport, Map<string, ImportReport>>();

export function rememberImportReport(
  transport: MobileRemoteTransport,
  result: Extract<CanvasHtmlImportResult, { kind: "imported" }>,
) {
  const { receipt, card } = result;
  if (
    receipt.canvasId !== card.canvasId ||
    receipt.versionId !== card.versionId ||
    receipt.originThreadId !== card.originThreadId
  )
    return;
  const recent = reports.get(transport) ?? new Map<string, ImportReport>();
  recent.set(receipt.canvasId, {
    versionId: receipt.versionId,
    removed: result.dropped.map(({ kind, count }) => ({ kind, count, examples: [] })),
  });
  if (recent.size > 20) {
    const first = recent.keys().next().value;
    if (first !== undefined) recent.delete(first);
  }
  reports.set(transport, recent);
}

export function importReport(transport: MobileRemoteTransport, canvasId: string) {
  return reports.get(transport)?.get(canvasId);
}
