import {
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  THREAD_EXTERNAL_CONTENT_EVENT_NAMES,
} from "@octant/contracts/content-provenance";
import {
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeWorkThreadId,
  type WindowId,
} from "@octant/contracts";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { ConnectorAccessStore } from "./connectorAccessStore";
import type { ExtensionToolApprovalService } from "./extensionToolApprovalService";

export const CONNECTOR_HISTORY_HANDOFF_REFUSAL =
  "This provider has no permission to receive the conversation's connector data. Review sharing in the connector's settings or start a fresh conversation.";

export type ConnectorHistoryAccess = (threadId: string, providerInstanceId: string) => boolean;

export interface ConnectorHistoryHandoffTarget {
  readonly threadId: string;
  readonly projectId: string | undefined;
  readonly providerInstanceId: string;
  readonly windowId: WindowId | undefined;
  readonly signal?: AbortSignal;
  readonly current?: () => boolean;
}

type InteractiveConnectorHistoryHandoff = Omit<ConnectorHistoryHandoffTarget, "windowId"> & {
  readonly windowId: WindowId;
  readonly sourceThreadIds: ReadonlyArray<string>;
};

export type RequestConnectorHistoryHandoff = (
  transfer: InteractiveConnectorHistoryHandoff,
) => Promise<(() => boolean) | undefined>;

export interface ConnectorHistoryPolicy {
  readonly allows: ConnectorHistoryAccess;
  readonly request?: RequestConnectorHistoryHandoff;
}

interface ConnectorHistoryThreadReaders {
  readonly chat: (
    id: ReturnType<typeof decodeChatThreadId>,
  ) => { readonly branchedFrom?: { readonly threadId: string } | undefined } | undefined;
  readonly code: (
    id: ReturnType<typeof decodeCodeThreadId>,
  ) => { readonly forkedFrom?: { readonly threadId: string } | undefined } | undefined;
  readonly work: (
    id: ReturnType<typeof decodeWorkThreadId>,
  ) => { readonly forkedFrom?: { readonly threadId: string } | undefined } | undefined;
}

export function connectorHistoryAncestor(
  readers: ConnectorHistoryThreadReaders,
  threadId: string,
): string | undefined {
  const chat = readers.chat(decodeChatThreadId(threadId));
  if (chat !== undefined) return chat.branchedFrom?.threadId;
  const code = readers.code(decodeCodeThreadId(threadId));
  if (code !== undefined) return code.forkedFrom?.threadId;
  return readers.work(decodeWorkThreadId(threadId))?.forkedFrom?.threadId;
}

/** Keep the same authorization guard through planning, native-session copy and send. */
export async function prepareConnectorHistoryHandoff(
  policy: ConnectorHistoryPolicy | undefined,
  target: ConnectorHistoryHandoffTarget,
  sources: ReadonlyArray<{
    readonly threadId: string;
    readonly previousProviderInstanceId: string | undefined;
  }>,
): Promise<(() => boolean) | undefined> {
  const sourceThreadIds = sources
    .filter(
      ({ previousProviderInstanceId }) => previousProviderInstanceId !== target.providerInstanceId,
    )
    .map(({ threadId }) => threadId);
  const current = () =>
    sourceThreadIds.every((source) => policy?.allows(source, target.providerInstanceId) !== false);
  if (current()) return current;
  if (target.windowId === undefined || policy?.request === undefined) return undefined;
  return policy.request({ ...target, windowId: target.windowId, sourceThreadIds });
}

interface ConnectorHistorySource {
  readonly binding: string;
  readonly lastSequence: number;
}

