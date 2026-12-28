import {
  decodeHostAnswer,
  decodeThreadToolCallRecordsRequest,
  ThreadToolCallRecordsResult,
  type ThreadToolCallRecord,
  type ThreadToolCallRecordsRequest,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

export type MobileToolCallRecordsOutcome =
  | {
      readonly status: "ready";
      readonly records: ReadonlyArray<ThreadToolCallRecord>;
    }
  | { readonly status: "unavailable"; readonly reason: string };

/**
 * Loads full persisted tool-call payloads for one folderless or folder turn on a Full
 * host-person paired device (`POST /api/threads/tool-call-records`). Restricted
 * sessions, older hosts, and network errors return `unavailable` so the UI
 * stays on the inline summary without throwing.
 */
export async function loadMobileThreadToolCallRecords(
  transport: MobileRemoteTransport,
  request: ThreadToolCallRecordsRequest,
  signal?: AbortSignal,
): Promise<MobileToolCallRecordsOutcome> {
  try {
    const validated = decodeThreadToolCallRecordsRequest(request);
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/threads/tool-call-records",
      body: JSON.stringify(validated),
      contentType: "application/json",
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok && response.status !== 401 && response.status !== 404) {
      return {
        status: "unavailable",
        reason:
          response.status === 403
            ? "Tool-call records require a full pairing on this computer."
            : "Tool-call records are unavailable on this computer.",
      };
    }
    const decoded = decodeHostAnswer(ThreadToolCallRecordsResult)(await response.json());
    if (decoded.kind === "records") {
      return { status: "ready", records: decoded.records };
    }
    return {
      status: "unavailable",
      reason:
        decoded.reason === "unauthorized"
          ? "Tool-call records require a full pairing on this computer."
          : "No kept tool-call records for this turn.",
    };
  } catch {
    return { status: "unavailable", reason: "Tool-call records could not be loaded." };
  }
}
