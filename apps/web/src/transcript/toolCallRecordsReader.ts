import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  createThreadExportClient,
  type ThreadExportClient,
} from "@octant/client-runtime/thread-export-client";
import { createContext, useContext, useMemo } from "react";
import type { ToolCallRecordsReader } from "./TurnActivityRows";

export type ToolCallRecordsClient = Pick<ThreadExportClient, "readToolCallRecords">;

/**
 * Optional session-backed reader provided by a Full host-person paired
 * workspace, where no loopback URL or window capability exists. Absent in
 * restricted, read-only, and hub-introduced paired sessions so they never
 * request tool-call records and show summaries alone.
 */
export const ToolCallRecordsClientContext = createContext<ToolCallRecordsClient | undefined>(
  undefined,
);

/**
 * Reads one folderless attempt's or folder turn's kept tool-call records from the
 * host, for the tool rows of that turn. Undefined where the surface has
 * neither a session-backed reader nor a host address and window capability,
 * and the rows then show their summaries alone. The host answers a local
 * window or a Full host-person paired device and refuses every other device.
 */
export function useToolCallRecordsReader(input: {
  readonly serverUrl: string | undefined;
  readonly windowCapability: string | undefined;
  readonly mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.folder;
  readonly threadId: string;
  /** The folderless attempt id or the folder turn's request id. */
  readonly turnId: string;
}): ToolCallRecordsReader | undefined {
  const contextClient = useContext(ToolCallRecordsClientContext);
  const { serverUrl, windowCapability, mode, threadId, turnId } = input;
  return useMemo(() => {
    if (contextClient !== undefined) {
      return async () => {
        const result = await contextClient.readToolCallRecords({ mode, threadId, turnId });
        if (result.kind === "refused") throw new Error(result.reason);
        return result.records;
      };
    }
    if (serverUrl === undefined || windowCapability === undefined) return undefined;
    const client = createThreadExportClient({
      baseUrl: serverUrl,
      fetch: globalThis.fetch,
      windowCapability,
    });
    return async () => {
      const result = await client.readToolCallRecords({ mode, threadId, turnId });
      if (result.kind === "refused") throw new Error(result.reason);
      return result.records;
    };
  }, [contextClient, serverUrl, windowCapability, mode, threadId, turnId]);
}