/** Clearing the injection-warning mark cannot erase information already copied into history. */
function readConnectorHistory(
  connection: SqliteConnection,
  threadId: string,
): ReadonlyArray<ConnectorHistorySource> | undefined {
  const rows = connection
    .prepare(
      `SELECT json_extract(payload_json, '$.provenance.connectorSource') AS source,
       MAX(global_sequence) AS lastSequence
     FROM event_journal
     WHERE aggregate_type = ? AND aggregate_id = ? AND event_name = ?
       AND json_extract(payload_json, '$.provenance.sourceLabel') = 'mcp-tool'
     GROUP BY source ORDER BY source`,
    )
    .all(THREAD_EXTERNAL_CONTENT_AGGREGATE, threadId, THREAD_EXTERNAL_CONTENT_EVENT_NAMES.ingested);
  const sources: ConnectorHistorySource[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null || !("source" in row)) return undefined;
    if (row.source === "unmanaged-mcp") continue;
    if (
      typeof row.source !== "string" ||
      !/^sha256:[a-f0-9]{64}$/.test(row.source) ||
      !("lastSequence" in row) ||
      typeof row.lastSequence !== "number"
    )
      return undefined;
    sources.push({ binding: row.source, lastSequence: row.lastSequence });
  }
  return sources;
}

export function connectorHistoryAdmitsProvider(
  connection: SqliteConnection,
  threadId: string,
  providerInstanceId: string,
  admits: (binding: string, destination: string) => boolean,
): boolean {
  return (
    readConnectorHistory(connection, threadId)?.every((source) =>
      admits(source.binding, providerInstanceId),
    ) === true
  );
}

export function createConnectorHistoryPolicy(options: {
  readonly connection: SqliteConnection;
  readonly readAncestor: (threadId: string) => string | undefined;
  readonly readDestination: (
    providerInstanceId: string,
  ) => { readonly label: string; readonly revision: string } | undefined;
  readonly access: Pick<ConnectorAccessStore, "providerModeForHistory" | "historyPolicyRevision">;
  readonly approvals: Pick<ExtensionToolApprovalService, "requestConnectorHistory">;
}): ConnectorHistoryPolicy {
  const read = (roots: ReadonlyArray<string>, destination: string) => {
    const seen = new Set<string>();
    const history: Array<readonly [string, ReadonlyArray<ConnectorHistorySource>]> = [];
    let asks = false;
    for (const root of roots) {
      const ancestors = new Set<string>();
      let threadId: string | undefined = root;
      while (threadId !== undefined) {
        if (ancestors.has(threadId)) return undefined;
        if (seen.has(threadId)) break;
        if (seen.size >= 64) return undefined;
        seen.add(threadId);
        ancestors.add(threadId);
        const sources = readConnectorHistory(options.connection, threadId);
        if (sources === undefined) return undefined;
        history.push([threadId, sources]);
        for (const { binding } of sources) {
          const mode = options.access.providerModeForHistory(binding, destination);
          if (mode === "off") return undefined;
          if (mode === "ask") asks = true;
        }
        threadId = options.readAncestor(threadId);
      }
    }
    return { history, asks };
  };
  return {
    allows: (threadId, providerInstanceId) => read([threadId], providerInstanceId)?.asks === false,
    request: async (transfer) => {
      const { providerInstanceId, sourceThreadIds } = transfer;
      const snapshot = () => {
        if (transfer.current?.() === false) return undefined;
        const destination = options.readDestination(providerInstanceId);
        const contents = read(sourceThreadIds, providerInstanceId);
        if (destination === undefined || contents === undefined) return undefined;
        return {
          ...destination,
          asks: contents.asks,
          version: JSON.stringify([
            destination.revision,
            options.access.historyPolicyRevision(),
            contents.history,
          ]),
        };
      };
      const initial = snapshot();
      if (initial === undefined || transfer.signal?.aborted === true) return undefined;
      if (!initial.asks) return () => snapshot()?.asks === false;
      // The answer allows only the history shown for this attempted transfer.
      // A newer result from the same connector also changes its disclosure.
      const current = () => snapshot()?.version === initial.version;
      const approved = await options.approvals.requestConnectorHistory({
        windowId: transfer.windowId,
        threadId: transfer.threadId,
        projectId: transfer.projectId,
        providerLabel: initial.label,
        current,
        ...(transfer.signal === undefined ? {} : { signal: transfer.signal }),
      });
      return approved && current() ? current : undefined;
    },
  };
}
