import {
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  THREAD_EXTERNAL_CONTENT_EVENT_NAMES,
} from "@octant/contracts/content-provenance";
import type { SqliteConnection } from "../persistence/sqlitePort";

export const CONNECTOR_HISTORY_HANDOFF_REFUSAL =
  "This provider has no permission to receive the conversation's connector data. Choose the provider in the connector's settings or start a fresh conversation.";

export type ConnectorHistoryAccess = (threadId: string, providerInstanceId: string) => boolean;

export function connectorHistoryHandoffRefusal(
  allows: ConnectorHistoryAccess | undefined,
  threadId: string,
  from: string | undefined,
  to: string,
): string | undefined {
  return from !== to && allows?.(threadId, to) === false
    ? CONNECTOR_HISTORY_HANDOFF_REFUSAL
    : undefined;
}

/** Clearing the injection-warning mark cannot erase information already copied into history. */
export function connectorHistoryAdmitsProvider(
  connection: SqliteConnection,
  threadId: string,
  providerInstanceId: string,
  admits: (binding: string, destination: string) => boolean,
): boolean {
  const rows = connection
    .prepare(
      `SELECT DISTINCT json_extract(payload_json, '$.provenance.connectorSource') AS source
     FROM event_journal
     WHERE aggregate_type = ? AND aggregate_id = ? AND event_name = ?
       AND json_extract(payload_json, '$.provenance.sourceLabel') = 'mcp-tool'`,
    )
    .all(THREAD_EXTERNAL_CONTENT_AGGREGATE, threadId, THREAD_EXTERNAL_CONTENT_EVENT_NAMES.ingested);
  return rows.every((row) => {
    if (typeof row !== "object" || row === null || !("source" in row)) return false;
    const source = row.source;
    return (
      source === "unmanaged-mcp" ||
      (typeof source === "string" &&
        source.startsWith("sha256:") &&
        admits(source, providerInstanceId))
    );
  });
}
